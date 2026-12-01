-- Portal commands affect shared manufacturing data. Global grants are explicit and
-- are independent of roles scoped to one station, line or site.
CREATE TABLE mes.portal_role_grants (
    user_id uuid NOT NULL REFERENCES mes.users,
    role_id smallint NOT NULL REFERENCES mes.roles,
    PRIMARY KEY (user_id, role_id)
);
CREATE VIEW mes.portal_permissions AS
    SELECT DISTINCT u.id AS user_id,u.login_name,p.code
    FROM mes.users u JOIN mes.portal_role_grants g ON g.user_id=u.id
    JOIN mes.role_permissions rp ON rp.role_id=g.role_id
    JOIN mes.permissions p ON p.id=rp.permission_id WHERE u.active;

INSERT INTO mes.permissions(code,description)
SELECT domain||'.'||action,domain||' / '||action
FROM unnest(ARRAY['engineering','planning','warehouse','production']) domain
CROSS JOIN unnest(ARRAY['create','edit','delete','release']) action
ON CONFLICT (code) DO NOTHING;

-- Provision only the named local demo persona in a restored demo fixture.
DO $$ DECLARE pilot uuid; demo_role smallint;
BEGIN
    IF to_regnamespace('demo_logistics') IS NULL THEN RETURN; END IF;
    SELECT id INTO pilot FROM mes.users WHERE login_name='demo-ppic' AND active;
    IF pilot IS NULL THEN RETURN; END IF;
    INSERT INTO mes.roles(code,name) VALUES ('MES_LOCAL_DEMO','Local demo coordinator') RETURNING id INTO demo_role;
    INSERT INTO mes.role_permissions SELECT demo_role,id FROM mes.permissions
        WHERE code ~ '^(engineering|planning|warehouse|production)\.(create|edit|delete|release)$';
    INSERT INTO mes.portal_role_grants VALUES(pilot,demo_role);
END $$;

CREATE SEQUENCE mes.portal_code_seq AS bigint;
ALTER TABLE engineering.product_families ADD COLUMN archived boolean NOT NULL DEFAULT false,
    ADD COLUMN retired_fields jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE engineering.process_definitions ADD COLUMN active boolean NOT NULL DEFAULT true;
ALTER TABLE warehouse.materials ADD COLUMN active boolean NOT NULL DEFAULT true;
ALTER TABLE planning.material_requests ADD COLUMN cancelled_at timestamptz,
    ADD CHECK(cancelled_at IS NULL OR approved_at IS NULL);

CREATE FUNCTION mes.next_portal_code(kind text, family_code text DEFAULT NULL) RETURNS text LANGUAGE plpgsql AS $$
DECLARE candidate text; used boolean;
BEGIN
    LOOP
        candidate:=kind||'_'||nextval('mes.portal_code_seq')::text;
        CASE kind
          WHEN 'FAM' THEN SELECT EXISTS(SELECT FROM engineering.product_families WHERE code=candidate) INTO used;
          WHEN 'attr' THEN SELECT retired_fields ? candidate OR EXISTS(SELECT FROM jsonb_array_elements(fields) f WHERE f->>'key'=candidate)
                INTO STRICT used FROM engineering.product_families WHERE code=family_code;
          WHEN 'MDL' THEN SELECT EXISTS(SELECT FROM engineering.product_models WHERE code=candidate) INTO used;
          WHEN 'RTE' THEN SELECT EXISTS(SELECT FROM engineering.route_versions WHERE code=candidate) INTO used;
          WHEN 'WO' THEN SELECT EXISTS(SELECT FROM planning.production_orders WHERE order_no=candidate) INTO used;
          WHEN 'MR' THEN SELECT EXISTS(SELECT FROM planning.material_requests WHERE request_no=candidate) INTO used;
          ELSE RAISE EXCEPTION 'INVALID_PORTAL_CODE';
        END CASE;
        IF NOT used THEN RETURN candidate; END IF;
    END LOOP;
END $$;

CREATE FUNCTION engineering.save_family(p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE f engineering.product_families%ROWTYPE; k text; old_field jsonb; result jsonb;
BEGIN
    IF p->>'action'='create' THEN
        IF nullif(btrim(p->>'code'),'') IS NULL THEN p:=p||jsonb_build_object('code',mes.next_portal_code('FAM')); END IF;
        RETURN engineering.configure_product_family(p);
    END IF;
    SELECT * INTO STRICT f FROM engineering.product_families WHERE code=p->>'code' AND NOT archived FOR UPDATE;
    IF f.version IS DISTINCT FROM (p->>'version')::integer THEN RAISE EXCEPTION 'PRODUCT_MASTER_CHANGED'; END IF;
    IF p->>'action'='archive' THEN
        IF f.code IN ('ELECTRICITY_METER','DCU') OR EXISTS(SELECT FROM engineering.product_models WHERE family=f.code)
            THEN RAISE EXCEPTION 'RECORD_IN_USE'; END IF;
        UPDATE engineering.product_families SET archived=true,version=version+1 WHERE code=f.code;
    ELSIF p->>'action'='remove_field' THEN
        k:=p->>'key';
        SELECT x INTO STRICT old_field FROM jsonb_array_elements(f.fields) x WHERE x->>'key'=k;
        IF old_field->>'core'='true' THEN RAISE EXCEPTION 'RECORD_IN_USE'; END IF;
        UPDATE engineering.product_families SET retired_fields=retired_fields||jsonb_build_object(k,old_field),
            fields=(SELECT coalesce(jsonb_agg(x ORDER BY ord),'[]') FROM jsonb_array_elements(f.fields) WITH ORDINALITY AS a(x,ord) WHERE x->>'key'<>k),
            version=version+1 WHERE code=f.code;
    ELSE
        IF p->>'action'='field' THEN
            k:=p#>>'{field,key}';
            IF nullif(btrim(k),'') IS NULL THEN
                k:=mes.next_portal_code('attr',f.code); p:=jsonb_set(p,'{field,key}',to_jsonb(k));
            END IF;
            IF f.retired_fields ? k THEN RAISE EXCEPTION 'RECORD_IN_USE'; END IF;
        END IF;
        result:=engineering.configure_product_family(p);
        RETURN result||jsonb_strip_nulls(jsonb_build_object('key',k));
    END IF;
    RETURN jsonb_build_object('code',f.code,'version',f.version+1);
END $$;

-- Keep archived configuration unavailable to stale forms and commands.
CREATE FUNCTION engineering.active_model_family() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM 1 FROM engineering.product_families WHERE code=NEW.family AND NOT archived FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'RECORD_IN_USE'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER model_family_active BEFORE INSERT OR UPDATE OF family ON engineering.product_models
    FOR EACH ROW EXECUTE FUNCTION engineering.active_model_family();

CREATE FUNCTION engineering.active_model_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM 1 FROM engineering.product_models WHERE id=NEW.model_id AND active FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'RECORD_IN_USE'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER model_revision_active BEFORE INSERT OR UPDATE ON engineering.model_revisions
    FOR EACH ROW EXECUTE FUNCTION engineering.active_model_revision();

CREATE FUNCTION engineering.active_configuration_reference() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_TABLE_NAME='route_steps' THEN
        PERFORM 1 FROM engineering.process_definitions WHERE id=NEW.process_id AND active FOR SHARE;
    ELSIF TG_TABLE_NAME='bom_lines' THEN
        PERFORM 1 FROM warehouse.materials WHERE code=NEW.material AND active FOR SHARE;
    ELSE
        PERFORM 1 FROM mes.stations WHERE id=NEW.station_id AND active FOR SHARE;
    END IF;
    IF NOT FOUND THEN RAISE EXCEPTION 'RECORD_IN_USE'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER route_step_active BEFORE INSERT OR UPDATE OF process_id ON engineering.route_steps FOR EACH ROW EXECUTE FUNCTION engineering.active_configuration_reference();
CREATE TRIGGER bom_material_active BEFORE INSERT OR UPDATE OF material ON engineering.bom_lines FOR EACH ROW EXECUTE FUNCTION engineering.active_configuration_reference();
CREATE TRIGGER binding_station_active BEFORE INSERT OR UPDATE OF station_id ON engineering.step_station_bindings FOR EACH ROW EXECUTE FUNCTION engineering.active_configuration_reference();

CREATE FUNCTION mes.record_action(p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE source text:=p->>'source'; key_ text:=p->>'id'; action_ text:=p->>'action';
    remove_ boolean:=action_='delete'; val text:=btrim(p->>'value'); token text; before_ jsonb; model_ int;
BEGIN
    IF action_ IS NULL OR action_ NOT IN ('edit','delete') THEN RAISE EXCEPTION 'INVALID_RECORD_ACTION'; END IF;
    IF NOT remove_ AND (val IS NULL OR length(val) NOT BETWEEN 1 AND 120) THEN RAISE EXCEPTION 'INVALID_RECORD_ACTION'; END IF;
    CASE source
      WHEN 'models' THEN
        SELECT r.xmin::text,jsonb_build_object('code',m.code,'revision',r.revision),m.id INTO STRICT token,before_,model_
        FROM engineering.model_revisions r JOIN engineering.product_models m ON m.id=r.model_id
        WHERE r.id=key_::int AND m.active FOR UPDATE OF m,r;
        IF NOT remove_ OR EXISTS(SELECT FROM engineering.model_revisions WHERE model_id=model_ AND (id<>key_::int OR status<>'Draft'))
            OR EXISTS(SELECT FROM engineering.route_versions WHERE model_revision_id=key_::int) THEN RAISE EXCEPTION 'RECORD_IN_USE'; END IF;
        UPDATE engineering.product_models SET active=false WHERE id=model_;
      WHEN 'materials' THEN
        SELECT xmin::text,to_jsonb(m) INTO STRICT token,before_ FROM warehouse.materials m WHERE code=key_ AND active FOR UPDATE;
        IF remove_ AND (EXISTS(SELECT FROM engineering.bom_lines WHERE material=key_) OR EXISTS(SELECT FROM warehouse.stock_lots WHERE material=key_))
            THEN RAISE EXCEPTION 'RECORD_IN_USE'; END IF;
        UPDATE warehouse.materials SET active=NOT remove_,name=coalesce(nullif(val,''),name) WHERE code=key_;
      WHEN 'processes' THEN
        SELECT xmin::text,to_jsonb(m) INTO STRICT token,before_ FROM engineering.process_definitions m WHERE id=key_::int AND active FOR UPDATE;
        IF remove_ AND EXISTS(SELECT FROM engineering.route_steps WHERE process_id=key_::int) THEN RAISE EXCEPTION 'RECORD_IN_USE'; END IF;
        UPDATE engineering.process_definitions SET active=NOT remove_,name=coalesce(nullif(val,''),name) WHERE id=key_::int;
      WHEN 'stations' THEN
        SELECT xmin::text,to_jsonb(m) INTO STRICT token,before_ FROM mes.stations m WHERE id=key_::int AND active FOR UPDATE;
        IF remove_ AND (EXISTS(SELECT FROM engineering.step_station_bindings WHERE station_id=key_::int AND active)
            OR EXISTS(SELECT FROM mes.equipment WHERE station_id=key_::int AND active)
            OR EXISTS(SELECT FROM mes.station_agents WHERE station_id=key_::int AND active))
            THEN RAISE EXCEPTION 'RECORD_IN_USE'; END IF;
        UPDATE mes.stations SET active=NOT remove_,name=coalesce(nullif(val,''),name) WHERE id=key_::int;
      WHEN 'orders' THEN
        SELECT xmin::text,jsonb_build_object('code',order_no,'date',expected_date,'status',status) INTO STRICT token,before_
        FROM planning.production_orders WHERE id=key_::uuid FOR UPDATE;
        IF before_->>'status'<>'Draft' OR remove_ AND (EXISTS(SELECT FROM planning.material_requests WHERE order_id=key_::uuid AND cancelled_at IS NULL)
            OR EXISTS(SELECT FROM production.process_runs WHERE order_id=key_::uuid)) THEN RAISE EXCEPTION 'RECORD_IN_USE'; END IF;
        IF remove_ THEN UPDATE planning.production_orders SET status='Cancelled' WHERE id=key_::uuid;
        ELSE UPDATE planning.production_orders SET expected_date=val::date WHERE id=key_::uuid; END IF;
      WHEN 'requests' THEN
        SELECT xmin::text,jsonb_build_object('code',request_no,'date',production_date,'approved',approved_at,'cancelled',cancelled_at)
        INTO STRICT token,before_ FROM planning.material_requests WHERE id=key_::uuid FOR UPDATE;
        IF before_->>'approved' IS NOT NULL OR before_->>'cancelled' IS NOT NULL THEN RAISE EXCEPTION 'RECORD_IN_USE'; END IF;
        IF remove_ THEN UPDATE planning.material_requests SET cancelled_at=now() WHERE id=key_::uuid;
        ELSE UPDATE planning.material_requests SET production_date=val::date WHERE id=key_::uuid; END IF;
      ELSE RAISE EXCEPTION 'INVALID_RECORD_ACTION';
    END CASE;
    IF token IS DISTINCT FROM p->>'version' THEN RAISE EXCEPTION 'RECORD_CHANGED'; END IF;
    RETURN jsonb_build_object('source',source,'id',key_,'action',action_,'previous',before_);
END $$;

CREATE FUNCTION engineering.active_route_model() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM 1 FROM engineering.model_revisions r JOIN engineering.product_models m ON m.id=r.model_id
        WHERE r.id=NEW.model_revision_id AND m.active FOR SHARE OF m;
    IF NOT FOUND THEN RAISE EXCEPTION 'RECORD_IN_USE'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER active_route_model BEFORE INSERT ON engineering.route_versions FOR EACH ROW EXECUTE FUNCTION engineering.active_route_model();

CREATE OR REPLACE FUNCTION planning.request_material(p jsonb,p_actor uuid) RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE wo planning.production_orders%ROWTYPE; mr uuid; n integer := (p->>'target_qty')::integer;
BEGIN
    SELECT * INTO STRICT wo FROM planning.production_orders WHERE id=(p->>'order_id')::uuid FOR UPDATE;
    IF wo.status NOT IN ('Draft','Released','InProduction') THEN RAISE EXCEPTION 'WORK_ORDER_CLOSED'; END IF;
    IF n IS NULL OR n<=0 OR length(btrim(p->>'request_no')) NOT BETWEEN 1 AND 64 THEN RAISE EXCEPTION 'INVALID_MATERIAL_REQUEST'; END IF;
    IF n+(SELECT coalesce(sum(target_qty),0) FROM planning.material_requests WHERE order_id=wo.id AND cancelled_at IS NULL)>wo.planned_qty
       THEN RAISE EXCEPTION 'DAILY_TARGET_EXCEEDS_WO'; END IF;
    INSERT INTO planning.material_requests(request_no,order_id,production_date,target_qty,created_by)
    VALUES(btrim(p->>'request_no'),wo.id,(p->>'production_date')::date,n,p_actor) RETURNING id INTO mr;
    INSERT INTO planning.material_request_lines(request_id,material,requested)
    SELECT mr,b.material,ceil(n*b.per_meter*(1+b.scrap_pct/100)*10000)/10000
    FROM engineering.bom_lines b WHERE model_revision_id=wo.model_revision_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'WORK_ORDER_BOM_REQUIRED'; END IF;
    RETURN jsonb_build_object('id',mr,'order_id',wo.id,'request_no',btrim(p->>'request_no'),'status','Requested');
END $$;

CREATE OR REPLACE FUNCTION warehouse.approve_material_request(mr uuid,p_actor uuid) RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
    UPDATE planning.material_requests SET approved_by=p_actor,approved_at=now() WHERE id=mr AND approved_by IS NULL AND cancelled_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'REQUEST_NOT_PENDING'; END IF;
    RETURN jsonb_build_object('id',mr,'status','Approved');
END $$;

-- Quantities keyed by lot. An issue may span several lots of one material.
