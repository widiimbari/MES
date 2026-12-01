-- Run on a private planning-to-delivery demo. No fixtures persist.
BEGIN;
DO $$
DECLARE
  original engineering.route_versions%ROWTYPE;
  draft integer;
  step integer;
  binding record;
  other_profile integer;
  inactive_view boolean;
BEGIN
  SELECT * INTO STRICT original FROM engineering.route_versions WHERE code='DEMO-E2E' AND revision=1;
  -- This independent test also works after later revisions of the demo route exist.
  draft := (engineering.route_draft(jsonb_build_object('model_id',original.model_revision_id,
             'code','QA-STATION-'||uuidv7()))->>'id')::int;
  PERFORM engineering.edit_route(jsonb_build_object('route',draft,'version',0,'action','add',
    'process',(SELECT id FROM engineering.process_definitions WHERE code='PRC-01')));
  SELECT id INTO STRICT step FROM engineering.route_steps WHERE route_version_id=draft;
  SELECT * INTO STRICT binding FROM engineering.station_profile_options ORDER BY station_id,id LIMIT 1;
  INSERT INTO engineering.station_operation_profiles(revision,code,operation_mode,execution_owner,content_sha256)
    VALUES (1,'QA-UNQUALIFIED','MANUAL','AGENT_EXECUTED',sha256('QA')) RETURNING id INTO other_profile;
  UPDATE engineering.station_operation_profiles SET status='Released' WHERE id=other_profile;
  BEGIN
    PERFORM engineering.edit_route(jsonb_build_object('route',draft,'version',1,'step',step,'action','bind',
      'station',binding.station_id,'profile',other_profile));
    RAISE EXCEPTION 'Incompatible pair accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'STATION_PROFILE_INCOMPATIBLE' THEN RAISE; END IF; END;
  PERFORM engineering.edit_route(jsonb_build_object('route',draft,'version',1,'step',step,'action','bind',
    'station',binding.station_id,'profile',binding.id));
  UPDATE mes.stations SET active=false WHERE id=binding.station_id;
  SELECT (engineering.route_detail(draft)#>>'{steps,0,stations,0,active}')::boolean INTO inactive_view;
  IF inactive_view IS DISTINCT FROM false OR engineering.route_has_station_coverage(draft) THEN
    RAISE EXCEPTION 'Draft detail and release coverage must reject the inactive station';
  END IF;
  BEGIN
    PERFORM engineering.edit_route(jsonb_build_object('route',draft,'version',2,'action','release'));
    RAISE EXCEPTION 'Inactive station released';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'REQUIRED_STEP_STATION_MISSING' THEN RAISE; END IF; END;
END $$;
ROLLBACK;
