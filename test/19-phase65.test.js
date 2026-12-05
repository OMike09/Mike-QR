'use strict';

// ============================================================================================
// PHASE 6.5 — TESTS SERVEUR.
//
// Un test = une promesse vérifiée sur le COMPORTEMENT RÉEL du serveur et de la base. Rien n'est
// simulé : les comptes sont créés, les commandes passées, le stock lu en base après coup.
//
//   19.x comptes et sécurité du PDG          (§1)
//   20.x QR public : marchand seul           (§3)
//   21.x quotas de personnel                 (§4)
//   22.x stocks : déduction, annulation, ruptures, réapprovisionnement (§5)
//   23.x parcours de commande direct/préparé (§6)
//   24.x personnalisation des couleurs       (§2, côté serveur)
// ============================================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { freshDatabase, startServer, client, createUser, TEST_PASSWORD } = require('./helpers');

let pool; let serveur; let base;
let pdg; let gestionnaire;
let venueA; let venueB; let marchandA; let marchandB; let gerantA; let serveurA;
let produitBoisson; let produitPlat; let gerantIdA;

const jeton = () => `t-${Math.random().toString(36).slice(2)}${Date.now()}`;

async function connexion(identifiant, motDePasse = TEST_PASSWORD) {
  const c = client(base);
  const r = await c.post('/api/auth/login', { identifier: identifiant, password: motDePasse });
  assert.equal(r.status, 200, `connexion ${identifiant} : ${JSON.stringify(r.body)}`);
  return c;
}

test.before(async () => {
  pool = await freshDatabase();
  serveur = await startServer(pool);
  base = serveur.base;

  await createUser(pool, { username: 'pdg65', displayName: 'PDG MikeDigital', admin: true });
  const gestionnaireId = await createUser(pool, { username: 'gest65', displayName: 'Gestionnaire Test', roles: ['platform_manager'] });
  // Le gestionnaire ne reçoit RIEN par défaut : on lui accorde nommément les droits du test.
  for (const code of ['accounts.view', 'accounts.edit', 'qr.view_all', 'stock.view', 'staff.quotas']) {
    await pool.query('INSERT INTO user_permissions (user_id, permission_code, allowed) VALUES ($1,$2,true)', [gestionnaireId, code]);
  }

  const proprietaireA = await createUser(pool, { username: 'marchand.a65', displayName: 'Awa Marchand', roles: ['merchant'] });
  const { rows: va } = await pool.query(
    `INSERT INTO venues (name, slug, venue_type, owner_id, city, status, phone)
     VALUES ('Maquis Baobab 65', 'maquis-baobab-65', 'maquis', $1, 'Abidjan', 'active', '0709000011') RETURNING id`,
    [proprietaireA]);
  venueA = va[0].id;
  await pool.query(`INSERT INTO venue_members (venue_id, user_id, role_code) VALUES ($1,$2,'merchant')`, [venueA, proprietaireA]);

  gerantIdA = await createUser(pool, { username: 'gerant.a65', displayName: 'Gérant A', roles: ['venue_manager'] });
  await pool.query(`INSERT INTO venue_members (venue_id, user_id, role_code) VALUES ($1,$2,'venue_manager')`, [venueA, gerantIdA]);
  const serveurIdA = await createUser(pool, { username: 'serveur.a65', displayName: 'Serveur A', roles: ['waiter'] });
  await pool.query(`INSERT INTO venue_members (venue_id, user_id, role_code) VALUES ($1,$2,'waiter')`, [venueA, serveurIdA]);

  const proprietaireB = await createUser(pool, { username: 'marchand.b65', displayName: 'Bakary Marchand', roles: ['merchant'] });
  const { rows: vb } = await pool.query(
    `INSERT INTO venues (name, slug, venue_type, owner_id, city, status, phone)
     VALUES ('Resto Palmier 65', 'resto-palmier-65', 'restaurant', $1, 'Abidjan', 'active', '0709000012') RETURNING id`,
    [proprietaireB]);
  venueB = vb[0].id;
  await pool.query(`INSERT INTO venue_members (venue_id, user_id, role_code) VALUES ($1,$2,'merchant')`, [venueB, proprietaireB]);

  pdg = await connexion('pdg65');
  gestionnaire = await connexion('gest65');
  marchandA = await connexion('marchand.a65');
  marchandB = await connexion('marchand.b65');
  gerantA = await connexion('gerant.a65');
  serveurA = await connexion('serveur.a65');

  // Produits : une boisson (service direct, stock suivi) et un plat (préparation).
  const boisson = await marchandA.post(`/api/venues/${venueA}/products`, {
    name: 'Bière locale', price: 1000, serviceMode: 'direct', trackStock: true, stockQuantity: 10 });
  assert.equal(boisson.status, 201, 'DIAG ' + JSON.stringify(boisson.body));
  produitBoisson = boisson.body.data;
  const plat = await marchandA.post(`/api/venues/${venueA}/products`, { name: 'Poulet braisé', price: 5000 });
  assert.equal(plat.status, 201, JSON.stringify(plat.body));
  produitPlat = plat.body.data;
});

test.after(async () => { await serveur.close(); await pool.end(); });

// =================================================================== 19. comptes
test('19.1 — le PDG voit tous les comptes, tous rôles confondus', async () => {
  const r = await pdg.get('/api/admin/accounts');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const comptes = r.body.data.comptes;
  assert.ok(comptes.length >= 6, `tous les comptes sont listés (${comptes.length})`);
  const roles = new Set(comptes.flatMap((c) => c.roles));
  for (const attendu of ['merchant', 'venue_manager', 'waiter', 'platform_manager']) {
    assert.ok(roles.has(attendu), `le rôle ${attendu} figure dans la liste`);
  }
  // Aucune fuite : ni hash, ni jeton.
  const texte = JSON.stringify(comptes);
  assert.ok(!/password_hash|\$2[aby]\$/.test(texte), 'aucun hash de mot de passe exposé');
});

test('19.2 — recherche et filtres par rôle et par statut', async () => {
  const parNom = await pdg.get('/api/admin/accounts?recherche=Awa');
  assert.equal(parNom.status, 200);
  assert.ok(parNom.body.data.comptes.length >= 1);
  assert.ok(parNom.body.data.comptes.every((c) => /Awa/i.test(c.display_name)));
  const parRole = await pdg.get('/api/admin/accounts?role=venue_manager');
  assert.ok(parRole.body.data.comptes.length >= 1);
  assert.ok(parRole.body.data.comptes.every((c) => c.roles.includes('venue_manager')));
});

test('19.3 — modifier les informations d’un compte : enregistré en base et journalisé', async () => {
  const r = await pdg.patch(`/api/admin/accounts/${gerantIdA}`, {
    displayName: 'Gérant A (modifié)', email: 'gerant.a65@mikedigital.test', phone: '0709000099' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.data.display_name, 'Gérant A (modifié)');
  const { rows } = await pool.query('SELECT display_name, email, phone, last_admin_change_at FROM users WHERE id = $1', [gerantIdA]);
  assert.equal(rows[0].display_name, 'Gérant A (modifié)');
  assert.equal(rows[0].phone, '0709000099');
  assert.ok(rows[0].last_admin_change_at, 'la date de dernière intervention administrative est posée');
  const histo = await pdg.get(`/api/admin/accounts/${gerantIdA}/historique`);
  assert.equal(histo.status, 200);
  assert.ok(histo.body.data.some((l) => l.action === 'account.updated'), 'l’intervention figure dans l’historique');
});

test('19.4 — le changement d’identifiant est réservé au PDG, et son unicité est vérifiée', async () => {
  const refus = await gestionnaire.patch(`/api/admin/accounts/${gerantIdA}`, { username: 'gerant.renomme65' });
  assert.equal(refus.status, 403, JSON.stringify(refus.body));
  assert.equal(refus.body.code, 'USERNAME_OWNER_ONLY');

  const ok = await pdg.patch(`/api/admin/accounts/${gerantIdA}`, { username: 'gerant.renomme65' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.data.username, 'gerant.renomme65');
  // Rejouer le nouvel identifiant permet de se connecter ; l'ancien ne vaut plus rien.
  const nouvelle = await connexion('gerant.renomme65');
  assert.ok(nouvelle.cookie, 'la connexion avec le nouvel identifiant fonctionne');

  const pris = await pdg.patch(`/api/admin/accounts/${gerantIdA}`, { username: 'marchand.a65' });
  assert.equal(pris.status, 409);
  assert.equal(pris.body.code, 'USERNAME_TAKEN');
});

test('19.5 — réinitialisation : mot de passe provisoire remis une fois, jamais stocké en clair, changement imposé', async () => {
  const r = await pdg.post(`/api/admin/accounts/${gerantIdA}/reinitialiser`, { motif: 'Téléphone perdu' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const provisoire = r.body.data.motDePasseProvisoire;
  assert.ok(provisoire && provisoire.length >= 12, 'un mot de passe provisoire est renvoyé');
  assert.equal(r.body.data.changementImpose, true);

  const { rows } = await pool.query(
    'SELECT password_hash, must_change_password FROM users WHERE id = $1', [gerantIdA]);
  assert.ok(rows[0].password_hash.startsWith('$2'), 'seul un hash bcrypt est en base');
  assert.ok(!rows[0].password_hash.includes(provisoire), 'le mot de passe en clair n’est pas stocké');
  assert.equal(rows[0].must_change_password, true, 'le changement est imposé');

  // La session ouverte AVANT la réinitialisation est fermée.
  const ancienne = await gerantA.get('/api/venues/' + venueA + '/products');
  assert.equal(ancienne.status, 401, 'les sessions ouvertes sont révoquées');

  // Le provisoire permet de se connecter, mais l'accès reste verrouillé jusqu'au changement.
  const provisoireSession = await connexion('gerant.renomme65', provisoire);
  // Le blocage porte sur les actes de GESTION (comptes, réglages, équipe) : ces routes sont
  // fermées tant que le mot de passe n'a pas été choisi.
  const bloque = await provisoireSession.get('/api/admin/accounts');
  assert.equal(bloque.status, 403, `changement obligatoire avant usage (${bloque.status})`);
  assert.equal(bloque.body.code, 'PASSWORD_CHANGE_REQUIRED');
  const bloqueEquipe = await provisoireSession.get(`/api/venues/${venueA}/staff`);
  assert.equal(bloqueEquipe.status, 403, JSON.stringify(bloqueEquipe.body));

  const trace = await pool.query('SELECT count(*)::int AS n FROM password_resets WHERE user_id = $1', [gerantIdA]);
  assert.equal(trace.rows[0].n, 1, 'la réinitialisation est tracée');
  // Remise à l'état utilisable pour les contrôles suivants : on repose un mot de passe connu,
  // comme le ferait l'intéressé depuis « mot de passe oublié ».
  const { hashPassword } = require('../src/modules/security/passwords');
  await pool.query('UPDATE users SET password_hash = $2, must_change_password = false WHERE id = $1',
    [gerantIdA, await hashPassword(TEST_PASSWORD)]);
});

test('19.6 — suspension : immédiate, motivée, et le compte ne peut plus se connecter', async () => {
  const r = await pdg.post(`/api/admin/accounts/${gerantIdA}/statut`, { statut: 'suspended', motif: 'Absence prolongée' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.data.status, 'suspended');
  const { rows } = await pool.query('SELECT status, status_reason FROM users WHERE id = $1', [gerantIdA]);
  assert.equal(rows[0].status, 'suspended');
  assert.match(rows[0].status_reason, /Absence/);

  const tentative = await client(base).post('/api/auth/login', { identifier: 'gerant.renomme65', password: TEST_PASSWORD });
  assert.notEqual(tentative.status, 200, 'un compte suspendu ne se connecte pas');

  const retour = await pdg.post(`/api/admin/accounts/${gerantIdA}/statut`, { statut: 'active', motif: 'Retour' });
  assert.equal(retour.body.data.status, 'active', 'la réactivation fonctionne');
});

test('19.7 — le compte principal du PDG est protégé', async () => {
  const comptes = await pdg.get('/api/admin/accounts');
  const principal = comptes.body.data.comptes.find((c) => c.is_platform_admin);
  assert.ok(principal, 'le compte principal est visible');
  assert.equal(principal.protege, true, 'il est signalé protégé');

  for (const [chemin, corps] of [
    [`/api/admin/accounts/${principal.id}/statut`, { statut: 'suspended' }],
    [`/api/admin/accounts/${principal.id}/reinitialiser`, {}],
  ]) {
    const r = await pdg.post(chemin, corps);
    assert.equal(r.status, 403, `${chemin} doit être refusé`);
    assert.equal(r.body.code, 'PRIMARY_ACCOUNT_PROTECTED');
  }
});

test('19.8 — un gestionnaire sans la permission ne peut pas agir, et ne voit pas les comptes', async () => {
  const sansDroit = await pool.query(
    `INSERT INTO users (username, display_name, password_hash, status) VALUES
      ('gest.sansdroit','Gestionnaire sans droit','$2b$12$abcdefghijklmnopqrstuv', 'active') RETURNING id`);
  const id = sansDroit.rows[0].id;
  await pool.query(`INSERT INTO user_roles (user_id, role_code) VALUES ($1,'platform_manager')`, [id]);
  const { hashPassword } = require('../src/modules/security/passwords');
  await pool.query('UPDATE users SET password_hash = $2 WHERE id = $1', [id, await hashPassword(TEST_PASSWORD)]);

  const session = await connexion('gest.sansdroit');
  const liste = await session.get('/api/admin/accounts');
  assert.equal(liste.status, 403, 'sans accounts.view, la liste est fermée');
  const action = await session.post(`/api/admin/accounts/${gerantIdA}/statut`, { statut: 'suspended' });
  assert.equal(action.status, 403);
});

test('19.9 — fermer les sessions sans suspendre le compte', async () => {
  const { hashPassword } = require('../src/modules/security/passwords');
  await pool.query('UPDATE users SET password_hash = $2, must_change_password = false WHERE id = $1',
    [gerantIdA, await hashPassword(TEST_PASSWORD)]);
  gerantA = await connexion('gerant.renomme65');
  const avant = await gerantA.get(`/api/venues/${venueA}/products`);
  assert.equal(avant.status, 200, 'la session est valide avant');
  const r = await pdg.post(`/api/admin/accounts/${gerantIdA}/sessions/revoquer`, { motif: 'Téléphone égaré' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(r.body.data.sessionsFermees >= 1);
  const apres = await gerantA.get(`/api/venues/${venueA}/products`);
  assert.equal(apres.status, 401, 'la session est fermée');
  const statut = await pool.query('SELECT status FROM users WHERE id = $1', [gerantIdA]);
  assert.equal(statut.rows[0].status, 'active', 'le compte reste actif');
  // reconnexion pour la suite
  await pool.query("UPDATE users SET must_change_password = false WHERE id = $1", [gerantIdA]);
  gerantA = await connexion('gerant.renomme65');
});

// =================================================================== 20. QR public
test('20.1 — le marchand génère son QR public ; le code ne contient aucune donnée privée', async () => {
  const etat = await marchandA.get(`/api/venues/${venueA}/qr-public`);
  assert.equal(etat.status, 200, JSON.stringify(etat.body));
  assert.equal(etat.body.data.actif, null, 'aucun QR public au départ');

  const r = await marchandA.post(`/api/venues/${venueA}/qr-public`, {});
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const { publicCode, url } = r.body.data;
  assert.match(publicCode, /^[a-z2-9]{10}$/, 'code opaque de 10 caractères');
  assert.ok(url.endsWith(`/q/${publicCode}`));
  assert.ok(!url.includes(venueA), 'l’URL ne contient aucun identifiant technique');

  // Le QR est réellement utilisable : la page publique répond.
  const page = await client(base).get(`/q/${publicCode}`);
  assert.equal(page.status, 200, 'DIAGQ ' + page.status + ' ' + String(page.body).slice(0, 120));
  const scan = await client(base).get(`/api/public/qr/${publicCode}`);
  assert.equal(scan.status, 200, JSON.stringify(scan.body));
  assert.equal(scan.body.data.venue.name, 'Maquis Baobab 65');
});

test('20.2 — le gérant salarié et l’administration ne peuvent pas générer le QR public', async () => {
  const { hashPassword } = require('../src/modules/security/passwords');
  await pool.query('UPDATE users SET password_hash = $2, must_change_password = false WHERE id = $1',
    [gerantIdA, await hashPassword(TEST_PASSWORD)]);
  gerantA = await connexion('gerant.renomme65');
  const parGerant = await gerantA.post(`/api/venues/${venueA}/qr-public`, {});
  assert.equal(parGerant.status, 403, 'un gérant salarié n’a pas ce pouvoir');
  assert.equal(parGerant.body.code, 'MERCHANT_QR_OWNER_ONLY');

  // Routes d'administration : la génération n'y existe plus (404, pas 201).
  const parPdg = await pdg.post(`/api/admin/qr-publics`, { venueId: venueA });
  assert.equal(parPdg.status, 404, 'aucune route de génération réservée à l’administration');
});

test('20.3 — un second QR actif est refusé ; révoquer puis régénérer, sans rien supprimer', async () => {
  const encore = await marchandA.post(`/api/venues/${venueA}/qr-public`, {});
  assert.equal(encore.status, 409);
  assert.equal(encore.body.code, 'PUBLIC_QR_EXISTS');

  const premier = (await marchandA.get(`/api/venues/${venueA}/qr-public`)).body.data.actif;
  const revoque = await marchandA.post(`/api/venues/${venueA}/qr-public/revoquer`, { motif: 'Réimpression' });
  assert.equal(revoque.status, 200, JSON.stringify(revoque.body));

  const { rows } = await pool.query('SELECT is_active, revoked_at, deleted_at FROM qr_codes WHERE id = $1', [premier.id]);
  assert.equal(rows[0].is_active, false);
  assert.ok(rows[0].revoked_at, 'la date de révocation est posée');
  assert.equal(rows[0].deleted_at, null, 'la ligne est conservée : historique préservé');

  // Le code révoqué ne sert plus à commander.
  const scan = await client(base).get(`/api/public/qr/${premier.publicCode}`);
  assert.notEqual(scan.status, 200, 'un QR révoqué ne donne plus accès au menu');

  const nouveau = await marchandA.post(`/api/venues/${venueA}/qr-public`, {});
  assert.equal(nouveau.status, 201, 'la régénération est possible après révocation');
  assert.notEqual(nouveau.body.data.publicCode, premier.publicCode);
});

test('20.4 — l’administration consulte et peut révoquer, mais ne génère pas', async () => {
  const liste = await pdg.get('/api/admin/qr-publics');
  assert.equal(liste.status, 200, JSON.stringify(liste.body));
  const ligne = liste.body.data.find((q) => q.venue_id === venueA);
  assert.ok(ligne, 'le QR du marchand est visible par le PDG');
  assert.ok(ligne.url.includes(ligne.public_code));

  // Un gestionnaire muni de `accounts.view` consulte : le contrôle n'est pas réservé au PDG.
  const parGestionnaire = await gestionnaire.get('/api/admin/qr-publics');
  assert.equal(parGestionnaire.status, 200, JSON.stringify(parGestionnaire.body));

  const revocation = await pdg.post(`/api/admin/qr-publics/${ligne.id}/revoquer`, { motif: 'Contrôle' });
  assert.equal(revocation.status, 200, JSON.stringify(revocation.body));
  const apres = await pool.query('SELECT is_active FROM qr_codes WHERE id = $1', [ligne.id]);
  assert.equal(apres.rows[0].is_active, false);
});

// RÈGLE ACTUELLE (décision A) : ce n'est plus l'absence de QR d'activation qui ferme l'accès,
// c'est l'absence de validation par l'administration. Le test porte donc sur un compte en attente.
test('20.5 — un marchand non validé ne génère aucun QR public', async () => {
  const nonActive = await createUser(pool, { username: 'marchand.nonactive65', displayName: 'Marchand Non Validé', roles: ['merchant'], status: 'active' });
  await pool.query("UPDATE users SET status = 'pending' WHERE id = $1", [nonActive]);
  const { rows } = await pool.query(
    `INSERT INTO venues (name, slug, venue_type, owner_id, city, status, phone)
     VALUES ('Établissement non activé', 'etab-non-active-65', 'maquis', $1, 'Abidjan', 'active', '0709000013') RETURNING id`,
    [nonActive]);
  await pool.query(`INSERT INTO venue_members (venue_id, user_id, role_code) VALUES ($1,$2,'merchant')`, [rows[0].id, nonActive]);
  // Un compte en attente ne franchit même pas la connexion : le refus est plus net qu'un 404.
  const refus = await client(base).post('/api/auth/login',
    { identifier: 'marchand.nonactive65', password: TEST_PASSWORD });
  assert.equal(refus.status, 403, JSON.stringify(refus.body));
  assert.equal(refus.body.code, 'ACCOUNT_PENDING');
  // Et aucun QR public n'existe pour cet établissement : le geste n'a jamais pu aboutir.
  const { rows: qr } = await pool.query(
    "SELECT count(*)::int AS n FROM qr_codes WHERE venue_id = $1 AND kind = 'venue'", [rows[0].id]);
  assert.equal(qr[0].n, 0, 'aucun QR public n’a été créé');
});

// =================================================================== 21. quotas
test('21.1 — quota de gérants : 1 sur 1, blocage clair côté serveur', async () => {
  const etat = await pdg.get(`/api/admin/venues/${venueA}/quotas`);
  assert.equal(etat.status, 200, JSON.stringify(etat.body));
  assert.equal(etat.body.data.managers.utilises, 1);

  const fixe = await pdg.put(`/api/admin/venues/${venueA}/quotas`, { maxManagers: 1, maxServers: 3 });
  assert.equal(fixe.status, 200, JSON.stringify(fixe.body));
  assert.equal(fixe.body.data.managers.maximum, 1);
  assert.equal(fixe.body.data.managers.restants, 0);

  // Marchand : création d'un second gérant → refus, avec le message attendu.
  const r = await marchandA.post(`/api/venues/${venueA}/staff`, {
    displayName: 'Deuxième Gérant', phone: '0709000021', username: 'gerant.deux65',
    role: 'venue_manager', password: 'MotDePasse-Test-2026!' });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.code, 'STAFF_QUOTA_REACHED');
  assert.match(r.body.error, /1 Gérants sur 1 autorisés|1 Gérant sur 1/);
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM venue_members WHERE venue_id = $1 AND role_code = 'venue_manager'", [venueA]);
  assert.equal(rows[0].n, 1, 'aucun compte n’a été créé malgré la tentative');

  // Relever la limite permet la création.
  const releve = await pdg.put(`/api/admin/venues/${venueA}/quotas`, { maxManagers: 2 });
  assert.equal(releve.body.data.managers.restants, 1);
  const ok = await marchandA.post(`/api/venues/${venueA}/staff`, {
    displayName: 'Deuxième Gérant', phone: '0709000021', username: 'gerant.deux65',
    role: 'venue_manager', password: 'MotDePasse-Test-2026!' });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
});

test('21.2 — quota de serveurs distinct du quota de gérants', async () => {
  const r = await marchandA.post(`/api/venues/${venueA}/staff`, {
    displayName: 'Serveur Deux', phone: '0709000022', username: 'serveur.deux65',
    role: 'waiter', password: 'MotDePasse-Test-2026!' });
  assert.equal(r.status, 201, 'le quota de serveurs (3) n’est pas atteint');
  const etat = await pdg.get(`/api/admin/venues/${venueA}/quotas`);
  assert.equal(etat.body.data.servers.utilises, 2);
  assert.equal(etat.body.data.managers.utilises, 2);
});

test('21.3 — un gestionnaire sans staff.quotas ne fixe pas les quotas', async () => {
  const gestSans = await pool.query(
    `INSERT INTO users (username, display_name, password_hash, status) VALUES
      ('gest.quotas65','Gestionnaire quotas','$2b$12$abcdefghijklmnopqrstuv','active') RETURNING id`);
  await pool.query(`INSERT INTO user_roles (user_id, role_code) VALUES ($1,'platform_manager')`, [gestSans.rows[0].id]);
  const { hashPassword } = require('../src/modules/security/passwords');
  await pool.query('UPDATE users SET password_hash = $2 WHERE id = $1', [gestSans.rows[0].id, await hashPassword(TEST_PASSWORD)]);
  const session = await connexion('gest.quotas65');
  const r = await session.put(`/api/admin/venues/${venueA}/quotas`, { maxManagers: 9 });
  assert.equal(r.status, 403);
});

test('21.4 — aucune limite (null) reste possible et n’invente pas de plafond', async () => {
  const r = await pdg.put(`/api/admin/venues/${venueB}/quotas`, { maxManagers: null, maxServers: null });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.data.managers.maximum, null);
  assert.match(r.body.data.managers.texte, /aucune limite/);
  assert.equal(r.body.data.managers.restants, null);
});

// =================================================================== 22. stocks
async function commander(code, articles, extra = {}) {
  return client(base).post(`/api/public/qr/${code}/orders`, { customerPhone: '+225 07 00 00 00 00',
    items: articles.map((a) => ({ productId: a.id, quantity: a.qte || 1 })), idempotencyKey: jeton(), ...extra });
}

test('22.1 — la vente décrémente le stock, le mouvement est enregistré', async () => {
  const avant = (await pool.query('SELECT stock_quantity FROM products WHERE id = $1', [produitBoisson.id])).rows[0].stock_quantity;
  const t = await marchandA.post(`/api/venues/${venueA}/tables`, { number: 1, label: 'Table 1', seats: 4 });
  const code = (await marchandA.post(`/api/venues/${venueA}/tables/${t.body.data.id}/qr-code`, {})).body.data.public_code;
  const cmd = await commander(code, [{ id: produitBoisson.id, qte: 3 }]);
  assert.equal(cmd.status, 201, JSON.stringify(cmd.body));

  const apres = (await pool.query('SELECT stock_quantity FROM products WHERE id = $1', [produitBoisson.id])).rows[0].stock_quantity;
  assert.equal(apres, avant - 3, 'le stock a baissé de la quantité vendue');
  const { rows } = await pool.query(
    "SELECT delta, reason FROM stock_movements WHERE order_id = (SELECT id FROM orders WHERE reference = $1)",
    [cmd.body.data.reference]);
  assert.deepEqual(rows.map((r) => [Number(r.delta), r.reason]), [[-3, 'order']]);
});

test('22.2 — impossible de commander au-delà du stock ; rupture = non commandable', async () => {
  await marchandA.post(`/api/venues/${venueA}/stocks/${produitBoisson.id}`, { delta: -100, motif: 'Inventaire' })
    .catch(() => null);
  const actuel = (await pool.query('SELECT stock_quantity FROM products WHERE id = $1', [produitBoisson.id])).rows[0].stock_quantity;
  // On met le stock à 1 par un ajustement négatif légitime, puis on tente d'en commander 5.
  const ajust = await marchandA.post(`/api/venues/${venueA}/stocks/${produitBoisson.id}`,
    { delta: -(Number(actuel) - 1), motif: 'Mise à 1 pour test' });
  assert.equal(ajust.status, 201, JSON.stringify(ajust.body));
  const t = await marchandA.post(`/api/venues/${venueA}/tables`, { number: 2, label: 'Table 2', seats: 2 });
  const code = (await marchandA.post(`/api/venues/${venueA}/tables/${t.body.data.id}/qr-code`, {})).body.data.public_code;

  const trop = await commander(code, [{ id: produitBoisson.id, qte: 5 }]);
  assert.equal(trop.status, 409, JSON.stringify(trop.body));
  assert.equal(trop.body.code, 'INSUFFICIENT_STOCK');
  const stock = (await pool.query('SELECT stock_quantity FROM products WHERE id = $1', [produitBoisson.id])).rows[0].stock_quantity;
  assert.equal(Number(stock), 1, 'le stock n’a pas bougé après le refus');

  // Le menu client signale la rupture, sans exposer le chiffre si le marchand a choisi « disponible ».
  const menu = await client(base).get(`/api/public/qr/${code}`);
  const p = menu.body.data.categories.flatMap((c) => c.products).find((x) => x.id === produitBoisson.id);
  assert.equal(p.soldOut, false, 'il reste 1 unité : pas encore en rupture');
  const derniere = await commander(code, [{ id: produitBoisson.id, qte: 1 }]);
  assert.equal(derniere.status, 201, 'la dernière unité est vendue');
  const apresMenu = await client(base).get(`/api/public/qr/${code}`);
  const p2 = apresMenu.body.data.categories.flatMap((c) => c.products).find((x) => x.id === produitBoisson.id);
  assert.equal(p2.soldOut, true, 'la rupture est signalée');
  assert.equal(p2.available, false, 'le produit n’est plus commandable');
  const rupture = await commander(code, [{ id: produitBoisson.id, qte: 1 }]);
  assert.equal(rupture.status, 409, 'on ne commande pas une rupture');
});

test('22.3 — affichage du stock au choix du marchand : exact ou disponible', async () => {
  await marchandA.post(`/api/venues/${venueA}/stocks/${produitBoisson.id}`, { delta: 20, motif: 'Réappro' });
  const t = await marchandA.post(`/api/venues/${venueA}/tables`, { number: 3, label: 'Table 3', seats: 2 });
  const code = (await marchandA.post(`/api/venues/${venueA}/tables/${t.body.data.id}/qr-code`, {})).body.data.public_code;
  const lire = async () => (await client(base).get(`/api/public/qr/${code}`))
    .body.data.categories.flatMap((c) => c.products).find((x) => x.id === produitBoisson.id);

  await pool.query("UPDATE venues SET stock_display = 'disponible' WHERE id = $1", [venueA]);
  const dispo = await lire();
  assert.equal(dispo.stock.mode, 'disponible');
  assert.equal(dispo.stock.disponible, true);
  assert.equal(dispo.stock.restant, undefined, 'la quantité exacte n’est pas exposée dans ce mode');

  await pool.query("UPDATE venues SET stock_display = 'exact' WHERE id = $1", [venueA]);
  const exact = await lire();
  assert.equal(exact.stock.mode, 'exact');
  assert.ok(exact.stock.restant > 0, 'la quantité exacte est affichée quand le marchand le choisit');
});

test('22.4 — annulation : le stock revient, une seule fois ; le motif est obligatoire', async () => {
  const avant = Number((await pool.query('SELECT stock_quantity FROM products WHERE id = $1', [produitBoisson.id])).rows[0].stock_quantity);
  const t = await marchandA.post(`/api/venues/${venueA}/tables`, { number: 4, label: 'Table 4', seats: 2 });
  const code = (await marchandA.post(`/api/venues/${venueA}/tables/${t.body.data.id}/qr-code`, {})).body.data.public_code;
  const cmd = await commander(code, [{ id: produitBoisson.id, qte: 4 }]);
  assert.equal(cmd.status, 201);
  const apresVente = Number((await pool.query('SELECT stock_quantity FROM products WHERE id = $1', [produitBoisson.id])).rows[0].stock_quantity);
  assert.equal(apresVente, avant - 4);

  const sansMotif = await marchandA.post(`/api/venues/${venueA}/orders/${cmd.body.data.reference}/annuler`, {});
  assert.equal(sansMotif.status, 400, 'un motif est exigé');

  const annule = await marchandA.post(`/api/venues/${venueA}/orders/${cmd.body.data.reference}/annuler`,
    { reason: 'Erreur de saisie du client' });
  assert.equal(annule.status, 200, JSON.stringify(annule.body));
  const rendu = Number((await pool.query('SELECT stock_quantity FROM products WHERE id = $1', [produitBoisson.id])).rows[0].stock_quantity);
  assert.equal(rendu, avant, 'le stock est intégralement restitué');

  // Rejouer l'annulation ne restitue pas une seconde fois.
  const rejoue = await marchandA.post(`/api/venues/${venueA}/orders/${cmd.body.data.reference}/annuler`,
    { reason: 'Erreur de saisie du client' });
  assert.notEqual(rejoue.status, 200, 'une commande annulée ne s’annule pas deux fois');
  const toujours = Number((await pool.query('SELECT stock_quantity FROM products WHERE id = $1', [produitBoisson.id])).rows[0].stock_quantity);
  assert.equal(toujours, avant, 'aucune double restitution');
});

test('22.5 — refus : pas de déduction définitive non plus', async () => {
  const avant = Number((await pool.query('SELECT stock_quantity FROM products WHERE id = $1', [produitBoisson.id])).rows[0].stock_quantity);
  const t = await marchandA.post(`/api/venues/${venueA}/tables`, { number: 5, label: 'Table 5', seats: 2 });
  const code = (await marchandA.post(`/api/venues/${venueA}/tables/${t.body.data.id}/qr-code`, {})).body.data.public_code;
  const cmd = await commander(code, [{ id: produitBoisson.id, qte: 2 }]);
  const refus = await marchandA.post(`/api/venues/${venueA}/orders/${cmd.body.data.reference}/refuser`,
    { reason: 'Produit finalement indisponible' });
  assert.equal(refus.status, 200, JSON.stringify(refus.body));
  const apres = Number((await pool.query('SELECT stock_quantity FROM products WHERE id = $1', [produitBoisson.id])).rows[0].stock_quantity);
  assert.equal(apres, avant, 'le stock est restitué après refus');
});

test('22.6 — le tableau de stock est vrai : vendus, restant, ruptures, historique', async () => {
  const r = await marchandA.get(`/api/venues/${venueA}/stocks`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const ligne = r.body.data.produits.find((p) => p.id === produitBoisson.id);
  assert.ok(ligne, 'le produit figure au tableau');
  assert.ok(Number(ligne.vendus) >= 6, `ventes cumulées comptées (${ligne.vendus})`);
  assert.ok(r.body.data.resume.suivis >= 1);

  const histo = await marchandA.get(`/api/venues/${venueA}/stocks/${produitBoisson.id}`);
  assert.equal(histo.status, 200);
  const raisons = new Set(histo.body.data.mouvements.map((m) => m.reason));
  assert.ok(raisons.has('order'), 'les ventes figurent dans l’historique');
  assert.ok(raisons.has('restock'), 'les réapprovisionnements figurent dans l’historique');
  assert.ok(raisons.has('cancel'), 'les annulations figurent dans l’historique');
});

test('22.7 — une sortie de stock non motivée est refusée ; le stock ne devient jamais négatif', async () => {
  const sansMotif = await marchandA.post(`/api/venues/${venueA}/stocks/${produitBoisson.id}`, { delta: -2 });
  assert.equal(sansMotif.status, 400);
  assert.equal(sansMotif.body.code, 'REASON_REQUIRED');
  const trop = await marchandA.post(`/api/venues/${venueA}/stocks/${produitBoisson.id}`, { delta: -99999, motif: 'Test' });
  assert.equal(trop.status, 409);
  assert.equal(trop.body.code, 'NEGATIVE_STOCK');
});

test('22.8 — un stock à zéro alors que la commande est en cours : la seconde commande simultanée échoue', async () => {
  const produit = await marchandA.post(`/api/venues/${venueA}/products`,
    { name: 'Jus de bissap', price: 500, serviceMode: 'direct', trackStock: true, stockQuantity: 1 });
  const id = produit.body.data.id;
  const t = await marchandA.post(`/api/venues/${venueA}/tables`, { number: 6, label: 'Table 6', seats: 2 });
  const code = (await marchandA.post(`/api/venues/${venueA}/tables/${t.body.data.id}/qr-code`, {})).body.data.public_code;
  // Deux commandes lancées en parallèle pour la même unité.
  const [a, b] = await Promise.all([commander(code, [{ id, qte: 1 }]), commander(code, [{ id, qte: 1 }])]);
  const statuts = [a.status, b.status].sort();
  assert.deepEqual(statuts, [201, 409], `une seule vente passe (${statuts})`);
  const stock = Number((await pool.query('SELECT stock_quantity FROM products WHERE id = $1', [id])).rows[0].stock_quantity);
  assert.equal(stock, 0, 'le stock ne devient pas négatif');
});

// =================================================================== 23. parcours
/**
 * Crée une table et son QR, puis renvoie le code public.
 *
 * Le numéro est pris dans une plage haute, balayée dans l'ordre, et non tiré au hasard : deux
 * appels rapprochés pouvaient tomber sur le même numéro (80 valeurs possibles), le serveur
 * refusait alors la création — à juste titre — et le test recevait `undefined` au lieu d'une
 * table. Constaté en recette : 1 échec sur 4 exécutions. Un test doit échouer pour un défaut du
 * code, jamais pour un tirage malheureux.
 */
let numeroTableSuivant = 100;
async function nouvelOuvrage() {
  for (let essai = 0; essai < 50; essai += 1) {
    const numero = numeroTableSuivant; numeroTableSuivant += 1;
    const t = await marchandA.post(`/api/venues/${venueA}/tables`, { number: numero, label: `Table ${numero}`, seats: 4 });
    if (t.status === 201 || t.status === 200) {
      const qr = await marchandA.post(`/api/venues/${venueA}/tables/${t.body.data.id}/qr-code`, {});
      // Le serveur répond 201 (création) ; accepter aussi 200 garde le test indifférent à ce
      // détail de contrat, qui n'est pas ce qu'il vérifie.
      assert.ok([200, 201].includes(qr.status), `QR de table non créé : ${JSON.stringify(qr.body)}`);
      return qr.body.data.public_code;
    }
    assert.equal(t.body?.code, 'TABLE_NUMBER_TAKEN', `création de table refusée : ${JSON.stringify(t.body)}`);
  }
  throw new Error('Aucun numéro de table libre : la plage de test est épuisée.');
}

test('23.1 — service direct : Nouvelle → OK, servi → payée et terminée', async () => {
  const code = await nouvelOuvrage();
  const cmd = await commander(code, [{ id: produitBoisson.id, qte: 1 }]);
  assert.equal(cmd.status, 201, JSON.stringify(cmd.body));
  const ref = cmd.body.data.reference;
  const { rows } = await pool.query('SELECT service_mode FROM orders WHERE reference = $1', [ref]);
  assert.equal(rows[0].service_mode, 'direct', 'le parcours direct est figé sur la commande');

  // « OK, servi » : un seul geste mène de Nouvelle à Service confirmé.
  const servi = await marchandA.post(`/api/venues/${venueA}/orders/${ref}/accepter`, {});
  assert.equal(servi.status, 200, JSON.stringify(servi.body));
  const enBase = (await pool.query('SELECT status, payment_status FROM orders WHERE reference = $1', [ref])).rows[0];
  assert.equal(enBase.status, 'confirmed');
  assert.equal(enBase.payment_status, 'unpaid', 'servir ne veut pas dire payer');

  // Clôturer sans paiement est refusé.
  const premature = await marchandA.post(`/api/venues/${venueA}/orders/${ref}/terminee`, {});
  assert.equal(premature.status, 409, JSON.stringify(premature.body));
  assert.equal(premature.body.code, 'PAYMENT_REQUIRED');

  // Encaissement réel, puis clôture : les deux faits sont constatés.
  const paiement = await marchandA.post(`/api/venues/${venueA}/orders/${ref}/payments`, { amount: 1000, method: 'cash' });
  assert.equal(paiement.status, 201, JSON.stringify(paiement.body));
  const paiementId = paiement.body.data.payment.id;
  const confirme = await marchandA.post(`/api/venues/${venueA}/payments/${paiementId}/confirm`, {});
  assert.equal(confirme.status, 200, JSON.stringify(confirme.body));
  const etatPaiement = (await pool.query('SELECT payment_status FROM orders WHERE reference = $1', [ref])).rows[0];
  assert.equal(etatPaiement.payment_status, 'paid');
  const fin = await marchandA.post(`/api/venues/${venueA}/orders/${ref}/terminee`, {});
  assert.equal(fin.status, 200, JSON.stringify(fin.body));
  const final = (await pool.query('SELECT status, payment_status FROM orders WHERE reference = $1', [ref])).rows[0];
  assert.equal(final.status, 'completed');
  assert.equal(final.payment_status, 'paid');
});

test('23.2 — préparation : Nouvelle → En préparation → Prête → Servie → Terminée', async () => {
  const code = await nouvelOuvrage();
  const cmd = await commander(code, [{ id: produitPlat.id, qte: 1 }]);
  const ref = cmd.body.data.reference;
  const { rows } = await pool.query('SELECT service_mode FROM orders WHERE reference = $1', [ref]);
  assert.equal(rows[0].service_mode, 'prepared', 'un plat suit le parcours de préparation');

  for (const [route, statut] of [['accepter', 'confirmed'], ['preparer', 'preparing'], ['prete', 'ready'], ['servie', 'served']]) {
    const r = await marchandA.post(`/api/venues/${venueA}/orders/${ref}/${route}`, {});
    assert.equal(r.status, 200, `${statut} : ${JSON.stringify(r.body)}`);
  }
  const impaye = await marchandA.post(`/api/venues/${venueA}/orders/${ref}/terminee`, {});
  assert.equal(impaye.status, 409, 'servie mais non payée : pas de clôture');

  const paiement = await serveurA.post(`/api/venues/${venueA}/orders/${ref}/payments`, { amount: 5000, method: 'cash' });
  assert.equal(paiement.status, 201, `un serveur encaisse en espèces : ${JSON.stringify(paiement.body)}`);
  const confirme = await marchandA.post(`/api/venues/${venueA}/payments/${paiement.body.data.payment.id}/confirm`, {});
  assert.equal(confirme.status, 200, JSON.stringify(confirme.body));
  const fin = await marchandA.post(`/api/venues/${venueA}/orders/${ref}/terminee`, {});
  assert.equal(fin.status, 200);
});

test('23.3 — commande mixte (boisson + plat) : le parcours de préparation prime', async () => {
  const code = await nouvelOuvrage();
  const cmd = await commander(code, [{ id: produitBoisson.id, qte: 1 }, { id: produitPlat.id, qte: 1 }]);
  const { rows } = await pool.query('SELECT service_mode FROM orders WHERE reference = $1', [cmd.body.data.reference]);
  assert.equal(rows[0].service_mode, 'prepared');
});

test('23.4 — le mode de service se règle par catégorie et reste modifiable', async () => {
  const cat = await marchandA.post(`/api/venues/${venueA}/categories`, { name: 'Boissons fraîches', serviceMode: 'direct' });
  assert.equal(cat.status, 201, JSON.stringify(cat.body));
  assert.equal(cat.body.data.service_mode, 'direct');

  // Un produit sans mode propre hérite de sa catégorie.
  const p = await marchandA.post(`/api/venues/${venueA}/products`,
    { name: 'Soda citron', price: 700, categoryId: cat.body.data.id });
  assert.equal(p.body.data.service_mode, '', 'le produit suit sa catégorie');
  const liste = await marchandA.get(`/api/venues/${venueA}/products`);
  const ligne = liste.body.data.find((x) => x.id === p.body.data.id);
  assert.equal(ligne.service_mode_effectif, 'direct', 'le mode effectif vient de la catégorie');

  // Le marchand peut changer le mode de la catégorie à tout moment.
  const maj = await marchandA.patch(`/api/venues/${venueA}/categories/${cat.body.data.id}`, { serviceMode: 'prepared' });
  assert.equal(maj.status, 200, JSON.stringify(maj.body));
  const apres = await marchandA.get(`/api/venues/${venueA}/products`);
  assert.equal(apres.body.data.find((x) => x.id === p.body.data.id).service_mode_effectif, 'prepared');

  // Un mode inconnu est refusé.
  const invalide = await marchandA.patch(`/api/venues/${venueA}/categories/${cat.body.data.id}`, { serviceMode: 'nimportequoi' });
  assert.equal(invalide.status, 400);
});

test('23.5 — la quantité affichée par le client est exacte quand le marchand le demande', async () => {
  await pool.query("UPDATE venues SET stock_display = 'exact' WHERE id = $1", [venueA]);
  const code = await nouvelOuvrage();
  const menu = await client(base).get(`/api/public/qr/${code}`);
  const p = menu.body.data.categories.flatMap((c) => c.products).find((x) => x.id === produitBoisson.id);
  assert.ok(p, 'le produit figure au menu');
  assert.ok(p.stock, 'l’information de stock est présente');
  assert.equal(p.stock.mode, 'exact');
  assert.equal(typeof p.stock.restant, 'number');
});

// =================================================================== 24. couleurs
test('24.1 — la palette du PDG s’applique partout et survit à une actualisation', async () => {
  const avant = await pdg.get('/api/admin/settings');
  assert.equal(avant.status, 200, JSON.stringify(avant.body));

  const maj = await pdg.put('/api/admin/settings', {
    values: { 'brand.accent_color': '#C8A24A', 'brand.background_color': '#0B3D2E' } });
  assert.equal(maj.status, 200, JSON.stringify(maj.body));

  // La charte publique est servie à tous, y compris sans compte : elle survit à l'actualisation.
  const charte = await client(base).get('/api/public/settings');
  assert.equal(charte.status, 200, JSON.stringify(charte.body));
  assert.equal(charte.body.data.backgroundColor.toLowerCase(), '#0b3d2e');
  assert.equal(charte.body.data.accentColor.toLowerCase(), '#c8a24a');
  assert.ok(Number(charte.body.data.charteVersion) >= 2, 'la version de charte a été incrémentée');

  const version = charte.body.data.charteVersion;
  const relecture = await client(base).get('/api/public/settings');
  assert.equal(relecture.body.data.charteVersion, version, 'la version ne change pas sans nouvelle modification');

  // Le menu client (donc la page de commande publique) porte la charte du PDG, pas une autre.
  const code = await nouvelOuvrage();
  const menu = await client(base).get(`/api/public/qr/${code}`);
  assert.equal(menu.status, 200, JSON.stringify(menu.body).slice(0, 200));
  assert.equal(menu.body.data.venue.charte.backgroundColor.toLowerCase(), '#0b3d2e');
  assert.equal(menu.body.data.venue.charte.accentColor.toLowerCase(), '#c8a24a');
});

test('24.2 — le marchand ne peut pas remplacer les couleurs générales', async () => {
  // 1. Aucune route d'établissement n'expose la palette.
  const r = await marchandA.patch(`/api/venues/${venueA}/settings`, {
    colors: { background: '#FF0000', primary: '#00FF00' } });
  assert.ok([403, 400, 404].includes(r.status), `écriture de la palette refusée au marchand (${r.status})`);
  // 2. La route de la palette générale exige les droits du PDG.
  const parMarchand = await marchandA.put('/api/admin/settings', { values: { 'brand.background_color': '#ff0000' } });
  assert.equal(parMarchand.status, 403, JSON.stringify(parMarchand.body));
  // 3. Un gestionnaire muni de settings.branding ne change pas non plus les couleurs.
  const { hashPassword } = require('../src/modules/security/passwords');
  const gest = await pool.query(
    `INSERT INTO users (username, display_name, password_hash, status) VALUES
      ('gest.brand65','Gestionnaire branding',$1,'active') RETURNING id`, [await hashPassword(TEST_PASSWORD)]);
  await pool.query(`INSERT INTO user_roles (user_id, role_code) VALUES ($1,'platform_manager')`, [gest.rows[0].id]);
  await pool.query(`INSERT INTO user_permissions (user_id, permission_code, allowed) VALUES ($1,'settings.branding',true)`, [gest.rows[0].id]);
  const sessionGest = await connexion('gest.brand65');
  const refus = await sessionGest.put('/api/admin/settings', { values: { 'brand.background_color': '#ff0000' } });
  assert.equal(refus.status, 403, JSON.stringify(refus.body));
  assert.equal(refus.body.code, 'ADMIN_ONLY_COLORS');
  // 4. La palette du PDG est intacte côté client aussi.
  const charte = await client(base).get('/api/public/settings');
  assert.notEqual(charte.body.data.backgroundColor.toLowerCase(), '#ff0000');
});

test('24.3 — une couleur invalide est refusée, jamais appliquée en silence', async () => {
  const r = await pdg.put('/api/admin/settings', { values: { 'brand.background_color': 'pas-une-couleur' } });
  assert.ok(r.status >= 400 && r.status < 500, `couleur invalide refusée (${r.status})`);
});

test('24.4 — les sept teintes de la palette sont réglables, validées et servies', async () => {
  // Les quatre teintes complémentaires existaient en base (migration 014) mais n'étaient pas
  // déclarées côté service : elles étaient donc invisibles et non validées. On vérifie qu'elles
  // sont désormais modifiables par le PDG, contrôlées, et servies à tous les écrans.
  const avant = await pdg.get('/api/public/settings');
  const { backgroundColor } = avant.body.data;

  const maj = await pdg.put('/api/admin/settings', { values: {
    'brand.background_color': '#0f172a', 'brand.surface_color': '#1c2942',
    'brand.text_color': '#e8eef7', 'brand.heading_color': '#ffffff',
    'brand.notification_color': '#16a34a',
  } });
  assert.equal(maj.status, 200, JSON.stringify(maj.body));

  const charte = (await client(base).get('/api/public/settings')).body.data;
  assert.equal(charte.surfaceColor.toLowerCase(), '#1c2942');
  assert.equal(charte.textColor.toLowerCase(), '#e8eef7');
  assert.equal(charte.headingColor.toLowerCase(), '#ffffff');
  assert.equal(charte.notificationColor.toLowerCase(), '#16a34a');
  // Le menu client consomme ces valeurs : la charte est la même pour tous.
  const code = await nouvelOuvrage();
  const menu = (await client(base).get(`/api/public/qr/${code}`)).body.data.venue.charte;
  assert.equal(menu.surfaceColor.toLowerCase(), '#1c2942');

  // Un texte illisible sur le fond est refusé AVANT écriture, avec un message actionnable.
  const illisible = await pdg.put('/api/admin/settings', { values: { 'brand.text_color': backgroundColor } });
  assert.equal(illisible.status, 400, JSON.stringify(illisible.body));
  assert.equal(illisible.body.code, 'LOW_CONTRAST');
  const apres = (await client(base).get('/api/public/settings')).body.data;
  assert.equal(apres.textColor.toLowerCase(), '#e8eef7', 'la palette refusée n’a pas été appliquée');

  // Retour à la palette de recette.
  const retour = await pdg.put('/api/admin/settings', { values: {
    'brand.surface_color': '#16223a', 'brand.text_color': '#f8fafc',
    'brand.heading_color': '#ffffff', 'brand.notification_color': '#22c55e',
  } });
  assert.equal(retour.status, 200, JSON.stringify(retour.body));
});

test('24.5 — une écriture venue d’un autre site est refusée (QR public, stocks, comptes)', async () => {
  // Le cookie de session est SameSite=Strict ; le serveur vérifie en plus l'ORIGINE de toute
  // écriture. Une page tierce ne doit donc rien pouvoir modifier, même avec un cookie valide.
  const avecEnTetes = (enTetes) => ({
    async post(chemin, corps = {}) {
      const r = await fetch(base + chemin, { method: 'POST',
        headers: { 'content-type': 'application/json', cookie: marchandA.cookie, ...enTetes },
        body: JSON.stringify(corps) });
      return { status: r.status, body: await r.json().catch(() => null) };
    },
  });

  const etatAvant = (await marchandA.get(`/api/venues/${venueA}/qr-public`)).body.data;

  // 1. Requête forgée par un site tiers : refusée, sans effet.
  const forgee = await avecEnTetes({ origin: 'https://attaquant.example', 'sec-fetch-site': 'cross-site' })
    .post(`/api/venues/${venueA}/qr-public`);
  assert.equal(forgee.status, 403, JSON.stringify(forgee.body));
  assert.equal(forgee.body.code, 'CROSS_SITE_REQUEST');
  const apresForge = (await marchandA.get(`/api/venues/${venueA}/qr-public`)).body.data;
  assert.equal(apresForge?.actif?.publicCode || null, etatAvant?.actif?.publicCode || null,
    'la requête forgée n’a rien créé ni révoqué');
  assert.equal(apresForge?.actif?.isActive || null, etatAvant?.actif?.isActive || null);

  // 2. Le même geste depuis l'application elle-même aboutit (aucun écran n'est cassé).
  const legitime = await avecEnTetes({ origin: base, 'sec-fetch-site': 'same-origin' })
    .post(`/api/venues/${venueA}/qr-public`);
  assert.ok([200, 201, 409].includes(legitime.status), `geste légitime accepté (${legitime.status})`);
});

test('24.6 — un mot de passe provisoire est affiché une seule fois et impose son changement', async () => {
  // Création d'un gérant par le PDG, puis réinitialisation : le mot de passe n'est jamais stocké en
  // clair et n'est jamais relisible depuis la fiche.
  const { rows: cible } = await pool.query(
    "SELECT id FROM users WHERE username = 'gest65'");
  const creation = await pdg.post(`/api/admin/accounts/${cible[0].id}/reinitialiser`,
    { motif: 'Recette : vérification du mot de passe provisoire' });
  assert.equal(creation.status, 200, JSON.stringify(creation.body));
  const provisoire = creation.body.data.motDePasseProvisoire;
  assert.ok(provisoire && provisoire.length >= 12, 'un mot de passe provisoire est renvoyé');
  // Il ne dépend pas de la fiche : une nouvelle lecture ne le révèle pas.
  const fiche = await pdg.get(`/api/admin/accounts/${cible[0].id}`);
  assert.ok(!JSON.stringify(fiche.body).includes(provisoire), 'le mot de passe n’est pas relisible depuis la fiche');
  // Et il est bien actif : la connexion impose de le changer.
  const connexionProvisoire = await client(base).post('/api/auth/login',
    { identifier: 'gest65', password: provisoire });
  assert.equal(connexionProvisoire.status, 200, JSON.stringify(connexionProvisoire.body));
  assert.equal(connexionProvisoire.body.data.mustChangePassword, true);
});

test('24.7 — un déploiement est identifiable : la santé dit la version ET la phase', async () => {
  // Constat de recette : /api/health renvoyait « version 0.1.0 » depuis la phase 1. Un colis
  // déployé et un colis resté en arrière se ressemblaient donc exactement — impossible de dire
  // si la 6.5 était en ligne. Ces trois champs rendent la réponse sans ambiguïté.
  const sante = await client(base).get('/api/health');
  assert.equal(sante.status, 200, JSON.stringify(sante.body));
  // La phase est un JALON, pas une constante figée : chaque livraison l'avance. Ce qui est exigé,
  // c'est qu'elle soit renseignée et cohérente avec la version — pas qu'elle reste « 6.5 ».
  assert.match(sante.body.data.phase, /^\d+\.\d+$/, 'la phase est datée, ex. 7.0');
  assert.equal(sante.body.data.version, require('../package.json').version);
  const [majeure, mineure] = sante.body.data.version.split('.').map(Number);
  assert.ok((majeure === 0 && mineure >= 6) || majeure >= 1,
    `la version doit refléter la phase livrée (reçu ${sante.body.data.version})`);
  assert.match(sante.body.data.demarreLe, /^\d{4}-\d{2}-\d{2}T/, 'l’instant de démarrage est daté');

  // Le service worker porte une version de cache propre à la 6.5 : sans cela, un navigateur déjà
  // servi par l’ancien cache garderait un espace marchand sans les rubriques QR public et Stocks.
  const sw = await client(base).get('/sw.js');
  // Le numéro exact n'est pas figé (il change à chaque livraison, c'est le but) ; ce qui est
  // exigé, c'est qu'il soit présent, versionné, et IDENTIQUE à celui annoncé par /api/health.
  assert.match(sw.body, /const VERSION = 'md-v\d+'/, 'le cache du service worker doit être versionné');
  assert.ok(sante.body.data.cacheStatique, '/api/health doit annoncer la version du cache statique');
  assert.ok(sw.body.includes(`const VERSION = '${sante.body.data.cacheStatique}'`),
    `le cache annoncé (${sante.body.data.cacheStatique}) doit être celui réellement servi`);
  for (const fichier of ['/espace/qr.js', '/espace/stocks.js', '/qr-code.js',
    '/espace/circuit.js', '/espace/vues-circuit.js']) {
    assert.ok(sw.body.includes(fichier), `${fichier} doit figurer dans le précache`);
  }
});

test('24.8 — mot de passe provisoire : l’espace marchand S’OUVRE, avec l’écran de changement', async () => {
  // Constat de recette sur l'application en production : un marchand dont le mot de passe venait
  // d'être réinitialisé voyait « Espace indisponible — Vous devez choisir un nouveau mot de passe
  // avant de continuer » et AUCUN moyen de le faire. `/api/merchant/state`, seul appel dont
  // l'espace a besoin pour démarrer, était bloqué comme une action de gestion. Impasse complète.
  //
  // Règle retenue : les routes qui permettent à un écran de S'OUVRIR restent accessibles ; les
  // actions de gestion restent bloquées jusqu'au nouveau mot de passe.
  const { rows } = await pool.query("SELECT id FROM users WHERE username = 'marchand.a65'");
  await pool.query('UPDATE users SET must_change_password = true WHERE id = $1', [rows[0].id]);
  try {
    const session = await connexion('marchand.a65');
    const etatEspace = await session.get('/api/merchant/state');
    assert.equal(etatEspace.status, 200, `l’espace doit pouvoir s’ouvrir : ${JSON.stringify(etatEspace.body)}`);
    const moi = await session.get('/api/merchant/me');
    assert.equal(moi.status, 200, JSON.stringify(moi.body));

    // Le blocage reste en place là où il compte : les actions de gestion.
    const gestion = await session.post('/api/venues/' + venueA + '/qr-public', {});
    assert.equal(gestion.status, 403, JSON.stringify(gestion.body));
    assert.equal(gestion.body.code, 'PASSWORD_CHANGE_REQUIRED');

    // Et le changement effectif lève le blocage. Le serveur ferme les sessions puis en ouvre une
    // neuve (comportement voulu : un mot de passe changé invalide les autres appareils) : on se
    // reconnecte donc avec le NOUVEAU mot de passe, comme le ferait le marchand.
    const change = await session.post('/api/auth/change-password', {
      currentPassword: TEST_PASSWORD, newPassword: `${TEST_PASSWORD}-Nouveau1` });
    assert.equal(change.status, 200, JSON.stringify(change.body));
    const reconnecte = await connexion('marchand.a65', `${TEST_PASSWORD}-Nouveau1`);
    const apres = await reconnecte.post(`/api/venues/${venueA}/qr-public`, {});
    assert.ok([200, 201, 409].includes(apres.status), `après changement : ${JSON.stringify(apres.body)}`);
  } finally {
    await pool.query('UPDATE users SET must_change_password = false WHERE id = $1', [rows[0].id]);
  }
});

test('Tous les Comptes : suppression logique PDG, journal et révocation, compte PDG protégé',async()=>{
  const id=await createUser(pool,{username:'suppression.test65',displayName:'Compte temporaire',roles:['merchant']});
  const session=await connexion('suppression.test65');
  const url=`/api/admin/accounts/${id}/supprimer`;
  assert.equal((await gestionnaire.post(url,{motif:'Fermeture confirmée'})).status,403);
  assert.equal((await pdg.post(url,{motif:''})).status,400);
  const admin=(await pool.query('SELECT id FROM users WHERE is_platform_admin LIMIT 1')).rows[0].id;
  assert.equal((await pdg.post(`/api/admin/accounts/${admin}/supprimer`,{motif:'Fermeture confirmée'})).status,403);
  assert.equal((await pdg.post(url,{motif:'Fermeture confirmée',confirmation:'autre-compte'})).status,400);
  const res=await pdg.post(url,{motif:'Fermeture confirmée',confirmation:'suppression.test65'});assert.equal(res.status,200,JSON.stringify(res.body));
  assert.equal((await session.get('/api/auth/me')).status,401);
  assert.equal((await pdg.get('/api/admin/accounts?search=suppression.test65')).body.data.comptes.length,0);
  const retained=(await pool.query('SELECT status,deleted_at,username,password_hash FROM users WHERE id=$1',[id])).rows[0];assert.equal(retained.status,'archived');assert.ok(retained.deleted_at);assert.equal(retained.username,`deleted-${id}`);assert.equal(retained.password_hash,null);
  assert.equal((await pool.query('SELECT 1 FROM user_roles WHERE user_id=$1',[id])).rowCount,0);
  assert.equal((await pool.query(`SELECT count(*)::int AS n FROM audit_log WHERE entity_id=$1 AND action='account.removed'`,[id])).rows[0].n,1);
});

test('19 — code administratif temporaire : anciens accès invalidés et code non réutilisable', async () => {
  const username='code.acces65';
  const id=await createUser(pool,{username,displayName:'Code Accès',roles:['merchant']});
  const ancienne=await connexion(username);
  const creation=await pdg.post(`/api/admin/accounts/${id}/code-acces`,{motif:'Accès à réinitialiser'});
  assert.equal(creation.status,200,JSON.stringify(creation.body));
  const token=creation.body.data.code;
  assert.match(token,/^[A-Za-z0-9_-]{43}$/);
  assert.equal((await ancienne.get('/api/auth/me')).status,401);
  assert.equal((await client(base).post('/api/auth/login',{identifier:username,password:TEST_PASSWORD})).status,401);
  const password='Nouveau65!MotDePasse';
  const tentative=()=>client(base).post('/api/auth/password-reset/confirm',{token,password});
  assert.equal((await tentative()).status,200);
  assert.equal((await tentative()).status,400);
  await connexion(username,password);
});

test('Déblocage hiérarchique : autre établissement refusé, gérant autorisé pour une serveuse', async()=>{
  const username='serveuse.blocage65';
  const id=await createUser(pool,{username,displayName:'Serveuse Blocage',roles:['waiter']});
  const member=(await pool.query(`INSERT INTO venue_members(venue_id,user_id,role_code) VALUES($1,$2,'waiter') RETURNING id`,[venueA,id])).rows[0].id;
  await pool.query(`UPDATE users SET status='blocked',status_reason='login_failures',failed_login_count=3 WHERE id=$1`,[id]);
  const bypass=await pdg.post(`/api/admin/accounts/${id}/statut`,{statut:'active'});
  assert.equal(bypass.status,409);assert.equal(bypass.body.code,'RESET_REQUIRED');
  const staffBypass=await gerantA.post(`/api/venues/${venueA}/staff/${member}/statut`,{statut:'active'});
  assert.equal(staffBypass.status,409);assert.equal(staffBypass.body.code,'RESET_REQUIRED');
  const chemin=`/api/venues/${venueA}/staff/${member}/code-acces`;
  assert.ok([403,404].includes((await marchandB.post(chemin,{})).status));
  const issuance=await gerantA.post(chemin,{});
  assert.equal(issuance.status,200,JSON.stringify(issuance.body));
  const password='Nouveau65!Serveuse';
  assert.equal((await client(base).post('/api/auth/password-reset/confirm',{token:issuance.body.data.code,password})).status,200);
  await connexion(username,password);
  assert.equal((await pool.query('SELECT failed_login_count FROM users WHERE id=$1',[id])).rows[0].failed_login_count,0);
});
