# Colis n°8 — Connexions, synchronisation et QR Hôtellerie

**Recette intégrée : 451 tests exécutés, 451 réussis, 0 échec, 0 ignoré.** Réalisée sur PostgreSQL isolé, avec Chromium pour les scénarios navigateur et Poppler pour le contrôle des planches PDF. La production n’a pas été modifiée. Ce résultat établit la réussite des scénarios inclus, pas une couverture exhaustive de toutes les rubriques et notifications.

## Changements livrés

| Volet | Comportement |
|---|---|
| Sessions | Un navigateur/profil authentifié occupe une place. Un compte neuf a une place par défaut. Contrôle transactionnel par compte ; le second appareil refusé ne ferme pas le premier. Expiration et déconnexion rendent la place. L’appareil est représenté par une session de navigateur, pas par une empreinte du téléphone. |
| Administration | Quota individuel de 1 à 100 et révocation ciblée. Permission Gestionnaire indépendante, contrôlée côté serveur et limitée aux Marchants attribués. Si le quota baisse, les sessions déjà actives restent ouvertes jusqu’à expiration, déconnexion ou révocation explicite. |
| Marchant et personnel | Rafraîchissement ciblé des tables, commandes du circuit, catalogue, vente et ruptures, réserve, dépenses, équipe, consignations et crédits selon les droits. Le flux d’annonces de commande utilise un curseur horodaté avec départage et rattrapage HTTP. Le verrou métier sur la commande évite un double reçu. |
| Hôtellerie | Mise à jour des listes de chambres, réservations et calendrier, réception, clients, personnel et entretien, financiers, rapports et notifications, via les API existantes. Les formulaires en cours ne sont pas remplacés par la mise à jour de fond. |
| OgEvent | Mise à jour des agents, cartes ouvertes, historique, tableau de bord et activité selon les droits ; rafraîchissement du participant au poste de contrôle hors d’une opération en cours. L’historique se complète à partir d’un curseur, sans dupliquer les lignes. |
| Administration, suivi | Badge d’inscriptions conservé ; rafraîchissement des demandes et de la liste des Marchants avec leurs filtres. |
| QR Hôtellerie | QR simple ou intégration du logo/de la couverture, aperçu sans modifier le choix enregistré, téléchargement PNG et partage si l’appareil le permet. Réutilise le moteur de QR des autres activités, avec retour au QR simple si l’image n’est pas adaptée. Même destination et anciens liens conservés. |
| Inscription | OgEvent et Marchant distincts et dans le même ordre. |

Les vues raccordées relisent la base via les API autorisées à quelques secondes d’intervalle, sans rechargement complet. Les droits sont vérifiés côté serveur. Tous les mécanismes n’emploient pas le même transport : le flux d’annonces et certains badges utilisent SSE ; les listes actualisées reposent sur des lectures ciblées. Hors ligne, l’état à jour est récupéré à la reprise. Le rejeu d’événements n’est pas universel : il est notamment couvert pour les annonces de commande et l’historique OgEvent. Certaines fiches détaillées, options de réglage, statistiques transversales ou notifications hors de ces flux ne sont pas couvertes par cette synchronisation ou par un test dédié à deux sessions.

## Vérifications principales

- Limite atomique et quota modifié sur un compte de test ; refus sans chasser la session existante ; permission et portefeuille du Gestionnaire ; révocation ciblée.
- Deux sessions : création, renommage et archivage de table ; reprise après coupure ; catalogue, stock, équipe, consignation et remboursement de crédit ; décision de service concurrente et reçu unique.
- Hôtellerie : chambres et calendrier au retour du réseau, réception, encaissement et fonction de personnel, personnalisation du QR et décodage indépendant de sa destination ; compatibilité des anciens QR de chambre.
- OgEvent : 100 QR décodés, contrôle d’accès, validation concurrente, historique après coupure, apparition d’un agent et d’une carte sur un autre navigateur.
- Administration : apparition et validation d’un dossier à deux sessions, reprise après coupure et refus sans droit.

**À valider en préproduction :** deux téléphones physiques, scan du QR affiché et imprimé, partage natif selon l’appareil, liste des rubriques et notifications restant hors couverture. Un bon résultat automatisé ne remplace pas ces validations. Le journal complet est fourni dans `recette/recette-generale-02.log`.
