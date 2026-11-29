# Livrable 3 — Schéma de base de données

## Principes

- **29 tables** (28 en phase 1-2, + `media` en phase 3), toutes en `public`, identifiants **UUID** (domaine `identifiant`), sauf les journaux append-only (`bigserial`).
- Domaines métier réutilisés : `montant_xof` (entier ≥ 0, francs CFA — aucun flottant, donc aucune erreur d'arrondi), `code_court`, `libelle`, `telephone`, `email_normalise` (citext), `jeton_hash`.
- `created_at` / `updated_at` sur toutes les tables métier ; `updated_at` maintenu par le trigger `set_updated_at`.
- **Suppression logique** (`deleted_at`) sur les entités visibles (produits, catégories, tables, QR, établissements) : l'historique des commandes reste lisible.
- **Aucune donnée temporaire** : pas de table de travail, pas de doublon de structure ; les tables de l'ancienne application (96) sont ramenées à 28.

## Diagramme des relations (texte)

```
users ──< user_roles >── roles ──< role_permissions >── permissions
  │                        │                                 │
  │                        └──< venue_members >── venues      └──< user_permissions
  │                                  │
  ├──< sessions                      ├──< categories ──< products ──< product_options
  ├──< one_time_tokens               ├──< service_points ──< table_occupations
  ├──< login_attempts                │         └──< qr_codes ──< qr_scans
  ├──< notifications                 ├──< orders ──< order_items
  └──< audit_log (actor_id)          │        ├──< payments
                                     │        └──< stock_movements
venues ──< subscriptions >── plans    └──< audit_log (venue_id)
platform_settings (clé/valeur, sans rattachement)
```

## Liste des tables

| # | Table | Rôle | Colonnes clés | Contraintes / index notables |
|---|---|---|---|---|
| 1 | `roles` | 7 profils du cahier des charges | `code`, `label`, `scope` | `scope ∈ {platform, venue, staff, customer}` |
| 2 | `permissions` | 29 droits atomiques | `code`, `label`, `category` | clé primaire = code |
| 3 | `role_permissions` | attribution par rôle (moindre privilège) | `role_code`, `permission_code` | — |
| 4 | `platform_settings` | réglages globaux | `key`, `value` (jsonb) | clé primaire = clé |
| 5 | `users` | **un seul** tableau pour les 7 profils | `email`, `username`, `password_hash`, `password_algo`, `status`, `is_platform_admin`, `must_change_password`, `locked_until` | `users_hash_format` (bcrypt), unicité e-mail/identifiant sur lignes actives |
| 6 | `user_roles` | rôles d'un utilisateur | `user_id`, `role_code`, `granted_by` | PK (user, rôle) |
| 7 | `user_permissions` | surcharges individuelles | `allowed`, `reason`, `granted_by` | PK (user, permission) |
| 8 | `venues` | établissements (commerces) | `owner_id`, `name`, `slug`, `venue_type`, `currency`, `timezone`, `settings`, **`theme`** (`vert_blanc`/`noir_or`/`blanc_bleu`), **`logo_url`**, **`cover_url`**, **`status_reason`**, `status` (`pending`/`active`/`suspended`/`closed`) | `owner_id → users RESTRICT` ; thème limité à trois valeurs |
| 9 | `venue_members` | personnel rattaché | `role_code`, `status`, `employee_code`, `permissions` | PK (venue, user) |
| 10 | `sessions` | sessions serveur | `token_hash`, `idle_expires_at`, `absolute_expires_at`, `revoked_at` | index sur `token_hash` unique ; jamais de jeton en clair |
| 11 | `one_time_tokens` | réinitialisation, invitations | `token_hash`, `purpose`, `used_at`, `expires_at` | usage unique |
| 12 | `login_attempts` | contrôle des tentatives | `identifier_hash`, `succeeded`, `ip_hash` | index (identifiant, date) |
| 13 | `categories` | catégories de menu, par établissement | `venue_id`, `name`, `position`, **`image_url`** (phase 3) | unicité `(venue_id, lower(name))` sur lignes actives |
| 14 | `products` | produits, prix en F CFA | `venue_id`, `category_id`, `price_xof`, `is_available`, `position`, `image_url`, `track_stock`, `stock_quantity` | **unicité `(venue_id, lower(name))`** → anti-doublon ; `price_xof ≥ 0` |
| 15 | `product_options` | suppléments/tailles | `product_id`, `name`, `price_delta_xof` | — |
| 16 | `service_points` | tables et comptoirs | `venue_id`, `kind`, `label`, **`number`**, `seats`, `zone` | numéro calculé par le serveur ; unicité `(venue_id, kind, number)` |
| 17 | `table_occupations` | occupation d'une table | `service_point_id`, `opened_at`, `closed_at` | **index unique d'occupation ouverte** (une seule par table) |
| 18 | `qr_codes` | QR de table, codes publics opaques | `public_code`, `kind`, `is_active`, `scan_count` | **un QR actif par table** (index unique partiel) |
| 19 | `qr_scans` | comptage anonyme des scans | `qr_code_id`, `ip_hash`, `user_agent` | aucune donnée personnelle |
| 20 | `orders` | commandes | `reference`, `idempotency_key`, `service_point_id`, `qr_code_id`, `customer_id` (NULL = sans compte), `status`, `payment_status`, totaux | **unicité `(venue_id, idempotency_key)`** ; `total = subtotal − remise` ; unique `(venue_id, reference)` |
| 21 | `order_items` | lignes de commande | `product_name`, `unit_price_xof`, `quantity`, `line_total_xof` | **nom et prix copiés** ; `line_total = unit_price × quantity` |
| 22 | `stock_movements` | mouvements de stock | `delta`, `reason ∈ {order, cancel, restock, adjustment, loss}` | journal append-only |
| 23 | `payments` | encaissements | `amount_xof`, `method`, `status`, `reference` (opérateur) | `amount > 0` ; unicité `(venue_id, method, reference)` pour les paiements confirmés |
| 24 | `notifications` | notifications internes | `user_id`, `venue_id`, `kind`, `read_at` | — |
| 25 | `audit_log` | **journal immuable** | `actor_id`, `actor_label`, `venue_id`, `action`, `entity_type`, `entity_id`, `summary`, `before_data`, `after_data`, `ip_hash` | **triggers refusant UPDATE et DELETE** |
| 26 | `plans` | offres d'abonnement (évolution) | `code`, `name`, `price_xof`, `limits` | 3 plans de référence |
| 27 | `subscriptions` | abonnement d'un établissement | `venue_id`, `plan_code`, `status`, `started_at`, `ends_at` | `plan_code → plans RESTRICT` |
| 28 | `schema_migrations` | état des migrations | `version`, `checksum`, `applied_at` | empreinte SHA-256 |
| 29 | `media` (phase 3) | images : logos, couvertures, photos de produits et de catégories | `venue_id`, `owner_id`, `kind`, `mime`, `bytes`, `width`, `height`, `data` (bytea), `checksum` | `bytes ≤ 2 Mo` ; trigger vérifiant `octet_length(data) = bytes` ; image stockée **en base**, pas sur disque |

## Index et performances (les plus utiles)

- `orders (venue_id, created_at DESC)` — écran « activité en cours ».
- `orders (venue_id, status) WHERE status NOT IN ('completed','cancelled')` — commandes ouvertes seulement.
- `products (venue_id, lower(name)) UNIQUE WHERE deleted_at IS NULL` — anti-doublon au niveau base.
- `table_occupations (service_point_id) UNIQUE WHERE closed_at IS NULL` — une occupation à la fois.
- `qr_codes (service_point_id) UNIQUE WHERE is_active AND deleted_at IS NULL` — un QR actif par table.
- `qr_scans (qr_code_id, scanned_at DESC)` et `qr_scans (venue_id, scanned_at DESC)` — statistiques par table et par établissement.
- `qr_scans (qr_code_id, visitor_key) UNIQUE WHERE visitor_key IS NOT NULL AND is_repeat = false` — une visite unique par appareil.
- `table_occupations (order_id)` — retrouver la commande qui a ouvert la table.
- `sessions (token_hash)`, `sessions (user_id, revoked_at)` — authentification en une requête.
- `audit_log (venue_id, occurred_at DESC)`, `(actor_id, occurred_at DESC)`, `(action, occurred_at DESC)`.

## Règles d'intégrité portées par la base (et non par le code)

1. Impossible d'insérer un produit en double dans un même établissement (même à 1 ms d'intervalle).
2. Impossible d'ouvrir deux occupations sur la même table.
3. Impossible d'avoir deux QR actifs pour une table.
4. Impossible de créer deux commandes avec la même clé d'idempotence.
5. Impossible de falsifier ou supprimer une ligne du journal d'audit.
6. Impossible d'écrire un montant négatif ou non entier en F CFA.
7. Impossible de rattacher une commande à un établissement supprimé (`RESTRICT`).

## Données de référence (migration 005)

- **7 rôles** : `platform_admin`, `platform_manager`, `merchant`, `venue_manager`, `waiter`, `waitress`, `customer`.
- **29 permissions** réparties en 9 catégories (catalogue, tables, commandes, paiements, établissement, QR, plateforme, notifications, accès public).
- **Attributions par moindre privilège** : `merchant` 22, `venue_manager` 18, `waiter`/`waitress` 11, `customer` 2, **`platform_manager` 0** (tout droit doit être accordé explicitement par le PDG), `platform_admin` = tout par construction.
- **3 plans** d'abonnement et les paramètres de plateforme par défaut (devise XOF, fuseau Africa/Abidjan, prix en rouge italique).

## Ajouts de la phase 4 (migration 010) — tables et QR codes

Trois ajouts ciblés, sans remodelage :

| Table | Colonne | Rôle |
|---|---|---|
| `table_occupations` | `order_id` | quelle commande a ouvert la table (traçabilité de l'occupation) |
| `qr_codes` | `version`, `rotated_at`, `rotated_by` | version du QR ; une régénération laisse une trace et invalide l'ancien code |
| `qr_scans` | `scan_kind` (`unique` / `repeat`) | distingue les **visiteurs uniques** des **scans bruts** (rechargements) |

Règles vérifiables en base (et testées) :

1. **Numéro de table unique par établissement** : `service_points (venue_id, kind, number) UNIQUE WHERE deleted_at IS NULL`.
   Deux établissements peuvent chacun avoir leur « Table 1 ».
2. **Un seul QR actif par table** : index partiel `qr_codes (service_point_id) WHERE is_active`.
   Une régénération désactive l'ancien (jamais de suppression) : ses scans restent dans l'historique.
3. **Un scan n'occupe jamais une table** : l'occupation est créée par l'insertion d'une commande
   (table `orders`), jamais par la route publique de scan.
4. **Table désactivée ou archivée** : commande refusée (`TABLE_DISABLED`) et QR qui ne résout plus (404).
5. **Libération** : `UPDATE table_occupations SET closed_at = now()` — aucune ligne de `orders` ni de
   `payments` n'est touchée ; la dette éventuelle est signalée avant l'action.
6. **Codes publics opaques** : 10 caractères tirés dans un alphabet sans caractères ambigus
   (`abcdefghijkmnpqrstuvwxyz23456789`), ni numéro de table, ni UUID, ni identifiant prévisible.

## Ajouts de la phase 5 (migration 011) — commandes et personnel

Aucune table n'est réécrite : la phase 5 **ajoute** des colonnes, une table d'annonces et des
contraintes. Les migrations livrées ne sont jamais modifiées (le vérificateur de `migrate.js`
compare les empreintes SHA-256) ; tout ajustement ultérieur passerait par `012_…`.

### Colonnes ajoutées à `orders`

| Colonne | Rôle |
|---|---|
| `accepted_at`, `accepted_by` | Quand et par qui la commande a été acceptée. |
| `refused_at`, `refused_by`, `refusal_reason` | Refus, son auteur et son motif (jamais effacé). |
| `cancel_reason`, `cancelled_at` | Annulation et son motif. |
| `served_at`, `served_by` | Remise au client : c'est ce fait qui alimente « validée et payée ». |

`status` (vie en salle) et `payment_status` (argent) restent **deux colonnes distinctes** : aucune
ne se déduit de l'autre.

`orders_status_check` accepte : `pending`, `confirmed`, `preparing`, `ready`, `served`,
`completed`, `cancelled`, `refused`.

### Nouvelles tables

| Table | Contenu | Points structurants |
|---|---|---|
| `order_status_history` | Une ligne par changement de statut : `from_status`, `status`, `payment_status`, `actor_id`, `actor_label`, `reason`, `source`. | Aucune mise à jour ni suppression : l'ordre des étapes est vérifiable. |
| `order_announcements` | Annonces poussées au flux temps réel (`venue_id`, `order_id`, `created_at`). | Sert de curseur `since` : une coupure réseau ne fait rien perdre. |
| `venue_members` (complétée) | Rattachement d'un compte à un établissement : `role_code`, `status`, `employee_code`, `permissions_granted_by`. | Un compte par personne ; jamais de compte partagé. |

### Permissions et rôles

- Nouvelles permissions : `orders.accept`, `orders.refuse`, `orders.edit`.
- `waiter` et `waitress` : `orders.accept`, `orders.create`, `orders.update_status`, `orders.view`,
  `payments.record`, `payments.view`, `tables.occupy`, `tables.release`, `tables.view`,
  `catalog.view`, `notifications.view`, `venue.view`. **Ni** `venue.manage_staff`, **ni**
  `payments.confirm`, **ni** `catalog.manage`.
- Un retrait explicite (`user_permissions.allowed = false`) **prime** sur le rôle.

### Garanties portées par la base

- `audit_log` refuse toute modification et toute suppression (déclencheurs `refuse_modification_audit`).
- Les clés étrangères de `audit_log` sont en `ON DELETE SET NULL` : supprimer un compte ne détruit
  pas la trace de ses actions.
- `users_archived_coherent` : un compte n'est jamais supprimé physiquement, il est archivé.
