/* ============================================================================================
   CONVENTION CENTRALISÉE DES INTITULÉS — MikeDigital (Point 8).
   --------------------------------------------------------------------------------------------
   Règle obligatoire :
     • Majuscule initiale pour les noms, verbes d'action et adjectifs importants.
     • Articles, prépositions, conjonctions, déterminants possessifs internes et adverbes courts
       en minuscules lorsqu'ils ne commencent pas l'intitulé (ou un segment après « — » / « : »).
     • Préfixes élidés (« l' », « d' », « qu' », « s' », « n' ») en minuscule à l'intérieur d'un
       intitulé, suivis d'une majuscule sur le nom important (« Paramètres de l'Interface Client »,
       « Demande d'Inscription », « Offres d'Approvisionnement »).
     • Sigles et graphies officielles préservés (« QR », « PDG », « PDF », « CSV », « FCFA »,
       « PWA », « WhatsApp », « Servi(es) », « Payé(es) »).
   ============================================================================================ */

(function initIntitules(racine) {
  'use strict';

  const MOTS_MINUSCULES = new Set([
    // Articles & contractés
    'le', 'la', 'les', 'un', 'une', 'de', 'du', 'des', 'au', 'aux',
    // Prépositions
    'à', 'avec', 'pour', 'dans', 'sur', 'en', 'sans', 'par', 'chez', 'vers',
    'sous', 'entre', 'contre', 'avant', 'après', 'depuis', 'pendant', 'selon', 'dès',
    // Conjonctions
    'et', 'ou', 'ni', 'mais', 'car', 'donc', 'or', 'comme', 'si', 'que', 'quand',
    // Adverbes courts & déterminants internes
    'ne', 'pas', 'non', 'plus', 'très', 'bien', 'déjà', 'encore', 'tout', 'toute', 'tous', 'toutes',
    'mon', 'ma', 'mes', 'ton', 'ta', 'tes', 'son', 'sa', 'ses', 'notre', 'nos', 'votre', 'vos', 'leur', 'leurs',
    'ce', 'cet', 'cette', 'ces',
  ]);

  const MOTS_FIXES = new Map([
    ['qr', 'QR'],
    ['pdg', 'PDG'],
    ['pdf', 'PDF'],
    ['csv', 'CSV'],
    ['fcfa', 'FCFA'],
    ['xof', 'XOF'],
    ['eur', 'EUR'],
    ['usd', 'USD'],
    ['pwa', 'PWA'],
    ['https', 'HTTPS'],
    ['sse', 'SSE'],
    ['api', 'API'],
    ['sms', 'SMS'],
    ['whatsapp', 'WhatsApp'],
    ['mikedigital', 'MikeDigital'],
    ['servi(es)', 'Servi(es)'],
    ['payé(es)', 'Payé(es)'],
    ['paye(es)', 'Payé(es)'],
  ]);

  const ELISIONS = ['l’', "l'", 'd’', "d'", 'qu’', "qu'", 's’', "s'", 'n’', "n'", 'j’', "j'", 'c’', "c'"];

  function majusculeInitiale(mot) {
    if (!mot) return mot;
    const bas = mot.toLowerCase();
    if (MOTS_FIXES.has(bas)) return MOTS_FIXES.get(bas);
    return bas.charAt(0).toUpperCase() + bas.slice(1);
  }

  function formaterMot(motBrut, estPremier) {
    if (!motBrut) return motBrut;
    // Préserver la ponctuation englobante éventuelle : parenthèses, guillemets, « + »
    const match = /^([+(«"']*)(.*?)([)»"',.;:!?]*)$/.exec(motBrut);
    if (!match) return motBrut;
    const [, prefixe, coeur, suffixe] = match;
    if (!coeur) return motBrut;

    const bas = coeur.toLowerCase();
    if (MOTS_FIXES.has(bas)) {
      return prefixe + MOTS_FIXES.get(bas) + suffixe;
    }

    // Codes alphanumériques mixtes (ex. TABLE 01, K8P4M2Q7) : ne pas altérer s'il contient un chiffre
    if (/[0-9]/.test(coeur)) {
      return motBrut;
    }

    // Élisions françaises : d'Inscription, l'Interface, d'Approvisionnement
    for (const el of ELISIONS) {
      if (bas.startsWith(el) && bas.length > el.length) {
        const reste = coeur.slice(el.length);
        const elFormate = estPremier ? (el.charAt(0).toUpperCase() + el.slice(1)) : el.toLowerCase();
        return prefixe + elFormate + majusculeInitiale(reste) + suffixe;
      }
    }

    // Mots composés avec trait d'union (ex. Tableau-de-Bord ou Sous-Total)
    if (coeur.includes('-') && coeur.length > 1) {
      const parties = coeur.split('-').map((p, idx) => formaterMot(p, estPremier && idx === 0));
      return prefixe + parties.join('-') + suffixe;
    }

    if (!estPremier && MOTS_MINUSCULES.has(bas)) {
      return prefixe + bas + suffixe;
    }

    return prefixe + majusculeInitiale(coeur) + suffixe;
  }

  /**
   * Applique la règle typographique officielle MikeDigital à un intitulé.
   * @param {string} texte
   * @returns {string}
   */
  function formaterIntitule(texte) {
    if (typeof texte !== 'string') return '';
    const propre = texte.trim().replace(/\s+/g, ' ');
    if (!propre) return '';

    const jetons = propre.split(' ');
    let debutDeSegment = true;
    const resultat = jetons.map((jeton) => {
      if (['—', '–', ':', '·', '/', '|', '→'].includes(jeton)) {
        debutDeSegment = true;
        return jeton;
      }
      const out = formaterMot(jeton, debutDeSegment);
      debutDeSegment = /[:—–/|]$/.test(jeton);
      return out;
    });
    return resultat.join(' ');
  }

  /** Dictionnaire canonique partagé par tous les espaces (PDG, Gestionnaire, Marchand, Équipe, Fournisseur, Client). */
  const INTITULES = Object.freeze({
    // Navigation & Rubriques communes
    TABLEAU_DE_BORD: 'Tableau de Bord',
    MON_ETABLISSEMENT: 'Mon Établissement',
    CATEGORIES: 'Catégories',
    MES_PRODUITS: 'Mes Produits',
    MES_TABLES: 'Mes Tables',
    TABLES_NON_ATTRIBUEES: 'Tables non Attribuées',
    STATISTIQUES_SCANS: 'Statistiques de Scans',
    COMMANDES: 'Commandes',
    NOUVELLE_COMMANDE: 'Nouvelle Commande',
    NOUVELLES_COMMANDES: 'Nouvelles Commandes',
    COMMANDES_ACCEPTEES: 'Commandes Acceptées',
    SERVI_ES: 'Servi(es)',
    PAYE_ES: 'Payé(es)',
    HISTORIQUE_COMMANDES: 'Historique des Commandes',
    HISTORIQUE_VENTES: 'Historique des Ventes',
    HISTORIQUE_PAIEMENTS: 'Historique des Paiements',
    HISTORIQUE_LIVRAISONS: 'Historique des Livraisons',
    MON_EQUIPE: 'Mon Équipe',
    QR_PUBLIC_MENU: 'QR Public du Menu',
    STOCKS_ET_DEPENSES: 'Stocks et Dépenses',
    GESTION_STOCKS: 'Gestion des Stocks',
    DEPENSES: 'Dépenses',
    MON_FOURNISSEUR: 'Mon Fournisseur',
    GESTION_FOURNISSEURS: 'Gestion des Fournisseurs',
    ESPACE_FOURNISSEUR: 'Espace Fournisseur',
    OFFRES_APPROVISIONNEMENT: 'Offres d’Approvisionnement',
    CONSIGNATION: 'Consignation',
    MESSAGES: 'Messages',
    PARAMETRES: 'Paramètres',
    SERVICE_COMMANDES: 'Service des Commandes',
    PARAMETRES_INTERFACE_CLIENT: 'Paramètres de l’Interface Client',
    NOTIFICATIONS_NOUVELLES_COMMANDES: 'Notifications des Nouvelles Commandes',
    DEMANDE_INSCRIPTION: 'Demande d’Inscription',
    DEMANDES_INSCRIPTION: 'Demandes d’Inscription',
    MARCHANDS: 'Marchands',
    GESTIONNAIRES: 'Gestionnaires',
    TOUS_LES_COMPTES: 'Tous les Comptes',
    QUOTAS_PERSONNEL: 'Quotas de Personnel',
    MAINTENANCE: 'Maintenance',
    QR_ET_SCANS: 'QR Codes et Scans',
    HISTORIQUE_ACTIVITES: 'Historique des Activités',
    APPARENCE: 'Apparence',
    MON_COMPTE: 'Mon Compte',

    // Boutons d'action unifiés
    ACCEPTER: 'Accepter',
    SERVIR: 'Servir',
    ANNULER: 'Annuler',
    ENVOYER_MA_COMMANDE: 'Envoyer ma Commande',
    AJOUTER_AU_PANIER: 'Ajouter au Panier',
    SUIVRE_MA_COMMANDE: 'Suivre ma Commande',
    SE_CONNECTER: 'Se Connecter',
    SE_DECONNECTER: 'Se Déconnecter',
    NOUVEAU_MESSAGE: 'Nouveau Message',
    BOITE_RECEPTION: 'Boîte de Réception',
    MESSAGES_ENVOYES: 'Messages Envoyés',
    CONVERSATIONS: 'Conversations',
    CONSIGNER_PRODUITS: 'Consigner des Produits',
    CONSIGNER_MONNAIE: 'Consigner de la Monnaie',
    RETIRER_CONSIGNATION: 'Retirer une Consignation',
  });

  const exportation = { formaterIntitule, INTITULES, MOTS_MINUSCULES };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exportation;
  }
  if (racine) {
    racine.INTITULES = INTITULES;
    racine.formaterIntitule = formaterIntitule;
  }
})(typeof window !== 'undefined' ? window : globalThis);
