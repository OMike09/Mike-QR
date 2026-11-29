# Rapport de validation — PHASE 2

## Administrateur général (PDG) et gestionnaires

**Projet** : MikeDigital QR — remplacement de l'application `qr-studio` (base `oymike_m15`, non modifiée).
**Date des vérifications** : 29/11/2026 (horloge du serveur de travail ; fuseau Europe/Paris pour la rédaction).
**Environnement** : Node 20.20.2, PostgreSQL 17.12, Playwright 1.65.1 (Chromium 1187), réseau externe indisponible.
**Bases** : `mikedigital` (démonstration, jeu de test phase 2) et `mikedigital_test` (tests automatisés). La base réelle de production n'a jamais été touchée ; `mikedigital.com` n'est pas basculé.

---

## 1. Ce qui est livré

| Domaine | État | Où |
|---|---|---|
| Schéma (7 migrations, 34 tables) | appliqué sur les deux bases | `src/db/migrations/001` → `007` |
| Services d'administration | 7 modules | `src/modules/admin/` |
| Routes d'administration | 68 routes au total, dont les routes phase 2 | `src/routes/admin.routes.js`, `src/routes/public.routes.js` |
| Interface d'administration | 9 vues, sans dépendance externe | `public/admin/` (`api.js`, `ui.js`, `vues.js`, `app.js`, `admin.css`, `index.html`) |
| Jeu de test phase 2 | 12 identifiants, données réelles en base | `tools/seed-phase2.js` |
| Tests automatisés | **105 / 105** (phase 1 : 65, phase 2 : 40) | `test/01` → `test/12` |
| Captures d'écran | 21 fichiers, desktop et téléphone | `docs/p2-*.png` |
| Preuves | sortie complète des tests et relevé des parcours navigateur | `docs/PREUVES-TESTS-PHASE-2.txt`, `docs/PREUVES-BOUT-EN-BOUT-PHASE-2.json` |

### 1.1 Jeu de test (base `mikedigital`)

Comptes créés par `node tools/seed-phase2.js`, mot de passe commun `Demo-MikeDigital-2026!` :

| Identifiant | Rôle | État | Permissions |
|---|---|---|---|
| `admin` | PDG (Awa Traoré) | actif | toutes (par construction) |
| `gestion.complet` | gestionnaire (Koffi Gestionnaire) | actif | 17 |
| `gestion.limite` | gestionnaire (Fatou Assistante) | actif | 3 (`merchants.view`, `merchants.validate`, `qr.view_all`) |
| `gestion.vide` | gestionnaire (Yao Sans-Droit) | actif | 0 |
| `baobab` | commerçant (Awa Koné) | actif | — |
| `diallo` | commerçant (Ibrahim Diallo) | **en attente** | — |
| `mariam` | commerçante (Mariam Bamba) | **suspendue** | — |
| `serge` | commerçant (Serge Kipré) | **refusé** | — |

Données mesurées en base après le jeu de test : **4 commerçants** (1 actif, 1 en attente, 1 suspendu, 1 refusé), **3 gestionnaires**, **7 QR codes actifs**, **17 scans** dont **12 visiteurs uniques**, **9 commandes** dont **3 payées** (9 500 F CFA), **2 annonces**.

---

## 2. Tests automatisés — résultats réels

Commande : `npm test` (sérialisée, base `mikedigital_test` recréée à chaque suite). Sortie brute : `docs/PREUVES-TESTS-PHASE-2.txt`.

| Suite | Contenu | Résultat |
|---|---|---|
| `01` → `09` | phase 1 (migrations, authentification, permissions, isolation, commandes, sécurité, sauvegarde, PWA, configuration) | 65 / 65 |
| `10-admin-commercants` | liste, filtres, validation, refus, suspension, réactivation, archivage, fiche, 404/400 | 10 / 10 |
| `11-admin-gestionnaires` | création, permissions immédiates, escalade, compte principal (jusqu'au SQL direct), réinitialisation, catalogue, changement de mot de passe imposé | 14 / 14 |
| `12-admin-qr-annonces` | scans dédupliqués, statistiques, annonces (audience, lecture), journal immuable, export, paramètres | 16 / 16 |
| **Total** | | **105 / 105, 0 échec** |

Points vérifiés dans ces suites, tous par assertion exécutée :

- une actualisation de page ne crée pas un nouveau scan (1 scan pour 4 ouvertures du même visiteur ; 2 pour deux visiteurs) ;
- visiteurs uniques ≤ scans bruts, QR sans scan affiché à 0 ;
- validation, refus (motif obligatoire), suspension : la session ouverte est **révoquée immédiatement** (401 à la requête suivante) et la connexion est refusée (403 `ACCOUNT_INACTIVE`) ;
- suppression = archivage : commandes, articles, historique et catalogue conservés ; refus 409 `OPEN_ORDERS` s'il reste des commandes ouvertes ;
- création de gestionnaire : mot de passe jamais renvoyé, `must_change_password = true`, aucune permission accordée d'office ;
- retrait d'une permission : effet **immédiat**, sans reconnexion ;
- escalade de privilèges refusée (`PRIVILEGE_ESCALATION`), auto-modification refusée (`SELF_PERMISSION`), permission non délégable refusée (`PERMISSION_NOT_DELEGABLE`, aucune écriture partielle) ;
- compte principal protégé en base : `UPDATE is_platform_admin`, `UPDATE status`, `UPDATE deleted_at` et `DELETE` sont rejetés même en SQL direct ;
- journal : aucune route de modification/suppression, et `UPDATE`/`DELETE` refusés par la base (« journal immuable ») ;
- couleurs : format invalide refusé, contraste insuffisant refusé (`LOW_CONTRAST`), valeur précédente conservée.

---

## 3. Vérifications dans un vrai navigateur (Chromium)

Parcours exécutés sur le serveur réel (`http://127.0.0.1:4000`), avec relevé des erreurs console, des erreurs JavaScript et de toute réponse API ≥ 400.

| Parcours | Résultat mesuré |
|---|---|
| Connexion PDG → tableau de bord | 10 indicateurs chiffrés + les activités récentes, **0 erreur** console/JS/API ; 8 entrées de menu |
| Fiche commerçant en attente → **Valider** → confirmation | état « En attente » → « Actif » après confirmation |
| Fiche gestionnaire (Koffi) | 17 permissions cochées, boutons Modifier / Suspendre / Réinitialiser accessibles |
| Gestionnaire complet (17 permissions) | 8 entrées de menu, **0 erreur** |
| Gestionnaire limité (3 permissions) | 4 entrées de menu ; `/api/admin/managers`, `/activity`, `/announcements`, `/settings`, `/dashboard` ⇒ **403** ; `/api/admin/qr` ⇒ 200 (droit accordé) |
| Gestionnaire sans droit | 3 entrées ; tableau de bord ⇒ « Accès refusé » |
| Contournement par URL (`#/gestionnaires` en tant que gestionnaire limité) | « Accès refusé » affiché, aucune donnée chargée |
| Téléphone (390 × 844) | burger visible et fonctionnel, tableau à défilement horizontal contenu dans la page (aucun débordement du document : 390 = 390 px) |

Captures correspondantes dans `docs/` :

- PDG : `p2-tableau-bord.png`, `p2-commercants.png`, `p2-fiche-commercant.png`, `p2-confirmation.png`, `p2-gestionnaires.png`, `p2-fiche-gestionnaire.png`, `p2-qr.png`, `p2-annonces.png`, `p2-historique.png`, `p2-parametres.png`, `p2-mon-compte.png` ;
- gestionnaire complet : `p2-complet-commercants.png`, `p2-complet-gestionnaires.png` ;
- gestionnaire limité : `p2-limite-tableau-bord.png`, `p2-limite-acces-refuse.png` ;
- gestionnaire sans droit : `p2-vide-tableau-bord.png` ;
- téléphone : `p2-mobile-tdb.png`, `p2-mobile-menu.png`, `p2-mobile-commercants.png` ;
- compléments : `p2-filtre-attente.png` (filtre « En attente » appliqué : 1 ligne), `p2-compte.png` (variante de « Mon compte »).

### 3.1 Cohérence des indicateurs — vérifiée ligne à ligne

Chiffres affichés par le tableau de bord et obtenus par requête directe sur `mikedigital` : commerçants 4 (1 actif, 1 en attente), suspendus 1, gestionnaires 3, QR codes 7, visiteurs uniques 12, scans bruts 17, commandes 9 dont 5 en attente, 3 payées pour 9 500 F CFA. **Aucun chiffre n'est codé en dur** : chaque valeur provient d'un `SELECT` (voir `src/modules/admin/stats.js`).

---

## 4. Anomalies trouvées pendant cette phase — et corrigées

**18 anomalies**, toutes constatées par exécution réelle (test ou navigateur), puis corrigées, puis re-testées.
Les trois dernières ont été trouvées lors de la préparation du colis de déploiement (installation d'un serveur neuf).

| # | Anomalie constatée | Cause | Correction | Preuve |
|---|---|---|---|---|
| 1 | `inconsistent types deduced for parameter $1` à l'exécution du jeu de test | mêmes paramètres `$n` employés pour des types différents (uuid/text/timestamptz) | typage explicite de chaque paramètre | seed exécuté, 12 comptes créés |
| 2 | Tableau de bord PDG sans « Gestionnaires », « QR », « Annonces »… | le PDG ne figurait pas dans `user_permissions` | le front considère le PDG comme détenteur de tous les droits (`etat.isAdmin`), sans dépendre d'une liste | captures phase 2, menu à 8 entrées |
| 3 | Menu « Gestionnaires » invisible pour le gestionnaire complet | attribut `data-admin` contradictoire avec la permission `managers.view` | attribut retiré, seul le contrôle de permission subsiste | menu complet = 8 entrées |
| 4 | Liste des commerçants : « Chargement impossible — l.venue_names.join is not a function » | agrégat PostgreSQL renvoyé en texte (`{a,b}`) à cause du domaine métier | conversion explicite en texte côté SQL + normalisation défensive côté affichage | capture `p2-commercants.png` |
| 5 | `#/commercants?statut=pending` retombait sur le tableau de bord | la requête faisait partie du nom de route | découpage `chemin?requête` dans le routeur | test navigateur : 1 ligne en attente affichée |
| 6 | Suppression impossible depuis l'interface : « motif obligatoire » alors qu'il était saisi | le corps des requêtes `DELETE` n'était pas lu | lecture du corps pour toutes les méthodes hors `GET/HEAD` | tests 10.6 et 10.7 |
| 7 | Fiche d'un commerçant supprimé encore accessible (200) | absence de filtre sur `deleted_at` | filtre ajouté → 404 | test 10.6 |
| 8 | Identifiant mal formé ⇒ 500 | erreur PostgreSQL `22P02` non traduite | conversion en 400 `INVALID_IDENTIFIER` | test 10.10 |
| 9 | `PUT /api/admin/settings` refusait la forme envoyée par l'interface | contrat différent (`{values:{…}}` vs `{clé: valeur}`) | les deux formes acceptées | tests 12.12 → 12.14 |
| 10 | Changer seulement le statut d'une annonce échouait (titre obligatoire) et provoquait un 500 | mise à jour non partielle + paramètres `timestamptz` réutilisés | fusion avec les valeurs existantes + typage explicite | tests 12.7, 12.1 |
| 11 | Une annonce destinée aux commerçants apparaissait chez les gestionnaires | condition d'audience incomplète | contrôle du rôle `merchant` ajouté | test 12.5 |
| 12 | Bandeau « Hors ligne » affiché en permanence | règle CSS de transformation appliquée malgré `hidden` | `#hors-ligne[hidden] { display:none }` et attribut `hidden` par défaut | captures sans bandeau |
| 13 | Gestionnaire sans permission affiché comme « 0 » dans la colonne Permissions | rendu neutre ambigu | affichage « Aucun droit » | capture `p2-gestionnaires.png` |
| 14 | Dates de l'export CSV au format JavaScript (`Sun Nov 29 2026 …`) | sérialisation par défaut | format `JJ/MM/AAAA HH:MM` | test 12.11 |
| 15 | Graphique « 7 derniers jours » : journées sans commande remplies sur toute la hauteur | barres en `flex: 1` sans hauteur imposée | barres fixes, journées vides réduites à un trait discret | capture `p2-tableau-bord.png` |
| 16 | Le fichier `.env` documenté n'était lu par personne : un serveur réel n'aurait pas démarré avec ses réglages | absence de chargement de `.env` | lecture de `.env` au démarrage, sans écraser l'environnement, + refus des secrets courts ou identiques | serveur de recette démarré depuis un `.env` |
| 17 | `/api/auth/me` ne renvoyait pas l'obligation de changer le mot de passe : un compte neuf accédait à toute l'administration | indicateur absent de la session | drapeau renvoyé, **et blocage serveur** de toutes les routes d'administration (`PASSWORD_CHANGE_REQUIRED`) jusqu'au changement | test 11.14, capture `p2-premier-acces.png` |
| 18 | Un gestionnaire sans `stats.view_platform` atterrissait sur « Accès refusé » | accueil figé sur le tableau de bord | redirection vers la première rubrique autorisée (commerçants, QR, annonces, historique, sinon son compte) | parcours `gestion.limite` → `#/commercants` |

Aucun 404 ni 500 résiduel dans les parcours de l'interface : les seules réponses ≥ 400 observées sont les **403 attendus** des essais de contournement par un gestionnaire limité.

---

## 5. Conformité aux exigences de la phase 2

| Exigence | État | Preuve |
|---|---|---|
| A — PDG : tous les droits, compte principal protégé | conforme | 3 déclencheurs en base, tests 11.10/11.11 |
| B — 11 indicateurs calculés (4 sur les commerçants, gestionnaires, QR, scans, 3 sur les commandes, activités récentes), cliquables, sans chiffre fictif | conforme | §3.1, `stats.js`, captures |
| C — commerçants : liste, recherche, filtres, fiche, valider/refuser/suspendre/réactiver, QR, stats, historique, conservation | conforme | suite `10`, captures |
| D — gestionnaires : créer, modifier, activer, suspendre, réinitialiser, permissions, activités ; afficher/masquer le mot de passe ; changement imposé | conforme | suite `11`, `champMotDePasse`/`brancherOeils` dans `ui.js` |
| E — permissions détaillées, aucun droit automatique, contrôles serveur | conforme | suite `11`, 403 par API directe |
| F — historique complet et immuable | conforme | suite `12` (12.9 → 12.11) |
| G — QR, propriétaires, scans, classement, uniques vs bruts | conforme | suite `12` (12.1 → 12.3) |
| H — annonces : contenu, image, dates, public, statut, suivi de lecture | conforme | suite `12` (12.4 → 12.8) |
| I — personnalisation séparée de la sécurité | conforme | suite `12` (12.12 → 12.15) |
| J — design professionnel, navigation latérale, mobile | conforme | captures desktop et téléphone |
| K — trois comptes testés, contournements, 404/500, données réelles intactes | conforme | §3, tests sur `mikedigital_test` uniquement |

---

## 6. Limites connues et points restant à traiter

1. **Le tableau de bord n'est pas accessible aux gestionnaires** (`/api/admin/dashboard` exige `stats.view_platform`). Le gestionnaire limité du jeu de test ne l'a pas ; le gestionnaire complet non plus. C'est un choix de permission, pas un défaut : la permission existe et peut être accordée. À confirmer avec vous si un gestionnaire doit voir le tableau de bord par défaut (je ne l'ai pas fait, conformément à « aucun droit automatique »).
2. **QR codes & scans** : la rubrique est en lecture (liste, propriétaires, scans, classement). Aucune action de désactivation ou de régénération de QR depuis l'espace d'administration — non demandée explicitement, donc non ajoutée.
3. **Personnalisation** : le logo s'édite par URL ou chemin (`/icons/…`) ; il n'y a pas encore de téléversement de fichier (aucun stockage de fichiers dans l'infrastructure actuelle).
4. **Pagination** : les listes sont bornées (100 lignes pour les annonces et le journal, 200 pour les comptes) ; au-delà, un filtre est nécessaire. Suffisant pour les volumes actuels, à revoir si la base grossit fortement.
5. **Captures** : elles proviennent du serveur de travail, avec le jeu de test. Aucune capture n'a été retouchée.
6. **Horodatage** : le serveur de travail est réglé au 29/11/2026 ; les captures portent cette date.

---

## 7. Rien n'a été fait au-delà de la phase 2

- Base réelle de production : **non touchée** ; `mikedigital.com` : **non basculé**.
- Ancienne application `/home/user/qr-studio/` et base `oymike_m15` : **lecture seule**, aucune écriture.
- Phase 3 : **non commencée**. J'attends votre autorisation explicite.

---

## 8. Comment rejouer les vérifications

```bash
cd /home/user/mikedigital
npm test                                   # 104 tests sur mikedigital_test
node tools/seed-phase2.js                  # jeu de test sur mikedigital (idempotent)
node src/server.js                         # interface : http://localhost:4000/admin/
```

Comptes : `admin`, `gestion.complet`, `gestion.limite`, `gestion.vide` — mot de passe `Demo-MikeDigital-2026!`.
