# Phase 6 — espace client : ce qui est fait, ce qui est prouvé

## Résultats (rejoués une dernière fois après les corrections)

- **Suite automatisée : 195 / 195**, dont 177 des phases 1 à 5 (aucune régression) et 18 nouveaux tests phase 6.
- **Recette navigateur : 43 / 43 contrôles**, vrai Chromium, deux établissements, quatre tables, iPhone 13 et Pixel 7 **émulés**.
- **0 erreur JavaScript**, **0 débordement horizontal** sur les deux gabarits.

## Ce qu'on peut essayer tout de suite (aperçu, base de recette)

| Établissement | Table | Lien du menu |
|---|---|---|
| Maquis Le Baobab (vert & blanc) | Table 1 | `/q/9b4ap42nns` |
| Restaurant Le Palmier (noir & or) | Table 1 | `/q/wmqhectg4i` |

Comptes du personnel (recette) : `maquis.baobab` et `resto.palmier`, mot de passe `RecetteP6!2026`.

La page `/demo-phase6.html` rassemble ces liens, les deux QR (générés par le moteur du projet) et les 43 contrôles.

## Ce qui a été construit

Menu public (couverture, logo, table imposée par le QR, catégories, recherche, photos, prix FCFA,
produits épuisés marqués et non commandables, trois thèmes) · panier complet · récapitulatif sans
adresse · envoi idempotent avec prix relus en base · écran de confirmation (`CMD-00000`, table,
total, paiement) · suivi `/suivi/<jeton>` qui se rafraîchit tout seul · jeton secret distinct du
numéro (stocké haché) · annulation directe ou demandée au personnel, toujours tracée · paiement
affiché et préparable, **jamais simulé**.

## Anomalies corrigées (11)

Dont : suivi absent, annulation non traçable, erreur 500 sur la décision d'une demande, auteur de
la décision non enregistré, un serveur qui ne pouvait pas refuser une demande, contradiction
« produit épuisé » entre les phases 3 et 6, rupture de compatibilité du menu public, et une erreur
d'affichage qui pouvait faire croire à un échec alors que la commande était enregistrée.
Détail complet dans `RAPPORT-VALIDATION-PHASE-6.md`, section 4.

## Ce qui reste (dit franchement)

1. **Aucun téléphone physique** : seulement l'émulation iPhone 13 / Pixel 7.
2. **Pas de réseau mobile réellement dégradé** : coupure simulée par le mode hors ligne du navigateur.
3. **Aucun paiement électronique** : ni branché, ni simulé.
4. **Pas encore d'écran « demandes d'annulation »** côté personnel : l'API fonctionne et est testée,
   mais sans rubrique d'interface une demande reste en attente.
5. **Pas déployé** : le code et la migration 012 ne sont pas encore sur `qr.oymiketech.com`.

## Preuves

- `RAPPORT-VALIDATION-PHASE-6.md` (rapport technique complet)
- `RAPPORT-PHASE6-ESPACE-CLIENT.html` (rapport illustré, captures intégrées)
- `recette/phase6/resultats-partiels.json` (43 contrôles horodatés) et `recette/phase6/captures/` (23 captures)
- `mikedigital/test/16-espace-client.test.js` (18 tests)

**Phase 7 : non commencée.** Elle attend votre autorisation explicite.
