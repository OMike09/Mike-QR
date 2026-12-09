'use strict';

// ============================================================================================
// QR D'ACTIVATION — routes d'administration et routes publiques.
//
// Administration (permission merchants.activation, ou PDG) :
//   GET    /api/admin/merchants/:id/activation      état, historique des codes
//   POST   /api/admin/merchants/:id/activation      générer (renvoie jeton + code de secours UNE fois)
//   POST   /api/admin/merchants/:id/activation/revoke
//   POST   /api/admin/merchants/:id/activation/suspend
//   GET    /api/admin/merchants/:id/activation/qr.svg   QR imprimable (contient le code public seul)
//
// Public (aucune session) :
//   GET  /api/public/activation/:code          l'état du code, sans rien révéler du marchand
//   POST /api/public/activation/:code/verify   consomme le code : QR + code secret + mot de passe
// ============================================================================================

const { unauthorized, forbidden, badRequest } = require('../http/http');
const { encoder } = require('../modules/qr/encodeur');
const { versSvg } = require('../modules/qr/rendu');

const {manager,verifierMarchand}=require('../modules/admin/merchant-scope');

function registerActivationRoutes(app, { activation, config }) {
  const acteur = (context) => ({
    userId: context.auth.access.userId,
    displayName: context.auth.access.displayName,
    roles: context.auth.access.roles,
  });
  const besoin = (context) => {
    if (!context.auth) throw unauthorized();
    // Le PDG passe par construction ; un gestionnaire doit détenir merchants.activation.
    if (!context.auth.access.can('merchants.activation')) {
      throw forbidden('Permission manquante : merchants.activation.', 'MISSING_PERMISSION');
    }
    return context.auth.access;
  };
  const url = (code) => `${config.publicBaseUrl.replace(/\/$/, '')}/activation/${code}`;
  const svg = (code) => versSvg(encoder(url(code), { niveau: 'M' }), { taillePixels: 320, marge: 3, titre: 'QR d’activation du marchand' });

  // ------------------------------------------------------------------ administration
  app.get('/api/admin/merchants/:merchantId/activation', async (context) => {
    const access=besoin(context);
    if(manager(access))await verifierMarchand(app.pool,context.params.merchantId,access);
    return { data: await activation.fiche({ merchantId: context.params.merchantId }) };
  });

  app.post('/api/admin/merchants/:merchantId/activation', async (context) => {
    const access = besoin(context);
    if(manager(access))await verifierMarchand(app.pool,context.params.merchantId,access);
    const resultat = await activation.generer({
      merchantId: context.params.merchantId,
      venueId: (context.body || {}).venueId || null,
      actor: acteur(context), ip: context.ip, requestId: context.requestId,
      motif: (context.body || {}).motif || '',
    });
    return { data: { ...resultat, qrSvg: svg(resultat.publicCode) }, status: 201 };
  });

  app.post('/api/admin/merchants/:merchantId/activation/revoke', async (context) => {
    const access=besoin(context);
    if(manager(access))await verifierMarchand(app.pool,context.params.merchantId,access);
    return { data: await activation.revoquer({
      merchantId: context.params.merchantId,
      codeId: (context.body || {}).codeId || null,
      motif: (context.body || {}).motif || '',
      actor: acteur(context), ip: context.ip, requestId: context.requestId }) };
  });

  app.post('/api/admin/merchants/:merchantId/activation/suspend', async (context) => {
    const access=besoin(context);
    if(manager(access))await verifierMarchand(app.pool,context.params.merchantId,access);
    return { data: await activation.suspendre({
      merchantId: context.params.merchantId, motif: (context.body || {}).motif || '',
      actor: acteur(context), ip: context.ip, requestId: context.requestId }) };
  });

  /**
   * QR affichable et imprimable. Le SVG ne contient QUE le code public : le code secret n'est
   * jamais dans l'image. Aucun droit supplémentaire n'est nécessaire au-delà de la vue.
   */
  app.get('/api/admin/merchants/:merchantId/activation/qr.svg', async (context) => {
    const access=besoin(context);
    if(manager(access))await verifierMarchand(app.pool,context.params.merchantId,access);
    const { courant } = await activation.fiche({ merchantId: context.params.merchantId });
    if (!courant) throw badRequest('Aucun code d’activation à afficher pour ce marchand.', 'NO_ACTIVE_CODE');
    return { data: { svg: svg(courant.public_code), code: courant.public_code,
      expiresAt: courant.expires_at, url: url(courant.public_code) } };
  });

  // ------------------------------------------------------------------ public
  app.get('/api/public/activation/:code', async (context) => ({
    data: await activation.verifier({ publicCode: context.params.code, ip: context.ip }),
  }));

  app.post('/api/public/activation/:code/verify', async (context) => {
    const corps = context.body || {};
    return { data: await activation.activer({
      publicCode: context.params.code,
      secret: corps.secret,
      password: corps.password,
      ip: context.ip, userAgent: context.userAgent || '', requestId: context.requestId,
    }) };
  });
}

module.exports = { registerActivationRoutes };
