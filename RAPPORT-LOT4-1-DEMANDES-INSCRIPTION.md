# Historique — Module 1 : demandes d’inscription

Ce fichier conserve l’historique fonctionnel du module 1. Le bilan courant et les résultats de validation sont désormais dans `VERIFICATION-FINALE-MODULES-1-12.md`; les affirmations d’état et les nombres de tests de l’ancienne version de ce rapport sont obsolètes.

## Fonctionnalités du module 1 présentes dans le workspace

- Flux d’événements Server-Sent Events protégé par les permissions d’administration, avec compteur de demandes en attente et reconnexion qui relit l’état persistant.
- Pastille de notification accessible dans l’administration, actualisée sans rechargement.
- Actions d’acceptation, de refus et de demande de correction raccordées aux routes existantes.
- Suspension avec motif obligatoire et contrôle de permission côté serveur.
- Statuts des comptes Marchand, établissements et journal d’audit comme sources persistantes; pas de table parallèle pour le compteur.
- Tests de demandes et de flux temps réel dans `test/24-demandes-inscription.test.js` et `test/33-demandes-inscription-temps-reel.test.js`.

## Mise à jour du statut

Une ancienne phrase de ce rapport indiquait que les modules 2 à 12 n’étaient pas terminés. Elle reflétait un état antérieur et ne doit plus servir de statut de livraison. Le workspace actuel comprend aussi les fonctionnalités et tests listés dans `VERIFICATION-FINALE-MODULES-1-12.md`. Le dépôt ne fournit pas une matrice exhaustive associant chaque numéro 1–12 à un nom; le bilan courant expose donc la couverture par domaines et par tests sans inventer de correspondance.

Aucun déploiement de production n’est effectué par ce rapport ou par la création du colis.
