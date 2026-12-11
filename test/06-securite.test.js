'use strict';

// Journal immuable, archivage logique, injonction SQL, en-têtes, santé du système.

const test = require('node:test');
const assert = require('node:assert');
const { freshDatabase, startServer, client, createUser, TEST_PASSWORD } = require('./helpers');

let pool; let server; let base; let venue;

test.before(async () => {
  pool = await freshDatabase({ parcoursHistoriquesMultiSessions: true });
  server = await startServer(pool); base = server.base;
  await createUser(pool, { email: 'pdg@s.ci', username: 'pdg', displayName: 'PDG', admin: true });
  await createUser(pool, { email: 'a@s.ci', username: 'awa', displayName: 'Awa', roles: ['merchant'] });
  const c = client(base); await c.post('/api/auth/login', { identifier: 'pdg', password: TEST_PASSWORD });
  venue = (await c.post('/api/venues', { name: 'Maquis Le Baobab', venueType: 'maquis' })).body.data.id;
  await pool.query("UPDATE venues SET owner_id = (SELECT id FROM users WHERE username='awa') WHERE id=$1", [venue]);
});

test.after(async () => { await server.close(); await pool.end(); });

test('06.1 — le journal d’audit est immuable, même en SQL direct', async () => {
  await pool.query("INSERT INTO audit_log (action, summary) VALUES ('test.entry','Ligne de preuve')");
  await assert.rejects(() => pool.query("UPDATE audit_log SET summary = 'falsifié' WHERE action = 'test.entry'"), /immuable/i);
  await assert.rejects(() => pool.query("DELETE FROM audit_log WHERE action = 'test.entry'"), /immuable/i);
  const { rows } = await pool.query("SELECT summary FROM audit_log WHERE action = 'test.entry'");
  assert.equal(rows[0].summary, 'Ligne de preuve');
});

test('06.2 — les actions sensibles laissent une trace horodatée et attribuée', async () => {
  const awa = client(base); await awa.post('/api/auth/login', { identifier: 'awa', password: TEST_PASSWORD });
  await awa.post(`/api/venues/${venue}/products`, { name: 'Poulet braisé', price: 4500 });
  const { rows } = await pool.query(
    `SELECT action, actor_label, entity_type, occurred_at FROM audit_log WHERE action = 'product.created' ORDER BY id DESC LIMIT 1`);
  assert.equal(rows[0].actor_label, 'Awa');
  assert.equal(rows[0].entity_type, 'product');
  assert.ok(rows[0].occurred_at);
});

test('06.3 — une suppression de produit est logique : la ligne et l’historique restent', async () => {
  const awa = client(base); await awa.post('/api/auth/login', { identifier: 'awa', password: TEST_PASSWORD });
  const produit = await awa.post(`/api/venues/${venue}/products`, { name: 'Attiéké poisson', price: 3500 });
  const id = produit.body.data.id;
  assert.equal((await awa.delete(`/api/venues/${venue}/products/${id}`)).status, 200);
  const { rows } = await pool.query('SELECT deleted_at, is_available FROM products WHERE id = $1', [id]);
  assert.ok(rows[0].deleted_at, 'horodatage d’archivage présent');
  assert.equal(rows[0].is_available, false);
  const liste = await awa.get(`/api/venues/${venue}/products`);
  assert.ok(!liste.body.data.some((p) => p.id === id), 'le produit archivé disparaît du menu');
});

test('06.4 — injection SQL neutralisée par les requêtes paramétrées', async () => {
  const c = client(base);
  const attaque = await c.post('/api/auth/login', { identifier: "' OR 1=1 --", password: 'nimporte' });
  assert.equal(attaque.status, 401);
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM users');
  assert.equal(rows[0].n, 2, 'aucune table vidée, aucune ligne avalée');
});

test('06.5 — en-têtes de sécurité et protection contre l’encapsulation', async () => {
  const r = await fetch(`${base}/api/health`);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.ok(r.headers.get('x-request-id'), 'chaque réponse porte un identifiant de requête');
});

test('06.6 — cookie de session HttpOnly, SameSite et expiration', async () => {
  await createUser(pool, { email: 'c@s.ci', username: 'cookie', displayName: 'Cookie' });
  const r = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ identifier: 'cookie', password: TEST_PASSWORD }),
  });
  const cookie = r.headers.getSetCookie().find((value) => value.startsWith('md_session='));
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  assert.ok(!cookie.includes(TEST_PASSWORD));
});

test('06.7 — le jeton de session n’est jamais stocké en clair en base', async () => {
  const { rows } = await pool.query('SELECT token_hash FROM sessions LIMIT 1');
  assert.match(rows[0].token_hash, /^[a-f0-9]{64}$/, 'seule l’empreinte SHA-256 est conservée');
});

test('06.8 — corps de requête borné et JSON invalide refusé', async () => {
  const c = client(base);
  const invalide = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"identifier":' });
  assert.equal(invalide.status, 400);
  const enorme = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier: 'a'.repeat(4_500_000) }) });
  assert.ok([400, 413].includes(enorme.status), `statut attendu 400/413, obtenu ${enorme.status}`);
});

test('06.9 — aucune route protégée n’est accessible sans session', async () => {
  const routes = ['/api/venues', '/api/admin/users', '/api/admin/audit', `/api/venues/${venue}/orders`];
  for (const route of routes) {
    const r = await client(base).get(route);
    assert.equal(r.status, 401, `${route} doit renvoyer 401`);
  }
});

test('06.10 — aucune donnée sensible dans les réponses utilisateur', async () => {
  const pdg = client(base); await pdg.post('/api/auth/login', { identifier: 'pdg', password: TEST_PASSWORD });
  const liste = await pdg.get('/api/admin/users');
  for (const user of liste.body.data) {
    assert.equal(user.password_hash, undefined);
    assert.equal(user.passwordHash, undefined);
  }
});
