-- Private regression: legacy Control 3/4 must be refused before the
-- sequential eligibility fallback, even for a legacy WO with active bindings.
-- Also verifies Control 1 reactivation is draft-only and preserves released
-- route immutability.
BEGIN;
DO $$
DECLARE
    model integer;
    base_route integer;
    legacy_wo uuid;
    actor uuid;
    unit_barcode text;
    step3 integer;
    step4 integer;
    station3 integer;
    station4 integer;
    agent uuid;
    assignment bigint;
    process10 smallint;
    react_route integer;
    immutable_route integer;
    disabled_step integer;
    check3 record;
    check4 record;
    admit3 record;
    admit4 record;
    message text;
    runs_before bigint;
BEGIN
    SELECT model_revision_id,route_version_id,id INTO STRICT model,base_route,legacy_wo
      FROM planning.production_orders WHERE order_no='QA-WO-ONE';
    UPDATE planning.production_orders SET status='Released' WHERE id=legacy_wo;
    SELECT id INTO STRICT actor FROM mes.users WHERE login_name='qa-local-flow';

    SELECT s.id,b.station_id INTO STRICT step3,station3
      FROM engineering.route_steps s
      JOIN engineering.step_station_bindings b ON b.route_step_id=s.id AND b.active
      JOIN mes.stations t ON t.id=b.station_id AND t.active
     WHERE s.route_version_id=base_route AND s.enabled
     ORDER BY s.position LIMIT 1;
    step4 := step3;
    station4 := station3;
    SELECT primary_barcode INTO STRICT unit_barcode FROM production.units WHERE order_id=legacy_wo ORDER BY primary_barcode LIMIT 1;
    SELECT a.id,a.agent_id INTO assignment,agent
      FROM mes.agent_assignments a
      JOIN mes.station_agents sa ON sa.id=a.agent_id AND sa.station_id=station3 AND sa.active
     WHERE a.station_id=station3 AND a.valid_from<=clock_timestamp()
       AND (a.valid_until IS NULL OR a.valid_until>clock_timestamp())
     ORDER BY a.id LIMIT 1;
    IF assignment IS NULL THEN
        INSERT INTO mes.station_agents(station_id,code,version,credential_ref)
          VALUES (station3,'QA-LEGACY-AG','1.0.0','qa://legacy') RETURNING id INTO agent;
        INSERT INTO mes.agent_assignments(valid_from,agent_id,station_id,assignment_version)
          VALUES (now()-interval '1 day',agent,station3,1) RETURNING id INTO assignment;
    END IF;

    SELECT id INTO STRICT process10 FROM engineering.process_definitions WHERE code='PRC-10';
    -- Prepare both Control 1 cases while the source route is still supported.
    react_route := (engineering.route_draft(jsonb_build_object('model_id',model,'base',base_route)) ->> 'id')::integer;
    INSERT INTO engineering.route_steps(route_version_id,process_id,flow_control,position,enabled,required_for_completion)
      VALUES (react_route,process10,1,
        (SELECT max(position)+1 FROM engineering.route_steps WHERE route_version_id=react_route),false,false)
      RETURNING id INTO disabled_step;
    PERFORM engineering.edit_route(jsonb_build_object('route',react_route,'version',0,'action','add','process',process10));
    IF (SELECT enabled FROM engineering.route_steps WHERE id=disabled_step) IS DISTINCT FROM true
       OR (SELECT count(*) FROM engineering.route_steps WHERE route_version_id=react_route AND process_id=process10)<>1
    THEN RAISE EXCEPTION 'CONTROL1_REACTIVATION_FAILED'; END IF;
    BEGIN
        PERFORM engineering.edit_route(jsonb_build_object('route',react_route,'version',1,'action','add','process',process10));
        RAISE EXCEPTION 'ACTIVE_CONTROL1_DUPLICATE_UNEXPECTEDLY_ACCEPTED';
    EXCEPTION WHEN raise_exception THEN
        GET STACKED DIAGNOSTICS message=MESSAGE_TEXT;
        IF message<>'ROUTE_STEP_ALREADY_EXISTS' THEN RAISE; END IF;
    END;

    -- Release the reactivated draft, then fork it so the released child is
    -- tested with the same disabled Control 1 row and no duplicate process.
    PERFORM engineering.edit_route(jsonb_build_object('route',react_route,'version',1,'action','release'));
    immutable_route := (engineering.route_draft(jsonb_build_object('model_id',model,'base',react_route)) ->> 'id')::integer;
    PERFORM engineering.edit_route(jsonb_build_object('route',immutable_route,'version',0,'action','release'));
    BEGIN
        PERFORM engineering.edit_route(jsonb_build_object('route',immutable_route,'version',0,'action','add','process',process10));
        RAISE EXCEPTION 'RELEASED_CONTROL1_REACTIVATION_UNEXPECTEDLY_ACCEPTED';
    EXCEPTION WHEN raise_exception THEN
        GET STACKED DIAGNOSTICS message=MESSAGE_TEXT;
        IF message<>'ROUTE_VERSION_CONFLICT' THEN RAISE; END IF;
    END;

    -- Simulate historical rows without weakening the production guards: the
    -- transaction rolls back after readback, and the NOT VALID FK remains
    -- only inside this isolated regression.
    ALTER TABLE engineering.route_steps DISABLE TRIGGER child_guard_trg;
    ALTER TABLE engineering.route_steps DISABLE TRIGGER route_step_supported_control;
    ALTER TABLE engineering.route_steps DROP CONSTRAINT route_steps_flow_control_fkey;
    UPDATE engineering.route_steps SET flow_control=3 WHERE id=step3;
    ALTER TABLE engineering.route_steps ADD CONSTRAINT route_steps_flow_control_fkey
      FOREIGN KEY (flow_control) REFERENCES engineering.flow_policies(legacy_code) NOT VALID;
    ALTER TABLE engineering.route_steps ENABLE TRIGGER child_guard_trg;
    ALTER TABLE engineering.route_steps ENABLE TRIGGER route_step_supported_control;

    SELECT count(*) INTO runs_before FROM production.process_runs WHERE unit_id=(SELECT u.id FROM production.units u WHERE u.primary_barcode=unit_barcode);
    SELECT * INTO STRICT check3 FROM mes.check_eligibility(unit_barcode,step3,station3);
    SELECT * INTO STRICT admit3 FROM mes.admit_run(unit_barcode,step3,station3,agent,assignment,actor);
    IF check3.eligible OR check3.reason_code<>'UNSUPPORTED_FLOW_CONTROL' OR check3.flow_control<>3
       OR admit3.admitted OR admit3.run_id IS NOT NULL OR admit3.reason_code<>'UNSUPPORTED_FLOW_CONTROL'
       OR (SELECT count(*) FROM production.process_runs WHERE unit_id=(SELECT u.id FROM production.units u WHERE u.primary_barcode=unit_barcode))<>runs_before
    THEN RAISE EXCEPTION 'LEGACY_CONTROL3_GUARD_FAILED check=(%,%,%) admit=(%,%)',check3.eligible,check3.reason_code,check3.flow_control,admit3.admitted,admit3.reason_code; END IF;

    ALTER TABLE engineering.route_steps DISABLE TRIGGER child_guard_trg;
    ALTER TABLE engineering.route_steps DISABLE TRIGGER route_step_supported_control;
    ALTER TABLE engineering.route_steps DROP CONSTRAINT route_steps_flow_control_fkey;
    UPDATE engineering.route_steps SET flow_control=4 WHERE id=step4;
    ALTER TABLE engineering.route_steps ADD CONSTRAINT route_steps_flow_control_fkey
      FOREIGN KEY (flow_control) REFERENCES engineering.flow_policies(legacy_code) NOT VALID;
    ALTER TABLE engineering.route_steps ENABLE TRIGGER child_guard_trg;
    ALTER TABLE engineering.route_steps ENABLE TRIGGER route_step_supported_control;
    SELECT * INTO STRICT check4 FROM mes.check_eligibility(unit_barcode,step4,station4);
    SELECT * INTO STRICT admit4 FROM mes.admit_run(unit_barcode,step4,station4,agent,assignment,actor);
    IF check4.eligible OR check4.reason_code<>'UNSUPPORTED_FLOW_CONTROL' OR check4.flow_control<>4
       OR admit4.admitted OR admit4.run_id IS NOT NULL OR admit4.reason_code<>'UNSUPPORTED_FLOW_CONTROL'
       OR (SELECT count(*) FROM production.process_runs WHERE unit_id=(SELECT u.id FROM production.units u WHERE u.primary_barcode=unit_barcode))<>runs_before
    THEN RAISE EXCEPTION 'LEGACY_CONTROL4_GUARD_FAILED check=(%,%,%) admit=(%,%)',check4.eligible,check4.reason_code,check4.flow_control,admit4.admitted,admit4.reason_code; END IF;

END $$;
SELECT 'PASS legacy Control 3/4 PostgreSQL eligibility + admission refusal; draft Control 1 reactivation; released immutability' AS result;
ROLLBACK;
