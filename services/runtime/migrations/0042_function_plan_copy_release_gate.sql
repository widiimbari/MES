-- Server-side contract for Function Plan copies. The client may present the
-- provenance, but it cannot bypass source revision validation or the release
-- gate by changing review flags.

CREATE FUNCTION engineering.validate_function_plan_copy(plan jsonb, rule text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE copy jsonb := plan->'copy_provenance';
BEGIN
    IF (copy IS NULL OR copy='null'::jsonb) AND EXISTS (
        SELECT FROM jsonb_array_elements(
            coalesce(plan->'commands','[]'::jsonb)
            || coalesce(plan->'points','[]'::jsonb)
            || coalesce(plan->'frames','[]'::jsonb)
        ) line WHERE line ? 'source_ref'
    ) THEN RAISE EXCEPTION 'INVALID_FUNCTION_PLAN_COPY_PROVENANCE'; END IF;
    IF copy IS NULL OR copy='null'::jsonb THEN RETURN; END IF;
    IF jsonb_typeof(copy) IS DISTINCT FROM 'object'
       OR coalesce(copy->>'source_protocol','')=''
       OR coalesce(copy->>'target_protocol','')=''
       OR copy->>'target_protocol'<>rule
       OR coalesce(copy->>'source_route_revision','') !~ '^[1-9][0-9]*$'
       OR coalesce(copy->>'source_recipe_revision','') !~ '^[1-9][0-9]*$'
    THEN RAISE EXCEPTION 'INVALID_FUNCTION_PLAN_COPY_PROVENANCE'; END IF;

    IF copy->>'source_protocol'<>rule
       OR (coalesce(copy->>'direct_source_protocol','')<>'' AND copy->>'direct_source_protocol'<>rule)
    THEN
        IF copy->>'cross_protocol' IS DISTINCT FROM 'true'
           OR copy->>'review_status' IS DISTINCT FROM 'draft_review'
        THEN RAISE EXCEPTION 'INVALID_FUNCTION_PLAN_COPY_PROVENANCE'; END IF;
    END IF;
END $$;

CREATE FUNCTION engineering.assert_function_plan_release_compatible(route_id integer)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (
        SELECT FROM engineering.route_steps s
        JOIN engineering.recipe_versions rv ON rv.id=s.recipe_version_id
        WHERE s.route_version_id=route_id AND s.enabled
          AND (
            rv.parameters->'function_plan'->'copy_provenance'->>'cross_protocol'='true'
            OR EXISTS (
                SELECT FROM jsonb_array_elements(
                    coalesce(rv.parameters->'function_plan'->'commands','[]'::jsonb)
                    || coalesce(rv.parameters->'function_plan'->'points','[]'::jsonb)
                    || coalesce(rv.parameters->'function_plan'->'frames','[]'::jsonb)
                ) line
                WHERE line->'source_ref'->>'cross_protocol'='true'
            )
          )
    ) THEN RAISE EXCEPTION 'CROSS_PROTOCOL_FUNCTION_PLAN_REVIEW_REQUIRED'; END IF;
END $$;

-- 0041 is already applied in some databases. Patch its function bodies in a
-- follow-up migration rather than changing any accepted migration checksum.
DO $$
DECLARE definition text;
BEGIN
    SELECT pg_get_functiondef('engineering.save_function_plan(jsonb)'::regprocedure) INTO definition;
    IF position('validate_function_plan_copy(plan,rule)' IN definition)=0 THEN
        definition:=replace(definition,
            '    origin:=step.recipe_version_id;',
            '    PERFORM engineering.validate_function_plan_copy(plan,rule);'||chr(10)||'    origin:=step.recipe_version_id;');
        IF position('validate_function_plan_copy(plan,rule)' IN definition)=0 THEN
            RAISE EXCEPTION 'FUNCTION_PLAN_COPY_VALIDATION_PATCH_FAILED';
        END IF;
        EXECUTE definition;
    END IF;
END $$;

DO $$
DECLARE definition text;
BEGIN
    SELECT pg_get_functiondef('engineering.edit_route_configuration(jsonb)'::regprocedure) INTO definition;
    IF position('assert_function_plan_release_compatible' IN definition)=0 THEN
        definition:=replace(definition,
            '    IF action=''release'' THEN',
            '    IF action=''release'' THEN'||chr(10)||'        PERFORM engineering.assert_function_plan_release_compatible(r.id);');
        IF position('assert_function_plan_release_compatible' IN definition)=0 THEN
            RAISE EXCEPTION 'FUNCTION_PLAN_RELEASE_GATE_PATCH_FAILED';
        END IF;
        EXECUTE definition;
    END IF;
END $$;
