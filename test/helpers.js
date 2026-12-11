'use strict';

// Outils communs des tests : base de test isolée, serveur éphémère, client HTTP avec cookies.

process.env.DATABASE_URL = process.env.DATABASE_URL_TEST || 'postgres://postgres:postgres@127.0.0.1:5432/mikedigital_test';
process.env.SESSION_SECRET = 'test-session-secret-32-caracteres-minimum-0000';
process.env.TOKEN_SECRET = 'test-token-secret-32-caracteres-minimum-00000';
process.env.NODE_ENV = 'test';

const { createPool } = require('../src/db/pool');
const { migrate } = require('../src/db/migrate');
const { createApplication, createHttpServer } = require('../src/server');
const { hashPassword } = require('../src/modules/security/passwords');

const TEST_PASSWORD = '681507';

/** Base vide (aucune migration) : pour tester le moteur de migrations lui-même. */
async function emptyDatabase() {
  const pool = createPool();
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE');
  await pool.query('CREATE SCHEMA public');
  return pool;
}

async function freshDatabase({ parcoursHistoriquesMultiSessions = false } = {}) {
  const pool = createPool();
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE');
  await pool.query('CREATE SCHEMA public');
  await migrate(pool);
  // Certains anciens parcours ouvrent plusieurs clients indépendants sur les mêmes fixtures.
  // Ce réglage est local à leur base fraîche ; les recettes du quota gardent le vrai défaut 1.
  if (parcoursHistoriquesMultiSessions) await pool.query('ALTER TABLE users ALTER COLUMN concurrent_session_limit SET DEFAULT 20');
  return pool;
}

async function startServer(pool) {
  const app = createApplication({ pool });
  const server = createHttpServer({ app, pool });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  // `closeAllConnections` : un flux temps réel (SSE) laissé ouvert ne doit pas bloquer la fin
  // des tests. Sans cela, la suite reste suspendue après le dernier test.
  return { server, base, app, close: () => new Promise((resolve) => {
    server.closeAllConnections?.();
    server.close(resolve);
  }) };
}

/** Client HTTP minimal : conserve les cookies, renvoie statut + corps JSON. */
function client(base) {
  let cookie = '';
  return {
    get cookie() { return cookie; },
    set cookie(value) { cookie = value; },
    async request(method, path, body) {
      const response = await fetch(base + path, {
        method,
        headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      const setCookie = response.headers.getSetCookie?.() || [];
      const session = setCookie.find((value) => value.startsWith('md_session='));
      if (session) {
        const raw = session.split(';')[0];
        cookie = /md_session=$/.test(raw) ? '' : raw;
      }
      const text = await response.text();
      let json = null;
      try { json = JSON.parse(text); } catch (_) { json = text; }
      return { status: response.status, body: json, headers: response.headers };
    },
    get(p) { return this.request('GET', p); },
    post(p, b) { return this.request('POST', p, b || {}); },
    patch(p, b) { return this.request('PATCH', p, b || {}); },
    put(p, b) { return this.request('PUT', p, b || {}); },
    del(p, b) { return this.request('DELETE', p, b); },
    delete(p, b) { return this.request('DELETE', p, b); },
  };
}

/**
 * Comptes de test.
 *
 * Un compte marchand créé « actif » par les tests est considéré comme ACTIVÉ : la règle métier
 * (aucun QR de table sans QR d'activation) est vérifiée par les tests 17, pas contournée ici.
 * Le raccourci est visible et assumé : un code d'activation « utilisé » est posé dans la même
 * transaction, exactement comme le fait l'administration pour un compte repris.
 */
async function createUser(pool, { email, username, displayName, roles = [], admin = false, password = TEST_PASSWORD, status = 'active' }) {
  const hash = await hashPassword(password);
  const marchand = roles.includes('merchant') && status === 'active';
  const { rows } = await pool.query(
    `INSERT INTO users (email, username, display_name, password_hash, status, is_platform_admin, email_verified_at)
     VALUES ($1,$2,$3,$4,$5,$6, now()) RETURNING id`,
    [email || null, username || null, displayName, hash, marchand ? 'activated' : status, admin]);
  for (const role of roles) {
    await pool.query('INSERT INTO user_roles (user_id, role_code) VALUES ($1,$2)', [rows[0].id, role]);
  }
  if (marchand) {
    await pool.query(
      `INSERT INTO merchant_activation_codes (merchant_id, public_code, token_hash, code_secours_hash, status, used_at)
       VALUES ($1, $2, $3, 'test', 'used', now())`,
      [rows[0].id, `t${rows[0].id.slice(0, 7)}`, 'a'.repeat(64)]);
  }
  return rows[0].id;
}

/** Code d'activation utilisé : à poser sur un établissement dont le propriétaire est connu. */
async function activerProprietaire(pool, proprietaireId) {
  await pool.query("UPDATE users SET status = 'activated' WHERE id = $1", [proprietaireId]);
  await pool.query(
    `INSERT INTO merchant_activation_codes (merchant_id, public_code, token_hash, code_secours_hash, status, used_at)
     SELECT $1::uuid, $2, $3, 'test', 'used', now()
      WHERE NOT EXISTS (SELECT 1 FROM merchant_activation_codes WHERE merchant_id = $1 AND status = 'used')`,
    [proprietaireId, `t${String(proprietaireId).slice(0, 7)}`, 'a'.repeat(64)]);
}

module.exports = { freshDatabase, emptyDatabase, startServer, client, createUser, activerProprietaire,
  TEST_PASSWORD, createPool };
