-- Track membership changes even when an insert and a later delete restore the old contents.
CREATE TABLE engineering.bom_generations (
    revision_id integer PRIMARY KEY REFERENCES engineering.model_revisions(id),
    generation bigint NOT NULL
);
CREATE FUNCTION engineering.advance_bom_generation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO engineering.bom_generations AS g VALUES(coalesce(NEW.model_revision_id,OLD.model_revision_id),1)
        ON CONFLICT(revision_id) DO UPDATE SET generation=g.generation+1;
    RETURN NULL;
END $$;
CREATE TRIGGER bom_generation AFTER INSERT OR UPDATE OR DELETE ON engineering.bom_lines
    FOR EACH ROW EXECUTE FUNCTION engineering.advance_bom_generation();

-- Inserts and updates already take this same revision lock via bom_draft_only.
-- The record editor permits deleting draft lines. Keep released history immutable.
DROP TRIGGER no_row_delete ON engineering.bom_lines;
CREATE FUNCTION engineering.guard_bom_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM 1 FROM engineering.model_revisions WHERE id=OLD.model_revision_id AND status='Draft' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'BOM_REQUIRES_DRAFT_MODEL'; END IF;
    RETURN OLD;
END $$;
CREATE TRIGGER bom_draft_delete BEFORE DELETE ON engineering.bom_lines FOR EACH ROW
    EXECUTE FUNCTION engineering.guard_bom_delete();

CREATE FUNCTION engineering.bom_version(p_revision integer) RETURNS text LANGUAGE sql STABLE AS $$
    SELECT encode(sha256(convert_to(jsonb_build_array(r.id,r.xmin::text,coalesce(g.generation,0))::text,'UTF8')),'hex')
    FROM engineering.model_revisions r LEFT JOIN engineering.bom_generations g ON g.revision_id=r.id
    WHERE r.id=p_revision
$$;

DROP FUNCTION engineering.release_model_bom(integer,jsonb);
CREATE FUNCTION engineering.release_model_bom(p_revision integer, p_bom jsonb, p_version text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE rev engineering.model_revisions%ROWTYPE; contents jsonb;
BEGIN
    IF p_version IS NULL THEN RAISE EXCEPTION 'BOM_VERSION_CONFLICT'; END IF;
    BEGIN
        SELECT * INTO STRICT rev FROM engineering.model_revisions WHERE id=p_revision FOR UPDATE NOWAIT;
        -- A direct UPDATE can own a line before its row trigger locks the parent.
        PERFORM 1 FROM engineering.bom_lines WHERE model_revision_id=p_revision FOR UPDATE NOWAIT;
    EXCEPTION WHEN lock_not_available THEN RAISE EXCEPTION 'BOM_VERSION_CONFLICT';
    END;
    IF engineering.bom_version(p_revision) IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'BOM_VERSION_CONFLICT'; END IF;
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
REVOKE ALL ON FUNCTION engineering.release_model_bom(integer,jsonb,text) FROM PUBLIC;

ALTER TABLE engineering.route_steps DROP CONSTRAINT route_steps_route_version_id_position_key;
CREATE UNIQUE INDEX route_step_active_position ON engineering.route_steps(route_version_id,position) WHERE enabled;
