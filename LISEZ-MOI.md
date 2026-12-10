# Klean Services — correctif de régularisation avant activation

À appliquer uniquement sur le colis Klean Services déjà en ligne (référence révision `43c5cfe52885`, version statique `md-v104.15`, migration 72), ou sa copie de recette. Le ZIP contient cinq fichiers d'application, pas le projet complet. Conservez les chemins relatifs et sauvegardez la révision avant remplacement. Aucune nouvelle migration, aucune variable d'environnement, aucune activation du multipays. Ne pas lancer de SQL de modification.

1. Décompresser le ZIP en gardant les dossiers `src` et `public`. Vérifier les empreintes : `sha256sum -c MANIFEST.sha256`.
2. Sur une copie de la révision de référence, intégrer les cinq fichiers d'application. Déployer. Vérifier `/api/health` : état OK, migration 72, cache `md-v104.16`. Vérifier `/api/public/registration/options` : `countryRequired:false` à ce stade.
3. En PDG, dans Administration → Gestionnaires, ouvrir « Régularisation avant activation multipays ». Commencer par les Gestionnaires, puis les Marchands et établissements, puis les anciennes images. Ne choisir un pays que sur la base d'une vérification. Le retrait d'un rattachement incompatible doit être décidé explicitement ; ne pas le cocher par défaut. Pour une image en attente, le rattachement ne la publie pas.
4. Rejouer l'inventaire SQL en lecture seule et relever ce qui reste. Ne pas activer le multipays sans validation distincte.

Preuves locales : 11 tests API/PWA réussis ; Chromium à 390 et 1280 px : contrôle du choix explicite, refus de conflit, retrait confirmé, attribution d'image sans publication, rechargement et vérification PostgreSQL. Rien n'a été changé sur Render, Neon ou le site réel pendant ces essais.

Retour : redéployer le commit précédent si l'écran provoque un incident. Un retour de code n’annule pas les choix de pays déjà enregistrés et audités ; ne pas restaurer une base de production sans plan de reprise.
