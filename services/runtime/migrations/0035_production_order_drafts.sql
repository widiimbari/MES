-- Production order headers may be saved before a model, route, and serial
-- allocation is selected. Existing rows keep their historical nulls.
ALTER TABLE planning.production_orders
    ALTER COLUMN model_revision_id DROP NOT NULL,
    ALTER COLUMN route_version_id DROP NOT NULL,
    ALTER COLUMN planned_qty DROP NOT NULL,
    ALTER COLUMN material_qty DROP NOT NULL,
    ADD COLUMN IF NOT EXISTS order_name text,
    ADD COLUMN IF NOT EXISTS order_date date,
    ADD COLUMN IF NOT EXISTS notes text,
    ADD COLUMN IF NOT EXISTS edit_version integer NOT NULL DEFAULT 0;

ALTER TABLE planning.production_orders
    ADD CONSTRAINT production_orders_draft_shape CHECK (
        (model_revision_id IS NULL AND route_version_id IS NULL
         AND planned_qty IS NULL AND material_qty IS NULL AND serial_profile_id IS NULL)
        OR
        (model_revision_id IS NOT NULL AND route_version_id IS NOT NULL
         AND planned_qty IS NOT NULL AND material_qty IS NOT NULL)
    ),
    ADD CONSTRAINT production_orders_order_name_length CHECK (order_name IS NULL OR char_length(order_name) BETWEEN 1 AND 60),
    ADD CONSTRAINT production_orders_notes_length CHECK (notes IS NULL OR char_length(notes) <= 4000),
    ADD CONSTRAINT production_orders_edit_version_nonnegative CHECK (edit_version >= 0);

CREATE INDEX IF NOT EXISTS production_orders_created_idx
    ON planning.production_orders (created_at DESC, order_no);

CREATE OR REPLACE FUNCTION planning.create_work_order(p jsonb, p_key uuid, p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
    s engineering.identity_series%ROWTYPE;
    wo uuid; allocation bigint; n integer := (p->>'quantity')::integer;
    model integer := (p->>'model_revision_id')::integer; route integer := (p->>'route_version_id')::integer;
    quota integer := coalesce((p->>'material_qty')::integer,n); profile smallint;
    order_name_ text := nullif(btrim(p->>'order_name'),'');
    notes_ text := nullif(p->>'notes','');
    customer_ integer := nullif(p->>'customer_id','')::integer;
    order_date_ date;
    expected_date_ date;
BEGIN
    IF n IS NULL OR n NOT BETWEEN 1 AND 50000 OR length(btrim(p->>'order_no')) NOT BETWEEN 1 AND 64
       OR (order_name_ IS NOT NULL AND char_length(order_name_) > 60)
       OR (notes_ IS NOT NULL AND char_length(notes_) > 4000) THEN
        RAISE EXCEPTION 'INVALID_WORK_ORDER';
    END IF;
    IF nullif(btrim(p->>'order_date'),'') IS NOT NULL THEN order_date_:=(p->>'order_date')::date; END IF;
    IF nullif(btrim(p->>'expected_date'),'') IS NOT NULL THEN expected_date_:=(p->>'expected_date')::date; END IF;
    IF customer_ IS NOT NULL AND NOT EXISTS(SELECT FROM mes.customers WHERE id=customer_) THEN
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
    INSERT INTO planning.production_orders(model_revision_id,route_version_id,customer_id,serial_profile_id,order_no,
            order_name,order_date,notes,planned_qty,material_qty,expected_date,production_type,identity_series_code)
    VALUES(model,route,customer_,profile,btrim(p->>'order_no'),order_name_,order_date_,notes_,n,quota,expected_date_,
           coalesce(p->>'production_type','Standard'),s.code) RETURNING id INTO wo;
    allocation := mes.reserve_serials(wo,s.serial_namespace,n,p_key,sha256(convert_to(p::text,'UTF8')));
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
    RETURN jsonb_build_object('id',wo,'order_no',btrim(p->>'order_no'),'quantity',n,'status','Draft','version',0,'allocated_count',n);
END $$;

CREATE OR REPLACE FUNCTION planning.create_work_order_draft(p jsonb, p_key uuid, p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE wo uuid; order_name_ text:=nullif(btrim(p->>'order_name'),''); notes_ text:=nullif(p->>'notes','');
    customer_ integer:=nullif(p->>'customer_id','')::integer; order_date_ date; expected_date_ date;
BEGIN
    IF length(btrim(p->>'order_no')) NOT BETWEEN 1 AND 64 OR order_name_ IS NULL OR char_length(order_name_) > 60
       OR (notes_ IS NOT NULL AND char_length(notes_) > 4000) THEN RAISE EXCEPTION 'INVALID_WORK_ORDER'; END IF;
    IF nullif(btrim(p->>'order_date'),'') IS NULL THEN RAISE EXCEPTION 'INVALID_WORK_ORDER'; END IF;
    order_date_:=(p->>'order_date')::date;
    IF nullif(btrim(p->>'expected_date'),'') IS NOT NULL THEN expected_date_:=(p->>'expected_date')::date; END IF;
    IF customer_ IS NOT NULL AND NOT EXISTS(SELECT FROM mes.customers WHERE id=customer_) THEN
        RAISE EXCEPTION 'INVALID_WORK_ORDER';
    END IF;
    INSERT INTO planning.production_orders(order_no,order_name,order_date,expected_date,customer_id,notes,edit_version)
    VALUES(btrim(p->>'order_no'),order_name_,order_date_,expected_date_,customer_,notes_,0) RETURNING id INTO wo;
    RETURN jsonb_build_object('id',wo,'order_no',btrim(p->>'order_no'),'order_name',order_name_,
        'status','Draft','version',0,'allocated_count',0);
END $$;

CREATE OR REPLACE FUNCTION planning.allocate_work_order(p jsonb, p_key uuid, p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
    wo planning.production_orders%ROWTYPE; s engineering.identity_series%ROWTYPE;
    allocation bigint; n integer := (p->>'quantity')::integer;
    model integer := (p->>'model_revision_id')::integer; route integer := (p->>'route_version_id')::integer;
    quota integer := coalesce((p->>'material_qty')::integer,n); profile smallint;
    expected_version integer := (p->>'version')::integer; expected_date_ date;
BEGIN
    SELECT * INTO STRICT wo FROM planning.production_orders WHERE id=(p->>'order_id')::uuid FOR UPDATE;
    IF wo.model_revision_id IS NOT NULL OR wo.route_version_id IS NOT NULL OR wo.planned_qty IS NOT NULL
       OR wo.material_qty IS NOT NULL OR wo.serial_profile_id IS NOT NULL THEN
        RAISE EXCEPTION 'WORK_ORDER_ALREADY_ALLOCATED';
    END IF;
    IF wo.edit_version<>expected_version THEN RAISE EXCEPTION 'RECORD_CHANGED'; END IF;
    IF n IS NULL OR n NOT BETWEEN 1 AND 50000 OR quota<n THEN RAISE EXCEPTION 'INVALID_WORK_ORDER'; END IF;
    IF nullif(btrim(p->>'expected_date'),'') IS NOT NULL THEN expected_date_:=(p->>'expected_date')::date; END IF;
    PERFORM 1 FROM engineering.model_revisions WHERE id=model AND status='Released' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'MODEL_NOT_RELEASED'; END IF;
    PERFORM 1 FROM engineering.route_versions WHERE id=route AND model_revision_id=model AND status='Released' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'ROUTE_NOT_RELEASED_FOR_MODEL'; END IF;
    SELECT * INTO STRICT s FROM engineering.identity_series WHERE code=p->>'identity_series' FOR UPDATE;
    IF s.model_revision_id<>model THEN RAISE EXCEPTION 'IDENTITY_SERIES_MODEL_MISMATCH'; END IF;
    IF s.next_base+n-1>s.last_base THEN RAISE EXCEPTION 'BARCODE_RANGE_EXHAUSTED'; END IF;
    SELECT profile_id INTO STRICT profile FROM production.serial_counters WHERE namespace=s.serial_namespace;
    UPDATE planning.production_orders SET model_revision_id=model,route_version_id=route,serial_profile_id=profile,
        planned_qty=n,material_qty=quota,expected_date=coalesce(expected_date_,wo.expected_date),
        production_type=coalesce(p->>'production_type','Standard'),identity_series_code=s.code,edit_version=edit_version+1
    WHERE id=wo.id;
    allocation := mes.reserve_serials(wo.id,s.serial_namespace,n,p_key,sha256(convert_to(p::text,'UTF8')));
    WITH bound AS (
        UPDATE production.serial_reservations SET state='Bound' WHERE allocation_id=allocation
        RETURNING id,serial,base_value
    ), registered AS (
        INSERT INTO production.units(order_id,first_order_id,model_revision_id,route_version_id,
                                     primary_barcode,serial_reservation_id,bound_serial)
        SELECT wo.id,wo.id,model,route,s.barcode_prefix||lpad((s.next_base+b.base_value-a.base_start)::text,s.digits,'0'),
               b.id,b.serial FROM bound b JOIN production.serial_allocations a ON a.id=allocation
        RETURNING id,primary_barcode,bound_serial
    ), identifiers AS (
        INSERT INTO production.unit_identifiers(unit_id,kind,value)
        SELECT r.id,v.kind,v.value FROM registered r
        CROSS JOIN LATERAL (VALUES('INNER_CTRL',r.primary_barcode),('METER_SN',r.bound_serial)) v(kind,value)
    )
    INSERT INTO production.unit_events(unit_id,order_id,actor_id,event_kind,reason,detail)
    SELECT r.id,wo.id,p_actor,v.kind,'WO allocation',v.detail FROM registered r CROSS JOIN LATERAL
      (VALUES ('Registered',jsonb_build_object('barcode',r.primary_barcode)),('BoundSerial',jsonb_build_object('serial',r.bound_serial))) v(kind,detail);
    UPDATE engineering.identity_series SET next_base=next_base+n WHERE code=s.code;
    RETURN jsonb_build_object('id',wo.id,'order_no',wo.order_no,'quantity',n,'status',wo.status,
        'version',wo.edit_version+1,'allocated_count',n);
END $$;
