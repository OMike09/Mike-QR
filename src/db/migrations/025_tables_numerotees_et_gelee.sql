-- ============================================================================================
-- 025 — NUMÉRO DE TABLE LISIBLE PARTOUT, ET GELÉ SUR LA COMMANDE
--
-- Défaut constaté en production : un marchand avait nommé sa table « TABLE » (en majuscules,
-- sans numéro). Le client scannait le QR de la table 2 et lisait « TABLE » ; le serveur et le PDG
-- ne voyaient aucun numéro. La table était bien enregistrée (service_point_id), mais son NOM
-- affiché ne portait pas le numéro.
--
-- Cette migration est ADDITIVE et ne détruit rien :
--   1. elle normalise les noms de tables qui ne contiennent pas leur numéro ;
--   2. elle ajoute sur chaque commande le numéro et le libellé de table AU MOMENT DE LA COMMANDE,
--      pour que l'historique reste juste même si la table est renommée ou archivée plus tard.
-- ============================================================================================

-- ------------------------------------------------------------------ 1. Normalisation des noms
-- Règle : le nom affiché doit porter le numéro. Si le nom est vide, ou s'il ne contient pas déjà
-- son numéro (ex. « TABLE », « Terrasse », « 2 »), on réécrit « Table N » — avec le numéro sur
-- deux chiffres à partir de 1 pour rester homogène (« Table 08 »).
-- Regex compilée dans une variable : évite toute ambiguïté de priorité entre || et !~.
DO $$
DECLARE
  r record;
  motif text;
BEGIN
  FOR r IN
    SELECT id, number, label FROM service_points
     WHERE kind = 'table' AND deleted_at IS NULL AND number IS NOT NULL
  LOOP
    motif := '(^|[^0-9])' || r.number::text || '([^0-9]|$)';
    IF r.label IS NULL OR btrim(r.label) = '' OR r.label !~ motif THEN
      UPDATE service_points
         SET label = 'Table ' || lpad(r.number::text, 2, '0')
       WHERE id = r.id;
    END IF;
  END LOOP;
END
$$;

COMMENT ON COLUMN service_points.label IS
  'Nom affiché de la table. Doit contenir son numéro : le serveur le garantit à la création et '
  'à la modification (voir tables/service.js). Normalisé par la migration 025.';

-- ------------------------------------------------------------------ 2. Trace de table sur la commande
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS table_number integer,
  ADD COLUMN IF NOT EXISTS table_label text;

COMMENT ON COLUMN orders.table_number IS
  'Numéro de la table au moment de la commande. Gelé : un renommage ultérieur ne réécrit pas '
  'l''historique. NULL = commande sans table (QR général, à emporter).';
COMMENT ON COLUMN orders.table_label IS
  'Libellé de la table au moment de la commande (ex. « Table 08 »). Gelé pour la même raison.';

-- Rattrapage de l'existant : on reprend la table encore rattachée à la commande. Les commandes
-- dont la table a été supprimée gardent NULL : on n'invente pas un numéro rétroactivement.
UPDATE orders o
   SET table_number = sp.number,
       table_label = sp.label
  FROM service_points sp
 WHERE sp.id = o.service_point_id
   AND (o.table_number IS NULL OR o.table_label IS NULL);

-- Index de lecture pour les vues du service (« table 08 a commandé quoi ce soir ? »).
CREATE INDEX IF NOT EXISTS orders_venue_table_idx ON orders (venue_id, table_number);

-- ------------------------------------------------------------------ 3. Marqueur de version
-- Aucune clé de réglage ici : le comportement est garanti par le serveur, pas par une option.
-- Un marchand ne peut pas désactiver l'affichage du numéro de table.
