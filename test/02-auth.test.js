'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { freshDatabase, startServer, client, createUser, TEST_PASSWORD } = require('./helpers');
const config = require('../src/config');

let pool; let server; let base;
test.before(async () => { pool = await freshDatabase(); server = await startServer(pool); base = server.base; });
test.after(async () => { await server.close(); await pool.end(); });

test('02.1 — création d’un compte, connexion, lecture de session, déconnexion', async () => {
  await createUser(pool, { email: 'pdg@test.ci', username: 'pdg', displayName: 'PDG Test', admin: true });
  const c = client(base);
  const login = await c.post('/api/auth/login', { identifier: 'pdg', password: TEST_PASSWORD });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  assert.equal(login.body.data.user.displayName, 'PDG Test');
  const me = await c.get('/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.data.user.isPlatformAdmin, true);
  assert.ok(me.body.data.permissions.length >= 20, 'le PDG obtient toutes les permissions');

  const logout = await c.post('/api/auth/logout');
  assert.equal(logout.status, 200);
  assert.equal((await c.get('/api/auth/me')).status, 401, 'après déconnexion, la session est refusée');
});

test('02.2 — mauvais mot de passe : message neutre, aucune fuite d’existence du compte', async () => {
  await createUser(pool, { email: 'marchand@test.ci', username: 'marchand1', displayName: 'Marchand' });
  const c = client(base);
  const bad = await c.post('/api/auth/login', { identifier: 'marchand1', password: 'MauvaisMotDePasse1!' });
  const unknown = await c.post('/api/auth/login', { identifier: 'inconnu', password: 'MauvaisMotDePasse1!' });
  assert.equal(bad.status, 401);
  assert.equal(unknown.status, 401);
  assert.equal(bad.body.error, unknown.body.error, 'le message ne doit pas révéler si le compte existe');
});

test('02.2 bis — au-delà du seuil : le verrouillage est expliqué, et il porte sur le compte', async () => {
  await createUser(pool, { email: 'essais@test.ci', username: 'essais1', displayName: 'Essais' });
  const c = client(base);
  const seuil = config.loginMaxAttempts;
  let reponse = null;
  // Les `seuil - 1` premiers échecs renseignent le compteur sans bloquer la personne.
  for (let i = 0; i < seuil - 1; i += 1) {
    reponse = await c.post('/api/auth/login', { identifier: 'essais1', password: 'MauvaisMotDePasse1!' });
    assert.equal(reponse.status, 401, 'les tentatives précédant le seuil restent des 401');
  }
  assert.equal(reponse.body.details?.essais_restants, 1, 'le dernier essai disponible est annoncé');
  const apres = await c.post('/api/auth/login', { identifier: 'essais1', password: 'MauvaisMotDePasse1!' });
  assert.equal(apres.status, 429, 'l’essai au-delà du seuil verrouille le compte et le dit');
  assert.match(apres.body.error, /verrouillé/i, 'le motif du refus est explicite');
  const { rows } = await pool.query("SELECT locked_until FROM users WHERE username = 'essais1'");
  assert.ok(rows[0].locked_until, 'le verrouillage est enregistré en base');
});

test('02.2 ter — un caractère illisible ne provoque pas de « erreur interne »', async () => {
  const c = client(base);
  // Cas réel : un identifiant collé depuis un document peut porter un caractère de contrôle.
  const r = await c.post('/api/auth/login', { identifier: 'pdg\u0000\u0007', password: 'QuelqueChose1!' });
  assert.equal(r.status, 400, 'une saisie illisible est une erreur de la demande, pas du serveur');
  assert.equal(r.body.code, 'INVALID_INPUT');
  assert.doesNotMatch(r.body.error, /erreur interne/i, 'le message doit rester compréhensible');
  // Le compte réel reste utilisable juste après.
  const bon = await c.post('/api/auth/login', { identifier: 'pdg', password: TEST_PASSWORD });
  assert.equal(bon.status, 200);
});

test('02.2 quater — un ancien mot de passe déclaré en base reste accepté', async () => {
  const user = await createUser(pool, { email: 'reprise@test.ci', username: 'reprise', displayName: 'Reprise' });
  const c = client(base);
  // Sans la table, rien ne change : le mot de passe actuel fonctionne, un autre non.
  assert.equal((await c.post('/api/auth/login', { identifier: 'reprise', password: 'Ancien-MotDePasse-2024!' })).status, 401);
  await pool.query(`CREATE TABLE user_password_extras (
      user_id uuid NOT NULL, password_hash text NOT NULL, label text NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, password_hash))`);
  const { rows } = await pool.query('SELECT crypt($1, gen_salt($2, 12)) AS h', ['Ancien-MotDePasse-2024!', 'bf']);
  await pool.query('INSERT INTO user_password_extras (user_id, password_hash) VALUES ($1,$2)', [user, rows[0].h]);
  // Les deux mots de passe ouvrent la même session ; un troisième reste refusé.
  assert.equal((await c.post('/api/auth/login', { identifier: 'reprise', password: TEST_PASSWORD })).status, 200, 'mot de passe actuel');
  assert.equal((await c.post('/api/auth/login', { identifier: 'reprise', password: 'Ancien-MotDePasse-2024!' })).status, 200, 'ancien mot de passe déclaré');
  assert.equal((await c.post('/api/auth/login', { identifier: 'reprise', password: 'Encore-Un-Autre-2023!' })).status, 401);
  await pool.query('DROP TABLE user_password_extras');
});

test('02.3 — le mot de passe n’est jamais stocké en clair', async () => {
  await createUser(pool, { email: 'hash@test.ci', username: 'hashuser', displayName: 'Hash' });
  const { rows } = await pool.query("SELECT password_hash, password_algo FROM users WHERE username = 'hashuser'");
  assert.match(rows[0].password_hash, /^\$2[aby]\$12\$/, 'hachage bcrypt coût 12');
  assert.ok(!rows[0].password_hash.includes(TEST_PASSWORD));
  assert.equal(rows[0].password_algo, 'bcrypt');
});

test('02.4 — verrouillage après trop de tentatives, puis message explicite', async () => {
  await createUser(pool, { email: 'brute@test.ci', username: 'brute', displayName: 'Brute' });
  const c = client(base);
  let last;
  for (let i = 0; i < 9; i += 1) last = await c.post('/api/auth/login', { identifier: 'brute', password: 'Faux-Mot-De-Passe1!' });
  assert.ok([429, 403].includes(last.status), `statut attendu 429/403, obtenu ${last.status}`);
  const { rows } = await pool.query("SELECT failed_login_count, locked_until FROM users WHERE username = 'brute'");
  assert.ok(rows[0].locked_until, 'le compte doit être verrouillé temporairement');
});

test('02.5 — changement de mot de passe : autres sessions révoquées, session courante conservée', async () => {
  // Contrat revu avec l'exigence « accès direct à l'espace » : après un changement de mot de passe
  // IMPOSÉ, l'utilisateur ne doit pas être renvoyé à la page de connexion pour retaper le mot de
  // passe qu'il vient de choisir. Les AUTRES appareils sont déconnectés, et le jeton de la session
  // courante est remplacé (un cookie volé avant le changement ne vaut plus rien).
  await createUser(pool, { email: 'change@test.ci', username: 'changeur', displayName: 'Changeur' });
  const c = client(base);
  const second = client(base);
  assert.equal((await c.post('/api/auth/login', { identifier: 'changeur', password: TEST_PASSWORD })).status, 200);
  assert.equal((await second.post('/api/auth/login', { identifier: 'changeur', password: TEST_PASSWORD })).status, 200);
  const ancienCookie = c.cookie;
  const change = await c.post('/api/auth/change-password', { currentPassword: TEST_PASSWORD, newPassword: 'Nouveau-Secret-2026!' });
  assert.equal(change.status, 200, JSON.stringify(change.body));
  assert.equal(change.body.data.sessionConservee, true, 'la session d’origine du changement est conservée');
  assert.equal((await second.get('/api/auth/me')).status, 401, 'la seconde session est révoquée');
  assert.equal((await c.get('/api/auth/me')).status, 200, 'la session courante reste ouverte : accès direct à l’espace');
  // Le jeton a bien changé : rejouer l'ancien cookie échoue.
  const rejoue = client(base);
  rejoue.cookie = ancienCookie;
  assert.equal((await rejoue.get('/api/auth/me')).status, 401, 'l’ancien jeton de la session courante ne vaut plus rien');
  const relogin = client(base);
  assert.equal((await relogin.post('/api/auth/login', { identifier: 'changeur', password: 'Nouveau-Secret-2026!' })).status, 200);
});

test('02.6 — mot de passe faible refusé par la politique', async () => {
  await createUser(pool, { email: 'faible@test.ci', username: 'faible', displayName: 'Faible' });
  const c = client(base);
  await c.post('/api/auth/login', { identifier: 'faible', password: TEST_PASSWORD });
  const weak = await c.post('/api/auth/change-password', { currentPassword: TEST_PASSWORD, newPassword: 'court' });
  assert.equal(weak.status, 400);
  assert.equal(weak.body.code, 'WEAK_PASSWORD');
});

test('02.7 — réinitialisation par jeton à usage unique', async () => {
  await createUser(pool, { email: 'oublie@test.ci', username: 'oublie', displayName: 'Oublié' });
  const c = client(base);
  const request = await c.post('/api/auth/password-reset/request', { identifier: 'oublie@test.ci' });
  assert.equal(request.status, 200);
  assert.ok(request.body.data.resetLink, 'en développement, le lien est renvoyé pour la recette');
  const token = new URL(request.body.data.resetLink, base).searchParams.get('token');
  const confirm = await client(base).post('/api/auth/password-reset/confirm', { token, password: 'Tout-Nouveau-Secret-2026!' });
  assert.equal(confirm.status, 200, JSON.stringify(confirm.body));
  // Le même jeton ne peut pas servir deux fois.
  const replay = await client(base).post('/api/auth/password-reset/confirm', { token, password: 'Encore-Un-Autre-2026!' });
  assert.equal(replay.status, 400);
  const login = await client(base).post('/api/auth/login', { identifier: 'oublie', password: 'Tout-Nouveau-Secret-2026!' });
  assert.equal(login.status, 200);
});

test('02.8 — la demande de réinitialisation ne révèle pas l’existence du compte', async () => {
  const c = client(base);
  const known = await c.post('/api/auth/password-reset/request', { identifier: 'oublie@test.ci' });
  const unknown = await c.post('/api/auth/password-reset/request', { identifier: 'personne@test.ci' });
  assert.equal(known.status, unknown.status);
  assert.equal(known.body.data.message, unknown.body.data.message);
});

test('02.9 — session expirée par inactivité refusée', async () => {
  const id = await createUser(pool, { email: 'idle@test.ci', username: 'idle', displayName: 'Inactif' });
  const c = client(base);
  await c.post('/api/auth/login', { identifier: 'idle', password: TEST_PASSWORD });
  // On force l'expiration côté base, comme le ferait le temps qui passe.
  await pool.query("UPDATE sessions SET idle_expires_at = now() - interval '1 minute' WHERE user_id = $1", [id]);
  assert.equal((await c.get('/api/auth/me')).status, 401);
});
