# MikeDigital — état vérifié, schéma 049 / cache md-v49

Projet complet à examiner en préproduction. Ce colis n’est pas une attestation de clôture des 38 scénarios. 421 tests automatisés ont réussi sur PostgreSQL jetable (`preuves/RECETTE-COLIS-049.txt`). Aucun déploiement ni sauvegarde de la production n’a été effectué.

## GitHub et Render

1. Extraire le ZIP et contrôler les fichiers avec `sha256sum -c MANIFEST.sha256`. Placer le contenu à la racine d’une branche de recette GitHub. Ne jamais commiter `.env`, sauvegardes ou secrets.
2. Sur Render : service Node.js 20 ou ultérieur, racine contenant `package.json`, build `npm ci --omit=dev`, commande de démarrage `npm start`, contrôle de santé `/api/health`. Configurer les variables dans Render d’après `.env.production.example`, en conservant les secrets existants si l’installation est compatible.
3. Démarrer sur une nouvelle base de recette, ou sur une copie restaurée d’une base compatible. Pour une copie, exécuter d’abord `npm run migrate:status` et contrôler noms, versions et empreintes de toutes les migrations déjà enregistrées. Ne jamais éditer `schema_migrations` pour forcer une compatibilité. Sur une base confirmée compatible, `npm run migrate` puis `npm run migrate:status` doivent converger vers 049. Le démarrage applique normalement les migrations restantes.
4. Ne pas pointer ce colis vers la base Render qui a échoué sur `base_v070_retrocompatible` avant comparaison explicite des historiques. La migration 036 de ce projet est `036_ticker.sql`. Le colis ne résout pas le problème du migrateur de cette autre branche.
5. Tester les parcours authentifiés sur ordinateur et téléphone avant promotion. La suite automatisée recrée le schéma : utiliser exclusivement `DATABASE_URL_TEST` vers une base jetable. Avant toute mise en production, conserver une sauvegarde restaurable du code et de la base.

## Fonctionnalités et limites

- Commandes et caisse : identifiant unique serveur, circuit Accepter → Servir, encaissement automatique et conservation de l’historique. Messagerie durable avec compteur et images privées ; documents PDF non livrés.
- Consignations : produits et argent en XOF, codes protégés, expiration et rotation, recherche, renouvellement motivé et annulation des dépôts erronés. WhatsApp ouvre un message prérempli et ne l’envoie pas automatiquement. Scan par caméra et recette complète de partage sur téléphone non validés.
- Stocks et dépenses : réceptions en réserve, transfert vers la vente, ajustement motivé et dépenses issues des réceptions. La référence de justificatif est facultative, mais aucun téléversement de facture ou de justificatif n’est livré.
- Fournisseurs : administration, accès limité aux fiches associées, messagerie, offres et propositions, réceptions et partage explicite d’une partie de la réserve. Les offres sont liées aux fournisseurs autorisés et portent sur un produit ; les besoins publics multiproduits et l’auto-inscription ne sont pas validés.
- Tables : affectation et partage selon permissions ; historique et filtre personnel. Notifications : Web Push configurable par VAPID, transport testé en simulation seulement. Pas de preuve de réception sur appareil réel après fermeture ; badge selon navigateur et système.
- Interface : libellés prioritaires uniformisés et réglage de police client. Pas de revue exhaustive de tous les titres ni de recette intégrale sur téléphone physique et ordinateur pour ce colis.

## Périmètre des rôles

Le PDG administre la plateforme, les comptes fournisseurs et la vue globale des consignations. Les gestionnaires restent bornés à leurs autorisations et périmètres. Marchands et personnel habilité interviennent sur leurs établissements ; les actions sensibles de consignation et de stocks contrôlent les droits côté serveur. Un fournisseur ne peut pas écrire dans la réserve ni consulter la caisse ou les ventes : seule la validation de réception par un compte habilité ajoute le stock, et le partage des soldes reste explicite et limité.
