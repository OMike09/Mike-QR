'use strict';

const { etatSchema } = require('../db/etat-schema');
// Routes publiques (sans session) : santé, réglages de marque, annonces.
// Aucune donnée personnelle, aucun identifiant interne.

// Instant de démarrage du processus : un redéploiement le fait changer, une simple requête non.
const demarrageLe = new Date().toISOString();

function registerPublicRoutes(app, { settings, config, pool, apparence = null }) {
  app.get('/api/health', async () => {
    // « ok » ne veut plus dire « le processus répond » mais « la base est joignable ET à jour ».
    // Un schéma en retard renvoie 503 : la supervision, et non le client, voit le problème.
    const schema = pool ? await etatSchema(pool) : { ok: true };
    const { version } = require('../../package.json');
    const corps = {
      data: {
        ok: schema.ok, service: 'mikedigital-qr',
        version, env: config.env, schema,
        // Phase 6.5 : pouvoir répondre à « le colis est-il réellement en ligne ? ».
        // Sans ces trois champs, un déploiement réussi ne se distinguait pas d'un déploiement
        // resté en arrière : /api/health renvoyait la même chose depuis la phase 1.
        phase: '7.0', correction: '2026-12-02-commandes-simplifiees',
        // Version du cache des fichiers statiques : c'est elle qui doit changer à chaque livraison,
        // sinon le navigateur ressert les anciens CSS et JS (panne constatée deux fois).
        cacheStatique: (() => {
          try {
            return (require('node:fs').readFileSync(require('node:path').join(__dirname, '..', '..', 'public', 'sw.js'), 'utf8')
              .match(/const VERSION = '([^']+)'/) || [])[1] || null;
          } catch { return null; }
        })(),
        // Le correctif du 2026-12-01 porte sur les verrous (020) et l'apparence par interface (021).
        // Les trois champs ci-dessous sont AJOUTÉS à côté de `schema`, qui garde sa forme d'origine.
        versionAttendue: schema.versionAttendue || null,
        derniereMigration: schema.dernier ?? null,
        migrationEnRetard: schema.ok === false,
        // Renseigné par Render (RENDER_GIT_COMMIT) : le commit effectivement déployé, s'il est connu.
        revision: String(process.env.RENDER_GIT_COMMIT || process.env.GIT_COMMIT || '').slice(0, 12) || null,
        demarreLe: demarrageLe,
      },
    };
    if (!schema.ok) return { ...corps, status: 503 };
    return corps;
  });

  // Ce que le navigateur peut afficher sans être connecté : nom, logo, couleurs, contact.
  app.get('/api/public/navigation-palette', async context=>{
    context.res.setHeader('Cache-Control','no-store');
    return {data:await require('../modules/admin/navigation-palette').lire(pool||app.pool)};
  });
  app.get('/api/public/settings', async () => {
    const données = await settings.publicSettings();
    // Point 3 : les surcharges par interface voyagent avec la charte, pour que chaque écran
    // s'habille comme le PDG l'a décidé. Aucune donnée personnelle n'y figure.
    if (apparence) données.interfaces = await apparence.publiques();
    return { data: données };
  });
}

module.exports = { registerPublicRoutes };
