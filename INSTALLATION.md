# Colis 69 — Bibliothèque officielle et boutons de classement

Correctif après le colis 68. Superposer `public/`, redéployer. Aucun changement de base de données, d’API, de DNS ni de droits. Version de galerie attendue `v131`, cache `md-v105.44`.

- L’onglet Bibliothèque officielle s’ouvre par défaut. Les onglets de validation, refus et retrait restent accessibles. Lors d’un changement d’onglet, les filtres sont réinitialisés afin de ne pas masquer les images du nouvel onglet.
- Chaque catégorie a un bouton bordé, un compteur séparé et un état sélectionné bleu. Actualiser recharge depuis le serveur les images déjà présentes dans le périmètre autorisé. Le regroupement est visuel : pas de réimportation et aucune modification de catégories en base. Les noms connus des anciens lots aident à classer les fiches à catégorie générique ; le reste garde sa catégorie.
- Les photos restent en grille carrée, l’import ZIP et l’éditeur dans la fiche restent en place.

Recette Chromium, API simulée : bibliothèque ouverte directement, 101 entrées chargées sur deux pages, anciennes catégories, recherche, rendu mobile, droits PDG/gestionnaire, distinction file de validation vide / bibliothèque, actualisation avec une entrée en plus. Aucune modification en production.
