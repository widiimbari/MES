-- Private unified browser->portal->Rust->PostgreSQL trace seed.
-- Run after the demo dump and current migrations. No operational data.
CREATE SCHEMA IF NOT EXISTS qa_unified_trace;
CREATE TABLE IF NOT EXISTS qa_unified_trace.seed_manifest(
  key text PRIMARY KEY,
  value text NOT NULL
);
DO $$
DECLARE
  route integer;
  disabled_step integer;
  added_step integer;
  prc09 smallint;
  prc10 smallint;
  order_a uuid;
  order_b uuid;
  actor uuid;
  model integer;
BEGIN
  SELECT id INTO STRICT model FROM engineering.model_revisions WHERE id=1 AND status='Released';
  SELECT id INTO STRICT prc09 FROM engineering.process_definitions WHERE code='PRC-09';
  SELECT id INTO STRICT prc10 FROM engineering.process_definitions WHERE code='PRC-10';
  INSERT INTO engineering.route_versions(model_revision_id,revision,code,content_sha256)
    VALUES(model,1,'QA-TRACE-REACT',sha256('QA-TRACE-REACT')) RETURNING id INTO route;
  INSERT INTO engineering.route_steps(route_version_id,process_id,position,enabled)
    VALUES(route,prc09,1,false) RETURNING id INTO disabled_step;
  PERFORM engineering.edit_route(jsonb_build_object('route',route,'version',0,'action','add','process',prc09));
  PERFORM engineering.edit_route(jsonb_build_object('route',route,'version',1,'action','add','process',prc10));
  SELECT id INTO STRICT added_step FROM engineering.route_steps WHERE route_version_id=route AND process_id=prc10;
  IF NOT EXISTS (SELECT FROM engineering.route_steps WHERE id=disabled_step AND enabled)
     OR added_step IS NULL
  THEN RAISE EXCEPTION 'UNIFIED_TRACE_REACTIVATION_OR_ADD_FAILED'; END IF;
  SELECT id INTO STRICT actor FROM mes.users WHERE login_name='demo-ppic';
  order_a := (planning.create_work_order(jsonb_build_object(
    'order_no','QA-TRACE-A','model_revision_id',1,'route_version_id',
    (SELECT route_version_id FROM planning.production_orders WHERE order_no='WO-DEMO-E2E'),
    'identity_series','DEMO-E2E','quantity',1),uuidv7(),actor)->>'id')::uuid;
  order_b := (planning.create_work_order(jsonb_build_object(
    'order_no','QA-TRACE-B','model_revision_id',1,'route_version_id',
    (SELECT route_version_id FROM planning.production_orders WHERE order_no='WO-DEMO-E2E'),
    'identity_series','DEMO-E2E','quantity',1),uuidv7(),actor)->>'id')::uuid;
  INSERT INTO qa_unified_trace.seed_manifest VALUES
    ('route_id',route::text),('disabled_step_id',disabled_step::text),('added_step_id',added_step::text),
    ('wo_a_id',order_a::text),('wo_b_id',order_b::text),('wo_a','QA-TRACE-A'),('wo_b','QA-TRACE-B')
    ON CONFLICT(key) DO UPDATE SET value=excluded.value;
END $$;
