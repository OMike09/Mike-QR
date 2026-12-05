# Mike Digital + OgEvent · md-v70
Colis cumulatif complet. Après sauvegarde PostgreSQL, déployer sur une branche de recette. Vérifier `/api/health` : `md-v70`, migration 53 (`053_ogevent_organizations.sql`). Suivre le guide OgEvent existant pour GitHub/Render, en utilisant ces nouveaux numéros. Aucun déploiement effectué.

- Administration : retrait de la classe CSS de pastille flottante du lien Messages.
- Consignations : retrait en rouge, formulaire regroupé, nom et WhatsApp facultatifs. Les mêmes données de dépôt et de retrait restent utilisées.
- QR publics et tables : essai de logo plus grand avec contrôle de décodage et repli progressif.
- OgEvent : création de structure dédiée puis validation PDG depuis la fiche du compte. Les organisateurs qui ont déjà des événements les conservent. Le rôle n'hérite pas des droits Marchand.

Preuves de cette version : 38 tests ciblés PostgreSQL (`preuves/QRIA-MD70-CIBLES.txt`) et scénario OgEvent avec Chromium (`preuves/QRIA-MD70-OGEVENT.txt`). Ces preuves ne certifient pas le parcours navigateur complet de création et de validation de la structure, le reçu et le dépôt sans coordonnées dans l’interface, ni le positionnement du badge dans tous les menus. Scanner sur appareils physiques et tester l’impression avant usage. Les anciennes preuves portent sur leurs révisions respectives.
