# MikeDigital — guide du projet

Application web multi-établissements : menu public par QR, commandes, espace Marchand, espace Équipe et administration de plateforme.

## État de la livraison source

- Node.js **20 ou plus récent**; PostgreSQL **14 ou plus récent**.
- Migrations SQL versionnées : `src/db/migrations/001` à `033`.
- Suite automatisée : fichiers `test/01` à `test/41`; le dernier relevé est dans `preuves/PREUVES-TESTS-FINALE.txt` et le bilan dans `VERIFICATION-FINALE-MODULES-1-12.md`.
- La version actuelle du cache statique PWA est `md-v18`.
- Le dossier ne contient pas d’historique Git. Le colis livré est donc une copie complète de la source présente, et non un diff Git.

## Démarrage local

```sh
npm ci
createdb mikedigital
createdb mikedigital_test
cp .env.example .env
# Vérifier DATABASE_URL dans .env pour la base locale
npm run migrate
npm run seed:demo       # données fictives de développement seulement
npm run dev              # http://localhost:4000
```

`npm run seed:phase3` ajoute des données fictives complémentaires pour les essais de l’espace Marchand. **Ne lancer aucun seed de démonstration en production.**

## Tests — attention à la base utilisée

```sh
DATABASE_URL_TEST='postgres://postgres:postgres@127.0.0.1:5432/mikedigital_test' npm test
```

Les helpers de tests suppriment puis recréent le schéma `public` de la base désignée par `DATABASE_URL_TEST`. Utiliser exclusivement une base de test jetable; **ne jamais lancer `npm test` avec une URL de développement partagé ou de production**. La suite est sérielle et couvre les tests `01` à `41`.

Pour enregistrer une nouvelle sortie de test :

```sh
DATABASE_URL_TEST='postgres://…/mikedigital_test' npm run test:preuves
```

## Documentation importante

- `COLIS-DE-DEPLOIEMENT.md` — préparation et mise en service contrôlée.
- `VERIFICATION-FINALE-MODULES-1-12.md` — bilan de couverture, déconnexion, tests et limites de la revue.
- `.env.production.example` — modèle de variables de production, valeurs secrètes vides.
- `src/db/migrations/` — historique versionné; ne jamais réécrire une migration déjà appliquée.
- `RAPPORT-VALIDATION-PHASE-*.md` — rapports historiques des phases initiales; leurs nombres de tests décrivent leur date et sont remplacés pour l’état courant par le bilan final.

## Configuration de production

Ne pas utiliser `.env.example` tel quel en production : il est destiné au développement local. Fournir les secrets via le gestionnaire de secrets de l’hébergeur, utiliser un `PUBLIC_BASE_URL` public réel et HTTPS, et suivre `COLIS-DE-DEPLOIEMENT.md`. Le compte principal initial se crée avec `tools/creer-proprietaire.js`; il n’est pas créé par un seed au démarrage.
