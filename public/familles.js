/* ============================================================================================
   FAMILLES DE NAVIGATION — source unique (§7 de l'intervention complémentaire).
   --------------------------------------------------------------------------------------------
   Un menu qui grossit devient illisible. Chaque interface regroupe donc ses rubriques en
   FAMILLES, avec un titre visible. Ce fichier ne contient que la STRUCTURE : il ne décide pas
   qui voit quoi (les droits restent vérifiés par le serveur et par l'interface appelante).

   Règle de lisibilité : au-delà de 7 rubriques, on ne cherche plus, on survole. Les familles
   sont donc peu nombreuses et nommées par ce que l'utilisateur VEUT faire, pas par technique.
   ============================================================================================ */

window.FAMILLES = {
  /* ------------------------------------------------------------------ PDG / Gestionnaire : 7 familles */
  administration: [
    { cle: 'vue-generale', titre: 'Vue générale', vues: ['tableau-de-bord'] },
    { cle: 'comptes', titre: 'Comptes et utilisateurs', vues: ['marchands', 'demandes', 'gestionnaires', 'comptes', 'compte-fiche'] },
    { cle: 'plateforme', titre: 'Gestion de la plateforme', vues: ['qr-publics', 'qr', 'quotas', 'maintenance'] },
    { cle: 'activites', titre: 'Activités et commandes', vues: ['historique'] },
    { cle: 'communication', titre: 'Communication', vues: ['annonces'] },
    { cle: 'apparence', titre: 'Apparence', vues: ['apparence'] },
    { cle: 'parametres', titre: 'Paramètres et sécurité', vues: ['parametres', 'mon-compte'] },
  ],

  /* ------------------------------------------------------------------ Marchand */
  marchand: [
    // Le tableau de bord précède bien Commandes, conformément au parcours demandé.
    { cle: 'pilotage', titre: 'Pilotage', vues: ['tableau-de-bord'] },
    { cle: 'service', titre: 'Service', vues: ['commandes', 'service-reglages', 'historique', 'tables', 'tables-stats', 'consignations'] },
    { cle: 'carte', titre: 'Carte et menu', vues: ['etablissement', 'categories', 'produits'] },
    { cle: 'approvisionnement', titre: 'Stocks', vues: ['stocks', 'depenses', 'approvisionnement'] },
    { cle: 'communication', titre: 'Communication', vues: ['annonces'] },
    { cle: 'acces', titre: 'Accès et équipe', vues: ['equipe', 'qr-public'] },
    { cle: 'reglages', titre: 'Réglages', vues: ['parametres', 'compte'] },
  ],

  /* ------------------------------------------------------------------ Gérant / Serveur (espace équipe) */
  equipe: [
    { cle: 'service', titre: 'Service', vues: ['commandes', 'service-reglages', 'historique', 'tables', 'tables-stats', 'consignations'] },
    { cle: 'approvisionnement', titre: 'Stocks', vues: ['stocks', 'depenses', 'approvisionnement'] },
    { cle: 'communication', titre: 'Communication', vues: ['annonces'] },
    { cle: 'equipe', titre: 'Équipe', vues: ['equipe'] },
    // Le titre de famille ne répète jamais le libellé d'une rubrique (« Mon compte » / « Mon compte »).
    { cle: 'reglages', titre: 'Réglages du compte', vues: ['compte', 'qr-public', 'parametres'] },
  ],
};

/**
 * Regroupe une liste de rubriques selon les familles d'un profil.
 * Toute rubrique non déclarée n'est PAS perdue : elle atterrit dans une famille « Autres ».
 * C'est volontaire — un oubli de déclaration ne doit jamais faire disparaître un écran.
 */
window.grouperEnFamilles = function grouperEnFamilles(rubriques, familles) {
  const parCle = new Map(rubriques.map((r) => [r.cle, r]));
  const utilisees = new Set();
  const groupes = familles.map((famille) => {
    const membres = famille.vues.map((cle) => parCle.get(cle)).filter(Boolean);
    membres.forEach((r) => utilisees.add(r.cle));
    return { ...famille, rubriques: membres };
  }).filter((g) => g.rubriques.length);

  const orphelines = rubriques.filter((r) => !utilisees.has(r.cle));
  if (orphelines.length) groupes.push({ cle: 'autres', titre: 'Autres', rubriques: orphelines });
  return groupes;
};
