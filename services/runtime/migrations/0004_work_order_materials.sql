-- The model revision owns its BOM. Material quantities retain four decimal places throughout.
CREATE TABLE warehouse.materials (
    code text PRIMARY KEY CHECK (length(btrim(code)) BETWEEN 1 AND 64),
    name text NOT NULL, uom text NOT NULL
);
CREATE TABLE engineering.bom_lines (
    model_revision_id integer NOT NULL REFERENCES engineering.model_revisions,
    material text NOT NULL REFERENCES warehouse.materials,
    per_meter numeric NOT NULL CHECK (per_meter > 0 AND per_meter < 100000000 AND scale(per_meter) <= 4),
    scrap_pct numeric NOT NULL DEFAULT 0 CHECK (scrap_pct BETWEEN 0 AND 999.99 AND scale(scrap_pct) <= 2),
    PRIMARY KEY (model_revision_id, material)
);
CREATE FUNCTION engineering.bom_draft_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND OLD.model_revision_id <> NEW.model_revision_id THEN
        RAISE EXCEPTION 'BOM_REVISION_IMMUTABLE';
    END IF;
    PERFORM 1 FROM engineering.model_revisions WHERE id = NEW.model_revision_id AND status = 'Draft' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'BOM_REQUIRES_DRAFT_MODEL'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER bom_draft BEFORE INSERT OR UPDATE ON engineering.bom_lines
    FOR EACH ROW EXECUTE FUNCTION engineering.bom_draft_only();

-- Provisioned per approved model and serial namespace. No factory format or prefix is seeded.
CREATE TABLE engineering.identity_series (
    code text PRIMARY KEY, model_revision_id integer NOT NULL REFERENCES engineering.model_revisions,
    serial_namespace text NOT NULL REFERENCES production.serial_counters(namespace),
    barcode_prefix text NOT NULL, digits integer NOT NULL CHECK (digits BETWEEN 1 AND 30),
    next_base numeric(30,0) NOT NULL CHECK (next_base >= 0),
    last_base numeric(30,0) NOT NULL CHECK (last_base >= 0 AND length(last_base::text) <= digits),
    CHECK (next_base <= last_base+1)
);
ALTER TABLE planning.production_orders ADD COLUMN identity_series_code text REFERENCES engineering.identity_series;

CREATE TABLE planning.material_requests (
    id uuid PRIMARY KEY DEFAULT uuidv7(), request_no text NOT NULL UNIQUE,
    order_id uuid NOT NULL REFERENCES planning.production_orders,
    production_date date NOT NULL, target_qty integer NOT NULL CHECK (target_qty > 0),
    created_by uuid NOT NULL REFERENCES mes.users, created_at timestamptz NOT NULL DEFAULT now(),
    approved_by uuid REFERENCES mes.users, approved_at timestamptz,
    CHECK ((approved_by IS NULL) = (approved_at IS NULL))
);
CREATE INDEX material_requests_order_idx ON planning.material_requests(order_id);
CREATE TABLE planning.material_request_lines (
    request_id uuid NOT NULL REFERENCES planning.material_requests,
    material text NOT NULL REFERENCES warehouse.materials,
    requested numeric NOT NULL CHECK (requested > 0),
    PRIMARY KEY (request_id, material)
);
-- On-hand includes stock reserved for handover. Lot code identifies a material at a location.
CREATE TABLE warehouse.stock_lots (
    lot_code text PRIMARY KEY, material text NOT NULL REFERENCES warehouse.materials,
    location text NOT NULL, on_hand numeric(22,4) NOT NULL CHECK (on_hand >= 0),
    reserved numeric(22,4) NOT NULL DEFAULT 0 CHECK (reserved BETWEEN 0 AND on_hand)
);
CREATE TABLE warehouse.material_issues (
    id uuid PRIMARY KEY DEFAULT uuidv7(), request_id uuid NOT NULL UNIQUE REFERENCES planning.material_requests,
    created_by uuid NOT NULL REFERENCES mes.users, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE warehouse.material_issue_lines (
    issue_id uuid NOT NULL REFERENCES warehouse.material_issues,
    lot_code text NOT NULL REFERENCES warehouse.stock_lots,
    quantity numeric(22,4) NOT NULL CHECK (quantity > 0),
    PRIMARY KEY (issue_id,lot_code)
);
CREATE TABLE production.material_receipts (
    id uuid PRIMARY KEY DEFAULT uuidv7(), issue_id uuid NOT NULL UNIQUE REFERENCES warehouse.material_issues,
    created_by uuid NOT NULL REFERENCES mes.users, created_at timestamptz NOT NULL DEFAULT now(),
    has_variance boolean NOT NULL
);
CREATE TABLE production.material_receipt_lines (
    receipt_id uuid NOT NULL REFERENCES production.material_receipts, lot_code text NOT NULL REFERENCES warehouse.stock_lots,
    received numeric(22,4) NOT NULL CHECK (received >= 0),
    PRIMARY KEY (receipt_id,lot_code)
);
CREATE TABLE mes.command_receipts (
    request_key uuid PRIMARY KEY, command text NOT NULL, actor_id uuid NOT NULL REFERENCES mes.users,
    payload_sha256 bytea NOT NULL CHECK (octet_length(payload_sha256)=32),
    result jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
DO $$
DECLARE rel regclass;
BEGIN
    FOREACH rel IN ARRAY ARRAY[
        'warehouse.materials','engineering.bom_lines','engineering.identity_series',
        'planning.material_requests','planning.material_request_lines','warehouse.stock_lots',
        'warehouse.material_issues','warehouse.material_issue_lines','production.material_receipts',
        'production.material_receipt_lines','mes.command_receipts'
    ]::regclass[] LOOP
        EXECUTE format('CREATE TRIGGER no_row_delete BEFORE DELETE ON %s FOR EACH ROW EXECUTE FUNCTION mes.no_data_deletion()', rel);
        EXECUTE format('CREATE TRIGGER no_truncate BEFORE TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION mes.no_data_deletion()', rel);
    END LOOP;
    FOREACH rel IN ARRAY ARRAY['planning.material_request_lines','warehouse.material_issues','warehouse.material_issue_lines',
        'production.material_receipts','production.material_receipt_lines','mes.command_receipts']::regclass[] LOOP
        EXECUTE format('CREATE TRIGGER immutable_data BEFORE UPDATE ON %s FOR EACH ROW EXECUTE FUNCTION mes.immutable_row()', rel);
    END LOOP;
END $$;

-- Allocation occurs at WO creation. Admission and execution still require a released WO.
DO $$
DECLARE old_def text; new_def text;
BEGIN
    old_def := pg_get_functiondef('mes.reserve_serials(uuid,text,integer,uuid,bytea)'::regprocedure);
    new_def := replace(old_def, 'status IN (''Released'', ''InProduction'')',
                                'status IN (''Draft'', ''Released'', ''InProduction'')');
    IF old_def = new_def THEN RAISE EXCEPTION 'Unexpected serial allocator definition'; END IF;
    EXECUTE new_def;
END $$;
