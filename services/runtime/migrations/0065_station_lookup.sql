-- No operational assignments or grants on upgrade. A job references the whole WO allocation;
-- it does not import serials, clone a recipe, or nominate a step based on a process name.
INSERT INTO mes.permissions(code,description) VALUES
 ('production.repair_station.read','Read scoped Repair identification and findings'),
 ('production.laser_station.read','Read scoped Laser job and serial allocation');
CREATE TABLE production.laser_jobs (
 id uuid PRIMARY KEY DEFAULT uuidv7(), code text NOT NULL UNIQUE CHECK(length(btrim(code)) BETWEEN 1 AND 100),
 order_id uuid NOT NULL UNIQUE REFERENCES planning.production_orders,
 step_id int REFERENCES engineering.route_steps, station_id int REFERENCES mes.stations,
 profile_id int REFERENCES engineering.station_operation_profiles,plan_required boolean NOT NULL,
 reference text NOT NULL CHECK(length(btrim(reference)) BETWEEN 1 AND 250));

CREATE VIEW production.station_work_orders AS
 SELECT o.id,s.site_id,o.route_version_id,o.model_revision_id,o.status,jsonb_build_object('id',o.id,'order_no',o.order_no,'status',o.status,
 'model_id',m.id,'model_code',m.code,'model_revision_id',v.id,'model_revision',v.revision,'route_id',r.id,'route_revision',r.revision) item
 FROM planning.production_orders o JOIN portal.order_site s ON s.order_id=o.id
 JOIN engineering.model_revisions v ON v.id=o.model_revision_id JOIN engineering.product_models m ON m.id=v.model_id
 JOIN engineering.route_versions r ON r.id=o.route_version_id AND r.model_revision_id=v.id;
CREATE VIEW production.repair_open_cases AS
 SELECT d.id,d.unit_id,u.order_id,s.site_id,jsonb_build_object('case_id',d.id::text,'unit_id',u.id,'barcode',u.primary_barcode,'serial',u.bound_serial,'order_no',o.order_no,'code',c.code,'status',d.status) item
 FROM quality.defects d JOIN quality.defect_codes c ON c.id=d.defect_code_id JOIN production.units u ON u.id=d.unit_id
 JOIN planning.production_orders o ON o.id=u.order_id JOIN portal.order_site s ON s.order_id=o.id WHERE d.status IN ('Open','Repairing','Verification');
CREATE VIEW production.station_job_cards AS
 SELECT j.*,w.site_id,jsonb_build_object('job_id',j.id,'job_code',j.code,'work_order',w.item,'step_id',j.step_id,
 'station',CASE WHEN st.id IS NOT NULL THEN jsonb_build_object('id',st.id,'code',st.code) END,
 'profile',CASE WHEN st.id IS NOT NULL AND p.id IS NOT NULL THEN jsonb_build_object('id',p.id,'code',p.code,'revision',p.revision) END) item
 FROM production.laser_jobs j JOIN production.station_work_orders w ON w.id=j.order_id
 LEFT JOIN mes.stations st ON st.id=j.station_id AND st.site_id=w.site_id LEFT JOIN engineering.station_operation_profiles p ON p.id=j.profile_id;

-- Return a deliberately small projection, never connection settings or command payloads.
CREATE FUNCTION production.station_step(w production.station_work_orders,sid int,st_id int,op int) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('id',s->'id','position',s->'position','process',s->'process','name',s->'name','allow_retest',s->'allow_retest',
 'recipe',CASE WHEN s#>>'{recipe,id}' IS NOT NULL THEN jsonb_build_object('id',s#>'{recipe,id}','revision',s#>'{recipe,revision}','code',s#>'{recipe,code}') END,
 'plan',CASE WHEN jsonb_typeof(s#>'{recipe,parameters,function_plan}')='object' AND length(btrim(s#>>'{recipe,parameters,function_plan,protocol}'))>0 THEN jsonb_build_object('name',s#>'{recipe,parameters,function_plan,name}','protocol',s#>'{recipe,parameters,function_plan,protocol}') END,
 'station',loc.station,'profile',loc.profile)
 FROM engineering.released_route_steps rs JOIN engineering.route_versions r ON r.id=rs.route_id AND r.status IN ('Released','Retired') AND r.model_revision_id=w.model_revision_id
 CROSS JOIN LATERAL jsonb_array_elements(rs.steps) s
 LEFT JOIN LATERAL(SELECT jsonb_build_object('id',st.id,'code',b->'code') station,jsonb_build_object('id',p.id,'code',p.code,'revision',p.revision) profile
 FROM jsonb_array_elements(s->'stations')b JOIN mes.stations st ON st.id=st_id AND st.site_id=w.site_id JOIN engineering.station_operation_profiles p ON p.id=op
 WHERE b->'station_id'=to_jsonb(st_id) AND b->'operation_profile_id'=to_jsonb(op) AND b->'active'='true')loc ON true
 WHERE rs.route_id=w.route_version_id AND s->'id'=to_jsonb(sid) AND s->'enabled'='true'
$$;
CREATE FUNCTION production.station_unit(u production.units) RETURNS jsonb LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT jsonb_build_object('id',u.id,'barcode',u.primary_barcode,'serial',u.bound_serial,'status',u.status)$$;
CREATE FUNCTION production.station_list(who uuid,kind text,pg int) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE site smallint; cards jsonb;
BEGIN
 SELECT site_id INTO site FROM portal.site_permissions WHERE user_id=who AND code='production.'||kind||'_station.read';
 IF site IS NULL THEN RAISE EXCEPTION 'ACCESS_DENIED';END IF;
 IF kind='repair' THEN SELECT coalesce(jsonb_agg(q.item ORDER BY q.id DESC),'[]') INTO cards FROM
  (SELECT id,item FROM production.repair_open_cases WHERE site_id=site ORDER BY id DESC LIMIT 51 OFFSET (pg::bigint-1)*50)q;
 ELSE SELECT coalesce(jsonb_agg(q.item ORDER BY q.id DESC),'[]') INTO cards FROM
  (SELECT id,item FROM production.station_job_cards WHERE site_id=site ORDER BY id DESC LIMIT 51 OFFSET (pg::bigint-1)*50)q; END IF;
 RETURN jsonb_build_object('site_id',site,'items',cards-50,'page',pg,'page_size',50,'more',jsonb_array_length(cards)>50);
END $$;

CREATE FUNCTION production.repair_lookup(who uuid,scan text,cid bigint) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE site smallint;uid uuid;u production.units;w production.station_work_orders;c quality.defects;r production.process_runs;
 cases_ jsonb;history_ jsonb;step jsonb;selected jsonb;retest jsonb;reason text;result text:='held';
BEGIN
 SELECT site_id INTO site FROM portal.site_permissions WHERE user_id=who AND code='production.repair_station.read';IF site IS NULL THEN RAISE EXCEPTION 'ACCESS_DENIED';END IF;
 IF scan IS NOT NULL THEN BEGIN
   SELECT x.id INTO STRICT uid FROM production.units x JOIN portal.order_site os ON os.order_id=x.order_id AND os.site_id=site WHERE x.primary_barcode=scan OR x.bound_serial=scan;
   EXCEPTION WHEN too_many_rows THEN RAISE EXCEPTION 'IDENTITY_AMBIGUOUS'; END;
 END IF;
 IF cid IS NOT NULL THEN SELECT a.unit_id INTO STRICT uid FROM production.repair_open_cases a WHERE a.site_id=site AND a.id=cid AND (uid IS NULL OR a.unit_id=uid);END IF;
 SELECT * INTO STRICT u FROM production.units WHERE id=uid; SELECT * INTO STRICT w FROM production.station_work_orders WHERE id=u.order_id AND site_id=site;
 SELECT coalesce(jsonb_agg(item ORDER BY id DESC),'[]') INTO cases_ FROM production.repair_open_cases WHERE unit_id=uid AND site_id=site;
 SELECT coalesce(jsonb_agg(jsonb_build_object('run_id',x.id,'step_id',x.route_step_id,'outcome',x.outcome,'cycle',x.test_cycle,'finished_at',x.finished_at) ORDER BY x.run_no),'[]') INTO history_
 FROM production.process_runs x JOIN mes.stations st ON st.id=x.station_id AND st.site_id=site WHERE x.unit_id=uid AND x.order_id=w.id AND x.route_version_id=w.route_version_id;
 IF cases_='[]' THEN reason:='NO_OPEN_CASE';
 ELSIF cid IS NULL AND jsonb_array_length(cases_)>1 THEN reason:='SELECT_CASE';result:='select_case';
 ELSE
  SELECT * INTO STRICT c FROM quality.defects WHERE id=coalesce(cid,(cases_->0->>'case_id')::bigint) AND unit_id=uid;
  SELECT x.* INTO r FROM production.process_runs x JOIN mes.stations st ON st.id=x.station_id AND st.site_id=site WHERE x.id=c.run_id AND x.unit_id=uid AND x.order_id=w.id AND x.route_version_id=w.route_version_id AND x.execution_state='Finished' AND x.purpose='Production' AND x.outcome='TEST_NG';
  selected:=jsonb_build_object('case_id',c.id::text,'code',(SELECT code FROM quality.defect_codes WHERE id=c.defect_code_id),'status',c.status,'notes',c.notes,'run_id',r.id);
  IF r.id IS NULL THEN reason:='FAILED_RUN_UNVERIFIED'; ELSE
   step:=production.station_step(w,r.route_step_id,r.station_id,r.operation_profile_id);
   IF step IS NULL OR step->>'profile' IS NULL OR step#>'{recipe,id}' IS DISTINCT FROM to_jsonb(r.recipe_version_id) OR r.recipe_version_id IS NULL THEN reason:='STEP_UNVERIFIED';
   ELSIF w.status NOT IN ('Released','InProduction') THEN reason:='WO_NOT_ACTIVE';
   ELSIF u.status IN ('Scrapped','Packed','Suspended','Completed') THEN reason:='UNIT_STATE_BLOCKED';
   ELSIF step->'allow_retest'='true' THEN retest:=jsonb_build_object('step_id',r.route_step_id,'requires_quality',true);reason:='QUALITY_RETEST_REVIEW';result:='review';
   ELSE reason:='REPAIR_MAPPING_REQUIRED';END IF;
  END IF;
 END IF;
 RETURN jsonb_build_object('site_id',site,'status',result,'reason',reason,'unit',production.station_unit(u),'work_order',w.item,'cases',cases_,'history',history_,'selected_case',selected,'step',step,'procedure',NULL,'retest',retest);
END $$;

CREATE FUNCTION production.laser_lookup(who uuid,job uuid,scan text) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE site smallint;j production.station_job_cards;w production.station_work_orders;u production.units;step jsonb;reason text;result text:='held';
BEGIN
 SELECT site_id INTO site FROM portal.site_permissions WHERE user_id=who AND code='production.laser_station.read';IF site IS NULL THEN RAISE EXCEPTION 'ACCESS_DENIED';END IF;
 SELECT * INTO STRICT j FROM production.station_job_cards WHERE id=job AND site_id=site;SELECT * INTO STRICT w FROM production.station_work_orders WHERE id=j.order_id;
 step:=production.station_step(w,j.step_id,j.station_id,j.profile_id);
 IF w.status NOT IN ('Released','InProduction') THEN reason:='WO_NOT_ACTIVE';
 ELSIF step IS NULL THEN reason:='STEP_UNVERIFIED';
 ELSIF j.item->>'station' IS NULL OR j.profile_id IS NULL OR NOT EXISTS(SELECT FROM mes.stations WHERE id=j.station_id AND site_id=site AND active) THEN reason:='JOB_MACHINE_UNVERIFIED';
 ELSIF step->>'profile' IS NULL OR NOT EXISTS(SELECT FROM engineering.route_binding_state b WHERE b.route_step_id=j.step_id AND b.station_id=j.station_id AND b.operation_profile_id=j.profile_id AND b.active) THEN reason:='PROFILE_MISMATCH';
 ELSIF j.plan_required AND step->>'plan' IS NULL THEN reason:='PLAN_REQUIRED';
 ELSIF scan IS NULL THEN reason:='SCAN_SERIAL';result:='awaiting_scan';
 ELSE
  SELECT * INTO u FROM production.units x WHERE x.order_id=w.id AND x.route_version_id=w.route_version_id AND x.model_revision_id=w.model_revision_id AND x.bound_serial=scan;
  IF u.id IS NULL THEN reason:='SERIAL_NOT_ALLOCATED';
  ELSIF NOT EXISTS(SELECT FROM production.serial_reservations sr JOIN production.unit_identifiers ui ON ui.unit_id=u.id AND ui.kind='METER_SN' AND ui.value=sr.serial AND ui.valid_to IS NULL WHERE sr.id=u.serial_reservation_id AND sr.order_id=w.id AND sr.serial=scan AND sr.state='Bound') THEN reason:='SERIAL_BINDING_UNVERIFIED';
  ELSIF u.status NOT IN ('Created','InProcess') OR EXISTS(SELECT FROM quality.defects d WHERE d.unit_id=u.id AND d.status<>'Closed') THEN reason:='UNIT_STATE_BLOCKED';
  ELSE reason:='SERIAL_MATCH';result:='matched';END IF;
 END IF;
 RETURN (j.item-'step_id')||jsonb_build_object('site_id',site,'step',step,'status',result,'reason',reason,'unit',CASE WHEN u.id IS NOT NULL THEN production.station_unit(u) END);
END $$;
