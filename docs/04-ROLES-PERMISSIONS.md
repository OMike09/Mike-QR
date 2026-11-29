# Livrable 5 — Rôles et permissions

## Les 7 profils demandés → implémentation

| Profil du cahier des charges | Rôle(s) technique(s) | Portée | Ce qu'il peut faire par défaut |
|---|---|---|---|
| **Administrateur général** (PDG) | `platform_admin` (+ drapeau `users.is_platform_admin`) | toute la plateforme | Tout, sans attribution préalable. Peut accorder/retirer n'importe quel droit. Seul à pouvoir créer un autre administrateur. |
| **Gestionnaire de plateforme** | `platform_manager` | toute la plateforme, **selon autorisation** | **Rien par défaut.** Chaque droit est accordé nommément par le PDG (`user_permissions`). |
| **Marchand** (propriétaire) | `merchant` + `venues.owner_id` | son ou ses établissements | Menu, tables, QR, personnel, commandes, paiements, réglages, statistiques. |
| **Gérant général** | `venue_manager` + ligne `venue_members` | l'établissement qui l'emploie | Presque tout dans l'établissement, sans création d'établissement. |
| **Serveur** | `waiter` | l'établissement qui l'emploie | Voir tables et commandes, prendre une commande, faire avancer le statut, occuper/libérer, enregistrer un encaissement. |
| **Serveuse** | `waitress` | idem | **Exactement les mêmes droits que serveur** (11 permissions) : la distinction est une étiquette de poste, pas un niveau de droit — décision explicite pour éviter les blocages en salle. |
| **Client** | `customer` + accès public | menu de la table scannée | Voir le menu et commander **sans compte**. Aucune session, aucun identifiant créé. |

## Catalogue des 29 permissions

| Catégorie | Permission | Marchand | Gérant | Serveur/se | Gestionnaire |
|---|---|:--:|:--:|:--:|:--:|
| Catalogue | `catalog.view` | ✔ | ✔ | ✔ | — |
| Catalogue | `catalog.manage` | ✔ | ✔ | — | — |
| Catalogue | `catalog.delete` | ✔ | — | — | — |
| Tables | `tables.view` | ✔ | ✔ | ✔ | — |
| Tables | `tables.manage` | ✔ | ✔ | — | — |
| Tables | `tables.occupy` | ✔ | ✔ | ✔ | — |
| Tables | `tables.release` | ✔ | ✔ | ✔ | — |
| Commandes | `orders.view` | ✔ | ✔ | ✔ | — |
| Commandes | `orders.create` | ✔ | ✔ | ✔ | — |
| Commandes | `orders.update_status` | ✔ | ✔ | ✔ | — |
| Commandes | `orders.cancel` | ✔ | ✔ | — | — |
| Paiements | `payments.view` | ✔ | ✔ | ✔ | — |
| Paiements | `payments.record` | ✔ | ✔ | ✔ | — |
| Paiements | `payments.confirm` | ✔ | ✔ | — | — |
| Paiements | `payments.refund` | ✔ | — | — | — |
| Établissement | `venue.view` | ✔ | ✔ | ✔ | — |
| Établissement | `venue.update` | ✔ | ✔ | — | — |
| Établissement | `venue.manage_settings` | ✔ | ✔ | — | — |
| Établissement | `venue.manage_staff` | ✔ | ✔ | — | — |
| Établissement | `venue.manage_qr` | ✔ | ✔ | — | — |
| Établissement | `venue.view_stats` | ✔ | ✔ | — | — |
| Notifications | `notifications.view` | ✔ | ✔ | ✔ | — |
| Plateforme | `platform.manage_users` | — | — | — | accordé par le PDG |
| Plateforme | `platform.manage_venues` | — | — | — | accordé par le PDG |
| Plateforme | `platform.manage_managers` | — | — | — | accordé par le PDG |
| Plateforme | `platform.manage_settings` | — | — | — | accordé par le PDG |
| Plateforme | `platform.view_audit` | — | — | — | accordé par le PDG |
| Plateforme | `platform.impersonate` | — | — | — | accordé par le PDG |
| Public | `qr.scan_public` | — | — | — | — (sans session) |

Totaux vérifiés en base : `merchant` 22, `venue_manager` 18, `waiter` 11, `waitress` 11, `customer` 2, `platform_manager` 0.

## Mécanique d'évaluation (une seule fonction, utilisée partout)

```
permissions effectives =
      (is_platform_admin ? toutes : ∅)
    ∪ permissions des rôles de l'utilisateur
    ∪ surcharges individuelles accordées (user_permissions.allowed = true)
    − surcharges individuelles retirées (user_permissions.allowed = false)
```

- Recalculée **à chaque requête** : un réglage appliqué au PDG est effectif **immédiatement**, sans déconnexion du marchand (§ décision du cahier des charges).
- Seule une **suspension** ou une **réactivation** de compte révoque les sessions.
- L'isolation d'établissement est un contrôle **distinct** de la permission : avoir `orders.view` ne donne accès qu'aux commandes des établissements où l'on est propriétaire ou membre actif. Sinon → **404** (et non 403), pour ne pas révéler l'existence d'un commerce concurrent.

## Vérifications côté serveur — preuves

| Test | Ce qui est prouvé |
|---|---|
| `03.1` | Un gestionnaire de plateforme a **0** permission par défaut ; l'appel admin est refusé (403 `MISSING_PERMISSION`). |
| `03.2` | Le PDG accorde `platform.manage_users` → accès immédiat (200) ; le retire → refus immédiat (403), **sans reconnexion**. |
| `03.4` | Une serveuse a exactement `orders.create`, `tables.occupy`, … et **pas** `payments.confirm` ni `venue.manage_staff`. |
| `04.5` | Une serveuse ne peut pas créer de produit (403) et ne voit pas l'établissement voisin (404). |
| `05.11` | Une serveuse enregistre un encaissement mais **ne peut pas le confirmer** (403). |
| `06.9` | Aucune route protégée accessible sans session (401). |

## Conformité au cahier des charges

- ✔ 7 profils distincts, un seul tableau `users` (pas de duplication de compte).
- ✔ Permissions flexibles (rôle + surcharge individuelle + retrait explicite).
- ✔ Admin général = contrôle global ; gestionnaires = autorisations accordées nommément.
- ✔ Marchand = son établissement et son personnel uniquement.
- ✔ Employés = droits liés à la fonction.
- ✔ Client = menu et commande sans création de compte.
- ✔ Autorisations **toujours** vérifiées côté serveur (le front n'en décide jamais).
