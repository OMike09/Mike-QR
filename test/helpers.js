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

const TEST_PASSWORD = 'MotDePasse-Test-2026!';

/** Base vide (aucune migration) : pour tester le moteur de migrations lui-même. */
async function emptyDatabase() {
  const pool = createPool();
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE');
  await pool.query('CREATE SCHEMA public');
  return pool;
}

async function freshDatabase() {
  const pool = createPool();
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE');
  await pool.query('CREATE SCHEMA public');
  await migrate(pool);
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

async function createUser(pool, { email, username, displayName, roles = [], admin = false, password = TEST_PASSWORD, status = 'active' }) {
  const hash = await hashPassword(password);
  const { rows } = await pool.query(
    `INSERT INTO users (email, username, display_name, password_hash, status, is_platform_admin, email_verified_at)
     VALUES ($1,$2,$3,$4,$5,$6, now()) RETURNING id`,
    [email || null, username || null, displayName, hash, status, admin]);
  for (const role of roles) {
    await pool.query('INSERT INTO user_roles (user_id, role_code) VALUES ($1,$2)', [rows[0].id, role]);
  }
  return rows[0].id;
}

module.exports = { freshDatabase, emptyDatabase, startServer, client, createUser, TEST_PASSWORD, createPool };
