-- The last assignable value has up to 30 digits. A fully consumed counter
-- stores last_base + 1, which needs one more digit at the upper boundary.
-- The existing CHECK constraints continue to bound both cursors.
ALTER TABLE engineering.identity_series ALTER COLUMN next_base TYPE numeric(31,0);
ALTER TABLE production.serial_counters ALTER COLUMN next_base TYPE numeric(31,0);
