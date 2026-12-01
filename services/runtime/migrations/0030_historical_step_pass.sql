-- Accepted runs with a recipe already passed the item/sample guards (or the explicit
-- fixture evaluator). Before 0024, mandatory steps without a recipe skipped those guards.
-- Keep their recorded verdict for history and retry, but exclude it from new eligibility.
CREATE OR REPLACE FUNCTION mes.valid_step_pass(p_unit uuid, p_step integer)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1
      FROM production.step_passes x
      JOIN production.process_runs r ON r.id = x.run_id AND r.unit_id = x.unit_id
        AND r.route_step_id = x.route_step_id AND r.test_cycle = x.test_cycle
      JOIN production.units u ON u.id = x.unit_id
      JOIN engineering.route_steps s ON s.id = x.route_step_id
     WHERE x.unit_id = p_unit
       AND x.route_step_id = p_step
       AND x.revoked_at IS NULL
       AND x.test_cycle = u.test_cycle
       AND r.execution_state = 'Finished'
       AND r.acceptance_state = 'Accepted'
       AND r.outcome = 'PASS'
       AND r.purpose = 'Production'
       AND (NOT s.required_for_completion OR r.recipe_version_id IS NOT NULL)
       AND NOT EXISTS (
         SELECT 1
           FROM production.process_runs n
           JOIN engineering.route_steps ns ON ns.id = n.route_step_id
          WHERE n.unit_id = p_unit
            AND n.test_cycle = u.test_cycle
            AND n.purpose = 'Production'
            AND n.execution_state = 'Finished'
            AND n.outcome IN ('TEST_NG', 'FAULT_ERROR', 'ABORTED')
            AND n.run_no > r.run_no
            AND ns.position <= s.position
       )
  );
$$;
