# PHASE 5 — plan de construction (contrôle de cohérence)

Document de travail, conservé dans le colis : il indique traits par trait de la consigne ce qui est
réalisé, où, et par quel test c'est vérifié. Le rapport de fin de phase reprend ce tableau avec les
résultats mesurés.

## Décisions structurantes (et pourquoi)

1. **Le statut de la commande et le statut du paiement sont deux colonnes distinctes.**
   `orders.status` suit la vie en salle ; `orders.payment_status` suit l'argent. Aucune route ne
   déduit l'un de l'autre. « Commandes validées et payées » exige **les deux** conditions,
   vérifiées en base, pas un clic.
2. **Le numéro de commande est attribué par la base** (`CMD-00001`), par établissement, sous verrou.
   Deux caisses simultanées ne peuvent pas produire le même numéro. La référence complète affichée
   au personnel ajoute le code de l'établissement (ex. `CMD-00042 · BAOBAB`) parce que deux
   établissements peuvent légitimement avoir chacun leur `CMD-00001`.
3. **Un serveur ne peut pas s'élever lui-même en grade.** Toute attribution de permission vérifie
   que le demandeur possède déjà ce droit ; un gérant ne peut accorder que ce qu'il a, et jamais à
   lui-même. Vérifié côté serveur, jamais seulement dans l'interface.
4. **Temps réel sans WebSocket** : un flux d'événements `Server-Sent Events` par établissement
   (`/api/venues/:id/events`), alimenté par la table `order_announcements`. À la reconnexion, le
   client demande ce qui a été créé après son dernier curseur : rien n'est perdu pendant une
   coupure. La permission est vérifiée à l'ouverture du flux **et** à chaque battement.
5. **Espace du personnel séparé, mais même socle** : `/equipe/` sert l'écran tactile des serveurs
   (deux rubriques prioritaires seulement), `/espace/` sert le marchand et le gérant (rubriques
   complètes). Aucun code métier n'est dupliqué : les deux écrans appellent les mêmes routes.

## Correspondance consigne → réalisation

| Point de la consigne | Réalisation | Test |
|---|---|---|
| 1. Vérifier les phases 1 à 4 | `npm test` complet avant toute modification ; recettes 3 et 4 rejouées | 01→14 |
| 2. Réception automatique, numéro unique | `POST /api/public/qr/:code/orders` → statut `pending`, `orders_numero()` en base | 15.2, 15.4 |
| 2. Données enregistrées (produits, quantités, prix, totaux, notes) | `order_items` (nom + prix copiés) + `orders` | 15.4 |
| 3.A « Nouvelles commandes », badge réel | `GET /api/venues/:id/orders/nouvelles`, compteur `pending` | 15.6 |
| 3.A Signal visuel et sonore | bandeau + son WebAudio (activable), compteur du menu | recette navigateur |
| 3.A Accepter, refuser avec motif, produit indisponible, préparation, prête, servie | `POST …/orders/:id/accepter`, `/refuser`, `/items/:itemId/indisponible`, `PATCH …/status` | 15.7 → 15.12 |
| 3.A Date, heure et auteur de chaque changement | `order_status_history` (auteur, libellé, motif, source) | 15.7, 15.12 |
| 3.B « Commandes validées et payées » | `GET …/orders/validees-payees` : statut servi/terminé **et** paiement confirmé en base | 15.13, 15.14 |
| 3.B Validation ≠ paiement | colonnes distinctes, refus explicites (`ORDER_NOT_SERVED`, `PAYMENT_NOT_CONFIRMED`) | 15.14 |
| 3.B Espèces : confirmation explicite | `POST …/payments/:id/confirm` avec permission `payments.confirm` | 15.15 |
| 3.B Électronique : confirmation fiable | paiement `pending` + référence opérateur, confirmation par une personne autorisée | 15.16 |
| 4. Cycle de vie complet | `pending → confirmed → preparing → ready → served → completed`, `refused`, `cancelled` | 15.7 → 15.12, 15.18 |
| 4. Paiement séparé | `unpaid / partial / paid / refunded` + table `payments` | 15.14, 15.15 |
| 5. Commandes liées aux tables, plusieurs commandes sans écrasement | `service_point_id` + agrégats ; fiche table liste toutes les commandes | 15.19, 15.20 |
| 5. Libération sans perte | `table_occupations.closed_at`, rien d'effacé | 15.21 |
| 6. Espace gérant général | mêmes écrans, périmètre limité à son établissement | 15.22 |
| 7. Espace serveurs | `/equipe/`, actions filtrées par permission | 15.23, 15.24 |
| 8. Comptes du personnel | `POST/PATCH /api/venues/:id/staff`, permissions vérifiées | 15.25 → 15.29 |
| 9. Notifications temps réel, reconnexion | SSE + curseur `since` | 15.30, 15.31 |
| 10. Historique et recherche | `GET …/orders/historique` avec filtres | 15.32 |
| 11. Journal des actions | `audit_log` + `order_status_history`, lecture seule | 15.33 |
| 12. Simplicité | deux rubriques épinglées, boutons ≥ 44 px, déconnexion en bas | recette navigateur |
| 13. Tests obligatoires (23 points) | `test/15-commandes-personnel.test.js` + recette `tools/recette-phase5.js` | 15.1 → 15.34 |
