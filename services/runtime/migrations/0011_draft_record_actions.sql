-- Operators change the draft owned by Engineering. Published configurations stay pinned.
CREATE FUNCTION engineering.draft_record_action(p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE source text:=p->>'source'; key_ text:=p->>'id'; remove_ boolean:=p->>'action'='delete';
    token text; before_ jsonb; rev integer; material_ text;
BEGIN
    IF coalesce(p->>'action','') NOT IN ('edit','delete') THEN RAISE EXCEPTION 'INVALID_RECORD_ACTION'; END IF;
    IF source='bom' THEN
        rev:=split_part(key_,'/',1)::int; material_:=substr(key_,strpos(key_,'/')+1);
        PERFORM 1 FROM engineering.model_revisions WHERE id=rev AND status='Draft' FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'RECORD_IN_USE'; END IF;
        SELECT b.xmin::text,to_jsonb(b) INTO STRICT token,before_ FROM engineering.bom_lines b
            WHERE model_revision_id=rev AND material=material_ FOR UPDATE;
        IF token IS DISTINCT FROM p->>'version' THEN RAISE EXCEPTION 'RECORD_CHANGED'; END IF;
        IF remove_ THEN DELETE FROM engineering.bom_lines WHERE model_revision_id=rev AND material=material_;
        ELSE UPDATE engineering.bom_lines SET per_meter=(p->>'value')::numeric WHERE model_revision_id=rev AND material=material_; END IF;
    ELSIF source='routes' THEN
        SELECT v.id,v.edit_version::text,to_jsonb(s) INTO STRICT rev,token,before_ FROM engineering.route_steps s
            JOIN engineering.route_versions v ON s.route_version_id=v.id WHERE s.id=key_::int AND s.enabled AND v.status='Draft' FOR UPDATE OF v,s;
        IF token IS DISTINCT FROM p->>'version' THEN RAISE EXCEPTION 'RECORD_CHANGED'; END IF;
        IF remove_ THEN UPDATE engineering.route_steps SET enabled=false WHERE id=key_::int;
        ELSE UPDATE engineering.route_steps SET flow_control=(p->>'value')::int WHERE id=key_::int; END IF;
        UPDATE engineering.route_versions SET edit_version=edit_version+1 WHERE id=rev;
    ELSE RAISE EXCEPTION 'INVALID_RECORD_ACTION'; END IF;
    RETURN jsonb_build_object('source',source,'id',key_,'previous',before_,'action',p->>'action');
END $$;

CREATE OR REPLACE FUNCTION engineering.route_detail(route_id int)
RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT to_jsonb(v)-'content_sha256' || jsonb_build_object('steps',coalesce((SELECT jsonb_agg(
    to_jsonb(s)||jsonb_build_object('process',p.code,'name',p.name,'recipe',engineering.recipe_detail(s.recipe_version_id),
    'stations',coalesce((SELECT jsonb_agg(to_jsonb(b)||jsonb_build_object('code',t.code) ORDER BY b.station_id)
       FROM engineering.step_station_bindings b JOIN mes.stations t ON t.id=b.station_id WHERE b.route_step_id=s.id),'[]')) ORDER BY s.position)
    FROM engineering.route_steps s JOIN engineering.process_definitions p ON p.id=s.process_id WHERE s.route_version_id=v.id AND s.enabled),'[]'))
 FROM engineering.route_versions v WHERE v.id=route_id
$$;

CREATE OR REPLACE FUNCTION engineering.edit_route(p jsonb)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r engineering.route_versions%ROWTYPE; s engineering.route_steps%ROWTYPE;
    rec integer; item bigint; state_ text; recipe_row record; cfg jsonb; action text := p->>'action';
BEGIN
    SELECT * INTO STRICT r FROM engineering.route_versions WHERE id=(p->>'route')::int FOR UPDATE;
    IF r.status<>'Draft' OR r.edit_version IS DISTINCT FROM (p->>'version')::int THEN RAISE EXCEPTION 'ROUTE_VERSION_CONFLICT'; END IF;
    IF action='add' THEN
        UPDATE engineering.route_steps SET enabled=true WHERE route_version_id=r.id AND process_id=(p->>'process')::int AND NOT enabled;
        IF FOUND THEN
            UPDATE engineering.route_versions SET edit_version=edit_version+1 WHERE id=r.id;
            RETURN jsonb_build_object('id',r.id);
        END IF;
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
        INSERT INTO engineering.route_steps(route_version_id,process_id,position)
        VALUES (r.id,(p->>'process')::int,(SELECT coalesce(max(position),0)+1 FROM engineering.route_steps WHERE route_version_id=r.id));
    ELSE
        SELECT * INTO STRICT s FROM engineering.route_steps WHERE id=(p->>'step')::int AND route_version_id=r.id AND enabled;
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
