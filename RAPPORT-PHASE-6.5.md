# RAPPORT PHASE 6.5 — OYMIKE / MikeDigital

**Date :** 10 octobre 2026 (exécution) — base de recette au 30 novembre 2026
**Périmètre :** points 5 (stocks), 6 (mode de service / parcours de commande), 7 (parcours serveur simplifié), QR public marchand, contrôle des comptes, quotas de personnel, palette du PDG.
**Phase 7 : NON démarrée**, conformément à la consigne.

---

## 1. Résultat des tests

| Contrôle | Résultat |
|---|---|
| `npm test` (suite complète, exécution réelle) | **263 / 263** |
| `test/19-phase65.test.js` (phase 6.5) | **37 / 37** |
| `test/20-qr-code.test.js` (encodeur QR) | 6 / 6 |
| `test/13` espace marchand | 19 / 19 |
| `test/15` commandes personnel | 32 / 32 |
| `test/18` base en retard | 4 / 4 |

Chaque chiffre ci-dessus provient d'une exécution de la commande indiquée, pas d'une estimation.
Les tests 24.4, 24.5 et 24.6 ont été **ajoutés** pendant cette session pour couvrir les points
ouverts (palette complète, refus des écritures intersites, mot de passe provisoire).

---

## 2. Recette navigateur (Chromium, Playwright)

Captures dans `/home/user/recette/phase65/`.

| Étape | Résultat |
|---|---|
| PDG — aperçu des couleurs : 5 écrans réels dessinés | OK |
| L'aperçu réagit à la saisie **sans rien enregistrer** | OK |
| Diagnostic de lisibilité calculé avant l'envoi | OK |
| Alerte sur palette illisible (blanc sur blanc) | OK |
| Bouton « Annuler » : retour exact aux couleurs enregistrées | OK |
| Enregistrement de la palette + application immédiate (`--fond` = `#0e1b2e`) | OK |
| PDG — liste des comptes (3 comptes réels), fiche et actions | OK |
| PDG — QR publics en consultation + révocation motivée | OK |
| PDG — quotas : deux limites distinctes, enregistrement réel | OK |
| Marchand — génération du QR public depuis l'interface (SVG produit) | OK |
| Marchand — vue Stocks (résumé, tableau, bascule d'affichage client) | OK |
| Marchand — formulaire produit : mode de service + suivi de stock | OK |
| Marchand — formulaire catégorie : mode de service | OK |
| Erreurs JavaScript pendant tout le parcours | **aucune** |

Les captures `01…05` couvrent l'administration, `06…10` l'espace marchand.

---

## 3. Défauts trouvés par le navigateur, et corrigés

Ces cinq défauts ne pouvaient pas être vus par les tests d'API : ils n'apparaissent qu'à l'écran.

1. **Liste des comptes vide / plantage** — `array_agg(DISTINCT v.name)` sur une colonne `varchar`
   revient au pilote sous forme de chaîne `"{…}"` ; l'interface appelait `.join` dessus.
   *Correction :* cast `::text` dans `src/modules/admin/accounts.js` + filtre `removed_at IS NULL`.
2. **Boutons « Réessayer » inopérants** — ils utilisaient `onclick="…"`, refusé par la CSP
   `script-src 'self'` (erreur visible en console, bouton mort).
   *Correction :* écouteurs `addEventListener` dans `public/admin/app.js` et `public/espace/app.js`.
   Plus aucun attribut d'événement inline dans `public/` (vérifié : 0 occurrence).
3. **Rubriques « QR public » et « Stocks » absentes du menu** — `qr.js` et `stocks.js` étaient
   chargés, mais les rubriques n'étaient pas déclarées : les vues existaient et étaient
   inaccessibles.
   *Correction :* déclaration dans `rubriques()` de `public/espace/app.js`, filtrées par
   `peut.qrPublic` / `peut.stocks`.
4. **Sélecteur d'établissement des quotas vide** — la vue cherchait `donnees.venues` alors que
   l'API répond `{ data, filters: { venues } }`.
   *Correction :* lecture de `filters.venues`.
5. **Avertissement « session expirée » à la première ouverture de `/admin/`** — `app.js`
   redirigeait vers `/?expire=1` avant même d'interroger l'API, alors qu'il n'y avait aucune
   session perdue.
   *Correction :* le signalement n'a lieu qu'une fois, et seulement s'il vient d'une vraie
   expiration ; sinon l'API répond 401 et la redirection normale s'applique.

---

## 4. Faille corrigée (sécurité)

**Aucun contrôle d'origine sur les écritures.** Le cookie de session est `SameSite=Strict`, mais le
serveur acceptait une écriture (`POST /qr-public`, stocks, comptes…) portant un `Origin` étranger.
Mesure avant correctif : requête forgée depuis `https://attaquant.example` → **201, QR créé**.

*Correctif* (`src/server.js`) : middleware qui refuse toute écriture dont l'origine ne correspond
pas à l'hôte, ou dont `Sec-Fetch-Site` vaut `cross-site` → **403 `CROSS_SITE_REQUEST`**.
Les requêtes sans en-tête (outils, tests, applications mobiles) restent acceptées : la session est
de toute façon exigée par la route.

Mesure après correctif : **403** depuis un site tiers, **201** depuis l'application elle-même.
Non-régression : test 24.5 + suite complète 263/263.

---

## 5. Palette du PDG — sept teintes, une seule décision

Quatre teintes (`surface_color`, `text_color`, `heading_color`, `notification_color`) existaient en
base depuis la migration 014 mais **n'étaient déclarées nulle part** : invisibles, non validées,
jamais servies. Elles sont désormais :

- déclarées dans `src/modules/admin/settings.js` (défauts, validation `#rrggbb`, réservées au PDG) ;
- vérifiées en contraste **avant écriture** (`LOW_CONTRAST` : écritures ≥ 4,5:1, titres ≥ 3:1,
  notifications ≥ 2:1) ;
- exposées par `GET /api/public/settings` **et** par le menu du QR public
  (`src/modules/client/service.js`, qui ne lisait que trois couleurs) ;
- consommées par `public/charte.js` (variables `--titre`, `--notification`) et par les trois
  feuilles de style ;
- éditables dans l'interface avec aperçu, diagnostic et bouton « Annuler ».

Le marchand reste privé des couleurs : toute tentative renvoie **403 `ADMIN_ONLY_COLORS`**
(vérifié par test 24.2 et 24.4).

---

## 6. Ce qui est livré, par point du cahier des charges

**Point 5 — stocks.** Tableau des produits suivis, vendus, restants, ruptures, meilleures ventes,
historique des mouvements avec auteur et motif. La quantité ne passe **jamais** par la fiche produit
(`400 STOCK_VIA_STOCK_MODULE`) : uniquement par la rubrique Stocks, qui écrit un mouvement traçable.
Stock jamais négatif. Affichage client au choix : « disponible » (défaut) ou quantité exacte.

**Point 6 — mode de service.** Réglable par catégorie (`''` / `direct` / `prepared`, hérité par les
produits) et par produit. Le mode est figé sur la commande (`orders.service_mode`) : une commande
mixte suit le parcours de préparation. `direct` : Nouvelle → « OK, servi » → paiement → clôture,
sans étape de préparation.

**Point 7 — parcours serveur simplifié.** Les actions proposées dépendent du parcours
(`actionsSelonParcours()` dans `public/espace/commandes.js`) : « Clôturer » n'apparaît qu'une fois la
commande payée ; étiquette Service direct / Préparation affichée.

**QR public.** Généré **par le marchand propriétaire seul** (`MERCHANT_QR_OWNER_ONLY`), affiché en
SVG imprimable/téléchargeable, partageable, révocable avec motif obligatoire. L'administration le
consulte et peut le révoquer, jamais le générer.

**Comptes.** Liste et recherche, fiche, modification des informations, réinitialisation avec mot de
passe provisoire affiché **une seule fois**, fermeture des sessions, changement de statut motivé,
historique des interventions. Le compte principal est protégé (ni suspension, ni perte de droits).

**Quotas.** Deux limites distinctes par établissement (gérants / serveurs), vides = aucune limite,
contrôlées par le serveur à la création.

---

## 7. Points ouverts — à trancher avant la phase 7

1. **Production : la panne `42P01` est vivante.** `/api/health` ne remonte pas l'état du schéma et
   le correctif `DATABASE_NOT_MIGRATED` n'est pas déployé sur Render. Le code est prêt et testé
   (test 18) ; il reste à **déployer** et à appliquer les migrations 014 à 017.
2. **`tools/seed-phase3.js` — CORRIGÉ pendant cette session.** Le jeu de démonstration créait des
   comptes marchands sans lien `venue_members` : ces comptes existaient mais n'étaient rattachés à
   aucun établissement. Vérifié sur une base neuve (`mikedigital_essai` : migrations 001→017 +
   deux exécutions du seed) : 2 rattachements, aucune duplication à la seconde exécution.
3. **Reconnexion après régénération.** Un QR public régénéré puis révoqué laisse le message
   « le précédent QR a été révoqué » : c'est exact, mais l'écran gagnerait à rappeler la date de
   révocation à côté du nouveau QR.
4. **Aperçu et réalité.** L'aperçu des couleurs utilise les mêmes règles de dérivation que
   `charte.js` ; si ces règles changent, les deux endroits doivent être mis à jour ensemble.

---

## 8. Fichiers touchés dans cette session

```
src/modules/admin/accounts.js        cast ::text (liste des comptes)
src/modules/admin/settings.js        sept couleurs : déclaration, validation, contraste, exposition
src/modules/client/service.js        palette complète dans le menu du QR public
src/server.js                        refus des écritures intersites (CROSS_SITE_REQUEST)
public/charte.js                     --titre, --notification, teintes explicites du PDG
public/admin/comptes.js              NOUVEAU — comptes, QR publics, quotas
public/admin/vues.js                 panneau Apparence : éditeur de palette + aperçu
public/admin/app.js                  routes, redirection « expire », bouton Réessayer
public/admin/index.html              entrées de menu + script comptes.js
public/admin/admin.css               styles de l'aperçu, couleur des titres
public/espace/app.js                 rubriques qr-public et stocks
public/espace/vues.js                mode de service sur le formulaire catégorie
public/espace/espace.css, public/client.css   couleur de titre
test/19-phase65.test.js              24.4, 24.5, 24.6
tools/seed-phase3.js                 rattachement venue_members (jeu de démonstration)
```

---

## 9. Verdict

La phase 6.5 est **terminée, testée et recettée à l'écran**. Les cinq défauts révélés par la recette
navigateur sont corrigés et revérifiés ; la faille intersite est fermée et couverte par un test.

Une seule réserve lourde subsiste, hors du code de la phase : **le déploiement du correctif de
santé en production**. La panne `42P01` est toujours active en ligne ; le correctif
(`DATABASE_NOT_MIGRATED` en 503) et les migrations 014 à 017 sont prêts et testés, mais non déployés.

La phase 7 n'a pas été entamée.
