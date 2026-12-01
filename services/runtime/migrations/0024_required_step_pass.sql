-- A PLC cycle can finish without an evaluator. A mandatory step cannot earn a pass that way.
CREATE FUNCTION production.require_step_evaluation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF EXISTS (SELECT FROM engineering.route_steps
               WHERE id = NEW.route_step_id AND required_for_completion) THEN
        RAISE EXCEPTION 'REQUIRED_STEP_RECIPE_MISSING';
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER required_step_evaluation BEFORE INSERT OR UPDATE ON production.process_runs
    FOR EACH ROW WHEN (NEW.acceptance_state = 'Accepted' AND NEW.outcome = 'PASS'
                       AND NEW.recipe_version_id IS NULL)
    EXECUTE FUNCTION production.require_step_evaluation();
