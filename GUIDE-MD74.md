# Mike Digital + OgEvent — md-v74
Archive cumulative, sans secrets. Sauvegarder PostgreSQL, vérifier la restauration, déployer sur une copie de recette avant toute production. Installer `npm ci --omit=dev`, lancer `npm start` avec les variables existantes (ne pas faire tourner TOKEN_SECRET sans plan de migration). Vérifier `/api/health` : cache md-v74, migration 59. Ne jamais lancer la recette sur une base à conserver.

## Parcours et limites
- Inscription distincte OgEvent et Marchant. Le bloc PDG affiche les demandes OgEvent en attente à l’ouverture du tableau ; ce n’est pas un push. Approbation/refus auditée. Remettre le code de 6 chiffres au demandeur sur un canal vérifié, avec son identifiant. Aucun envoi automatique externe.
- Code initial : 30 minutes, usage unique, 3 erreurs par code et plafond IP. Le formulaire dédié est accessible depuis la connexion. Mot de passe personnel : 6 chiffres à la création ou au remplacement ; les anciens mots de passe restent acceptés. Conserver la limitation des essais et préférer un second facteur en production pour les comptes sensibles (non inclus).
- Agents : plafond initial de deux agents distincts avec une affectation active, réglable par le PDG. Les nouveaux agents reçoivent un ID court ; ils activent leur accès par un jeton distinct avant de se connecter par identifiant et mot de passe. Les anciennes affectations ne sont pas supprimées. Suivi et messagerie : rafraîchissement toutes les quatre secondes, non push. Les catégories séparées permettent de suivre plusieurs prestations ; pas de quantité multiple native pour une même catégorie, ni d’autorisation d’entrée individuelle dédiée ajoutée par cette révision.
- Les scans sur appareils physiques et les notifications natives ne sont pas certifiés. Aucun déploiement effectué.

## Preuves de recette
- `preuves/OGEVENT-MD74-FINAL.txt` : 428/428 sur PostgreSQL, dont migrations, authentification, quota en concurrence, identité et révocation des agents, permissions de scan et messagerie bilatérale.
- `preuves/OGEVENT-MD74-INSCRIPTIONS-UI.txt` : Chromium 390/1280, séparation des formulaires, demande OgEvent, validation PDG, connexion initiale et refus d’accès aux données privées Marchant. La validation commerciale est couverte côté API dans la suite, pas dans ce scénario navigateur.
- Le rendu du badge de messagerie et des écrans d’activité n’a pas fait l’objet d’une recette navigateur exhaustive.
