# Guide de déploiement — phase 3 (espace marchand)

Ce guide **complète** `GUIDE-DEPLOIEMENT-PHASE-2.md` : il ne le remplace pas. Il ne reprend que ce
qui change avec l'espace marchand (deux migrations, deux adresses publiques, un jeu de démonstration,
une recette navigateur).

> Rappel : **le domaine `mikedigital.com` ne doit pas être basculé** avant validation écrite.

---

## 1. Ce qui s'ajoute au serveur

| Élément | Valeur utilisée en recette | Remarque |
|---|---|---|
| Migrations | **9** (au lieu de 7) | `008_espace_marchand.sql`, `009_categories_images.sql` |
| Tables | `media` (images en base) | + colonnes `theme`, `logo_url`, `cover_url`, `status_reason` sur `venues`, `image_url` sur `categories` |
| Adresses publiques | `/inscription/`, `/espace/`, `/reinitialiser/` | plus `/espace` et `/inscription` qui redirigent (301) vers la version avec `/` |
| Corps de requête | **4 Mo** (au lieu de 1 Mo) | une image compressée par le navigateur pèse 100–400 Ko |
| Taille d'image | 2 Mo après compression côté navigateur | PNG, JPEG, WebP ; signature binaire vérifiée |

Aucun nouveau paquet n'est nécessaire : toujours `pg` et `bcryptjs` uniquement.

## 2. Mise à jour d'une installation existante (phase 2 → phase 3)

```bash
cd /srv/mikedigital

# 1. Sauvegarde AVANT toute migration (les migrations 008/009 modifient des tables existantes)
sudo -u mikedigital bash -c 'set -a; . ./.env; set +a; npm run backup'

# 2. Nouveau code
sudo -u mikedigital tar -xzf OYMIKE-PHASE3-ESPACE-MARCHAND-XXXX.zip -C /srv

# 3. Dépendances (inchangées, mais on vérifie)
sudo -u mikedigital npm ci --omit=dev

# 4. Migrations : attendu « 2 migration(s) appliquée(s), 7 déjà en place »
sudo -u mikedigital bash -c 'set -a; . ./.env; set +a; npm run migrate'

# 5. Redémarrage et contrôle
sudo systemctl restart mikedigital
curl -fsS http://127.0.0.1:4000/api/health
curl -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4000/espace/
curl -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4000/inscription/
curl -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4000/reinitialiser/
# attendu : 200 200 200
```

Réversibilité : les deux migrations ne suppriment rien. Un retour à l'archive précédente reste
possible, **mais** les images enregistrées en phase 3 et les thèmes choisis ne seraient plus affichés
par l'ancien code (les données restent en base).

## 3. Vérifications après déploiement (recette rapide, 10 minutes)

```bash
# a. Pages publiques
for c in /espace/ /inscription/ /reinitialiser/ /admin/; do
  printf '%s → ' "$c"; curl -o /dev/null -s -w '%{http_code}\n' "https://recette.mikedigital.com$c"
done

# b. Inscription réelle depuis un téléphone ou un navigateur
#    1) /inscription/ → remplir, envoyer → écran « en attente de validation »
#    2) tentative de connexion immédiate → message « en attente » (aucune rubrique accessible)
#    3) /admin/ → Commerçants → filtre « En attente » → Valider l'inscription
#    4) connexion marchand → arrivée dans /espace/ → tableau de bord à 0
#    5) créer une catégorie, un produit avec photo, changer le thème, recharger la page

# c. Image réellement stockée en base
sudo -u postgres psql mikedigital_prod -c "SELECT count(*), sum(bytes) FROM media;"
```

Repères attendus sur un établissement neuf : tableau de bord **à 0**, liste de produits vide avec
un message d'invitation, aucune erreur JavaScript (console du navigateur).

## 4. Point de vigilance : persistance des images

Les images sont dans PostgreSQL. Une sauvegarde `npm run backup` (pg_dump) **contient donc les
photos**. En revanche, la taille de la base augmente avec les images :

| Volume | Ordre de grandeur |
|---|---|
| 50 établissements × 20 produits × 1 photo (≈ 200 Ko) | ≈ 200 Mo |
| 500 établissements dans les mêmes conditions | ≈ 2 Go |

Prévoir la surveillance de l'espace disque et, si le volume devient important, une bascule vers un
stockage d'objets — la référence `/api/media/<id>` resterait la même, seule l'implémentation du
service changerait.

## 5. Configuration nécessaire en production

Rien de nouveau par rapport à la phase 2, **sauf** :

- `PUBLIC_BASE_URL` doit être l'adresse réelle : elle sert à construire les liens (dont celui de
  réinitialisation) ;
- la réinitialisation par e-mail **n'envoie aucun message** : en production, le lien n'est pas
  affiché à l'écran (volontairement). Pour l'ouvrir au public, brancher un fournisseur d'e-mail
  sur `requestPasswordReset` ; le jeton, lui, est déjà à usage unique et limité à 30 minutes.

## 6. Recette navigateur sur un serveur distant

Le script de recette utilise l'adresse locale. Pour le rejouer ailleurs :

```bash
BASE=https://recette.mikedigital.com node tools/recette-phase3.js
```

Il nécessite : le jeu de démonstration (`node tools/seed-phase3.js`, **jamais en production**), un
compte administrateur actif et Chromium. Il écrit ses captures dans `docs/preuves-phase-3/` et
n'échoue que sur une vraie régression.

## 7. Ce qui n'est pas couvert par cette livraison

- **Aucun déploiement distant n'a été effectué.** Les essais ont eu lieu sur un serveur local.
- L'envoi d'e-mails n'est pas branché (voir § 5).
- Les rubriques **Tables**, **Commandes** et **Mon équipe** annoncent leur arrivée en phase 4 et ne
  font rien d'autre : elles ne doivent pas être présentées comme opérationnelles.
- Un produit archivé n'est pas restaurable depuis l'interface (les données restent en base).
