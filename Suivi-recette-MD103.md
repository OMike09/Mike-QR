# MD103 — point de recette intermédiaire

**Statut : non livrable, non déployé.** Essais sur PostgreSQL local avec données fictives uniquement.

| Contrôle exécuté | Résultat observé |
|---|---|
| API avec deux Gestionnaires et un PDG | Créations rattachées au bon Gestionnaire, compte PDG hors portefeuille, liste et totaux isolés, accès direct et mutation croisés refusés, réattribution PDG effective. |
| Demandes et historique | Cas de lecture vérifiés par API avec deux portefeuilles. |
| Photos | Deux JPEG reçus et enregistrés en WebP 1280 × 960, sans EXIF, sous 220 000 octets chacune ; troisième image et contenu invalide rejetés. Accès direct vérifié avant et après attribution. |
| Interface Chromium | À 390 px : choix du compte, ajout, suppression, remplacement, aperçu et inscription avec deux photos. À 1280 px : image de la fiche, attribution PDG puis filtre de la liste. |

La première passe élargie a donné 102 tests réussis sur 121. Plusieurs scénarios utilisaient l’ancienne règle : un Gestionnaire pouvait traiter une inscription non attribuée. Ces scénarios sont en cours d’adaptation et une nouvelle exécution est lancée. La migration historique 068 a été réintégrée depuis MD96 ; une recette cumulative dédiée reste à effectuer.

### Contrôles restant avant livraison
- Vérifier tous les accès aux commandes, stocks, QR, comptes, messages et notifications, dont les flux ouverts et les écritures concurrentes lors d’une réattribution.
- Contrôler le rétro-rattachement depuis des données historiques, le détail créateur/responsable, les filtres et exports, ainsi que les cas zéro et une photo et tous les formats annoncés.
- Terminer l’audit des profils et interfaces, des rechargements, des doubles clics, de l’actualisation, des journaux et des non-régressions MD96 à MD102. Les vérifications Chromium ci-dessus ne valent pas pour tous les appareils ni pour la production.

### Dernière passe ciblée — réussie
Le test `49-perimetres-photos` a été étendu et rejoué : filtre combiné (responsable, période, marchand, statut), date invalide, créateur distinct du responsable dans les données, export CSV borné au portefeuille. Après réattribution, accès inversés par API pour les commandes, notifications, stocks, fiche du compte et contacts de messagerie. Un flux de commandes ouvert au nom de l’ancien Gestionnaire s’est fermé au battement suivant. Ce test ne couvre pas encore les écritures concurrentes ni la livraison d’une notification réelle.

### Passe complémentaire
- QR : un QR public témoin est visible dans le bon portefeuille avant et après transfert ; la révocation directe hors portefeuille est refusée.
- Messagerie : envoi et lecture autorisés avant transfert, message masqué et nouvel envoi refusé pour l’ancien responsable après transfert ; envoi autorisé au nouveau.
- Alertes de rupture : création et lecture d’une alerte en base pour le gestionnaire habilité avant transfert, puis d’une seconde pour son successeur. L’ancien historique privé n’est pas recopié vers le nouveau. Cela ne valide pas la réception Web Push sur appareil réel.
- Mise à niveau 069 → 070 : un rattachement corroboré repris ; dossiers PDG, sans preuve et avec preuves contradictoires laissés non attribués. Une seconde exécution n’applique rien.
- PWA : 10 tests réussis sur 10, dont le non-stockage des API et le changement de version du cache.
- Une passe complète après corrections tourne sur une base jetable ; aucun bilan final ne peut encore être donné. Les journaux sont dans `mikedigital/preuves/md103/`.

## Bilan de la passe automatisée complète

**430 réussis sur 430, aucun échec ni test ignoré** (`mikedigital/preuves/md103/audit-apres-corrections.log`). La première passe complète avait relevé six échecs : attentes de migration et de version PWA obsolètes, configuration de la base de recette et de l’utilisateur de restauration, et restriction excessive sur la consultation des comptes avec permission déléguée. Le contrôle des comptes a été corrigé en filtrant les résultats par portefeuille plutôt qu’en bloquant toute lecture.

La recette ciblée enrichie a ensuite réussi **2 tests sur 2** (`recette-ciblee-finale.log`) : inscription sans photo, avec un PNG, avec un WebP, avec deux JPEG et refus du troisième ; dans le scénario concurrent de changement de statut, l’écriture de l’ancien gestionnaire a attendu le verrou, puis a été refusée après validation du transfert, et le statut est resté inchangé. Ce résultat ne prouve pas la même propriété pour toutes les autres écritures.

Chromium à **1280 px et 390 px** : les deux Gestionnaires ont été testés séparément sur la liste et par ouverture directe de la fiche ; seul le Gestionnaire affecté voit les photos, même après rechargement, et il n’a pas le formulaire de réattribution. Le PDG a été testé sur la réattribution et le filtre sur ordinateur ; l’inscription et les aperçus ont été testés en vue mobile (`recette-navigateur.log`).

**Décision de livraison : pas de colis final.** Le passage de la suite automatisée ne remplace pas l’audit exhaustif de tous les boutons et parcours de chaque profil. Restent notamment la matrice de navigation complète sur ordinateur et téléphone, le Web Push sur appareil et la vérification des autres écritures simultanées lors d’un transfert. Aucun déploiement effectué.

### Contrôle complémentaire des écritures sur les comptes
L’audit a relevé que plusieurs actions de la rubrique Comptes vérifiaient encore le portefeuille avant la transaction d’écriture. Le contrôle du rattachement est désormais répété sous verrou pour la modification du compte, le changement de statut, la révocation de sessions et les deux parcours de réinitialisation. La recette ciblée repasse (2/2) et prouve que l’ancienne session ne peut pas modifier le nom d’un compte après un transfert concurrent. Une nouvelle passe complète est lancée après ce correctif (`audit-verrous-comptes.log`) ; le précédent 430/430 ne porte pas sur cette dernière modification.

### Matrice de connexion par profil et contrôle QR supplémentaire
- **18 parcours Chromium réussis** (9 profils × 2 largeurs) : PDG, Gestionnaire, Marchand, Gérant, Serveur, Serveuse, Fournisseur, Organisateur OgEvent et Agent. Chaque parcours a vérifié la connexion, l’arrivée dans l’espace attendu et le rechargement sans erreur JavaScript non interceptée ni HTTP 5xx. Ce contrôle n’est pas un test de tous les boutons (`audit-profils-chromium.log`).
- La révocation d’un QR public contrôle désormais le portefeuille sous verrou dans la même transaction que l’écriture. La recette ciblée passe **2/2** : le Gestionnaire hors portefeuille est refusé et le Gestionnaire désormais responsable peut effectivement rendre le QR inactif (`recette-apres-verrous-qr.log`).
- Le Web Push sur appareil réel n’a pas été exécuté : il nécessite une préproduction HTTPS configurée pour l’envoi et un appareil abonné. Ne pas assimiler les alertes vérifiées en base à des notifications reçues par le système du téléphone.

### Web Push simulé et routes du PDG
- Le moteur Web Push a été exécuté avec un transport simulé : l’envoi est destiné au premier Gestionnaire avant le transfert, puis au nouveau responsable. L’abonnement devenu hors périmètre est supprimé et son établissement n’est plus retourné par la configuration. La recette ciblée donne **2/2** (`recette-web-push-simule.log`). Aucun service Push externe ni téléphone réel n’a été sollicité.
- **40 ouvertures réussies dans Chromium**, soit les 20 routes du menu PDG à 1280 et 390 px, avec contrôle du rendu, des erreurs du navigateur et des HTTP 5xx. Les 18 connexions par profil ont aussi été rejouées dans cette exécution. Les routes ont été ouvertes par URL interne : ce contrôle ne vaut pas validation de chaque bouton ni de tous les formulaires (`audit-navigation-pdg.log`).

### Dernier résultat et décision
- La suite complète après verrouillage des comptes est terminée : **430/430**, zéro échec et zéro ignoré (`audit-verrous-comptes.log`). Les changements apportés ensuite ne doivent pas tous être réputés couverts par cette passe.
- L’ancienne route directe de génération d’un QR d’activation ne vérifiait pas le dossier en plus de la permission. Elle refuse désormais un Gestionnaire habilité mais hors portefeuille ; le test dédié confirme un HTTP 404 et la recette ciblée repasse **2/2** (`recette-activation-directe.log`).
- Les 20 liens du menu PDG ont été activés **par clic à 1280 px et par toucher à 390 px**, avec ouverture du menu mobile : **40/40**. Les 18 parcours de connexion et rechargement repassent dans le même script (`audit-clics-pdg.log`).
- **Décision : non-livraison.** Reste à vérifier la réception Push sur appareil dans une préproduction HTTPS autorisée et à achever la matrice d’interactions des autres espaces (pas seulement connexion et rechargement). Ne pas présenter le dossier comme un colis final ni déployer en production.

## Résultat définitif de la suite automatisée sur le dernier état
**430/430 réussis, zéro échec, zéro ignoré**, code de sortie 0 (`mikedigital/preuves/md103/audit-dernier-etat.log`). Cette passe inclut les derniers correctifs QR, les verrous Comptes, la vérification d’accès à l’ancienne route d’activation et le Web Push simulé. Le contrôle sur téléphone n’a pas été déclaré réussi : l’utilisateur a choisi de le réaliser et le résultat observé n’a pas encore été communiqué. La matrice d’interactions exhaustives hors menu PDG reste également ouverte. Aucune livraison finale ni aucun déploiement.

### Menus Marchand et Équipe
**90 contrôles de routes réussis** sur les menus visibles des profils Marchand, Gérant, Serveur et Serveuse à 1280 et 390 px (`audit-menus-metier.log`). Le script a vérifié l’ouverture des rubriques par leur lien interne et l’absence d’erreur de rendu, d’exception JavaScript ou de HTTP 5xx. Il a rejoué les 40 clics du menu PDG et les 18 connexions/rechargements. Une ouverture de rubrique ne constitue pas une recette exhaustive de ses opérations. Le résultat Web Push sur téléphone demeure non communiqué ; aucun colis final ni déploiement.

### Décision de livraison — non validée
Le résultat de la recette locale est **430/430** au dernier état. L’utilisateur a confirmé que l’essai Web Push sur téléphone **n’a pas été effectué**. Il reste distinct de la simulation serveur, qui a réussi. Les interactions non couvertes par la matrice de navigation restent également ouvertes. Conformément à la consigne de ne pas livrer avant l’audit complet : **pas de ZIP final et pas de déploiement**. Le protocole `Recette-appareil-MD103.md` est prêt pour la reprise de l’essai.

### Portail Fournisseur
Sur un compte lié à un profil Fournisseur fictif, la recette Chromium à 1280 et 390 px a vérifié le chargement des livraisons, l’ouverture de la messagerie et le retour aux livraisons, sans exception JavaScript ni HTTP 5xx (`audit-fournisseur.log`). Pas d’envoi de message ni de modification d’offre dans ce scénario. Aucun nouveau résultat sur appareil réel.

### OgEvent — Organisateur avec événement réel de recette
Organisation fictive soumise et approuvée via API, puis événement sélectionné dans Chromium. **22 activations réussies** (11 onglets à 1280 px et à 390 px), dont QR, agents et activité, paramètres, repas, boissons et entrées/sorties. Le test vérifie l’activation et le rendu des onglets, sans écrire via leurs formulaires (`audit-ogevent-interactions.log`). Le résultat Web Push physique n’est pas disponible et la décision de non-livraison est maintenue.

## Clôture de la recette locale
À la demande de l’utilisateur, la recette locale est close sur le périmètre effectivement exécuté. Résultat : **430 tests automatisés réussis sur 430** sur le dernier état, sans échec ni test ignoré. Contrôles navigateur documentés : 18 parcours de connexion et rechargement, 40 clics/touchers PDG, 90 ouvertures de rubriques Marchand/Équipe, parcours Fournisseur à deux largeurs et 22 activations d’onglets Organisateur OgEvent. Le Web Push simulé est validé pour le scénario de réattribution ; le Web Push sur appareil réel et les opérations non exercées par les scénarios navigateur ne sont pas validés. Cette clôture partielle ne constitue pas une autorisation de livraison ni de déploiement. Aucun ZIP final créé et aucun déploiement effectué.
