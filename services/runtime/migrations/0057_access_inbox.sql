-- No automatic grants/backfill from demo names, global roles, or ambiguous stations.
CREATE SCHEMA portal;
CREATE TABLE portal.account (
 user_id uuid PRIMARY KEY REFERENCES mes.users, site_id smallint NOT NULL REFERENCES mes.sites,
 enabled boolean NOT NULL DEFAULT true, managed_local boolean NOT NULL DEFAULT false, manager_id uuid REFERENCES mes.users, delegate_id uuid REFERENCES mes.users,
 valid_from timestamptz, valid_until timestamptz,
 CHECK(manager_id<>user_id AND delegate_id<>user_id),
 CHECK((delegate_id IS NULL AND valid_from IS NULL AND valid_until IS NULL) OR
       (delegate_id IS NOT NULL AND valid_from IS NOT NULL AND valid_until IS NOT NULL AND valid_until>valid_from))
);
CREATE TABLE portal.site_policy(site_id smallint PRIMARY KEY REFERENCES mes.sites,version int NOT NULL DEFAULT 0,
 manager boolean NOT NULL DEFAULT true,pic_id uuid REFERENCES mes.users);
CREATE TABLE portal.order_site(order_id uuid PRIMARY KEY REFERENCES planning.production_orders, site_id smallint NOT NULL REFERENCES mes.sites);
INSERT INTO mes.permissions(code,description) VALUES ('replacement.read','Read scoped replacement'),('replacement.request','Request replacement'),
 ('replacement.decide','Decide assigned replacement'),('access.manage','Manage site accounts'),('routing.manage','Manage site inbox rules'),('access.audit','Read site audit');
INSERT INTO mes.roles(code,name) VALUES ('portal.viewer','Replacement reader'),('portal.requester','Replacement requester'),('portal.decider','Replacement decision maker');
INSERT INTO mes.role_permissions SELECT r.id,p.id FROM mes.roles r CROSS JOIN mes.permissions p WHERE
 (r.code IN ('portal.viewer','portal.requester','portal.decider') AND p.code='replacement.read') OR
 (r.code='portal.requester' AND p.code IN ('replacement.request','planning.create')) OR
 (r.code='portal.decider' AND p.code IN ('replacement.decide','planning.release'));

CREATE VIEW portal.site_permissions AS SELECT DISTINCT a.user_id,a.site_id,p.code
 FROM portal.account a JOIN mes.users u ON u.id=a.user_id AND u.active
 JOIN mes.user_role_scopes g ON g.user_id=a.user_id AND g.site_id=a.site_id AND g.line_id IS NULL AND g.station_id IS NULL AND g.revoked_at IS NULL
 JOIN mes.role_permissions rp ON rp.role_id=g.role_id JOIN mes.permissions p ON p.id=rp.permission_id WHERE a.enabled;
CREATE FUNCTION portal.has_perm(who uuid,site smallint,perm text) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT FROM portal.site_permissions WHERE user_id=who AND site_id=site AND code=perm)
$$;
CREATE FUNCTION portal.actor(login text) RETURNS uuid LANGUAGE sql STABLE AS $$SELECT id FROM mes.users WHERE login_name=login AND active$$;
CREATE FUNCTION portal.wo_perm(who uuid,wo uuid,perm text) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT FROM portal.order_site s WHERE s.order_id=wo AND portal.has_perm(who,s.site_id,'replacement.read')
 AND portal.has_perm(who,s.site_id,perm) AND (perm='replacement.read' OR EXISTS(
 SELECT FROM mes.portal_permissions p WHERE p.user_id=who AND p.code=CASE perm WHEN 'replacement.request' THEN 'planning.create' WHEN 'replacement.decide' THEN 'planning.release' END
 UNION ALL SELECT FROM portal.site_permissions p WHERE p.user_id=who AND p.site_id=s.site_id AND p.code=CASE perm WHEN 'replacement.request' THEN 'planning.create' WHEN 'replacement.decide' THEN 'planning.release' END)))
$$;
CREATE FUNCTION portal.decision_targets(r planning.meter_replacements) RETURNS TABLE(user_id uuid,reason text) LANGUAGE sql STABLE AS $$
 WITH principals AS (SELECT v.* FROM portal.order_site os LEFT JOIN portal.site_policy sp USING(site_id)
 JOIN portal.account requester ON requester.user_id=r.requested_by AND requester.site_id=os.site_id
 CROSS JOIN LATERAL (VALUES(CASE WHEN coalesce(sp.manager,true) THEN requester.manager_id END,'manager'),(sp.pic_id,'pic')) v(uid,why)
 WHERE os.order_id=r.order_id), resolved AS (
 SELECT CASE WHEN principal.user_id<>r.requested_by AND portal.wo_perm(principal.user_id,r.order_id,'replacement.decide') THEN principal.user_id
             WHEN principal.delegate_id<>r.requested_by AND now()>=principal.valid_from AND now()<principal.valid_until
               AND portal.wo_perm(principal.delegate_id,r.order_id,'replacement.decide') THEN principal.delegate_id END AS uid,
 CASE WHEN principal.user_id<>r.requested_by AND portal.wo_perm(principal.user_id,r.order_id,'replacement.decide') THEN why ELSE 'delegate' END AS why
 FROM principals JOIN portal.account principal ON principal.user_id=principals.uid JOIN portal.order_site os ON os.order_id=r.order_id AND os.site_id=principal.site_id)
 SELECT uid,min(why) FROM resolved WHERE uid IS NOT NULL GROUP BY uid
$$;
CREATE TABLE portal.events(id uuid PRIMARY KEY DEFAULT uuidv7(),request_id uuid NOT NULL REFERENCES planning.meter_replacements,
 event text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),initial_targets jsonb NOT NULL, UNIQUE(request_id,event));
CREATE TABLE portal.read_marks(event_id uuid REFERENCES portal.events,user_id uuid REFERENCES mes.users,read_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(event_id,user_id));
CREATE FUNCTION portal.on_replacement() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE recipients jsonb;
BEGIN
 IF NEW.status='Pending' THEN SELECT jsonb_object_agg(user_id,reason) INTO recipients FROM portal.decision_targets(NEW);
 ELSE SELECT jsonb_object_agg(uid,why) INTO recipients FROM (SELECT v.uid,min(v.why) why FROM portal.order_site os LEFT JOIN portal.site_policy sp USING(site_id)
 CROSS JOIN LATERAL (VALUES(NEW.requested_by,'requester'),(sp.pic_id,'pic')) v(uid,why)
 WHERE os.order_id=NEW.order_id AND portal.wo_perm(v.uid,NEW.order_id,'replacement.read') GROUP BY v.uid) recipients_; END IF;
 INSERT INTO portal.events(request_id,event,initial_targets) VALUES(NEW.id,'replacement.'||CASE NEW.status WHEN 'Pending' THEN 'requested' ELSE lower(NEW.status) END,coalesce(recipients,'{}'));
 RETURN NEW;
END $$;
CREATE TRIGGER replacement_event AFTER INSERT OR UPDATE OF status ON planning.meter_replacements FOR EACH ROW EXECUTE FUNCTION portal.on_replacement();
CREATE VIEW portal.deliveries AS
 SELECT e.id,e.event,e.created_at,r.id request_id,r.order_id,s.site_id,t.user_id,t.reason,'action'::text kind
 FROM portal.events e JOIN planning.meter_replacements r ON r.id=e.request_id JOIN portal.order_site s ON s.order_id=r.order_id
 CROSS JOIN LATERAL portal.decision_targets(r) t WHERE e.event='replacement.requested' AND r.status='Pending'
 UNION ALL
 SELECT e.id,e.event,e.created_at,r.id,r.order_id,s.site_id,t.key::uuid,t.value,'information'
 FROM portal.events e JOIN planning.meter_replacements r ON r.id=e.request_id JOIN portal.order_site s ON s.order_id=r.order_id
 LEFT JOIN portal.site_policy sp USING(site_id) CROSS JOIN LATERAL jsonb_each_text(e.initial_targets) t
 WHERE e.event IN ('replacement.approved','replacement.rejected') AND (t.key::uuid=r.requested_by OR t.key::uuid=sp.pic_id)
 AND portal.wo_perm(t.key::uuid,r.order_id,'replacement.read');
CREATE VIEW portal.inbox AS SELECT d.*,m.read_at FROM portal.deliveries d LEFT JOIN portal.read_marks m ON m.user_id=d.user_id AND m.event_id=d.id;
CREATE FUNCTION portal.visible(who uuid,r planning.meter_replacements) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT portal.wo_perm(who,r.order_id,'replacement.read') AND (r.requested_by=who OR r.decided_by=who OR (r.status='Pending' AND EXISTS(SELECT FROM portal.decision_targets(r) WHERE user_id=who)) OR EXISTS(
 SELECT FROM portal.deliveries d WHERE d.request_id=r.id AND d.user_id=who))
$$;
CREATE FUNCTION portal.can_decide(who uuid,r planning.meter_replacements) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT r.status='Pending' AND EXISTS(SELECT FROM portal.decision_targets(r) t WHERE t.user_id=who)
$$;
CREATE VIEW portal.account_directory AS SELECT a.*,u.active,u.login_name,u.display_name,
 coalesce((SELECT substr(r.code,8) FROM mes.user_role_scopes g JOIN mes.roles r ON r.id=g.role_id WHERE g.user_id=a.user_id AND g.site_id=a.site_id AND g.revoked_at IS NULL AND g.line_id IS NULL AND g.station_id IS NULL AND r.code IN ('portal.viewer','portal.requester','portal.decider') LIMIT 1),'none') AS role,
 ARRAY(SELECT code FROM portal.site_permissions p WHERE p.user_id=a.user_id AND p.site_id=a.site_id ORDER BY code) permissions,
 ARRAY(SELECT r.code FROM mes.portal_role_grants g JOIN mes.roles r ON r.id=g.role_id WHERE g.user_id=a.user_id ORDER BY r.code) legacy_global_roles,
 coalesce((SELECT jsonb_agg(jsonb_build_object('role',r.code,'site_id',g.site_id,'line_id',g.line_id,'station_id',g.station_id) ORDER BY g.id) FROM mes.user_role_scopes g JOIN mes.roles r ON r.id=g.role_id WHERE g.user_id=a.user_id AND g.site_id=a.site_id AND g.revoked_at IS NULL),'[]') scoped_roles
 FROM portal.account a JOIN mes.users u ON u.id=a.user_id;
CREATE TABLE portal.config_audit(id uuid PRIMARY KEY DEFAULT uuidv7(),site_id smallint NOT NULL REFERENCES mes.sites, actor_id uuid NOT NULL REFERENCES mes.users,
 created_at timestamptz NOT NULL DEFAULT now(),action text NOT NULL,reason text NOT NULL,before_value jsonb,after_value jsonb);
CREATE TRIGGER config_audit_immutable BEFORE UPDATE OR DELETE ON portal.config_audit FOR EACH ROW EXECUTE FUNCTION mes.immutable_row();
CREATE FUNCTION portal.configure(p jsonb,actor uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE site smallint:=(p->>'site_id')::smallint; pol portal.site_policy; uid uuid:=(p->>'user_id')::uuid; mgr uuid:=(p->>'manager_id')::uuid;
 sub uuid:=(p->>'delegate_id')::uuid; principal uuid:=(p->>'pic_id')::uuid; prev jsonb; next_ jsonb; role_ text:=p->>'role';
BEGIN
 IF NOT portal.has_perm(actor,site,CASE p->>'action' WHEN 'account' THEN 'access.manage' WHEN 'rule' THEN 'routing.manage' END) THEN RAISE EXCEPTION 'ACCESS_DENIED'; END IF;
 IF coalesce(length(btrim(p->>'reason')),0) NOT BETWEEN 1 AND 1000 OR jsonb_typeof(p->'version') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'INVALID_ACCESS_SETTINGS'; END IF;
 INSERT INTO portal.site_policy(site_id) VALUES(site) ON CONFLICT DO NOTHING;
 SELECT * INTO STRICT pol FROM portal.site_policy WHERE site_id=site FOR UPDATE;
 IF pol.version IS DISTINCT FROM (p->>'version')::int THEN RAISE EXCEPTION 'RECORD_CHANGED'; END IF;
 IF p->>'action'='rule' THEN
   IF jsonb_typeof(p->'manager') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'INVALID_ACCESS_SETTINGS'; END IF;
   IF principal IS NOT NULL AND NOT EXISTS(SELECT FROM portal.account WHERE user_id=principal AND site_id=site) THEN RAISE EXCEPTION 'ACCESS_DENIED'; END IF;
   prev:=to_jsonb(pol); UPDATE portal.site_policy SET manager=(p->>'manager')::bool,pic_id=principal WHERE site_id=site;
 ELSE
   IF role_ IS NULL OR role_ NOT IN ('none','viewer','requester','decider') OR jsonb_typeof(p->'enabled') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'INVALID_ACCESS_SETTINGS'; END IF;
   IF uid IS NULL THEN
     IF coalesce(length(btrim(p->>'login_name')),0) NOT BETWEEN 1 AND 100 OR coalesce(length(btrim(p->>'display_name')),0) NOT BETWEEN 1 AND 160 THEN RAISE EXCEPTION 'INVALID_ACCESS_SETTINGS'; END IF;
     INSERT INTO mes.users(login_name,display_name) VALUES(btrim(p->>'login_name'),btrim(p->>'display_name')) RETURNING id INTO uid;
     INSERT INTO portal.account(user_id,site_id,managed_local) VALUES(uid,site,true);
   ELSE
     IF uid=actor OR NOT EXISTS(SELECT FROM portal.account WHERE user_id=uid AND site_id=site) OR EXISTS(SELECT FROM mes.user_role_scopes g JOIN mes.role_permissions rp ON rp.role_id=g.role_id JOIN mes.permissions ip ON ip.id=rp.permission_id
          WHERE g.user_id=uid AND g.revoked_at IS NULL AND ip.code IN ('access.manage','access.audit','routing.manage')) THEN RAISE EXCEPTION 'ACCESS_DENIED'; END IF;
     SELECT to_jsonb(d) INTO prev FROM portal.account_directory d WHERE d.user_id=uid;
   END IF;
   IF p ? 'active' THEN
     IF jsonb_typeof(p->'active')<>'boolean' THEN RAISE EXCEPTION 'INVALID_ACCESS_SETTINGS'; END IF;
     IF NOT EXISTS (SELECT FROM portal.account WHERE user_id=uid AND managed_local) OR EXISTS(SELECT FROM mes.portal_role_grants WHERE user_id=uid) OR EXISTS(SELECT FROM mes.user_role_scopes WHERE user_id=uid AND site_id<>site AND revoked_at IS NULL) THEN RAISE EXCEPTION 'ACCESS_DENIED'; END IF;
     UPDATE mes.users SET active=(p->>'active')::boolean WHERE id=uid;
   END IF;
   IF (mgr IS NOT NULL AND NOT EXISTS(SELECT FROM portal.account WHERE user_id=mgr AND site_id=site)) OR (sub IS NOT NULL AND NOT EXISTS(SELECT FROM portal.account WHERE user_id=sub AND site_id=site)) THEN RAISE EXCEPTION 'ACCESS_DENIED'; END IF;
   IF EXISTS (WITH RECURSIVE chain(id) AS (SELECT sub UNION SELECT a.delegate_id FROM portal.account a JOIN chain c ON c.id=a.user_id WHERE c.id IS NOT NULL) SELECT FROM chain WHERE id=uid)
      OR EXISTS (WITH RECURSIVE chain(id) AS (SELECT mgr UNION SELECT a.manager_id FROM portal.account a JOIN chain c ON c.id=a.user_id WHERE c.id IS NOT NULL) SELECT FROM chain WHERE id=uid) THEN RAISE EXCEPTION 'ACCESS_RELATION_CYCLE'; END IF;
   UPDATE portal.account SET enabled=(p->>'enabled')::boolean,manager_id=mgr,delegate_id=sub,valid_from=(p->>'valid_from')::timestamptz,valid_until=(p->>'valid_until')::timestamptz WHERE user_id=uid;
   UPDATE mes.user_role_scopes SET revoked_at=now() WHERE user_id=uid AND site_id=site AND line_id IS NULL AND station_id IS NULL AND revoked_at IS NULL AND role_id IN(SELECT id FROM mes.roles WHERE code IN ('portal.viewer','portal.requester','portal.decider'));
   IF role_<>'none' THEN INSERT INTO mes.user_role_scopes(user_id,site_id,role_id) SELECT uid,site,id FROM mes.roles WHERE code='portal.'||role_; END IF;
   SELECT to_jsonb(d) INTO next_ FROM portal.account_directory d WHERE d.user_id=uid;
 END IF;
 UPDATE portal.site_policy SET version=version+1 WHERE site_id=site RETURNING * INTO pol;
 INSERT INTO portal.config_audit(site_id,actor_id,action,reason,before_value,after_value) VALUES(site,actor,p->>'action',btrim(p->>'reason'),prev,coalesce(next_,to_jsonb(pol)));
 RETURN jsonb_build_object('site_id',site,'version',pol.version);
END $$;
