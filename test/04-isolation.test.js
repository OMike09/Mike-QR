'use strict';

// La démonstration centrale du cahier des charges : deux établissements, aucune fuite de données.

const test = require('node:test');
const assert = require('node:assert');
const { freshDatabase, startServer, client, createUser, TEST_PASSWORD } = require('./helpers');

let pool; let server; let base; let baobab; let lagune; let serveuseA;

test.before(async () => {
  pool = await freshDatabase({ parcoursHistoriquesMultiSessions: true });
  server = await startServer(pool); base = server.base;
  const pdg = await createUser(pool, { email: 'pdg@i.ci', username: 'pdg', displayName: 'PDG', admin: true });
  await createUser(pool, { email: 'a@i.ci', username: 'awa', displayName: 'Awa', roles: ['merchant'] });
  await createUser(pool, { email: 'b@i.ci', username: 'koffi', displayName: 'Koffi', roles: ['merchant'] });
  serveuseA = await createUser(pool, { email: 's@i.ci', username: 'serveuse', displayName: 'Serveuse A', roles: ['waitress'] });
  const c = client(base); await c.post('/api/auth/login', { identifier: 'pdg', password: TEST_PASSWORD });
  baobab = (await c.post('/api/venues', { name: 'Maquis Le Baobab', venueType: 'maquis' })).body.data.id;
  lagune = (await c.post('/api/venues', { name: 'Bar La Lagune', venueType: 'bar' })).body.data.id;
  await pool.query("UPDATE venues SET owner_id = (SELECT id FROM users WHERE username='awa') WHERE id = $1", [baobab]);
  await pool.query("UPDATE venues SET owner_id = (SELECT id FROM users WHERE username='koffi') WHERE id = $1", [lagune]);
  await pool.query("INSERT INTO venue_members (venue_id, user_id, role_code) VALUES ($1,$2,'waitress')", [baobab, serveuseA]);
});

test.after(async () => { await server.close(); await pool.end(); });

async function login(identifier) {
  const c = client(base);
  const r = await c.post('/api/auth/login', { identifier, password: TEST_PASSWORD });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return c;
}

test('04.1 — chaque marchand ne voit que son établissement', async () => {
  const awa = await login('awa');
  const listeA = await awa.get('/api/venues');
  assert.equal(listeA.body.data.length, 1);
  assert.equal(listeA.body.data[0].id, baobab);
  const koffi = await login('koffi');
  const listeB = await koffi.get('/api/venues');
  assert.equal(listeB.body.data.length, 1);
  assert.equal(listeB.body.data[0].id, lagune);
});

test('04.2 — accéder à l’établissement d’un autre marchand renvoie 404, jamais 403', async () => {
  const awa = await login('awa');
  const fuite = await awa.get(`/api/venues/${lagune}`);
  assert.equal(fuite.status, 404, 'on ne révèle pas l’existence de l’établissement d’autrui');
  const patch = await awa.patch(`/api/venues/${lagune}`, { name: 'Détournement' });
  assert.equal(patch.status, 404);
  const { rows } = await pool.query('SELECT name FROM venues WHERE id = $1', [lagune]);
  assert.equal(rows[0].name, 'Bar La Lagune', 'aucune modification n’a été appliquée');
});

test('04.3 — le catalogue est cloisonné', async () => {
  const awa = await login('awa');
  const produit = await awa.post(`/api/venues/${baobab}/products`, { name: 'Poulet braisé', price: 4500 });
  assert.ok([200, 201].includes(produit.status), JSON.stringify(produit.body));
  const koffi = await login('koffi');
  const chezKoffi = await koffi.get(`/api/venues/${baobab}/products`);
  assert.equal(chezKoffi.status, 404);
  const sesProduits = await koffi.get(`/api/venues/${lagune}/products`);
  assert.equal(sesProduits.body.data.length, 0, 'le produit d’Awa n’apparaît pas chez Koffi');
});

test('04.4 — anti-doublon de produit dans un même établissement (insensible à la casse)', async () => {
  const awa = await login('awa');
  const doublon = await awa.post(`/api/venues/${baobab}/products`, { name: 'POULET BRAISÉ', price: 5000 });
  assert.equal(doublon.status, 409, JSON.stringify(doublon.body));
  // Le même nom reste possible dans un autre établissement : l'unicité est par établissement.
  const koffi = await login('koffi');
  const ailleurs = await koffi.post(`/api/venues/${lagune}/products`, { name: 'Poulet braisé', price: 4300 });
  assert.ok([200, 201].includes(ailleurs.status), JSON.stringify(ailleurs.body));
});

test('04.5 — l’employée ne peut pas déborder de son établissement', async () => {
  const s = await login('serveuse');
  assert.equal((await s.get(`/api/venues/${baobab}`)).status, 200);
  assert.equal((await s.get(`/api/venues/${lagune}`)).status, 404);
  // Et elle ne peut pas modifier le menu de son propre établissement : permission absente.
  const menu = await s.post(`/api/venues/${baobab}/products`, { name: 'Gratuit', price: 0 });
  assert.equal(menu.status, 403);
  assert.equal(menu.body.code, 'MISSING_PERMISSION');
});

test('04.6 — le PDG voit les deux établissements, avec des identifiants distincts', async () => {
  const pdg = await login('pdg');
  const liste = await pdg.get('/api/admin/venues');
  assert.equal(liste.status, 200);
  const ids = liste.body.data.map((v) => v.id);
  assert.ok(ids.includes(baobab) && ids.includes(lagune));
  assert.notEqual(baobab, lagune);
});
