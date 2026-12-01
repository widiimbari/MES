-- Ext form length limits are measured in UTF-16 units. Preserve the original text.
CREATE FUNCTION engineering.valid_plan_text(v jsonb, max_units integer) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
    SELECT coalesce(jsonb_typeof(v) = 'string' AND engineering.choice_key(s) <> ''
        AND length(s) + regexp_count(s COLLATE "C", U&'[\+010000-\+10FFFF]') <= max_units, false)
    FROM (SELECT v #>> '{}' AS s) AS input
$$;

-- save_function_plan first forks the recipe on the locked route step. OLD on the
-- fork is the exact previous plan, including any incomplete archived row.
CREATE FUNCTION engineering.check_function_plan_fields() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    plan jsonb := NEW.parameters->'function_plan';
    previous jsonb := OLD.parameters->'function_plan';
    field text;
BEGIN
    IF previous->'id' IS DISTINCT FROM plan->'id' THEN previous := NULL; END IF;
    IF jsonb_typeof(plan->'protocol') IS DISTINCT FROM 'string' THEN
        RAISE EXCEPTION 'INVALID_FUNCTION_PLAN';
    END IF;
    FOREACH field IN ARRAY ARRAY['name','english'] LOOP
        IF (previous IS NULL OR previous->field IS DISTINCT FROM plan->field)
            AND NOT engineering.valid_plan_text(plan->field,200) THEN
            RAISE EXCEPTION 'INVALID_FUNCTION_PLAN';
        END IF;
    END LOOP;
    IF EXISTS (
        SELECT FROM jsonb_to_recordset(plan->'points') AS n(id text, "values" jsonb)
        LEFT JOIN jsonb_to_recordset(previous->'points') AS o(id text, "values" jsonb) USING(id)
        CROSS JOIN (VALUES ('Phase Sequence'),('IsWork')) AS fields(k)
        WHERE (o.id IS NULL OR n."values"->k IS DISTINCT FROM o."values"->k)
          AND coalesce(n."values"->>k,'') NOT IN ('0','1')
    ) OR EXISTS (
        SELECT FROM jsonb_to_recordset(plan->'frames') AS n(id text, "values" jsonb)
        LEFT JOIN jsonb_to_recordset(previous->'frames') AS o(id text, "values" jsonb) USING(id)
        CROSS JOIN (VALUES ('Sequence number',30),('Frame',120),('Data',120)) AS fields(k,lim)
        WHERE (o.id IS NULL OR n."values"->k IS DISTINCT FROM o."values"->k)
          AND NOT engineering.valid_plan_text(n."values"->k,lim)
    ) THEN RAISE EXCEPTION 'INVALID_FUNCTION_PLAN'; END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER check_function_plan_fields BEFORE UPDATE OF parameters ON engineering.recipe_versions
    FOR EACH ROW WHEN (NEW.parameters ? 'function_plan'
        AND OLD.parameters->'function_plan' IS DISTINCT FROM NEW.parameters->'function_plan')
    EXECUTE FUNCTION engineering.check_function_plan_fields();
