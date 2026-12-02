'use strict';

/**
 * LES QUATRE NIVEAUX DE STOCK, ET CE QUE LIT LE CLIENT.
 *
 * Règle unique, appliquée par le serveur (le navigateur ne décide jamais du message) :
 *
 *   stock > seuil faible ........ « 20 disponibles »            (normal)
 *   stock ≤ seuil faible ........ « Plus que 3 disponibles »    (faible)
 *   stock ≤ seuil dernières ..... « Dernières unités »          (critique)
 *   stock = 0 ................... « Produit momentanément indisponible » (épuisé)
 *
 * Les seuils viennent du PRODUIT (réglés par le marchand), avec les valeurs de la plateforme en
 * repli. Les messages personnalisés du marchand remplacent le texte par défaut, jamais le niveau :
 * un produit épuisé reste épuisé même si le marchand a écrit « Dernières unités ».
 *
 * Fonctions pures : testables sans base, et utilisées par le serveur ET par les contrôles.
 */

const NIVEAUX = {
  normal: { niveau: 'normal', etiquette: 'disponible' },
  faible: { niveau: 'faible', etiquette: 'stock_faible' },
  critique: { niveau: 'critique', etiquette: 'dernieres_unites' },
  epuise: { niveau: 'epuise', etiquette: 'epuise' },
};

const MESSAGES = {
  faible: (restant) => (restant === 1 ? 'Plus qu’1 disponible' : `Plus que ${restant} disponibles`),
  critique: () => 'Dernières unités disponibles',
  epuise: () => 'Produit momentanément indisponible',
};

/**
 * @param {object} p
 * @param {number} p.stock        quantité restante (entier ≥ 0)
 * @param {number} [p.seuilFaible]      seuil « stock faible » (produit, sinon plateforme)
 * @param {number} [p.seuilCritique]    seuil « dernières unités »
 * @param {string|null} [p.messageFaible]
 * @param {string|null} [p.messageCritique]
 * @param {string|null} [p.messageEpuise]
 * @param {boolean} [p.messagesAutorises]  le PDG autorise-t-il les messages du marchand ?
 * @returns {{niveau:string, etiquette:string, message:string, restant:number, commandable:boolean}}
 */
function niveauStock({
  stock,
  seuilFaible = 5,
  seuilCritique = 2,
  messageFaible = null,
  messageCritique = null,
  messageEpuise = null,
  messagesAutorises = true,
}) {
  const restant = Math.max(0, Math.trunc(Number(stock) || 0));
  const faible = Math.max(0, Math.trunc(Number(seuilFaible) || 0));
  const critique = Math.max(0, Math.min(Math.trunc(Number(seuilCritique) || 0), faible));

  const libre = (texte, defaut) => {
    const propre = messagesAutorises && typeof texte === 'string' ? texte.trim() : '';
    return propre || defaut;
  };

  if (restant <= 0) {
    return {
      ...NIVEAUX.epuise,
      message: libre(messageEpuise, MESSAGES.epuise()),
      restant,
      commandable: false,
    };
  }
  // Un seuil à 0 signifie « niveau désactivé » : on ne descend pas dans ce niveau.
  if (critique > 0 && restant <= critique) {
    return {
      ...NIVEAUX.critique,
      message: libre(messageCritique, MESSAGES.critique()),
      restant,
      commandable: true,
    };
  }
  if (faible > 0 && restant <= faible) {
    const defaut = MESSAGES.faible(restant);
    return {
      ...NIVEAUX.faible,
      message: libre(messageFaible, defaut),
      restant,
      commandable: true,
    };
  }
  return {
    ...NIVEAUX.normal,
    message: restant === 1 ? 'Dernier disponible' : `${restant} disponibles`,
    restant,
    commandable: true,
  };
}

module.exports = { niveauStock, NIVEAUX, MESSAGES };
