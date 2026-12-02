# Colis de déploiement — lots 1 à 3

## État

Colis source prêt pour **installation en préproduction et déploiement après validation**. Aucun déploiement, accès à la production ou changement de base de production n’a été effectué.

- Projet complet cumulant les lots 1, 2 et 3, code serveur et interfaces.
- Migrations versionnées `001–028` incluses; les lots stock utilisent notamment `026–028`.
- Validation locale : **359 tests réussis, 0 échec**. La suite reconstruit son schéma de test : elle ne doit jamais viser la base de production.
- L’alerte de rupture est une notification dans l’application, conservée par destinataire jusqu’à acquittement; ce n’est ni un SMS, ni un e-mail, ni une notification push.

## Ce que l’archive exclut

Aucun `.env` actif, compte ou mot de passe de démonstration, dump/base de données, sauvegarde locale, capture, preuve navigateur ni `node_modules` n’est inclus. L’archive fournit un modèle `.env.example` de production avec les valeurs sensibles laissées vides, ainsi qu’une version de `package.json` sans commandes de seed/recette de démonstration. Les tests inclus contiennent des identifiants et mots de passe fictifs réservés aux fixtures; ne pas les réutiliser hors d’une base de test jetable.

## Préparation du serveur

Prérequis : Node.js 20 ou plus récent et PostgreSQL 14 ou plus récent.

1. Décompresser l’archive dans un répertoire de version.
2. Installer les dépendances :

   ```sh
   npm ci
   ```

3. Fournir les variables d’environnement via le gestionnaire de secrets de l’hébergeur (ne pas committer `.env`) :
   - `NODE_ENV=production`
   - `DATABASE_URL` vers la base cible, avec TLS et un utilisateur PostgreSQL dédié
   - `SESSION_SECRET` et `TOKEN_SECRET` différents, générés aléatoirement et d’au moins 32 caractères
   - `PUBLIC_BASE_URL` avec le domaine public réel, jamais localhost ni l’adresse de prévisualisation
   - exposer l’application derrière un reverse proxy de confiance (en production, l’application fait confiance aux en-têtes transmis par le proxy)
   - `PORT` selon les exigences de l’hébergeur

   Le fichier `.env.example` est un modèle de production volontairement incomplet : renseigner ses champs vides via le gestionnaire de secrets, ne pas le lancer tel quel et ne jamais le committer avec des secrets.

## Séquence de mise en service recommandée

1. Effectuer et vérifier une sauvegarde récente de la base de production. **Aucune sauvegarde n’est incluse dans le colis.**
2. Restaurer une copie de production en préproduction et appliquer le colis à cette copie en premier.
3. Contrôler l’état du schéma puis appliquer les migrations manquantes en préproduction :

   ```sh
   npm run migrate:status
   npm run migrate
   npm run migrate:status
   ```

   L’outil de migration saute les versions déjà appliquées et signale une empreinte différente; ne jamais modifier une migration déjà appliquée.
4. Exécuter la suite uniquement contre une base de test dédiée et jetable :

   ```sh
   DATABASE_URL_TEST='postgres://…/mikedigital_test' npm test
   ```

   `freshDatabase()` supprime puis recrée le schéma `public` de cette base. **Ne jamais donner à `DATABASE_URL_TEST` l’URL de production.**
5. Vérifier en préproduction : connexion PDG, onglet Stocks, création d’un produit, commande qui épuise le stock, affichage de l’alerte dans l’espace du personnel, acquittement et affichage mobile.
6. Si la base cible neuve n’a pas encore de PDG, créer le compte initial après migration avec `node tools/creer-proprietaire.js --identifiant <identifiant> --nom "<Nom>"`; le mot de passe est saisi masqué et le changement sera imposé à la première connexion. Ne pas lancer de script de seed de démonstration en production.
7. Après validation et fenêtre de changement approuvée, répéter la sauvegarde vérifiée, installer la version, appliquer les migrations manquantes à la base de production, puis redémarrer et effectuer les contrôles de santé. Garder la procédure de retour arrière de l’hébergeur et de la base prête avant l’opération.

## Limites et approbation

Le colis ne contient pas de clé, d’URL de production, de données clients ou de compte PDG. La mise en production exige les secrets et l’accès à l’hébergeur fournis par l’opérateur, ainsi que son approbation de la fenêtre de déploiement.
