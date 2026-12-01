-- Keep the applied authoring function aligned with the PIMS command tuple.
-- GROUPINDEX is the source order. Execution Order is retained as an MES alias.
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
    INSERT INTO engineering.recipe_commands(recipe_version_id,position,command_code,request_template,test_item_id)
    SELECT rec,row_number() OVER (ORDER BY grp,group_idx,
          CASE WHEN rid~'^[0-9]+$' THEN rid::numeric END NULLS LAST,rid COLLATE "C"),
        v->>'Command ID',jsonb_build_object('row_id',rid,'source_id',coalesce(nullif(v->>'ID',''),rid),'cmdgroup',grp,
          'group_index',group_idx,'source_order',group_idx,'rule_type',rule,
          'protocol',rule,'execution_way',v->>'Execution Way','command_title',v->>'Command title',
          'write_data',coalesce(v->>'Write Data',''),'wait_time',v->>'Wait Time','wait_time_unit',NULL,
          'serial_number',v->>'Serial number','data_length',v->>'Data Length','register_id',v->>'Register ID',
          'register_length',v->>'Register Length','register',v->>'Register','control_id',v->>'Control ID','remark',v->>'Remark'),
        (SELECT ni.id FROM engineering.recipe_commands oc JOIN engineering.test_items oi ON oi.id=oc.test_item_id
            JOIN engineering.test_items ni ON ni.recipe_version_id=rec AND ni.code=oi.code
            WHERE oc.recipe_version_id=origin AND oc.request_template->>'row_id'=rid)
    FROM (SELECT r->>'id' rid,r->'values' v,nullif(r#>>'{values,CMDGROUP}','')::bigint grp,
                coalesce(nullif(r#>>'{values,GROUPINDEX}',''),nullif(r#>>'{values,Execution Order}',''))::bigint group_idx
            FROM jsonb_array_elements(plan->'commands') r) rows;
    UPDATE engineering.route_steps SET recipe_version_id=rec WHERE id=step.id;
    UPDATE engineering.route_versions SET edit_version=edit_version+1 WHERE id=route.id;
    RETURN jsonb_build_object('id',route.id,'step',step.id,'recipe_id',rec,'edit_version',route.edit_version+1);
END $$;
