-- Run against the planning-to-delivery fixture. All writes roll back.
BEGIN;
DO $test$
DECLARE old_route int; model int; new_route int; old_recipe int; step_id int; new_recipe int;
    barcode text; stage record; run uuid; evidence bigint;
    actor uuid; new_wo uuid; result jsonb; station_count int; previous_limit numeric; saved_old_unit uuid;
BEGIN
    SELECT o.model_revision_id,o.route_version_id,u.id INTO STRICT model,old_route,saved_old_unit
    FROM planning.production_orders o JOIN production.units u ON u.order_id=o.id WHERE o.order_no='WO-DEMO-E2E' ORDER BY u.id LIMIT 1;
    SELECT login_id.id INTO STRICT actor FROM mes.users login_id WHERE login_name='demo-ppic';
    SELECT s.recipe_version_id,p.upper_limit INTO STRICT old_recipe,previous_limit FROM engineering.route_steps s
        JOIN engineering.test_items i ON i.recipe_version_id=s.recipe_version_id JOIN engineering.test_points p ON p.test_item_id=i.id
        WHERE s.route_version_id=old_route AND p.point_code='ACC-100';
    new_route:=(engineering.route_draft(jsonb_build_object('model_id',model,'base',old_route))->>'id')::int;
    SELECT id INTO STRICT step_id FROM engineering.route_steps WHERE route_version_id=new_route AND recipe_version_id=old_recipe;
    SELECT count(*) INTO station_count FROM engineering.step_station_bindings WHERE route_step_id=step_id;
    IF station_count=0 THEN RAISE EXCEPTION 'Lost station bindings'; END IF;
    result:=engineering.edit_route(jsonb_build_object('route',new_route,'version',0,'step',step_id,'action','point',
        'item','ACTIVE_ERROR','point','ACC-100','lower',-0.5,'upper',0.5,'samples',2));
    BEGIN
        PERFORM engineering.edit_route(jsonb_build_object('route',new_route,'version',0,'action','release'));
        RAISE EXCEPTION 'Stale revision was accepted';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'ROUTE_VERSION_CONFLICT' THEN RAISE; END IF; END;
    result:=engineering.edit_route(jsonb_build_object('route',new_route,'version',1,'action','release'));
    SELECT recipe_version_id INTO STRICT new_recipe FROM engineering.route_steps WHERE id=step_id;
    IF old_recipe=new_recipe OR NOT EXISTS(SELECT 1 FROM engineering.recipe_versions v JOIN engineering.test_items i
        ON i.recipe_version_id=v.id JOIN engineering.test_points p ON p.test_item_id=i.id
        WHERE v.id=new_recipe AND v.status='Released' AND p.upper_limit=0.5 AND p.sample_count=2)
    THEN RAISE EXCEPTION 'Released limits are incorrect'; END IF;
    new_wo:=(planning.create_work_order(jsonb_build_object('order_no','QA-REV-'||uuidv7(),'model_revision_id',model,
        'route_version_id',new_route,'identity_series','DEMO-E2E','quantity',1),uuidv7(),actor)->>'id')::uuid;
    IF NOT EXISTS(SELECT 1 FROM production.units WHERE order_id=new_wo AND route_version_id=new_route)
        OR NOT EXISTS(SELECT 1 FROM production.units WHERE id=saved_old_unit AND route_version_id=old_route)
        OR NOT EXISTS(SELECT 1 FROM production.process_runs run JOIN engineering.test_items i ON i.recipe_version_id=run.recipe_version_id
           JOIN engineering.test_points p ON p.test_item_id=i.id WHERE run.unit_id=saved_old_unit AND run.recipe_version_id=old_recipe AND p.upper_limit=previous_limit)
    THEN RAISE EXCEPTION 'Historical trace or new WO revision changed unexpectedly'; END IF;
    UPDATE planning.production_orders SET status='Released' WHERE id=new_wo;
    SELECT primary_barcode INTO STRICT barcode FROM production.units WHERE order_id=new_wo;
    FOR stage IN SELECT s.id,s.position,b.station_id,a.agent_id,a.id AS assignment,i.id AS item,i.evaluator_id,i.code
        FROM engineering.route_steps s JOIN engineering.step_station_bindings b ON b.route_step_id=s.id AND b.active
        JOIN mes.agent_assignments a ON a.station_id=b.station_id
        JOIN engineering.test_items i ON i.recipe_version_id=s.recipe_version_id
        WHERE s.route_version_id=new_route AND s.position<=2 ORDER BY s.position LOOP
        SELECT run_id INTO run FROM mes.admit_run(barcode,stage.id,stage.station_id,stage.agent_id,stage.assignment,actor);
        IF run IS NULL THEN RAISE EXCEPTION 'New route did not admit the unit'; END IF;
        INSERT INTO quality.test_item_results(run_id,test_item_id,evaluator_id,position,judgement_source,item_code,outcome,actual)
        VALUES (run,stage.item,stage.evaluator_id,1,'DEVICE',stage.code,'PASS','{}') RETURNING id INTO evidence;
        IF stage.position=2 THEN
            PERFORM mes.save_measurement_batch(evidence,0::smallint,'{"schema_version":1,"samples":[{"point":"ACC-100","sample":1,"value":0.1},{"point":"ACC-100","sample":2,"value":0.2}]}'::jsonb);
        END IF;
        PERFORM mes.complete_run(run,'PASS',sha256(convert_to(run::text,'UTF8')));
    END LOOP;
    IF NOT EXISTS(SELECT 1 FROM production.process_runs WHERE id=run AND recipe_version_id=new_recipe AND outcome='PASS') THEN
        RAISE EXCEPTION 'Measurement result missing released recipe version';
    END IF;
END $test$;
ROLLBACK;
