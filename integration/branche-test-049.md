# Points d’intégration vérifiés sur test-049

- `src/modules/orders/service.js` : `create(client, ...)` calcule le prix sur les produits en base. Garder cette source de prix (y compris les options uniformes du 75 v4). Construire les quantités de bouteilles côté serveur puis appeler `kit76_reserver` après l’insertion de la commande et avant le commit. Préserver le retour anticipé des commandes rejouées.
- `src/modules/orders/service.js` : les chemins de refus et d’annulation sont distincts. Les deux restaurent le stock catalogue après la mise à jour de statut, dans leur transaction. Ajouter la restitution des bouteilles aux deux chemins.
- `src/modules/orders/circuit.js` : `annuler` est un troisième appelant, utilisé par le circuit de réception. Ajouter la même restitution dans sa transaction, après mise à jour du statut.
- `src/routes/merchant.routes.js` : l’établissement est déduit de la session ; n’accepter ni établissement déclaré par le navigateur ni écriture de stock sur un établissement tiers.

Points restant à implémenter : API stock authentifiée ; données publiques filtrées par établissement ; composition structurée par identifiants ; rendu et configuration marchand. Ne pas traiter une note libre du client comme source de vérité pour la déduction de stock. Aucun fichier de production remplacé.
