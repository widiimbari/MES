-- ============================================================================
-- MES Unified Database v1.0 — Isolated Synthetic Regression Suite
-- Covers: PIMS + EMCS + MeterTest + New 27-Process Autoline PLC + STS/Box
-- Ends with ROLLBACK so zero synthetic rows remain.
-- ============================================================================
\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE checks (id serial PRIMARY KEY, label text NOT NULL, status text NOT NULL);

CREATE FUNCTION pg_temp.assert_true(p_ok boolean, p_label text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'ASSERTION_FAILED: %', p_label;
  END IF;
  INSERT INTO checks (label, status) VALUES (p_label, 'PASS');
END $$;

CREATE FUNCTION pg_temp.expect_reject(p_sql text, p_label text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_rejected boolean := false;
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    v_rejected := true;
  END;
  PERFORM pg_temp.assert_true(v_rejected, p_label);
END $$;

-- 0. Verify canonical seeds
SELECT pg_temp.assert_true((SELECT count(*) = 27 FROM engineering.process_definitions WHERE code LIKE 'PRC-%'), 'Seed: 27 line processes PRC-01..27');
SELECT pg_temp.assert_true((SELECT count(*) = 11 FROM engineering.process_definitions WHERE planned_autoline), 'Seed: 11 planned Autoline processes PRC-06..16');
SELECT pg_temp.assert_true((SELECT count(*) = 11 FROM engineering.evaluator_defs), 'Seed: 11 evaluator families');
SELECT pg_temp.assert_true((SELECT count(*) = 6 FROM quality.defect_codes), 'Seed: 6 MeterTest/MES defect codes');
SELECT pg_temp.assert_true(mes.sts_digit('1234567890') = '3', 'STS: Luhn check digit 1234567890 -> 3');
SELECT pg_temp.assert_true(mes.sts_digit('0000000000') = '0', 'STS: Leading zeros preserved');
SELECT pg_temp.expect_reject($q$SELECT mes.sts_digit('123')$q$, 'STS: Invalid base width rejected');
SELECT pg_temp.expect_reject($q$INSERT INTO mes.users(login_name, display_name, password_hash) VALUES('md5u','MD5','e10adc3949ba59abbe56e057f20f883e')$q$, 'IAM: Legacy 32-hex MD5 hash rejected');

-- 1. Setup topology, users, agents, profiles, recipes & route
DO $$
DECLARE
  v_site smallint;
  v_line smallint;
  v_st_man integer;
  v_st_plc integer;
  v_op uuid;
  v_sup uuid;
  v_agent_man uuid;
  v_agent_plc uuid;
  v_asgn_man bigint;
  v_asgn_plc bigint;
  v_model integer;
  v_mr integer;
  v_eval_num integer;
  v_eval_mask integer;
  v_eval_op integer;
  v_rec_meas integer;
  v_rec_feat integer;
  v_rv_meas integer;
  v_rv_feat integer;
  v_item_v bigint;
  v_item_mask bigint;
  v_item_led bigint;
  v_op_man integer;
  v_op_plc_att integer;
  v_op_plc_auto integer;
  v_route integer;
  v_step1 integer;
  v_step2 integer;
  v_direct integer;
  v_sp_sts smallint;
  v_sp_non smallint;
  v_wo1 uuid;
  v_wo2 uuid;
  v_unit1 uuid;
  v_adm record;
  v_run1 uuid;
  v_run2 uuid;
  v_ir1 bigint;
  v_cycle1 uuid;
  v_cycle2 uuid;
  v_app uuid;
  v_box smallint;
  v_tx1 uuid;
  v_hash bytea := sha256('synthetic'::bytea);
BEGIN
  INSERT INTO mes.sites (code, name) VALUES ('CKR', 'Cikarang') RETURNING id INTO v_site;
  INSERT INTO mes.lines (site_id, code, name) VALUES (v_site, 'L01', 'Line Baru 01') RETURNING id INTO v_line;
  INSERT INTO mes.stations (site_id, line_id, code, name) VALUES (v_site, v_line, 'ST-MAN-01', 'Manual Inspection') RETURNING id INTO v_st_man;
  INSERT INTO mes.stations (site_id, line_id, code, name) VALUES (v_site, v_line, 'ST-PLC-09', 'Autoline Functional') RETURNING id INTO v_st_plc;

  INSERT INTO mes.users (login_name, display_name, password_hash) VALUES ('op01', 'Operator 01', '$argon2id$v=19$m=65536,t=3,p=4$validhash') RETURNING id INTO v_op;
  INSERT INTO mes.users (login_name, display_name, password_hash) VALUES ('sup01', 'Supervisor 01', '$argon2id$v=19$m=65536,t=3,p=4$validhash2') RETURNING id INTO v_sup;

  INSERT INTO mes.station_agents (station_id, code, version, credential_ref) VALUES (v_st_man, 'AG-MAN-01', '1.0.0', 'vault://ag1') RETURNING id INTO v_agent_man;
  INSERT INTO mes.station_agents (station_id, code, version, credential_ref) VALUES (v_st_plc, 'AG-PLC-09', '1.0.0', 'vault://ag9') RETURNING id INTO v_agent_plc;

  INSERT INTO mes.agent_assignments (valid_from, agent_id, station_id, assignment_version)
  VALUES (now() - interval '1 day', v_agent_man, v_st_man, 1) RETURNING id INTO v_asgn_man;
  INSERT INTO mes.agent_assignments (valid_from, agent_id, station_id, assignment_version)
  VALUES (now() - interval '1 day', v_agent_plc, v_st_plc, 1) RETURNING id INTO v_asgn_plc;

  INSERT INTO engineering.product_models (code, name) VALUES ('HXE110', 'Single Phase Smart Meter') RETURNING id INTO v_model;
  INSERT INTO engineering.model_revisions (model_id, revision, program_check_code, content_sha256)
  VALUES (v_model, 1, '0207F926', v_hash) RETURNING id INTO v_mr;
  UPDATE engineering.model_revisions SET status = 'Released' WHERE id = v_mr;

  SELECT id INTO v_eval_num FROM engineering.evaluator_defs WHERE code = 'NUMERIC_BOUND';
  SELECT id INTO v_eval_mask FROM engineering.evaluator_defs WHERE code = 'STATUS_BITMASK_30';
  SELECT id INTO v_eval_op FROM engineering.evaluator_defs WHERE code = 'OPERATOR_YES_NO';

  -- Recipe 1: MIXED (Measurement + Operator judgement) on Manual Station (PRC-01)
  INSERT INTO engineering.recipes (code, name, template_kind) VALUES ('RCP-PCBA-01', 'PCBA Check', 'FCT') RETURNING id INTO v_rec_meas;
  INSERT INTO engineering.recipe_versions (recipe_id, revision, config_mode, content_sha256)
  VALUES (v_rec_meas, 1, 'MIXED', v_hash) RETURNING id INTO v_rv_meas;

  INSERT INTO engineering.test_items (recipe_version_id, evaluator_id, position, item_kind, judgement_source, code, label, expected)
  VALUES (v_rv_meas, v_eval_num, 1, 'MEASUREMENT', 'DEVICE', '3.3V_RAIL', '3.3V Voltage Rail', '{"lower":3100,"upper":3500,"unit":"mV"}')
  RETURNING id INTO v_item_v;

  INSERT INTO engineering.test_points (test_item_id, position, sample_count, point_code, measurement_kind, unit, lower_limit, upper_limit)
  VALUES (v_item_v, 1, 1, 'V3P3', 'DCV', 'mV', 3100, 3500);

  INSERT INTO engineering.test_items (recipe_version_id, evaluator_id, depends_on_item_id, position, item_kind, judgement_source, trigger_mode, code, label, expected)
  VALUES (v_rv_meas, v_eval_op, v_item_v, 2, 'FEATURE', 'OPERATOR', 'AFTER_ITEM_OK', 'LED_BUZZER', 'LED & Buzzer Check', '{"expected":true}')
  RETURNING id INTO v_item_led;

  UPDATE engineering.recipe_versions SET status = 'Released' WHERE id = v_rv_meas;

  -- Recipe 2: FEATURE_ONLY (BitMask30, 0 test_points!) on Auto PLC Station (PRC-09)
  INSERT INTO engineering.recipes (code, name, template_kind) VALUES ('RCP-FUNC-09', 'Autoline Functional', 'INTEGRATED') RETURNING id INTO v_rec_feat;
  INSERT INTO engineering.recipe_versions (recipe_id, revision, config_mode, content_sha256)
  VALUES (v_rec_feat, 1, 'FEATURE_ONLY', v_hash) RETURNING id INTO v_rv_feat;

  INSERT INTO engineering.test_items (recipe_version_id, evaluator_id, position, item_kind, judgement_source, code, label, expected)
  VALUES (v_rv_feat, v_eval_mask, 1, 'FEATURE', 'DEVICE', 'DETECTION_STATUS', 'Meter Detection Bitmask', '{"pattern":"000xx111000000x0000x000000000000"}')
  RETURNING id INTO v_item_mask;

  -- Verify FEATURE_ONLY cannot release if a test_point is attached
  INSERT INTO engineering.test_points (test_item_id, position, sample_count, point_code, measurement_kind, unit)
  VALUES (v_item_mask, 1, 1, 'BAD_PT', 'DCV', 'V');
  PERFORM pg_temp.expect_reject(format('UPDATE engineering.recipe_versions SET status = ''Released'' WHERE id = %s', v_rv_feat), 'Recipe: FEATURE_ONLY rejects test_points');
  -- Since DELETE is blocked globally, create clean FEATURE_ONLY v2
  INSERT INTO engineering.recipe_versions (recipe_id, revision, config_mode, content_sha256)
  VALUES (v_rec_feat, 2, 'FEATURE_ONLY', v_hash) RETURNING id INTO v_rv_feat;
  INSERT INTO engineering.test_items (recipe_version_id, evaluator_id, position, item_kind, judgement_source, code, label, expected)
  VALUES (v_rv_feat, v_eval_mask, 1, 'FEATURE', 'DEVICE', 'DETECTION_STATUS', 'Meter Detection Bitmask', '{"pattern":"000xx111000000x0000x000000000000"}')
  RETURNING id INTO v_item_mask;
  UPDATE engineering.recipe_versions SET status = 'Released' WHERE id = v_rv_feat;

  -- Station operation profiles (DB06-03)
  INSERT INTO engineering.station_operation_profiles (revision, allow_unattended_run, code, operation_mode, execution_owner, content_sha256)
  VALUES (1, false, 'OP-MAN-STD', 'MANUAL', 'AGENT_EXECUTED', v_hash) RETURNING id INTO v_op_man;
  UPDATE engineering.station_operation_profiles SET status = 'Released' WHERE id = v_op_man;

  INSERT INTO engineering.station_operation_profiles (revision, allow_unattended_run, code, operation_mode, execution_owner, content_sha256, handshake_contract)
  VALUES (1, true, 'OP-PLC-UNATTENDED', 'AUTO_PLC', 'AGENT_EXECUTED', v_hash, '{"signals":["READY","START","BUSY","DONE","ACK"],"timeout_ms":15000}')
  RETURNING id INTO v_op_plc_auto;
  UPDATE engineering.station_operation_profiles SET status = 'Released' WHERE id = v_op_plc_auto;

  -- Two required sequential steps plus an optional direct-entry station.
  INSERT INTO engineering.route_versions (model_revision_id, revision, code, content_sha256)
  VALUES (v_mr, 1, 'RT-LINE01', v_hash) RETURNING id INTO v_route;

  INSERT INTO engineering.route_steps (route_version_id, recipe_version_id, process_id, flow_control, position)
  SELECT v_route, v_rv_meas, id, 1, 1 FROM engineering.process_definitions WHERE code = 'PRC-01'
  RETURNING id INTO v_step1;

  INSERT INTO engineering.route_steps (route_version_id, recipe_version_id, process_id, flow_control, position)
  SELECT v_route, v_rv_feat, id, 1, 2 FROM engineering.process_definitions WHERE code = 'PRC-09'
  RETURNING id INTO v_step2;

  INSERT INTO engineering.step_station_bindings (route_step_id, station_id, operation_profile_id)
  VALUES (v_step1, v_st_man, v_op_man);
  BEGIN
    UPDATE engineering.route_versions SET status='Released' WHERE id=v_route;
    RAISE EXCEPTION 'Incomplete route released';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'REQUIRED_STEP_STATION_MISSING' THEN RAISE; END IF;
  END;
  INSERT INTO engineering.step_station_bindings VALUES (v_step2,v_st_plc,v_op_plc_auto,true);

  INSERT INTO engineering.route_steps(route_version_id,process_id,flow_control,position,required_for_completion)
    SELECT v_route,id,2,3,false FROM engineering.process_definitions WHERE code='PRC-05' RETURNING id INTO v_direct;
  INSERT INTO engineering.step_station_bindings VALUES(v_direct,v_st_plc,v_op_plc_auto,true);

  UPDATE engineering.route_versions SET status = 'Released' WHERE id = v_route;
  UPDATE engineering.process_definitions SET name='QA master rename' WHERE code='PRC-01';
  PERFORM pg_temp.assert_true(engineering.route_detail(v_route)#>>'{steps,0,name}' IS DISTINCT FROM 'QA master rename'
      AND engineering.live_route_detail(v_route)#>>'{steps,0,name}' = 'QA master rename',
      'Released route keeps its process name after a catalogue edit');
  PERFORM pg_temp.expect_reject(format('UPDATE engineering.route_steps SET enabled = false WHERE id = %s', v_step1), 'Immutability: Released route_steps cannot be edited');

  -- Serial profiles (STS + NON_STS) & Work Orders (MeterTest FixedQuantity check!)
  INSERT INTO engineering.serial_profiles (revision, base_width, code, family, algorithm, verification, evidence_ref, content_sha256)
  VALUES (1, 10, 'STS-11', 'STS', 'STS_BASE10_LUHN', 'Verified', 'laser-validation-utils.ts', v_hash) RETURNING id INTO v_sp_sts;
  UPDATE engineering.serial_profiles SET status = 'Released' WHERE id = v_sp_sts;

  INSERT INTO engineering.serial_profiles (revision, base_width, code, family, algorithm, verification, evidence_ref, content_sha256)
  VALUES (1, 8, 'NONSTS-8', 'NON_STS', 'NUMERIC_RANGE', 'Verified', 'user-rule-no-checksum', v_hash) RETURNING id INTO v_sp_non;
  UPDATE engineering.serial_profiles SET status = 'Released' WHERE id = v_sp_non;

  INSERT INTO production.serial_counters (profile_id, namespace, next_base, last_base) VALUES
    (v_sp_sts, 'ns-sts', 1234567890, 1234567999),
    (v_sp_non, 'ns-non', 1, 100);

  -- FixedQuantity requires material_qty > planned_qty
  PERFORM pg_temp.expect_reject(
    format('INSERT INTO planning.production_orders(model_revision_id, route_version_id, planned_qty, material_qty, production_type, order_no) VALUES (%s, %s, 5, 5, ''FixedQuantity'', ''WO-BAD'')', v_mr, v_route),
    'WO: FixedQuantity requires material_qty > planned_qty'
  );

  INSERT INTO planning.production_orders (model_revision_id, route_version_id, serial_profile_id, planned_qty, material_qty, production_type, status, order_no)
  VALUES (v_mr, v_route, v_sp_sts, 2, 3, 'FixedQuantity', 'Released', 'WO-STS-001') RETURNING id INTO v_wo1;

  INSERT INTO planning.production_orders (model_revision_id, route_version_id, serial_profile_id, planned_qty, material_qty, production_type, status, order_no)
  VALUES (v_mr, v_route, v_sp_non, 2, 2, 'Standard', 'Released', 'WO-NON-002') RETURNING id INTO v_wo2;

  -- Register units (InsideBinding) & test quota + atomic supplement
  PERFORM mes.register_order_units(v_wo1, ARRAY['120200818001', '120200818002', '120200818003'], v_op);
  PERFORM pg_temp.expect_reject(
    format('SELECT mes.register_order_units(%L, ARRAY[''120200818004''], %L)', v_wo1, v_op),
    'Units: Exceeding material_qty rejected without Supplement'
  );
  PERFORM mes.supplement_order_units(v_wo1, ARRAY['120200818004'], v_op, 'Material replacement supplement');
  PERFORM pg_temp.assert_true((SELECT material_qty = 4 FROM planning.production_orders WHERE id = v_wo1), 'Units: Supplement atomically increments material_qty');

  SELECT id INTO v_unit1 FROM production.units WHERE primary_barcode = '120200818001';

  -- Reserve STS serials (set-based!) & bind to unit
  PERFORM mes.reserve_serials(v_wo1, 'ns-sts', 2, '01950000-0000-7000-8000-000000000001'::uuid, v_hash);
  PERFORM mes.reserve_serials(v_wo1, 'ns-sts', 2, '01950000-0000-7000-8000-000000000001'::uuid, v_hash); -- Idempotent retry
  PERFORM pg_temp.assert_true((SELECT count(*) = 2 AND min(serial) = '12345678903' FROM production.serial_reservations WHERE order_id = v_wo1), 'STS Serial: Set-based allocation & idempotent retry');

  PERFORM mes.bind_unit_serial(v_unit1, (SELECT id FROM production.serial_reservations WHERE order_id = v_wo1 ORDER BY base_value LIMIT 1), v_op);
  PERFORM pg_temp.assert_true((SELECT bound_serial = '12345678903' FROM production.units WHERE id = v_unit1), 'STS Serial: Atomic binding to unit');

  BEGIN
    UPDATE production.units SET primary_barcode = '120200818001' WHERE primary_barcode = '120200818002';
    RAISE EXCEPTION 'Duplicate primary barcode accepted';
  EXCEPTION WHEN unique_violation THEN
    PERFORM pg_temp.assert_true(true, 'Duplicate primary barcode refused');
  END;
  BEGIN
    INSERT INTO production.serial_reservations (allocation_id, order_id, base_value, serial)
      SELECT allocation_id, order_id, base_value + 100, serial FROM production.serial_reservations WHERE serial = '12345678903';
    RAISE EXCEPTION 'Duplicate serial accepted';
  EXCEPTION WHEN unique_violation THEN
    PERFORM pg_temp.assert_true(true, 'Duplicate serial refused');
  END;

  -- Read-only eligibility check (PIMS-013)
  PERFORM mes.check_eligibility('120200818001', v_step1, v_st_man) FROM generate_series(1, 20);
  PERFORM pg_temp.assert_true((SELECT count(*) = 0 FROM production.process_runs), 'Eligibility: 20 checks perform 0 writes');

  -- MeterTest bug fix check: Refused admission logs REFUSED, NEVER creates a fake TEST_NG run!
  SELECT * INTO v_adm FROM mes.admit_run('UNKNOWN-BARCODE-999', v_step1, v_st_man, v_agent_man, v_asgn_man, v_op);
  PERFORM pg_temp.assert_true(NOT v_adm.admitted AND v_adm.reason_code = 'BARCODE_NOT_REGISTERED', 'Admission: Unregistered barcode refused');
  PERFORM pg_temp.assert_true(
    (SELECT count(*) = 0 FROM production.process_runs) AND (SELECT count(*) = 1 FROM production.admission_logs WHERE decision = 'REFUSED'),
    'Admission: Refusal logged in admission_logs, zero fake TEST_NG runs!'
  );

  -- Manual station without operator is refused
  SELECT * INTO v_adm FROM mes.admit_run('120200818001', v_step1, v_st_man, v_agent_man, v_asgn_man, NULL);
  PERFORM pg_temp.assert_true(NOT v_adm.admitted AND v_adm.reason_code = 'OPERATOR_REQUIRED_FOR_MANUAL', 'Actor: Manual station requires human operator');

  SELECT * INTO v_adm FROM mes.admit_run('120200818001',v_direct,v_st_plc,v_agent_plc,v_asgn_plc,NULL);
  PERFORM pg_temp.assert_true(NOT v_adm.admitted AND v_adm.reason_code='DIRECT_ENTRY_AUTH_REQUIRED',
    'Routing: unattended PLC cannot enter Control 2');

  -- Run Step 1 (Manual MIXED: 3.3V numeric measurement + Operator LED/Buzzer confirm)
  SELECT * INTO v_adm FROM mes.admit_run('120200818001', v_step1, v_st_man, v_agent_man, v_asgn_man, v_op);
  v_run1 := v_adm.run_id;

  INSERT INTO quality.test_item_results (run_id, test_item_id, evaluator_id, position, judgement_source, item_code, outcome)
  VALUES (v_run1, v_item_v, v_eval_num, 1, 'DEVICE', '3.3V_RAIL', 'PASS') RETURNING id INTO v_ir1;

  PERFORM mes.save_measurement_batch(v_ir1, 0::smallint, '{"schema_version":1,"samples":[{"point":"V3P3","sample":1,"value":"3302.125","raw":"3302.125"}]}'::jsonb);
  PERFORM production.item_operation(jsonb_build_object('action','dispatch','run',v_run1,'item',v_item_led),v_op);
  -- Operator item without judgement_operator_id must fail CHECK constraint
  PERFORM pg_temp.expect_reject(
    format('INSERT INTO quality.test_item_results(run_id, test_item_id, evaluator_id, position, judgement_source, item_code, outcome) VALUES (%L, %s, %s, 2, ''OPERATOR'', ''LED_BUZZER'', ''PASS'')', v_run1, v_item_led, v_eval_op),
    'Judgement: OPERATOR item requires judgement_operator_id'
  );

  -- If item 2 is NOT_RUN, completing run as PASS must be rejected!
  INSERT INTO quality.test_item_results (run_id, test_item_id, evaluator_id, judgement_operator_id, position, judgement_source, item_code, outcome)
  VALUES (v_run1, v_item_led, v_eval_op, v_op, 2, 'OPERATOR', 'LED_BUZZER', 'NOT_RUN');

  PERFORM pg_temp.expect_reject(
    format('SELECT mes.complete_run(%L, ''PASS'', %L)', v_run1, v_hash),
    'Finalization: NOT_RUN item blocks run PASS'
  );

  UPDATE quality.test_item_results SET outcome = 'PASS', actual = '{"confirmed":true}' WHERE run_id = v_run1 AND item_code = 'LED_BUZZER';
  PERFORM mes.complete_run(v_run1, 'PASS', v_hash);

  PERFORM pg_temp.assert_true(NOT mes.route_requirements_satisfied(v_unit1),
    'Routing: completing the first step leaves the second step required');

  -- Sequential PLC admission needs no operator once its predecessor passed.
  INSERT INTO production.station_cycles (plc_cycle_no, agent_id, station_id, operation_profile_id, slot_count, controller_code, controller_boot_id)
  VALUES (1, v_agent_plc, v_st_plc, v_op_plc_auto, 2, 'PLC-LINE01-A', 'BOOT-001') RETURNING id INTO v_cycle1;

  -- PLC reboot resets plc_cycle_no back to 1 -> allowed because controller_boot_id changed!
  INSERT INTO production.station_cycles (plc_cycle_no, agent_id, station_id, operation_profile_id, slot_count, controller_code, controller_boot_id)
  VALUES (1, v_agent_plc, v_st_plc, v_op_plc_auto, 2, 'PLC-LINE01-A', 'BOOT-002') RETURNING id INTO v_cycle2;
  PERFORM pg_temp.assert_true(v_cycle1 <> v_cycle2, 'PLC Cycle: Counter reset across controller boot_id does not collide');

  INSERT INTO production.station_cycle_events (cycle_id, event_seq, signal_kind, event_key, payload_sha256, payload)
  VALUES (v_cycle2, 1, 'START', 'boot2-cyc1-start', v_hash, '{"barcode":"120200818001","slot":1}');

  SELECT * INTO v_adm FROM mes.admit_run('120200818001', v_step2, v_st_plc, v_agent_plc, v_asgn_plc, NULL, v_cycle2, 1::smallint);
  PERFORM pg_temp.assert_true(v_adm.admitted AND v_adm.run_id IS NOT NULL, 'Auto PLC: Unattended run admitted without fake human operator');
  v_run2 := v_adm.run_id;

  INSERT INTO production.station_cycle_events (cycle_id, event_seq, signal_kind, event_key, payload_sha256, payload)
  VALUES (v_cycle2, 2, 'DONE', 'boot2-cyc1-done', v_hash, '{"slot":1}');
  BEGIN
    PERFORM mes.complete_run(v_run2, 'PASS', v_hash);
    RAISE EXCEPTION 'PLC DONE without an item result accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'REQUIRED_ITEM_NOT_PASSED' THEN RAISE; END IF;
  END;
  PERFORM pg_temp.assert_true(NOT mes.valid_step_pass(v_unit1, v_step2),
    'Evaluation: PLC DONE without required item evidence grants no step pass');

  -- Complete FEATURE_ONLY PLC run with 0 measurement_batches!
  INSERT INTO quality.test_item_results (run_id, test_item_id, evaluator_id, position, judgement_source, item_code, outcome, expected, actual)
  VALUES (v_run2, v_item_mask, v_eval_mask, 1, 'DEVICE', 'DETECTION_STATUS', 'PASS',
          '{"pattern":"000xx111000000x0000x000000000000"}', '{"bits":"00000111000000000000000000000000"}');

  PERFORM mes.complete_run(v_run2, 'PASS', v_hash);
  PERFORM pg_temp.assert_true(
    NOT EXISTS (SELECT FROM engineering.recipe_commands WHERE recipe_version_id = v_rv_feat)
    AND mes.valid_step_pass(v_unit1, v_step2),
    'Evaluation: required standalone item PASS grants step pass with zero recipe commands');
  PERFORM pg_temp.assert_true(
    NOT EXISTS (SELECT FROM quality.measurement_batches b JOIN quality.test_item_results i ON i.id=b.item_result_id WHERE i.run_id=v_run2),
    'Evaluation: standalone feature PASS needs no dummy measurement batch'
  );

  PERFORM pg_temp.assert_true(
    mes.route_requirements_satisfied(v_unit1) AND (SELECT status = 'Completed' FROM production.units WHERE id = v_unit1),
    'Routing: Unit reaches Completed once all mandatory steps have valid passes'
  );

  -- Completed unit rejected on normal station scan (PIMS-023)
  SELECT * INTO v_adm FROM mes.admit_run('120200818001', v_step1, v_st_man, v_agent_man, v_asgn_man, v_op);
  PERFORM pg_temp.assert_true(NOT v_adm.admitted AND v_adm.reason_code = 'UNIT_OR_WO_NOT_ADMISSIBLE', 'Routing: Completed unit blocked from ordinary re-scan');

  -- Rework disposition requires supervisor approval (different user, single-use!)
  INSERT INTO mes.approvals (unit_id, requested_by, approved_by, action_code, status, reason, expires_at)
  VALUES (v_unit1, v_op, v_sup, 'Rework', 'Approved', 'QC authorized rework', now() + interval '1 hour')
  RETURNING id INTO v_app;

  PERFORM mes.record_unit_disposition(v_unit1, 'Rework', v_op, 'Start rework cycle 2', v_app);
  PERFORM pg_temp.assert_true(
    (SELECT status = 'InProcess' AND test_cycle = 2 FROM production.units WHERE id = v_unit1)
    AND NOT mes.route_requirements_satisfied(v_unit1),
    'QC: Rework increments test_cycle and revokes prior cycle passes'
  );
  PERFORM pg_temp.expect_reject(
    format('SELECT mes.record_unit_disposition(%L, ''Rework'', %L, ''Reuse approval'', %L)', v_unit1, v_op, v_app),
    'QC: Single-use approval cannot be consumed twice'
  );

  -- FAULT_ERROR vs TEST_NG distinction (MeterTest §6.2)
  SELECT * INTO v_adm FROM mes.admit_run('120200818001', v_step1, v_st_man, v_agent_man, v_asgn_man, v_op);
  PERFORM mes.complete_run(v_adm.run_id, 'FAULT_ERROR', v_hash);
  PERFORM pg_temp.assert_true(
    (SELECT status = 'InProcess' FROM production.units WHERE id = v_unit1),
    'Outcome Classes: FAULT_ERROR keeps unit InProcess (not AwaitingRepair/defective)'
  );

  SELECT * INTO v_adm FROM mes.admit_run('120200818001', v_step1, v_st_man, v_agent_man, v_asgn_man, v_op);
  PERFORM mes.complete_run(v_adm.run_id, 'TEST_NG', v_hash);
  PERFORM pg_temp.assert_true(
    (SELECT status = 'AwaitingRepair' FROM production.units WHERE id = v_unit1),
    'Outcome Classes: TEST_NG transitions unit to AwaitingRepair'
  );

  -- STS / Encrypt Box guardrails (MES-126, MES-127)
  INSERT INTO mes.sts_boxes (code, model, endpoint) VALUES ('BOX-TSM500-01', 'TSM500', '192.168.2.252:5100') RETURNING id INTO v_box;
  INSERT INTO mes.sts_transactions (unit_id, box_id, token_count, request_key, channel, operation_code, caller_identity, status, request_sha256, audit_meta)
  VALUES (v_unit1, v_box, 2, 'sts-req-001', 'HARDWARE_BOX', 'GCSTS2', 'mes-backend', 'InFlight', v_hash, '{"sgc":"990444","krn":1,"ti":1}')
  RETURNING id INTO v_tx1;

  -- Second concurrent InFlight tx to same physical box rejected!
  PERFORM pg_temp.expect_reject(
    format('INSERT INTO mes.sts_transactions(box_id, request_key, channel, operation_code, caller_identity, status, request_sha256) VALUES (%s, ''sts-req-002'', ''HARDWARE_BOX'', ''MakeTokenSTS6'', ''mes-backend'', ''InFlight'', %L)', v_box, v_hash),
    'STS Box: Concurrent InFlight transaction on same physical TSM500 rejected'
  );

  -- Raw key material in audit_meta rejected!
  PERFORM pg_temp.expect_reject(
    format('INSERT INTO mes.sts_transactions(request_key, channel, operation_code, caller_identity, status, request_sha256, audit_meta) VALUES (''sts-req-bad'', ''SOFTWARE_STD'', ''MakeToken'', ''mes-backend'', ''Pending'', %L, ''{"raw_key":"DEADBEEF"}'')', v_hash),
    'STS Audit: Raw cryptographic key in audit_meta rejected'
  );

  -- UnknownTimeout blocks blind retry back to InFlight without reconciliation!
  UPDATE mes.sts_transactions SET status = 'UnknownTimeout' WHERE id = v_tx1;
  PERFORM pg_temp.expect_reject(
    format('UPDATE mes.sts_transactions SET status = ''InFlight'' WHERE id = %L', v_tx1),
    'STS Recovery: UnknownTimeout blocks blind retry until reconciled'
  );
  UPDATE mes.sts_transactions SET status = 'Reconciled', completed_at = now() WHERE id = v_tx1;

  -- No-Delete & No-Truncate enforcement
  PERFORM pg_temp.expect_reject('DELETE FROM production.units', 'No-Delete: DELETE blocked on production.units');
  PERFORM pg_temp.expect_reject('DELETE FROM quality.measurement_batches', 'No-Delete: DELETE blocked on quality.measurement_batches');
  PERFORM pg_temp.expect_reject('TRUNCATE quality.measurement_batches', 'No-Delete: TRUNCATE blocked on quality.measurement_batches');

  -- An optional item permits recipe release, but gives no basis for a step PASS.
  DECLARE
    optional_recipe integer;
    gate_recipe integer;
    barcode text;
    gate_cycle uuid;
    gate_route integer;
    gate_step integer;
    next_step integer;
    gate_order uuid;
    gate_run uuid;
    gate_unit uuid;
  BEGIN
    INSERT INTO engineering.recipe_versions(recipe_id,revision,config_mode,content_sha256)
      VALUES (v_rec_feat,3,'FEATURE_ONLY',v_hash) RETURNING id INTO optional_recipe;
    BEGIN
      UPDATE engineering.recipe_versions SET status='Released' WHERE id=optional_recipe;
      RAISE EXCEPTION 'Released an empty recipe';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'RECIPE_NEEDS_AT_LEAST_ONE_ITEM' THEN RAISE; END IF;
    END;
    INSERT INTO engineering.test_items(recipe_version_id,evaluator_id,position,required,item_kind,judgement_source,code,label)
      VALUES (optional_recipe,v_eval_mask,1,false,'FEATURE','DEVICE','OPTIONAL','Optional indicator');
    UPDATE engineering.recipe_versions SET status='Released' WHERE id=optional_recipe;
    FOR gate_case IN 1..2 LOOP
      gate_recipe := CASE WHEN gate_case=1 THEN optional_recipe END;
      barcode := 'QA-NO-EVALUATION-' || gate_case;
      INSERT INTO engineering.route_versions(model_revision_id,revision,code,content_sha256)
        VALUES (v_mr,1+gate_case,'RT-LINE01',v_hash) RETURNING id INTO gate_route;
      INSERT INTO engineering.route_steps(route_version_id,recipe_version_id,process_id,flow_control,position)
        SELECT gate_route,gate_recipe,process_id,1,1 FROM engineering.route_steps WHERE id=v_step2
        RETURNING id INTO gate_step;
      INSERT INTO engineering.route_steps(route_version_id,recipe_version_id,process_id,flow_control,position)
        SELECT gate_route,v_rv_meas,process_id,1,2 FROM engineering.route_steps WHERE id=v_step1
        RETURNING id INTO next_step;
      INSERT INTO engineering.step_station_bindings(route_step_id,station_id,operation_profile_id)
        VALUES (gate_step,v_st_plc,v_op_plc_auto),(next_step,v_st_man,v_op_man);
      UPDATE engineering.route_versions SET status='Released' WHERE id=gate_route;
      INSERT INTO planning.production_orders(model_revision_id,route_version_id,serial_profile_id,planned_qty,material_qty,production_type,status,order_no)
        VALUES (v_mr,gate_route,v_sp_non,1,1,'Standard','Released','WO-GATE-'||gate_case) RETURNING id INTO gate_order;
      PERFORM mes.register_order_units(gate_order,ARRAY[barcode],v_op);
      INSERT INTO production.station_cycles(plc_cycle_no,agent_id,station_id,operation_profile_id,slot_count,controller_code,controller_boot_id)
        VALUES (gate_case+1,v_agent_plc,v_st_plc,v_op_plc_auto,1,'PLC-LINE01-A','BOOT-002') RETURNING id INTO gate_cycle;
      SELECT run_id INTO STRICT gate_run FROM mes.admit_run(barcode,gate_step,v_st_plc,v_agent_plc,v_asgn_plc,NULL,gate_cycle,1::smallint);
      SELECT unit_id INTO STRICT gate_unit FROM production.process_runs WHERE id=gate_run;
      INSERT INTO production.station_cycle_events(cycle_id,event_seq,signal_kind,event_key,payload_sha256,payload)
        VALUES (gate_cycle,1,'START','gate-start-'||gate_case,v_hash,'{}'),(gate_cycle,2,'DONE','gate-done-'||gate_case,v_hash,'{}');
      BEGIN
        PERFORM mes.complete_run(gate_run,'PASS',v_hash);
        RAISE EXCEPTION 'Passed mandatory step without evaluation';
      EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> (CASE WHEN gate_recipe IS NULL THEN 'REQUIRED_STEP_RECIPE_MISSING' ELSE 'RECIPE_HAS_NO_REQUIRED_ITEMS' END)
          THEN RAISE; END IF;
      END;
      PERFORM pg_temp.assert_true(
        (SELECT execution_state='Running' FROM production.process_runs WHERE id=gate_run)
        AND NOT mes.valid_step_pass(gate_unit,gate_step), barcode||': PASS refusal leaves run and step unchanged');
      PERFORM mes.complete_run(gate_run,'FAULT_ERROR',v_hash);
      SELECT * INTO v_adm FROM mes.admit_run(barcode,next_step,v_st_man,v_agent_man,v_asgn_man,v_op);
      PERFORM pg_temp.assert_true(NOT v_adm.admitted AND v_adm.reason_code='PRIOR_REQUIRED_STEP_MISSING'
        AND (SELECT count(*)=1 FROM production.process_runs WHERE unit_id=gate_unit)
        AND NOT mes.route_requirements_satisfied(gate_unit), barcode||': no sequential admission');
    END LOOP;
  END;
END $$;

SELECT jsonb_build_object(
  'suite', 'MES Unified Schema v1.0 Isolated Regression',
  'passed_assertions', count(*),
  'all_passed', bool_and(status = 'PASS')
) AS regression_summary FROM checks;

ROLLBACK;
