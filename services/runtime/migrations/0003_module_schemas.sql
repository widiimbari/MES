-- Move the existing objects by OID so foreign keys, triggers and history survive an upgrade.
CREATE SCHEMA engineering;
CREATE SCHEMA planning;
CREATE SCHEMA warehouse;
CREATE SCHEMA production;
CREATE SCHEMA quality;

CREATE TEMP TABLE module_relation (relation_name name PRIMARY KEY, module name NOT NULL) ON COMMIT DROP;
INSERT INTO module_relation SELECT relation_name, module FROM (VALUES
    ('engineering', ARRAY['product_models', 'model_revisions', 'evaluator_defs', 'recipes', 'recipe_versions', 'test_items', 'test_points', 'recipe_commands', 'flow_policies', 'process_definitions', 'station_operation_profiles', 'route_versions', 'route_steps', 'step_station_bindings', 'serial_profiles']),
    ('planning', ARRAY['production_orders', 'order_links']),
    ('production', ARRAY['serial_counters', 'serial_allocations', 'serial_reservations', 'units', 'unit_identifiers', 'unit_associations', 'unit_events', 'station_cycles', 'station_cycle_events', 'offline_reservations', 'admission_logs', 'process_runs', 'run_device_bindings', 'step_passes', 'repair_actions', 'carriers', 'carrier_occupancies']),
    ('quality', ARRAY['calibrations', 'test_item_results', 'measurement_batches', 'measurements', 'defect_codes', 'cause_codes', 'defects']),
    ('warehouse', ARRAY['packing_links', 'label_templates', 'print_jobs'])
) modules(module, relations) CROSS JOIN LATERAL unnest(relations) relation_name;

-- Existing measurement partitions can include months created after the original installation.
INSERT INTO module_relation
SELECT c.relname, 'quality' FROM pg_partition_tree('mes.measurement_batches') p
JOIN pg_class c ON c.oid = p.relid WHERE p.level > 0;

DO $migration$
DECLARE
    object record;
    routine record;
    definition text;
BEGIN
    FOR object IN SELECT * FROM module_relation ORDER BY relation_name LOOP
        IF object.relation_name = 'measurements' THEN
            EXECUTE format('ALTER VIEW mes.%I SET SCHEMA %I', object.relation_name, object.module);
        ELSE
            EXECUTE format('ALTER TABLE mes.%I SET SCHEMA %I', object.relation_name, object.module);
        END IF;
    END LOOP;

    -- PostgreSQL tracks relational dependencies by OID. Qualified names in a function's text
    -- (including dynamic partition DDL) must be rebound separately. Retain function OIDs and ACLs.
    FOR routine IN
        SELECT p.proname, pg_get_functiondef(p.oid) AS source FROM pg_proc p
        WHERE p.pronamespace = 'mes'::regnamespace AND p.prokind = 'f'
    LOOP
        definition := routine.source;
        FOR object IN SELECT * FROM module_relation LOOP
            definition := regexp_replace(definition, '\mmes\.' || object.relation_name || '\M',
                                         object.module || '.' || object.relation_name, 'g');
        END LOOP;
        IF routine.proname = 'prepare_measurement_months' THEN
            definition := replace(definition, 'mes.%I', 'quality.%I');
        END IF;
        IF definition <> routine.source THEN EXECUTE definition; END IF;
    END LOOP;
END $migration$;
