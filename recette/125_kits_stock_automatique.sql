-- Les liaisons explicites gardent la priorité. Un établissement qui n'a jamais
-- renseigné son stock Kit(s) conserve son fonctionnement existant.
CREATE VIEW kit78_formules_effectives AS
SELECT f.venue_id,f.produit_id,f.type,f.taille,f.boisson_imposee
  FROM kit76_formules f
UNION ALL
SELECT p.venue_id,p.id,
       CASE WHEN lower(btrim(p.name))='kit mixte' THEN 'mixte' ELSE 'uniforme' END,
       LEAST(24,GREATEST(CASE WHEN lower(btrim(p.name))='kit mixte' THEN 2 ELSE 1 END,
       COALESCE((substring(p.description from '(?i)([0-9]{1,2}) boissons? par kit'))::integer,3))),
       NULL::uuid
  FROM products p JOIN categories c ON c.id=p.category_id AND c.venue_id=p.venue_id
 WHERE p.deleted_at IS NULL AND p.is_available AND c.deleted_at IS NULL AND c.is_active
   AND lower(btrim(c.name)) IN ('kit','kits','kit(s)')
   AND lower(btrim(p.name)) IN ('kit uniforme','kit mixte')
   AND EXISTS (SELECT 1 FROM kit76_boissons b WHERE b.venue_id=p.venue_id)
   AND NOT EXISTS (SELECT 1 FROM kit76_formules f WHERE f.produit_id=p.id);
