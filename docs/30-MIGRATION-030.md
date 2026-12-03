# Migration 030 — déploiement, vérification et retour arrière

**Fichier :** `src/db/migrations/030_modules_manquants.sql`  
**Nature :** migration additive, exécutée dans une transaction par `npm run migrate`.  
**État de validation :** testée sur schéma vierge et sur un schéma 029 peuplé en base locale; aucune application en production n’est attestée par ce document.

## Contenu et effets attendus

La migration ajoute notamment :

- `venues.max_merchants` (valeur par défaut `1`; le propriétaire est compté automatiquement) et `venue_merchant_accounts` pour les rattachements Marchand;
- les structures de maintenance, d’historique d’attribution des tables, d’achats/réserve/transferts et de consignation;
- les champs de placements et de fréquence des annonces ainsi que le journal public d’impressions/clics;
- des réglages de présentation de la caisse et des quantités, et des permissions supplémentaires.

Elle n’efface ni ne réécrit les commandes, les paiements, le stock, les annonces ou les reçus existants. Elle élargit aussi la contrainte d’audience des annonces; les valeurs précédemment admises restent valides. Plusieurs structures de cette migration sont préparatoires : leur présence dans la base ne signifie pas que le service, l’API ou l’interface correspondants soient prêts.

## Préparation (production ou préproduction)

1. Déployer d’abord en préproduction et confirmer que la base est bien au plus à la version 029, ou vérifier soigneusement la liste des migrations restantes avec `npm run migrate:status`.
2. Arrêter les déploiements concurrents et planifier une fenêtre sans écritures métier pendant la migration et le contrôle initial.
3. Vérifier que `DATABASE_URL` pointe vers l’environnement voulu. Réaliser un dump PostgreSQL cohérent, chiffré et conservé hors de la machine applicative, par exemple :

   ```sh
   pg_dump --format=custom "$DATABASE_URL" --file="mikedigital-avant-030-$(date +%F-%H%M).dump"
   ```

   Vérifier que le fichier est lisible (`pg_restore --list ...`) et que la procédure de restauration a été répétée sur une base isolée. Ne pas publier la chaîne `DATABASE_URL` ni le dump.

4. Vérifier les journaux applicatifs et la disponibilité PostgreSQL, puis lancer les tests de migration et les tests métier sur la préproduction.

## Application

Depuis la version de l’application contenant la migration :

```sh
npm run migrate:status
npm run migrate
npm run migrate:status
```

Le second contrôle doit montrer `030_modules_manquants.sql` appliquée sans dérive d’empreinte. Le moteur applique chaque fichier dans une transaction et annule intégralement une migration qui échoue. Ne jamais modifier un fichier de migration déjà appliqué; ajouter une nouvelle migration versionnée pour toute évolution ultérieure.

Après application, vérifier au minimum :

- l’état de santé de l’application et l’absence d’erreurs PostgreSQL dans les journaux;
- la présence de `venues.max_merchants`, `venue_merchant_accounts` et `table_assignments`;
- la conservation des enregistrements métier antérieurs;
- sur un établissement de test, le quota Marchand propriétaire inclus, le rattachement, la suspension/réactivation/retrait et l’accès du compte lié;
- sur une table de test, l’attribution/réattribution à un serveur et l’historique conservé.

Les tests automatisés concernés sont `test/01-migrations.test.js`, `test/36-quotas-marchands.test.js` et `test/37-attribution-tables.test.js`. Les tests locaux ne remplacent pas une recette de préproduction avec les rôles et données représentatifs.

## Retour arrière

Il n’y a **pas de migration descendante automatique**. Les objets ajoutés et les nouveaux champs doivent être conservés afin de ne pas perdre les données créées après le déploiement. Si une régression applicative impose un retour immédiat, revenir au code applicatif précédent tout en gardant le schéma 030, puis corriger avec une nouvelle migration en avant.

Ne restaurer le dump complet qu’en situation maîtrisée, après décision de l’exploitant et en connaissance des écritures qui seraient perdues depuis sa création. Après toute écriture sur les nouvelles tables, une restauration complète peut supprimer ces données; privilégier alors un correctif applicatif ou une migration corrective. La transaction protège contre une migration 030 qui échoue en cours d’exécution, mais ne remplace pas le dump préalable.
