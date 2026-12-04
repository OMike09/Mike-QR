# MikeDigital — colis de démonstration et de travail

Ce colis rassemble le code du prototype, les interfaces, le serveur, les migrations, la configuration d'exemple et les tests. **Il ne s'agit pas d'une mise à jour vérifiée du site existant : ne pas le déployer en production en l'état.** Le code source privé et la base de production n'ont pas été fournis ; leur compatibilité ne peut pas être garantie.

## Contenu

- `public/` : interfaces Client QR, Marchand, Équipe, Fournisseur et Administration.
- `src/` : serveur Express, routes API, base de données et services.
- `migrations/` : scripts de création et évolution de la base du prototype.
- `tests/audit-complet-38.js` : suite de scénarios HTTP sur une base PGlite isolée.
- `package.json`, `package-lock.json` : dépendances et commandes Node.js.
- `render.yaml`, `.env.example` : exemples de configuration, à adapter et auditer.
- `ETAT-DU-PROJET.md` : bilan des vérifications et limitations.

## Lancer localement

Prérequis : Node.js 18 ou supérieur et npm. Dans le répertoire décompressé :

```sh
npm ci
npm test
npm start
```

Ouvrir `http://localhost:3000`. Sans `DATABASE_URL`, le prototype crée une base PGlite locale dans `data/pgdata`. Cette base et `node_modules/` ne sont pas inclus dans le colis. Sur une base vide, des données et comptes de démonstration sont créés, notamment `pdg` et `baobab` avec le mot de passe `MikeDigital@2026!`. Ces comptes et ce mot de passe ne doivent jamais être exposés en production.

Pour visualiser le menu client de démonstration : `http://localhost:3000/q/BAOBAB-T01`.

## Vérifications effectuées

Les 38 scénarios de la suite fournie réussissent sur une base PGlite isolée ; la syntaxe des fichiers JavaScript a été contrôlée. Ces tests ne couvrent pas l'ensemble des comportements. Ils ne constituent ni une validation de l'interface dans un navigateur, ni un test de notifications sur un appareil réel, ni un audit de sécurité, ni un test sur la base PostgreSQL du site existant.

## Avant une mise en production

1. Obtenir les sources et le schéma réels du site, sauvegarder la base et vérifier chaque migration sur une copie ; prévoir un retour arrière.
2. Auditer et corriger les permissions, la sécurité, la gestion des paiements, des stocks et des données personnelles ; tester les interfaces et notifications sur les appareils ciblés.
3. Revoir entièrement l'initialisation : le programme crée plusieurs comptes de démonstration avec un même mot de passe sur une base vide, y compris avec le mot de passe initial défini par variable d'environnement. Ne pas utiliser cette initialisation pour des comptes réels.
4. Utiliser une base PostgreSQL persistante, des sauvegardes, une configuration HTTPS et des secrets uniques. `render.yaml` ne provisionne pas de base persistante : le stockage local Render est éphémère.
5. L'achat de stock gère actuellement une seule ligne et requiert un total divisible par le nombre d'unités. Vérifier que cette contrainte convient au métier.
