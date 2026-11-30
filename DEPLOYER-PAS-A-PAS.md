# Déployer le colis — pas à pas

**Réponse courte à « ai-je bien déployé ? » : non.** Relevé en direct sur
`https://qr.oymiketech.com` le 30/11/2026 à 16:24 UTC :

```
/api/health  ->  version 0.1.0, aucun champ "phase", schéma niveau 13
/espace/stocks.js  -> 404        /espace/qr.js   -> 404
/qr-code.js        -> 404        /admin/comptes.js -> 404
/sw.js             -> md-v2 (attendu md-v3)
```

Render répond, donc un déploiement a bien eu lieu — **mais il a servi l'ancien code.** Le nouveau
contenu n'est jamais arrivé sur le serveur.

---

## Pourquoi décompresser le zip ne suffit pas

Le colis est un ensemble de fichiers sur **votre ordinateur**. Render n'exécute rien depuis votre
ordinateur : il construit une image à partir de **votre dépôt git**, à chaque redémarrage.

Et le disque de Render est **éphémère**. Si les fichiers ont été copiés par le Shell ou par un
envoi de fichiers, ils ont disparu au redémarrage suivant. C'est la cause la plus fréquente de
« ça a marché, puis plus rien ».

> **Règle unique : ce qui n'est pas dans le dépôt git n'existe pas en production.**

---

## Ce dont vous avez besoin

- le dossier du colis décompressé (celui qui contient `appliquer.sh`, `LIRE-MOI.md`, `fichiers/`) ;
- **le dossier de votre application sur votre ordinateur** — celui qui est relié à Render par git.
  Il contient déjà un sous-dossier `.git`. **C'est ce dossier-là qui compte**, pas le colis ;
- vérification : dans ce dossier, la commande `git status` doit répondre quelque chose
  (et non « not a git repository »).

---

## Étape 1 — Appliquer le colis dans votre dossier d'application

```bash
cd /chemin/vers/le-colis-decompresse
./appliquer.sh /chemin/vers/votre-application
```

Sortie attendue : `55 fichiers en place.` et une ligne `Sauvegarde des fichiers remplacés : …`.

Le script ne touche à rien d'autre, et sauvegarde chaque fichier remplacé. Si Node est trop ancien
ou si le dossier n'est pas une application OYMIKE, il **refuse** et ne modifie rien.

---

## Étape 2 — Vérifier sur votre machine AVANT d'envoyer

```bash
cd /chemin/vers/votre-application
npm ci
npm test
```

Attendu, à la dernière ligne :

```
# tests 264
# pass 264
# fail 0
```

**Si ce n'est pas 264/264, arrêtez-vous ici.** Envoyer un colis qui échoue chez vous ne fera que
déplacer le problème.

---

## Étape 3 — Envoyer par git (c'est l'étape qui a manqué)

```bash
cd /chemin/vers/votre-application

git status                 # voir ce qui a changé
git add -A                 # TOUT prendre, y compris les nouveaux fichiers
git commit -m "Phase 6.5 : stocks, parcours de commande, QR public, comptes, palette"
git push
```

Trois pièges qui expliquent 9 cas sur 10 :

1. **`git add` sans `commit`, ou `commit` sans `push`.** Le fichier est enregistré localement,
   mais Render ne le voit pas. Vérifiez avec `git log -1 --oneline` : le message doit être le vôtre,
   et la date du jour.
2. **Les nouveaux fichiers ne sont pas pris.** `public/espace/qr.js`, `stocks.js`,
   `public/admin/comptes.js`, `public/qr-code.js` sont **nouveaux** : un `git commit` limité aux
   fichiers modifiés les oublie. D'où `git add -A`.
3. **La branche. ** Si Render surveille `main` et que vous poussez sur `master` (ou l'inverse),
   rien ne se passera. Vérifiez le nom de la branche dans Render → Settings → *Branch*,
   puis `git branch --show-current` chez vous : elles doivent être identiques.

Contrôle final, côté distant :

```bash
git log origin/main -1 --oneline      # adapter le nom de branche
```

---

## Étape 4 — Sur Render : reconstruire

Normalement, le `push` déclenche seul le déploiement. Sinon :

**Dashboard → votre service → bouton « Manual Deploy » → « Deploy latest commit ».**

Puis regardez **l'onglet « Events »** : la dernière ligne doit être un `Deploy live` **daté d'après
votre push**, et le commit affiché doit être celui de l'étape 3.

Pendant la construction, surveillez les **Logs**. Vous devez voir passer :

```
[migrations] appliquées : 014_phase65_comptes_charte_qr_stocks.sql, 015_permissions_phase65.sql,
                          016_parcours_commande.sql, 017_fix_mode_service_produit.sql
```

ou, si les migrations étaient déjà passées :

```
[migrations] schéma à jour (17 migrations vérifiées)
```

> **Bonne nouvelle : vous n'avez pas à lancer les migrations à la main.** Le serveur les applique
> **tout seul au démarrage** (`AUTO_MIGRATE` n'est désactivé que si vous le mettez à `false`).
> Si les logs ne montrent ni l'une ni l'autre de ces lignes, le code déployé n'est pas le bon.

Si `npm ci` échoue pendant la construction avec `can only install packages when your package.json and
package-lock.json are in sync` : le `package-lock.json` du colis n'a pas été poussé. Reprenez
l'étape 3 en vérifiant qu'il figure bien dans `git status`.

---

## Étape 5 — Vérifier depuis votre machine

Le colis contient un contrôle automatique :

```bash
cd /chemin/vers/le-colis-decompresse
./outils/verifier-en-ligne.sh https://qr.oymiketech.com
```

Il interroge le site réel et affiche **un verdict unique**. Objectif :

```
phase 6.5 : OUI (version 0.6.5)
schéma : niveau 17
200  /qr-code.js     200  /espace/qr.js     200  /espace/stocks.js     200  /admin/comptes.js
service worker : md-v3
TOUT EST EN LIGNE. La 6.5 est réellement servie.
```

Avec un simple navigateur, l'équivalent tient en une adresse :

```
https://qr.oymiketech.com/api/health
```

La réponse doit contenir `"phase":"6.5"`, `"version":"0.6.5"` et `"dernier":17`.

---

## Étape 6 — Une fois en ligne, sur votre navigateur

Le service worker garde l'ancienne interface tant qu'il n'est pas remplacé. Une seule fois :

- **Ordinateur** : `Ctrl + Maj + R` (ou `Cmd + Maj + R`). Si les nouvelles rubriques n'apparaissent
  toujours pas : F12 → *Application* → *Service workers* → **Unregister**, puis rechargez.
- **Téléphone** : fermer complètement l'onglet et rouvrir l'adresse.

Vous devez alors voir, dans l'espace marchand : **QR public du menu** et **Stocks et ruptures**.
Dans l'administration : **Tous les comptes**, **QR publics**, **Quotas de personnel**.

---

## Ce qui a échoué cette fois, en une ligne

Le colis a été **appliqué** (peut-être), mais **jamais poussé**. Render a redémarré sur le commit
précédent : il a affiché « Live », et l'ancien code a répondu. Rien n'était cassé — le nouveau
contenu n'était simplement pas là.

**Repère pour la prochaine fois :** `git log -1 --oneline` doit afficher votre commit, et
`/api/health` doit afficher `"phase":"6.5"`. Les deux, pas un seul.
