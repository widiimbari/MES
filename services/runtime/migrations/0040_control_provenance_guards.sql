-- Legacy Control 3/4 rows remain readable, but no longer qualify for authoring,
-- station binding, release, readiness, or WO assignment.
CREATE FUNCTION engineering.reject_unsupported_flow_control()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE code smallint;
BEGIN
    code:=CASE WHEN TG_OP='DELETE' THEN OLD.flow_control ELSE NEW.flow_control END;
    IF code NOT IN (0,1,2) OR (TG_OP='UPDATE' AND OLD.flow_control NOT IN (0,1,2))
    THEN RAISE EXCEPTION 'UNSUPPORTED_FLOW_CONTROL'; END IF;
    IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;

CREATE TRIGGER route_step_supported_control
    BEFORE INSERT OR UPDATE OR DELETE ON engineering.route_steps
    FOR EACH ROW EXECUTE FUNCTION engineering.reject_unsupported_flow_control();

CREATE FUNCTION engineering.reject_unsupported_binding_control()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT FROM engineering.route_steps s
               WHERE s.id=CASE WHEN TG_OP='DELETE' THEN OLD.route_step_id ELSE NEW.route_step_id END
                 AND s.flow_control NOT IN (0,1,2))
       OR (TG_OP='UPDATE' AND EXISTS (SELECT FROM engineering.route_steps s
               WHERE s.id=OLD.route_step_id AND s.flow_control NOT IN (0,1,2)))
    THEN RAISE EXCEPTION 'UNSUPPORTED_FLOW_CONTROL'; END IF;
    IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;

CREATE TRIGGER binding_supported_control
    BEFORE INSERT OR UPDATE OR DELETE ON engineering.step_station_bindings
    FOR EACH ROW EXECUTE FUNCTION engineering.reject_unsupported_binding_control();

CREATE OR REPLACE FUNCTION engineering.require_station_coverage()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE route_id integer;
BEGIN
    IF TG_TABLE_NAME='route_versions' THEN route_id:=NEW.id; ELSE route_id:=NEW.route_version_id; END IF;
    IF EXISTS (SELECT FROM engineering.route_steps WHERE route_version_id=route_id AND enabled AND flow_control NOT IN (0,1,2))
    THEN RAISE EXCEPTION 'UNSUPPORTED_FLOW_CONTROL'; END IF;
    IF NOT engineering.route_has_station_coverage(route_id) THEN RAISE EXCEPTION 'REQUIRED_STEP_STATION_MISSING'; END IF;
    RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION engineering.route_has_station_coverage(route_id integer)
RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT NOT EXISTS (
        SELECT FROM engineering.route_steps s
        WHERE s.route_version_id=route_id AND s.enabled
          AND (s.flow_control NOT IN (0,1,2) OR s.required_for_completion)
          AND (s.flow_control NOT IN (0,1,2) OR NOT EXISTS (
              SELECT FROM engineering.step_station_bindings b
              JOIN mes.stations t ON t.id=b.station_id AND t.active
              JOIN engineering.station_operation_profiles p ON p.id=b.operation_profile_id AND p.status='Released'
              WHERE b.route_step_id=s.id AND b.active))
    )
$$;

CREATE OR REPLACE FUNCTION engineering.draft_record_action(p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE source text:=p->>'source'; key_ text:=p->>'id'; remove_ boolean:=p->>'action'='delete';
    token text; before_ jsonb; rev integer; material_ text; flow smallint;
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
        SELECT v.id,v.edit_version::text,to_jsonb(s),s.flow_control INTO STRICT rev,token,before_,flow
            FROM engineering.route_steps s JOIN engineering.route_versions v ON s.route_version_id=v.id
            WHERE s.id=key_::int AND s.enabled AND v.status='Draft' FOR UPDATE OF v,s;
        IF flow NOT IN (0,1,2) THEN RAISE EXCEPTION 'UNSUPPORTED_FLOW_CONTROL'; END IF;
        IF token IS DISTINCT FROM p->>'version' THEN RAISE EXCEPTION 'RECORD_CHANGED'; END IF;
        IF remove_ THEN UPDATE engineering.route_steps SET enabled=false WHERE id=key_::int;
        ELSE UPDATE engineering.route_steps SET flow_control=(p->>'value')::int WHERE id=key_::int; END IF;
        UPDATE engineering.route_versions SET edit_version=edit_version+1 WHERE id=rev;
    ELSE RAISE EXCEPTION 'INVALID_RECORD_ACTION'; END IF;
    RETURN jsonb_build_object('source',source,'id',key_,'previous',before_,'action',p->>'action');
END $$;

-- Point/expected edits can otherwise mutate a Draft recipe without updating
-- route_steps. Check the owning step before any recipe copy or item change.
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

-- Keep row_id (runtime identity), source_id (PIMS command identity), and
-- source_item_id (PIMS item identity) distinct during Function Plan forks.
DO $$
DECLARE definition text;
BEGIN
    SELECT pg_get_functiondef('engineering.save_function_plan(jsonb)'::regprocedure) INTO definition;
    IF position('source_item_id' IN definition)=0 THEN
        definition:=replace(definition,
            'AS source_id,r->''values'' AS vals,',
            'AS source_id,coalesce(nullif(r#>>''{values,source_item_id}'',''''),nullif(r->>''source_item_id'','''')) AS source_item_id,r->''values'' AS vals,');
        definition:=replace(definition,
            'jsonb_build_object(''row_id'',rid,''source_id'',source_id,''cmdgroup'',grp,',
            'jsonb_build_object(''row_id'',rid,''source_id'',source_id,''source_item_id'',source_item_id,''cmdgroup'',grp,');
        definition:=replace(definition,
            'AND c.request_template->>''source_order'' IS NOT DISTINCT FROM b.request_template->>''source_order''',
            'AND c.request_template->>''source_item_id'' IS NOT DISTINCT FROM b.request_template->>''source_item_id''
               AND c.request_template->>''source_order'' IS NOT DISTINCT FROM b.request_template->>''source_order''');
        IF position('source_item_id' IN definition)=0 THEN RAISE EXCEPTION 'FUNCTION_PLAN_PROVENANCE_PATCH_FAILED'; END IF;
        EXECUTE definition;
    END IF;
END $$;
