-- HX.BASE_CODEMX / CODEID 2100. PCBNUM is a separate Oracle column; PCB stays text.
CREATE TABLE engineering.product_categories (
    code text PRIMARY KEY CHECK (code ~ '^2100[0-9]{2}$'),
    name text NOT NULL,
    active boolean NOT NULL DEFAULT true
);
INSERT INTO engineering.product_categories(code,name) VALUES
    ('210001','SinglePhase(Oversea)'),
    ('210002','ThreePhase(Oversea)'),
    ('210003','Terminal'),
    ('210004','SinglePhase(Domestic)'),
    ('210005','ThreePhase(Domestic)'),
    ('210006','OtherParts'),
    ('210007','SinglePhase(Module)'),
    ('210008','ThreePhase(Module)'),
    ('210009','DC Charging station');

-- The original name remains the fallback for untouched revisions and their work orders.
CREATE FUNCTION engineering.product_model_fields(spec jsonb, original_name text) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
    SELECT jsonb_build_object(
        'name',coalesce(spec #>> '{_product_master,name}',original_name),
        'english_name',spec #>> '{_product_master,english_name}',
        'category_code',spec #>> '{_product_master,category_code}',
        'pcb',spec #>> '{_product_master,pcb}')
$$;

-- Keep the existing entry and its grants: older binaries editing a draft must preserve its master fields.
CREATE OR REPLACE FUNCTION engineering.add_meter(p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE model_id_ integer; revision_id integer; old engineering.model_revisions%ROWTYPE; spec jsonb;
    creating boolean := p->>'base' IS NULL;
    master jsonb := '{}'; original_name text;
    catalog engineering.product_families%ROWTYPE; f jsonb; v jsonb; k text; prior_spec jsonb; list_values jsonb; normalized text; extras jsonb:=coalesce(p->'extra','{}');
BEGIN
    SELECT * INTO STRICT catalog FROM engineering.product_families WHERE code=coalesce(p->>'family','ELECTRICITY_METER') FOR SHARE;
    IF p->>'master_version' IS NOT NULL AND (p->>'master_version')::int<>catalog.version THEN RAISE EXCEPTION 'PRODUCT_MASTER_CHANGED'; END IF;
    IF jsonb_typeof(extras)<>'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(extras) e WHERE NOT EXISTS(
      SELECT 1 FROM jsonb_array_elements(catalog.fields) entry WHERE entry->>'key'=e AND NOT coalesce((entry->>'core')::boolean,false)))
      THEN RAISE EXCEPTION 'INVALID_PRODUCT_VALUE'; END IF;
    spec:=jsonb_strip_nulls(coalesce(nullif(p->'ratings','null'::jsonb),'{}') || extras ||
      jsonb_build_object('phases',p->'phases','serial_family',p->>'profile','note',p->>'specification'));
    IF jsonb_typeof(p->'code') IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'INVALID_PRODUCT_VALUE'; END IF;
    IF creating THEN
        IF p->>'code' !~ '^[A-Za-z0-9_.-]{1,50}$' THEN RAISE EXCEPTION 'INVALID_PRODUCT_VALUE'; END IF;
    ELSE
        SELECT r.* INTO STRICT old FROM engineering.model_revisions r JOIN engineering.product_models m ON m.id=r.model_id
         WHERE r.id=(p->>'base')::int AND m.code=p->>'code' AND m.family=catalog.code FOR UPDATE OF m,r;
        prior_spec:=old.specification;
        SELECT name INTO STRICT original_name FROM engineering.product_models WHERE id=old.model_id;
        master:=coalesce(prior_spec->'_product_master',jsonb_build_object('name',original_name));
    END IF;

    IF creating OR p ? 'model' THEN
        IF jsonb_typeof(p->'model') IS DISTINCT FROM 'string' OR engineering.choice_key(p->>'model')=''
          OR length(p->>'model')>500 THEN RAISE EXCEPTION 'INVALID_PRODUCT_VALUE'; END IF;
        master:=master || jsonb_build_object('name',p->'model');
    END IF;
    IF creating OR p ? 'english_name' THEN
        IF jsonb_typeof(p->'english_name') IS DISTINCT FROM 'string' OR length(p->>'english_name')>500
          OR (engineering.choice_key(p->>'english_name')='' AND (creating OR p->>'english_name'<>''))
          THEN RAISE EXCEPTION 'INVALID_PRODUCT_VALUE'; END IF;
        master:=master || jsonb_build_object('english_name',nullif(p->>'english_name',''));
    END IF;
    IF creating OR p ? 'pcb' THEN
        IF jsonb_typeof(p->'pcb') IS DISTINCT FROM 'string' OR engineering.choice_key(p->>'pcb')=''
          OR length(p->>'pcb')>200 THEN RAISE EXCEPTION 'INVALID_PRODUCT_VALUE'; END IF;
        master:=master || jsonb_build_object('pcb',p->'pcb');
    END IF;
    IF creating OR p ? 'category_code' THEN
        IF jsonb_typeof(p->'category_code') IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'INVALID_PRODUCT_VALUE'; END IF;
        PERFORM 1 FROM engineering.product_categories WHERE code=p->>'category_code'
            AND (active OR master->>'category_code'=code);
        IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_PRODUCT_VALUE'; END IF;
        master:=master || jsonb_build_object('category_code',p->'category_code');
    END IF;
    FOR f IN SELECT * FROM jsonb_array_elements(catalog.fields) LOOP
        k:=f->>'key'; v:=spec->k;
        IF catalog.code='ELECTRICITY_METER' AND
          ((k IN ('sgc','krn') AND spec->>'serial_family'<>'STS')
           OR (k='voltage_ln_v' AND spec->>'wiring'='3P3W') OR (k='voltage_ll_v' AND spec->>'wiring'='1P2W')) THEN CONTINUE; END IF;
        IF v IS NULL OR v='null'::jsonb OR (jsonb_typeof(v)='string' AND
           (v#>>'{}'='' OR (NOT f ? 'choice_list_id' AND f->>'kind'<>'choice' AND btrim(v#>>'{}')=''))) THEN
            IF f->>'required'='true' THEN RAISE EXCEPTION 'INVALID_PRODUCT_VALUE'; END IF;
        ELSIF f ? 'choice_list_id' OR f->>'kind'='choice' THEN
            IF f ? 'choice_list_id' THEN
                SELECT items INTO STRICT list_values FROM engineering.choice_lists
                    WHERE id=f->>'choice_list_id' AND NOT archived FOR SHARE;
            ELSE
                list_values:=f->'options';
            END IF;
            IF k='phases' AND f->>'core'='true' AND jsonb_typeof(v)='number' THEN
                IF NOT (list_values ? (v#>>'{}')) AND v IS DISTINCT FROM prior_spec->k
                    THEN RAISE EXCEPTION 'INVALID_PRODUCT_VALUE'; END IF;
            ELSE
                IF jsonb_typeof(v)<>'string' THEN RAISE EXCEPTION 'INVALID_PRODUCT_VALUE'; END IF;
                normalized:=engineering.choice_key(v#>>'{}');
                IF normalized='' THEN
                    -- An unchanged optional value can outlive its former catalog rules.
                    -- Compare the same field on the locked source revision, never the client snapshot.
                    IF f->>'required'='false' AND v = prior_spec->k THEN CONTINUE; END IF;
                    RAISE EXCEPTION 'INVALID_PRODUCT_VALUE';
                END IF;
                IF jsonb_typeof(prior_spec->k)='string' AND engineering.choice_key(prior_spec->>k)=normalized THEN
                    -- Retain the exact source spelling, including a withdrawn choice.
                    spec:=jsonb_set(spec,ARRAY[k],prior_spec->k);
                ELSIF EXISTS (SELECT FROM jsonb_array_elements_text(list_values) option
                              WHERE engineering.choice_key(option)=normalized) THEN
                    -- All active legacy spellings resolve to one key on new assignment.
                    spec:=jsonb_set(spec,ARRAY[k],to_jsonb(normalized));
                ELSE
                    RAISE EXCEPTION 'INVALID_PRODUCT_VALUE';
                END IF;
            END IF;
        ELSIF f->>'kind' IN ('number','count') THEN
            IF jsonb_typeof(v)<>'number' THEN RAISE EXCEPTION 'INVALID_PRODUCT_VALUE'; END IF;
            IF f->>'kind'='count' AND ((v::text)::numeric<0 OR trunc((v::text)::numeric)<>(v::text)::numeric) THEN RAISE EXCEPTION 'INVALID_PRODUCT_VALUE'; END IF;
        ELSIF jsonb_typeof(v)<>'string' OR length(v#>>'{}')>250 THEN RAISE EXCEPTION 'INVALID_PRODUCT_VALUE'; END IF;
    END LOOP;
    spec:=spec || jsonb_build_object('_product_master',master,'product_family',catalog.code,'master_version',catalog.version,'field_definitions',catalog.fields);
    IF p->>'base' IS NULL THEN
        INSERT INTO engineering.product_models(code,name,family) VALUES (p->>'code',master->>'name',catalog.code) RETURNING id INTO model_id_;
        INSERT INTO engineering.model_revisions(model_id,revision,specification) VALUES (model_id_,1,spec) RETURNING id INTO revision_id;
    ELSE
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

-- The new binary requires this entry so that a pre-0027 database cannot discard its fields.
CREATE FUNCTION engineering.save_product_model(p jsonb) RETURNS jsonb LANGUAGE sql AS $$
    SELECT engineering.add_meter(p)
$$;
