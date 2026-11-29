# Livrable 10 — Liste des tables et de leurs relations (export réel de la base)

Généré directement depuis PostgreSQL (`information_schema`, `pg_index`, `pg_constraint`) : ce document décrit **la base telle qu'elle existe**, pas une intention.

**28 tables** (hors `schema_migrations`), 268 colonnes, 49 clés étrangères.


## `audit_log`

| Colonne | Type | Non nul | Référence |
|---|---|:--:|---|
| `id` | `bigint` | oui |  |
| `occurred_at` | `timestamp with time zone` | oui |  |
| `actor_id` | `identifiant` | — | → `users` |
| `actor_label` | `text` | oui |  |
| `actor_role` | `code_court` | oui |  |
| `venue_id` | `identifiant` | — | → `venues` |
| `action` | `code_court` | oui |  |
| `entity_type` | `code_court` | oui |  |
| `entity_id` | `text` | oui |  |
| `summary` | `text` | oui |  |
| `before_data` | `jsonb` | — |  |
| `after_data` | `jsonb` | — |  |
| `ip_hash` | `jeton_hash` | — |  |
| `request_id` | `code_court` | oui |  |

Index :
- `INDEX audit_log_action_idx ON audit_log USING btree (action, occurred_at DESC)`
- `INDEX audit_log_actor_idx ON audit_log USING btree (actor_id, occurred_at DESC)`
- `UNIQUE INDEX audit_log_pkey ON audit_log USING btree (id)`
- `INDEX audit_log_venue_idx ON audit_log USING btree (venue_id, occurred_at DESC)`

## `categories`

| Colonne | Type | Non nul | Référence |
|---|---|:--:|---|
| `id` | `identifiant` | oui |  |
| `venue_id` | `identifiant` | oui | → `venues` |
| `name` | `libelle` | oui |  |
| `description` | `text` | oui |  |
| `position` | `integer` | oui |  |
| `is_active` | `boolean` | oui |  |
| `created_at` | `timestamp with time zone` | oui |  |
| `updated_at` | `timestamp with time zone` | oui |  |
| `deleted_at` | `timestamp with time zone` | — |  |

Index :
- `UNIQUE INDEX categories_nom_unique ON categories USING btree (venue_id, lower((name)::text)) WHERE (deleted_at IS NULL)`
- `UNIQUE INDEX categories_pkey ON categories USING btree (id)`
- `INDEX categories_venue_idx ON categories USING btree (venue_id, "position") WHERE (deleted_at IS NULL)`

## `login_attempts`

| Colonne | Type | Non nul | Référence |
|---|---|:--:|---|
| `id` | `bigint` | oui |  |
| `identifier` | `citext` | oui |  |
| `success` | `boolean` | oui |  |
| `reason` | `code_court` | oui |  |
| `ip_hash` | `jeton_hash` | — |  |
| `user_agent` | `text` | oui |  |
| `created_at` | `timestamp with time zone` | oui |  |

Index :
- `INDEX login_attempts_identifier_idx ON login_attempts USING btree (identifier, created_at DESC)`
- `UNIQUE INDEX login_attempts_pkey ON login_attempts USING btree (id)`

## `notifications`

| Colonne | Type | Non nul | Référence |
|---|---|:--:|---|
| `id` | `identifiant` | oui |  |
| `user_id` | `identifiant` | — | → `users` |
| `venue_id` | `identifiant` | — | → `venues` |
| `kind` | `code_court` | oui |  |
| `title` | `libelle` | oui |  |
| `body` | `text` | oui |  |
| `data` | `jsonb` | oui |  |
| `read_at` | `timestamp with time zone` | — |  |
| `created_at` | `timestamp with time zone` | oui |  |

Index :
- `UNIQUE INDEX notifications_pkey ON notifications USING btree (id)`
- `INDEX notifications_user_idx ON notifications USING btree (user_id, created_at DESC) WHERE (read_at IS NULL)`

## `one_time_tokens`

| Colonne | Type | Non nul | Référence |
|---|---|:--:|---|
| `id` | `identifiant` | oui |  |
| `user_id` | `identifiant` | — | → `users` |
| `purpose` | `code_court` | oui |  |
| `token_hash` | `jeton_hash` | oui |  |
| `expires_at` | `timestamp with time zone` | oui |  |
| `used_at` | `timestamp with time zone` | — |  |
| `created_at` | `timestamp with time zone` | oui |  |
| `metadata` | `jsonb` | oui |  |

Index :
- `UNIQUE INDEX one_time_tokens_pkey ON one_time_tokens USING btree (id)`
- `UNIQUE INDEX one_time_tokens_token_hash_key ON one_time_tokens USING btree (token_hash)`
- `INDEX one_time_tokens_user_idx ON one_time_tokens USING btree (user_id, purpose) WHERE (used_at IS NULL)`

## `order_items`

| Colonne | Type | Non nul | Référence |
|---|---|:--:|---|
| `id` | `identifiant` | oui |  |
| `order_id` | `identifiant` | oui | → `orders` |
| `product_id` | `identifiant` | — | → `products` |
| `product_name` | `libelle` | oui |  |
| `unit_price_xof` | `montant_xof` | oui |  |
| `quantity` | `integer` | oui |  |
| `options` | `jsonb` | oui |  |
| `line_total_xof` | `montant_xof` | oui |  |
| `note` | `text` | oui |  |

Index :
- `INDEX order_items_order_idx ON order_items USING btree (order_id)`
- `UNIQUE INDEX order_items_pkey ON order_items USING btree (id)`

## `orders`

| Colonne | Type | Non nul | Référence |
|---|---|:--:|---|
| `id` | `identifiant` | oui |  |
| `venue_id` | `identifiant` | oui | → `venues` |
| `reference` | `character varying(20)` | oui |  |
| `idempotency_key` | `character varying(80)` | oui |  |
| `service_point_id` | `identifiant` | — | → `service_points` |
| `qr_code_id` | `identifiant` | — | → `qr_codes` |
| `customer_id` | `identifiant` | — | → `users` |
| `customer_name` | `character varying(120)` | oui |  |
| `customer_phone` | `telephone` | oui |  |
| `customer_note` | `text` | oui |  |
| `status` | `code_court` | oui |  |
| `subtotal_xof` | `montant_xof` | oui |  |
| `discount_xof` | `montant_xof` | oui |  |
| `total_xof` | `montant_xof` | oui |  |
| `payment_status` | `code_court` | oui |  |
| `created_by` | `identifiant` | — | → `users` |
| `created_at` | `timestamp with time zone` | oui |  |
| `updated_at` | `timestamp with time zone` | oui |  |
| `confirmed_at` | `timestamp with time zone` | — |  |
| `completed_at` | `timestamp with time zone` | — |  |
| `cancelled_at` | `timestamp with time zone` | — |  |
| `cancel_reason` | `text` | oui |  |

Index :
- `INDEX orders_client_idx ON orders USING btree (customer_id) WHERE (customer_id IS NOT NULL)`
- `UNIQUE INDEX orders_idempotence_unique ON orders USING btree (venue_id, idempotency_key)`
- `UNIQUE INDEX orders_pkey ON orders USING btree (id)`
- `UNIQUE INDEX orders_reference_unique ON orders USING btree (venue_id, reference)`
- `INDEX orders_statut_idx ON orders USING btree (venue_id, status) WHERE ((status)::text <> ALL ((ARRAY['completed'::character varying, 'cancelled'::character varying])::text[]))`
- `INDEX orders_venue_idx ON orders USING btree (venue_id, created_at DESC)`

## `payments`

| Colonne | Type | Non nul | Référence |
|---|---|:--:|---|
| `id` | `identifiant` | oui |  |
| `venue_id` | `identifiant` | oui | → `venues` |
| `order_id` | `identifiant` | oui | → `orders` |
| `amount_xof` | `montant_xof` | oui |  |
| `method` | `code_court` | oui |  |
| `status` | `code_court` | oui |  |
| `reference` | `code_court` | oui |  |
| `received_by` | `identifiant` | — | → `users` |
| `confirmed_by` | `identifiant` | — | → `users` |
| `confirmed_at` | `timestamp with time zone` | — |  |
| `created_at` | `timestamp with time zone` | oui |  |
| `updated_at` | `timestamp with time zone` | oui |  |

Index :
- `INDEX payments_order_idx ON payments USING btree (order_id)`
- `UNIQUE INDEX payments_pkey ON payments USING btree (id)`
- `UNIQUE INDEX payments_reference_unique ON payments USING btree (venue_id, method, reference) WHERE (((reference)::text <> ''::text) AND ((status)::text = 'confirmed'::text))`
- `INDEX payments_venue_idx ON payments USING btree (venue_id, created_at DESC)`

## `permissions`

| Colonne | Type | Non nul | Référence |
|---|---|:--:|---|
| `code` | `code_court` | oui |  |
| `label` | `libelle` | oui |  |
| `category` | `code_court` | oui |  |
| `description` | `text` | oui |  |
| `created_at` | `timestamp with time zone` | oui |  |

Index :
- `UNIQUE INDEX permissions_pkey ON permissions USING btree (code)`

## `plans`

| Colonne | Type | Non nul | Référence |
|---|---|:--:|---|
| `code` | `code_court` | oui |  |
| `label` | `libelle` | oui |  |
| `price_xof` | `montant_xof` | oui |  |
| `limits` | `jsonb` | oui |  |
| `is_active` | `boolean` | oui |  |

Index :
- `UNIQUE INDEX plans_pkey ON plans USING btree (code)`

## `platform_settings`

| Colonne | Type | Non nul | Référence |
|---|---|:--:|---|
| `key` | `code_court` | oui |  |
| `value` | `jsonb` | oui |  |
| `description` | `text` | oui |  |
| `updated_at` | `timestamp with time zone` | oui |  |

Index :
- `UNIQUE INDEX platform_settings_pkey ON platform_settings USING btree (key)`

## `product_options`

| Colonne | Type | Non nul | Référence |
|---|---|:--:|---|
| `id` | `identifiant` | oui |  |
| `product_id` | `identifiant` | oui | → `products` |
| `name` | `libelle` | oui |  |
| `price_xof` | `montant_xof` | oui |  |
| `is_default` | `boolean` | oui |  |
| `position` | `integer` | oui |  |
| `is_active` | `boolean` | oui |  |

Index :
- `UNIQUE INDEX product_options_pkey ON product_options USING btree (id)`
- `UNIQUE INDEX product_options_product_id_name_key ON product_options USING btree (product_id, name)`

## `products`

| Colonne | Type | Non nul | Référence |
|---|---|:--:|---|
| `id` | `identifiant` | oui |  |
| `venue_id` | `identifiant` | oui | → `venues` |
| `category_id` | `identifiant` | — | → `categories` |
| `name` | `libelle` | oui |  |
| `description` | `text` | oui |  |
| `sku` | `code_court` | oui |  |
| `price_xof` | `montant_xof` | oui |  |
| `compare_at_xof` | `montant_xof` | — |  |
| `cost_xof` | `montant_xof` | — |  |
| `image_url` | `text` | oui |  |
| `track_stock` | `boolean` | oui |  |
| `stock_quantity` | `integer` | oui |  |
| `is_available` | `boolean` | oui |  |
| `position` | `integer` | oui |  |
| `created_at` | `timestamp with time zone` | oui |  |
| `updated_at` | `timestamp with time zone` | oui |  |
| `deleted_at` | `timestamp with time zone` | — |  |

Index :
- `INDEX products_categorie_idx ON products USING btree (category_id) WHERE (deleted_at IS NULL)`
- `UNIQUE INDEX products_nom_unique ON products USING btree (venue_id, lower((name)::text)) WHERE (deleted_at IS NULL)`
- `UNIQUE INDEX products_pkey ON products USING btree (id)`
- `INDEX products_recherche_idx ON products USING gin (to_tsvector('french'::regconfig, (((name)::text || ' '::text) || description)))`
- `INDEX products_venue_idx ON products USING btree (venue_id, is_available) WHERE (deleted_at IS NULL)`

## `qr_codes`

| Colonne | Type | Non nul | Référence |
|---|---|:--:|---|
| `id` | `identifiant` | oui |  |
| `venue_id` | `identifiant` | oui | → `venues` |
| `service_point_id` | `identifiant` | — | → `service_points` |
| `public_code` | `character varying(24)` | oui |  |
| `kind` | `code_court` | oui |  |
| `label` | `libelle` | oui |  |
| `artwork` | `jsonb` | oui |  |
| `is_active` | `boolean` | oui |  |
| `scan_count` | `integer` | oui |  |
| `last_scan_at` | `timestamp with time zone` | — |  |
| `created_at` | `timestamp with time zone` | oui |  |
| `updated_at` | `timestamp with time zone` | oui |  |
| `deleted_at` | `timestamp with time zone` | — |  |

Index :
- `UNIQUE INDEX qr_codes_pkey ON qr_codes USING btree (id)`
- `UNIQUE INDEX qr_codes_public_unique ON qr_codes USING btree (public_code)`
- `UNIQUE INDEX qr_codes_un_par_table ON qr_codes USING btree (service_point_id) WHERE (((kind)::text = 'table'::text) AND is_active AND (deleted_at IS NULL))`
- `INDEX qr_codes_venue_idx ON qr_codes USING btree (venue_id) WHERE (deleted_at IS NULL)`

## `qr_scans`

| Colonne | Type | Non nul | Référence |
|---|---|:--:|---|
| `id` | `bigint` | oui |  |
| `qr_code_id` | `identifiant` | oui | → `qr_codes` |
| `venue_id` | `identifiant` | oui | → `venues` |
| `scanned_at` | `timestamp with time zone` | oui |  |
| `ip_hash` | `jeton_hash` | — |  |
| `user_agent` | `text` | oui |  |

Index :
- `UNIQUE INDEX qr_scans_pkey ON qr_scans USING btree (id)`
- `INDEX qr_scans_venue_idx ON qr_scans USING btree (venue_id, scanned_at DESC)`

## `role_permissions`

| Colonne | Type | Non nul | Référence |
|---|---|:--:|---|
| `role_code` | `code_court` | oui | → `roles` |
| `permission_code` | `code_court` | oui | → `permissions` |

Index :
- `UNIQUE INDEX role_permissions_pkey ON role_permissions USING btree (role_code, permission_code)`

## `roles`

| Colonne | Type | Non nul | Référence |
|---|---|:--:|---|
| `code` | `code_court` | oui |  |
| `label` | `libelle` | oui |  |
| `scope` | `code_court` | oui |  |
| `description` | `text` | oui |  |
| `is_system` | `boolean` | oui |  |
| `created_at` | `timestamp with time zone` | oui |  |

Index :
- `UNIQUE INDEX roles_pkey ON roles USING btree (code)`

## `schema_migrations`

| Colonne | Type | Non nul | Référence |
|---|---|:--:|---|
| `version` | `integer` | oui |  |
| `name` | `text` | oui |  |
| `checksum` | `text` | oui |  |
| `applied_at` | `timestamp with time zone` | oui |  |
| `duration_ms` | `integer` | oui |  |

Index :
- `UNIQUE INDEX schema_migrations_pkey ON schema_migrations USING btree (version)`

## `service_points`

| Colonne | Type | Non nul | Référence |
|---|---|:--:|---|
| `id` | `identifiant` | oui |  |
| `venue_id` | `identifiant` | oui | → `venues` |
| `kind` | `code_court` | oui |  |
| `label` | `libelle` | oui |  |
| `number` | `integer` | — |  |
| `seats` | `integer` | — |  |
| `zone` | `code_court` | oui |  |
| `is_active` | `boolean` | oui |  |
| `created_at` | `timestamp with time zone` | oui |  |
| `updated_at` | `timestamp with time zone` | oui |  |
| `deleted_at` | `timestamp with time zone` | — |  |

Index :
- `UNIQUE INDEX service_points_numero_unique ON service_points USING btree (venue_id, kind, number) WHERE ((number IS NOT NULL) AND (deleted_at IS NULL))`
- `UNIQUE INDEX service_points_pkey ON service_points USING btree (id)`
- `INDEX service_points_venue_idx ON service_points USING btree (venue_id) WHERE (deleted_at IS NULL)`

## `sessions`

| Colonne | Type | Non nul | Référence |
|---|---|:--:|---|
| `id` | `identifiant` | oui |  |
| `user_id` | `identifiant` | oui | → `users` |
| `token_hash` | `jeton_hash` | oui |  |
| `venue_id` | `identifiant` | — | → `venues` |
| `user_agent` | `text` | oui |  |
| `ip_hash` | `jeton_hash` | — |  |
| `created_at` | `timestamp with time zone` | oui |  |
| `last_seen_at` | `timestamp with time zone` | oui |  |
| `idle_expires_at` | `timestamp with time zone` | oui |  |
| `absolute_expires_at` | `timestamp with time zone` | oui |  |
| `revoked_at` | `timestamp with time zone` | — |  |
| `revoked_reason` | `code_court` | oui |  |

Index :
- `INDEX sessions_expiry_idx ON sessions USING btree (absolute_expires_at) WHERE (revoked_at IS NULL)`
- `UNIQUE INDEX sessions_pkey ON sessions USING btree (id)`
- `UNIQUE INDEX sessions_token_hash_key ON sessions USING btree (token_hash)`
- `INDEX sessions_user_idx ON sessions USING btree (user_id) WHERE (revoked_at IS NULL)`

## `stock_movements`

| Colonne | Type | Non nul | Référence |
|---|---|:--:|---|
| `id` | `bigint` | oui |  |
| `venue_id` | `identifiant` | oui | → `venues` |
| `product_id` | `identifiant` | oui | → `products` |
| `order_id` | `identifiant` | — | → `orders` |
| `delta` | `integer` | oui |  |
| `reason` | `code_court` | oui |  |
| `created_by` | `identifiant` | — | → `users` |
| `created_at` | `timestamp with time zone` | oui |  |

Index :
- `UNIQUE INDEX stock_movements_pkey ON stock_movements USING btree (id)`
- `INDEX stock_movements_produit_idx ON stock_movements USING btree (product_id, created_at DESC)`

## `subscriptions`

| Colonne | Type | Non nul | Référence |
|---|---|:--:|---|
| `id` | `identifiant` | oui |  |
| `venue_id` | `identifiant` | oui | → `venues` |
| `plan_code` | `code_court` | oui | → `plans` |
| `status` | `code_court` | oui |  |
| `started_at` | `timestamp with time zone` | oui |  |
| `ends_at` | `timestamp with time zone` | — |  |
| `created_at` | `timestamp with time zone` | oui |  |

Index :
- `UNIQUE INDEX subscriptions_pkey ON subscriptions USING btree (id)`
- `INDEX subscriptions_venue_idx ON subscriptions USING btree (venue_id) WHERE ((status)::text = ANY ((ARRAY['trialing'::character varying, 'active'::character varying])::text[]))`

## `table_occupations`

| Colonne | Type | Non nul | Référence |
|---|---|:--:|---|
| `id` | `identifiant` | oui |  |
| `venue_id` | `identifiant` | oui | → `venues` |
| `service_point_id` | `identifiant` | oui | → `service_points` |
| `opened_by` | `identifiant` | — | → `users` |
| `opened_at` | `timestamp with time zone` | oui |  |
| `closed_at` | `timestamp with time zone` | — |  |
| `closed_by` | `identifiant` | — | → `users` |
| `close_reason` | `code_court` | oui |  |
| `guest_count` | `integer` | — |  |

Index :
- `UNIQUE INDEX table_occupations_pkey ON table_occupations USING btree (id)`
- `UNIQUE INDEX table_occupations_une_seule_ouverte ON table_occupations USING btree (service_point_id) WHERE (closed_at IS NULL)`
- `INDEX table_occupations_venue_idx ON table_occupations USING btree (venue_id, opened_at DESC)`

## `user_permissions`

| Colonne | Type | Non nul | Référence |
|---|---|:--:|---|
| `user_id` | `identifiant` | oui | → `users` |
| `permission_code` | `code_court` | oui | → `permissions` |
| `allowed` | `boolean` | oui |  |
| `reason` | `text` | oui |  |
| `granted_by` | `identifiant` | — | → `users` |
| `granted_at` | `timestamp with time zone` | oui |  |

Index :
- `UNIQUE INDEX user_permissions_pkey ON user_permissions USING btree (user_id, permission_code)`

## `user_roles`

| Colonne | Type | Non nul | Référence |
|---|---|:--:|---|
| `user_id` | `identifiant` | oui | → `users` |
| `role_code` | `code_court` | oui | → `roles` |
| `granted_at` | `timestamp with time zone` | oui |  |
| `granted_by` | `identifiant` | — | → `users` |

Index :
- `UNIQUE INDEX user_roles_pkey ON user_roles USING btree (user_id, role_code)`

## `users`

| Colonne | Type | Non nul | Référence |
|---|---|:--:|---|
| `id` | `identifiant` | oui |  |
| `email` | `email_normalise` | — |  |
| `username` | `citext` | — |  |
| `display_name` | `libelle` | oui |  |
| `phone` | `telephone` | oui |  |
| `password_hash` | `text` | — |  |
| `password_algo` | `code_court` | oui |  |
| `password_updated_at` | `timestamp with time zone` | — |  |
| `must_change_password` | `boolean` | oui |  |
| `status` | `code_court` | oui |  |
| `status_reason` | `text` | oui |  |
| `locale` | `code_court` | oui |  |
| `timezone` | `code_court` | oui |  |
| `last_login_at` | `timestamp with time zone` | — |  |
| `failed_login_count` | `integer` | oui |  |
| `locked_until` | `timestamp with time zone` | — |  |
| `email_verified_at` | `timestamp with time zone` | — |  |
| `phone_verified_at` | `timestamp with time zone` | — |  |
| `is_platform_admin` | `boolean` | oui |  |
| `created_at` | `timestamp with time zone` | oui |  |
| `updated_at` | `timestamp with time zone` | oui |  |
| `deleted_at` | `timestamp with time zone` | — |  |

Index :
- `UNIQUE INDEX users_email_unique ON users USING btree (email) WHERE ((email IS NOT NULL) AND (deleted_at IS NULL))`
- `UNIQUE INDEX users_pkey ON users USING btree (id)`
- `INDEX users_platform_admin_idx ON users USING btree (id) WHERE is_platform_admin`
- `INDEX users_status_idx ON users USING btree (status) WHERE (deleted_at IS NULL)`
- `UNIQUE INDEX users_username_unique ON users USING btree (username) WHERE ((username IS NOT NULL) AND (deleted_at IS NULL))`

## `venue_members`

| Colonne | Type | Non nul | Référence |
|---|---|:--:|---|
| `id` | `identifiant` | oui |  |
| `venue_id` | `identifiant` | oui | → `venues` |
| `user_id` | `identifiant` | oui | → `users` |
| `role_code` | `code_court` | oui | → `roles` |
| `status` | `code_court` | oui |  |
| `employee_code` | `code_court` | oui |  |
| `permissions` | `jsonb` | oui |  |
| `invited_at` | `timestamp with time zone` | oui |  |
| `joined_at` | `timestamp with time zone` | — |  |
| `removed_at` | `timestamp with time zone` | — |  |
| `created_at` | `timestamp with time zone` | oui |  |
| `updated_at` | `timestamp with time zone` | oui |  |

Index :
- `UNIQUE INDEX venue_members_pkey ON venue_members USING btree (id)`
- `INDEX venue_members_user_idx ON venue_members USING btree (user_id) WHERE ((status)::text <> 'removed'::text)`
- `UNIQUE INDEX venue_members_venue_id_user_id_key ON venue_members USING btree (venue_id, user_id)`
- `INDEX venue_members_venue_idx ON venue_members USING btree (venue_id) WHERE ((status)::text <> 'removed'::text)`

## `venues`

| Colonne | Type | Non nul | Référence |
|---|---|:--:|---|
| `id` | `identifiant` | oui |  |
| `owner_id` | `identifiant` | oui | → `users` |
| `name` | `libelle` | oui |  |
| `slug` | `code_court` | oui |  |
| `venue_type` | `code_court` | oui |  |
| `description` | `text` | oui |  |
| `city` | `code_court` | oui |  |
| `address` | `text` | oui |  |
| `phone` | `telephone` | oui |  |
| `currency` | `character(3)` | oui |  |
| `timezone` | `code_court` | oui |  |
| `status` | `code_court` | oui |  |
| `ordering_enabled` | `boolean` | oui |  |
| `settings` | `jsonb` | oui |  |
| `created_at` | `timestamp with time zone` | oui |  |
| `updated_at` | `timestamp with time zone` | oui |  |
| `deleted_at` | `timestamp with time zone` | — |  |

Index :
- `INDEX venues_owner_idx ON venues USING btree (owner_id) WHERE (deleted_at IS NULL)`
- `UNIQUE INDEX venues_pkey ON venues USING btree (id)`
- `UNIQUE INDEX venues_slug_unique ON venues USING btree (slug) WHERE (deleted_at IS NULL)`
