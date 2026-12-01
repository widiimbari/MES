-- Both draft detail and the coverage guard read the same station/profile state.
CREATE VIEW engineering.route_binding_state AS
SELECT b.route_step_id, b.station_id, b.operation_profile_id, t.code,
       p.code AS profile_code, b.active AS binding_active,
       t.active AS station_active, p.status AS profile_status,
       (b.active AND t.active AND p.status = 'Released') AS active,
       CASE WHEN b.active AND p.status <> 'Released'
            THEN 'STEP_OPERATION_PROFILE_NOT_RELEASED' END AS release_blocker
FROM engineering.step_station_bindings b
JOIN mes.stations t ON t.id = b.station_id
JOIN engineering.station_operation_profiles p ON p.id = b.operation_profile_id;

CREATE OR REPLACE FUNCTION engineering.route_has_station_coverage(route_id integer)
RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT NOT EXISTS (
        SELECT FROM engineering.route_steps s
        WHERE s.route_version_id = route_id AND s.enabled AND s.required_for_completion
          AND NOT EXISTS (
              SELECT FROM engineering.route_binding_state b WHERE b.route_step_id = s.id AND b.active
          )
    )
$$;

CREATE OR REPLACE FUNCTION engineering.live_route_detail(route_id integer)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT (to_jsonb(v) - 'content_sha256') || jsonb_build_object('steps', COALESCE((
        SELECT jsonb_agg(to_jsonb(s) || jsonb_build_object(
            'process', p.code, 'name', p.name,
            'recipe', engineering.recipe_detail(s.recipe_version_id),
            'stations', COALESCE((
                SELECT jsonb_agg(to_jsonb(b) ORDER BY b.station_id)
                FROM engineering.route_binding_state b WHERE b.route_step_id = s.id
            ), '[]'::jsonb)
        ) ORDER BY s.position)
        FROM engineering.route_steps s
        JOIN engineering.process_definitions p ON p.id = s.process_id
        WHERE s.route_version_id = v.id AND s.enabled
    ), '[]'::jsonb))
    FROM engineering.route_versions v WHERE v.id = route_id
$$;
