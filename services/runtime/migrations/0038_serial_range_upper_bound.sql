-- Keep the 11-digit NUMERIC_RANGE upper boundary inside the numeric domain.
-- A NUMERIC_RANGE namespace has no STS check digit; its STS projection is only
-- used for collision detection against ten-digit STS namespaces.
CREATE OR REPLACE FUNCTION production.first_sts_base(n numeric)
RETURNS numeric LANGUAGE sql IMMUTABLE STRICT AS $$
    SELECT CASE WHEN n >= 100000000000::numeric THEN 10000000000::numeric
           ELSE div(n,10) + CASE WHEN mod(n,10)>mes.sts_digit(lpad(div(n,10)::text,10,'0'))::integer
                                  THEN 1 ELSE 0 END END
$$;

CREATE OR REPLACE VIEW production.serial_output_ranges AS
SELECT c.namespace, c.profile_id, p.base_width,
       CASE WHEN p.algorithm='NUMERIC_RANGE' THEN numrange(b.lo,b.hi,'[)') ELSE 'empty'::numrange END AS plain,
       CASE WHEN p.algorithm='STS_BASE10_LUHN' THEN numrange(b.lo,b.hi,'[)')
            WHEN p.base_width=11 THEN numrange(production.first_sts_base(b.lo),production.first_sts_base(b.hi),'[)')
            ELSE 'empty'::numrange END AS sts
FROM production.serial_counters c JOIN engineering.serial_profiles p ON p.id=c.profile_id
CROSS JOIN LATERAL (SELECT power(10::numeric,p.base_width)::numeric(31,0) AS capacity) w
CROSS JOIN LATERAL (SELECT least(c.first_base,w.capacity) AS lo, least(c.last_base+1,w.capacity) AS hi) b;
