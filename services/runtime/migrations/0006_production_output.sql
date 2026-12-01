-- The first completed route is a production output, even after a subsequent rework or dispatch.
CREATE TABLE production.unit_completions (
    unit_id uuid PRIMARY KEY REFERENCES production.units,
    run_id uuid NOT NULL UNIQUE REFERENCES production.process_runs,
    finished_at timestamptz NOT NULL
);
CREATE INDEX unit_completions_time_idx ON production.unit_completions(finished_at);
CREATE INDEX production_verdict_time_idx ON production.process_runs(finished_at, unit_id)
  WHERE purpose='Production' AND execution_state='Finished' AND outcome IN ('PASS','TEST_NG');
CREATE INDEX daily_material_target_idx ON planning.material_requests(production_date);
CREATE INDEX open_defect_unit_idx ON quality.defects(unit_id) WHERE status <> 'Closed';

-- Block concurrent completions during the transition from historical reconstruction to capture.
LOCK TABLE production.units IN SHARE ROW EXCLUSIVE MODE;
CREATE FUNCTION production.capture_first_completion() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE completion_run production.process_runs%ROWTYPE;
BEGIN
    SELECT * INTO STRICT completion_run FROM production.process_runs
    WHERE unit_id=NEW.id AND route_step_id=NEW.current_step_id AND test_cycle=NEW.test_cycle
      AND purpose='Production' AND execution_state='Finished' AND acceptance_state='Accepted' AND outcome='PASS'
    ORDER BY finished_at DESC,run_no DESC LIMIT 1;
    INSERT INTO production.unit_completions VALUES (NEW.id,completion_run.id,completion_run.finished_at)
    ON CONFLICT (unit_id) DO NOTHING;
    RETURN NEW;
END $$;
CREATE TRIGGER record_first_output AFTER UPDATE OF status ON production.units
    FOR EACH ROW WHEN (NEW.status='Completed' AND OLD.status IS DISTINCT FROM NEW.status)
    EXECUTE FUNCTION production.capture_first_completion();

-- Replay historical advancing PASS events. Pass validity uses the original cycle and time,
-- including revocation by rework, rather than the current unit status or packing timestamp.
INSERT INTO production.unit_completions(unit_id,run_id,finished_at)
SELECT DISTINCT ON (r.unit_id) r.unit_id,r.id,r.finished_at
FROM production.process_runs r
JOIN engineering.route_steps active ON active.id=r.route_step_id
JOIN engineering.flow_policies f ON f.legacy_code=active.flow_control AND f.advances_route
WHERE r.purpose='Production' AND r.execution_state='Finished' AND r.outcome='PASS' AND r.acceptance_state='Accepted'
  AND NOT EXISTS (
    SELECT 1 FROM engineering.route_steps s
    WHERE s.route_version_id=r.route_version_id AND s.enabled AND s.required_for_completion
      AND NOT EXISTS (
        SELECT 1 FROM production.step_passes p JOIN production.process_runs prior ON prior.id=p.run_id
        WHERE p.unit_id=r.unit_id AND p.route_step_id=s.id AND p.test_cycle=r.test_cycle
          AND prior.finished_at <= r.finished_at AND (p.revoked_at IS NULL OR p.revoked_at > r.finished_at)
          AND NOT EXISTS (
            SELECT 1 FROM production.process_runs fail JOIN engineering.route_steps fs ON fs.id=fail.route_step_id
            WHERE fail.unit_id=r.unit_id AND fail.test_cycle=r.test_cycle AND fail.purpose='Production'
              AND fail.execution_state='Finished' AND fail.outcome IN ('TEST_NG','FAULT_ERROR','ABORTED')
              AND fail.run_no > prior.run_no AND fail.finished_at <= r.finished_at AND fs.position <= s.position
          )
      )
  )
ORDER BY r.unit_id,r.finished_at,r.run_no;
CREATE TRIGGER no_row_delete BEFORE DELETE ON production.unit_completions FOR EACH ROW EXECUTE FUNCTION mes.no_data_deletion();
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON production.unit_completions FOR EACH STATEMENT EXECUTE FUNCTION mes.no_data_deletion();
CREATE TRIGGER immutable_data BEFORE UPDATE ON production.unit_completions FOR EACH ROW EXECUTE FUNCTION mes.immutable_row();
