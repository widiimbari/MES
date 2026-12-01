-- Used by release, new WO assignment, and the Planning route picker.
CREATE FUNCTION engineering.route_has_station_coverage(route_id integer)
RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT NOT EXISTS (
        SELECT FROM engineering.route_steps s
        WHERE s.route_version_id = route_id AND s.enabled AND s.required_for_completion
          AND NOT EXISTS (
              SELECT FROM engineering.step_station_bindings b
              JOIN mes.stations t ON t.id = b.station_id AND t.active
              JOIN engineering.station_operation_profiles p ON p.id = b.operation_profile_id AND p.status = 'Released'
              WHERE b.route_step_id = s.id AND b.active
          )
    )
$$;

CREATE FUNCTION engineering.require_station_coverage()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE route_id integer;
BEGIN
    IF TG_TABLE_NAME = 'route_versions' THEN
        route_id := NEW.id;
    ELSE
        route_id := NEW.route_version_id;
    END IF;
    IF NOT engineering.route_has_station_coverage(route_id) THEN
        RAISE EXCEPTION 'REQUIRED_STEP_STATION_MISSING';
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER route_release_coverage BEFORE UPDATE OF status ON engineering.route_versions
    FOR EACH ROW WHEN (NEW.status = 'Released' AND OLD.status = 'Draft')
    EXECUTE FUNCTION engineering.require_station_coverage();

-- Older releases stay readable. New assignments also check their station coverage.
CREATE TRIGGER order_route_coverage BEFORE INSERT OR UPDATE OF route_version_id ON planning.production_orders
    FOR EACH ROW EXECUTE FUNCTION engineering.require_station_coverage();

-- Preserve the step details already visible at upgrade for historical revisions.
-- Earlier catalogue names cannot be reconstructed from the release digest.
CREATE TABLE engineering.released_route_steps (
    route_id integer PRIMARY KEY REFERENCES engineering.route_versions,
    steps jsonb NOT NULL
);
INSERT INTO engineering.released_route_steps
SELECT id, engineering.route_detail(id)->'steps'
FROM engineering.route_versions WHERE status IN ('Released','Retired');

CREATE TRIGGER released_route_steps_immutable BEFORE UPDATE OR DELETE ON engineering.released_route_steps
    FOR EACH ROW EXECUTE FUNCTION mes.immutable_row();
CREATE TRIGGER released_route_steps_no_truncate BEFORE TRUNCATE ON engineering.released_route_steps
    FOR EACH STATEMENT EXECUTE FUNCTION mes.immutable_row();

ALTER FUNCTION engineering.route_detail(integer) RENAME TO live_route_detail;
CREATE FUNCTION engineering.route_detail(route_id integer) RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT CASE WHEN snapshot.route_id IS NULL THEN engineering.live_route_detail(v.id)
        ELSE (to_jsonb(v)-'content_sha256') || jsonb_build_object('steps',snapshot.steps) END
    FROM engineering.route_versions v
    LEFT JOIN engineering.released_route_steps snapshot ON snapshot.route_id = v.id
    WHERE v.id = $1
$$;
CREATE FUNCTION engineering.snapshot_route_steps() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO engineering.released_route_steps VALUES (NEW.id, engineering.live_route_detail(NEW.id)->'steps');
    RETURN NEW;
END $$;
CREATE TRIGGER route_release_snapshot AFTER UPDATE OF status ON engineering.route_versions
    FOR EACH ROW WHEN (OLD.status = 'Draft' AND NEW.status = 'Released')
    EXECUTE FUNCTION engineering.snapshot_route_steps();
