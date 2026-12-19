'use strict';

// Micro-cadre HTTP : routage, corps JSON, cookies, en-têtes de sécurité, identifiant de requête.
// Aucune dépendance externe — le comportement est explicite et testable.

const crypto = require('crypto');
const { URL } = require('url');

class HttpError extends Error {
  constructor(status, message, code = '') {
    super(message);
    this.status = status;
    this.code = code;
    // `expose` : le message est destiné au client, même sur un code 5xx. Sans cela, une panne
    // EXPLIQUÉE (migration manquante, base indisponible) s'affichait « Une erreur interne est
    // survenue » — vraie, mais inutile pour la personne qui essaie de commander.
    this.expose = false;
  }
}

const badRequest = (message, code = 'BAD_REQUEST') => new HttpError(400, message, code);
const unauthorized = (message = 'Authentification requise.', code = 'UNAUTHENTICATED') => new HttpError(401, message, code);
const forbidden = (message = 'Accès refusé.', code = 'FORBIDDEN') => new HttpError(403, message, code);
const notFound = (message = 'Ressource introuvable.', code = 'NOT_FOUND') => new HttpError(404, message, code);
const conflict = (message, code = 'CONFLICT') => new HttpError(409, message, code);
const tooMany = (message, code = 'TOO_MANY_REQUESTS') => new HttpError(429, message, code);

function parseCookies(header = '') {
  const out = {};
  for (const part of String(header).split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    if (!key) continue;
    try { out[key] = decodeURIComponent(part.slice(index + 1).trim()); } catch (_) { out[key] = ''; }
  }
  return out;
}

function serialiseCookie(name, value, options = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${options.path || '/'}`);
  if (options.maxAge !== undefined) parts.push(`Max-Age=${Math.floor(options.maxAge)}`);
  if (options.expires) parts.push(`Expires=${new Date(options.expires).toUTCString()}`);
  if (options.httpOnly !== false) parts.push('HttpOnly');
  if (options.secure) parts.push('Secure');
  parts.push(`SameSite=${options.sameSite || 'Lax'}`);
  if (options.domain) parts.push(`Domain=${options.domain}`);
  return parts.join('; ');
}

function readBody(req, limitBytes = 4_000_000, rawSink) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limitBytes) {
        // On refuse sans couper la connexion : le reste du corps est drainé pour que le client
        // reçoive réellement la réponse 413 au lieu d'une erreur réseau.
        req.removeAllListeners('data');
        req.resume();
        reject(new HttpError(413, 'Requête trop volumineuse (4 Mo maximum, images comprises).', 'PAYLOAD_TOO_LARGE'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      const bytes = Buffer.concat(chunks);
      if(rawSink)rawSink(bytes);
      const raw = bytes.toString('utf8');
      const type = String(req.headers['content-type'] || '');
      if (!type.includes('application/json')) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (_) { reject(badRequest('Corps JSON invalide.', 'INVALID_JSON')); }
    });
    req.on('error', reject);
  });
}

class App {
  constructor(options = {}) {
    this.routes = [];
    this.middlewares = [];
    this.options = options;
    this.pool = options.pool || null;   // accès explicite depuis les routes : context.app.pool
    this.errorLogger = options.errorLogger || ((error, context) => console.error('[erreur]', context.method, context.path, error.severity || '', error.code || '', error.message, error.detail || '', error.stack ? error.stack.split('\n')[1] : ''));
  }

  use(fn) { this.middlewares.push(fn); return this; }

  route(method, pattern, ...handlers) {
    const keys = [];
    const regex = new RegExp(`^${pattern.replace(/:[A-Za-z_]+/g, (match) => { keys.push(match.slice(1)); return '([^/]+)'; })}/?$`);
    this.routes.push({ method, regex, keys, handlers });
    return this;
  }

  get(p, ...h) { return this.route('GET', p, ...h); }
  post(p, ...h) { return this.route('POST', p, ...h); }
  patch(p, ...h) { return this.route('PATCH', p, ...h); }
  put(p, ...h) { return this.route('PUT', p, ...h); }
  delete(p, ...h) { return this.route('DELETE', p, ...h); }

  async handle(req, res) {
    const started = Date.now();
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const application = this;
    const context = {
      app: application,
      pool: application.options.pool || null,
      method: req.method,
      path: url.pathname,
      query: url.searchParams,
      params: {},
      requestId: crypto.randomBytes(8).toString('hex'),
      ip: this.options.clientIp ? this.options.clientIp(req) : (req.socket.remoteAddress || ''),
      userAgent: String(req.headers['user-agent'] || '').slice(0, 300),
      req, res,
      cookies: parseCookies(req.headers.cookie || ''),
      setCookie: (name, value, options) => {
        const existing = res.getHeader('Set-Cookie') || [];
        const list = Array.isArray(existing) ? existing : [existing];
        res.setHeader('Set-Cookie', [...list, serialiseCookie(name, value, options)]);
      },
      clearCookie: (name, options = {}) => context.setCookie(name, '', { ...options, maxAge: 0 }),
    };

    res.setHeader('X-Request-Id', context.requestId);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    if (this.options.production) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    try {
      for (const middleware of this.middlewares) await middleware(context);
      const match = this.routes.find((route) => route.method === req.method && route.regex.test(url.pathname));
      if (!match) throw notFound(`Route inconnue : ${req.method} ${url.pathname}`, 'ROUTE_NOT_FOUND');
      const values = match.regex.exec(url.pathname).slice(1);
      match.keys.forEach((key, index) => { context.params[key] = decodeURIComponent(values[index]); });
      // DELETE peut porter un corps (motif obligatoire d'une suppression) : on le lit aussi.
      if (!['GET', 'HEAD'].includes(req.method)) {
        const feexHook=req.method==='POST'&&url.pathname==='/api/feexpay-sandbox-pilot/webhook';
        context.body = feexHook?await readBody(req,32768,bytes=>{context.rawBody=bytes;}):await readBody(req);
      }
      let result;
      for (const handler of match.handlers) {
        result = await handler(context);
        if (res.writableEnded) break;
      }
      if (!res.writableEnded) {
        // Flux déjà écrit par le handler (Server-Sent Events) : la réponse reste ouverte,
        // le handler la fermera lui-même. Sans ce cas, un flux serait refermé aussitôt.
        if (result && result.streamed) return;
        // Réponse binaire (image, PDF) : le handler fournit le contenu et son type.
        if (result && result.raw) {
          res.statusCode = result.status || 200;
          res.setHeader('Content-Type', result.contentType || 'application/octet-stream');
          res.setHeader('Cache-Control', 'no-store');
          for (const [cle, valeur] of Object.entries(result.headers || {})) res.setHeader(cle, valeur);
          if (Buffer.isBuffer(result.raw)) res.end(result.raw); else res.end(String(result.raw));
          return;
        }
        // Un handler peut préciser le statut HTTP (201 création, 200 rejeu idempotent…).
        const payload = result === undefined ? { ok: true } : result;
        const status = payload && Number.isInteger(payload.status) ? payload.status : 200;
        this.send(res, payload, status);
      }
      if (this.options.onRequest) this.options.onRequest({ ...context, status: res.statusCode, durationMs: Date.now() - started });
    } catch (error) {
      // Erreurs de CLASSE 22 = « données invalides » (texte non convertible en UTF-8, UUID mal formé,
      // valeur hors domaine…). C'est la demande qui est mal formée, pas le serveur : répondre 500
      // afficherait « Une erreur interne est survenue » pour une simple faute de saisie.
      // 42P01 = « relation inexistante ». Ce n'est PAS une erreur du client : c'est le signe que
      // la base n'a pas reçu ses migrations (cas réellement observé en production : la commande
      // d'un client échouait en 500 « Une erreur interne »). On répond 503 avec un code dédié, pour
      // que le client lise une consigne utile et que la supervision reconnaisse la cause.
      // 42703 = « colonne inexistante » : c'est la MÊME cause, vue d'un cran plus loin. Une base
      // qui a reçu une partie des migrations (cas réel de production) échoue ainsi, et un client
      // ne doit jamais lire « erreur interne » pour un schéma en retard.
      if (error.code === '42P01' || error.code === '42703') {
        const manquante = /relation "([^"]+)" does not exist/.exec(error.message || '')?.[1]
          || /column "?([\w.]+)"? does not exist/.exec(error.message || '')?.[1];
        error = new HttpError(503,
          'Le service des commandes n’est pas encore disponible (base de données incomplète). '
          + 'Signalez-le à l’établissement : la commande n’a pas été enregistrée.',
          'DATABASE_NOT_MIGRATED');
        error.expose = true;                       // message rédigé pour le client, sans terme technique
        error.detail = manquante ? `relation absente : ${manquante}` : '';
      }
      if (error.code === '22P02') {
        error = new HttpError(400, 'Identifiant mal formé.', 'INVALID_IDENTIFIER');
      } else if (typeof error.code === 'string' && /^22[0-9A-Z]{3}$/.test(error.code)) {
        error = new HttpError(400, 'La saisie contient des caractères qui n’ont pas pu être lus. '
          + 'Effacez le champ et retapez-le, ou collez-le à nouveau.', 'INVALID_INPUT');
      }
      const status = error.status || 500;
      // On journalise dès que le code PostgreSQL/HTTP initial dépassait 500, même après traduction.
      if (status >= 500 || Number(error.code) >= 500) {
        this.errorLogger(error, { method: req.method, path: url.pathname, requestId: context.requestId, statusFinal: status });
      }
      if (res.writableEnded) return;
      this.send(res, {
        error: status >= 500 && !error.expose ? 'Une erreur interne est survenue.' : error.message,
        code: error.code || (status >= 500 ? 'INTERNAL_ERROR' : 'ERROR'),
        // Précisions facultatives (motif d'un refus, statut du compte) : jamais de secret ici.
        ...(error.details ? { details: error.details } : {}),
        requestId: context.requestId,
      }, status);
    }
  }

  send(res, payload, status = 200) {
    if (Buffer.isBuffer(payload)) { res.statusCode = status; return res.end(payload); }
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(payload));
  }
}

module.exports = {
  App, HttpError, badRequest, unauthorized, forbidden, notFound, conflict, tooMany,
  parseCookies, serialiseCookie, readBody,
};
