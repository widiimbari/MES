-- Later Function Plan save definitions lost the 0028 exception for an
-- explicitly provisioned command-only FCT. An optional source-marker item
-- makes fixture_fct_command_plan false and prevents use of the saved list.
-- Keep the marker for generic plans and keep every release/evaluation gate.
DO $$
DECLARE fn text := pg_get_functiondef('engineering.save_function_plan(jsonb)'::regprocedure);
    anchor text := 'IF NOT EXISTS(SELECT FROM engineering.test_items WHERE recipe_version_id=rec) THEN';
BEGIN
    IF position(anchor IN fn)=0 THEN RAISE EXCEPTION 'UNEXPECTED_FUNCTION_PLAN_DEFINITION'; END IF;
    EXECUTE replace(fn,anchor,
      'IF NOT EXISTS(SELECT FROM engineering.test_items WHERE recipe_version_id=rec) AND NOT EXISTS (
         SELECT FROM engineering.recipe_versions v JOIN engineering.recipes family ON family.id=v.recipe_id
         WHERE v.id=rec AND family.template_kind=''FCT'' AND v.config_mode=''FEATURE_ONLY''
           AND v.parameters->''station_command_plan''=''true''::jsonb
           AND jsonb_array_length(plan->''commands'')>0) THEN');
END $$;
