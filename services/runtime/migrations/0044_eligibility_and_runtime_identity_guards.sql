-- Corrective guards for already-applied 0039-0043 migrations.
-- Do not rewrite accepted migration files or their checksums.

-- Legacy Control 3/4 is readable historical data only. Reject it before the
-- sequential fallback, even when a legacy WO still has an active binding.
DO $$
DECLARE
    definition text;
    old_marker text := E'  IF NOT EXISTS (\n    SELECT 1 FROM engineering.step_station_bindings b';
    new_marker text := E'  IF v_s.flow_control NOT IN (0,1,2) THEN\n    RETURN QUERY SELECT false, v_u.id, ''UNSUPPORTED_FLOW_CONTROL'', v_s.flow_control;\n    RETURN;\n  END IF;\n\n  IF NOT EXISTS (\n    SELECT 1 FROM engineering.step_station_bindings b';
BEGIN
    SELECT pg_get_functiondef('mes.check_eligibility(text,integer,integer)'::regprocedure)
      INTO definition;
    IF position('UNSUPPORTED_FLOW_CONTROL' IN definition)=0 THEN
        IF position(old_marker IN definition)=0 THEN
            RAISE EXCEPTION 'ELIGIBILITY_FLOW_CONTROL_GUARD_PATCH_FAILED';
        END IF;
        definition:=replace(definition,old_marker,new_marker);
        EXECUTE definition;
    END IF;
END $$;

-- Reassert the runtime-row contract after metadata matching patches. Existing
-- rows may inherit delay/timeout/port/schema, but the copied row_id is always
-- the incoming runtime id; source_id remains provenance metadata.
DO $$
DECLARE
    definition text;
    old_order text := '            ORDER BY c.id LIMIT 1';
    new_order text := '            ORDER BY CASE WHEN c.request_template->>''row_id''=b.rid THEN 0 ELSE 1 END, c.id LIMIT 1';
BEGIN
    SELECT pg_get_functiondef('engineering.save_function_plan(jsonb)'::regprocedure)
      INTO definition;
    IF position('jsonb_build_object(''row_id'',rid,''source_id'',source_id' IN definition)=0 THEN
        RAISE EXCEPTION 'FUNCTION_PLAN_RUNTIME_ID_CONTRACT_MISSING';
    END IF;
    IF position('ORDER BY CASE WHEN c.request_template->>''row_id''=b.rid THEN 0 ELSE 1 END' IN definition)=0 THEN
        IF position(old_order IN definition)=0 THEN
            RAISE EXCEPTION 'FUNCTION_PLAN_RUNTIME_ID_ORDER_PATCH_FAILED';
        END IF;
        definition:=replace(definition,old_order,new_order);
        EXECUTE definition;
    END IF;
END $$;
