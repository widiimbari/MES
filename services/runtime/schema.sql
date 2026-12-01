CREATE TABLE IF NOT EXISTS mes_demo_orders (code TEXT PRIMARY KEY, model TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS mes_demo_counter (id BIGINT PRIMARY KEY, seq BIGINT NOT NULL);
INSERT INTO mes_demo_counter(id,seq) VALUES(1,0) ON CONFLICT(id) DO NOTHING;
CREATE TABLE IF NOT EXISTS mes_demo_units (barcode TEXT PRIMARY KEY, wo TEXT NOT NULL REFERENCES mes_demo_orders(code), serial TEXT UNIQUE NOT NULL, profile TEXT NOT NULL CHECK(profile IN ('STS','NON_STS')), created BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS mes_demo_admissions (request_id TEXT PRIMARY KEY, barcode TEXT NOT NULL, reason TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS mes_demo_runs (id TEXT PRIMARY KEY REFERENCES mes_demo_admissions(request_id), barcode TEXT NOT NULL UNIQUE REFERENCES mes_demo_units(barcode), actual TEXT NOT NULL DEFAULT '', outcome TEXT NOT NULL DEFAULT '', created BIGINT NOT NULL, finished BIGINT NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS mes_demo_events (run_id TEXT NOT NULL REFERENCES mes_demo_runs(id), kind TEXT NOT NULL, created BIGINT NOT NULL, PRIMARY KEY(run_id,kind));
CREATE TABLE IF NOT EXISTS mes_demo_meter_types (
    code TEXT PRIMARY KEY, model TEXT NOT NULL, phases BIGINT NOT NULL CHECK(phases IN (1,3)),
    profile TEXT NOT NULL CHECK(profile IN ('STS','NON_STS')), specification TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS mes_meter_ratings (
    meter_type TEXT PRIMARY KEY REFERENCES mes_demo_meter_types(code), details TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS mes_demo_planned_orders (
    wo TEXT PRIMARY KEY REFERENCES mes_demo_orders(code),
    meter_type TEXT NOT NULL REFERENCES mes_demo_meter_types(code), quantity BIGINT NOT NULL CHECK(quantity > 0)
);
CREATE INDEX IF NOT EXISTS mes_demo_units_wo_barcode ON mes_demo_units(wo,barcode);
CREATE TABLE IF NOT EXISTS mes_demo_daily_mr (
    code TEXT PRIMARY KEY, wo TEXT NOT NULL REFERENCES mes_demo_planned_orders(wo),
    production_date TEXT NOT NULL, target BIGINT NOT NULL CHECK(target > 0),
    status TEXT NOT NULL CHECK(status IN ('REQUESTED','ISSUED','RECEIVED','VARIANCE')),
    lines TEXT NOT NULL, issued TEXT NOT NULL DEFAULT '{}', received TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS mes_demo_mr_wo ON mes_demo_daily_mr(wo,production_date);
CREATE TABLE IF NOT EXISTS mes_raw_material (
    code TEXT PRIMARY KEY, name TEXT NOT NULL, uom TEXT NOT NULL,
    on_hand BIGINT NOT NULL DEFAULT 0, held BIGINT NOT NULL DEFAULT 0, rejected BIGINT NOT NULL DEFAULT 0,
    reserved BIGINT NOT NULL DEFAULT 0, production BIGINT NOT NULL DEFAULT 0,
    CHECK (on_hand >= reserved AND reserved >= 0 AND held >= 0 AND rejected >= 0 AND production >= 0)
);
CREATE TABLE IF NOT EXISTS mes_raw_bom (
    meter_type TEXT NOT NULL REFERENCES mes_demo_meter_types(code), revision BIGINT NOT NULL, lines TEXT NOT NULL,
    PRIMARY KEY(meter_type,revision)
);
CREATE TABLE IF NOT EXISTS mes_raw_supplier (code TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS mes_raw_supplier_material (supplier TEXT NOT NULL REFERENCES mes_raw_supplier(code), material TEXT NOT NULL REFERENCES mes_raw_material(code), PRIMARY KEY (supplier,material));
CREATE TABLE IF NOT EXISTS mes_raw_receipt (
    code TEXT PRIMARY KEY, supplier TEXT NOT NULL REFERENCES mes_raw_supplier(code), po TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, ordered TEXT NOT NULL,
    delivered TEXT NOT NULL DEFAULT '{}', quality TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS mes_raw_mr_plan (
    mr TEXT PRIMARY KEY REFERENCES mes_demo_daily_mr(code), meter_type TEXT NOT NULL, revision BIGINT NOT NULL,
    FOREIGN KEY(meter_type,revision) REFERENCES mes_raw_bom(meter_type,revision)
);
CREATE TABLE IF NOT EXISTS mes_raw_approval (mr TEXT PRIMARY KEY REFERENCES mes_demo_daily_mr(code));
CREATE TABLE IF NOT EXISTS mes_raw_movement (
    document TEXT NOT NULL, kind TEXT NOT NULL, material TEXT NOT NULL REFERENCES mes_raw_material(code),
    created BIGINT NOT NULL, on_hand BIGINT NOT NULL, held BIGINT NOT NULL, rejected BIGINT NOT NULL,
    reserved BIGINT NOT NULL, production BIGINT NOT NULL, PRIMARY KEY(document,kind,material)
);
CREATE INDEX IF NOT EXISTS mes_raw_movements_time ON mes_raw_movement(created);

