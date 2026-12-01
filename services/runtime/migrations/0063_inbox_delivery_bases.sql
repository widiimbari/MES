-- The first event fixes the message identity and content, not its sole basis for access.
-- Read existing dispatch/link rows in place so previously delivered IDs and marks survive.
CREATE OR REPLACE VIEW portal.inbox AS
 SELECT d.*,m.read_at,NULL::uuid rule_id,NULL::text menu,NULL::text source,NULL::text object_key,NULL::text priority,NULL::jsonb value,NULL::uuid[] matched_rule_ids
 FROM portal.deliveries d LEFT JOIN portal.read_marks m ON m.user_id=d.user_id AND m.event_id=d.id
 UNION ALL SELECT e.id,e.event,e.created_at,NULL::uuid,o.order_id,e.site_id,l.user_id,e.initial_targets->>l.user_id::text,'information',m.read_at,e.rule_id,e.menu,e.source,e.object_key,e.priority,e.value,
 ARRAY(SELECT DISTINCT a.rule_id FROM portal.rule_personal_link k JOIN portal.events a ON a.id=k.event_id WHERE k.message_id=e.id AND k.user_id=l.user_id ORDER BY a.rule_id)
 FROM portal.rule_personal_link l JOIN portal.events e ON e.id=l.event_id AND l.message_id=e.id JOIN portal.rule_dispatch d ON d.event_id=e.id
 CROSS JOIN LATERAL portal.history_observation(e,d)o LEFT JOIN portal.read_marks m ON m.event_id=e.id AND m.user_id=l.user_id
 WHERE portal.rule_can_read(l.user_id,o) AND EXISTS (
   SELECT FROM portal.rule_personal_link k JOIN portal.events a ON a.id=k.event_id
   JOIN portal.rule_dispatch basis ON basis.event_id=k.event_id
   CROSS JOIN LATERAL portal.rule_targets(basis.config,o,a.event='rule.escalated') t
   WHERE k.message_id=e.id AND k.user_id=l.user_id
     AND (a.site_id,a.source,a.object_key,a.event)=(e.site_id,e.source,e.object_key,e.event)
     AND (basis.order_id IS NULL OR basis.order_id=o.order_id)
     AND (basis.config->>'recipient' IN ('pic','assigned_role') OR basis.owner_id IS NOT DISTINCT FROM o.owner_id)
     AND t.user_id=k.user_id AND t.reason=a.initial_targets->>k.user_id::text
 );
