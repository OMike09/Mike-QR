# MikeDigital — maintenance et annonces

Ce colis complet remplace le précédent ZIP. Il comprend le code client et serveur, les migrations `001–036`, le manifeste SHA-256 et les preuves de vérification. Aucun changement en production n’a été réalisé.

## Déployer en préproduction

1. Sauvegarder la base cible et vérifier la restauration. Configurer les secrets avec `.env.production.example` comme référence ; ne pas utiliser les valeurs de développement.
2. Décompresser le ZIP et entrer dans `mikedigital`. Vérifier `sha256sum -c MANIFEST-COLIS.sha256`.
3. Exécuter `npm ci`, puis `npm run migrate:status`, `npm run migrate` et `npm run migrate:status`. Démarrer avec `npm start`. `/api/health` doit annoncer la migration `036` et le cache `md-v20`.
4. Vérifier **Annonces** puis **Maintenance** avec des comptes de préproduction. Les fenêtres existantes restent en mode avis : aucune coupure n’est activée par la migration. La bande défilante ne s’affiche qu’après publication d’une version activée et à l’intérieur de la plage de ses messages.

## Annonces

L’option Annonces conserve les campagnes existantes et ajoute une bande défilante sur l’accueil public. Aperçus téléphone et ordinateur, brouillon privé, animation horizontale ou fondu, sens, position, couleurs, typographie, pause au toucher/survol et prise en compte des préférences d’animation. Un message peut avoir un lien, une image, une priorité et des dates. Enregistrer ne publie pas ; une restauration de version alimente le brouillon avant republication. Les petits téléversements acceptent PNG/JPEG/WebP jusqu’à 100 ko.

## Maintenance

Créer une fenêtre, sélectionner « Maintenance bloquante », définir la période et les cibles, puis enregistrer. La fenêtre applique un refus API `503 MAINTENANCE_ACTIVE` aux comptes authentifiés concernés ; les gestionnaires gardent leur accès de secours. Depuis **Détails**, filtrer et sélectionner les comptes pour autoriser ou retirer des exemptions. Aucun de ces boutons ne change les sanctions administratives. Les écrans Administration, Marchand et Équipe disposent du panneau et du bouton de vérification de disponibilité. L’activation n’interrompt pas les commandes anonymes par QR : celles-ci ne sont pas des comptes authentifiés ciblés. Le compteur des refus à 30 jours de la maquette n’est pas inclus. L’interface reprend les sections des captures, sans viser une copie visuelle au pixel près.

## Vérification

- Suite complète : **404/404**, voir `preuves/PREUVES-MAINTENANCE-ANNONCES.txt`.
- Recette Chromium sur serveur de test réel : publication dans l’administration, affichage sur accueil mobile émulé, suspension, blocage, exemptions groupées, panneau et retour à la normale. Voir `preuves/RECETTE-NAVIGATEUR.txt`.
- Les guides portant sur la livraison précédente sont historiques pour les numéros de migrations, versions du cache et résultats de tests. Le présent README fait foi pour ces valeurs.

**Les tests détruisent le schéma public de la base ciblée. N’utiliser qu’une base jetable `mikedigital_test`.**
