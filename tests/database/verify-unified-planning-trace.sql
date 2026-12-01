-- Read-only checks for the private unified browser -> portal -> Rust -> PostgreSQL fixture.
DO $test$
DECLARE
  route_id integer;
  disabled_id integer;
  added_id integer;
  wo_a uuid;
  wo_b uuid;
BEGIN
  SELECT value::integer INTO STRICT route_id FROM qa_unified_trace.seed_manifest WHERE key='route_id';
  SELECT value::integer INTO STRICT disabled_id FROM qa_unified_trace.seed_manifest WHERE key='disabled_step_id';
  SELECT value::integer INTO STRICT added_id FROM qa_unified_trace.seed_manifest WHERE key='added_step_id';
  SELECT value::uuid INTO STRICT wo_a FROM qa_unified_trace.seed_manifest WHERE key='wo_a_id';
  SELECT value::uuid INTO STRICT wo_b FROM qa_unified_trace.seed_manifest WHERE key='wo_b_id';

  IF wo_a = wo_b THEN RAISE EXCEPTION 'UNIFIED_TRACE_WO_IDENTITIES_NOT_DISTINCT'; END IF;
  IF (SELECT order_no FROM planning.production_orders WHERE id=wo_a) IS DISTINCT FROM 'QA-TRACE-A'
     OR (SELECT order_no FROM planning.production_orders WHERE id=wo_b) IS DISTINCT FROM 'QA-TRACE-B'
  THEN RAISE EXCEPTION 'UNIFIED_TRACE_WO_IDENTITY_MISMATCH'; END IF;
  IF NOT EXISTS (SELECT FROM engineering.route_versions WHERE id=route_id AND code='QA-TRACE-REACT')
  THEN RAISE EXCEPTION 'UNIFIED_TRACE_ROUTE_MISSING'; END IF;
  IF NOT EXISTS (SELECT FROM engineering.route_steps WHERE id=disabled_id AND route_version_id=route_id AND enabled)
  THEN RAISE EXCEPTION 'UNIFIED_TRACE_REACTIVATION_FAILED'; END IF;
  IF NOT EXISTS (SELECT FROM engineering.route_steps WHERE id=added_id AND route_version_id=route_id AND enabled)
  THEN RAISE EXCEPTION 'UNIFIED_TRACE_PROCESS_ADD_FAILED'; END IF;
  IF (SELECT count(*) FROM production.units WHERE order_id IN (wo_a,wo_b)) <> 2
  THEN RAISE EXCEPTION 'UNIFIED_TRACE_SYNTHETIC_UNITS_MISSING'; END IF;
  IF (SELECT count(*) FROM production.units) <> 100
     OR (SELECT count(DISTINCT bound_serial) FROM production.units) <> 100
     OR (SELECT count(DISTINCT primary_barcode) FROM production.units) <> 100
  THEN RAISE EXCEPTION 'UNIFIED_TRACE_INVENTORY_NOT_DETERMINISTIC'; END IF;
END $test$;
SELECT 'PASS unified trace: reactivation, process addition, distinct WO identities, and unique synthetic units' AS result;
