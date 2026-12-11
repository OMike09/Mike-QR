# Suivi de recette — connexions, synchronisation et QR Hôtel

État : chantier non livré, pas de déploiement. La livraison cumulative reste bloquée par la couverture de synchronisation et sa recette transversale.

- Sessions : migration 081, verrou transactionnel par utilisateur, quota par défaut, expiration, révocation ciblée et réglage administrateur. Parcours de l’API administrateur validé ; parcours Gestionnaire et essais physiques à compléter.
- QR : migration 082 ; option QR simple, logo ou photo de couverture, aperçu non persistant et téléchargement après sauvegarde ; même moteur de rendu et destination qu’avant. Le test de décodage automatisé est réussi ; essai physique et partage natif restent à valider.
- Inscription : accès OgEvent et Marchant non modifiés.
- Synchronisation : actualisation ciblée des listes Chambres et Tables à partir de leurs API autorisées, toutes les 2,5 secondes lorsque la vue est active, sans recharger la page. Les dialogues et la saisie ne sont pas interrompus. Le retour en ligne relance la lecture. Cette méthode récupère l’état courant, pas l’historique des événements. La recette Chambres utilise deux sessions, crée deux chambres dont une pendant la coupure simulée, contrôle le rattrapage après reconnexion et le refus d’accès interétablissements. Elle a réussi avec le test QR (2/2). Le parcours Tables sur deux appareils reste à valider.
- À compléter : flux durable par périmètre et branchements des autres rubriques, notifications et compteurs, reprise des événements, tests de concurrence des commandes et tests multi-profils.

## Recette intégrée suivante

Les routes et écrans Appareils et sessions et Personnalisation du QR ont été réintégrés avec les deux listes actualisées. Recette 01, 02, 60, 62, 63 : 25/25 (PostgreSQL et Chromium). Contrôles ajoutés : deux connexions concurrentes, mise à jour de quota par l’administrateur, refus d’un Marchant non habilité, révocation d’une seule session, persistance du choix de la photo du QR, décodage vers la même destination et aperçu sans écriture. Tables : ajout, renommage après coupure, archivage, isolation interétablissements. Chambres : ajout, reprise après coupure et isolation. L’interface de partage utilise l’API native lorsqu’elle est disponible ; le téléchargement reste proposé partout. Le partage natif et le scan physique ne sont pas validés. La synchronisation généralisée et le rattrapage des événements restent hors de cette recette ; pas de ZIP de livraison ni de mise en production.

## Circuit des commandes

Actualisation des onglets Nouvelles, Acceptées et Servies depuis les API autorisées, sans recharger la page et sans réécrire la vue pendant un geste de service. Les flux d’alertes existants sont conservés. Recette 27 en PostgreSQL et Chromium : 13/13, dont affichage de la commande servie depuis une autre session, deux gestes simultanés avec un reçu unique et régression de la révocation Web Push. Ce test ne couvre pas la reprise de l’historique des notifications ou toutes les rubriques OgEvent et administratives. Non livré, non déployé.

## Reprise des annonces de commande

Le circuit relit désormais le journal d’annonces durable au retour du réseau, indépendamment de la liste des commandes en cours. Le curseur exact, horodatage PostgreSQL à la microseconde plus identifiant de commande, distingue deux événements simultanés. Le rattrapage est silencieux et protégé par les mêmes droits que le flux. Recette circuit 14/14, dont annonce d’une commande déjà servie, horodatages égaux et refus d’accès anonyme/interétablissements. Le rattrapage des autres types de notification et la couverture globale restent à compléter ; pas de colis final ni de déploiement.

## OgEvent — historique et contrôle

L’historique ouvert récupère les opérations nouvelles depuis son curseur, sans doubler les lignes ni perdre la consultation des pages antérieures. Un participant affiché au poste de contrôle est relu périodiquement sans interrompre une validation, une correction ou le scanner. Recette 42 réussie : 100 codes décodés, validation concurrente, et en Chromium deux sessions organisateur avec une entrée effectuée pendant une coupure, récupérée une seule fois après reconnexion. L’autre organisateur n’a pas accès à cet historique. Le rafraîchissement des fiches de contrôle a été ajouté mais n’a pas fait l’objet d’un parcours navigateur séparé. Pas de livraison finale.

## Administration — listes et périmètre des appareils

Les vues Demandes d’inscription et Marchands relisent leurs données filtrées sans rechargement de page. La mise à jour est suspendue pendant la saisie et les dialogues. Le flux existant du badge est préservé. Recette 33 : 3/3, avec deux sessions PDG, apparition d’un dossier, validation pendant une coupure, reprise de la liste, et refus d’un gestionnaire sans droit. La liste Marchands reste à valider par scénario navigateur dédié. Test ciblé des appareils côté Gestionnaire : permission exigée, modification du Marchant attribué, refus d’un compte hors portefeuille et suppression immédiate de l’accès au retrait de la permission. Il reste des rubriques non raccordées et des périmètres non recettés. Non livré, non déployé.

## Hôtellerie — calendrier et réception

Les vues Réservations, Calendrier, Arrivées et départs et la liste Clients relisent leurs API autorisées sans recharger la page. Le calendrier garde ses filtres ; les actualisations de fond n’interrompent pas la modification d’une réservation. Recette 60–62 : 3/3 sous PostgreSQL et Chromium. La recette vérifie un blocage créé pendant une coupure apparaissant au retour en ligne, puis une réservation confirmée depuis une deuxième session apparaissant dans la réception. La liste Clients n’a pas de scénario navigateur séparé. Le colis final reste bloqué par la couverture restante et la recette générale.

## Hôtellerie — finances, équipe et notifications

Les listes Paiements et recettes, Dépenses, Personnel, Entretien et Notifications ainsi que les Rapports se rafraîchissent depuis leurs API autorisées. Pas de modification des règles d’encaissement. Recette 60–62 : 3/3, dont un encaissement réel enregistré en recette depuis la seconde session puis reflété dans la liste et une modification de fonction hôtelière visible sans rechargement. Les détails de règlement ouverts ne sont pas remplacés pendant la saisie ; les autres vues raccordées n’ont pas encore chacune un scénario à deux sessions. Pas de livraison définitive ni de déploiement.

## Marchant — catalogue, stocks et équipe

Les vues Catégories, Mes Produits, Vente et ruptures et Mon Équipe relisent leurs données autorisées, conservent les filtres et suspendent la mise à jour lorsque l’opérateur utilise la vue ou une fenêtre de saisie. Aucune écriture en arrière-plan. La recette 63 étendue réussit sur Chromium/PostgreSQL : deux sessions, création de catégorie, ajout de boisson, stock passant de 8 à 12 et ajout d’une serveuse, tous visibles sans recharger ; le scénario Tables reste inclus. Consignations/Crédits, les autres sous-vues de stocks et le suivi général restent à couvrir avant la livraison finale.

## Marchant — réserve, dépenses, consignations et crédits

Les sous-vues Achats et réserve, Dépenses et justificatifs, Consignation et Crédit relisent les API métier sans écrire en arrière-plan. Les brouillons et fenêtres de saisie ne sont pas remplacés. La première page des crédits se rafraîchit, avec suspension de l’actualisation automatique lorsque des pages anciennes sont ouvertes. Recette Chromium 63 : 1/1, dont réserve de 0 à 7, apparition d’un dépôt et d’un crédit, puis statut remboursé visible sur la première session. Recette métier 38–39 : 24/24. Les dépenses ont été raccordées mais ne font pas l’objet d’un scénario multiappareils dédié. Pas de livraison définitive ni de déploiement.

## Contre-recette et liste des cartes OgEvent

Premier passage général : 402/451 (49 échecs, dont des scénarios historiques supposant plusieurs connexions simultanées, des attentes de migrations et la dépendance PDF). Contre-recette intermédiaire sur 223 tests concernés : 222 réussis ; l’unique échec, catalogue des droits, a motivé une permission explicite et délégable de gestion des appareils (migration 083), vérifiée avec le scénario Gestionnaire. Seconde recette générale relancée sur la base de test isolée, avec Poppler. OgEvent : liste des agents, validation d’organisation en attente et liste des cartes déjà ouverte actualisées. Recette 42 étendue réussie sous Chromium/PostgreSQL : création d’agent et génération d’une carte visibles sur l’autre session. Pas de livraison définitive ni de déploiement à ce stade.
