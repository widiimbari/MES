-- Corrective follow-up to 0042: unresolved review state is also a release
-- blocker, including when a client mislabels a cross-protocol copy as same
-- protocol. Keep the accepted 0042 checksum unchanged.

CREATE OR REPLACE FUNCTION engineering.assert_function_plan_release_compatible(route_id integer)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (
        SELECT FROM engineering.route_steps s
        JOIN engineering.recipe_versions rv ON rv.id=s.recipe_version_id
        WHERE s.route_version_id=route_id AND s.enabled
          AND (
            rv.parameters->'function_plan'->'copy_provenance'->>'cross_protocol'='true'
            OR rv.parameters->'function_plan'->'copy_provenance'->>'review_status'='draft_review'
            OR EXISTS (
                SELECT FROM jsonb_array_elements(
                    coalesce(rv.parameters->'function_plan'->'commands','[]'::jsonb)
                    || coalesce(rv.parameters->'function_plan'->'points','[]'::jsonb)
                    || coalesce(rv.parameters->'function_plan'->'frames','[]'::jsonb)
                ) line
                WHERE line->'source_ref'->>'cross_protocol'='true'
                   OR line->'source_ref'->>'review_status'='draft_review'
            )
          )
    ) THEN RAISE EXCEPTION 'CROSS_PROTOCOL_FUNCTION_PLAN_REVIEW_REQUIRED'; END IF;
END $$;

DO $$
DECLARE definition text;
BEGIN
    SELECT pg_get_functiondef('engineering.edit_route_configuration(jsonb)'::regprocedure)
      INTO definition;
    IF position('assert_function_plan_release_compatible' IN definition)=0 THEN
        definition:=replace(definition,
            '    IF action=''release'' THEN',
            '    IF action=''release'' THEN'||chr(10)||'        PERFORM engineering.assert_function_plan_release_compatible(r.id);');
        IF position('assert_function_plan_release_compatible' IN definition)=0 THEN
            RAISE EXCEPTION 'FUNCTION_PLAN_RELEASE_GUARD_PATCH_FAILED';
        END IF;
        EXECUTE definition;
    END IF;
END $$;
