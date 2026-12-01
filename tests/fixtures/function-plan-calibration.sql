-- Isolated funcaudit database only. Fresh migrated planning-to-delivery copy.
DO $seed$
DECLARE
    template engineering.route_versions%ROWTYPE; route int; rec int; rv int; s int;
    stage int; st int; mod_id int; actor uuid; prof int; drv int; parent_item bigint; child bigint;
    ids int[]; n int; rule text; kind text; evaluator int; mode text; step_id int; wo uuid;
BEGIN
    IF current_database() <> 'funcaudit' THEN RAISE EXCEPTION 'Private funcaudit database required'; END IF;
    SELECT * INTO STRICT template FROM engineering.route_versions WHERE code='DEMO-E2E' AND revision=1;
    SELECT id INTO STRICT actor FROM mes.users WHERE login_name='demo-ppic';
    route := (engineering.route_draft(jsonb_build_object('model_id',template.model_revision_id,'code','QA-FUNC-CHAIN'))->>'id')::int;
    FOR stage IN 1..3 LOOP
        SELECT id INTO STRICT st FROM mes.stations WHERE code=(ARRAY['BENCH-PRC-09','BENCH-PRC-15','BENCH-PRC-19'])[stage];
        SELECT id INTO STRICT mod_id FROM engineering.process_definitions WHERE code=(ARRAY['PRC-09','PRC-10','PRC-19'])[stage];
        IF stage=3 THEN
            SELECT operation_profile_id INTO STRICT prof FROM engineering.step_station_bindings b JOIN engineering.route_steps s0
                ON s0.id=b.route_step_id WHERE s0.route_version_id=template.id AND b.station_id=st;
            rv:=NULL;
        ELSE
            rule:=(ARRAY['370001','370018'])[stage]; kind:=(ARRAY['FCT','CALIBRATION'])[stage];
            INSERT INTO mes.driver_packages(code,version,architecture,package_sha256,artifact_ref)
              VALUES ('QA-'||kind,'fixture-1','any',sha256(convert_to(kind,'UTF8')),'inert-fixture') RETURNING id INTO drv;
            UPDATE mes.driver_packages SET status='Released' WHERE id=drv;
            INSERT INTO engineering.station_operation_profiles(code,revision,operation_mode,execution_owner,driver_package_id,
                   transport,connection_settings,content_sha256)
              VALUES ('QA-'||kind,1,'MANUAL','AGENT_EXECUTED',drv,'SIMULATED',jsonb_build_object(
                'adapter', (ARRAY['fixture-iec-v1','fixture-dlms-e-encrypted-v1'])[stage],
                'required_bench',CASE WHEN stage=2 THEN 'REFERENCE_ERROR' END,'port','INERT'),sha256(convert_to(kind,'UTF8'))) RETURNING id INTO prof;
            UPDATE engineering.station_operation_profiles SET status='Released' WHERE id=prof;
            INSERT INTO engineering.recipes(code,name,template_kind) VALUES ('QA-FUNC-'||kind,'Synthetic '||kind,kind) RETURNING id INTO rec;
            INSERT INTO engineering.recipe_versions(recipe_id,revision,config_mode,parameters)
              VALUES (rec,1,CASE WHEN stage=1 THEN 'FEATURE_ONLY' ELSE 'MEASUREMENT' END,jsonb_build_object('rule_type',rule,
                  'execution_profile',jsonb_build_object('executor','inert-replay','executor_version','fixture-1',
                      'adapter',(ARRAY['fixture-iec-v1','fixture-dlms-e-encrypted-v1'])[stage],
                      'profile_id',prof,'profile_revision',1,'driver_id',drv,'driver_version','fixture-1'))) RETURNING id INTO rv;
            SELECT id INTO STRICT evaluator FROM engineering.evaluator_defs WHERE code='EXACT_TEXT_MATCH' AND active LIMIT 1;
            INSERT INTO engineering.test_items(recipe_version_id,evaluator_id,position,item_kind,code,label,expected,judgement_source)
              VALUES(rv,evaluator,CASE WHEN stage=2 THEN 5 ELSE 1 END,'FEATURE','QA-REPLY','Synthetic exact response','{"text":"00042"}','RULE') RETURNING id INTO parent_item;
            IF stage=2 THEN
                SELECT id INTO STRICT evaluator FROM engineering.evaluator_defs WHERE code='NUMERIC_BOUND' AND active LIMIT 1;
                INSERT INTO engineering.test_items(recipe_version_id,evaluator_id,position,item_kind,code,label,
                        judgement_source,depends_on_item_id,trigger_mode)
                  VALUES(rv,evaluator,10,'MEASUREMENT','QA-REFERENCE','Synthetic signed error','RULE',parent_item,'AFTER_ITEM_OK') RETURNING id INTO child;
                INSERT INTO engineering.test_points(test_item_id,point_code,measurement_kind,unit,lower_limit,upper_limit)
                  VALUES(child,'QA-ERR','ACTIVE_ENERGY_ERROR','%',-1,1);
            END IF;
            ids:=CASE WHEN stage=1 THEN ARRAY[0,2,4,6,8,10,12,14,16,18,20,22,24,26,28,32,34,36,37,38,40,42,44,46,50] ELSE ARRAY[3,5,10] END;
            FOR n IN REVERSE cardinality(ids)..1 LOOP
                mode:=CASE WHEN n%3=0 OR n=cardinality(ids) THEN 'Check' WHEN n%3=1 THEN 'Run' ELSE 'Write' END;
                INSERT INTO engineering.recipe_commands(recipe_version_id,test_item_id,position,command_code,request_template)
                  VALUES(rv,NULL,n,CASE WHEN stage=1 AND ids[n] IN (22,46) THEN 'QA-DUP' ELSE 'QA-'||ids[n] END,
                    jsonb_build_object('source_order',ids[n],'cmdgroup',0,'row_id',CASE WHEN stage=2 THEN (ARRAY['qa-411315','qa-411317','qa-411316'])[n] ELSE 'q'||n END,'serial_number','src-'||n,
                      'protocol',rule,'execution_way',mode,'write_data','00042','wait_time',0,'wait_time_unit',null));
            END LOOP;
        END IF;
        INSERT INTO engineering.route_steps(route_version_id,process_id,recipe_version_id,position,flow_control)
          VALUES(route,mod_id,rv,stage,1) RETURNING id INTO step_id;
        INSERT INTO engineering.step_station_bindings VALUES(step_id,st,prof,true);
    END LOOP;
    PERFORM engineering.edit_route(jsonb_build_object('route',route,'version',0,'action','release'));
    wo:=(planning.create_work_order(jsonb_build_object('order_no','QA-FUNC-CHAIN','quantity',6,'identity_series','DEMO-E2E',
             'model_revision_id',template.model_revision_id,'route_version_id',route),uuidv7(),actor)->>'id')::uuid;
    UPDATE planning.production_orders SET status='Released' WHERE id=wo;
END $seed$;
