-- One permission for general WO reads. Existing *scoped* 0057 readers keep their existing
-- general WO visibility; new Planning readers do not receive any replacement permission.
INSERT INTO mes.permissions(code,description) VALUES ('planning.read','Read general work orders at an assigned site');
INSERT INTO mes.roles(code,name) VALUES ('portal.planning_reader','Planning WO reader');
INSERT INTO mes.role_permissions(role_id,permission_id)
 SELECT r.id,p.id FROM mes.roles r CROSS JOIN mes.permissions p WHERE p.code='planning.read' AND
 (r.code='portal.planning_reader' OR EXISTS (SELECT FROM mes.role_permissions g JOIN mes.permissions old ON old.id=g.permission_id WHERE g.role_id=r.id AND old.code='replacement.read'));
CREATE FUNCTION portal.planning_wo_read(who uuid,wo uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT FROM portal.order_site s WHERE s.order_id=wo AND portal.has_perm(who,s.site_id,'planning.read'))
$$;
CREATE FUNCTION portal.planning_scope_ready() RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT NOT EXISTS(SELECT FROM planning.production_orders o WHERE NOT EXISTS(SELECT FROM portal.order_site m WHERE m.order_id=o.id))
$$;

CREATE TABLE portal.wo_mapping_evidence(
 order_id uuid PRIMARY KEY REFERENCES portal.order_site,site_id smallint NOT NULL REFERENCES mes.sites,
 reference text NOT NULL CHECK(length(btrim(reference)) BETWEEN 1 AND 250),
 recorded_by name NOT NULL DEFAULT session_user, recorded_at timestamptz NOT NULL DEFAULT now());
CREATE TRIGGER mapping_evidence_immutable BEFORE UPDATE OR DELETE ON portal.wo_mapping_evidence FOR EACH ROW EXECUTE FUNCTION mes.immutable_row();

-- Migration owner only. No HTTP surface or inferred site. In particular, never take a
-- site from the current assignee, the only existing site, the WO code or a test station.
CREATE FUNCTION portal.apply_wo_manifest(doc jsonb) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 LOCK TABLE planning.production_orders IN SHARE MODE;
 LOCK TABLE portal.order_site IN SHARE ROW EXCLUSIVE MODE;
 IF EXISTS(SELECT FROM jsonb_to_recordset(doc) x(order_id uuid,site_code text,reference text)
    LEFT JOIN planning.production_orders o ON o.id=x.order_id LEFT JOIN mes.sites s ON s.code=x.site_code
    LEFT JOIN portal.order_site m ON m.order_id=x.order_id WHERE o.id IS NULL OR s.id IS NULL OR coalesce(length(btrim(x.reference)),0) NOT BETWEEN 1 AND 250 OR (m.site_id IS NOT NULL AND m.site_id<>s.id))
 OR EXISTS(SELECT FROM jsonb_to_recordset(doc) x(order_id uuid) GROUP BY x.order_id HAVING count(*)<>1)
 THEN RAISE EXCEPTION 'INVALID_WO_SITE_MANIFEST'; END IF;
 WITH asserted AS (SELECT x.order_id,s.id AS site_id,x.reference FROM jsonb_to_recordset(doc) x(order_id uuid,site_code text,reference text) JOIN mes.sites s ON s.code=x.site_code),
 added AS (INSERT INTO portal.order_site SELECT order_id,site_id FROM asserted ON CONFLICT(order_id) DO NOTHING RETURNING order_id,site_id)
 INSERT INTO portal.wo_mapping_evidence(order_id,site_id,reference) SELECT order_id,site_id,reference FROM added JOIN asserted USING(order_id,site_id);
 IF EXISTS (SELECT FROM planning.production_orders o WHERE NOT EXISTS(SELECT FROM portal.order_site m WHERE m.order_id=o.id)) THEN RAISE EXCEPTION 'WO_SITE_REMEDIATION_REQUIRED'; END IF;
END $$;
REVOKE ALL ON FUNCTION portal.apply_wo_manifest(jsonb) FROM PUBLIC;
SELECT portal.apply_wo_manifest(coalesce(nullif(current_setting('mes.wo_site_manifest',true),''),'[]')::jsonb);
