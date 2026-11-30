# Diagnostic et correction — « un client scanne, mais la commande ne passe pas »

**Date :** 30 novembre 2026 · **Objet :** commande client impossible sur `qr.oymiketech.com`

---

## 1. Le symptôme, reproduit sur le vrai site

J'ai pris un QR **réel de production** (`9b4ap42nns`, Maquis Le Baobab) et déroulé le parcours
complet dans un navigateur : scan → menu → panier → récapitulatif → « Envoyer ».

| Étape | Résultat |
|---|---|
| Scan du QR, menu affiché | ✅ 10 produits, table reconnue |
| Panier, récapitulatif | ✅ fonctionnent |
| **Envoi de la commande** | ❌ **erreur 500**, message affiché « Une erreur interne est survenue » |

Le corps de la réponse donnait la vraie cause : **`42P01` — `relation "order_tracking_tokens"
does not exist`**.

## 2. La cause exacte

Le code déployé est celui de la **phase 6**, qui a besoin de la migration **012** (jetons de suivi,
demandes d'annulation). **Cette migration n'a jamais été appliquée sur la base de production.** Le
serveur écrit donc dans une table qui n'existe pas, à la toute dernière étape de la commande — celle
où le client appuie sur « Envoyer ».

Reproduit à l'identique en local sur une base migrée seulement jusqu'à la 011 :

```
[erreur] POST /api/public/qr/.../orders ERROR 42P01
         relation "order_tracking_tokens" does not exist
```

**Aggravant : `/api/health` répondait `{"ok":true}`.** La supervision — et moi-même, dans mes
précédents rapports — voyait un service en bonne santé alors que **chaque commande échouait**.

## 3. Pourquoi personne ne l'a vu plus tôt

- Les recettes ont toutes été jouées sur une base **fraîchement migrée** : le défaut de déploiement
  ne pouvait pas s'y manifester.
- Le seul contrôle qui simulait un déploiement réel (le rapport de production du 29/11) constatait
  déjà `42P01`, mais sur `users` ; il a été traité comme un problème de `DATABASE_URL`, sans
  rejouer une commande après correction.
- `/api/health` ne vérifiait que la disponibilité du processus, jamais l'état du schéma.

## 4. Ce que j'ai corrigé

### 4.1 La cause : le serveur applique ses migrations au démarrage

`src/server.js` exécute désormais `migrate()` **avant d'écouter**. Le moteur est idempotent et
protégé par un verrou consultatif : deux instances qui démarrent ensemble ne se marchent pas
dessus. Si une migration échoue, **le serveur refuse de démarrer** — mieux vaut une alerte qu'un
site qui répond « erreur interne » à chaque commande.

`AUTO_MIGRATE=false` rend la main à une migration manuelle, pour un déploiement qui gère lui-même
`npm run migrate`.

**Vérifié :** base volontairement laissée en 011, démarrage du vrai serveur :

```
[migrations] appliquées : 012_espace_client.sql, 013_activation_marchands_et_couleurs.sql
MikeDigital QR écoute sur http://0.0.0.0:4102
```

… puis une commande client aboutit : **CMD-00001**.

### 4.2 La surveillance dit désormais la vérité

`/api/health` renvoie **503** avec les migrations manquantes :

```json
{ "data": { "ok": false, "schema": {
    "ok": false, "migration": "en retard", "dernier": 11, "versionAttendue": 13,
    "manquantes": ["012_espace_client.sql", "013_activation_marchands_et_couleurs.sql"],
    "message": "Schéma en retard : 2 migration(s) non appliquée(s) — exécutez `npm run migrate`." } } }
```

### 4.3 Le client ne lit plus jamais « erreur interne »

- Une table manquante (`42P01`) devient **503 `DATABASE_NOT_MIGRATED`**, avec un message rédigé pour
  la personne qui commande : « *Le service des commandes n'est pas encore ouvert sur ce site. Votre
  commande n'a PAS été enregistrée : commandez directement auprès du personnel.* »
- Les codes techniques (SQLSTATE, `INTERNAL`) ne sont plus affichés comme message d'erreur.
- Nouveau mécanisme `expose` : une panne **expliquée** transmet son message même en 5xx, une panne
  inconnue reste générique.

### 4.4 Les impasses d'interface supprimées

| Situation | Avant | Après |
|---|---|---|
| Commandes en ligne fermées | bouton **grisé, sans explication** | « Commandes fermées » + consigne d'adresser au personnel |
| Établissement suspendu | page « Menu indisponible » | message explicite, action claire |
| Table désactivée | refus brut | « demandez le personnel ou scannez une autre table » |
| Carte vide | « Aucun produit disponible » | idem, plus de blocage silencieux |

### 4.5 Un cache qui pouvait mentir

Mon premier jet mettait en cache l'état du schéma **globalement** : deux bases ou deux instances
cohabitantes se renvoyaient l'état l'une de l'autre. Constaté en test, cache supprimé — la
vérification coûte une lecture de `schema_migrations` sur une route de supervision.

## 5. Preuves

| Vérification | Résultat |
|---|---|
| Suite automatisée (`npm test`, 18 fichiers) | **220 / 220**, dont 4 nouveaux tests |
| `test/18-sante-et-base-en-retard.test.js` | base en 011 → health **503**, commande **503** avec consigne ; base à jour → health **200**, commande **201** |
| Recette navigateur du parcours marchand | **43 / 43** |
| Recette navigateur phase 6 (achat complet) | **43 / 43** |
| Parcours réel, base de recette | scan → **CMD-00019** confirmé |

## 6. Ce qu'il reste à faire — et qui ne dépend pas du code

Le correctif garantit qu'à la prochaine mise en ligne, la base sera alignée automatiquement. Mais
**tant que la production n'est pas redéployée, elle reste cassée** : la version en ligne n'a pas
`AUTO_MIGRATE`.

Deux gestes, dans cet ordre :

1. **Déployer ce code** sur Render (service *Mikes-QR*).
2. Au démarrage, lire les journaux : `[migrations] appliquées : 012_…, 013_…` doit apparaître.

Puis vérifier, depuis n'importe quel téléphone :

```bash
curl -s https://qr.oymiketech.com/api/health
# attendu : {"ok":true, ..., "schema":{"ok":true,"migration":"à jour","dernier":13}}
```

Si `schema.ok` reste `false`, la migration n'a pas pu s'exécuter : le message indique laquelle
manque, et le serveur aura refusé de démarrer plutôt que de laisser passer des commandes fantômes.

**Point d'attention :** la migration 013 crée le parcours d'activation des marchands. Après
déploiement, les marchands existants devront activer leur espace par QR — c'est le comportement
voulu de la correction architecturale, mais il doit être annoncé aux établissements avant la mise
en ligne, pour ne pas les surprendre un soir de service.

## 7. Limites honnêtes

- **Je n'ai pas accès au serveur Render** : je ne peux pas déployer. Le diagnostic est établi sur le
  comportement de production (500 + `42P01`) et reproduit à l'identique en local.
- La commande de test envoyée en production (avant correction) a échoué : **aucune commande
  fantôme** n'a été créée en base, la transaction a été annulée avec l'erreur.
- Je n'ai pas pu lire la base Neon : mot de passe régénéré. Le diagnostic ne repose donc pas sur une
  inspection directe, mais sur la réponse du serveur et sur la reproduction.
- **Aucun téléphone physique** n'a été utilisé : navigateur de bureau et émulation Pixel 7.
