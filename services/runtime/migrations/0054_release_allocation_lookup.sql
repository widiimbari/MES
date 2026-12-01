-- Probe a unique reservation for each locked unit. Rejoining two unindexed CTEs
-- could compare every unit to every reservation immediately after a restore.
CREATE OR REPLACE FUNCTION planning.release_work_order(p_order uuid, p_version integer)
RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
    wo planning.production_orders%ROWTYPE;
    allocated integer;
    complete integer;
BEGIN
    IF p_version IS NULL OR p_version < 0 THEN RAISE EXCEPTION 'INVALID_WORK_ORDER'; END IF;
    SELECT * INTO STRICT wo FROM planning.production_orders WHERE id=p_order FOR UPDATE;
    IF wo.status <> 'Draft' THEN RAISE EXCEPTION 'WORK_ORDER_NOT_DRAFT'; END IF;
    IF wo.edit_version <> p_version THEN RAISE EXCEPTION 'RECORD_CHANGED'; END IF;
    IF coalesce(wo.planned_qty,0) <= 0 THEN RAISE EXCEPTION 'WORK_ORDER_ALLOCATION_INCOMPLETE'; END IF;
    PERFORM 1 FROM engineering.model_revisions WHERE id=wo.model_revision_id AND status='Released' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'MODEL_NOT_RELEASED'; END IF;
    PERFORM 1 FROM engineering.route_versions WHERE id=wo.route_version_id AND model_revision_id=wo.model_revision_id AND status='Released' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'ROUTE_NOT_RELEASED_FOR_MODEL'; END IF;

    WITH units AS (
        SELECT serial_reservation_id,bound_serial,primary_barcode,model_revision_id,route_version_id
        FROM production.units WHERE order_id=wo.id ORDER BY id FOR SHARE
    )
    SELECT count(*),count(b.id) FILTER (WHERE u.model_revision_id=wo.model_revision_id
        AND u.route_version_id=wo.route_version_id AND btrim(u.primary_barcode)<>'' AND btrim(u.bound_serial)<>'')
    INTO allocated,complete FROM (SELECT * FROM units ORDER BY serial_reservation_id) u
    LEFT JOIN LATERAL (
        SELECT r.id FROM production.serial_reservations r WHERE r.id=u.serial_reservation_id
            AND r.order_id=wo.id AND r.state='Bound' AND r.serial=u.bound_serial FOR SHARE
    ) b ON true;
    IF allocated <> wo.planned_qty OR complete <> allocated THEN RAISE EXCEPTION 'WORK_ORDER_ALLOCATION_INCOMPLETE'; END IF;

    UPDATE planning.production_orders SET status='Released',edit_version=edit_version+1 WHERE id=wo.id
    RETURNING * INTO wo;
    RETURN jsonb_build_object('id',wo.id,'order_no',wo.order_no,'status',wo.status,'version',wo.edit_version);
END $$;
