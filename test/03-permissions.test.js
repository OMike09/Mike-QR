'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { freshDatabase, startServer, client, createUser, TEST_PASSWORD } = require('./helpers');

let pool; let server; let base;
test.before(async () => { pool = await freshDatabase({ parcoursHistoriquesMultiSessions: true }); server = await startServer(pool); base = server.base; });
test.after(async () => { await server.close(); await pool.end(); });

async function login(identifier) {
  const c = client(base);
  const result = await c.post('/api/auth/login', { identifier, password: TEST_PASSWORD });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  return c;
}

test('03.1 — un gestionnaire de plateforme n’a AUCUN droit par défaut', async () => {
  await createUser(pool, { email: 'gm@test.ci', username: 'gest', displayName: 'Gestionnaire', roles: ['platform_manager'] });
  const c = await login('gest');
  const me = await c.get('/api/auth/me');
  assert.equal(me.status, 200);
  assert.deepEqual(me.body.data.permissions, [], 'aucune permission accordée par défaut');
  const users = await c.get('/api/admin/users');
  assert.equal(users.status, 403, 'sans permission, l’accès est refusé');
  assert.equal(users.body.code, 'MISSING_PERMISSION');
});

test('03.2 — le PDG accorde un droit précis au gestionnaire, puis le retire', async () => {
  await createUser(pool, { email: 'pdg@test.ci', username: 'pdg', displayName: 'PDG', admin: true });
  const { rows } = await pool.query("SELECT id FROM users WHERE username = 'gest'");
  const managerId = rows[0].id;
  const pdg = await login('pdg');
  const grant = await pdg.put(`/api/admin/users/${managerId}/permissions/platform.manage_users`, { allowed: true, reason: 'Recette' });
  assert.equal(grant.status, 200, JSON.stringify(grant.body));
  const manager = await login('gest');
  assert.equal((await manager.get('/api/admin/users')).status, 200, 'le droit accordé s’applique immédiatement');
  const revoke = await pdg.put(`/api/admin/users/${managerId}/permissions/platform.manage_users`, { allowed: false, reason: 'Fin de mission' });
  assert.equal(revoke.status, 200);
  assert.equal((await manager.get('/api/admin/users')).status, 403, 'le retrait s’applique immédiatement, sans reconnexion');
});

test('03.3 — une permission inconnue est refusée', async () => {
  const pdg = await login('pdg');
  const { rows } = await pool.query("SELECT id FROM users WHERE username = 'gest'");
  const result = await pdg.put(`/api/admin/users/${rows[0].id}/permissions/dormir.sur_le_poste`, { allowed: true });
  assert.equal(result.status, 400);
});

test('03.4 — les permissions d’un rôle sont exactement celles attendues (serveuse)', async () => {
  const { rows } = await pool.query(
    `SELECT permission_code FROM role_permissions WHERE role_code = 'waitress' ORDER BY 1`);
  const codes = rows.map((row) => row.permission_code);
  assert.ok(codes.includes('orders.create'));
  assert.ok(codes.includes('tables.occupy'));
  assert.ok(!codes.includes('payments.confirm'), 'une serveuse ne confirme pas un paiement');
  assert.ok(!codes.includes('venue.manage_staff'), 'une serveuse ne gère pas le personnel');
  assert.ok(!codes.includes('catalog.manage'), 'une serveuse ne modifie pas le menu');
});

test('03.5 — aucune permission n’est accordée au gestionnaire de plateforme par la base', async () => {
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM role_permissions WHERE role_code = 'platform_manager'");
  assert.equal(rows[0].n, 0);
});
