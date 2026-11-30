# Rapport — correction architecturale du parcours marchand

**Projet :** Mike Digital · **Périmètre :** phase 6 uniquement (la phase 7 n'a pas été commencée)
**Date du rapport :** 30 novembre 2026 · **Auteur :** l'agent, sur instruction du PDG

---

## 1. Ce qui a été demandé, et ce qui a été livré

Le PDG a demandé une **correction architecturale** : un marchand ne crée plus librement son
établissement ni ses QR codes. Il est **créé par l'administration**, reçoit un **QR code
d'activation** accompagné d'un **code secret remis séparément**, et **rien ne lui est ouvert tant
qu'il n'a pas activé son espace**. Les couleurs de l'application ne sont plus choisies par chaque
établissement : elles viennent du PDG, pour tous les rôles.

C'est ce qui est en place, et c'est vérifié par trois mesures indépendantes :

| Mesure | Résultat |
|---|---|
| Suite d'intégration `npm test` (17 fichiers) | **216 tests · 216 réussis · 0 échec** |
| Recette navigateur du parcours marchand (43 contrôles) | **43 / 43** |
| Recette navigateur de la phase 6 (parcours client complet) | **43 / 43** |

Les deux recettes pilotent un vrai navigateur sur un vrai serveur avec une vraie base : les écrans
capturés sont dans `/home/user/recette/archi/captures/` (26 images) et
`/home/user/recette/phase6/captures/`.

**Toutes ces mesures ont été rejouées une dernière fois sur une installation neuve** (Postgres 17
vide, migrations 001 → 013, jeu de démonstration recréé, marchands activés par le vrai parcours) :
216/216, 43/43, 43/43. Ce n'est pas un « ça marchait sur ma machine » : la base a été reconstruite
de zéro avant les mesures.

---

## 2. La règle centrale : « pas d'activation, pas d'accès »

Trois verrous, indépendants les uns des autres :

1. **Le compte** doit être au statut `activated`. Un marchand « validé » par l'administration mais
   qui n'a pas utilisé son QR reste bloqué (contrôle C2, test 17.4).
2. **Le code d'activation** doit être réellement consommé (`used`). Le statut seul ne suffit pas
   (contrôle D5 : `{"status":"activated","code":"used","etab":"active"}`).
3. **Chaque lecture métier** passe par `etablissementActif` : même si un écran était contourné, le
   serveur refuse (test 17.4, contrôle C3 — la création de table est refusée **par le serveur**).

Le refus est explicite côté écran : « Votre accès est en attente d'activation » avec le motif, pas
une page blanche ni une erreur technique.

---

## 3. Le QR d'activation : pourquoi deux codes

Le QR imprimé ne contient **que** un code public de 8 caractères (alphabet base32 `[a-z2-9]`). Le
**code secret de 8 chiffres** est affiché une seule fois à la création, puis remis par un autre
canal (SMS, de vive voix). Conséquence, vérifiée en recette :

- **D2** — la page d'activation ne révèle pas le nom du marchand avant vérification du secret :
  photographier l'affiche ne dit pas à qui appartient l'espace.
- **D3** — un code secret faux est refusé, avec le message du serveur (« Code secret incorrect »).
- **D1** — le QR seul ouvre bien la page et reconnaît le code : le marchand n'a rien à recopier.
- **D6 / 17.7** — un même QR ne peut pas resservir : la consommation est **atomique**
  (`UPDATE … WHERE id=$1 AND status IN ('pending','active') RETURNING id`), deux scans simultanés
  ne peuvent pas gagner tous les deux.
- **17.14** — après 10 tentatives, le code se **verrouille de lui-même** (`ACTIVATION_LOCKED`,
  compte `suspended`), et le compteur est tenu **hors transaction** pour que les échecs soient
  comptés même quand rien n'est écrit.
- **H2/H3** — le PDG peut **révoquer** un code ; un code révoqué ne fonctionne plus, et la trace
  reste dans le journal.

Un point de vocabulaire qui compte pour le PDG : **les trois QR ne se mélangent plus**. Le schéma
sépare `merchant_activation_codes` (activation du marchand), `qr_codes` (tables du marchand) et
les futurs usages. Une régénération **révoque l'ancien** au lieu de le laisser vivre (contrôle B3,
index unique « un seul code vivant par marchand »).

---

## 4. Le parcours, écran par écran (ce que le PDG voit)

1. **Créer un marchand** — `Administration → Marchands → Nouveau marchand`. Le compte naît **en
   attente d'activation** (B1, B2).
2. **Générer le QR** — un bouton sur la fiche. La modale affiche le QR **imprimable**, le code
   public, le code secret en gros, un jeton de sécurité (autre forme du même code) et la date
   d'expiration (30 jours). La modale rappelle en clair : *« le code secret ne sera plus jamais
   affiché »*, et propose de copier chaque code (B3, B4).
3. **Le marchand scanne** — il arrive sur la page d'activation, saisit le secret et son mot de
   passe. Son espace s'ouvre (D4, E1).
4. **Il crée ses QR de tables** — seulement maintenant (E2, E3 ; 17.8).
5. **Il invite son équipe** — gérant et serveur, avec un **téléphone obligatoire** (F1). Les
   droits sont ceux de la base, pas ceux affichés : le gérant crée une table (F2), le serveur lit
   mais ne crée pas (F3, 17.16).
6. **En cas de problème** — le PDG suspend : la connexion est refusée avec le motif (H1). Il
   réactive : le marchand **retrouve ses tables sans nouveau scan** (H4), ce qui évite de réimprimer
   les affiches d'un établissement en règle.

---

## 5. Cloisonnement : ce qui a été cassé et remis d'aplomb

| Ce qui était cassé | Correction | Preuve |
|---|---|---|
| Un marchand pouvait atteindre l'établissement d'un autre | toutes les lectures passent par `etablissementActif` + contrôle de propriété | G1, 17.10 |
| Le QR d'un marchand pouvait en activer un autre | le code est lié à `merchant_id` **et** `venue_id`, vérifiés à la consommation | G2, 17.9 |
| Un dépendant (gérant/serveur) pouvait s'approprier l'établissement | 17.17 : ni changement de propriétaire, ni accès aux QR d'activation | 17.17 |
| Un gestionnaire sans le droit `merchants.activation` générait des codes | droit vérifié **côté serveur**, pas seulement masqué à l'écran | 17.15 |
| Un gestionnaire pouvait changer les couleurs | 17.19 : il peut changer le logo, **jamais** les couleurs | 17.19 |
| Un code « vivant » pouvait cohabiter avec son remplaçant | index unique partiel + révocation à la régénération | B3, H2 |

---

## 6. Les couleurs : une charte, pas un thème par établissement

Avant : chaque établissement portait son thème (le Palmier en « noir & or », le Baobab autrement).
Après : **une seule charte**, définie par le PDG, qui contient `accentColor`, `backgroundColor`,
`priceColor`, `version` et la couleur de texte calculée pour rester lisible (`texteSur`).

- **Modifiable par le PDG seul**, et le contrôle est **côté serveur** (17.19) : l'écran d'un
  gestionnaire n'a pas le champ, mais même un appel direct est refusé.
- **Visible sans redéploiement** : la charte est lue à l'exécution (`/api/branding`), pas compilée
  dans la page (I1 → I4).
- **Persistante après reconnexion** : I4 vérifie la page de connexion après déconnexion ; 17.18
  vérifie après reconnexion.
- **Propagée partout** : administration (I1), espace marchand (I2), menu public (I3), page
  d'attente d'activation, page de connexion, et **téléphone** (K5).
- **Contraste garanti** : `accent`/`fond` ≥ 1.5 ; la version de la charte est incrémentée à chaque
  changement (`Object.entries(changes)`) pour que les caches se rafraîchissent.

Deux défauts d'affichage trouvés pendant la recette et corrigés dans la foulée :
un accent vert résiduel dans l'espace marchand (I2), et un bouton dont le texte devenait
illisible sur une charte sombre (désormais `--sur-accent`, calculé).

---

## 7. Vocabulaire

- « **Marchand** » partout ; « **commerçant** » a disparu des surfaces visibles (A1, A2 sur quatre
  écrans, A3 sur le formulaire d'inscription).
- Les **identifiants techniques** existants sont conservés (`merchant`, `merchants.*`,
  `commercant` dans d'anciens libellés de permissions) : renommer une permission aurait cassé les
  droits déjà attribués. Seuls les **libellés** changent — la migration 013 ne fait que des
  réétiquetages, aucune donnée n'est supprimée.
- Les boutons correspondent à des **droits réels** : chaque contrôle de la recette clique, et
  vérifie ensuite **en base** que l'effet a bien eu lieu (ou pas).

---

## 8. Ce qui n'a pas été touché

- **`DATABASE_URL` n'a jamais été modifiée ni supprimée.** La base Neon de production est intacte.
- **Le journal d'audit n'est pas modifié** : il est immuable par déclencheur, et il l'est resté.
  C'est d'ailleurs ce qui a empêché la recette de supprimer ses comptes de test par SQL — j'ai
  préféré **archiver** les marchands de recette (J1, J2) plutôt que de contourner cette protection.
- **Migration 013 additive** : elle ajoute deux tables, une valeur de statut, des réglages de
  couleurs ; elle ne supprime rien. Le contrôle **17.20** vérifie que les données existantes sont
  toutes là après migration : `comptes ≥ 8`, `etablissements ≥ 3`, `tables ≥ 4`, `membres ≥ 2`,
  et **les QR codes de la venue de Fatou sont conservés**.
- **Aucune donnée de recette n'a été effacée** de force : les comptes créés restent en base, en
  statut `archived`, ce qui préserve l'historique.

---

## 9. Les mesures, en détail

### 9.1 Suite d'intégration
```
# tests 216
# pass 216
# fail 0
```
`test/17-architecture-activation.test.js` ajouté à `scripts.test` couvre précisément les 20 points
d'acceptation 17.1 → 17.20, plus le contrôle 17.21 ajouté après coup (voir §10).

### 9.2 Recette navigateur du parcours marchand — 43/43
A1–A3 vocabulaire · B1–B5 création et QR · C1–C3 accès refusé · D1–D6 activation · E1–E3 QR de
tables · F1–F3 dépendants et droits · G1–G2 cloisonnement · H1–H4 suspension/révocation · I1–I4
couleurs · J1–J2 archivage · K1–K5 téléphone (émulation).

### 9.3 Recette de la phase 6 — 43/43
Le parcours client complet (menu, panier, commande, suivi, paiement) reste intact. Le contrôle qui
exigeait « deux thèmes différents » a été **réécrit** : il vérifie maintenant que **les deux
établissements portent la charte du PDG**, ce qui est la nouvelle règle.

---

## 10. Limites, et ce qu'il reste à faire

**Limites honnêtes :**

- **Aucun téléphone physique n'a été testé.** Les contrôles K1–K5 utilisent l'émulation Pixel 7 de
  Chromium (taille d'écran, tactile, user-agent). C'est utile, ce n'est pas un test sur appareil
  réel : les performances d'un vrai téléphone, la lecture d'un QR par un appareil photo, et les
  claviers mobiles ne sont pas couverts.
- **Les scans de QR sont simulés** en visitant l'URL encodée dans le QR ; le contenu du QR est bien
  celui généré, mais aucun appareil photo n'a été utilisé.
- La recette tourne sur **Postgres local**, pas sur la base Neon de production.

**À faire avant la mise en production :**

1. **Appliquer la migration 013 sur Neon** — elle n'y est pas encore appliquée (la 012 non plus).
2. **Redéployer `qr.oymiketech.com`** : le site en production ne contient pas encore cette version.
3. **Les comptes de recette s'accumulent** en base (statut `archived`). Ils sont inoffensifs et
   n'apparaissent pas dans les listes actives, mais un nettoyage manuel par le PDG serait propre.
4. **Phase 7 : non commencée**, conformément à la consigne. Aucune ligne de la phase 7 n'a été
   écrite.

### Corrigé après la première version de ce rapport : le code de secours et les redémarrages

**Le défaut.** La clé qui calcule l'empreinte du code à 8 chiffres était tirée au hasard **au
démarrage** du serveur (`crypto.randomBytes(32)`, `src/modules/activation/service.js`). Chaque
redémarrage — déploiement, redéploiement, incident — changeait donc cette clé, et tous les codes
de secours déjà remis aux marchands devenaient faux. Aggravant : le marchand qui réessayait
accumulait des échecs, et au 10ᵉ son code se verrouillait, avec passage du compte en `suspended`.
Il se retrouvait bloqué **sans avoir commis de faute**.

**Le correctif.** La clé est désormais **fixe, lue dans la configuration** (`ACTIVATION_SECRET`).
Si la variable n'est pas fournie, elle est **dérivée de `TOKEN_SECRET`** — déjà présent en
production — par HMAC-SHA256 avec une étiquette de version. Conséquence pratique : **aucune
variable à ajouter** lors du déploiement, et les codes déjà en circulation restent valables. Pour
une clé réellement séparée, il suffira plus tard de définir `ACTIVATION_SECRET` (32 caractères
minimum) et, si on veut l'imposer, `ACTIVATION_SECRET_REQUIRED=true` — le serveur refuse alors de
démarrer sans elle. Le jeton long (44 caractères) était déjà stable et le reste.

**Les preuves, à trois niveaux.**

1. **Test automatisé 17.21** : génère un code, ouvre un **second serveur applicatif** sur la même
   base (le redémarrage), puis active avec le code émis avant. Vérifié dans les deux sens :
   - avec l'ancien code, le test **échoue** : `403 ACTIVATION_SECRET_INVALID`
     (« Code secret incorrect. Vérifiez le code remis par l'administration. ») ;
   - avec le correctif, il **passe**, et aucun `attempt_denied` n'est enregistré.
2. **Redémarrage réel du serveur de recette** : code généré sous le processus `104426`,
   serveur arrêté, relancé sous le processus `104499` → `✓ ACTIVATION RÉUSSIE après redémarrage`.
3. **Suites complètes rejouées** : `npm test` **216/216**, recette marchand **43/43**, recette
   phase 6 **43/43**.

**Ce qu'il faut savoir au déploiement.** Si `TOKEN_SECRET` était un jour changé, les codes en
attente deviendraient invalides (c'est le cas de tout secret applicatif). Et si vous passez plus
tard à un `ACTIVATION_SECRET` dédié, **régénérez les codes en attente** : leur empreinte aura
changé. Enfin, les codes déjà générés avant ce correctif (sur l'ancien aléa) ne sont plus
vérifiables — s'il en existe encore en attente, il faut les régénérer une dernière fois.

---

## Annexe — comment rejouer les vérifications

**Colis de livraison** : `OYMIKE-CORRECTION-ARCHITECTURALE-2026-11-30.zip`, empreinte SHA-256 dans
`OYMIKE-CORRECTION-ARCHITECTURALE-SHA256-CHECK.txt`. Il contient le code, les tests, le rapport, un
`OUVRIR-DABORD.html` et les preuves (journaux, JSON horodatés, 46 captures).

```bash
# 1. suite d'intégration (base de test dédiée)
cd /home/user/mikedigital && npm test

# 2. serveur de recette (port 4000, avec /__recette/comptes)
APP_DIR=/home/user/mikedigital PORT=4000 \
  DATABASE_URL="postgres://…" node /home/user/recette/phase6/serveur-recette.js

# 3. recette du parcours marchand
cd /home/user/recette/archi && node recette-archi.js
# → resultats-archi.json + captures/*.png

# 4. recette phase 6
cd /home/user/recette/phase6 && BASE=http://127.0.0.1:4000 node ./recette-p6.js
```

Les identifiants de recette sont `pdg`, `maquis.baobab`, `resto.palmier`, mot de passe
`RecetteP6!2026`, remis à neuf par `POST /__recette/comptes` au début de chaque parcours.
