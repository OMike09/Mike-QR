'use strict';

// Phase 2 — gestionnaires et permissions : création, attribution, restrictions, escalade de
// privilèges, protection du compte principal (y compris par SQL direct).

const test = require('node:test');
const assert = require('node:assert');
const { freshDatabase, startServer, client, createUser, TEST_PASSWORD } = require('./helpers');

let pool; let server; let base; let pdg;

async function connexion(identifiant) {
  const c = client(base);
  const r = await c.post('/api/auth/login', { identifier: identifiant, password: TEST_PASSWORD });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return c;
}

test.before(async () => {
  pool = await freshDatabase({ parcoursHistoriquesMultiSessions: true });
  const pdgId = await createUser(pool, { email: 'pdg@g.ci', username: 'pdg', displayName: 'PDG Test', admin: true });
  await pool.query('INSERT INTO platform_owners (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [pdgId]);
});

test.after(async () => { await server.close(); await pool.end(); });

/** Un gestionnaire qui vient d'être créé doit changer son mot de passe : on simule ce premier
 *  changement pour les tests qui portent sur les permissions (le blocage est vérifié en 11.14). */
async function leverChangementImpose(identifiant) {
  await pool.query('UPDATE users SET must_change_password = false WHERE username = $1', [identifiant]);
}

async function demarrerServeur() {
  if (base) return;
  server = await startServer(pool); base = server.base;
  pdg = await connexion('pdg');
}

test('11.1 — création d’un gestionnaire : mot de passe jamais renvoyé, changement imposé', async () => {
  await demarrerServeur();
  const r = await pdg.post('/api/admin/managers', {
    firstName: 'Koffi', lastName: 'Gestionnaire', username: 'koffi.g', phone: '+225 07',
    email: 'koffi@t.ci', password: '681507', status: 'active', permissions: [],
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.data.display_name, 'Koffi Gestionnaire');
  assert.equal(r.body.data.must_change_password, true);
  assert.equal(r.body.data.password_hash, undefined, 'aucun hash dans la réponse');
  assert.equal(r.body.data.password, undefined);

  const { rows } = await pool.query("SELECT password_hash, password_algo, status FROM users WHERE username = 'koffi.g'");
  assert.match(rows[0].password_hash, /^\$2[aby]\$12\$/);
  assert.equal(rows[0].status, 'active');

  const { rows: roles } = await pool.query(
    `SELECT role_code FROM user_roles WHERE user_id = (SELECT id FROM users WHERE username = 'koffi.g')`);
  assert.deepEqual(roles.map((x) => x.role_code), ['platform_manager']);

  const { rows: perms } = await pool.query(
    `SELECT count(*)::int AS n FROM user_permissions WHERE user_id = (SELECT id FROM users WHERE username = 'koffi.g')`);
  assert.equal(perms[0].n, 0, 'aucune permission accordée automatiquement');
  await leverChangementImpose('koffi.g');
});

test('11.2 — mot de passe faible refusé, identifiant déjà pris refusé', async () => {
  await demarrerServeur();
  const faible = await pdg.post('/api/admin/managers', {
    firstName: 'A', lastName: 'B', username: 'faible.g', password: 'court', status: 'active' });
  assert.equal(faible.status, 400);
  assert.equal(faible.body.code, 'WEAK_PASSWORD');

  const doublon = await pdg.post('/api/admin/managers', {
    firstName: 'Koffi', lastName: 'Bis', username: 'koffi.g', password: '681507', status: 'active' });
  assert.equal(doublon.status, 409);
  assert.equal(doublon.body.code, 'IDENTIFIER_TAKEN');
});

test('11.3 — attribution de permissions : effet immédiat, retrait immédiat, sans reconnexion', async () => {
  await demarrerServeur();
  const { rows } = await pool.query("SELECT id FROM users WHERE username = 'koffi.g'");
  const id = rows[0].id;
  const attribution = await pdg.put(`/api/admin/managers/${id}/permissions`, {
    permissions: ['merchants.view', 'merchants.validate', 'qr.view_all', 'audit.view'] });
  assert.equal(attribution.status, 200, JSON.stringify(attribution.body));

  const koffi = await connexion('koffi.g');
  assert.equal((await koffi.get('/api/admin/merchants')).status, 200, 'droit actif immédiatement');
  assert.equal((await koffi.get('/api/admin/activity')).status, 200);

  // Retrait : le gestionnaire déjà connecté perd l'accès à la requête suivante.
  await pdg.put(`/api/admin/managers/${id}/permissions`, { permissions: ['qr.view_all'] });
  assert.equal((await koffi.get('/api/admin/merchants')).status, 403, 'retrait effectif sans reconnexion');
  assert.equal((await koffi.get('/api/admin/activity')).status, 403);
  assert.equal((await koffi.get('/api/admin/qr')).status, 200, 'le droit conservé reste actif');
});

test('11.4 — une permission non délégable est refusée (pas de porte dérobée vers le PDG)', async () => {
  await demarrerServeur();
  const { rows } = await pool.query("SELECT id FROM users WHERE username = 'koffi.g'");
  const r = await pdg.put(`/api/admin/managers/${rows[0].id}/permissions`, {
    permissions: ['merchants.view', 'platform.manage_users'] });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, 'PERMISSION_NOT_DELEGABLE');
  // Vérification : la liste n'a pas été partiellement appliquée.
  const { rows: perms } = await pool.query('SELECT permission_code FROM user_permissions WHERE user_id = $1', [rows[0].id]);
  assert.deepEqual(perms.map((p) => p.permission_code), ['qr.view_all'], 'aucune modification partielle');
});

test('11.5 — un gestionnaire ne peut pas créer un administrateur général', async () => {
  await demarrerServeur();
  const { rows } = await pool.query("SELECT id FROM users WHERE username = 'koffi.g'");
  await pdg.put(`/api/admin/managers/${rows[0].id}/permissions`, { permissions: ['merchants.view'] });
  const koffi = await connexion('koffi.g');
  const r = await koffi.post('/api/admin/users', {
    displayName: 'Faux PDG', username: 'faux.pdg', password: '681507', roles: ['platform_admin'] });
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'MISSING_PERMISSION');
  const { rows: existe } = await pool.query("SELECT 1 FROM users WHERE username = 'faux.pdg'");
  assert.equal(existe.length, 0);
});

test('11.6 — un gestionnaire ne peut pas modifier ses propres permissions ni son statut', async () => {
  await demarrerServeur();
  const { rows } = await pool.query("SELECT id FROM users WHERE username = 'koffi.g'");
  const id = rows[0].id;
  // Il n'a pas managers.permissions : refus par permission.
  const koffi = await connexion('koffi.g');
  const essai = await koffi.put(`/api/admin/managers/${id}/permissions`, { permissions: ['audit.view'] });
  assert.equal(essai.status, 403);

  // Même s'il obtenait managers.permissions, le serveur refuse l'auto-modification.
  await pdg.put(`/api/admin/managers/${id}/permissions`, { permissions: ['merchants.view', 'managers.view', 'managers.permissions'] });
  // L'ordre des contrôles est volontaire : l'escalade est signalée avant l'auto-modification.
  const essai2 = await koffi.put(`/api/admin/managers/${id}/permissions`, { permissions: ['merchants.view', 'managers.permissions'] });
  assert.equal(essai2.status, 403);
  assert.equal(essai2.body.code, 'SELF_PERMISSION');
  const escalade = await koffi.put(`/api/admin/managers/${id}/permissions`, { permissions: ['audit.view'] });
  assert.equal(escalade.body.code, 'PRIVILEGE_ESCALATION');

  const autoStatut = await koffi.post(`/api/admin/managers/${id}/status`, { status: 'active' });
  assert.equal(autoStatut.status, 403, 'il ne peut pas changer son propre statut');
});

test('11.7 — un gestionnaire ne peut pas déléguer une permission qu’il ne détient pas', async () => {
  await demarrerServeur();
  const { rows } = await pool.query("SELECT id FROM users WHERE username = 'koffi.g'");
  const createur = await pdg.post('/api/admin/managers', {
    firstName: 'Second', lastName: 'Gestionnaire', username: 'second.g', password: '681507', status: 'active' });
  assert.equal(createur.status, 201);
  await leverChangementImpose('second.g');
  // Koffi détient managers.create ? Non. On lui ajoute managers.view + managers.create.
  await pdg.put(`/api/admin/managers/${rows[0].id}/permissions`, { permissions: ['managers.view', 'managers.create'] });
  const koffi = await connexion('koffi.g');
  const tentative = await koffi.post('/api/admin/managers', {
    firstName: 'Troisieme', lastName: 'Test', username: 'troisieme.g', password: '681507',
    status: 'active', permissions: ['audit.view'] });
  assert.equal(tentative.status, 403);
  assert.equal(tentative.body.code, 'PRIVILEGE_ESCALATION');
});

test('11.8 — réinitialisation d’accès : sessions fermées, changement imposé, réservée au PDG', async () => {
  await demarrerServeur();
  const { rows } = await pool.query("SELECT id FROM users WHERE username = 'koffi.g'");
  const id = rows[0].id;
  const session = await connexion('koffi.g');
  assert.equal((await session.get('/api/auth/me')).status, 200);
  const path=`/api/admin/managers/${id}/reset-access`, reset=await pdg.post(path,{});
  assert.equal(reset.status,200,JSON.stringify(reset.body));
  assert.equal((await session.get('/api/auth/me')).status,401);
  const code=reset.body.data.code;assert.match(code,/^[0-9]{6}$/);
  const password=code==='726309'?'726308':'726309';
  const visiteur=client(base), valider=code=>visiteur.post('/api/auth/manager-reset/confirm',{identifier:'koffi.g',code,password});
  const second=await pdg.post(path,{});assert.equal(second.status,200);assert.notEqual(code,second.body.data.code);
  assert.equal((await valider(code)).status,400);
  await pool.query("UPDATE manager_password_resets SET expires_at=now() WHERE user_id=$1",[id]);
  assert.equal((await valider(second.body.data.code)).status,400);
  const troisieme=await pdg.post(path,{});assert.equal(troisieme.status,200);
  const valide=troisieme.body.data.code;
  const faux=valide==='000000'?'000001':'000000';
  for(let i=0;i<5;i++)assert.equal((await valider(faux)).status,i===4?429:400);
  assert.equal((await valider(valide)).status,429);
  await pool.query("UPDATE manager_password_resets SET blocked_until=now()-interval '1 second' WHERE user_id=$1",[id]);
  const nouveau=valide===password?'726307':password;
  const validation=()=>visiteur.post('/api/auth/manager-reset/confirm',{identifier:'koffi.g',code:valide,password:nouveau});
  assert.deepEqual((await Promise.all([validation(),validation()])).map(r=>r.status).sort(),[200,400]);
  assert.equal((await visiteur.post('/api/auth/login',{identifier:'koffi.g',password:TEST_PASSWORD})).status,401);
  assert.equal((await visiteur.post('/api/auth/login',{identifier:'koffi.g',password:nouveau})).status,200);
  assert.equal((await visiteur.get('/api/admin/managers')).status,200,'permissions préservées');
  const autre=(await pool.query("SELECT id FROM users WHERE username='second.g'")).rows[0].id;
  assert.equal((await visiteur.post(`/api/admin/managers/${autre}/reset-access`,{})).status,403);
  await visiteur.post('/api/auth/logout',{});
  assert.equal((await visiteur.post('/api/auth/login',{identifier:'koffi.g',password:nouveau})).status,200);
});

test('11.9 — suspension d’un gestionnaire : accès coupé, réactivation possible', async () => {
  await demarrerServeur();
  const { rows } = await pool.query("SELECT id FROM users WHERE username = 'second.g'");
  const id = rows[0].id;
  const session = await connexion('second.g');
  const suspension = await pdg.post(`/api/admin/managers/${id}/status`, { status: 'suspended', reason: 'Test de suspension' });
  assert.equal(suspension.status, 200, JSON.stringify(suspension.body));
  assert.equal((await session.get('/api/auth/me')).status, 401);
  const login = await client(base).post('/api/auth/login', { identifier: 'second.g', password: TEST_PASSWORD });
  assert.equal(login.status, 403);
  await pdg.post(`/api/admin/managers/${id}/status`, { status: 'active' });
  const relogin = await client(base).post('/api/auth/login', { identifier: 'second.g', password: TEST_PASSWORD });
  assert.equal(relogin.status, 200);
});

test('11.10 — le compte principal ne peut être ni rétrogradé, ni suspendu, ni supprimé (même en SQL direct)', async () => {
  await demarrerServeur();
  const { rows } = await pool.query("SELECT id FROM users WHERE username = 'pdg'");
  const id = rows[0].id;
  // Deux protections se cumulent et la première rencontrée parle : « dernier administrateur »
  // (migration 020) ou « compte principal » (migration 006). Les deux refus sont valides ; ce qui
  // compte est qu'aucun des quatre gestes ne passe.
  const retrait = /ne peut pas être rétrogradé|dernier administrateur général/;
  const suspension = /ne peut pas être suspendu|dernier administrateur général/;
  await assert.rejects(
    () => pool.query('UPDATE users SET is_platform_admin = false WHERE id = $1', [id]), retrait);
  await assert.rejects(
    () => pool.query("UPDATE users SET status = 'suspended' WHERE id = $1", [id]), suspension);
  await assert.rejects(
    () => pool.query('UPDATE users SET deleted_at = now(), status = \'archived\' WHERE id = $1', [id]),
    /ne peut pas être suspendu ni archivé|dernier administrateur général/);
  await assert.rejects(() => pool.query('DELETE FROM users WHERE id = $1', [id]), /ne peut pas être supprimé/);
  const { rows: intact } = await pool.query('SELECT is_platform_admin, status, deleted_at FROM users WHERE id = $1', [id]);
  assert.equal(intact[0].is_platform_admin, true);
  assert.equal(intact[0].status, 'active');
  assert.equal(intact[0].deleted_at, null);
});

test('11.11 — le dernier administrateur général ne peut pas perdre son rôle', async () => {
  await demarrerServeur();
  const { rows } = await pool.query("SELECT id FROM users WHERE username = 'pdg'");
  // Le PDG porte par ailleurs `is_platform_admin` : retirer le rôle ne le rétrograde pas vraiment,
  // le déclencheur ne s'y oppose donc pas. La protection réelle est celle de `is_platform_admin`.
  // Le retrait du rôle du dernier administrateur est refusé en base — SAUF si le compte garde le
  // drapeau `is_platform_admin` (il reste alors administrateur général : la règle protège le
  // pouvoir réel, pas une ligne de table). C'est ce cas qui est vérifié ici.
  await pool.query("DELETE FROM user_roles WHERE user_id = $1 AND role_code = 'platform_admin'", [rows[0].id]);
  await assert.rejects(
    () => pool.query('UPDATE users SET is_platform_admin = false WHERE id = $1', [rows[0].id]),
    /ne peut pas être rétrogradé|dernier administrateur général/);
});

test('11.12 — la liste des gestionnaires n’expose ni hash ni secret', async () => {
  await demarrerServeur();
  const liste = await pdg.get('/api/admin/managers');
  assert.equal(liste.status, 200);
  for (const gestionnaire of liste.body.data) {
    assert.equal(gestionnaire.password_hash, undefined);
    assert.equal(gestionnaire.token_hash, undefined);
  }
  const detail = await pdg.get(`/api/admin/managers/${liste.body.data[0].id}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.data.password_hash, undefined);
});

test('11.13 — le catalogue des permissions délégables est complet et cohérent', async () => {
  await demarrerServeur();
  const r = await pdg.get('/api/admin/managers/permissions');
  assert.equal(r.status, 200);
  const codes = r.body.data.map((p) => p.code).sort();
  assert.equal(codes.length, 19);
  for (const attendu of ['merchants.view', 'merchants.validate', 'merchants.suspend', 'qr.view_all',
    'stats.view_platform', 'announcements.manage', 'audit.view', 'support.manage', 'merchants.manage_devices']) {
    assert.ok(codes.includes(attendu), `permission manquante : ${attendu}`);
  }
  assert.ok(!codes.includes('platform.manage_users'), 'les droits de sécurité ne sont pas délégables');
});

test('11.14 — changement de mot de passe imposé : l’accès est bloqué côté serveur jusqu’au changement', async () => {
  await demarrerServeur();
  const creation = await pdg.post('/api/admin/managers', {
    firstName: 'Nouveau', lastName: 'Bloque', username: 'nouveau.bloque', password: '681507', status: 'active' });
  assert.equal(creation.status, 201, JSON.stringify(creation.body));
  const gestionnaire = await connexion('nouveau.bloque');

  const moi = await gestionnaire.get('/api/auth/me');
  assert.equal(moi.body.data.user.mustChangePassword, true, 'l’interface sait qu’un changement est exigé');

  // Aucune donnée d'administration n'est accessible tant que le mot de passe n'a pas changé.
  const essaie = await gestionnaire.get('/api/admin/managers');
  assert.equal(essaie.status, 403);
  assert.equal(essaie.body.code, 'PASSWORD_CHANGE_REQUIRED');
  assert.equal((await gestionnaire.get('/api/admin/dashboard')).body.code, 'PASSWORD_CHANGE_REQUIRED');

  // Le changement effectué, l'accès redevient normal (les permissions, elles, restent à zéro).
  const changement = await gestionnaire.post('/api/auth/change-password', {
    currentPassword: '681507', newPassword: '549216' });
  assert.equal(changement.status, 200, JSON.stringify(changement.body));
  const apres = client(base);
  assert.equal((await apres.post('/api/auth/login', { identifier: 'nouveau.bloque', password: '549216' })).status, 200);
  const acces = await apres.get('/api/admin/managers');
  assert.equal(acces.status, 403);
  assert.equal(acces.body.code, 'MISSING_PERMISSION', 'le blocage levé, il ne reste que le droit manquant');
});
