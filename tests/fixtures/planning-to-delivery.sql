-- Add this fixture once to the original local demo. Operational records use the core
-- functions. Documents from workflows without a core API live only in demo_logistics.
CREATE SCHEMA demo_logistics;
CREATE TABLE demo_logistics.incoming_lots (
    lot_code text PRIMARY KEY REFERENCES warehouse.stock_lots,
    incoming_no text NOT NULL, supplier text NOT NULL, purchase_order text NOT NULL,
    quantity integer NOT NULL CHECK (quantity > 0), inspected_by uuid NOT NULL REFERENCES mes.users,
    iqc_no text NOT NULL, iqc_result text NOT NULL CHECK (iqc_result IN ('Pass','Hold','Reject')),
    inspected_at timestamptz NOT NULL
);
CREATE TABLE demo_logistics.material_usage (
    unit_id uuid NOT NULL REFERENCES production.units, receipt_id uuid NOT NULL, lot_code text NOT NULL,
    quantity integer NOT NULL CHECK (quantity > 0), PRIMARY KEY (unit_id,receipt_id,lot_code),
    FOREIGN KEY (receipt_id,lot_code) REFERENCES production.material_receipt_lines,
    FOREIGN KEY (lot_code) REFERENCES demo_logistics.incoming_lots
);
CREATE TABLE demo_logistics.packing_lists (
    packing_no text PRIMARY KEY, customer_id integer NOT NULL REFERENCES mes.customers,
    oqc_no text NOT NULL UNIQUE, oqc_result text NOT NULL CHECK (oqc_result IN ('Pass','Hold','Reject')),
    quality_actor uuid NOT NULL REFERENCES mes.users, oqc_at timestamptz NOT NULL,
    ust_ref text, fg_receipt text NOT NULL UNIQUE, location text NOT NULL, stored_at timestamptz NOT NULL
);
CREATE TABLE demo_logistics.packing_items (
    packing_link_id bigint PRIMARY KEY REFERENCES warehouse.packing_links,
    packing_no text NOT NULL REFERENCES demo_logistics.packing_lists
);
CREATE TABLE demo_logistics.deliveries (
    delivery_no text PRIMARY KEY, packing_no text NOT NULL UNIQUE REFERENCES demo_logistics.packing_lists,
    destination text NOT NULL, carrier text NOT NULL, dispatched_at timestamptz NOT NULL,
    pod_no text UNIQUE, received_by text, received_at timestamptz,
    CHECK ((pod_no IS NULL) = (received_at IS NULL) AND (received_by IS NULL) = (received_at IS NULL)),
    CHECK (received_at >= dispatched_at)
);

DO $fixture$
DECLARE
    actor uuid; inspector uuid; model integer; route integer; profile integer; site integer; line_id_ integer;
    stage record; recipe integer; v_recipe_revision integer; item bigint; evaluator integer; station integer;
    route_step integer; agent uuid; assignment bigint; customer integer;
    wo uuid; mr uuid; issue uuid; receipt uuid; unit_row record; run uuid; result_id bigint; attempt integer;
    outcome text; observed numeric; defect bigint; approval uuid; failed_run uuid; packing bigint;
    carton integer; at_time timestamptz; lots jsonb := '{"E2E-PCB":6,"E2E-CASE":6,"E2E-SEAL":12}';
BEGIN
    SELECT id INTO STRICT actor FROM mes.users WHERE login_name='demo-ppic';
    INSERT INTO mes.users(login_name,display_name) VALUES ('demo-quality','Quality Demo') RETURNING id INTO inspector;
    INSERT INTO mes.customers(code,name) VALUES ('DEMO-CUSTOMER','Demo Utility') RETURNING id INTO customer;
    SELECT model_revision_id INTO STRICT model FROM engineering.identity_series WHERE code='DEMO-1P';
    INSERT INTO mes.sites(code,name) VALUES ('DEMO-SITE','Demo factory') RETURNING id INTO site;
    INSERT INTO mes.lines(site_id,code,name) VALUES (site,'DEMO-LINE','Meter assembly demo') RETURNING id INTO line_id_;
    INSERT INTO engineering.station_operation_profiles(revision,code,operation_mode,execution_owner,content_sha256)
      VALUES (1,'DEMO-BENCH','MANUAL','AGENT_EXECUTED',sha256('demo manual')) RETURNING id INTO profile;
    UPDATE engineering.station_operation_profiles SET status='Released' WHERE id=profile;
    INSERT INTO engineering.route_versions(model_revision_id,revision,code,content_sha256)
      VALUES (model,1,'DEMO-E2E',sha256('demo e2e route')) RETURNING id INTO route;
    -- These are representative demo benches. They do not specify a PLC handshake.
    FOR stage IN SELECT * FROM (VALUES
       (1,'PRC-09','FCT','FEATURE_ONLY','FEATURE','COMM_OK','ENUM_STATUS_MATCH'),
       (2,'PRC-15','ERROR_CHECK','MEASUREMENT','MEASUREMENT','ACTIVE_ERROR','NUMERIC_BOUND'),
       (3,'PRC-19','PARAMETER','FEATURE_ONLY','FEATURE','LASER_SERIAL','EXACT_TEXT_MATCH'),
       (4,'PRC-25','ASSEMBLY','FEATURE_ONLY','FEATURE','VISUAL_OK','OPERATOR_YES_NO')
    ) AS settings(pos,process_code,kind,mode,item_kind,item_code,evaluator_code) LOOP
        SELECT id INTO STRICT evaluator FROM engineering.evaluator_defs WHERE code=stage.evaluator_code;
        INSERT INTO engineering.recipes(code,name,template_kind)
          VALUES ('DEMO-'||stage.item_code,stage.item_code,stage.kind) RETURNING id INTO recipe;
        INSERT INTO engineering.recipe_versions(recipe_id,revision,config_mode,content_sha256)
          VALUES (recipe,1,stage.mode,sha256(convert_to(stage.item_code,'UTF8'))) RETURNING id INTO v_recipe_revision;
        INSERT INTO engineering.test_items(recipe_version_id,evaluator_id,position,item_kind,judgement_source,code,label)
          VALUES (v_recipe_revision,evaluator,1,stage.item_kind,CASE WHEN stage.pos=4 THEN 'OPERATOR' ELSE 'DEVICE' END,
                  stage.item_code,stage.item_code) RETURNING id INTO item;
        IF stage.pos=2 THEN
          INSERT INTO engineering.test_points(test_item_id,point_code,measurement_kind,unit,lower_limit,upper_limit,conditions)
            VALUES (item,'ACC-100','ACTIVE_ENERGY_ERROR','%',-1,1,'{"voltage_v":230,"current_a":5,"power_factor":1}');
        END IF;
        UPDATE engineering.recipe_versions SET status='Released' WHERE id=v_recipe_revision;
        INSERT INTO engineering.route_steps(route_version_id,process_id,recipe_version_id,position)
          SELECT route,id,v_recipe_revision,stage.pos FROM engineering.process_definitions WHERE code=stage.process_code RETURNING id INTO route_step;
        INSERT INTO mes.stations(site_id,line_id,code,name) VALUES (site,line_id_,'BENCH-'||stage.process_code,stage.item_code)
          RETURNING id INTO station;
        INSERT INTO mes.station_agents(station_id,code,version,credential_ref)
          VALUES (station,'AG-'||stage.process_code,'demo','demo-only') RETURNING id INTO agent;
        INSERT INTO mes.agent_assignments(valid_from,agent_id,station_id,assignment_version)
          VALUES (now()-interval '1 day',agent,station,1);
        INSERT INTO engineering.step_station_bindings VALUES (route_step,station,profile,true);
    END LOOP;
    UPDATE engineering.route_versions SET status='Released' WHERE id=route;
    INSERT INTO engineering.identity_series(code,model_revision_id,serial_namespace,barcode_prefix,digits,next_base,last_base)
      VALUES ('DEMO-E2E',model,'DEMO-1P','DEMO-E2E-',4,1,9999);
    wo := (planning.create_work_order(jsonb_build_object('order_no','WO-DEMO-E2E','model_revision_id',model,
      'route_version_id',route,'identity_series','DEMO-E2E','quantity',6),uuidv7(),actor)->>'id')::uuid;
    UPDATE planning.production_orders SET customer_id=customer,status='Released' WHERE id=wo;
    INSERT INTO warehouse.stock_lots(lot_code,material,location,on_hand) VALUES
      ('E2E-PCB','PCB-1P','RM-A01',10),('E2E-CASE','CASE-1P','RM-B01',10),('E2E-SEAL','SEAL','RM-C01',20);
    INSERT INTO demo_logistics.incoming_lots
      SELECT lot_code,'IN-DEMO-E2E','Demo Components','PO-DEMO-E2E',on_hand,inspector,'IQC-DEMO-E2E','Pass',clock_timestamp()
      FROM warehouse.stock_lots WHERE lot_code IN ('E2E-PCB','E2E-CASE','E2E-SEAL');
    mr := (planning.request_material(jsonb_build_object('request_no','MR-DEMO-E2E','order_id',wo,
      'production_date',current_date,'target_qty',6),actor)->>'id')::uuid;
    PERFORM warehouse.approve_material_request(mr,actor);
    issue := (warehouse.issue_material(mr,lots,actor)->>'id')::uuid;
    receipt := (production.receive_material(issue,lots,actor)->>'id')::uuid;
    UPDATE planning.production_orders SET status='InProduction' WHERE id=wo;
    INSERT INTO demo_logistics.material_usage
      SELECT u.id,receipt,l.lot_code,l.received/6 FROM production.units u
      CROSS JOIN production.material_receipt_lines l WHERE u.order_id=wo AND l.receipt_id=receipt;
    FOR unit_row IN SELECT * FROM production.units WHERE order_id=wo ORDER BY primary_barcode LOOP
      FOR stage IN SELECT s.id AS step,s.position,b.station_id,a.agent_id,a.id AS assignment_id,
               i.id AS item,i.evaluator_id,i.code,i.judgement_source
          FROM engineering.route_steps s JOIN engineering.step_station_bindings b ON b.route_step_id=s.id
          JOIN mes.agent_assignments a ON a.station_id=b.station_id
          JOIN engineering.test_items i ON i.recipe_version_id=s.recipe_version_id
          WHERE s.route_version_id=route ORDER BY s.position LOOP
        failed_run := NULL;
        FOR attempt IN 1..2 LOOP
          SELECT run_id INTO run FROM mes.admit_run(unit_row.primary_barcode,stage.step,stage.station_id,
            stage.agent_id,stage.assignment_id,actor);
          IF run IS NULL THEN RAISE EXCEPTION 'Admission failed for %, step %',unit_row.primary_barcode,stage.position; END IF;
          outcome := CASE WHEN unit_row.primary_barcode='DEMO-E2E-0002' AND stage.position=1 AND attempt=1 THEN 'TEST_NG' ELSE 'PASS' END;
          observed := right(unit_row.primary_barcode,1)::numeric / 10;
          INSERT INTO quality.test_item_results(run_id,test_item_id,evaluator_id,judgement_operator_id,position,judgement_source,
            item_code,outcome,actual)
          VALUES (run,stage.item,stage.evaluator_id,CASE WHEN stage.judgement_source='OPERATOR' THEN inspector END,
            1,stage.judgement_source,stage.code,outcome,CASE stage.position
              WHEN 1 THEN jsonb_build_object('communication',outcome='PASS')
              WHEN 2 THEN jsonb_build_object('error_pct',observed)
              WHEN 3 THEN jsonb_build_object('scanned_serial',unit_row.bound_serial)
              ELSE '{"visual_ok":true}'::jsonb END) RETURNING id INTO result_id;
          IF stage.position=2 THEN
            PERFORM mes.save_measurement_batch(result_id,0::smallint,jsonb_build_object('schema_version',1,
              'samples',jsonb_build_array(jsonb_build_object('point','ACC-100','sample',1,'value',observed,'raw',observed::text))));
          END IF;
          PERFORM mes.complete_run(run,outcome,sha256(convert_to(run::text||outcome,'UTF8')));
          IF outcome='PASS' THEN
            IF failed_run IS NOT NULL THEN
              UPDATE quality.defects SET status='Closed' WHERE id=defect;
              UPDATE production.repair_actions SET verification_run_id=run WHERE defect_id=defect;
            END IF;
            EXIT;
          END IF;
          failed_run := run;
          INSERT INTO quality.defects(unit_id,run_id,detected_by,defect_code_id,status,notes)
            SELECT unit_row.id,run,inspector,id,'Repairing','Demo communication connector' FROM quality.defect_codes WHERE code='217'
            RETURNING id INTO defect;
          INSERT INTO production.repair_actions(defect_id,performed_by,action) VALUES (defect,actor,'Reseat the communication connector');
          INSERT INTO mes.approvals(unit_id,requested_by,approved_by,action_code,status,reason,expires_at)
            VALUES (unit_row.id,actor,inspector,'Rework','Approved','Demo retest approval',now()+interval '1 hour') RETURNING id INTO approval;
          PERFORM mes.record_unit_disposition(unit_row.id,'Rework',actor,'Repaired connector',approval);
        END LOOP;
      END LOOP;
      IF NOT mes.route_requirements_satisfied(unit_row.id) THEN RAISE EXCEPTION 'Incomplete route for %',unit_row.primary_barcode; END IF;
    END LOOP;
    UPDATE planning.production_orders SET status='Completed' WHERE id=wo;
    -- Six packed units, three boxes, two units per packing list.
    FOR unit_row IN SELECT * FROM production.units WHERE order_id=wo ORDER BY primary_barcode LOOP
      carton := (right(unit_row.primary_barcode,1)::int+1)/2;
      INSERT INTO warehouse.packing_links(source_version,unit_id,packing_system,external_product_id,external_wo_id,
        external_box_id,external_pallet_id,packed_at)
        VALUES (1,unit_row.id,'DEMO-PACK',unit_row.bound_serial,'WO-DEMO-E2E','BOX-DEMO-'||carton,'PAL-DEMO-'||carton,clock_timestamp())
        RETURNING id INTO packing;
      UPDATE production.units SET status='Packed',state_rev=state_rev+1 WHERE id=unit_row.id AND status='Completed';
      INSERT INTO production.unit_events(unit_id,order_id,actor_id,event_kind,reason,detail)
        VALUES (unit_row.id,wo,actor,'Packed','Packing station confirmed',jsonb_build_object('packing_link_id',packing));
    END LOOP;
    FOR carton IN 1..3 LOOP
      at_time := clock_timestamp();
      INSERT INTO demo_logistics.packing_lists VALUES ('PL-DEMO-E2E-'||carton,customer,'OQC-DEMO-'||carton,
        'Pass',inspector,at_time,'UST-DEMO-'||carton,'FGIN-DEMO-'||carton,'FG-A0'||carton,clock_timestamp());
      INSERT INTO demo_logistics.packing_items
        SELECT id,'PL-DEMO-E2E-'||carton FROM warehouse.packing_links WHERE external_box_id='BOX-DEMO-'||carton AND packing_system='DEMO-PACK';
      IF carton<=2 THEN
        INSERT INTO demo_logistics.deliveries VALUES ('SJ-DEMO-E2E-'||carton,'PL-DEMO-E2E-'||carton,'Demo Utility Depot',
          'Demo Logistics',clock_timestamp(),CASE WHEN carton=1 THEN 'POD-DEMO-1' END,
          CASE WHEN carton=1 THEN 'Demo Receiving Team' END,CASE WHEN carton=1 THEN clock_timestamp() END);
      END IF;
    END LOOP;
END $fixture$;

CREATE VIEW demo_logistics.unit_trace AS
SELECT u.primary_barcode AS barcode,u.bound_serial AS serial,o.order_no AS wo,mr.request_no AS mr,usage.lots,
       mi.id AS issue_id,rc.id AS receipt_id,tests.history AS station_history,
       ctrl.defects, p.packing_no, l.external_box_id AS box,l.external_pallet_id AS pallet,
       p.oqc_no,p.oqc_result,p.ust_ref,p.fg_receipt,p.location AS putaway_location,
       CASE WHEN d.delivery_no IS NULL AND p.fg_receipt IS NOT NULL THEN p.location END AS current_fg_location,
       d.delivery_no,d.dispatched_at,d.pod_no,d.received_at,d.destination,c.name AS customer,
       CASE WHEN d.received_at IS NOT NULL THEN 'Delivered' WHEN d.dispatched_at IS NOT NULL THEN 'Dispatched'
            WHEN p.fg_receipt IS NOT NULL THEN 'InStock' ELSE u.status END AS stage
FROM production.units u JOIN planning.production_orders o ON o.id=u.order_id
LEFT JOIN LATERAL (
  SELECT x.receipt_id,jsonb_agg(jsonb_build_object('lot',x.lot_code,'material',s.material,'qty',x.quantity,
      'incoming',i.incoming_no,'iqc',i.iqc_no,'result',i.iqc_result) ORDER BY x.lot_code) AS lots
  FROM demo_logistics.material_usage x JOIN demo_logistics.incoming_lots i USING(lot_code)
  JOIN warehouse.stock_lots s USING(lot_code) WHERE x.unit_id=u.id GROUP BY x.receipt_id
) usage ON true
LEFT JOIN production.material_receipts rc ON rc.id=usage.receipt_id
LEFT JOIN warehouse.material_issues mi ON mi.id=rc.issue_id
LEFT JOIN planning.material_requests mr ON mr.id=mi.request_id AND mr.order_id=o.id
LEFT JOIN LATERAL (
  SELECT jsonb_agg(jsonb_build_object('station',s.code,'outcome',r.outcome,'cycle',r.test_cycle,
    'run',r.id,'item',x.item_code,'actual',x.actual) ORDER BY r.started_at,r.id,x.position) AS history
  FROM production.process_runs r JOIN mes.stations s ON s.id=r.station_id
  LEFT JOIN quality.test_item_results x ON x.run_id=r.id WHERE r.unit_id=u.id
) tests ON true
LEFT JOIN LATERAL (
  SELECT jsonb_agg(jsonb_build_object('status',q.status,'failed_run',q.run_id,'repair',a.action,
      'verification_run',a.verification_run_id) ORDER BY q.id,a.id) AS defects
  FROM quality.defects q LEFT JOIN production.repair_actions a ON a.defect_id=q.id WHERE q.unit_id=u.id
) ctrl ON true
LEFT JOIN warehouse.packing_links l ON l.unit_id=u.id AND l.removed_at IS NULL
LEFT JOIN demo_logistics.packing_items pi ON pi.packing_link_id=l.id
LEFT JOIN demo_logistics.packing_lists p ON p.packing_no=pi.packing_no
LEFT JOIN demo_logistics.deliveries d ON d.packing_no=p.packing_no
LEFT JOIN mes.customers c ON c.id=o.customer_id;
