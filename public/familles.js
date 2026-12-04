/* ============================================================================================
   FAMILLES DE NAVIGATION — Intitulés Uniformisés (Point 8) & Architecture Restructurée
   --------------------------------------------------------------------------------------------
   Règle typographique appliquée partout :
   Majuscule aux mots principaux ; minuscule aux articles, prépositions et conjonctions courtes
   (de, du, des, à, au, aux, en, par, pour, sur, avec, et, ou, le, la, les, l’, d’) sauf en tête.
   « Service des Commandes » est désormais intégré dans « Paramètres » (Point 1A).
   « Annonces et messages » est remplacé par « Messages » (Point 1C).
   ============================================================================================ */

window.FAMILLES = {
  /* ------------------------------------------------------------------ PDG / Gestionnaire */
  administration: [
    { cle: 'vue-generale', titre: 'Vue Générale', vues: ['tableau-de-bord'] },
    { cle: 'comptes', titre: 'Comptes et Partenaires', vues: ['marchands', 'demandes', 'fournisseurs', 'gestionnaires', 'comptes', 'compte-fiche'] },
    { cle: 'plateforme', titre: 'Gestion de la Plateforme', vues: ['consignations-admin', 'qr-publics', 'qr', 'quotas', 'maintenance'] },
    { cle: 'activites', titre: 'Activités et Audit', vues: ['historique'] },
    { cle: 'communication', titre: 'Communication', vues: ['messages', 'annonces'] },
    { cle: 'apparence', titre: 'Apparence', vues: ['apparence'] },
    { cle: 'parametres', titre: 'Paramètres et Sécurité', vues: ['parametres', 'mon-compte'] },
  ],

  /* ------------------------------------------------------------------ Espace Marchand */
  marchand: [
    { cle: 'pilotage', titre: 'Pilotage', vues: ['tableau-de-bord'] },
    { cle: 'service', titre: 'Service et Salle', vues: ['commandes', 'historique', 'tables', 'tables-stats', 'consignations'] },
    { cle: 'carte', titre: 'Carte et Menu', vues: ['etablissement', 'categories', 'produits'] },
    { cle: 'approvisionnement', titre: 'Stocks et Fournisseurs', vues: ['stocks', 'mon-fournisseur'] },
    { cle: 'communication', titre: 'Communication', vues: ['messages'] },
    { cle: 'acces', titre: 'Accès et Équipe', vues: ['equipe', 'qr-public'] },
    { cle: 'reglages', titre: 'Réglages', vues: ['parametres', 'compte'] },
  ],

  /* ------------------------------------------------------------------ Espace du Personnel */
  equipe: [
    { cle: 'service', titre: 'Service et Salle', vues: ['commandes', 'historique', 'tables', 'tables-stats', 'consignations'] },
    { cle: 'approvisionnement', titre: 'Stocks et Fournisseurs', vues: ['stocks', 'mon-fournisseur'] },
    { cle: 'communication', titre: 'Communication', vues: ['messages'] },
    { cle: 'equipe', titre: 'Équipe', vues: ['equipe'] },
    { cle: 'reglages', titre: 'Réglages', vues: ['parametres', 'compte', 'qr-public'] },
  ],
};

window.grouperEnFamilles = function grouperEnFamilles(rubriques, familles) {
  const parCle = new Map(rubriques.map((r) => [r.cle, r]));
  const utilisees = new Set();
  const groupes = familles.map((famille) => {
    const membres = famille.vues.map((cle) => parCle.get(cle)).filter(Boolean);
    membres.forEach((r) => utilisees.add(r.cle));
    return { ...famille, rubriques: membres };
  }).filter((g) => g.rubriques.length);

  const orphelines = rubriques.filter((r) => !utilisees.has(r.cle));
  if (orphelines.length) groupes.push({ cle: 'autres', titre: 'Autres Rubriques', rubriques: orphelines });
  return groupes;
};
