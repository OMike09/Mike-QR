# Mike Digital — colis source complet md-v67

Version attendue : `md-v67`, migration `051_qr_shop_logo.sql`. Aucun déploiement ni accès à la base de production effectué pendant la recette.

## Déploiement GitHub / Render

1. Sauvegarder la base de production (dump PostgreSQL, contrôle de lisibilité et restauration sur une base distincte). Sauvegarder le commit actuellement déployé. Ne jamais versionner les secrets ou le dump.
2. Extraire le colis à la racine de la branche de recette. Vérifier que `package.json`, `public/`, `src/` et `src/db/migrations/` sont à la racine. Ne pas supprimer ni réécrire les anciennes migrations. Vérifier les différences avant de pousser.
3. Sur une préproduction avec une copie de la base, utiliser `npm ci --omit=dev` pour construire et `npm start` pour démarrer. Garder les variables existantes et ne pas changer les secrets. Vérifier `npm run migrate:status`, puis `/api/health` (`md-v67`, migration 51). Si le démarrage signale une migration en attente, appliquer `npm run migrate` depuis un environnement autorisé après sauvegarde.
4. Exercer les scénarios ci-dessous avec des comptes de test avant toute promotion. Ne jamais tester une suppression sur un compte réel. Vérifier les scans physiques à l'écran et sur papier (iPhone et Android) avant l'impression en série.
5. En cas de retour arrière, redéployer le commit précédent après répétition sur la copie. La colonne booléenne ajoutée par 051 est additive. Ne pas restaurer aveuglément une base plus ancienne après de nouvelles commandes. La suppression/anonymisation n'est pas annulée par un rollback du code.

## Changements et preuves

| Point | Modification | Recette |
|---|---|---|
| Comptes | Code d'accès de 30 min, stocké haché et à usage unique ; révocation des anciennes sessions/jetons. Suppression avec deux confirmations, protection PDG, retrait des autorisations et anonymisation du profil ; conservation des références historiques. | Intégration PostgreSQL ; propriétaire sans transfert refusé par le garde serveur. |
| Consignations | Codes cryptographiques de 8 caractères (majuscules et chiffres non ambigus), anciens codes encore valables jusqu'à expiration/invalidation, rotation au retrait partiel. | Tests d'intégration produits et monnaie. |
| Client | Taille par défaut augmentée ; PDG : Paramètres → Interface Client. Actualiser les pages déjà ouvertes pour appliquer une nouvelle valeur. | Page réelle de recette ouverte depuis la destination d'un QR décodé, Chromium 320/390/768/1280 px, prix/nom/détails et débordement vérifiés. |
| Déconnexion | Appel de révocation, arrêt des flux côté interface, retour direct à la connexion. En cas d'échec réseau, la session n'est pas présentée comme fermée. | Chromium + serveur local, six profils, absence de dialogue et refus de l'ancien cookie. |
| Blocage | Trois échecs consécutifs enregistrés côté serveur. Réponse générique aux mauvais mots de passe pour éviter d'exposer l'existence du compte. Le message précis s'affiche si le bon mot de passe est fourni après le blocage. | Test du seuil, du gérant vs établissement tiers, et récupération de secours PDG. |
| Logo QR | Mon Établissement : utiliser le logo enregistré et activer « Logo de la boutique sur mes QR Codes ». QR boutique et table, aperçu simple/logo, planche PDF, retour au QR simple si le décodage échoue. | Décodage PNG et SVG ; URL inchangée ; présence de l'image dans le PDF contrôlée. |
| Badge | Nombre rouge dans le menu, total des messages reçus non lus et autorisés, synchronisé par SSE avec lecture de secours. | Chromium + PostgreSQL, six profils en mobile et bureau, réception et remise à zéro. |

Rapports : `preuves/QRIA-RECETTE-FINALE.txt` (426/426), `preuves/QRIA-BADGE-ET-DECONNEXION.txt`, `preuves/QRIA-QR-CLIENT-NAVIGATEUR.txt`, `preuves/QRIA-HIERARCHIE-MIGRATION.txt`.

## Limites à vérifier en recette terrain

- Aucun iPhone/Android physique ni impression physique n'était disponible. Le décodage logiciel et la présence du logo dans le PDF ne remplacent pas la lecture d'un PDF imprimé. Retour avec cache natif Safari, son/badges natifs et Push en arrière-plan non certifiés ici.
- La suppression conserve une ligne technique désidentifiée pour les références historiques. Elle n'efface pas rétroactivement les contenus libres, documents de transaction ou journaux d'audit susceptibles de contenir des données personnelles. Valider la politique de rétention applicable avant production.
- Le parcours hiérarchique fournisseur testé relève de l'administration ; pas de déblocage automatique depuis une boutique liée. Le principal PDG peut être récupéré par l'opérateur de la base via `node tools/recuperer-pdg.js IDENTIFIANT` depuis un terminal privé configuré avec `DATABASE_URL`. Remettre le code hors canal public, ne jamais le coller dans des logs. Une session active n'est pas requise pour cette procédure opérateur.
- La validation Chromium a testé l'interface et les API réelles sur une base jetable, pas sur les comptes de production.
