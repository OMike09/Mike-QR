'use strict';

// Commandes, tables, QR, paiements : idempotence, transactions, prix figés, cloisonnement.

const test = require('node:test');
const assert = require('node:assert');
const { freshDatabase, startServer, client, createUser, TEST_PASSWORD } = require('./helpers');

let pool; let server; let base; let venue; let other; let awa; let koffi; let produit; let table1;

test.before(async () => {
  pool = await freshDatabase({ parcoursHistoriquesMultiSessions: true });
  server = await startServer(pool); base = server.base;
  await createUser(pool, { email: 'pdg@o.ci', username: 'pdg', displayName: 'PDG', admin: true });
  await createUser(pool, { email: 'a@o.ci', username: 'awa', displayName: 'Awa', roles: ['merchant'] });
  await createUser(pool, { email: 'b@o.ci', username: 'koffi', displayName: 'Koffi', roles: ['merchant'] });
  await createUser(pool, { email: 's@o.ci', username: 'serveuse', displayName: 'Serveuse', roles: ['waitress'] });
  await createUser(pool, { email: 'w@o.ci', username: 'serveur', displayName: 'Serveur', roles: ['waiter'] });

  const c = client(base); await c.post('/api/auth/login', { identifier: 'pdg', password: TEST_PASSWORD });
  venue = (await c.post('/api/venues', { name: 'Maquis Le Baobab', venueType: 'maquis' })).body.data.id;
  other = (await c.post('/api/venues', { name: 'Bar La Lagune', venueType: 'bar' })).body.data.id;
  await pool.query("UPDATE venues SET owner_id = (SELECT id FROM users WHERE username='awa') WHERE id=$1", [venue]);
  await pool.query("UPDATE venues SET owner_id = (SELECT id FROM users WHERE username='koffi') WHERE id=$1", [other]);
  for (const username of ['serveuse', 'serveur']) {
    await pool.query("INSERT INTO venue_members (venue_id, user_id, role_code) VALUES ($1,(SELECT id FROM users WHERE username=$2),'waitress')", [venue, username]);
  }
  awa = client(base); await awa.post('/api/auth/login', { identifier: 'awa', password: TEST_PASSWORD });
  koffi = client(base); await koffi.post('/api/auth/login', { identifier: 'koffi', password: TEST_PASSWORD });
  produit = (await awa.post(`/api/venues/${venue}/products`, { name: 'Poulet braisé', price: 4500 })).body.data;
  await awa.post(`/api/venues/${venue}/products`, { name: 'Attiéké poisson', price: 3500 });
  table1 = (await awa.post(`/api/venues/${venue}/tables`, {})).body.data;
});

test.after(async () => { await server.close(); await pool.end(); });

test('05.1 — le numéro de table est choisi, contrôlé et unique par établissement', async () => {
  assert.equal(table1.number, 1);
  const second = await awa.post(`/api/venues/${venue}/tables`, { label: '' });
  assert.equal(second.body.data.number, 2, 'sans numéro, le serveur prend le suivant');
  // Convention 0.7.1 : le numéro s'écrit sur deux chiffres (« TABLE 02 »), comme sur les QR.
  assert.equal(second.body.data.label, 'TABLE 02');
  const choisi = await awa.post(`/api/venues/${venue}/tables`, { number: 7, label: 'Terrasse 7' });
  assert.equal(choisi.body.data.number, 7, 'un numéro libre peut être choisi');
  const doublon = await awa.post(`/api/venues/${venue}/tables`, { number: 7 });
  assert.equal(doublon.status, 409, 'un numéro déjà pris est refusé');
  assert.equal(doublon.body.code, 'TABLE_NUMBER_TAKEN');
  const invalide = await awa.post(`/api/venues/${venue}/tables`, { number: 0 });
  assert.equal(invalide.status, 400);
});

test('05.2 — une table occupée refuse une seconde occupation', async () => {
  const first = await awa.post(`/api/venues/${venue}/tables/${table1.id}/occupy`, { guestCount: 2 });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const second = await awa.post(`/api/venues/${venue}/tables/${table1.id}/occupy`, { guestCount: 4 });
  assert.equal(second.status, 409);
  assert.equal(second.body.code, 'TABLE_ALREADY_OCCUPIED');
  const libere = await awa.post(`/api/venues/${venue}/tables/${table1.id}/release`, {});
  assert.equal(libere.status, 200);
  const again = await awa.post(`/api/venues/${venue}/tables/${table1.id}/release`, {});
  assert.equal(again.status, 400, 'libérer une table libre est refusé');
});

test('05.3 — QR : un seul QR actif par table, rotation possible', async () => {
  const first = await awa.post(`/api/venues/${venue}/tables/${table1.id}/qr-code`, {});
  assert.equal(first.status, 201);
  assert.match(first.body.data.public_code, /^[a-z0-9]{10}$/);
  const second = await awa.post(`/api/venues/${venue}/tables/${table1.id}/qr-code`, {});
  assert.equal(second.status, 200);
  assert.equal(second.body.data.public_code, first.body.data.public_code, 'le même QR est renvoyé');
  const rotated = await awa.post(`/api/venues/${venue}/tables/${table1.id}/qr-code`, { rotate: true });
  assert.equal(rotated.status, 201);
  assert.notEqual(rotated.body.data.public_code, first.body.data.public_code);
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM qr_codes WHERE service_point_id=$1 AND is_active", [table1.id]);
  assert.equal(rows[0].n, 1, 'un seul QR actif');
});

test('05.4 — le client scanne le QR et reçoit le menu SANS compte', async () => {
  const qrCode = (await awa.post(`/api/venues/${venue}/tables/${table1.id}/qr-code`, {})).body.data;
  const scan = await client(base).get(`/api/public/qr/${qrCode.public_code}`);
  assert.equal(scan.status, 200, JSON.stringify(scan.body));
  assert.equal(scan.body.data.table.number, 1);
  assert.equal(scan.body.data.menu.length, 2);
  const noms = scan.body.data.menu.map((item) => item.name).sort();
  assert.deepEqual(noms, ['Attiéké poisson', 'Poulet braisé']);
  assert.ok(scan.body.data.menu.every((item) => item.price_xof > 0), 'les prix sont visibles');
});

test('05.5 — commande idempotente : le double envoi ne crée qu’une commande', async () => {
  const key = 'clef-unique-0001';
  const payload = { idempotencyKey: key, items: [{ productId: produit.id, quantity: 2 }], servicePointId: table1.id };
  const first = await awa.post(`/api/venues/${venue}/orders`, payload);
  const second = await awa.post(`/api/venues/${venue}/orders`, payload);
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.equal(second.status, 200);
  assert.equal(second.body.data.order.id, first.body.data.order.id, 'même commande renvoyée');
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM orders WHERE venue_id=$1', [venue]);
  assert.equal(rows[0].n, 1);
});

test('05.6 — les totaux sont calculés par le serveur, le prix envoyé est ignoré', async () => {
  const r = await awa.post(`/api/venues/${venue}/orders`, {
    idempotencyKey: 'clef-prix-0002',
    items: [{ productId: produit.id, quantity: 2, unitPrice: 1 }],
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(Number(r.body.data.order.total_xof), 9000);
  const detail = await awa.get(`/api/venues/${venue}/orders/${r.body.data.order.id}`);
  assert.equal(detail.body.data.items[0].unit_price_xof, 4500);
});

test('05.7 — le prix d’une commande passée ne change pas quand le menu change', async () => {
  const r = await awa.post(`/api/venues/${venue}/orders`, {
    idempotencyKey: 'clef-fige-0003', items: [{ productId: produit.id, quantity: 1 }],
  });
  await awa.patch(`/api/venues/${venue}/products/${produit.id}`, { price: 6000 });
  const detail = await awa.get(`/api/venues/${venue}/orders/${r.body.data.order.id}`);
  assert.equal(detail.body.data.items[0].unit_price_xof, 4500, 'ancien prix conservé');
  assert.equal(Number(detail.body.data.total_xof), 4500);
  await awa.patch(`/api/venues/${venue}/products/${produit.id}`, { price: 4500 });
});

test('05.8 — une commande ne peut pas citer un produit d’un autre établissement', async () => {
  const produitLagune = (await koffi.post(`/api/venues/${other}/products`, { name: 'Bière', price: 1500 })).body.data;
  const r = await awa.post(`/api/venues/${venue}/orders`, {
    idempotencyKey: 'clef-fuite-0004', items: [{ productId: produitLagune.id, quantity: 1 }],
  });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /n’existe pas dans cet établissement/);
});

test('05.9 — transitions de statut contrôlées', async () => {
  const r = await awa.post(`/api/venues/${venue}/orders`, {
    idempotencyKey: 'clef-statut-0005', items: [{ productId: produit.id, quantity: 1 }],
  });
  const id = r.body.data.order.id;
  assert.equal((await awa.post(`/api/venues/${venue}/orders/${id}/status`, { status: 'completed' })).status, 409, 'pending → completed interdit');
  assert.equal((await awa.post(`/api/venues/${venue}/orders/${id}/status`, { status: 'confirmed' })).status, 200);
  assert.equal((await awa.post(`/api/venues/${venue}/orders/${id}/status`, { status: 'preparing' })).status, 200);
  assert.equal((await awa.post(`/api/venues/${venue}/orders/${id}/status`, { status: 'preparing' })).status, 200, 'rejeu idempotent du même statut');
  const retour = await awa.post(`/api/venues/${venue}/orders/${id}/status`, { status: 'confirmed' });
  assert.equal(retour.status, 409, 'on ne revient pas en arrière dans le flux');
  assert.equal(retour.body.code, 'INVALID_TRANSITION');
});

test('05.10 — paiement partiel puis total, statut recalculé', async () => {
  const r = await awa.post(`/api/venues/${venue}/orders`, {
    idempotencyKey: 'clef-paie-0006', items: [{ productId: produit.id, quantity: 2 }],
  });
  const id = r.body.data.order.id;
  const partial = await awa.post(`/api/venues/${venue}/orders/${id}/payments`, { amount: 4000, method: 'cash' });
  assert.equal(partial.status, 201, JSON.stringify(partial.body));
  assert.equal(partial.body.data.remaining, 5000);
  await awa.post(`/api/venues/${venue}/payments/${partial.body.data.payment.id}/confirm`, {});
  let order = await awa.get(`/api/venues/${venue}/orders/${id}`);
  assert.equal(order.body.data.payment_status, 'partial');
  const tooMuch = await awa.post(`/api/venues/${venue}/orders/${id}/payments`, { amount: 9999, method: 'cash' });
  assert.equal(tooMuch.status, 400, 'on ne peut pas encaisser plus que le dû');
  const rest = await awa.post(`/api/venues/${venue}/orders/${id}/payments`, { amount: 5000, method: 'mobile_money', reference: 'WAVE-123' });
  await awa.post(`/api/venues/${venue}/payments/${rest.body.data.payment.id}/confirm`, {});
  order = await awa.get(`/api/venues/${venue}/orders/${id}`);
  assert.equal(order.body.data.payment_status, 'paid');
  assert.equal((await awa.post(`/api/venues/${venue}/orders/${id}/status`, { status: 'cancelled' })).status, 403, 'une commande payée ne s’annule pas');
});

test('05.11 — une serveuse n’encaisse pas : permission refusée côté serveur', async () => {
  const serveuse = client(base); await serveuse.post('/api/auth/login', { identifier: 'serveuse', password: TEST_PASSWORD });
  const r = await serveuse.post(`/api/venues/${venue}/orders`, {
    idempotencyKey: 'clef-serv-0007', items: [{ productId: produit.id, quantity: 1 }],
  });
  assert.equal(r.status, 201, 'elle peut prendre la commande');
  const id = r.body.data.order.id;
  // Une serveuse enregistre l'encaissement mais ne le confirme pas.
  const pay = await serveuse.post(`/api/venues/${venue}/orders/${id}/payments`, { amount: 1000, method: 'cash' });
  assert.equal(pay.status, 201);
  const confirm = await serveuse.post(`/api/venues/${venue}/payments/${pay.body.data.payment.id}/confirm`, {});
  assert.equal(confirm.status, 403);
  assert.equal(confirm.body.code, 'MISSING_PERMISSION');
});

test('05.12 — commande publique par QR, sans compte, puis cloisonnement', async () => {
  const qrCode = (await awa.post(`/api/venues/${venue}/tables/${table1.id}/qr-code`, {})).body.data;
  const anon = client(base);
  const r = await anon.post(`/api/public/qr/${qrCode.public_code}/orders`, {
    items: [{ productId: produit.id, quantity: 1 }], idempotencyKey: 'client-anonyme-1', customerName: 'Client de passage',
    customerPhone: '+225 07 00 00 00 00' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.data.table, 'TABLE 01');
  const { rows } = await pool.query('SELECT customer_id, created_by, service_point_id FROM orders WHERE reference = $1', [r.body.data.reference]);
  assert.equal(rows[0].customer_id, null, 'aucun compte client créé');
  assert.equal(rows[0].created_by, null);
  assert.equal(rows[0].service_point_id, table1.id);
  // Koffi ne voit pas cette commande.
  const fuite = await koffi.get(`/api/venues/${venue}/orders`);
  assert.equal(fuite.status, 404);
  const chezLui = await koffi.get(`/api/venues/${other}/orders`);
  assert.equal(chezLui.body.data.length, 0);
});

test('Badge commandes : lecture personnelle, répétable et isolée',async()=>{
 const path=`/api/venues/${venue}/order-notifications`;
 const staff=client(base);assert.equal((await staff.post('/api/auth/login',{identifier:'serveuse',password:TEST_PASSWORD})).status,200);
 const created=await awa.post(`/api/venues/${venue}/orders`,{idempotencyKey:'badge-md77-commande',items:[{productId:produit.id,quantity:1}]});
 assert.equal(created.status,201,JSON.stringify(created.body));
 const before=await awa.get(path);assert.equal(before.status,200);assert.ok(before.body.data.count>0);
 const colleague=await staff.get(path);assert.equal(colleague.status,200,JSON.stringify(colleague.body));assert.ok(colleague.body.data.count>0);
 for(let i=0;i<2;i++)assert.equal((await awa.post(path+'/read',{cutoff:new Date().toISOString()})).status,200);
 assert.equal((await awa.get(path)).body.data.count,0);
 assert.equal((await staff.get(path)).body.data.count,colleague.body.data.count);
 assert.ok([403,404].includes((await koffi.get(path)).status));
 const {rows:[order]}=await pool.query('SELECT status FROM orders WHERE id=$1',[created.body.data.order.id]);assert.equal(order.status,'pending');
});
