-- ============================================================================================
-- 009 — image d'une catégorie.
-- Les produits possédaient déjà `image_url` ; les catégories non. On ajoute la colonne plutôt que
-- de réutiliser `description` ou `settings` : une image a sa place, et la contrainte de type
-- s'applique aux deux.
-- ============================================================================================

ALTER TABLE categories ADD COLUMN IF NOT EXISTS image_url text NOT NULL DEFAULT '';
COMMENT ON COLUMN categories.image_url IS 'Référence /api/media/<id> — jamais un chemin de fichier local.';
COMMENT ON COLUMN products.image_url  IS 'Référence /api/media/<id> — jamais un chemin de fichier local.';
