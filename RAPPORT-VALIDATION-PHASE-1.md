# Rapport de validation — Phase 1 : fondations techniques
**Plateforme QR multifonction MikeDigital — 29 novembre 2026**

---

## 1. Décision en une phrase

Les fondations demandées sont **construites, exécutées et prouvées** : base de 28 tables avec 5 migrations versionnées, authentification complète, 7 profils et 29 permissions vérifiés côté serveur, isolation entre deux établissements démontrée par test, commandes transactionnelles idempotentes, PWA installable, sauvegarde de l'ancienne base réalisée avec empreintes, et **65 tests automatisés exécutés contre une vraie base PostgreSQL — 65 réussis, 0 échec**.

Ce qui **n'est pas** fait et ne prétend pas l'être : tableaux de bord métier, statistiques, notifications, envoi d'e-mails, déploiement, migration effective des données. Le détail figure au §9.

---

## 2. Conditions de fin fixées par le cahier des charges

| Condition | État | Preuve |
|---|:--:|---|
| Architecture documentée | ✔ | `docs/01-ARCHITECTURE.md`, `docs/02-CHOIX-TECHNOLOGIQUES.md`, `docs/06-ARBORESCENCE.md` |
| Base de données fonctionnelle | ✔ | 5 migrations appliquées, 28 tables, `docs/05-TABLES-RELATIONS.md` (export réel) |
| Authentification fonctionnelle | ✔ | tests `02.1`→`02.9`, capture `docs/capture-connexion.png` |
| Permissions fonctionnelles | ✔ | tests `03.1`→`03.5`, matrice `docs/04-ROLES-PERMISSIONS.md` |
| Isolation vérifiée | ✔ | tests `04.1`→`04.6`, `05.8`, `05.12` |
| Sauvegarde de l'ancienne application réalisée | ✔ | `audit/legacy-oymike_m15-2026-11-29.dump` + `audit/SAUVEGARDE-SHA256.txt` |
| Plan de migration prêt | ✔ | `docs/07-PLAN-MIGRATION.md` (9 étapes, retour arrière) |
| Fondations PWA opérationnelles | ✔ | tests `08.1`→`08.10`, `public/manifest.webmanifest`, `public/sw.js` |

**Conclusion : condition de fin atteinte ⇒ la phase s'arrête ici, conformément à la consigne.**

---

## 3. Résultat des tests (preuve brute)

```
$ npm test
# tests 65
# pass 65
# fail 0
```

| Fichier | Tests | Objet | Résultat |
|---|:--:|---|:--:|
| `01-migrations.test.js` | 4 | moteur de migrations : ordre, idempotence, refus de réécriture, annulation sur erreur | 4/4 |
| `02-auth.test.js` | 9 | connexion, déconnexion, hachage, verrouillage, changement, réinitialisation, expiration | 9/9 |
| `03-permissions.test.js` | 5 | moindre privilège, octroi/retrait à chaud, permissions inconnues | 5/5 |
| `04-isolation.test.js` | 6 | deux marchands, deux établissements : aucune fuite | 6/6 |
| `05-commandes.test.js` | 12 | numéro de table serveur, occupation, QR, idempotence, prix figés, paiements, public | 12/12 |
| `06-securite.test.js` | 10 | audit immuable, injection SQL, en-têtes, cookies, corps borné, données sensibles | 10/10 |
| `07-sauvegarde.test.js` | 4 | dump, empreinte, **restauration réelle**, rétention | 4/4 |
| `08-pwa.test.js` | 10 | manifeste, icônes, service worker sans cache API, bouton Afficher, CSP | 10/10 |
| `09-configuration.test.js` | 5 | refus de démarrer sans secrets, environnements séparés | 5/5 |
| **Total** | **65** | | **65/65** |

Sortie intégrale : `docs/PREUVES-TESTS.txt`.

---

## 4. Ce qui a été construit, module par module

| Module | Fichiers | Fonctionne réellement |
|---|---|---|
| Authentification | `modules/auth/{service,sessions}.js`, `modules/security/passwords.js` | connexion, déconnexion, session 30 min / 12 h, verrouillage, réinitialisation à usage unique, changement de mot de passe |
| Permissions | `modules/permissions/{catalog,service}.js` | 29 droits, union rôles + surcharges, recalcul à chaque requête |
| Établissements | `modules/venues/service.js` | isolation propriétaire/membre, 404 pour ne pas révéler l'existence |
| Catalogue | `modules/catalog/service.js` | CRUD produits/catégories, anti-doublon en base, archivage logique |
| Tables | `modules/tables/service.js` | numérotation par le serveur (verrou par établissement), occupation/libération |
| QR | `modules/qr/service.js` | code public opaque, un QR actif par table, rotation, résolution publique, comptage des scans |
| Commandes | `modules/orders/service.js` | transaction, idempotence par clé unique, prix et noms figés, transitions contrôlées |
| Paiements | `modules/orders/service.js` + table `payments` | partiel/total, confirmation encadrée, blocage de l'annulation après paiement |
| Audit | `modules/audit/service.js` + triggers | journal immuable, acteur, IP hachée, `requestId` |
| Administration | `routes/admin.routes.js` | comptes, attribution de droits, sessions actives, journal |
| PWA | `public/` | manifeste, icônes 192/512/masquable/Apple, service worker, page hors ligne, installation |

Interface livrée (captures réelles dans `docs/`) : écran de connexion avec bouton **Afficher/Masquer**, espace après connexion (session, droits, changement de mot de passe), menu client par QR avec panier, page hors ligne.

---

## 5. Preuves visuelles

| Capture | Ce qu'elle montre |
|---|---|
| `docs/capture-connexion.png` | écran de connexion réel (mobile 390 px), bouton « Afficher » présent |
| `docs/capture-mdp-affiche.png` | mot de passe visible après appui, libellé passé à « Masquer » |
| `docs/capture-espace.png` | espace marchand « Awa Koné », rôle affiché, établissement rattaché |
| `docs/capture-espace-pdg.png` | espace PDG : « Administrateur général », 29 permissions, 2 établissements visibles |
| `docs/capture-menu.png` | menu de la table 1 par QR, prix en **rouge italique**, panier à 7 000 F CFA |
| `docs/capture-commande.png` | confirmation serveur : « Commande C-…-001 transmise » |

Test complémentaire du service worker, exécuté dans un vrai navigateur (Chromium headless) :
enregistrement actif sur la portée `http://127.0.0.1:4000/`, contrôleur présent après rechargement,
et **page de connexion toujours affichée une fois le réseau coupé** (rechargement réussi depuis le cache).
Le hors-ligne ne permet donc jamais de croire une opération enregistrée : seule la coquille de l'application est servie.

Mesures relevées par le navigateur headless (Playwright) : `type` du champ passe de `password` à `text` puis revient à `password` ; valeur lue en clair uniquement quand elle est affichée ; **aucune erreur JavaScript** sur les parcours testés.

---

## 6. Garanties techniques vérifiées

1. **Aucun mot de passe en clair** : bcrypt coût 12, format contrôlé par une contrainte de base (`02.3`).
2. **Aucune session en clair** : seul le SHA-256 du jeton est stocké (`06.7`).
3. **Aucune fuite entre commerçants** : 404 sur l'établissement d'autrui, 0 ligne visible, 0 modification possible (`04.2`, `05.12`).
4. **Aucun doublon** : index uniques sur produit, commande (clé d'idempotence), occupation de table, QR actif.
5. **Aucune perte d'historique** : journal immuable par trigger, suppression logique, prix figés.
6. **Aucune opération réputée réussie sans serveur** : le service worker ne met jamais `/api/` en cache ; hors ligne, l'interface affiche « rien n'a été enregistré » (`08.3`).
7. **Aucune migration réécrite** : empreinte SHA-256 contrôlée au démarrage (`01.3`).

---

## 7. Audit et sauvegarde de l'ancienne application

- Ancienne base **`oymike_m15`** : 96 tables, **1 240 lignes**, jamais modifiée (lectures seules).
- Sauvegarde **faite** : archive custom 716 Ko + export SQL 440 Ko, empreintes SHA-256 consignées (`docs/08-RAPPORT-SAUVEGARDE.md` §1).
- Constats déterminants pour la migration : **1 commerçant**, **1 établissement**, **1 produit réel en 3 exemplaires**, **8 membres du personnel en doublons** (4+4), **14 commandes sans aucune ligne d'article** (donc non exploitables), **aucun QR de table**, **mots de passe scrypt non documentés donc non repris**.

---

## 8. Points de transparence

| Sujet | État réel |
|---|---|
| Déploiement | **Non effectué** : l'agent n'a pas d'accès au serveur d'hébergement ni de connecteur de publication. Plan exécutable fourni (`docs/10-PLAN-DEPLOIEMENT.md`). |
| Domaine `mikedigital.com` | **Non touché**, comme demandé. Préparation DNS décrite, aucune bascule. |
| Migration des données réelles | **Non exécutée** : plan prêt, à lancer après votre validation (elle écrit uniquement dans la nouvelle base). |
| Envoi d'e-mails | **Non branché** : le lien de réinitialisation est renvoyé dans la réponse en développement ; un fournisseur doit être configuré avant la production. |
| Tableaux de bord, statistiques, notifications | **Hors phase** : schéma et permissions prêts, aucun chiffre inventé. |
| 2FA, limitation de débit par IP | **Non implémentés** : listés comme risques résiduels avec mitigation (`docs/09-PLAN-SECURITE.md` §7). |

---

## 9. Défauts trouvés et corrigés pendant la construction (traçabilité)

La suite de tests a révélé de vrais défauts, tous corrigés **avant** livraison :

| Défaut | Conséquence si non corrigé | Correction |
|---|---|---|
| `DEFAULT gen_random_uuid()` posé sur un **domaine** PostgreSQL | toutes les colonnes de type `identifiant`, y compris les clés étrangères nullables, recevaient un UUID fantôme → violation de clé étrangère à chaque attribution de rôle | défaut déplacé colonne par colonne sur les clés primaires |
| `context.app.pool` absent du contexte HTTP | toutes les routes d'administration renvoyaient 500 | pool exposé explicitement sur l'application |
| `COALESCE(array_agg(...), '{}')` sur un domaine `code_court` | `GET /api/auth/me` renvoyait 500 (rôles non affichés) | sous-requête `ARRAY(SELECT …::text)` |
| Rejeu d'une commande idempotente dans une transaction avortée | le double envoi d'une commande renvoyait une erreur 500 au lieu de la commande existante | `SAVEPOINT` + `ROLLBACK TO SAVEPOINT` |
| Statut HTTP d'un handler ignoré | les créations répondaient 200 au lieu de 201 | statut explicite pris en compte |
| Deux routes concurrentes pour la création de table | la seconde, défectueuse (numéro calculé dans un `INSERT` avec paramètre ambigu), provoquait une erreur 500 | route unique déléguée au service transactionnel |
| `SameSite=Lax` sur le cookie de session | protection CSRF insuffisante | `SameSite=Strict` |
| Coupure de connexion à la réception d'un corps > 1 Mo | le client recevait une erreur réseau au lieu du 413 | corps drainé, réponse 413 délivrée |
| Route protégée renvoyant 404 sans session | l'absence d'authentification était masquée en « introuvable » | 401 explicite |
| Styles inline dans `q.html` | non couverts par la feuille unique, duplication | déplacés dans `styles.css` |

---

## 10. Prochaine étape proposée (hors de cette phase)

1. **Validation client** de la recette sur `recette.mikedigital.com` (données de démonstration).
2. **Migration des données réelles** selon `docs/07-PLAN-MIGRATION.md` (1 commerçant, 1 établissement, produit fusionné, personnel regroupé, 14 commandes archivées).
3. **Phase 2 — interfaces métier** : tableau de bord marchand (activité en cours d'abord, réglages ensuite), écran serveuse (tables + prise de commande), caisse, cartes de QR imprimables, statistiques.
4. **Phase 3 — exploitation** : envoi d'e-mails, notifications, abonnements, 2FA, supervision.

---

*Rapport établi à partir d'exécutions réelles : aucune case cochée sans commande, test ou capture correspondante dans ce dossier.*
