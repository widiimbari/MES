-- Power Check reads PP_POWER_CHECK_ITEM by PRODUCEID, not by master recipe.
CREATE TABLE planning.wo_power_check_lists (
    wo_id uuid NOT NULL REFERENCES planning.production_orders,
    revision integer NOT NULL CHECK (revision > 0),
    rows jsonb NOT NULL CHECK (jsonb_typeof(rows) = 'array'),
    saved_by uuid NOT NULL REFERENCES mes.users,
    saved_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    PRIMARY KEY (wo_id, revision)
);
CREATE TRIGGER wo_power_check_immutable BEFORE UPDATE OR DELETE ON planning.wo_power_check_lists
    FOR EACH ROW EXECUTE FUNCTION mes.immutable_row();
CREATE TRIGGER wo_power_check_no_truncate BEFORE TRUNCATE ON planning.wo_power_check_lists
    FOR EACH STATEMENT EXECUTE FUNCTION mes.immutable_row();

CREATE FUNCTION planning.is_power_check_step(step jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
    SELECT coalesce(lower(btrim(step #>> '{step_settings,function_software}'))='powerchecksoftware',false)
$$;

CREATE FUNCTION planning.wo_power_check_read(wo uuid, step_id integer, wanted integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE step jsonb; entry planning.wo_power_check_lists%ROWTYPE;
BEGIN
    SELECT s INTO STRICT step FROM planning.production_orders o
    JOIN engineering.released_route_steps r ON r.route_id=o.route_version_id
    CROSS JOIN LATERAL jsonb_array_elements(r.steps) s
    WHERE o.id=wo AND (s->>'id')::integer=step_id AND (s->>'enabled')::boolean;
    IF NOT planning.is_power_check_step(step) THEN RAISE EXCEPTION 'POWER_CHECK_UNSUPPORTED'; END IF;
    IF (step->>'flow_control')::integer NOT IN (0,1,2) THEN RAISE EXCEPTION 'UNSUPPORTED_FLOW_CONTROL'; END IF;
    SELECT * INTO entry FROM planning.wo_power_check_lists WHERE wo_id=wo AND (wanted IS NULL OR revision=wanted)
      ORDER BY revision DESC LIMIT 1;
    IF NOT FOUND AND wanted IS NOT NULL AND wanted<>0 THEN RAISE NO_DATA_FOUND; END IF;
    RETURN jsonb_build_object('wo_id',wo,'step_id',step_id,'revision',coalesce(entry.revision,0),'rows',coalesce(entry.rows,'[]'::jsonb));
END $$;

CREATE FUNCTION planning.wo_power_check_save(p jsonb, actor uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE wo uuid := (p->>'wo_id')::uuid; step_id integer := (p->>'step_id')::integer;
    state text; current_list jsonb; new_rows jsonb; ver integer; item jsonb; ch record; hi text; lo text;
BEGIN
    -- Serialize writers for this WO before reading its latest list revision.
    SELECT status INTO STRICT state FROM planning.production_orders WHERE id=wo FOR UPDATE;
    current_list:=planning.wo_power_check_read(wo,step_id);
    IF state NOT IN ('Draft','Released') THEN RAISE EXCEPTION 'POWER_CHECK_WO_LOCKED'; END IF;
    IF jsonb_typeof(p->'expected_revision') IS DISTINCT FROM 'number' OR (p->>'expected_revision') !~ '^[0-9]+$'
      OR jsonb_typeof(p->'rows') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'INVALID_POWER_CHECK'; END IF;
    ver:=(current_list->>'revision')::integer;
    IF ver<>(p->>'expected_revision')::numeric THEN RAISE EXCEPTION 'POWER_CHECK_REVISION_CONFLICT'; END IF;
    IF jsonb_array_length(p->'rows')>256 THEN RAISE EXCEPTION 'INVALID_POWER_CHECK'; END IF;
    FOR item IN SELECT value FROM jsonb_array_elements(p->'rows') LOOP
      IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR jsonb_typeof(item->'fields') IS DISTINCT FROM 'object'
        OR jsonb_typeof(item->'run_index') IS DISTINCT FROM 'number' OR item->>'run_index' !~ '^[0-9]+$'
        THEN RAISE EXCEPTION 'INVALID_POWER_CHECK'; END IF;
      IF item-'fields'-'run_index'<>'{}'::jsonb OR (item->>'run_index')::numeric>2147483647 OR item->'fields'='{}'::jsonb
         OR EXISTS (SELECT FROM jsonb_each(item->'fields') f WHERE jsonb_typeof(f.value)<>'string' OR length(f.value#>>'{}')>512
            OR (f.key NOT IN ('FUNPLANNAME','METERTYPE','VOLTAGEPERCENT','CURRENTPERCENT','POWERFACTOR','PULSECONSTANT',
                 'VOLTAGEPHASE','CURRENTPHASE','METERFREQUENCY','YOUWUGONG','IBBURDEN','INTSEQUENCE','CURRENTREVERSE',
                 'POINTNAME','ERRORLIMITUP','ERRORLIMITDOWN','ERRORNUMBER','DOUBLELOOP')
                AND f.key !~ '^([ZABC](YOUGONG|WUGONG)|[ABC](VOLERR|CURRERR))(UP|DOWN)?$'))
         THEN RAISE EXCEPTION 'INVALID_POWER_CHECK'; END IF;
      -- The editor requires two ordered numeric limits for an enabled channel (frmSetPlan:595-620).
      FOR ch IN SELECT * FROM jsonb_each_text(item->'fields') f WHERE f.key ~ '^([ZABC](YOUGONG|WUGONG)|[ABC](VOLERR|CURRERR))$' LOOP
        IF ch.value NOT IN ('0','1') THEN RAISE EXCEPTION 'INVALID_POWER_CHECK'; END IF;
        IF ch.value='1' THEN
          hi:=btrim(item->'fields'->>(ch.key||'UP')); lo:=btrim(item->'fields'->>(ch.key||'DOWN'));
          IF coalesce(hi,'') !~ '^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)$' OR coalesce(lo,'') !~ '^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)$'
            THEN RAISE EXCEPTION 'INVALID_POWER_CHECK'; END IF;
          IF hi::numeric < lo::numeric THEN RAISE EXCEPTION 'INVALID_POWER_CHECK'; END IF;
        END IF;
      END LOOP;
    END LOOP;
    IF EXISTS (SELECT FROM jsonb_array_elements(p->'rows') x GROUP BY (x->>'run_index')::integer HAVING count(*)>1)
      THEN RAISE EXCEPTION 'INVALID_POWER_CHECK'; END IF;
    SELECT coalesce(jsonb_agg(x ORDER BY (x->>'run_index')::integer),'[]'::jsonb) INTO new_rows FROM jsonb_array_elements(p->'rows') x;
    INSERT INTO planning.wo_power_check_lists(wo_id,revision,rows,saved_by) VALUES(wo,ver+1,new_rows,actor);
    RETURN jsonb_build_object('wo_id',wo,'step_id',step_id,'revision',ver+1,'rows',new_rows);
END $$;
