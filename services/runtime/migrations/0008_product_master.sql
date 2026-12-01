CREATE TABLE engineering.product_families (
    code text PRIMARY KEY, name text NOT NULL, version integer NOT NULL DEFAULT 1,
    fields jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(fields)='array')
);
INSERT INTO engineering.product_families(code,name,fields) VALUES
('ELECTRICITY_METER','kWh Meter','[
  {"key":"phases","label":"Jumlah fase","kind":"choice","options":["1","3"],"required":true,"core":true,"fixed_required":true,"allowed":["1","3"]},
  {"key":"serial_family","label":"Profil serial","kind":"choice","options":["STS","NON_STS"],"required":true,"core":true,"fixed_required":true,"allowed":["STS","NON_STS"]},
  {"key":"standard","label":"Acuan standar dan edisi","kind":"text","required":true,"core":true,"fixed_required":true},
  {"key":"pln_code","label":"Kode PLN","kind":"text","core":true},
  {"key":"extra_code_prefix","label":"Prefiks tambahan ekspor Jimatek","kind":"text","core":true},
  {"key":"brand","label":"Merek dagang","kind":"text","core":true},
  {"key":"factory","label":"Nama dan kota pabrik","kind":"text","core":true},
  {"key":"certificate","label":"Referensi sertifikat / Jimatek","kind":"text","core":true},
  {"key":"wiring","label":"Pengawatan","kind":"choice","fixed_required":true,"required":true,"options":["1P2W","3P3W","3P4W"],"core":true,"allowed":["1P2W","3P3W","3P4W"]},
  {"key":"connection","label":"Jenis sambungan","kind":"choice","fixed_required":true,"required":true,"options":["DIRECT","TRANSFORMER"],"core":true,"allowed":["DIRECT","TRANSFORMER"]},
  {"key":"voltage_ln_v","label":"Tegangan pengenal L–N","kind":"number","unit":"V","required":true,"core":true,"fixed_required":true},
  {"key":"voltage_ll_v","label":"Tegangan pengenal L–L","kind":"number","unit":"V","required":true,"core":true,"fixed_required":true},
  {"key":"voltage_range","label":"Rentang tegangan pelat nama","kind":"text","core":true},
  {"key":"base_current_a","label":"Arus dasar / nominal","kind":"number","unit":"A","required":true,"core":true,"fixed_required":true},
  {"key":"max_current_a","label":"Arus maksimum","kind":"number","unit":"A","required":true,"core":true,"fixed_required":true},
  {"key":"starting_current_a","label":"Arus mula","kind":"number","unit":"A","core":true},
  {"key":"frequency_hz","label":"Frekuensi pengenal","kind":"number","unit":"Hz","required":true,"core":true,"fixed_required":true},
  {"key":"active_class","label":"Kelas ketelitian aktif","kind":"text","required":true,"core":true,"fixed_required":true},
  {"key":"pulse_per_kwh","label":"Konstanta energi aktif","kind":"number","unit":"imp/kWh","required":true,"core":true,"fixed_required":true},
  {"key":"reactive_class","label":"Kelas ketelitian reaktif","kind":"text","core":true},
  {"key":"pulse_per_kvarh","label":"Konstanta energi reaktif","kind":"number","unit":"imp/kvarh","core":true},
  {"key":"sensors","label":"Jumlah sensor","kind":"count","core":true},
  {"key":"sensor_type","label":"Jenis sensor arus","kind":"text","core":true},
  {"key":"relays","label":"Jumlah relai","kind":"count","core":true},
  {"key":"installation","label":"Lokasi pemasangan","kind":"choice","options":["OUTDOOR","INDOOR"],"core":true,"allowed":["OUTDOOR","INDOOR"]},
  {"key":"ip_rating","label":"Derajat proteksi IP","kind":"text","core":true},
  {"key":"insulation","label":"Kelas proteksi insulasi","kind":"text","core":true},
  {"key":"voltage_circuit_w","label":"Daya aktif sirkit tegangan maks.","kind":"number","unit":"W","core":true},
  {"key":"voltage_circuit_va","label":"Daya semu sirkit tegangan maks.","kind":"number","unit":"VA","core":true},
  {"key":"current_circuit_va","label":"Daya semu sirkit arus maks.","kind":"number","unit":"VA","core":true},
  {"key":"sgc","label":"Supply Group Code (SGC)","kind":"text","core":true},
  {"key":"krn","label":"Versi KRN","kind":"text","core":true}
]'::jsonb),
('DCU','DCU','[
  {"key":"brand","label":"Merek dagang","kind":"text"},
  {"key":"pln_code","label":"Kode PLN","kind":"text"},
  {"key":"power_supply","label":"Catu daya","kind":"text"},
  {"key":"meter_interface","label":"Antarmuka ke meter","kind":"choice","options":["RS-485","PLC","RF"]},
  {"key":"uplink","label":"Koneksi ke server","kind":"choice","options":["Ethernet","Cellular"]},
  {"key":"protocol","label":"Protokol komunikasi","kind":"text"},
  {"key":"capacity","label":"Kapasitas meter","kind":"count"},
  {"key":"firmware","label":"Versi firmware","kind":"text"}
]'::jsonb);
-- Keep any family imported before the catalog existed.
INSERT INTO engineering.product_families(code,name)
SELECT DISTINCT family,family FROM engineering.product_models ON CONFLICT DO NOTHING;
ALTER TABLE engineering.product_models ADD CONSTRAINT product_model_family_ref
    FOREIGN KEY(family) REFERENCES engineering.product_families(code);

CREATE FUNCTION engineering.configure_product_family(p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE catalog engineering.product_families%ROWTYPE; field jsonb:=p->'field'; prior jsonb; choices jsonb;
BEGIN
    IF coalesce(p->>'code','') !~ '^[A-Z][A-Z0-9_]{0,39}$' THEN RAISE EXCEPTION 'INVALID_PRODUCT_FIELD'; END IF;
    IF p->>'action'='create' THEN
        IF length(btrim(coalesce(p->>'name',''))) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'INVALID_PRODUCT_FIELD'; END IF;
        INSERT INTO engineering.product_families(code,name) VALUES(p->>'code',btrim(p->>'name'));
        RETURN jsonb_build_object('code',p->>'code','version',1);
    END IF;
    SELECT * INTO STRICT catalog FROM engineering.product_families WHERE code=p->>'code' FOR UPDATE;
    IF catalog.version IS DISTINCT FROM (p->>'version')::integer THEN RAISE EXCEPTION 'PRODUCT_MASTER_CHANGED'; END IF;
    IF p->>'action'='rename' AND length(btrim(coalesce(p->>'name',''))) BETWEEN 1 AND 100 THEN
        UPDATE engineering.product_families SET name=btrim(p->>'name'),version=version+1 WHERE code=catalog.code;
    ELSIF p->>'action'='field' THEN
        IF coalesce(field->>'key','') !~ '^[a-z][a-z0-9_]{0,47}$'
          OR field->>'key' IN ('product_family','field_definitions','master_version','note','nominal_voltage_v','reference_current_a','constructor','prototype')
          OR length(btrim(coalesce(field->>'label',''))) NOT BETWEEN 1 AND 100
          OR coalesce(field->>'kind','') NOT IN ('choice','text','number','count')
          OR length(coalesce(field->>'unit',''))>30 OR jsonb_typeof(field->'required') IS DISTINCT FROM 'boolean'
          THEN RAISE EXCEPTION 'INVALID_PRODUCT_FIELD'; END IF;
        SELECT x INTO prior FROM jsonb_array_elements(catalog.fields) x WHERE x->>'key'=field->>'key';
        IF prior IS NOT NULL AND (field->>'kind'<>prior->>'kind' OR
          (prior->>'core'='true' AND (coalesce(field->>'unit','')<>coalesce(prior->>'unit','')
            OR (prior->>'fixed_required'='true' AND field->>'required'<>'true'))))
          THEN RAISE EXCEPTION 'INVALID_PRODUCT_FIELD'; END IF;
        IF prior IS NULL AND (jsonb_array_length(catalog.fields)>=100 OR field->>'key' IN ('phases','serial_family'))
          THEN RAISE EXCEPTION 'INVALID_PRODUCT_FIELD'; END IF;
        choices:=field->'options';
        IF field->>'kind'='choice' THEN
            IF jsonb_typeof(choices) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'INVALID_PRODUCT_FIELD'; END IF;
            IF jsonb_array_length(choices) NOT BETWEEN 1 AND 100 OR EXISTS(
              SELECT 1 FROM jsonb_array_elements(choices) v WHERE jsonb_typeof(v)<>'string'
                OR length(btrim(v#>>'{}')) NOT BETWEEN 1 AND 100 OR v#>>'{}'<>btrim(v#>>'{}'))
              OR (SELECT count(DISTINCT v) FROM jsonb_array_elements(choices) v)<>jsonb_array_length(choices)
              OR (prior ? 'allowed' AND NOT choices <@ (prior->'allowed')) THEN RAISE EXCEPTION 'INVALID_PRODUCT_FIELD'; END IF;
        ELSE choices:=NULL; END IF;
        field:=jsonb_strip_nulls(jsonb_build_object('key',field->>'key','label',btrim(field->>'label'),'kind',field->>'kind',
          'unit',nullif(btrim(field->>'unit'),''),'required',field->'required','options',choices,
          'core',prior->'core','allowed',prior->'allowed','fixed_required',prior->'fixed_required'));
        UPDATE engineering.product_families SET fields=CASE WHEN prior IS NULL THEN fields||jsonb_build_array(field)
          ELSE (SELECT jsonb_agg(CASE WHEN x->>'key'=field->>'key' THEN field ELSE x END ORDER BY pos)
              FROM jsonb_array_elements(fields) WITH ORDINALITY a(x,pos)) END,version=version+1 WHERE code=catalog.code;
    ELSE RAISE EXCEPTION 'INVALID_PRODUCT_FIELD'; END IF;
    RETURN jsonb_build_object('code',catalog.code,'version',catalog.version+1);
END $$;

CREATE OR REPLACE FUNCTION engineering.add_meter(p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE model_id_ integer; revision_id integer; old engineering.model_revisions%ROWTYPE; spec jsonb;
    catalog engineering.product_families%ROWTYPE; f jsonb; v jsonb; k text; extras jsonb:=coalesce(p->'extra','{}');
BEGIN
    SELECT * INTO STRICT catalog FROM engineering.product_families WHERE code=coalesce(p->>'family','ELECTRICITY_METER') FOR SHARE;
    IF p->>'master_version' IS NOT NULL AND (p->>'master_version')::int<>catalog.version THEN RAISE EXCEPTION 'PRODUCT_MASTER_CHANGED'; END IF;
    IF jsonb_typeof(extras)<>'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(extras) e WHERE NOT EXISTS(
      SELECT 1 FROM jsonb_array_elements(catalog.fields) entry WHERE entry->>'key'=e AND NOT coalesce((entry->>'core')::boolean,false)))
      THEN RAISE EXCEPTION 'INVALID_PRODUCT_VALUE'; END IF;
    spec:=jsonb_strip_nulls(coalesce(nullif(p->'ratings','null'::jsonb),'{}') || extras ||
      jsonb_build_object('phases',p->'phases','serial_family',p->>'profile','note',p->>'specification'));
    FOR f IN SELECT * FROM jsonb_array_elements(catalog.fields) LOOP
        k:=f->>'key'; v:=spec->k;
        IF catalog.code='ELECTRICITY_METER' AND
          ((k IN ('sgc','krn') AND spec->>'serial_family'<>'STS')
           OR (k='voltage_ln_v' AND spec->>'wiring'='3P3W') OR (k='voltage_ll_v' AND spec->>'wiring'='1P2W')) THEN CONTINUE; END IF;
        IF v IS NULL OR v='null'::jsonb OR (jsonb_typeof(v)='string' AND btrim(v#>>'{}')='') THEN
            IF f->>'required'='true' THEN RAISE EXCEPTION 'INVALID_PRODUCT_VALUE'; END IF;
        ELSIF f->>'kind'='choice' THEN
            IF NOT (f->'options' ? (v#>>'{}')) OR (k<>'phases' AND jsonb_typeof(v)<>'string') THEN RAISE EXCEPTION 'INVALID_PRODUCT_VALUE'; END IF;
        ELSIF f->>'kind' IN ('number','count') THEN
            IF jsonb_typeof(v)<>'number' THEN RAISE EXCEPTION 'INVALID_PRODUCT_VALUE'; END IF;
            IF f->>'kind'='count' AND ((v::text)::numeric<0 OR trunc((v::text)::numeric)<>(v::text)::numeric) THEN RAISE EXCEPTION 'INVALID_PRODUCT_VALUE'; END IF;
        ELSIF jsonb_typeof(v)<>'string' OR length(v#>>'{}')>250 THEN RAISE EXCEPTION 'INVALID_PRODUCT_VALUE'; END IF;
    END LOOP;
    spec:=spec || jsonb_build_object('product_family',catalog.code,'master_version',catalog.version,'field_definitions',catalog.fields);
    IF p->>'base' IS NULL THEN
        INSERT INTO engineering.product_models(code,name,family) VALUES (btrim(p->>'code'),btrim(p->>'model'),catalog.code) RETURNING id INTO model_id_;
        INSERT INTO engineering.model_revisions(model_id,revision,specification) VALUES (model_id_,1,spec) RETURNING id INTO revision_id;
    ELSE
        SELECT r.* INTO STRICT old FROM engineering.model_revisions r JOIN engineering.product_models m ON m.id=r.model_id
         WHERE r.id=(p->>'base')::int AND m.code=p->>'code' AND m.name=p->>'model' AND m.family=catalog.code FOR UPDATE OF m,r;
        IF old.status='Retired' OR EXISTS(SELECT 1 FROM engineering.model_revisions WHERE model_id=old.model_id AND revision>old.revision)
        THEN RAISE EXCEPTION 'ROUTE_VERSION_CONFLICT'; END IF;
        IF old.status='Draft' THEN
            IF old.specification IS DISTINCT FROM p->'previous' THEN RAISE EXCEPTION 'ROUTE_VERSION_CONFLICT'; END IF;
            UPDATE engineering.model_revisions SET specification=spec WHERE id=old.id RETURNING id INTO revision_id;
        ELSE
            INSERT INTO engineering.model_revisions(model_id,revision,specification,expected_hardware,expected_firmware,program_check_code,expected_checksum,identifier_rules)
            VALUES(old.model_id,old.revision+1,spec,old.expected_hardware,old.expected_firmware,old.program_check_code,old.expected_checksum,old.identifier_rules)
            RETURNING id INTO revision_id;
            INSERT INTO engineering.bom_lines SELECT revision_id,material,per_meter,scrap_pct FROM engineering.bom_lines WHERE model_revision_id=old.id;
        END IF;
    END IF;
    RETURN jsonb_build_object('id',revision_id);
END $$;
