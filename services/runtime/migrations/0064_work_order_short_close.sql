-- No operational grants. Status Closed remains compatible with existing WO readers.
INSERT INTO mes.permissions(code,description) VALUES
 ('short_close.request','Request short closure'),('short_close.decide','Decide short closure'),
 ('short_close.warehouse','Warehouse confirmation of unfulfilled supply'),('short_close.production','Production confirmation of unfulfilled supply');
ALTER TABLE planning.production_orders ADD COLUMN short_closed boolean NOT NULL DEFAULT false,
 ADD CHECK (NOT short_closed OR status='Closed');
CREATE TABLE planning.short_close_attestations(
 mr_id uuid NOT NULL, material text NOT NULL, evidence_version text NOT NULL, side text NOT NULL CHECK(side IN ('warehouse','production')),
 actor_id uuid NOT NULL REFERENCES mes.users, at timestamptz NOT NULL DEFAULT clock_timestamp(),reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
 PRIMARY KEY(mr_id,material,evidence_version,side), UNIQUE(mr_id,material,evidence_version,actor_id), FOREIGN KEY(mr_id,material) REFERENCES planning.material_request_lines);
CREATE TABLE planning.short_close_requests(
 id uuid PRIMARY KEY DEFAULT uuidv7(), order_id uuid NOT NULL REFERENCES planning.production_orders, mr_id uuid NOT NULL,material text NOT NULL,
 target_qty integer NOT NULL,actual_qty integer NOT NULL,remaining_qty integer NOT NULL CHECK(remaining_qty=target_qty-actual_qty AND remaining_qty>0),
 status text NOT NULL DEFAULT 'Pending', version integer NOT NULL DEFAULT 0,reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
 requested_by uuid NOT NULL REFERENCES mes.users, requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 decided_by uuid REFERENCES mes.users,decided_at timestamptz,decision_reason text,source_version text NOT NULL, final_facts jsonb,
 FOREIGN KEY(mr_id,material) REFERENCES planning.material_request_lines,
 CHECK(requested_by<>decided_by),CHECK((status='Pending' AND version=0 AND decided_by IS NULL AND decided_at IS NULL AND decision_reason IS NULL) OR
 (status IN ('Approved','Rejected') AND version=1 AND decided_by IS NOT NULL AND decided_at IS NOT NULL AND decision_reason IS NOT NULL AND length(btrim(decision_reason)) BETWEEN 1 AND 1000)),CHECK((status='Approved')=(final_facts IS NOT NULL)));
CREATE UNIQUE INDEX short_close_live ON planning.short_close_requests(order_id) WHERE status<>'Rejected';
CREATE TRIGGER final_decision_immutable BEFORE UPDATE ON planning.short_close_requests FOR EACH ROW WHEN(OLD.status<>'Pending') EXECUTE FUNCTION mes.immutable_row();
CREATE TRIGGER mr_attestation_immutable BEFORE UPDATE ON planning.short_close_attestations FOR EACH ROW EXECUTE FUNCTION mes.immutable_row();
DO $$ DECLARE t regclass; BEGIN FOREACH t IN ARRAY ARRAY['planning.short_close_attestations','planning.short_close_requests']::regclass[] LOOP
 EXECUTE format('CREATE TRIGGER preserve_history BEFORE DELETE ON %s FOR EACH ROW EXECUTE FUNCTION mes.no_data_deletion()',t);
 EXECUTE format('CREATE TRIGGER preserve_history_truncate BEFORE TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION mes.no_data_deletion()',t);END LOOP;END $$;

-- Serialize source writers (including station workers) with the final decision's WO lock.
-- The fence bit lives on the locked parent tuple, not in a separate MVCC snapshot.
CREATE FUNCTION planning.short_close_fence(o uuid) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
 IF (SELECT short_closed FROM planning.production_orders WHERE id=o FOR KEY SHARE) THEN RAISE EXCEPTION 'WO_SHORT_CLOSED';END IF;
END $$;
CREATE FUNCTION planning.short_close_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o uuid; old_o uuid;
BEGIN
 CASE TG_ARGV[0]
 WHEN 'order' THEN o:=NEW.order_id;IF TG_OP='UPDATE' THEN old_o:=OLD.order_id;END IF;
 WHEN 'unit' THEN SELECT order_id INTO o FROM production.units WHERE id=NEW.unit_id;
  IF TG_OP='UPDATE' AND OLD.unit_id IS DISTINCT FROM NEW.unit_id THEN SELECT order_id INTO old_o FROM production.units WHERE id=OLD.unit_id; END IF;
 WHEN 'request' THEN SELECT order_id INTO o FROM planning.material_requests WHERE id=NEW.request_id;
 WHEN 'issue' THEN SELECT r.order_id INTO o FROM warehouse.material_issues i JOIN planning.material_requests r ON r.id=i.request_id WHERE i.id=NEW.issue_id;
 WHEN 'receipt' THEN SELECT r.order_id INTO o FROM production.material_receipts c JOIN warehouse.material_issues i ON i.id=c.issue_id JOIN planning.material_requests r ON r.id=i.request_id WHERE c.id=NEW.receipt_id;
 END CASE;
 IF old_o IS DISTINCT FROM o AND old_o IS NOT NULL THEN PERFORM planning.short_close_fence(old_o);END IF;
 PERFORM planning.short_close_fence(o);RETURN NEW;
END $$;
CREATE TRIGGER keep_short_closed BEFORE UPDATE ON planning.production_orders FOR EACH ROW WHEN (OLD.short_closed AND (NEW.short_closed,NEW.status,NEW.planned_qty,NEW.id) IS DISTINCT FROM (OLD.short_closed,OLD.status,OLD.planned_qty,OLD.id)) EXECUTE FUNCTION mes.immutable_row();
DO $$ DECLARE x record; BEGIN FOR x IN SELECT * FROM (VALUES
 ('production.units','order'),('production.serial_allocations','order'),('production.serial_reservations','order'),('production.process_runs','order'),
 ('production.unit_events','order'),('production.unit_identifiers','unit'),('production.unit_completions','unit'),('production.offline_reservations','unit'),
 ('production.step_passes','unit'),('quality.defects','unit'),('planning.meter_replacements','order'),('planning.material_requests','order'),
 ('planning.material_request_lines','request'),('warehouse.material_issues','request'),('warehouse.material_issue_lines','issue'),
 ('production.material_receipts','issue'),('production.material_receipt_lines','receipt')) v(rel,mode) LOOP
 EXECUTE format('CREATE TRIGGER short_close_guard BEFORE INSERT OR UPDATE ON %s FOR EACH ROW EXECUTE FUNCTION planning.short_close_guard(%L)',x.rel,x.mode);END LOOP; END $$;
CREATE TRIGGER short_close_admission BEFORE INSERT ON production.admission_logs FOR EACH ROW WHEN(NEW.decision='ADMITTED') EXECUTE FUNCTION planning.short_close_guard('unit');

CREATE FUNCTION planning.short_hash(j jsonb) RETURNS text LANGUAGE sql IMMUTABLE STRICT AS $$SELECT encode(sha256(convert_to(j::text,'UTF8')),'hex')$$;
CREATE FUNCTION planning.short_materials(wo uuid) RETURNS SETOF jsonb LANGUAGE sql STABLE SET timezone='UTC' AS $$
 WITH docs AS (SELECT r.id mr_id,r.request_no,l.material,m.uom,l.requested,i.id issue_id,c.id receipt_id,c.has_variance,
      s.issued,s.received,s.incomplete,s.unequal,s.lots
 FROM planning.material_requests r JOIN planning.material_request_lines l ON l.request_id=r.id JOIN warehouse.materials m ON m.code=l.material
 LEFT JOIN warehouse.material_issues i ON i.request_id=r.id LEFT JOIN production.material_receipts c ON c.issue_id=i.id
 LEFT JOIN LATERAL(SELECT sum(x.quantity) issued, CASE WHEN count(*)=count(y.received) THEN sum(y.received) END received,
     bool_or(y.received IS NULL) incomplete,bool_or(x.quantity<>y.received) unequal,
     jsonb_agg(jsonb_build_array(x.lot_code,x.quantity,y.received) ORDER BY x.lot_code) lots
     FROM warehouse.material_issue_lines x JOIN warehouse.stock_lots t ON t.lot_code=x.lot_code AND t.material=l.material
     LEFT JOIN production.material_receipt_lines y ON y.receipt_id=c.id AND y.lot_code=x.lot_code WHERE x.issue_id=i.id)s ON true
 WHERE r.order_id=wo AND r.cancelled_at IS NULL), facts AS (SELECT d.*,requested-issued supply_gap,issued-received handover_gap,
 CASE WHEN issue_id IS NULL OR receipt_id IS NULL OR issued IS NULL OR incomplete OR requested<issued THEN 'missing_evidence'
      WHEN unequal OR has_variance THEN 'handover_variance' WHEN requested>issued THEN 'supply_gap' ELSE 'matched' END match_status,
 planning.short_hash(to_jsonb(d)) evidence_version FROM docs d)
 SELECT (to_jsonb(f)-ARRAY['incomplete','unequal','has_variance'])||jsonb_build_object('warehouse',a.w,'production',a.p) FROM facts f
 LEFT JOIN LATERAL(SELECT jsonb_object_agg(side,to_jsonb(t)-ARRAY['side','mr_id','material','evidence_version'])->'warehouse' w,
 jsonb_object_agg(side,to_jsonb(t)-ARRAY['side','mr_id','material','evidence_version'])->'production' p FROM planning.short_close_attestations t
 WHERE (t.mr_id,t.material,t.evidence_version)=(f.mr_id,f.material,f.evidence_version))a ON true ORDER BY mr_id,material
$$;

CREATE FUNCTION planning.short_facts(wo uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SET timezone='UTC' AS $$
DECLARE w planning.production_orders; units jsonb;m jsonb;physical jsonb; n integer;bad boolean;rep boolean; blockers text[]:='{}';
BEGIN
 SELECT * INTO STRICT w FROM planning.production_orders WHERE id=wo;
 WITH unit_state AS (SELECT u.id,u.primary_barcode barcode,u.bound_serial serial,u.status,u.state_rev,c.run_id,c.finished_at,
 EXISTS(SELECT FROM production.process_runs p WHERE p.unit_id=u.id AND (p.execution_state IN ('Running','NeedsReview') OR p.recovery_state='RecoveryPending')) OR
 EXISTS(SELECT FROM production.offline_reservations x WHERE x.unit_id=u.id AND x.released_at IS NULL) OR
 EXISTS(SELECT FROM quality.defects d WHERE d.unit_id=u.id AND d.status<>'Closed') OR
 CASE WHEN c.unit_id IS NOT NULL THEN u.status NOT IN ('Completed','Packed') ELSE
    u.status<>'Created' OR u.first_order_id IS DISTINCT FROM wo OR u.test_cycle<>1 OR u.current_step_id IS NOT NULL OR
    NOT EXISTS(SELECT FROM production.serial_reservations s WHERE s.id=u.serial_reservation_id AND s.state='Bound' AND s.order_id=wo AND s.serial=u.bound_serial) OR
    NOT EXISTS(SELECT FROM production.unit_identifiers x WHERE x.unit_id=u.id AND x.kind='METER_SN' AND x.value=u.bound_serial AND x.valid_to IS NULL) OR
    NOT EXISTS(SELECT FROM production.unit_identifiers x WHERE x.unit_id=u.id AND x.kind='INNER_CTRL' AND x.value=u.primary_barcode AND x.valid_to IS NULL) OR
    NOT EXISTS(SELECT FROM production.unit_events e WHERE e.unit_id=u.id AND e.order_id=wo AND e.event_kind='Registered' AND e.detail->>'barcode'=u.primary_barcode) OR
    NOT EXISTS(SELECT FROM production.unit_events e WHERE e.unit_id=u.id AND e.order_id=wo AND e.event_kind='BoundSerial' AND e.detail->>'serial'=u.bound_serial) OR
    EXISTS(SELECT FROM production.unit_events e WHERE e.unit_id=u.id AND e.event_kind NOT IN ('Registered','BoundSerial')) OR
    EXISTS(SELECT FROM production.process_runs p WHERE p.unit_id=u.id) OR
    EXISTS(SELECT FROM production.admission_logs a WHERE a.unit_id=u.id AND a.decision='ADMITTED') OR
    EXISTS(SELECT FROM production.offline_reservations x WHERE x.unit_id=u.id) END unsafe
 FROM production.units u LEFT JOIN production.unit_completions c ON c.unit_id=u.id WHERE u.order_id=wo)
 SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY id),'[]'),count(run_id),coalesce(bool_or(unsafe),false) INTO units,n,bad FROM unit_state s;
 SELECT coalesce(jsonb_agg(v ORDER BY v->>'mr_id',v->>'material'),'[]'),coalesce(jsonb_agg(v-ARRAY['warehouse','production'] ORDER BY v->>'mr_id',v->>'material'),'[]') INTO m,physical FROM planning.short_materials(wo)v;
 SELECT EXISTS(SELECT FROM planning.meter_replacements r WHERE r.order_id=wo AND (r.status='Pending' OR r.status='Approved' AND NOT EXISTS(SELECT FROM production.unit_completions c WHERE c.unit_id=r.new_unit_id))) INTO rep;
 IF w.status NOT IN ('Released','InProduction') THEN blockers:=blockers||ARRAY['WO_NOT_ACTIVE'];END IF;
 IF w.planned_qty IS NULL OR w.planned_qty<=n THEN blockers:=blockers||ARRAY['NO_SHORTFALL'];END IF;
 IF bad OR jsonb_array_length(units)<w.planned_qty THEN blockers:=blockers||ARRAY['UNIT_REVIEW_REQUIRED'];END IF;
 IF rep THEN blockers:=blockers||ARRAY['ACTIVE_REPLACEMENT'];END IF;
 IF m='[]' OR EXISTS(SELECT FROM jsonb_array_elements(m) v WHERE v->>'match_status'='missing_evidence') OR EXISTS(SELECT FROM planning.material_requests r WHERE r.order_id=wo AND r.cancelled_at IS NULL AND NOT EXISTS(SELECT FROM planning.material_request_lines l WHERE l.request_id=r.id)) THEN blockers:=blockers||ARRAY['MATERIAL_EVIDENCE_REQUIRED'];END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(m)v WHERE v->>'match_status'='handover_variance') THEN blockers:=blockers||ARRAY['HANDOVER_VARIANCE'];END IF;
 IF NOT EXISTS(SELECT FROM jsonb_array_elements(m)v WHERE v->>'match_status'='supply_gap') THEN blockers:=blockers||ARRAY['NO_SUPPLY_SHORTAGE'];END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(m)v WHERE v->>'match_status'='supply_gap' AND (v->>'warehouse' IS NULL OR v->>'production' IS NULL)) THEN blockers:=blockers||ARRAY['MR_RESOLUTION_REQUIRED'];END IF;
 RETURN jsonb_build_object('order_id',wo,'order_status',w.status,'target_qty',w.planned_qty,'actual_qty',n,'remaining_qty',w.planned_qty-n,'units',units,'materials',m,'blockers',blockers,
 'source_version',planning.short_hash(jsonb_build_array(w.status,w.planned_qty,units,physical,rep)));
END $$;

CREATE FUNCTION planning.short_permitted(who uuid,wo uuid,act text) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT FROM portal.order_site s WHERE s.order_id=wo AND portal.planning_wo_read(who,wo) AND portal.has_perm(who,s.site_id,'short_close.'||act))$$;
CREATE FUNCTION planning.short_public(r planning.short_close_requests) RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT to_jsonb(r)-ARRAY['final_facts','source_version']$$;
CREATE FUNCTION planning.short_review_version(wo uuid,f jsonb) RETURNS text LANGUAGE sql STABLE AS $$
 SELECT planning.short_hash(jsonb_build_array(f,jsonb_agg(jsonb_build_array(id,version) ORDER BY id))) FROM planning.short_close_requests WHERE order_id=wo$$;
CREATE FUNCTION planning.short_summary(who uuid,wo uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SET timezone='UTC' AS $$
DECLARE f jsonb; hist jsonb;closed jsonb; PERM boolean;
BEGIN
 IF NOT portal.planning_wo_read(who,wo) THEN RAISE NO_DATA_FOUND; END IF;
 SELECT r.final_facts,planning.short_public(r) INTO f,closed FROM planning.short_close_requests r WHERE r.order_id=wo AND r.status='Approved';
 IF NOT FOUND THEN f:=planning.short_facts(wo);ELSE f:=f||'{"order_status":"Closed","blockers":["WO_NOT_ACTIVE"]}'; END IF;
 PERM:=planning.short_permitted(who,wo,'decide');SELECT coalesce(jsonb_agg(planning.short_public(r)||jsonb_build_object('can_decide',PERM AND r.requested_by<>who AND r.status='Pending') ORDER BY requested_at DESC,id),'[]') INTO hist FROM planning.short_close_requests r WHERE r.order_id=wo;
 RETURN (f-ARRAY['units','source_version'])||jsonb_build_object('summary_version',planning.short_review_version(wo,f),'site_id',(SELECT site_id FROM portal.order_site WHERE order_id=wo),'can_request',planning.short_permitted(who,wo,'request'),'can_warehouse',planning.short_permitted(who,wo,'warehouse'),'can_production',planning.short_permitted(who,wo,'production'),'requests',hist,'closure',closed);
END $$;

CREATE FUNCTION planning.short_command(p jsonb,actor uuid) RETURNS jsonb LANGUAGE plpgsql SET timezone='UTC' AS $$
DECLARE wo uuid:=(p->>'order_id')::uuid; act text:=p->>'action'; f jsonb; line jsonb;why text:=btrim(p->>'reason');r planning.short_close_requests;t planning.short_close_attestations;
BEGIN
 PERFORM 1 FROM planning.production_orders WHERE id=wo FOR UPDATE;
 IF NOT portal.planning_wo_read(actor,wo) THEN RAISE NO_DATA_FOUND;END IF;
 IF NOT planning.short_permitted(actor,wo,act) THEN RAISE EXCEPTION 'ACCESS_DENIED';END IF;
 IF coalesce(length(why),0) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'INVALID_SHORT_CLOSE';END IF;
 IF act='decide' THEN
  SELECT * INTO STRICT r FROM planning.short_close_requests WHERE id=(p->>'request_id')::uuid AND order_id=wo;
  IF actor=r.requested_by THEN RAISE EXCEPTION 'ACCESS_DENIED';END IF;
  IF r.status<>'Pending' OR r.version IS DISTINCT FROM (p->>'version')::int THEN RAISE EXCEPTION 'RECORD_CHANGED';END IF;
 END IF;
 f:=planning.short_facts(wo);
 IF f->>'order_status' NOT IN ('Released','InProduction') AND NOT (act='decide' AND p->>'decision'='reject') THEN RAISE EXCEPTION 'WO_NOT_ACTIVE';END IF;
 IF planning.short_review_version(wo,f) IS DISTINCT FROM p->>'summary_version' THEN RAISE EXCEPTION 'SUMMARY_CHANGED';END IF;
 IF act='decide' THEN
  IF p->>'decision'='approve' THEN
   IF r.source_version IS DISTINCT FROM f->>'source_version' THEN RAISE EXCEPTION 'REQUEST_EVIDENCE_CHANGED';END IF;
   IF f->'blockers'<>'[]' THEN RAISE EXCEPTION 'SHORT_CLOSE_BLOCKED';END IF;
   UPDATE planning.production_orders SET status='Closed',short_closed=true WHERE id=wo;
  ELSIF p->>'decision' IS DISTINCT FROM 'reject' THEN RAISE EXCEPTION 'INVALID_SHORT_CLOSE';END IF;
  UPDATE planning.short_close_requests SET status=CASE WHEN p->>'decision'='approve' THEN 'Approved' ELSE 'Rejected' END,version=1,decided_by=actor,decided_at=clock_timestamp(),decision_reason=why,final_facts=CASE WHEN p->>'decision'='approve' THEN f END WHERE id=r.id RETURNING * INTO r;
  RETURN planning.short_public(r);
 END IF;
 SELECT v INTO STRICT line FROM jsonb_array_elements(f->'materials') v WHERE v->>'mr_id'=p->>'mr_id' AND v->>'material'=p->>'material';
 IF act='request' THEN
  IF (f->>'remaining_qty')::int IS NULL OR (f->>'remaining_qty')::int<=0 OR line->>'match_status'='matched' THEN RAISE EXCEPTION 'SHORT_CLOSE_BLOCKED';END IF;
  IF EXISTS(SELECT FROM planning.short_close_requests WHERE order_id=wo AND status='Pending') THEN RAISE EXCEPTION 'REQUEST_PENDING';END IF;
  INSERT INTO planning.short_close_requests(order_id,mr_id,material,target_qty,actual_qty,remaining_qty,reason,requested_by,source_version) VALUES(wo,(line->>'mr_id')::uuid,line->>'material',(f->>'target_qty')::int,(f->>'actual_qty')::int,(f->>'remaining_qty')::int,why,actor,f->>'source_version') RETURNING * INTO r;RETURN planning.short_public(r);
 ELSIF act IN ('warehouse','production') THEN
  IF line->>'match_status'<>'supply_gap' THEN RAISE EXCEPTION 'SHORT_CLOSE_BLOCKED';END IF;
  IF EXISTS(SELECT FROM planning.short_close_attestations a WHERE (a.mr_id,a.material,a.evidence_version,a.actor_id)=((line->>'mr_id')::uuid,line->>'material',line->>'evidence_version',actor) AND a.side<>act) THEN RAISE EXCEPTION 'ACCESS_DENIED';END IF;
  INSERT INTO planning.short_close_attestations VALUES((line->>'mr_id')::uuid,line->>'material',line->>'evidence_version',act,actor,clock_timestamp(),why) RETURNING * INTO t;RETURN to_jsonb(t);
 END IF;RAISE EXCEPTION 'INVALID_SHORT_CLOSE';
END $$;
REVOKE ALL ON FUNCTION planning.short_command(jsonb,uuid) FROM PUBLIC;
