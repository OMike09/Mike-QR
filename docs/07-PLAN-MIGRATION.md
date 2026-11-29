# Livrable 6 — Plan de migration de l'ancienne application

## Règle absolue

L'ancienne base **`oymike_m15` n'a été ni modifiée, ni vidée, ni supprimée**. Toutes les opérations
d'audit ont été des lectures (`SELECT`, `pg_dump`). La migration décrite ci-dessous est un plan, non
exécuté : elle ne le sera qu'après validation explicite, et uniquement en écriture vers la **nouvelle** base.

## Ce que contient réellement l'ancienne base (audit terminé)

| Élément | Volume constaté | Qualité |
|---|---|---|
| Tables | 96 (≈ 60 vides, 5 à une seule ligne) | schéma dispersé : 5 tables pour le seul « commerce » |
| Lignes au total | **1 240** | très faible → migration simple |
| Commerçants | **1** : `baobab445054` / « Awa Koné » | exploitable |
| Établissements | **1** : « Maquis Le Baobab 445054 » (`maquis-le-baobab-445054`, publié) | exploitable |
| Gestionnaire | **1** : `gestion.recette` | compte de recette, à ne pas migrer tel quel |
| Personnel (`team_members`) | **8** = 4 « Awa Serveuse » + 4 « Koffi Gérant » (libellés « Serveuse 1..4 », « Gérant 1..4 ») | **doublons** à regrouper |
| Produits marchands | **3** lignes = 1 seul produit « Poulet braisé » 4 500 F CFA en 3 exemplaires | **doublons** à fusionner |
| Référentiel catalogue | 90 `catalog_products`, 35 `catalog_categories`, 210 `catalog_category_domains`, 56 médias | utilisable **comme référentiel**, aucune liaison produit↔domaine existante (0) |
| Commandes | **14**, toutes `pending`, totaux 4 500/9 000, **aucun `order_items`** | **non exploitables** : montants non justifiables |
| QR codes | **6**, créés le 2026-11-29, tous de type bénéficiaire / carte de visite | **aucun QR de table** → rien à reprendre |
| Bénéficiaires | 12 lignes = **6 entités en double** | doublons |
| Codes d'activation du personnel | 8, non utilisés, expirant le 2026-11-30 | **périmés** : ne pas migrer |
| Paramètres | `app_settings` 8 clés (`interfaceCustom`, `merchantInterface`, `teamLimits`, `tableQrArtwork`…) | à retranscrire manuellement |
| Mots de passe | marchand et gestionnaire en **scrypt**, paramètres maison non documentés | **aucun hash repris** |

## Correspondance ancien → nouveau

| Ancienne table | Nouvelle table | Traitement |
|---|---|---|
| `merchant_accounts` + `merchant_stores` + `merchant_registrations` | `users` + `venues` (+ `venue_members`) | 1 utilisateur `merchant` propriétaire, 1 `venue` recréé (nom, ville, type, `slug` conservé) |
| `merchant_products` | `products` | 3 lignes → **1 produit** (nom + prix identiques), prix conservé, `category_id` à recréer |
| `merchant_categories` (9) | `categories` | reprise après contrôle des doublons |
| `merchant_orders` (14) | `orders` **archivées** (statut `cancelled`, note « import historique ») | **aucune reprise métier** : pas de lignes d'articles, montants non justifiables. Conservées en historique, jamais réutilisées ni affichées comme ventes. |
| `team_members` (8) | `venue_members` (4) | regroupement : 1 membre « Serveuse » + 1 membre « Gérant » par personne réelle, libellés nettoyés des suffixes 1..4 |
| `team_activation_codes` (8) | *(rien)* | jetons de 2026-11-30 : périmés, à ne pas importer. Les comptes seront réinvités depuis la nouvelle application. |
| `qr_codes` (6) | *(rien)* | QR de carte de visite, sans lien avec une table : le modèle « un QR de table » est nouveau. Aucune redirection ne doit être maintenue (aucun client ne les utilise). |
| `catalog_products` (90) / `catalog_categories` (35) | `products` / `categories` d'un **établissement référentiel** ou simples fiches d'aide | import **uniquement** si le marchand le demande ; le référentiel n'a aucune liaison active (0 domaine rattaché) |
| `catalog_media` (56) | `products.image_url` (évolution) | non repris en phase 1 : aucune image n'est nécessaire au fonctionnement |
| `beneficiaries` (12 → 6) | *(rien)* | doublons, fonction hors périmètre |
| `app_settings` (8) | `platform_settings` / `venues.settings` | retranscription **manuelle** des 4 clés utiles ; aucune reprise automatique (les clés mélangent réglages globaux et locaux) |
| `audit_logs` (465) + `admin_audit_journal` (10) | `audit_log` | import en lecture seule avec `action = 'import.legacy'`, acteur « import », horodatage d'origine conservé dans `before_data` |
| 60 tables vides | *(rien)* | consignes, cartes cadeaux, publicités, fournisseurs, `client_*`, `qr_orders` : **abandonnées** (fonctions non reprises, aucune donnée) |

## Traitement des doublons et données douteuses

1. **Produits** : fusion par `(nom normalisé, prix)`. Si deux prix diffèrent, le plus récent gagne et l'écart est journalisé.
2. **Personnel** : regroupement par nom réel ; les 4 variantes « Serveuse 1..4 » deviennent un seul membre actif. Aucun compte n'est créé automatiquement : une invitation nominative est envoyée au gérant.
3. **Bénéficiaires** : 6 doublons exacts ignorés ; la fonction n'étant pas reprise, aucune copie.
4. **Commandes** : archivées, **jamais** présentées comme du chiffre d'affaires. Le total d'ouverture de la nouvelle application sera donc **0 F CFA**, ce qui est la seule valeur véridique.
5. **Comptes douteux** : `gestion.recette` (compte de recette) n'est **pas** migré ; un gestionnaire nominatif sera créé par le PDG.
6. **Aucun mot de passe n'est repris.** Les hash scrypt de l'ancienne application ont des paramètres non documentés et incompatibles avec bcrypt.

## Migration des mots de passe — procédure de réinitialisation sécurisée

1. Créer le compte avec `status = 'pending'`, `password_hash` aléatoire inutilisable (jamais communiqué) et `must_change_password = true`.
2. Générer un jeton `one_time_tokens` (purpose `initial_reset`), **30 minutes**, usage unique, stocké haché.
3. Envoyer le lien à l'adresse vérifiée du titulaire (jamais à une adresse devinée).
4. À la première connexion, l'application impose le changement de mot de passe (politique : 12 caractères, 3 classes).
5. Aucun mot de passe en clair ne transite par e-mail, journal, ou fichier de migration.

## Déroulé (ordre impératif, réversible)

| Étape | Action | Contrôle |
|---|---|---|
| 0 | Sauvegarde de l'ancienne base (déjà faite, empreintes enregistrées) | SHA-256 vérifié |
| 1 | Nouvelle base migrée (`npm run migrate`) sur environnement **distinct** | `migrate status` : 5/5 |
| 2 | Import du commerçant, de l'établissement, des catégories et du produit fusionné | décompte : 1 / 1 / n / 1 |
| 3 | Import du personnel regroupé (4 membres) | rapprochement avec les 8 lignes d'origine, tracé |
| 4 | Archivage des 14 commandes (statut `cancelled`, note d'import) | total des commandes actives = 0 |
| 5 | Import du journal d'audit en lecture seule | 475 lignes, aucune réécriture possible (trigger) |
| 6 | Émission des invitations de réinitialisation | jetons 30 min, usage unique |
| 7 | Recette fonctionnelle sur données réelles (connexion, menu, QR, commande test, annulation) | tests 01→08 verts |
| 8 | Bascule DNS (voir livrable 10) | ancien domaine encore actif pendant 48 h |
| 9 | Gel de l'ancienne base en lecture seule, conservation 90 jours | aucune suppression |

**Retour arrière** : l'ancienne application reste installée et sa base intacte. Tant que l'étape 8 n'est pas faite, un retour arrière = pointer à nouveau le domaine vers l'ancien service. Aucune donnée n'est perdue puisque rien n'a été supprimé.

## Points d'attention signalés (à décider avant migration)

1. Le référentiel de 90 produits génériques n'a **aucune liaison** : il ne faut pas l'importer comme menu du Baobab.
2. Les 14 commandes « pending » gonfleraient artificiellement l'activité : archivage obligatoire.
3. `app_settings` contient à la fois des réglages globaux (`merchantInterface`) et locaux (`tableQrArtwork`) : la séparation se fait à la main, clé par clé.
4. Aucun QR existant n'est un QR de table : les 6 QR de visite sont abandonnés, les tables seront équipées de QR neufs générés par le serveur.
