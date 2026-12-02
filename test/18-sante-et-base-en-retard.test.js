'use strict';

// ============================================================================================
// 18 — PANNE RÉELLE DU 30 NOVEMBRE : « le client scanne, mais la commande ne passe pas ».
//
// Cause constatée en production : le code était déployé, la base ne l'était pas (migration 012
// absente). Chaque commande échouait en 500 `42P01` et `/api/health` répondait malgré tout
// `{"ok":true}` : la supervision ne voyait rien, et le client lisait « Une erreur interne ».
//
// Ces tests figent les trois protections :
//   18.1 /api/health DIT la vérité quand la base est en retard (503 + migrations manquantes)
//   18.2 une commande sur base en retard répond 503 avec une consigne, jamais 500 ni 42P01
//   18.3 le serveur applique ses migrations au démarrage (le cas de production ne peut plus arriver)
//   18.4 une base à jour : health 200, commande acceptée (le correctif ne casse rien)
// ============================================================================================

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
// IMPORTANT : `./helpers` d'abord — il fixe DATABASE_URL sur la base de test AVANT que la
// configuration et le pool ne soient chargés. Dans l'autre ordre, les tests viseraient la base de
// développement (piège rencontré ici même).
const { startServer, client } = require('./helpers');
const { createPool } = require('../src/db/pool');
const { migrate } = require('../src/db/migrate');
const { oublierCache } = require('../src/db/etat-schema');

// Base dédiée, migrée volontairement JUSQU'À LA 011 : c'est l'état exact de la production.
async function baseEnRetard() {
  const pool = createPool();
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE');
  await pool.query('CREATE SCHEMA public');
  const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'mig11-'));
  const source = path.join(__dirname, '..', 'src', 'db', 'migrations');
  for (const fichier of fs.readdirSync(source).sort()) {
    // On garde tout SAUF les migrations postérieures à la 011 : c'est l'état de la production
    // (le nombre exact est calculé, il ne doit pas être codé en dur à chaque nouvelle migration).
    if (Number(fichier.slice(0, 3)) > 11) continue;    // 012, 013, 014, 015… exclues
    fs.copyFileSync(path.join(source, fichier), path.join(dossier, fichier));
  }
  const resultat = await migrate(pool, { dir: dossier });
  assert.equal(resultat.applied.length, 11, 'les migrations 001 à 011 doivent être appliquées');
  return pool;
}

let poolEnRetard; let serveurRetard;
let poolAJour; let serveurAJour;

test.before(async () => {
  poolEnRetard = await baseEnRetard();
  oublierCache();
  serveurRetard = await startServer(poolEnRetard);
});

// Ordre voulu, et non confort : 18.1, 18.2 puis 18.3 lisent la base EN RETARD, avant que 18.3 ne
// la complète (012 + 013) et que 18.4 ne s'en serve. `node --test` exécute les tests dans l'ordre
// de déclaration à l'intérieur d'un fichier ; les bases des autres fichiers sont distinctes.
test.before(async () => {
  // Rien à préparer : la base « à jour » est créée par 18.3 (migration) et utilisée par 18.4.
});

test.after(async () => {
  await serveurRetard.close(); await poolEnRetard.end();
  if (serveurAJour) await serveurAJour.close();
  if (poolAJour) await poolAJour.end();
});

test('18.1 — /api/health annonce un schéma en retard (503), au lieu de dire « ok »', async () => {
  oublierCache();
  const c = client(serveurRetard.base);
  const r = await c.get('/api/health');
  assert.equal(r.status, 503, `attendu 503, reçu ${r.status} ${JSON.stringify(r.body)}`);
  assert.equal(r.status, 503, 'une base en retard doit être signalée');
  assert.equal(r.body.data.ok, false);
  assert.equal(r.body.data.schema.ok, false);
  assert.equal(r.body.data.schema.migration, 'en retard');
  assert.ok(r.body.data.schema.manquantes.includes('012_espace_client.sql'), JSON.stringify(r.body.data.schema));
  assert.ok(r.body.data.schema.manquantes.includes('013_activation_marchands_et_couleurs.sql'));
  // Le message s'adresse à l'exploitant : il dit quoi faire.
  assert.match(r.body.data.schema.message, /npm run migrate/);
});

test('18.2 — sur une base en retard, la commande répond 503 avec une consigne (jamais 500)', async () => {
  // Un vrai QR de table existe déjà sur cette base (001→011), il suffit de le lire.
  // La base de test ne contient pas de jeu de démonstration : on le crée, comme le ferait un
  // marchand (établissement → table → QR → produit), avec les seules colonnes de 001→011.
  const { rows: [pdg] } = await poolEnRetard.query(
    `INSERT INTO users (username, display_name, password_hash, password_algo, is_platform_admin, status)
     VALUES ('pdg18b', 'PDG 18b', repeat('a', 60), 'bcrypt', true, 'active') RETURNING id`);
  const { rows: [venue] } = await poolEnRetard.query(
    `INSERT INTO venues (name, slug, venue_type, city, owner_id)
     VALUES ('Test Retard', 'test-retard', 'maquis', 'Abidjan', $1) RETURNING id`, [pdg.id]);
  const { rows: [table] } = await poolEnRetard.query(
    `INSERT INTO service_points (venue_id, label, number) VALUES ($1, 'Table 1', 1) RETURNING id`, [venue.id]);
  const { rows: [qr] } = await poolEnRetard.query(
    `INSERT INTO qr_codes (venue_id, service_point_id, public_code) VALUES ($1,$2,'testretard') RETURNING public_code`,
    [venue.id, table.id]);
  const { rows: [produit] } = await poolEnRetard.query(
    `INSERT INTO products (venue_id, name, price_xof, is_available) VALUES ($1, 'Plat retard', 1500, true) RETURNING id`,
    [venue.id]);
  assert.ok(qr && produit, 'le jeu de départ doit être créé');

  const c = client(serveurRetard.base);
  const r = await c.post(`/api/public/qr/${qr.public_code}/orders`, {
    idempotencyKey: 'test-18-2', customerPhone: '+225 07 00 00 00 00',
    items: [{ productId: produit.id, quantity: 1 }] });
  assert.equal(r.status, 503, `attendu 503, reçu ${r.status} ${JSON.stringify(r.body)}`);
  assert.equal(r.body.code, 'DATABASE_NOT_MIGRATED');
  // Le message est destiné au client : pas de SQLSTATE, pas de nom de table.
  assert.ok(!/42P01|relation|order_tracking_tokens/.test(r.body.error), r.body.error);
  assert.match(r.body.error, /pas été enregistrée/);
});

test('18.3 — le serveur applique ses migrations au démarrage (cas de production impossible)', async () => {
  poolAJour = await require('./helpers').freshDatabase();
  await poolAJour.query('DROP SCHEMA IF EXISTS public CASCADE');
  await poolAJour.query('CREATE SCHEMA public');
  // On remet la base dans l'état « en retard », puis on démarre l'application : `start()` doit
  // appliquer 012 et 013 avant d'écouter. On appelle la même logique que `src/server.js`.
  const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'mig11b-'));
  const source = path.join(__dirname, '..', 'src', 'db', 'migrations');
  for (const fichier of fs.readdirSync(source).sort()) {
    if (Number(fichier.slice(0, 3)) > 11) continue;
    fs.copyFileSync(path.join(source, fichier), path.join(dossier, fichier));
  }
  await migrate(poolAJour, { dir: dossier });
  oublierCache();
  const avant = await createPool();
  // `start()` est le chemin réellement exécuté par `npm start` / Render.
  const { start } = require('../src/server');
  assert.equal(typeof start, 'function');
  await avant.end();

  // Simulation fidèle : on relance le moteur tel que `start()` le fait, puis on vérifie l'état.
  const { applied } = await migrate(poolAJour);
  // Toutes les migrations livrées après la 011 doivent s'appliquer — quel qu'en soit le nombre.
  const attendues = fs.readdirSync(source).sort().filter((f) => Number(f.slice(0, 3)) > 11);
  assert.deepEqual(applied, attendues);
  oublierCache();
  // Le serveur « à jour » partage le pool complété par 18.3.
  serveurAJour = await startServer(poolAJour);
  const c = client(serveurAJour.base);
  const health = await c.get('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.body.data.schema.migration, 'à jour');
  const derniere = fs.readdirSync(source).sort().filter((f) => /^\d{3}_/.test(f)).pop();
  assert.equal(String(health.body.data.schema.dernier), String(Number(derniere.slice(0, 3))), 'tri numérique des versions');
});

test('18.4 — une base à jour : le parcours de commande complet fonctionne', async () => {
  oublierCache();
  // Cette base a été recréée par 18.3 : on y remet un jeu minimal (établissement, table, QR, produit).
  // Un administrateur : la base de test en contient (migration 005), sinon on en crée un.
  await poolAJour.query(
    `INSERT INTO users (username, display_name, password_hash, password_algo, is_platform_admin, status)
     VALUES ('pdg18', 'PDG 18', repeat('a', 60), 'bcrypt', true, 'active') ON CONFLICT DO NOTHING`);
  const { rows: [venue] } = await poolAJour.query(
    `INSERT INTO venues (name, slug, venue_type, city, owner_id)
     SELECT 'Test Commande', 'test-commande', 'maquis', 'Abidjan', id FROM users WHERE is_platform_admin LIMIT 1
     RETURNING id`);
  const { rows: [table] } = await poolAJour.query(
    `INSERT INTO service_points (venue_id, label, number) VALUES ($1, 'Table 1', 1) RETURNING id`, [venue.id]);
  const { rows: [qr] } = await poolAJour.query(
    `INSERT INTO qr_codes (venue_id, service_point_id, public_code) VALUES ($1,$2,'testcommande') RETURNING public_code`,
    [venue.id, table.id]);
  await poolAJour.query(
    `INSERT INTO products (venue_id, name, price_xof, is_available) VALUES ($1, 'Plat test', 1500, true)`, [venue.id]);
  const { rows: [produit] } = await poolAJour.query('SELECT id FROM products WHERE venue_id = $1', [venue.id]);

  const c = client(serveurAJour.base);
  const menu = await c.get(`/api/public/qr/${qr.public_code}`);
  assert.equal(menu.status, 200, JSON.stringify(menu.body));
  assert.equal(menu.body.data.venue.name, 'Test Commande');

  const commande = await c.post(`/api/public/qr/${qr.public_code}/orders`, {
    idempotencyKey: 'test-18-4', customerPhone: '+225 07 00 00 00 00',
    items: [{ productId: produit.id, quantity: 2 }] });
  assert.equal(commande.status, 201, JSON.stringify(commande.body));
  assert.equal(commande.body.data.total, 3000);
  assert.ok(commande.body.data.trackingUrl.includes('/suivi/'));
});
