-- Regression in the private station fixture. All operations in this additional run roll back.
BEGIN;
DO $check$
DECLARE baseline production.process_runs%ROWTYPE; f production.station_fixture_cases%ROWTYPE;
        code text; body jsonb; snap bigint; target uuid; c engineering.recipe_commands%ROWTYPE; refused boolean;
BEGIN
    IF current_database()<>'funcaudit' THEN RAISE EXCEPTION 'Private funcaudit database required'; END IF;
    SELECT r.* INTO STRICT baseline FROM production.process_runs r JOIN planning.production_orders o ON o.id=r.order_id
       JOIN engineering.route_steps s ON s.id=r.route_step_id WHERE o.order_no='QA-ST-EVAL' AND s.position=1 AND r.outcome='PASS';
    SELECT u.primary_barcode INTO STRICT code FROM production.units u WHERE u.order_id=baseline.order_id ORDER BY u.primary_barcode OFFSET 5 LIMIT 1;
    SELECT fc.* INTO STRICT f FROM production.station_fixture_cases fc JOIN production.units u ON u.id=fc.unit_id
       WHERE u.primary_barcode=code AND fc.step_id=baseline.route_step_id AND fc.agent_id=baseline.agent_id;
    body:=baseline.context_snapshot||jsonb_build_object('case',f.id);
    INSERT INTO mes.configuration_snapshots(recipe_version_id,operation_profile_id,body,digest)
       VALUES(baseline.recipe_version_id,baseline.operation_profile_id,body,sha256('seed')) RETURNING id INTO snap;
    SELECT run_id INTO STRICT target FROM mes.admit_run(code,f.step_id,baseline.station_id,f.agent_id,
       baseline.assignment_id,baseline.operator_id,NULL,NULL,900,snap,body) WHERE admitted;
    INSERT INTO production.station_fixture_runs(run_id,case_id,request_key) VALUES(target,f.id,uuidv7());
    IF quality.fixture_fct_pass(target,baseline.recipe_version_id) THEN RAISE EXCEPTION 'Proof leaked from baseline'; END IF;
    SELECT * INTO STRICT c FROM engineering.recipe_commands WHERE recipe_version_id=baseline.recipe_version_id AND position=2;
    refused:=false;
    BEGIN
        INSERT INTO quality.station_command_results VALUES(target,c.id,c.recipe_version_id,clock_timestamp(),f.responses->(c.request_template->>'row_id'),true);
    EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'COMMAND_OUT_OF_ORDER' THEN RAISE; END IF; refused:=true;
    END;
    IF NOT refused THEN RAISE EXCEPTION 'Out-of-order receipt accepted'; END IF;
    SELECT * INTO STRICT c FROM engineering.recipe_commands WHERE recipe_version_id=baseline.recipe_version_id AND position=1;
    refused:=false;
    BEGIN
        INSERT INTO quality.station_command_results VALUES(target,c.id,c.recipe_version_id+1,clock_timestamp(),f.responses->(c.request_template->>'row_id'),true);
    EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'COMMAND_REVISION_MISMATCH' THEN RAISE; END IF; refused:=true;
    END;
    IF NOT refused THEN RAISE EXCEPTION 'Foreign revision accepted'; END IF;
    INSERT INTO quality.station_command_results VALUES(target,c.id,c.recipe_version_id,clock_timestamp(),f.responses->(c.request_template->>'row_id'),true);
    refused:=false;
    BEGIN
        PERFORM mes.complete_run(target,'PASS',sha256('partial'));
    EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'RECIPE_HAS_NO_REQUIRED_ITEMS' THEN RAISE; END IF; refused:=true;
    END;
    IF NOT refused OR mes.valid_step_pass(f.unit_id,f.step_id) THEN RAISE EXCEPTION 'Incomplete evidence advanced the unit'; END IF;
END $check$;
ROLLBACK;

