# Klean Services — conditions de passage en préproduction

Ce document est une procédure de vérification, pas une autorisation de déploiement ou un procès-verbal final.

## Environnement isolé

- Utiliser un service HTTPS distinct, protégé et accessible aux seuls testeurs. Choisir un nom commençant par `recette.`, `staging.` ou `preprod.` (le tiret est également accepté après le préfixe).
- Utiliser une instance ou base PostgreSQL dédiée, avec identifiant de base terminé par `_preprod`, `_staging` ou `_recette`. L'identité SQL de préproduction ne doit pas avoir accès à la production. N'importer que des données fictives ou anonymisées. Ne pas partager le stockage des médias ou les secrets d'un autre environnement.
- Garder `NODE_ENV=production` pour les protections de production et renseigner `KLEAN_DEPLOYMENT_ENV=preproduction`, `KLEAN_COUNTRIES_PREPROD=1` et `PUBLIC_BASE_URL` exactement à l'origine HTTPS du service de recette. Ne jamais définir ces variables multipays sur la production. Les contrôles de nom font échouer un démarrage mal configuré ; ils ne remplacent pas une vérification de la séparation des infrastructures.
- Fournir les secrets et identifiants par le gestionnaire de secrets de l'hébergeur, jamais dans les ZIP ni les journaux. Préparer une copie et vérifier la procédure de restauration avant d'appliquer les migrations. Vérifier les migrations 071 et 072, l'état des comptes, historiques, produits et images avant/après. Une migration de schéma n'attribue aucun pays aux données historiques.

## Critères de passage

1. Confirmer les quatre pays actifs, sans choix par défaut à l'inscription, et tester routage avec et sans Gestionnaire actif.
2. Utiliser quatre comptes Marchands, au moins deux Gestionnaires, un PDG et des permissions retirées en cours de session. Vérifier acceptations, refus et persistance via UI, API, fichiers et base : inscriptions, comptes, photos, commandes, paiements, tableaux, galerie, messages, notifications, réinitialisations.
3. Vérifier les actions sur ordinateur et téléphone : clavier, lisibilité, pas de mutation à l'annulation, rechargement et reconnexion. Inclure le scénario fiche Marchand vers Galerie et une image de produit après retrait/déplacement de sa publication.
4. Envoyer les e-mails vers une boîte de recette et vérifier contenu, lien, expiration et absence de secrets. Pour le Web Push, utiliser un téléphone de test, vérifier une notification réelle, puis le retrait de l'abonnement. Une émission simulée côté serveur ne suffit pas.
5. Rejouer la non-régression sur l'état exact pressenti pour le colis, vérifier l'intégrité du ZIP et identifier la révision. Si un contrôle échoue, corriger et rejouer avant livraison.

## Retour arrière

Ne jamais supprimer une migration appliquée ou écraser une base par une copie ancienne sans plan de reprise des écritures. Couper l'accès à la recette, garder la preuve de la révision et des migrations, arrêter le service ou désactiver le mode multipays puis vérifier le comportement historique. Une restauration complète ne concerne que la base jetable de recette et doit être décidée séparément.
