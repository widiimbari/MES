-- The attribute catalogue is global. Only project its field count to sites explicitly
-- approved to observe it. No implicit site ownership and no automatic grants/bindings.
CREATE TABLE portal.wo_attribute_scope (
 site_id smallint PRIMARY KEY REFERENCES mes.sites,
 singleton boolean NOT NULL DEFAULT true REFERENCES planning.work_order_attribute_catalog(singleton) CHECK(singleton),
 evidence_ref text NOT NULL CHECK (length(btrim(evidence_ref)) BETWEEN 1 AND 250),
 valid_until timestamptz NOT NULL,
 authorized_by name NOT NULL DEFAULT session_user
);
INSERT INTO mes.permissions(code,description) VALUES('notification.wo_attribute.read','Observe count of WO attribute definitions at an explicitly bound site');
CREATE VIEW portal.wo_attribute_counts AS
 SELECT s.site_id,jsonb_array_length(c.fields) AS field_count FROM portal.wo_attribute_scope s
 JOIN planning.work_order_attribute_catalog c USING(singleton) WHERE s.valid_until>now();

-- Keep the public view's OID and composite type used by 0058's inbox/recipient functions.
-- Clone only its installed, trusted migration definition (no user SQL or rule expression).
DO $$ BEGIN EXECUTE 'CREATE VIEW portal.rule_observation_pre0060 AS '||pg_get_viewdef('portal.rule_observation'::regclass);END $$;
CREATE OR REPLACE VIEW portal.rule_observation AS
 SELECT * FROM portal.rule_observation_pre0060
 UNION ALL SELECT 'wo_attribute.field_count',site_id,'wo-attribute-catalog',to_jsonb(field_count),NULL::uuid,NULL::uuid,'notification.wo_attribute.read',NULL::timestamptz FROM portal.wo_attribute_counts;

CREATE FUNCTION portal.guard_attribute_rule() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NOT EXISTS(SELECT FROM portal.wo_attribute_counts c WHERE c.site_id=NEW.site_id) THEN RAISE EXCEPTION 'SOURCE_SCOPE_REQUIRED';END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_attribute_rule BEFORE INSERT OR UPDATE OF config,site_id ON portal.notification_rule FOR EACH ROW
 WHEN(NEW.config->>'source'='wo_attribute.field_count' AND NEW.config->>'state'='active') EXECUTE FUNCTION portal.guard_attribute_rule();
CREATE TRIGGER attribute_count_edge AFTER INSERT OR UPDATE OF fields ON planning.work_order_attribute_catalog
 FOR EACH STATEMENT EXECUTE FUNCTION portal.rule_change('wo_attribute.field_count');
