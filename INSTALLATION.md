# Colis 76 — Stock partagé des bouteilles pour les kits

## Base et vérification
Préparer une branche de préproduction issue de `test-049` avec le 75 v4 installé et la migration 122 présente. Travailler sur une copie de travail propre afin de pouvoir examiner le diff et annuler les changements par Git. Le ZIP ne contient aucune donnée d’établissement ni aucun secret.

1. Décompresser le ZIP hors du dépôt. Lancer `node /chemin/colis76/appliquer.cjs /chemin/du/depot --verifier`. Si ce contrôle refuse la base, ne pas forcer.
2. Sur la branche de préproduction uniquement, lancer `node /chemin/colis76/appliquer.cjs /chemin/du/depot --appliquer-preprod`, relire le diff et déployer comme d’habitude en préproduction. La migration ajoutée est `123_stock_partage_kits.sql`. Le script modifie la copie de travail, pas la base ni Render. Vérifier que la migration 123 passe avant d’ouvrir les interfaces.
3. Dans **Catégories → Kit(s) → Stock de bouteilles**, enregistrer les stocks. Revenir dans cet écran et utiliser **Relier une formule au stock**. Pour un uniforme tarifé par boisson, sélectionner exactement la boisson de cette option. Une formule non reliée garde son fonctionnement antérieur. Délier une formule ne restitue pas les commandes passées : c’est l’annulation ou le refus de chaque commande qui restitue ses bouteilles.
4. Vérifier sur le QR de préproduction : formule visible et bon prix, sélection des bouteilles, commande, détail en réception puis annulation. Vérifier qu’une seconde annulation ne crédite rien et qu’un ancien bon garde ses prix. Faire cet essai sur une table et un stock de test, pas chez un client.

## Vérifications effectuées
Dix tests locaux : navigateur avec API simulée, validation des compositions, PostgreSQL embarqué pour le stock et le service de commande patché. Le test serveur exécute l’insertion d’une commande, vérifie le prix du catalogue, le rejeu, le rejet de survente et la restitution. Les routes et l’environnement Render n’ont pas été testés de bout en bout sur un service hébergé. L’aperçu HTML reste une maquette autonome.
