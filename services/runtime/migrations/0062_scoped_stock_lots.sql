-- Explicit site-scoped register read. Never add this to an existing role or global grant.
INSERT INTO mes.permissions(code,description) VALUES ('warehouse.stock.read','Read current stock at each explicitly assigned site');

CREATE FUNCTION portal.stock_rows(who uuid) RETURNS TABLE(site_id smallint,lot_code text,material text,location text,uom text,on_hand numeric,reserved numeric,available numeric)
LANGUAGE sql STABLE AS $$
 WITH stock_sites AS (
   SELECT DISTINCT g.site_id FROM portal.account a JOIN mes.users u ON u.id=a.user_id AND u.active
   JOIN mes.user_role_scopes g ON g.user_id=a.user_id AND g.line_id IS NULL AND g.station_id IS NULL AND g.revoked_at IS NULL
   JOIN mes.role_permissions rp ON rp.role_id=g.role_id JOIN mes.permissions p ON p.id=rp.permission_id
   WHERE a.user_id=who AND a.enabled AND p.code='warehouse.stock.read'
 ) SELECT b.site_id,l.lot_code,l.material,l.location,m.uom,l.on_hand,l.reserved,l.on_hand-l.reserved
 FROM portal.lot_site b JOIN warehouse.stock_lots l USING(lot_code) JOIN warehouse.materials m ON m.code=l.material
 WHERE b.verified_until>now() AND (b.site_id IN (SELECT site_id FROM stock_sites) OR
    (m.active AND lower(m.uom)='pcs' AND portal.has_perm(who,b.site_id,'notification.stock.read')))
$$;
