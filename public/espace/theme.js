/* Couleurs de l'espace marchand.
   RÈGLE : le marchand ne choisit PAS ses couleurs. Les variables viennent de la charte du PDG
   (public/charte.js), chargée depuis le serveur. Ce fichier ne garde que le nom de l'ambiance
   historique, pour les écrans qui l'affichent (« thème de votre vitrine » a disparu).

   Il existait trois thèmes choisis librement (vert_blanc, noir_or, blanc_bleu) : ils sont
   neutralisés. La fonction `appliquer` refuse volontairement de changer les couleurs. */

window.THEMES = (() => {
  'use strict';
  const DEFINITIONS = {};

  function appliquer() {
    // Volontairement vide : les couleurs sont imposées par la charte centrale.
    if (window.CHARTE) window.CHARTE.charger();
  }

  return { DEFINITIONS, appliquer, imposee: true };
})();
