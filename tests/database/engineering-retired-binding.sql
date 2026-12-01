-- Run on a migrated database (0013 or later). All fixtures roll back together.
BEGIN;
SET LOCAL plpgsql.check_asserts = on;
DO $$
DECLARE
    fixture_site smallint;
    fixture_line smallint;
    fixture_model integer;
    model_rev integer;
    historical_wo uuid;
    wo_before jsonb;
    route_before jsonb;
    historical_id integer;
    draft integer;
    step_id integer;
    valid_station integer;
    valid_profile integer;
    stale_station integer;
    retired_profile integer;
    stale jsonb;
    detail jsonb;
    request jsonb;
BEGIN
    INSERT INTO mes.sites(code,name) VALUES ('QA-MIX','Binding regression') RETURNING id INTO fixture_site;
    INSERT INTO mes.lines(site_id,code,name) VALUES (fixture_site,'QA-MIX','Binding regression') RETURNING id INTO fixture_line;
    INSERT INTO mes.stations(site_id,line_id,code,name) VALUES (fixture_site,fixture_line,'QA-MIX-A','Station A') RETURNING id INTO valid_station;
    INSERT INTO mes.stations(site_id,line_id,code,name) VALUES (fixture_site,fixture_line,'QA-MIX-B','Station B') RETURNING id INTO stale_station;
    INSERT INTO engineering.station_operation_profiles(revision,code,operation_mode,execution_owner,content_sha256)
        VALUES(1,'QA-MIX-VALID','MANUAL','AGENT_EXECUTED',sha256('QA')) RETURNING id INTO valid_profile;
    INSERT INTO engineering.station_operation_profiles(revision,code,operation_mode,execution_owner,content_sha256)
        VALUES(1,'QA-MIX-OLD','MANUAL','AGENT_EXECUTED',sha256('QA')) RETURNING id INTO retired_profile;
    UPDATE engineering.station_operation_profiles SET status='Released' WHERE id IN (valid_profile,retired_profile);
    INSERT INTO engineering.product_models(code,name) VALUES ('QA-MIX','Binding regression') RETURNING id INTO fixture_model;
    INSERT INTO engineering.model_revisions(model_id,revision,content_sha256)
        VALUES (fixture_model,1,sha256('QA')) RETURNING id INTO model_rev;
    UPDATE engineering.model_revisions SET status='Released' WHERE id=model_rev;

    historical_id := (engineering.route_draft(jsonb_build_object('model_id',model_rev,'code','QA-MIX'))->>'id')::integer;
    PERFORM engineering.edit_route(jsonb_build_object('route',historical_id,'version',0,'action','add',
        'process',(SELECT id FROM engineering.process_definitions WHERE code='PRC-09')));
    SELECT id INTO STRICT step_id FROM engineering.route_steps WHERE route_version_id=historical_id;
    INSERT INTO engineering.step_station_bindings(route_step_id,station_id,operation_profile_id)
        VALUES(step_id,valid_station,valid_profile),(step_id,stale_station,retired_profile);
    PERFORM engineering.edit_route(jsonb_build_object('route',historical_id,'version',1,'action','release'));
    INSERT INTO planning.production_orders(model_revision_id,route_version_id,planned_qty,material_qty,status,order_no)
        VALUES (model_rev,historical_id,1,1,'Released','WO-QA-MIX') RETURNING id INTO historical_wo;
    SELECT to_jsonb(o) INTO STRICT wo_before FROM planning.production_orders o WHERE id=historical_wo;
    route_before := engineering.route_detail(historical_id);
    draft := (engineering.route_draft(jsonb_build_object('model_id',model_rev,'base',historical_id))->>'id')::integer;
    SELECT id INTO STRICT step_id FROM engineering.route_steps WHERE route_version_id=draft;
    UPDATE engineering.station_operation_profiles SET status='Retired' WHERE id=retired_profile;
    detail := engineering.route_detail(draft);
    SELECT b INTO STRICT stale FROM jsonb_array_elements(detail#>'{steps,0,stations}') b
      WHERE (b->>'station_id')::int=stale_station;
    ASSERT (stale->>'operation_profile_id')::int=retired_profile AND stale->>'profile_code'='QA-MIX-OLD';
    ASSERT stale @> '{"binding_active":true,"active":false}';
    IF to_regclass('engineering.route_binding_state') IS NOT NULL THEN
        ASSERT stale @> '{"station_active":true,"profile_status":"Retired","release_blocker":"STEP_OPERATION_PROFILE_NOT_RELEASED"}';
    END IF;
    RAISE NOTICE 'Detail binding tersimpan = %', stale;
    ASSERT engineering.route_has_station_coverage(draft);
    request := jsonb_build_object('route',draft,'version',detail->'edit_version','action','release');
    BEGIN
        PERFORM engineering.edit_route(request);
        RAISE EXCEPTION 'Unexpected release';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM<>'STEP_OPERATION_PROFILE_NOT_RELEASED' THEN RAISE; END IF;
    END;
    ASSERT engineering.route_detail(draft)=detail;
    PERFORM engineering.edit_route(request || jsonb_build_object('action','unbind','step',step_id,'station',stale_station));
    detail := engineering.route_detail(draft);
    ASSERT (detail->>'edit_version')::int=(request->>'version')::int+1;
    ASSERT (detail#>'{steps,0,stations}') @> jsonb_build_array(jsonb_build_object('station_id',stale_station,'binding_active',false));
    ASSERT (detail#>'{steps,0,stations}') @> jsonb_build_array(jsonb_build_object('station_id',valid_station,'active',true));
    PERFORM engineering.edit_route(request || jsonb_build_object('version',detail->'edit_version'));
    ASSERT engineering.route_detail(draft)->>'status'='Released';
    ASSERT engineering.route_detail(historical_id)=route_before;
    ASSERT (SELECT to_jsonb(o) FROM planning.production_orders o WHERE id=historical_wo)=wo_before;
END $$;
ROLLBACK;
\echo PASS engineering-retired-binding.sql

