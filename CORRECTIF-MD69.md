# Mike Digital complet · md-v69

Ce colis cumulatif corrige les écarts de md-v67 et conserve OgEvent. Il inclut les migrations jusqu’à 052. Depuis md-v67, appliquer 052 sur une copie de préproduction ; depuis md-v68, ce correctif n’ajoute aucune migration. Suivre OGEVENT-DEPLOIEMENT.md pour la sauvegarde et le déploiement ; la version attendue ici est md-v69.

- Sécurité : les commandes de changement de statut de Tous les Comptes et Équipe ne peuvent plus réactiver ni requalifier un blocage pour trois échecs. Utiliser le code temporaire autorisé. L’interface n’affiche plus une durée de verrouillage trompeuse.
- QR : interrupteur dans Marchand → Paramètres ; aperçu via QR Public. Persistance de l’interrupteur testée sur le serveur de recette.
- Client : la taille enregistrée se propage sur une page visible sans rechargement, par vérification toutes les 5 secondes et au retour au premier plan.
- Fournisseur : menu latéral sur ordinateur, navigation compacte sur téléphone ; le badge garde le nombre de messages non lus face à Messages.
- Comptes : les comptes supprimés sont explicitement exclus des lectures Équipe concernées. Le profil reste désidentifié pour conserver les références nécessaires ; un propriétaire doit être transféré avant suppression. Les anciennes pièces ou journaux ne sont pas réécrits.

Recette de cette révision : 66 tests ciblés PostgreSQL réussis (`preuves/QRIA-CORRECTIF-COMPLET-MD69.txt`) ; six profils en Chromium pour badge et révocation (`preuves/QRIA-MD69-BADGES.txt`) ; réglage QR dans Paramètres, persistance, décodage et texte sans rechargement, 320 à 1280 px (`preuves/QRIA-MD69-QR-ACTUALISATION.txt`). Les 427 tests du rapport OgEvent concernent le précédent md-v68, pas l’intégralité de cette révision.

Non certifié : Safari/iPhone réel avec retour arrière, scan physique iPhone/Android sur papier et contrôle exhaustif des listes ou références historiques de comptes. Aucun déploiement ni écriture production.
