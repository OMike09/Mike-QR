'use strict';

// Point d'entrée. Assemble les modules, sans logique métier : chaque domaine vit dans src/modules.

const http = require('http');
const fs = require('fs');
const path = require('path');

const config = require('./config');
const { App, HttpError, unauthorized, forbidden, notFound } = require('./http/http');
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
const { createTableAssignmentService } = require('./modules/tables/assignments');
const { createQrService } = require('./modules/qr/service');
const { createOrderService } = require('./modules/orders/service');
// Circuit simplifié (point 2) : Nouvelle → Acceptée → Servie, sans fiche d'encaissement.
const { createCircuitService } = require('./modules/orders/circuit');
const { registerOperationsRoutes } = require('./routes/operations.routes');
const { registerOrdersStaffRoutes } = require('./routes/orders-staff.routes');
const { registerCircuitRoutes } = require('./routes/circuit.routes');
const { registerServiceSettingsRoutes } = require('./routes/service-settings.routes');
const { createStaffService } = require('./modules/staff/service');
const { registerAdminRoutes } = require('./routes/admin.routes');
const { registerAccountsRoutes } = require('./routes/accounts.routes');
const { createMerchantService } = require('./modules/admin/merchants');
const { createManagerService } = require('./modules/admin/managers');
const { createAccountsService } = require('./modules/admin/accounts');
const { createPublicQrService } = require('./modules/qr/public');
const { createStockService } = require('./modules/catalog/stock');
const { createProcurementService } = require('./modules/catalog/procurement');
const { registerProcurementRoutes } = require('./routes/procurement.routes');
const { createConsignmentService } = require('./modules/catalog/consignment');
const { registerConsignmentRoutes } = require('./routes/consignment.routes');
const { creerQuotasService } = require('./modules/staff/quotas');
const { createSettingsService } = require('./modules/admin/settings');
const { createApparenceService } = require('./modules/admin/apparence');
const { createActivityService } = require('./modules/admin/activity');
const { createMaintenanceService } = require('./modules/admin/maintenance');
const { registerMaintenanceRoutes } = require('./routes/maintenance.routes');
const { createStatsService } = require('./modules/admin/stats');
const { createQrDirectory } = require('./modules/admin/qr-directory');
const { createMediaService } = require('./modules/media/service');
const { createRegistrationService } = require('./modules/merchant/registration');
const { createMerchantWorkspace } = require('./modules/merchant/workspace');
const { registerMerchantRoutes } = require('./routes/merchant.routes');
const { createActivationService } = require('./modules/activation/service');
const { registerActivationRoutes } = require('./routes/activation.routes');
const { registerDemandesRoutes } = require('./routes/demandes.routes');
const { createNotificationService } = require('./modules/notifications/service');
const { registerNotificationRoutes } = require('./routes/notifications.routes');

function createApplication({ pool }) {
  const app = new App({
    pool,
    production: config.production,
    onRequest: (info) => {
      if (config.logLevel === 'debug' || info.status >= 400) {
        const cheminJournal = info.path.replace(/^((?:\/api\/public)?\/suivi\/)[^/]+/, '$1[masqué]');
        console.log(`[http] ${info.method} ${cheminJournal} → ${info.status} (${info.durationMs} ms) ${info.requestId}`);
      }
    },
  });
  const sessions = createSessionService({ pool, config });
  const auth = createAuthService({ pool, sessions, config });
  const venues = createVenueService({ pool });
  const audit = createAuditService({ pool, sessions });
  const catalog = createCatalogService({ pool });
  const tables = createTableService({ pool });
  const tableAssignments = createTableAssignmentService({ pool });
  const qr = createQrService({ pool, config });
  const notifications = createNotificationService({ pool });
  // Phase 6.5 : le stock est un service à part, injecté dans les commandes (sortie à la vente,
  // restitution à l'annulation). Les alertes de rupture sont écrites dans la même transaction.
  const stock = createStockService({ pool, audit, notifications });
  const procurement = createProcurementService({ pool });
  const consignment = createConsignmentService({ pool });
  const orders = createOrderService({ pool, stock });
  const circuit = createCircuitService({ pool, stock });
  // Adresse encodée dans les QR : contrôlée AVANT d'accepter la moindre requête.
  config.verifierBasePublique(config.publicBaseUrl, { production: config.env === 'production' });

  const merchants = createMerchantService({ pool });
  const managers = createManagerService({ pool });
  // Phase 6.5 : contrôle des comptes et QR public du marchand.
  const accounts = createAccountsService({ pool, audit });
  const publicQr = createPublicQrService({ pool, config, audit });
  const settings = createSettingsService({ pool });
  // Point 3 : personnalisation par interface (couleurs + formes), appliquée seulement sur validation.
  const apparence = createApparenceService({ pool, settings });
  const activity = createActivityService({ pool });
  const maintenance = createMaintenanceService({ pool });
  const stats = createStatsService({ pool });
  const qrDirectory = createQrDirectory({ pool });
  const media = createMediaService({ pool });
  const registration = createRegistrationService({ pool, media });
  const workspace = createMerchantWorkspace({ pool, media, stock });
  const quotas = creerQuotasService({ pool });
  const staff = createStaffService({ pool, quotas });
  // Activation des marchands par QR : seule porte d'entrée vers les QR de table.
  const activation = createActivationService({ pool, config });

  // Middleware d'authentification : attache `context.auth` si un cookie valide est présent.
  // Aucune route ne lit le cookie directement.
  app.use(async (context) => {
    const token = context.cookies[sessions.COOKIE];
    context.auth = token ? await auth.authenticate(token) : null;
    // Changement de mot de passe imposé (réinitialisation par l'administration) : la règle est
    // TENUE PAR LE SERVEUR, pas seulement par l'écran. Seules les routes qui permettent de sortir
    // de cette situation restent accessibles : lire son identité, choisir son mot de passe,
    // se déconnecter. Partout ailleurs, 428 « action requise ».
    // Le blocage porte sur les ACTIONS DE GESTION, pas sur les écrans de travail quotidiens :
    // un serveur dont le mot de passe vient d'être créé doit pouvoir prendre une commande, sinon
    // le service du restaurant s'arrête. Cette portée est celle validée depuis la phase 5 (le
    // changement est imposé à la connexion, et toute action de gestion est refusée).
    if (context.auth?.access?.mustChangePassword) {
      const libres = new Set(['/api/auth/me', '/api/auth/change-password', '/api/auth/logout',
        '/api/auth/login', '/api/auth/session', '/api/auth/idle']);
      // GESTES QUOTIDIENS : ce dont un écran de travail a besoin pour s'OUVRIR et fonctionner.
      // `/api/merchant/state` et `/api/merchant/me` manquaient ici : l'espace marchand recevait 403
      // au démarrage et affichait « Espace indisponible », sans aucun accès au formulaire de
      // changement de mot de passe — l'utilisateur était bloqué sans issue (reproduit en recette).
      const gestesQuotidiens = /^\/api\/(equipe|merchant\/(state|me)|venues\/[^/]+\/(orders|tables|qr-codes|stocks|products|categories))/.test(context.path);
      if (context.path.startsWith('/api/') && !libres.has(context.path) && !gestesQuotidiens) {
        // 403 + code dédié : contrat déjà en place depuis la phase 2 (test 11.14), que l'interface
        // sait interpréter. On ne change pas le statut, on étend seulement la PORTÉE du contrôle à
        // toutes les routes, y compris celles de l'établissement.
        throw new HttpError(403, 'Vous devez choisir un nouveau mot de passe avant de continuer.',
          'PASSWORD_CHANGE_REQUIRED');
      }
    }
  });

  // Défense en profondeur contre les requêtes forgées (CSRF) : le cookie de session est déjà
  // SameSite=Strict, mais une écriture venue d'un AUTRE site est refusée ici, explicitement, avec
  // un code dédié. Aucun écran de l'application n'appelle l'API depuis une autre origine : cette
  // règle ne gêne donc aucun usage réel.
  app.use(async (context) => {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(context.method)) return;
    // Connexion, activation et pages publiques : aucune session à protéger, la limitation de débit
    // et la vérification du mot de passe suffisent.
    if (context.path === '/api/auth/login') return;
    const origine = context.req.headers.origin;
    const siteDemandeur = context.req.headers['sec-fetch-site'];
    // Requêtes d'un client non-navigateur (outil, test, application mobile) : pas d'en-tête, on
    // laisse passer — la session reste exigée par la route.
    if (!origine && !siteDemandeur) return;
    if (siteDemandeur && siteDemandeur !== 'same-origin' && siteDemandeur !== 'none') {
      throw new HttpError(403, 'Requête refusée : elle provient d’un autre site. Rechargez la page et recommencez.',
        'CROSS_SITE_REQUEST');
    }
    if (origine) {
      const hote = String(context.req.headers['x-forwarded-host'] || context.req.headers.host || '').split(',')[0].trim().toLowerCase();
      let origineHote = '';
      try { origineHote = new URL(origine).host.toLowerCase(); } catch (_) { origineHote = ''; }
      if (!origineHote || origineHote !== hote) {
        throw new HttpError(403, 'Requête refusée : elle provient d’un autre site. Rechargez la page et recommencez.',
          'CROSS_SITE_REQUEST');
      }
    }
  });

  app.use(async (context) => {
    const access = context.auth?.access;
    if (!access || access.can('maintenance.manage') || !context.path.startsWith('/api/')) return;
    if (['/api/maintenance/current', '/api/public/ticker', '/api/auth/me', '/api/auth/session', '/api/auth/logout', '/api/health'].includes(context.path)) return;
    const notice = await maintenance.pourRequete({ userId: access.userId, roles: access.roles,
      venueId: context.auth.session?.venue_id, blockingOnly: true });
    if (!notice) return;
    const error = new HttpError(503, notice.message, 'MAINTENANCE_ACTIVE');
    error.expose = true;
    throw error;
  });

  app.use(async c=>{
    const id=c.req.headers['x-klean-hotel'];if(!id||!/^\/api\/(merchant|qr-gallery|equipe\/etat)(?:\/|$)/.test(c.path))return;
    const a=c.auth?.access;if(!a)throw new HttpError(401,'Connectez-vous.');
    if(typeof id!=='string'||!(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i).test(id))throw new HttpError(400,'Hôtel invalide.');
    if(!(await pool.query(`SELECT 1 FROM venues v JOIN hotel_activities h ON h.venue_id=v.id WHERE v.id=$1 AND v.owner_id=$2 AND v.venue_type='hotel' AND v.status='active' AND v.deleted_at IS NULL AND h.suspended_at IS NULL`,[id,a.userId])).rowCount)throw new HttpError(404,'Hôtel introuvable.');
    a.workspaceHotelId=id;
  });
  require('./routes/jeko-setup.routes').registerJekoSetup(app,{venues});
  require('./routes/feexpay-pilot.routes').registerFeexpayPilot(app,{pool});
  require('./routes/venue-features.routes').registerVenueFeatures(app,{pool,venues,workspace});
  require('./routes/ticker.routes').registerTicker(app, pool);
  require("./modules/notifications/order-push").registerOrderPush(app, pool, venues);
  require("./routes/supplier-accounts.routes").registerSupplierAccounts(app, pool, venues, { auth, sessions });
  require("./routes/supplier-offers.routes").registerSupplierOffers(app, pool, venues);
  require("./routes/messages.routes").registerMessages(app, pool, { auth, sessions, maintenance });
  registerPublicRoutes(app, { settings, config, pool, apparence });
  // Rubrique « Demandes d'inscription » : instruction des inscriptions déposées publiquement.
  registerDemandesRoutes(app, { merchants, audit, auth, sessions });
  registerAuthRoutes(app, { auth, sessions, audit, config });
  require('./routes/ogevent.routes').registerOgEvent(app,{pool,config,sessions,auth});
  registerVenueRoutes(app, { venues, audit, catalog, tables });
  registerOperationsRoutes(app, { venues, tables, tableAssignments, qr, orders, circuit, audit, config, publicQr, stock, settings, workspace, auth, sessions });
  registerProcurementRoutes(app, { venues, procurement });
  registerConsignmentRoutes(app, { venues, consignment });
  registerNotificationRoutes(app, { venues, notifications });
  registerMaintenanceRoutes(app, { maintenance });
  // Phase 5 : traitement des commandes, historique, équipe et flux temps réel.
  registerOrdersStaffRoutes(app, { venues, orders, circuit, staff, quotas, audit, sessions, auth, config });
  // Point 2 : circuit à trois étapes (Nouvelle → Acceptée → Servie), sans fiche d'encaissement.
  registerCircuitRoutes(app, { venues, circuit, workspace });
  require("./routes/venue-credits.routes").registerVenueCredits(app,{pool,venues});
  require("./routes/menu-popularity.routes").registerMenuPopularity(app,{pool,workspace});
  require("./routes/vocabulary.routes").registerVocabulary(app,{pool,workspace});
  require("./routes/qr-gallery.routes").registerQrGallery(app,{pool,workspace,auth,sessions});
  require("./routes/hotel.routes").registerHotelRoutes(app,{pool,venues,media,config,orders});
  // Réglages du service : PDG (global) et marchand (son établissement), jamais confondus.
  registerServiceSettingsRoutes(app, { venues, settings });
  // Espace marchand (phase 3) : inscription autonome + rubriques de l'établissement.
  registerMerchantRoutes(app, { registration, workspace, media, sessions, audit, config, publicQr, stock,
    auth });

  // Les routes d'administration vérifient chacune leur permission (voir src/routes/admin.routes.js).
  registerAdminRoutes(app, { merchants, managers, settings, activity, stats, qrDirectory, audit, config, apparence,
    accounts, publicQr, stock });
  registerAccountsRoutes(app, { accounts });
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
      // Un QR valide est soit un QR de TABLE (table active, non archivée), soit un QR PUBLIC
      // d'établissement (kind = 'venue', sans table). Depuis la phase 6.5, une affiche
      // d'établissement est un QR parfaitement légitime : la page doit répondre 200.
      const { rows } = await pool.query(
        `SELECT (q.kind='venue' AND vt.profile='common' AND vt.registration_enabled) AS fiche FROM qr_codes q JOIN venues v ON v.id = q.venue_id JOIN venue_types vt ON vt.code=v.venue_type
          LEFT JOIN service_points sp ON sp.id = q.service_point_id
          WHERE q.public_code = $1 AND q.is_active AND q.deleted_at IS NULL AND v.deleted_at IS NULL
            AND (q.kind = 'venue'
                 OR (sp.id IS NOT NULL AND sp.deleted_at IS NULL AND sp.is_active))`, [code]);
      return rows[0]?.fiche ? 'fiche' : rows.length > 0;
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
    const estSuivi = /^\/suivi\/(?:[A-Z0-9]{6}|[A-Za-z0-9_-]{20,64})\/?$/.test(demande);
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
    const validiteQr=codeQr?await qrEstValide(codeQr):null;
    let chemin = estQr ? (validiteQr==='fiche'?'/q-fiche.html':'/q.html') : estSuivi ? '/suivi.html' : estActivation ? '/activation.html' : demande;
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
    if (codeQr && validiteQr === false) res.statusCode = 404;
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

  await require('./modules/countries/activation').initialiser(pool);
  const app = createApplication({ pool });
  const server = createHttpServer({ app, pool });
  const stopPush = require("./modules/notifications/order-push").démarrerPush(pool);

  await new Promise((resolve) => server.listen(config.port, '0.0.0.0', resolve));
  console.log(`MikeDigital QR écoute sur http://0.0.0.0:${config.port} (${config.env})`);

  const shutdown = async (signal) => {
    console.log(`[serveur] ${signal} reçu, arrêt propre.`);
    stopPush();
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
