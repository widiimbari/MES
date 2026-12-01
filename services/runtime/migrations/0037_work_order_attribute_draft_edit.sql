-- Edit draft WO attributes without adding one physical column per PIMS field.
-- The definition snapshot on the document remains authoritative after catalog edits.
ALTER TABLE planning.production_orders DROP CONSTRAINT IF EXISTS production_orders_attribute_shape;
ALTER TABLE planning.production_orders ADD CONSTRAINT production_orders_attribute_shape CHECK (
    (attribute_version IS NULL AND attribute_definitions IS NULL AND jsonb_typeof(attributes)='object')
    OR
    (attribute_version IS NOT NULL AND attribute_definitions IS NOT NULL
     AND jsonb_typeof(attribute_definitions)='array' AND jsonb_typeof(attributes)='object')
);

CREATE OR REPLACE FUNCTION planning.validate_work_order_attribute_values(
    p_values jsonb, p_definitions jsonb
)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE field jsonb; value jsonb; key text; normalized jsonb:='{}'; options jsonb;
BEGIN
    IF jsonb_typeof(p_values) IS DISTINCT FROM 'object'
       OR jsonb_typeof(p_definitions) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'INVALID_WORK_ORDER_ATTRIBUTE';
    END IF;
    IF EXISTS (SELECT FROM jsonb_object_keys(p_values) k WHERE NOT EXISTS
        (SELECT FROM jsonb_array_elements(p_definitions) f WHERE f->>'key'=k)) THEN
        RAISE EXCEPTION 'INVALID_WORK_ORDER_ATTRIBUTE';
    END IF;
    FOR field IN SELECT * FROM jsonb_array_elements(p_definitions) LOOP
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
    RETURN normalized;
END $$;

CREATE OR REPLACE FUNCTION planning.validate_work_order_attributes(p_values jsonb, p_version integer)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE catalog record; normalized jsonb;
BEGIN
    SELECT * INTO STRICT catalog FROM planning.work_order_attribute_catalog WHERE singleton FOR SHARE;
    IF p_version IS NULL OR p_version<>catalog.version THEN RAISE EXCEPTION 'WORK_ORDER_ATTRIBUTE_CATALOG_CHANGED'; END IF;
    normalized:=planning.validate_work_order_attribute_values(p_values,catalog.fields);
    RETURN jsonb_build_object('version',catalog.version,'fields',catalog.fields,'values',normalized);
END $$;

CREATE OR REPLACE FUNCTION planning.update_work_order_draft(p jsonb, p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE wo planning.production_orders%ROWTYPE; expected_version integer:=(p->>'version')::integer;
    attr jsonb; attr_values jsonb; attr_version integer; attr_defs jsonb;
    order_name_ text; notes_ text; order_date_ date; expected_date_ date; customer_ integer;
BEGIN
    SELECT * INTO STRICT wo FROM planning.production_orders WHERE id=(p->>'order_id')::uuid FOR UPDATE;
    IF wo.status<>'Draft' OR wo.model_revision_id IS NOT NULL OR wo.route_version_id IS NOT NULL
       OR wo.planned_qty IS NOT NULL OR wo.material_qty IS NOT NULL OR wo.serial_profile_id IS NOT NULL THEN
        RAISE EXCEPTION 'WORK_ORDER_CLOSED';
    END IF;
    IF expected_version IS NULL OR wo.edit_version<>expected_version THEN RAISE EXCEPTION 'RECORD_CHANGED'; END IF;
    IF p ? 'order_name' THEN
        order_name_:=nullif(btrim(p->>'order_name'),'');
        IF order_name_ IS NULL OR char_length(order_name_)>60 THEN RAISE EXCEPTION 'INVALID_WORK_ORDER'; END IF;
    ELSE order_name_:=wo.order_name; END IF;
    IF p ? 'order_date' THEN
        IF nullif(btrim(p->>'order_date'),'') IS NULL THEN RAISE EXCEPTION 'INVALID_WORK_ORDER'; END IF;
        order_date_:=(p->>'order_date')::date;
    ELSE order_date_:=wo.order_date; END IF;
    IF p ? 'expected_date' AND p->'expected_date' IS NOT NULL AND p->'expected_date'<>'null'::jsonb THEN
        expected_date_:=(p->>'expected_date')::date;
    ELSE expected_date_:=CASE WHEN p ? 'expected_date' THEN NULL ELSE wo.expected_date END;
    END IF;
    IF p ? 'notes' THEN
        notes_:=nullif(p->>'notes','');
        IF notes_ IS NOT NULL AND char_length(notes_)>4000 THEN RAISE EXCEPTION 'INVALID_WORK_ORDER'; END IF;
    ELSE notes_:=wo.notes; END IF;
    IF p ? 'customer_id' AND p->'customer_id' IS NOT NULL AND p->'customer_id'<>'null'::jsonb THEN
        customer_:=nullif(p->>'customer_id','')::integer;
        IF customer_ IS NOT NULL AND NOT EXISTS(SELECT FROM mes.customers WHERE id=customer_) THEN RAISE EXCEPTION 'INVALID_WORK_ORDER'; END IF;
    ELSE customer_:=CASE WHEN p ? 'customer_id' THEN NULL ELSE wo.customer_id END;
    END IF;
    IF p ? 'attributes' OR p ? 'attribute_version' THEN
        IF NOT (p ? 'attributes') OR NOT (p ? 'attribute_version') THEN RAISE EXCEPTION 'INVALID_WORK_ORDER_ATTRIBUTE'; END IF;
        attr_version:=(p->>'attribute_version')::integer;
        IF wo.attribute_version IS NOT NULL THEN
            IF attr_version<>wo.attribute_version OR wo.attribute_definitions IS NULL THEN RAISE EXCEPTION 'WORK_ORDER_ATTRIBUTE_CATALOG_CHANGED'; END IF;
            attr_defs:=wo.attribute_definitions;
            attr_values:=planning.validate_work_order_attribute_values(p->'attributes',attr_defs);
        ELSE
            attr:=planning.validate_work_order_attributes(p->'attributes',attr_version);
            attr_version:=(attr->>'version')::integer; attr_defs:=attr->'fields'; attr_values:=attr->'values';
        END IF;
    ELSE
        attr_version:=wo.attribute_version; attr_defs:=wo.attribute_definitions; attr_values:=wo.attributes;
    END IF;
    UPDATE planning.production_orders SET order_name=order_name_,order_date=order_date_,expected_date=expected_date_,
        notes=notes_,customer_id=customer_,attributes=coalesce(attr_values,'{}'::jsonb),
        attribute_version=attr_version,attribute_definitions=attr_defs,edit_version=edit_version+1 WHERE id=wo.id;
    RETURN jsonb_build_object('id',wo.id,'order_no',wo.order_no,'order_name',order_name_,'status',wo.status,
        'version',wo.edit_version+1,'attribute_version',attr_version,'attribute_definitions',coalesce(attr_defs,'[]'::jsonb),
        'attributes',coalesce(attr_values,'{}'::jsonb));
END $$;
