-- A namespace owns the set of serial strings its allocator can emit, across models and profile revisions.
ALTER TABLE production.serial_counters ADD COLUMN first_base numeric(31,0);
UPDATE production.serial_counters c SET first_base=least(c.next_base,(
    SELECT min(a.base_start) FROM production.serial_allocations a
    WHERE a.namespace=c.namespace AND a.profile_id=c.profile_id));
ALTER TABLE production.serial_counters ALTER COLUMN first_base SET NOT NULL,
    ADD CHECK (first_base BETWEEN 0 AND next_base);

-- Monotonic lower bound for STS outputs: first base whose base plus check digit is >= n.
CREATE FUNCTION production.first_sts_base(n numeric) RETURNS numeric LANGUAGE sql IMMUTABLE STRICT AS $$
    SELECT div(n,10) + CASE WHEN mod(n,10)>mes.sts_digit(lpad(div(n,10)::text,10,'0'))::integer
                       THEN 1 ELSE 0 END
$$;

CREATE VIEW production.serial_output_ranges AS
SELECT c.namespace, c.profile_id, p.base_width,
       CASE WHEN p.algorithm='NUMERIC_RANGE' THEN numrange(b.lo,b.hi,'[)') ELSE 'empty'::numrange END AS plain,
       CASE WHEN p.algorithm='STS_BASE10_LUHN' THEN numrange(b.lo,b.hi,'[)')
            WHEN p.base_width=11 THEN numrange(production.first_sts_base(b.lo),production.first_sts_base(b.hi),'[)')
            ELSE 'empty'::numrange END AS sts
FROM production.serial_counters c JOIN engineering.serial_profiles p ON p.id=c.profile_id
CROSS JOIN LATERAL (SELECT power(10::numeric,p.base_width)::numeric(31,0) AS capacity) w
CROSS JOIN LATERAL (SELECT least(c.first_base,w.capacity) AS lo, least(c.last_base+1,w.capacity) AS hi) b;

CREATE VIEW production.serial_namespace_conflicts AS
SELECT a.namespace, b.namespace AS conflicting_namespace
FROM production.serial_output_ranges a JOIN production.serial_output_ranges b
  ON a.namespace<>b.namespace AND
    ((a.base_width=b.base_width AND a.plain && b.plain) OR a.sts && b.sts);

-- Serialize changes to output definitions, including edits to a draft profile during an import.
-- A real row write also prevents a stale repeatable-read transaction from passing this check.
CREATE TABLE production.serial_range_config_lock(singleton boolean PRIMARY KEY CHECK(singleton));
INSERT INTO production.serial_range_config_lock VALUES(true);

CREATE FUNCTION production.check_serial_definition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE production.serial_range_config_lock SET singleton=true WHERE singleton;
    IF TG_TABLE_NAME='serial_profiles' THEN
        IF EXISTS(SELECT FROM production.serial_namespace_conflicts x
                  JOIN production.serial_counters c USING(namespace) WHERE c.profile_id=NEW.id)
        THEN RAISE EXCEPTION 'SERIAL_NAMESPACE_RANGE_CONFLICT'; END IF;
    ELSIF EXISTS(SELECT FROM production.serial_namespace_conflicts WHERE namespace=NEW.namespace) THEN
        RAISE EXCEPTION 'SERIAL_NAMESPACE_RANGE_CONFLICT';
    END IF;
    RETURN NULL;
END $$;

CREATE FUNCTION production.serial_counter_bounds() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP='INSERT' THEN
        NEW.first_base:=coalesce(NEW.first_base,NEW.next_base);
        RETURN NEW;
    END IF;
    IF TG_OP='DELETE' THEN
        IF EXISTS(SELECT FROM production.serial_allocations WHERE namespace=OLD.namespace)
        THEN RAISE EXCEPTION 'SERIAL_NAMESPACE_HAS_ALLOCATIONS'; END IF;
        RETURN OLD;
    END IF;
    IF (NEW.first_base,NEW.last_base,NEW.profile_id,NEW.namespace) IS DISTINCT FROM
       (OLD.first_base,OLD.last_base,OLD.profile_id,OLD.namespace) OR NEW.next_base<OLD.next_base THEN
        IF EXISTS(SELECT FROM production.serial_allocations a WHERE a.namespace=OLD.namespace AND
           (OLD.namespace<>NEW.namespace OR a.profile_id<>NEW.profile_id OR a.base_start<NEW.first_base
            OR a.base_end>=NEW.next_base OR a.base_end>NEW.last_base))
        THEN RAISE EXCEPTION 'SERIAL_NAMESPACE_HAS_ALLOCATIONS'; END IF;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER serial_counter_bounds BEFORE INSERT OR UPDATE OR DELETE ON production.serial_counters
    FOR EACH ROW EXECUTE FUNCTION production.serial_counter_bounds();
CREATE TRIGGER serial_definition_added AFTER INSERT ON production.serial_counters
    FOR EACH ROW EXECUTE FUNCTION production.check_serial_definition();
CREATE TRIGGER serial_definition_changed AFTER UPDATE ON production.serial_counters FOR EACH ROW
    WHEN ((NEW.first_base,NEW.last_base,NEW.profile_id,NEW.namespace) IS DISTINCT FROM
          (OLD.first_base,OLD.last_base,OLD.profile_id,OLD.namespace))
    EXECUTE FUNCTION production.check_serial_definition();
CREATE TRIGGER serial_format_changed AFTER UPDATE ON engineering.serial_profiles FOR EACH ROW
    WHEN ((NEW.algorithm,NEW.base_width) IS DISTINCT FROM (OLD.algorithm,OLD.base_width))
    EXECUTE FUNCTION production.check_serial_definition();

-- Existing collisions remain inspectable. Refuse new series or allocations on either conflicting namespace.
CREATE FUNCTION production.check_serial_namespace() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target text;
BEGIN
    IF TG_TABLE_NAME='identity_series' THEN target:=NEW.serial_namespace;
    ELSE target:=NEW.namespace; END IF;
    IF EXISTS(SELECT FROM production.serial_namespace_conflicts WHERE namespace=target)
    THEN RAISE EXCEPTION 'SERIAL_NAMESPACE_RANGE_CONFLICT'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER verify_series_namespace BEFORE INSERT OR UPDATE OF serial_namespace ON engineering.identity_series
    FOR EACH ROW EXECUTE FUNCTION production.check_serial_namespace();
CREATE TRIGGER verify_allocation_namespace BEFORE INSERT ON production.serial_allocations
    FOR EACH ROW EXECUTE FUNCTION production.check_serial_namespace();
