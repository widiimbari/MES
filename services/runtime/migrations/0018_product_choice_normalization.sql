-- Use the same edge whitespace as JavaScript String.trim(), independent of DB locale.
-- Existing list items, inline options and historical model snapshots stay byte-for-byte intact.
CREATE FUNCTION engineering.choice_key(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT AS $$
    SELECT btrim(value, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
$$;

CREATE OR REPLACE FUNCTION engineering.edit_choice_list(p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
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
        IF EXISTS (SELECT FROM jsonb_array_elements(vals) v WHERE jsonb_typeof(v)<>'string')
            THEN RAISE EXCEPTION 'INVALID_CHOICE_LIST'; END IF;
        SELECT coalesce(jsonb_agg(engineering.choice_key(v) ORDER BY pos),'[]'::jsonb) INTO vals
            FROM jsonb_array_elements_text(vals) WITH ORDINALITY AS a(v,pos);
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
            IF jsonb_typeof(item) IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'INVALID_CHOICE_LIST'; END IF;
            IF op='add_item' THEN
                item:=to_jsonb(engineering.choice_key(item#>>'{}'));
                IF NOT engineering.valid_choice_item(item) THEN RAISE EXCEPTION 'INVALID_CHOICE_LIST'; END IF;
                IF EXISTS (SELECT FROM jsonb_array_elements_text(current_list.items) v
                    WHERE engineering.choice_key(v)=item#>>'{}') THEN RAISE EXCEPTION 'DUPLICATE_CHOICE_ITEM'; END IF;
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
        END IF;
        IF field->>'kind'='choice' THEN
            -- Old clients send [] when linking; keep the saved fallback while linked.
            IF source_id IS NOT NULL AND (choices IS NULL OR choices='[]'::jsonb) THEN
                choices:=coalesce(prior->'options','[]'::jsonb);
            ELSIF choices IS NULL AND prior ? 'choice_list_id' THEN
                choices:=prior->'options';
            END IF;
            IF jsonb_typeof(choices) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'INVALID_PRODUCT_FIELD'; END IF;
            IF jsonb_array_length(choices)>100 OR (source_id IS NULL AND choices='[]'::jsonb) OR EXISTS (
                SELECT FROM jsonb_array_elements(choices) v WHERE jsonb_typeof(v)<>'string'
                    OR length(engineering.choice_key(v#>>'{}')) NOT BETWEEN 1 AND 100)
            THEN RAISE EXCEPTION 'INVALID_PRODUCT_FIELD'; END IF;
            -- A previously stored variant can be kept or removed by its exact value.
            -- Only new options are normalized; two legacy variants may coexist.
            IF EXISTS (
                SELECT FROM jsonb_array_elements_text(choices) v GROUP BY engineering.choice_key(v)
                HAVING count(*)>count(DISTINCT v)
                    OR (count(*)>1 AND NOT bool_and(coalesce((prior->'options') ? v,false))))
            THEN RAISE EXCEPTION 'INVALID_PRODUCT_FIELD'; END IF;
            SELECT coalesce(jsonb_agg(CASE WHEN (prior->'options') ? v THEN v ELSE engineering.choice_key(v) END
                ORDER BY pos),'[]'::jsonb) INTO choices
                FROM jsonb_array_elements_text(choices) WITH ORDINALITY AS a(v,pos);
            IF prior ? 'allowed' AND NOT choices <@ (prior->'allowed') THEN RAISE EXCEPTION 'INVALID_PRODUCT_FIELD'; END IF;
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
