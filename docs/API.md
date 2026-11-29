# API MikeDigital — spécification des fondations (v0.1.0)

Toutes les réponses sont en JSON : `{ "data": … }` en cas de succès, `{ "error": "message", "code": "CODE", "requestId": "…" }` en cas d'échec.
Toutes les routes `/api/*` répondent `Cache-Control: no-store` et portent un identifiant de requête `X-Request-Id`.
L'authentification se fait par un cookie de session `md_session` (HttpOnly, SameSite=Strict). **Aucune clé d'API n'est transmise dans l'URL.**

Légende des accès : `public` = sans session ; `connecté` = session valide ; `permission` = session + permission nommée, vérifiée en base à chaque requête.

## Authentification — module `auth`

| Méthode | Chemin | Accès | Description |
|---|---|---|---|
| GET | `/api/health` | public | Santé du service (nom, version, environnement). |
| POST | `/api/auth/login` | public | `{ identifier, password }` → crée la session, renvoie l'utilisateur et `redirectTo`. Message d'erreur identique que le compte existe ou non (anti-énumération). Verrouillage progressif après plusieurs échecs. |
| GET | `/api/auth/me` | connecté | Utilisateur, rôles, permissions effectives, expiration de session. |
| POST | `/api/auth/logout` | connecté | Révoque la session en base et efface le cookie. |
| POST | `/api/auth/change-password` | connecté | `{ currentPassword, newPassword }` → révoque toutes les autres sessions. |
| POST | `/api/auth/password-reset/request` | public | `{ identifier }` → jeton à usage unique (30 min). En développement, le lien est renvoyé pour la recette ; en production il est envoyé par e-mail. |
| POST | `/api/auth/password-reset/confirm` | public | `{ token, password }` → nouveau mot de passe, jeton consommé. |

## Utilisateurs, rôles, permissions — module `users` / `admin`

| Méthode | Chemin | Accès | Description |
|---|---|---|---|
| GET | `/api/admin/users` | `platform.manage_users` | Liste paginée (200), filtre `?search=`. Aucun `password_hash` renvoyé. |
| POST | `/api/admin/users` | `platform.manage_users` | `{ displayName, email, username, phone, password, roles[] }`. Mot de passe conforme à la politique, `must_change_password = true`. |
| PUT | `/api/admin/users/:userId/permissions/:permission` | `platform.manage_users` | `{ allowed: true|false, reason }` — surcharge individuelle, effet immédiat **sans reconnexion**. |
| GET | `/api/admin/sessions` | `platform.manage_users` | Sessions actives. |
| DELETE | `/api/admin/sessions/:sessionId` | `platform.manage_users` | Révocation immédiate d'une session. |

## Établissements — module `venues`

| Méthode | Chemin | Accès | Description |
|---|---|---|---|
| GET | `/api/venues` | connecté | Établissements visibles (PDG : tous ; marchand : les siens ; employé : ceux où il est membre actif). |
| POST | `/api/venues` | `platform.manage_venues` | `{ name, venueType, city }` → crée l'établissement du demandeur. |
| GET | `/api/venues/:venueId` | `venue.view` | Détail. **404** si l'utilisateur n'y a aucun droit (on ne révèle pas l'existence d'un établissement concurrent). |
| PATCH | `/api/venues/:venueId` | `venue.manage_settings` | Paramètres de l'établissement. |

## Personnel — module `users`

| Méthode | Chemin | Accès | Description |
|---|---|---|---|
| GET | `/api/venues/:venueId/staff` | `venue.manage_staff` | Membres et rôles. |

## Catalogue — module `products`

| Méthode | Chemin | Accès | Description |
|---|---|---|---|
| GET | `/api/venues/:venueId/products` | `catalog.view` | Filtres `?categoryId=`, `?availableOnly=true`. |
| POST | `/api/venues/:venueId/products` | `catalog.manage` | `{ name, price, categoryId?, description? }`. **409** si le nom existe déjà (insensible à la casse) dans l'établissement. |
| PATCH | `/api/venues/:venueId/products/:productId` | `catalog.manage` | Modification partielle. |
| DELETE | `/api/venues/:venueId/products/:productId` | `catalog.manage` | Archivage logique (`deleted_at`), historique conservé. |
| GET / POST | `/api/venues/:venueId/categories` | `catalog.view` / `catalog.manage` | Catégories. |

## Tables — module `tables`

| Méthode | Chemin | Accès | Description |
|---|---|---|---|
| GET | `/api/venues/:venueId/tables` | `tables.view` | Tables + statut (`disponible`/`occupee`/`desactivee`) et, si occupée, la commande réelle : client, référence, montant, paiement, nombre de commandes actives, reste dû. |
| GET | `/api/venues/:venueId/tables/:tableId` | `tables.view` | Détail + historique des occupations (30 dernières) avec commandes et montants. |
| POST | `/api/venues/:venueId/tables` | `tables.manage` | `{ number?, label?, seats?, zone? }` — numéro facultatif, **unique par établissement** (`409 TABLE_NUMBER_TAKEN`) ; sans numéro, le suivant est calculé par le serveur. |
| PATCH | `/api/venues/:venueId/tables/:tableId` | `tables.manage` | `{ number?, label?, seats?, zone?, isActive? }`. Numéro contrôlé côté serveur (entier 1–9999, non déjà pris). Désactivation refusée si la table est occupée (`409 TABLE_OCCUPIED`). |
| DELETE | `/api/venues/:venueId/tables/:tableId` | `tables.manage` | **Archivage** (jamais de suppression) : `{ motif }` facultatif. La table et son QR sortent du service ; commandes, paiements et historique conservés. `409 TABLE_OCCUPIED` si une occupation est ouverte. |
| POST | `/api/venues/:venueId/tables/:tableId/occupy` | `tables.occupy` | **409** si la table est déjà occupée. |
| POST | `/api/venues/:venueId/tables/:tableId/release` | `tables.release` | `{ force?: true, reason? }`. **400** si la table n'est pas occupée ; **409 `UNPAID_ORDERS`** avec `details.montantDu` s'il reste une dette et que `force` n'est pas transmis. Ne supprime aucune commande, n'annule aucun paiement. |
| GET | `/api/venues/:venueId/qr-stats` | `venue.view_stats` | Scans **bruts** et **visiteurs uniques** : totaux, par table, par jour (30 jours). |

## QR codes — module `qr`

| Méthode | Chemin | Accès | Description |
|---|---|---|---|
| GET | `/api/venues/:venueId/qr-codes` | `venue.manage_qr` | QR de l'établissement, avec URL publique `/q/<code>`. |
| POST | `/api/venues/:venueId/tables/:tableId/qr-code` | `venue.manage_qr` | `{ rotate?: true }`. Un seul QR actif par table ; sans `rotate`, renvoie le QR existant (200) ; avec, désactive l'ancien (jamais supprimé) et en crée un nouveau (201). L'opération est journalisée (`qr.created` / `qr.rotated`). |
| GET | `/api/venues/:venueId/tables/:tableId/qr-image` | `venue.manage_qr` | Image du QR : `?format=svg` (défaut, vectoriel, pour l'impression) ou `png`, `?taille=120…2000`. Le lien encodé est toujours l'URL publique calculée par le serveur. |
| GET | `/api/venues/:venueId/qr-planche.pdf` | `venue.manage_qr` | Planche A4 : une page par table (nom, numéro, QR vectoriel, consigne, URL). PDF construit sans bibliothèque. |
| GET | `/api/public/qr/:code` | **public** | Menu de l'établissement + table imposée par le QR. Compte le scan brut et la visite unique (cookie `md_visitor`). **404** si le QR est remplacé, ou si la table est désactivée/archivée. |
| POST | `/api/public/qr/:code/orders` | **public** | Commande du client **sans compte** : la table vient du QR, la clé d'idempotence évite les doublons. |

## Commandes — module `orders`

| Méthode | Chemin | Accès | Description |
|---|---|---|---|
| GET | `/api/venues/:venueId/orders` | `orders.view` | Filtre `?status=`, `?limit=`. |
| POST | `/api/venues/:venueId/orders` | `orders.create` | `{ idempotencyKey, items:[{ productId, quantity }], servicePointId?, customerName? }` → **201** création, **200** si la clé a déjà été utilisée (même commande renvoyée). Les prix sont relus en base, jamais acceptés du client. |
| GET | `/api/venues/:venueId/orders/:orderId` | `orders.view` | Commande + lignes (nom et prix figés à la commande). |
| POST | `/api/venues/:venueId/orders/:orderId/status` | selon le statut visé | Compatibilité des phases 1 à 4 : `{ status }` aiguillé vers les routes de la phase 5 (permission adaptée). Le détail du traitement est décrit plus bas. |

## Paiements — module `payments`

| Méthode | Chemin | Accès | Description |
|---|---|---|---|
| POST | `/api/venues/:venueId/orders/:orderId/payments` | `payments.record` | `{ amount, method, reference? }`. Refus si le montant dépasse le reste dû. |
| POST | `/api/venues/:venueId/payments/:paymentId/confirm` | `payments.confirm` | Confirme l'encaissement ; met à jour `payment_status` (`partial` / `paid`). Une commande payée ne peut plus être annulée (403). |

## Traitement des commandes et espace du personnel (phase 5) — `orders-staff.routes.js`

Toutes ces routes exigent une session et une permission **vérifiée côté serveur**. Un identifiant
d'établissement d'autrui répond **404** (même réponse qu'un établissement inexistant).

| Méthode | Chemin | Accès | Description |
|---|---|---|---|
| GET | `/api/venues/:id/orders/nouvelles` | `orders.view` | File de travail : `pending`, `confirmed`, `preparing`, `ready` + compteurs. |
| GET | `/api/venues/:id/orders/a-encaisser` | `orders.view` | Commandes `served`/`completed` non soldées (`unpaid`, `partial`). |
| GET | `/api/venues/:id/orders/validees-payees` | `orders.view` | **Les trois faits constatés en base** : `accepted_at` non nul, `status IN (served, completed)`, `payment_status='paid'` **et** au moins un paiement `confirmed`. Filtres `?depuis=&jusqua=`. |
| GET | `/api/venues/:id/orders/historique` | `orders.view` | Recherche et filtres : `q`, `statut`, `paiement`, `table`, `date`, `depuis`, `jusqua`, `limite`, `page`. Pagination réelle (`total`, `pages`). |
| GET | `/api/venues/:id/orders/:orderId` | `orders.view` | `CMD-00042` ou UUID. Renvoie la commande, `historique` (étapes) et `journal` (audit). |
| POST | `/api/venues/:id/orders/:orderId/accepter` | `orders.accept` | `accepted_at`/`accepted_by` renseignés. |
| POST | `/api/venues/:id/orders/:orderId/refuser` | `orders.refuse` | `{ reason }` obligatoire (4 caractères minimum). Refus d'une commande déjà payée : `ORDER_PAID`. |
| POST | `/api/venues/:id/orders/:orderId/preparer` | `orders.update_status` | `confirmed → preparing`. |
| POST | `/api/venues/:id/orders/:orderId/prete` | `orders.update_status` | `preparing → ready`. |
| POST | `/api/venues/:id/orders/:orderId/servie` | `orders.update_status` | `ready → served`, `served_at`/`served_by` renseignés. |
| POST | `/api/venues/:id/orders/:orderId/terminee` | `orders.update_status` | `served → completed`. |
| POST | `/api/venues/:id/orders/:orderId/annuler` | `orders.cancel` | `{ reason }` obligatoire. Impossible sur une commande payée. |
| POST | `/api/venues/:id/orders/:orderId/items/:itemId/indisponible` | `orders.update_status` | La ligne est marquée, **le total est recalculé sans elle** ; rien n'est supprimé. Refusé si un paiement est déjà confirmé. |
| GET | `/api/venues/:id/events?since=…` | `orders.view` | Flux SSE : `event: pret`, puis `event: commande` (`commandes`, `compteurs`). Permission revérifiée à chaque battement ; un droit retiré coupe le flux (`event: ferme`). |
| GET | `/api/venues/:id/staff` | `venue.manage_staff` | Membres + `accordables` (droits réellement délégables par l'appelant). |
| POST | `/api/venues/:id/staff` | `venue.manage_staff` | `{ displayName, phone, username, role, password, permissions[] }`. Mot de passe initial renvoyé **une seule fois**. |
| PUT | `/api/venues/:id/staff/:memberId/permissions` | `venue.manage_staff` | `{ permissions:[…], retirer:[…] }`. Un retrait explicite prime sur le rôle. |
| POST | `/api/venues/:id/staff/:memberId/statut` | `venue.manage_staff` | `{ statut: active\|suspended, motif? }`. La suspension révoque les sessions ouvertes. |
| POST | `/api/venues/:id/staff/:memberId/reinitialiser` | `venue.manage_staff` | `{ password }` ; toutes les sessions du membre sont fermées. |
| GET | `/api/venues/:id/staff/:memberId/activite` | `venue.manage_staff` | Lecture seule depuis `audit_log`. |
| GET | `/api/equipe/etat` | session | Compte, établissement actif, permissions effectives, `peut{…}`, espace (`marchand`/`personnel`). |

### Codes d'erreur propres à la phase 5

`ORDER_ID`, `ORDER_NOT_FOUND`, `INVALID_TRANSITION`, `STATUS_INVALID`, `REFUSAL_REASON`,
`CANCEL_REASON`, `ORDER_PAID`, `ORDER_CLOSED`, `PAYMENT_ALREADY_CONFIRMED`, `ITEM_NOT_FOUND`,
`STAFF_SELF`, `STAFF_HIGHER`, `STAFF_OWNER`, `STAFF_PLATFORM_ACCOUNT`, `STAFF_ROLE`, `STAFF_NAME`,
`STAFF_PHONE`, `STAFF_USERNAME`, `STAFF_STATUS`, `STAFF_LIMIT`, `IDENTIFIER_TAKEN`,
`PERMISSION_NOT_DELEGABLE`, `WEAK_PASSWORD`.

## Administration et journal — module `admin`

| Méthode | Chemin | Accès | Description |
|---|---|---|---|
| GET | `/api/admin/venues` | `platform.manage_venues` | Tous les établissements avec leur propriétaire. |
| GET | `/api/admin/audit` | `platform.view_audit` | Journal immuable, `?limit=` (max 500). |

## Espace marchand — module `merchant` (phase 3)

Principe : **aucune de ces routes n'accepte d'identifiant d'établissement** en paramètre. L'établissement
est déduit de la session puis vérifié en base (voir `workspace.etablissementDe`). Il n'existe donc
pas d'URL permettant d'atteindre les données d'un autre établissement. Un compte ou un établissement
non validé reçoit `403 VENUE_NOT_ACTIVE`.

| Méthode | Chemin | Accès | Description |
|---|---|---|---|
| GET | `/api/public/registration/options` | public | Types d'établissement, villes proposées, taille d'image maximale. |
| POST | `/api/public/registration` | public | `{ venueName, venueType, ownerName, phone, city, address, email?, password, logo? }` → compte + établissement **en attente**. `201`. `EMAIL_TAKEN`, `WEAK_PASSWORD`, `PHONE_INVALID`, `VENUE_TYPE`. |
| POST | `/api/public/registration/status` | public | `{ identifier }` → statut et motif de refus. Réponse `known:false` si inconnu (aucune énumération). |
| GET | `/api/media/:id` | public si l'établissement est actif, sinon propriétaire/PDG | Image binaire (`image/png`, `image/jpeg`, `image/webp`), cache 24 h. |
| GET | `/api/merchant/state` | connecté | Statut du compte et de l'établissement, `acces: true/false`. Accessible même en attente (c'est ce qui affiche le motif). |
| GET | `/api/merchant/me` | connecté | Identité, permissions effectives, dernière connexion. |
| GET | `/api/merchant/dashboard` | actif | Compteurs réels : produits, catégories, tables, tables libres/occupées, nouvelles commandes, commandes payées, encaissé. |
| GET | `/api/merchant/venue` | actif (lecture possible en attente) | Fiche complète de l'établissement. |
| PATCH | `/api/merchant/venue` | actif + `venue.update` | Champs de la fiche, `logo` / `cover` (data URL), `supprimerLogo`, `supprimerCouverture`. |
| GET | `/api/merchant/categories` | actif (lecture en attente) | Catégories non archivées, ordonnées. |
| POST | `/api/merchant/categories` | actif | `{ name, description?, image? }` → `201`. `DUPLICATE_CATEGORY`, `CATEGORY_LIMIT`. |
| PATCH | `/api/merchant/categories/:id` | actif | `{ name?, description?, isActive?, position?, image?, supprimerImage? }`. |
| DELETE | `/api/merchant/categories/:id` | actif | Archivage logique. `409 CATEGORY_NOT_EMPTY` si des produits y restent. |
| POST | `/api/merchant/categories/reorder` | actif | `{ ordre: [id…] }` → positions 10, 20, 30… |
| GET | `/api/merchant/products` | actif | Filtres `?statut=tous|actifs|indisponibles&categorie=&recherche=`. Renvoie aussi les compteurs. |
| POST | `/api/merchant/products` | actif | Un produit `{ name, price, description?, categoryId?, isAvailable?, image? }`, ou `{ produits: [ … ] }` (50 max) → bilan `{ crees, refuses }`. `PRODUCT_PRICE`, `CATEGORY_FOREIGN`, `PRODUCT_LIMIT`. |
| PATCH | `/api/merchant/products/:id` | actif | Mêmes champs. `404` si le produit appartient à un autre établissement. |
| DELETE | `/api/merchant/products/:id` | actif | Archivage logique (la ligne et l'historique restent). |
| POST | `/api/merchant/products/reorder` | actif | `{ ordre: [id…] }` |
| PUT | `/api/merchant/theme` | actif | `{ theme: "vert_blanc"|"noir_or"|"blanc_bleu" }` → `THEME_INVALID` sinon. |

Le menu public (`GET /api/public/qr/:code`) n'expose que les produits `is_available`, non archivés,
d'une catégorie active ou sans catégorie.

## Codes d'erreur utilisés

`BAD_REQUEST`, `UNAUTHORIZED`, `VENUE_NOT_ACTIVE`, `ACCOUNT_PENDING`, `ACCOUNT_REFUSED`, `ACCOUNT_SUSPENDED`,
`IMAGE_REQUIRED`, `IMAGE_TYPE`, `IMAGE_INVALID`, `IMAGE_TOO_LARGE`, `CATEGORY_NOT_EMPTY`, `CATEGORY_FOREIGN`,
`DUPLICATE_CATEGORY`, `PRODUCT_PRICE`, `THEME_INVALID`, `SLUG_BUSY`, `EMAIL_TAKEN`, `FORBIDDEN` / `MISSING_PERMISSION`, `NOT_FOUND`, `CONFLICT`, `DUPLICATE_PRODUCT`, `TABLE_ALREADY_OCCUPIED`, `TABLE_NOT_OCCUPIED`, `TABLE_NUMBER`, `TABLE_NUMBER_TAKEN`, `TABLE_SEATS`, `TABLE_LABEL`, `TABLE_LIMIT`, `TABLE_OCCUPIED`, `TABLE_DISABLED`, `TABLE_NOT_FOUND`, `UNPAID_ORDERS`, `QR_NOT_FOUND`, `NO_QR`, `INVALID_TRANSITION`, `ORDER_PAID`, `INSUFFICIENT_STOCK`, `WEAK_PASSWORD`, `IDENTIFIER_TAKEN`, `IDEMPOTENCY_KEY_REQUIRED`, `PAYLOAD_TOO_LARGE`, `INVALID_JSON`, `OFFLINE` (côté service worker), `INTERNAL_ERROR`.

## Convention d'isolation (à respecter par tout nouveau module)

Toute route portant sur une ressource commerciale suit ce schéma, sans exception :

1. `context.auth` doit exister → sinon **401** ;
2. `venues.getVenueOr404(access, venueId, permission)` → **404** si aucun droit sur l'établissement, **403** si la permission manque ;
3. toute requête SQL filtre sur `venue_id = $…` ;
4. l'action sensible est journalisée dans `audit_log` **dans la même transaction** que l'écriture métier.
