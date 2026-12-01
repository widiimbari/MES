-- Fired rules remain independent audit records. Personal delivery has a different identity.
CREATE TABLE portal.rule_dispatch (
 event_id uuid PRIMARY KEY REFERENCES portal.events, config jsonb,
 order_id uuid REFERENCES planning.production_orders, owner_id uuid REFERENCES mes.users);
CREATE TABLE portal.rule_personal_link (
 event_id uuid NOT NULL REFERENCES portal.rule_dispatch, user_id uuid NOT NULL REFERENCES mes.users,
 message_id uuid NOT NULL REFERENCES portal.rule_dispatch,
 PRIMARY KEY(event_id,user_id));
CREATE INDEX personal_message_events ON portal.rule_personal_link(user_id,message_id,event_id);
CREATE INDEX matching_episodes ON portal.rule_episode(object_key,rule_id);
CREATE INDEX rule_audit_versions ON portal.config_audit(site_id,(after_value->>'id'),(after_value->>'version')) WHERE action='notification_rule';

-- Use the configuration *at send*, including when the event predates this migration and
-- the rule was edited later. Never merge pre-upgrade URLs or replace their personal marks.
INSERT INTO portal.rule_dispatch(event_id,config,order_id,owner_id)
 SELECT e.id,coalesce(a.cfg,CASE WHEN r.version=e.rule_version THEN r.config END),o.order_id,o.owner_id
 FROM portal.events e JOIN portal.notification_rule r ON r.id=e.rule_id
 LEFT JOIN portal.rule_observation o ON (o.site_id,o.source,o.object_key)=(e.site_id,e.source,e.object_key)
 LEFT JOIN LATERAL(SELECT after_value->'config' cfg FROM portal.config_audit a WHERE a.site_id=e.site_id AND a.action='notification_rule' AND a.after_value->>'id'=e.rule_id::text AND a.after_value->>'version'=e.rule_version::text LIMIT 1)a ON true;
INSERT INTO portal.rule_personal_link SELECT e.id,t.uid::uuid,e.id FROM portal.events e JOIN portal.rule_dispatch d ON d.event_id=e.id CROSS JOIN LATERAL jsonb_object_keys(e.initial_targets)t(uid);

CREATE OR REPLACE FUNCTION portal.emit_rule(r portal.notification_rule,o portal.rule_observation,escalate boolean) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE eid uuid;targets jsonb;uid uuid;canonical uuid;
BEGIN
 SELECT coalesce(jsonb_object_agg(t.user_id,t.reason),'{}') INTO targets FROM portal.rule_targets(r.config,o,escalate)t;
 INSERT INTO portal.events(event,rule_id,rule_version,site_id,menu,source,object_key,value,priority,initial_targets)
 VALUES(CASE WHEN escalate THEN 'rule.escalated' ELSE 'rule.matched' END,r.id,r.version,r.site_id,r.config->>'menu',o.source,o.object_key,o.value,r.config->>'priority',targets) RETURNING id INTO eid;
 INSERT INTO portal.rule_dispatch VALUES(eid,r.config,o.order_id,o.owner_id);
 FOR uid IN SELECT key::uuid FROM jsonb_each(targets) LOOP
  -- Every evaluator uses the transaction lock 580058/0 and locks rules in ID order.
  -- Reuse only a still-open episode for this *actual* object/recipient and predicate.
  SELECT l.message_id INTO canonical FROM portal.rule_episode ep
  JOIN portal.events prev ON prev.id=CASE WHEN escalate THEN ep.escalated_id ELSE ep.matched_id END
  JOIN portal.rule_dispatch d ON d.event_id=prev.id JOIN portal.rule_personal_link l ON l.event_id=prev.id AND l.user_id=uid
  WHERE ep.object_key=o.object_key AND prev.site_id=r.site_id AND prev.source=o.source
    AND d.config->'operator'=r.config->'operator' AND d.config->'value'=r.config->'value' AND d.config->'unit'=r.config->'unit'
    AND (NOT escalate OR (d.config->'escalate_minutes'=r.config->'escalate_minutes' AND
         (SELECT array_agg(key ORDER BY key) FROM portal.events pe,LATERAL jsonb_object_keys(pe.initial_targets) key WHERE pe.id=ep.matched_id) IS NOT DISTINCT FROM
         (SELECT array_agg(key ORDER BY key) FROM portal.rule_episode re JOIN portal.events me ON me.id=re.matched_id,LATERAL jsonb_object_keys(me.initial_targets) key WHERE re.rule_id=r.id AND re.object_key=o.object_key)))
  ORDER BY l.message_id LIMIT 1;
  INSERT INTO portal.rule_personal_link VALUES(eid,uid,coalesce(canonical,eid));
 END LOOP;
 RETURN eid;
END $$;

-- A historical measurement can be outside today's reporting period or no longer be a
-- current threshold candidate. Resolve access to the original object separately from that filter.
CREATE FUNCTION portal.history_observation(e portal.events,d portal.rule_dispatch) RETURNS portal.rule_observation LANGUAGE plpgsql STABLE AS $$
DECLARE o portal.rule_observation;wo uuid;perm text;
BEGIN
 SELECT * INTO o FROM portal.rule_observation x WHERE (x.site_id,x.source,x.object_key)=(e.site_id,e.source,e.object_key);
 IF FOUND THEN
   IF d.order_id IS NOT NULL AND d.order_id IS DISTINCT FROM o.order_id THEN RETURN NULL; END IF;
   RETURN o;
 END IF;
 IF e.source IN ('daily.target','daily.attainment','daily.fpy','wo.days_to_due') THEN
  IF e.source='wo.days_to_due' THEN wo:=e.object_key::uuid;ELSE wo:=split_part(e.object_key,'/',2)::uuid;END IF;
  IF (d.order_id IS NOT NULL AND wo<>d.order_id) OR NOT EXISTS(SELECT FROM portal.order_site WHERE site_id=e.site_id AND order_id=wo) THEN RETURN NULL;END IF;
  perm:=CASE e.source WHEN 'daily.fpy' THEN 'notification.quality.read' ELSE 'replacement.read' END;
 ELSIF e.source IN ('model.status','model.published') AND EXISTS(SELECT FROM portal.model_site WHERE site_id=e.site_id AND model_revision_id::text=e.object_key) THEN perm:='notification.engineering.read';
 ELSIF e.source='station.present' AND EXISTS(SELECT FROM mes.stations WHERE site_id=e.site_id AND id::text=e.object_key) THEN perm:='notification.engineering.read';
 ELSIF e.source IN ('recipe.revision','function.revision','process.sequence') AND EXISTS(SELECT FROM portal.model_site s JOIN engineering.route_versions r USING(model_revision_id) JOIN engineering.route_steps t ON t.route_version_id=r.id AND t.enabled WHERE s.site_id=e.site_id AND CASE WHEN e.source='process.sequence' THEN t.process_id::text ELSE t.recipe_version_id::text END=e.object_key) THEN perm:='notification.engineering.read';
 ELSIF e.source='stock.available' AND EXISTS(SELECT FROM portal.lot_site s WHERE s.site_id=e.site_id AND s.lot_code=e.object_key AND now()<s.verified_until) THEN perm:='notification.stock.read';
 ELSIF e.source='packing.link' THEN
  SELECT u.order_id INTO wo FROM warehouse.packing_links p JOIN production.units u ON u.id=p.unit_id JOIN portal.order_site s ON s.order_id=u.order_id WHERE s.site_id=e.site_id AND p.id::text=e.object_key;
  IF wo IS NULL OR (d.order_id IS NOT NULL AND wo<>d.order_id) THEN RETURN NULL;END IF;perm:='notification.production.read';
 ELSE RETURN NULL;END IF;
 RETURN (e.source,e.site_id,e.object_key,e.value,wo,d.owner_id,perm,e.created_at)::portal.rule_observation;
END $$;

CREATE OR REPLACE VIEW portal.inbox AS
 SELECT d.*,m.read_at,NULL::uuid rule_id,NULL::text menu,NULL::text source,NULL::text object_key,NULL::text priority,NULL::jsonb value,NULL::uuid[] matched_rule_ids
 FROM portal.deliveries d LEFT JOIN portal.read_marks m ON m.user_id=d.user_id AND m.event_id=d.id
 UNION ALL SELECT e.id,e.event,e.created_at,NULL::uuid,o.order_id,e.site_id,l.user_id,e.initial_targets->>l.user_id::text,'information',m.read_at,e.rule_id,e.menu,e.source,e.object_key,e.priority,e.value,
 ARRAY(SELECT DISTINCT a.rule_id FROM portal.rule_personal_link k JOIN portal.events a ON a.id=k.event_id WHERE k.message_id=e.id AND k.user_id=l.user_id ORDER BY a.rule_id)
 FROM portal.rule_personal_link l JOIN portal.events e ON e.id=l.event_id AND l.message_id=e.id JOIN portal.rule_dispatch d ON d.event_id=e.id
 CROSS JOIN LATERAL portal.history_observation(e,d)o LEFT JOIN portal.read_marks m ON m.event_id=e.id AND m.user_id=l.user_id
 WHERE portal.rule_can_read(l.user_id,o) AND (e.initial_targets->>l.user_id::text NOT IN ('delegate','escalated_delegate') OR
 EXISTS(SELECT FROM portal.rule_targets(d.config,o,e.event='rule.escalated')t WHERE t.user_id=l.user_id AND t.reason=e.initial_targets->>l.user_id::text));

-- NULL = connected. Check topology at this site, never a particular user's predicate.
CREATE FUNCTION portal.source_gap(site smallint,src text) RETURNS text LANGUAGE plpgsql STABLE AS $$
BEGIN
 IF src='stock.available' THEN IF NOT EXISTS(SELECT FROM portal.rule_observation WHERE site_id=site AND source=src) THEN RETURN 'VERIFIED_LOT_REQUIRED';END IF;
 ELSIF src='wo_attribute.field_count' THEN IF NOT EXISTS(SELECT FROM portal.wo_attribute_counts WHERE site_id=site) THEN RETURN 'WO_ATTRIBUTE_SITE_UNVERIFIED';END IF;
 ELSIF src IN ('model.status','model.published') THEN IF NOT EXISTS(SELECT FROM portal.model_site s JOIN engineering.model_revisions m ON m.id=s.model_revision_id JOIN engineering.product_models p ON p.id=m.model_id AND p.active WHERE s.site_id=site) THEN RETURN 'MODEL_SCOPE_REQUIRED';END IF;
 ELSIF src='route.status' THEN IF NOT EXISTS(SELECT FROM portal.model_site s JOIN engineering.route_versions r USING(model_revision_id) WHERE s.site_id=site) THEN RETURN 'SCOPED_ROUTE_REQUIRED';END IF;
 ELSIF src IN ('recipe.revision','function.revision') THEN IF NOT EXISTS(SELECT FROM portal.model_site s JOIN engineering.route_versions r USING(model_revision_id) JOIN engineering.route_steps t ON t.route_version_id=r.id AND t.enabled JOIN engineering.recipe_versions v ON v.id=t.recipe_version_id WHERE s.site_id=site) THEN RETURN 'SCOPED_RECIPE_STEP_REQUIRED';END IF;
 ELSIF src='process.sequence' THEN IF NOT EXISTS(SELECT FROM portal.model_site s JOIN engineering.route_versions r USING(model_revision_id) JOIN engineering.route_steps t ON t.route_version_id=r.id AND t.enabled JOIN engineering.process_definitions p ON p.id=t.process_id AND p.active WHERE s.site_id=site) THEN RETURN 'SCOPED_PROCESS_STEP_REQUIRED';END IF;
 ELSIF src='station.present' THEN IF NOT EXISTS(SELECT FROM mes.stations WHERE site_id=site) THEN RETURN 'SITE_STATION_REQUIRED';END IF;
 ELSIF src IN ('account.changed','role.permission') THEN IF NOT EXISTS(SELECT FROM portal.account WHERE site_id=site) THEN RETURN 'SITE_ACCOUNT_REQUIRED';END IF;
 ELSIF src IN ('wo.status','wo.days_to_due','mr.status','receipt.variance','defect.status','repair.status','run.outcome','laser.outcome','unit.status','replacement.status','daily.target','daily.attainment','daily.fpy','packing.link') THEN
  IF NOT EXISTS(SELECT FROM portal.order_site WHERE site_id=site) THEN RETURN 'WO_SCOPE_REQUIRED';END IF;
  IF src IN ('run.outcome','laser.outcome') AND NOT EXISTS(SELECT FROM mes.stations WHERE site_id=site) THEN RETURN 'SITE_STATION_REQUIRED';END IF;
  IF src='laser.outcome' AND NOT EXISTS(SELECT FROM portal.order_site s JOIN planning.production_orders wo ON wo.id=s.order_id JOIN engineering.route_steps st ON st.route_version_id=wo.route_version_id AND st.enabled JOIN engineering.process_definitions p ON p.id=st.process_id WHERE s.site_id=site AND lower(p.name) LIKE '%laser%') THEN RETURN 'SCOPED_LASER_STEP_REQUIRED';END IF;
 ELSE RETURN 'SOURCE_NOT_CONNECTED';END IF;
 RETURN NULL;
END $$;
CREATE FUNCTION portal.check_rule_connection() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF portal.source_gap(NEW.site_id,NEW.config->>'source') IS NOT NULL THEN RAISE EXCEPTION 'SOURCE_SCOPE_REQUIRED';END IF;RETURN NEW;
END $$;
CREATE TRIGGER check_rule_connection BEFORE INSERT OR UPDATE OF config,site_id ON portal.notification_rule FOR EACH ROW WHEN(NEW.config->>'state'='active') EXECUTE FUNCTION portal.check_rule_connection();

-- Recheck readiness on later evaluations, not only when activating: a route, binding
-- or attestation may be withdrawn between ticks. Unknown does not rearm the episode.
CREATE OR REPLACE FUNCTION portal.rule_tick(only_sources text[] DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r portal.notification_rule;o portal.rule_observation;ep portal.rule_episode;val boolean;
BEGIN
 FOR r IN SELECT * FROM portal.notification_rule WHERE config->>'state'='active' AND (only_sources IS NULL OR config->>'source'=ANY(only_sources)) ORDER BY id FOR UPDATE LOOP
  IF portal.source_gap(r.site_id,r.config->>'source') IS NOT NULL THEN CONTINUE;END IF;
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
