'use strict';

// Notifications privées : seule une personne qui voit les notifications de l'établissement
// peut consulter ou acquitter ses propres alertes. L'identité du destinataire vient toujours
// de la session, jamais d'un paramètre fourni par le navigateur.

function registerNotificationRoutes(app, { venues, notifications }) {
  app.get('/api/venues/:venueId/notifications', async (context) => {
    const venue = await venues.getVenueOr404(context.auth?.access || null,
      context.params.venueId, 'notifications.view');
    return { data: await notifications.lister({
      userId: context.auth.access.userId,
      venueId: venue.id,
      limite: context.query.get('limit') || 20,
    }) };
  });

  app.post('/api/venues/:venueId/notifications/:notificationId/lire', async (context) => {
    const venue = await venues.getVenueOr404(context.auth?.access || null,
      context.params.venueId, 'notifications.view');
    return { data: await notifications.marquerVue({
      notificationId: context.params.notificationId,
      userId: context.auth.access.userId,
      venueId: venue.id,
    }) };
  });
}

module.exports = { registerNotificationRoutes };
