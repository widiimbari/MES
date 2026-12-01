-- ============================================================================
-- MES Unified Database Guardrails & Set-Based Commands v1.0 (PostgreSQL 18+)
-- Run immediately after 001-schema-mes-v1.sql in an empty isolated database.
-- ============================================================================


-- ----------------------------------------------------------------------------
-- 1. STS Check Digit & Set-Based Serial Allocator
-- ----------------------------------------------------------------------------

CREATE FUNCTION mes.sts_digit(p_base text)
RETURNS text LANGUAGE plpgsql IMMUTABLE STRICT AS $$
DECLARE
  v_total integer := 0;
  v_n integer;
  i integer;
BEGIN
  IF p_base !~ '^[0-9]{10}$' THEN
    RAISE EXCEPTION 'STS_BASE_MUST_HAVE_10_DIGITS';
  END IF;
  FOR i IN 1..10 LOOP
    v_n := substr(p_base, i, 1)::integer * CASE WHEN i % 2 = 0 THEN 2 ELSE 1 END;
    v_total := v_total + (v_n / 10) + (v_n % 10);
  END LOOP;
  RETURN ((10 - v_total % 10) % 10)::text;
END $$;

CREATE FUNCTION mes.reserve_serials(
  p_wo uuid,
  p_ns text,
  p_qty integer,
  p_request uuid,
  p_digest bytea
) RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, mes AS $$
DECLARE
  v_counter record;
  v_profile record;
  v_old record;
  v_alloc_id bigint;
BEGIN
  IF p_qty NOT BETWEEN 1 AND 100000 OR p_digest IS NULL OR octet_length(p_digest) <> 32 THEN
    RAISE EXCEPTION 'INVALID_RESERVATION_ARGS';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text, 0));

  SELECT * INTO v_old FROM mes.serial_allocations WHERE request_key = p_request;
  IF FOUND THEN
    IF v_old.order_id <> p_wo
       OR v_old.namespace <> p_ns
       OR v_old.allocation_count <> p_qty
       OR v_old.request_sha256 <> p_digest
       OR v_old.profile_id IS DISTINCT FROM (SELECT profile_id FROM mes.serial_counters WHERE namespace = p_ns)
    THEN
      RAISE EXCEPTION 'IDEMPOTENCY_PAYLOAD_CONFLICT';
    END IF;
    RETURN v_old.id;
  END IF;

  PERFORM 1 FROM mes.production_orders
   WHERE id = p_wo AND status IN ('Released', 'InProduction')
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'WO_NOT_ACTIVE';
  END IF;

  SELECT * INTO v_counter FROM mes.serial_counters WHERE namespace = p_ns FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'UNKNOWN_NAMESPACE';
  END IF;

  SELECT * INTO v_profile FROM mes.serial_profiles WHERE id = v_counter.profile_id;
  IF v_profile.status <> 'Released' OR v_profile.verification <> 'Verified' THEN
    RAISE EXCEPTION 'SERIAL_PROFILE_NOT_VERIFIED';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM mes.production_orders WHERE id = p_wo AND serial_profile_id = v_profile.id
  ) THEN
    RAISE EXCEPTION 'WO_SERIAL_PROFILE_MISMATCH';
  END IF;

  IF v_counter.next_base + p_qty - 1 > v_counter.last_base
     OR length((v_counter.next_base + p_qty - 1)::text) > v_profile.base_width
  THEN
    RAISE EXCEPTION 'SERIAL_RANGE_EXHAUSTED';
  END IF;

  INSERT INTO mes.serial_allocations (
    order_id, request_key, allocation_count, profile_id, namespace,
    base_start, base_end, request_sha256
  ) VALUES (
    p_wo, p_request, p_qty, v_profile.id, p_ns,
    v_counter.next_base, v_counter.next_base + p_qty - 1, p_digest
  ) RETURNING id INTO v_alloc_id;

  -- Set-based bulk insert (10x-30x faster than row-by-row PL/pgSQL loop)
  INSERT INTO mes.serial_reservations (allocation_id, order_id, base_value, serial)
  SELECT
    v_alloc_id,
    p_wo,
    gs.b,
    CASE
      WHEN v_profile.algorithm = 'STS_BASE10_LUHN' THEN
        lpad(gs.b::text, v_profile.base_width, '0') || mes.sts_digit(lpad(gs.b::text, v_profile.base_width, '0'))
      ELSE
        lpad(gs.b::text, v_profile.base_width, '0')
    END
  FROM generate_series(v_counter.next_base, v_counter.next_base + p_qty - 1, 1) AS gs(b);

  UPDATE mes.serial_counters
     SET next_base = next_base + p_qty
   WHERE id = v_counter.id;

  RETURN v_alloc_id;
END $$;

-- ----------------------------------------------------------------------------
-- 2. Immutability, Version Release & No-Delete Guardrails
-- ----------------------------------------------------------------------------

CREATE FUNCTION mes.no_data_deletion()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'NO_DATA_DELETION %', TG_TABLE_NAME;
END $$;

CREATE FUNCTION mes.immutable_row()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'IMMUTABLE_RECORD %', TG_TABLE_NAME;
END $$;

CREATE TRIGGER audit_immutable BEFORE UPDATE OR DELETE ON mes.audit_events
  FOR EACH ROW EXECUTE FUNCTION mes.immutable_row();
CREATE TRIGGER serial_alloc_immutable BEFORE UPDATE OR DELETE ON mes.serial_allocations
  FOR EACH ROW EXECUTE FUNCTION mes.immutable_row();
CREATE TRIGGER unit_events_immutable BEFORE UPDATE OR DELETE ON mes.unit_events
  FOR EACH ROW EXECUTE FUNCTION mes.immutable_row();
CREATE TRIGGER cycle_events_immutable BEFORE UPDATE OR DELETE ON mes.station_cycle_events
  FOR EACH ROW EXECUTE FUNCTION mes.immutable_row();
CREATE TRIGGER admission_logs_immutable BEFORE UPDATE OR DELETE ON mes.admission_logs
  FOR EACH ROW EXECUTE FUNCTION mes.immutable_row();
CREATE TRIGGER nedis_exports_immutable BEFORE UPDATE OR DELETE ON mes.nedis_exports
  FOR EACH ROW EXECUTE FUNCTION mes.immutable_row();
CREATE TRIGGER calibrations_immutable BEFORE UPDATE OR DELETE ON mes.calibrations
  FOR EACH ROW EXECUTE FUNCTION mes.immutable_row();
CREATE TRIGGER flow_policies_immutable BEFORE INSERT OR UPDATE OR DELETE ON mes.flow_policies
  FOR EACH ROW EXECUTE FUNCTION mes.immutable_row();

CREATE FUNCTION mes.snapshot_digest_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.digest := sha256(convert_to(NEW.body::text, 'UTF8'));
  RETURN NEW;
END $$;

CREATE TRIGGER snapshot_digest_trg BEFORE INSERT ON mes.configuration_snapshots
  FOR EACH ROW EXECUTE FUNCTION mes.snapshot_digest_guard();
CREATE TRIGGER snapshot_immutable_trg BEFORE UPDATE OR DELETE ON mes.configuration_snapshots
  FOR EACH ROW EXECUTE FUNCTION mes.immutable_row();
CREATE TRIGGER artifact_immutable_trg BEFORE UPDATE OR DELETE ON mes.retained_artifacts
  FOR EACH ROW EXECUTE FUNCTION mes.immutable_row();
CREATE TRIGGER log_chunk_immutable_trg BEFORE UPDATE OR DELETE ON mes.diagnostic_log_chunks
  FOR EACH ROW EXECUTE FUNCTION mes.immutable_row();
CREATE TRIGGER run_artifact_immutable_trg BEFORE UPDATE OR DELETE ON mes.run_artifacts
  FOR EACH ROW EXECUTE FUNCTION mes.immutable_row();

CREATE FUNCTION mes.version_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, mes AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'NO_DATA_DELETION %', TG_TABLE_NAME;
  END IF;
  IF TG_OP = 'INSERT' AND NEW.status <> 'Draft' THEN
    RAISE EXCEPTION 'CREATE_DRAFT_FIRST %', TG_TABLE_NAME;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IN ('Released', 'Retired') THEN
    IF NOT (OLD.status = 'Released' AND NEW.status = 'Retired'
            AND (to_jsonb(OLD) - 'status') IS NOT DISTINCT FROM (to_jsonb(NEW) - 'status'))
    THEN
      RAISE EXCEPTION 'RELEASED_VERSION_IMMUTABLE %', TG_TABLE_NAME;
    END IF;
  END IF;

  IF NEW.status = 'Released' THEN
    IF TG_TABLE_NAME IN ('recipe_versions', 'route_versions', 'serial_profiles', 'station_operation_profiles', 'model_revisions')
       AND (to_jsonb(NEW)->>'content_sha256') IS NULL
    THEN
      RAISE EXCEPTION 'RELEASE_DIGEST_REQUIRED %', TG_TABLE_NAME;
    END IF;

    IF TG_TABLE_NAME = 'recipe_versions' THEN
      IF NOT EXISTS (SELECT 1 FROM mes.test_items WHERE recipe_version_id = NEW.id) THEN
        RAISE EXCEPTION 'RECIPE_NEEDS_AT_LEAST_ONE_ITEM';
      END IF;
      IF NEW.config_mode = 'FEATURE_ONLY' AND EXISTS (
        SELECT 1 FROM mes.test_items i JOIN mes.test_points p ON p.test_item_id = i.id
         WHERE i.recipe_version_id = NEW.id
      ) THEN
        RAISE EXCEPTION 'FEATURE_ONLY_CANNOT_HAVE_TEST_POINTS';
      END IF;
    END IF;

    IF TG_TABLE_NAME = 'route_versions' THEN
      IF NOT EXISTS (SELECT 1 FROM mes.model_revisions WHERE id = NEW.model_revision_id AND status = 'Released') THEN
        RAISE EXCEPTION 'MODEL_NOT_RELEASED';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM mes.route_steps WHERE route_version_id = NEW.id AND enabled AND required_for_completion) THEN
        RAISE EXCEPTION 'ROUTE_NEEDS_REQUIRED_STEP';
      END IF;
      IF EXISTS (
        SELECT 1 FROM mes.route_steps s
         WHERE s.route_version_id = NEW.id AND s.enabled AND s.required_for_completion AND s.flow_control = 0
      ) THEN
        RAISE EXCEPTION 'OBSERVATION_CANNOT_BE_COMPLETION_REQUIREMENT';
      END IF;
      IF EXISTS (
        SELECT 1 FROM mes.route_steps s
          LEFT JOIN mes.recipe_versions rv ON rv.id = s.recipe_version_id
         WHERE s.route_version_id = NEW.id AND s.enabled
           AND s.recipe_version_id IS NOT NULL AND rv.status IS DISTINCT FROM 'Released'
      ) THEN
        RAISE EXCEPTION 'STEP_RECIPE_NOT_RELEASED';
      END IF;
      IF EXISTS (
        SELECT 1 FROM mes.route_steps s
          JOIN mes.step_station_bindings b ON b.route_step_id = s.id AND b.active
          JOIN mes.station_operation_profiles op ON op.id = b.operation_profile_id
         WHERE s.route_version_id = NEW.id AND s.enabled AND op.status <> 'Released'
      ) THEN
        RAISE EXCEPTION 'STEP_OPERATION_PROFILE_NOT_RELEASED';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END $$;

CREATE TRIGGER version_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON mes.model_revisions
  FOR EACH ROW EXECUTE FUNCTION mes.version_guard();
CREATE TRIGGER version_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON mes.recipe_versions
  FOR EACH ROW EXECUTE FUNCTION mes.version_guard();
CREATE TRIGGER version_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON mes.route_versions
  FOR EACH ROW EXECUTE FUNCTION mes.version_guard();
CREATE TRIGGER version_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON mes.station_operation_profiles
  FOR EACH ROW EXECUTE FUNCTION mes.version_guard();
CREATE TRIGGER version_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON mes.serial_profiles
  FOR EACH ROW EXECUTE FUNCTION mes.version_guard();
CREATE TRIGGER version_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON mes.driver_packages
  FOR EACH ROW EXECUTE FUNCTION mes.version_guard();

CREATE FUNCTION mes.config_child_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, mes AS $$
DECLARE
  v_row jsonb;
  v_parent_id integer;
  v_status text;
BEGIN
  FOR v_row IN
    SELECT v FROM (
      VALUES (CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END),
             (CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END)
    ) q(v) WHERE v IS NOT NULL
  LOOP
    IF TG_TABLE_NAME = 'route_steps' THEN
      v_parent_id := (v_row->>'route_version_id')::integer;
      SELECT status INTO v_status FROM mes.route_versions WHERE id = v_parent_id FOR SHARE;
    ELSIF TG_TABLE_NAME = 'step_station_bindings' THEN
      SELECT route_version_id INTO v_parent_id FROM mes.route_steps WHERE id = (v_row->>'route_step_id')::integer;
      SELECT status INTO v_status FROM mes.route_versions WHERE id = v_parent_id FOR SHARE;
    ELSIF TG_TABLE_NAME = 'test_points' THEN
      SELECT recipe_version_id INTO v_parent_id FROM mes.test_items WHERE id = (v_row->>'test_item_id')::bigint;
      SELECT status INTO v_status FROM mes.recipe_versions WHERE id = v_parent_id FOR SHARE;
    ELSE
      v_parent_id := (v_row->>'recipe_version_id')::integer;
      SELECT status INTO v_status FROM mes.recipe_versions WHERE id = v_parent_id FOR SHARE;
    END IF;

    IF v_status <> 'Draft' THEN
      RAISE EXCEPTION 'RELEASED_CHILD_IMMUTABLE %', TG_TABLE_NAME;
    END IF;
  END LOOP;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER child_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON mes.route_steps
  FOR EACH ROW EXECUTE FUNCTION mes.config_child_guard();
CREATE TRIGGER child_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON mes.step_station_bindings
  FOR EACH ROW EXECUTE FUNCTION mes.config_child_guard();
CREATE TRIGGER child_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON mes.test_items
  FOR EACH ROW EXECUTE FUNCTION mes.config_child_guard();
CREATE TRIGGER child_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON mes.test_points
  FOR EACH ROW EXECUTE FUNCTION mes.config_child_guard();
CREATE TRIGGER child_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON mes.recipe_commands
  FOR EACH ROW EXECUTE FUNCTION mes.config_child_guard();

CREATE FUNCTION mes.assignment_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE'
     OR OLD.valid_until IS NOT NULL
     OR NEW.valid_until IS NULL
     OR (to_jsonb(OLD) - 'valid_until') IS DISTINCT FROM (to_jsonb(NEW) - 'valid_until')
     OR EXISTS (SELECT 1 FROM mes.process_runs WHERE assignment_id = OLD.id AND started_at >= NEW.valid_until)
  THEN
    RAISE EXCEPTION 'ASSIGNMENT_HISTORY_IMMUTABLE';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER assignment_guard_trg BEFORE UPDATE OR DELETE ON mes.agent_assignments
  FOR EACH ROW EXECUTE FUNCTION mes.assignment_guard();

CREATE FUNCTION mes.serial_reservation_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE'
     OR OLD.state <> 'Reserved'
     OR NEW.state NOT IN ('Bound', 'Void')
     OR (to_jsonb(OLD) - 'state') IS DISTINCT FROM (to_jsonb(NEW) - 'state')
  THEN
    RAISE EXCEPTION 'SERIAL_RESERVATION_IMMUTABLE';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER serial_reservation_guard_trg BEFORE UPDATE OR DELETE ON mes.serial_reservations
  FOR EACH ROW EXECUTE FUNCTION mes.serial_reservation_guard();

-- ----------------------------------------------------------------------------
-- 3. Unit Registration (InsideBinding), Supplement, Serial Bind & Disposition
-- ----------------------------------------------------------------------------

CREATE FUNCTION mes.register_order_units(
  p_wo uuid,
  p_barcodes text[],
  p_actor uuid
) RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, mes AS $$
DECLARE
  v_wo record;
  v_existing integer;
  v_batch_count integer;
BEGIN
  IF p_barcodes IS NULL OR coalesce(array_length(p_barcodes, 1), 0) = 0 THEN
    RAISE EXCEPTION 'EMPTY_BARCODE_LIST';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM mes.users WHERE id = p_actor AND active) THEN
    RAISE EXCEPTION 'ACTOR_INACTIVE';
  END IF;

  SELECT * INTO v_wo FROM mes.production_orders WHERE id = p_wo FOR UPDATE;
  IF NOT FOUND OR v_wo.status NOT IN ('Released', 'InProduction') THEN
    RAISE EXCEPTION 'WO_NOT_ACTIVE';
  END IF;

  v_batch_count := array_length(p_barcodes, 1);
  IF (SELECT count(DISTINCT trim(b)) FROM unnest(p_barcodes) b WHERE length(trim(b)) > 0) <> v_batch_count THEN
    RAISE EXCEPTION 'DUPLICATE_OR_BLANK_BARCODE_IN_BATCH';
  END IF;

  SELECT count(*) INTO v_existing FROM mes.units WHERE order_id = p_wo;
  IF v_existing + v_batch_count > v_wo.material_qty THEN
    RAISE EXCEPTION 'MATERIAL_QUOTA_EXCEEDED';
  END IF;

  WITH ins AS (
    INSERT INTO mes.units (order_id, first_order_id, route_version_id, model_revision_id, primary_barcode)
    SELECT p_wo, p_wo, v_wo.route_version_id, v_wo.model_revision_id, trim(b)
    FROM unnest(p_barcodes) AS b
    RETURNING id, primary_barcode
  ), ids AS (
    INSERT INTO mes.unit_identifiers (unit_id, kind, scope_key, value)
    SELECT id, 'INNER_CTRL', 'GLOBAL', primary_barcode FROM ins
  )
  INSERT INTO mes.unit_events (unit_id, order_id, actor_id, event_kind, reason)
  SELECT id, p_wo, p_actor, 'Registered', 'Initial WO unit registration' FROM ins;

  RETURN v_batch_count;
END $$;

CREATE FUNCTION mes.supplement_order_units(
  p_wo uuid,
  p_barcodes text[],
  p_actor uuid,
  p_reason text
) RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, mes AS $$
DECLARE
  v_wo record;
  v_add integer;
BEGIN
  IF p_barcodes IS NULL OR coalesce(array_length(p_barcodes, 1), 0) = 0 OR length(coalesce(trim(p_reason), '')) = 0 THEN
    RAISE EXCEPTION 'INVALID_SUPPLEMENT_ARGS';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM mes.users WHERE id = p_actor AND active) THEN
    RAISE EXCEPTION 'ACTOR_INACTIVE';
  END IF;

  SELECT * INTO v_wo FROM mes.production_orders WHERE id = p_wo FOR UPDATE;
  IF NOT FOUND OR v_wo.status NOT IN ('Released', 'InProduction') THEN
    RAISE EXCEPTION 'WO_NOT_ACTIVE';
  END IF;

  v_add := array_length(p_barcodes, 1);
  IF (SELECT count(DISTINCT trim(b)) FROM unnest(p_barcodes) b WHERE length(trim(b)) > 0) <> v_add THEN
    RAISE EXCEPTION 'DUPLICATE_OR_BLANK_BARCODE_IN_BATCH';
  END IF;

  UPDATE mes.production_orders
     SET material_qty = material_qty + v_add
   WHERE id = p_wo;

  WITH ins AS (
    INSERT INTO mes.units (order_id, first_order_id, route_version_id, model_revision_id, primary_barcode)
    SELECT p_wo, p_wo, v_wo.route_version_id, v_wo.model_revision_id, trim(b)
    FROM unnest(p_barcodes) AS b
    RETURNING id, primary_barcode
  ), ids AS (
    INSERT INTO mes.unit_identifiers (unit_id, kind, scope_key, value)
    SELECT id, 'INNER_CTRL', 'GLOBAL', primary_barcode FROM ins
  )
  INSERT INTO mes.unit_events (unit_id, order_id, actor_id, event_kind, reason)
  SELECT id, p_wo, p_actor, 'Supplemented', p_reason FROM ins;

  RETURN v_add;
END $$;

CREATE FUNCTION mes.bind_unit_serial(
  p_unit uuid,
  p_reservation_id bigint,
  p_actor uuid
) RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, mes AS $$
DECLARE
  v_u record;
  v_r record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM mes.users WHERE id = p_actor AND active) THEN
    RAISE EXCEPTION 'ACTOR_INACTIVE';
  END IF;
  SELECT * INTO v_u FROM mes.units WHERE id = p_unit FOR UPDATE;
  IF NOT FOUND OR v_u.serial_reservation_id IS NOT NULL OR v_u.status IN ('Scrapped', 'Suspended') THEN
    RAISE EXCEPTION 'UNIT_NOT_BINDABLE';
  END IF;
  SELECT * INTO v_r FROM mes.serial_reservations WHERE id = p_reservation_id FOR UPDATE;
  IF NOT FOUND OR v_r.order_id <> v_u.order_id OR v_r.state <> 'Reserved' THEN
    RAISE EXCEPTION 'SERIAL_NOT_BINDABLE';
  END IF;

  UPDATE mes.serial_reservations SET state = 'Bound' WHERE id = v_r.id;
  UPDATE mes.units
     SET serial_reservation_id = v_r.id,
         bound_serial = v_r.serial,
         state_rev = state_rev + 1
   WHERE id = v_u.id;

  INSERT INTO mes.unit_identifiers (unit_id, kind, scope_key, value)
  VALUES (v_u.id, 'METER_SN', 'GLOBAL', v_r.serial);

  INSERT INTO mes.unit_events (unit_id, order_id, actor_id, event_kind, reason, detail)
  VALUES (v_u.id, v_u.order_id, p_actor, 'BoundSerial', 'Atomic serial binding', jsonb_build_object('serial', v_r.serial));

  RETURN v_r.serial;
END $$;

CREATE FUNCTION mes.record_unit_disposition(
  p_unit uuid,
  p_kind text,
  p_actor uuid,
  p_reason text,
  p_approval uuid DEFAULT NULL
) RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, mes AS $$
DECLARE
  v_u record;
  v_a record;
  v_event_id bigint;
BEGIN
  IF p_kind NOT IN ('Hold', 'Release', 'Rework', 'Scrap') THEN
    RAISE EXCEPTION 'INVALID_DISPOSITION_KIND';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM mes.users WHERE id = p_actor AND active) THEN
    RAISE EXCEPTION 'ACTOR_INACTIVE';
  END IF;
  SELECT * INTO v_u FROM mes.units WHERE id = p_unit FOR UPDATE;
  IF NOT FOUND OR v_u.status = 'Scrapped' THEN
    RAISE EXCEPTION 'UNIT_NOT_DISPOSABLE';
  END IF;

  IF p_kind IN ('Scrap', 'Release', 'Rework') THEN
    SELECT * INTO v_a FROM mes.approvals WHERE id = p_approval FOR UPDATE;
    IF NOT FOUND
       OR v_a.unit_id IS DISTINCT FROM p_unit
       OR v_a.action_code <> p_kind
       OR v_a.status <> 'Approved'
       OR v_a.approved_by IS NULL
       OR v_a.expires_at <= clock_timestamp()
    THEN
      RAISE EXCEPTION 'APPROVAL_NOT_CONSUMABLE';
    END IF;
    UPDATE mes.approvals SET status = 'Consumed', consumed_at = clock_timestamp() WHERE id = v_a.id;
  END IF;

  IF p_kind = 'Scrap' THEN
    UPDATE mes.units SET status = 'Scrapped', state_rev = state_rev + 1 WHERE id = p_unit;
  ELSIF p_kind = 'Hold' THEN
    UPDATE mes.units SET status = 'Suspended', state_rev = state_rev + 1 WHERE id = p_unit;
  ELSIF p_kind = 'Release' THEN
    UPDATE mes.units SET status = 'InProcess', state_rev = state_rev + 1 WHERE id = p_unit;
  ELSIF p_kind = 'Rework' THEN
    UPDATE mes.step_passes
       SET revoked_at = clock_timestamp(), revocation_reason = 'Rework cycle ' || (v_u.test_cycle + 1)
     WHERE unit_id = p_unit AND revoked_at IS NULL;
    UPDATE mes.units
       SET status = 'InProcess', test_cycle = test_cycle + 1, state_rev = state_rev + 1
     WHERE id = p_unit;
  END IF;

  INSERT INTO mes.unit_events (unit_id, order_id, actor_id, approval_id, event_kind, reason)
  VALUES (p_unit, v_u.order_id, p_actor, p_approval, p_kind, p_reason)
  RETURNING id INTO v_event_id;

  RETURN v_event_id;
END $$;

-- ----------------------------------------------------------------------------
-- 4. Routing Evaluation, Eligibility (Read-Only) & Unified Run Guard
-- ----------------------------------------------------------------------------

CREATE FUNCTION mes.valid_step_pass(p_unit uuid, p_step integer)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1
      FROM mes.step_passes x
      JOIN mes.process_runs r ON r.id = x.run_id
      JOIN mes.units u ON u.id = x.unit_id
     WHERE x.unit_id = p_unit
       AND x.route_step_id = p_step
       AND x.revoked_at IS NULL
       AND x.test_cycle = u.test_cycle
       AND r.execution_state = 'Finished'
       AND r.acceptance_state = 'Accepted'
       AND r.outcome = 'PASS'
       AND r.purpose = 'Production'
       AND NOT EXISTS (
         SELECT 1
           FROM mes.process_runs n
           JOIN mes.route_steps ns ON ns.id = n.route_step_id
           JOIN mes.route_steps xs ON xs.id = x.route_step_id
          WHERE n.unit_id = p_unit
            AND n.test_cycle = u.test_cycle
            AND n.purpose = 'Production'
            AND n.execution_state = 'Finished'
            AND n.outcome IN ('TEST_NG', 'FAULT_ERROR', 'ABORTED')
            AND n.run_no > r.run_no
            AND ns.position <= xs.position
       )
  );
$$;

CREATE FUNCTION mes.route_requirements_satisfied(p_unit uuid)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM mes.units WHERE id = p_unit)
     AND NOT EXISTS (SELECT 1 FROM mes.process_runs WHERE unit_id = p_unit AND execution_state = 'Running')
     AND EXISTS (
       SELECT 1 FROM mes.units u JOIN mes.route_steps s ON s.route_version_id = u.route_version_id
        WHERE u.id = p_unit AND s.enabled AND s.required_for_completion
     )
     AND NOT EXISTS (
       SELECT 1 FROM mes.units u JOIN mes.route_steps s ON s.route_version_id = u.route_version_id
        WHERE u.id = p_unit AND s.enabled AND s.required_for_completion
          AND NOT mes.valid_step_pass(p_unit, s.id)
     );
$$;

-- Pure read-only eligibility check (PIMS-013): 100 calls mutate 0 rows.
CREATE FUNCTION mes.check_eligibility(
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
    FROM mes.units u
    JOIN mes.production_orders o ON o.id = u.order_id
   WHERE u.primary_barcode = p_barcode
      OR u.bound_serial = p_barcode
      OR EXISTS (
        SELECT 1 FROM mes.unit_identifiers ui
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
    FROM mes.route_steps rs
    JOIN mes.route_versions rv ON rv.id = rs.route_version_id
   WHERE rs.id = p_step AND rv.status = 'Released';

  IF NOT FOUND OR v_s.route_version_id <> v_u.route_version_id OR NOT v_s.enabled THEN
    RETURN QUERY SELECT false, v_u.id, 'STEP_ROUTE_MISMATCH', NULL::smallint;
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM mes.step_station_bindings b
      JOIN mes.stations st ON st.id = b.station_id
     WHERE b.route_step_id = p_step AND b.station_id = p_station AND b.active AND st.active
  ) THEN
    RETURN QUERY SELECT false, v_u.id, 'STATION_NOT_BOUND', v_s.flow_control;
    RETURN;
  END IF;

  IF EXISTS (SELECT 1 FROM mes.process_runs WHERE mes.process_runs.unit_id = v_u.id AND execution_state = 'Running')
     OR EXISTS (SELECT 1 FROM mes.offline_reservations WHERE mes.offline_reservations.unit_id = v_u.id AND released_at IS NULL)
  THEN
    RETURN QUERY SELECT false, v_u.id, 'EXECUTION_OR_RESERVATION_ACTIVE', v_s.flow_control;
    RETURN;
  END IF;

  IF NOT v_s.allow_retest AND EXISTS (
    SELECT 1 FROM mes.process_runs
     WHERE mes.process_runs.unit_id = v_u.id AND route_step_id = p_step AND execution_state = 'Finished'
  ) THEN
    RETURN QUERY SELECT false, v_u.id, 'RETEST_NOT_ALLOWED', v_s.flow_control;
    RETURN;
  END IF;

  IF v_s.flow_control = 0 THEN
    RETURN QUERY SELECT true, v_u.id, 'OBSERVATION_ONLY', v_s.flow_control;
    RETURN;
  END IF;
  IF v_s.flow_control = 2 THEN
    RETURN QUERY SELECT true, v_u.id, 'DIRECT_ENTRY_AUTH_REQUIRED', v_s.flow_control;
    RETURN;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM mes.route_steps x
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

-- Unified admission command: logs REFUSED in admission_logs without creating fake TEST_NG runs!
CREATE FUNCTION mes.admit_run(
  p_barcode text,
  p_step integer,
  p_station integer,
  p_agent uuid,
  p_assignment bigint,
  p_operator uuid DEFAULT NULL,
  p_cycle uuid DEFAULT NULL,
  p_slot smallint DEFAULT NULL,
  p_lease_seconds integer DEFAULT 900,
  p_config_snapshot bigint DEFAULT NULL,
  p_context jsonb DEFAULT '{"v":1}'::jsonb
) RETURNS TABLE(admitted boolean, run_id uuid, reason_code text)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, mes AS $$
DECLARE
  v_elig record;
  v_bind record;
  v_u record;
  v_new_run uuid;
BEGIN
  SELECT * INTO v_elig FROM mes.check_eligibility(p_barcode, p_step, p_station);
  IF NOT v_elig.eligible THEN
    INSERT INTO mes.admission_logs (
      unit_id, agent_id, operator_id, cycle_id, station_id, route_step_id,
      scanned_barcode, decision, reason_code
    ) VALUES (
      v_elig.unit_id, p_agent, p_operator, p_cycle, p_station, p_step,
      p_barcode, 'REFUSED', v_elig.reason_code
    );
    RETURN QUERY SELECT false, NULL::uuid, v_elig.reason_code;
    RETURN;
  END IF;

  SELECT b.operation_profile_id, op.operation_mode, op.allow_unattended_run, rs.recipe_version_id
    INTO v_bind
    FROM mes.step_station_bindings b
    JOIN mes.station_operation_profiles op ON op.id = b.operation_profile_id
    JOIN mes.route_steps rs ON rs.id = b.route_step_id
   WHERE b.route_step_id = p_step AND b.station_id = p_station AND b.active;

  IF v_bind.operation_mode = 'MANUAL' AND p_operator IS NULL THEN
    INSERT INTO mes.admission_logs (unit_id, agent_id, cycle_id, station_id, route_step_id, scanned_barcode, decision, reason_code)
    VALUES (v_elig.unit_id, p_agent, p_cycle, p_station, p_step, p_barcode, 'REFUSED', 'OPERATOR_REQUIRED_FOR_MANUAL');
    RETURN QUERY SELECT false, NULL::uuid, 'OPERATOR_REQUIRED_FOR_MANUAL';
    RETURN;
  END IF;

  IF v_bind.operation_mode = 'AUTO_PLC' AND p_operator IS NULL AND NOT v_bind.allow_unattended_run THEN
    INSERT INTO mes.admission_logs (unit_id, agent_id, cycle_id, station_id, route_step_id, scanned_barcode, decision, reason_code)
    VALUES (v_elig.unit_id, p_agent, p_cycle, p_station, p_step, p_barcode, 'REFUSED', 'UNATTENDED_PLC_NOT_AUTHORIZED');
    RETURN QUERY SELECT false, NULL::uuid, 'UNATTENDED_PLC_NOT_AUTHORIZED';
    RETURN;
  END IF;

  SELECT * INTO v_u FROM mes.units WHERE id = v_elig.unit_id FOR UPDATE;

  INSERT INTO mes.process_runs (
    started_at, lease_expires_at, config_snapshot_id, assignment_id,
    unit_id, order_id, agent_id, operator_id, cycle_id,
    route_version_id, route_step_id, station_id, operation_profile_id, recipe_version_id,
    test_cycle, slot_no, operation_mode, execution_state, context_snapshot
  ) VALUES (
    clock_timestamp(), clock_timestamp() + make_interval(secs => p_lease_seconds),
    p_config_snapshot, p_assignment,
    v_u.id, v_u.order_id, p_agent, p_operator, p_cycle,
    v_u.route_version_id, p_step, p_station, v_bind.operation_profile_id, v_bind.recipe_version_id,
    v_u.test_cycle, p_slot, v_bind.operation_mode, 'Running', p_context
  ) RETURNING id INTO v_new_run;

  IF v_u.status = 'Created' THEN
    UPDATE mes.units SET status = 'InProcess', state_rev = state_rev + 1 WHERE id = v_u.id;
  END IF;

  INSERT INTO mes.admission_logs (
    unit_id, agent_id, operator_id, cycle_id, station_id, route_step_id,
    scanned_barcode, decision, reason_code
  ) VALUES (
    v_u.id, p_agent, p_operator, p_cycle, p_station, p_step,
    p_barcode, 'ADMITTED', v_elig.reason_code
  );

  RETURN QUERY SELECT true, v_new_run, v_elig.reason_code;
END $$;

CREATE FUNCTION mes.run_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, mes AS $$
DECLARE
  v_u record;
  v_step record;
  v_op record;
  v_assign record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'NO_DATA_DELETION process_runs';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.execution_state = 'Finished' THEN
    RAISE EXCEPTION 'FINAL_RUN_IMMUTABLE';
  END IF;
  IF TG_OP = 'UPDATE' AND (
    to_jsonb(OLD) - ARRAY['execution_state','outcome','acceptance_state','finished_at','payload_sha256','lease_expires_at','recovery_state','device_stopped_at']
  ) IS DISTINCT FROM (
    to_jsonb(NEW) - ARRAY['execution_state','outcome','acceptance_state','finished_at','payload_sha256','lease_expires_at','recovery_state','device_stopped_at']
  ) THEN
    RAISE EXCEPTION 'ADMITTED_RUN_CONTEXT_IMMUTABLE';
  END IF;

  SELECT * INTO v_u FROM mes.units WHERE id = NEW.unit_id FOR UPDATE;
  IF NEW.order_id <> v_u.order_id OR NEW.route_version_id <> v_u.route_version_id OR NEW.test_cycle <> v_u.test_cycle THEN
    RAISE EXCEPTION 'RUN_UNIT_CONTEXT_MISMATCH';
  END IF;

  SELECT s.*, rv.status AS route_status, rcv.status AS recipe_status
    INTO v_step
    FROM mes.route_steps s
    JOIN mes.route_versions rv ON rv.id = s.route_version_id
    LEFT JOIN mes.recipe_versions rcv ON rcv.id = s.recipe_version_id
   WHERE s.id = NEW.route_step_id;

  IF NEW.recipe_version_id IS DISTINCT FROM v_step.recipe_version_id
     OR v_step.route_status <> 'Released'
     OR (v_step.recipe_version_id IS NOT NULL AND v_step.recipe_status IS DISTINCT FROM 'Released')
  THEN
    RAISE EXCEPTION 'RUN_RECIPE_ROUTE_MISMATCH';
  END IF;

  SELECT op.* INTO v_op
    FROM mes.step_station_bindings b
    JOIN mes.station_operation_profiles op ON op.id = b.operation_profile_id
   WHERE b.route_step_id = NEW.route_step_id AND b.station_id = NEW.station_id AND b.active;

  IF NOT FOUND OR v_op.id <> NEW.operation_profile_id OR v_op.status <> 'Released' OR v_op.operation_mode <> NEW.operation_mode THEN
    RAISE EXCEPTION 'RUN_OPERATION_PROFILE_MISMATCH';
  END IF;
  IF NEW.operator_id IS NULL AND NOT v_op.allow_unattended_run THEN
    RAISE EXCEPTION 'UNATTENDED_RUN_NOT_ALLOWED';
  END IF;
  IF NEW.operator_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM mes.users WHERE id = NEW.operator_id AND active) THEN
    RAISE EXCEPTION 'OPERATOR_INACTIVE';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM mes.station_agents WHERE id = NEW.agent_id AND active) THEN
    RAISE EXCEPTION 'AGENT_INACTIVE';
  END IF;

  SELECT * INTO v_assign FROM mes.agent_assignments WHERE id = NEW.assignment_id;
  IF NOT FOUND
     OR v_assign.agent_id <> NEW.agent_id
     OR v_assign.station_id <> NEW.station_id
     OR NEW.started_at < v_assign.valid_from
     OR (v_assign.valid_until IS NOT NULL AND NEW.started_at >= v_assign.valid_until)
  THEN
    RAISE EXCEPTION 'AGENT_ASSIGNMENT_MISMATCH';
  END IF;

  IF EXISTS (
    SELECT 1 FROM mes.offline_reservations x
     WHERE x.unit_id = NEW.unit_id AND x.released_at IS NULL AND x.agent_id <> NEW.agent_id
  ) THEN
    RAISE EXCEPTION 'UNIT_OFFLINE_RESERVED';
  END IF;

  IF NEW.cycle_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM mes.station_cycles sc
     WHERE sc.id = NEW.cycle_id AND sc.station_id = NEW.station_id AND NEW.slot_no <= sc.slot_count
  ) THEN
    RAISE EXCEPTION 'CYCLE_STATION_OR_SLOT_MISMATCH';
  END IF;

  IF NEW.config_snapshot_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM mes.configuration_snapshots cs
     WHERE cs.id = NEW.config_snapshot_id
       AND cs.recipe_version_id IS NOT DISTINCT FROM NEW.recipe_version_id
  ) THEN
    RAISE EXCEPTION 'SNAPSHOT_RECIPE_MISMATCH';
  END IF;

  IF NEW.acceptance_state = 'Accepted' THEN
    IF NEW.payload_sha256 IS NULL OR NEW.context_snapshot = '{}'::jsonb THEN
      RAISE EXCEPTION 'FINAL_PAYLOAD_HASH_AND_CONTEXT_REQUIRED';
    END IF;
    IF NEW.lease_expires_at <= clock_timestamp() OR NEW.recovery_state <> 'Active' THEN
      RAISE EXCEPTION 'ADMISSION_LEASE_EXPIRED_OR_INACTIVE';
    END IF;
    IF NEW.outcome = 'PASS' AND NEW.recipe_version_id IS NOT NULL THEN
      IF NOT EXISTS (SELECT 1 FROM mes.test_items WHERE recipe_version_id = NEW.recipe_version_id AND required) THEN
        RAISE EXCEPTION 'RECIPE_HAS_NO_REQUIRED_ITEMS';
      END IF;
      -- Every required item must PASS with matching evaluator (NOT_RUN / TEST_NG / FAULT_ERROR blocked!)
      IF EXISTS (
        SELECT 1 FROM mes.test_items i
         WHERE i.recipe_version_id = NEW.recipe_version_id AND i.required
           AND NOT EXISTS (
             SELECT 1 FROM mes.test_item_results x
              WHERE x.run_id = NEW.id
                AND x.item_code = i.code
                AND x.position = i.position
                AND x.evaluator_id = i.evaluator_id
                AND x.judgement_source = i.judgement_source
                AND x.outcome = 'PASS'
           )
      ) THEN
        RAISE EXCEPTION 'REQUIRED_ITEM_NOT_PASSED';
      END IF;
      -- Every defined test_point on required items must have exact sample_count within [lower, upper]
      -- (FEATURE_ONLY items without test_points require 0 measurement rows!)
      IF EXISTS (
        SELECT 1
          FROM mes.test_items i
          JOIN mes.test_points p ON p.test_item_id = i.id
         WHERE i.recipe_version_id = NEW.recipe_version_id AND i.required
           AND (
             SELECT count(*)
               FROM mes.test_item_results x
               JOIN mes.measurements m ON m.item_result_id = x.id
              WHERE x.run_id = NEW.id
                AND x.item_code = i.code
                AND x.position = i.position
                AND m.point_code = p.point_code
                AND m.sample_no BETWEEN 1 AND p.sample_count
                AND m.value_numeric IS NOT NULL
                AND (p.lower_limit IS NULL OR m.value_numeric >= p.lower_limit)
                AND (p.upper_limit IS NULL OR m.value_numeric <= p.upper_limit)
           ) <> p.sample_count
      ) THEN
        RAISE EXCEPTION 'REQUIRED_MEASUREMENT_POINTS_NOT_PASSED';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END $$;

CREATE TRIGGER run_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON mes.process_runs
  FOR EACH ROW EXECUTE FUNCTION mes.run_guard();

CREATE FUNCTION mes.result_child_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, mes AS $$
DECLARE
  v_row jsonb;
  v_run_id uuid;
  v_state text;
BEGIN
  FOR v_row IN
    SELECT v FROM (
      VALUES (CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END),
             (CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END)
    ) q(v) WHERE v IS NOT NULL
  LOOP
    v_run_id := (v_row->>'run_id')::uuid;
    SELECT execution_state INTO v_state FROM mes.process_runs WHERE id = v_run_id FOR SHARE;
    IF v_state = 'Finished' THEN
      RAISE EXCEPTION 'FINAL_RESULT_IMMUTABLE %', TG_TABLE_NAME;
    END IF;
  END LOOP;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER result_child_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON mes.test_item_results
  FOR EACH ROW EXECUTE FUNCTION mes.result_child_guard();
CREATE TRIGGER result_child_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON mes.run_device_bindings
  FOR EACH ROW EXECUTE FUNCTION mes.result_child_guard();

-- ----------------------------------------------------------------------------
-- 5. Monthly Partition Management & Chunked JSONB Measurement Guard
-- ----------------------------------------------------------------------------

CREATE FUNCTION mes.prepare_measurement_months(p_start_month date, p_month_count integer)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER AS $$
DECLARE
  v_first date;
  v_next date;
  v_name text;
  n integer;
BEGIN
  IF p_month_count NOT BETWEEN 1 AND 36
     OR p_start_month <> date_trunc('month', p_start_month::timestamp)::date
  THEN
    RAISE EXCEPTION 'INVALID_MONTH_RANGE';
  END IF;

  FOR n IN 0..p_month_count - 1 LOOP
    v_first := (p_start_month + make_interval(months => n))::date;
    v_next := (v_first + interval '1 month')::date;
    v_name := 'measurement_batches_' || to_char(v_first, 'YYYYMM');
    EXECUTE format(
      'CREATE TABLE IF NOT EXISTS mes.%I PARTITION OF mes.measurement_batches FOR VALUES FROM (%L) TO (%L)',
      v_name, v_first, v_next
    );
    IF NOT EXISTS (
      SELECT 1 FROM pg_trigger
       WHERE tgrelid = format('mes.%I', v_name)::regclass AND tgname = 'no_truncate'
    ) THEN
      EXECUTE format(
        'CREATE TRIGGER no_truncate BEFORE TRUNCATE ON mes.%I FOR EACH STATEMENT EXECUTE FUNCTION mes.no_data_deletion()',
        v_name
      );
    END IF;
  END LOOP;
END $$;

SELECT mes.prepare_measurement_months((date_trunc('month', now() AT TIME ZONE 'UTC') - interval '1 month')::date, 6);

CREATE FUNCTION mes.measurement_batch_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, mes AS $$
DECLARE
  v_ctx record;
  v_expected_month date;
  v_sample jsonb;
  v_pt record;
  v_num numeric;
  v_flt double precision;
  v_old_cnt integer;
  j integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'NO_DATA_DELETION measurement_batches';
  END IF;

  SELECT r.id AS run_id, r.execution_state, r.received_at, r.recipe_version_id, x.item_code, x.position
    INTO v_ctx
    FROM mes.test_item_results x
    JOIN mes.process_runs r ON r.id = x.run_id
   WHERE x.id = NEW.item_result_id
   FOR SHARE OF r;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ITEM_RESULT_NOT_FOUND';
  END IF;
  IF v_ctx.execution_state <> 'Running' THEN
    RAISE EXCEPTION 'FINAL_RESULT_IMMUTABLE';
  END IF;

  PERFORM 1 FROM mes.test_item_results WHERE id = NEW.item_result_id FOR UPDATE;
  v_expected_month := date_trunc('month', v_ctx.received_at AT TIME ZONE 'UTC')::date;
  IF NEW.storage_month IS NULL THEN
    NEW.storage_month := v_expected_month;
  END IF;
  IF NEW.storage_month <> v_expected_month THEN
    RAISE EXCEPTION 'STORAGE_MONTH_MISMATCH';
  END IF;

  IF jsonb_typeof(NEW.payload) IS DISTINCT FROM 'object'
     OR NEW.payload->>'schema_version' IS DISTINCT FROM '1'
     OR jsonb_typeof(NEW.payload->'samples') IS DISTINCT FROM 'array'
  THEN
    RAISE EXCEPTION 'INVALID_MEASUREMENT_SCHEMA';
  END IF;
  IF NEW.payload - ARRAY['schema_version', 'samples'] <> '{}'::jsonb THEN
    RAISE EXCEPTION 'UNEXPECTED_BATCH_FIELD';
  END IF;
  IF jsonb_array_length(NEW.payload->'samples') NOT BETWEEN 1 AND 10000
     OR octet_length(NEW.payload::text) > 1048576
  THEN
    RAISE EXCEPTION 'BATCH_SIZE_LIMIT_USE_MORE_CHUNKS';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.storage_month <> NEW.storage_month
       OR OLD.item_result_id <> NEW.item_result_id
       OR OLD.chunk_no <> NEW.chunk_no
       OR OLD.captured_at <> NEW.captured_at
       OR (OLD.payload - 'samples') IS DISTINCT FROM (NEW.payload - 'samples')
    THEN
      RAISE EXCEPTION 'BATCH_CONTEXT_IMMUTABLE';
    END IF;
    v_old_cnt := jsonb_array_length(OLD.payload->'samples');
    IF jsonb_array_length(NEW.payload->'samples') < v_old_cnt THEN
      RAISE EXCEPTION 'NO_SAMPLE_REMOVAL';
    END IF;
    FOR j IN 0..v_old_cnt - 1 LOOP
      IF NEW.payload->'samples'->j IS DISTINCT FROM OLD.payload->'samples'->j THEN
        RAISE EXCEPTION 'EXISTING_SAMPLE_IMMUTABLE';
      END IF;
    END LOOP;
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(NEW.payload->'samples') s
     GROUP BY s->>'point', s->>'sample' HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'DUPLICATE_POINT_SAMPLE';
  END IF;

  FOR v_sample IN SELECT value FROM jsonb_array_elements(NEW.payload->'samples') LOOP
    IF jsonb_typeof(v_sample) <> 'object'
       OR v_sample->>'point' IS NULL
       OR coalesce(v_sample->>'sample', '') !~ '^[1-9][0-9]{0,4}$'
    THEN
      RAISE EXCEPTION 'INVALID_SAMPLE_KEY';
    END IF;
    IF v_sample - ARRAY['point', 'sample', 'value', 'float', 'raw', 'captured_at'] <> '{}'::jsonb THEN
      RAISE EXCEPTION 'UNEXPECTED_SAMPLE_FIELD';
    END IF;
    SELECT pt.* INTO v_pt
      FROM mes.test_items i
      JOIN mes.test_points pt ON pt.test_item_id = i.id
     WHERE i.recipe_version_id = v_ctx.recipe_version_id
       AND i.code = v_ctx.item_code
       AND i.position = v_ctx.position
       AND pt.point_code = v_sample->>'point';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'UNKNOWN_RECIPE_POINT';
    END IF;
    IF (v_sample->>'sample')::integer > v_pt.sample_count THEN
      RAISE EXCEPTION 'SAMPLE_COUNT_EXCEEDED';
    END IF;
    IF v_sample->>'value' IS NOT NULL AND v_sample->>'float' IS NOT NULL THEN
      RAISE EXCEPTION 'MULTIPLE_VALUE_TYPES';
    END IF;
    IF v_sample->>'value' IS NULL AND v_sample->>'float' IS NULL THEN
      RAISE EXCEPTION 'MEASURED_VALUE_REQUIRED';
    END IF;
    v_num := (v_sample->>'value')::numeric;
    v_flt := (v_sample->>'float')::double precision;
    IF v_num::text IN ('NaN', 'Infinity', '-Infinity')
       OR v_flt::text IN ('NaN', 'Infinity', '-Infinity')
    THEN
      RAISE EXCEPTION 'NONFINITE_MEASUREMENT';
    END IF;
    IF v_sample->>'captured_at' IS NOT NULL THEN
      PERFORM (v_sample->>'captured_at')::timestamptz;
    END IF;
  END LOOP;

  IF EXISTS (
    SELECT 1
      FROM mes.measurement_batches b
     CROSS JOIN LATERAL jsonb_array_elements(b.payload->'samples') os
      JOIN jsonb_array_elements(NEW.payload->'samples') ns
        ON os->>'point' = ns->>'point' AND os->>'sample' = ns->>'sample'
     WHERE b.storage_month = NEW.storage_month
       AND b.item_result_id = NEW.item_result_id
       AND b.chunk_no <> NEW.chunk_no
  ) THEN
    RAISE EXCEPTION 'DUPLICATE_SAMPLE_ACROSS_CHUNKS';
  END IF;

  NEW.payload_sha256 := sha256(convert_to(NEW.payload::text, 'UTF8'));
  RETURN NEW;
END $$;

CREATE TRIGGER measurement_batch_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON mes.measurement_batches
  FOR EACH ROW EXECUTE FUNCTION mes.measurement_batch_guard();

CREATE FUNCTION mes.save_measurement_batch(
  p_item_result bigint,
  p_chunk smallint,
  p_body jsonb
) RETURNS bytea LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, mes AS $$
DECLARE
  v_bucket date;
  v_run_state text;
  v_existing record;
  v_digest bytea;
BEGIN
  SELECT date_trunc('month', r.received_at AT TIME ZONE 'UTC')::date, r.execution_state
    INTO v_bucket, v_run_state
    FROM mes.test_item_results x
    JOIN mes.process_runs r ON r.id = x.run_id
   WHERE x.id = p_item_result
   FOR SHARE OF r;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ITEM_RESULT_NOT_FOUND';
  END IF;

  PERFORM 1 FROM mes.test_item_results WHERE id = p_item_result FOR UPDATE;

  SELECT * INTO v_existing
    FROM mes.measurement_batches
   WHERE storage_month = v_bucket AND item_result_id = p_item_result AND chunk_no = p_chunk;

  IF FOUND THEN
    IF v_existing.payload <> p_body THEN
      RAISE EXCEPTION 'BATCH_PAYLOAD_CONFLICT';
    END IF;
    RETURN v_existing.payload_sha256; -- Idempotent ACK even after finalization
  END IF;

  IF v_run_state <> 'Running' THEN
    RAISE EXCEPTION 'FINAL_RESULT_IMMUTABLE';
  END IF;

  INSERT INTO mes.measurement_batches (storage_month, item_result_id, chunk_no, payload, payload_sha256)
  VALUES (v_bucket, p_item_result, p_chunk, p_body, decode(repeat('00', 32), 'hex'))
  RETURNING payload_sha256 INTO v_digest;

  RETURN v_digest;
END $$;

-- ----------------------------------------------------------------------------
-- 6. Atomic Run Finalization (Result + StepPass + Unit State + Audit + Outbox)
-- ----------------------------------------------------------------------------

CREATE FUNCTION mes.complete_run(
  p_run uuid,
  p_outcome text,
  p_payload_sha256 bytea,
  p_correlation uuid DEFAULT uuidv7()
) RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, mes AS $$
DECLARE
  v_r record;
  v_step record;
  v_accept text;
  v_unit_status text;
BEGIN
  IF p_outcome NOT IN ('PASS', 'TEST_NG', 'FAULT_ERROR', 'ABORTED') THEN
    RAISE EXCEPTION 'INVALID_RUN_OUTCOME';
  END IF;

  SELECT * INTO v_r FROM mes.process_runs WHERE id = p_run FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'RUN_NOT_FOUND';
  END IF;
  IF v_r.execution_state = 'Finished' THEN
    IF v_r.outcome = p_outcome AND v_r.payload_sha256 = p_payload_sha256 THEN
      RETURN v_r.acceptance_state; -- Idempotent retry
    END IF;
    RAISE EXCEPTION 'FINAL_RUN_CONFLICT';
  END IF;

  v_accept := CASE WHEN p_outcome = 'PASS' THEN 'Accepted' ELSE 'Rejected' END;

  UPDATE mes.process_runs
     SET execution_state = 'Finished',
         outcome = p_outcome,
         acceptance_state = v_accept,
         finished_at = clock_timestamp(),
         payload_sha256 = p_payload_sha256
   WHERE id = p_run;

  SELECT rs.*, fp.advances_route
    INTO v_step
    FROM mes.route_steps rs
    JOIN mes.flow_policies fp ON fp.legacy_code = rs.flow_control
   WHERE rs.id = v_r.route_step_id;

  IF v_r.purpose = 'Production' THEN
    IF p_outcome = 'PASS' THEN
      -- Revoke previous active pass for same step if retesting, then record fresh pass
      UPDATE mes.step_passes
         SET revoked_at = clock_timestamp(), revocation_reason = 'Superseded by run ' || p_run::text
       WHERE unit_id = v_r.unit_id AND route_step_id = v_r.route_step_id AND revoked_at IS NULL;

      INSERT INTO mes.step_passes (unit_id, run_id, route_step_id, test_cycle)
      VALUES (v_r.unit_id, p_run, v_r.route_step_id, v_r.test_cycle);

      IF v_step.advances_route AND mes.route_requirements_satisfied(v_r.unit_id) THEN
        v_unit_status := 'Completed';
      ELSE
        v_unit_status := 'InProcess';
      END IF;

      UPDATE mes.units
         SET current_step_id = CASE WHEN v_step.advances_route THEN v_r.route_step_id ELSE current_step_id END,
             status = v_unit_status,
             state_rev = state_rev + 1
       WHERE id = v_r.unit_id;

    ELSIF p_outcome = 'TEST_NG' THEN
      -- Revoke pass on this step and any downstream steps (PIMS-022)
      UPDATE mes.step_passes sp
         SET revoked_at = clock_timestamp(),
             revocation_reason = 'Invalidated by TEST_NG on run ' || p_run::text
        FROM mes.route_steps s_pass
       WHERE sp.route_step_id = s_pass.id
         AND sp.unit_id = v_r.unit_id
         AND sp.revoked_at IS NULL
         AND s_pass.position >= v_step.position;

      UPDATE mes.units
         SET current_step_id = v_r.route_step_id,
             status = 'AwaitingRepair',
             state_rev = state_rev + 1
       WHERE id = v_r.unit_id;
    ELSE
      -- FAULT_ERROR or ABORTED: communication/device issue, NOT product defect!
      UPDATE mes.units
         SET status = 'InProcess',
             state_rev = state_rev + 1
       WHERE id = v_r.unit_id AND status NOT IN ('Completed', 'Packed', 'Scrapped');
    END IF;
  END IF;

  INSERT INTO mes.audit_events (
    actor_id, agent_id, entity_uuid, correlation_id, entity_kind, action, changes
  ) VALUES (
    v_r.operator_id, v_r.agent_id, p_run, p_correlation, 'process_runs', 'CompleteRun',
    jsonb_build_object('outcome', p_outcome, 'acceptance_state', v_accept)
  );

  INSERT INTO mes.outbox_events (
    aggregate_id, aggregate_kind, event_type, payload
  ) VALUES (
    p_run, 'process_runs', 'RunCompleted',
    jsonb_build_object('run_id', p_run, 'unit_id', v_r.unit_id, 'order_id', v_r.order_id, 'outcome', p_outcome)
  );

  RETURN v_accept;
END $$;

-- ----------------------------------------------------------------------------
-- 7. STS & Encrypt Box Transaction Guardrails (MES-126, MES-127)
-- ----------------------------------------------------------------------------

CREATE FUNCTION mes.sts_transaction_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'NO_DATA_DELETION sts_transactions';
  END IF;
  -- Never allow raw cryptographic material in audit_meta (MES-127)
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(NEW.audit_meta) k
     WHERE k ~* '(raw_key|secret|private_key|clear_key|dkga|vk_hex|kr_hex)'
  ) THEN
    RAISE EXCEPTION 'SECRET_MATERIAL_FORBIDDEN_IN_STS_AUDIT';
  END IF;
  -- Once UnknownTimeout occurs on hardware mutation, cannot silently overwrite to Pending/InFlight without reconciliation
  IF TG_OP = 'UPDATE' AND OLD.status = 'UnknownTimeout' AND NEW.status IN ('Pending', 'InFlight') THEN
    RAISE EXCEPTION 'AMBIGUOUS_BOX_TX_REQUIRES_RECONCILIATION';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IN ('Succeeded', 'BusinessError', 'Reconciled') THEN
    RAISE EXCEPTION 'FINAL_STS_TX_IMMUTABLE';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER sts_tx_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON mes.sts_transactions
  FOR EACH ROW EXECUTE FUNCTION mes.sts_transaction_guard();

-- ----------------------------------------------------------------------------
-- 8. Universal NO_DATA_DELETION Enforcement on All Tables & Partitions
-- ----------------------------------------------------------------------------

DO $$
DECLARE
  t record;
BEGIN
  FOR t IN
    SELECT c.oid, c.relname, c.relispartition
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'mes' AND c.relkind IN ('r', 'p')
     ORDER BY c.relispartition, c.relname
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = t.oid AND tgname = 'no_row_delete') THEN
      EXECUTE format(
        'CREATE TRIGGER no_row_delete BEFORE DELETE ON mes.%I FOR EACH ROW EXECUTE FUNCTION mes.no_data_deletion()',
        t.relname
      );
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = t.oid AND tgname = 'no_truncate') THEN
      EXECUTE format(
        'CREATE TRIGGER no_truncate BEFORE TRUNCATE ON mes.%I FOR EACH STATEMENT EXECUTE FUNCTION mes.no_data_deletion()',
        t.relname
      );
    END IF;
  END LOOP;
END $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA mes FROM PUBLIC;

