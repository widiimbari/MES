-- $1 barcode, $2 released step, $3 server-configured agent code. Fixture material never comes from the scanner.
SELECT f.id AS case_id, u.id::text AS unit, a.id AS assignment, a.agent_id::text AS agent, a.station_id AS station,
       s.id AS step, v.id AS recipe_id, s.route_version_id AS route, o.order_no AS wo,
       op.id AS profile, cfg.body::text AS context, (frozen.step->'recipe')::text AS recipe,
       planning.is_power_check_step(frozen.step) AS power_check,
       family.template_kind AS pinned_family_kind,
       (SELECT jsonb_object_agg(i.id,to_jsonb(i)) FROM (
          SELECT t.id,t.evaluator_id,t.code,e.code AS evaluator_code,e.version FROM engineering.test_items t
          JOIN engineering.evaluator_defs e ON e.id=t.evaluator_id AND e.active
          WHERE t.recipe_version_id=v.id AND (e.code,e.kind) IN (('NUMERIC_BOUND','NumericRange'),('EXACT_TEXT_MATCH','ExactMatch'))
          FOR SHARE OF e
       ) i)::text AS evaluators, f.responses::text AS responses, f.observations::text AS observations,
       fr.run_id::text AS prior, rc.result::text AS receipt, rc.actor_id::text AS prior_actor,
       op.connection_settings->>'required_bench' AS required_bench
FROM production.station_fixture_cases f
JOIN production.units u ON u.id=f.unit_id
JOIN planning.production_orders o ON o.id=u.order_id AND o.route_version_id=u.route_version_id
JOIN engineering.route_steps s ON s.id=f.step_id AND s.route_version_id=u.route_version_id AND s.enabled
JOIN engineering.recipe_versions v ON v.id=s.recipe_version_id AND v.status='Released'
JOIN engineering.recipes family ON family.id=v.recipe_id
JOIN engineering.released_route_steps rs ON rs.route_id=s.route_version_id
CROSS JOIN LATERAL jsonb_array_elements(rs.steps) frozen(step)
JOIN mes.station_agents agent ON agent.id=f.agent_id AND agent.code=$3 AND agent.active
JOIN mes.agent_assignments a ON a.agent_id=agent.id AND a.station_id=agent.station_id
 AND a.valid_from<=clock_timestamp() AND (a.valid_until IS NULL OR a.valid_until>clock_timestamp())
JOIN engineering.step_station_bindings b ON b.route_step_id=s.id AND b.station_id=a.station_id AND b.active
JOIN engineering.station_operation_profiles op ON op.id=b.operation_profile_id AND op.status='Released'
JOIN mes.driver_packages drv ON drv.id=op.driver_package_id AND drv.status='Released'
CROSS JOIN LATERAL (SELECT agent.local_bindings->'fixture_station' AS installed) inv
CROSS JOIN LATERAL (SELECT jsonb_build_object(
     'route',s.route_version_id,'model',o.model_revision_id,'step',s.id,'recipe',v.id,'recipe_revision',v.revision,
     'station',a.station_id,'process',frozen.step->'process','template_kind',frozen.step#>'{recipe,template_kind}',
     'protocol',frozen.step#>'{recipe,parameters,rule_type}',
    'profile',op.id,'profile_revision',op.revision,'driver_id',drv.id,'driver',drv.code,'driver_version',drv.version,
    'driver_sha256',encode(drv.package_sha256,'hex'),'adapter',op.connection_settings->'adapter',
    'bench',inv.installed->'capability','bench_id',inv.installed->'bench_id','assignment',a.id,'agent',agent.id,
    'executor',v.parameters#>>'{execution_profile,executor}',
    'executor_version',v.parameters#>>'{execution_profile,executor_version}','case',f.id) AS body) cfg
LEFT JOIN production.station_fixture_runs fr ON fr.case_id=f.id
LEFT JOIN mes.command_receipts rc ON rc.request_key=fr.request_key
WHERE u.primary_barcode=$1 AND s.id=$2
  AND (frozen.step->>'id')::int=s.id AND (frozen.step#>>'{recipe,id}')::int=v.id
  AND frozen.step#>'{recipe,recipe_id}'=to_jsonb(v.recipe_id) AND frozen.step#>'{recipe,revision}'=to_jsonb(v.revision)
  AND op.operation_mode='MANUAL' AND op.execution_owner='AGENT_EXECUTED' AND op.transport='SIMULATED'
  AND drv.artifact_ref='inert-fixture' AND drv.version='fixture-1'
  AND inv.installed->'driver_id'=to_jsonb(drv.id) AND inv.installed->'adapter'=op.connection_settings->'adapter'
  AND jsonb_typeof(inv.installed->'bench_id')='string' AND inv.installed->>'bench_id'<>''
  AND v.parameters->'execution_profile' @> jsonb_build_object('executor','inert-replay','executor_version','fixture-1',
      'adapter',op.connection_settings->'adapter','profile_id',op.id,'profile_revision',op.revision,'driver_id',drv.id,'driver_version',drv.version)
FOR SHARE OF agent,a,b,op,drv,family
