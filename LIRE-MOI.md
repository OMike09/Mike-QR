# LIRE-MOI — Colis de la phase 6.5

**OYMIKE / MikeDigital — 30 novembre 2026**
Stocks · mode de service et parcours de commande · parcours serveur · QR public marchand · comptes et quotas · palette du PDG.

Ce colis contient **ce qui change**, pas toute l'application. Il s'installe par-dessus une phase 6 en place.

---

## 1. Ce que contient le colis

```
OYMIKE-PHASE65-<date>/
├── OUVRIR-DABORD.html          ← page d'accueil, à double-cliquer
├── LIRE-MOI.md                 ← ce document
├── RAPPORT-PHASE-6.5.md        ← rapport complet : tests, recette, défauts, sécurité
├── VERIFIER-LE-DEPLOIEMENT.md  ← « je ne vois pas de changement » : le diagnostic
├── DEPLOYER-PAS-A-PAS.md       ← de la décompression à la mise en ligne, étape par étape
├── outils/verifier-en-ligne.sh ← contrôle automatique du site en production
├── appliquer.sh                ← installation / contrôle / restauration
├── fichiers/                   ← les 55 fichiers à jour (arborescence identique à l'app)
└── preuves/
    ├── execution.txt                    npm test, versions, migrations
    ├── suite-complete-263-tests.txt     sortie intégrale de la suite
    ├── recette-navigateur.txt           étapes et résultats de la recette
    ├── migrations-appliquees.txt        état réel du schéma
    └── captures/                        10 captures d'écran
```

---

## 2. Installation — trois commandes

```bash
./appliquer.sh /chemin/vers/l-installation
cd /chemin/vers/l-installation
npm ci && npm run migrate && npm test
```

Le script :

- **refuse** de travailler si le dossier n'est pas une installation OYMIKE ;
- **refuse** si Node.js est antérieur à 20 ;
- **sauvegarde** chaque fichier remplacé dans `backups/avant-phase65-<horodatage>/` ;
- **ne supprime rien** et n'exécute aucune commande destructive.

Avant d'installer, on peut regarder sans rien écrire :

```bash
./appliquer.sh --verifier /chemin/vers/l-installation
```

Pour revenir en arrière (les fichiers seulement) :

```bash
./appliquer.sh --restaurer /chemin/vers/l-installation
```

---

## 3. Ce qui est attendu à la fin

```
# tests 264
# pass 264
# fail 0
```

**Ne déployez pas avant d'avoir vu ce 264/264.** Si un test échoue, le colis n'est pas en cause
avant vérification : la sortie indique le fichier et la ligne.

---

## 4. Base de données — migrations 014 à 017

Elles sont **nouvelles** et doivent être appliquées : `npm run migrate`.

| Migration | Contenu | Risque |
|---|---|---|
| 014 | `service_mode`, `venues.stock_display`, quotas, `qr_codes.revoked_at/expires_at/created_by`, `password_resets`, `users.last_admin_change_at/by` | Ajouts de colonnes, valeurs par défaut : aucune ligne existante modifiée |
| 015 | 8 permissions 6.5 | Insertions `ON CONFLICT DO NOTHING` |
| 016 | `orders.service_mode`, vue `v_stock_par_produit` | Ajout de colonne, création de vue |
| 017 | défaut `''` sur le mode de service des produits | Corrige une contrainte trop stricte |

Aucune migration ne supprime de table, de colonne ni de ligne. `npm run migrate` est idempotent :
le relancer ne fait rien.

**Avant toute migration en production :** `pg_dump` de la base. Une sauvegarde existe déjà dans le
colis de la phase 6 ; elle ne couvre pas les données créées depuis.

---

## 5. Points d'attention pour une relecture technique

Ces choix sont assumés et documentés ; ils méritent un regard extérieur.

**a. Sept couleurs, une seule décision.** La palette du PDG compte sept teintes
(`background`, `surface`, `accent`, `price`, `text`, `heading`, `notification`). Quatre d'entre elles
existaient en base depuis la migration 014 sans être déclarées côté service : invisibles, non
validées. Elles sont désormais validées et vérifiées en contraste **avant écriture**. Le marchand
reçoit `403 ADMIN_ONLY_COLORS` s'il tente quoi que ce soit.

**b. Refus des écritures intersites.** Ajouté dans `src/server.js` : toute écriture dont l'origine ne
correspond pas à l'hôte, ou dont `Sec-Fetch-Site` vaut `cross-site`, reçoit `403 CROSS_SITE_REQUEST`.
Le cookie était déjà `SameSite=Strict`, mais rien côté serveur ne le vérifiait : une requête forgée
créait réellement un QR (mesuré, avant/après dans `preuves/recette-navigateur.txt`).
Les clients sans en-tête d'origine (outils, tests, applications mobiles) passent : la session reste
exigée par la route.

**c. Stock jamais négatif, jamais par la fiche produit.** La quantité ne peut pas être modifiée par
`PATCH /api/merchant/products` : renvoie `400 STOCK_VIA_STOCK_MODULE`. Tout passe par un mouvement
tracé (auteur, motif, sens), avec restitution unique à l'annulation.

**d. Mode de service hérité.** Un produit sans mode explicite hérite de sa catégorie
(`service_mode_effectif`), et le mode est figé sur la commande au moment de sa création
(`orders.service_mode`). Une commande mixte suit le parcours de préparation.

**e. Encodeur QR maison.** `public/qr-code.js` implémente les versions 1 à 10, correction M, sans
dépendance. La conformité n'est pas déclarée : elle est **prouvée par décodage** avec `jsqr`
(`test/20-qr-code.test.js`). Les pièges rencontrés (BCH d'information de version obligatoire dès v7)
sont documentés dans le code.

**f. Aperçu des couleurs.** L'aperçu de l'administration recalcule la palette avec les mêmes règles
que `public/charte.js`. Si ces règles changent, **les deux endroits doivent changer ensemble** :
c'est le point le plus fragile de l'interface.

---

## 6. Défauts trouvés par la recette navigateur

Cinq, tous corrigés et revérifiés. Détail complet dans le rapport, section 3. Le plus notable :

> Les rubriques « QR public » et « Stocks » n'apparaissaient pas dans le menu de l'espace marchand.
> Les fichiers étaient chargés, les vues écrites et testées côté API — mais jamais déclarées dans le
> menu. **Fonctionnalités livrées et inaccessibles.** Aucun test d'API ne pouvait le voir.

C'est la raison pour laquelle la recette à l'écran n'est pas facultative.

---

## 7. Ce qui reste à faire, et qui n'est pas dans ce colis

1. **La panne `42P01` est toujours active en production.** `/api/health` ne remonte pas l'état du
   schéma et le correctif `DATABASE_NOT_MIGRATED` n'est pas déployé sur Render. Le code est prêt et
   testé (`test/18`). Il faut déployer ce colis, puis appliquer les migrations 014 à 017.
2. **Aucune phase 7 n'est entamée.** Le cahier des charges le prévoyait après validation de la 6.5.

---

## 8. Comptes de recette (base de démonstration)

| Compte | Identifiant | Mot de passe | Rôle |
|---|---|---|---|
| PDG | `pdg` | `RecetteP6!2026x` | administrateur général |
| Marchand | `maquis.baobab` | `Demo-Marche-2026!` | Maquis Le Baobab |
| Marchand | `resto.palmier` | `Demo-Marche-2026!` | Restaurant Le Palmier |

Le compte PDG a changé de mot de passe pendant la recette (le changement était imposé à la première
connexion). Ces comptes n'existent que sur la base de démonstration : **aucun mot de passe réel ne
figure dans ce colis.**

---

## 9. Empreintes

Les sommes de contrôle des fichiers du colis sont dans `EMPREINTES-SHA256.txt`. Pour vérifier
l'intégrité après transfert :

```bash
cd OYMIKE-PHASE65-<date>
sha256sum -c EMPREINTES-SHA256.txt
```
