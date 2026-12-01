-- Run after the MES demo dump and migrations 0012+ are installed.
DO $$
DECLARE
    route_id integer;
    step_id integer;
    first_recipe integer;
    second_recipe integer;
    third_recipe integer;
    fallback_recipe integer;
    receipt jsonb;
    plan jsonb;
    command jsonb;
    timeout_value integer;
    delay_value integer;
    retry_value integer;
    port_value text;
    response_value jsonb;
    first_test_item bigint;
    second_test_item bigint;
    first_test_code text;
    second_test_code text;
    first_row_id text;
    second_row_id text;
    second_source_id text;
    fallback_row_id text;
    fallback_source_id text;
    fallback_test_item bigint;
BEGIN
    INSERT INTO engineering.route_versions(model_revision_id,revision,code)
    VALUES (1, (SELECT coalesce(max(revision),0)+1 FROM engineering.route_versions WHERE code='QA-META-INHERIT'), 'QA-META-INHERIT')
    RETURNING id INTO route_id;
    INSERT INTO engineering.route_steps(route_version_id,process_id,flow_control,position,required_for_completion,enabled,step_settings)
    VALUES (route_id,9,1,1,true,true,'{}'::jsonb)
    RETURNING id INTO step_id;

    plan:=jsonb_build_object(
      'id','QA-META-PLAN','name','Initial','english','Initial','protocol','370001',
      'commands',jsonb_build_array(
        jsonb_build_object('id','00002','values',jsonb_build_object('ID','00002','CMDGROUP','0','Execution Order','1','Wait Time','0025','Command ID','QA-REPEAT','Execution Way','Check','Write Data','00042','Command title','Stable command')),
        jsonb_build_object('id','00010','values',jsonb_build_object('ID','00010','CMDGROUP','0','Execution Order','2','Wait Time','0025','Command ID','QA-REPEAT','Execution Way','Check','Write Data','00042','Command title','Stable command'))
      ),
      'points','[]'::jsonb,'frames','[]'::jsonb);
    receipt:=engineering.save_function_plan(jsonb_build_object('route',route_id,'step',step_id,'version',0,'action','function_plan','plan',plan));
    first_recipe:=(SELECT recipe_version_id FROM engineering.route_steps WHERE id=step_id);
    UPDATE engineering.recipe_commands
       SET test_item_id=(SELECT id FROM engineering.test_items WHERE recipe_version_id=first_recipe ORDER BY id LIMIT 1)
     WHERE recipe_version_id=first_recipe AND request_template->>'row_id'='00002';
    SELECT request_template->>'row_id',test_item_id INTO STRICT first_row_id,first_test_item
      FROM engineering.recipe_commands WHERE recipe_version_id=first_recipe AND request_template->>'row_id'='00002';
    IF first_row_id<>'00002' OR first_test_item IS NULL THEN RAISE EXCEPTION 'INITIAL_RUNTIME_ID_LINK_NOT_PERSISTED'; END IF;

    UPDATE engineering.recipe_commands
       SET delay_ms=12,timeout_ms=9000,retry_count=2,port_role='qa-review',
           response_schema='{"synthetic_expected":"00042"}'::jsonb,
           request_template=request_template||'{"synthetic_extension":"00042"}'::jsonb
     WHERE recipe_version_id=first_recipe AND request_template->>'source_id'='00002';
    UPDATE engineering.recipe_commands
       SET delay_ms=7,timeout_ms=7000,retry_count=1,port_role='qa-secondary',
           response_schema='{"synthetic_expected":"00042"}'::jsonb
     WHERE recipe_version_id=first_recipe AND request_template->>'source_id'='00010';

    plan:=jsonb_set(plan,'{name}','"Renamed"'::jsonb);
    plan:=jsonb_set(plan,'{commands,0,values,ID}','"RENAMED-LABEL"'::jsonb);
    receipt:=engineering.save_function_plan(jsonb_build_object('route',route_id,'step',step_id,'version',1,'action','function_plan','plan',plan));
    second_recipe:=(SELECT recipe_version_id FROM engineering.route_steps WHERE id=step_id);
    IF second_recipe=first_recipe THEN RAISE EXCEPTION 'FUNCTION_PLAN_RECIPE_NOT_FORKED'; END IF;

    SELECT c.delay_ms,c.timeout_ms,c.retry_count,c.port_role,c.response_schema
      INTO delay_value,timeout_value,retry_value,port_value,response_value
       FROM engineering.recipe_commands c
      WHERE c.recipe_version_id=second_recipe AND c.request_template->>'row_id'='00002';
    SELECT c.request_template->>'row_id',c.request_template->>'source_id',c.test_item_id,i.code
      INTO STRICT second_row_id,second_source_id,second_test_item,second_test_code
      FROM engineering.recipe_commands c
      LEFT JOIN engineering.test_items i ON i.id=c.test_item_id
     WHERE c.recipe_version_id=second_recipe AND c.request_template->>'row_id'='00002';
    SELECT code INTO STRICT first_test_code FROM engineering.test_items WHERE id=first_test_item;
    IF delay_value<>12 OR timeout_value<>9000 OR retry_value<>2 OR port_value<>'qa-review'
       OR response_value<>'{"synthetic_expected":"00042"}'::jsonb
       OR second_row_id<>'00002' OR second_source_id<>'RENAMED-LABEL' OR second_test_code<>first_test_code
       OR NOT EXISTS (SELECT FROM engineering.recipe_commands c WHERE c.recipe_version_id=second_recipe
                       AND c.request_template->>'row_id'='00002'
                       AND c.request_template->>'synthetic_extension'='00042')
    THEN RAISE EXCEPTION 'FUNCTION_PLAN_RUNTIME_METADATA_NOT_INHERITED row=(%,%,%,%,%,%,%) item_codes=(%,%) response=% synthetic=%',second_row_id,second_source_id,second_test_item,delay_value,timeout_value,retry_value,port_value,first_test_code,second_test_code,response_value,(SELECT count(*) FROM engineering.recipe_commands c WHERE c.recipe_version_id=second_recipe AND c.request_template->>'row_id'='00002' AND c.request_template->>'synthetic_extension'='00042'); END IF;
    SELECT c.delay_ms,c.timeout_ms,c.retry_count,c.port_role
      INTO delay_value,timeout_value,retry_value,port_value
      FROM engineering.recipe_commands c
     WHERE c.recipe_version_id=second_recipe AND c.request_template->>'source_id'='00010';
    IF delay_value<>7 OR timeout_value<>7000 OR retry_value<>1 OR port_value<>'qa-secondary'
    THEN RAISE EXCEPTION 'FUNCTION_PLAN_SECOND_ROW_METADATA_NOT_INHERITED'; END IF;
    IF NOT EXISTS (SELECT FROM engineering.recipe_commands c WHERE c.recipe_version_id=second_recipe
                   AND c.request_template->>'row_id'='00002' AND c.request_template->>'wait_time'='0025')
    THEN RAISE EXCEPTION 'FUNCTION_PLAN_WAITTIME_NOT_PRESERVED'; END IF;

    plan:=jsonb_set(plan,'{commands,0,id}','"runtime-00002"'::jsonb);
    receipt:=engineering.save_function_plan(jsonb_build_object('route',route_id,'step',step_id,'version',2,'action','function_plan','plan',plan));
    fallback_recipe:=(SELECT recipe_version_id FROM engineering.route_steps WHERE id=step_id);
    SELECT c.request_template->>'row_id',c.request_template->>'source_id',c.test_item_id
      INTO STRICT fallback_row_id,fallback_source_id,fallback_test_item
      FROM engineering.recipe_commands c
     WHERE c.recipe_version_id=fallback_recipe AND c.request_template->>'row_id'='runtime-00002';
    IF fallback_row_id<>'runtime-00002' OR fallback_source_id<>'RENAMED-LABEL'
       OR fallback_test_item IS NULL
       OR (SELECT delay_ms FROM engineering.recipe_commands WHERE recipe_version_id=fallback_recipe AND request_template->>'row_id'='runtime-00002')<>12
       OR (SELECT timeout_ms FROM engineering.recipe_commands WHERE recipe_version_id=fallback_recipe AND request_template->>'row_id'='runtime-00002')<>9000
       OR (SELECT retry_count FROM engineering.recipe_commands WHERE recipe_version_id=fallback_recipe AND request_template->>'row_id'='runtime-00002')<>2
       OR (SELECT port_role FROM engineering.recipe_commands WHERE recipe_version_id=fallback_recipe AND request_template->>'row_id'='runtime-00002')<>'qa-review'
       OR (SELECT code FROM engineering.test_items WHERE id=fallback_test_item) IS DISTINCT FROM first_test_code
    THEN RAISE EXCEPTION 'FUNCTION_PLAN_ROW_ID_FALLBACK_METADATA_NOT_PRESERVED'; END IF;

    command:=jsonb_build_object('id','00099','values',jsonb_build_object('CMDGROUP','0','Execution Order','3','Wait Time','0025','Command ID','QA-REPEAT','Execution Way','Check','Write Data','00042','Command title','Stable command'));
    plan:=jsonb_set(plan,'{commands}',(plan->'commands')||jsonb_build_array(command));
    receipt:=engineering.save_function_plan(jsonb_build_object('route',route_id,'step',step_id,'version',3,'action','function_plan','plan',plan));
    third_recipe:=(SELECT recipe_version_id FROM engineering.route_steps WHERE id=step_id);
    SELECT c.delay_ms,c.timeout_ms,c.retry_count,c.port_role,c.response_schema
      INTO delay_value,timeout_value,retry_value,port_value,response_value
      FROM engineering.recipe_commands c
      WHERE c.recipe_version_id=third_recipe AND c.request_template->>'source_id'='00099';
    IF delay_value<>0 OR timeout_value<>5000 OR retry_value<>0 OR port_value IS NOT NULL OR response_value<>'{}'::jsonb
    THEN RAISE EXCEPTION 'FUNCTION_PLAN_NEW_ROW_INHERITED_METADATA'; END IF;
    SELECT c.delay_ms,c.timeout_ms,c.retry_count
      INTO delay_value,timeout_value,retry_value
      FROM engineering.recipe_commands c
      WHERE c.recipe_version_id=first_recipe AND c.request_template->>'source_id'='00002';
    IF delay_value<>12 OR timeout_value<>9000 OR retry_value<>2
    THEN RAISE EXCEPTION 'FUNCTION_PLAN_SOURCE_RECIPE_CHANGED'; END IF;
    RAISE NOTICE 'PASS runtime metadata inheritance, repeated command IDs, raw WAITTIME 0025, and new-row defaults';
END $$;
