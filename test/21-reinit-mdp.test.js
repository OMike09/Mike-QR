'use strict';

// ============================================================================================
// RÉINITIALISATION DES MOTS DE PASSE (§1 de l'intervention complémentaire).
//
// Ce qui est vérifié ici, sur le COMPORTEMENT RÉEL du serveur :
//   - le mot de passe provisoire ouvre une session mais ferme les actions de gestion ;
//   - l'écran peut le savoir (drapeau `motDePasseProvisoire` du contrat d'état) ;
//   - le changement se fait avec le mot de passe provisoire, sans reconnexion ;
//   - la session courante SURVIT (accès direct à l'espace), les autres meurent ;
//   - une fois changé, les actions de gestion repassent.
//
// Les 4 rôles de l'exigence sont couverts : Marchand, Gérant, Serveur, Gestionnaire.
// ============================================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { freshDatabase, startServer, client, createUser, TEST_PASSWORD } = require('./helpers');

let pool; let serveur; let base; let venue;
const MOT_PROVISOIRE = 'Provisoire-2026!';
const MOT_FINAL = '385172';

async function connexion(identifiant, motDePasse) {
  const c = client(base);
  const r = await c.post('/api/auth/login', { identifier: identifiant, password: motDePasse });
  assert.equal(r.status, 200, `connexion ${identifiant} : ${JSON.stringify(r.body)}`);
  return c;
}

/** Remet un compte au mot de passe connu, avec le drapeau provisoire (état après réinitialisation). */
async function remettreEnProvisoire(identifiant, motDePasse = TEST_PASSWORD) {
  const { hashPassword } = require('../src/modules/security/passwords');
  await pool.query('UPDATE users SET password_hash = $2, must_change_password = true, failed_login_count = 0, locked_until = NULL WHERE username = $1',
    [identifiant, await hashPassword(motDePasse)]);
}

/** Met un compte dans l'état exact produit par une réinitialisation administrative. */
async function rendreProvisoire(userId) {
  await pool.query(`UPDATE users SET must_change_password = true, password_hash =
      (SELECT password_hash FROM users WHERE id = $1) WHERE id = $1`, [userId]);
}

test.before(async () => {
  pool = await freshDatabase({ parcoursHistoriquesMultiSessions: true });
  serveur = await startServer(pool);
  base = serveur.base;

  // Un établissement et son propriétaire (marchand), activé.
  const marchandId = await createUser(pool, { username: 'marchand.mdp', displayName: 'Marchand MDP', roles: ['merchant'] });
  const { rows } = await pool.query(
    `INSERT INTO venues (owner_id, name, slug, venue_type) VALUES ($1,'Établissement MDP','etab-mdp','maquis') RETURNING id`,
    [marchandId]);
  venue = rows[0].id;

  // Gérant (venue_manager) et serveur rattachés ; gestionnaire de plateforme.
  const gerantId = await createUser(pool, { username: 'gerant.mdp', displayName: 'Gérant MDP', roles: ['venue_manager'] });
  await pool.query(`INSERT INTO venue_members (venue_id, user_id, role_code) VALUES ($1,$2,'venue_manager')`, [venue, gerantId]);
  const serveurId = await createUser(pool, { username: 'serveur.mdp', displayName: 'Serveur MDP', roles: ['waiter'] });
  await pool.query(`INSERT INTO venue_members (venue_id, user_id, role_code) VALUES ($1,$2,'waiter')`, [venue, serveurId]);
  await createUser(pool, { username: 'gest.mdp', displayName: 'Gestionnaire MDP', roles: ['platform_manager'] });

  for (const id of [marchandId, gerantId, serveurId]) await rendreProvisoire(id);
  const { rows: g } = await pool.query("SELECT id FROM users WHERE username = 'gest.mdp'");
  await rendreProvisoire(g[0].id);
});

test.after(async () => { await serveur.close(); await pool.end(); });

test('21.1 — le mot de passe provisoire ouvre une session mais ferme les actions de gestion', async () => {
  const c = await connexion('marchand.mdp', TEST_PASSWORD);
  const etat = await c.get('/api/merchant/state');
  assert.equal(etat.status, 200, 'l’état du compte reste lisible : sinon l’écran est aveugle');
  assert.equal(etat.body.data.compte.motDePasseProvisoire, true, 'le drapeau doit être exposé à l’écran');
  const gestion = await c.post('/api/merchant/products', { name: 'Refusé', price: 1000 });
  assert.equal(gestion.status, 403);
  assert.equal(gestion.body.code, 'PASSWORD_CHANGE_REQUIRED');
});

test('21.2 — l’écran de l’espace reçoit le nom et le drapeau (contrat complet)', async () => {
  const c = await connexion('marchand.mdp', TEST_PASSWORD);
  const etat = await c.get('/api/merchant/state');
  assert.equal(etat.body.data.compte.nom, 'Marchand MDP');
  assert.equal(typeof etat.body.data.compte.motDePasseProvisoire, 'boolean');
  // Les routes dont l'écran a besoin pour S'OUVRIR ne renvoient pas 403 : c'est la correction
  // du bug « Espace indisponible » constaté en recette.
  assert.equal((await c.get('/api/merchant/me')).status, 200);
});

test('21.3 — Marchand : changement sans reconnexion, accès direct à l’espace', async () => {
  const c = await connexion('marchand.mdp', TEST_PASSWORD);
  const change = await c.post('/api/auth/change-password',
    { currentPassword: TEST_PASSWORD, newPassword: MOT_FINAL });
  assert.equal(change.status, 200, JSON.stringify(change.body));
  assert.equal(change.body.data.sessionConservee, true, 'la session doit survivre au changement');
  // L'espace répond immédiatement, avec le même cookie.
  const etat = await c.get('/api/merchant/state');
  assert.equal(etat.status, 200);
  assert.equal(etat.body.data.compte.motDePasseProvisoire, false);
  // Une action de gestion repasse.
  const produit = await c.post('/api/merchant/products', { name: 'Attieké poisson', price: 2500 });
  assert.equal(produit.status, 201, JSON.stringify(produit.body));
});

test('21.4 — Gérant et Serveur : même parcours, chaque rôle dans son espace', async () => {
  for (const identifiant of ['gerant.mdp', 'serveur.mdp']) {
    await remettreEnProvisoire(identifiant);
    const c = await connexion(identifiant, TEST_PASSWORD);
    const etat = await c.get('/api/equipe/etat');
    assert.equal(etat.status, 200, `${identifiant} : l’état équipe doit s’ouvrir`);
    assert.equal(etat.body.data.compte.motDePasseProvisoire, true, `${identifiant} : drapeau exposé`);
    const change = await c.post('/api/auth/change-password',
      { currentPassword: TEST_PASSWORD, newPassword: MOT_FINAL });
    assert.equal(change.status, 200, `${identifiant} : ${JSON.stringify(change.body)}`);
    const apres = await c.get('/api/equipe/etat');
    assert.equal(apres.status, 200, `${identifiant} : l’espace reste ouvert sans reconnexion`);
    assert.equal(apres.body.data.compte.motDePasseProvisoire, false);

  }
});

test('21.5 — Gestionnaire : l’admin expose aussi le drapeau, le changement ouvre la plateforme', async () => {
  await pool.query("UPDATE users SET must_change_password = true WHERE username = 'gest.mdp'");
  const c = await connexion('gest.mdp', TEST_PASSWORD);
  const moi = await c.get('/api/auth/me');
  assert.equal(moi.status, 200);
  assert.equal(moi.body.data.user.mustChangePassword, true, 'l’interface admin lit ce drapeau');
  const change = await c.post('/api/auth/change-password',
    { currentPassword: TEST_PASSWORD, newPassword: MOT_FINAL });
  assert.equal(change.status, 200, JSON.stringify(change.body));
  assert.equal((await c.get('/api/auth/me')).status, 200, 'le gestionnaire reste connecté');
  assert.equal((await c.get('/api/auth/me')).body.data.user.mustChangePassword, false);
});

test('21.6 — les AUTRES sessions sont révoquées, l’ancien jeton de la session courante aussi', async () => {
  await remettreEnProvisoire('gest.mdp');
  const a = await connexion('gest.mdp', TEST_PASSWORD);
  const b = await connexion('gest.mdp', TEST_PASSWORD);
  const ancienJeton = a.cookie;
  assert.equal((await a.post('/api/auth/change-password',
    { currentPassword: TEST_PASSWORD, newPassword: '458102' })).status, 200);
  assert.equal((await b.get('/api/auth/me')).status, 401, 'l’autre appareil est déconnecté');
  assert.equal((await a.get('/api/auth/me')).status, 200, 'la session qui a changé reste ouverte');
  const rejoue = client(base);
  rejoue.cookie = ancienJeton;
  assert.equal((await rejoue.get('/api/auth/me')).status, 401, 'le jeton d’avant le changement est mort');
});

test('21.7 — un mot de passe faible est refusé AVANT d’être enregistré, et le provisoire reste exigé', async () => {
  await remettreEnProvisoire('gest.mdp');
  const c = await connexion('gest.mdp', TEST_PASSWORD);
  const faible = await c.post('/api/auth/change-password',
    { currentPassword: TEST_PASSWORD, newPassword: 'court' });
  assert.equal(faible.status, 400);
  assert.equal(faible.body.code, 'WEAK_PASSWORD');
  const etat = await c.get('/api/auth/me');
  assert.equal(etat.body.data.user.mustChangePassword, true, 'le compte reste en attente de changement');
});

test('21.8 — un mot de passe provisoire erroné est refusé (le changement n’est pas une porte ouverte)', async () => {
  await remettreEnProvisoire('gest.mdp');
  const c = await connexion('gest.mdp', TEST_PASSWORD);
  const faux = await c.post('/api/auth/change-password',
    { currentPassword: 'Ce-N-est-Pas-Le-Bon#1', newPassword: '591273' });
  assert.equal(faux.status, 401);
  assert.equal(faux.body.code, 'WRONG_CURRENT_PASSWORD');
});
