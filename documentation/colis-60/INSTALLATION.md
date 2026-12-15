# Colis 60 — Audit ciblé : cadeaux, droits et suivi

Installer sur le colis 59 (migration 118). Sauvegarder la base, appliquer la migration 119, puis déployer ensemble `src/` et `public/`. Cache `md-v105.35`.

- L’image est désormais rattachée au gain lors de son attribution. Modifier ou retirer la sélection de la campagne ne change plus les gains précédents. La migration reprend l’image actuellement sélectionnée pour les gains existants ; elle ne peut pas reconstruire leurs anciennes images. Une photo dépubliée ou supprimée dans QR Galerie n’est plus servie.
- Une image n’est plus servie via l’URL publique des cadeaux tant qu’aucun gain associé n’a été gratté. Après ce premier grattage, cette URL reste une URL d’image publique ; elle ne contient aucun identifiant de commande ni de client.
- Le suivi limité actualise son statut sans reconstruire l’écran à chaque requête. Les restrictions du colis 59 restent inchangées, notamment pour les commandes créées auparavant.

Recette intégrée fournie : création et rejeu de commande, suivi protégé, refus d’accès à l’historique et à la galerie pour un utilisateur extérieur au lieu, refus de modifier la photo pour une serveuse autorisée à personnaliser la carte, cadeau au troisième paiement, image conservée après changement de campagne, image absente avant grattage, grattage et validation unique. Test sur PostgreSQL local et Chromium.

Ce lot ne qualifie pas l’hôtellerie, les notifications sur écran verrouillé, la restauration des sauvegardes ni les autres rôles de la plateforme. Aucun déploiement ni paiement électronique.
