# Preuves de lecture des QR codes — phase 4

Ce document consigne **ce qui a réellement été vérifié** pour les QR codes, et ce qui ne l'a pas été.
Il ne remplace pas un scan physique par un appareil photo.

## 1. Le générateur de QR est conforme

Le QR est produit par `src/modules/qr/encodeur.js`, écrit pour cette application (aucune dépendance
ajoutée : le projet ne dépend que de `pg` et `bcryptjs`).

| Contrôle | Méthode | Résultat |
|---|---|---|
| Matrice identique à une implémentation de référence | comparaison module par module avec `qrcode@1.5.4` (outil de vérification, non installé en production), masque par masque, sur plusieurs URL | **0 module différent** |
| Code de format (niveau + masque) | comparaison des 40 combinaisons (L/M/Q/H × 8 masques) avec la table BCH de référence | conforme |
| Code de correction d'erreurs | vecteur normatif « HELLO WORLD » version 1-M : 10 octets de contrôle attendus | identiques |
| Cohérence de la zone de données | contrôle interne : nombre de modules libres = codets × 8 + bits de bourrage, pour les 40 combinaisons de versions 1 à 10 | 40/40 |
| Décodage effectif des images produites | `jsQR` (décodeur indépendant) sur des PNG générés, 60 URL aléatoires | **60/60 décodées, contenu exact** |
| Décodage après impression simulée | rendu de la planche PDF en image, décodage OpenCV | planche finale **5/5 pages à 150 dpi et 5/5 à 300 dpi** (la planche est régénérée à chaque recette : le nombre de pages suit le nombre de tables) |
| Résistance à la réduction | même image à 1024, 225 puis 180 px de côté, décodage OpenCV | décodée aux trois tailles |

## 2. Ce que contient un QR

- Une seule adresse : `https://mikedigital.com/q/<10 caractères>`.
- **Aucune donnée personnelle**, aucun UUID, aucun numéro de table, aucun nom de client.
- Le code public est tiré au hasard dans un alphabet sans caractères ambigus
  (`abcdefghijkmnpqrstuvwxyz23456789`), soit 30^10 ≈ 5,9 × 10^14 combinaisons.
- Le serveur refuse de démarrer en production si `PUBLIC_BASE_URL` contient une adresse
  d'hébergement technique (`onrender.com`, `localhost`, IP…).

## 3. Ce qui n'a pas été fait

- **Aucun scan physique** avec un téléphone sur un QR imprimé sur papier : les vérifications
  ci-dessus portent sur les images et le PDF produits, décodés par logiciel.
- Aucun test sur les imprimantes réelles de l'établissement (qualité du papier, encres).
- Le décodeur OpenCV peut être **mis en échec par la résolution de rendu** : sur une planche de
  11 pages générée pendant les essais, une page n'était pas relue à 150 dpi alors qu'elle l'était à
  72, 100, 200, 300 et 600 dpi, et que son texte et son QR étaient corrects. C'est un défaut
  d'échantillonnage du décodeur (le pas des modules tombe mal à cette résolution), pas un QR faux.
  Un lecteur de téléphone travaille sur une image de plusieurs milliers de pixels. C'est néanmoins
  une raison de plus de faire le scan papier avant la mise en service.

## 4. Ce qu'il faut faire avant la mise en service

1. Imprimer la planche PDF, la poser sur une table, scanner avec deux téléphones différents
   (Android et iPhone) et vérifier que le numéro affiché est le bon.
2. Vérifier la lisibilité à la distance d'usage (QR de 8 cm minimum recommandé sur une table).
3. Contrôler qu'aucune affiche de l'ancienne application ne reste en salle (leurs anciens liens
   ne sont pas repris).
