# Livrable 9 — Plan de déploiement et de mise en service

## Principe directeur

**Le domaine actuellement utilisé n'est pas touché** tant que la nouvelle version n'est pas validée.
`mikedigital.com` est préparé en parallèle, avec un environnement de recette sur un sous-domaine.

## 1. Environnements

| Environnement | URL | Base | Usage |
|---|---|---|---|
| Développement | `http://localhost:4000` | `mikedigital` | poste de travail |
| **Recette** | `https://recette.mikedigital.com` | `mikedigital_recette` | validation par le client, données de démonstration |
| **Production** | `https://mikedigital.com` et `www` | `mikedigital` | service réel |
| Tests automatisés | local | `mikedigital_test` | 60 tests, base recréée à chaque exécution |

Sous-domaines prévus (aucun n'est indispensable au lancement) : `recette.`, `www.`, `api.` (si un jour une API mobile séparée est nécessaire), `statique.` (ressources lourdes).

## 2. Préparation DNS (sans impact sur l'existant)

| Enregistrement | Type | Valeur | Remarque |
|---|---|---|---|
| `recette.mikedigital.com` | A / CNAME | hôte applicatif | créé **en premier**, ne touche à rien d'existant |
| `mikedigital.com` | A | nouvel hôte | bascule **en dernier**, après validation |
| `www.mikedigital.com` | CNAME | `mikedigital.com` | redirection 301 vers le domaine principal |
| `_dmarc`, `SPF`, `DKIM` | TXT | à définir avec le fournisseur d'e-mail | nécessaire avant l'envoi des liens de réinitialisation |

TLS : certificat automatique (Let's Encrypt) sur les deux hôtes, renouvellement automatique, redirection HTTP→HTTPS, HSTS activé par l'application en production.

## 3. Préparation du serveur

```bash
# 1. Système
#    Node.js 20 LTS, PostgreSQL 17, git, curl — utilisateur applicatif dédié « mikedigital »

# 2. Code et dépendances
cd /srv/mikedigital && npm ci --omit=dev

# 3. Secrets (jamais dans le dépôt)
cp .env.example .env
openssl rand -hex 32   # SESSION_SECRET
openssl rand -hex 32   # TOKEN_SECRET  (différent du précédent)
# DATABASE_URL, PUBLIC_BASE_URL=https://mikedigital.com

# 4. Base
createdb mikedigital_prod && npm run migrate      # attendu : 5 appliquée(s)
npm run backup                                    # première sauvegarde à vide, empreinte enregistrée

# 5. Démarrage supervisé (systemd)
#    ExecStart=/usr/bin/node /srv/mikedigital/src/server.js
#    Restart=always, User=mikedigital, variables lues depuis /srv/mikedigital/.env

# 6. Contrôles
curl -fsS https://mikedigital.com/api/health       # {"ok":true,...}
```

## 4. Ordre de mise en service (réversible à chaque étape)

| # | Étape | Contrôle de sortie |
|---|---|---|
| 1 | Recette déployée sur `recette.mikedigital.com` avec données de démonstration | 60/60 tests, parcours manuel complet |
| 2 | Validation client : connexion, bouton Afficher, menu par QR, commande, encaissement | accord écrit |
| 3 | Création du compte PDG réel (mot de passe fort, `must_change_password`) | connexion réussie, journal d'audit alimenté |
| 4 | Migration des données réelles (livrable 6, étapes 1→6) | décomptes conformes, aucune commande active importée |
| 5 | Invitations du personnel (jetons 30 min) | 1re connexion + changement de mot de passe imposé |
| 6 | Impression des QR de table depuis l'application | scan réel → menu correct, table correcte |
| 7 | Bascule DNS sur `mikedigital.com` | TTL abaissé à 300 s 24 h avant |
| 8 | Surveillance renforcée 72 h | 0 erreur 5xx, sauvegardes quotidiennes vérifiées |
| 9 | Gel de l'ancienne application en lecture seule, conservation 90 jours | aucune suppression |

## 5. Retour arrière

- **Avant l'étape 7** : rien à faire, l'ancien service est intact.
- **Après l'étape 7** : remettre l'enregistrement DNS sur l'ancien service (TTL 300 s → retour effectif en ~5 min). La base de l'ancienne application n'a jamais été modifiée : aucune perte.
- **En cas de corruption de la nouvelle base** : `npm run backup` + procédure de restauration du livrable 7, sur une base neuve.

## 6. Exploitation courante

| Tâche | Fréquence | Commande / moyen |
|---|---|---|
| Sauvegarde | quotidienne 03 h 00 | `npm run backup` (cron) + copie hors site |
| Test de restauration | mensuelle | procédure livrable 7 §5 |
| Vérification des migrations | à chaque déploiement | `npm run migrate` (idempotent) |
| Journal d'audit | consultation hebdomadaire | `GET /api/admin/audit` (PDG) |
| Rotation des secrets | annuelle ou en cas d'incident | régénérer, redémarrer (les sessions existantes sont invalidées) |
| Supervision | continue | `/api/health`, alertes 5xx, certificat, espace disque |

## 7. Limites de cette livraison (transparence)

- **Aucun déploiement n'a été effectué** : l'agent n'a pas d'accès au serveur d'hébergement ni de connecteur de publication. Ce plan est exécutable tel quel par une personne disposant des accès.
- L'envoi d'e-mails (réinitialisation, invitations) doit être branché sur un fournisseur avant l'étape 5.
- Les tableaux de bord métier ne font pas partie de cette phase : l'espace après connexion est volontairement minimal (session, droits, mot de passe).
