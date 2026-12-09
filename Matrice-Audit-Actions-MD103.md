# MD103 — Audit des actions, reprise

Une ouverture d’écran ne valide pas ses commandes. Chaque résultat ci-dessous correspond à une action réellement déclenchée dans Chromium, sur PostgreSQL de test.

| Écran / profil | Action | Vérification | Résultat |
|---|---|---|---|
| Inscription, visiteur, 390 px | Choisir Compte Marchand | Le formulaire devient accessible | Réussi |
| Inscription, visiteur, 390 px | Ajouter, supprimer et remplacer une photo | Apparition ou disparition de l’aperçu, puis deux photos persistées | Réussi |
| Inscription, visiteur, 390 px | Activer deux fois Envoyer | Une seule requête POST, un établissement et deux photos en base | Réussi |
| Fiche marchand, PDG, 1280 px | Enregistrer puis Annuler | Aucune requête de rattachement, attribution inchangée en base | Réussi |
| Fiche marchand, PDG, 1280 px | Confirmer deux fois le rattachement | Une seule requête PUT, responsable correct en base, une trace d’audit, valeur conservée après rechargement | Réussi |
| Fiche marchand, Gestionnaires, 390 et 1280 px | Accéder à la fiche et aux photos | Seul le Gestionnaire affecté les voit ; le formulaire de changement ne lui est pas proposé | Réussi |
| Autres actions et combinaisons de profils / formats | Boutons, formulaires et états restants | À auditer individuellement | Non testé dans cette passe |

Preuve : `mikedigital/preuves/md103/audit-actions-inscription-rattachement.log`. Les autres résultats locaux restent dans `Suivi-recette-MD103.md`. Pas de modification du code applicatif pendant cette passe. Pas de validation de livraison ni de déploiement.

## Fiche Marchand PDG, actions de statut (Chromium 1280 px)

| Action | Résultat constaté après correction |
|---|---|
| Refuser | Motif obligatoire, état `refused` en base |
| Remettre en attente | État `pending` en base sans contourner le refus |
| Valider | État `active` en base |
| Suspendre | Motif obligatoire, état `suspended` en base |
| Réactiver | État `active` en base |
| Supprimer (archivage) | État `archived`, date d’archivage, ligne conservée, retour à la liste sans erreur JS |

Le premier essai a reproduit un 409 au clic « Revalider l’inscription » sur un dossier refusé. L’interface propose désormais la transition autorisée vers « En attente », suivie d’une validation distincte. Les boutons doublons non conditionnés par les permissions ont été retirés. L’archivage réussi renvoie à la liste sans relire la fiche archivée. Preuves : `mikedigital/preuves/md103/audit-actions-statuts-{initial,corrige}.log` et `regression-actions-statuts.log` (20/20). Le ZIP de préproduction antérieur ne contient pas cette correction ; aucun déploiement effectué.

## Liste et création Marchands, PDG 1280 px
Nouveau marchand, Annuler, Créer (double activation), Filtrer (recherche sans résultat, statut En attente), recharger, Réinitialiser et Ouvrir : scénario Chromium réussi. La création produit une seule requête et un compte persisté en attente, non attribué. Correction : le formulaire annonçait à tort un compte immédiatement utilisable ; il précise maintenant que la validation est nécessaire. Le bouton de création ignore un second envoi pendant la requête. Preuve `mikedigital/preuves/md103/audit-actions-creation-filtres.log`. La version du cache est passée à `md-v103.2`. Aucun déploiement ; ZIP antérieur inchangé.
