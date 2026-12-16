# Colis 68 — QR Galerie en grille, classée par catégorie

À appliquer après le colis 67. Superposer `src/` et `public/` et redéployer ensemble. Aucune migration, aucun changement DNS ou d’identifiants. Cache attendu `md-v105.43`, script `/admin/qr-gallery.js?v=130`.

- La bibliothèque officielle, les demandes et les autres listes affichent des vignettes carrées côte à côte, deux colonnes sur téléphone. La recherche et les boutons de rayon affichent les entrées déjà disponibles dans le périmètre de la session.
- Le classement d’affichage regroupe les catégories historiques équivalentes, notamment « Vins et champagnes ». Les catégories enregistrées ne sont pas écrasées, aucune entrée n’est recréée et aucune image n’est copiée. Les autres catégories existantes restent accessibles par leur propre bouton.
- Chargement paginé par 100 pour ne pas masquer les entrées plus anciennes de la galerie d’administration. Les règles de pays et de permission sont inchangées : le gestionnaire autorisé retrouve la même grille pour son périmètre. La suppression reste réservée au PDG.
- Le bouton d’import ZIP et la modification dans la fiche restent disponibles. Aucun changement au catalogue marchand, au QR de table ou aux photos stockées.

Recette Chromium avec API simulée : 101 entrées sur deux pages, classement ancien, recherche, deux colonnes mobiles et vignettes carrées, formulaire dans la carte, différences PDG/gestionnaire et bouton ZIP. Vérification syntaxique des scripts. Pas de recette PostgreSQL complète ni de déploiement production dans cette livraison.
