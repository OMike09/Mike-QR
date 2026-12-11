# Klean Services — Espace Hôtellerie autonome

**Version applicative/PWA : `md-v104.43`** · **Dernière migration : `080_hotel_documents.sql`**

## Travaux effectués

| Domaine | Résultat |
|---|---|
| Connexion et navigation | Espace `/hotellerie/` et menu indépendants. Un hôtel seul arrive dans son espace de travail ; un compte mixte passe par `/activites/`. Le compte, les commandes et les historiques de restauration ne sont pas dupliqués. |
| Inscription et administration | Choix Hôtellerie après Restaurant, validation existante, demandes d’ajout, suspension/réactivation distincte, vue d’ensemble par périmètre. Le contrôle du pays, du portefeuille et des permissions est effectué côté serveur. |
| Chambres et disponibilité | Catégories personnalisables, équipements libres, lits, capacité, deux images, conditions, états et archivage sans effacement. Calendrier jour, semaine, mois, filtres par chambre, échéances et blocages d’entretien. |
| Réservations et réception | Demande publique horaire ou à la nuitée, nombre de personnes, demandes particulières, estimation, confirmation, refus, annulation, échéance et suivi privé. La réception peut saisir une réservation, la réaffecter ou la déplacer avant l’arrivée, enregistrer l’arrivée, prolonger le séjour et enregistrer le départ. La chambre passe en nettoyage après le départ. |
| Prévention des conflits | La demande ne bloque pas la chambre. La confirmation, les blocages d’entretien et les prolongations sont protégés par les transactions PostgreSQL et la contrainte d’exclusion. Les intervalles sont fermés à gauche et ouverts à droite : deux créneaux peuvent se toucher sans se chevaucher. |
| Clients | Fiches et historique limités à l’hôtel et aux personnes autorisées. Le numéro normalisé est l’identifiant de rapprochement dans un hôtel. Les coordonnées et observations ne sont jamais publiées dans le catalogue. |
| Services et tarifs | Services publics configurables et lignes de séjour figées au tarif appliqué ; règles par période, catégorie, durée, week-end et priorité ; conditions d’annulation versionnées dans les nouvelles réservations. Modifier une règle ne recalcule pas les séjours déjà confirmés. |
| Comptabilité | Encaissements partiels ou complets, historique, solde, dépenses, reçus, facture interne numérotée et imprimable après le départ. Les enregistrements financiers répétés avec la même référence ne comptent qu’une fois ; les écritures concurrentes ne dépassent pas le solde. Aucun prestataire de paiement ni prélèvement automatique. |
| Équipe | Comptes hôteliers séparés des rôles de restauration, fonctions personnalisables, droits individuels par établissement. Un agent d’entretien n’accède qu’aux chambres affectées. Un accès comptable ne donne pas accès aux tarifs ni au personnel. |
| Rapports et tableau de bord | Nuitées, ratio de nuitées confirmées ou terminées, annulations, durée moyenne, encaissements par chambre et agrégation par catégorie, dépenses, résultat de trésorerie et CSV. Les totaux financiers se fondent sur les dates de règlement ou de dépense, pas sur la date de réservation. |
| Présentation et communication | Profil public distinct (présentation, photos, adresse, téléphone et localisation), catalogue, fil privé par réservation et notifications conservées avec état de lecture par utilisateur. |

### Règles et limites opérationnelles

- Le taux présenté est un **indicateur de nuitées**, non une mesure horaire. Il compte des nuitées confirmées ou terminées rapportées aux chambres non archivées sur la période. Le résultat financier est un **solde de trésorerie estimé** à partir des données saisies, non un compte de résultat fiscal.
- La facture et le reçu sont des documents internes imprimables. Ce colis ne prétend pas fournir une intégration de facturation fiscale certifiée ou un prestataire de paiement. Les règlements reçus par un moyen externe sont saisis manuellement. Les unités des services sont détaillées sur les séjours ; les recettes partiellement réglées ne sont pas artificiellement attribuées à une ligne de service.
- La messagerie est interne et liée au lien privé du client. Elle ne transmet ni SMS ni e-mail. Les rappels d’arrivée et de départ s’affichent sur la fenêtre des prochaines 24 heures.
- La prolongation conserve le tarif initial et ajoute, si nécessaire, le supplément explicitement saisi à la réception. Le départ anticipé libère le créneau restant sans recalculer automatiquement le prix convenu.

## Installation par l’exploitant — aucun déploiement effectué

1. Sauvegarder les fichiers et la base. Tester d’abord sur une préproduction. Ce colis cumulatif peut être appliqué à une instance Klean Services à jour de la migration `072_manager_profiles.sql` ou à l’ancien colis Hôtellerie qui a déjà appliqué `073_hotellerie_foundation.sql`.
2. Extraire le ZIP à la racine du projet en conservant les chemins. Le colis ne contient ni configuration secrète, ni base, ni dépendances générées. Si `073` est déjà appliquée, laisser le moteur vérifier son empreinte : ne pas éditer l’historique SQL.
3. Avec la configuration de l’environnement visé, lancer `npm run migrate:status`, puis `npm run migrate`. L’extension standard PostgreSQL `btree_gist` doit être disponible pour la migration 073. Les migrations 074 à 080 sont additives et ne remplacent pas 073.
4. Redémarrer par la procédure habituelle, vérifier `/api/health` et le service worker `md-v104.43`. Contrôler un hôtel de test, un compte mixte, le parcours standard d’un Bar, la page QR publique et une planche de tables. Préserver la base si un retour arrière applicatif est nécessaire : ne pas remettre en place une base amputée des opérations saisies depuis la mise en service.

## Recette reproductible

Le harnais efface le schéma de la **base jetable exclusivement**. Installer Chromium pour Playwright et `pdftoppm` pour la vérification des PDF. Les captures du tableau de bord sont issues de Chromium, avec un établissement et des chambres fictifs, sur le serveur réel de recette PostgreSQL.

```sh
HOTEL_CHROMIUM=1 DATABASE_URL_TEST="$URL_BASE_RECETTE_JETABLE" node --test --test-concurrency=1 test/{01*,08*,12*,13*,14*,15*,20*,23*,42*,47*,49*,50*,51*,53*,57*,58*,59*,60*,61*}.test.js
```

**Résultat observé : 122 tests réussis, 0 échec** pour la recette de non-régression ci-dessus. **13 tests réussis, 0 échec** au dernier recontrôle ciblé après les derniers ajustements du tableau de bord. Les tests de navigateur couvrent les largeurs 390, 768 et 1280 px, la navigation des rubriques, l’ouverture du calendrier et le téléchargement CSV. Le parcours API vérifie également l’expiration, l’isolation de l’entretien, la prolongation avec et sans conflit, les doubles tentatives de règlement, la facture persistante et le fil de messages privé.

## Ajustement de présentation : même interface que Bar et Restaurant

L’espace privé Hôtellerie reprend la coque Marchand : même barre latérale émeraude, même carte d’établissement, même menu à tiroir sur téléphone et tablette, mêmes feuilles de palette, mêmes composants de boutons, de formulaires et de cartes de chiffres. Les éléments métier et les droits hôteliers restent distincts. Recette de cet ajustement : **13 tests réussis**, dont ouverture et fermeture du menu mobile, contrôle des rubriques aux trois largeurs et réexécution des parcours de réservation/réception. Aucune migration supplémentaire pour ce changement visuel.

## QR général de l’hôtel

Ce colis cumulatif remplace le colis n° 2. Il n’ajoute pas de migration par rapport à celui-ci. Si l’installation part de la migration 073, les migrations 074 à 080 fournies restent nécessaires.

Dans **Hôtellerie → Mes chambres**, utiliser **QR général de l’hôtel** pour télécharger ou imprimer le panneau à poser au portail, à l’entrée ou à l’accueil. Ce seul QR ouvre la fiche publique de l’établissement : présentation et informations publiées, services, recherche de disponibilités et réservation. Aucun QR par chambre n’est proposé dans l’interface. Les anciens QR de chambre déjà imprimés restent lisibles pour ne pas casser les liens diffusés. Le QR général utilise le logo personnalisé si celui-ci est activé et si la lecture reste vérifiée. Aucun compte client n’est requis.

Le filtre propose d’abord aujourd’hui pour une nuitée, puis permet de modifier les dates, le type de séjour et le nombre de personnes. Le serveur applique les plages définies par le gérant, la capacité, les états des chambres, les blocages d’entretien et les réservations confirmées. Les demandes en attente ne bloquent pas la chambre. Le résultat affiché ne réserve aucun créneau ; une vérification est refaite avant la demande et le verrouillage se fait à la confirmation. Aucun accès interne ni information privée de séjour n’est encodé dans les QR.

Le parcours est couvert par `test/62-hotel-arrival-qr.test.js` : décodage des QR PNG réels avec logo, ouverture du lien public depuis le code décodé, contrôles sur plages, capacité, indisponibilité, blocage, confirmation et annulation, préremplissage de la réservation et contrôle du QR dans l’espace marchand. La capture mobile provient de Chromium sur des données locales fictives.

Recette n° 2 : **49 tests réussis, aucun échec** (migrations, PWA, QR, planches de tables, Hôtellerie et Chromium). Aucun déploiement effectué.

Recette n° 3 : **12 tests ciblés réussis**, dont ouverture de la fiche publique depuis le QR général décodé, affichage des services, filtrage des chambres et confirmation que l’interface ne propose qu’un QR général. Aucun déploiement effectué.

## Colis n° 4 — présentation et disponibilité immédiate

Ce colis cumulatif remplace le n° 3, sans changement de lien QR ni de migration. La fiche publique ouverte au portail prend la photo et l’identité propres à l’hôtel. **Chambres disponibles dès maintenant** interroge le serveur à l’instant du clic et liste toutes les chambres réservablement libres à cet instant, sans filtrage par nombre de personnes ou durée. Les états, plages du gérant et occupations courantes sont respectés. La disponibilité pour la durée complète est revérifiée dans le formulaire de réservation. **Choisir mes dates** conserve la recherche par séjour. Les cartes épousent la structure du catalogue restaurant : photo principale, nom, capacité, lits, équipements, conditions, deuxième photo facultative, prix de base et action. Les photos fictives utilisées pour la capture ne sont pas intégrées au colis.

Recette de cet ajustement : **13 tests réussis**, dont l’ouverture du QR général, le blocage immédiat, les trois cartes disponibles à l’instant du test, le retour au filtre par dates et le formulaire prérempli. Aucun déploiement.

## Colis n°5 — catégories de chambres

Dans Hôtellerie → Mes chambres, **Ajouter les catégories par défaut** propose un catalogue de 16 catégories. L’ajout est limité à l’hôtel courant et aux rôles de gestion des chambres ; il conserve les catégories existantes et n’en crée pas en double. Le gérant peut toujours créer des catégories personnalisées et choisir lui-même la catégorie de chaque chambre. Aucun changement de migration ni de QR. Recette ciblée PostgreSQL/Chromium : 2/2, dont ajout, réexécution sans doublon, conservation d’une catégorie existante et refus anonyme. Non déployé.

## Colis n°6 — Mon Hôtel

Menu marchand : Mon Hôtel, juste au-dessus de Paramètres. La fiche publique regroupe identité et coordonnées publiques, présentation, logo, couverture et photo complémentaire. Les horaires restent dans Paramètres. Le propriétaire peut publier et ouvrir la page du QR pour contrôler le résultat. Le logo utilise l’identité commune de l’établissement (également utilisée par le QR lorsqu’il est configuré avec logo) ; la couverture reste propre à l’activité hôtel. Aucun changement de migration. Recette PostgreSQL et Chromium : 2/2, navigation à trois largeurs, publication du logo et de la couverture, affichage du logo public et parcours du QR. Non déployé.

## Colis n°7 — fiche Mon Hôtel alignée sur l’espace Bar

La fiche reprend le bandeau, la carte, la grille et les sélecteurs d’images de Mon Établissement. Les images ont un aperçu et une action Retirer. Les champs propres à l’hôtel sont conservés sans ajouter les commandes ou stocks du Bar. Tests ciblés PostgreSQL/Chromium : 2/2, avec sauvegarde et contrôle de la page publique. Non déployé.
