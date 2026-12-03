'use strict';

// =================================================================================================
// LOT 3 — RÉGLAGES GLOBAUX DU STOCK : écran PDG, validation, permissions et valeurs initiales.
// Les réglages ne modifient jamais les produits existants; les seuils ne s'appliquent qu'aux
// nouveaux produits. La protection anti-stock-négatif reste une règle fixe.
// =================================================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { freshDatabase, startServer, client, createUser, TEST_PASSWORD } = require('./helpers');

let pool; let serveur; let base; let pdg; let gestionnaire; let marchand; let venueId;

async function connecter(username) {
  const c = client(base);
  const r = await c.post('/api/auth/login', { identifier: username, password: TEST_PASSWORD });
  assert.equal(r.status, 200, `connexion ${username}: ${JSON.stringify(r.body)}`);
  return c;
}

async function lireSeuils(productId) {
  const { rows } = await pool.query(
    'SELECT stock_low_threshold, stock_warning_threshold FROM products WHERE id=$1', [productId]);
  return { faible: Number(rows[0].stock_low_threshold), critique: Number(rows[0].stock_warning_threshold) };
}

async function creerProduit(url, name) {
  const r = await marchand.post(url, { name, price: 1500, trackStock: true, stockQuantity: 30 });
  assert.equal(r.status, 201, `${name}: ${JSON.stringify(r.body)}`);
  return r.body.data;
}

test.before(async () => {
  pool = await freshDatabase();
  serveur = await startServer(pool);
  base = serveur.base;

  const pdgId = await createUser(pool, { username: 'pdg.stock.lot3', displayName: 'PDG Stock Lot 3',
    roles: ['platform_admin'], admin: true });
  const managerId = await createUser(pool, { username: 'gestionnaire.stock.lot3', displayName: 'Gestionnaire Stock Lot 3',
    roles: ['platform_manager'] });
  await pool.query(
    `INSERT INTO user_permissions (user_id, permission_code, allowed, reason, granted_by)
     VALUES ($1,'settings.general',true,'Recette lot 3',$2),
            ($1,'orders.settings',true,'Recette lot 3',$2)`, [managerId, pdgId]);

  const merchantId = await createUser(pool, { username: 'marchand.stock.lot3', displayName: 'Marchand Stock Lot 3',
    roles: ['merchant'] });
  const { rows: [venue] } = await pool.query(
    `INSERT INTO venues (name, slug, venue_type, owner_id, city, status)
     VALUES ('Établissement Stock Lot 3', 'etablissement-stock-lot-3', 'restaurant', $1, 'Abidjan', 'active')
     RETURNING id`, [merchantId]);
  venueId = venue.id;
  await pool.query(
    `INSERT INTO venue_members (venue_id, user_id, role_code, status)
     VALUES ($1,$2,'merchant','active')`, [venueId, merchantId]);

  pdg = await connecter('pdg.stock.lot3');
  gestionnaire = await connecter('gestionnaire.stock.lot3');
  marchand = await connecter('marchand.stock.lot3');
});

test('31.1 — le PDG lit, enregistre et journalise les réglages globaux de stock', async () => {
  const lecture = await pdg.get('/api/admin/settings');
  assert.equal(lecture.status, 200, JSON.stringify(lecture.body));
  assert.equal(lecture.body.data.values['stock.low_threshold_default'], 5);
  assert.equal(lecture.body.data.values['stock.warning_threshold_default'], 2);
  assert.equal(lecture.body.data.values['stock.allow_custom_messages'], true);
  assert.equal(lecture.body.data.values['stock.alert_staff_at_zero'], true);

  const maj = await pdg.put('/api/admin/settings', {
    'stock.low_threshold_default': 9,
    'stock.warning_threshold_default': 4,
    'stock.allow_custom_messages': false,
    'stock.alert_staff_at_zero': false,
  });
  assert.equal(maj.status, 200, JSON.stringify(maj.body));
  assert.equal(maj.body.data['stock.low_threshold_default'], 9);
  assert.equal(maj.body.data['stock.warning_threshold_default'], 4);
  assert.equal(maj.body.data['stock.allow_custom_messages'], false);
  assert.equal(maj.body.data['stock.alert_staff_at_zero'], false);

  const { rows: valeur } = await pool.query(
    `SELECT key, value FROM platform_settings
      WHERE key = ANY($1::text[]) ORDER BY key`, [[
      'stock.low_threshold_default', 'stock.warning_threshold_default', 'stock.allow_custom_messages',
      'stock.alert_staff_at_zero']]);
  assert.deepEqual(Object.fromEntries(valeur.map((r) => [r.key, r.value])), {
    'stock.allow_custom_messages': false,
    'stock.alert_staff_at_zero': false,
    'stock.low_threshold_default': 9,
    'stock.warning_threshold_default': 4,
  });
  const { rows: audit } = await pool.query(
    `SELECT actor_id, action, after_data FROM audit_log WHERE action='settings.updated'
      ORDER BY occurred_at DESC LIMIT 1`);
  assert.equal(audit[0].actor_id, await idUtilisateur('pdg.stock.lot3'));
  assert.equal(audit[0].after_data['stock.low_threshold_default'], 9);
  assert.equal(audit[0].after_data['stock.allow_custom_messages'], false);
  assert.equal(audit[0].after_data['stock.alert_staff_at_zero'], false);
});

async function idUtilisateur(username) {
  const { rows } = await pool.query('SELECT id FROM users WHERE username=$1', [username]);
  return rows[0].id;
}

test('31.2 — seules des valeurs entières valides et des seuils cohérents sont acceptées', async () => {
  const avant = await pdg.get('/api/admin/settings');
  const valeursAvant = avant.body.data.values;
  const invalide = [
    [{ 'stock.low_threshold_default': -1 }, 'STOCK_THRESHOLDS'],
    [{ 'stock.warning_threshold_default': 1.5 }, 'STOCK_THRESHOLDS'],
    [{ 'stock.low_threshold_default': 100001 }, 'STOCK_THRESHOLDS'],
    [{ 'stock.low_threshold_default': 2, 'stock.warning_threshold_default': 3 }, 'STOCK_THRESHOLDS'],
    [{ 'stock.low_threshold_default': 3 }, 'STOCK_THRESHOLDS'],
    [{ 'stock.warning_threshold_default': 10 }, 'STOCK_THRESHOLDS'],
    [{ 'stock.low_threshold_default': null }, 'STOCK_THRESHOLDS'],
    [{ 'stock.warning_threshold_default': ' ' }, 'STOCK_THRESHOLDS'],
    [{ 'stock.low_threshold_default': true }, 'STOCK_THRESHOLDS'],
    [{ 'stock.allow_custom_messages': 'false' }, 'INVALID_SETTING'],
    [{ 'stock.alert_staff_at_zero': 'false' }, 'INVALID_SETTING'],
    [{ 'stock.quantity_size': 'giant' }, 'STOCK_PRESENTATION'],
    [{ 'stock.quantity_style': 'blink' }, 'STOCK_PRESENTATION'],
  ];
  for (const [payload, code] of invalide) {
    const r = await pdg.put('/api/admin/settings', payload);
    assert.equal(r.status, 400, `${JSON.stringify(payload)}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body.code, code);
  }
  const apres = await pdg.get('/api/admin/settings');
  assert.equal(apres.body.data.values['stock.low_threshold_default'], valeursAvant['stock.low_threshold_default']);
  assert.equal(apres.body.data.values['stock.warning_threshold_default'], valeursAvant['stock.warning_threshold_default']);
  assert.equal(apres.body.data.values['stock.allow_custom_messages'], valeursAvant['stock.allow_custom_messages']);
  assert.equal(apres.body.data.values['stock.alert_staff_at_zero'], valeursAvant['stock.alert_staff_at_zero']);
});

test('31.3 — un gestionnaire délégué ne voit pas les valeurs ni ne peut les modifier', async () => {
  const lecture = await gestionnaire.get('/api/admin/settings');
  assert.equal(lecture.status, 200, JSON.stringify(lecture.body));
  assert.equal(lecture.body.data.values['stock.low_threshold_default'], null);
  assert.equal(lecture.body.data.values['stock.warning_threshold_default'], null);
  assert.equal(lecture.body.data.values['stock.allow_custom_messages'], null);
  assert.equal(lecture.body.data.values['stock.alert_staff_at_zero'], null);
  assert.equal(lecture.body.data.values['stock.quantity_size'], null);
  assert.equal(lecture.body.data.values['stock.quantity_style'], null);
  const metadata = lecture.body.data.meta.filter((r) => r.key.startsWith('stock.'));
  assert.ok(metadata.every((r) => r.value === null), 'les valeurs ne fuient pas via les métadonnées');

  const tentative = await gestionnaire.put('/api/admin/settings', { 'stock.low_threshold_default': 20 });
  assert.equal(tentative.status, 403, JSON.stringify(tentative.body));
  assert.equal(tentative.body.code, 'ADMIN_ONLY_STOCK_SETTINGS');

  const gestionnaireAlerteInterdite = await gestionnaire.put('/api/admin/settings', { 'stock.alert_staff_at_zero': false });
  assert.equal(gestionnaireAlerteInterdite.status, 403);
  assert.equal(gestionnaireAlerteInterdite.body.code, 'ADMIN_ONLY_STOCK_SETTINGS');

  const marchandInterdit = await marchand.put('/api/admin/settings', { 'stock.allow_custom_messages': false });
  assert.equal(marchandInterdit.status, 403);
  assert.equal(marchandInterdit.body.code, 'ADMIN_ONLY_STOCK_SETTINGS');
});

test('31.4 — les nouveaux produits prennent les seuils PDG, sans réécrire les produits existants', async () => {
  await pdg.put('/api/admin/settings', {
    'stock.low_threshold_default': 5,
    'stock.warning_threshold_default': 2,
    'stock.allow_custom_messages': true,
  });
  const ancien = await creerProduit('/api/merchant/products', 'Produit créé avant le changement');
  assert.deepEqual(await lireSeuils(ancien.id), { faible: 5, critique: 2 });

  const maj = await pdg.put('/api/admin/settings', {
    'stock.low_threshold_default': 9,
    'stock.warning_threshold_default': 4,
  });
  assert.equal(maj.status, 200, JSON.stringify(maj.body));
  assert.deepEqual(await lireSeuils(ancien.id), { faible: 5, critique: 2 }, 'le réglage n’altère pas les produits existants');

  // Les deux chemins de création employés par l'application utilisent la même valeur globale.
  const nouveauMarchand = await creerProduit('/api/merchant/products', 'Produit marchand après réglage');
  const nouveauCatalogue = await creerProduit(`/api/venues/${venueId}/products`, 'Produit catalogue après réglage');
  assert.deepEqual(await lireSeuils(nouveauMarchand.id), { faible: 9, critique: 4 });
  assert.deepEqual(await lireSeuils(nouveauCatalogue.id), { faible: 9, critique: 4 });
});

test('31.5 — les niveaux peuvent être désactivés à zéro, mais jamais en-dessous de zéro', async () => {
  const maj = await pdg.put('/api/admin/settings', {
    'stock.low_threshold_default': 0,
    'stock.warning_threshold_default': 0,
  });
  assert.equal(maj.status, 200, JSON.stringify(maj.body));
  const nouveau = await creerProduit('/api/merchant/products', 'Produit sans seuils automatiques');
  assert.deepEqual(await lireSeuils(nouveau.id), { faible: 0, critique: 0 });
});

test('31.6 — seul le PDG peut couper l’alerte livrée; le blocage du dépassement reste fixe', async () => {
  const marchandInterdit = await marchand.put('/api/admin/settings', { 'stock.alert_staff_at_zero': false });
  assert.equal(marchandInterdit.status, 403);
  assert.equal(marchandInterdit.body.code, 'ADMIN_ONLY_STOCK_SETTINGS');

  const alerte = await pdg.put('/api/admin/settings', { 'stock.alert_staff_at_zero': true });
  assert.equal(alerte.status, 200, JSON.stringify(alerte.body));
  assert.equal(alerte.body.data['stock.alert_staff_at_zero'], true);

  const blocage = await pdg.put('/api/admin/settings', { 'stock.block_order_at_zero': false });
  assert.equal(blocage.status, 400, JSON.stringify(blocage.body));
  assert.equal(blocage.body.code, 'BAD_REQUEST');
  const { rows } = await pool.query(
    `SELECT key, value FROM platform_settings WHERE key = ANY($1::text[])`,
    [['stock.block_order_at_zero', 'stock.alert_staff_at_zero']]);
  assert.equal(rows.find((r) => r.key === 'stock.block_order_at_zero').value, true);
  assert.equal(rows.find((r) => r.key === 'stock.alert_staff_at_zero').value, true);
});

test.after(async () => {
  try { await serveur?.close(); } catch (_) { /* déjà fermé */ }
  try { await pool?.end(); } catch (_) { /* déjà fermé */ }
});
