'use strict';

// Lot 2 / 5 / 6 : campagnes et ciblage d'annonces, lecture publique reprise en SSE,
// reçus idempotents au passage « Servie », visibilité PDG et couleur globale des quantités.

const test = require('node:test');
const assert = require('node:assert/strict');
const { freshDatabase, startServer, client, createUser, TEST_PASSWORD } = require('./helpers');

let pool; let serveur; let base;
let pdg; let marchand; let gerant; let serveurCompte;
let venueId; const codeQr = 'lot34venueqr';

async function connexion(identifiant) {
  const compte = client(base);
  const resultat = await compte.post('/api/auth/login', { identifier: identifiant, password: TEST_PASSWORD });
  assert.equal(resultat.status, 200, `connexion ${identifiant} : ${JSON.stringify(resultat.body)}`);
  return compte;
}

test.before(async () => {
  pool = await freshDatabase();
  serveur = await startServer(pool);
  base = serveur.base;

  await createUser(pool, { email: 'pdg@lot34.ci', username: 'pdg.lot34', displayName: 'PDG Lot 34', admin: true });
  const marchandId = await createUser(pool, { email: 'marchand@lot34.ci', username: 'marchand.lot34', displayName: 'Marchand Lot 34', roles: ['merchant'] });
  const gerantId = await createUser(pool, { email: 'gerant@lot34.ci', username: 'gerant.lot34', displayName: 'Gérant Lot 34', roles: ['venue_manager'] });
  const serveurId = await createUser(pool, { email: 'serveur@lot34.ci', username: 'serveur.lot34', displayName: 'Serveur Lot 34', roles: ['waiter'] });
  venueId = (await pool.query(
    `INSERT INTO venues (owner_id, name, slug, venue_type, city, status, phone)
     VALUES ($1, 'Établissement Lot 34', 'etab-lot34', 'restaurant', 'Abidjan', 'active', '0707003400') RETURNING id`,
    [marchandId])).rows[0].id;
  await pool.query(
    `INSERT INTO venue_members (venue_id, user_id, role_code) VALUES
      ($1,$2,'merchant'), ($1,$3,'venue_manager'), ($1,$4,'waiter')`,
    [venueId, marchandId, gerantId, serveurId]);
  await pool.query(
    `INSERT INTO qr_codes (venue_id, public_code, kind, label) VALUES ($1,$2,'venue','Accueil')`,
    [venueId, codeQr]);

  pdg = await connexion('pdg.lot34');
  marchand = await connexion('marchand.lot34');
  gerant = await connexion('gerant.lot34');
  serveurCompte = await connexion('serveur.lot34');
});

test.after(async () => { await serveur.close(); await pool.end(); });

test('34.1 — le QR public ne renvoie plus d’annonces ni de flux', async()=>{
 const main=await client(base).get(`/api/public/qr/${codeQr}`);assert.equal(main.status,200);assert.ok(!Object.hasOwn(main.body.data,'announcements'));
 assert.equal((await client(base).get(`/api/public/qr/${codeQr}/announcements/events`)).status,404);
});

test('34.4 — « Servie » crée un reçu unique; le PDG peut masquer le total sans effacer la caisse', async () => {
  const { rows } = await pool.query(
    `INSERT INTO orders (venue_id, reference, idempotency_key, customer_phone, status,
                        subtotal_xof, total_xof, payment_status)
     VALUES ($1,'TEMP-LOT34','cash-receipt-lot34','0707003410','pending',7250,7250,'unpaid') RETURNING id`,
    [venueId]);
  const orderId = rows[0].id;

  const acceptee = await marchand.post(`/api/venues/${venueId}/circuit/${orderId}/accepter`, {});
  assert.equal(acceptee.status, 200, JSON.stringify(acceptee.body));
  const servie = await marchand.post(`/api/venues/${venueId}/circuit/${orderId}/servir`, {});
  assert.equal(servie.status, 200, JSON.stringify(servie.body));
  assert.equal(servie.body.data.commande.status, 'served');
  const rejouee = await marchand.post(`/api/venues/${venueId}/circuit/${orderId}/servir`, {});
  assert.equal(rejouee.status, 200, JSON.stringify(rejouee.body));
  assert.equal(rejouee.body.data.deja, true);

  const recu = await pool.query('SELECT amount_xof, received_by, source FROM cash_receipts WHERE order_id=$1', [orderId]);
  assert.equal(recu.rows.length, 1, 'clé primaire et transaction empêchent le doublon');
  assert.equal(Number(recu.rows[0].amount_xof), 7250);
  assert.equal(recu.rows[0].source, 'served');
  const historique = await marchand.get(`/api/venues/${venueId}/circuit/servies`);
  assert.equal(historique.status, 200, JSON.stringify(historique.body));
  assert.equal(historique.body.data.total, 7250, 'le total quotidien lit les reçus, pas un second calcul indépendant');
  assert.equal(historique.body.data.reçus, 1);

  let tableau = await marchand.get('/api/merchant/dashboard');
  assert.equal(tableau.status, 200, JSON.stringify(tableau.body));
  assert.equal(Number(tableau.body.data.encaisse), 7250);
  assert.equal(tableau.body.data.cashVisible, true);
  assert.equal(tableau.body.data.cashColor, '#DC2626');
  assert.equal(tableau.body.data.cashSize, 'medium');
  assert.equal(tableau.body.data.cashStyle, 'bold');
  const dashboardGerant = await gerant.get('/api/merchant/dashboard');
  assert.equal(dashboardGerant.status, 200, JSON.stringify(dashboardGerant.body));
  assert.equal(dashboardGerant.body.data.cashVisible, true, 'le rôle gérant est autorisé par défaut');
  const dashboardServeur = await serveurCompte.get('/api/merchant/dashboard');
  assert.equal(dashboardServeur.status, 200, JSON.stringify(dashboardServeur.body));
  assert.equal(dashboardServeur.body.data.cashVisible, false, 'le rôle serveur est masqué par défaut');
  assert.equal(dashboardServeur.body.data.encaisse, null, 'le total n’est pas transmis à un rôle non autorisé');

  const invalidRole = await pdg.put('/api/admin/settings', { values: { 'dashboard.merchant_cash_roles': ['merchant','unknown'] } });
  assert.equal(invalidRole.status, 400);
  assert.equal(invalidRole.body.code, 'CASH_ROLES');
  const invalidStyle = await pdg.put('/api/admin/settings', { values: { 'dashboard.merchant_cash_style': 'blink' } });
  assert.equal(invalidStyle.status, 400);
  assert.equal(invalidStyle.body.code, 'CASH_PRESENTATION');

  const changement = await pdg.put('/api/admin/settings', { values: {
    'dashboard.merchant_cash_visible': false,
    'dashboard.merchant_cash_color': '#123ABC', 'dashboard.merchant_cash_size': 'large',
    'dashboard.merchant_cash_style': 'italic', 'dashboard.merchant_cash_roles': ['merchant'],
    'stock.quantity_color': '#123ABC',
    'stock.quantity_size': 'large', 'stock.quantity_style': 'italic',
  } });
  assert.equal(changement.status, 200, JSON.stringify(changement.body));
  tableau = await marchand.get('/api/merchant/dashboard');
  assert.equal(tableau.status, 200);
  assert.equal(tableau.body.data.cashVisible, true, 'le propriétaire conserve son accès');
  assert.equal(Number(tableau.body.data.encaisse), 7250, 'masquer le total ne supprime pas les reçus pour un rôle autorisé');
  assert.equal(tableau.body.data.cashColor, '#123ABC');
  assert.equal(tableau.body.data.cashSize, 'large');
  assert.equal(tableau.body.data.cashStyle, 'italic');
  const dashboardGerantApres = await gerant.get('/api/merchant/dashboard');
  assert.equal(dashboardGerantApres.body.data.cashVisible, false);
  assert.equal(dashboardGerantApres.body.data.encaisse, null, 'le rôle exclu ne reçoit pas le total dans la réponse API');
  const menu = await fetch(`${base}/api/public/qr/${codeQr}`);
  const menuData = await menu.json();
  assert.equal(menuData.data.venue.charte.quantityColor, '#123ABC');
  assert.equal(menuData.data.venue.charte.quantitySize, 'large');
  assert.equal(menuData.data.venue.charte.quantityStyle, 'italic');

  const refus = await marchand.put('/api/admin/settings', { values: { 'stock.quantity_color': '#111111' } });
  assert.equal(refus.status, 403, 'un marchand ne peut pas changer le réglage global du PDG');
});
