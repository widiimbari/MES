CREATE TABLE engineering.choice_lists (
    id text PRIMARY KEY CHECK (id ~ '^[A-Z][A-Z0-9_]{0,39}$'),
    name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
    items jsonb NOT NULL CHECK (jsonb_typeof(items)='array'),
    version integer NOT NULL DEFAULT 1,
    archived boolean NOT NULL DEFAULT false
);

CREATE FUNCTION engineering.valid_choice_item(v jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
    SELECT coalesce(jsonb_typeof(v)='string' AND length(v#>>'{}') BETWEEN 1 AND 100
        AND (v#>>'{}') ~ '[^[:space:]]',false)
$$;

CREATE FUNCTION engineering.edit_choice_list(p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    op text:=p->>'action';
    list_id text:=p->>'id';
    list_name text:=btrim(p->>'name');
    vals jsonb:=p->'items';
    item jsonb:=p->'value';
    current_list engineering.choice_lists%ROWTYPE;
BEGIN
    IF op IN ('create','rename') AND (jsonb_typeof(p->'name') IS DISTINCT FROM 'string'
        OR length(list_name) NOT BETWEEN 1 AND 100) THEN RAISE EXCEPTION 'INVALID_CHOICE_LIST'; END IF;
    IF op='create' THEN
        IF list_id IS NULL OR list_id='' THEN
            list_id:='LIST_'||upper(replace(gen_random_uuid()::text,'-',''));
        END IF;
        IF list_id !~ '^[A-Z][A-Z0-9_]{0,39}$' OR jsonb_typeof(vals) IS DISTINCT FROM 'array'
            THEN RAISE EXCEPTION 'INVALID_CHOICE_LIST'; END IF;
        IF EXISTS(SELECT FROM jsonb_array_elements(vals) v WHERE NOT engineering.valid_choice_item(v))
            THEN RAISE EXCEPTION 'INVALID_CHOICE_LIST'; END IF;
        IF EXISTS(SELECT FROM jsonb_array_elements(vals) v GROUP BY v HAVING count(*)>1)
            THEN RAISE EXCEPTION 'DUPLICATE_CHOICE_ITEM'; END IF;
        INSERT INTO engineering.choice_lists(id,name,items) VALUES(list_id,list_name,vals);
    ELSE
        SELECT * INTO current_list FROM engineering.choice_lists WHERE id=list_id AND NOT archived FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'CHOICE_LIST_NOT_FOUND'; END IF;
        IF jsonb_typeof(p->'version') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'INVALID_CHOICE_LIST'; END IF;
        IF p->'version' <> to_jsonb(current_list.version) THEN RAISE EXCEPTION 'PRODUCT_MASTER_CHANGED'; END IF;
        CASE op
        WHEN 'add_item','remove_item' THEN
            IF NOT engineering.valid_choice_item(item) THEN RAISE EXCEPTION 'INVALID_CHOICE_LIST'; END IF;
            IF op='add_item' THEN
                IF current_list.items ? (item#>>'{}') THEN RAISE EXCEPTION 'DUPLICATE_CHOICE_ITEM'; END IF;
                vals:=current_list.items||jsonb_build_array(item);
            ELSE
                IF NOT current_list.items ? (item#>>'{}') THEN RAISE EXCEPTION 'INVALID_CHOICE_LIST'; END IF;
                vals:=current_list.items-(item#>>'{}');
            END IF;
            UPDATE engineering.choice_lists SET items=vals,version=version+1 WHERE id=list_id;
        WHEN 'rename' THEN
            UPDATE engineering.choice_lists SET name=list_name,version=version+1 WHERE id=list_id;
        WHEN 'archive' THEN
            IF EXISTS(SELECT FROM engineering.product_families f, jsonb_array_elements(f.fields) field
                WHERE NOT f.archived AND field->>'choice_list_id'=list_id)
                THEN RAISE EXCEPTION 'CHOICE_LIST_IN_USE'; END IF;
            UPDATE engineering.choice_lists SET archived=true,version=version+1 WHERE id=list_id;
        ELSE RAISE EXCEPTION 'INVALID_CHOICE_LIST';
        END CASE;
    END IF;
    RETURN jsonb_build_object('id',list_id);
END $$;


CREATE OR REPLACE FUNCTION engineering.configure_product_family(p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE catalog engineering.product_families%ROWTYPE; field jsonb:=p->'field'; prior jsonb; choices jsonb; source_id text;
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
        -- Older clients omit the reference. Explicit null switches back to inline/input.
        source_id:=CASE WHEN field ? 'choice_list_id' THEN field->>'choice_list_id' ELSE prior->>'choice_list_id' END;
        IF source_id IS NOT NULL THEN
            IF field->>'kind' NOT IN ('text','choice') OR prior ? 'allowed' THEN RAISE EXCEPTION 'INVALID_PRODUCT_FIELD'; END IF;
            PERFORM 1 FROM engineering.choice_lists WHERE id=source_id AND NOT archived FOR SHARE;
            IF NOT FOUND THEN RAISE EXCEPTION 'CHOICE_LIST_NOT_FOUND'; END IF;
            choices:=NULL;
        ELSIF field->>'kind'='choice' THEN
            IF jsonb_typeof(choices) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'INVALID_PRODUCT_FIELD'; END IF;
            IF jsonb_array_length(choices) NOT BETWEEN 1 AND 100 OR EXISTS(
              SELECT 1 FROM jsonb_array_elements(choices) v WHERE jsonb_typeof(v)<>'string'
                OR length(btrim(v#>>'{}')) NOT BETWEEN 1 AND 100 OR v#>>'{}'<>btrim(v#>>'{}'))
              OR (SELECT count(DISTINCT v) FROM jsonb_array_elements(choices) v)<>jsonb_array_length(choices)
              OR (prior ? 'allowed' AND NOT choices <@ (prior->'allowed')) THEN RAISE EXCEPTION 'INVALID_PRODUCT_FIELD'; END IF;
        ELSE choices:=NULL; END IF;
        field:=jsonb_strip_nulls(jsonb_build_object('key',field->>'key','label',btrim(field->>'label'),'kind',field->>'kind',
          'unit',nullif(btrim(field->>'unit'),''),'required',field->'required','options',choices,'choice_list_id',source_id,
          'core',prior->'core','allowed',prior->'allowed','fixed_required',prior->'fixed_required'));
        UPDATE engineering.product_families SET fields=CASE WHEN prior IS NULL THEN fields||jsonb_build_array(field)
          ELSE (SELECT jsonb_agg(CASE WHEN x->>'key'=field->>'key' THEN field ELSE x END ORDER BY pos)
              FROM jsonb_array_elements(fields) WITH ORDINALITY a(x,pos)) END,version=version+1 WHERE code=catalog.code;
    ELSE RAISE EXCEPTION 'INVALID_PRODUCT_FIELD'; END IF;
    RETURN jsonb_build_object('code',catalog.code,'version',catalog.version+1);
END $$;

CREATE OR REPLACE FUNCTION engineering.add_meter(p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE model_id_ integer; revision_id integer; old engineering.model_revisions%ROWTYPE; spec jsonb;
    catalog engineering.product_families%ROWTYPE; f jsonb; v jsonb; k text; prior_spec jsonb; list_values jsonb; extras jsonb:=coalesce(p->'extra','{}');
BEGIN
    SELECT * INTO STRICT catalog FROM engineering.product_families WHERE code=coalesce(p->>'family','ELECTRICITY_METER') FOR SHARE;
    IF p->>'master_version' IS NOT NULL AND (p->>'master_version')::int<>catalog.version THEN RAISE EXCEPTION 'PRODUCT_MASTER_CHANGED'; END IF;
    IF jsonb_typeof(extras)<>'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(extras) e WHERE NOT EXISTS(
      SELECT 1 FROM jsonb_array_elements(catalog.fields) entry WHERE entry->>'key'=e AND NOT coalesce((entry->>'core')::boolean,false)))
      THEN RAISE EXCEPTION 'INVALID_PRODUCT_VALUE'; END IF;
    spec:=jsonb_strip_nulls(coalesce(nullif(p->'ratings','null'::jsonb),'{}') || extras ||
      jsonb_build_object('phases',p->'phases','serial_family',p->>'profile','note',p->>'specification'));
    IF p->>'base' IS NOT NULL THEN
        SELECT specification INTO prior_spec FROM engineering.model_revisions WHERE id=(p->>'base')::int;
    END IF;
    FOR f IN SELECT * FROM jsonb_array_elements(catalog.fields) LOOP
        k:=f->>'key'; v:=spec->k;
        IF catalog.code='ELECTRICITY_METER' AND
          ((k IN ('sgc','krn') AND spec->>'serial_family'<>'STS')
           OR (k='voltage_ln_v' AND spec->>'wiring'='3P3W') OR (k='voltage_ll_v' AND spec->>'wiring'='1P2W')) THEN CONTINUE; END IF;
        IF v IS NULL OR v='null'::jsonb OR (jsonb_typeof(v)='string' AND
           (v#>>'{}'='' OR (NOT f ? 'choice_list_id' AND btrim(v#>>'{}')=''))) THEN
            IF f->>'required'='true' THEN RAISE EXCEPTION 'INVALID_PRODUCT_VALUE'; END IF;
        ELSIF f->>'choice_list_id' IS NOT NULL THEN
            SELECT items INTO STRICT list_values FROM engineering.choice_lists WHERE id=f->>'choice_list_id' AND NOT archived FOR SHARE;
            -- A removed value can survive an edit of its own revision, but cannot be newly assigned.
            IF jsonb_typeof(v)<>'string' OR (NOT list_values ? (v#>>'{}') AND v IS DISTINCT FROM prior_spec->k)
                THEN RAISE EXCEPTION 'INVALID_PRODUCT_VALUE'; END IF;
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
