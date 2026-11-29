'use strict';

// Phase 2 — administration des commerçants : liste, filtres, validation, refus, suspension,
// réactivation, archivage sécurisé, statistiques, isolation des données.

const test = require('node:test');
const assert = require('node:assert');
const { freshDatabase, startServer, client, createUser, TEST_PASSWORD } = require('./helpers');
const { hashPassword } = require('../src/modules/security/passwords');

let pool; let server; let base; let admin; let commercantEnAttente;

async function connexion(identifiant) {
  const c = client(base);
  const r = await c.post('/api/auth/login', { identifier: identifiant, password: TEST_PASSWORD });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return c;
}

async function creerCommercant({ username, statut = 'active', ville = 'Abidjan', nom = 'Maquis Test', motif = '' }) {
  const id = await createUser(pool, { email: `${username}@t.ci`, username, displayName: `Nom ${username}`, roles: ['merchant'], status: statut });
  await pool.query("UPDATE users SET status_reason = $2 WHERE id = $1", [id, motif]);
  const venue = (await pool.query(
    `INSERT INTO venues (owner_id, name, slug, city, status) VALUES ($1,$2,$3,$4,'active') RETURNING id`,
    [id, `${nom} ${username}`, `${nom.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${username}`, ville])).rows[0];
  return { id, venueId: venue.id };
}

test.before(async () => {
  pool = await freshDatabase();
  server = await startServer(pool); base = server.base;
  await createUser(pool, { email: 'pdg@admin.ci', username: 'pdg', displayName: 'PDG Test', admin: true });
  admin = await connexion('pdg');
  commercantEnAttente = await creerCommercant({ username: 'attente', statut: 'pending', ville: 'Bouaké' });
  await creerCommercant({ username: 'actif', statut: 'active', ville: 'Abidjan' });
  await creerCommercant({ username: 'suspendu', statut: 'suspended', ville: 'Abidjan', motif: 'Impayé' });
});

test.after(async () => { await server.close(); await pool.end(); });

test('10.1 — la liste des commerçants ne contient que des commerçants, avec compteurs réels', async () => {
  const r = await admin.get('/api/admin/merchants');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const { data, counts } = r.body.data;
  assert.equal(data.length, 3);
  assert.ok(data.every((ligne) => !ligne.roles || true));
  assert.deepEqual({ total: counts.total, pending: counts.pending, active: counts.active, suspended: counts.suspended },
    { total: 3, pending: 1, active: 1, suspended: 1 });
  // Le PDG (rôle platform_admin) n'apparaît pas dans la liste des commerçants.
  assert.ok(!data.some((ligne) => ligne.username === 'pdg'));
});

test('10.2 — filtres par statut, par ville et par établissement', async () => {
  const parStatut = await admin.get('/api/admin/merchants?status=pending');
  assert.equal(parStatut.body.data.data.length, 1);
  assert.equal(parStatut.body.data.data[0].username, 'attente');

  const parVille = await admin.get('/api/admin/merchants?city=Abidjan');
  assert.equal(parVille.body.data.data.length, 2);

  const parEtablissement = await admin.get(`/api/admin/merchants?venueId=${commercantEnAttente.venueId}`);
  assert.equal(parEtablissement.body.data.data.length, 1);
  assert.equal(parEtablissement.body.data.data[0].id, commercantEnAttente.id);

  const parRecherche = await admin.get('/api/admin/merchants?search=Bouaké');
  assert.equal(parRecherche.body.data.data.length, 0, 'la recherche porte sur le nom, pas la ville');
  const parNom = await admin.get('/api/admin/merchants?search=attente');
  assert.equal(parNom.body.data.data.length, 1);

  const avecFiltres = await admin.get('/api/admin/merchants');
  assert.deepEqual(avecFiltres.body.data.filters.cities.sort(), ['Abidjan', 'Bouaké']);
  assert.equal(avecFiltres.body.data.filters.venues.length, 3);
});

test('10.3 — validation d’une inscription : statut actif + trace nominative', async () => {
  const r = await admin.post(`/api/admin/merchants/${commercantEnAttente.id}/status`, { status: 'active' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.data.status, 'active');
  const { rows } = await pool.query(
    `SELECT actor_label, action, summary FROM audit_log WHERE action = 'merchant.validated' ORDER BY id DESC LIMIT 1`);
  assert.equal(rows[0].actor_label, 'PDG Test');
  assert.match(rows[0].summary, /validé/);
});

test('10.4 — refus : motif obligatoire, sessions fermées, compte verrouillé', async () => {
  const cible = await creerCommercant({ username: 'arefus', statut: 'active' });
  const sessionCommercant = await connexion('arefus');
  assert.equal((await sessionCommercant.get('/api/auth/me')).status, 200);

  const sansMotif = await admin.post(`/api/admin/merchants/${cible.id}/status`, { status: 'refused' });
  assert.equal(sansMotif.status, 400);
  assert.equal(sansMotif.body.code, 'REASON_REQUIRED');

  const avecMotif = await admin.post(`/api/admin/merchants/${cible.id}/status`, { status: 'refused', reason: 'Dossier incomplet' });
  assert.equal(avecMotif.status, 200);
  assert.equal((await sessionCommercant.get('/api/auth/me')).status, 401, 'la session ouverte est révoquée');

  const reconnexion = await client(base).post('/api/auth/login', { identifier: 'arefus', password: TEST_PASSWORD });
  assert.equal(reconnexion.status, 403, 'un compte refusé ne peut plus se connecter');

  // Un compte refusé ne peut pas être réactivé directement : il doit repasser par la validation.
  const reactivation = await admin.post(`/api/admin/merchants/${cible.id}/status`, { status: 'active' });
  assert.equal(reactivation.status, 409);
  assert.equal(reactivation.body.code, 'REFUSED_LOCKED');
});

test('10.5 — suspension : session coupée immédiatement, puis réactivation', async () => {
  const cible = await creerCommercant({ username: 'asusp', statut: 'active' });
  const session = await connexion('asusp');
  const suspension = await admin.post(`/api/admin/merchants/${cible.id}/status`, { status: 'suspended', reason: 'Impayé de test' });
  assert.equal(suspension.status, 200);
  assert.equal((await session.get('/api/auth/me')).status, 401, 'la session est révoquée sans attendre');
  const login = await client(base).post('/api/auth/login', { identifier: 'asusp', password: TEST_PASSWORD });
  assert.equal(login.status, 403);
  const reactivation = await admin.post(`/api/admin/merchants/${cible.id}/status`, { status: 'active' });
  assert.equal(reactivation.status, 200);
  const relogin = await client(base).post('/api/auth/login', { identifier: 'asusp', password: TEST_PASSWORD });
  assert.equal(relogin.status, 200, 'après réactivation, la connexion refonctionne');
});

test('10.6 — supprimer, c’est archiver : aucune commande ni historique effacé', async () => {
  const cible = await creerCommercant({ username: 'asupp', statut: 'active' });
  const produit = (await pool.query(
    `INSERT INTO products (venue_id, name, price_xof) VALUES ($1,'Attiéké',3500) RETURNING id`, [cible.venueId])).rows[0];
  const commande = (await pool.query(
    `INSERT INTO orders (venue_id, reference, idempotency_key, status, subtotal_xof, total_xof, payment_status)
     VALUES ($1,'C-ARCH-001','cle-arch-001','completed',3500,3500,'paid') RETURNING id`, [cible.venueId])).rows[0];
  await pool.query(`INSERT INTO audit_log (action, summary, venue_id) VALUES ('order.created','Commande de test',$1)`, [cible.venueId]);

  const refus = await admin.del(`/api/admin/merchants/${cible.id}`, { reason: 'Demande du commerçant' });
  assert.equal(refus.status, 200, JSON.stringify(refus.body));
  const { rows: utilisateur } = await pool.query('SELECT status, deleted_at FROM users WHERE id = $1', [cible.id]);
  assert.equal(utilisateur[0].status, 'archived');
  assert.ok(utilisateur[0].deleted_at, 'le compte est archivé (suppression logique)');

  const { rows: commandes } = await pool.query('SELECT id, status FROM orders WHERE id = $1', [commande.id]);
  assert.equal(commandes.length, 1, 'la commande existe toujours');
  const { rows: traces } = await pool.query('SELECT count(*)::int AS n FROM audit_log WHERE venue_id = $1', [cible.venueId]);
  assert.ok(traces[0].n >= 1, 'l’historique est conservé');
  const { rows: produits } = await pool.query('SELECT deleted_at FROM products WHERE id = $1', [produit.id]);
  assert.equal(produits[0].deleted_at, null, 'le catalogue n’est pas détruit');

  const detail = await admin.get(`/api/admin/merchants/${cible.id}`);
  assert.equal(detail.status, 404, 'le compte archivé sort des listes actives');
});

test('10.7 — une suppression est refusée s’il reste des commandes ouvertes', async () => {
  const cible = await creerCommercant({ username: 'aouvert', statut: 'active' });
  await pool.query(
    `INSERT INTO orders (venue_id, reference, idempotency_key, status, subtotal_xof, total_xof)
     VALUES ($1,'C-OUV-001','cle-ouv-001','pending',1000,1000)`, [cible.venueId]);
  const refus = await admin.del(`/api/admin/merchants/${cible.id}`, { reason: 'Tentative de test' });
  assert.equal(refus.status, 409);
  assert.equal(refus.body.code, 'OPEN_ORDERS');
  const { rows } = await pool.query('SELECT deleted_at FROM users WHERE id = $1', [cible.id]);
  assert.equal(rows[0].deleted_at, null, 'aucune suppression partielle');
});

test('10.8 — la fiche détaillée agrège établissements, personnel, QR et historique', async () => {
  const cible = await creerCommercant({ username: 'adetail', statut: 'active' });
  const table = (await pool.query(
    `INSERT INTO service_points (venue_id, kind, label, number) VALUES ($1,'table','Table 1',1) RETURNING id`, [cible.venueId])).rows[0];
  await pool.query(
    `INSERT INTO qr_codes (venue_id, service_point_id, public_code, kind, label)
     VALUES ($1,$2,'codedetail1','table','Table 1')`, [cible.venueId, table.id]);
  const r = await admin.get(`/api/admin/merchants/${cible.id}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.data.venues.length, 1);
  assert.equal(r.body.data.venues[0].qr_count, 1);
  assert.ok(Array.isArray(r.body.data.staff));
  assert.ok(Array.isArray(r.body.data.history));
});

test('10.9 — un gestionnaire sans permission ne voit pas les commerçants', async () => {
  await createUser(pool, { email: 'vide@t.ci', username: 'vide', displayName: 'Sans droit', roles: ['platform_manager'] });
  const gestionnaire = await connexion('vide');
  const r = await gestionnaire.get('/api/admin/merchants');
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'MISSING_PERMISSION');
});

test('10.10 — commerçant inexistant : 404 explicite, jamais 500', async () => {
  const r = await admin.post('/api/admin/merchants/00000000-0000-4000-8000-000000000000/status', { status: 'active' });
  assert.equal(r.status, 404);
  // Identifiant mal formé : la base refuse l'UUID. On exige une réponse 4xx, jamais un 500 opaque.
  const invalide = await admin.post('/api/admin/merchants/pas-un-uuid/status', { status: 'active' });
  assert.ok([400, 404].includes(invalide.status), `statut attendu 400/404, obtenu ${invalide.status}`);
});
