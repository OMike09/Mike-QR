# MikeDigital — application QR (phases 1 à 6)

Plateforme multi-établissements : menu par QR, commandes, encaissement, personnel, permissions.

- **Phase 1 — fondations** : base, authentification, permissions, isolation, commandes, PWA.
- **Phase 2 — administration** : espace PDG et gestionnaires (tableau de bord calculé, commerçants,
  gestionnaires et permissions, QR et scans, annonces, historique, personnalisation).
  Voir `RAPPORT-VALIDATION-PHASE-2.md`.
- **Phase 3 — espace marchand** : inscription autonome, validation par l'administration avec motif,
  tableau de bord réel, fiche établissement, catégories, produits (photos, prix, disponibilité),
  trois thèmes, isolation vérifiée côté serveur. Voir `RAPPORT-VALIDATION-PHASE-3.md`.
- **Phase 4 — tables et QR codes** : rubrique « Mes tables » (créer, modifier, activer/désactiver,
  archiver, libérer), numéros uniques par établissement, QR opaque par table (aperçu, téléchargement
  PNG/SVG, impression, copie du lien, régénération avec invalidation), planche PDF de tous les QR,
  statistiques de scans (bruts et visiteurs uniques). Voir `RAPPORT-VALIDATION-PHASE-4.md`.
- **Phase 5 — commandes et personnel** : réception temps réel, acceptation, refus motivé,
  préparation, service, encaissement (enregistrement puis confirmation séparée), historique,
  fiche de table, comptes du personnel et droits. Voir `RAPPORT-VALIDATION-PHASE-5.md`.
- **Phase 6 — espace client** : page publique du QR (photos, catégories, recherche, thèmes),
  panier, récapitulatif, envoi idempotent avec prix relus en base, confirmation, suivi sans compte
  par jeton secret, annulation (directe ou demandée au personnel), choix du moyen de paiement sans
  aucun paiement simulé. Voir `RAPPORT-VALIDATION-PHASE-6.md`.

## Démarrage en 5 minutes

```bash
# 1. Dépendances (Node 20+, PostgreSQL 14+)
npm ci

# 2. Base de développement
createdb mikedigital
createdb mikedigital_test          # base des tests automatisés

# 3. Configuration
cp .env.example .env               # puis renseigner DATABASE_URL, SESSION_SECRET, TOKEN_SECRET
                                   # openssl rand -hex 32  (deux fois, valeurs différentes)

# 4. Schéma + jeu de démonstration
npm run migrate                    # attendu : 12 appliquée(s), 0 déjà en place
npm run seed:demo                  # PDG, gestionnaire, 2 établissements isolés, tables, produits
node tools/seed-phase3.js          # 2 établissements marchands pour l'espace marchand (phase 3)

# 5. Lancer
npm run dev                        # http://localhost:4000
```

Tests : `npm test` — attendu **195 / 195** (177 phases 1 à 5, 18 phase 6).

## Comptes de démonstration

| Rôle | Identifiant | Mot de passe |
|---|---|---|
| PDG (administrateur général) | `pdg` | `Demo-MikeDigital-2026!` |
| Gestionnaire de plateforme (0 droit par défaut) | `gestion` | `Demo-MikeDigital-2026!` |
| Marchand — Maquis Le Baobab | `baobab` | `Demo-MikeDigital-2026!` |
| Marchand — Bar La Lagune | `lagune` | `Demo-MikeDigital-2026!` |
| Serveuse — Le Baobab | `awa.serveuse` | `Demo-MikeDigital-2026!` |
| Marchand — Maquis Le Baobab (phase 3) | `maquis.baobab` | `Demo-Marche-2026!` |
| Marchand — Restaurant Le Palmier (phase 3) | `resto.palmier` | `Demo-Marche-2026!` |

Adresses : `/` (connexion) · `/inscription/` (créer un établissement) · `/espace/` (espace marchand) ·
`/equipe/` (espace du personnel) · `/admin/` (administration) · `/reinitialiser/` (nouveau mot de passe par lien).

Le compte `awa.serveuse` montre ce que voit un serveur : `Mes tables`, `Commandes`, `Commandes
validées et payées`, `Historique des commandes`, `Mon compte`, et « Se déconnecter » en bas. Il ne
peut pas encaisser, ne peut pas confirmer un paiement, n'a pas accès à l'équipe ni au catalogue :
ces droits lui ont été **explicitement retirés**, et le serveur refuse l'appel direct à l'API.

Les QR de démonstration (phase 3) sont générés aléatoirement par `tools/seed-phase3.js` : leurs
adresses publiques s'affichent dans l'espace marchand (rubrique « Mes tables » → « Voir le QR »).
En développement, gardez `PUBLIC_BASE_URL=https://mikedigital.com` pour que les QR imprimés
pointent vers le domaine public ; le serveur refuse en production une adresse d'hébergement technique.
Ces comptes n'existent **que** dans la base de développement (`tools/seed-demo.js` refuse de s'exécuter en production).

## Tests

```bash
createdb mikedigital_test
npm test                           # 176 tests réels sur PostgreSQL, base recréée à chaque exécution
npm run test:preuves               # même chose, sortie enregistrée dans docs/PREUVES-TESTS.txt
```

Les tests utilisent **`mikedigital_test`** (variable `DATABASE_URL_TEST`), jamais la base de développement
ni celle de production.

## Recettes navigateur

```bash
npm i --no-save playwright@1.65.1     # outil de recette seulement, jamais en dépendance
node tools/recette-phase4.js          # phases 1 à 4 : tables, QR, scan, commande, libération
node tools/recette-phase5.js          # phase 5 : commandes, encaissement, équipe, espace du personnel
```

La recette de la phase 5 crée **deux établissements** et **trois comptes de personnel**, passe de
vraies commandes depuis les QR, clique sur les vrais boutons (accepter, refuser, préparer, prête,
servie, encaisser, droits, suspension) et vérifie **en base** ce qui a été écrit. Elle se nettoie
ensuite entièrement. Captures : `tools/captures-phase5/` ; bilan : `RAPPORT-VALIDATION-PHASE-5.md`.
Aucune de ces recettes ne remplace un essai sur le terrain (téléphone réel, papier imprimé).

## Sauvegardes

```bash
npm run backup                     # backups/mikedigital-<horodatage>.dump + empreinte SHA-256
```

## Documentation

| Fichier | Contenu |
|---|---|
| `docs/00-LIVRABLES-PHASE-1.md` | index des 10 livrables |
| `docs/API.md` | toutes les routes |
| `RAPPORT-VALIDATION-PHASE-1.md` | rapport de validation de la phase 1 |
| `RAPPORT-VALIDATION-PHASE-2.md` | rapport de validation de la phase 2 (tests, anomalies corrigées, limites) |
| `RAPPORT-VALIDATION-PHASE-3.md` | rapport de validation de la phase 3 |
| `RAPPORT-VALIDATION-PHASE-4.md` | rapport de validation de la phase 4 (tables et QR codes) |
| `docs/preuves-phase-4/` | captures de la recette navigateur, planche PDF, bilan JSON |
| `docs/GUIDE-DEPLOIEMENT-PHASE-2.md` | installation d'un serveur neuf, du déploiement à la mise en service |

## Sécurité — à lire avant la mise en production

1. `SESSION_SECRET` et `TOKEN_SECRET` : **différents**, 32 caractères minimum, générés aléatoirement.
2. HTTPS obligatoire (le cookie de session est `Secure` en production).
3. Le domaine actuel ne doit être basculé qu'après validation (voir `docs/10-PLAN-DEPLOIEMENT.md`).
4. Aucun mot de passe de l'ancienne application n'a été repris : la première connexion impose une réinitialisation.
