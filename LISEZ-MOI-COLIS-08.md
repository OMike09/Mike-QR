# Klean Services — colis cumulatif n°8

## Ce que contient le ZIP

Les sources de l’application (serveur, interface, migrations, tests, scripts et modèles d’environnement), les ajouts hôtel des colis antérieurs, et les mécanismes de contrôle des sessions, de mise à jour des vues et de personnalisation du QR. Le rapport de recette et son journal se trouvent dans ce colis. Pas de base réelle, secrets, dépendances installées ou données d’hôtel de démonstration.

## Contrôles à faire avant mise en production

1. Travailler sur un **environnement de préproduction**, avec une sauvegarde PostgreSQL vérifiée et une copie contrôlée des données. Comparer les fichiers avec la révision effectivement déployée avant fusion, notamment si le dépôt a reçu d’autres modifications depuis le colis n°7. Ne pas écraser des modifications propres à la production.
2. Installer avec `npm ci`. Conserver les secrets existants du site dans le gestionnaire de secrets. Vérifier `PUBLIC_BASE_URL` : il doit désigner le domaine HTTPS destiné aux clients. Ne pas remplacer la configuration réelle par les exemples.
3. Appliquer les migrations avec `npm run migrate` dans l’environnement cible, ou laisser l’application les appliquer au démarrage si le déploiement utilise ce mode. Vérifier `/api/health` : schéma attendu **083**, cache statique **md-v104.59**. Ne jamais exécuter les tests contre la base de production : les tests réinitialisent leur schéma.
4. En préproduction, faire le test manuel avec deux téléphones, puis scanner le QR hôtelier affiché à l’écran et le QR imprimé. Vérifier aussi le partage d’image natif sur les navigateurs ciblés.

## Où trouver les nouveautés

- **Administration → fiche d’un Marchant ou Gestionnaire → Appareils et sessions.** Le réglage s’applique aux nouvelles connexions. Baisser le quota ne ferme pas brutalement les sessions existantes : utiliser Révoquer pour un appareil perdu. Un Gestionnaire doit recevoir le droit « Gérer les appareils des Marchants attribués » et ne peut agir que sur les comptes Marchants de son portefeuille.
- **Hôtellerie → Mon Hôtel** pour modifier le logo et la photo de couverture. **Paramètres → Personnalisation du QR général** pour choisir l’image, tester l’aperçu et enregistrer. L’adresse visée par le QR général ne change pas. Un QR imprimé reste utilisable ; réimprimer pour changer son apparence.
- **Inscription** : choix **Compte OgEvent** puis **Compte Marchant**, sans déplacement de ces deux accès.
