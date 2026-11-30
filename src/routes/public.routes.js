'use strict';

const { etatSchema } = require('../db/etat-schema');
// Routes publiques (sans session) : santé, réglages de marque, annonces.
// Aucune donnée personnelle, aucun identifiant interne.

function registerPublicRoutes(app, { settings, config, pool }) {
  app.get('/api/health', async () => {
    // « ok » ne veut plus dire « le processus répond » mais « la base est joignable ET à jour ».
    // Un schéma en retard renvoie 503 : la supervision, et non le client, voit le problème.
    const schema = pool ? await etatSchema(pool) : { ok: true };
    const corps = {
      data: {
        ok: schema.ok, service: 'mikedigital-qr',
        version: require('../../package.json').version, env: config.env, schema,
      },
    };
    if (!schema.ok) return { ...corps, status: 503 };
    return corps;
  });

  // Ce que le navigateur peut afficher sans être connecté : nom, logo, couleurs, contact.
  app.get('/api/public/settings', async () => ({ data: await settings.publicSettings() }));
}

module.exports = { registerPublicRoutes };
