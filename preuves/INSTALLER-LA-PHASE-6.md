# Installer la phase 6 (espace client) en production

**À lire avant de toucher à `qr.oymiketech.com`.** La phase 6 ajoute une migration (012) : sans elle,
les nouvelles routes publiques répondent 500. L'ordre ci-dessous évite toute coupure.

---

## 0. Ce qu'il faut avoir

- l'accès au dépôt Render du service `qr.oymiketech.com` ;
- l'accès au projet **Neon** (base de production) ;
- le colis `OYMIKE-PHASE6-ESPACE-CLIENT-2026-11-30.zip`.

---

## 1. Sauvegarder la base AVANT toute écriture

Dans **Neon → votre projet → Branches** : créez un *snapshot* de la branche principale (ou notez
l'heure exacte : le *restore* à un instant précis est disponible dans la fenêtre d'historique du
plan).

> Sans cette étape, un problème de migration ne se répare qu'en restaurant une sauvegarde.

---

## 2. Déposer le code

1. Décompressez le colis.
2. Envoyez son contenu dans le dépôt relié à Render (mêmes arborescences qu'avant : `src/`, `public/`,
   `test/`, `docs/`, `package.json`).
3. **Ne supprimez pas** `package-lock.json` : les dépendances n'ont pas changé (`pg`, `bcryptjs`).

Fichiers nouveaux ou modifiés de cette phase (pour vérifier que tout est passé) :

| Fichier | Nature |
|---|---|
| `src/modules/client/service.js` | **nouveau** — parcours public, suivi, annulation, paiement |
| `src/db/migrations/012_espace_client.sql` | **nouveau** — jetons de suivi, demandes d'annulation |
| `public/q.html`, `public/client.js`, `public/client.css` | réécrits — menu, panier, récapitulatif, confirmation |
| `public/suivi.html`, `public/suivi.js` | **nouveaux** — page de suivi |
| `public/menu.js` | **supprimé** (remplacé par `client.js`) |
| `src/routes/operations.routes.js` | modifié — routes publiques |
| `src/routes/orders-staff.routes.js` | modifié — demandes d'annulation |
| `src/modules/qr/service.js` | modifié — couverture et état de l'établissement |
| `src/server.js` | modifié — `/suivi/<jeton>` servi sans chemin technique |
| `test/16-espace-client.test.js` | **nouveau** — 18 tests |

---

## 3. Appliquer la migration

Dans un terminal connecté à la base de **production** (ou via le *Shell* Render) :

```bash
npm run migrate:status   # doit annoncer : 1 à appliquer (012_espace_client.sql)
npm run migrate          # doit annoncer : 1 appliquée(s), 11 déjà en place
```

La migration est **additive** : deux tables (`order_tracking_tokens`, `order_cancel_requests`),
deux colonnes sur `orders` (`client_payment_method`, `client_refusal_code`), un index. Aucune
colonne, aucune table existante n'est supprimée. Les données déjà présentes ne sont pas modifiées.

---

## 4. Redéployer

Render → **Manual Deploy → Deploy latest commit** (la migration doit être passée avant, sinon les
nouvelles routes échouent).

---

## 5. Vérifier en 6 points

| # | Vérification | Attendu |
|---|---|---|
| 1 | `GET https://qr.oymiketech.com/api/health` | `{"ok":true,"env":"PRODUCTION"}` |
| 2 | Connexion `PDG` puis tableau de bord | 8 commerçants, aucune erreur |
| 3 | Ouvrir un QR de table existant | menu avec photos, catégories, prix |
| 4 | Envoyer une commande de test | écran de confirmation `CMD-…`, la commande apparaît dans `/espace/` |
| 5 | Ouvrir `/suivi/<jeton>` du ticket | statut « Reçue », se met à jour tout seul |
| 6 | Ouvrir `/suivi/CMD-00001` | **404** (c'est voulu : le numéro ne donne aucun accès) |

Puis dans Neon : `SELECT count(*) FROM order_tracking_tokens;` doit augmenter après l'essai n° 4.

---

## 6. En cas de problème

| Symptôme | Cause probable | Geste |
|---|---|---|
| `42P01 relation "order_tracking_tokens" does not exist` | migration non passée | relancer `npm run migrate` puis redéployer |
| `/q/<code>` répond 404 | QR inactif ou table désactivée | vérifier la table dans « Mes tables » |
| Photo d'un produit absente | produit sans image | normal : l'emplacement vide est affiché |
| Ancienne page client encore affichée | cache du téléphone | fermer l'onglet et rescanner le QR (la page est servie sans cache) |

**Retour arrière** : redéployer le commit de la phase 5. Les tables ajoutées restent en place sans
gêner l'ancien code (elles ne sont lues que par la phase 6).

---

## 7. Ce que la phase 6 ne fait pas

- aucun paiement électronique (Wave, Jeko, 221 Pay) : ni branché, ni simulé ;
- aucun écran dédié « demandes d'annulation » côté personnel (l'API existe et est testée) ;
- aucun test sur téléphone physique (émulation iPhone 13 / Pixel 7 uniquement).
