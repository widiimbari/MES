-- Reassert route add identity after 0041: restore only the matching
-- route/process row, reject unsupported legacy controls, and reject an
-- already-active process instead of inserting a second step.

CREATE OR REPLACE FUNCTION engineering.assert_route_step_add_allowed(p_route_id integer, p_process_id integer)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (
        SELECT FROM engineering.route_steps
         WHERE route_version_id=p_route_id AND process_id=p_process_id
           AND flow_control NOT IN (0,1,2)
    ) THEN
        RAISE EXCEPTION 'UNSUPPORTED_FLOW_CONTROL';
    END IF;
    IF EXISTS (
        SELECT FROM engineering.route_steps
         WHERE route_version_id=p_route_id AND process_id=p_process_id AND enabled
    ) THEN
        RAISE EXCEPTION 'ROUTE_STEP_ALREADY_EXISTS';
    END IF;
END $$;

DO $$
DECLARE definition text;
BEGIN
    SELECT pg_get_functiondef('engineering.edit_route_configuration(jsonb)'::regprocedure)
      INTO definition;
    IF position('assert_route_step_add_allowed' IN definition)=0 THEN
        definition:=replace(definition,
            '    ELSIF action=''add'' THEN'||chr(10)||'        UPDATE engineering.route_steps',
            '    ELSIF action=''add'' THEN'||chr(10)||'        PERFORM engineering.assert_route_step_add_allowed(r.id,(p->>''process'')::int);'||chr(10)||'        UPDATE engineering.route_steps');
        IF position('assert_route_step_add_allowed' IN definition)=0 THEN
            RAISE EXCEPTION 'ROUTE_ADD_DUPLICATE_GUARD_PATCH_FAILED';
        END IF;
        EXECUTE definition;
    END IF;
END $$;
