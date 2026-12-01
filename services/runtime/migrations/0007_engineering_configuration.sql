-- A route draft belongs to one model revision. Released steps and recipes stay immutable for WO history.
ALTER TABLE engineering.route_versions ADD COLUMN edit_version integer NOT NULL DEFAULT 0;

CREATE FUNCTION engineering.add_meter(p jsonb)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE model_id_ integer; revision_id integer; old engineering.model_revisions%ROWTYPE; spec jsonb;
BEGIN
    spec:=jsonb_strip_nulls(p->'ratings') || jsonb_build_object('phases',(p->>'phases')::int,'serial_family',p->>'profile','note',p->>'specification');
    IF p->>'base' IS NULL THEN
        INSERT INTO engineering.product_models(code,name) VALUES (btrim(p->>'code'),btrim(p->>'model')) RETURNING id INTO model_id_;
        INSERT INTO engineering.model_revisions(model_id,revision,specification) VALUES (model_id_,1,spec) RETURNING id INTO revision_id;
    ELSE
        SELECT r.* INTO STRICT old FROM engineering.model_revisions r JOIN engineering.product_models m ON m.id=r.model_id
         WHERE r.id=(p->>'base')::int AND m.code=p->>'code' AND m.name=p->>'model' FOR UPDATE OF m,r;
        IF old.status='Retired' OR EXISTS(SELECT 1 FROM engineering.model_revisions WHERE model_id=old.model_id AND revision>old.revision)
        THEN RAISE EXCEPTION 'ROUTE_VERSION_CONFLICT'; END IF;
        IF old.status='Draft' THEN
            IF old.specification IS DISTINCT FROM p->'previous' THEN RAISE EXCEPTION 'ROUTE_VERSION_CONFLICT'; END IF;
            UPDATE engineering.model_revisions SET specification=spec WHERE id=old.id RETURNING id INTO revision_id;
        ELSE
            INSERT INTO engineering.model_revisions(model_id,revision,specification,expected_hardware,expected_firmware,program_check_code,expected_checksum,identifier_rules)
            VALUES(old.model_id,old.revision+1,spec,old.expected_hardware,old.expected_firmware,old.program_check_code,old.expected_checksum,old.identifier_rules)
            RETURNING id INTO revision_id;
            INSERT INTO engineering.bom_lines SELECT revision_id,material,per_meter,scrap_pct FROM engineering.bom_lines WHERE model_revision_id=old.id;
        END IF;
    END IF;
    RETURN jsonb_build_object('id',revision_id);
END $$;

CREATE FUNCTION engineering.route_draft(p jsonb)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE model_id_ int := (p->>'model_id')::int; base engineering.route_versions%ROWTYPE;
    route_id int; route_code text; new_rev int;
BEGIN
    PERFORM 1 FROM engineering.model_revisions WHERE id=model_id_ AND status IN ('Released','Draft') FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'MODEL_NOT_FOUND'; END IF;
    IF p->>'base' IS NOT NULL THEN
        SELECT v.* INTO STRICT base FROM engineering.route_versions v
        JOIN engineering.model_revisions src ON src.id=v.model_revision_id
        JOIN engineering.model_revisions dst ON dst.model_id=src.model_id AND dst.id=model_id_
        WHERE v.id=(p->>'base')::int AND v.status='Released';
        route_code:=base.code;
    ELSE
        route_code:=btrim(p->>'code');
        IF coalesce(length(route_code),0) NOT BETWEEN 1 AND 80 THEN RAISE EXCEPTION 'INVALID_ROUTE'; END IF;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('engineering.route.'||route_code,0));
    SELECT coalesce(max(revision),0)+1 INTO new_rev FROM engineering.route_versions WHERE code=route_code;
    IF (base.id IS NULL AND new_rev<>1) OR (base.id IS NOT NULL AND base.revision<>new_rev-1) THEN
        RAISE EXCEPTION 'ROUTE_VERSION_CONFLICT';
    END IF;
    INSERT INTO engineering.route_versions(model_revision_id,revision,code) VALUES(model_id_,new_rev,route_code) RETURNING id INTO route_id;
    INSERT INTO engineering.route_steps(route_version_id,recipe_version_id,process_id,flow_control,position,
        required_for_completion,allow_retest,requires_direct_entry_perm,enabled,step_settings)
    SELECT route_id,recipe_version_id,process_id,flow_control,position,required_for_completion,allow_retest,
        requires_direct_entry_perm,enabled,step_settings FROM engineering.route_steps WHERE route_version_id=base.id;
    INSERT INTO engineering.step_station_bindings
    SELECT n.id,b.station_id,b.operation_profile_id,b.active FROM engineering.route_steps s
        JOIN engineering.step_station_bindings b ON b.route_step_id=s.id
        JOIN engineering.route_steps n ON n.process_id=s.process_id AND n.route_version_id=route_id
        WHERE s.route_version_id=base.id;
    RETURN jsonb_build_object('id',route_id);
END $$;

-- A local copy of the selected Function Plan keeps commands, dependent items, test conditions and rounding rules.
CREATE FUNCTION engineering.copy_recipe(source_id int)
RETURNS int LANGUAGE plpgsql AS $$
DECLARE src engineering.recipe_versions%ROWTYPE; dest int; next_rev int;
BEGIN
    SELECT * INTO STRICT src FROM engineering.recipe_versions WHERE id=source_id AND status='Released';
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
      LEFT JOIN engineering.test_items n ON n.recipe_version_id=dest AND n.code=i.code WHERE c.recipe_version_id=source_id;
    RETURN dest;
END $$;

CREATE FUNCTION engineering.recipe_detail(version_id int)
RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT to_jsonb(v)-'content_sha256' || jsonb_build_object('code',r.code,'items',coalesce((
    SELECT jsonb_agg(to_jsonb(i)||jsonb_build_object('points',coalesce((
        SELECT jsonb_agg(to_jsonb(p) ORDER BY p.position,p.id) FROM engineering.test_points p WHERE p.test_item_id=i.id
    ),'[]')) ORDER BY i.position) FROM engineering.test_items i WHERE i.recipe_version_id=v.id
 ),'[]'),'commands',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.position) FROM engineering.recipe_commands c WHERE c.recipe_version_id=v.id),'[]'))
 FROM engineering.recipe_versions v JOIN engineering.recipes r ON r.id=v.recipe_id WHERE v.id=version_id
$$;

CREATE FUNCTION engineering.route_detail(route_id int)
RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT to_jsonb(v)-'content_sha256' || jsonb_build_object('steps',coalesce((SELECT jsonb_agg(
    to_jsonb(s)||jsonb_build_object('process',p.code,'name',p.name,'recipe',engineering.recipe_detail(s.recipe_version_id),
    'stations',coalesce((SELECT jsonb_agg(to_jsonb(b)||jsonb_build_object('code',t.code) ORDER BY b.station_id)
       FROM engineering.step_station_bindings b JOIN mes.stations t ON t.id=b.station_id WHERE b.route_step_id=s.id),'[]')) ORDER BY s.position)
    FROM engineering.route_steps s JOIN engineering.process_definitions p ON p.id=s.process_id WHERE s.route_version_id=v.id),'[]'))
 FROM engineering.route_versions v WHERE v.id=route_id
$$;

CREATE FUNCTION engineering.edit_route(p jsonb)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r engineering.route_versions%ROWTYPE; s engineering.route_steps%ROWTYPE;
    rec integer; item bigint; state_ text; recipe_row record; cfg jsonb; action text := p->>'action';
BEGIN
    SELECT * INTO STRICT r FROM engineering.route_versions WHERE id=(p->>'route')::int FOR UPDATE;
    IF r.status<>'Draft' OR r.edit_version IS DISTINCT FROM (p->>'version')::int THEN RAISE EXCEPTION 'ROUTE_VERSION_CONFLICT'; END IF;
    IF action='release' THEN
        FOR recipe_row IN SELECT DISTINCT v.id FROM engineering.route_steps s1 JOIN engineering.recipe_versions v
            ON v.id=s1.recipe_version_id WHERE s1.route_version_id=r.id AND v.status='Draft' ORDER BY v.id LOOP
            UPDATE engineering.recipe_versions SET status='Released',content_sha256=sha256(convert_to(engineering.recipe_detail(recipe_row.id)::text,'UTF8'))
                WHERE id=recipe_row.id;
        END LOOP;
        UPDATE engineering.route_versions SET status='Released',content_sha256=sha256(convert_to(engineering.route_detail(r.id)::text,'UTF8'))
            WHERE id=r.id;
    ELSIF action='add' THEN
        INSERT INTO engineering.route_steps(route_version_id,process_id,position)
        VALUES (r.id,(p->>'process')::int,(SELECT coalesce(max(position),0)+1 FROM engineering.route_steps WHERE route_version_id=r.id));
    ELSE
        SELECT * INTO STRICT s FROM engineering.route_steps WHERE id=(p->>'step')::int AND route_version_id=r.id;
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
        ELSIF action IN ('point','expected') THEN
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
        ELSE RAISE EXCEPTION 'INVALID_ROUTE'; END IF;
    END IF;
    IF action<>'release' THEN UPDATE engineering.route_versions SET edit_version=edit_version+1 WHERE id=r.id; END IF;
    RETURN jsonb_build_object('id',r.id);
END $$;
