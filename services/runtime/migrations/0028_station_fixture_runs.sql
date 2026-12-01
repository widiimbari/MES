-- Only provisioned local fixture cases are runnable through the inert station endpoint.
CREATE TABLE production.station_fixture_cases (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    unit_id uuid NOT NULL REFERENCES production.units,
    step_id integer NOT NULL REFERENCES engineering.route_steps,
    agent_id uuid NOT NULL REFERENCES mes.station_agents,
    responses jsonb NOT NULL CHECK (jsonb_typeof(responses)='object'),
    observations jsonb NOT NULL CHECK (jsonb_typeof(observations)='object'),
    UNIQUE(unit_id,step_id,agent_id)
);
CREATE TRIGGER fixture_case_immutable BEFORE UPDATE OR DELETE ON production.station_fixture_cases
    FOR EACH ROW EXECUTE FUNCTION mes.immutable_row();

CREATE TABLE production.station_fixture_runs (
    run_id uuid PRIMARY KEY REFERENCES production.process_runs,
    request_key uuid NOT NULL UNIQUE,
    case_id bigint NOT NULL UNIQUE REFERENCES production.station_fixture_cases
);
CREATE FUNCTION production.guard_fixture_run_link() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
    IF NOT EXISTS(
      SELECT FROM production.process_runs r JOIN production.station_fixture_cases fc ON fc.id=NEW.case_id
      JOIN mes.configuration_snapshots cs ON cs.id=r.config_snapshot_id
      JOIN engineering.station_operation_profiles op ON op.id=r.operation_profile_id
      JOIN mes.driver_packages drv ON drv.id=op.driver_package_id
      WHERE r.id=NEW.run_id AND r.execution_state='Running' AND r.recovery_state='Active' AND r.lease_expires_at>clock_timestamp()
        AND (fc.unit_id,fc.step_id,fc.agent_id)=(r.unit_id,r.route_step_id,r.agent_id)
        AND (cs.recipe_version_id,cs.operation_profile_id)=(r.recipe_version_id,r.operation_profile_id)
        AND r.context_snapshot=cs.body AND cs.body @> jsonb_build_object('executor','inert-replay','case',fc.id,
             'agent',fc.agent_id,'step',fc.step_id,'recipe',r.recipe_version_id,'profile',op.id,
             'driver_id',drv.id,'adapter',op.connection_settings->'adapter')
        AND op.operation_mode='MANUAL' AND op.execution_owner='AGENT_EXECUTED' AND op.transport='SIMULATED'
        AND drv.artifact_ref='inert-fixture' AND drv.status='Released'
    ) THEN RAISE EXCEPTION 'STATION_FIXTURE_CONTEXT_MISMATCH'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER fixture_run_guard BEFORE INSERT ON production.station_fixture_runs
    FOR EACH ROW EXECUTE FUNCTION production.guard_fixture_run_link();
CREATE TRIGGER fixture_run_immutable BEFORE UPDATE OR DELETE ON production.station_fixture_runs
    FOR EACH ROW EXECUTE FUNCTION mes.immutable_row();

CREATE TABLE quality.station_command_results (
    run_id uuid NOT NULL REFERENCES production.station_fixture_runs,
    command_id bigint NOT NULL REFERENCES engineering.recipe_commands,
    recipe_version_id integer NOT NULL REFERENCES engineering.recipe_versions,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    response jsonb,
    passed boolean NOT NULL,
    PRIMARY KEY(run_id,command_id)
);

-- The station records actual adapter replies. The DB independently evaluates those replies.
CREATE FUNCTION quality.guard_station_command() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE r production.process_runs%ROWTYPE; c engineering.recipe_commands%ROWTYPE; f production.station_fixture_cases%ROWTYPE;
    mode text; next_id bigint;
BEGIN
    SELECT * INTO STRICT r FROM production.process_runs WHERE id=NEW.run_id FOR UPDATE;
    SELECT fc.* INTO STRICT f FROM production.station_fixture_runs fr
      JOIN production.station_fixture_cases fc ON fc.id=fr.case_id
      WHERE fr.run_id=r.id AND (fc.unit_id,fc.step_id,fc.agent_id)=(r.unit_id,r.route_step_id,r.agent_id);
    IF r.execution_state<>'Running' OR r.recovery_state<>'Active' OR r.lease_expires_at<=clock_timestamp()
       THEN RAISE EXCEPTION 'RUN_NOT_ACTIVE'; END IF;
    SELECT * INTO STRICT c FROM engineering.recipe_commands WHERE id=NEW.command_id AND recipe_version_id=r.recipe_version_id;
    IF NEW.recipe_version_id IS DISTINCT FROM r.recipe_version_id THEN RAISE EXCEPTION 'COMMAND_REVISION_MISMATCH'; END IF;
    SELECT rc.id INTO next_id FROM engineering.recipe_commands rc WHERE rc.recipe_version_id=r.recipe_version_id
      AND NOT EXISTS(SELECT FROM quality.station_command_results e WHERE e.run_id=r.id AND e.command_id=rc.id)
      ORDER BY rc.position LIMIT 1;
    IF c.id IS DISTINCT FROM next_id OR EXISTS(SELECT FROM quality.station_command_results WHERE run_id=r.id AND NOT passed)
       THEN RAISE EXCEPTION 'COMMAND_OUT_OF_ORDER'; END IF;
    IF c.test_item_id IS NOT NULL AND NOT EXISTS(SELECT FROM production.item_dispatches WHERE run_id=r.id AND item_id=c.test_item_id)
       THEN RAISE EXCEPTION 'ITEM_NOT_DISPATCHED'; END IF;
    IF NEW.response IS DISTINCT FROM f.responses->(c.request_template->>'row_id')
       THEN RAISE EXCEPTION 'FIXTURE_RESPONSE_MISMATCH'; END IF;
    mode:=c.request_template->>'execution_way';
    NEW.passed:=coalesce(NEW.response->'ok'='true'::jsonb AND CASE mode
       WHEN 'Check' THEN jsonb_typeof(NEW.response->'observed')='string' AND NEW.response->'observed'=c.request_template->'write_data'
       WHEN 'Read' THEN jsonb_typeof(NEW.response->'observed')='string' AND NEW.response->>'observed'<>''
       ELSE mode IN ('Run','Write') END,false);
    RETURN NEW;
END $$;
CREATE TRIGGER fixture_command_guard BEFORE INSERT ON quality.station_command_results
    FOR EACH ROW EXECUTE FUNCTION quality.guard_station_command();
CREATE TRIGGER fixture_command_immutable BEFORE UPDATE OR DELETE ON quality.station_command_results
    FOR EACH ROW EXECUTE FUNCTION mes.immutable_row();


CREATE FUNCTION production.station_fixture_evidence(target uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('run',r.id,'wo',o.order_no,'barcode',u.primary_barcode,'context',cs.body,
    'outcome',r.outcome,'acceptance',r.acceptance_state,'commands',coalesce((
      SELECT jsonb_agg(jsonb_build_object('position',c.position,'command_id',c.id,'recipe',e.recipe_version_id,
        'code',c.command_code,'item',c.test_item_id,'source',c.request_template,'response',e.response,
        'passed',e.passed,'time',e.recorded_at) ORDER BY c.position)
      FROM quality.station_command_results e JOIN engineering.recipe_commands c ON c.id=e.command_id WHERE e.run_id=r.id),'[]'),
    'items',coalesce((SELECT jsonb_agg(jsonb_build_object('item',d.item_id,'dispatch',d.id,'time',d.dispatched_at,
      'parent_result',d.parent_result_id,'result',x.id,'code',i.code,'outcome',x.outcome,'actual',x.actual,
      'samples',coalesce((SELECT jsonb_agg(jsonb_build_object('point',m.point_code,'sample',m.sample_no,'value',m.value_numeric)
         ORDER BY m.point_code,m.sample_no) FROM quality.measurements m WHERE m.item_result_id=x.id),'[]')) ORDER BY i.position)
      FROM production.item_dispatches d JOIN engineering.test_items i ON i.id=d.item_id
      LEFT JOIN quality.test_item_results x ON x.run_id=r.id AND x.test_item_id=i.id WHERE d.run_id=r.id),'[]'))
 FROM production.station_fixture_runs f JOIN production.process_runs r ON r.id=f.run_id
 JOIN production.units u ON u.id=r.unit_id JOIN planning.production_orders o ON o.id=r.order_id
 JOIN mes.configuration_snapshots cs ON cs.id=r.config_snapshot_id WHERE r.id=target
$$;

-- Explicit, revision-scoped command-only FCT. Optional-only and item-based recipes keep their original guards.
CREATE FUNCTION engineering.fixture_fct_command_plan(recipe integer) RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT EXISTS(SELECT FROM engineering.recipe_versions v JOIN engineering.recipes p ON p.id=v.recipe_id
      WHERE v.id=recipe AND p.template_kind='FCT' AND v.config_mode='FEATURE_ONLY'
        AND v.parameters->'station_command_plan'='true'::jsonb
        AND EXISTS(SELECT FROM engineering.recipe_commands c WHERE c.recipe_version_id=v.id)
        AND NOT EXISTS(SELECT FROM engineering.test_items i WHERE i.recipe_version_id=v.id))
$$;
CREATE FUNCTION quality.fixture_fct_pass(target uuid, recipe integer) RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT engineering.fixture_fct_command_plan(recipe) AND EXISTS(
      SELECT FROM production.station_fixture_runs fr JOIN production.process_runs r ON r.id=fr.run_id
      JOIN production.station_fixture_cases fc ON fc.id=fr.case_id
      JOIN engineering.recipe_versions v ON v.id=r.recipe_version_id
      WHERE r.id=target AND v.id=recipe AND (fc.unit_id,fc.step_id,fc.agent_id)=(r.unit_id,r.route_step_id,r.agent_id)
        AND v.parameters->>'command_evaluator'='fixture-ack-check-v1'
        AND EXISTS(SELECT FROM engineering.recipe_commands c WHERE c.recipe_version_id=recipe AND c.request_template->>'execution_way'='Check')
        AND NOT EXISTS(SELECT FROM engineering.recipe_commands c WHERE c.recipe_version_id=recipe
            AND NOT EXISTS(SELECT FROM quality.station_command_results e WHERE e.run_id=r.id AND e.command_id=c.id
                            AND e.recipe_version_id=v.id AND e.passed)))
$$;

-- Preserve the installed versions of the unrelated guards (including the moved schemas from 0003).
DO $migration$
DECLARE spec record; src text;
BEGIN
    FOR spec IN SELECT * FROM (VALUES
       ('mes.version_guard()'::regprocedure,
        'IF NOT EXISTS (SELECT 1 FROM engineering.test_items WHERE recipe_version_id = NEW.id) THEN',
        'IF NOT EXISTS (SELECT 1 FROM engineering.test_items WHERE recipe_version_id = NEW.id) AND NOT (NEW.parameters->''station_command_plan'' IS NOT DISTINCT FROM ''true''::jsonb AND NEW.config_mode=''FEATURE_ONLY'' AND EXISTS(SELECT FROM engineering.recipes WHERE id=NEW.recipe_id AND template_kind=''FCT'') AND EXISTS(SELECT FROM engineering.recipe_commands WHERE recipe_version_id=NEW.id)) THEN'),
       ('mes.run_guard()'::regprocedure,
        'IF NOT EXISTS (SELECT 1 FROM engineering.test_items WHERE recipe_version_id = NEW.recipe_version_id AND required) THEN',
        'IF NOT EXISTS (SELECT 1 FROM engineering.test_items WHERE recipe_version_id = NEW.recipe_version_id AND required) AND NOT quality.fixture_fct_pass(NEW.id,NEW.recipe_version_id) THEN'),
       ('engineering.save_function_plan(jsonb)'::regprocedure,
        'IF NOT EXISTS(SELECT FROM engineering.test_items WHERE recipe_version_id=rec) THEN',
        'IF NOT EXISTS(SELECT FROM engineering.test_items WHERE recipe_version_id=rec) AND NOT EXISTS(SELECT FROM engineering.recipe_versions v JOIN engineering.recipes r ON r.id=v.recipe_id WHERE v.id=rec AND r.template_kind=''FCT'' AND v.config_mode=''FEATURE_ONLY'' AND v.parameters->''station_command_plan''=''true''::jsonb) THEN')
    ) AS edits(fn,anchor,replacement) LOOP
      src:=pg_get_functiondef(spec.fn);
      IF cardinality(string_to_array(src,spec.anchor))<>2 THEN RAISE EXCEPTION 'Unexpected definition of %',spec.fn; END IF;
      EXECUTE replace(src,spec.anchor,spec.replacement);
    END LOOP;
END $migration$;

