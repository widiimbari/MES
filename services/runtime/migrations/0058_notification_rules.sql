CREATE TABLE portal.notification_rule (
 id uuid PRIMARY KEY,site_id smallint NOT NULL REFERENCES mes.sites,version int NOT NULL,
 config jsonb NOT NULL, reason text NOT NULL, created_by uuid NOT NULL REFERENCES mes.users,
 updated_by uuid NOT NULL REFERENCES mes.users,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 enabled_since timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE INDEX notification_rule_site ON portal.notification_rule(site_id);
-- A free-text location/model name is not an authority. No implicit binds or grants.
CREATE TABLE portal.lot_site(lot_code text PRIMARY KEY REFERENCES warehouse.stock_lots, site_id smallint NOT NULL REFERENCES mes.sites,verified_until timestamptz NOT NULL);
CREATE TABLE portal.model_site(model_revision_id int NOT NULL REFERENCES engineering.model_revisions,site_id smallint NOT NULL REFERENCES mes.sites,PRIMARY KEY(model_revision_id,site_id));
INSERT INTO mes.permissions(code,description) SELECT 'notification.'||d||'.read','Read scoped '||d||' notification observations' FROM unnest(ARRAY['stock','material','production','engineering','quality']) d;

CREATE VIEW portal.rule_observation(source,site_id,object_key,value,order_id,owner_id,permission,occurred_at) AS
 SELECT 'wo.status'::text,s.site_id,o.id::text,to_jsonb(o.status),o.id,NULL::uuid,'replacement.read'::text,NULL::timestamptz FROM portal.order_site s JOIN planning.production_orders o ON o.id=s.order_id
 UNION ALL SELECT 'wo.days_to_due',s.site_id,o.id::text,to_jsonb(o.expected_date-(now() AT TIME ZONE 'Asia/Jakarta')::date),o.id,NULL,'replacement.read',NULL FROM portal.order_site s JOIN planning.production_orders o ON o.id=s.order_id WHERE o.status='Draft' AND o.expected_date IS NOT NULL
 UNION ALL SELECT 'mr.status',s.site_id,r.id::text,to_jsonb(CASE WHEN r.cancelled_at IS NOT NULL THEN 'Cancelled' WHEN rc.has_variance THEN 'Variance' WHEN rc.id IS NOT NULL THEN 'Received' WHEN i.id IS NOT NULL THEN 'Issued' WHEN r.approved_at IS NOT NULL THEN 'Approved' ELSE 'Requested' END),r.order_id,r.created_by,'notification.material.read',NULL FROM planning.material_requests r JOIN portal.order_site s USING(order_id) LEFT JOIN warehouse.material_issues i ON i.request_id=r.id LEFT JOIN production.material_receipts rc ON rc.issue_id=i.id
 UNION ALL SELECT 'stock.available',s.site_id,l.lot_code,to_jsonb(l.on_hand-l.reserved),NULL,NULL,'notification.stock.read',NULL FROM warehouse.stock_lots l JOIN portal.lot_site s USING(lot_code) JOIN warehouse.materials m ON m.code=l.material WHERE m.active AND lower(m.uom)='pcs' AND now()<s.verified_until
 UNION ALL SELECT 'receipt.variance',s.site_id,rc.id::text,to_jsonb(CASE WHEN rc.has_variance THEN 'Variance' ELSE 'Balanced' END),r.order_id,rc.created_by,'notification.material.read',NULL FROM production.material_receipts rc JOIN warehouse.material_issues i ON i.id=rc.issue_id JOIN planning.material_requests r ON r.id=i.request_id JOIN portal.order_site s USING(order_id)
 UNION ALL SELECT 'defect.status',s.site_id,d.id::text,to_jsonb(d.status),u.order_id,d.detected_by,'notification.quality.read',NULL FROM quality.defects d JOIN production.units u ON u.id=d.unit_id JOIN portal.order_site s USING(order_id)
 UNION ALL SELECT 'repair.status',s.site_id,a.id::text,to_jsonb(d.status),u.order_id,a.performed_by,'notification.quality.read',NULL FROM production.repair_actions a JOIN quality.defects d ON d.id=a.defect_id JOIN production.units u ON u.id=d.unit_id JOIN portal.order_site s USING(order_id)
 UNION ALL SELECT k.source,s.site_id,r.id::text,to_jsonb(r.outcome),r.order_id,NULL,'notification.production.read',NULL FROM production.process_runs r JOIN portal.order_site s USING(order_id) JOIN mes.stations st ON st.id=r.station_id AND st.site_id=s.site_id JOIN engineering.route_steps step ON step.id=r.route_step_id JOIN engineering.process_definitions p ON p.id=step.process_id CROSS JOIN LATERAL(VALUES('run.outcome',true),('laser.outcome',lower(p.name) LIKE '%laser%'))k(source,include) WHERE k.include AND r.execution_state='Finished' AND r.outcome IS NOT NULL
 UNION ALL SELECT 'unit.status',s.site_id,u.id::text,to_jsonb(u.status),u.order_id,NULL,'replacement.read',NULL FROM production.units u JOIN portal.order_site s USING(order_id)
 UNION ALL SELECT 'model.status',s.site_id,m.id::text,to_jsonb(m.status),NULL,NULL,'notification.engineering.read',NULL FROM engineering.model_revisions m JOIN portal.model_site s ON s.model_revision_id=m.id JOIN engineering.product_models p ON p.id=m.model_id AND p.active
 UNION ALL SELECT 'model.published',s.site_id,m.id::text,to_jsonb(m.revision),NULL,NULL,'notification.engineering.read',NULL FROM engineering.product_models p JOIN LATERAL(SELECT * FROM engineering.model_revisions mr WHERE mr.model_id=p.id AND mr.status='Released' ORDER BY mr.revision DESC LIMIT 1)m ON true JOIN portal.model_site s ON s.model_revision_id=m.id WHERE p.active
 UNION ALL SELECT DISTINCT k.source,s.site_id,v.id::text,to_jsonb(v.revision),NULL::uuid,NULL::uuid,'notification.engineering.read',NULL::timestamptz FROM portal.model_site s JOIN engineering.route_versions r USING(model_revision_id) JOIN engineering.route_steps step ON step.route_version_id=r.id AND step.enabled JOIN engineering.recipe_versions v ON v.id=step.recipe_version_id CROSS JOIN LATERAL(VALUES('recipe.revision',true),('function.revision',v.status='Released'))k(source,include) WHERE k.include
 UNION ALL SELECT DISTINCT 'process.sequence',s.site_id,p.id::text,to_jsonb(p.sequence_default),NULL::uuid,NULL::uuid,'notification.engineering.read',NULL::timestamptz FROM portal.model_site s JOIN engineering.route_versions r USING(model_revision_id) JOIN engineering.route_steps step ON step.route_version_id=r.id AND step.enabled JOIN engineering.process_definitions p ON p.id=step.process_id WHERE p.active AND p.sequence_default IS NOT NULL
 UNION ALL SELECT 'replacement.status',s.site_id,r.id::text,to_jsonb(r.status),r.order_id,r.requested_by,'replacement.read',NULL FROM planning.meter_replacements r JOIN portal.order_site s USING(order_id)
 UNION ALL SELECT 'route.status',s.site_id,r.id::text,to_jsonb(r.status),NULL,NULL,'notification.engineering.read',NULL FROM engineering.route_versions r JOIN portal.model_site s USING(model_revision_id)
 UNION ALL SELECT 'daily.target',s.site_id,(mr.production_date::text||'/'||mr.order_id),to_jsonb(sum(mr.target_qty)),mr.order_id,NULL,'replacement.read',NULL FROM planning.material_requests mr JOIN planning.production_orders o ON o.id=mr.order_id JOIN portal.order_site s ON s.order_id=mr.order_id WHERE mr.production_date=(now() AT TIME ZONE 'Asia/Jakarta')::date AND mr.cancelled_at IS NULL AND o.status<>'Cancelled' GROUP BY s.site_id,mr.production_date,mr.order_id
 UNION ALL SELECT 'daily.attainment',s.site_id,t.business_date::text||'/'||s.order_id,to_jsonb(100.0*f.finished/nullif(t.target,0)),s.order_id,NULL,'replacement.read',NULL FROM portal.order_site s JOIN planning.production_orders o ON o.id=s.order_id AND o.status<>'Cancelled' JOIN LATERAL(SELECT production_date AS business_date,sum(target_qty) target FROM planning.material_requests WHERE order_id=s.order_id AND cancelled_at IS NULL AND production_date=(now() AT TIME ZONE 'Asia/Jakarta')::date GROUP BY production_date)t ON true JOIN LATERAL(SELECT count(*) finished FROM production.unit_completions c JOIN production.process_runs r ON r.id=c.run_id WHERE r.order_id=s.order_id AND (c.finished_at AT TIME ZONE 'Asia/Jakarta')::date=t.business_date HAVING count(*)>0)f ON true
 UNION ALL SELECT 'daily.fpy',s.site_id,(now() AT TIME ZONE 'Asia/Jakarta')::date::text||'/'||s.order_id,to_jsonb(100.0*count(*) FILTER(WHERE r.outcome='PASS')/count(*)),s.order_id,NULL,'notification.quality.read',NULL FROM production.process_runs r JOIN portal.order_site s USING(order_id) WHERE r.purpose='Production' AND r.execution_state='Finished' AND r.outcome IN ('PASS','TEST_NG') AND (r.finished_at AT TIME ZONE 'Asia/Jakarta')::date=(now() AT TIME ZONE 'Asia/Jakarta')::date AND NOT EXISTS(SELECT FROM production.process_runs old WHERE old.unit_id=r.unit_id AND old.purpose='Production' AND old.execution_state='Finished' AND old.outcome IN ('PASS','TEST_NG') AND (old.finished_at,old.run_no)<(r.finished_at,r.run_no)) GROUP BY s.site_id,s.order_id
 UNION ALL SELECT 'account.changed',a.site_id,a.id::text,'"changed"'::jsonb,NULL,(a.after_value->>'user_id')::uuid,'access.audit',a.created_at FROM portal.config_audit a WHERE action='account'
 UNION ALL SELECT DISTINCT 'role.permission',g.site_id,r.code||'/'||p.code,'"Defined"'::jsonb,NULL::uuid,NULL::uuid,'access.audit',NULL::timestamptz FROM mes.user_role_scopes g JOIN portal.account a ON a.user_id=g.user_id AND a.site_id=g.site_id AND a.enabled JOIN mes.users u ON u.id=a.user_id AND u.active JOIN mes.roles r ON r.id=g.role_id JOIN mes.role_permissions rp ON rp.role_id=r.id JOIN mes.permissions p ON p.id=rp.permission_id WHERE g.revoked_at IS NULL
 UNION ALL SELECT 'station.present',s.site_id,s.id::text,'"Active"'::jsonb,NULL,NULL,'notification.engineering.read',NULL FROM mes.stations s WHERE s.active
 UNION ALL SELECT 'packing.link',s.site_id,p.id::text,'"packed"'::jsonb,u.order_id,NULL,'notification.production.read',p.packed_at FROM warehouse.packing_links p JOIN production.units u ON u.id=p.unit_id JOIN portal.order_site s USING(order_id) WHERE p.removed_at IS NULL AND p.packed_at IS NOT NULL;

CREATE FUNCTION portal.rule_can_read(who uuid,o portal.rule_observation) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT portal.has_perm(who,o.site_id,o.permission) AND (o.order_id IS NULL OR portal.wo_perm(who,o.order_id,'replacement.read')) AND (o.source<>'replacement.status' OR EXISTS(SELECT FROM planning.meter_replacements r WHERE r.id::text=o.object_key AND portal.visible(who,r)))
$$;
CREATE FUNCTION portal.rule_matches(c jsonb,v jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE WHEN v IS NULL OR v='null' OR jsonb_typeof(v)<>jsonb_typeof(c->'value') THEN NULL WHEN c->>'operator'='eq' THEN v=c->'value'
 WHEN jsonb_typeof(v)='number' THEN CASE c->>'operator' WHEN 'lt' THEN v<c->'value' WHEN 'lte' THEN v<=c->'value' WHEN 'gt' THEN v>c->'value' WHEN 'gte' THEN v>=c->'value' END END
$$;
CREATE FUNCTION portal.rule_targets(c jsonb,o portal.rule_observation,escalate boolean) RETURNS TABLE(user_id uuid,reason text) LANGUAGE sql STABLE AS $$
 WITH principal AS (SELECT CASE c->>'recipient' WHEN 'pic' THEN coalesce((c->>'pic_id')::uuid,(SELECT pic_id FROM portal.site_policy WHERE site_id=o.site_id)) WHEN 'owner' THEN o.owner_id WHEN 'manager' THEN a.manager_id WHEN 'delegate' THEN CASE WHEN now()>=a.valid_from AND now()<a.valid_until THEN a.delegate_id END END uid
 FROM (VALUES(1)) seed(n) LEFT JOIN portal.account a ON a.site_id=o.site_id AND a.user_id=o.owner_id UNION SELECT g.user_id FROM mes.user_role_scopes g JOIN mes.roles r ON r.id=g.role_id WHERE c->>'recipient'='assigned_role' AND r.code=c->>'role' AND g.site_id=o.site_id AND g.line_id IS NULL AND g.station_id IS NULL AND g.revoked_at IS NULL), candidates AS (
 SELECT uid,c->>'recipient' why FROM principal WHERE NOT escalate UNION ALL
 SELECT CASE WHEN portal.rule_can_read(a.manager_id,o) THEN a.manager_id WHEN now()>=boss.valid_from AND now()<boss.valid_until THEN boss.delegate_id END,
 CASE WHEN portal.rule_can_read(a.manager_id,o) THEN 'escalated_manager' ELSE 'escalated_delegate' END FROM principal p JOIN portal.account a ON a.user_id=p.uid AND a.site_id=o.site_id LEFT JOIN portal.account boss ON boss.user_id=a.manager_id AND boss.site_id=o.site_id WHERE escalate)
 SELECT uid,min(why) FROM candidates WHERE portal.rule_can_read(uid,o) AND (NOT escalate OR NOT EXISTS(SELECT FROM principal p WHERE p.uid=candidates.uid)) GROUP BY uid
$$;

-- One durable episode per rule/object while true; an unknown value does not rearm.
CREATE TABLE portal.rule_episode(rule_id uuid REFERENCES portal.notification_rule, object_key text, started_at timestamptz NOT NULL,matched_id uuid NOT NULL,escalated_id uuid,PRIMARY KEY(rule_id,object_key));
ALTER TABLE portal.events ALTER COLUMN request_id DROP NOT NULL,
 ADD COLUMN rule_id uuid REFERENCES portal.notification_rule,ADD COLUMN site_id smallint REFERENCES mes.sites,
 ADD COLUMN rule_version int,ADD COLUMN menu text,ADD COLUMN source text,ADD COLUMN object_key text,ADD COLUMN value jsonb,ADD COLUMN priority text,
 ADD CONSTRAINT notification_origin CHECK ((request_id IS NOT NULL AND rule_id IS NULL) OR (request_id IS NULL AND rule_id IS NOT NULL AND site_id IS NOT NULL AND object_key IS NOT NULL AND event IN ('rule.matched','rule.escalated')));
CREATE INDEX rule_event_site ON portal.events(site_id,created_at DESC) WHERE rule_id IS NOT NULL;
CREATE FUNCTION portal.emit_rule(r portal.notification_rule,o portal.rule_observation,escalate boolean) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE eid uuid;
BEGIN
 INSERT INTO portal.events(event,rule_id,rule_version,site_id,menu,source,object_key,value,priority,initial_targets)
 SELECT CASE WHEN escalate THEN 'rule.escalated' ELSE 'rule.matched' END,r.id,r.version,r.site_id,r.config->>'menu',o.source,o.object_key,o.value,r.config->>'priority',coalesce(jsonb_object_agg(t.user_id,t.reason),'{}') FROM portal.rule_targets(r.config,o,escalate)t RETURNING id INTO eid;
 RETURN eid;
END $$;
CREATE FUNCTION portal.rule_tick(only_sources text[] DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r portal.notification_rule;o portal.rule_observation;ep portal.rule_episode;val boolean;
BEGIN
 FOR r IN SELECT * FROM portal.notification_rule WHERE config->>'state'='active' AND (only_sources IS NULL OR config->>'source'=ANY(only_sources)) ORDER BY id FOR UPDATE LOOP
  FOR o IN SELECT * FROM portal.rule_observation WHERE site_id=r.site_id AND source=r.config->>'source' AND (r.config->>'object_key' IS NULL OR object_key=r.config->>'object_key') AND (occurred_at IS NULL OR occurred_at>=r.enabled_since) LOOP
   val:=portal.rule_matches(r.config,o.value);
   SELECT * INTO ep FROM portal.rule_episode WHERE rule_id=r.id AND object_key=o.object_key;
   IF val AND NOT FOUND THEN INSERT INTO portal.rule_episode VALUES(r.id,o.object_key,clock_timestamp(),portal.emit_rule(r,o,false),NULL);
   ELSIF val=false AND FOUND THEN DELETE FROM portal.rule_episode WHERE rule_id=r.id AND object_key=o.object_key;
   ELSIF val AND ep.escalated_id IS NULL AND clock_timestamp()>=ep.started_at+make_interval(mins=>(r.config->>'escalate_minutes')::int) THEN
    UPDATE portal.rule_episode SET escalated_id=portal.emit_rule(r,o,true) WHERE rule_id=r.id AND object_key=o.object_key;
   END IF;
  END LOOP;
 END LOOP;
END $$;
-- Coalesce bulk statements into one deferred check per changed source/transaction.
CREATE TABLE portal.rule_dirty(tx xid8,source text,PRIMARY KEY(tx,source));
CREATE FUNCTION portal.rule_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 INSERT INTO portal.rule_dirty SELECT pg_current_xact_id(),s FROM unnest(TG_ARGV)s WHERE EXISTS(SELECT FROM portal.notification_rule WHERE config->>'state'='active' AND config->>'source'=s) ON CONFLICT DO NOTHING;RETURN NULL;END $$;
CREATE FUNCTION portal.flush_rule_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 PERFORM pg_advisory_xact_lock(580058,0);PERFORM portal.rule_tick(ARRAY[NEW.source]);DELETE FROM portal.rule_dirty WHERE tx=NEW.tx AND source=NEW.source;RETURN NULL;END $$;
CREATE CONSTRAINT TRIGGER flush_rules AFTER INSERT ON portal.rule_dirty DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION portal.flush_rule_change();
CREATE TRIGGER stock_edge AFTER INSERT OR UPDATE ON warehouse.stock_lots FOR EACH STATEMENT EXECUTE FUNCTION portal.rule_change('stock.available');
CREATE TRIGGER wo_edge AFTER INSERT OR UPDATE ON planning.production_orders FOR EACH STATEMENT EXECUTE FUNCTION portal.rule_change('wo.status','wo.days_to_due','daily.target','daily.attainment');
CREATE TRIGGER mr_edge AFTER INSERT OR UPDATE ON planning.material_requests FOR EACH STATEMENT EXECUTE FUNCTION portal.rule_change('mr.status','daily.target','daily.attainment');
CREATE TRIGGER issue_edge AFTER INSERT OR UPDATE ON warehouse.material_issues FOR EACH STATEMENT EXECUTE FUNCTION portal.rule_change('mr.status');
CREATE TRIGGER receipt_edge AFTER INSERT OR UPDATE ON production.material_receipts FOR EACH STATEMENT EXECUTE FUNCTION portal.rule_change('mr.status','receipt.variance');
CREATE TRIGGER account_edge AFTER INSERT ON portal.config_audit FOR EACH ROW WHEN (NEW.action='account') EXECUTE FUNCTION portal.rule_change('account.changed');
CREATE TRIGGER quality_edge AFTER INSERT OR UPDATE ON quality.defects FOR EACH STATEMENT EXECUTE FUNCTION portal.rule_change('defect.status','repair.status');
CREATE TRIGGER repair_edge AFTER INSERT OR UPDATE ON production.repair_actions FOR EACH STATEMENT EXECUTE FUNCTION portal.rule_change('repair.status');
CREATE TRIGGER unit_edge AFTER INSERT OR UPDATE OF status ON production.units FOR EACH STATEMENT EXECUTE FUNCTION portal.rule_change('unit.status');
CREATE TRIGGER run_edge AFTER INSERT OR UPDATE OF outcome,execution_state ON production.process_runs FOR EACH STATEMENT EXECUTE FUNCTION portal.rule_change('run.outcome','laser.outcome','daily.fpy');
CREATE TRIGGER completion_edge AFTER INSERT ON production.unit_completions FOR EACH STATEMENT EXECUTE FUNCTION portal.rule_change('daily.attainment');
CREATE TRIGGER model_edge AFTER INSERT OR UPDATE ON engineering.model_revisions FOR EACH STATEMENT EXECUTE FUNCTION portal.rule_change('model.status','model.published');
CREATE TRIGGER route_edge AFTER INSERT OR UPDATE ON engineering.route_versions FOR EACH STATEMENT EXECUTE FUNCTION portal.rule_change('route.status');
CREATE TRIGGER pack_edge AFTER INSERT OR UPDATE ON warehouse.packing_links FOR EACH STATEMENT EXECUTE FUNCTION portal.rule_change('packing.link');
CREATE TRIGGER replacement_edge AFTER INSERT OR UPDATE ON planning.meter_replacements FOR EACH STATEMENT EXECUTE FUNCTION portal.rule_change('replacement.status');

CREATE FUNCTION portal.save_notification_rule(p jsonb,actor uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE site smallint:=(p->>'site_id')::smallint; rid uuid:=(p->>'id')::uuid;v int:=(p->>'version')::int;c jsonb:=p->'config';old portal.notification_rule;r portal.notification_rule;
BEGIN
 IF NOT portal.has_perm(actor,site,'routing.manage') THEN RAISE EXCEPTION 'ACCESS_DENIED'; END IF;
 SELECT * INTO old FROM portal.notification_rule WHERE id=rid FOR UPDATE;
 IF FOUND AND old.site_id<>site THEN RAISE NO_DATA_FOUND; END IF;
 IF coalesce(old.version,0)<>v THEN RAISE EXCEPTION 'RECORD_CHANGED'; END IF;
 IF c->>'pic_id' IS NOT NULL AND NOT EXISTS(SELECT FROM portal.account WHERE site_id=site AND user_id=(c->>'pic_id')::uuid) THEN RAISE EXCEPTION 'ACCESS_DENIED'; END IF;
 IF c->>'state'='active' AND ((c->>'source'='stock.available' AND NOT EXISTS(SELECT FROM portal.rule_observation WHERE source='stock.available' AND site_id=site)) OR (c->>'source' IN ('model.status','model.published','route.status','recipe.revision','function.revision','process.sequence') AND NOT EXISTS(SELECT FROM portal.model_site WHERE site_id=site))) THEN RAISE EXCEPTION 'SOURCE_SCOPE_REQUIRED'; END IF;
 IF old.id IS NULL THEN INSERT INTO portal.notification_rule(id,site_id,version,config,reason,created_by,updated_by) VALUES(rid,site,1,c,p->>'reason',actor,actor) RETURNING * INTO r;
 ELSE UPDATE portal.notification_rule SET config=c,version=v+1,reason=p->>'reason',updated_by=actor,updated_at=clock_timestamp(),enabled_since=CASE WHEN old.config->>'state'<>'active' OR old.config->>'source' IS DISTINCT FROM c->>'source' THEN clock_timestamp() ELSE old.enabled_since END WHERE id=rid RETURNING * INTO r;
  IF c->>'state'<>'active' OR (old.config-ARRAY['state','priority','name','escalate_minutes']) IS DISTINCT FROM (c-ARRAY['state','priority','name','escalate_minutes']) THEN DELETE FROM portal.rule_episode WHERE rule_id=rid; END IF;
 END IF;
 INSERT INTO portal.config_audit(site_id,actor_id,action,reason,before_value,after_value) VALUES(site,actor,'notification_rule',r.reason,CASE WHEN old.id IS NOT NULL THEN to_jsonb(old) END,to_jsonb(r));
 RETURN to_jsonb(r);
END $$;

-- Keep the 0057 deliveries and personal read marks. Only initially selected recipients
-- who still qualify for the relationship AND can read the object may open a generic item.
CREATE OR REPLACE VIEW portal.inbox AS
 SELECT d.*,m.read_at,NULL::uuid rule_id,NULL::text menu,NULL::text source,NULL::text object_key,NULL::text priority,NULL::jsonb value
 FROM portal.deliveries d LEFT JOIN portal.read_marks m ON m.user_id=d.user_id AND m.event_id=d.id
 UNION ALL SELECT e.id,e.event,e.created_at,NULL::uuid,o.order_id,e.site_id,t.user_id,t.reason,'information',m.read_at,e.rule_id,e.menu,e.source,e.object_key,e.priority,e.value
 FROM portal.events e JOIN portal.notification_rule r ON r.id=e.rule_id JOIN portal.rule_observation o ON o.source=e.source AND o.site_id=e.site_id AND o.object_key=e.object_key
 CROSS JOIN LATERAL portal.rule_targets(r.config,o,e.event='rule.escalated')t LEFT JOIN portal.read_marks m ON m.event_id=e.id AND m.user_id=t.user_id
 WHERE e.initial_targets ? t.user_id::text AND r.config->>'source'=e.source;
