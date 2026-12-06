# Mike Digital — correctif MD79

**Base :** MD78, migration 060. **Cible :** migration 067. Ce ZIP est un différentiel pour le dépôt, pas une sauvegarde ni une archive autonome. Rien n’a été déployé.

## Appliquer sur une branche
1. Sauvegarder PostgreSQL et les médias persistants ; vérifier la restauration sur une préproduction isolée. Vérifier que la base du dépôt est bien MD78 et que `npm run migrate:status` indique 060.
2. À la racine du dépôt, appliquer `git apply --check /chemin/MD79.diff` puis `git apply /chemin/MD79.diff`. Ne pas copier de fichiers `.env` et ne pas réinitialiser la base.
3. `npm ci`, puis `npm run migrate` sur la préproduction sauvegardée. Vérifier `npm run migrate:status`, les connexions, le QR, les paiements et les permissions. **Ne jamais exécuter les suites de test avec l’URL de production** : elles recréent le schéma public.
4. Ne promouvoir en production qu’après validation des contrôles restants ci-dessous. En cas de retour arrière, comparer versions applicative et SQL et utiliser le plan de restauration validé ; ne pas appliquer des DROP manuels.

## Changements
- Encaissements locaux, historique et filtres par date, détail par produit et part des remboursements, réglages séparés jour/cumul et rafraîchissement du tableau de bord. Les tables n’exposent plus les champs de dette ; les paiements et les commandes sont préservés.
- Crédits multi-lignes, droits de création/lecture/remboursement, référence de remboursement, verrou de solde et protection contre les doublons. Consignations libres avec unités suivies et rotation du code lors d’un retrait partiel autorisé.
- QR Gallerie officielle et modération PDG, images mutualisées, produits et ajout en série, cadrage réglable. La suppression de la bibliothèque ne désactive pas une ancienne référence déjà publique.
- Popularité exclusive et par catégorie ; compte de ventes non exposé. Réglages de vocabulaire PDG/établissement, application au panier QR, au détail des commandes du personnel et aux postes Repas/Boissons d’OgEvent.
- Stocks et Dépenses regroupe vente, réserve, achats et rapport ; conditionnements, dépense calculée depuis la réception, catégories de dépenses, justificatifs et journalisation. Annonces retirées des écrans et routes dédiées, Messages conservé. Les migrations historiques ne sont pas supprimées.

## Migrations ajoutées
061 visibilité des encaissements ; 062 crédits ; 063 popularité ; 064 galerie ; 065 conditionnements et nature des dépenses ; 066 vocabulaire ; 067 cadrage. Les scripts ajoutent des structures ; ils ne réinitialisent pas les historiques.

## Contrôles et limites
- Suite PostgreSQL isolée : 425/427 sur la révision testée ; deux anciennes assertions (nom de base et champs de dette) ont ensuite été corrigées, et le rejeu ciblé a donné 42/42. Pas de prétention à une suite complète entièrement verte sur le ZIP final.
- PostgreSQL ciblé : 5/5 crédits, galerie, cadrage, popularité et droits d’encaissement ; 10/10 approvisionnements/dépenses. Les exécutions portent sur différentes révisions successives, ne pas additionner ces compteurs.
- Chromium : menu à 320/390/1280 px, paramètres et ouverture des parcours Crédit et Stocks et Dépenses. Aucun appareil physique iPhone/Android, scan physique, Safari Retour ou push natif testé pour cette livraison.
- Les 47 vérifications d’acceptation ne sont pas toutes attestées. En particulier, restent à vérifier exhaustivement : les anciens accès financiers, les dépenses par membre (les droits existants `stock.purchase` contrôlent encore le rapport et la saisie), les privilèges sur tous les parcours, et la couverture du vocabulaire au-delà des écrans cités. La galerie personnelle reste le choix d’un fichier sur l’appareil dans le formulaire simple, pas une bibliothèque d’établissement réutilisable. Pas d’interface de correction exceptionnelle des remboursements ni de reçu PDF distinct. Ne pas considérer le correctif comme une validation intégrale de la demande initiale.
