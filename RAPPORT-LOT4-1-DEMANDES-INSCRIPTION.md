# Rapport d’avancement — Module 1 : demandes d’inscription

## Portée réalisée

- Ajout d’un flux Server-Sent Events (`GET /api/admin/inscriptions/events`) protégé par `merchants.view`.
- Le serveur envoie le nombre durable de demandes en attente à l’ouverture, puis le republie lorsque le compteur change. La page réinterroge le compteur chaque seconde; la session et la permission sont revalidées toutes les 5 secondes. Un flux interrompu se reconnecte et relit l’état en base.
- Ajout d’une pastille rouge accessible dans le menu PDG, cachée lorsque le compteur vaut zéro; elle est alimentée sans rechargement.
- Correction des URL utilisées par les boutons Accepter, Refuser et Demander une correction : elles pointaient vers des routes inexistantes. Elles appellent maintenant les routes serveur déjà présentes.
- Ajout de l’action Suspendre, avec motif obligatoire et permissions `merchants.suspend` côté serveur.
- Pas de table parallèle ni de migration : les statuts existants des comptes marchands, la table `venues` et `audit_log` restent la source persistante de l’historique.
- Version du cache statique PWA incrémentée à `md-v9`; les ressources d’administration correspondantes sont ajoutées au précache.

## Vérifications

- Tests ciblés SSE/droits/routes : **2 réussis, 0 échec**.
- Parcours navigateur Playwright : connexion PDG, badge initial à 1, nouvelle inscription faisant passer le badge à 2 sans rechargement, validation ramenant le badge à 1; **0 erreur JavaScript**.
- Suite complète PostgreSQL : **361 réussis, 0 échec**.
- Contrôle de santé public effectué sur le domaine visible dans la capture : l’API répond `ok: true`, environnement production, migration 028 à jour et cache `md-v8` au moment du contrôle. Ce contrôle n’est pas un déploiement ni une validation complète des parcours protégés.

## Sécurité et déploiement

Aucune donnée de production n’a été modifiée et aucun déploiement n’a été effectué. Les tests utilisent uniquement la base jetable `mikedigital_test`, recréée par les helpers de test.

Les changements du présent lot sont dans le workspace local; ils ne sont pas encore inclus dans l’archive de déploiement livrée précédemment.

## État des autres demandes

Ce rapport ne déclare pas les modules 2 à 12 terminés. Ils nécessitent des lots distincts et des tests propres. L’audit initial indique notamment :

- Annonces : base existante (brouillon/publication/archivage, texte/image, marchands/gestionnaires/établissements), mais pas encore le centre publicitaire/campagnes/formats/statistiques décrit.
- Quotas : limites transactionnelles existantes pour gérants généraux et serveurs; pas de quota de comptes Marchand par établissement.
- Maintenance générale, stock de réserve/achats/fournisseurs, attribution des tables aux serveurs et consignation : non présents dans le schéma actuel.
- Tableau de bord : il précède déjà « Commandes »; le libellé et la personnalisation du total encaissé restent à faire. La définition du paiement « Servie » doit être raccordée sans double comptabilisation.
- Numérotation des tables à deux chiffres : helper et migration déjà présents.
- PWA : manifest, service worker et invite d’installation Chromium existent; les instructions iOS et une invite dans les espaces du personnel restent à compléter.
- Recherche dans `src/` et `public/` : aucune chaîne « Rakesh » trouvée. Le nom dans `qr-rakesh.oymiketech.com` est un nom d’hôte, à changer dans le DNS/hébergeur, pas dans le code de l’interface.
