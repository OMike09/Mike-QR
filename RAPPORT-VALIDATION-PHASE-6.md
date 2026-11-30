# RAPPORT DE VALIDATION — PHASE 6
## « Espace client : menu, panier, commande et suivi »

**Application :** Mike Digital — commandes par QR code (nouvelle construction)
**Date d'exécution :** 30 novembre 2026
**Base de développement :** PostgreSQL `mikedigital` (données de démonstration) — **base de test :** `mikedigital_test`, recréée à chaque exécution
**Garantie apportée :** chaque chiffre de ce rapport sort d'une exécution réelle dans cet
environnement. `npm test` a été relancé après les dernières corrections, et la recette navigateur a
été rejouée sur un vrai Chromium contre la vraie base. Aucun résultat n'est recopié d'un essai
précédent, et aucune fonctionnalité n'est une maquette.

---

## 1. Verdict

| Contrôle | Résultat |
|---|---|
| Suite de tests complète (`npm test`) | **195 / 195** — 0 échec |
| dont phase 6 (`test/16-espace-client.test.js`) | **18 / 18** |
| dont phases 1 à 5 (non-régression) | **177 / 177** |
| Recette navigateur (`recette/phase6/recette-p6.js`) | **43 / 43** contrôles |
| Établissements réellement testés | **2** (Maquis Le Baobab, Restaurant Le Palmier) |
| Tables réellement testées | **4** (2 par établissement, 2 QR par établissement) |
| Appareils | iPhone 13 et Pixel 7 **émulés** (pas de téléphone physique) |
| Erreurs JavaScript pendant la recette finale | 0 |
| Débordement horizontal | 0 px (390 px et 412 px de large) |

**La phase 6 est fonctionnelle et vérifiée.** Les commandes de la recette sont de vraies lignes dans
`orders`, `order_items`, `order_status_history`, `order_cancel_requests`, `order_tracking_tokens` et
`audit_log`, relues en SQL après les clics.

---

## 2. Ce qui a été livré

### 2.1 Parcours public (sans compte, sans installation)
- `GET /api/public/qr/:code` renvoie : établissement (nom, logo, couverture, thème, commandes
  ouvertes), **table imposée par le QR** (marquée `locked`), menu **groupé par catégories**, annonces.
- Menu : photos, description, prix FCFA, disponibilité. Un produit **masqué ou archivé par le
  marchand est absent** ; un produit **épuisé reste visible**, porte l'étiquette « Épuisé » et n'a
  aucun bouton d'ajout.
- Trois thèmes appliqués : `vert_blanc` (défaut), `noir_or`, `blanc_bleu` — vérifiés sur deux
  établissements réels.
- Page `public/q.html` + `public/client.js` + `public/client.css` : couverture, logo, badge de table,
  recherche (nom **et** description) avec message « Aucun produit ne correspond à … », catégories en
  boutons, grandes photos, prix visibles, boutons ±, barre de panier permanente.

### 2.2 Panier, récapitulatif, envoi
- Tiroir panier : ajout, augmentation, diminution, suppression, prix unitaire, ligne calculée, total.
  Le panier survit à un rechargement (stockage local), jamais à un envoi réussi.
- Récapitulatif : établissement, table, articles, quantités, prix unitaires, sous-total, total,
  nom / téléphone / note **facultatifs**, **aucun champ d'adresse**, moyen de paiement, bouton
  **« ENVOYER MA COMMANDE »** (anti-double-appui).
- Envoi : `POST /api/public/qr/:code/orders` (contrat de la phase 4/5 réutilisé). Les **prix sont
  relus en base** : la page ne peut pas imposer un prix. Clé d'idempotence **obligatoire**.
- Confirmation : numéro `CMD-00000`, table, total, moyen de paiement, heure, lien de suivi. Elle
  n'apparaît **qu'après la réponse du serveur** ; en cas de coupure, aucun succès n'est affiché et la
  clé d'envoi reste posée pour un nouvel essai sans doublon.

### 2.3 Suivi de commande sans compte
- Page `public/suivi.html` + `public/suivi.js`, adresse `/suivi/<jeton>`.
- Le **jeton** est aléatoire (256 bits), distinct du numéro de commande, stocké uniquement **haché**
  (SHA-256) dans `order_tracking_tokens`. `GET /api/public/suivi/CMD-00012` → 404.
- Étapes reçue → acceptée → en préparation → prête → servie, avec refus et annulation motivés,
  articles, quantités, total, montant payé, reste à payer, moyen de paiement, historique horodaté.
- **Rafraîchissement automatique** toutes les 4 s (20 s quand la commande est terminée), reprise au
  retour sur l'onglet ; le navigateur mémorise le lien pour retrouver la commande après fermeture.

### 2.4 Annulation
- Commande encore **reçue** (moins de 5 minutes) : annulation **directe** par le client, motif
  enregistré, ligne d'historique `source = 'public'`, horodatage, jamais de suppression.
- Commande **acceptée / en préparation / prête** : le client dépose une **demande**
  (`order_cancel_requests`). Le personnel la voit (`GET /api/venues/:id/annulations`) et **accepte**
  (droit `orders.cancel`, la commande est alors annulée par le service des commandes) ou **refuse**
  (droit `orders.update_status`, la commande continue). Décision tracée : auteur, date, note.
- Commande **servie, terminée, refusée ou payée** : aucune annulation possible, ni par l'interface ni
  par l'API (`CANCEL_NOT_ALLOWED`).

### 2.5 Paiement (support, sans simulation)
- Affichage : total, montant payé, reste à payer, statut (`unpaid`, `partial`, `paid`, `refunded`).
- Choix du moyen : espèces au comptoir, mobile money (au comptoir), carte, virement
  (`orders.client_payment_method`). **Aucun prélèvement, aucun Wave/Jeko/221 Pay simulé.**
- Le statut « payée » ne change que par un **encaissement réel** enregistré puis confirmé par une
  personne autorisée (`payments.record` + `payments.confirm`), vérifié en test.

### 2.6 Base de données (migration 012)
| Objet | Rôle |
|---|---|
| `order_tracking_tokens` | un jeton haché par commande, date de dernière consultation, révocation possible |
| `order_cancel_requests` | demandes d'annulation client, décision, auteur, note, une seule en attente par commande |
| `orders.client_payment_method` | moyen de paiement prévu par le client (jamais un paiement) |
| `orders.client_refusal_code` | emplacement réservé pour qualifier un refus côté client |
| index `orders_number_per_venue_idx` | recherche rapide du numéro dans un établissement |

La migration est **additive** : aucune colonne, aucune table existante supprimée ; les données de
production ne sont pas touchées par le code, seulement par `npm run migrate` au déploiement.

---

## 3. Tests réellement exécutés

### 3.1 Suite automatisée — 195 / 195
`npm test` (base `mikedigital_test` recréée, migrations appliquées, serveur HTTP réel) :

| Fichier | Contenu |
|---|---|
| 01 → 15 | phases 1 à 5, inchangées : **177 / 177** |
| 16 | phase 6 : **18 / 18** |

Les 18 tests de la phase 6 couvrent : parcours public (thème, logo, couverture, table, produits
épuisés), immuabilité de la table (URL et corps de requête), QR inconnu / remplacé / table
désactivée, prix et disponibilité relus en base, jeton de suivi distinct du numéro, refus de lecture
avec un numéro ou un jeton inventé, contenu du suivi (statuts, quantités, total, historique),
commandes multiples sur une table, idempotence (rejeu et clé absente), annulation directe, demande
d'annulation et refus par le personnel, acceptation par le personnel, commande servie non annulable,
paiement (choix sans confirmation inventée, encaissement réel), cloisonnement entre deux
établissements, droits du personnel inchangés, établissement fermé, panier vide ou produit étranger.

### 3.2 Recette navigateur — 43 / 43
`node recette/phase6/recette-p6.js` — vrai Chromium (Playwright), deux profils d'appareil émulés,
serveur local réel, base PostgreSQL réelle, deux établissements et quatre tables.

| Groupe | Contrôles |
|---|---|
| Parcours public et table imposée | scan, établissement/logo/couverture, table du QR = base, table non modifiable (URL + corps), catégories, photos décodées, filtre, recherche + aucun résultat, produit épuisé non ajoutable |
| Panier, récapitulatif, envoi | quantités et total exacts, retrait, récapitulatif complet sans adresse, produit devenu indisponible, **prix changé appliqué par le serveur**, envoi réel, commande unique en base, annonce au personnel, anti-double-envoi, coupure réseau sans faux succès, envoi sûr après reconnexion, seconde commande même table |
| Personnel | la commande apparaît dans l'espace marchand (Android émulé), notification temps réel SSE sans actualisation |
| Suivi | stockage local, fermeture/réouverture du navigateur, numéro seul refusé, mise à jour automatique (reçue → acceptée → en préparation) |
| Annulation | directe client, plus d'annulation après, demande en préparation, acceptation par le personnel, commande servie refusée côté serveur |
| Paiement | montant, statut, choix du moyen, aucun prélèvement |
| Deux établissements, erreurs, mobile | thème et carte propres, cloisonnement, QR invalide, table désactivée, établissement fermé, panier vide, bouton « Commander autre chose », lien de suivi invalide, iPhone 13 et Pixel 7 sans débordement |

Preuves : `recette/phase6/resultats-partiels.json` (43 entrées horodatées avec leur preuve),
`recette/phase6/captures/*.png` (20 captures du parcours + 3 captures de photos réelles), `RAPPORT-PHASE6-ESPACE-CLIENT.html` (rapport illustré).

---

## 4. Anomalies trouvées et corrigées

| # | Anomalie | Détection | Correction |
|---|---|---|---|
| 1 | Menu public sans couverture, sans catégories groupées, sans exposition de l'état « épuisé » | recette navigateur | nouveau service `src/modules/client/service.js` |
| 2 | Aucun suivi consultable sans compte | audit phase 5 | migration 012 + `GET /api/public/suivi/:token` |
| 3 | Annulation client impossible et non traçable | test 16.10 | table `order_cancel_requests` + annulation directe tracée |
| 4 | Erreur 500 à la décision d'une demande (`actorLabel is not defined`) | tests 16.11 / 16.12 | variables corrigées côté route |
| 5 | Auteur de la décision non enregistré (`decided_by` vide) | test 16.12 | `acteurId` transmis explicitement + ligne d'audit |
| 6 | Un serveur ne pouvait pas **refuser** une demande (403) alors qu'il traite les commandes | test 16.11 | droit selon la décision : `orders.cancel` pour accepter, `orders.update_status` pour refuser |
| 7 | Contradiction « produit épuisé » : masqué (phase 3) vs visible et marqué (phase 6) | suite complète (tests 05.4 / 13.11 / 16.1) | règle unique : masqué = absent, épuisé = visible et non commandable |
| 8 | Compatibilité : le menu public était passé d'une liste plate à des catégories, cassant l'ancien contrat | suite complète | les deux formes sont renvoyées (`menu` à plat **et** `categories`) |
| 9 | Une erreur JavaScript d'affichage pouvait survenir APRÈS l'enregistrement d'une commande : le client voyait un échec alors que la commande existait | recette (changement de prix) | affichage de confirmation isolé ; la clé d'envoi n'est libérée qu'après ; message explicite si l'écran manque |
| 10 | Erreur console à chaque premier ajout au panier (`null.hidden`) | journal des erreurs de page | gardes sur les éléments facultatifs |
| 11 | Une image générée pour la recette affichait par accident des variables d'environnement | relecture des captures | jeu de recette refait avec de vraies photos de plats ; les images de test restantes sont des aplats nommés « TEST THEME » |

---

## 5. Ce qui n'a PAS été fait (à dire tel quel)

- **Aucun téléphone physique.** Les essais mobiles sont des **émulations** Chromium (iPhone 13,
  Pixel 7 : gabarit, densité, tactile, agent). Un essai sur un vrai iPhone et un vrai Android reste à
  faire, notamment la fluidité sur un téléphone d'entrée de gamme.
- **Pas de réseau mobile réellement dégradé.** La coupure est celle du navigateur (mode hors ligne),
  qui coupe réellement les requêtes. Un essai en 3G réelle reste à faire.
- **Aucun paiement électronique.** Ni branché, ni simulé : Wave, Jeko, 221 Pay ne sont pas intégrés.
- **Le personnel n'a pas de nouvel écran dédié aux demandes d'annulation.** L'API existe et est
  testée (`GET`/`POST /api/venues/:id/annulations`) ; une rubrique d'interface doit être ajoutée
  (phase 7 ou complément phase 6) pour que le serveur puisse traiter les demandes sans passer par
  l'API. Tant que cette rubrique n'existe pas, une demande reste en attente et la commande suit son
  cours : aucune commande n'est perdue, mais le client n'obtient pas de réponse.
- **Production non mise à jour.** Le code et la migration 012 ne sont pas déployés sur
  `qr.oymiketech.com` : les pages `/q/...`, `/suivi/...` et les routes publiques de suivi n'y
  existent pas encore.

---

## 6. Mise en production (mode opératoire)

1. **Sauvegarde Neon** avant écriture (Branches / Snapshot).
2. Déployer le code de la phase 6.
3. `npm run migrate` → applique `012_espace_client.sql` une seule fois.
4. Vérifier `GET /api/health` → `{"ok":true}`, puis ouvrir un QR de table et faire une commande de
   bout en bout.
5. Contrôler dans Neon : `SELECT count(*) FROM order_tracking_tokens;` doit augmenter après une
   commande.

---

## 7. Livrables

| Fichier | Contenu |
|---|---|
| `src/modules/client/service.js` | parcours public, suivi, annulation, paiement, demandes du personnel |
| `src/routes/operations.routes.js` | routes publiques (menu, commande, suivi, annulation, paiement) |
| `src/routes/orders-staff.routes.js` | demandes d'annulation visibles et traitables par le personnel |
| `src/db/migrations/012_espace_client.sql` | jetons, demandes, moyen de paiement |
| `public/q.html`, `public/client.js`, `public/client.css` | menu, panier, récapitulatif, confirmation |
| `public/suivi.html`, `public/suivi.js` | suivi temps réel sans compte |
| `src/server.js` | `/suivi/<jeton>` servi sans exposer de chemin technique |
| `test/16-espace-client.test.js` | 18 tests automatisés |
| `recette/phase6/recette-p6.js` | 43 contrôles navigateur + captures + `resultats-partiels.json` |
| `RAPPORT-PHASE6-ESPACE-CLIENT.html` | rapport illustré (captures intégrées) |

---

## 8. État et suite

- **Phase 6 terminée, testée, stabilisée.** 195 / 195 tests, 43 / 43 contrôles navigateur.
- **Phase 7 non commencée.** Aucune ligne de la phase 7 n'a été écrite : elle attend une
  autorisation explicite.
- Points à arbitrer avant la production : ajout de la rubrique « demandes d'annulation » côté
  personnel, essai sur téléphones physiques, déploiement de la migration 012 sur Neon.
