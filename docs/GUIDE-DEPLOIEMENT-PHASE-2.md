# Guide de déploiement — phase 2

Ce guide part d'un **serveur neuf** et va jusqu'à la mise en service de l'espace d'administration
(PDG + gestionnaires). Il a été **exécuté pour de vrai** sur un serveur de recette local : création
de la base, migrations, création du compte principal, démarrage en mode production, connexion.
Les commandes ci-dessous sont donc celles qui ont fonctionné, dans cet ordre.

> Rappel : **le domaine `mikedigital.com` ne doit pas être basculé** avant la validation écrite.
> Ce guide prépare la recette, pas la bascule.

---

## 1. Ce qu'il faut sur le serveur

| Élément | Version utilisée pour les essais | Remarque |
|---|---|---|
| Node.js | 20.20.2 (20 LTS) | `node -v` doit afficher ≥ 20 |
| PostgreSQL | 17.12 | 14+ suffit |
| Utilisateur système | `mikedigital` (sans privilège root) | propriétaire du code et des sauvegardes |
| Accès réseau | HTTPS entrant sur les domaines retenus | certificat Let's Encrypt recommandé |

Le code ne contient **aucun secret**. Tout vient de l'environnement ou d'un fichier `.env`
(non versionné, lu au démarrage par `src/config.js`).

---

## 2. Installation

```bash
# 1. Utilisateur applicatif et arborescence
sudo useradd --system --create-home --home-dir /srv/mikedigital --shell /usr/sbin/nologin mikedigital
sudo mkdir -p /srv/mikedigital && sudo chown mikedigital: /srv/mikedigital

# 2. Dépôt du code (décompresser l'archive de livraison dans /srv/mikedigital)
sudo -u mikedigital tar -xzf OYMIKE-PHASE2-ADMINISTRATION-XXXX.zip -C /srv
#    → /srv/mikedigital/ contient src, public, test, tools, docs, package.json…

# 3. Dépendances de production (bcryptjs, pg uniquement : 1,3 Mo, aucune compilation)
cd /srv/mikedigital
sudo -u mikedigital npm ci --omit=dev
```

## 3. Base de données

```bash
sudo -u postgres psql <<'SQL'
CREATE ROLE mikedigital LOGIN PASSWORD 'mot-de-passe-long-et-unique';
CREATE DATABASE mikedigital_prod OWNER mikedigital;
SQL
```

La base de **tests** est distincte et n'a pas besoin d'exister en production.

## 4. Configuration (`.env`)

```bash
cd /srv/mikedigital
sudo -u mikedigital cp .env.example .env
sudo -u mikedigital nano .env
```

Contenu type :

```ini
NODE_ENV=production
PORT=4000
DATABASE_URL=postgres://mikedigital:mot-de-passe-long-et-unique@127.0.0.1:5432/mikedigital_prod
SESSION_SECRET=<openssl rand -hex 32>
TOKEN_SECRET=<openssl rand -hex 32>          # différent du précédent, obligatoire
PUBLIC_BASE_URL=https://recette.mikedigital.com
SESSION_IDLE_MINUTES=30
SESSION_MAX_HOURS=12
LOGIN_MAX_ATTEMPTS=8
ACCOUNT_LOCK_MINUTES=15
LOG_LEVEL=info
```

Contrôles automatiques au démarrage, en production :

- une variable obligatoire manquante **empêche le démarrage** (`DATABASE_URL`, secrets) ;
- un secret de **moins de 32 caractères** est refusé ;
- deux secrets **identiques** sont refusés.

```bash
sudo chmod 600 /srv/mikedigital/.env && sudo chown mikedigital: /srv/mikedigital/.env
```

## 5. Schéma

```bash
cd /srv/mikedigital
sudo -u mikedigital env $(grep -v '^#' .env | xargs) npm run migrate
# attendu : 7 migration(s) appliquée(s), 0 déjà en place
```

Les migrations sont **idempotentes** (`npm run migrate` ne rejoue jamais une migration déjà
appliquée) et **vérifiées par empreinte** : une migration appliquée ne doit jamais être modifiée,
toute évolution passe par une nouvelle migration (`008`, `009`…).

## 6. Création du compte administrateur général

Le jeu de démonstration (`tools/seed-phase2.js`, `tools/seed-demo.js`) **refuse** de s'exécuter en
production. Le compte principal se crée avec un outil dédié :

```bash
cd /srv/mikedigital
sudo -u mikedigital bash -c 'set -a; . ./.env; set +a; node tools/creer-proprietaire.js \
  --identifiant admin --nom "Awa Traoré" --email contact@mikedigital.com --telephone "+225 ..."'
```

- le mot de passe est **saisi au clavier, masqué** ; il n'est jamais écrit dans un fichier ;
- 12 caractères minimum, majuscule, minuscule et chiffre exigés ;
- le compte est créé **actif**, membre du rôle `platform_admin`, inscrit dans `platform_owners`
  (donc protégé : ni suspension, ni rétrogradation, ni suppression, y compris en SQL direct) ;
- `must_change_password = true` : le vrai mot de passe est choisi à la première connexion ;
- le script **refuse** de s'exécuter s'il existe déjà un administrateur général (il ne modifie
  jamais un compte existant).

Pour une installation automatisée, `ADMIN_PASSWORD=…` remplace la saisie — puis **retirer la
variable** de l'environnement immédiatement après.

## 7. Service supervisé (systemd)

`/etc/systemd/system/mikedigital.service` :

```ini
[Unit]
Description=MikeDigital QR
After=network.target postgresql.service

[Service]
Type=simple
User=mikedigital
WorkingDirectory=/srv/mikedigital
ExecStart=/usr/bin/node /srv/mikedigital/src/server.js
Restart=always
RestartSec=3
EnvironmentFile=/srv/mikedigital/.env
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=/srv/mikedigital/backups

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now mikedigital
sudo systemctl status mikedigital --no-pager
curl -fsS http://127.0.0.1:4000/api/health
# {"data":{"ok":true,"service":"mikedigital-qr","version":"0.1.0","env":"production"}}
```

## 8. Reverse proxy et HTTPS

Exemple Nginx (TLS géré par certbot) :

```nginx
server {
  listen 443 ssl http2;
  server_name recette.mikedigital.com;
  # ssl_certificate ... (certbot)

  client_max_body_size 2m;
  location / {
    proxy_pass http://127.0.0.1:4000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
server { listen 80; server_name recette.mikedigital.com; return 301 https://$host$request_uri; }
```

En production, l'application pose le cookie de session en `Secure` + `SameSite=Strict` et envoie
une politique de sécurité stricte (CSP sans ressource externe). **Rien de tout cela ne fonctionne
correctement sans HTTPS.**

## 9. Vérifications après déploiement

```bash
# 1. Santé et réglages publics
curl -fsS https://recette.mikedigital.com/api/health
curl -fsS https://recette.mikedigital.com/api/public/settings

# 2. Interface d'administration (doit répondre 200)
curl -o /dev/null -w '%{http_code}\n' https://recette.mikedigital.com/admin/

# 3. Parcours réel dans un navigateur
#    - connexion du compte principal → changement de mot de passe imposé
#    - tableau de bord : les chiffres affichés doivent correspondre à la base
#    - création d'un gestionnaire sans permission, puis attribution d'une permission
#    - déconnexion / reconnexion du gestionnaire : seules les rubriques autorisées apparaissent
#    - ouverture d'une URL interdite (#/gestionnaires) : « Accès refusé », aucune donnée chargée
```

Repère utile : un serveur neuf affiche **0 partout** dans les indicateurs — c'est normal et c'est
la preuve qu'aucun chiffre n'est inventé.

## 10. Sauvegardes

```bash
cd /srv/mikedigital
sudo -u mikedigital bash -c 'set -a; . ./.env; set +a; npm run backup'
# backups/mikedigital-<horodatage>.dump + empreinte SHA-256
```

Cron quotidien (03 h 00) et copie hors site :

```cron
0 3 * * * cd /srv/mikedigital && bash -c 'set -a; . ./.env; set +a; npm run backup' >> /var/log/mikedigital-backup.log 2>&1
```

Test de restauration mensuel (procédure du livrable 7) : restaurer sur une base neuve, compter les
lignes des tables principales, comparer.

## 11. Mise à jour d'une version à l'autre

```bash
cd /srv/mikedigital
sudo -u mikedigital npm run backup          # 1. sauvegarde AVANT toute mise à jour
sudo -u mikedigital tar -xzf <nouvelle-archive>.zip -C /srv   # 2. nouveau code
sudo -u mikedigital npm ci --omit=dev                          # 3. dépendances
sudo -u mikedigital env $(grep -v '^#' .env | xargs) npm run migrate   # 4. migrations
sudo systemctl restart mikedigital                             # 5. redémarrage
curl -fsS http://127.0.0.1:4000/api/health                     # 6. contrôle
```

Rollback : redémarrer avec l'archive précédente. **Ne jamais** revenir en arrière sur une migration
appliquée : restaurer la sauvegarde prise à l'étape 1.

## 12. Après la recette

1. Accord écrit sur la recette (`recette.mikedigital.com`).
2. Bascule DNS sur `mikedigital.com` (TTL abaissé à 300 s 24 h avant).
3. Surveillance renforcée 72 h : erreurs 5xx, certificat, espace disque, sauvegardes.
4. L'ancienne application reste **en lecture seule**, conservée 90 jours, jamais supprimée.

## 13. Ce qui n'est pas couvert par cette livraison

- **Aucun déploiement n'a été effectué sur un serveur distant** : le serveur de recette utilisé pour
  les essais était local, et l'agent n'a ni accès à votre hébergement ni connecteur de publication.
- L'envoi d'e-mails (réinitialisation de mot de passe, invitations) n'est pas branché : à raccorder
  à un fournisseur avant d'ouvrir la réinitialisation par e-mail au public.
- Le logo se règle par URL ou chemin local (`/icons/…`), sans téléversement de fichier.
