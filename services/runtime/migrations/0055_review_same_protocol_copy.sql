-- A release confirmation covers the exact step and saved recipe revision shown to
-- the reviewer. The release command receipt/audit records that confirmation.
-- Never rewrite source provenance, a released recipe, or an existing WO snapshot.
CREATE FUNCTION engineering.check_reviewed_copy(v engineering.recipe_versions, target_rule text)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
    plan jsonb := v.parameters->'function_plan'; ref jsonb := plan->'copy_provenance';
    rule text := v.parameters->>'rule_type'; src jsonb; original jsonb; grid text;
BEGIN
    IF rule IS NULL OR target_rule IS DISTINCT FROM rule OR plan->>'protocol' IS DISTINCT FROM rule
       OR NOT coalesce(ref @> jsonb_build_object('source_protocol',rule,'target_protocol',rule,
             'cross_protocol',false,'review_status','draft_review'),false)
       OR (ref ? 'direct_source_protocol' AND ref->>'direct_source_protocol' IS DISTINCT FROM rule)
    THEN RAISE EXCEPTION 'CROSS_PROTOCOL_FUNCTION_PLAN_REVIEW_REQUIRED'; END IF;

    -- Source must be in this released route revision's frozen enabled steps.
    SELECT step->'recipe' INTO src FROM engineering.released_route_steps frozen
      JOIN engineering.route_versions r ON r.id=frozen.route_id
      CROSS JOIN LATERAL jsonb_array_elements(frozen.steps) step
      WHERE to_jsonb(r.id)=ref->'source_route_id' AND to_jsonb(r.revision)=ref->'source_route_revision'
        AND r.status IN ('Released','Retired') AND step->'enabled'='true'::jsonb
        AND step#>'{recipe,id}'=ref->'source_recipe_id' AND step#>'{recipe,revision}'=ref->'source_recipe_revision'
        AND (NOT ref ? 'source_route_code' OR r.code=ref->>'source_route_code') LIMIT 1;
    original:=src#>'{parameters,function_plan}';
    IF src IS NULL OR src->>'status' IS DISTINCT FROM 'Released'
       OR src#>>'{parameters,rule_type}' IS DISTINCT FROM rule OR original->>'protocol' IS DISTINCT FROM rule
       OR original->>'id' IS NULL OR original->>'id' IS DISTINCT FROM ref->>'source_plan_id'
       OR (ref ? 'source_recipe_code' AND ref->>'source_recipe_code' IS DISTINCT FROM src->>'code')
       OR original ? 'copy_provenance' OR ref ? 'origin_plan_id'
    THEN RAISE EXCEPTION 'FUNCTION_PLAN_COPY_SOURCE_UNVERIFIED'; END IF;

    FOREACH grid IN ARRAY ARRAY['commands','points','frames'] LOOP
        -- A direct snapshot may be reordered. Do not certify an untraceable row,
        -- changed command content, or a copy whose upstream references need review.
        IF jsonb_typeof(original->grid) IS DISTINCT FROM 'array'
           OR jsonb_array_length(original->grid)<>jsonb_array_length(plan->grid)
           OR EXISTS (SELECT FROM jsonb_array_elements(plan->grid) dst
              LEFT JOIN jsonb_array_elements(original->grid) base ON base->>'id'=dst->>'id'
              WHERE base IS NULL OR base ? 'source_ref' OR dst->'source_ref' IS DISTINCT FROM ref
               OR (dst-'source_ref'-'values') IS DISTINCT FROM (base-'values')
               OR ((dst->'values')-ARRAY['GROUPINDEX','Execution Order']) IS DISTINCT FROM
                  ((base->'values')-ARRAY['GROUPINDEX','Execution Order'])
               OR EXISTS (SELECT FROM unnest(ARRAY['protocol','rule_type']) k
                          WHERE coalesce(dst#>>ARRAY['values',k],'') NOT IN ('',rule)))
        THEN RAISE EXCEPTION 'FUNCTION_PLAN_COPY_ROWS_UNVERIFIED'; END IF;
    END LOOP;
END $$;

CREATE FUNCTION engineering.assert_reviewed_route_copies(route_id integer, confirmations jsonb)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE s record; v engineering.recipe_versions; plan jsonb; expected jsonb := '{}'; pin text;
BEGIN
    FOR s IN SELECT id,recipe_version_id FROM engineering.route_steps WHERE route_version_id=route_id AND enabled LOOP
        SELECT * INTO v FROM engineering.recipe_versions WHERE id=s.recipe_version_id FOR SHARE;
        plan:=v.parameters->'function_plan';
        IF plan ? 'copy_provenance' OR EXISTS(SELECT FROM jsonb_array_elements((plan->'commands')||(plan->'points')||(plan->'frames')) x WHERE x ? 'source_ref') THEN
            expected:=expected||jsonb_build_object(s.id,jsonb_build_object('recipe_id',v.id,'recipe_revision',v.revision));
            IF confirmations->(s.id::text) IS DISTINCT FROM expected->(s.id::text) THEN
                RAISE EXCEPTION 'CROSS_PROTOCOL_FUNCTION_PLAN_REVIEW_REQUIRED'; END IF;
            pin:=v.parameters->>'copy_target_rule';
            IF NOT v.parameters ? 'copy_target_rule' THEN
                -- Pre-0055 draft: only recover an unambiguous previous attachment
                -- from two adjacent, successful, versioned commands on this step.
                SELECT base.parameters->>'rule_type' INTO pin FROM mes.audit_events saved
                 JOIN mes.audit_events cfg ON cfg.action=saved.action AND cfg.changes#>>'{input,action}'='configure'
                    AND cfg.changes#>'{input,route}'=saved.changes#>'{input,route}'
                    AND cfg.changes#>'{input,step}'=saved.changes#>'{input,step}'
                    AND (cfg.changes#>>'{input,version}')::int+1=(saved.changes#>>'{input,version}')::int
                 JOIN engineering.recipe_versions base ON to_jsonb(base.id)=cfg.changes#>'{input,recipe}' AND base.status='Released'
                 WHERE saved.action='engineering.edit_route' AND saved.changes#>>'{input,action}'='function_plan'
                    AND saved.changes#>'{result,recipe_id}'=to_jsonb(v.id) AND saved.changes#>'{input,step}'=to_jsonb(s.id)
                    AND saved.changes#>'{input,route}'=to_jsonb(route_id) AND base.parameters#>'{function_plan,copy_provenance}' IS NULL;
            END IF;
            PERFORM engineering.check_reviewed_copy(v,pin);
        END IF;
    END LOOP;
    IF coalesce(confirmations,'{}') IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FUNCTION_PLAN_COPY_REVIEW_MISMATCH'; END IF;
END $$;

DO $$
DECLARE fn text; old text := 'PERFORM engineering.assert_function_plan_release_compatible(r.id);';
    anchor text := 'origin:=step.recipe_version_id;';
BEGIN
    fn:=pg_get_functiondef('engineering.edit_route_configuration(jsonb)'::regprocedure);
    IF strpos(fn,old)=0 THEN RAISE EXCEPTION 'MISSING_RELEASE_GATE'; END IF;
    EXECUTE replace(fn,old,'PERFORM engineering.assert_reviewed_route_copies(r.id,p->''reviewed_copies'');');
    fn:=pg_get_functiondef('engineering.save_function_plan(jsonb)'::regprocedure);
    IF strpos(fn,anchor)=0 OR strpos(fn,'UPDATE engineering.route_steps SET recipe_version_id=rec')=0 THEN RAISE EXCEPTION 'MISSING_COPY_PIN'; END IF;
    fn:=replace(fn,anchor,anchor||$guard$
        IF EXISTS(SELECT FROM engineering.recipe_versions b WHERE b.id=origin AND (b.parameters->'function_plan') ? 'copy_provenance')
           AND jsonb_typeof(plan->'copy_provenance') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'INVALID_FUNCTION_PLAN_COPY_PROVENANCE'; END IF;
    $guard$);
    EXECUTE replace(fn,'UPDATE engineering.route_steps SET recipe_version_id=rec',$pin$
        IF plan ? 'copy_provenance' THEN
            UPDATE engineering.recipe_versions SET parameters=parameters||jsonb_build_object('copy_target_rule',(
                SELECT CASE WHEN (b.parameters->'function_plan') ? 'copy_provenance' THEN b.parameters->>'copy_target_rule'
                            ELSE b.parameters->>'rule_type' END FROM engineering.recipe_versions b WHERE b.id=origin)) WHERE id=rec;
        END IF;
        UPDATE engineering.route_steps SET recipe_version_id=rec$pin$);
END $$;
