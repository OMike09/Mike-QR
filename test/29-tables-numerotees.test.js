'use strict';

// LOT 1 — LE NUMÉRO DE TABLE, PARTOUT.
//
// Convention d'affichage arrêtée ici : le numéro de table s'écrit TOUJOURS sur deux chiffres
// (« TABLE 08 », « Terrasse 08 »), parce que les QR déjà imprimés le portent ainsi.
//
// Défaut de production reproduit : un marchand avait nommé sa table « TABLE » (sans numéro).
// Le client lisait « TABLE » sur son téléphone, le personnel ne voyait aucun numéro, et
// l'information n'était pas conservée sur la commande.
//
// Ces tests couvrent :
//   29.1  la règle de composition du libellé (unitaire, sans base)
//   29.2  une table nommée « TABLE » s'affiche « TABLE 02 » chez le client
//   29.3  le numéro est gravé sur la commande, et lisible par le personnel
//   29.4  un renommage ultérieur ne réécrit pas l'historique de la commande
//   29.5  renommer sans numéro donne un nom qui porte le numéro
//   29.6  changer le numéro d'une table fait suivre son nom
//   29.7  un QR sans table valide refuse la commande (aucune table fictive)
//   29.8  la migration 025 normalise les anciens noms fautifs
//   29.9  la table reste imposée par le QR : le corps de la requête ne peut pas la changer

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
process.env.PUBLIC_BASE_URL = 'https://mikedigital.com';
// Marcheur = propriétaire de l'établissement de test (nom volontairement distinct de « marchand »).

const { freshDatabase, startServer, client, createUser, TEST_PASSWORD } = require('./helpers');
const { libelleTable, nomEnregistre, numeroLisible } = require('../src/modules/tables/libelle');

let pool; let serveur; let base; let venueId; let marcheur; let serveurCompte;
let tableHuit; let qrHuit; let produit;

const cle = () => crypto.randomUUID();
const numeroLisibleCmd = (n) => `CMD-${String(n).padStart(5, '0')}`;

test.before(async () => {
  // `startServer` a besoin du pool : sans lui, aucune route ne fonctionne (piège déjà rencontré).
  pool = await freshDatabase({ parcoursHistoriquesMultiSessions: true });
  serveur = await startServer(pool);
  base = serveur.base;
  marcheur = await createUser(pool, { email: 'marchand@lot1.ci', username: 'lot1.marchand', displayName: 'Marchand Lot 1', roles: ['merchant'] });
  serveurCompte = await createUser(pool, { email: 'serveur@lot1.ci', username: 'lot1.serveur', displayName: 'Serveur Lot 1', roles: ['waitress'] });
  const v = await pool.query(
    `INSERT INTO venues (owner_id, name, slug, venue_type, city, status, theme, phone)
     VALUES ($1, 'Maquis Lot 1', 'maquis-lot1', 'maquis', 'Abidjan', 'active', 'vert_blanc', '0707000101') RETURNING id`,
    [marcheur]);
  venueId = v.rows[0].id;
  await pool.query(
    `INSERT INTO venue_members (venue_id, user_id, role_code) VALUES ($1,$2,'merchant'), ($1,$3,'waitress')`,
    [venueId, marcheur, serveurCompte]);

  // LA TABLE DU DÉFAUT : numéro 8, nom fautif « TABLE ».
  const t = await pool.query(
    `INSERT INTO service_points (venue_id, kind, label, number) VALUES ($1,'table','TABLE',8) RETURNING id`, [venueId]);
  tableHuit = t.rows[0].id;
  const q = await pool.query(
    `INSERT INTO qr_codes (venue_id, service_point_id, public_code, kind, label)
     VALUES ($1,$2,'qrtable08','table','Table 8') RETURNING id`, [venueId, tableHuit]);
  qrHuit = q.rows[0].id;

  const c = await pool.query(`INSERT INTO categories (venue_id, name, position) VALUES ($1,'Plats',10) RETURNING id`, [venueId]);
  const p = await pool.query(
    `INSERT INTO products (venue_id, category_id, name, price_xof, position, track_stock, stock_quantity, stock_visible)
     VALUES ($1,$2,'Poulet braisé',2500,10,true,20,true) RETURNING id`, [venueId, c.rows[0].id]);
  produit = p.rows[0].id;
});

test.after(async () => { await serveur.close(); await pool.end(); });

async function connexion(identifiant) {
  const c = client(base);
  const r = await c.post('/api/auth/login', { identifier: identifiant, password: TEST_PASSWORD });
  assert.equal(r.status, 200, `connexion ${identifiant} : ${JSON.stringify(r.body)}`);
  return c;
}

// =================================================================== la règle, sans base

test('29.1 — la règle du libellé couvre les cas fautifs', () => {
  assert.equal(numeroLisible(8), '08');
  assert.equal(numeroLisible(25), '25');
  assert.equal(numeroLisible(120), '120');

  // Le défaut de production
  assert.equal(libelleTable('TABLE', 8), 'TABLE 08');
  assert.equal(libelleTable('', 12), 'TABLE 12');
  assert.equal(libelleTable(null, 3), 'TABLE 03');
  assert.equal(libelleTable('Terrasse', 2), 'TABLE 02', 'un nom sans numéro est remplacé, jamais affiché tel quel');
  // Un nom qui PORTE son numéro est respecté tel quel
  assert.equal(libelleTable('TABLE 08', 8), 'TABLE 08');
  assert.equal(libelleTable('Terrasse 2', 2), 'Terrasse 02', 'le numéro est harmonisé sur deux chiffres');
  assert.equal(libelleTable('TABLE 12', 12), 'TABLE 12');
  // Piège : « Table 12 » ne doit pas contenir le numéro 2
  assert.equal(libelleTable('TABLE 12', 2), 'TABLE 02');

  // Ce qu'on enregistre quand le marchand saisit un nom
  assert.equal(nomEnregistre('TABLE', 2), 'TABLE 02');
  assert.equal(nomEnregistre('Terrasse', 3), 'Terrasse 3');
  assert.equal(nomEnregistre('', 5), 'TABLE 05');
  assert.equal(nomEnregistre('TABLE 08', 8), 'TABLE 08');
  assert.equal(nomEnregistre('Terrasse 2', 2), 'Terrasse 2');
});

// =================================================================== chez le client

test('29.2 — une table nommée « TABLE » s’affiche « TABLE 08 » chez le client', async () => {
  const r = await client(base).get('/api/public/qr/qrtable08');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const d = r.body.data;
  assert.equal(d.table.label, 'TABLE 08', `le client lit « ${d.table.label} »`);
  assert.equal(d.table.number, 8);
  assert.equal(d.table.locked, true, 'la table reste imposée par le QR');
});

// =================================================================== la commande

test('29.3 — le numéro de table est gravé sur la commande et lisible par le personnel', async () => {
  const r = await client(base).post('/api/public/qr/qrtable08/orders', {
    items: [{ productId: produit, quantity: 1 }],
    customerPhone: '0709076130', idempotencyKey: cle(),
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.data.table, 'TABLE 08', 'la réponse au client porte le numéro');

  const { rows } = await pool.query('SELECT table_number, table_label FROM orders WHERE id = $1', [r.body.data.id]);
  assert.equal(rows[0].table_number, 8, 'le numéro est enregistré dans la base avec la commande');
  assert.equal(rows[0].table_label, 'TABLE', 'le libellé est gravé tel qu’il était au moment de la commande');

  // Le personnel lit le numéro dans sa vue
  const c = await connexion('lot1.serveur');
  const vue = await c.get(`/api/venues/${venueId}/circuit?etape=nouvelle`);
  assert.equal(vue.status, 200, JSON.stringify(vue.body));
  const lignes = vue.body.data.nouvelles || vue.body.data.commandes || [];
  const ligne = lignes.find((x) => x.id === r.body.data.id);
  assert.ok(ligne, 'la commande apparaît dans la vue Nouvelles');
  assert.equal(ligne.table_label, 'TABLE 08', `le personnel lit « ${ligne.table_label} »`);
  assert.equal(ligne.table_number, 8);
});

test('29.4 — renommer la table ne réécrit pas l’historique de la commande', async () => {
  const { rows: avant } = await pool.query(
    `SELECT id, order_number FROM orders WHERE venue_id = $1 ORDER BY created_at LIMIT 1`, [venueId]);
  const commandeId = avant[0].id;

  const c = await connexion('lot1.marchand');
  // Le marchand renomme la table 8 en « Terrasse »
  const maj = await c.patch(`/api/venues/${venueId}/tables/${tableHuit}`, { label: 'Terrasse' });
  assert.equal(maj.status, 200, JSON.stringify(maj.body));
  assert.match(maj.body.data.label, /^Terrasse 0?8$/, `nom renommé obtenu : « ${maj.body.data.label} »`);

  const { rows } = await pool.query('SELECT table_number, table_label FROM orders WHERE id = $1', [commandeId]);
  assert.equal(rows[0].table_number, 8, 'le numéro gravé ne bouge pas');
  assert.equal(rows[0].table_label, 'TABLE', 'le libellé gravé ne bouge pas : la commande a été passée sur « TABLE »');

  // La table vivante, elle, s'affiche correctement
  const qr = await client(base).get('/api/public/qr/qrtable08');
  assert.equal(qr.body.data.table.label, 'Terrasse 08');

  // On remet le nom fautif pour la suite des tests
  await pool.query(`UPDATE service_points SET label = 'TABLE' WHERE id = $1`, [tableHuit]);
});

test('29.5 — une table créée sans nom reçoit « TABLE NN »', async () => {
  const c = await connexion('lot1.marchand');
  const r = await c.post(`/api/venues/${venueId}/tables`, { number: 12, label: '' });
  assert.ok([200, 201].includes(r.status), JSON.stringify(r.body));
  const table = r.body.data;
  assert.equal(table.number, 12);
  assert.equal(table.label, 'TABLE 12', `nom obtenu : « ${table.label} »`);

  // Et une table nommée sans numéro
  const r2 = await c.post(`/api/venues/${venueId}/tables`, { number: 13, label: 'Terrasse' });
  assert.ok([200, 201].includes(r2.status), JSON.stringify(r2.body));
  assert.equal(r2.body.data.label, 'Terrasse 13');
});

test('29.6 — changer le numéro d’une table fait suivre son nom', async () => {
  const c = await connexion('lot1.marchand');
  const { rows } = await pool.query(
    `SELECT id FROM service_points WHERE venue_id = $1 AND number = 12 AND kind = 'table'`, [venueId]);
  const r = await c.patch(`/api/venues/${venueId}/tables/${rows[0].id}`, { number: 21 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.data.number, 21);
  assert.equal(r.body.data.label, 'TABLE 21', 'le nom a suivi le numéro');
});

test('29.7 — un QR rattaché à une table désactivée refuse la commande', async () => {
  const { rows } = await pool.query(
    `INSERT INTO service_points (venue_id, kind, label, number, is_active) VALUES ($1,'table','Table 30',30,false) RETURNING id`,
    [venueId]);
  await pool.query(
    `INSERT INTO qr_codes (venue_id, service_point_id, public_code, kind, label) VALUES ($1,$2,'qrtable30','table','Table 30')`,
    [venueId, rows[0].id]);
  const r = await client(base).post('/api/public/qr/qrtable30/orders', {
    items: [{ productId: produit, quantity: 1 }], customerPhone: '0709076131', idempotencyKey: cle(),
  });
  assert.ok(r.status >= 400, `une table désactivée doit refuser la commande, obtenu ${r.status}`);
  const { rows: comptees } = await pool.query('SELECT count(*)::int AS n FROM orders WHERE venue_id = $1', [venueId]);
  assert.ok(comptees[0].n >= 1);
  // Aucune commande n'a été créée sur la table 30
  const { rows: surTable30 } = await pool.query('SELECT count(*)::int AS n FROM orders WHERE table_number = 30');
  assert.equal(surTable30[0].n, 0, 'aucune commande ne doit exister sur une table désactivée');
});

test('29.8 — la migration 025 a normalisé les anciens noms fautifs', async () => {
  // On rejoue la requête de la migration sur un jeu fautif, pour prouver l'effet.
  const { rows } = await pool.query(
    `INSERT INTO service_points (venue_id, kind, label, number) VALUES ($1,'table','  ',41), ($1,'table','Comptoir',42)
     RETURNING id, label, number`, [venueId]);
  await pool.query(`
    UPDATE service_points sp SET label = 'Table ' || lpad(sp.number::text, 2, '0')
     WHERE sp.kind = 'table' AND sp.deleted_at IS NULL AND sp.number IS NOT NULL
       AND (sp.label IS NULL OR btrim(sp.label) = ''
            OR sp.label !~ ('(^|[^0-9])' || sp.number::text || '([^0-9]|$)'))`);
  const { rows: apres } = await pool.query(
    `SELECT number, label FROM service_points WHERE id = ANY($1::uuid[]) ORDER BY number`, [rows.map((r) => r.id)]);
  assert.equal(apres[0].label, 'Table 41', 'la migration conserve sa normalisation historique en base');
  assert.equal(apres[1].label, 'Table 42', 'la migration conserve son écriture historique en base');
});

test('29.9 — la table reste imposée par le QR : le corps ne peut pas la changer', async () => {
  const r = await client(base).post('/api/public/qr/qrtable08/orders', {
    items: [{ productId: produit, quantity: 1 }],
    customerPhone: '0709076132', idempotencyKey: cle(),
    // Tentative d'injection : ignorée, le QR décide.
    servicePointId: tableHuit, table: 'Table 99', tableNumber: 99,
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const { rows } = await pool.query('SELECT table_number FROM orders WHERE id = $1', [r.body.data.id]);
  assert.equal(rows[0].table_number, 8, 'la table vient du QR, pas du corps de la requête');
});
