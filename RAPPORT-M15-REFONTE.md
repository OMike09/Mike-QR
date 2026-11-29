# OYMIKE TECH QR — Mission 15, passe de refonte §1 → §18

**Date** : 10 octobre 2026 · **Base d'essai** : PostgreSQL 17 (`oymike_m15`) · **Serveur de recette** : port 3720

Ce rapport ne déclare opérationnel que ce qui a été exécuté. Chaque point ci-dessous renvoie au
test qui le prouve. Les points non terminés sont en §7.

---

## 1. Problèmes détectés et corrigés (avec la cause technique)

| # | Défaut constaté | Cause réelle | Correction |
|---|---|---|---|
| 1 | « Valider et confirmer le paiement » répondait **400 `settlement is not defined`** | La dépendance `settlement` n'était pas déclarée dans la signature de `merchant-ops-routes.js` | Dépendance ajoutée ; 12 contrôles verts |
| 2 | Une table libérée restait affichée **« Occupée »** | Le calcul d'occupation retombait sur les commandes non réglées, même après libération | Les tables ayant un historique d'occupation sont pilotées par cet historique ; les commandes restent dans l'historique |
| 3 | **Deux compteurs rouges** sur « Commandes » dans le menu | Deux modules posaient chacun leur pastille | Une seule pastille, alimentée par le compteur serveur, conservée à chaque changement de page |
| 4 | Bouton « Valider et confirmer le paiement » **illisible** (texte clair sur fond clair) | Une règle de thème écrasait la couleur du bouton principal | Règle renforcée, contraste vérifié |
| 5 | Prix en **vert**, non italiques | Le réglage de typographie du PDG posait un style en ligne qui écrasait la feuille de style | Le bloc « prix » applique couleur réglée + italique ; défaut rouge `#b3261e` |
| 6 | « Livrai‑son », « À emporter / retrait » **coupés** sur mobile | Les boutons radio héritaient de la largeur 100 % des champs | Largeur fixe du radio, pastilles sur une seule ligne |
| 7 | Le **code d'autorisation d'inscription** était encore exigé | Parcours historique Mission 8/9 | Supprimé du HTML, du JS, du serveur et de la page gestionnaire ; il n'est plus ni vérifié ni consommé |
| 8 | Les gestionnaires autorisés **n'étaient pas notifiés** des nouvelles inscriptions | Seul le PDG recevait une notification | Une notification par gestionnaire disposant de la permission |
| 9 | Aucun réglage de l'**habillage du QR de table** | Fonction inexistante | Nouveau module `table-qr-artwork.js` + panneau « QR de table et numéro affiché » |
| 10 | **404 dans la console** de l'écran PDG | L'écran lisait `/api/admin/table-qr-artwork`, seule l'adresse publique existait | Les deux adresses sont servies (lecture PDG authentifiée) |
| 11 | Comptes de recette **codés en dur** et périmés dans `recette-roles.js` | Valeurs figées d'une passe précédente | Lecture de `tools-m15/recette-comptes.json` |

## 2. Ce qui a été ajouté

- **Occupation des tables** (§2.2–§2.4) : ligne d'occupation persistante (client, heure, commandes,
  montant), libération explicite tracée (auteur + motif), refus `409 TABLE_NOT_SETTLED` si une
  commande n'est pas réglée, libération forcée possible **avec confirmation** et journalisation.
  Fiche de table complète, bouton « Marquer comme disponible », historique par table.
- **Validation + paiement en une action** (§4.3) : dialogue exigeant le moyen de paiement
  réellement utilisé et le montant réellement reçu. Un paiement électronique non confirmé par le
  prestataire est **refusé** (`409 PAYMENT_NOT_CONFIRMED`) ; un écart de montant exige un motif ;
  une deuxième validation est refusée (`409 ALREADY_SETTLED`).
- **Apparence du QR de table** (§3.6) : taille d'affiche, taille du QR, taille/épaisseur/couleur du
  numéro, fond, alignement, position, libellé, **aperçu réel** et contrôle de contraste ≥ 4,5:1.
- **Compteur « N nouvelles »** (§4.6) dans le menu, alimenté par `/api/merchant/orders/new-count`.
- **Couleur des prix réglable par le PDG** (§9), italique imposé, 10ᵉ couleur ajoutée à la palette.
- **Boutons « Actualiser »** réels (marchand, PDG, gestionnaire, fournisseur, contrôle marchand)
  avec retour visuel et message d'échec explicite ; **« Télécharger l'application »** présent sur
  tous les espaces.

## 3. Ce qui a été supprimé (uniquement ce que le client a demandé)

- La fenêtre **« Code d'autorisation d'inscription »** (`#codeGate`) et son script `signup-gate.js`.
- La vérification et la consommation d'un code à l'inscription côté serveur.
- La rubrique gestionnaire **« Codes d'inscription »** (remplacée par « Inscriptions à valider »,
  qui ouvre la validation réelle et reste soumise à la permission du PDG).
- Un **doublon** de bouton d'installation dans l'écran PDG.

**Aucune donnée métier n'a été supprimée** : comptes, QR, produits, prix, images, commandes,
historiques et paramètres sont conservés.

## 4. Tests réussis

| Recette | Résultat |
|---|---|
| `npm test` (suite du projet) | **191 tests · 189 réussis · 0 échec · 2 ignorés** |
| `tools-m15/recette-roles.js` (5 espaces, clics réels) | **70/70** |
| `tools-m15/audit-contraste.js` (PDG, marchand, gestionnaire, serveuse, fournisseur) | **29/29** |
| `/tmp/test-occupation.js` (tables §2.2–§2.4) | **21/21** |
| `/tmp/test-settle.js` (validation + paiement) | **12/12** |
| `/tmp/test-settle2.js` (refus, doubles validations) | **5/5** |
| `/tmp/test-artwork.js` (QR de table §3.6) | **7/7** |
| `/tmp/test-perm.js` (permission gestionnaire, désactivée par défaut) | **4/4** |
| `/tmp/signup-submit.js` (inscription autonome, code hérité ignoré) | **2/2** |
| Navigateur : deux catégories de commandes, validation réelle, fiche de table, libération, compteur | **vérifié** (captures dans `captures/`) |

## 5. Tests échoués et causes

Aucun test en échec à la livraison. Deux échecs ont été rencontrés **pendant** la mise au point et
corrigés à la source :

1. `recette-roles.js` → 34/37, puis 69/70 : comptes figés et périmés (corrigé : lecture du fichier
   de comptes), puis 404 `/api/admin/table-qr-artwork` (corrigé : route de lecture ajoutée).
2. `npm test` → 6 échecs après l'ajout de la couleur des prix et du numéro de table verrouillé :
   deux tests décrivaient l'ancien comportement (9 couleurs, 5 paires de contraste) et quatre
   attendaient un champ `#tableNumber` modifiable. Tests mis à jour **et** champ conservé pour la
   saisie manuelle (une commande sur place sans QR reste possible).

## 6. Sauvegardes

| Fichier | Contenu |
|---|---|
| `sauvegardes/sauvegarde-avant-refonte-2026-11-27-2102.tar.gz` | code d'origine (7,4 Mo) |
| `sauvegardes/base-m15-2026-11-27-FINALE.sql` | base complète **livrable**, 96 tables, 428 Ko : commandes en attente, aucune occupation de test |

## 7. Ce qui reste à terminer

- **§6 catégories de commandes + compteur par catégorie** : le compteur global est livré ; le
  classement par catégorie n'est pas commencé.
- **§14.1–§14.7** : la matrice de recette exhaustive (une ligne par critère du prompt) reste à
  formaliser au-delà des 8 recettes automatisées ci-dessus.
- Revue sur téléphone physique (menus latéraux) : les tests sont faits en émulation 390×844.
- **Aucun envoi sur GitHub n'a été effectué** : le dépôt du client n'est pas accessible depuis cet
  environnement (l'outil GitHub n'est pas connecté ici). Le colis est prêt à être poussé tel quel,
  toutes les commandes sont dans `LIRE-MOI.md`, section « Mettre en ligne ».

## 8. Défauts connus, non corrigés dans cette passe

1. `PUT /api/admin/managers/:id` exige un identifiant même pour modifier un seul nom : le message
   d'erreur ne désigne pas le champ réellement fautif.
2. `PATCH /api/admin/managers/:id` annoncé dans le code répond **404** (les permissions passent par
   `PATCH /api/admin/control/managers/:managerId`, qui fonctionne et est testée).
3. Limiteur de connexion fournisseur : 8 tentatives / 10 minutes / IP — comportement voulu, à
   connaître avant une campagne de recette.
4. L'adresse affichée sous le QR fournisseur reprend l'hôte de la requête ; en production elle
   dépend de la configuration de liens publics existante. **Aucune variable d'environnement n'a été
   modifiée.**

## 9. Dernière vérification (avant expédition des corrections)

- **Installation sur base neuve** : base vide créée de zéro → au premier démarrage, `table_occupations`,
  `payment_confirmed_at/by`, `payment_confirmed_by_role` et `occupation_status` existent sans aucune
  commande `psql` manuelle (le schéma d'occupation est désormais appliqué par `store.js`, comme les
  autres migrations). Accueil → **200**.
- **Patch de correction rejoué sur le colis M15 complet** : `patch -p1` sort à 0, supprime bien
  `public/signup-gate.js`, et les **45 fichiers** obtenus sont identiques à l'octet au code expédié.
- `npm test` sur cette copie patchée : **189 réussis · 0 échec · 2 ignorés**. Recette par rôle : **70/70**.

---

## 10. Passe de vérification du 28/11 — trois défauts trouvés et corrigés

Cette passe a consisté à **réinstaller le colis depuis zéro** (PostgreSQL neuf, `npm install` neuf,
aucune base existante) au lieu de faire confiance aux tests précédents. Trois défauts réels en sont
sortis.

### 10.1 Changement de mot de passe : le marchand était déconnecté pour de bon

`POST /api/merchant/auth/change-password` réémettait le cookie **sans identifiant de session**
(`setMerchantSession(res, updated)`), alors que `changeMerchantPassword` incrémente `token_version`.
Résultat : la requête suivante était refusée (« Session marchand expirée »), la reconnexion était
bloquée par le verrou de session unique (`409 MERCHANT_SESSION_ACTIVE`), et le compte devenait
**inutilisable jusqu'à expiration du verrou (30 min)**. C'est exactement le parcours d'un nouveau
compte (mot de passe temporaire → changement obligatoire).

Correction : le changement de mot de passe libère l'ancien verrou, en prend un neuf et émet le
cookie avec ce nouvel identifiant. Vérifié : `login → change-password → me → PUT /store → équipe`
répond 200 à chaque étape.

### 10.2 Réinitialisation par lien : même cause, même conséquence

`completeMerchantPasswordResetByToken` posait aussi un cookie sans identifiant de session, donc une
session refusée dès la première requête. Correction : acquisition du verrou avant émission du
cookie ; si un autre appareil détient la session, aucun cookie n'est posé et la réponse l'indique.

### 10.3 Recette `mission11-historiques-postgres` : le test ne testait rien

Son `cookieFrom()` renvoyait **aussi les cookies de rôle effacés** (`nom=`) et, du même coup, le
cookie marchand ; le serveur répondait « Sessions de rôles différentes détectées » et le test
s'arrêtait au premier appel. Le filtre a été corrigé **et** le test adapter à la règle de session
unique (réutiliser la session après changement de mot de passe au lieu de se reconnecter).
C'est ce test qui a mis au jour 10.1 et 10.2.

### 10.4 Schéma d'occupation jamais appliqué (trouvé à l'installation)

`schema-mission15-occupation.sql` n'était dans aucune liste de migrations : une base neuve
démarrait **sans `table_occupations`**. Ajouté à `store.js`. Vérifié sur base vide : la table et les
colonnes `payment_confirmed_*` existent dès le premier démarrage, sans `psql` manuel.

### Résultats après corrections (colis réinstallé depuis zéro)

| Contrôle | Résultat |
|---|---|
| `npm test` | **191 tests · 189 réussis · 0 échec · 2 ignorés** |
| Recette par rôle (5 espaces) | **70/70** |
| Audit de contraste | **29/29** |
| Base neuve → schéma complet au 1er démarrage | `table_occupations` + colonnes de paiement présentes |
| Parcours `login → change-password → store → équipe` | 200 / 200 / 200 |

### Deux tests à connaître avant de relancer `npm test`

- Le test PostgreSQL du catalogue exige `DATABASE_URL_TEST` **et** une base isolée : si on le lance
  contre la même base que les autres tests, il reste bloqué sur « serveur PostgreSQL de test non
  démarré » (le port 4851 est alors occupé par un autre test). C'est un défaut de la suite, pas du
  produit.
- Plusieurs tests lancent un serveur sur un port fixe : sans `DATABASE_URL`/`DATABASE_URL_TEST`
  distincts et une base vide, les échecs sont des collisions de ports, pas des régressions.

---

## 11. Passe « simplicité » du 29/11 — corrections après votre capture

### 11.1 Un vrai bug de fonctionnalité : l'écran « Tables » de l'équipe ne s'ouvrait pas

`GET /api/staff/tables` renvoyait **400** `(usage || []).map is not a function`. Cause :
`getServicePointUsage()` renvoie un **dictionnaire** `{ pointId: nombre }`, et la route le
parcourait avec `.map` comme un tableau. Conséquence : la rubrique **Tables** de l'espace serveuse
affichait le message d'erreur au lieu des tables. Corrigé, vérifié : `200`, 1 table listée
« Occupée · 14 commande(s) », affectation possible.

### 11.2 Le doublon de bouton « Installer l'application » (votre capture)

Deux boutons coexistaient : celui de la barre du haut et un second dans l'en-tête de page.
Celui de l'en-tête est **supprimé**. Il ne reste qu'un bouton, dans la barre du haut, avec le
libellé court « Installer l'application » pour ne plus chevaucher « Système opérationnel ».

### 11.3 Le chevauchement des lignes « Codes QR récemment modifiés » (votre capture)

La grille de chaque ligne ne remplissait pas la largeur du panneau : les libellés passaient sous la
ligne suivante. Chaque ligne est maintenant une carte pleine largeur (`width:100%`, colonnes
`34px / 1fr / auto`, hauteur minimale 54 px). Plus aucun chevauchement.

### 11.4 Simplification de la manipulation

| Avant | Après |
|---|---|
| **10 icônes de 15 px** par ligne de QR (aperçu, modifier, PNG, SVG, lien, imprimer, historique, attribuer, suspendre, supprimer) | **3 boutons lisibles** : « Aperçu », « Télécharger », « ⋯ » (les 8 autres actions dans un menu, groupées, avec « Supprimer » en rouge) |
| Bouton « Vue d'ensemble » parmi les 3 grosses actions du marchand (ce n'est pas une action) | Retiré de cette rangée ; il reste dans le menu latéral |
| Rappels décoratifs occupant la place du travail (« Un QR, mille usages », encarts d'information) | Masqués dans les 6 espaces |
| Cibles tactiles de 29-32 px | 40-44 px minimum (doigt, téléphone, gants) |
| 4 cartes de chiffres en 2+1+1 avec un trou sur téléphone | 2 × 2, sans trou |
| Lignes d'actions qui débordaient sur téléphone | Elles passent à la ligne, le menu « ⋯ » s'ouvre en dessous |

Une seule feuille de finition ajoutée, `theme-simplicity.css`, chargée en dernier dans les 6
espaces. **Aucune donnée n'est masquée, aucune fonction supprimée.**

### 11.5 Audit de tous les boutons, sur les 5 espaces

Chaque bouton et chaque lien visible de chaque vue (21 vues PDG, 8 marchand, 13 gestionnaire,
12 serveuse, 6 fournisseur) a été cliqué par un navigateur réel : un bouton est déclaré cassé si
**aucune** requête, aucune fenêtre, aucun changement de vue et aucun message n'en résulte.
Résultat : **0 bouton sans effet** ; les seules erreurs réseau sont des `401`/`403` attendus
(cloisonnement des rôles, vérifié par ailleurs).

### Résultats après cette passe

| Contrôle | Résultat |
|---|---|
| `npm test` | **191 tests · 189 réussis · 0 échec · 2 ignorés** |
| Recette par rôle (5 espaces) | **70/70** |
| Audit de contraste | **29/29** |
| Boutons sans effet | **0** sur 5 espaces |
| Débordement horizontal 390 px / 1440 px | aucun sur les 5 espaces |

### 11.6 Deuxième passe du 29/11 — après régénération demandée

Trois défauts restaient visibles sur les captures ; ils sont corrigés ici.

1. **Écran marchand : pastille verte vide en bas du menu.** Le bouton « Télécharger
   l'application » y perdait son texte (le style de la barre latérale forçait le libellé à la
   largeur zéro). Il affiche de nouveau « Télécharger l'application » **avec son icône**, et une
   règle globale empêche désormais tout bouton d'installation de rester à l'écran sans texte.
2. **Écran PDG : plus aucun bouton d'installation visible.** Ma règle précédente masquait le
   bouton dès que le navigateur ne proposait pas l'installation directe — le PDG n'avait alors
   plus aucun moyen de télécharger l'application. La règle est inversée : le bouton reste
   **toujours visible**, compact (34 px) dans la barre du haut, et le module PWA explique quoi
   faire quand l'installation directe n'est pas proposée. Sur écran étroit (< 900 px) le badge
   « Système opérationnel » s'efface pour lui laisser la place.
3. **Petites touches de lisibilité** : les deux boutons rouges (modifier / supprimer) d'une ligne
   d'équipe sont désormais distingués (modifier en ton neutre, seul « Supprimer » rouge), et les
   boutons pleine largeur ne collent plus au texte suivant.

Bilan des boutons d'installation, mesuré au navigateur (`offsetParent !== null`) :

| Espace | Avant la passe | Après |
|---|---|---|
| PDG | 2 boutons superposés | **1** (barre du haut, toujours visible) |
| Marchand (connecté) | 2 (dont 1 pastille vide) | **1** (bas du menu, « Télécharger l'application ») |
| Gestionnaire | 3 | **1** (menu latéral) |
| Équipe | 1 | **1** |
| Fournisseur | 1 | **1** |
| Connexion (tous espaces) | 1 par écran de connexion — conservé | identique |

Contrôles rejoués après ces corrections : `npm test` **191 · 189 · 0 · 2**, recette 5 espaces
**70/70**, contraste **29/29**, boutons sans effet **0**.

### Fichiers touchés

`staff-routes.js` (bug tables), `public/index.html`, `public/merchant.html`, `public/manager.html`
(boutons d'installation uniques), `public/merchant-shell-m14.css`, `public/theme-simplicity.css`
(nouveau), les 6 fichiers HTML des espaces (lien de la feuille), `public/admin.js` (ligne Codes QR),
`test/mission14-structure-menus.test.js` (la couche de finition est autorisée en dernier).

## 12. Passe du 29/11 (deuxième envoi) — défilement des fiches et propagation des modifications

Deux défauts signalés après le premier colis correctif.

### 12.1 « Je n'arrive pas à faire défiler le compte d'un marchand » — la page derrière défilait

Cause exacte : la feuille `admin.css` donnait `overflow: hidden` à la **carte** de la modale et
`overflow: auto` seulement au bloc `.modal-body`. Or la fiche « Modifier un gestionnaire » place le
formulaire (`<form>`) **entre** ces deux éléments : le formulaire n'avait donc aucun défilement
propre, il grandissait à 1 151 px dans une carte de 589 px, le surplus était coupé, et la molette
allait jusqu'à la page du dessous — d'où l'impression que « le compte reste intact et que c'est
l'arrière-plan qui défile ».

Correction, en trois endroits :

| Fichier | Correction |
|---|---|
| `public/admin.css` | `.modal-card > form` devient une colonne flex qui ne peut pas grandir ; `.modal-body` (dans le formulaire) est la seule zone qui défile |
| `public/manager.css` | même correction pour les fiches du gestionnaire (bénéficiaire, commande, déclaration d'espèces) ; le pied « Annuler / Enregistrer » reste collé en bas |
| `public/theme-simplicity.css` | `overscroll-behavior: contain` sur les modales : la page derrière ne bouge plus du tout, ni à la molette, ni au clavier, ni au doigt |

Mesure au navigateur, fiche gestionnaire dans une fenêtre de 620 px de haut : le corps de la modale
défile de **520 px** et `window.scrollY` reste à **0** (auparavant : 0 px de défilement interne et
20 px de page). Les cases à cocher des permissions, qui s'étiraient sur toute la largeur et
repoussaient leur libellé hors du panneau, sont redevenues des cases de 16 px alignées à gauche.

### 12.2 « Les permissions ou modifications faites sur un compte marchand se répercutent sur ce compte »

Le mécanisme existait côté données (ce que le PDG enregistre est bien écrit en base), mais il était
inutilisable en pratique : **chaque enregistrement révoquait la session du marchand**. `updateMerchant`
incrémentait `token_version` ; le marchand recevait `401` et devait se reconnecter — et avec la règle
de session unique, il devait d'abord attendre la fin de son ancienne session. Vu de son côté, « la
modification ne se répercute pas ».

Ce qui change :

1. **La correction d'identité ne déconnecte plus.** `token_version` n'est incrémenté que si le
   **statut** du compte change réellement (suspension, blocage, réactivation) — car là, la coupure
   est voulue. Nom, e-mail, téléphone, responsable : la session reste valide.
2. **La modification arrive en direct.** Le serveur publie un événement `account_updated` sur le flux
   déjà ouvert par l'espace marchand ; son nom, son en-tête et sa fiche « Mon compte » se mettent à
   jour sans actualisation. Une veille de secours vérifie toutes les 2 minutes si le direct est coupé.
3. **Le marchand peut corriger sa propre fiche** (nom, téléphone, e-mail) depuis Paramètres → Mon
   compte → Identité du compte. La correction est écrite en base, journalisée, et le PDG la voit au
   rechargement de la fiche marchand.
4. **Nouvelles routes** : `GET /api/merchant/account` (lecture fraîche) et `PUT /api/merchant/account`
   (écriture par le marchand, même origine exigée, validation identique à celle du PDG).

Vérifié par un parcours réel à deux navigateurs : le marchand garde le nom « Awa Koné » ; le PDG
enregistre « Awa Koné · propagation auto » ; **sans aucune action du marchand**, l'en-tête de son
espace affiche le nouveau nom ; sa session répond toujours `200` ; il corrige ensuite sa fiche, et le
PDG relit « Awa Koné ». Deux tests de non-régression ajoutés
(`test/mission15-propagation-modales.test.js`).

### Résultats après cette passe

| Contrôle | Résultat |
|---|---|
| `npm test` | **193 tests · 191 réussis · 0 échec · 2 ignorés** |
| Recette par rôle (5 espaces) | **70/70** |
| Audit de contraste | **29/29** |
| Boutons sans effet | **0** |
| Défilement de la fiche gestionnaire | corps défilant 520 px, page 0 px |
