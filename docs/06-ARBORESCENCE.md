# Livrable 4 — Arborescence des fichiers

```
mikedigital/
├── package.json                 scripts : start, dev, migrate, seed:demo, backup, test
├── .env.example                 toutes les variables d'environnement (aucun secret réel)
├── .gitignore                   ignore .env, backups/, node_modules
├── LIRE-MOI.md                  démarrage en 5 minutes
│
├── src/
│   ├── config.js                lecture + validation des variables d'environnement
│   ├── server.js                composition : config → pool → services → routes → statiques
│   │
│   ├── http/
│   │   └── http.js              routeur, JSON ≤ 1 Mo, cookies signés, erreurs typées, en-têtes
│   │
│   ├── db/
│   │   ├── pool.js              pool PostgreSQL, helper withTransaction()
│   │   ├── migrate.js           exécuteur de migrations versionnées (checksum, verrou)
│   │   └── migrations/
│   │       ├── 001_fondations.sql                  domaines, rôles, permissions, réglages
│   │       ├── 002_utilisateurs_etablissements.sql users, sessions, jetons, établissements
│   │       ├── 003_catalogue_et_tables.sql         catégories, produits, tables, occupations
│   │       ├── 004_qr_commandes_paiements.sql      QR, commandes, paiements, audit, plans
│   │       └── 005_donnees_reference.sql           7 rôles, 29 permissions, 3 plans
│   │
│   ├── modules/                 ← 11 modules métier, un dossier par domaine
│   │   ├── auth/                service.js (connexion, reset, mot de passe), sessions.js
│   │   ├── permissions/         catalog.js (référentiel), service.js (évaluation par requête)
│   │   ├── security/            passwords.js (bcrypt coût 12, politique de mot de passe)
│   │   ├── users/               (rattaché aux routes admin pour cette phase)
│   │   ├── venues/              service.js (venueAccess, listVenues, getVenueOr404)
│   │   ├── catalog/             service.js (produits, catégories, anti-doublon)
│   │   ├── qr/                  service.js (codes publics, rotation, résolution)
│   │   ├── tables/              service.js (numérotation serveur, occupation)
│   │   ├── orders/              service.js (commandes, idempotence, paiements)
│   │   ├── payments/            (dans orders/service.js pour cette phase)
│   │   ├── notifications/       (table prête — phase fonctionnelle)
│   │   ├── stats/               (permission prête — phase fonctionnelle)
│   │   ├── admin/               (routes dans src/routes/admin.routes.js)
│   │   └── audit/               service.js (journal immuable)
│   │
│   ├── routes/
│   │   ├── auth.routes.js       /api/auth/*
│   │   ├── venues.routes.js     /api/venues/* (établissements, personnel, tables, catalogue)
│   │   ├── operations.routes.js tables, QR, commandes, paiements, public
│   │   └── admin.routes.js      /api/admin/* (comptes, droits, sessions, journal)
│   │
│   └── pwa/
│       └── manifest.json        source du manifeste publié dans public/
│
├── public/                      ← tout ce que le navigateur télécharge
│   ├── index.html               connexion (bouton Afficher/Masquer)
│   ├── espace.html / espace.js  espace minimal après connexion
│   ├── mot-de-passe-oublie.html / .js
│   ├── q.html / menu.js         menu client servi sous /q/<code>
│   ├── offline.html             page hors ligne
│   ├── app.js                   logique de connexion, réseau, mise à jour PWA
│   ├── styles.css               feuille unique (aucun CDN)
│   ├── manifest.webmanifest     installation iPhone / Android / ordinateur
│   ├── sw.js                    service worker (API jamais mise en cache)
│   ├── assets/
│   └── icons/                   icônes 192, 512, masquable, apple-touch, favicon, SVG
│
├── tools/
│   ├── seed-demo.js             jeu de démonstration (2 établissements isolés)
│   └── backup.js                dump + empreinte SHA-256 + manifeste + rétention
│
├── test/                        ← 60 tests réels sur une base dédiée
│   ├── helpers.js               base mikedigital_test, serveur éphémère, client cookies
│   ├── 01-migrations.test.js    4 tests
│   ├── 02-auth.test.js          9 tests
│   ├── 03-permissions.test.js   5 tests
│   ├── 04-isolation.test.js     6 tests
│   ├── 05-commandes.test.js     12 tests
│   ├── 06-securite.test.js      10 tests
│   ├── 07-sauvegarde.test.js    4 tests
│   └── 08-pwa.test.js           10 tests
│
├── docs/                        ← 10 livrables + preuves
│   ├── 01-ARCHITECTURE.md
│   ├── 02-CHOIX-TECHNOLOGIQUES.md
│   ├── 03-SCHEMA-BDD.md
│   ├── 04-ROLES-PERMISSIONS.md
│   ├── 06-ARBORESCENCE.md
│   ├── 07-PLAN-MIGRATION.md
│   ├── 08-RAPPORT-SAUVEGARDE.md
│   ├── 09-PLAN-SECURITE.md
│   ├── 10-PLAN-DEPLOIEMENT.md
│   ├── API.md
│   ├── PREUVES-TESTS.txt        sortie brute de la suite (60/60)
│   └── capture-*.png            captures réelles (connexion, bouton afficher, menu, commande)
│
├── audit/                       ← sauvegardes de l'ANCIENNE base (jamais modifiée)
│   ├── legacy-oymike_m15-2026-11-29.dump
│   ├── legacy-donnees-2026-11-29.sql
│   └── SAUVEGARDE-SHA256.txt
└── backups/                     ← sauvegardes de la NOUVELLE base (créé à l'exécution)
```

## Règles de rangement

- Un module ne parle jamais directement au HTTP : il reçoit des identifiants déjà validés.
- Une route ne contient pas de SQL métier : elle valide l'accès puis appelle un module.
- Le front ne contient aucune règle de droit : il reflète une réponse serveur.
- Les migrations ne sont **jamais** modifiées après application (empreinte vérifiée au démarrage).
