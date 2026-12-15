# Colis 61 — Corrections hôtellerie

À appliquer après le colis 60. Le ZIP ne contient qu’un remplacement applicatif : `src/routes/hotel.routes.js`. Aucun changement de base, de front-end, de cache ou de paiement. Sauvegarder la version actuelle de ce fichier et redémarrer le serveur après remplacement. Ne pas écraser d’éventuels changements hôteliers plus récents non présents dans le cumul local.

- Le QR d’une chambre archivée répond « QR hôtel introuvable » : un QR imprimé ancien ne résout plus cette chambre. Les chambres actives ne changent pas.
- La consultation du numéro privé après ressaisie du mot de passe propriétaire répond explicitement avec `Cache-Control: no-store`. La séparation et la limitation des tentatives restent inchangées.

Recette : sept validations ciblées (capacité, supplément, confidentialité, vigile, QR archivé), puis arrivée depuis Réservations avec Chromium et PostgreSQL : refus trop tôt, refus si séjour terminé ou chambre en nettoyage, arrivée valide et persistance de la chambre occupée.

Cette correction ciblée ne certifie pas l’ouverture générale. Notifications sur appareils réels, disponibilité immédiate avec blocage futur et restauration représentative restent à qualifier. Aucun déploiement effectué.
