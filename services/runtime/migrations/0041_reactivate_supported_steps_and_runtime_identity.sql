-- Follow-up to 0040: restore a supported step already present in a Draft route
-- instead of attempting a duplicate insert. Runtime row identity is also
-- rewritten when 0039 inherits execution metadata from an older command row.

CREATE OR REPLACE FUNCTION engineering.edit_route_configuration(p jsonb)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r engineering.route_versions%ROWTYPE; s engineering.route_steps%ROWTYPE;
    rec integer; item bigint; state_ text; recipe_row record; cfg jsonb; action text := p->>'action';
BEGIN
    SELECT * INTO STRICT r FROM engineering.route_versions WHERE id=(p->>'route')::int FOR UPDATE;
    IF r.status<>'Draft' OR r.edit_version IS DISTINCT FROM (p->>'version')::int THEN RAISE EXCEPTION 'ROUTE_VERSION_CONFLICT'; END IF;
    IF action IN ('configure','point','expected') THEN
        SELECT * INTO STRICT s FROM engineering.route_steps WHERE id=(p->>'step')::int AND route_version_id=r.id AND enabled;
        IF s.flow_control NOT IN (0,1,2) THEN RAISE EXCEPTION 'UNSUPPORTED_FLOW_CONTROL'; END IF;
    END IF;
    IF action='release' THEN
        FOR recipe_row IN SELECT DISTINCT v.id FROM engineering.route_steps s1 JOIN engineering.recipe_versions v
            ON v.id=s1.recipe_version_id WHERE s1.route_version_id=r.id AND s1.enabled AND v.status='Draft' ORDER BY v.id LOOP
            UPDATE engineering.recipe_versions SET status='Released',content_sha256=sha256(convert_to(engineering.recipe_detail(recipe_row.id)::text,'UTF8'))
                WHERE id=recipe_row.id;
        END LOOP;
        UPDATE engineering.route_versions SET status='Released',content_sha256=sha256(convert_to(engineering.route_detail(r.id)::text,'UTF8'))
            WHERE id=r.id;
    ELSIF action='add' THEN
        UPDATE engineering.route_steps
           SET enabled=true
         WHERE route_version_id=r.id AND process_id=(p->>'process')::int
           AND NOT enabled AND flow_control IN (0,1,2);
        IF FOUND THEN
            UPDATE engineering.route_versions SET edit_version=edit_version+1 WHERE id=r.id;
            RETURN jsonb_build_object('id',r.id);
        END IF;
        IF EXISTS (
            SELECT FROM engineering.route_steps
             WHERE route_version_id=r.id AND process_id=(p->>'process')::int
               AND NOT enabled AND flow_control NOT IN (0,1,2)
        ) THEN RAISE EXCEPTION 'UNSUPPORTED_FLOW_CONTROL'; END IF;
        INSERT INTO engineering.route_steps(route_version_id,process_id,position)
        VALUES (r.id,(p->>'process')::int,(SELECT coalesce(max(position),0)+1 FROM engineering.route_steps WHERE route_version_id=r.id));
    ELSE
        IF action NOT IN ('configure','point','expected') THEN RAISE EXCEPTION 'INVALID_ROUTE'; END IF;
        IF action='configure' THEN
            rec:=(p->>'recipe')::int;
            IF rec IS NOT NULL AND rec IS DISTINCT FROM s.recipe_version_id THEN
                PERFORM 1 FROM engineering.recipe_versions WHERE id=rec AND status='Released';
                IF NOT FOUND THEN RAISE EXCEPTION 'STEP_RECIPE_NOT_RELEASED'; END IF;
            END IF;
            IF length(p->>'procedure')>100 OR length(p->>'software')>160 THEN RAISE EXCEPTION 'INVALID_ROUTE'; END IF;
            UPDATE engineering.route_steps SET recipe_version_id=rec,flow_control=(p->>'control')::int,
                required_for_completion=(p->>'required')::boolean,position=(p->>'position')::int,
                step_settings=s.step_settings||jsonb_build_object('procedure',btrim(p->>'procedure'),'function_software',btrim(p->>'software'))
                WHERE id=s.id;
        ELSE
            SELECT status INTO STRICT state_ FROM engineering.recipe_versions WHERE id=s.recipe_version_id;
            rec:=s.recipe_version_id;
            IF state_='Released' THEN
                rec:=engineering.copy_recipe(rec);
                UPDATE engineering.route_steps SET recipe_version_id=rec WHERE id=s.id;
            END IF;
            SELECT id INTO STRICT item FROM engineering.test_items WHERE recipe_version_id=rec AND code=p->>'item';
            IF action='point' THEN
                UPDATE engineering.test_points SET lower_limit=(p->>'lower')::numeric,
                    upper_limit=(p->>'upper')::numeric,sample_count=(p->>'samples')::int
                    WHERE test_item_id=item AND point_code=p->>'point';
                IF NOT FOUND THEN RAISE EXCEPTION 'POINT_NOT_FOUND'; END IF;
            ELSE
                cfg:=p->'expected';
                IF jsonb_typeof(cfg) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'INVALID_EXPECTED'; END IF;
                UPDATE engineering.test_items SET expected=cfg WHERE id=item;
            END IF;
        END IF;
    END IF;
    IF action<>'release' THEN UPDATE engineering.route_versions SET edit_version=edit_version+1 WHERE id=r.id; END IF;
    RETURN jsonb_build_object('id',r.id);
END $$;

CREATE OR REPLACE FUNCTION engineering.save_function_plan(p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    route engineering.route_versions%ROWTYPE;
    step engineering.route_steps%ROWTYPE;
    plan jsonb:=p->'plan'; grid text; rule text:=plan->>'protocol';
    rec int; family int; origin int;
BEGIN
    SELECT * INTO STRICT route FROM engineering.route_versions WHERE id=(p->>'route')::int FOR UPDATE;
    IF route.status<>'Draft' OR route.edit_version IS DISTINCT FROM (p->>'version')::int THEN RAISE EXCEPTION 'ROUTE_VERSION_CONFLICT'; END IF;
    SELECT * INTO STRICT step FROM engineering.route_steps WHERE id=(p->>'step')::int AND route_version_id=route.id AND enabled;
    IF jsonb_typeof(plan->'id') IS DISTINCT FROM 'string' OR jsonb_typeof(plan->'name') IS DISTINCT FROM 'string' OR length(coalesce(plan->>'id','')) NOT BETWEEN 1 AND 128
       OR length(btrim(coalesce(plan->>'name',''))) NOT BETWEEN 1 AND 200
       OR rule IS NULL OR rule NOT IN ('370000','370001','370002','370003','370004','370005','370006','370007','370008','370009','370010','370011','370017','370018','370020','370022','370023','370025','370026','370027','370028','370030','370031','370032','370038','370040','370043') THEN RAISE EXCEPTION 'INVALID_FUNCTION_PLAN'; END IF;
    FOREACH grid IN ARRAY ARRAY['commands','points','frames'] LOOP
        IF jsonb_typeof(plan->grid) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'INVALID_FUNCTION_PLAN'; END IF;
        IF jsonb_array_length(plan->grid)>32767 OR EXISTS (SELECT FROM jsonb_array_elements(plan->grid) r WHERE jsonb_typeof(r->'id') IS DISTINCT FROM 'string' OR length(btrim(r->>'id')) NOT BETWEEN 1 AND 128 OR jsonb_typeof(r->'values') IS DISTINCT FROM 'object')
           OR EXISTS (SELECT FROM jsonb_array_elements(plan->grid) r GROUP BY r->>'id' HAVING count(*)>1) THEN RAISE EXCEPTION 'INVALID_FUNCTION_PLAN'; END IF;
        IF EXISTS (SELECT FROM jsonb_array_elements(plan->grid) r, jsonb_each(r->'values') v WHERE jsonb_typeof(v.value)<>'string') THEN RAISE EXCEPTION 'INVALID_FUNCTION_PLAN'; END IF;
    END LOOP;
    IF EXISTS (SELECT FROM jsonb_array_elements(plan->'commands') r GROUP BY coalesce(nullif(r#>>'{values,ID}',''),r->>'id') HAVING count(*)>1) THEN RAISE EXCEPTION 'INVALID_FUNCTION_PLAN'; END IF;
    IF EXISTS (SELECT FROM jsonb_array_elements(plan->'commands') r, LATERAL (SELECT r->'values' AS v) t
        WHERE coalesce(btrim(v->>'Command ID'),'')='' OR coalesce(v->>'Execution Way','') NOT IN ('Run','Check','Write','Read')
           OR (v ? 'protocol' AND (v->>'protocol')<>rule) OR (v ? 'rule_type' AND (v->>'rule_type')<>rule)
           OR (coalesce(v->>'CMDGROUP','')<>'' AND v->>'CMDGROUP' !~ '^[0-9]{1,15}$')
           OR (coalesce(v->>'GROUPINDEX','')<>'' AND v->>'GROUPINDEX' !~ '^[0-9]{1,15}$')
           OR (coalesce(v->>'Execution Order','')<>'' AND v->>'Execution Order' !~ '^[0-9]{1,15}$')) THEN RAISE EXCEPTION 'INVALID_FUNCTION_PLAN'; END IF;
    origin:=step.recipe_version_id;
    IF origin IS NULL THEN
        INSERT INTO engineering.recipes(code,name,template_kind) VALUES('PLAN-'||gen_random_uuid(),plan->>'name','CUSTOM') RETURNING id INTO family;
        INSERT INTO engineering.recipe_versions(recipe_id,revision,config_mode) VALUES(family,1,'FEATURE_ONLY') RETURNING id INTO rec;
    ELSE rec:=engineering.fork_recipe(origin,false); END IF;
    IF NOT EXISTS(SELECT FROM engineering.test_items WHERE recipe_version_id=rec) THEN
        INSERT INTO engineering.test_items(recipe_version_id,evaluator_id,position,required,item_kind,judgement_source,code,label,expected)
        SELECT rec,id,1,false,'FEATURE','OPERATOR','MES-SOURCE-MARKER','Source plan record','{"origin":"MES","role":"provenance_only"}'::jsonb
        FROM engineering.evaluator_defs WHERE code='OPERATOR_YES_NO' AND active ORDER BY id LIMIT 1;
        IF NOT FOUND THEN RAISE EXCEPTION 'EVALUATOR_NOT_FOUND'; END IF;
    END IF;
    UPDATE engineering.recipe_versions SET parameters=parameters||jsonb_build_object('function_plan',plan,'rule_type',rule),
      legacy_provenance=coalesce(legacy_provenance,'{}')||jsonb_build_object('source_plan_id',plan->>'id',
        'source_structure',CASE WHEN jsonb_array_length(plan->'points')=0 AND jsonb_array_length(plan->'commands')>0 THEN 'command_only' ELSE 'plan' END,
        'source_item_count',jsonb_array_length(plan->'points'),'source_command_count',jsonb_array_length(plan->'commands')) WHERE id=rec;
    WITH source_rows AS (
        SELECT r->>'id' AS rid,
               coalesce(nullif(r#>>'{values,ID}',''),r->>'id') AS source_id,
               coalesce(nullif(r#>>'{values,source_item_id}',''),nullif(r->>'source_item_id','')) AS source_item_id,
               r->'values' AS vals,
               nullif(r#>>'{values,CMDGROUP}','')::bigint AS grp,
               coalesce(nullif(r#>>'{values,GROUPINDEX}',''),nullif(r#>>'{values,Execution Order}',''))::bigint AS group_idx
        FROM jsonb_array_elements(plan->'commands') r
    ), built AS (
        SELECT source_rows.*, vals->>'Command ID' AS command_code,
               jsonb_build_object('row_id',rid,'source_id',source_id,'source_item_id',source_item_id,'cmdgroup',grp,'group_index',group_idx,'source_order',group_idx,
                 'rule_type',rule,'protocol',rule,'execution_way',vals->>'Execution Way','command_title',vals->>'Command title',
                 'write_data',coalesce(vals->>'Write Data',''),'wait_time',vals->>'Wait Time','wait_time_unit',NULL,
                 'serial_number',vals->>'Serial number','data_length',vals->>'Data Length','register_id',vals->>'Register ID',
                 'register_length',vals->>'Register Length','register',vals->>'Register','control_id',vals->>'Control ID','remark',vals->>'Remark') AS request_template
        FROM source_rows
    ), matched AS (
        SELECT b.*,old.id AS old_id,old.delay_ms AS old_delay_ms,old.timeout_ms AS old_timeout_ms,old.retry_count AS old_retry_count,
               old.port_role AS old_port_role,old.request_template AS old_request_template,old.response_schema AS old_response_schema,
               old.test_item_id AS old_test_item_id
        FROM built b LEFT JOIN LATERAL (
            SELECT c.* FROM engineering.recipe_commands c
            WHERE c.recipe_version_id=origin AND c.command_code=b.command_code
              AND coalesce(nullif(c.request_template->>'source_id',''),c.request_template->>'row_id')=b.source_id
              AND c.request_template->>'source_item_id' IS NOT DISTINCT FROM b.request_template->>'source_item_id'
              AND c.request_template->>'cmdgroup' IS NOT DISTINCT FROM b.request_template->>'cmdgroup'
              AND c.request_template->>'group_index' IS NOT DISTINCT FROM b.request_template->>'group_index'
              AND c.request_template->>'source_order' IS NOT DISTINCT FROM b.request_template->>'source_order'
              AND c.request_template->>'rule_type' IS NOT DISTINCT FROM b.request_template->>'rule_type'
              AND c.request_template->>'protocol' IS NOT DISTINCT FROM b.request_template->>'protocol'
              AND c.request_template->>'execution_way' IS NOT DISTINCT FROM b.request_template->>'execution_way'
              AND c.request_template->>'command_title' IS NOT DISTINCT FROM b.request_template->>'command_title'
              AND c.request_template->>'write_data' IS NOT DISTINCT FROM b.request_template->>'write_data'
              AND c.request_template->>'wait_time' IS NOT DISTINCT FROM b.request_template->>'wait_time'
              AND c.request_template->>'wait_time_unit' IS NOT DISTINCT FROM b.request_template->>'wait_time_unit'
              AND c.request_template->>'serial_number' IS NOT DISTINCT FROM b.request_template->>'serial_number'
              AND c.request_template->>'data_length' IS NOT DISTINCT FROM b.request_template->>'data_length'
              AND c.request_template->>'register_id' IS NOT DISTINCT FROM b.request_template->>'register_id'
              AND c.request_template->>'register_length' IS NOT DISTINCT FROM b.request_template->>'register_length'
              AND c.request_template->>'register' IS NOT DISTINCT FROM b.request_template->>'register'
              AND c.request_template->>'control_id' IS NOT DISTINCT FROM b.request_template->>'control_id'
              AND c.request_template->>'remark' IS NOT DISTINCT FROM b.request_template->>'remark'
            ORDER BY c.id LIMIT 1
        ) old ON true
    )
    INSERT INTO engineering.recipe_commands(recipe_version_id,position,command_code,delay_ms,timeout_ms,retry_count,port_role,request_template,response_schema,test_item_id)
    SELECT rec,row_number() OVER (ORDER BY grp,group_idx,CASE WHEN rid~'^[0-9]+$' THEN rid::numeric END NULLS LAST,rid COLLATE "C"),command_code,
      coalesce(old_delay_ms,0),coalesce(old_timeout_ms,5000),coalesce(old_retry_count,0),old_port_role,
      CASE WHEN old_id IS NULL THEN request_template ELSE old_request_template
        || jsonb_build_object('row_id',rid,'source_id',source_id)
        || CASE WHEN source_item_id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('source_item_id',source_item_id) END END,
      coalesce(old_response_schema,'{}'::jsonb),
      (SELECT ni.id FROM engineering.test_items oi JOIN engineering.test_items ni ON ni.recipe_version_id=rec AND ni.code=oi.code
        WHERE oi.id=old_test_item_id)
    FROM matched;
    UPDATE engineering.route_steps SET recipe_version_id=rec WHERE id=step.id;
    UPDATE engineering.route_versions SET edit_version=edit_version+1 WHERE id=route.id;
    RETURN jsonb_build_object('id',route.id,'step',step.id,'recipe_id',rec,'edit_version',route.edit_version+1);
END $$;
