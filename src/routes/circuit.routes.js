'use strict';

// ============================================================================================
// ROUTES DU CIRCUIT SIMPLIFIÉ — trois étapes, aucun formulaire d'encaissement.
//
//   GET  /api/venues/:venueId/circuit                  les trois listes + compteurs en un appel
//   POST /api/venues/:venueId/circuit/:orderId/accepter
//   POST /api/venues/:venueId/circuit/:orderId/servir
//   POST /api/venues/:venueId/circuit/:orderId/annuler
//   GET  /api/venues/:venueId/circuit/compteurs        le badge du menu, seul
//
// Ces routes s'ajoutent aux anciennes : aucune n'est supprimée, les écrans existants continuent
// de fonctionner pendant la transition. Le contrôle d'accès réutilise `venues.getVenueOr404`,
// qui vérifie une permission NOMMÉE — jamais un rôle écrit en dur.
// ============================================================================================

const { unauthorized, forbidden, badRequest, notFound } = require('../http/http');

function registerCircuitRoutes(app, { venues, circuit, workspace }) {
  const access = (context) => context.auth?.access || null;

  const besoin = (context, permission) => {
    if (!context.auth) throw unauthorized();
    if (context.auth.access.mustChangePassword) {
      throw forbidden('Votre mot de passe doit être changé avant de continuer.', 'PASSWORD_CHANGE_REQUIRED');
    }
    if (permission && !context.auth.access.can(permission)) {
      throw forbidden(`Permission manquante : ${permission}.`, 'MISSING_PERMISSION');
    }
    return context.auth.access;
  };

  /** Résout « CMD-00012 » ou un identifiant technique. Le personnel lit des numéros, pas des UUID. */
  const commandeId = async (venueId, valeur) => {
    const texte = String(valeur || '');
    if (/^[0-9a-f-]{36}$/i.test(texte)) return texte;
    if (/^(?=.*[a-z])(?=.*[0-9])[a-z0-9]{8}$/i.test(texte)) {
      const { rows } = await app.pool.query('SELECT id FROM orders WHERE venue_id=$1 AND reference=$2', [venueId, texte.toUpperCase()]);
      if (!rows.length) throw notFound('Commande introuvable dans cet établissement.', 'ORDER_NOT_FOUND');
      return rows[0].id;
    }
    const trouve = texte.match(/^(?:CMD-)?(\d{1,9})$/i);
    if (!trouve) throw badRequest('Identifiant de commande invalide.', 'ORDER_ID');
    const { rows } = await app.pool.query(
      'SELECT id FROM orders WHERE venue_id = $1 AND order_number = $2', [venueId, Number(trouve[1])]);
    if (!rows.length) throw notFound('Commande introuvable dans cet établissement.', 'ORDER_NOT_FOUND');
    return rows[0].id;
  };

  // ------------------------------------------------------------------ lecture : les trois vues
  app.get('/api/venues/:venueId/circuit', async (context) => {
    besoin(context, 'orders.view');
    const venue = await venues.getVenueOr404(access(context), context.params.venueId, 'orders.view');
    const etape = String(context.query.get('etape') || 'nouvelle');
    const [lignes, compteurs] = await Promise.all([
      circuit.lignes({ venueId: venue.id, etape }),
      circuit.compteurs(venue.id),
    ]);
    return { data: { etape, commandes: lignes, compteurs } };
  });

  // ------------------------------------------------------------------ « Servies » : le jour ou l'historique
  // La troisième vue montre le jour par défaut. Le même chemin, avec `?jour=2025-11-30`, permet de
  // relire une journée passée SANS toucher aux commandes : c'est de la consultation.
  app.get('/api/venues/:venueId/circuit/servies', async (context) => {
    besoin(context, 'orders.view');
    const venue = await venues.getVenueOr404(access(context), context.params.venueId, 'orders.view');
    const jour = String(context.query.get('jour') || '').trim();
    if (jour && !/^\d{4}-\d{2}-\d{2}$/.test(jour)) {
      throw badRequest('Date attendue au format AAAA-MM-JJ.', 'DATE');
    }
    const [liste, compteurs] = await Promise.all([
      circuit.servies({ venueId: venue.id, jour: jour || null, timezone:venue.timezone }),
      circuit.compteurs(venue.id),
    ]);
    context.res.setHeader("Cache-Control","no-store");
    if(workspace&&!(await workspace.cashRights(access(context),venue)).daily){liste.total=null;liste.reçus=null;}
    return { data: { ...liste, compteurs } };
  });

  // Le badge du menu : appelé depuis TOUTES les pages, il doit rester très léger.
  app.get('/api/venues/:venueId/circuit/compteurs', async (context) => {
    besoin(context, 'orders.view');
    const venue = await venues.getVenueOr404(access(context), context.params.venueId, 'orders.view');
    return { data: await circuit.compteurs(venue.id) };
  });

  // ------------------------------------------------------------------ actions
  const action = (nom, permission, methode) => {
    app.post(`/api/venues/:venueId/circuit/:orderId/${nom}`, async (context) => {
      besoin(context, permission);
      const venue = await venues.getVenueOr404(access(context), context.params.venueId, permission);
      const orderId = await commandeId(venue.id, context.params.orderId);
      const acteurId = context.auth.access.userId;
      const resultat = await methode({ venueId: venue.id, orderId, acteurId, motif: context.body?.motif });
      return { data: {
        commande: resultat.order, deja: resultat.deja,
        compteurs: await circuit.compteurs(venue.id),
      } };
    });
  };

  action('accepter', 'orders.accept', circuit.accepter);
  action('servir', 'orders.update_status', circuit.servir);
  action('annuler', 'orders.cancel', circuit.annuler);
}

module.exports = { registerCircuitRoutes };
