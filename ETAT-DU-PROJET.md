# État du projet — prototype à valider

**Ne pas déployer en production en l'état.** Ce projet a été reconstitué à partir des ressources publiques visibles du site, pas du code source privé ni du schéma de la base de production. La compatibilité, notamment des migrations et des données existantes, n'est pas démontrée. Sauvegarder et travailler d'abord sur une copie isolée.

## Vérification

Dernier `npm test` : 38 tests sur 38 réussis sur serveur local et base PGlite isolée. Ces scénarios ne couvrent pas tous les cas et ne remplacent pas un audit de sécurité, des tests navigateur ni une validation sur PostgreSQL de production. Le test Web Push vérifie la configuration et l’abonnement simulé, pas la réception sur appareil réel.

Les flux fournisseur/livraison ont passé les scénarios automatisés prévus ; les interfaces, les autres incompatibilités éventuelles, les permissions et les transitions financières et de stock restent à auditer. Le formulaire d'achat accepte actuellement une seule ligne et exige un total divisible par le nombre d'unités.

## Exécution locale de démonstration

Node.js 18 ou supérieur : `npm ci`, puis `npm start` ; ouvrir le port affiché. Sans `DATABASE_URL`, la base locale PGlite est enregistrée sous `data/pgdata`. Sur une base vide, des comptes de démonstration sont créés ; par exemple `pdg` et `baobab`, mot de passe `MikeDigital@2026!`. Ces identifiants publics ne doivent jamais servir en production.

## Précautions avant tout déploiement

- Obtenir le véritable code source et le schéma actuel ; auditer les migrations sur une copie, vérifier les sauvegardes et prévoir une procédure de retour arrière.
- Tester les interfaces en navigateur et sur PostgreSQL réel et faire auditer sécurité, isolation multi-établissements, stock et paiements.
- Utiliser une base PostgreSQL persistante, des secrets propres et forts et une stratégie d'initialisation sécurisée. Le stockage local de Render est éphémère ; le fichier `render.yaml` seul ne configure pas une base persistante. L'amorçage sur base vide crée actuellement des comptes de démonstration : revoir ce comportement avant exposition publique.
- Configurer et tester les notifications Web Push et HTTPS dans l'environnement réel.
