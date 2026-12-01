-- Include the schema actually selected on the step in new route snapshots. Do
-- not backfill older snapshots: the family/evaluator catalogue is not history.
CREATE OR REPLACE FUNCTION engineering.recipe_detail(version_id int)
RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT to_jsonb(v)-'content_sha256' || jsonb_build_object('code',r.code,'template_kind',r.template_kind,
   'items',coalesce((SELECT jsonb_agg(to_jsonb(i)||jsonb_build_object(
     'evaluator_code',e.code,'evaluator_version',e.version,'points',coalesce((
       SELECT jsonb_agg(to_jsonb(p) ORDER BY p.position,p.id) FROM engineering.test_points p WHERE p.test_item_id=i.id
     ),'[]')) ORDER BY i.position) FROM engineering.test_items i JOIN engineering.evaluator_defs e ON e.id=i.evaluator_id
     WHERE i.recipe_version_id=v.id),'[]'), 'commands',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.position)
       FROM engineering.recipe_commands c WHERE c.recipe_version_id=v.id),'[]'))
 FROM engineering.recipe_versions v JOIN engineering.recipes r ON r.id=v.recipe_id WHERE v.id=version_id
$$;

-- One fork implementation: ordinary saves retain the original sparse positions.
-- An explicit reorder assigns positions on INSERT so swaps do not require an
-- intermediate invalid position, deferred constraints or changes to the source.
CREATE FUNCTION engineering.fork_recipe(source_id int, copy_commands boolean, ordered_codes text[])
RETURNS int LANGUAGE plpgsql AS $$
DECLARE src engineering.recipe_versions%ROWTYPE; dest int;
BEGIN
    SELECT * INTO STRICT src FROM engineering.recipe_versions WHERE id=source_id AND
      (status='Released' OR (status='Draft' AND (NOT copy_commands OR ordered_codes IS NOT NULL)));
    PERFORM 1 FROM engineering.recipes WHERE id=src.recipe_id FOR UPDATE;
    INSERT INTO engineering.recipe_versions(recipe_id,revision,config_mode,parameters,legacy_provenance)
      SELECT src.recipe_id,max(revision)+1,src.config_mode,src.parameters,src.legacy_provenance
      FROM engineering.recipe_versions WHERE recipe_id=src.recipe_id RETURNING id INTO dest;
    INSERT INTO engineering.test_items(recipe_version_id,evaluator_id,position,required,item_kind,judgement_source,trigger_mode,code,label,expected)
      SELECT dest,i.evaluator_id,coalesce(o.pos,i.position),i.required,i.item_kind,i.judgement_source,
        CASE WHEN i.depends_on_item_id IS NULL THEN i.trigger_mode ELSE 'SEQUENTIAL' END,i.code,i.label,i.expected
      FROM engineering.test_items i LEFT JOIN unnest(ordered_codes) WITH ORDINALITY o(code,pos) ON o.code=i.code
      WHERE i.recipe_version_id=src.id;
    UPDATE engineering.test_items n SET depends_on_item_id=parent.id,trigger_mode=old.trigger_mode
      FROM engineering.test_items old JOIN engineering.test_items dep ON dep.id=old.depends_on_item_id
      JOIN engineering.test_items parent ON parent.recipe_version_id=dest AND parent.code=dep.code
      WHERE old.recipe_version_id=source_id AND n.recipe_version_id=dest AND n.code=old.code;
    INSERT INTO engineering.test_points(test_item_id,position,sample_count,point_code,measurement_kind,unit,lower_limit,upper_limit,conditions,rounding_rule)
      SELECT n.id,p.position,p.sample_count,p.point_code,p.measurement_kind,p.unit,p.lower_limit,p.upper_limit,p.conditions,p.rounding_rule
      FROM engineering.test_points p JOIN engineering.test_items i ON i.id=p.test_item_id
      JOIN engineering.test_items n ON n.recipe_version_id=dest AND n.code=i.code WHERE i.recipe_version_id=source_id;
    INSERT INTO engineering.recipe_commands(recipe_version_id,test_item_id,delay_ms,timeout_ms,position,retry_count,port_role,command_code,request_template,response_schema)
      SELECT dest,n.id,c.delay_ms,c.timeout_ms,c.position,c.retry_count,c.port_role,c.command_code,c.request_template,c.response_schema
      FROM engineering.recipe_commands c LEFT JOIN engineering.test_items i ON i.id=c.test_item_id
      LEFT JOIN engineering.test_items n ON n.recipe_version_id=dest AND n.code=i.code WHERE copy_commands AND c.recipe_version_id=source_id;
    RETURN dest;
END $$;
CREATE OR REPLACE FUNCTION engineering.fork_recipe(source_id int, copy_commands boolean)
RETURNS int LANGUAGE sql AS $$ SELECT engineering.fork_recipe($1,$2,NULL::text[]) $$;

CREATE FUNCTION engineering.edit_test_list(p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r engineering.route_versions%ROWTYPE; s engineering.route_steps%ROWTYPE; codes text[]; dest int;
    src engineering.test_items%ROWTYPE; new_item bigint;
BEGIN
    SELECT * INTO STRICT r FROM engineering.route_versions WHERE id=(p->>'route')::int FOR UPDATE;
    IF r.status<>'Draft' OR r.edit_version IS DISTINCT FROM (p->>'version')::int THEN RAISE EXCEPTION 'ROUTE_VERSION_CONFLICT'; END IF;
    SELECT * INTO STRICT s FROM engineering.route_steps WHERE id=(p->>'step')::int AND route_version_id=r.id AND enabled;
    IF s.flow_control NOT IN (0,1,2) THEN RAISE EXCEPTION 'UNSUPPORTED_FLOW_CONTROL'; END IF;
    IF s.recipe_version_id IS NULL OR s.recipe_version_id IS DISTINCT FROM (p->>'recipe_version_id')::int THEN RAISE EXCEPTION 'STEP_RECIPE_CONFLICT'; END IF;
    IF p->>'action'='copy_test_item' THEN
      IF jsonb_typeof(p->'code') IS DISTINCT FROM 'string' OR length(btrim(p->>'code')) NOT BETWEEN 1 AND 128
         OR jsonb_typeof(p->'label') IS DISTINCT FROM 'string' OR length(btrim(p->>'label')) NOT BETWEEN 1 AND 200
         OR EXISTS (SELECT FROM engineering.test_items WHERE recipe_version_id=s.recipe_version_id AND code=p->>'code')
         THEN RAISE EXCEPTION 'INVALID_TEST_ITEM'; END IF;
      SELECT * INTO STRICT src FROM engineering.test_items WHERE recipe_version_id=s.recipe_version_id AND code=p->>'source_code';
      -- Only standalone measured rows can be duplicated. A linked command,
      -- source marker or dependent test must not be turned into a new test.
      IF src.item_kind<>'MEASUREMENT' OR src.depends_on_item_id IS NOT NULL OR src.trigger_mode<>'SEQUENTIAL'
         OR NOT EXISTS (SELECT FROM engineering.test_points WHERE test_item_id=src.id)
         OR EXISTS (SELECT FROM engineering.recipe_commands WHERE test_item_id=src.id)
         THEN RAISE EXCEPTION 'UNSUPPORTED_ITEM_COPY'; END IF;
      dest:=engineering.fork_recipe(s.recipe_version_id,true,ARRAY[]::text[]);
      INSERT INTO engineering.test_items(recipe_version_id,evaluator_id,position,required,item_kind,judgement_source,trigger_mode,code,label,expected)
        SELECT dest,src.evaluator_id,max(position)+1,src.required,src.item_kind,src.judgement_source,src.trigger_mode,p->>'code',p->>'label',src.expected
        FROM engineering.test_items WHERE recipe_version_id=dest RETURNING id INTO new_item;
      INSERT INTO engineering.test_points(test_item_id,position,sample_count,point_code,measurement_kind,unit,lower_limit,upper_limit,conditions,rounding_rule)
        SELECT new_item,position,sample_count,point_code,measurement_kind,unit,lower_limit,upper_limit,conditions,rounding_rule
        FROM engineering.test_points WHERE test_item_id=src.id;
    ELSIF p->>'action'='order_items' THEN
    IF jsonb_typeof(p->'item_codes') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'INVALID_ITEM_ORDER'; END IF;
    IF jsonb_array_length(p->'item_codes') NOT BETWEEN 1 AND 32767 OR EXISTS
      (SELECT FROM jsonb_array_elements(p->'item_codes') x WHERE jsonb_typeof(x)<>'string') THEN RAISE EXCEPTION 'INVALID_ITEM_ORDER'; END IF;
    codes:=ARRAY(SELECT jsonb_array_elements_text(p->'item_codes'));
    IF ARRAY(SELECT c FROM unnest(codes) c ORDER BY c COLLATE "C") IS DISTINCT FROM
       ARRAY(SELECT code FROM engineering.test_items WHERE recipe_version_id=s.recipe_version_id ORDER BY code COLLATE "C") THEN RAISE EXCEPTION 'INVALID_ITEM_ORDER'; END IF;
    dest:=engineering.fork_recipe(s.recipe_version_id,true,codes);
    IF EXISTS (SELECT FROM engineering.test_items i JOIN engineering.test_items parent ON parent.id=i.depends_on_item_id
       WHERE i.recipe_version_id=dest AND i.position<=parent.position) THEN RAISE EXCEPTION 'ITEM_DEPENDENCY_ORDER'; END IF;
    IF EXISTS (SELECT FROM (SELECT i.position AS item_pos,lag(i.position) OVER (ORDER BY c.position) AS prior
       FROM engineering.recipe_commands c JOIN engineering.test_items i ON i.id=c.test_item_id WHERE c.recipe_version_id=dest) q
       WHERE item_pos<prior) THEN RAISE EXCEPTION 'ITEM_COMMAND_ORDER'; END IF;
    ELSE RAISE EXCEPTION 'INVALID_ROUTE'; END IF;
    UPDATE engineering.route_steps SET recipe_version_id=dest WHERE id=s.id;
    UPDATE engineering.route_versions SET edit_version=edit_version+1 WHERE id=r.id;
    RETURN jsonb_build_object('id',r.id,'step',s.id,'recipe_id',dest,'edit_version',r.edit_version+1);
END $$;
