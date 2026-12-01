WITH day AS (
  SELECT coalesce($1::text::date, (now() AT TIME ZONE 'Asia/Jakarta')::date) AS d
), bounds AS (
  SELECT d, d::timestamp AT TIME ZONE 'Asia/Jakarta' AS start_at,
    (d+1)::timestamp AT TIME ZONE 'Asia/Jakarta' AS end_at FROM day
), outputs AS (
  SELECT r.order_id,r.station_id,r.context_snapshot->>'shift' AS shift,1 AS finished,0 AS tested,0 AS passed,0 AS ng
  FROM production.unit_completions c JOIN production.process_runs r ON r.id=c.run_id CROSS JOIN bounds b
  WHERE c.finished_at>=b.start_at AND c.finished_at<b.end_at
), first_tests AS (
  SELECT r.order_id,r.station_id,r.context_snapshot->>'shift' AS shift,0,1,(r.outcome='PASS')::int,0
  FROM production.process_runs r CROSS JOIN bounds b
  WHERE r.finished_at>=b.start_at AND r.finished_at<b.end_at AND r.purpose='Production'
    AND r.execution_state='Finished' AND r.outcome IN ('PASS','TEST_NG')
    AND NOT EXISTS (SELECT 1 FROM production.process_runs older WHERE older.unit_id=r.unit_id
      AND older.purpose='Production' AND older.execution_state='Finished' AND older.outcome IN ('PASS','TEST_NG')
      AND (older.finished_at,older.run_no)<(r.finished_at,r.run_no))
), open_units AS (
  SELECT DISTINCT ON (q.unit_id) q.unit_id,q.run_id,q.created_at FROM quality.defects q
  WHERE q.status<>'Closed' ORDER BY q.unit_id,q.created_at,q.id
), open_ng AS (
  SELECT u.order_id,r.station_id,r.context_snapshot->>'shift' AS shift,0,0,0,1
  FROM open_units q JOIN production.units u ON u.id=q.unit_id LEFT JOIN production.process_runs r ON r.id=q.run_id
  CROSS JOIN bounds b WHERE q.created_at>=b.start_at AND q.created_at<b.end_at
), events AS (
  SELECT * FROM outputs UNION ALL SELECT * FROM first_tests UNION ALL SELECT * FROM open_ng
), targets AS (
  SELECT mr.order_id,sum(mr.target_qty) AS target FROM planning.material_requests mr JOIN planning.production_orders wo ON wo.id=mr.order_id CROSS JOIN day
  WHERE mr.production_date=day.d AND mr.cancelled_at IS NULL AND wo.status<>'Cancelled' AND $2::text IS NULL GROUP BY mr.order_id
), results AS (
  SELECT e.order_id,string_agg(DISTINCT s.code||' / '||l.code,', ' ORDER BY s.code||' / '||l.code) AS lines,
    sum(finished) AS finished,sum(tested) AS tested,sum(passed) AS passed,sum(ng) AS ng
  FROM events e LEFT JOIN mes.stations st ON st.id=e.station_id LEFT JOIN mes.lines l ON l.id=st.line_id
  LEFT JOIN mes.sites s ON s.id=st.site_id
  WHERE $2::text IS NULL OR coalesce(shift,'')=$2 GROUP BY e.order_id
), data AS (
  SELECT wo.order_no AS wo, results.lines, targets.target,coalesce(finished,0) AS finished,
    coalesce(tested,0) AS tested,coalesce(passed,0) AS passed,coalesce(ng,0) AS ng
  FROM targets FULL JOIN results USING(order_id)
  JOIN planning.production_orders wo ON wo.id=coalesce(targets.order_id,results.order_id)
), matches AS (
  SELECT * FROM data WHERE strpos(lower(concat_ws(' ',wo,lines)),lower($3))>0 AND
    strpos(lower(coalesce((ARRAY[wo,lines,target::text,finished::text,ng::text,
      CASE WHEN tested>0 THEN round(100.0*passed/tested,1)::text||'%' END])[$4],'')),lower($5))>0
), page AS (
  SELECT * FROM matches ORDER BY finished DESC,wo LIMIT $6 OFFSET $7
)
SELECT jsonb_build_object('date',(SELECT d FROM day),'shifts',coalesce((SELECT jsonb_agg(sh ORDER BY sh)
  FROM (SELECT DISTINCT coalesce(shift,'') AS sh FROM events) a),'[]'),
  'target',(SELECT sum(target) FROM targets),'finished',(SELECT coalesce(sum(finished),0) FROM data),
  'tested',(SELECT coalesce(sum(tested),0) FROM data),'passed',(SELECT coalesce(sum(passed),0) FROM data),
  'ng',(SELECT coalesce(sum(ng),0) FROM data),'total',(SELECT count(*) FROM matches),
  'items',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY finished DESC,wo) FROM page p),'[]'),
  'pendingIssue',(SELECT count(*) FROM planning.material_requests mr WHERE mr.approved_at IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM warehouse.material_issues i WHERE i.request_id=mr.id)),
  'pendingReceipt',(SELECT count(*) FROM warehouse.material_issues i WHERE NOT EXISTS
    (SELECT 1 FROM production.material_receipts rc WHERE rc.issue_id=i.id)),
  'pendingQuality',(SELECT count(*) FROM open_units))::text
