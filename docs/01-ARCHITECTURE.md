# Livrable 1 — Schéma d'architecture

## Vue d'ensemble

```
                    Internet (HTTPS, mikedigital.com)
                                 │
                    ┌────────────▼─────────────┐
                    │  Reverse proxy / TLS     │  certificats, HSTS, redirection 80→443
                    └────────────┬─────────────┘
                                 │  HTTP local (127.0.0.1:4000)
             ┌───────────────────▼────────────────────┐
             │  Application Node.js (processus unique)│
             │                                        │
             │  ┌──────────────────────────────────┐  │
             │  │ Couche HTTP (src/http/http.js)   │  │  routeur, JSON borné 1 Mo,
             │  │ en-têtes de sécurité, cookies     │  │  erreurs typées, requestId
             │  └───────────────┬──────────────────┘  │
             │                  │                     │
             │  ┌───────────────▼──────────────────┐  │
             │  │ Routes (src/routes/*)            │  │  auth · venues · operations · admin
             │  └───────────────┬──────────────────┘  │
             │                  │                     │
             │  ┌───────────────▼──────────────────┐  │
             │  │ Modules métier (src/modules/*)   │  │  permissions · auth · venues · catalog
             │  │ 11 modules, un dossier par domaine│  │  tables · qr · orders · payments
             │  └───────────────┬──────────────────┘  │  notifications · stats · admin
             │                  │                     │
             │  ┌───────────────▼──────────────────┐  │
             │  │ Accès base (src/db/pool.js)       │  │  pool pg, withTransaction, migrations
             │  └───────────────┬──────────────────┘  │
             └──────────────────┼─────────────────────┘
                                │ TCP 5432 (réseau privé)
                    ┌───────────▼────────────┐
                    │  PostgreSQL 17         │
                    │  base « mikedigital »  │
                    └────────────────────────┘

  Statique / PWA : public/ (HTML, CSS, JS, manifeste, service worker)
  Aucune dépendance front externe : le site fonctionne sans CDN.
```

## Trois couches strictement séparées

| Couche | Contenu | Règle |
|---|---|---|
| **Présentation** | `public/` — pages, feuille de style, service worker | Ne contient **aucune** règle de sécurité ni de calcul de droits. Elle affiche ce que l'API renvoie. |
| **Application** | `src/http`, `src/routes`, `src/modules` | Toute décision (droit, montant, numéro de table, statut) est prise ici. |
| **Données** | `src/db` + migrations SQL | Les contraintes d'intégrité (unicité, occupation, immuabilité) sont dans la base, pas seulement dans le code. |

Conséquence pratique : même un client modifié ou un appel `curl` forgé ne peut pas contourner une règle, parce que la règle n'est jamais dans l'interface.

## Flux d'une requête authentifiée

1. `App.handle` : identifiant de requête, en-têtes de sécurité, lecture des cookies.
2. Middleware d'authentification : le cookie `md_session` est haché (SHA-256) et comparé à `sessions.token_hash` ; la session doit être non révoquée, non expirée (inactivité 30 min, plafond 12 h). `context.auth` est posé.
3. `loadUserAccess` : rôles lus en base, permissions = union des rôles + surcharges individuelles (`user_permissions.allowed`), **recalculées à chaque requête**.
4. La route appelle `getVenueOr404(access, venueId, permission)` : 404 si aucun droit sur l'établissement, 403 si la permission manque.
5. Le service métier exécute une transaction (`withTransaction`) : écriture métier + ligne d'audit.
6. Réponse JSON + statut explicite (`201` création, `200` rejeu idempotent).

## Modules (11) et état dans cette phase

| Module | Dossier | État |
|---|---|---|
| Authentification | `src/modules/auth` | **Complet** : inscription par l'admin, connexion, déconnexion, sessions, réinitialisation, changement. |
| Utilisateurs / rôles / permissions | `src/modules/permissions`, `src/modules/users`, `src/routes/admin.routes.js` | **Complet** pour l'attribution et la vérification. |
| Établissements | `src/modules/venues` | **Complet** : isolation, membres, réglages. |
| Produits / catégories | `src/modules/catalog` | **Complet** : CRUD, anti-doublon, archivage logique. |
| QR codes | `src/modules/qr` | **Complet** : un QR actif par table, rotation, résolution publique, comptage des scans. |
| Tables | `src/modules/tables` | **Complet** : numérotation serveur, occupation/libération. |
| Commandes | `src/modules/orders` | **Complet** : transaction, idempotence, prix figés, transitions. |
| Paiements | dans `src/modules/orders` (service) + table `payments` | **Complet** : partiel/total, confirmation encadrée. |
| Notifications | `src/modules/notifications` (table prête) | **Schéma prêt**, envoi différé à la phase fonctionnelle. |
| Statistiques | `src/modules/stats` (permission `venue.view_stats`) | **Différé** : aucune donnée inventée, table prête. |
| Administration | `src/routes/admin.routes.js` + tables `plans`, `subscriptions`, `platform_settings` | **Complet** pour comptes, droits, sessions, journal. Abonnements : schéma prêt pour l'évolution. |

## Ce qui n'est volontairement PAS dans cette phase

Tableaux de bord marchand/gestionnaire, écrans de gestion du personnel, caisse complète, statistiques, notifications temps réel, abonnements payants, import de l'ancienne base. Ces éléments s'appuient sur les fondations livrées ici sans les modifier.

## Contraintes de qualité retenues

- **Aucune donnée sensible dans les URL** (identifiants, jetons) : les jetons de réinitialisation sont lus en `POST`, jamais journalisés en clair.
- **Un seul processus applicatif** pour cette phase : suffisant pour la volumétrie réelle (1 240 lignes migrées), et sans état serveur hors base — donc extensible horizontalement plus tard.
- **Aucune dépendance de production hors `pg` et `bcryptjs`** : surface d'attaque minimale, aucun cadriciel à mettre à jour d'urgence.
