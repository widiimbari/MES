-- Both a release and a review probe must cover the revision and its lines.
-- A direct line update may already own its row before its trigger locks the parent.
CREATE FUNCTION engineering.try_lock_bom(p_revision integer) RETURNS boolean
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    PERFORM 1 FROM engineering.model_revisions WHERE id=p_revision FOR UPDATE NOWAIT;
    PERFORM 1 FROM engineering.bom_lines WHERE model_revision_id=p_revision FOR UPDATE NOWAIT;
    RETURN true;
EXCEPTION WHEN lock_not_available THEN
    RETURN false;
END $$;

CREATE FUNCTION engineering.bom_review_pending(p_revision integer, p_snapshot_version text) RETURNS boolean
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF current_setting('transaction_read_only')::boolean THEN RETURN NULL; END IF;
    IF NOT engineering.try_lock_bom(p_revision) THEN RETURN true; END IF;
    -- A writer can commit between the detail SELECT's snapshot and this probe.
    RETURN engineering.bom_version(p_revision) IS DISTINCT FROM p_snapshot_version;
EXCEPTION WHEN insufficient_privilege THEN
    RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION engineering.release_model_bom(p_revision integer, p_bom jsonb, p_version text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE rev engineering.model_revisions%ROWTYPE; contents jsonb; locked boolean;
BEGIN
    IF p_version IS NULL THEN RAISE EXCEPTION 'BOM_VERSION_CONFLICT'; END IF;
    locked := engineering.try_lock_bom(p_revision);
    SELECT * INTO STRICT rev FROM engineering.model_revisions WHERE id=p_revision;
    IF engineering.bom_version(p_revision) IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'BOM_VERSION_CONFLICT'; END IF;
    IF NOT locked THEN RAISE EXCEPTION 'BOM_WRITE_BUSY'; END IF;
    IF rev.status <> 'Draft' THEN RAISE EXCEPTION 'MODEL_REQUIRES_DRAFT'; END IF;
    IF jsonb_typeof(p_bom) IS DISTINCT FROM 'array' OR jsonb_array_length(p_bom)=0 THEN
        RAISE EXCEPTION 'BOM_REQUIRED';
    END IF;
    -- Existing draft lines remain part of the BOM. Supplied materials update their draft quantities.
    INSERT INTO engineering.bom_lines(model_revision_id,material,per_meter,scrap_pct)
    SELECT p_revision,b.material,b.per_meter,coalesce(b.scrap_pct,0)
    FROM jsonb_to_recordset(p_bom) b(material text,per_meter numeric,scrap_pct numeric)
    ON CONFLICT (model_revision_id,material) DO UPDATE SET per_meter=excluded.per_meter,scrap_pct=excluded.scrap_pct;
    SELECT jsonb_agg(to_jsonb(b) ORDER BY b.material) INTO contents
    FROM engineering.bom_lines b WHERE b.model_revision_id=p_revision;
    UPDATE engineering.model_revisions SET status='Released', content_sha256=sha256(convert_to(
      jsonb_build_array(to_jsonb(rev)-'created_at'-'status'-'content_sha256',contents)::text,'UTF8'))
    WHERE id=p_revision;
    RETURN jsonb_build_object('model_revision_id',p_revision,'status','Released','materials',jsonb_array_length(contents));
END $$;
