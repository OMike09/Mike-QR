# COMPLÉMENT 0.6.6 — les 6 fichiers qui ont manqué

**Situation constatée en production le 1er décembre 2026 à 15:43 UTC** (lecture directe de
`https://qr.oymiketech.com`, pas une supposition) :

- le correctif **fonctionnel est en ligne** : `familles.js`, `admin/apparence.js`, `charte.js`,
  `palette.css` et les 11 pages sont **identiques** à la version 0.6.6 ;
- **cinq fichiers** sont restés à l'ancienne version. Ce sont eux qui portent l'étiquette :
  version, cache, et les nouveaux champs de `/api/health`.

Conséquence visible : `/api/health` affiche encore `0.6.5`, `/sw.js` encore `md-v4`. Le correctif
marche, mais rien ne le prouve — et surtout, le cache peut resservir d'anciens fichiers à un
navigateur déjà venu.

---

## Ce qu'il faut déposer : ces six fichiers, et rien d'autre

| Fichier | À déposer à | Pourquoi |
|---|---|---|
| `package.json` | racine | version `0.6.5` → `0.6.6` |
| `package-lock.json` | racine | la même version, pour que `npm ci` reste cohérent |
| `public/sw.js` | `public/` | cache `md-v4` → `md-v5` |
| `src/routes/public.routes.js` | `src/routes/` | `/api/health` annonce version, correction, cache, migration |
| `src/db/etat-schema.js` | `src/db/` | `versionAttendue` toujours présent, même hors retard |
| `test/19-phase65.test.js` | `test/` | le test qui compare santé et service worker |

**Six remplacements, aucune suppression, aucune nouvelle dépendance, aucune migration.**
C'est le cœur de ce que vous avez peut-être manqué : GitHub *Upload files* remplace les fichiers dont
le nom existe déjà, mais il faut que chacun soit bien dans la sélection.

---

## Comment les déposer

### Le plus sûr : un fichier à la fois, à sa place

GitHub refuse un dépôt qui écrase une arborescence existante en un seul geste quand les chemins
diffèrent. La méthode sans surprise :

1. GitHub → votre dépôt → **Add file** → **Upload files**.
2. Glissez **`package.json`** et **`package-lock.json`** (les deux à la racine du dépôt). Commit.
3. Recommencez pour **`public/sw.js`** : dans le glisser-déposer, déposez le fichier, puis vérifiez
   que GitHub affiche bien `public/sw.js` et non `sw.js` à la racine.
4. Idem pour `src/routes/public.routes.js`, `src/db/etat-schema.js`, `test/19-phase65.test.js`.

> **Le contrôle qui évite tout** : après le commit, ouvrez chaque fichier **depuis GitHub** et
> regardez son chemin dans l'URL. Elle doit contenir `/blob/main/public/sw.js`, etc. Si elle contient
> `/blob/main/sw.js`, le fichier est au mauvais endroit — supprimez-le et recommencez.

### Plus rapide, si vous êtes à l'aise

Le contenu de `A-DEPOSER-SUR-GITHUB/` (dossier complet, 197 fichiers) fonctionne aussi, à condition
de tout sélectionner. C'est ce qui a été fait — et cinq fichiers sur les 197 ne sont pas passés.
La méthode « six fichiers, un par un » est donc préférable ici.

---

## Après le dépôt : la vérification, en deux adresses

Attendez que Render affiche **Live** (onglet *Events*), puis :

| Adresse | Attendu | Si ce n'est pas ça |
|---|---|---|
| `/api/health` | `"version": "0.6.6"`, `"correction": "2026-12-01"`, `"cacheStatique": "md-v5"` | `package.json` ou `src/routes/public.routes.js` n'est pas passé |
| `/sw.js` | `const VERSION = 'md-v5'` | `public/sw.js` n'est pas passé |

Ces deux valeurs doivent être **identiques**. C'était tout l'objet de ce colis.

---

## Un piège à connaître, sans action de votre part

Un navigateur qui a déjà chargé l'ancien `md-v3` peut garder son propre `sw.js` en mémoire et ne
détecter le nouveau qu'à la visite suivante. Donc :

- si `/sw.js` (lu avec `curl`, ou en navigation privée) affiche `md-v5` mais votre navigateur habituel
  semble inchangé, **ce n'est pas le déploiement** : faites `Ctrl + Maj + R`, ou fermez tous les
  onglets du site et revenez.
- le contrôle qui ne trompe pas : navigation privée, ou l'adresse `/api/health` qui, elle, n'est
  jamais mise en cache.

---

## Ce qui est vérifié de mon côté, et ce qui ne l'est pas

**Vérifié sur cette machine, après ces six changements** : 301/301 tests, 12/12 menus, 9/9 apparence,
5/5 interfaces, 12/12 pointeur de déploiement, `appliquer.sh` installation + restauration.

**Vérifié sur la production, à l'instant** : le correctif fonctionnel est bien en ligne — les fichiers
`familles.js`, `admin/apparence.js`, `charte.js`, `palette.css`, et les pages `admin/`, `espace/`,
`equipe/`, `inscription/`, `/` sont **bit pour bit identiques** à ceux de 0.6.6, et
`/api/admin/inscriptions` répond (donc la migration 019 est passée).

**Non vérifié, et je ne le prétends pas** : que ces six fichiers soient bien arrivés après votre
prochain dépôt. Seul `/api/health` le dira, en une ligne.
