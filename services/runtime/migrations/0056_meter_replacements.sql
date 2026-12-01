CREATE TABLE planning.meter_replacements (
    id uuid PRIMARY KEY DEFAULT uuidv7(),
    order_id uuid NOT NULL REFERENCES planning.production_orders,
    source_unit_id uuid NOT NULL REFERENCES production.units,
    scrap_event_id bigint NOT NULL REFERENCES production.unit_events,
    new_unit_id uuid UNIQUE REFERENCES production.units,
    requested_by uuid NOT NULL REFERENCES mes.users, requested_at timestamptz NOT NULL DEFAULT now(),
    reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
    status text NOT NULL DEFAULT 'Pending', version integer NOT NULL DEFAULT 0,
    decided_by uuid REFERENCES mes.users, decided_at timestamptz, decision_reason text,
    CHECK (source_unit_id <> new_unit_id), CHECK (requested_by <> decided_by),
    CHECK ((status='Pending' AND version=0 AND decided_by IS NULL AND decided_at IS NULL AND decision_reason IS NULL AND new_unit_id IS NULL)
        OR (status IN ('Approved','Rejected') AND version=1 AND decided_by IS NOT NULL AND decided_at IS NOT NULL
            AND decision_reason IS NOT NULL AND length(btrim(decision_reason)) BETWEEN 1 AND 1000 AND (status='Approved')=(new_unit_id IS NOT NULL)))
);
CREATE UNIQUE INDEX one_live_replacement ON planning.meter_replacements(source_unit_id) WHERE status<>'Rejected';
CREATE INDEX replacements_wo ON planning.meter_replacements(order_id,requested_at DESC);
CREATE INDEX replacements_source ON planning.meter_replacements(source_unit_id);
CREATE TRIGGER replacement_no_delete BEFORE DELETE ON planning.meter_replacements FOR EACH ROW EXECUTE FUNCTION mes.no_data_deletion();
CREATE TRIGGER replacement_no_truncate BEFORE TRUNCATE ON planning.meter_replacements FOR EACH STATEMENT EXECUTE FUNCTION mes.no_data_deletion();

CREATE VIEW planning.meter_replacement_details AS
 SELECT r.*,s.primary_barcode AS source_barcode,s.bound_serial AS source_serial,s.status AS source_status,
        t.primary_barcode AS new_barcode,t.bound_serial AS new_serial,e.reason AS scrap_reason,
        e.approval_id AS scrap_approval_id,e.created_at AS scrapped_at
 FROM planning.meter_replacements r JOIN production.units s ON s.id=r.source_unit_id
 JOIN production.unit_events e ON e.id=r.scrap_event_id LEFT JOIN production.units t ON t.id=r.new_unit_id;

CREATE FUNCTION planning.meter_replacement(p jsonb,k uuid,actor uuid) RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE wo planning.production_orders; req planning.meter_replacements; src production.units;
    series engineering.identity_series; reservation production.serial_reservations;
    event_id bigint; allocation bigint; fresh uuid; barcode text; why text:=btrim(p->>'reason');
    decision text:=p->>'decision';
BEGIN
    IF why IS NULL OR length(why) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'INVALID_REPLACEMENT'; END IF;
    SELECT * INTO STRICT wo FROM planning.production_orders WHERE id=(p->>'order_id')::uuid FOR UPDATE;
    IF p ? 'request_id' THEN
        SELECT * INTO STRICT req FROM planning.meter_replacements WHERE id=(p->>'request_id')::uuid AND order_id=wo.id FOR UPDATE;
        IF req.requested_by=actor THEN RAISE EXCEPTION 'REPLACEMENT_SELF_DECISION'; END IF;
        IF req.status<>'Pending' OR req.version IS DISTINCT FROM (p->>'version')::int THEN RAISE EXCEPTION 'RECORD_CHANGED'; END IF;
        IF decision IS NULL OR decision NOT IN ('approve','reject') THEN RAISE EXCEPTION 'INVALID_REPLACEMENT'; END IF;
    END IF;
    IF decision IS DISTINCT FROM 'reject' THEN
        IF wo.status NOT IN ('Released','InProduction') THEN RAISE EXCEPTION 'WO_NOT_ACTIVE'; END IF;
        SELECT * INTO STRICT src FROM production.units WHERE id=coalesce(req.source_unit_id,(p->>'source_unit_id')::uuid) AND order_id=wo.id FOR UPDATE;
        SELECT e.id INTO event_id FROM production.unit_events e JOIN mes.approvals a ON a.id=e.approval_id
         WHERE e.unit_id=src.id AND e.order_id=wo.id AND e.event_kind='Scrap' AND a.unit_id=src.id
           AND a.action_code='Scrap' AND a.status='Consumed' AND a.approved_by IS NOT NULL
         ORDER BY e.id DESC LIMIT 1 FOR SHARE OF a;
        IF src.status<>'Scrapped' OR event_id IS NULL OR (req.id IS NOT NULL AND req.scrap_event_id<>event_id)
           THEN RAISE EXCEPTION 'APPROVED_SCRAP_REQUIRED'; END IF;
    END IF;
    IF req.id IS NULL THEN
        IF EXISTS(SELECT FROM planning.meter_replacements WHERE source_unit_id=src.id AND status<>'Rejected') THEN RAISE EXCEPTION 'REPLACEMENT_ALREADY_REQUESTED'; END IF;
        INSERT INTO planning.meter_replacements(order_id,source_unit_id,scrap_event_id,requested_by,reason)
        VALUES(wo.id,src.id,event_id,actor,why) RETURNING * INTO req;
    ELSE
        IF decision='approve' THEN
            SELECT * INTO series FROM engineering.identity_series WHERE code=wo.identity_series_code FOR UPDATE;
            IF NOT FOUND OR series.model_revision_id<>wo.model_revision_id THEN RAISE EXCEPTION 'IDENTITY_SERIES_MODEL_MISMATCH'; END IF;
            IF series.next_base>series.last_base OR length(series.next_base::text)>series.digits THEN RAISE EXCEPTION 'BARCODE_RANGE_EXHAUSTED'; END IF;
            barcode:=series.barcode_prefix||lpad(series.next_base::text,series.digits,'0');
            allocation:=mes.reserve_serials(wo.id,series.serial_namespace,1,k,sha256(convert_to(p::text,'UTF8')));
            UPDATE production.serial_reservations SET state='Bound' WHERE allocation_id=allocation AND state='Reserved' RETURNING * INTO STRICT reservation;
            INSERT INTO production.units(order_id,first_order_id,model_revision_id,route_version_id,primary_barcode,bound_serial,serial_reservation_id)
            VALUES(wo.id,wo.id,src.model_revision_id,src.route_version_id,barcode,reservation.serial,reservation.id) RETURNING id INTO fresh;
            INSERT INTO production.unit_identifiers(unit_id,kind,value) VALUES(fresh,'INNER_CTRL',barcode),(fresh,'METER_SN',reservation.serial);
            INSERT INTO production.unit_events(unit_id,order_id,actor_id,event_kind,reason,detail) VALUES
              (fresh,wo.id,actor,'Registered','Approved replacement',jsonb_build_object('barcode',barcode,'replacement_id',req.id)),
              (fresh,wo.id,actor,'BoundSerial','Approved replacement',jsonb_build_object('serial',reservation.serial,'replacement_id',req.id));
            UPDATE engineering.identity_series SET next_base=next_base+1 WHERE code=series.code;
        END IF;
        UPDATE planning.meter_replacements SET status=CASE WHEN decision='approve' THEN 'Approved' ELSE 'Rejected' END,
          version=version+1,decided_by=actor,decided_at=now(),decision_reason=why,new_unit_id=fresh WHERE id=req.id RETURNING * INTO req;
    END IF;
    RETURN (SELECT to_jsonb(d) FROM planning.meter_replacement_details d WHERE d.id=req.id);
END $$;
