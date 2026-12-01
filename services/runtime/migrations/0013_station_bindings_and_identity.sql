-- The existing evidence for station/profile compatibility is their use together
-- in a released configuration. A draft cannot qualify its own proposed pairing.
CREATE VIEW engineering.station_profile_options AS
SELECT DISTINCT b.station_id, p.id, p.code, p.revision, p.operation_mode, p.execution_owner
FROM engineering.step_station_bindings b
JOIN engineering.route_steps s ON s.id=b.route_step_id AND s.enabled
JOIN engineering.route_versions r ON r.id=s.route_version_id AND r.status='Released'
JOIN engineering.station_operation_profiles p ON p.id=b.operation_profile_id AND p.status='Released'
JOIN mes.stations t ON t.id=b.station_id AND t.active
WHERE b.active;

ALTER FUNCTION engineering.edit_route(jsonb) RENAME TO edit_route_configuration;
CREATE FUNCTION engineering.edit_route(p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    r engineering.route_versions%ROWTYPE;
    step_id integer;
    station integer;
    profile integer;
BEGIN
    IF p->>'action' IS NULL OR p->>'action' NOT IN ('bind','unbind') THEN
        RETURN engineering.edit_route_configuration(p);
    END IF;
    SELECT * INTO STRICT r FROM engineering.route_versions WHERE id=(p->>'route')::integer FOR UPDATE;
    IF r.status <> 'Draft' OR r.edit_version IS DISTINCT FROM (p->>'version')::integer THEN
        RAISE EXCEPTION 'ROUTE_VERSION_CONFLICT';
    END IF;
    SELECT id INTO STRICT step_id FROM engineering.route_steps
        WHERE id=(p->>'step')::integer AND route_version_id=r.id AND enabled;
    station := (p->>'station')::integer;
    IF p->>'action'='bind' THEN
        profile := (p->>'profile')::integer;
        PERFORM 1 FROM mes.stations WHERE id=station AND active FOR SHARE;
        IF NOT FOUND THEN RAISE EXCEPTION 'STATION_NOT_ACTIVE'; END IF;
        PERFORM 1 FROM engineering.station_operation_profiles WHERE id=profile AND status='Released' FOR SHARE;
        IF NOT FOUND THEN RAISE EXCEPTION 'STEP_OPERATION_PROFILE_NOT_RELEASED'; END IF;
        IF NOT EXISTS (SELECT FROM engineering.station_profile_options o WHERE o.station_id=station AND o.id=profile) THEN
            RAISE EXCEPTION 'STATION_PROFILE_INCOMPATIBLE';
        END IF;
        INSERT INTO engineering.step_station_bindings AS b(route_step_id,station_id,operation_profile_id,active)
        VALUES(step_id,station,profile,true)
        ON CONFLICT (route_step_id,station_id) DO UPDATE SET operation_profile_id=excluded.operation_profile_id,active=true
            WHERE NOT b.active;
        IF NOT FOUND THEN RAISE EXCEPTION 'STATION_ALREADY_BOUND'; END IF;
    ELSE
        UPDATE engineering.step_station_bindings SET active=false
            WHERE route_step_id=step_id AND station_id=station AND active;
        IF NOT FOUND THEN RAISE EXCEPTION 'STATION_NOT_BOUND'; END IF;
    END IF;
    UPDATE engineering.route_versions SET edit_version=edit_version+1 WHERE id=r.id;
    RETURN jsonb_build_object('id',r.id);
END $$;

CREATE OR REPLACE FUNCTION engineering.live_route_detail(route_id int)
RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT to_jsonb(v)-'content_sha256' || jsonb_build_object('steps',coalesce((SELECT jsonb_agg(
    to_jsonb(s)||jsonb_build_object('process',p.code,'name',p.name,'recipe',engineering.recipe_detail(s.recipe_version_id),
    'stations',coalesce((SELECT jsonb_agg(to_jsonb(b)||jsonb_build_object('code',t.code,'profile_code',op.code,
        'binding_active',b.active,'active',b.active AND t.active AND op.status='Released') ORDER BY b.station_id)
       FROM engineering.step_station_bindings b JOIN mes.stations t ON t.id=b.station_id
       JOIN engineering.station_operation_profiles op ON op.id=b.operation_profile_id
       WHERE b.route_step_id=s.id),'[]')) ORDER BY s.position)
    FROM engineering.route_steps s JOIN engineering.process_definitions p ON p.id=s.process_id WHERE s.route_version_id=v.id AND s.enabled),'[]'))
 FROM engineering.route_versions v WHERE v.id=route_id
$$;

-- Each series owns one barcode interval. Serial numbers always come from
-- reserve_serials on the existing shared namespace, including across revisions.
ALTER TABLE engineering.identity_series ADD COLUMN first_base numeric(30,0)
    CHECK (first_base >= 0 AND first_base <= next_base);
CREATE FUNCTION engineering.provision_identity_series(p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    model integer := (p->>'model_revision_id')::integer;
    model_serial_family text;
    prefix text := p->>'barcode_prefix';
    width integer := (p->>'digits')::integer;
    first_ text := p->>'first_base';
    last_ text := p->>'last_base';
    lower_ text;
    upper_ text;
BEGIN
    IF jsonb_typeof(p->'code') IS DISTINCT FROM 'string' OR coalesce(length(btrim(p->>'code')),0) NOT BETWEEN 1 AND 80
       OR btrim(p->>'code') <> p->>'code' OR jsonb_typeof(p->'barcode_prefix') IS DISTINCT FROM 'string'
       OR length(prefix)>100 OR prefix<>btrim(prefix) OR width IS NULL OR width NOT BETWEEN 1 AND 30
       OR jsonb_typeof(p->'first_base') IS DISTINCT FROM 'string' OR jsonb_typeof(p->'last_base') IS DISTINCT FROM 'string'
       OR first_ !~ '^[0-9]{1,30}$' OR last_ !~ '^[0-9]{1,30}$'
    THEN RAISE EXCEPTION 'INVALID_IDENTITY_SERIES'; END IF;
    IF length(first_)>width OR length(last_)>width OR first_::numeric>last_::numeric THEN
        RAISE EXCEPTION 'INVALID_IDENTITY_SERIES';
    END IF;
    SELECT r.specification->>'serial_family' INTO STRICT model_serial_family FROM engineering.model_revisions r
      JOIN engineering.product_models m ON m.id=r.model_id AND m.active
      WHERE r.id=model AND r.status='Released' FOR SHARE OF r,m;
    -- Take the series lock before any counter lock, as create_work_order does.
    LOCK TABLE engineering.identity_series IN EXCLUSIVE MODE;
    PERFORM 1 FROM production.serial_counters c JOIN engineering.serial_profiles sp ON sp.id=c.profile_id
      WHERE c.namespace=p->>'serial_namespace' AND sp.status='Released' AND sp.verification='Verified'
        AND sp.family=model_serial_family AND c.next_base<=c.last_base FOR SHARE OF c,sp;
    IF NOT FOUND THEN RAISE EXCEPTION 'IDENTITY_NAMESPACE_UNAVAILABLE'; END IF;
    lower_:=prefix||lpad(first_,width,'0');
    upper_:=prefix||lpad(last_,width,'0');
    -- Historical rows only retain the current counter. Protect their entire
    -- original prefix up to last_base, including numbers already issued.
    IF EXISTS (SELECT FROM engineering.identity_series s
      WHERE length(s.barcode_prefix)+s.digits=length(lower_)
        AND lower_ COLLATE "C" <= (s.barcode_prefix||lpad(s.last_base::text,s.digits,'0')) COLLATE "C"
        AND upper_ COLLATE "C" >= (s.barcode_prefix||lpad(coalesce(s.first_base,0)::text,s.digits,'0')) COLLATE "C"
        AND (starts_with(s.barcode_prefix,prefix) OR starts_with(prefix,s.barcode_prefix)))
    THEN RAISE EXCEPTION 'IDENTITY_BARCODE_RANGE_CONFLICT'; END IF;
    INSERT INTO engineering.identity_series(code,model_revision_id,serial_namespace,barcode_prefix,digits,next_base,last_base,first_base)
    VALUES(p->>'code',model,p->>'serial_namespace',prefix,width,first_::numeric,last_::numeric,first_::numeric);
    RETURN jsonb_build_object('code',p->>'code','model_revision_id',model);
END $$;
