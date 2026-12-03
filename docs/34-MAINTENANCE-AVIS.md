# Maintenance — avis ciblés sans interruption du service

## Choix de comportement

La maintenance est implémentée comme une programmation d’avis en application, **sans verrouillage automatique**. C’est l’option la plus prudente pour ce produit : un mauvais ciblage ou une date erronée ne doit pas déconnecter les marchands, arrêter les commandes, ni empêcher un encaissement ou un remboursement. Une véritable coupure technique reste une opération d’exploitation séparée, préparée avec sauvegarde et plan de reprise.

## Fonctionnement

- Une fenêtre contient un titre, un message, une période, une ou plusieurs cibles (toute la plateforme, établissement, rôle ou fonction) et des exemptions nominatives.
- L’avis est présenté dans les espaces d’administration, marchand et personnel uniquement si une fenêtre est en cours et correspond à l’utilisateur, à son établissement ou à la fonction affichée.
- Les fonctions sont filtrées côté serveur avec `GET /api/maintenance/current?function=...`; un avis `api.write` est transversal.
- Les heures du formulaire proviennent du fuseau local du navigateur et sont stockées en `timestamptz`.
- L’état effectif (« programmée », « en cours », « terminée », « annulée ») est calculé à la lecture. Les fenêtres peuvent être annulées ou marquées terminées dans l’interface.
- Les changements et exemptions sont inscrits dans `audit_log`.
- `maintenance.manage` protège les routes d’administration. Aucun rôle gestionnaire ne reçoit cette permission par défaut; les appels des utilisateurs aux autres routes continuent normalement.

## Routes d’administration

- `GET /api/admin/maintenance` et `/options`
- `POST /api/admin/maintenance`, `GET` et `PATCH /:windowId`
- `POST /:windowId/cancel`, `POST /:windowId/complete`
- `POST /:windowId/exemptions`, `DELETE /:windowId/exemptions/:userId`

La lecture de l’avis courant est séparée des droits de gestion et reste sans effet de blocage sur les autres opérations.
