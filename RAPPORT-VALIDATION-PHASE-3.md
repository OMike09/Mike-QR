# RAPPORT DE VALIDATION — PHASE 3

**Espace marchand** · Mike Digital / MikeDigital
Date : 29 novembre 2026 · Environnement de recette : serveur local, PostgreSQL 17.12, Node 20.20.2

> Ce rapport ne déclare fonctionnel que ce qui a été **exécuté et vérifié**. Les points qui n'ont
> pas été testés sont indiqués comme tels, sans être présentés comme acquis.

---

## 1. Ce qui a été construit

### 1.1 Inscription autonome d'un établissement

| Élément demandé | Réalisé | Où |
|---|---|---|
| Nom de l'établissement, type (bar / maquis / restaurant) | oui | `/inscription/`, `POST /api/public/registration` |
| Nom + prénom du responsable, téléphone, adresse, ville | oui | même formulaire, validé **côté serveur** |
| E-mail facultatif | oui (facultatif, unique s'il est fourni) | `users.email` |
| Mot de passe (12 caractères, 3 types) | oui | mêmes règles qu'à la connexion |
| Logo facultatif | oui | stocké **en base** (`media`), pas de fichier orphelin |
| Statut « En attente de validation » annoncé clairement | oui | écran de confirmation + `venues.status='pending'`, `users.status='pending'` |
| Aucune fonctionnalité réservée aux comptes actifs | oui | toutes les routes `/api/merchant/*` renvoient `403 VENUE_NOT_ACTIVE` |
| Acceptation / refus par l'admin général **ou** un gestionnaire autorisé | oui | permissions `merchants.validate` / `merchants.refuse` |
| Motif de refus enregistré et communiqué | oui | `users.status_reason`, affiché à la connexion **et** via le suivi public |

Le marchand ne peut pas valider son propre compte : aucune route de son espace ne touche au statut
(test 13.17), et les routes d'administration exigent une permission qu'il ne possède pas.

### 1.2 Connexion, sessions, récupération

- Connexion marchand → redirection serveur vers `/espace/` (l'administrateur va sur `/admin/`) : la
  décision est prise par l'API, pas par l'écran.
- Afficher / masquer le mot de passe, déconnexion (session révoquée en base), messages explicites.
- Compte en attente, refusé ou suspendu : connexion refusée **avec le motif**, et aucune session
  émise. Le message n'apparaît qu'après un mot de passe correct : pas d'énumération de comptes.
- Mot de passe oublié : la page `/reinitialiser/` **existait dans le lien mais pas dans les
  fichiers** (404). Elle est créée, testée de bout en bout : demande → lien → nouveau mot de passe
  → connexion avec le nouveau mot de passe. Le lien est à usage unique et expire en 30 minutes.

### 1.3 Isolation entre établissements (côté serveur)

Principe tenu : **aucune route de l'espace marchand ne prend d'identifiant d'établissement**, ni
dans l'URL, ni dans le corps. L'établissement est déduit de la session
(`workspace.etablissementDe`), puis vérifié en base. Il n'existe donc pas d'adresse permettant de
lire les données d'un autre établissement, même fabriquée à la main :

- paramètre `?venueId=…` ignoré (test navigateur) ;
- `venueId` dans le corps d'une requête ignoré ;
- produit / catégorie d'un autre établissement ciblé par son identifiant → **404** (pas 403, pour ne
  pas révéler l'existence d'une ressource) ;
- catégorie d'un autre établissement utilisée dans un produit → **400 `CATEGORY_FOREIGN`** ;
- images d'un établissement non validé → **404** pour un visiteur, accessibles seulement à son
  propriétaire et au PDG.

### 1.4 Tableau de bord

Six indicateurs, tous calculés en SQL sur l'établissement de la session : produits, catégories,
tables (libres / occupées), nouvelles commandes, commandes validées et payées, montant encaissé.
Chaque indicateur est **cliquable** et mène à sa rubrique. Aucun chiffre d'exemple : sur un
établissement neuf, tout est à 0 (test 13.7), puis les compteurs suivent exactement les créations.

### 1.5 Mon établissement

Nom, type, téléphone, adresse, ville, présentation, logo, photo de couverture, statut, autorisation
de commande. Persistance vérifiée après **déconnexion + reconnexion** (téléphone `0707998877`
retrouvé en base, test navigateur).

### 1.6 Catégories

Ajouter, modifier (nom, description, image), ajouter/remplacer l'image, masquer, réactiver,
archiver, ordre d'affichage (flèches haut/bas, enregistré en base), plus des boutons d'exemple
(Bières, Boissons gazeuses, Jus, Eau, Vins, Spiritueux, Plats, Grillades, Accompagnements) qui
créent de **vraies** catégories renommables.

Règle ajoutée volontairement : une catégorie qui contient encore des produits **ne peut pas être
archivée** (409 `CATEGORY_NOT_EMPTY`). Cela évite de faire disparaître des produits du menu par
inadvertance.

### 1.7 Produits

Ajouter, modifier, photo (ajout/remplacement/suppression), nom, description facultative, prix en
FCFA (entier, contrôlé serveur), catégorie, disponibilité, ordre, archive. Ajout en série (jusqu'à
50 lignes, bilan ligne par ligne). Un produit **indisponible ou masqué n'apparaît plus dans le menu
QR** : la requête publique l'exclut (`is_available`, `deleted_at`), et une catégorie masquée sort
aussi du menu. Vérifié par appel réel `GET /api/public/qr/<code>` avant/après masquage.

Limite connue : les produits archivés ne sont **pas** réaffichables depuis l'interface (l'API
conserve la ligne ; aucune route de restauration n'a été livrée en phase 3).

### 1.8 Thèmes

Trois thèmes exactement — vert et blanc, noir et or, blanc et bleu. Aperçu appliqué en direct
(variables CSS) **avant** validation, puis enregistré en base et réappliqué à la connexion
suivante. Un thème inconnu est refusé (`400 THEME_INVALID`). Le thème ne touche ni aux droits ni aux
routes : vérifié après changement (routes protégées toujours protégées). L'identité de
l'administration (`/admin/`) n'est pas modifiée par le thème d'un marchand.

### 1.9 Navigation

Tableau de bord · Mon établissement · Catégories · Mes produits · Tables · Commandes · Mon équipe ·
Paramètres · Mon compte · Se déconnecter. « Tables », « Commandes » et « Mon équipe » affichent un
écran « **cette rubrique n'est pas encore disponible** » avec la liste de ce qui viendra : pas de
page vide, pas de 404, pas de bouton simulé. Sur téléphone, le menu passe en tiroir (bouton ☰).

### 1.10 Stockage des images

Choix : **les images sont stockées dans PostgreSQL** (table `media`, `bytea`, 2 Mo maximum après
réduction automatique dans le navigateur). Conséquences : une sauvegarde SQL restitue aussi les
images ; aucun chemin de fichier ne peut casser ; l'isolation s'applique comme au reste. Le serveur
vérifie la **signature binaire** (PNG/JPEG/WebP), pas l'extension ; un faux fichier est refusé
(`IMAGE_INVALID`).

---

## 2. Ce qui a été réellement testé

### 2.1 Suite automatisée (API réelle, base réelle)

```
npm test  →  124 tests, 124 réussis, 0 échec
```

La phase 3 ajoute `test/13-espace-marchand.test.js` : **19 tests**, dont voici la correspondance
avec les 14 points de la consigne.

| Point de la consigne | Test | Résultat |
|---|---|---|
| 1. Inscription établissement 1 | 13.1, 13.2 | ✔ |
| 2. Inscription établissement 2 | 13.1 | ✔ |
| 3. Validation par l'administration (+ refus motivé) | 13.5 | ✔ |
| 4. Connexion marchand (et refus si non validé) | 13.3, 13.6 | ✔ |
| 5. Modification de l'établissement | 13.8 | ✔ |
| 6. Catégories : création / modification | 13.10 | ✔ |
| 7. Produits avec photos et prix | 13.11 | ✔ |
| 8. Modification du prix / archivage | 13.12 | ✔ |
| 9. Thème | 13.13 | ✔ |
| 10. Actualisation (données rechargées depuis la base) | 13.8, 13.13 + recette navigateur | ✔ |
| 11. Déconnexion / reconnexion | 13.15, 13.8 | ✔ |
| 12. Conservation après reconnexion | 13.8, 13.13 | ✔ |
| 13. Tentative d'accès croisé | 13.14 | ✔ |
| 14. Blocage d'un compte suspendu | 13.16 | ✔ |

Tests complémentaires : images non conformes (13.9), suivi public de la demande sans session
(13.4), un marchand ne peut pas valider un compte (13.17), pages servies sans 404 (13.18), images
privées d'un établissement non validé (13.19).

### 2.2 Recette navigateur (ordinateur **et** téléphone)

Script : `tools/recette-phase3.js` (Chromium piloté). Base : jeu de démonstration réel
(`tools/seed-phase3.js`) + un établissement créé par le formulaire pendant la recette.
**19 étapes, 19 réussies.** Captures : `docs/preuves-phase-3/`.

| # | Étape | Résultat |
|---|---|---|
| 1 | Page d'accueil, lien « Inscrire mon établissement » | ✔ |
| 2 | Inscription avec un vrai logo PNG envoyé par le formulaire → statut « en attente » | ✔ |
| 3 | Connexion refusée tant que le compte est en attente, motif affiché | ✔ |
| 4 | Validation depuis l'interface d'administration (`/admin/#/commercants?statut=pending`) | ✔ |
| 5 | Connexion marchand → arrivée dans `/espace/` | ✔ |
| 6 | Tableau de bord : 20 produits, 4 tables… chiffres réels | ✔ |
| 7 | Les 8 rubriques s'ouvrent, aucune 404, aucun écran vide | ✔ |
| 8 | Catégorie créée, renommée, photo ajoutée, masquée puis réactivée | ✔ |
| 9 | Produit créé avec photo + prix, puis prix modifié (8 000 FCFA) | ✔ |
| 10 | Actualisation de la page : produit et prix toujours là | ✔ |
| 11 | Produit masqué → absent du menu QR public (appel réel) | ✔ |
| 12 | Thème « noir et or » : aperçu, validation, conservé après rechargement | ✔ |
| 13 | Fiche modifiée (téléphone, présentation), conservée après déconnexion/reconnexion | ✔ |
| 14 | Ajout en série : 1 produit créé, 1 ligne fautive nommée | ✔ |
| 15 | Changement de mot de passe, puis connexion avec le nouveau | ✔ |
| 16 | Téléphone (390×844) : connexion, menu ☰, produits, **aucun débordement horizontal** | ✔ |
| 17 | Téléphone : page d'inscription utilisable | ✔ |
| 18 | Deuxième établissement : produits totalement séparés | ✔ |
| 19 | Accès croisé : paramètre et identifiant ignorés, autres ressources refusées | ✔ |

Erreurs JavaScript pendant la recette : **0**. Les deux erreurs « réseau » enregistrées sont les
refus que la recette provoque volontairement (connexion d'un compte en attente en 403, accès
d'administration sans session en 401).

### 2.3 Récupération de mot de passe (vérification directe)

Demande → lien `/reinitialiser/?token=…` (page **200**, alors qu'elle renvoyait 404 avant la phase 3)
→ confirmation → connexion réussie avec le nouveau mot de passe. Un second usage du même lien est
refusé (jeton à usage unique).

---

## 3. Anomalies trouvées et corrigées

Toutes ont été trouvées **pendant** la phase 3, par les tests ou la recette navigateur.

| # | Anomalie | Cause | Correction |
|---|---|---|---|
| 1 | La page `/reinitialiser` renvoyait **404** : le lien de récupération menait à une page inexistante | page jamais créée en phase 1-2 | page créée, testée de bout en bout |
| 2 | Inscription avec logo → **500** | image insérée hors de la transaction (clé étrangère), puis « race » sur le slug | le service d'images accepte la transaction en cours ; le slug est vérifié **avant** l'insertion (dans PostgreSQL, une contrainte violée annule toute la transaction : on ne peut pas « réessayer » dedans) |
| 3 | Valider un commerçant le laissait devant un établissement toujours « en attente » | le statut du compte et celui de l'établissement étaient indépendants | la validation ouvre les établissements du compte ; le refus et la suspension les suspendent ; les fermetures volontaires ne sont pas touchées |
| 4 | Un produit créé restait invisible ; une boîte de dialogue pouvait rester ouverte et bloquer les clics | une vue lente pouvait remplacer la rubrique suivante ; la modale n'était pas retirée si elle était fermée autrement que par son bouton | numéro de rendu (seule la dernière vue s'affiche) + nettoyage garanti des boîtes de dialogue, refermées au changement de rubrique |
| 5 | Le motif de refus n'était pas transmis au marchand | la connexion ne chargeait pas `status_reason` | motif chargé, renvoyé dans `details.motif` et affiché |
| 6 | Un compte non actif recevait le message générique « identifiants incorrects » | le statut était testé après l'échec du mot de passe | statut testé **après** vérification du mot de passe : motif expliqué seulement à qui connaît son mot de passe |
| 7 | La redirection après connexion était décidée par l'écran | `public/app.js` imposait `/admin/` | le serveur renvoie `redirectTo` (`/admin/` ou `/espace/`) |
| 8 | Le menu de téléphone n'avait pas d'identifiant stable | oubli de balisage | `id="barre-mobile"` ajouté |
| 9 | Images jamais lues/écrites côté catalogue | service de la phase 2 incomplet | images produits et catégories réellement enregistrées et affichées |

---

## 4. Limites assumées (non corrigées, annoncées)

1. **Produit archivé non restaurable depuis l'interface.** Les données sont conservées, mais aucune
   route de restauration n'existe encore. À prévoir avec la rubrique « Mes produits » avancée.
2. **E-mails non envoyés.** La récupération de mot de passe produit un lien affiché à l'écran en
   développement ; en production, aucun serveur d'e-mail n'est branché. Le mécanicien (jeton à
   usage unique, 30 min) est testé, l'acheminement ne l'est pas.
3. **Tables, commandes, équipe** : écrans d'annonce uniquement (phase 4). Aucun chiffre, aucun
   bouton actif y figurant.
4. **Un seul établissement par compte marchand** dans l'interface. La base accepte plusieurs
   établissements pour un même propriétaire ; l'écran affiche le plus ancien. Limite sans effet
   aujourd'hui (un compte créé par l'inscription = un établissement).
5. **Images limitées à 2 Mo** après réduction automatique dans le navigateur. Les formats HEIC
   (iPhone par défaut) ne sont pas acceptés : il faut choisir JPEG/PNG/WebP.

---

## 5. Fichiers ajoutés ou modifiés en phase 3

**Base de données**
- `src/db/migrations/008_espace_marchand.sql` — table `media`, thème, logo, couverture, motif.
- `src/db/migrations/009_categories_images.sql` — image des catégories.

**Serveur**
- `src/modules/media/service.js` — images en base, validation binaire, lecture publique/privée.
- `src/modules/merchant/registration.js` — inscription autonome, suivi de demande.
- `src/modules/merchant/workspace.js` — établissement, catégories, produits, thème, tableau de bord.
- `src/routes/merchant.routes.js` — routes `/api/merchant/*`, `/api/public/registration*`, `/api/media/:id`.
- `src/modules/auth/service.js` — motif de statut, redirection décidée côté serveur.
- `src/modules/admin/merchants.js` — validation/refus répercutés sur les établissements.
- `src/modules/permissions/service.js`, `src/http/http.js`, `src/server.js`, `src/routes/auth.routes.js`,
  `src/routes/operations.routes.js` — ajustements ciblés (détails d'erreur, limite de corps 4 Mo,
  images et catégories dans le menu QR, dossier `/espace/`).

**Interface**
- `public/espace/` — `index.html`, `espace.css`, `app.js`, `vues.js`, `ui.js`, `api.js`, `theme.js`.
- `public/inscription/` — `index.html`, `inscription.js`.
- `public/reinitialiser/` — `index.html` (la page qui manquait).
- `public/index.html`, `public/app.js` — lien d'inscription, messages d'arrivée.

**Outils et preuves**
- `tools/seed-phase3.js` — deux établissements de démonstration réels.
- `tools/recette-phase3.js` — recette navigateur (19 étapes, ordinateur + téléphone).
- `tools/recette-phase3-admin.js` — validation d'inscription depuis l'écran d'administration.
- `test/13-espace-marchand.test.js` — 19 tests API.
- `docs/preuves-phase-3/` — 17 captures + `bilan-recette.json`.

---

## 6. Comment refaire la vérification

```bash
cd /srv/mikedigital

# 1. Base de recette
export DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/mikedigital_recette
npm run migrate

# 2. Deux établissements de démonstration (rejouable)
node tools/seed-phase3.js
#    → maquis.baobab / resto.palmier — mot de passe Demo-Marche-2026!

# 3. Suite complète (124 tests)
npm test

# 4. Recette navigateur (serveur déjà démarré sur le port 4000)
node tools/recette-phase3.js
#    → 19/19 étapes, captures dans docs/preuves-phase-3/
```

---

## 7. Vérifications refaites depuis l'archive livrée

L'archive `OYMIKE-PHASE3-ESPACE-MARCHAND-2026-11-29.zip` a été décompressée dans un dossier neuf,
puis vérifiée **indépendamment du dossier de travail** :

| Vérification | Résultat |
|---|---|
| Contenu | 208 fichiers (code, tests, outils, documentation, 17 captures) ; ni `node_modules`, ni `.env`, ni sauvegardes |
| `npm ci --omit=dev` | 2 dépendances de production (`pg`, `bcryptjs`), **0 vulnérabilité** |
| `npm run migrate` sur base neuve | **9 migrations** appliquées |
| `npm test` depuis l'archive | **124 tests, 124 réussis, 0 échec** |
| Démarrage en `NODE_ENV=production` (port 4999) | `/api/health` → `env: "production"` |
| Pages publiques | `/` `/inscription/` `/espace/` `/reinitialiser/` `/admin/` → **200** |
| Parcours réel sur cette base neuve | inscription (201, statut « en attente ») → validation depuis `/admin/` → connexion marchand → tableau de bord **0 partout** (base vide) → produits : 0, aucun message d'erreur, **0 erreur JavaScript** |

Les scripts de recette retrouvent leur dossier de captures à côté du code
(`docs/preuves-phase-3/`), quel que soit le dossier d'installation.

## 8. Conclusion

La phase 3 livre un espace marchand complet pour ce qui la concerne : inscription autonome,
validation par l'administration avec motif, connexion et sessions protégées, isolation vérifiée
côté serveur, tableau de bord à chiffres réels, fiche établissement, catégories, produits avec
photos et prix, trois thèmes, et une navigation sans page vide.

**Ce qui n'est pas déclaré fonctionnel** : les rubriques Tables, Commandes et Mon équipe (phase 4),
l'envoi d'e-mails, la restauration d'un produit archivé, la gestion de plusieurs établissements par
un même compte. Ces points sont annoncés dans l'interface et dans ce rapport.

La phase 4 n'a **pas** été commencée, conformément à la consigne.
