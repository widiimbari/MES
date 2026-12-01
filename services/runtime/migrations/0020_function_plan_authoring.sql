CREATE FUNCTION engineering.fork_recipe(source_id int, copy_commands boolean)
RETURNS int LANGUAGE plpgsql AS $$
DECLARE src engineering.recipe_versions%ROWTYPE; dest int; next_rev int;
BEGIN
    SELECT * INTO STRICT src FROM engineering.recipe_versions WHERE id=source_id AND (status='Released' OR (NOT copy_commands AND status='Draft'));
    PERFORM 1 FROM engineering.recipes WHERE id=src.recipe_id FOR UPDATE;
    SELECT max(revision)+1 INTO next_rev FROM engineering.recipe_versions WHERE recipe_id=src.recipe_id;
    INSERT INTO engineering.recipe_versions(recipe_id,revision,config_mode,parameters,legacy_provenance)
    VALUES(src.recipe_id,next_rev,src.config_mode,src.parameters,src.legacy_provenance) RETURNING id INTO dest;
    INSERT INTO engineering.test_items(recipe_version_id,evaluator_id,position,required,item_kind,judgement_source,trigger_mode,code,label,expected)
    SELECT dest,evaluator_id,position,required,item_kind,judgement_source,
        CASE WHEN depends_on_item_id IS NULL THEN trigger_mode ELSE 'SEQUENTIAL' END,code,label,expected
        FROM engineering.test_items WHERE recipe_version_id=source_id;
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

CREATE OR REPLACE FUNCTION engineering.copy_recipe(source_id int) RETURNS int LANGUAGE sql AS $$
    SELECT engineering.fork_recipe(source_id,true)
$$;

-- Source grids stay separate from MES evaluation criteria.
CREATE FUNCTION engineering.save_function_plan(p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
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
    IF EXISTS (SELECT FROM jsonb_array_elements(plan->'commands') r, LATERAL (SELECT r->'values' AS v) t
        WHERE coalesce(btrim(v->>'Command ID'),'')='' OR coalesce(v->>'Execution Way','') NOT IN ('Run','Check','Write','Read')
           OR (v ? 'protocol' AND (v->>'protocol')<>rule) OR (v ? 'rule_type' AND (v->>'rule_type')<>rule)
           OR (coalesce(v->>'CMDGROUP','')<>'' AND v->>'CMDGROUP' !~ '^[0-9]{1,15}$')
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
        -- Release requires one MES item. This provenance marker cannot justify PASS.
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
    SELECT rec,row_number() OVER (ORDER BY grp,idx,
          CASE WHEN rid~'^[0-9]+$' THEN rid::numeric END NULLS LAST,rid COLLATE "C"),
        v->>'Command ID',jsonb_build_object('row_id',rid,'cmdgroup',grp,'source_order',idx,'rule_type',rule,
          'protocol',rule,'execution_way',v->>'Execution Way','command_title',v->>'Command title',
          'write_data',coalesce(v->>'Write Data',''),'wait_time',v->>'Wait Time','wait_time_unit',NULL,
          'serial_number',v->>'Serial number','data_length',v->>'Data Length','register_id',v->>'Register ID',
          'register_length',v->>'Register Length','register',v->>'Register','control_id',v->>'Control ID','remark',v->>'Remark'),
        (SELECT ni.id FROM engineering.recipe_commands oc JOIN engineering.test_items oi ON oi.id=oc.test_item_id
            JOIN engineering.test_items ni ON ni.recipe_version_id=rec AND ni.code=oi.code
            WHERE oc.recipe_version_id=origin AND oc.request_template->>'row_id'=rid)
    FROM (SELECT r->>'id' rid,r->'values' v,nullif(r#>>'{values,CMDGROUP}','')::bigint grp,
                nullif(r#>>'{values,Execution Order}','')::bigint idx FROM jsonb_array_elements(plan->'commands') r) rows;
    UPDATE engineering.route_steps SET recipe_version_id=rec WHERE id=step.id;
    UPDATE engineering.route_versions SET edit_version=edit_version+1 WHERE id=route.id;
    RETURN jsonb_build_object('id',route.id,'step',step.id,'recipe_id',rec,'edit_version',route.edit_version+1);
END $$;

CREATE OR REPLACE FUNCTION mes.check_eligibility(
  p_barcode text,
  p_step integer,
  p_station integer
) RETURNS TABLE(eligible boolean, unit_id uuid, reason_code text, flow_control smallint)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, mes AS $$
DECLARE
  v_u record;
  v_s record;
  v_prior_missing boolean;
BEGIN
  SELECT u.*, o.status AS wo_status
    INTO v_u
    FROM production.units u
    JOIN planning.production_orders o ON o.id = u.order_id
   WHERE u.primary_barcode = p_barcode
      OR u.bound_serial = p_barcode
      OR EXISTS (
        SELECT 1 FROM production.unit_identifiers ui
         WHERE ui.unit_id = u.id AND ui.value = p_barcode AND ui.valid_to IS NULL
      )
   LIMIT 1;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, NULL::uuid, 'BARCODE_NOT_REGISTERED', NULL::smallint;
    RETURN;
  END IF;
  IF v_u.status IN ('Completed', 'Packed', 'Scrapped', 'Suspended', 'AwaitingRepair')
     OR v_u.wo_status NOT IN ('Released', 'InProduction')
  THEN
    RETURN QUERY SELECT false, v_u.id, 'UNIT_OR_WO_NOT_ADMISSIBLE', NULL::smallint;
    RETURN;
  END IF;

  SELECT rs.* INTO v_s
    FROM engineering.route_steps rs
    JOIN engineering.route_versions rv ON rv.id = rs.route_version_id
   WHERE rs.id = p_step AND rv.status = 'Released';

  IF NOT FOUND OR v_s.route_version_id <> v_u.route_version_id OR NOT v_s.enabled THEN
    RETURN QUERY SELECT false, v_u.id, 'STEP_ROUTE_MISMATCH', NULL::smallint;
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM engineering.step_station_bindings b
      JOIN mes.stations st ON st.id = b.station_id
     WHERE b.route_step_id = p_step AND b.station_id = p_station AND b.active AND st.active
  ) THEN
    RETURN QUERY SELECT false, v_u.id, 'STATION_NOT_BOUND', v_s.flow_control;
    RETURN;
  END IF;

  IF EXISTS (SELECT 1 FROM production.process_runs WHERE production.process_runs.unit_id = v_u.id AND execution_state = 'Running')
     OR EXISTS (SELECT 1 FROM production.offline_reservations WHERE production.offline_reservations.unit_id = v_u.id AND released_at IS NULL)
  THEN
    RETURN QUERY SELECT false, v_u.id, 'EXECUTION_OR_RESERVATION_ACTIVE', v_s.flow_control;
    RETURN;
  END IF;

  IF NOT v_s.allow_retest AND EXISTS (
    SELECT 1 FROM production.process_runs
     WHERE production.process_runs.unit_id = v_u.id AND route_step_id = p_step AND execution_state = 'Finished'
  ) THEN
    RETURN QUERY SELECT false, v_u.id, 'RETEST_NOT_ALLOWED', v_s.flow_control;
    RETURN;
  END IF;

  IF v_s.flow_control = 0 THEN
    RETURN QUERY SELECT true, v_u.id, 'OBSERVATION_ONLY', v_s.flow_control;
    RETURN;
  END IF;
  IF v_s.flow_control = 2 THEN
    RETURN QUERY SELECT false, v_u.id, 'DIRECT_ENTRY_AUTH_REQUIRED', v_s.flow_control;
    RETURN;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM engineering.route_steps x
     WHERE x.route_version_id = v_u.route_version_id
       AND x.enabled AND x.required_for_completion
       AND x.position < v_s.position
       AND NOT mes.valid_step_pass(v_u.id, x.id)
  ) INTO v_prior_missing;

  RETURN QUERY SELECT
    NOT v_prior_missing,
    v_u.id,
    CASE WHEN v_prior_missing THEN 'PRIOR_REQUIRED_STEP_MISSING' ELSE 'SEQUENTIAL_OR_RETURN_ALLOWED' END,
    v_s.flow_control;
END $$;
