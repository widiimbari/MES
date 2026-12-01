-- Run twice on the same disposable DB: seed on 0023, verify after upgrade.
\set ON_ERROR_STOP on
\if :{?verify_legacy_pass}
DO $$
DECLARE f record; answer record;
BEGIN
  SELECT * INTO STRICT f FROM qa_legacy_step_fixture;
  IF mes.valid_step_pass(f.unit_id,f.step_id) THEN
    RAISE EXCEPTION 'Historical PASS without a recipe still qualifies';
  END IF;
  SELECT * INTO STRICT answer FROM mes.admit_run('QA-OLD-PASS',f.following,f.station,f.agent,f.assignment,f.actor);
  IF answer.admitted OR answer.reason_code IS DISTINCT FROM 'PRIOR_REQUIRED_STEP_MISSING'
     OR (SELECT count(*) FROM production.process_runs WHERE unit_id=f.unit_id) <> 1 THEN
    RAISE EXCEPTION 'Admission crossed an unsupported historical PASS: %',answer;
  END IF;
  IF mes.complete_run(f.run_id,'PASS',sha256('old-pass')) IS DISTINCT FROM 'Accepted' THEN
    RAISE EXCEPTION 'Idempotent replay lost historical verdict';
  END IF;
  IF f.old_run IS DISTINCT FROM (SELECT to_jsonb(r) FROM production.process_runs r WHERE id=f.run_id)
     OR f.old_pass IS DISTINCT FROM (SELECT to_jsonb(p) FROM production.step_passes p WHERE run_id=f.run_id)
     OR f.old_unit IS DISTINCT FROM (SELECT to_jsonb(u) FROM production.units u WHERE id=f.unit_id)
     OR f.old_order IS DISTINCT FROM (SELECT to_jsonb(o) - ARRAY['order_name','order_date','notes','edit_version','attribute_version','attribute_definitions']::text[]
                                      FROM planning.production_orders o WHERE id=f.order_id) THEN
    RAISE EXCEPTION 'Historical facts changed';
  END IF;
  IF NOT EXISTS (
    SELECT FROM qa_legacy_completion history JOIN production.units u ON history.old_unit=to_jsonb(u)
    JOIN production.unit_completions c ON c.unit_id=u.id AND history.old_completion=to_jsonb(c)
    WHERE NOT mes.route_requirements_satisfied(u.id)
  ) THEN RAISE EXCEPTION 'Past completion rewritten or still eligible'; END IF;
  -- A fresh unit on the very same released route is protected by 0024.
  SELECT * INTO STRICT answer FROM mes.admit_run('QA-OLD-ROUTE-NEW-UNIT',f.step_id,f.station,f.agent,f.assignment,f.actor);
  IF NOT answer.admitted THEN RAISE EXCEPTION 'Unexpected first-step refusal: %',answer; END IF;
  BEGIN
    PERFORM mes.complete_run(answer.run_id,'PASS',sha256('new-pass'));
    RAISE EXCEPTION 'New unevaluated PASS accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'REQUIRED_STEP_RECIPE_MISSING' THEN RAISE; END IF;
  END;
  PERFORM mes.complete_run(answer.run_id,'TEST_NG',sha256('new-ng'));
  IF NOT EXISTS(SELECT FROM production.units WHERE primary_barcode='QA-OLD-ROUTE-NEW-UNIT' AND status='AwaitingRepair') THEN
    RAISE EXCEPTION 'Missing NG disposition';
  END IF;
  SELECT * INTO STRICT answer FROM mes.admit_run('QA-OLD-PASS',f.observation,f.station,f.agent,f.assignment,f.actor);
  IF NOT answer.admitted THEN RAISE EXCEPTION 'Observation refused: %',answer; END IF;
  PERFORM mes.complete_run(answer.run_id,'PASS',sha256('observation'));
  IF NOT mes.valid_step_pass(f.unit_id,f.observation) OR mes.route_requirements_satisfied(f.unit_id)
     OR (SELECT current_step_id FROM production.units WHERE id=f.unit_id) IS DISTINCT FROM f.step_id THEN
    RAISE EXCEPTION 'Optional observation changed mandatory progression';
  END IF;
END $$;
\echo PASS: historical verdict and retry preserved, next admission denied, new mandatory PASS rejected, NG and optional observation preserved
\else
DO $$
DECLARE
  site smallint; line smallint; station integer; actor uuid; agent uuid; assignment bigint;
  model integer; rev integer; route integer; profile integer; first_step integer; following integer;
  observation integer; wo uuid; unit_id uuid; run_id uuid; h bytea := sha256('old-pass');
BEGIN
  INSERT INTO mes.sites(code,name) VALUES('QA-HIST','QA') RETURNING id INTO site;
  INSERT INTO mes.lines(site_id,code,name) VALUES(site,'QA','QA') RETURNING id INTO line;
  INSERT INTO mes.stations(site_id,line_id,code,name) VALUES(site,line,'QA-HIST','QA') RETURNING id INTO station;
  INSERT INTO mes.users(login_name,display_name,password_hash) VALUES('qa-hist','QA','$argon2id$v=19$m=65536,t=3,p=4$validhash') RETURNING id INTO actor;
  INSERT INTO mes.station_agents(station_id,code,version,credential_ref) VALUES(station,'QA-HIST','1','vault://fixture') RETURNING id INTO agent;
  INSERT INTO mes.agent_assignments(valid_from,agent_id,station_id,assignment_version)
    VALUES(now()-interval '1 day',agent,station,1) RETURNING id INTO assignment;
  INSERT INTO engineering.product_models(code,name) VALUES('QA-HIST','QA') RETURNING id INTO model;
  INSERT INTO engineering.model_revisions(model_id,revision,program_check_code,content_sha256)
    VALUES(model,1,'QA',h) RETURNING id INTO rev;
  UPDATE engineering.model_revisions SET status='Released' WHERE id=rev;
  INSERT INTO engineering.station_operation_profiles(revision,code,operation_mode,execution_owner,content_sha256)
    VALUES(1,'QA-HIST','MANUAL','AGENT_EXECUTED',h) RETURNING id INTO profile;
  UPDATE engineering.station_operation_profiles SET status='Released' WHERE id=profile;
  INSERT INTO engineering.route_versions(model_revision_id,revision,code,content_sha256)
    VALUES(rev,1,'QA-HIST',h) RETURNING id INTO route;
  INSERT INTO engineering.route_steps(route_version_id,process_id,position,flow_control,required_for_completion)
    SELECT route,id,1,1,true FROM engineering.process_definitions WHERE code='PRC-01' RETURNING id INTO first_step;
  INSERT INTO engineering.route_steps(route_version_id,process_id,position,flow_control,required_for_completion)
    SELECT route,id,2,1,true FROM engineering.process_definitions WHERE code='PRC-02' RETURNING id INTO following;
  INSERT INTO engineering.route_steps(route_version_id,process_id,position,flow_control,required_for_completion)
    SELECT route,id,3,0,false FROM engineering.process_definitions WHERE code='PRC-03' RETURNING id INTO observation;
  INSERT INTO engineering.step_station_bindings(route_step_id,station_id,operation_profile_id)
    VALUES(first_step,station,profile),(following,station,profile),(observation,station,profile);
  UPDATE engineering.route_versions SET status='Released' WHERE id=route;
  INSERT INTO planning.production_orders(model_revision_id,route_version_id,planned_qty,material_qty,status,order_no)
    VALUES(rev,route,3,3,'Released','QA-HIST') RETURNING id INTO wo;
  PERFORM mes.register_order_units(wo,ARRAY['QA-OLD-PASS','QA-OLD-ROUTE-NEW-UNIT','QA-OLD-COMPLETED'],actor);
  SELECT a.run_id INTO STRICT run_id FROM mes.admit_run('QA-OLD-PASS',first_step,station,agent,assignment,actor) a;
  PERFORM mes.complete_run(run_id,'PASS',h);
  SELECT r.unit_id INTO STRICT unit_id FROM production.process_runs r WHERE r.id=run_id;
  IF NOT mes.valid_step_pass(unit_id,first_step) OR NOT (SELECT eligible FROM mes.check_eligibility('QA-OLD-PASS',following,station)) THEN
    RAISE EXCEPTION 'Legacy fixture did not reproduce the original defect';
  END IF;
  CREATE TABLE qa_legacy_step_fixture AS
    SELECT r.id AS run_id,r.unit_id,r.order_id,r.route_step_id AS step_id,following AS following,observation AS observation,
           station AS station,agent AS agent,assignment AS assignment,actor AS actor,
           to_jsonb(r) AS old_run,to_jsonb(p) AS old_pass,to_jsonb(u) AS old_unit,to_jsonb(o) AS old_order
    FROM production.process_runs r JOIN production.step_passes p ON p.run_id=r.id
    JOIN production.units u ON u.id=r.unit_id JOIN planning.production_orders o ON o.id=r.order_id
    WHERE u.primary_barcode='QA-OLD-PASS' AND r.route_step_id=first_step;
  SELECT a.run_id INTO STRICT run_id FROM mes.admit_run('QA-OLD-COMPLETED',first_step,station,agent,assignment,actor) a;
  PERFORM mes.complete_run(run_id,'PASS',h);
  SELECT a.run_id INTO STRICT run_id FROM mes.admit_run('QA-OLD-COMPLETED',following,station,agent,assignment,actor) a;
  PERFORM mes.complete_run(run_id,'PASS',h);
  CREATE TABLE qa_legacy_completion AS
    SELECT to_jsonb(u) AS old_unit,to_jsonb(c) AS old_completion
    FROM production.units u JOIN production.unit_completions c ON c.unit_id=u.id
    WHERE u.primary_barcode='QA-OLD-COMPLETED' AND u.status='Completed' AND mes.route_requirements_satisfied(u.id);
  IF (SELECT count(*) FROM qa_legacy_completion) <> 1 THEN RAISE EXCEPTION 'Missing historical completion'; END IF;
END $$;
\echo Seeded genuine pre-0024 PASS and confirmed next-step eligibility
\endif
