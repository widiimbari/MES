-- Dispatch receipts describe permission to start one item, not a completed operation.
CREATE TABLE production.item_dispatches (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    run_id uuid NOT NULL REFERENCES production.process_runs,
    recipe_version_id integer NOT NULL REFERENCES engineering.recipe_versions,
    item_id bigint NOT NULL REFERENCES engineering.test_items,
    parent_result_id bigint REFERENCES quality.test_item_results,
    dispatched_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE(run_id,item_id)
);

CREATE FUNCTION production.guard_dispatch() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r production.process_runs%ROWTYPE; i engineering.test_items%ROWTYPE;
BEGIN
    IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'ITEM_DISPATCH_IMMUTABLE'; END IF;
    SELECT * INTO STRICT r FROM production.process_runs WHERE id=NEW.run_id FOR UPDATE;
    IF r.execution_state <> 'Running' OR r.recovery_state <> 'Active' OR r.lease_expires_at<=clock_timestamp()
        THEN RAISE EXCEPTION 'RUN_NOT_ACTIVE'; END IF;
    SELECT * INTO STRICT i FROM engineering.test_items WHERE id=NEW.item_id;
    IF i.recipe_version_id IS DISTINCT FROM r.recipe_version_id THEN RAISE EXCEPTION 'ITEM_REVISION_MISMATCH'; END IF;
    NEW.recipe_version_id:=r.recipe_version_id;
    NEW.parent_result_id:=NULL;
    IF i.trigger_mode='AFTER_ITEM_OK' THEN
        SELECT x.id INTO NEW.parent_result_id FROM engineering.test_items parent
          JOIN quality.test_item_results x ON x.run_id=r.id AND (x.test_item_id=parent.id OR x.test_item_id IS NULL)
            AND x.evaluator_id=parent.evaluator_id AND x.position=parent.position
            AND x.item_code=parent.code AND x.judgement_source=parent.judgement_source AND x.outcome='PASS'
          WHERE parent.id=i.depends_on_item_id AND parent.recipe_version_id=r.recipe_version_id
            AND NOT EXISTS(SELECT FROM engineering.test_points pt WHERE pt.test_item_id=parent.id
                AND pt.sample_count<>(SELECT count(DISTINCT m.sample_no) FROM quality.measurements m
                    WHERE m.item_result_id=x.id AND m.point_code=pt.point_code AND m.sample_no BETWEEN 1 AND pt.sample_count
                      AND m.value_numeric IS NOT NULL AND (pt.lower_limit IS NULL OR m.value_numeric>=pt.lower_limit)
                      AND (pt.upper_limit IS NULL OR m.value_numeric<=pt.upper_limit)))
          FOR SHARE OF x;
        IF NOT FOUND THEN RAISE EXCEPTION 'PARENT_ITEM_NOT_PASSED'; END IF;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER item_dispatch_guard BEFORE INSERT OR UPDATE OR DELETE ON production.item_dispatches
    FOR EACH ROW EXECUTE FUNCTION production.guard_dispatch();

CREATE FUNCTION quality.guard_item_order() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE rev integer; i engineering.test_items%ROWTYPE;
BEGIN
    IF TG_OP <> 'INSERT' THEN
        PERFORM 1 FROM production.process_runs WHERE id=OLD.run_id FOR UPDATE;
        IF EXISTS(SELECT FROM production.item_dispatches WHERE parent_result_id=OLD.id) THEN
            RAISE EXCEPTION 'PARENT_RESULT_USED_BY_DISPATCH';
        END IF;
    END IF;
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    SELECT recipe_version_id INTO STRICT rev FROM production.process_runs WHERE id=NEW.run_id FOR UPDATE;
    SELECT * INTO i FROM engineering.test_items WHERE recipe_version_id=rev AND position=NEW.position;
    -- Legacy senders can omit the FK. Resolve it only from this run's frozen item identity.
    IF NEW.test_item_id IS NOT NULL OR i.trigger_mode='AFTER_ITEM_OK'
       OR EXISTS(SELECT FROM engineering.test_items WHERE recipe_version_id=rev AND code=NEW.item_code AND trigger_mode='AFTER_ITEM_OK') THEN
        IF i.id IS NULL OR i.code<>NEW.item_code OR i.evaluator_id<>NEW.evaluator_id
            OR i.judgement_source<>NEW.judgement_source OR coalesce(NEW.test_item_id,i.id)<>i.id
            THEN RAISE EXCEPTION 'ITEM_REVISION_MISMATCH'; END IF;
    END IF;
    IF i.id IS NOT NULL AND i.code=NEW.item_code AND i.evaluator_id=NEW.evaluator_id
        AND i.judgement_source=NEW.judgement_source THEN NEW.test_item_id:=i.id; END IF;
    IF i.trigger_mode='AFTER_ITEM_OK' AND NOT EXISTS(
        SELECT FROM production.item_dispatches d JOIN production.process_runs r ON r.id=d.run_id
          WHERE d.run_id=NEW.run_id AND d.item_id=i.id AND d.recipe_version_id=rev AND d.parent_result_id IS NOT NULL
            AND r.execution_state='Running' AND r.recovery_state='Active' AND r.lease_expires_at>clock_timestamp()
    ) THEN RAISE EXCEPTION 'ITEM_NOT_DISPATCHED'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER item_order_guard BEFORE INSERT OR UPDATE OR DELETE ON quality.test_item_results
    FOR EACH ROW EXECUTE FUNCTION quality.guard_item_order();

-- Apply the same closed Control 2 policy to all admission paths, including direct run inserts.
CREATE FUNCTION production.guard_direct_entry() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE required_bench text;
BEGIN
    IF EXISTS(SELECT FROM engineering.route_steps WHERE id=NEW.route_step_id AND flow_control=2)
        THEN RAISE EXCEPTION 'DIRECT_ENTRY_AUTH_REQUIRED'; END IF;
    SELECT connection_settings->>'required_bench' INTO required_bench
        FROM engineering.station_operation_profiles WHERE id=NEW.operation_profile_id;
    IF required_bench IS NOT NULL AND NOT EXISTS(
        SELECT FROM mes.configuration_snapshots WHERE id=NEW.config_snapshot_id
            AND operation_profile_id=NEW.operation_profile_id AND recipe_version_id=NEW.recipe_version_id
            AND body->>'bench'=required_bench
    ) THEN RAISE EXCEPTION 'BENCH_CAPABILITY_REQUIRED'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER direct_entry_guard BEFORE INSERT ON production.process_runs FOR EACH ROW
    EXECUTE FUNCTION production.guard_direct_entry();

CREATE FUNCTION production.item_operation(p jsonb, actor uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r production.process_runs%ROWTYPE; i engineering.test_items%ROWTYPE;
    d production.item_dispatches%ROWTYPE; pt engineering.test_points%ROWTYPE;
    evaluator text; pass boolean; sample numeric; result_id bigint; verdict text;
BEGIN
    SELECT * INTO STRICT r FROM production.process_runs WHERE id=(p->>'run')::uuid FOR UPDATE;
    IF r.operator_id IS DISTINCT FROM actor OR r.operation_mode<>'MANUAL' THEN RAISE EXCEPTION 'RUN_OPERATOR_REQUIRED'; END IF;
    IF r.execution_state<>'Running' OR r.recovery_state<>'Active' OR r.lease_expires_at<=clock_timestamp()
        THEN RAISE EXCEPTION 'RUN_NOT_ACTIVE'; END IF;
    SELECT * INTO STRICT i FROM engineering.test_items WHERE id=(p->>'item')::bigint;
    IF i.recipe_version_id IS DISTINCT FROM r.recipe_version_id THEN RAISE EXCEPTION 'ITEM_REVISION_MISMATCH'; END IF;
    IF p->>'action'='dispatch' THEN
        IF EXISTS(SELECT FROM production.item_dispatches WHERE run_id=r.id AND item_id=i.id)
            THEN RAISE EXCEPTION 'ITEM_ALREADY_DISPATCHED'; END IF;
        IF EXISTS(SELECT FROM quality.test_item_results WHERE run_id=r.id AND position=i.position)
            THEN RAISE EXCEPTION 'ITEM_RESULT_EXISTS'; END IF;
        INSERT INTO production.item_dispatches(run_id,item_id) VALUES(r.id,i.id) RETURNING * INTO d;
        RETURN to_jsonb(d);
    END IF;
    IF p->>'action' IS DISTINCT FROM 'result' THEN RAISE EXCEPTION 'INVALID_ITEM_OPERATION'; END IF;
    SELECT * INTO d FROM production.item_dispatches WHERE run_id=r.id AND item_id=i.id AND id=(p->>'dispatch')::bigint;
    IF NOT FOUND THEN RAISE EXCEPTION 'ITEM_NOT_DISPATCHED'; END IF;
    SELECT code INTO evaluator FROM engineering.evaluator_defs WHERE id=i.evaluator_id;
    IF i.judgement_source<>'RULE' THEN RAISE EXCEPTION 'UNSUPPORTED_ITEM_EVALUATOR'; END IF;
    IF evaluator='EXACT_TEXT_MATCH' AND jsonb_typeof(i.expected->'text')='string' AND jsonb_typeof(p->'observed')='string' THEN
        pass:=p->>'observed'=i.expected->>'text';
    ELSIF evaluator='NUMERIC_BOUND' AND jsonb_typeof(p->'observed')='number' THEN
        IF (SELECT count(*) FROM engineering.test_points WHERE test_item_id=i.id)<>1 THEN RAISE EXCEPTION 'UNSUPPORTED_ITEM_EVALUATOR'; END IF;
        SELECT * INTO STRICT pt FROM engineering.test_points WHERE test_item_id=i.id;
        IF pt.sample_count<>1 OR (pt.lower_limit IS NULL AND pt.upper_limit IS NULL) THEN RAISE EXCEPTION 'UNSUPPORTED_ITEM_EVALUATOR'; END IF;
        sample:=(p->>'observed')::numeric;
        pass:=(pt.lower_limit IS NULL OR sample>=pt.lower_limit) AND (pt.upper_limit IS NULL OR sample<=pt.upper_limit);
    ELSE RAISE EXCEPTION 'INVALID_ITEM_OBSERVATION'; END IF;
    verdict:=CASE WHEN pass THEN 'PASS' ELSE 'TEST_NG' END;
    INSERT INTO quality.test_item_results(run_id,test_item_id,evaluator_id,position,judgement_source,item_code,outcome,actual)
        VALUES(r.id,i.id,i.evaluator_id,i.position,i.judgement_source,i.code,verdict,jsonb_build_object('observed',p->'observed','dispatch',d.id))
        RETURNING id INTO result_id;
    IF pt.id IS NOT NULL THEN
        PERFORM mes.save_measurement_batch(result_id,0::smallint,jsonb_build_object('schema_version',1,'samples',
            jsonb_build_array(jsonb_build_object('point',pt.point_code,'sample',1,'value',sample))));
    END IF;
    RETURN jsonb_build_object('run',r.id,'item',i.id,'dispatch',d.id,'result',result_id,'outcome',verdict);
END $$;
