-- DCU protocols are selected by Engineering from the device datasheet.
-- Preserve any catalog customized on an installation that already has DCUs.
UPDATE engineering.product_families AS family
SET fields=(
    SELECT jsonb_agg(CASE WHEN field->>'key'='protocol'
        THEN field || '{"kind":"choice","options":[]}'::jsonb ELSE field END ORDER BY position)
    FROM jsonb_array_elements(family.fields) WITH ORDINALITY AS attributes(field,position)
), version=family.version+1
WHERE family.code='DCU' AND family.version=1
  AND NOT EXISTS (
    SELECT 1 FROM engineering.product_models model JOIN engineering.model_revisions rev ON rev.model_id=model.id
    WHERE model.family=family.code AND nullif(rev.specification->>'protocol','') IS NOT NULL
  );
