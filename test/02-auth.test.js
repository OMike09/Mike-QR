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

test('02.2 bis — trois échecs consécutifs bloquent le compte sans énumération', async () => {
  const id=await createUser(pool,{username:'essais1',displayName:'Essais'});
  const c=client(base), wrong='MauvaisMotDePasse1!';
  for(let i=1;i<=3;i++){
    const bad=await c.post('/api/auth/login',{identifier:'essais1',password:wrong});
    const unknown=await c.post('/api/auth/login',{identifier:'inconnu-essais',password:wrong});
    assert.equal(bad.status,401);assert.deepEqual(bad.body.details,unknown.body.details);assert.equal(bad.body.error,unknown.body.error);
    const {rows:[u]}=await pool.query('SELECT status,failed_login_count FROM users WHERE id=$1',[id]);
    assert.equal(u.failed_login_count,i);assert.equal(u.status,i===3?'blocked':'active');
  }
  const good=await c.post('/api/auth/login',{identifier:'essais1',password:TEST_PASSWORD});
  assert.equal(good.status,403);assert.match(good.body.error,/bloqué après 3 tentatives/);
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

test('02.4 — limitation par identifiant y compris pour un identifiant inconnu', async () => {
  const c=client(base);
  for(let i=0;i<12;i++)assert.equal((await c.post('/api/auth/login',{identifier:'identifiant-absent-02',password:'Faux-Mot-De-Passe1!'})).status,401);
  assert.equal((await c.post('/api/auth/login',{identifier:'identifiant-absent-02',password:'Faux-Mot-De-Passe1!'})).status,429);
});

test('02.5 — changement de mot de passe : autres sessions révoquées, session courante conservée', async () => {
  // Contrat revu avec l'exigence « accès direct à l'espace » : après un changement de mot de passe
  // IMPOSÉ, l'utilisateur ne doit pas être renvoyé à la page de connexion pour retaper le mot de
  // passe qu'il vient de choisir. Les AUTRES appareils sont déconnectés, et le jeton de la session
  // courante est remplacé (un cookie volé avant le changement ne vaut plus rien).
  await createUser(pool, { email: 'change@test.ci', username: 'changeur', displayName: 'Changeur' });
  await pool.query("UPDATE users SET concurrent_session_limit=2 WHERE username='changeur'");
  const c = client(base);
  const second = client(base);
  assert.equal((await c.post('/api/auth/login', { identifier: 'changeur', password: TEST_PASSWORD })).status, 200);
  assert.equal((await second.post('/api/auth/login', { identifier: 'changeur', password: TEST_PASSWORD })).status, 200);
  const ancienCookie = c.cookie;
  const change = await c.post('/api/auth/change-password', { currentPassword: TEST_PASSWORD, newPassword: '675821' });
  assert.equal(change.status, 200, JSON.stringify(change.body));
  assert.equal(change.body.data.sessionConservee, true, 'la session d’origine du changement est conservée');
  assert.equal((await second.get('/api/auth/me')).status, 401, 'la seconde session est révoquée');
  assert.equal((await c.get('/api/auth/me')).status, 200, 'la session courante reste ouverte : accès direct à l’espace');
  // Le jeton a bien changé : rejouer l'ancien cookie échoue.
  const rejoue = client(base);
  rejoue.cookie = ancienCookie;
  assert.equal((await rejoue.get('/api/auth/me')).status, 401, 'l’ancien jeton de la session courante ne vaut plus rien');
  const relogin = client(base);
  assert.equal((await relogin.post('/api/auth/login', { identifier: 'changeur', password: '675821' })).status, 200);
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
  const confirm = await client(base).post('/api/auth/password-reset/confirm', { token, password: '273801' });
  assert.equal(confirm.status, 200, JSON.stringify(confirm.body));
  // Le même jeton ne peut pas servir deux fois.
  const replay = await client(base).post('/api/auth/password-reset/confirm', { token, password: '460287' });
  assert.equal(replay.status, 400);
  const login = await client(base).post('/api/auth/login', { identifier: 'oublie', password: '273801' });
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

test('Récupération du PDG bloqué via code opérateur, sans réutilisation',async()=>{
  const id=await createUser(pool,{username:'pdg.recuperation',displayName:'PDG Récupération',admin:true});
  await pool.query("UPDATE users SET status='blocked',status_reason='login_failures',failed_login_count=3 WHERE id=$1",[id]);
  const {emettre}=require('../tools/recuperer-pdg');
  const token=await emettre(pool,'pdg.recuperation');
  const password='573028';
  const c=client(base);
  assert.equal((await c.post('/api/auth/password-reset/confirm',{token,password})).status,200);
  assert.equal((await c.post('/api/auth/password-reset/confirm',{token,password})).status,400);
  assert.equal((await c.post('/api/auth/login',{identifier:'pdg.recuperation',password})).status,200);
});

test('02 — limite de sessions atomique, déconnexion, expiration et relèvement', async () => {
  const id = await createUser(pool,{username:'multiappareil',displayName:'Multiappareil'});
  const a=client(base),b=client(base),c=client(base);
  const login=x=>x.post('/api/auth/login',{identifier:'multiappareil',password:TEST_PASSWORD});
  const initial=await Promise.all([login(a),login(b)]);
  assert.deepEqual(initial.map(x=>x.status).sort(),[200,409]);
  const first=initial[0].status===200?a:b, second=first===a?b:a;
  assert.equal((await first.get('/api/auth/me')).status,200);
  assert.equal((await login(first)).status,200);
  const admin=client(base),path='/api/admin/accounts/'+id+'/sessions';
  await createUser(pool,{username:'pdgsessions',displayName:'PDG Sessions',admin:true});
  assert.equal((await first.put(path,{limit:2})).status,403);
  assert.equal((await admin.post('/api/auth/login',{identifier:'pdgsessions',password:TEST_PASSWORD})).status,200);
  assert.equal((await admin.put(path,{limit:2})).body.data.limit,2);
  assert.equal((await login(second)).status,200);
  assert.equal((await login(c)).status,409);
  const listing=(await admin.get(path)).body.data.sessions;assert.equal(listing.length,2);
  const sid=listing[0].id;
  assert.equal((await admin.del(path+'/'+sid)).body.data.sessions.length,1);
  assert.equal((await second.get('/api/auth/me')).status,401);
  await pool.query("UPDATE sessions SET idle_expires_at=now()-interval '1 minute' WHERE user_id=$1",[id]);
  await pool.query('UPDATE users SET concurrent_session_limit=1 WHERE id=$1',[id]);
  assert.equal((await login(c)).status,200);
  assert.equal((await first.get('/api/auth/me')).status,401);
});

test('02 — quota atomique, gestion administrateur et révocation ciblée',async()=>{
 const id=await createUser(pool,{username:'session.quota',displayName:'Quota',roles:['merchant']});
 await createUser(pool,{username:'session.admin',displayName:'Admin quota',admin:true});
 const a=client(base),b=client(base),admin=client(base),path='/api/admin/accounts/'+id+'/sessions';
 const login=c=>c.post('/api/auth/login',{identifier:'session.quota',password:TEST_PASSWORD});
 const results=await Promise.all([login(a),login(b)]);assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
 const first=results[0].status===200?a:b,second=first===a?b:a;
 assert.equal((await first.get('/api/auth/me')).status,200);assert.equal((await login(first)).status,200);
 assert.equal((await first.put(path,{limit:2})).status,403);
 assert.equal((await admin.post('/api/auth/login',{identifier:'session.admin',password:TEST_PASSWORD})).status,200);
 assert.equal((await admin.put(path,{limit:2})).body.data.limit,2);
 assert.equal((await login(second)).status,200);
 const {sessions}= (await admin.get(path)).body.data;assert.equal(sessions.length,2);
 assert.equal((await admin.del(path+'/'+sessions[0].id)).body.data.sessions.length,1);
 assert.equal((await second.get('/api/auth/me')).status,401);assert.equal((await first.get('/api/auth/me')).status,200);
});

test('02 — gestionnaire : quota limité à son portefeuille et à sa permission',async()=>{
 const manager=await createUser(pool,{username:'quota.manager',displayName:'Gestionnaire quota',roles:['platform_manager']});
 const owned=await createUser(pool,{username:'quota.assigne',displayName:'Marchant attribué',roles:['merchant']});
 const outsider=await createUser(pool,{username:'quota.hors',displayName:'Marchant externe',roles:['merchant']});
 await pool.query('UPDATE users SET merchant_manager_id=$2 WHERE id=$1',[owned,manager]);
 const g=client(base),url=id=>'/api/admin/accounts/'+id+'/sessions';
 assert.equal((await g.post('/api/auth/login',{identifier:'quota.manager',password:TEST_PASSWORD})).status,200);
 assert.equal((await g.put(url(owned),{limit:3})).status,403);
 await createUser(pool,{username:'quota.admin',displayName:'Admin quota gestionnaire',admin:true});
 const admin=client(base);assert.equal((await admin.post('/api/auth/login',{identifier:'quota.admin',password:TEST_PASSWORD})).status,200);
 assert.equal((await admin.put('/api/admin/managers/'+manager+'/permissions',{permissions:['merchants.manage_devices']})).status,200);
 assert.equal((await g.put(url(outsider),{limit:3})).status,404);
 assert.equal((await g.put(url(manager),{limit:3})).status,404);
 const changed=await g.put(url(owned),{limit:3});assert.equal(changed.status,200,JSON.stringify(changed.body));assert.equal(changed.body.data.limit,3);
 await pool.query("DELETE FROM user_permissions WHERE user_id=$1 AND permission_code='merchants.manage_devices'",[manager]);
 assert.equal((await g.get(url(owned))).status,403);
});
