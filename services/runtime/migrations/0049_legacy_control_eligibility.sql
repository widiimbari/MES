-- Publish the complete eligibility rule after 0048. Historical migration
-- checksums remain frozen; Control 3/4 must never enter sequential admission.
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

  IF v_s.flow_control NOT IN (0,1,2) THEN
    RETURN QUERY SELECT false, v_u.id, 'UNSUPPORTED_FLOW_CONTROL', v_s.flow_control;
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
