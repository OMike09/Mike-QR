# Phase 1 — Fondations techniques : liste des 10 livrables

| # | Livrable demandé | Fichier | Contenu |
|---|---|---|---|
| 1 | Schéma d'architecture | `docs/01-ARCHITECTURE.md` | Vue d'ensemble, trois couches, flux d'une requête authentifiée, état des 11 modules. |
| 2 | Choix technologiques justifiés | `docs/02-CHOIX-TECHNOLOGIQUES.md` | 14 décisions avec alternatives écartées, volumétrie, points de vigilance. |
| 3 | Schéma de base de données | `docs/03-SCHEMA-BDD.md` | Principes, diagramme des relations, 28 tables, index, intégrité portée par la base. |
| 4 | Arborescence des fichiers | `docs/06-ARBORESCENCE.md` | Arbre complet commenté, règles de rangement. |
| 5 | Rôles et permissions | `docs/04-ROLES-PERMISSIONS.md` | 7 profils, 29 permissions, matrice, mécanique d'évaluation, preuves de tests. |
| 6 | Plan de migration | `docs/07-PLAN-MIGRATION.md` | Constats d'audit, correspondance ancien→nouveau, doublons, mots de passe, déroulé en 9 étapes. |
| 7 | Rapport de sauvegarde | `docs/08-RAPPORT-SAUVEGARDE.md` | Sauvegarde de l'ancienne base (empreintes), outil de sauvegarde, **restauration testée**, procédure. |
| 8 | Plan de sécurité | `docs/09-PLAN-SECURITE.md` | Authentification, autorisations, données, applicatif, journalisation, risques résiduels. |
| 9 | Plan de déploiement | `docs/10-PLAN-DEPLOIEMENT.md` | Environnements, DNS, préparation serveur, mise en service en 9 étapes, retour arrière, exploitation. |
| 10 | Liste des tables et relations | `docs/05-TABLES-RELATIONS.md` | Export réel : 28 tables, 268 colonnes, 49 clés étrangères, 73 index. |

Documents complémentaires :

- `docs/API.md` — spécification de toutes les routes (accès, paramètres, statuts, codes d'erreur).
- `docs/PREUVES-TESTS.txt` — sortie brute de la suite de tests (60/60).
- `docs/capture-*.png` — captures réelles de l'application en fonctionnement.
- `RAPPORT-VALIDATION-PHASE-1.md` — rapport de validation final (à la racine).
