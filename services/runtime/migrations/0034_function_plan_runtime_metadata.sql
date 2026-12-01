-- Preserve execution metadata when an authoring edit keeps the same command
-- identity and content. New or changed rows receive the schema defaults.
CREATE OR REPLACE FUNCTION engineering.save_function_plan(p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    route engineering.route_versions%ROWTYPE;
    step engineering.route_steps%ROWTYPE;
    plan jsonb:=p->'plan'; grid text; rule text:=plan->>'protocol';
    rec int; family int; origin int;
BEGIN
    SELECT * INTO STRICT route FROM engineering.route_versions WHERE id=(p->>'route')::int FOR UPDATE;
    IF route.status<>'Draft' OR route.edit_version IS DISTINCT FROM (p->>'version')::int THEN
        RAISE EXCEPTION 'ROUTE_VERSION_CONFLICT';
    END IF;
    SELECT * INTO STRICT step FROM engineering.route_steps
      WHERE id=(p->>'step')::int AND route_version_id=route.id AND enabled;
    IF jsonb_typeof(plan->'id') IS DISTINCT FROM 'string' OR jsonb_typeof(plan->'name') IS DISTINCT FROM 'string' OR length(coalesce(plan->>'id','')) NOT BETWEEN 1 AND 128
       OR length(btrim(coalesce(plan->>'name',''))) NOT BETWEEN 1 AND 200
       OR rule IS NULL OR rule NOT IN ('370000','370001','370002','370003','370004','370005','370006','370007','370008','370009','370010','370011','370017','370018','370020','370022','370023','370025','370026','370027','370028','370030','370031','370032','370038','370040','370043') THEN
        RAISE EXCEPTION 'INVALID_FUNCTION_PLAN';
    END IF;
    FOREACH grid IN ARRAY ARRAY['commands','points','frames'] LOOP
        IF jsonb_typeof(plan->grid) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'INVALID_FUNCTION_PLAN'; END IF;
        IF jsonb_array_length(plan->grid)>32767 OR EXISTS (
            SELECT FROM jsonb_array_elements(plan->grid) r WHERE jsonb_typeof(r->'id') IS DISTINCT FROM 'string'
              OR length(btrim(r->>'id')) NOT BETWEEN 1 AND 128 OR jsonb_typeof(r->'values') IS DISTINCT FROM 'object')
          OR EXISTS (SELECT FROM jsonb_array_elements(plan->grid) r GROUP BY r->>'id' HAVING count(*)>1)
        THEN RAISE EXCEPTION 'INVALID_FUNCTION_PLAN'; END IF;
        IF EXISTS (SELECT FROM jsonb_array_elements(plan->grid) r, jsonb_each(r->'values') v WHERE jsonb_typeof(v.value)<>'string')
        THEN RAISE EXCEPTION 'INVALID_FUNCTION_PLAN'; END IF;
    END LOOP;
    IF EXISTS (SELECT FROM jsonb_array_elements(plan->'commands') r
        GROUP BY coalesce(nullif(r#>>'{values,ID}',''),r->>'id') HAVING count(*)>1)
    THEN RAISE EXCEPTION 'INVALID_FUNCTION_PLAN'; END IF;
    IF EXISTS (SELECT FROM jsonb_array_elements(plan->'commands') r, LATERAL (SELECT r->'values' AS v) t
        WHERE coalesce(btrim(v->>'Command ID'),'')='' OR coalesce(v->>'Execution Way','') NOT IN ('Run','Check','Write','Read')
           OR (v ? 'protocol' AND (v->>'protocol')<>rule) OR (v ? 'rule_type' AND (v->>'rule_type')<>rule)
           OR (coalesce(v->>'CMDGROUP','')<>'' AND v->>'CMDGROUP' !~ '^[0-9]{1,15}$')
           OR (coalesce(v->>'GROUPINDEX','')<>'' AND v->>'GROUPINDEX' !~ '^[0-9]{1,15}$')
           OR (coalesce(v->>'Execution Order','')<>'' AND v->>'Execution Order' !~ '^[0-9]{1,15}$'))
    THEN RAISE EXCEPTION 'INVALID_FUNCTION_PLAN'; END IF;
    origin:=step.recipe_version_id;
    IF origin IS NULL THEN
        INSERT INTO engineering.recipes(code,name,template_kind)
          VALUES('PLAN-'||gen_random_uuid(),plan->>'name','CUSTOM') RETURNING id INTO family;
        INSERT INTO engineering.recipe_versions(recipe_id,revision,config_mode)
          VALUES(family,1,'FEATURE_ONLY') RETURNING id INTO rec;
    ELSE
        rec:=engineering.fork_recipe(origin,false);
    END IF;
    IF NOT EXISTS(SELECT FROM engineering.test_items WHERE recipe_version_id=rec) THEN
        INSERT INTO engineering.test_items(recipe_version_id,evaluator_id,position,required,item_kind,judgement_source,code,label,expected)
        SELECT rec,id,1,false,'FEATURE','OPERATOR','MES-SOURCE-MARKER','Source plan record',
               '{"origin":"MES","role":"provenance_only"}'::jsonb
        FROM engineering.evaluator_defs WHERE code='OPERATOR_YES_NO' AND active ORDER BY id LIMIT 1;
        IF NOT FOUND THEN RAISE EXCEPTION 'EVALUATOR_NOT_FOUND'; END IF;
    END IF;
    UPDATE engineering.recipe_versions SET parameters=parameters||jsonb_build_object('function_plan',plan,'rule_type',rule),
      legacy_provenance=coalesce(legacy_provenance,'{}')||jsonb_build_object('source_plan_id',plan->>'id',
        'source_structure',CASE WHEN jsonb_array_length(plan->'points')=0 AND jsonb_array_length(plan->'commands')>0
            THEN 'command_only' ELSE 'plan' END,'source_item_count',jsonb_array_length(plan->'points'),'source_command_count',jsonb_array_length(plan->'commands'))
      WHERE id=rec;
    WITH source_rows AS (
        SELECT r->>'id' AS rid,
               coalesce(nullif(r#>>'{values,ID}',''),r->>'id') AS source_id,
               r->'values' AS vals,
               nullif(r#>>'{values,CMDGROUP}','')::bigint AS grp,
               coalesce(nullif(r#>>'{values,GROUPINDEX}',''),nullif(r#>>'{values,Execution Order}',''))::bigint AS group_idx
        FROM jsonb_array_elements(plan->'commands') r
    ), built AS (
        SELECT source_rows.*, vals->>'Command ID' AS command_code,
               jsonb_build_object('row_id',rid,'source_id',source_id,'cmdgroup',grp,
                 'group_index',group_idx,'source_order',group_idx,'rule_type',rule,
                 'protocol',rule,'execution_way',vals->>'Execution Way','command_title',vals->>'Command title',
                 'write_data',coalesce(vals->>'Write Data',''),'wait_time',vals->>'Wait Time','wait_time_unit',NULL,
                 'serial_number',vals->>'Serial number','data_length',vals->>'Data Length','register_id',vals->>'Register ID',
                 'register_length',vals->>'Register Length','register',vals->>'Register','control_id',vals->>'Control ID','remark',vals->>'Remark') AS request_template
        FROM source_rows
    ), matched AS (
        SELECT b.*, old.id AS old_id, old.delay_ms AS old_delay_ms, old.timeout_ms AS old_timeout_ms,
               old.retry_count AS old_retry_count, old.port_role AS old_port_role,
               old.request_template AS old_request_template, old.response_schema AS old_response_schema
        FROM built b
        LEFT JOIN LATERAL (
            SELECT c.*
            FROM engineering.recipe_commands c
            WHERE c.recipe_version_id=origin
              AND c.command_code=b.command_code
              AND coalesce(nullif(c.request_template->>'source_id',''),c.request_template->>'row_id')=b.source_id
              AND jsonb_build_object(
                    'cmdgroup',c.request_template->>'cmdgroup','group_index',c.request_template->>'group_index',
                    'source_order',c.request_template->>'source_order','rule_type',c.request_template->>'rule_type',
                    'protocol',c.request_template->>'protocol','execution_way',c.request_template->>'execution_way',
                    'command_title',c.request_template->>'command_title','write_data',c.request_template->>'write_data',
                    'wait_time',c.request_template->>'wait_time','wait_time_unit',c.request_template->>'wait_time_unit',
                    'serial_number',c.request_template->>'serial_number','data_length',c.request_template->>'data_length',
                    'register_id',c.request_template->>'register_id','register_length',c.request_template->>'register_length',
                    'register',c.request_template->>'register','control_id',c.request_template->>'control_id',
                    'remark',c.request_template->>'remark') = jsonb_build_object(
                    'cmdgroup',b.request_template->>'cmdgroup','group_index',b.request_template->>'group_index',
                    'source_order',b.request_template->>'source_order','rule_type',b.request_template->>'rule_type',
                    'protocol',b.request_template->>'protocol','execution_way',b.request_template->>'execution_way',
                    'command_title',b.request_template->>'command_title','write_data',b.request_template->>'write_data',
                    'wait_time',b.request_template->>'wait_time','wait_time_unit',b.request_template->>'wait_time_unit',
                    'serial_number',b.request_template->>'serial_number','data_length',b.request_template->>'data_length',
                    'register_id',b.request_template->>'register_id','register_length',b.request_template->>'register_length',
                    'register',b.request_template->>'register','control_id',b.request_template->>'control_id',
                    'remark',b.request_template->>'remark')
            ORDER BY c.id
            LIMIT 1
        ) old ON true
    )
    INSERT INTO engineering.recipe_commands(recipe_version_id,position,command_code,delay_ms,timeout_ms,retry_count,port_role,request_template,response_schema,test_item_id)
    SELECT rec,row_number() OVER (ORDER BY grp,group_idx,
          CASE WHEN rid~'^[0-9]+$' THEN rid::numeric END NULLS LAST,rid COLLATE "C"),
        command_code,
        coalesce(old_delay_ms,0),coalesce(old_timeout_ms,5000),coalesce(old_retry_count,0),old_port_role,
        CASE WHEN old_id IS NULL THEN request_template ELSE old_request_template END,
        coalesce(old_response_schema,'{}'::jsonb),
        (SELECT ni.id FROM engineering.test_items oi JOIN engineering.test_items ni ON ni.recipe_version_id=rec AND ni.code=oi.code
          WHERE oi.id=(SELECT oc.test_item_id FROM engineering.recipe_commands oc
            WHERE oc.recipe_version_id=origin AND oc.request_template->>'row_id'=rid ORDER BY oc.id LIMIT 1))
    FROM matched;
    UPDATE engineering.route_steps SET recipe_version_id=rec WHERE id=step.id;
    UPDATE engineering.route_versions SET edit_version=edit_version+1 WHERE id=route.id;
    RETURN jsonb_build_object('id',route.id,'step',step.id,'recipe_id',rec,'edit_version',route.edit_version+1);
END $$;
