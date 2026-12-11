'use strict';

// ============================================================================================
// DEMANDES D'INSCRIPTION (§6) — instruction par l'administration.
//
// Ce qui est vérifié sur le SERVEUR RÉEL :
//   - dépôt public d'un dossier complet, statut « en attente » ;
//   - connexion impossible tant que la demande n'est pas validée ;
//   - anti-doublons (identifiant / e-mail déjà pris) ;
//   - refus avec motif obligatoire, correction avec motif obligatoire ;
//   - validation : le compte et son établissement s'ouvrent ensemble ;
//   - permissions : un compte sans droit ne peut pas instruire ;
//   - aucune demande n'est supprimée : l'historique reste consultable.
// ============================================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { freshDatabase, startServer, client, createUser, TEST_PASSWORD } = require('./helpers');

let pool; let serveur; let base; let pdg; let sansDroit;

const DOSSIER = {
  venueName: 'Maquis Test Inscription', venueType: 'maquis', ownerName: 'Aïcha Koné',
  phone: '0707000011', city: 'Abidjan', address: 'Cocody', password: '817426',
};

test.before(async () => {
  pool = await freshDatabase({ parcoursHistoriquesMultiSessions: true });
  serveur = await startServer(pool);
  base = serveur.base;
  await createUser(pool, { username: 'pdg24', displayName: 'PDG Test', admin: true });
  await createUser(pool, { username: 'sansdroit24', displayName: 'Sans Droit', roles: ['platform_manager'] });
  pdg = client(base);
  assert.equal((await pdg.post('/api/auth/login', { identifier: 'pdg24', password: TEST_PASSWORD })).status, 200);
  sansDroit = client(base);
  assert.equal((await sansDroit.post('/api/auth/login', { identifier: 'sansdroit24', password: TEST_PASSWORD })).status, 200);
});

test.after(async () => { await serveur.close(); await pool.end(); });

test('24.1 — un dossier complet est accepté et reste EN ATTENTE', async () => {
  const r = await client(base).post('/api/public/registration', DOSSIER);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.data.status, 'pending');
  assert.ok(r.body.data.username, 'un identifiant lisible est proposé');
  const { rows } = await pool.query('SELECT status FROM users WHERE id = $1', [r.body.data.id]);
  assert.equal(rows[0].status, 'pending');
  const { rows: v } = await pool.query('SELECT status FROM venues WHERE id = $1', [r.body.data.venueId]);
  assert.equal(v[0].status, 'pending', 'l’établissement attend aussi la validation');
});

test('24.2 — tant que la demande n’est pas validée, la connexion est refusée avec un message clair', async () => {
  const depot = await client(base).post('/api/public/registration', { ...DOSSIER, venueName: 'Maquis En Attente' });
  assert.equal(depot.status, 201);
  const essai = await client(base).post('/api/auth/login',
    { identifier: depot.body.data.username, password: DOSSIER.password });
  assert.equal(essai.status, 403);
  assert.equal(essai.body.code, 'ACCOUNT_PENDING');
});

test('24.3 — anti-doublons : un e-mail déjà utilisé est refusé', async () => {
  await client(base).post('/api/public/registration', { ...DOSSIER, venueName: 'Premier', email: 'unique@test.ci' });
  const doublon = await client(base).post('/api/public/registration',
    { ...DOSSIER, venueName: 'Second', email: 'unique@test.ci' });
  assert.equal(doublon.status, 409, JSON.stringify(doublon.body));
  assert.equal(doublon.body.code, 'EMAIL_TAKEN');
});

test('24.4 — la rubrique liste les demandes et ses compteurs sont exacts', async () => {
  const r = await pdg.get('/api/admin/inscriptions');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(r.body.data.demandes.length >= 3, 'les demandes déposées apparaissent');
  const enAttente = r.body.data.demandes.filter((d) => d.demande_statut === 'pending').length;
  assert.equal(r.body.data.compteurs.pending, enAttente, 'le compteur correspond à la liste');
});

test('24.5 — un compte sans le droit « marchands » ne peut pas instruire', async () => {
  const r = await sansDroit.get('/api/admin/inscriptions');
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'MISSING_PERMISSION');
  const depot = await client(base).post('/api/public/registration', { ...DOSSIER, venueName: 'Cible Refus' });
  const essai = await sansDroit.post(`/api/admin/merchants/${depot.body.data.id}/validation`, {});
  assert.equal(essai.status, 403);
});

test('24.6 — refuser exige un motif : sans motif, rien ne change', async () => {
  const depot = await client(base).post('/api/public/registration', { ...DOSSIER, venueName: 'Sans Motif' });
  const id = depot.body.data.id;
  const refus = await pdg.post(`/api/admin/merchants/${id}/refus`, { motif: '' });
  assert.equal(refus.status, 400);
  assert.equal(refus.body.code, 'REASON_REQUIRED');
  const { rows } = await pool.query('SELECT status FROM users WHERE id = $1', [id]);
  assert.equal(rows[0].status, 'pending', 'le compte n’a pas bougé');
});

test('24.7 — corriger : motif obligatoire, puis le marchand voit LE motif à la connexion', async () => {
  const depot = await client(base).post('/api/public/registration', { ...DOSSIER, venueName: 'À Corriger' });
  const id = depot.body.data.id;
  const sansMotif = await pdg.post(`/api/admin/merchants/${id}/correction`, { motif: '' });
  assert.equal(sansMotif.status, 400);

  const corrige = await pdg.post(`/api/admin/merchants/${id}/correction`, { motif: 'Précisez le quartier.' });
  assert.equal(corrige.status, 200, JSON.stringify(corrige.body));
  assert.equal(corrige.body.data.status, 'correction');

  const essai = await client(base).post('/api/auth/login',
    { identifier: depot.body.data.username, password: DOSSIER.password });
  assert.equal(essai.status, 403);
  assert.equal(essai.body.code, 'ACCOUNT_CORRECTION');
  assert.equal(essai.body.details.motif, 'Précisez le quartier.', 'le motif est transmis au marchand');
});

test('24.8 — valider ouvre le compte ET l’établissement, et le marchand entre', async () => {
  const depot = await client(base).post('/api/public/registration', { ...DOSSIER, venueName: 'Maquis Validé' });
  const id = depot.body.data.id;
  const validation = await pdg.post(`/api/admin/merchants/${id}/validation`, {});
  assert.equal(validation.status, 200, JSON.stringify(validation.body));
  assert.equal(validation.body.data.status, 'active');

  const { rows } = await pool.query(
    `SELECT u.status AS compte, v.status AS etablissement
       FROM users u JOIN venues v ON v.owner_id = u.id WHERE u.id = $1`, [id]);
  assert.equal(rows[0].compte, 'active');
  assert.equal(rows[0].etablissement, 'active', 'l’établissement s’ouvre en même temps');

  const connexion = await client(base).post('/api/auth/login',
    { identifier: depot.body.data.username, password: DOSSIER.password });
  assert.equal(connexion.status, 200, JSON.stringify(connexion.body));
  assert.equal(connexion.body.data.redirectTo, '/espace/');
});

test('24.9 — refuser conserve la trace : rien n’est supprimé', async () => {
  const depot = await client(base).post('/api/public/registration', { ...DOSSIER, venueName: 'Refusée Mais Conservée' });
  const id = depot.body.data.id;
  const refus = await pdg.post(`/api/admin/merchants/${id}/refus`, { motif: 'Dossier incomplet.' });
  assert.equal(refus.status, 200, JSON.stringify(refus.body));
  // Le compte existe toujours, avec son motif.
  const { rows } = await pool.query('SELECT status, status_reason FROM users WHERE id = $1', [id]);
  assert.equal(rows[0].status, 'refused');
  assert.equal(rows[0].status_reason, 'Dossier incomplet.');
  // Et l'action est journalisée.
  const { rows: journal } = await pool.query(
    "SELECT action FROM audit_log WHERE entity_id = $1 ORDER BY occurred_at", [id]);
  assert.ok(journal.some((l) => l.action === 'merchant.refused'), 'le refus est tracé dans le journal');
});
