-- Run after function-plan-calibration.sql on a private planning-to-delivery database.
DO $seed$
DECLARE base engineering.route_versions%ROWTYPE; dst int; st record; src engineering.recipe_versions%ROWTYPE;
   rv int; n int; variant text; child bigint; wo uuid; actor uuid; stage int; mode text;
BEGIN
   IF current_database()<>'funcaudit' THEN RAISE EXCEPTION 'Private funcaudit database required'; END IF;
   SELECT * INTO STRICT base FROM engineering.route_versions WHERE code='QA-FUNC-CHAIN';
   SELECT id INTO STRICT actor FROM mes.users WHERE login_name='demo-ppic';
   FOREACH variant IN ARRAY ARRAY['EVAL','NOEVAL','CONTROL2','CONTROL3','CONTROL4','BADPROTO','NOCHECK','BADPIN'] LOOP
     dst:=(engineering.route_draft(jsonb_build_object('code','QA-ST-'||variant,'model_id',base.model_revision_id))->>'id')::int;
     FOR st IN SELECT s.*,b.station_id,b.operation_profile_id FROM engineering.route_steps s
         JOIN engineering.step_station_bindings b ON b.route_step_id=s.id WHERE s.route_version_id=base.id ORDER BY s.position LOOP
       rv:=st.recipe_version_id;
       IF st.position=1 THEN
         SELECT * INTO STRICT src FROM engineering.recipe_versions WHERE id=rv;
         INSERT INTO engineering.recipe_versions(recipe_id,revision,config_mode,parameters)
         SELECT src.recipe_id,max(revision)+1,src.config_mode,src.parameters||'{"station_command_plan":true}'::jsonb ||
             CASE WHEN variant='NOEVAL' THEN '{}'::jsonb ELSE '{"command_evaluator":"fixture-ack-check-v1"}'::jsonb END
         FROM engineering.recipe_versions WHERE recipe_id=src.recipe_id RETURNING id INTO rv;
         IF variant='BADPIN' THEN
           UPDATE engineering.recipe_versions
              SET parameters=jsonb_set(parameters,'{execution_profile,executor_version}','"fixture-2"')
            WHERE id=rv;
         END IF;
         INSERT INTO engineering.recipe_commands(recipe_version_id,position,command_code,request_template)
           SELECT rv,c.position,c.command_code,c.request_template||jsonb_build_object('wait_time','0025',
             'protocol',CASE WHEN variant='BADPROTO' AND c.position=2 THEN '370018' ELSE '370001' END,
             'execution_way',CASE WHEN variant='NOCHECK' THEN 'Run' WHEN c.position IN (1,2,3,4,10,11) THEN 'Run'
                 WHEN c.position IN (6,7,12,14,19,23,24) THEN 'Check' ELSE 'Write' END)
           FROM engineering.recipe_commands c WHERE c.recipe_version_id=src.id ORDER BY c.position DESC;
       ELSIF st.position=2 AND variant='EVAL' THEN
         rv:=engineering.copy_recipe(rv);
         SELECT id INTO STRICT child FROM engineering.test_items WHERE recipe_version_id=rv AND trigger_mode='AFTER_ITEM_OK';
         -- Deliberately attach the last synthetic row to a dependent item to exercise the live dispatch gate.
         UPDATE engineering.recipe_commands SET test_item_id=child WHERE recipe_version_id=rv AND position=3;
       END IF;
       INSERT INTO engineering.route_steps(route_version_id,recipe_version_id,process_id,flow_control,position)
         VALUES(dst,rv,st.process_id,CASE WHEN st.position=1 AND variant='CONTROL2' THEN 2 ELSE 1 END,st.position) RETURNING id INTO stage;
       INSERT INTO engineering.step_station_bindings VALUES(stage,st.station_id,st.operation_profile_id,true);
      END LOOP;
      PERFORM engineering.edit_route(jsonb_build_object('route',dst,'version',0,'action','release'));
      wo:=(planning.create_work_order(jsonb_build_object('order_no','QA-ST-'||variant,'quantity',CASE WHEN variant='EVAL' THEN 6 ELSE 1 END,
        'identity_series','DEMO-E2E','model_revision_id',base.model_revision_id,'route_version_id',dst),uuidv7(),actor)->>'id')::uuid;
      UPDATE planning.production_orders SET status='Released' WHERE id=wo;
      IF variant IN ('CONTROL3','CONTROL4') THEN
        -- Preserve the historical row and its active binding while simulating
        -- a pre-0040 released WO. The transaction-scoped NOT VALID FK keeps
        -- this fixture isolated from production eligibility constraints.
        ALTER TABLE engineering.route_steps DISABLE TRIGGER child_guard_trg;
        ALTER TABLE engineering.route_steps DISABLE TRIGGER route_step_supported_control;
        ALTER TABLE engineering.route_steps DROP CONSTRAINT route_steps_flow_control_fkey;
        UPDATE engineering.route_steps SET flow_control=CASE WHEN variant='CONTROL3' THEN 3 ELSE 4 END
         WHERE route_version_id=dst AND position=1;
        ALTER TABLE engineering.route_steps ADD CONSTRAINT route_steps_flow_control_fkey
          FOREIGN KEY (flow_control) REFERENCES engineering.flow_policies(legacy_code) NOT VALID;
        ALTER TABLE engineering.route_steps ENABLE TRIGGER child_guard_trg;
        ALTER TABLE engineering.route_steps ENABLE TRIGGER route_step_supported_control;
      END IF;
   END LOOP;
END $seed$;

UPDATE mes.station_agents a SET local_bindings=local_bindings||jsonb_build_object('fixture_station',jsonb_build_object(
  'driver_id',op.driver_package_id,'adapter',op.connection_settings->'adapter','bench_id','QA-BENCH-'||a.station_id,
  'capability',coalesce(op.connection_settings->>'required_bench','COMMS_ONLY')))
FROM engineering.step_station_bindings b JOIN engineering.route_steps s ON s.id=b.route_step_id
JOIN engineering.route_versions v ON v.id=s.route_version_id AND v.code='QA-ST-EVAL' AND s.position<=2
JOIN engineering.station_operation_profiles op ON op.id=b.operation_profile_id
WHERE a.station_id=b.station_id;

WITH units AS (SELECT u.*,row_number() OVER(PARTITION BY o.id ORDER BY u.primary_barcode) AS slot
 FROM production.units u JOIN planning.production_orders o ON o.id=u.order_id WHERE o.order_no LIKE 'QA-ST-%')
INSERT INTO production.station_fixture_cases(unit_id,agent_id,step_id,responses,observations)
SELECT u.id,a.id,s.id,coalesce((SELECT jsonb_object_agg(c.request_template->>'row_id',jsonb_build_object('ok',true,
  'observed',CASE WHEN s.position=1 AND u.slot=2 AND c.position=12 THEN '42' ELSE '00042' END))
  FROM engineering.recipe_commands c WHERE c.recipe_version_id=s.recipe_version_id AND NOT(s.position=1 AND u.slot=3 AND c.position=12)),'{}'),
  CASE WHEN s.position=2 THEN jsonb_build_object('QA-REPLY',CASE WHEN u.slot=5 THEN '42' ELSE '00042' END,
       'QA-REFERENCE',CASE WHEN u.slot=4 THEN 1.25 ELSE 0.25 END) ELSE '{}' END
FROM units u JOIN engineering.route_steps s ON s.route_version_id=u.route_version_id AND s.position<=2
JOIN engineering.step_station_bindings b ON b.route_step_id=s.id JOIN mes.station_agents a ON a.station_id=b.station_id;
