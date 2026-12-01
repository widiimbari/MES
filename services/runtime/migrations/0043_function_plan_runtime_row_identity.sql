-- Preserve execution metadata when a source label/ID changes.
-- Runtime row_id is the stable identity for an existing command row; source_id
-- remains mutable provenance/authority metadata and is only the fallback match.

DO $$
DECLARE
    definition text;
    old_match text := $old$
            WHERE c.recipe_version_id=origin AND c.command_code=b.command_code
              AND coalesce(nullif(c.request_template->>'source_id',''),c.request_template->>'row_id')=b.source_id
              AND c.request_template->>'source_item_id' IS NOT DISTINCT FROM b.request_template->>'source_item_id'
              AND c.request_template->>'cmdgroup' IS NOT DISTINCT FROM b.request_template->>'cmdgroup'
              AND c.request_template->>'group_index' IS NOT DISTINCT FROM b.request_template->>'group_index'
              AND c.request_template->>'source_order' IS NOT DISTINCT FROM b.request_template->>'source_order'
              AND c.request_template->>'rule_type' IS NOT DISTINCT FROM b.request_template->>'rule_type'
              AND c.request_template->>'protocol' IS NOT DISTINCT FROM b.request_template->>'protocol'
              AND c.request_template->>'execution_way' IS NOT DISTINCT FROM b.request_template->>'execution_way'
              AND c.request_template->>'command_title' IS NOT DISTINCT FROM b.request_template->>'command_title'
              AND c.request_template->>'write_data' IS NOT DISTINCT FROM b.request_template->>'write_data'
              AND c.request_template->>'wait_time' IS NOT DISTINCT FROM b.request_template->>'wait_time'
              AND c.request_template->>'wait_time_unit' IS NOT DISTINCT FROM b.request_template->>'wait_time_unit'
              AND c.request_template->>'serial_number' IS NOT DISTINCT FROM b.request_template->>'serial_number'
              AND c.request_template->>'data_length' IS NOT DISTINCT FROM b.request_template->>'data_length'
              AND c.request_template->>'register_id' IS NOT DISTINCT FROM b.request_template->>'register_id'
              AND c.request_template->>'register_length' IS NOT DISTINCT FROM b.request_template->>'register_length'
              AND c.request_template->>'register' IS NOT DISTINCT FROM b.request_template->>'register'
              AND c.request_template->>'control_id' IS NOT DISTINCT FROM b.request_template->>'control_id'
              AND c.request_template->>'remark' IS NOT DISTINCT FROM b.request_template->>'remark'
$old$;
    new_match text := $new$
            WHERE c.recipe_version_id=origin AND c.command_code=b.command_code
              AND (
                    c.request_template->>'row_id'=b.rid
                    OR coalesce(nullif(c.request_template->>'source_id',''),c.request_template->>'row_id')=b.source_id
                  )
              AND c.request_template->>'source_item_id' IS NOT DISTINCT FROM b.request_template->>'source_item_id'
              AND c.request_template->>'cmdgroup' IS NOT DISTINCT FROM b.request_template->>'cmdgroup'
              AND c.request_template->>'group_index' IS NOT DISTINCT FROM b.request_template->>'group_index'
              AND c.request_template->>'source_order' IS NOT DISTINCT FROM b.request_template->>'source_order'
              AND c.request_template->>'rule_type' IS NOT DISTINCT FROM b.request_template->>'rule_type'
              AND c.request_template->>'protocol' IS NOT DISTINCT FROM b.request_template->>'protocol'
              AND c.request_template->>'execution_way' IS NOT DISTINCT FROM b.request_template->>'execution_way'
              AND c.request_template->>'command_title' IS NOT DISTINCT FROM b.request_template->>'command_title'
              AND c.request_template->>'write_data' IS NOT DISTINCT FROM b.request_template->>'write_data'
              AND c.request_template->>'wait_time' IS NOT DISTINCT FROM b.request_template->>'wait_time'
              AND c.request_template->>'wait_time_unit' IS NOT DISTINCT FROM b.request_template->>'wait_time_unit'
              AND c.request_template->>'serial_number' IS NOT DISTINCT FROM b.request_template->>'serial_number'
              AND c.request_template->>'data_length' IS NOT DISTINCT FROM b.request_template->>'data_length'
              AND c.request_template->>'register_id' IS NOT DISTINCT FROM b.request_template->>'register_id'
              AND c.request_template->>'register_length' IS NOT DISTINCT FROM b.request_template->>'register_length'
              AND c.request_template->>'register' IS NOT DISTINCT FROM b.request_template->>'register'
              AND c.request_template->>'control_id' IS NOT DISTINCT FROM b.request_template->>'control_id'
              AND c.request_template->>'remark' IS NOT DISTINCT FROM b.request_template->>'remark'
$new$;
BEGIN
    SELECT pg_get_functiondef('engineering.save_function_plan(jsonb)'::regprocedure)
      INTO definition;
    IF position(old_match IN definition)>0 THEN
        definition:=replace(definition, old_match, new_match);
    ELSIF position('c.request_template->>''row_id''=b.rid' IN definition)=0 THEN
        RAISE EXCEPTION 'FUNCTION_PLAN_RUNTIME_ID_MATCH_PATCH_FAILED';
    END IF;
    definition:=replace(
        definition,
        '             ORDER BY c.id LIMIT 1',
        '             ORDER BY CASE WHEN c.request_template->>''row_id''=b.rid THEN 0 ELSE 1 END, c.id LIMIT 1'
    );
    EXECUTE definition;
END $$;
