'use strict';

// Point d'entrée. Assemble les modules, sans logique métier : chaque domaine vit dans src/modules.

const http = require('http');
const fs = require('fs');
const path = require('path');

const config = require('./config');
const { App, unauthorized, forbidden, notFound } = require('./http/http');
const { createPool } = require('./db/pool');
const { createSessionService } = require('./modules/auth/sessions');
const { createAuthService } = require('./modules/auth/service');
const { createVenueService } = require('./modules/venues/service');
const { createAuditService } = require('./modules/audit/service');
const { registerAuthRoutes } = require('./routes/auth.routes');
const { registerPublicRoutes } = require('./routes/public.routes');
const { registerVenueRoutes } = require('./routes/venues.routes');
const { createCatalogService } = require('./modules/catalog/service');
const { createTableService } = require('./modules/tables/service');
const { createQrService } = require('./modules/qr/service');
const { createOrderService } = require('./modules/orders/service');
const { registerOperationsRoutes } = require('./routes/operations.routes');
const { registerOrdersStaffRoutes } = require('./routes/orders-staff.routes');
const { createStaffService } = require('./modules/staff/service');
const { registerAdminRoutes } = require('./routes/admin.routes');
const { createMerchantService } = require('./modules/admin/merchants');
const { createManagerService } = require('./modules/admin/managers');
const { createAnnouncementService } = require('./modules/admin/announcements');
const { createSettingsService } = require('./modules/admin/settings');
const { createActivityService } = require('./modules/admin/activity');
const { createStatsService } = require('./modules/admin/stats');
const { createQrDirectory } = require('./modules/admin/qr-directory');
const { createMediaService } = require('./modules/media/service');
const { createRegistrationService } = require('./modules/merchant/registration');
const { createMerchantWorkspace } = require('./modules/merchant/workspace');
const { registerMerchantRoutes } = require('./routes/merchant.routes');
const { createActivationService } = require('./modules/activation/service');
const { registerActivationRoutes } = require('./routes/activation.routes');

function createApplication({ pool }) {
  const app = new App({
    pool,
    production: config.production,
    onRequest: (info) => {
      if (config.logLevel === 'debug' || info.status >= 400) {
        console.log(`[http] ${info.method} ${info.path} → ${info.status} (${info.durationMs} ms) ${info.requestId}`);
      }
    },
  });
  const sessions = createSessionService({ pool, config });
  const auth = createAuthService({ pool, sessions, config });
  const venues = createVenueService({ pool });
  const audit = createAuditService({ pool, sessions });
  const catalog = createCatalogService({ pool });
  const tables = createTableService({ pool });
  const qr = createQrService({ pool, config });
  const orders = createOrderService({ pool });
  // Adresse encodée dans les QR : contrôlée AVANT d'accepter la moindre requête.
  config.verifierBasePublique(config.publicBaseUrl, { production: config.env === 'production' });

  const merchants = createMerchantService({ pool });
  const managers = createManagerService({ pool });
  const announcements = createAnnouncementService({ pool });
  const settings = createSettingsService({ pool });
  const activity = createActivityService({ pool });
  const stats = createStatsService({ pool });
  const qrDirectory = createQrDirectory({ pool });
  const media = createMediaService({ pool });
  const registration = createRegistrationService({ pool, media });
  const workspace = createMerchantWorkspace({ pool, media });
  const staff = createStaffService({ pool });
  // Activation des marchands par QR : seule porte d'entrée vers les QR de table.
  const activation = createActivationService({ pool, config });

  // Middleware d'authentification : attache `context.auth` si un cookie valide est présent.
  // Aucune route ne lit le cookie directement.
  app.use(async (context) => {
    const token = context.cookies[sessions.COOKIE];
    context.auth = token ? await auth.authenticate(token) : null;
  });

  registerPublicRoutes(app, { settings, config, pool });
  registerAuthRoutes(app, { auth, sessions, audit, config });
  registerVenueRoutes(app, { venues, audit, catalog, tables });
  registerOperationsRoutes(app, { venues, tables, qr, orders, audit, config });
  // Phase 5 : traitement des commandes, historique, équipe et flux temps réel.
  registerOrdersStaffRoutes(app, { venues, orders, staff, audit, sessions, auth, config });
  // Espace marchand (phase 3) : inscription autonome + rubriques de l'établissement.
  registerMerchantRoutes(app, { registration, workspace, media, sessions, audit, config });

  // Les routes d'administration vérifient chacune leur permission (voir src/routes/admin.routes.js).
  registerAdminRoutes(app, { merchants, managers, announcements, settings, activity, stats, qrDirectory, audit, config });
  // QR d'activation : routes d'administration + routes publiques (scan du marchand).
  registerActivationRoutes(app, { activation, config });

  return app;
}

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "font-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join('; ');

/**
 * Statut HTTP réel d'une adresse de QR : 200 si le code existe encore, 404 s'il a été remplacé
 * ou si la table est désactivée/archivée. Le contenu de la page reste servi dans les deux cas
 * (c'est elle qui affiche l'explication au client) ; seul le statut change.
 * En cas d'erreur (base momentanément indisponible), on répond 200 : mieux vaut une page
 * explicative qu'un faux 404.
 */
function verificateurQr(pool) {
  if (!pool) return async () => true;
  return async (code) => {
    try {
      const { rows } = await pool.query(
        `SELECT 1 FROM qr_codes q JOIN service_points sp ON sp.id = q.service_point_id
          WHERE q.public_code = $1 AND q.is_active AND q.deleted_at IS NULL
            AND sp.deleted_at IS NULL AND sp.is_active AND sp.venue_id IS NOT NULL`, [code]);
      return rows.length > 0;
    } catch (erreur) {
      console.error('[qr] vérification impossible :', erreur.message);
      return true;
    }
  };
}

function serveStatic(root, { qrEstValide = async () => true } = {}) {
  const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json',
    '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8' };
  return async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const demande = decodeURIComponent(url.pathname);
    // URL publique d'un QR de table : /q/<code> sert l'interface client, qui interroge l'API.
    // Aucune adresse technique n'apparaît donc dans le QR code.
    // Un chemin inconnu n'est pas un fichier : on répond 404 sans tenter de le résoudre.
    const estQr = /^\/q\/[A-Za-z0-9]{4,24}\/?$/.test(demande);
    // Page de suivi : /suivi/<jeton>. Le jeton est aléatoire (43 caractères base64url) : sans lui
    // la page n'affiche rien et renvoie vers le menu. Aucun numéro de commande dans l'URL.
    const estSuivi = /^\/suivi\/[A-Za-z0-9_-]{20,64}\/?$/.test(demande);
    // Page publique d'activation d'un marchand : /activation/<code>. Le code public est dans
    // l'adresse ; le code secret, lui, est saisi à la main et n'apparaît jamais dans une URL.
    const estActivation = /^\/activation\/[A-Za-z0-9]{6,12}\/?$/.test(demande);
    // Le gabarit du QR lit le code dans son adresse : il n'est donc pas un fichier.
    // Un code inconnu ou remplacé est signalé dans la page (« Ce QR code n'existe pas ou a été
    // retiré ») et reçoit un statut 404 réel — les robots ne doivent pas l'indexer.
    const codeQr = estQr ? demande.split('/')[2] : null;
    // /admin → /admin/ : une redirection explicite, pour que les chemins relatifs restent valides.
    if (demande === '/admin') { res.statusCode = 301; res.setHeader('Location', '/admin/'); return res.end(); }
    if (demande === '/espace' || demande === '/inscription' || demande === '/equipe' || demande === '/activation') {
      res.statusCode = 301; res.setHeader('Location', `${demande}/`); return res.end();
    }
    // Dossier sans « index.html » explicite : /admin → /admin/index.html (URL propre).
    let chemin = estQr ? '/q.html' : estSuivi ? '/suivi.html' : estActivation ? '/activation.html' : demande;
    if (!estQr && !estSuivi && !estActivation && chemin.endsWith('/') && chemin !== '/') chemin += 'index.html';
    let filePath = path.join(root, chemin);
    if (!filePath.startsWith(root)) { res.statusCode = 403; return res.end('Interdit'); }
    if (!estQr && !estSuivi && !estActivation && chemin !== '/' && !path.extname(chemin) && !chemin.endsWith('/index.html')) {
      res.statusCode = 404; res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      return res.end('Page introuvable');
    }
    if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) filePath = path.join(filePath, 'index.html');
    if (!fs.existsSync(filePath)) { res.statusCode = 404; res.setHeader('Content-Type', 'text/plain; charset=utf-8'); return res.end('Page introuvable'); }
    const ext = path.extname(filePath).toLowerCase();
    res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
    if (ext === '.html' || ext === '.webmanifest') res.setHeader('Cache-Control', 'no-cache');
    else if (chemin === '/sw.js') res.setHeader('Cache-Control', 'no-cache');
    else res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (codeQr && await qrEstValide(codeQr) === false) res.statusCode = 404;
    res.setHeader('Content-Security-Policy', CSP);
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    // Le service worker a besoin d'être autorisé à contrôler tout le site.
    if (chemin === '/sw.js') res.setHeader('Service-Worker-Allowed', '/');
    fs.createReadStream(filePath).pipe(res);
  };
}

/** Serveur HTTP complet : API sous /api/, fichiers statiques (PWA) pour tout le reste. */
function createHttpServer({ app, pool = null, publicDir = path.join(__dirname, '..', 'public') }) {
  const staticHandler = serveStatic(publicDir, { qrEstValide: verificateurQr(pool) });
  return http.createServer((req, res) => {
    if (req.url.startsWith('/api/')) return app.handle(req, res);
    // Un gestionnaire asynchrone : une erreur ne doit jamais laisser la requête suspendue.
    return Promise.resolve(staticHandler(req, res)).catch((erreur) => {
      console.error('[statique]', erreur.message);
      if (!res.headersSent) { res.statusCode = 500; res.setHeader('Content-Type', 'text/plain; charset=utf-8'); }
      res.end('Erreur interne');
    });
  });
}

async function start() {
  const pool = createPool();
  await pool.query('SELECT 1');                        // échec immédiat si la base est injoignable

  // MIGRATIONS AU DÉMARRAGE (par défaut).
  // Cause d'une panne réelle : le code était déployé mais la base ne l'était pas, et chaque
  // commande client échouait en 500. Un serveur qui ne connaît pas son schéma ne doit pas se
  // déclarer prêt. Le moteur est idempotent et verrouille par advisory lock : deux instances qui
  // démarrent ensemble ne se marchent pas dessus. `AUTO_MIGRATE=false` rend la main à une
  // migration manuelle (déploiement qui gère lui-même `npm run migrate`).
  if (process.env.AUTO_MIGRATE !== 'false') {
    try {
      const { migrate } = require('./db/migrate');
      const resultat = await migrate(pool);
      if (resultat.applied.length) {
        console.log(`[migrations] appliquées : ${resultat.applied.join(', ')}`);
      } else {
        console.log(`[migrations] schéma à jour (${resultat.total} migrations vérifiées)`);
      }
    } catch (erreur) {
      // On REFUSE de démarrer : mieux vaut un service qui ne répond pas (et une alerte) qu'un
      // service qui répond « Une erreur interne » à chaque commande.
      console.error('[migrations] échec, démarrage interrompu :', erreur.message);
      throw erreur;
    }
  }

  const app = createApplication({ pool });
  const server = createHttpServer({ app, pool });

  await new Promise((resolve) => server.listen(config.port, '0.0.0.0', resolve));
  console.log(`MikeDigital QR écoute sur http://0.0.0.0:${config.port} (${config.env})`);

  const shutdown = async (signal) => {
    console.log(`[serveur] ${signal} reçu, arrêt propre.`);
    server.close();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  return { server, pool, app };
}

if (require.main === module) {
  start().catch((error) => { console.error('Démarrage impossible :', error.message); process.exit(1); });
}

module.exports = { createApplication, createHttpServer, start, serveStatic };
