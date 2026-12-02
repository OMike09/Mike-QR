'use strict';

// LOT 3 — ALERTES DE RUPTURE PERSISTANTES : notifications privées par membre et réglage PDG.
// Le parcours de vente, la correction de stock, l'idempotence et les droits sont vérifiés sur PostgreSQL.

process.env.PUBLIC_BASE_URL = 'https://mikedigital.com';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { freshDatabase, startServer, client, createUser, TEST_PASSWORD } = require('./helpers');

let pool; let serveur; let base;
let pdg; let marchand; let personnel; let sansPermission;
let pdgId; let marchandId; let personnelId; let sansPermissionId; let venueId; let produitId; let qrCode;
const cleCommande = 'stock-alert-commande-unique-32';

async function connecter(username) {
  const compte = client(base);
  const resultat = await compte.post('/api/auth/login', { identifier: username, password: TEST_PASSWORD });
  assert.equal(resultat.status, 200, `connexion ${username}: ${JSON.stringify(resultat.body)}`);
  return compte;
}

async function commander(cle = cleCommande) {
  return client(base).post(`/api/public/qr/${qrCode}/orders`, {
    customerPhone: '+225 07 00 00 00 00',
    items: [{ productId: produitId, quantity: 2 }],
    idempotencyKey: cle,
  });
}

async function nombreAlertes() {
  const { rows } = await pool.query(
    "SELECT count(*)::int AS n FROM notifications WHERE venue_id=$1 AND kind='stock.out'", [venueId]);
  return rows[0].n;
}

async function restocker(delta = 2) {
  const resultat = await marchand.post(`/api/venues/${venueId}/stocks/${produitId}`, {
    delta, motif: 'Réapprovisionnement de test',
  });
  assert.equal(resultat.status, 201, JSON.stringify(resultat.body));
  return resultat;
}

test.before(async () => {
  pool = await freshDatabase();
  serveur = await startServer(pool);
  base = serveur.base;

  pdgId = await createUser(pool, { username: 'pdg.stock.alertes', displayName: 'PDG Alertes Stock',
    roles: ['platform_admin'], admin: true });
  marchandId = await createUser(pool, { username: 'marchand.stock.alertes', displayName: 'Marchand Alertes',
    roles: ['merchant'] });
  const { rows: [venue] } = await pool.query(
    `INSERT INTO venues (name, slug, venue_type, owner_id, city, status)
     VALUES ('Établissement Alertes Stock', 'etablissement-alertes-stock', 'restaurant', $1, 'Abidjan', 'active')
     RETURNING id`, [marchandId]);
  venueId = venue.id;
  await pool.query(
    `INSERT INTO venue_members (venue_id, user_id, role_code, status)
     VALUES ($1,$2,'merchant','active')`, [venueId, marchandId]);

  personnelId = await createUser(pool, { username: 'serveur.stock.alertes', displayName: 'Serveur Alertes', roles: ['waiter'] });
  await pool.query(
    `INSERT INTO venue_members (venue_id, user_id, role_code, status)
     VALUES ($1,$2,'waiter','active')`, [venueId, personnelId]);
  sansPermissionId = await createUser(pool, { username: 'serveur.sans.alerte', displayName: 'Serveur sans alerte', roles: ['waiter'] });
  await pool.query(
    `INSERT INTO venue_members (venue_id, user_id, role_code, status)
     VALUES ($1,$2,'waiter','active')`, [venueId, sansPermissionId]);
  await pool.query(
    `INSERT INTO user_permissions (user_id, permission_code, allowed, reason)
     VALUES ($1,'notifications.view',false,'Retrait explicite de la permission')`, [sansPermissionId]);

  pdg = await connecter('pdg.stock.alertes');
  marchand = await connecter('marchand.stock.alertes');
  personnel = await connecter('serveur.stock.alertes');
  sansPermission = await connecter('serveur.sans.alerte');

  const table = await marchand.post(`/api/venues/${venueId}/tables`, { number: 881, label: 'Table Alertes', seats: 2 });
  assert.ok([200, 201].includes(table.status), JSON.stringify(table.body));
  const qr = await marchand.post(`/api/venues/${venueId}/tables/${table.body.data.id}/qr-code`, {});
  assert.ok([200, 201].includes(qr.status), JSON.stringify(qr.body));
  qrCode = qr.body.data.public_code;

  const produit = await marchand.post('/api/merchant/products', {
    name: 'Jus de gingembre épuisable', price: 1200, serviceMode: 'direct',
    trackStock: true, stockQuantity: 2,
  });
  assert.equal(produit.status, 201, JSON.stringify(produit.body));
  produitId = produit.body.data.id;
});

test.after(async () => {
  try { await serveur?.close(); } catch (_) { /* déjà fermé */ }
  try { await pool?.end(); } catch (_) { /* déjà fermé */ }
});

test('32.1 — la vente qui vide le stock crée une alerte privée pour le propriétaire et le personnel autorisé', async () => {
  assert.equal(await nombreAlertes(), 0, 'un stock positif ne déclenche pas d’alerte');
  const commande = await commander();
  assert.equal(commande.status, 201, JSON.stringify(commande.body));

  const { rows: [stock] } = await pool.query('SELECT stock_quantity FROM products WHERE id=$1', [produitId]);
  assert.equal(Number(stock.stock_quantity), 0);
  assert.equal(await nombreAlertes(), 2, 'une ligne privée est créée pour chacun des deux destinataires autorisés');
  const { rows: destinataires } = await pool.query(
    `SELECT user_id, kind, title, body, data, read_at FROM notifications
      WHERE venue_id=$1 AND kind='stock.out' ORDER BY user_id`, [venueId]);
  assert.deepEqual(destinataires.map((r) => r.user_id).sort(), [marchandId, personnelId].sort());
  assert.ok(destinataires.every((r) => r.title === 'Rupture de stock'));
  assert.ok(destinataires.every((r) => r.body.includes('Jus de gingembre épuisable')));
  assert.ok(destinataires.every((r) => r.data.productId === produitId && r.data.quantityBefore === 2));
  assert.ok(destinataires.every((r) => r.data.source === 'order' && r.read_at === null));

  const alertesMarchand = await marchand.get(`/api/venues/${venueId}/notifications`);
  const alertesPersonnel = await personnel.get(`/api/venues/${venueId}/notifications`);
  assert.equal(alertesMarchand.status, 200, JSON.stringify(alertesMarchand.body));
  assert.equal(alertesPersonnel.status, 200, JSON.stringify(alertesPersonnel.body));
  assert.equal(alertesMarchand.body.data.notifications.length, 1);
  assert.equal(alertesPersonnel.body.data.notifications.length, 1);
  assert.notEqual(alertesMarchand.body.data.notifications[0].id, alertesPersonnel.body.data.notifications[0].id,
    'chaque destinataire ne reçoit que sa propre ligne de notification');

  const sansDroit = await sansPermission.get(`/api/venues/${venueId}/notifications`);
  assert.equal(sansDroit.status, 403);
  assert.equal(sansDroit.body.code, 'MISSING_PERMISSION');
  const { rows: absente } = await pool.query(
    'SELECT count(*)::int AS n FROM notifications WHERE user_id=$1 AND venue_id=$2', [sansPermissionId, venueId]);
  assert.equal(absente[0].n, 0, 'un compte ayant explicitement perdu le droit n’est ni destinataire ni lecteur');
});

test('32.2 — l’acquittement ne touche qu’à sa notification et le rejeu de commande ne redouble pas l’alerte', async () => {
  const mesAlertes = await personnel.get(`/api/venues/${venueId}/notifications`);
  const idPersonnel = mesAlertes.body.data.notifications[0].id;
  const idMarchand = (await marchand.get(`/api/venues/${venueId}/notifications`)).body.data.notifications[0].id;

  const vol = await personnel.post(`/api/venues/${venueId}/notifications/${idMarchand}/lire`, {});
  assert.equal(vol.status, 404, JSON.stringify(vol.body));
  assert.equal(vol.body.code, 'NOTIFICATION_NOT_FOUND');
  const acquittee = await personnel.post(`/api/venues/${venueId}/notifications/${idPersonnel}/lire`, {});
  assert.equal(acquittee.status, 200, JSON.stringify(acquittee.body));
  assert.equal((await personnel.get(`/api/venues/${venueId}/notifications`)).body.data.notifications.length, 0);
  assert.equal((await marchand.get(`/api/venues/${venueId}/notifications`)).body.data.notifications.length, 1,
    'l’acquittement du serveur ne masque pas la copie du marchand');

  const rejeu = await commander();
  assert.equal(rejeu.status, 200, JSON.stringify(rejeu.body));
  assert.equal(rejeu.body.data.duplicated, true);
  assert.equal(await nombreAlertes(), 2, 'une clé d’idempotence rejouée ne crée pas de nouvelle alerte');
});

test('32.3 — une nouvelle rupture après réapprovisionnement alerte à nouveau, mais le PDG peut désactiver l’alerte', async () => {
  await restocker(2);
  const seconde = await commander('stock-alert-episode-2');
  assert.equal(seconde.status, 201, JSON.stringify(seconde.body));
  assert.equal(await nombreAlertes(), 4, 'le passage à zéro d’un nouvel épisode génère une nouvelle alerte par destinataire');

  const desactivee = await pdg.put('/api/admin/settings', { 'stock.alert_staff_at_zero': false });
  assert.equal(desactivee.status, 200, JSON.stringify(desactivee.body));
  await restocker(2);
  const sansAlerte = await commander('stock-alert-off-episode');
  assert.equal(sansAlerte.status, 201, JSON.stringify(sansAlerte.body));
  assert.equal(await nombreAlertes(), 4, 'le réglage PDG coupe effectivement la création de notifications');
});

test('32.4 — un ajustement manuel à zéro déclenche aussi l’alerte persistante', async () => {
  const activee = await pdg.put('/api/admin/settings', { 'stock.alert_staff_at_zero': true });
  assert.equal(activee.status, 200, JSON.stringify(activee.body));
  await restocker(2);
  const ajustement = await marchand.post(`/api/venues/${venueId}/stocks/${produitId}`, {
    delta: -2, motif: 'Correction d’inventaire — stock épuisé',
  });
  assert.equal(ajustement.status, 201, JSON.stringify(ajustement.body));
  assert.equal(ajustement.body.data.apres, 0);
  assert.equal(await nombreAlertes(), 6, 'la correction de stock alerte les deux destinataires autorisés');
  const alertes = await marchand.get(`/api/venues/${venueId}/notifications?limit=10`);
  assert.equal(alertes.body.data.notifications.length, 3);
  assert.ok(alertes.body.data.notifications.some((a) => a.data.source === 'adjustment'));
});
