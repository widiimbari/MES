CREATE FUNCTION engineering.release_model_bom(p_revision integer, p_bom jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE rev engineering.model_revisions%ROWTYPE; contents jsonb;
BEGIN
    SELECT * INTO STRICT rev FROM engineering.model_revisions WHERE id=p_revision FOR UPDATE;
    IF rev.status <> 'Draft' THEN RAISE EXCEPTION 'MODEL_REQUIRES_DRAFT'; END IF;
    IF jsonb_typeof(p_bom) IS DISTINCT FROM 'array' OR jsonb_array_length(p_bom)=0 THEN
        RAISE EXCEPTION 'BOM_REQUIRED';
    END IF;
    -- Existing draft lines remain part of the BOM. Supplied materials update their draft quantities.
    INSERT INTO engineering.bom_lines(model_revision_id,material,per_meter,scrap_pct)
    SELECT p_revision,b.material,b.per_meter,coalesce(b.scrap_pct,0)
    FROM jsonb_to_recordset(p_bom) b(material text,per_meter numeric,scrap_pct numeric)
    ON CONFLICT (model_revision_id,material) DO UPDATE SET per_meter=excluded.per_meter,scrap_pct=excluded.scrap_pct;
    SELECT jsonb_agg(to_jsonb(b) ORDER BY b.material) INTO contents
    FROM engineering.bom_lines b WHERE b.model_revision_id=p_revision;
    UPDATE engineering.model_revisions SET status='Released', content_sha256=sha256(convert_to(
      jsonb_build_array(to_jsonb(rev)-'created_at'-'status'-'content_sha256',contents)::text,'UTF8'))
    WHERE id=p_revision;
    RETURN jsonb_build_object('model_revision_id',p_revision,'status','Released','materials',jsonb_array_length(contents));
END $$;

CREATE FUNCTION planning.create_work_order(p jsonb, p_key uuid, p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
    s engineering.identity_series%ROWTYPE;
    wo uuid; allocation bigint; n integer := (p->>'quantity')::integer;
    model integer := (p->>'model_revision_id')::integer; route integer := (p->>'route_version_id')::integer;
    quota integer := coalesce((p->>'material_qty')::integer,n); profile smallint;
BEGIN
    IF n IS NULL OR n NOT BETWEEN 1 AND 50000 OR length(btrim(p->>'order_no')) NOT BETWEEN 1 AND 64 THEN
        RAISE EXCEPTION 'INVALID_WORK_ORDER';
    END IF;
    PERFORM 1 FROM engineering.model_revisions WHERE id=model AND status='Released' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'MODEL_NOT_RELEASED'; END IF;
    PERFORM 1 FROM engineering.route_versions WHERE id=route AND model_revision_id=model AND status='Released' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'ROUTE_NOT_RELEASED_FOR_MODEL'; END IF;
    SELECT * INTO STRICT s FROM engineering.identity_series WHERE code=p->>'identity_series' FOR UPDATE;
    IF s.model_revision_id<>model THEN RAISE EXCEPTION 'IDENTITY_SERIES_MODEL_MISMATCH'; END IF;
    IF s.next_base+n-1>s.last_base THEN RAISE EXCEPTION 'BARCODE_RANGE_EXHAUSTED'; END IF;
    SELECT profile_id INTO STRICT profile FROM production.serial_counters WHERE namespace=s.serial_namespace;
    INSERT INTO planning.production_orders(model_revision_id,route_version_id,serial_profile_id,order_no,
            planned_qty,material_qty,expected_date,production_type,identity_series_code)
    VALUES(model,route,profile,btrim(p->>'order_no'),n,quota,(p->>'expected_date')::date,
           coalesce(p->>'production_type','Standard'),s.code) RETURNING id INTO wo;
    allocation := mes.reserve_serials(wo,s.serial_namespace,n,p_key,sha256(convert_to(p::text,'UTF8')));
    -- Both identifiers are assigned as a set. The uniqueness constraints also cover legacy units.
    WITH bound AS (
        UPDATE production.serial_reservations SET state='Bound' WHERE allocation_id=allocation
        RETURNING id,serial,base_value
    ), registered AS (
        INSERT INTO production.units(order_id,first_order_id,model_revision_id,route_version_id,
                                     primary_barcode,serial_reservation_id,bound_serial)
        SELECT wo,wo,model,route,s.barcode_prefix||lpad((s.next_base+b.base_value-a.base_start)::text,s.digits,'0'),
               b.id,b.serial FROM bound b JOIN production.serial_allocations a ON a.id=allocation
        RETURNING id,primary_barcode,bound_serial
    ), identifiers AS (
        INSERT INTO production.unit_identifiers(unit_id,kind,value)
        SELECT r.id,v.kind,v.value FROM registered r
        CROSS JOIN LATERAL (VALUES('INNER_CTRL',r.primary_barcode),('METER_SN',r.bound_serial)) v(kind,value)
    )
    INSERT INTO production.unit_events(unit_id,order_id,actor_id,event_kind,reason,detail)
    SELECT r.id,wo,p_actor,v.kind,'WO creation',v.detail FROM registered r CROSS JOIN LATERAL
      (VALUES ('Registered',jsonb_build_object('barcode',r.primary_barcode)),('BoundSerial',jsonb_build_object('serial',r.bound_serial))) v(kind,detail);
    UPDATE engineering.identity_series SET next_base=next_base+n WHERE code=s.code;
    RETURN jsonb_build_object('id',wo,'order_no',btrim(p->>'order_no'),'quantity',n,'status','Draft');
END $$;

CREATE FUNCTION planning.request_material(p jsonb,p_actor uuid) RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE wo planning.production_orders%ROWTYPE; mr uuid; n integer := (p->>'target_qty')::integer;
BEGIN
    SELECT * INTO STRICT wo FROM planning.production_orders WHERE id=(p->>'order_id')::uuid FOR UPDATE;
    IF wo.status NOT IN ('Draft','Released','InProduction') THEN RAISE EXCEPTION 'WORK_ORDER_CLOSED'; END IF;
    IF n IS NULL OR n<=0 OR length(btrim(p->>'request_no')) NOT BETWEEN 1 AND 64 THEN RAISE EXCEPTION 'INVALID_MATERIAL_REQUEST'; END IF;
    IF n+(SELECT coalesce(sum(target_qty),0) FROM planning.material_requests WHERE order_id=wo.id)>wo.planned_qty
       THEN RAISE EXCEPTION 'DAILY_TARGET_EXCEEDS_WO'; END IF;
    INSERT INTO planning.material_requests(request_no,order_id,production_date,target_qty,created_by)
    VALUES(btrim(p->>'request_no'),wo.id,(p->>'production_date')::date,n,p_actor) RETURNING id INTO mr;
    INSERT INTO planning.material_request_lines(request_id,material,requested)
    SELECT mr,b.material,ceil(n*b.per_meter*(1+b.scrap_pct/100)*10000)/10000
    FROM engineering.bom_lines b WHERE model_revision_id=wo.model_revision_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'WORK_ORDER_BOM_REQUIRED'; END IF;
    RETURN jsonb_build_object('id',mr,'order_id',wo.id,'request_no',btrim(p->>'request_no'),'status','Requested');
END $$;

CREATE FUNCTION warehouse.approve_material_request(mr uuid,p_actor uuid) RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
    UPDATE planning.material_requests SET approved_by=p_actor,approved_at=now() WHERE id=mr AND approved_by IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'REQUEST_NOT_PENDING'; END IF;
    RETURN jsonb_build_object('id',mr,'status','Approved');
END $$;

-- Quantities keyed by lot. An issue may span several lots of one material.
CREATE FUNCTION warehouse.issue_material(mr uuid,lots jsonb,p_actor uuid) RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE issue uuid; line record; balance warehouse.stock_lots%ROWTYPE;
BEGIN
    PERFORM 1 FROM planning.material_requests WHERE id=mr AND approved_by IS NOT NULL FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'APPROVED_REQUEST_REQUIRED'; END IF;
    IF jsonb_typeof(lots) IS DISTINCT FROM 'object' OR lots='{}' THEN RAISE EXCEPTION 'LOTS_REQUIRED'; END IF;
    INSERT INTO warehouse.material_issues(request_id,created_by) VALUES(mr,p_actor) RETURNING id INTO issue;
    FOR line IN SELECT key AS lot,value FROM jsonb_each(lots) ORDER BY key LOOP
        IF jsonb_typeof(line.value)<>'number' OR line.value::numeric<=0 OR scale(line.value::numeric)>4 THEN
            RAISE EXCEPTION 'INVALID_ISSUE_QUANTITY';
        END IF;
        SELECT * INTO STRICT balance FROM warehouse.stock_lots WHERE lot_code=line.lot FOR UPDATE;
        IF balance.on_hand-balance.reserved < line.value::numeric THEN RAISE EXCEPTION 'INSUFFICIENT_AVAILABLE_STOCK'; END IF;
        IF NOT EXISTS (SELECT 1 FROM planning.material_request_lines WHERE request_id=mr AND material=balance.material) THEN
            RAISE EXCEPTION 'MATERIAL_NOT_ON_REQUEST';
        END IF;
        INSERT INTO warehouse.material_issue_lines VALUES(issue,line.lot,line.value::numeric);
        UPDATE warehouse.stock_lots SET reserved=reserved+line.value::numeric WHERE lot_code=line.lot;
    END LOOP;
    IF EXISTS (SELECT 1 FROM warehouse.material_issue_lines l JOIN warehouse.stock_lots s USING(lot_code)
      JOIN planning.material_request_lines r ON r.request_id=mr AND r.material=s.material
      WHERE l.issue_id=issue GROUP BY s.material,r.requested HAVING sum(l.quantity)>r.requested) THEN
        RAISE EXCEPTION 'ISSUE_EXCEEDS_REQUEST';
    END IF;
    RETURN jsonb_build_object('id',issue,'request_id',mr,'status','Issued');
END $$;

CREATE FUNCTION production.receive_material(issue uuid,lots jsonb,p_actor uuid) RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE receipt uuid; line record; variance boolean;
BEGIN
    PERFORM 1 FROM warehouse.material_issues WHERE id=issue FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'ISSUE_REQUIRED'; END IF;
    IF jsonb_typeof(lots) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'COUNTS_REQUIRED'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_each(lots) v WHERE jsonb_typeof(v.value)<>'number') THEN RAISE EXCEPTION 'INVALID_RECEIVED_QUANTITY'; END IF;
    IF EXISTS (SELECT 1 FROM (SELECT lot_code,quantity FROM warehouse.material_issue_lines WHERE issue_id=issue) i
       FULL JOIN jsonb_each_text(lots) v ON v.key=i.lot_code WHERE v.key IS NULL OR i.lot_code IS NULL
       OR v.value::numeric NOT BETWEEN 0 AND i.quantity OR scale(v.value::numeric)>4) THEN
        RAISE EXCEPTION 'COUNTS_MUST_MATCH_ISSUED_LOTS';
    END IF;
    SELECT bool_or((lots->>lot_code)::numeric <> quantity) INTO variance FROM warehouse.material_issue_lines WHERE issue_id=issue;
    INSERT INTO production.material_receipts(issue_id,created_by,has_variance) VALUES(issue,p_actor,variance) RETURNING id INTO receipt;
    FOR line IN SELECT key AS lot,value::numeric AS qty FROM jsonb_each_text(lots) ORDER BY key LOOP
        UPDATE warehouse.stock_lots SET on_hand=on_hand-line.qty,reserved=reserved-line.qty WHERE lot_code=line.lot;
        INSERT INTO production.material_receipt_lines VALUES(receipt,line.lot,line.qty);
    END LOOP;
    RETURN jsonb_build_object('id',receipt,'issue_id',issue,'status',CASE WHEN variance THEN 'Variance' ELSE 'Received' END);
END $$;

REVOKE ALL ON FUNCTION engineering.release_model_bom(integer,jsonb), planning.create_work_order(jsonb,uuid,uuid),
    planning.request_material(jsonb,uuid), warehouse.approve_material_request(uuid,uuid),
    warehouse.issue_material(uuid,jsonb,uuid), production.receive_material(uuid,jsonb,uuid) FROM PUBLIC;
