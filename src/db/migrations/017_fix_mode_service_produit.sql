-- ============================================================================================
-- 017 — CORRECTIF : un produit sans mode explicite doit POUVOIR exister.
--
-- La 014 avait posé `service_mode` avec la valeur par défaut 'prepared' et une contrainte
-- n'autorisant que ('direct','prepared'). Impossible dès lors d'exprimer « ce produit suit le
-- réglage de sa catégorie » — et toute création de produit sans mode explicite échouait sur la
-- contrainte (erreur 23514), ce que le test 19 a immédiatement révélé.
--
-- On aligne le produit sur la catégorie : '' = suivre la catégorie. La valeur par défaut devient
-- '' pour ne plus jamais imposer un parcours par accident.
-- Les produits déjà créés avec 'prepared' gardent 'prepared' : comportement inchangé pour eux.
-- ============================================================================================

ALTER TABLE products DROP CONSTRAINT IF EXISTS products_service_mode_check;
ALTER TABLE products ADD CONSTRAINT products_service_mode_check
  CHECK (service_mode IN ('', 'direct', 'prepared'));

ALTER TABLE products ALTER COLUMN service_mode SET DEFAULT '';

COMMENT ON COLUMN products.service_mode IS
  'Mode de service : '''' = suivre la catégorie, direct = servi tout de suite, prepared = à préparer.';
