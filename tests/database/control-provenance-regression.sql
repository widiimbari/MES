-- Private regression: legacy Control 3/4 remains readable but is not writable.
BEGIN;
DO $$
DECLARE model integer; rev integer; route integer; step integer; order_step integer; order_process smallint; recipe integer; copied_recipe integer; metadata_recipe integer; order_recipe integer; cross_recipe integer; item bigint; copied_item bigint; point bigint; order_plan jsonb; cross_plan jsonb; message text;
    fixture_site integer; fixture_line integer; fixture_station integer; fixture_station_2 integer; fixture_profile integer;
    before_steps bigint; before_recipes bigint; before_bindings bigint;
    copied_cmd jsonb;
    review_recipe integer;
BEGIN
    INSERT INTO engineering.product_models(code,name) VALUES ('QA-CONTROL-GUARD','Control guard') RETURNING id INTO model;
    INSERT INTO engineering.model_revisions(model_id,revision,status,content_sha256) VALUES (model,1,'Draft',sha256('control')) RETURNING id INTO rev;
    UPDATE engineering.model_revisions SET status='Released' WHERE id=rev;
    INSERT INTO engineering.route_versions(model_revision_id,revision,code,status,content_sha256) VALUES (rev,1,'QA-CONTROL-GUARD','Draft',sha256('route')) RETURNING id INTO route;
    INSERT INTO engineering.recipes(code,name,template_kind) VALUES ('QA-CONTROL-RECIPE','Control recipe','FCT') RETURNING id INTO recipe;
    INSERT INTO engineering.recipe_versions(recipe_id,revision,status,config_mode,content_sha256) VALUES (recipe,1,'Draft','MEASUREMENT',sha256('recipe')) RETURNING id INTO recipe;
    INSERT INTO engineering.test_items(recipe_version_id,evaluator_id,position,required,item_kind,judgement_source,code,label)
      SELECT recipe,id,1,true,'MEASUREMENT','DEVICE','QA-CONTROL-ITEM','Control item'
      FROM engineering.evaluator_defs WHERE code='STATUS_BITMASK_30' LIMIT 1;
    SELECT id INTO item FROM engineering.test_items WHERE recipe_version_id=recipe AND code='QA-CONTROL-ITEM';
    INSERT INTO engineering.test_points(test_item_id,point_code,measurement_kind,unit,lower_limit,upper_limit,conditions)
      VALUES (item,'QA-POINT','NUMERIC','V',0,1,'{}') RETURNING id INTO point;
    UPDATE engineering.test_items SET expected='{"source_item_id":"item-legacy"}'::jsonb WHERE id=item;
    INSERT INTO engineering.recipe_commands(recipe_version_id,test_item_id,position,command_code,delay_ms,timeout_ms,retry_count,port_role,request_template,response_schema)
      VALUES (recipe,item,1,'QA-CMD',12,9000,2,'qa-meta','{"row_id":"row-1","source_id":"source-1","source_item_id":"item-legacy","cmdgroup":0,"group_index":0,"source_order":0,"rule_type":"370001","protocol":"370001","execution_way":"Check","command_title":"QA command","write_data":"","wait_time":"0025","wait_time_unit":null}'::jsonb,'{"qa":"meta"}'::jsonb);
    UPDATE engineering.recipe_versions SET status='Released' WHERE id=recipe;
    copied_recipe:=engineering.copy_recipe(recipe);
    SELECT request_template INTO copied_cmd FROM engineering.recipe_commands WHERE recipe_version_id=copied_recipe;
    SELECT id INTO copied_item FROM engineering.test_items WHERE recipe_version_id=copied_recipe AND code='QA-CONTROL-ITEM';
    IF copied_cmd->>'row_id' <> 'row-1' OR copied_cmd->>'source_id' <> 'source-1' OR copied_cmd->>'source_item_id' <> 'item-legacy'
       OR (SELECT expected->>'source_item_id' FROM engineering.test_items WHERE id=copied_item) <> 'item-legacy'
    THEN RAISE EXCEPTION 'provenance was not preserved by recipe copy'; END IF;
    INSERT INTO engineering.route_steps(route_version_id,recipe_version_id,process_id,flow_control,position)
      SELECT route,recipe,id,1,1 FROM engineering.process_definitions WHERE code='PRC-09';
    SELECT id INTO step FROM engineering.route_steps WHERE route_version_id=route AND position=1;
    INSERT INTO mes.sites(code,name) VALUES ('QA-CONTROL-SITE','Control guard') RETURNING id INTO fixture_site;
    INSERT INTO mes.lines(site_id,code,name) VALUES (fixture_site,'QA-CONTROL-LINE','Control guard') RETURNING id INTO fixture_line;
    INSERT INTO mes.stations(site_id,line_id,code,name) VALUES (fixture_site,fixture_line,'QA-CONTROL-STATION','Control guard') RETURNING id INTO fixture_station;
    INSERT INTO mes.stations(site_id,line_id,code,name) VALUES (fixture_site,fixture_line,'QA-CONTROL-STATION-2','Control guard') RETURNING id INTO fixture_station_2;
    INSERT INTO engineering.station_operation_profiles(revision,code,operation_mode,execution_owner,content_sha256)
      VALUES (1,'QA-CONTROL-PROFILE','MANUAL','AGENT_EXECUTED',sha256('control')) RETURNING id INTO fixture_profile;
    INSERT INTO engineering.step_station_bindings(route_step_id,station_id,operation_profile_id)
      VALUES (step,fixture_station,fixture_profile);
    SELECT (engineering.save_function_plan(jsonb_build_object('route',route,'step',step,'version',0,'action','function_plan','plan',jsonb_build_object(
      'id','QA-META-PLAN','name','QA metadata','english','QA metadata EN','protocol','370001','commands',jsonb_build_array(jsonb_build_object('id','runtime-row-1','values',jsonb_build_object(
        'ID','source-1','source_item_id','item-legacy','CMDGROUP','0','GROUPINDEX','0','Command ID','QA-CMD','Execution Way','Check','Command title','QA command','Write Data','','Wait Time','0025'))),
      'points',jsonb_build_array(),'frames',jsonb_build_array()))))->>'recipe_id' INTO metadata_recipe;
    IF NOT EXISTS (SELECT FROM engineering.recipe_commands WHERE recipe_version_id=metadata_recipe AND delay_ms=12 AND timeout_ms=9000
      AND retry_count=2 AND port_role='qa-meta' AND response_schema='{"qa":"meta"}'::jsonb
      AND request_template->>'row_id'='runtime-row-1' AND request_template->>'source_id'='source-1'
      AND request_template->>'source_item_id'='item-legacy'
      AND test_item_id=(SELECT id FROM engineering.test_items WHERE recipe_version_id=metadata_recipe AND code='QA-CONTROL-ITEM'))
    THEN RAISE EXCEPTION 'metadata provenance or runtime identity was not inherited'; END IF;
    IF NOT EXISTS (SELECT FROM engineering.recipe_commands WHERE recipe_version_id=recipe
      AND request_template->>'row_id'='row-1' AND port_role='qa-meta')
    THEN RAISE EXCEPTION 'source recipe was mutated during inheritance'; END IF;
    UPDATE engineering.route_versions SET edit_version=0 WHERE id=route;
    UPDATE engineering.route_steps SET recipe_version_id=metadata_recipe WHERE id=step;
    UPDATE engineering.route_versions SET edit_version=0 WHERE id=route;
    INSERT INTO engineering.route_steps(route_version_id,process_id,flow_control,position,required_for_completion,enabled,step_settings)
      SELECT route,id,1,2,false,true,'{}'::jsonb FROM engineering.process_definitions WHERE code='PRC-10' RETURNING id,process_id INTO order_step,order_process;
    UPDATE engineering.route_steps SET enabled=false WHERE id=order_step;
    PERFORM engineering.edit_route(jsonb_build_object('route',route,'version',0,'action','add','process',order_process));
    IF (SELECT enabled FROM engineering.route_steps WHERE id=order_step) IS DISTINCT FROM true
       OR (SELECT count(*) FROM engineering.route_steps WHERE route_version_id=route AND process_id=order_process)<>1
    THEN RAISE EXCEPTION 'SUPPORTED_STEP_REACTIVATION_FAILED'; END IF;
    UPDATE engineering.route_versions SET edit_version=0 WHERE id=route;
    order_plan:=jsonb_build_object(
      'id','QA-ORDER-PLAN','name','Ordering contract','english','Ordering contract EN','protocol','370001','commands',jsonb_build_array(
        jsonb_build_object('id','10','source_item_id','ITEM-A','values',jsonb_build_object('ID','SRC-A','source_item_id','ITEM-A','CMDGROUP','0','GROUPINDEX','50','Command ID','QA-A','Execution Way','Run')),
        jsonb_build_object('id','2','source_item_id','ITEM-Z','values',jsonb_build_object('ID','SRC-Z','source_item_id','ITEM-Z','CMDGROUP','0','GROUPINDEX','50','Command ID','QA-B','Execution Way','Run')),
        jsonb_build_object('id','draft-b','values',jsonb_build_object('ID','0001','CMDGROUP','0','GROUPINDEX','50','Command ID','QA-D','Execution Way','Run')),
        jsonb_build_object('id','draft-a','values',jsonb_build_object('ID','9999','CMDGROUP','0','GROUPINDEX','50','Command ID','QA-E','Execution Way','Run')),
        jsonb_build_object('id','1','values',jsonb_build_object('ID','SRC-C','CMDGROUP','1','GROUPINDEX','1','Command ID','QA-C','Execution Way','Run')),
        jsonb_build_object('id','new-row','source_item_id','ITEM-E','values',jsonb_build_object('Command ID','QA-F','Execution Way','Run'))),
      'points',jsonb_build_array(),'frames',jsonb_build_array());
    SELECT (engineering.save_function_plan(jsonb_build_object('route',route,'step',order_step,'version',0,'action','function_plan','plan',order_plan)))->>'recipe_id' INTO order_recipe;
    IF (SELECT array_agg(request_template->>'row_id' ORDER BY position) FROM engineering.recipe_commands WHERE recipe_version_id=order_recipe)
         <> ARRAY['2','10','draft-a','draft-b','1','new-row']
       OR (SELECT array_agg(request_template->>'source_id' ORDER BY position) FROM engineering.recipe_commands WHERE recipe_version_id=order_recipe)
         <> ARRAY['SRC-Z','SRC-A','9999','0001','SRC-C','new-row']
       OR (SELECT array_agg(request_template->>'source_item_id' ORDER BY position) FROM engineering.recipe_commands WHERE recipe_version_id=order_recipe)
         <> ARRAY['ITEM-Z','ITEM-A',NULL,NULL,NULL,'ITEM-E']
    THEN RAISE EXCEPTION 'FUNCTION_PLAN_ORDERING_PROVENANCE_MISMATCH'; END IF;

    cross_plan:=order_plan||jsonb_build_object('copy_provenance',jsonb_build_object(
      'source_plan_id','QA-SOURCE-370043','source_route_id',route,'source_route_revision',1,
      'source_recipe_id',order_recipe,'source_recipe_revision',1,'source_protocol','370043',
      'target_protocol','370001','cross_protocol',true,'review_status','draft_review'));
    BEGIN
        PERFORM engineering.save_function_plan(jsonb_build_object('route',route,'step',order_step,'version',1,'action','function_plan',
          'plan',jsonb_set(cross_plan,'{copy_provenance}',(cross_plan->'copy_provenance')-'source_recipe_revision')));
        RAISE EXCEPTION 'missing copy revision unexpectedly accepted';
    EXCEPTION WHEN raise_exception THEN
        GET STACKED DIAGNOSTICS message=MESSAGE_TEXT;
        IF message <> 'INVALID_FUNCTION_PLAN_COPY_PROVENANCE' THEN RAISE; END IF;
    END;
    SELECT (engineering.save_function_plan(jsonb_build_object('route',route,'step',order_step,'version',1,'action','function_plan','plan',cross_plan)))->>'recipe_id' INTO cross_recipe;
    IF (SELECT parameters->'function_plan'->'copy_provenance'->>'source_protocol' FROM engineering.recipe_versions WHERE id=cross_recipe)<>'370043'
       OR (SELECT parameters->'function_plan'->'copy_provenance'->>'source_route_revision' FROM engineering.recipe_versions WHERE id=cross_recipe)<>'1'
       OR (SELECT parameters->'function_plan'->'copy_provenance'->>'source_recipe_revision' FROM engineering.recipe_versions WHERE id=cross_recipe)<>'1'
       OR (SELECT parameters->'function_plan' ? 'copy_provenance' FROM engineering.recipe_versions WHERE id=order_recipe)
    THEN RAISE EXCEPTION 'FUNCTION_PLAN_COPY_PROVENANCE_NOT_PERSISTED_OR_SOURCE_MUTATED'; END IF;
    BEGIN
        PERFORM engineering.edit_route(jsonb_build_object('route',route,'version',2,'action','release'));
        RAISE EXCEPTION 'cross-protocol release unexpectedly accepted';
    EXCEPTION WHEN raise_exception THEN
        GET STACKED DIAGNOSTICS message=MESSAGE_TEXT;
        IF message <> 'CROSS_PROTOCOL_FUNCTION_PLAN_REVIEW_REQUIRED' THEN RAISE; END IF;
    END;
    -- A draft-review marker is a release blocker even if a direct client lies
    -- about cross_protocol or uses the same protocol on both sides.
    SELECT (engineering.save_function_plan(jsonb_build_object('route',route,'step',order_step,'version',2,'action','function_plan','plan',
      order_plan||jsonb_build_object('copy_provenance',jsonb_build_object(
        'source_plan_id','QA-SOURCE-370001','source_route_id',route,'source_route_revision',1,
        'source_recipe_id',order_recipe,'source_recipe_revision',1,'source_protocol','370001',
        'target_protocol','370001','cross_protocol',false,'review_status','draft_review')))))->>'recipe_id' INTO review_recipe;
    BEGIN
        PERFORM engineering.edit_route(jsonb_build_object('route',route,'version',3,'action','release'));
        RAISE EXCEPTION 'draft-review release unexpectedly accepted';
    EXCEPTION WHEN raise_exception THEN
        GET STACKED DIAGNOSTICS message=MESSAGE_TEXT;
        IF message <> 'CROSS_PROTOCOL_FUNCTION_PLAN_REVIEW_REQUIRED' THEN RAISE; END IF;
    END;
    IF (SELECT status FROM engineering.route_versions WHERE id=route)<>'Draft'
       OR (SELECT status FROM engineering.recipe_versions WHERE id=review_recipe)<>'Draft'
    THEN RAISE EXCEPTION 'draft-review release mutated route or recipe'; END IF;
    UPDATE engineering.recipe_commands SET port_role='qa-source-authority'
      WHERE recipe_version_id=order_recipe AND request_template->>'source_id'='SRC-Z';
    UPDATE engineering.route_versions SET edit_version=0 WHERE id=route;

    -- Simulate a row retained from a pre-guard schema; the new trigger blocks every later write.
    ALTER TABLE engineering.route_steps DISABLE TRIGGER route_step_supported_control;
    ALTER TABLE engineering.route_steps DROP CONSTRAINT route_steps_flow_control_fkey;
    UPDATE engineering.route_steps SET flow_control=3 WHERE id=step;
    ALTER TABLE engineering.route_steps ADD CONSTRAINT route_steps_flow_control_fkey FOREIGN KEY (flow_control) REFERENCES engineering.flow_policies(legacy_code) NOT VALID;
    ALTER TABLE engineering.route_steps ENABLE TRIGGER route_step_supported_control;
    PERFORM engineering.route_detail(route);

    before_steps := (SELECT count(*) FROM engineering.route_steps WHERE route_version_id=route);
    before_recipes := (SELECT count(*) FROM engineering.recipe_versions);
    before_bindings := (SELECT count(*) FROM engineering.step_station_bindings);
    BEGIN
        PERFORM engineering.edit_route(jsonb_build_object('route',route,'version',0,'action','configure','step',step,'control',1,'required',false,'position',1,'recipe',recipe,'procedure','','software',''));
        RAISE EXCEPTION 'legacy configure unexpectedly accepted';
    EXCEPTION WHEN raise_exception THEN
        GET STACKED DIAGNOSTICS message=MESSAGE_TEXT;
        IF message <> 'UNSUPPORTED_FLOW_CONTROL' THEN RAISE; END IF;
    END;
    BEGIN
        PERFORM engineering.edit_route(jsonb_build_object('route',route,'version',0,'action','point','step',step,'item','QA-CONTROL-ITEM','point','QA-POINT','lower',0,'upper',1,'samples',1));
        RAISE EXCEPTION 'legacy point unexpectedly accepted';
    EXCEPTION WHEN raise_exception THEN
        GET STACKED DIAGNOSTICS message=MESSAGE_TEXT;
        IF message <> 'UNSUPPORTED_FLOW_CONTROL' THEN RAISE; END IF;
    END;
    BEGIN
        PERFORM engineering.edit_route(jsonb_build_object('route',route,'version',0,'action','expected','step',step,'item','QA-CONTROL-ITEM','expected','{}'));
        RAISE EXCEPTION 'legacy expected unexpectedly accepted';
    EXCEPTION WHEN raise_exception THEN
        GET STACKED DIAGNOSTICS message=MESSAGE_TEXT;
        IF message <> 'UNSUPPORTED_FLOW_CONTROL' THEN RAISE; END IF;
    END;
    BEGIN
        PERFORM engineering.draft_record_action(jsonb_build_object('source','routes','action','delete','id',step,'version','0'));
        RAISE EXCEPTION 'legacy remove unexpectedly accepted';
    EXCEPTION WHEN raise_exception THEN
        GET STACKED DIAGNOSTICS message=MESSAGE_TEXT;
        IF message <> 'UNSUPPORTED_FLOW_CONTROL' THEN RAISE; END IF;
    END;
    BEGIN
        PERFORM engineering.edit_route(jsonb_build_object('route',route,'version',0,'action','unbind','step',step,'station',fixture_station));
        RAISE EXCEPTION 'legacy unbind unexpectedly accepted';
    EXCEPTION WHEN raise_exception THEN
        GET STACKED DIAGNOSTICS message=MESSAGE_TEXT;
        IF message <> 'UNSUPPORTED_FLOW_CONTROL' THEN RAISE; END IF;
    END;
    BEGIN
        INSERT INTO engineering.step_station_bindings(route_step_id,station_id,operation_profile_id)
          VALUES (step,fixture_station_2,fixture_profile);
        RAISE EXCEPTION 'legacy bind unexpectedly accepted';
    EXCEPTION WHEN raise_exception THEN
        GET STACKED DIAGNOSTICS message=MESSAGE_TEXT;
        IF message <> 'UNSUPPORTED_FLOW_CONTROL' THEN RAISE; END IF;
    END;
    IF (SELECT count(*) FROM engineering.route_steps WHERE route_version_id=route)<>before_steps
       OR (SELECT count(*) FROM engineering.recipe_versions)<>before_recipes
       OR (SELECT count(*) FROM engineering.step_station_bindings)<>before_bindings THEN
        RAISE EXCEPTION 'stale/unsupported mutation left residue';
    END IF;
    BEGIN
        UPDATE engineering.route_versions SET status='Released' WHERE id=route;
        RAISE EXCEPTION 'legacy release unexpectedly accepted';
    EXCEPTION WHEN raise_exception THEN
        GET STACKED DIAGNOSTICS message=MESSAGE_TEXT;
        IF message <> 'UNSUPPORTED_FLOW_CONTROL' THEN RAISE; END IF;
    END;
END;
$$;
ROLLBACK;
