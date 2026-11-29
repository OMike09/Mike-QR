# MikeDigital — application QR (phases 1 et 2)

Plateforme multi-établissements : menu par QR, commandes, encaissement, personnel, permissions.

- **Phase 1 — fondations** : base, authentification, permissions, isolation, commandes, PWA.
- **Phase 2 — administration** : espace PDG et gestionnaires (tableau de bord calculé, commerçants,
  gestionnaires et permissions, QR et scans, annonces, historique, personnalisation).
  Voir `RAPPORT-VALIDATION-PHASE-2.md`.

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
npm run migrate                    # attendu : 7 appliquée(s), 0 déjà en place
npm run seed:demo                  # PDG, gestionnaire, 2 établissements isolés, tables, produits

# 5. Lancer
npm run dev                        # http://localhost:4000
```

## Comptes de démonstration

| Rôle | Identifiant | Mot de passe |
|---|---|---|
| PDG (administrateur général) | `pdg` | `Demo-MikeDigital-2026!` |
| Gestionnaire de plateforme (0 droit par défaut) | `gestion` | `Demo-MikeDigital-2026!` |
| Marchand — Maquis Le Baobab | `baobab` | `Demo-MikeDigital-2026!` |
| Marchand — Bar La Lagune | `lagune` | `Demo-MikeDigital-2026!` |
| Serveuse — Le Baobab | `awa.serveuse` | `Demo-MikeDigital-2026!` |

Le QR de démonstration `http://localhost:4000/q/baobab2026` ouvre le menu de la table 1.
Ces comptes n'existent **que** dans la base de développement (`tools/seed-demo.js` refuse de s'exécuter en production).

## Tests

```bash
createdb mikedigital_test
npm test                           # 105 tests réels sur PostgreSQL, base recréée à chaque exécution
npm run test:preuves               # même chose, sortie enregistrée dans docs/PREUVES-TESTS.txt
```

Les tests utilisent **`mikedigital_test`** (variable `DATABASE_URL_TEST`), jamais la base de développement
ni celle de production.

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
| `docs/GUIDE-DEPLOIEMENT-PHASE-2.md` | installation d'un serveur neuf, du déploiement à la mise en service |

## Sécurité — à lire avant la mise en production

1. `SESSION_SECRET` et `TOKEN_SECRET` : **différents**, 32 caractères minimum, générés aléatoirement.
2. HTTPS obligatoire (le cookie de session est `Secure` en production).
3. Le domaine actuel ne doit être basculé qu'après validation (voir `docs/10-PLAN-DEPLOIEMENT.md`).
4. Aucun mot de passe de l'ancienne application n'a été repris : la première connexion impose une réinitialisation.
