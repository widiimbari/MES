-- Read-only checks on the restored demo database. Any discrepancy stops psql.
DO $test$
DECLARE u record; bad integer;
BEGIN
    IF (SELECT count(*) FROM production.units) <> 98 OR
       (SELECT count(DISTINCT bound_serial) FROM production.units) <> 98 OR
       (SELECT count(DISTINCT primary_barcode) FROM production.units) <> 98 THEN
        RAISE EXCEPTION 'Unexpected inventory or duplicate serial/barcode';
    END IF;
    IF (SELECT count(*) FROM demo_logistics.unit_trace WHERE wo='WO-DEMO-E2E') <> 6 THEN
        RAISE EXCEPTION 'Expected one trace per meter in the delivery order';
    END IF;
    SELECT count(*) INTO bad FROM demo_logistics.unit_trace
    WHERE wo='WO-DEMO-E2E' AND (mr IS DISTINCT FROM 'MR-DEMO-E2E' OR issue_id IS NULL OR receipt_id IS NULL
       OR jsonb_array_length(lots) IS DISTINCT FROM 3 OR jsonb_array_length(station_history) NOT BETWEEN 4 AND 5
       OR packing_no IS NULL OR oqc_result IS DISTINCT FROM 'Pass' OR fg_receipt IS NULL
       OR customer IS DISTINCT FROM 'Demo Utility' OR box IS NULL OR pallet IS NULL
       OR (stage='Delivered') IS DISTINCT FROM (pod_no IS NOT NULL AND received_at IS NOT NULL));
    IF bad <> 0 THEN RAISE EXCEPTION 'Incomplete or inconsistent chain'; END IF;
    IF EXISTS (SELECT 1 FROM demo_logistics.material_usage x
      JOIN production.material_receipt_lines r USING(receipt_id,lot_code)
      GROUP BY r.receipt_id,r.lot_code,r.received HAVING sum(x.quantity) <> r.received) OR
      EXISTS (SELECT 1 FROM demo_logistics.incoming_lots i JOIN warehouse.stock_lots s USING(lot_code)
      WHERE i.quantity <> s.on_hand + (SELECT sum(x.quantity) FROM demo_logistics.material_usage x WHERE x.lot_code=i.lot_code))
    THEN RAISE EXCEPTION 'Incoming, receipt, material consumption and stock do not balance'; END IF;
    IF (SELECT count(*) FROM demo_logistics.unit_trace WHERE stage='Delivered' AND delivery_no='SJ-DEMO-E2E-1' AND pod_no='POD-DEMO-1') <> 2
       OR (SELECT count(*) FROM demo_logistics.unit_trace WHERE stage='Dispatched' AND delivery_no='SJ-DEMO-E2E-2' AND pod_no IS NULL) <> 2
       OR (SELECT count(*) FROM demo_logistics.unit_trace WHERE stage='InStock' AND current_fg_location='FG-A03' AND delivery_no IS NULL) <> 2
       OR EXISTS (SELECT 1 FROM demo_logistics.unit_trace WHERE delivery_no IS NOT NULL AND current_fg_location IS NOT NULL)
       THEN RAISE EXCEPTION 'Shipping and warehouse inventory disagree'; END IF;
    SELECT * INTO STRICT u FROM demo_logistics.unit_trace WHERE barcode='DEMO-E2E-0002';
    IF u.station_history->0->>'outcome' IS DISTINCT FROM 'TEST_NG' OR u.station_history->1->>'outcome' IS DISTINCT FROM 'PASS'
       OR u.defects->0->>'status' IS DISTINCT FROM 'Closed' OR u.defects->0->>'verification_run' IS DISTINCT FROM u.station_history->1->>'run'
       OR u.stage IS DISTINCT FROM 'Delivered' THEN RAISE EXCEPTION 'Repaired unit missing retest or delivery'; END IF;
    IF (SELECT count(*) FROM quality.measurements m JOIN production.process_runs r ON r.id=m.run_id
       JOIN planning.production_orders o ON r.order_id=o.id WHERE o.order_no='WO-DEMO-E2E' AND m.point_code='ACC-100'
       AND m.value_numeric BETWEEN m.lower_limit AND m.upper_limit) <> 6 THEN RAISE EXCEPTION 'Accuracy evidence missing'; END IF;
END $test$;
SELECT stage, count(*) AS meters FROM demo_logistics.unit_trace WHERE wo='WO-DEMO-E2E' GROUP BY stage ORDER BY stage;
