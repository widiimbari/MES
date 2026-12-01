-- PIMS ProductionOrderInfo fields that are not already typed WO columns.
-- Definitions are versioned once and pinned on each draft document.
CREATE TABLE planning.work_order_attribute_catalog (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    fields jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(fields)='array')
);
INSERT INTO planning.work_order_attribute_catalog(singleton,version,fields)
VALUES (true,1,$fields$
[
 {"key":"voltage","label":"Voltage","kind":"choice","options":["220V","230V","380V"],"required":false},
 {"key":"meter_current","label":"Meter current","kind":"choice","options":["5(60)A","10(100)A"],"required":false},
 {"key":"frequency","label":"Frequency","kind":"number","unit":"Hz","required":false},
 {"key":"accuracy","label":"Accuracy class","kind":"text","required":false},
 {"key":"meter_constant","label":"Meter constant","kind":"number","unit":"imp/kWh","required":false},
 {"key":"asset_code_start","label":"Start asset code","kind":"text","required":false},
 {"key":"asset_code_end","label":"End asset code","kind":"text","required":false},
 {"key":"asset_no_start","label":"Start asset number","kind":"text","required":false},
 {"key":"asset_no_end","label":"End asset number","kind":"text","required":false},
 {"key":"meter_no_length","label":"Meter number length","kind":"count","required":false},
 {"key":"meter_no_verify","label":"Verify meter number","kind":"choice","options":["0","1"],"required":false}
]
$fields$::jsonb)
ON CONFLICT (singleton) DO NOTHING;

ALTER TABLE planning.production_orders
    ADD COLUMN IF NOT EXISTS attribute_version integer,
    ADD COLUMN IF NOT EXISTS attribute_definitions jsonb;

ALTER TABLE planning.production_orders
    ADD CONSTRAINT production_orders_attribute_shape CHECK (
        (attribute_version IS NULL AND attribute_definitions IS NULL AND jsonb_typeof(attributes)='object')
        OR
        (attribute_version IS NOT NULL AND attribute_definitions IS NOT NULL
         AND jsonb_typeof(attribute_definitions)='array' AND jsonb_typeof(attributes)='object')
    );

CREATE OR REPLACE FUNCTION planning.validate_work_order_attributes(p_values jsonb, p_version integer)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE catalog record; field jsonb; value jsonb; key text; normalized jsonb:='{}'; options jsonb;
BEGIN
    SELECT * INTO STRICT catalog FROM planning.work_order_attribute_catalog WHERE singleton FOR SHARE;
    IF p_version IS NULL OR p_version<>catalog.version THEN RAISE EXCEPTION 'WORK_ORDER_ATTRIBUTE_CATALOG_CHANGED'; END IF;
    IF jsonb_typeof(p_values) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'INVALID_WORK_ORDER_ATTRIBUTE'; END IF;
    IF EXISTS (SELECT FROM jsonb_object_keys(p_values) k WHERE NOT EXISTS
        (SELECT FROM jsonb_array_elements(catalog.fields) f WHERE f->>'key'=k))
        THEN RAISE EXCEPTION 'INVALID_WORK_ORDER_ATTRIBUTE'; END IF;
    FOR field IN SELECT * FROM jsonb_array_elements(catalog.fields) LOOP
        key:=field->>'key'; value:=p_values->key;
        IF value IS NULL OR value='null'::jsonb THEN
            IF field->>'required'='true' THEN RAISE EXCEPTION 'INVALID_WORK_ORDER_ATTRIBUTE'; END IF;
            CONTINUE;
        END IF;
        CASE field->>'kind'
          WHEN 'text' THEN
            IF jsonb_typeof(value)<>'string' OR length(value#>>'{}')>250 OR btrim(value#>>'{}')='' THEN RAISE EXCEPTION 'INVALID_WORK_ORDER_ATTRIBUTE'; END IF;
          WHEN 'choice' THEN
            options:=field->'options';
            IF jsonb_typeof(value)<>'string' OR NOT (options ? (value#>>'{}')) THEN RAISE EXCEPTION 'INVALID_WORK_ORDER_ATTRIBUTE'; END IF;
          WHEN 'number' THEN
            IF jsonb_typeof(value)<>'number' THEN RAISE EXCEPTION 'INVALID_WORK_ORDER_ATTRIBUTE'; END IF;
          WHEN 'count' THEN
            IF jsonb_typeof(value)<>'number' OR (value::text)::numeric<0 OR trunc((value::text)::numeric)<>(value::text)::numeric THEN RAISE EXCEPTION 'INVALID_WORK_ORDER_ATTRIBUTE'; END IF;
          ELSE RAISE EXCEPTION 'INVALID_WORK_ORDER_ATTRIBUTE';
        END CASE;
        normalized:=jsonb_set(normalized,ARRAY[key],value,true);
    END LOOP;
    RETURN jsonb_build_object('version',catalog.version,'fields',catalog.fields,'values',normalized);
END $$;

CREATE OR REPLACE FUNCTION planning.configure_work_order_attributes(p jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE catalog record; field jsonb:=p->'field'; prior jsonb; key text; options jsonb;
BEGIN
    SELECT * INTO STRICT catalog FROM planning.work_order_attribute_catalog WHERE singleton FOR UPDATE;
    IF catalog.version IS DISTINCT FROM (p->>'version')::integer THEN RAISE EXCEPTION 'WORK_ORDER_ATTRIBUTE_CATALOG_CHANGED'; END IF;
    IF p->>'action'='remove_field' THEN
        key:=p->>'key';
        IF NOT EXISTS (SELECT FROM jsonb_array_elements(catalog.fields) f WHERE f->>'key'=key) THEN RAISE EXCEPTION 'INVALID_WORK_ORDER_ATTRIBUTE'; END IF;
        UPDATE planning.work_order_attribute_catalog SET fields=(SELECT coalesce(jsonb_agg(f ORDER BY ord),'[]') FROM jsonb_array_elements(catalog.fields) WITH ORDINALITY a(f,ord) WHERE f->>'key'<>key),version=version+1 WHERE singleton;
    ELSIF p->>'action'='field' THEN
        key:=field->>'key';
        IF key !~ '^[a-z][a-z0-9_]{0,47}$' OR length(btrim(coalesce(field->>'label',''))) NOT BETWEEN 1 AND 100
           OR field->>'kind' NOT IN ('choice','text','number','count') OR jsonb_typeof(field->'required') IS DISTINCT FROM 'boolean' THEN
            RAISE EXCEPTION 'INVALID_WORK_ORDER_ATTRIBUTE';
        END IF;
        SELECT f INTO prior FROM jsonb_array_elements(catalog.fields) f WHERE f->>'key'=key;
        IF field->>'kind'='choice' THEN
            options:=field->'options';
            IF jsonb_typeof(options) IS DISTINCT FROM 'array' OR jsonb_array_length(options) NOT BETWEEN 1 AND 100
               OR EXISTS(SELECT FROM jsonb_array_elements(options) o WHERE jsonb_typeof(o)<>'string' OR btrim(o#>>'{}')='' OR o#>>'{}'<>btrim(o#>>'{}')) THEN
                RAISE EXCEPTION 'INVALID_WORK_ORDER_ATTRIBUTE';
            END IF;
        ELSE options:=NULL; END IF;
        field:=jsonb_strip_nulls(jsonb_build_object('key',key,'label',btrim(field->>'label'),'kind',field->>'kind',
            'unit',nullif(btrim(field->>'unit'),''),'required',field->'required','options',options));
        UPDATE planning.work_order_attribute_catalog SET fields=CASE WHEN prior IS NULL THEN fields||jsonb_build_array(field)
          ELSE (SELECT jsonb_agg(CASE WHEN f->>'key'=key THEN field ELSE f END ORDER BY ord) FROM jsonb_array_elements(catalog.fields) WITH ORDINALITY a(f,ord)) END,
          version=version+1 WHERE singleton;
    ELSE RAISE EXCEPTION 'INVALID_WORK_ORDER_ATTRIBUTE'; END IF;
    RETURN (SELECT jsonb_build_object('version',version,'fields',fields) FROM planning.work_order_attribute_catalog WHERE singleton);
END $$;

CREATE OR REPLACE FUNCTION planning.create_work_order_draft(p jsonb, p_key uuid, p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE wo uuid; order_name_ text:=nullif(btrim(p->>'order_name'),''); notes_ text:=nullif(p->>'notes','');
    customer_ integer:=nullif(p->>'customer_id','')::integer; order_date_ date; expected_date_ date;
    attr jsonb; attr_version integer; attr_defs jsonb; attr_values jsonb:='{}';
BEGIN
    IF length(btrim(p->>'order_no')) NOT BETWEEN 1 AND 64 OR order_name_ IS NULL OR char_length(order_name_) > 60
       OR (notes_ IS NOT NULL AND char_length(notes_) > 4000) THEN RAISE EXCEPTION 'INVALID_WORK_ORDER'; END IF;
    IF nullif(btrim(p->>'order_date'),'') IS NULL THEN RAISE EXCEPTION 'INVALID_WORK_ORDER'; END IF;
    order_date_:=(p->>'order_date')::date;
    IF nullif(btrim(p->>'expected_date'),'') IS NOT NULL THEN expected_date_:=(p->>'expected_date')::date; END IF;
    IF customer_ IS NOT NULL AND NOT EXISTS(SELECT FROM mes.customers WHERE id=customer_) THEN RAISE EXCEPTION 'INVALID_WORK_ORDER'; END IF;
    IF p ? 'attributes' OR p ? 'attribute_version' THEN
        attr:=planning.validate_work_order_attributes(coalesce(p->'attributes','{}'::jsonb),(p->>'attribute_version')::integer);
        attr_version:=(attr->>'version')::integer; attr_defs:=attr->'fields'; attr_values:=attr->'values';
    END IF;
    INSERT INTO planning.production_orders(order_no,order_name,order_date,expected_date,customer_id,notes,attributes,attribute_version,attribute_definitions,edit_version)
    VALUES(btrim(p->>'order_no'),order_name_,order_date_,expected_date_,customer_,notes_,attr_values,attr_version,attr_defs,0) RETURNING id INTO wo;
    RETURN jsonb_build_object('id',wo,'order_no',btrim(p->>'order_no'),'order_name',order_name_,'status','Draft','version',0,
        'allocated_count',0,'attribute_version',attr_version,'attribute_definitions',coalesce(attr_defs,'[]'::jsonb),'attributes',attr_values);
END $$;
