# « J'ai envoyé le colis mais je ne vois pas de changement »

Cette note répond à ce constat précis. Elle ne demande aucune connaissance technique :
chaque étape se fait dans un navigateur ou en tapant une adresse.

---

## Avant tout : « envoyé » n'est pas « déployé »

Il y a trois étapes distinctes, et un blocage à chacune suffit pour ne rien voir :

1. **le colis est appliqué** dans le dossier de travail (`./appliquer.sh`) ;
2. **les fichiers sont envoyés** au dépôt (git) ou sur Render ;
3. **Render redéploie et redémarre** le service, et **les migrations 014→017 sont appliquées**.

Un déploiement « réussi » peut très bien avoir servi **l'ancienne version** : Render reconstruit à
partir du dépôt, pas du dossier local. Si `git push` n'a pas eu lieu, ou si le push a échoué
silencieusement, Render redéploie l'ancien code et affiche « Live ». Rien ne change, et c'est normal.

---

## Étape 1 — Demander au serveur quelle version il exécute

Ouvrez dans un navigateur, en remplaçant l'adresse par la vôtre :

```
https://VOTRE-APPLICATION.onrender.com/api/health
```

**Réponse attendue si la 6.5 est bien en ligne :**

```json
{
  "data": {
    "ok": true,
    "version": "0.6.5",
    "phase": "6.5",
    "schema": { "ok": true, "migration": "à jour", "dernier": 17 },
    "revision": "a1b2c3d4e5f6",
    "demarreLe": "2026-11-30T15:42:04.072Z"
  }
}
```

**Comment lire la réponse :**

| Ce que vous voyez | Ce que cela veut dire | Que faire |
|---|---|---|
| `"phase": "6.5"` | La 6.5 est **réellement** en ligne | Passez à l'étape 3 (cache du navigateur) |
| Pas de champ `phase`, `"version": "0.1.0"` | L'**ancienne** version répond encore | Le déploiement n'a pas pris → étape 2 |
| `"migration": "en retard"` ou erreur `42P01` | Le code est là, **la base ne l'est pas** | `npm run migrate` sur la base de production |
| `ok: false`, statut 503 | La base est en retard ou injoignable | Idem : migrations à appliquer |
| Erreur 404 sur `/api/health` | Ce n'est pas la bonne adresse (souvent `/admin` au lieu de `/`) | Vérifiez l'URL |

**Notez `demarreLe` et `revision`.** `demarreLe` change à chaque redémarrage : c'est la preuve
qu'un déploiement a eu lieu. `revision` est le commit déployé (Render le fournit automatiquement).

> Ces trois champs ont été ajoutés **parce que** ce constat s'est produit : avant, `/api/health`
> répondait `version 0.1.0` depuis la phase 1. Un déploiement réussi et un déploiement resté en
> arrière étaient indiscernables.

---

## Étape 2 — Le code est-il vraiment parti ?

Sur Render : **Dashboard → votre service → onglet « Events »**.
La dernière ligne doit être un `Deploy live` **postérieur** à votre envoi. Si la date est ancienne,
le code n'est pas parti.

Trois causes fréquentes :

- **`git push` non fait, ou refusé** (authentification, branche différente de celle surveillée) ;
- **Render surveille une autre branche** que celle où vous avez poussé ;
- **le dépôt contient un `package-lock.json` désynchronisé** : `npm ci` échoue, Render garde la
  version précédente en ligne. Le colis contient désormais un verrou à jour — vérifiez que le fichier
  a bien été poussé, c'est le plus souvent celui qu'on oublie.

Après correction : **Manual Deploy → Deploy latest commit**, puis attendez la fin (2 à 5 minutes).

---

## Étape 3 — Le cache du navigateur et le service worker

L'application installe un **service worker** : il conserve les fichiers pour un réseau instable.
Conséquence directe : un navigateur déjà venu peut continuer à afficher **l'ancienne interface**,
même si le serveur est à jour. C'est la cause la plus fréquente de « je ne vois pas de changement »
alors que `/api/health` dit `6.5`.

Le colis corrige aussi ce point : la version du cache passe de `md-v2` à `md-v3`, et les fichiers
de la 6.5 (`qr.js`, `stocks.js`, `qr-code.js`) entrent dans le précache. Sans ce changement, un
espace marchand déjà visité pouvait rester **sans les rubriques QR public et Stocks**.

**À faire une fois, après le déploiement :**

- **Ordinateur** : `Ctrl + Maj + R` (Windows/Linux) ou `Cmd + Maj + R` (Mac).
  Si cela ne suffit pas : ouvrir les outils de développement (F12) → onglet *Application* →
  *Service workers* → **Unregister**, puis recharger.
- **Téléphone** : fermer complètement l'onglet (pas seulement revenir à l'accueil), puis rouvrir
  l'adresse. Sur iPhone : Réglages → Safari → Effacer historique et données de site.
- **Vérification directe** : ouvrir `/sw.js` dans le navigateur et chercher `md-v3`. Si vous lisez
  `md-v2`, c'est l'ancien service worker qui répond encore.

---

## Étape 4 — Reconnaître la 6.5 à l'écran

Une fois connecté comme marchand (`maquis.baobab` sur la base de démonstration), le menu latéral
doit contenir **deux nouvelles rubriques** :

- **QR public du menu** — page avec le QR imprimable, boutons Imprimer / Télécharger / Révoquer ;
- **Stocks et ruptures** — tableau des produits suivis, bascule « Disponible / Indisponible » ou
  « Quantité exacte ».

Côté PDG (`/admin/`), trois entrées apparaissent : **Tous les comptes**, **QR publics**,
**Quotas de personnel**, et le panneau *Paramètres → Apparence* montre l'aperçu sur cinq écrans.

**Si les rubriques manquent alors que `/api/health` dit `6.5`** : c'est le cache du navigateur,
100 % du temps. Étape 3.

---

## Étape 5 — Les migrations sont-elles passées ?

Sur Render, ouvrez la **console Shell** du service, puis :

```bash
npm run migrate:status
```

Attendu : `Migrations : 0 appliquée(s), 17 déjà en place (17 au total).`

S'il en manque : `npm run migrate`. C'est idempotent, aucune donnée n'est supprimée.
**Faites un `pg_dump` avant** si la base contient de vraies données.

Sans cela, les écrans s'affichent mais les actions échouent en 503 `DATABASE_NOT_MIGRATED` :
c'est exactement le comportement voulu — mieux vaut un refus explicite qu'une erreur interne.

---

## Récapitulatif en une phrase

> Ouvrez `/api/health`. S'il ne dit pas `"phase": "6.5"`, le code n'est pas en ligne — le problème
> est dans l'envoi, pas dans le colis. S'il le dit et que vous ne voyez rien, videz le service
> worker : c'est le cache.

---

## Si l'étape 1 montre `6.5` mais qu'une action échoue

Relevez les deux éléments suivants et transmettez-les :

1. l'**identifiant de requête** affiché dans le message d'erreur (`requestId`, une suite de
   16 caractères) ;
2. le **code** de l'erreur (`DATABASE_NOT_MIGRATED`, `CROSS_SITE_REQUEST`, `ADMIN_ONLY_COLORS`,
   `STOCK_VIA_STOCK_MODULE`, `PASSWORD_CHANGE_REQUIRED`…).

Chaque code a une cause unique et une correction connue. Sans ces deux éléments, on ne peut que
deviner — et deviner est précisément ce que ce projet s'interdit.
