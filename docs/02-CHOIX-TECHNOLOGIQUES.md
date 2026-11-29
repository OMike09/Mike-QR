# Livrable 2 — Choix technologiques justifiés

| Décision | Choix | Pourquoi | Alternative écartée |
|---|---|---|---|
| **Langage serveur** | Node.js 20 (CommonJS) | Même langage que le front, démarrage rapide, écosystème `pg` mature, présent sur toutes les plateformes d'hébergement visées. | PHP (moins adapté aux transactions longues), Python (chaîne d'outils supplémentaire). |
| **Cadriciel HTTP** | Micro-cadre maison (≈ 150 lignes, `src/http/http.js`) | Le besoin est un routeur + JSON + cookies + erreurs typées. Express ajouterait ~ 60 paquets et une surface de vulnérabilités sans bénéfice ici. | Express (dépendances, middlewares implicites), Fastify (excellent mais superflu). |
| **Base** | PostgreSQL 17 | Transactions ACID, contraintes d'intégrité riches, index partiels (unicité conditionnelle), verrous consultatifs, triggers — exactement ce que réclame l'isolation multi-commerçants. Déjà l'ancienne base : même moteur, donc migration directe. | MySQL (index partiels et `jsonb` plus pauvres), SQLite (pas de concurrence multi-utilisateurs sérieuse). |
| **Identifiants** | UUID v4 générés par la base | Aucune énumération possible, fusion de bases sans collision, pas de fuite de volumétrie par l'URL. | Entiers séquentiels (`/venues/12`) → énumération triviale. |
| **Authentification** | Sessions serveur opaques en base, cookie `HttpOnly; SameSite=Strict; Secure` | Révocation immédiate (déconnexion, suspension, changement de mot de passe), aucune donnée de droit dans le jeton, fonctionne sans JavaScript côté session. | JWT en cookie : révocation impossible avant expiration sans liste noire — complexité pour un bénéfice nul ici. |
| **Hachage** | bcrypt, coût 12 | Standard éprouvé, résistant au matériel dédié, sel intégré. Coût 12 ≈ 250–350 ms ici : freine le bourrage d'identifiants sans gêner une connexion normale. | scrypt maison de l'ancienne application (paramètres non documentés → non repris), Argon2 (excellent mais module natif à compiler). |
| **Permissions** | Table `permissions` + `role_permissions` + surcharges `user_permissions`, recalculées **à chaque requête** | Le cahier des charges exige des « permissions flexibles » et un effet immédiat : une modification s'applique sans reconnexion. | Droits figés dans le jeton de session (il faudrait déconnecter l'utilisateur à chaque réglage). |
| **Multi-commerçants** | Une base, un schéma, `venue_id` sur **chaque** ligne commerciale | Volume réel minuscule : une base par commerçant serait ingérable (sauvegardes × N, migrations × N). L'isolation est garantie par le code d'accès unique + les clés étrangères. | Schéma par établissement (explosion opérationnelle), base par établissement. |
| **Migrations** | Fichiers SQL numérotés, une transaction par fichier, empreinte SHA-256, verrou consultatif, table `schema_migrations` | Rejouables, auditables, impossibles à « réécrire » par erreur, sans outil externe. | ORM avec synchronisation automatique (risque de perte de données silencieuse). |
| **PWA** | Service worker écrit à la main, manifeste + icônes locales | Contrôle total de la règle « aucune écriture hors ligne » : une commande ne peut pas être « réussie » sans réponse serveur. Zéro dépendance qui casse le hors-ligne. | Workbox (excellent, mais sa configuration par défaut tente de mettre les API en cache). |
| **Front** | HTML/CSS/JS natifs, une feuille de style | Interface « très simple » demandée, chargement instantané en 3G, aucun échec de CDN. | React/Vue : chaîne de compilation à maintenir pour 5 écrans. |
| **Tests** | `node:test` intégré + `fetch` | Aucune dépendance, exécution réelle contre une **vraie base PostgreSQL** (`mikedigital_test`), pas de simulacre. | Jest (dépendances), mocks (ne prouvent pas l'isolation réelle). |
| **Sauvegardes** | `pg_dump --format=custom` + manifeste SHA-256 + test de restauration effectif | Le format custom est compressé, restaurable sélectivement, et vérifiable. La restauration est testée à chaque exécution de la suite. | Copie de fichiers PostgreSQL à chaud (incohérente sans arrêt). |
| **Secrets** | Variables d'environnement uniquement, refus de démarrer en production si absents ou trop courts | Aucun secret dans le dépôt, rotation simple, contrôle explicite au démarrage. | Fichier de configuration versionné (fuite garantie). |

## Volumétrie et dimensionnement

- Données réelles à migrer : **1 240 lignes** sur 96 tables (dont ~60 vides). La nouvelle base compte **28 tables**.
- Le goulot d'étranglement ne sera jamais la base, mais la latence réseau en salle : d'où la PWA et la limitation à 1 Mo de corps de requête.
- Coût d'une connexion : ~300 ms (bcrypt) ; coût d'une requête de commande : quelques millisecondes.

## Points de vigilance assumés

1. **Un seul processus** : suffisant pour la phase 1 ; le passage à plusieurs instances ne demande aucune modification (sessions en base, aucun état mémoire hors compteur de référence).
2. **Envoi d'e-mails non branché** : le lien de réinitialisation est renvoyé dans la réponse en développement ; en production il doit passer par un service d'e-mail (variable à ajouter), l'interface étant déjà prête.
3. **Notifications et statistiques** : schéma et permissions prêts, logique différée à la phase fonctionnelle pour ne pas livrer de chiffres non vérifiés.
