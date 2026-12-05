# Mike Digital · OgEvent — md-v69

Ce colis complète le projet Mike Digital, base `md-v67`. La migration additive `052_ogevent.sql` ajoute deux rôles et des tables propres aux événements. Elle ne modifie pas les QR existants des marchands. Ne jamais lancer les tests contre une base à conserver : les outils de recette recréent le schéma `public`.

## Mise en préproduction GitHub / Render

1. Sauvegarder la base PostgreSQL et vérifier la restauration sur une base indépendante. Noter le commit actif et garder les secrets hors GitHub.
2. Extraire le colis à la racine d’une branche de recette. Le build est `npm ci --omit=dev`, le lancement `npm start`. Conserver les variables existantes, notamment `TOKEN_SECRET` : il sert à chiffrer les QR OgEvent réimprimables. Ne pas le faire tourner sans procédure dédiée de réémission ou migration des QR.
3. Sur la copie de base, vérifier la migration 52 et le cache `md-v69` avec `/api/health`. Si la migration n’est pas appliquée au démarrage, utiliser `npm run migrate` dans l’environnement de recette. Ne pas supprimer ou retoucher les anciennes migrations.
4. Ouvrir **Administration → Tous les Comptes → Créer un compte OgEvent**. Communiquer le code hors canal public. L’organisateur le saisit sur `/reinitialiser/`, crée son mot de passe puis se connecte. Le PDG peut consulter événements et historiques ; les changements opérationnels restent réservés à l’organisateur.
5. Créer un événement, ajouter les prestations dans **Paramètres**, puis générer les cartes dans **Générer les QR Codes**. Le lot accepte jusqu’à 1 000 participants ; des lots successifs n’écrasent pas les anciens QR. Pour le PDF, choisir « Imprimer / Enregistrer en PDF » puis la destination PDF du navigateur. Le téléchargement individuel est proposé en SVG.
6. Dans **Mes Agents**, créer ou affecter un compte et choisir les postes. Autoriser la caméra sur le site HTTPS, ou rechercher par nom/référence. Tester les trois modes d’accès, un QR perdu puis remplacé et une distribution concurrente avant un vrai événement.
7. Aucun déploiement n’a été fait. Si le code doit être retiré, garder les tables OgEvent pour préserver l’historique. Ne pas supprimer ces tables ni restaurer aveuglément une sauvegarde ancienne après une activité réelle.

## Contrôles réalisés

- `preuves/OGEVENT-RECETTE-COMPLETE.txt` : non-régression PostgreSQL avec la migration 052 et le scénario OgEvent.
- `preuves/OGEVENT-NAVIGATEUR.txt` : Chromium à 390 px, flux vidéo simulé injectant un QR réellement généré, décodage jsQR, écran limité au poste repas, état distinct repas/boisson, service, recherche, cartes et génération PDF.
- Les tests API décodent 100 SVG, vérifient les 100 identifiants, la concurrence entre deux sessions, le refus du mauvais poste, le refus d’un QR étranger, inconnu ou remplacé, les entrées et réentrées, les chiffres et l’historique. Les corrections de prestations sont motivées et auditées ; aucune correction n’est permise à un agent ordinaire.

## Limites et recette terrain

- Caméra physique, scan de cartes imprimées, retour sonore réel sur iPhone et Android, et qualité de lecture dans des conditions de faible lumière : **non certifiés**. Autorisation caméra et hauteurs d’écran doivent être testées sur les appareils du site.
- **En ligne uniquement.** L’écran n’annonce jamais une distribution acceptée sans confirmation serveur. En cas de perte du réseau, revenir à la fiche pour vérifier l’état avant de servir.
- Tableau de bord actualisé toutes les quatre secondes ; ce n’est pas un canal push. Historique exporté en CSV ; PDF produit par la boîte d’impression du navigateur, non par un téléchargement PDF serveur autonome.
- Le QR est un titre au porteur : une copie est scannable, mais ne permet pas une double prestation ni une double entrée. Pour identifier physiquement le titulaire, l’agent doit contrôler sa référence ou son nom selon la procédure de l’événement.
- OgEvent utilise les comptes et sessions communs, mais n’ouvre pas la messagerie des établissements ni des notifications spécifiques aux événements. Le tableau d’activité OgEvent reste séparé des établissements. Les permissions opérationnelles se règlent par poste et événement.
