# Livrable 8 — Plan de sécurité

## 1. Authentification

| Mesure | Implémentation | Preuve |
|---|---|---|
| Mots de passe jamais en clair | bcrypt coût 12, sel intégré, colonne `password_algo` | test `02.3` : le hash commence par `$2b$12$` et ne contient pas le mot de passe |
| Politique de robustesse | 12 caractères minimum, 3 classes (minuscule, majuscule, chiffre), liste noire de mots courants ; mode PIN 6 chiffres réservé au personnel, explicitement choisi | test `02.6` : `court` refusé (400 `WEAK_PASSWORD`) |
| Anti-énumération | message identique pour compte inconnu et mot de passe faux ; temps de réponse maintenu constant (hachage factice) | test `02.2` |
| Contrôle des tentatives | compteur par compte + journal `login_attempts`, verrouillage temporaire progressif | test `02.4` : verrouillage effectif en base |
| Sessions | jeton opaque 32 octets, **seule l'empreinte SHA-256 est stockée**, cookie `HttpOnly; SameSite=Strict; Secure`, inactivité 30 min, plafond absolu 12 h | tests `06.6`, `06.7`, `02.9` |
| Révocation | déconnexion, changement de mot de passe (toutes les autres sessions), suspension de compte, action du PDG | tests `02.5`, `02.1` |
| Réinitialisation | jeton à usage unique 30 min, stocké haché, consommé à la première utilisation, message de demande neutre | tests `02.7`, `02.8` |

## 2. Autorisations

- Vérification **côté serveur uniquement**, à chaque requête, par recalcul depuis la base (aucun droit stocké dans le cookie).
- Contrôle en deux temps : **isolation d'établissement** (404 si aucun droit) puis **permission** (403 si insuffisante).
- Moindre privilège par défaut : un gestionnaire de plateforme a **zéro** droit tant que le PDG ne l'a pas accordé (test `03.1`).
- Effet immédiat d'un réglage, sans déconnexion (test `03.2`) ; seule une suspension révoque les sessions.
- Tests d'isolation croisée : `04.1` à `04.6`, `05.8`, `05.12`.

## 3. Protection des données

| Risque | Traitement |
|---|---|
| Fuite d'un identifiant technique | UUID partout ; aucune énumération d'établissement possible |
| Fuite par un message d'erreur | 500 génériques ; le détail reste dans les journaux serveur avec un `requestId` |
| Fuite dans les URL | aucun jeton ni mot de passe en clair dans une URL journalisée ; les jetons sont lus en POST |
| Données client | aucune obligation de compte ; nom/téléphone facultatifs ; IP **hachée** (`ip_hash`) dans les journaux et les scans |
| Données de paiement | aucune donnée bancaire stockée ; seules la méthode, le montant et une référence opérateur |
| Suppression accidentelle | suppression logique (`deleted_at`) sur les entités visibles ; jamais de perte d'historique |
| Corruption de l'historique | `audit_log` protégé par triggers : UPDATE et DELETE refusés, même en SQL direct (test `06.1`) |

## 4. Sécurité applicative

| Mesure | Détail | Preuve |
|---|---|---|
| Injection SQL | 100 % de requêtes paramétrées, aucune concaténation de valeur | test `06.4` : `' OR 1=1 --` échoue sans effet |
| XSS | aucune injection de HTML depuis une donnée serveur (`textContent`), CSP `script-src 'self'` sans `unsafe-inline` | test `08.9` |
| Clickjacking | `X-Frame-Options: DENY` + `frame-ancestors 'none'` | test `06.5` |
| Reniflage de type | `X-Content-Type-Options: nosniff` | test `06.5` |
| Fuite de référent | `Referrer-Policy: strict-origin-when-cross-origin` | test `06.5` |
| Corps malveillant | JSON ≤ 1 Mo, JSON invalide refusé, erreur 413 sans coupure de connexion | test `06.8` |
| Déni de service simple | pool de connexions borné, requêtes `LIMIT`, verrous consultatifs courts, index sur les filtres | — |
| CSRF | cookie `SameSite=Strict` + API JSON uniquement (pas de formulaire HTML cross-site) ; les mutations sont en POST/PATCH/DELETE | — |
| Secrets | variables d'environnement obligatoires, refus de démarrer en production sans `SESSION_SECRET` ni `TOKEN_SECRET` distincts ≥ 32 caractères | `src/config.js` |
| Opérations sensibles hors ligne | le service worker **n'écrit jamais** en cache un appel `/api/` ; hors ligne, l'interface répond « rien n'a été enregistré » | test `08.3` |

## 5. Journalisation et surveillance

- **Journal métier immuable** : `audit_log` conserve acteur, rôle, établissement, action, entité, résumé, IP hachée, `requestId`, données avant/après.
- **Journal technique** : une ligne par requête en mode `debug`, toutes les erreurs en production, avec `requestId` renvoyé au client pour corrélation.
- **À mettre en place côté exploitation** (hors code) : alerte sur taux d'erreur 5xx, sur pics de 401/429 (bourrage d'identifiants), sur échec de sauvegarde, sur expiration de certificat.
- Aucun mot de passe, jeton ou contenu de corps de requête n'est journalisé.

## 6. Sécurité de l'infrastructure (à appliquer au déploiement)

1. HTTPS obligatoire, TLS 1.2+ ; HSTS 1 an avec `includeSubDomains` (activé automatiquement en production).
2. PostgreSQL **non exposé** sur Internet ; écoute sur le réseau privé, authentification par mot de passe fort ou certificat.
3. Utilisateur système dédié, sans privilège, pour le processus Node ; base accessible via un rôle PostgreSQL restreint (pas de superutilisateur).
4. Pare-feu : seuls 80/443 exposés.
5. Mises à jour de sécurité : `npm audit` à chaque déploiement, Node LTS suivi.
6. Sauvegardes chiffrées, hors site, testées (livrable 7).
7. Environnement de test séparé : base `mikedigital_test`, secrets distincts, **jamais** de données réelles dans les tests.

## 7. Risques résiduels connus (assumés et documentés)

| Risque | Niveau | Mitigation prévue |
|---|---|---|
| Pas de second facteur (2FA) sur les comptes PDG | moyen | à ajouter en phase 2 ; le verrouillage et la journalisation limitent l'exposition |
| Envoi d'e-mails non branché (réinitialisation) | moyen | lien renvoyé en développement ; brancher un fournisseur avant la production |
| Pas de limitation de débit globale (rate limiting) par IP | moyen | contrôle par compte déjà en place ; à compléter par un limiteur en amont (proxy) |
| Absence de coffre à secrets managé | faible | variables d'environnement du plateforme d'hébergement, rotation documentée |
| Un seul processus applicatif | faible | pas d'état mémoire critique ; montée en charge par ajout d'instances |
