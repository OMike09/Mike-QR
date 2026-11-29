'use strict';

// Routes publiques (sans session) : santé, réglages de marque, annonces.
// Aucune donnée personnelle, aucun identifiant interne.

function registerPublicRoutes(app, { settings, config }) {
  app.get('/api/health', async () => ({
    data: { ok: true, service: 'mikedigital-qr', version: require('../../package.json').version, env: config.env },
  }));

  // Ce que le navigateur peut afficher sans être connecté : nom, logo, couleurs, contact.
  app.get('/api/public/settings', async () => ({ data: await settings.publicSettings() }));
}

module.exports = { registerPublicRoutes };
