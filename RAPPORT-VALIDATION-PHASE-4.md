# RAPPORT DE VALIDATION — PHASE 4

**Tables et QR codes** · Mike Digital / MikeDigital
Date : 29 novembre 2026 · Environnement de recette : serveur local, PostgreSQL 17.12, Node 20.20.2

> Ce rapport ne déclare fonctionnel que ce qui a été **exécuté et vérifié**. Les points qui n'ont
> pas été testés sont indiqués comme tels, sans être présentés comme acquis. En particulier :
> **aucun QR n'a été scanné physiquement sur papier** avec un téléphone (voir §5 et le document
> `docs/PREUVES-QR-PHASE-4.md`).

---

## 0. Consigne préalable : ne rien reconstruire

La phase 4 a été construite **par-dessus** les phases 1 à 3, sans refonte :

| Existant réutilisé | Usage en phase 4 |
|---|---|
| `service_points` (migration 003), `table_occupations`, `qr_codes`, `qr_scans` (004) | structures de départ ; **3 colonnes ajoutées seulement** (migration `010_tables_qr.sql`) |
| Architecture `src/modules/<domaine>/service.js` + `src/routes/*.routes.js` | deux modules ajoutés/étendus (`tables`, `qr`), un fichier de routes étendu (`operations.routes.js`) |
| Comptes, rôles et permissions (phases 1 à 3) | `tables.*`, `venue.manage_qr`, `venue.view_stats` ; aucun rôle créé |
| Établissements et espace marchand (phase 3) | rubrique « Mes tables » de `/espace/`, même coquille, même CSS |
| Isolation (`venues.getVenueOr404`, 404 uniforme) | appliquée à toutes les routes de la phase, sans exception |

Aucune base n'a été recréée « à neuf » pour contourner un problème : la seule remise à zéro est
celle de la procédure de recette (base de développement réensemencée avant les mesures).

---

## 1. Ce qui a été construit

### 1.1 « Mes tables » dans l'espace marchand

| Élément demandé | Réalisé | Où |
|---|---|---|
| Ajouter une table | oui — numéro facultatif, places, nom, zone | `POST /api/venues/:id/tables`, bouton « + Ajouter une table » |
| Modifier | oui — numéro, nom, places, zone, activation | `PATCH /api/venues/:id/tables/:tableId` |
| Supprimer **ou archiver selon les règles** | **archivage** (jamais de suppression) : commandes, paiements, historique et scans conservés | `DELETE …/tables/:id` (`deleted_at`) |
| Activer / désactiver | oui — refusé si la table est occupée (`409 TABLE_OCCUPIED`) | `PATCH …{isActive}` |
| Consulter le statut | oui — Disponible (vert), Occupée (rouge), Désactivée (gris), compteurs par statut | cartes de `public/espace/tables.js` |
| Générer / télécharger / imprimer / régénérer un QR | oui — aperçu, PNG, SVG, fiche d'impression, planche PDF, régénération avec confirmation | modale QR + `qr-image`, `qr-planche.pdf` |
| Identifiant unique + numéro visible | UUID technique ≠ numéro affiché (« Table 1 », « Table 2 »…) | `service_points.id` / `service_points.number` |
| Autant de tables que voulu | jusqu'à 200 par établissement (`TABLE_LIMIT`) — plafond assumé, annoncé dans le message d'erreur | `MAX_TABLES` |
| Pas de doublon de numéro dans un établissement | contrôlé en base **et** en code (`409 TABLE_NUMBER_TAKEN`) | index unique partiel + `tables.create` |
| « Table 1 » possible dans deux établissements | oui — l'unicité porte sur `(venue_id, kind, number)` | test 14.2 |

### 1.2 Statuts et cycle de vie

- **Disponible / Occupée / Désactivée** : calculés côté serveur, jamais déduits d'un scan.
- **Un scan ne rend jamais une table occupée** : l'occupation naît de l'enregistrement d'une
  commande (`table_occupations.order_id`) ou d'une action explicite du personnel. Test 14.7.
- **Mise à jour automatique** : la carte passe en rouge dès qu'une commande arrive (test 14.8 et
  recette navigateur étapes 17-18), repasse en vert après libération.

### 1.3 Détail d'une table occupée (données réelles)

Affiche, sans rien inventer : le numéro et le nom, le **nom du client s'il l'a donné** (sinon
« Non communiqué »), la **référence de commande**, l'**heure de début**, le **montant** des
commandes actives, le **statut de paiement** (« Non payée » / « Partiellement payée » / « Payée »),
le **nombre de commandes actives** et le **reste dû**. Les valeurs viennent de `GET …/tables`, qui
les calcule en base (somme des totaux moins les paiements confirmés).

### 1.4 Libération d'une table

- Bouton rouge **« RENDRE DISPONIBLE »**, pleine largeur de la carte.
- Confirmation : « Voulez-vous vraiment libérer cette table ? L'occupation en cours sera clôturée… ».
- Si des commandes ne sont pas soldées : **second avertissement** indiquant le nombre de commandes
  impayées et le montant dû, et rappelant que rien ne sera effacé. L'API refuse d'ailleurs la
  libération sans `force: true` (`409 UNPAID_ORDERS`).
- Clôture de l'occupation (`closed_at`), **historique conservé et consultable** (`GET …/tables/:id`
  renvoie les 30 dernières occupations), **QR toujours utilisable** (test 14.9, recette étape 23).
- **Aucune commande supprimée, aucun paiement annulé** : la libération ne touche qu'à
  `table_occupations`.

### 1.5 QR par table

| Élément demandé | Réalisé |
|---|---|
| Scan ⇒ page publique de l'établissement (nom + logo) | `/q/<code>` → menu public avec en-tête établissement |
| Numéro de table reconnu automatiquement | le serveur renvoie la table du QR ; le client affiche « Vous êtes à : … » |
| Produits / catégories disponibles | menu filtré sur les produits disponibles et non archivés |
| URL sur le domaine public `mikedigital.com` | `PUBLIC_BASE_URL` ; **le serveur refuse de démarrer en production** si l'adresse est technique (`onrender.com`, `localhost`, IP) |
| Identifiant opaque sécurisé, jamais le numéro | 10 caractères tirés dans `abcdefghijkmnpqrstuvwxyz23456789` (≈ 5,9 × 10¹⁴ combinaisons), aucun lien avec le numéro, l'UUID ou le nom |
| Numéro verrouillé côté serveur | toute écriture hors entier 1–9999 ou déjà pris est **rejetée** (`400` / `409`) ; changer le nom ne change pas le code public (test 14.10) |
| QR lié au bon établissement | QR → table → établissement, vérifié en base ; aucun accès croisé (test 14.11) |

### 1.6 Interface QR

Aperçu du QR, **nom de l'établissement**, **numéro de table**, lien affiché et copiable, boutons
**Télécharger** (PNG 585×585 et SVG), **Imprimer** (fiche A4 avec logo/nom, numéro, consigne
« Scannez pour consulter le menu et commander »), **Copier le lien**, **Régénérer** avec
confirmation explicite (l'ancien lien devient invalide et l'interface l'explique). Une **planche PDF
de tous les QR** de l'établissement est disponible en un clic (une page par table, QR vectoriel).
**Aucune donnée personnelle dans le QR** : uniquement l'adresse publique.

### 1.7 Sécurité

| Règle | Mise en œuvre | Vérifiée par |
|---|---|---|
| Un QR = un établissement + une table | clé étrangère + résolution en base | 14.11 |
| Un marchand ne gère que les siens | `getVenueOr404` → **404** hors de son périmètre | 14.11 |
| Table archivée/désactivée : plus de commande | refus côté API **et** statut 404 de l'adresse publique | 14.12, 14.18 |
| Régénération : ancien lien invalide + explication | ancien QR désactivé (conservé), page 404 avec message clair | 14.13 |
| Opérations sensibles journalisées | `audit_log` : `table.created`, `table.updated`, `table.occupied`, `table.released`, `table.archived`, `qr.created`, `qr.rotated` | 14.13, 14.17 |
| Identifiants imprévisibles, URL non manipulables | alphabet dédié, 10 caractères, aucune entrée client acceptée pour le code | 14.3, 14.10 |
| Aucun historique supprimé | archivage = `deleted_at`, régénération = `is_active=false` | 14.17 |

### 1.8 Statistiques de scans

- Par établissement **et** par table : total, par table, par jour (30 jours).
- **Scans bruts** et **visiteurs uniques estimés** sont distingués : un cookie `md_visitor` identifie
  la session de visite ; un rechargement ou une navigation interne dans la même session compte
  comme `repeat`, pas comme nouveau visiteur (`qr_scans.scan_kind`).
- Consultables par le marchand (`venue.view_stats`) et par les administrateurs autorisés
  (`GET /api/admin/qr`).

### 1.9 Simplicité d'usage

Cartes lisibles (TABLE 1 / statut / QR actif / actions), boutons de **42 px** de haut, libération en
rouge, actions secondaires repliées dans « Plus », affichage vérifié à 1280 px et en 420 px de large.

---

## 2. Ce qui a été réellement testé

### 2.1 Tests automatisés — `npm test` : 142 / 142 (0 échec)

Sortie complète archivée : `docs/PREUVES-TESTS-PHASE-4.txt` (base `mikedigital_test` recréée à
chaque exécution, PostgreSQL réel, aucun test simulé).

Le fichier `test/14-tables-qr.test.js` contient **18 tests** couvrant les 17 contrôles obligatoires,
plus un contrôle de statut HTTP de l'adresse publique :

| # | Contrôle obligatoire | Test |
|---|---|---|
| 1 | Création de plusieurs tables | 14.1 |
| 2 | Unicité des numéros dans un établissement | 14.2 |
| 3 | « Table 1 » dans deux établissements | 14.2 |
| 4 | Génération du QR | 14.3 |
| 5 | Téléchargement (PNG + SVG, module pour module) | 14.4 |
| 6 | Impression et lisibilité (planche PDF, QR relus après rendu) | 14.5 |
| 7 | Scan réel | 14.6 |
| 8 | Identification automatique de la table | 14.6 |
| 9 | Modification du numéro côté client | 14.10 |
| 10 | Accès au QR d'un autre établissement | 14.11 |
| 11 | Désactivation / réactivation | 14.12 |
| 12 | Régénération + invalidation de l'ancien lien | 14.13 |
| 13 | Mise à jour du statut par les événements | 14.7 et 14.8 |
| 14 | Libération par un utilisateur autorisé | 14.9 et 14.14 |
| 15 | Historique conservé après libération | 14.9 |
| 16 | Persistance après actualisation / reconnexion | 14.16 |
| 17 | Statistiques de scans | 14.15 |
| + | Droits du marchand et du personnel | 14.14 |
| + | Statut HTTP réel de l'adresse publique | 14.18 |

Les autres fichiers couvrent le reste de l'application (migrations, authentification, permissions,
isolation, commandes, sécurité, sauvegarde, PWA, configuration, administration, espace marchand) :
la phase 4 n'a **rien cassé** (142 tests verts, dont les 124 des phases précédentes).

### 2.2 Recette navigateur — `node tools/recette-phase4.js` : 33 / 33, 0 erreur JavaScript

Navigateur réel (Chromium via Playwright), parcours complet du marchand puis du client, sur la base
réensemencée. Sortie et captures : `docs/preuves-phase-4/` (15 captures + planche PDF + PNG
téléchargé + `bilan-recette.json`).

Parcours effectué, dans l'ordre :

1. connexion marchand, ouverture de « Mes tables » (cartes, statuts, plus de mention « bientôt ») ;
2. création d'une table (le QR est proposé dans la foulée) ;
3. aperçu du QR : nom d'établissement, numéro, lien `https://mikedigital.com/q/<10 car.>`, **aucune
   adresse d'hébergement** ;
4. **téléchargement réel** du PNG (585×585, relu et décodé) ;
5. **copie du lien** dans le presse-papiers (contenu identique) ;
6. **fiche d'impression** : nom, numéro, consigne « Scannez pour consulter le menu et commander » ;
7. **régénération** avec confirmation : nouveau code différent (`bviqr7ipa3 → ssersfir9b`), **ancien code 404**, nouveau 200 ;
8. ouverture de l'adresse du QR dans un navigateur mobile : le menu s'affiche, **« Vous êtes à :
   Terrasse recette … »** — la table est reconnue automatiquement ;
9. **commande passée** depuis ce menu, puis retour côté marchand : la table est **Occupée**, avec
   référence, montant (1 500 FCFA), « Non payée », nombre de commandes actives ;
10. **« RENDRE DISPONIBLE »** → confirmation → **avertissement d'impayé** (1 commande, 1 500 FCFA) →
    libération : la table redevient **Disponible**, le QR répond toujours 200 ;
11. **désactivation** : statut grisé « Désactivée » et **API 404** ; réactivation effective ;
12. **statistiques** : scans bruts et visiteurs uniques distincts, par table et par jour ;
13. **planche PDF** de tous les QR (une page par table) ;
14. mesures d'ergonomie : boutons de **42 px**, aucune erreur JavaScript côté marchand ni côté client.

### 2.3 QR réellement vérifiés

| Vérification | Résultat |
|---|---|
| Encodeur comparé à une implémentation de référence (`qrcode@1.5.4`), masque par masque | **0 module d'écart** |
| 60 URL aléatoires décodées par `jsQR` (décodeur indépendant) | **60/60** |
| 40 combinaisons versions 1→10 × niveaux L/M/Q/H | 40/40 cohérentes |
| PNG téléchargé depuis l'interface | **relu et décodé** |
| Planche PDF imprimable, rendue en image et décodée (OpenCV) | **5/5 pages** à 150 dpi et à 300 dpi |
| Contenu du QR | uniquement `https://mikedigital.com/q/<code>` |

Détail complet : `docs/PREUVES-QR-PHASE-4.md`.

---

## 3. Anomalies trouvées et corrigées pendant la phase 4

| # | Anomalie constatée | Cause | Correction |
|---|---|---|---|
| 1 | QR imprimé peu net, repères de coin mangés par des filets blancs | chaque module était rempli séparément (`re f`) | tout le QR tracé en **un seul chemin**, repères de coin redessinés pleins puis évidés ; test 14.5 vérifie qu'aucun rectangle de largeur nulle n'est produit |
| 2 | Vignettes QR parfois vides sur les captures | `loading="lazy"` : l'image n'est chargée qu'au défilement | vignettes PNG 240 px, et la recette fait défiler la page avant chaque capture puis vérifie `naturalWidth > 0` |
| 3 | Tableau de détail illisible en colonne étroite (« Commandes actives 1 » écrasé, référence coupée sur 4 lignes) | grille à deux colonnes dans une carte de 300 px | **container query** : une seule colonne sous 330 px de carte, `overflow-wrap` sur les valeurs |
| 4 | La carte « Disponible » affichait un cadre blanc à la place d'une vignette (« Aucun QR généré ») | l'image était demandée même sans QR | vignette remplacée par un motif hachuré quand aucun QR n'existe |
| 5 | Bandeau « hors ligne » posé en bas de l'écran client malgré `navigator.onLine = true`, masquant les boutons | `transform` seul, sans `visibility` / `pointer-events` | panneau réellement neutralisé hors écran (`visibility:hidden; pointer-events:none`) |
| 6 | L'**adresse publique d'un QR remplacé ou inconnu répondait 200** (page explicative correcte, mais statut trompeur pour les robots et les outils de contrôle) | le serveur statique servait `q.html` sans consulter la base | vérification en base du code avant envoi ; **404 réel** pour un code inconnu, remplacé, ou une table désactivée/archivée ; **nouveau test 14.18** et contrôle ajouté à la recette (33ᵉ étape) |
| 7 | La recette était rejouable mais laissait des tables s'accumuler | création à chaque exécution | nom de table horodaté (pas de conflit) ; la base de recette est réensemencée avant la passe de mesures |

Aucune anomalie **bloquante** n'est restée ouverte : les 142 tests et les 33 étapes de recette
passent.

---

## 4. Réussis / échoués

| Domaine | État |
|---|---|
| Création, modification, archivage, activation | **réussi** |
| Numérotation unique par établissement, « Table 1 » dans deux établissements | **réussi** |
| Statuts (couleurs, texte, mise à jour par les événements) | **réussi** |
| Un scan n'occupe jamais une table | **réussi** |
| Détail d'une table occupée (données réelles) | **réussi** |
| Libération + avertissement impayé + historique | **réussi** |
| QR : génération, aperçu, téléchargement, impression, copie, régénération | **réussi** |
| Numéro verrouillé côté serveur, isolation entre établissements | **réussi** |
| Table désactivée/archivée : plus de commande, QR 404 | **réussi** |
| Statistiques (bruts / uniques, par table, par jour) | **réussi** |
| Droits marchand / personnel de salle / administrateur | **réussi** |
| Persistance après actualisation et reconnexion | **réussi** |
| Tests automatisés | **142/142** |
| Recette navigateur | **33/33**, 0 erreur JS |
| **Scan physique d'un QR imprimé, avec un téléphone** | **non fait** (voir §5) |

---

## 5. Limites assumées (annoncées, non cachées)

1. **Aucun scan physique sur papier.** Tous les QR ont été décodés par logiciel (jsQR, OpenCV), y
   compris après rendu du PDF en image. Aucun téléphone n'a photographié une feuille imprimée, et
   aucune imprimante réelle n'a été utilisée. C'est le premier contrôle à faire avant la mise en
   service (procédure en 3 étapes dans `docs/PREUVES-QR-PHASE-4.md`).
2. **Décodeur OpenCV parfois limite à basse résolution** (une page non relue à 150 dpi sur une
   planche d'essai de 11 pages, relue à toutes les autres résolutions). Défaut d'échantillonnage du
   décodeur, pas du QR, mais c'est une raison de plus de faire le scan papier.
3. **Plafond de 200 tables par établissement** (`TABLE_LIMIT`), choisi pour éviter les abus ; il est
   annoncé à l'utilisateur. À relever si un établissement en a réellement besoin.
4. **Visiteurs uniques estimés** par cookie : un visiteur qui efface ses cookies ou utilise deux
   navigateurs est compté deux fois. C'est une estimation, et l'interface le dit (« visiteurs
   uniques estimés »), jamais une vérité absolue.
5. **Pas de test sur appareil physique** (Android/iOS) : la recette utilise Chromium. Le rendu
   tactile et les performances sur téléphone d'entrée de gamme restent à contrôler.
6. Les rubriques **Commandes** et **Mon équipe** de l'espace marchand restent annoncées « bientôt » :
   elles relèvent de la phase 5, qui n'a pas été commencée.

---

## 6. Fichiers ajoutés ou modifiés en phase 4

**Ajoutés**

- `src/db/migrations/010_tables_qr.sql` — 3 colonnes + index (`order_id`, `version/rotated_at/rotated_by`, `scan_kind`).
- `src/modules/tables/service.js` — cycle de vie complet des tables (288 lignes).
- `src/modules/qr/encodeur.js` (351), `rendu.js` (102), `planche.js` (148), `service.js` (127).
- `public/espace/tables.js` — interface « Mes tables » (558 lignes).
- `test/14-tables-qr.test.js` — 18 tests.
- `tools/recette-phase4.js` — recette navigateur (33 étapes).
- `docs/PREUVES-TESTS-PHASE-4.txt`, `docs/PREUVES-QR-PHASE-4.md`, `docs/preuves-phase-4/` (15 captures, planche PDF, PNG téléchargé, bilan JSON).
- `RAPPORT-VALIDATION-PHASE-4.md` (ce rapport).

**Modifiés**

- `src/routes/operations.routes.js` — routes tables, QR, statistiques, audit.
- `src/server.js` — vérification du code QR avant envoi de la page publique (statut 404 réel).
- `src/modules/venues/service.js` — `getVenueOr404` (404 uniforme).
- `src/config.js` — `verifierBasePublique` (refus d'une adresse d'hébergement en production).
- `public/espace/index.html`, `public/espace/espace.css` — rubrique, cartes, container queries.
- `public/styles.css` — bandeau hors ligne réellement masqué.
- `docs/API.md`, `docs/03-SCHEMA-BDD.md`, `LIRE-MOI.md` — documentation à jour.
- `test/08-pwa.test.js`, `test/helpers.js` — statut 404 de l'adresse publique ; pool transmis au serveur de test.

---

## 7. Comment refaire la vérification

```bash
# base de test
createdb mikedigital_test
npm test                                  # attendu : 142 tests, 142 réussis, 0 échec

# base de démonstration
createdb mikedigital && npm run migrate   # 10 migrations
npm run seed:demo && node tools/seed-phase3.js
PUBLIC_BASE_URL=https://mikedigital.com npm run dev

# recette navigateur (dans un autre terminal)
npm i --no-save playwright@1.65.1
node tools/recette-phase4.js              # attendu : BILAN 33/33 — erreurs JS : 0
```

---

## 7 bis. Vérification de l'archive livrée

L'archive `OYMIKE-PHASE4-TABLES-QR-2026-11-29.zip` (SHA-256
`599a79370ead0ddc9bfd9d1e03d35bd0a90d444bb27be502cc85253a2a189cdd`) a été **décompressée dans un
dossier neuf** et rejouée :

- `src/server.js` et les fichiers clients se chargent (`node --check`) ;
- `test/14-tables-qr.test.js` → **18/18** ;
- `npm test` sur l'archive → **142 tests, 142 réussis, 0 échec** ;
- les 10 migrations (001 à 010) sont présentes, les 15 captures et la planche PDF aussi.

---

## 8. Conclusion

La phase 4 est **livrable** : les 17 contrôles obligatoires sont couverts par des tests automatisés
exécutés sur PostgreSQL réel (142/142), et le parcours complet — création d'une table, génération du
QR, téléchargement, impression, scan dans un navigateur, commande, occupation, libération avec
avertissement d'impayé, désactivation, statistiques — a été joué de bout en bout dans un navigateur
(33/33, aucune erreur JavaScript).

Deux réserves sont à garder en tête : **le scan papier avec un téléphone reste à faire**, et les
**visiteurs uniques sont une estimation** par cookie.

**Phase 5 non commencée** : le développement s'arrête ici, dans l'attente d'une autorisation
explicite.
