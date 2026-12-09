# MD103 — Colis de code pour préproduction uniquement

Cette archive contient les sources applicatives complètes, les migrations et le verrou npm de la version **testée localement**. Ce n’est pas un patch à copier à l’aveugle en production : des modifications spécifiques à votre installation pourraient être écrasées. Le colis d’audit est séparé.

1. Dans une branche ou un dossier de préproduction, sauvegardez et comparez votre code avant de reprendre `src/`, `public/`, `package.json` et `package-lock.json`. Conservez votre configuration propre ; n’écrasez pas votre `.env`. Utilisez une base PostgreSQL de préproduction distincte avec une sauvegarde restaurable. Vérifiez la cible de `DATABASE_URL` avant toute migration.
2. Installez les dépendances avec `npm ci` sur Node.js **20.9 ou supérieur** (recette : 20.20.2). Sharp doit se charger sur l’environnement cible.
3. Avec la configuration de préproduction, lancez `npm run migrate:status` puis `npm run migrate`. Les migrations 068, 069 et 070 sont incluses ; le moteur décide lesquelles sont déjà appliquées. Ne modifiez ni l’historique des migrations ni les rattachements à la main. En cas d’écart ou d’erreur, arrêtez-vous et conservez le journal.
4. Démarrez avec `npm start` et vérifiez `/api/health`. Rejouez l’attribution, les accès croisés, les QR, l’inscription et le protocole Web Push. La suite `node --test --test-concurrency=1 test/*.test.js` doit être exécutée uniquement avec `DATABASE_URL_TEST` pointant vers une **base jetable** : les tests recréent le schéma et détruisent ses données.
5. En cas de problème, arrêtez la préproduction et restaurez ensemble les sources précédentes et la sauvegarde de base si nécessaire. Ne retirez pas manuellement les colonnes ou les photos. N’appliquez pas le colis en production avant validation.

**Résultat local : 430/430.** Le Web Push est vérifié avec un transport simulé, pas sur un téléphone réel. Certains boutons et formulaires n’ont pas été exercés. Voir le rapport pour les limites exactes. Aucun déploiement n’est effectué par ce colis.
