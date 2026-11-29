# Livrable 7 — Rapport de sauvegarde

## 1. Sauvegarde de l'ancienne application (faite)

| Fichier | Format | Taille | SHA-256 |
|---|---|---|---|
| `audit/legacy-oymike_m15-2026-11-29.dump` | `pg_dump --format=custom` | 716 Ko (730 140 o) | `9f7477069a444a7b18a8420a58c2fdedfa882de20b4c77d13b4fd343c6eaf410` |
| `audit/legacy-donnees-2026-11-29.sql` | `pg_dump --data-only --inserts` | 440 Ko | `bc7305be3f09f8d7b4c68a5cc5e1a676beab11ca4279db47e28d1a16efd027b8` |
| `audit/SAUVEGARDE-SHA256.txt` | empreintes | — | — |

- Base sauvegardée : **`oymike_m15`** (96 tables, 1 240 lignes) — PostgreSQL 17.12.
- Deux formats complémentaires : l'archive custom permet une restauration sélective et vérifiable (`pg_restore --list`) ; le fichier `.sql` reste lisible sans outil.
- **Aucune écriture** n'a été faite sur l'ancienne base pendant l'audit : uniquement `SELECT`, `pg_dump`, `information_schema`.
- Sauvegardes antérieures conservées : `/home/user/sauvegardes/base-m15-2026-11-28-COLIS.sql`, `base-m15-2026-11-29-DEFILEMENT.sql`, `sauvegarde-avant-refonte-2026-11-27-2102.tar.gz`.

## 2. Sauvegarde de la nouvelle application (outillée et testée)

Commande : `npm run backup` → `tools/backup.js`

| Élément | Détail |
|---|---|
| Format | `pg_dump --format=custom --no-owner --no-privileges` |
| Écriture atomique | dump vers `*.partiel` puis `rename` : un fichier partiel ne peut jamais passer pour une sauvegarde valide |
| Contrôle de vraisemblance | refus si le fichier fait moins de 1 Ko (URL de base erronée) |
| Empreinte | SHA-256 calculée après écriture, consignée dans `backups/MANIFESTE.jsonl` |
| Traçabilité | horodatage, taille, empreinte, base (mot de passe masqué), version de Node |
| Rétention | 14 dumps par défaut ; les purges sont **journalisées** ; le dernier dump n'est jamais supprimé |

## 3. Preuves de restauration (tests exécutés)

| Test | Ce qui est vérifié | Résultat |
|---|---|---|
| `07.1` | Le dump existe, dépasse 10 Ko, et son empreinte recalculée est identique à celle du manifeste ; le mot de passe est masqué dans le manifeste | ✔ |
| `07.2` | `pg_restore --list` lit l'archive et y trouve les données de `users` et `audit_log` | ✔ |
| `07.3` | **Restauration réelle** dans une base jetable `mikedigital_restauration_test` : la ligne témoin est identique, 28 tables restaurées, puis base supprimée | ✔ |
| `07.4` | La rétention ne supprime jamais le dump courant | ✔ |

## 4. Ce qui n'est PAS sauvegardé (et pourquoi)

| Élément | Raison | Mitigation |
|---|---|---|
| `node_modules/` | reconstructible par `npm ci` | `package-lock.json` versionné |
| Fichiers `.env` | contiennent des secrets | fournis séparément, jamais dans une archive partagée |
| Journaux applicatifs | volumineux, sans valeur de reprise | rotation + conservation 30 jours côté hébergeur |
| Contenu des caches PWA | côté navigateur, sans valeur métier | reconstruit automatiquement |

## 5. Procédure de restauration (documentée pour l'exploitation)

```bash
# 1. Vérifier l'empreinte avant toute restauration
sha256sum backups/mikedigital-<horodatage>.dump   # doit correspondre à MANIFESTE.jsonl

# 2. Restaurer dans une base NEUVE (jamais par-dessus la base en service)
createdb mikedigital_restauration
pg_restore --no-owner --no-privileges -d mikedigital_restauration backups/mikedigital-<horodatage>.dump

# 3. Contrôles
psql -d mikedigital_restauration -c "SELECT count(*) FROM users;" 
psql -d mikedigital_restauration -c "SELECT max(occurred_at) FROM audit_log;"

# 4. Bascule applicative : pointer DATABASE_URL sur la base restaurée, redémarrer, vérifier /api/health
```

**Fréquence recommandée en production** : dump quotidien (03 h 00, heure d'Abidjan), conservation 14 jours en local + 30 jours en stockage objet chiffré hors site, test de restauration mensuel.

## 6. Limites assumées

- La sauvegarde est **logique** (SQL), pas physique : elle protège contre une erreur humaine ou une corruption logique, pas contre la perte totale du serveur. En production, elle doit être **copiée hors du serveur** (stockage objet) — c'est une action d'exploitation, pas de code.
- Aucune sauvegarde chiffrée n'est produite par l'outil : le chiffrement doit être fait par la couche de stockage (SSE ou `age`/`gpg` avant envoi).
