# MikeDigital — guide du colis de déploiement

## Nature du colis

Ce colis est une **livraison de source prête à installer et à valider en préproduction**. Il ne réalise pas le déploiement sur le site réel, ne contient pas de secrets ni de base de données et n’a modifié aucune base de production.

Il comprend l’application complète du workspace, ses migrations `001–033`, les tests `01–41`, les scripts nécessaires et ce guide. Il ne s’agit pas d’un patch Git : aucun dépôt `.git` n’est présent dans le workspace. L’archive a son manifeste de fichiers et son empreinte SHA-256 dans le workspace de livraison.

## Prérequis

- Node.js 20+ et npm.
- PostgreSQL 14+; base et utilisateur dédiés, accès TLS selon les exigences de l’hébergeur.
- Un domaine public HTTPS définitif pour `PUBLIC_BASE_URL`.
- Un proxy inverse de confiance en production. La configuration active la confiance des en-têtes proxy en environnement de production : ne pas exposer directement le port applicatif à des clients non fiables; filtrer l’accès réseau pour qu’il ne passe que par le proxy contrôlé.

## Préparer l’environnement

Configurer les variables par le gestionnaire de secrets de l’hébergeur. `.env.production.example` est un modèle à compléter, **pas** un fichier de secrets prêt à exécuter.

Variables essentielles :

- `NODE_ENV=production`;
- `DATABASE_URL` vers la base cible;
- `SESSION_SECRET` et `TOKEN_SECRET`, différents, générés aléatoirement et d’au moins 32 caractères (`openssl rand -hex 32`);
- `ACTIVATION_SECRET` dédié si `ACTIVATION_SECRET_REQUIRED=true`;
- `PUBLIC_BASE_URL` égal au domaine public réel, jamais `localhost`, une IP ou l’adresse temporaire de l’hébergeur;
- `PORT` et les options de proxy selon la plateforme; en production, le service doit être joignable uniquement à travers le proxy inverse de confiance.

Ne pas copier un `.env` local, ni publier des valeurs secrètes. Le cookie de session est sécurisé automatiquement en production.

## Installation et migrations

1. Décompresser la version dans un répertoire dédié et installer les dépendances :

   ```sh
   npm ci
   ```

2. Avant toute migration, faire une sauvegarde vérifiée de la base cible et tester la restauration sur une copie de préproduction. Aucune sauvegarde n’est incluse dans le colis.

3. Vérifier l’état du schéma :

   ```sh
   npm run migrate:status
   ```

   Cette commande est **en lecture seule** : elle affiche les versions appliquées, manquantes et les dérives d’empreinte; elle ne crée ni ne modifie le schéma. Cette propriété est couverte par `test/01-migrations.test.js`.

4. En préproduction, appliquer les migrations manquantes :

   ```sh
   npm run migrate
   npm run migrate:status
   ```

   Le moteur applique chaque migration dans une transaction, dans l’ordre, avec verrou consultatif et contrôle SHA-256. Une migration déjà appliquée ne doit jamais être réécrite. En cas d’écart, préparer une nouvelle migration corrective.

5. Le serveur applique les migrations au démarrage par défaut. Si l’exploitation exige une migration manuelle, définir `AUTO_MIGRATE=false` pour le processus serveur, exécuter `npm run migrate` lors de la fenêtre de changement, vérifier avec `npm run migrate:status`, puis démarrer le service.

## Vérifications en préproduction

- Contrôler `GET /api/health` : `data.ok` doit être vrai et le schéma annoncé à jour.
- Tester une connexion d’administration, un compte Marchand et un compte Équipe; vérifier les droits et l’isolation entre établissements.
- Vérifier les parcours métier concernés par la livraison, notamment commandes, tables/QR, stocks, annonces, approvisionnement, consignation et maintenance.
- Vérifier les écrans mobiles et le cache PWA (`md-v18`). Les appels `/api/` ne sont jamais servis depuis le cache.
- Vérifier chaque déconnexion : **Annuler**, Échap ou fermeture de la confirmation ne doit pas fermer la session; seule l’action positive la révoque.

Pour une base neuve sans administrateur principal, après migration seulement :

```sh
node tools/creer-proprietaire.js --identifiant <identifiant> --nom "<Nom du responsable>"
```

Le mot de passe est saisi de façon masquée et son changement est imposé à la première connexion. Ne pas lancer `seed:demo`, `seed:phase2`, `seed:phase3` ou `seed:pret` en production.

## Tests automatisés — base jetable uniquement

```sh
DATABASE_URL_TEST='postgres://…/mikedigital_test' npm test
```

**La suite supprime et recrée le schéma `public` de la base indiquée. Ne jamais la faire pointer vers la base de production.** Le résultat de la livraison est archivé dans `preuves/PREUVES-TESTS-FINALE.txt`.

## Mise en production et retour arrière

Le passage en production reste une décision distincte, à planifier après approbation de la préproduction. Avant cette étape : sauvegarde vérifiée, fenêtre de maintenance validée, secrets contrôlés, migrations examinées et procédure de restauration disponible. Il n’y a pas de migration « down » automatique; le retour arrière doit suivre la procédure de l’hébergeur et de la base, ou une migration corrective.

## Éléments exclus

Aucun `.env` actif, mot de passe réel, dump/base locale, sauvegarde, `node_modules`, cache, capture d’écran ou fichier de résultat navigateur n’est inclus. Les dumps et exports d’audit locaux sont exclus. `.env.example` reste le modèle de développement; pour la production, utiliser le modèle distinct `.env.production.example` et le gestionnaire de secrets.
