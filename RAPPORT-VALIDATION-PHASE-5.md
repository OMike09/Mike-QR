# RAPPORT DE VALIDATION — PHASE 5
## « Gestion des commandes et espace du personnel »

**Application :** Mike Digital — commandes par QR code (nouvelle construction)
**Date d'exécution :** 29 novembre 2026
**Base de développement :** PostgreSQL `mikedigital` — **base de test :** `mikedigital_test`
**Garantie apportée :** chaque chiffre de ce rapport sort d'une exécution réelle dans cet
environnement : `npm test` sur une base recréée, et une recette navigateur (Chromium) qui clique,
remplit et vérifie en base. Aucun résultat n'est recopié d'un essai précédent.

---

## 1. Verdict

| Contrôle | Résultat |
|---|---|
| Suite de tests complète (`npm test`) | **176 / 176** — 0 échec |
| dont phase 5 (`test/15-commandes-personnel.test.js`) | **32 / 32** |
| dont phases 1 à 4 (non-régression) | **144 / 144** |
| Recette navigateur (`tools/recette-phase5.js`) | **47 / 47** vérifications |
| Comptes réellement distincts testés | 5 (2 gérants, 1 serveuse, 1 serveur, 1 administrateur) |
| Établissements réellement testés | 2 en recette (+ 2 de démonstration) |
| Erreurs JavaScript pendant la recette | 0 |
| Débordement horizontal sur téléphone | 0 px (390 × 844) |

**La phase 5 est fonctionnelle et vérifiée.** Ce n'est pas une démonstration visuelle : les
commandes passées dans la recette sont de vraies lignes dans `orders`, `order_items`, `payments`,
`order_status_history` et `audit_log`, relues par SQL après les clics.

---

## 2. Ce qui a été livré

### 2.1 Réception des commandes
- Commande passée depuis le QR d'une table (`POST /api/public/qr/:code/orders`) → statut `pending`,
  numéro attribué **par la base sous verrou** (`orders_numero()`), unique par établissement.
- Référence affichée : `CMD-00042 · MAQUIS` — deux établissements ont chacun leur `CMD-00001`.
- Tout est conservé : nom et prix de l'article **copiés** au moment de la commande, quantité, note
  du client, observation, table, heure.
- Double envoi (même `idempotencyKey`, y compris clic double sur un téléphone lent) : une seule
  commande, la seconde requête renvoie la même.

### 2.2 Traitement en salle
- **Accepter** : `accepted_at` + `accepted_by` renseignés (test 15.7, recette n° 12).
- **Refuser** : motif obligatoire (≥ 4 caractères), conservé dans `refusal_reason` avec son auteur ;
  refus d'une commande déjà payée (`ORDER_PAID`).
- **En préparation → Prête → Servie / remise** : transitions contrôlées, aucun retour en arrière
  silencieux ; chaque étape écrit une ligne dans `order_status_history` (auteur, heure, motif, source).
- **Produit indisponible** : la ligne est marquée, **le total est recalculé sans elle** (le client ne
  paie pas ce qui n'est pas servi), rien n'est supprimé. Vérifié en recette : 6 700 F → 700 F, la
  ligne restant enregistrée avec son motif.
- **Annuler** : motif obligatoire, permission `orders.cancel`, impossible sur une commande payée.
- **Servies à encaisser** : une commande servie mais non soldée quitte la file de traitement et
  apparaît dans une section distincte — sans quoi l'argent ne pourrait plus être enregistré après
  la remise au client.

### 2.3 « Commandes validées et payées » (titre exact demandé)
Une commande n'y figure que si **les trois faits sont constatés en base** :
1. `accepted_at` non nul (acceptée par une personne identifiée) ;
2. `status IN ('served','completed')` (remise au client) ;
3. `payment_status = 'paid'` **et** au moins un paiement au statut `confirmed`.

Un simple clic sur « payer » ne suffit donc pas (test 15.13). L'écran affiche, pour chaque ligne :
montant payé, moyen de paiement, **qui a validé**, **qui a confirmé le paiement**, référence de la
transaction. Test 15.14 : sans confirmation par une personne habilitée, la commande reste dehors.

### 2.4 Espace du personnel (`/equipe/`)
- Mêmes routes que l'espace marchand, mais menu construit à partir des **permissions effectives**
  renvoyées par le serveur : un serveur voit `Mes tables`, `Commandes`, `Commandes validées et
  payées`, `Historique des commandes`, `Mon compte`.
- Aucun bouton décoratif : un bouton n'apparaît que si le droit existe, et le serveur le revérifie
  (test de contournement : appel direct de l'API d'encaissement → **403**).
- Alertes des nouvelles commandes : flux SSE + reprise au curseur `since` + sondage de secours +
  alerte sonore WebAudio activable (bouton « Tester le son »), sans aucune bibliothèque externe.
- « Se déconnecter » est **le dernier élément du menu**, vérifié par mesure de position.

### 2.5 Comptes du personnel
- Un compte **par personne** (identifiant unique sur toute la plateforme), jamais de compte partagé.
- Création par le gérant : mot de passe initial affiché **une seule fois**, changement imposé à la
  première connexion.
- Droits bornés côté serveur : on n'accorde que ce que l'on possède, jamais à soi-même, jamais à un
  compte de plateforme ou au propriétaire, jamais un droit que la cible possède et pas soi.
- **Retrait explicite prioritaire sur le rôle** : le responsable retire `payments.record` à la
  serveuse → bouton disparu, API en 403 (recette n° 37 à 39).
- Suspension : connexion refusée **et** sessions ouvertes révoquées immédiatement. Réinitialisation :
  nouveau mot de passe, toutes les sessions du membre fermées.

### 2.6 Historique, recherche, traçabilité
- Recherche par numéro, nom du client, téléphone, table, statut, paiement, date ; pagination réelle.
- Rien n'est effacé : refusées et annulées restent consultables avec leur motif.
- `audit_log` est **immuable** en base (déclencheurs) : même le serveur ne peut pas réécrire
  l'activité d'un employé (test 15.28). Le journal nomme l'auteur, l'heure et l'action.

---

## 3. Anomalies trouvées pendant la phase et corrigées

Toutes ont été trouvées par les tests ou la recette, pas à l'œil.

| # | Anomalie | Cause | Correction |
|---|---|---|---|
| 1 | Impossible d'enregistrer un refus | contrainte `orders_status_check` sans `refused` | migration `011` : contrainte complétée (migration livrée non réécrite) |
| 2 | `/orders/nouvelles` renvoyait « identifiant invalide » | la route générique `/orders/:orderId` capturait le mot `nouvelles` | route générique déplacée après les chemins fixes, avec commentaire d'ordre |
| 3 | Paiement refusé sur `CMD-00012` | identifiant numérique non résolu | `resoudreCommande()` : UUID ou `CMD-…`, sinon `ORDER_ID` 400 / `ORDER_NOT_FOUND` 404 |
| 4 | Détail d'une commande sans les `*_par_nom` | sous-requêtes JSON de types contradictoires | colonnes brutes aliasées + reconstruction de `acceptee_par` / `refusee_par` / `servie_par` |
| 5 | Création d'un membre d'équipe en erreur 500 | `42P08` : même paramètre utilisé en `text` et en `uuid` | casts `::uuid` sur les `INSERT audit_log` |
| 6 | Le flux SSE n'envoyait jamais l'événement de commande | la réponse était rendue puis refermée par le cadre HTTP | `{streamed:true}` : le handler rend la main, le flux s'alimente ensuite |
| 7 | La suite de tests restait suspendue après le dernier test | minuteries du flux SSE retenant le processus | `unref()` sur les minuteries + fermeture explicite des connexions de test |
| 8 | Le test 15.29 ratait une trame pourtant reçue | deux lectures concurrentes sur le même flux : la première était abandonnée | une seule lecture en vol, conservée entre deux attentes |
| 9 | L'API de détail ne renvoyait plus `items` (formes historique) | renommage en `articles` en phase 5 | alias `items` + `articles`, aucun client cassé (test 05.6 / 05.7 / 05.10) |
| 10 | Deux fenêtres modales empilées, deux boutons identiques | modale précédente jamais fermée | une seule fenêtre à la fois, la nouvelle ferme l'ancienne |
| 11 | Menu construit avant la lecture des droits → rubriques visibles mais inaccessibles | ordre du démarrage | les droits sont lus **avant** le menu |
| 12 | « Mes tables » d'un serveur proposait créer / imprimer / archiver et affichait des images de QR cassées | interface non filtrée par permission | boutons, lien PDF et images conditionnés au droit `tables.manage` / `venue.manage_qr` |
| 13 | Après « servie », plus aucun moyen d'encaisser | la commande quittait la file de travail | route et section « Servies, à encaisser » |
| 14 | Le script de recette laissait des établissements de test en base | nettoyage bloqué par les déclencheurs d'audit | nettoyage explicite (rôle de réplication, réservé au script) ; base de démonstration revérifiée après coup |
| 15 | Sur l'écran du personnel, deux entrées du menu paraissaient actives en même temps (« Mes tables » et « Commandes ») | le menu était reconstruit (compteurs) après le rendu de la vue, sans remettre la marque de la page courante | le menu est reconstruit **puis** la rubrique courante remarquée à chaque affichage |
| 16 | « Mes tables » d'un serveur chargeait une image de QR à laquelle il n'a pas droit, affichée cassée | vignette affichée dès qu'un QR existe, sans tester le droit | vignette et lien réservés au droit `venue.manage_qr` ; mention « QR actif — géré par le responsable » sinon |
| 17 | **La connexion ne passait pas pour le PDG** : le compte `pdg` n'existait pas en base | le jeu de démonstration n'avait été rejoué que partiellement ; puis `seed-demo.js` échouait sur un compte de même identifiant sans e-mail (`users_username_unique`) | le seed retrouve un compte par e-mail **ou** par identifiant ; connexion vérifiée pour les 8 comptes (voir § 4.4) |
| 18 | Un serveur se connectant atterrissait sur l'espace marchand, dont le tableau de bord lui est refusé | redirection unique vers `/espace/` | redirection décidée côté serveur selon les droits : `/admin/` (plateforme), `/espace/` (gestion), `/equipe/` (personnel) — test 15.30 bis |
| 19 | Après plusieurs essais ratés, l'écran de connexion restait muet : impossible de savoir qu'il restait un essai, ni que le compte venait d'être verrouillé 15 minutes | l'API répondait un 401 uniforme, puis un 429 générique | le refus indique les essais restants (`details.essais_restants`, affiché à part) et, une fois verrouillé, le délai exact ; message principal inchangé pour un identifiant inconnu (test 02.2) — test **02.2 bis** |
| 20 bis | **« Une erreur interne est survenue » sur l'écran de connexion** (constaté sur la capture du client, identifiant `PDG`) : un caractère illisible dans le champ identifiant faisait échouer la requête en base (code PostgreSQL `22021`) | seules les erreurs `22P02` étaient traduites en refus ; les autres erreurs de classe 22 tombaient en 500, **et n'étaient même pas consignées** (`error.status` = 400 par défaut, donc le journal `status >= 500` ne se déclenchait jamais) | tout `22xxx` devient un refus explicite `INVALID_INPUT` (« Effacez le champ et retapez-le »), les caractères de contrôle sont retirés de l'identifiant avant la requête, et le journal dépend désormais de `code >= 500` — test **02.2 ter** |
| 20 | Le plafond par adresse IP était `8 × 3 = 24` échecs pour **tous** les comptes d'un même réseau : un bureau ou un opérateur mobile pouvait bloquer la connexion des autres | seuil dérivé du seuil par identifiant | plafond propre `LOGIN_MAX_ATTEMPTS_PER_IP` (64 par défaut), réglable sans toucher au code |

---

## 4. Preuves

### 4.1 Tests automatisés
```
$ npm test
# tests 176
# pass 176
# fail 0
```
`test/15-commandes-personnel.test.js` (32 tests) couvre : non-régression des phases 1 à 4, numéro et
unicité, contenu complet de la commande, anti-doublon, file de travail, acceptation, refus motivé,
préparation, remise, produit indisponible, annulation, validées-payées, espèces, paiement
électronique, persistance après reconnexion, recherche, plusieurs commandes sur une table, dette de
table, libération sans perte, permissions du serveur, isolation entre établissements, non-élévation
de privilèges, création de compte, suspension, réinitialisation, activité lisible et non effaçable,
flux temps réel et rattrapage, coupure réseau, erreurs de routage.

### 4.2 Recette navigateur — 47 vérifications
```
$ node tools/recette-phase5.js
47/47 vérifications réussies.
```
Elle crée deux établissements (maquis + restaurant) par le parcours d'inscription réel, trois
commandes client, puis :

| Capture | Ce qu'elle montre |
|---|---|
| `01-commandes-nouvelles.png` | deux commandes reçues, compteurs réels, boutons selon les droits |
| `02-commande-servie.png` | commande servie, section « à encaisser » |
| `03-encaissement.png` | encaissement : montant, moyen, reste dû |
| `04-commandes-validees-payees.png` | titre exact, montant payé, validée par / confirmée par |
| `05-refus.png` | commande refusée avec son motif, disparue de la file |
| `06-ajout-membre.png` | création d'un compte de serveuse, droits cochés un par un |
| `07-equipe.png` | fiche du membre : rôle, droits effectifs, actions |
| `08-espace-personnel.png` | espace `/equipe/` : menu réduit, déconnexion en bas |
| `09-mes-tables-personnel.png` | tables en lecture seule : ni création, ni QR, ni archivage |
| `10-etablissement-b.png` | second établissement : uniquement ses commandes |
| `11-historique.png` | recherche et filtres |
| `12-mobile-commandes.png` | téléphone 390 × 844, aucun débordement |

Fichier de résultats : `tools/captures-phase5/resultats.json`.

### 4.4 Connexions vérifiées de bout en bout (navigateur, base de démonstration)

| Identifiant | Mot de passe | Arrivée | Rôle |
|---|---|---|---|
| `pdg` | `Demo-MikeDigital-2026!` | `/admin/` | administrateur général |
| `gestion` | `Demo-MikeDigital-2026!` | `/admin/#/mon-compte` | gestionnaire de plateforme |
| `baobab` | `Demo-MikeDigital-2026!` | `/espace/` | marchand — Maquis Le Baobab |
| `lagune` | `Demo-MikeDigital-2026!` | `/espace/` | marchand — Bar La Lagune |
| `maquis.baobab` | `Demo-Marche-2026!` | `/espace/` | marchand — Maquis Le Baobab (phase 3) |
| `resto.palmier` | `Demo-Marche-2026!` | `/espace/` | marchand — Restaurant Le Palmier |
| `awa.serveuse` | `Demo-MikeDigital-2026!` | `/equipe/` | serveuse — lecture seule sur les tables, pas d'encaissement |
| `admin` | `Admin-Phase4-2026!` | `/admin/` | administrateur (compte de la phase 4) |

### 4.3 Ce que la recette a réellement vérifié en base
- `accepted_by` et `accepted_at` renseignés après le clic « Accepter » ;
- total recalculé après « Indisponible » (6 700 F → 700 F) sans suppression de ligne ;
- `payment_status = 'paid'` **et** paiement `confirmed` après encaissement ;
- `refusal_reason` conservé et commande sortie de la file ;
- compte de serveuse créé, `must_change_password = true`, aucun droit sensible ;
- retrait d'un droit du rôle par le responsable, puis **403** côté API pour la serveuse ;
- 404 sur les commandes d'un autre établissement.

---

## 5. Limites connues (à ne pas masquer)

1. **Pas d'essai sur appareil réel dans ce tour.** Les recettes tournent dans Chromium (bureau et
   émulation 390 × 844). Un essai sur téléphone physique, avec QR imprimé et scanné par l'appareil
   photo, reste à faire sur le terrain.
2. **Pas de terminal de paiement électronique.** Un paiement mobile est enregistré avec sa référence
   opérateur puis confirmé par une personne habilitée : aucune intégration Wave / Orange Money /
   MTN n'existe à ce stade, et rien ne le simule.
3. **Flux temps réel = SSE**, pas WebSocket : suffisant pour pousser des commandes, mais pas de
   communication bidirectionnelle. Derrière un proxy qui coupe les connexions longues, le sondage de
   secours (20 s) prend le relais.
4. **Notifications sonores** : le navigateur peut bloquer l'audio avant la première interaction ;
   le bouton « Tester le son » sert précisément à débloquer et à vérifier.
5. **`venue_members`** ne gère pas encore les invitations par SMS : le mot de passe initial est
   transmis de la main à la main par le responsable, affiché une seule fois.
6. **Remboursements** : le statut `refunded` existe en base, mais aucun écran ne les enregistre
   encore (le message invite à ne pas annuler une commande payée). À traiter dans une phase dédiée.
7. **Migrations** : `011` est livrée avec `ctrl`. Toute correction future devra passer par `012_…` ;
   `migrate.js` refuse de rejouer une migration dont l'empreinte a changé.
8. **Verrouillage de connexion** : 8 essais ratés verrouillent le compte 15 minutes ; le délai est
   annoncé à l'écran, mais il n'existe pas encore de déverrouillage self-service (le PDG peut le faire
   depuis l'administration). Les compteurs de démonstration ont été remis à zéro avant livraison.

---

## 6. État de la base et des fichiers livrés

- Base de démonstration : `maquis.baobab` et `resto.palmier` (mot de passe `Demo-Marche-2026!`),
  administrateur `admin` / `Admin-Phase4-2026!`. **Aucun résidu de recette** : vérifié après
  exécution (`0` établissement, `0` compte, `0` commande de recette ; il reste la commande de
  démonstration `C-MX1TK6NC-001`).
- Comptes de démonstration : le serveur de démonstration `serveuse` (rattachée au maquis) permet de
  voir l'écran du personnel sans créer de compte. Un compte de personnel créé par la recette est
  supprimé avec son établissement : le gérant doit le recréer s'il veut le retrouver.
- Ancienne construction (`qr-studio`, colis des missions précédentes, captures et sauvegardes
  d'alors) : d'abord déplacée dans `_archive-ancienne-construction/`, puis **supprimée le
  30 novembre 2026** avec l'accord de l'utilisateur, pour libérer la racine du projet. Les
  documents sont conservés dans `ANCIENNE-CONSTRUCTION-RAPPORTS/`, les données de l'ancienne base
  dans `audit/`. Elle n'était ni lue ni modifiée par la nouvelle application.
- Migrations appliquées : `001` → `011` (11 au total), empreintes vérifiées par `migrate.js`.
- Archive livrée : `OYMIKE-PHASE5-COMMANDES-PERSONNEL-2026-11-29.zip`, 274 fichiers. Son empreinte
  SHA-256 n'est **pas** recopiée ici : elle est dans `OYMIKE-PHASE5-SHA256.txt`, livré à côté de
  l'archive. C'est ce fichier qui fait foi, car reconstruire le ZIP change l'empreinte.
- Sauvegarde de la base de démonstration avant livraison : `backups/mikedigital-2026-11-29T14-11-26-228Z.dump`
  (SHA-256 `013e197b5901dd0da9b704f12480a68cfeb24958bd738206308f10f04532a808`).

---

## 7. Conclusion

Les 23 points obligatoires de la phase 5 sont couverts, testés et rejouables :

- réception automatique, numéro unique, données complètes ;
- « Nouvelles commandes » avec signal visuel et sonore ;
- accepter / refuser motivé / produit indisponible / préparation / prête / servie, avec auteur et
  heure de chaque changement ;
- « Commandes validées et payées » où validation et paiement sont deux faits distincts, constatés
  en base ;
- cycle de vie complet et paiement séparé ;
- commandes rattachées aux tables, plusieurs commandes sans écrasement, libération sans perte ;
- espace gérant et espace serveurs, permissions vérifiées côté serveur, aucun droit accordé par
  défaut, aucune élévation possible ;
- comptes du personnel individuels, suspension et réinitialisation effectives ;
- notifications temps réel avec reconnexion et rattrapage ;
- historique et recherche ; journal des actions non effaçable ;
- simplicité d'usage : deux rubriques de commandes en évidence, boutons larges, déconnexion en bas.

**Phase 6 non commencée.** Aucune fonctionnalité de la phase suivante n'a été anticipée.

## 8. Livrables de ce tour

| Fichier | Contenu |
|---|---|
| `OYMIKE-PHASE5-COMMANDES-PERSONNEL-2026-11-29.zip` | application complète (274 fichiers), hors `node_modules` |
| `OYMIKE-PHASE5-SHA256.txt` | taille, nombre de fichiers, empreinte SHA-256 de l’archive et de la sauvegarde |
| `RAPPORT-VALIDATION-PHASE-5.md` | ce rapport |
| `tools/captures-phase5/` | 12 captures + `resultats.json` |
| `tools/recette-phase5.js` | recette rejouable (47 vérifications) |
| `docs/PLAN-PHASE-5.md`, `docs/API.md`, `docs/03-SCHEMA-BDD.md`, `LIRE-MOI.md` | documentation mise à jour |

L’empreinte est recalculée à chaque reconstruction de l’archive : celle qui fait foi est celle du
fichier `OYMIKE-PHASE5-SHA256.txt` livré à côté du ZIP.
