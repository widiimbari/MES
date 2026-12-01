-- One row per canonical unit, never one per scan, run or repair cycle.
WITH wo AS (SELECT id,status FROM planning.production_orders WHERE id=$1::text::uuid AND portal.planning_wo_read(portal.actor($8),id)),
scope AS (
    SELECT u.*,wo.status AS wo_status FROM production.units u JOIN wo ON wo.id=u.order_id
    WHERE (strpos(lower(primary_barcode),lower($2))>0 OR strpos(lower(bound_serial),lower($2))>0)
      AND strpos(lower(primary_barcode),lower($3))>0 AND ($4='' OR strpos(lower(bound_serial),lower($4))>0)
), events AS (
    SELECT e.unit_id,count(*) AS n,
        bool_or(e.event_kind='Registered' AND e.detail->>'barcode'=u.primary_barcode) AS registered,
        bool_or(e.event_kind='BoundSerial' AND e.detail->>'serial'=u.bound_serial) AS bound
    FROM scope u JOIN production.unit_events e ON e.unit_id=u.id AND e.order_id=u.order_id
    GROUP BY e.unit_id
), facts AS (
    SELECT u.id::text AS unit_id,u.primary_barcode AS barcode,u.bound_serial AS serial,u.status AS unit_status,
      CASE WHEN u.wo_status IN ('Cancelled','Closed','Completed') THEN 'wo_inactive'
           WHEN u.status IN ('Scrapped','AwaitingRepair','Suspended') THEN 'unit_disposition'
           WHEN r.state='Void' THEN 'serial_void'
           WHEN EXISTS(SELECT FROM quality.defects d WHERE d.unit_id=u.id AND d.status<>'Closed') THEN 'open_defect'
           WHEN u.test_cycle>1 THEN 'rework_cycle'
           WHEN u.status<>'Created' OR EXISTS(SELECT FROM production.process_runs p WHERE p.unit_id=u.id)
             OR EXISTS(SELECT FROM production.admission_logs a WHERE a.unit_id=u.id)
             OR EXISTS(SELECT FROM production.offline_reservations o WHERE o.unit_id=u.id) THEN 'production_history'
           WHEN u.first_order_id=u.order_id AND r.state='Bound' AND r.order_id=u.order_id AND r.serial=u.bound_serial
             AND e.n=2 AND e.registered AND e.bound THEN 'planning_allocation'
           ELSE 'incomplete_history' END AS usage_basis
    FROM scope u LEFT JOIN production.serial_reservations r ON r.id=u.serial_reservation_id LEFT JOIN events e ON e.unit_id=u.id
), classified AS (
    SELECT facts.*, CASE WHEN usage_basis IN ('wo_inactive','unit_disposition','serial_void','open_defect') THEN 'blocked'
                         WHEN usage_basis='planning_allocation' THEN 'unconfirmed' ELSE 'needs_verification' END AS usage_status
    FROM facts
), matches AS (SELECT * FROM classified WHERE $7='' OR usage_status=$7),
page AS (SELECT * FROM matches ORDER BY barcode LIMIT $5 OFFSET $6)
SELECT totals.total,page.*,coalesce((SELECT jsonb_agg(jsonb_build_object('id',d.id,'status',d.status,
  'source_unit_id',d.source_unit_id,'source_barcode',d.source_barcode,'source_serial',d.source_serial,
  'new_unit_id',d.new_unit_id,'new_barcode',d.new_barcode,'new_serial',d.new_serial) ORDER BY d.requested_at,d.id)
  FROM planning.meter_replacement_details d JOIN planning.meter_replacements r ON r.id=d.id WHERE d.order_id=wo.id AND portal.visible(portal.actor($8),r) AND (d.source_unit_id=page.unit_id::uuid OR d.new_unit_id=page.unit_id::uuid)),'[]') AS replacements
FROM wo CROSS JOIN (SELECT count(*) AS total FROM matches) totals
LEFT JOIN page ON true ORDER BY page.barcode
