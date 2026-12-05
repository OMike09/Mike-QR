'use strict';

// ============================================================================================
// CONTRÔLE DES COMPTES (phase 6.5, point 1) — administration.
//
// Toutes les routes exigent `accounts.view` / `accounts.edit`… mais le PDG passe par construction
// (voir `need`). Un gestionnaire ne peut agir que dans la portée de ses droits : la vérification
// est faite dans le service, pas seulement ici.
// ============================================================================================

const { forbidden } = require('../http/http');

function registerAccountsRoutes(app, { accounts }) {
  /** Garde commune : le PDG passe toujours, un gestionnaire doit détenir la permission nommée. */
  function need(context, permission) {
    const access = context.auth?.access;
    if (!access) throw forbidden('Authentification requise.', 'UNAUTHENTICATED');
    if (access.isPlatformAdmin) return access;
    if (!access.can(permission)) throw forbidden(`Permission manquante : ${permission}.`, 'MISSING_PERMISSION');
    return access;
  }

  const acteur = (context) => ({
    userId: context.auth.access.userId,
    displayName: context.auth.access.displayName || '',
    isPlatformAdmin: Boolean(context.auth.access.isPlatformAdmin),
    roles: context.auth.access.roles || [],
  });

  // ------------------------------------------------------------------ lecture
  app.get('/api/admin/accounts', async (context) => {
    need(context, 'accounts.view');
    const q = context.query;
    return {
      data: {
        comptes: await accounts.lister({
          recherche: q.get('recherche') || q.get('search') || '',
          role: q.get('role') || '',
          statut: q.get('statut') || q.get('status') || '',
          limite: q.get('limite') || q.get('limit') || 200,
          decalage: q.get('decalage') || q.get('offset') || 0,
        }),
        roles: accounts.ROLES_GERES,
      },
    };
  });

  app.get('/api/admin/accounts/:id', async (context) => {
    need(context, 'accounts.view');
    return { data: await accounts.detail(context.params.id) };
  });

  app.get('/api/admin/accounts/:id/historique', async (context) => {
    need(context, 'accounts.view');
    return { data: await accounts.historique(context.params.id, { limite: context.query.get('limit') || 100 }) };
  });

  // ------------------------------------------------------------------ écriture
  app.post('/api/admin/accounts/:id/supprimer',async context=>{
    if(!context.auth?.access?.isPlatformAdmin)throw forbidden('Action réservée au PDG.');
    return {data:await accounts.supprimer({compteId:context.params.id,motif:context.body?.motif,confirmation:context.body?.confirmation,actor:acteur(context)})};
  });

  app.patch('/api/admin/accounts/:id', async (context) => {
    need(context, 'accounts.edit');
    return {
      data: await accounts.modifier({
        compteId: context.params.id,
        champs: context.body || {},
        actor: acteur(context),
        requestId: context.requestId,
        ip: context.ip,
      }),
    };
  });

  app.post('/api/admin/accounts/:id/code-acces', async context => {
    need(context,'accounts.reset_password');
    context.res?.setHeader?.('Cache-Control','no-store');
    return {data:await accounts.emettreCodeAcces({compteId:context.params.id,actor:acteur(context),motif:context.body?.motif})};
  });

  app.post('/api/admin/accounts/:id/reinitialiser', async (context) => {
    need(context, 'accounts.reset_password');
    // Le mot de passe provisoire n'est jamais mis en cache par un intermédiaire.
    context.res?.setHeader?.('Cache-Control', 'no-store');
    return {
      data: await accounts.reinitialiserAcces({
        compteId: context.params.id,
        actor: acteur(context),
        reason: context.body?.motif || context.body?.reason || '',
        requestId: context.requestId,
        ip: context.ip,
      }),
    };
  });

  app.post('/api/admin/accounts/:id/sessions/revoquer', async (context) => {
    need(context, 'accounts.edit');
    return { data: await accounts.revoquerSessions({ compteId: context.params.id, actor: acteur(context),
      motif: context.body?.motif || '' }) };
  });

  app.post('/api/admin/accounts/:id/statut', async (context) => {
    need(context, 'accounts.suspend');
    return {
      data: await accounts.changerStatut({
        compteId: context.params.id,
        statut: context.body?.statut || context.body?.status,
        motif: context.body?.motif || context.body?.reason || '',
        actor: acteur(context),
        requestId: context.requestId,
        ip: context.ip,
      }),
    };
  });
}

module.exports = { registerAccountsRoutes };
