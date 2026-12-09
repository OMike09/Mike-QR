# MD103 — Vérification Web Push sur téléphone

À exécuter sur une **préproduction HTTPS** avec des comptes et établissements fictifs, jamais en production. Ne pas transmettre de mot de passe, de jeton ou de clé Push dans le rapport. Le serveur doit déjà être configuré pour Web Push.

## Scénario de validation

1. Préparer deux Gestionnaires **A** et **B**, un PDG, et un établissement test attribué à A. Donner aux deux Gestionnaires les mêmes droits de lecture des commandes.
2. Sur un téléphone de test, connecter A, sélectionner l’établissement et activer les notifications. Vérifier l’autorisation de notification du navigateur et du système. Placer l’application en arrière-plan.
3. Créer une commande fictive distincte. Vérifier que la notification arrive réellement sur le téléphone et qu’elle correspond à l’établissement test. Noter l’heure de la commande et celle de la réception.
4. Depuis une autre session, réattribuer l’établissement à B en tant que PDG. Garder la session de A ouverte. Vérifier qu’elle n’accède plus à l’établissement et que le flux de commandes se ferme.
5. Connecter B sur un second appareil ou profil isolé et activer les notifications pour l’établissement. Créer une nouvelle commande fictive, identifiée séparément de la précédente.
6. Vérifier que la notification de cette nouvelle commande arrive chez B, et qu’aucune notification pour cette même commande n’arrive chez A. Refaire une commande pour écarter un résultat ponctuel. Ne pas confondre une notification déjà en file avant le transfert avec une nouvelle notification.
7. Se déconnecter de B et vérifier qu’une commande ultérieure ne déclenche plus de notification pour cette session.

## Preuves à relever

| Contrôle | Attendu | Résultat constaté |
|---|---|---|
| A, commande avant transfert | Notification reçue sur l’appareil | À tester |
| A, nouvelle commande après transfert | Aucune notification pour cette commande | À tester |
| B, nouvelle commande après transfert | Notification reçue sur l’appareil | À tester |
| B après déconnexion | Aucune notification pour cette session | À tester |

Indiquer la date, l’OS et le navigateur, les horaires et identifiants non sensibles des commandes, et joindre des captures anonymisées si disponibles. Ce scénario ne remplace pas les autres contrôles de livraison MD103.
