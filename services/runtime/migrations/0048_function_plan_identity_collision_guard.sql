-- Corrective follow-up for 0041/0043/0047. Keep accepted checksums intact.
-- Runtime row_id is authoritative; source_id fallback cannot steal a command
-- row represented by another incoming runtime row.

DO $$
DECLARE
    definition text;
    old_match text := $old$
              AND (c.request_template->>'row_id'=b.rid
                   OR coalesce(nullif(c.request_template->>'source_id',''),c.request_template->>'row_id')=b.source_id)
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
              AND (
                    c.request_template->>'row_id'=b.rid
                    OR (
                      coalesce(nullif(c.request_template->>'source_id',''),c.request_template->>'row_id')=b.source_id
                      AND NOT EXISTS (SELECT 1 FROM built b2 WHERE b2.rid=c.request_template->>'row_id')
                    )
                  )
              AND (
                    c.request_template->>'row_id'=b.rid
                    OR (
                      c.request_template->>'source_item_id' IS NOT DISTINCT FROM b.request_template->>'source_item_id'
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
                    )
                  )
$new$;
    old_item text := $old$
      (SELECT ni.id FROM engineering.test_items oi JOIN engineering.test_items ni ON ni.recipe_version_id=rec AND ni.code=oi.code
        WHERE oi.id=old_test_item_id)
$old$;
    new_item text := $new$
      coalesce(
        (SELECT ni.id FROM engineering.test_items oi JOIN engineering.test_items ni ON ni.recipe_version_id=rec AND ni.code=oi.code
          WHERE oi.id=old_test_item_id),
        (SELECT ni.id FROM engineering.test_items oi JOIN engineering.test_items ni ON ni.recipe_version_id=rec AND ni.code=oi.code
          WHERE oi.id=(SELECT oc.test_item_id FROM engineering.recipe_commands oc
                         WHERE oc.recipe_version_id=origin AND oc.request_template->>'row_id'=rid
                         ORDER BY oc.id LIMIT 1))
      )
$new$;
    old_merge text := $old$
        || jsonb_build_object('row_id',rid,'source_id',source_id)
        || CASE WHEN source_item_id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('source_item_id',source_item_id) END
$old$;
    new_merge text := $new$
        || coalesce((SELECT jsonb_object_agg(k,v) FROM jsonb_each(request_template) AS incoming(k,v)
                     WHERE v IS DISTINCT FROM 'null'::jsonb),'{}'::jsonb)
        || jsonb_build_object('row_id',rid,'source_id',source_id)
        || CASE WHEN source_item_id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('source_item_id',source_item_id) END
$new$;
BEGIN
    SELECT pg_get_functiondef('engineering.save_function_plan(jsonb)'::regprocedure) INTO definition;
    IF position(old_match IN definition)>0 THEN
        definition:=replace(definition,old_match,new_match);
    ELSIF position('NOT EXISTS (SELECT 1 FROM built b2 WHERE b2.rid=c.request_template->>''row_id'')' IN definition)=0 THEN
        RAISE EXCEPTION 'FUNCTION_PLAN_IDENTITY_COLLISION_PATCH_FAILED';
    END IF;
    IF position(old_item IN definition)>0 THEN
        definition:=replace(definition,old_item,new_item);
    ELSIF position('WHERE oi.id=old_test_item_id),\n        (SELECT ni.id' IN definition)=0 THEN
        RAISE EXCEPTION 'FUNCTION_PLAN_TEST_ITEM_LINK_PATCH_FAILED';
    END IF;
    IF position('jsonb_object_agg(k,v)' IN definition)=0
       AND position('CASE WHEN old_id IS NULL THEN request_template ELSE old_request_template' IN definition)>0 THEN
        definition:=replace(definition,
            'CASE WHEN old_id IS NULL THEN request_template ELSE old_request_template',
            'CASE WHEN old_id IS NULL THEN request_template ELSE old_request_template'
            ||' || coalesce((SELECT jsonb_object_agg(k,v) FROM jsonb_each(request_template) AS incoming(k,v) WHERE v IS DISTINCT FROM ''null''::jsonb),''{}''::jsonb)');
    ELSIF position('jsonb_object_agg(k,v)' IN definition)=0 THEN
        RAISE EXCEPTION 'FUNCTION_PLAN_TEMPLATE_MERGE_PATCH_FAILED';
    END IF;
    EXECUTE definition;
END $$;
