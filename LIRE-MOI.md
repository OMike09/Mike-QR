# OYMIKE TECH QR — COLIS MISSION 15 (à jour : corrections + passe de simplification)

**Ce colis remplace intégralement celui qui a été commité.** Il ne s'agit pas d'un patch : c'est
toute l'application, dans son état du 10 octobre 2026, corrections de la refonte §1→§18 incluses.

> Le plus sûr, pour écraser proprement la version précédente :
> ```bash
> # dans votre dépôt local
> git rm -r --cached . >/dev/null && git clean -xdf        # repartir du dépôt à zéro (hors .git)
> unzip -q OYMIKE-M15-COLIS-COMPLET-*.zip                   # le contenu arrive à la racine
> git add -A && git commit -m "Mission 15 — refonte §1-§18 (colis complet corrigé)"
> ```
> Vérifiez avant de pousser : `grep -c "schema-mission15-occupation.sql" store.js` doit renvoyer 1
> (c'est la preuve que le schéma d'occupation est bien appliqué au démarrage).


---

## Vérifier l'intégrité du colis

Le colis contient un fichier `SHA256.txt` (572 empreintes, une par fichier). Pour vérifier que
l'archive n'a pas été altérée pendant le transfert :

```bash
unzip -q OYMIKE-M15-COLIS-COMPLET-2026-11-29-b.zip
cd OYMIKE-M15-REFONTE && sha256sum -c SHA256.txt --quiet && echo "colis intact"
```

L'empreinte de l'archive elle-même est communiquée avec le colis (`sha256sum` du `.zip`).

---

## Passe du 29/11 — ce qui a été corrigé et simplifié

### Corrigé (vus sur vos captures et par audit)

1. **Deux boutons « Installer l'application » superposés** sur l'écran PDG → un seul, dans la barre
   du haut, libellé court « Installer l'application ».
2. **Lignes « Codes QR récemment modifiés » qui se chevauchaient** (les libellés passaient sous la
   ligne suivante) → chaque ligne est une carte pleine largeur, plus aucun chevauchement.
3. **Écran « Tables » de la serveuse cassé** : l'API répondait `400 (usage || []).map is not a
   function` → corrigé, les tables s'affichent (« Occupée · 14 commande(s) »).

### Simplifié

| Avant | Après |
|---|---|
| 10 petites icônes par ligne de QR | **« Aperçu »**, **« Télécharger »**, **« ⋯ »** (le reste dans un menu) |
| « Vue d'ensemble » parmi les 3 grosses actions du marchand | retiré (c'est une rubrique du menu, pas une action) |
| Encarts décoratifs dans les menus | masqués dans les 6 espaces |
| Cibles tactiles de 29-32 px | 40-44 px minimum |
| 4 cartes de chiffres en 2+1+1 sur téléphone | 2 × 2, sans trou |

Une seule feuille ajoutée : `theme-simplicity.css`, chargée en dernier. **Aucune donnée supprimée,
aucune fonction retirée** : les actions « cachées » du menu « ⋯ » restent toutes disponibles.

### Contrôles

| Contrôle | Résultat |
|---|---|
| `npm test` | **191 tests · 189 réussis · 0 échec · 2 ignorés** |
| Recette 5 espaces | **70/70** |
| Contraste | **29/29** |
| Boutons sans effet (clic réel sur **chaque** bouton des 5 espaces) | **0** |
| Débordement horizontal (390 px / 1440 px) | aucun |

Captures avant/après dans `captures/` : `pdg-avant.png`, `pdg-codes-simple.png`,
`merchant-simplifie.png`, `mobile-pdg.png`.

**Complément du 29/11 (deuxième passe).** Trois défauts vus sur les captures sont corrigés dans
ce colis : la pastille verte vide en bas du menu marchand (le libellé « Télécharger l'application »
revient, avec l'icône) ; sur l'écran PDG le bouton d'installation redevient **visible en
permanence** (il avait disparu chez les navigateurs sans installation directe) ; les deux boutons
rouges d'une ligne d'équipe sont distingués (seul « Supprimer » reste rouge). Mesure finale des
boutons d'installation, un seul par espace connecté : PDG 1, marchand 1, gestionnaire 1,
équipe 1, fournisseur 1. Détail complet : `RAPPORT-M15-REFONTE.md` §11.6.

**Deuxième complément du 29/11 (ce colis).**

1. **Les fiches longues défilent enfin.** « Modifier un gestionnaire » (et les fiches du
   gestionnaire : bénéficiaire, commande, déclaration d'espèces) ne défilaient pas : la molette
   faisait bouger la page derrière. Le formulaire est maintenant la zone qui défile, le pied
   « Annuler / Enregistrer » reste visible, et la page du dessous ne bouge plus.
2. **Une modification faite sur un compte marchand se répercute vraiment.** Avant, enregistrer une
   correction déconnectait le marchand (session révoquée) : il ne voyait donc jamais la
   modification. Désormais la session est conservée, l'espace marchand se met à jour en direct
   (nom, e-mail, téléphone), et le marchand peut lui-même corriger sa fiche depuis
   **Paramètres → Mon compte → Identité du compte** ; le PDG voit la correction au rechargement.

Détail technique : `RAPPORT-M15-REFONTE.md` §12. Deux tests de non-régression ont été ajoutés.

---

## Ce qui a changé depuis le dernier envoi

| # | Correction | Où |
|---|---|---|
| 1 | **Occupation des tables** : qui, depuis quand, quelles commandes, montant ; libération avec motif ; historique ; une nouvelle occupation n'écrase jamais l'ancienne | `table-occupancy.js`, `table-management-routes.js`, `public/table-manager.js` |
| 2 | **Validation + paiement en une action** : moyen de paiement réellement utilisé, montant réellement reçu, refus si paiement électronique non confirmé, refus du doublon (`409 ALREADY_SETTLED`) | `order-settlement.js`, `merchant-ops-routes.js`, `public/merchant-ops.js` |
| 3 | **QR de table réglable par le PDG**, numéro fourni par le serveur (jamais choisi par le client) | `table-qr-artwork.js`, `public/admin-appearance-custom.js` |
| 4 | **Inscription autonome sans code** : code d'autorisation supprimé (`public/signup-gate.js` n'existe plus), permission de validation désactivée par défaut | `merchant-lifecycle-routes.js`, `public/merchant-signup.js` |
| 5 | **Compteur de commandes** : une seule pastille, jamais en double, posée sur la première entrée visible du menu | `public/workspace-ui.js`, `public/merchant-home.js` |
| 6 | **Prix en rouge italique** réglable par le PDG (10ᵉ couleur) | `interface-custom-appearance.js`, `public/shop.js` |
| 7 | **Boutons « Actualiser »** fonctionnels sur les 4 espaces + « Télécharger l'application » partout | `public/supplier.*`, `public/merchant-control.*`, `public/admin.js`, `public/index.html` |
| 8 | **404 de l'écran PDG** sur `/api/admin/table-qr-artwork` corrigé | `table-qr-artwork.js` |
| 9 | **Schéma d'occupation appliqué au démarrage** (une base neuve n'a plus besoin de commande manuelle) | `store.js`, `schema-mission15-occupation.sql` |
| 10 | **Changement de mot de passe** : la session restait cassée et le compte bloqué 30 min (verrou de session unique) — corrigé | `merchant-routes.js` |
| 11 | **Réinitialisation par lien** : cookie émis sans identifiant de session, donc refusé — corrigé | `merchant-routes.js` |
| 12 | Recette `mission11-historiques-postgres` : le test ne testait rien (cookies de rôle effacés renvoyés) — corrigé | `test/` |

## Résultats de test

| Contrôle | Résultat |
|---|---|
| `npm test` | **191 tests · 189 réussis · 0 échec · 2 ignorés** |
| Recette par rôle (5 espaces, clics réels) | **70/70** |
| Audit de contraste | **29/29** |
| Installation sur **base vide** | schéma complet au 1er démarrage, accueil **200** |
| Parcours nouveau compte : connexion → changement de mot de passe → boutique → équipe | 200 à chaque étape |

## Installation

Voir `INSTALLATION.md`. Base de référence fournie : `base-donnees-m15.sql` (dump complet, 96
tables, commandes en attente, aucun jeu d'essai d'occupation).

```bash
npm install
npm test        # attendu : 189 réussis · 0 échec · 2 ignorés
npm start
```

## Mettre en ligne (Render)

Le dépôt GitHub n'étant pas accessible depuis l'environnement de développement, **rien n'a été
poussé** : le commit est à faire depuis votre machine (commandes ci-dessus), puis Render
(`srv-db5bkhklkfcvc739i4g0`) → **Manual Deploy → Deploy latest commit**.
Aucune variable d'environnement n'a été modifiée.

## Ce qui reste ouvert

- **§6** : classement des commandes par catégorie et compteur par catégorie (le compteur global est
  livré et testé).
- **§14.1–§14.7** : matrice de recette exhaustive, ligne par ligne.
- Revue sur téléphone physique des menus latéraux (les tests sont en émulation 390×844).

Le détail complet, défaut par défaut, est dans `RAPPORT-M15-REFONTE.md`.
