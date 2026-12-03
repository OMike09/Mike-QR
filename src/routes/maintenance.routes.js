'use strict';

// Fenêtres de maintenance : notices ciblées et traçables, sans couper l'accès au service.
const { unauthorized, forbidden, badRequest } = require('../http/http');

function registerMaintenanceRoutes(app, { maintenance }) {
  const accessFor = (context) => {
    if (!context.auth) throw unauthorized();
    const access = context.auth.access;
    if (!access.can('maintenance.manage')) {
      throw forbidden('Permission manquante : maintenance.manage.', 'MISSING_PERMISSION');
    }
    return access;
  };
  const contexteAudit = (context, access) => ({
    actor: { userId: access.userId, displayName: access.displayName, roles: access.roles },
    requestId: context.requestId,
  });

  // Avis uniquement : aucune route d'écriture, commande, connexion ou encaissement n'est bloquée.
  app.get('/api/maintenance/current', async (context) => {
    if (!context.auth) throw unauthorized();
    const access = context.auth.access;
    const requestedFunction = context.query.get('function') || 'api.write';
    if (!Object.hasOwn(maintenance.FUNCTIONS, requestedFunction)) {
      throw badRequest('Fonction de maintenance inconnue.', 'MAINTENANCE_FUNCTION');
    }
    const functions = requestedFunction === 'api.write'
      ? ['api.write'] : [requestedFunction, 'api.write'];
    const notice = await maintenance.pourRequete({
      userId: access.userId,
      roles: access.roles,
      venueId: context.auth.session?.venue_id || null,
      functions,
    });
    return { data: notice ? {
      id: notice.id, title: notice.title, message: notice.message, panel: notice.panel,
      blocking: notice.blocking && !access.can('maintenance.manage'), starts_at: notice.starts_at, ends_at: notice.ends_at,
    } : null };
  });

  app.get('/api/admin/maintenance', async (context) => {
    accessFor(context);
    return { data: await maintenance.lister({ limit: context.query.get('limit') || 100 }) };
  });
  // Cette route statique précède `/:windowId` pour éviter que « options » soit interprété comme un UUID.
  app.get('/api/admin/maintenance/options', async (context) => {
    accessFor(context);
    return { data: await maintenance.options() };
  });
  app.post('/api/admin/maintenance', async (context) => {
    const access = accessFor(context);
    return { data: await maintenance.creer(context.body || {}, contexteAudit(context, access)), status: 201 };
  });
  app.get('/api/admin/maintenance/:windowId', async (context) => {
    accessFor(context);
    return { data: await maintenance.lire(context.params.windowId) };
  });
  app.patch('/api/admin/maintenance/:windowId', async (context) => {
    const access = accessFor(context);
    return { data: await maintenance.modifier(context.params.windowId, context.body || {}, contexteAudit(context, access)) };
  });
  app.post('/api/admin/maintenance/:windowId/cancel', async (context) => {
    const access = accessFor(context);
    return { data: await maintenance.terminer(context.params.windowId, 'cancelled', contexteAudit(context, access)) };
  });
  app.post('/api/admin/maintenance/:windowId/complete', async (context) => {
    const access = accessFor(context);
    return { data: await maintenance.terminer(context.params.windowId, 'completed', contexteAudit(context, access)) };
  });
  app.post('/api/admin/maintenance/:windowId/exemptions', async (context) => {
    const access = accessFor(context);
    return { data: await maintenance.ajouterExemption(context.params.windowId, context.body || {}, contexteAudit(context, access)) };
  });
  app.delete('/api/admin/maintenance/:windowId/exemptions/:userId', async (context) => {
    const access = accessFor(context);
    return { data: await maintenance.retirerExemption(context.params.windowId, context.params.userId, contexteAudit(context, access)) };
  });
}

module.exports = { registerMaintenanceRoutes };
