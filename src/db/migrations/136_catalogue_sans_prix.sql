-- NULL indique « prix non renseigné », distinct d'un prix saisi à zéro.
-- Aucun produit existant n'est modifié et aucun ancien catalogue n'est prérempli.
ALTER TABLE products ALTER COLUMN price_xof DROP NOT NULL;
