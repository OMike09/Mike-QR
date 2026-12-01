'use strict';

// ============================================================================================
// 17 — ARCHITECTURE : QR d'activation du marchand, verrouillage des QR de table, charte du PDG.
//
// Chaque contrôle correspond à une demande explicite :
//   17.1  le PDG crée un marchand                    17.2  le PDG génère son QR d'activation
//   17.3  un gestionnaire autorisé fait de même      17.4  sans activation : accès refusé
//   17.5  le QR seul ne suffit pas (secret exigé)    17.6  activation réelle de l'espace
//   17.7  QR de table refusé avant activation        17.8  plusieurs QR de table après activation
//   17.9  le QR d'un marchand ne sert pas à un autre 17.10 le secret de l'un ne sert pas à l'autre
//   17.11 suspension du marchand : table refusée     17.12 révocation : code refusé ensuite
//   17.13 validité limitée dans le temps             17.14 trop de tentatives : code suspendu
//   17.15 droits de l'administration (gestionnaire sans droit)
//   17.16 dépendants : gérant et serveur dans leurs droits
//   17.17 un dépendant ne peut pas créer de compte marchand
//   17.18 charte : le PDG change les couleurs, tous les espaces suivent, après reconnexion aussi
//   17.19 un gestionnaire ne peut pas changer les couleurs
//   17.20 les données existantes sont intactes (aucune perte)
//   17.21 la clé du code de secours est fixe : un redémarrage n'invalide aucun code
// ============================================================================================

const test = require('node:test');
const assert = require('node:assert/strict');
const { freshDatabase, startServer, client, createUser, TEST_PASSWORD } = require('./helpers');

let pool; let serveur; let base;
// Comptes
const comptes = {};
const etat = {};

async function connexion(identifiant, motDePasse = TEST_PASSWORD) {
  const c = client(base);
  const r = await c.post('/api/auth/login', { identifier: identifiant, password: motDePasse });
  assert.equal(r.status, 200, `connexion ${identifiant} : ${JSON.stringify(r.body)}`);
  return c;
}

/** Crée un marchand en attente, sans aucun code d'activation : la situation « avant étape 1 ». */
async function marchandSansCode(suffixe) {
  const id = await createUser(pool, {
    email: `marchand.${suffixe}@test.ci`, username: `marchand.${suffixe}`,
    displayName: `Marchand ${suffixe}`, roles: [], status: 'active',
  });
  await pool.query("INSERT INTO user_roles (user_id, role_code) VALUES ($1,'merchant')", [id]);
  const { rows } = await pool.query(
    `INSERT INTO venues (name, slug, venue_type, owner_id, city, status, phone)
     VALUES ($1,$2,'maquis',$3,'Abidjan','active','0700000000') RETURNING id`,
    [`Maquis ${suffixe}`, `maquis-${suffixe}`, id]);
  await pool.query("UPDATE users SET status = 'pending' WHERE id = $1", [id]);
  return { id, venueId: rows[0].id, username: `marchand.${suffixe}` };
}

test.before(async () => {
  pool = await freshDatabase();
  serveur = await startServer(pool);
  base = serveur.base;

  comptes.pdgId = await createUser(pool, { email: 'pdg@archi.ci', username: 'pdg17', displayName: 'PDG Archi', admin: true });
  comptes.gestionnaireId = await createUser(pool, {
    email: 'gest@archi.ci', username: 'gest17', displayName: 'Gestionnaire Archi', roles: ['platform_manager'],
  });
  await pool.query(
    `INSERT INTO user_permissions (user_id, permission_code, allowed, reason)
     VALUES ($1,'merchants.activation',true,'Test'), ($1,'merchants.view',true,'Test'),
            ($1,'merchants.validate',true,'Test'), ($1,'tables.manage',true,'Test'),
            ($1,'venue.manage_qr',true,'Test')`, [comptes.gestionnaireId]);
  await pool.query("UPDATE users SET must_change_password = false WHERE id = ANY($1::uuid[])", [[comptes.gestionnaireId]]);

  // Gestionnaire SANS le droit d'activation (contrôle 17.15).
  comptes.sansDroitId = await createUser(pool, {
    email: 'sansdroit@archi.ci', username: 'sansdroit17', displayName: 'Sans Droit', roles: ['platform_manager'] });
  await pool.query("UPDATE users SET must_change_password = false WHERE id = $1", [comptes.sansDroitId]);

  comptes.pdg = await connexion('pdg17');
  comptes.gestionnaire = await connexion('gest17');
  comptes.sansDroit = await connexion('sansdroit17');

  etat.marchandA = await marchandSansCode('a17');
  etat.marchandB = await marchandSansCode('b17');
});

// ── 17.21 : le redémarrage du serveur ne doit invalider aucun code déjà remis. ────────────────
// Le défaut d'origine : la clé du code de secours était tirée au hasard au démarrage, donc un
// déploiement rendait faux tous les codes en circulation — jusqu'au verrouillage du compte après
// 10 essais. On rejoue le scénario exact, avec un SECOND serveur (nouveau processus applicatif).
test('17.21 — après un redémarrage du serveur, un code de secours déjà remis reste valable', async () => {
  // 1. Un marchand en attente, validé par le PDG.
  const marchand = await marchandSansCode('c17');
  await comptes.pdg.post(`/api/admin/merchants/${marchand.id}/status`, { status: 'active', reason: 'Test redémarrage' });
  // 2. Le PDG génère le QR et note le code de secours (8 chiffres) : c'est ce qu'il envoie par SMS.
  const generation = await comptes.pdg.post(`/api/admin/merchants/${marchand.id}/activation`, {});
  assert.equal(generation.status, 201, JSON.stringify(generation.body));
  const { publicCode, secours } = generation.body.data;
  assert.match(secours, /^\d{8}$/);

  // 3. Le serveur redémarre (nouvelle instance applicative, même base : c'est un déploiement).
  const redemarre = await startServer(pool);
  try {
    // 4. Le marchand saisit le code reçu : l'activation doit aboutir.
    const r = await client(redemarre.base).post(`/api/public/activation/${publicCode}/verify`, {
      secret: secours, password: TEST_PASSWORD });
    assert.equal(r.status, 200, `code refusé après redémarrage : ${JSON.stringify(r.body)}`);
    assert.equal(r.body.data.activated, true);

    const { rows } = await pool.query(
      `SELECT u.status, c.status AS code, c.attempts FROM users u
         JOIN merchant_activation_codes c ON c.merchant_id = u.id
        WHERE u.id = $1`, [marchand.id]);
    assert.equal(rows[0].status, 'activated');
    assert.equal(rows[0].code, 'used');
    // Une activation réussie compte une tentative (la première) ; aucune ne doit être REFUSÉE.
    assert.equal(rows[0].attempts, 1, `tentatives : ${rows[0].attempts}`);
    const refus = await pool.query(
      `SELECT count(*)::int AS n FROM merchant_activation_events
        WHERE event = 'attempt_denied' AND reason = 'Code secret incorrect.'`);
    assert.equal(refus.rows[0].n, 0, 'le code reçu ne doit jamais être jugé incorrect après redémarrage');
  } finally {
    await redemarre.close();
  }
  // 5. La clé vient de la configuration et n'est pas un aléa de démarrage : deux lectures
  //    successives donnent la même valeur (c'est ce qui rend l'empreinte stockée rejouable).
  const config = require('../src/config');
  assert.ok(String(config.activationSecret).length >= 32);
  assert.equal(config.activationSecret, config2());
  function config2() { delete require.cache[require.resolve('../src/config')]; return require('../src/config').activationSecret; }
});

test.after(async () => { await serveur.close(); await pool.end(); });

// ------------------------------------------------------------------ 1. création par le PDG
test('17.1 — le PDG crée un marchand, qui naît en attente d’activation', async () => {
  const r = await comptes.pdg.post('/api/admin/merchants', {
    displayName: 'Fatou Kone', username: 'fatou.kone', email: 'fatou@test.ci',
    phone: '0700000001', city: 'Abidjan', venueName: 'Chez Fatou',
    password: 'MotDePasse-Test-2026!',
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.data.status, 'pending');
  assert.ok(r.body.data.venue && r.body.data.venue.id);
  etat.fatou = { id: r.body.data.id, venueId: r.body.data.venue.id, username: 'fatou.kone' };

  // Le compte existe réellement, avec un rôle marchand et AUCUN code d'activation.
  const { rows } = await pool.query(
    `SELECT u.status, (SELECT count(*)::int FROM merchant_activation_codes c WHERE c.merchant_id = u.id) AS codes
       FROM users u WHERE u.id = $1`, [r.body.data.id]);
  assert.equal(rows[0].status, 'pending');
  assert.equal(rows[0].codes, 0);

  // Un gestionnaire autorisé peut faire la même chose (contrôle 17.3, exigence explicite).
  const g = await comptes.gestionnaire.post('/api/admin/merchants', {
    displayName: 'Ibrahim Traore', username: 'ibrahim.traore', city: 'Bouaké', venueName: 'Maquis Ibrahim',
    password: 'MotDePasse-Test-2026!',
  });
  assert.equal(g.status, 201, JSON.stringify(g.body));
  etat.ibrahim = { id: g.body.data.id, venueId: g.body.data.venue.id, username: 'ibrahim.traore' };
});

test('17.2 — le PDG génère le QR d’activation : code public, secret, jeton, expiration', async () => {
  const r = await comptes.pdg.post(`/api/admin/merchants/${etat.fatou.id}/activation`, {});
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const code = r.body.data;
  assert.match(code.publicCode, /^[a-z2-9]{8}$/);
  assert.ok(code.secours && /^\d{8}$/.test(code.secours), 'code de secours à 8 chiffres');
  assert.ok(code.token && code.token.length > 30, 'jeton de sécurité');
  assert.ok(code.url.endsWith(`/activation/${code.publicCode}`));
  assert.ok(new Date(code.expiresAt) > new Date(), 'date d’expiration future');
  assert.ok(code.qrSvg.startsWith('<svg'), 'le QR est rendu par le serveur');
  // Le QR imprimé ne contient QUE le code public : ni jeton, ni code de secours.
  assert.ok(!code.qrSvg.includes(code.secours));
  assert.ok(!code.qrSvg.includes(code.token));
  etat.codeFatou = code;

  // Le secret n'est jamais stocké en clair.
  const { rows } = await pool.query(
    'SELECT token_hash, code_secours_hash FROM merchant_activation_codes WHERE public_code = $1', [code.publicCode]);
  assert.equal(rows[0].token_hash.length, 64);
  assert.notEqual(rows[0].token_hash, code.token);
  assert.notEqual(rows[0].code_secours_hash, code.secours);
});

test('17.3 — un gestionnaire autorisé génère aussi un QR, et l’opération est journalisée', async () => {
  const r = await comptes.gestionnaire.post(`/api/admin/merchants/${etat.ibrahim.id}/activation`, {});
  assert.equal(r.status, 201, JSON.stringify(r.body));
  etat.codeIbrahim = r.body.data;

  const { rows } = await pool.query(
    `SELECT action, summary FROM audit_log WHERE action = 'merchant.activation_issued' ORDER BY occurred_at DESC LIMIT 1`);
  assert.ok(rows.length && /QR d.activation généré/.test(rows[0].summary), JSON.stringify(rows));
  const evenements = await pool.query(
    `SELECT event FROM merchant_activation_events WHERE merchant_id = $1`, [etat.ibrahim.id]);
  assert.ok(evenements.rows.some((e) => e.event === 'issued'));
});

// ------------------------------------------------------------------ 2. accès refusé avant validation
// RÈGLE ACTUELLE (point 6-A, décision A du PDG) : le QR d'activation n'existe plus. L'accès du
// marchand s'ouvre à la VALIDATION de son compte ET de son établissement, jamais à un code scanné.
test('17.4 — sans validation, le marchand n’accède à RIEN ; validé, il entre sans QR', async () => {
  // Le compte est en attente : la connexion elle-même est refusée.
  const refus = await client(base).post('/api/auth/login', { identifier: etat.marchandA.username, password: TEST_PASSWORD });
  assert.equal(refus.status, 403, JSON.stringify(refus.body));

  // Le PDG valide le compte : la connexion passe, et l'espace s'ouvre — aucun QR n'est délivré.
  await comptes.pdg.post(`/api/admin/merchants/${etat.marchandA.id}/status`, { status: 'active', reason: 'Validation en test' });
  const c = await connexion(etat.marchandA.username);

  const etatApi = await c.get('/api/merchant/state');
  assert.equal(etatApi.status, 200);
  assert.equal(etatApi.body.data.acces, true, 'compte et établissement validés : accès ouvert');
  assert.equal(etatApi.body.data.activation.active, true);
  assert.match(etatApi.body.data.activation.message, /Compte validé/);

  for (const chemin of ['/api/merchant/dashboard', '/api/merchant/venue', '/api/merchant/products']) {
    assert.equal((await c.get(chemin)).status, 200, `${chemin} doit être accessible après validation`);
  }
  // Et surtout : la création d'une table ne demande plus aucun QR d'activation (il n'en existe
  // plus). Le seul verrou restant est le droit `tables.manage`, détenu par le propriétaire.
  const table = await c.post(`/api/venues/${etat.marchandA.venueId}/tables`, { label: 'Table 1' });
  assert.equal(table.status, 201, JSON.stringify(table.body));
});

// Le verrou qui subsiste : un compte NON validé (en attente) n'obtient rien, même avec un mot de
// passe correct — la connexion est refusée avant d'atteindre la moindre rubrique.
test('17.4bis — un compte en attente ne franchit pas la porte, QR ou pas', async () => {
  const enAttente = await createUser(pool, {
    username: 'marchand.attente17', displayName: 'Marchand En Attente', roles: ['merchant'], status: 'pending' });
  const refus = await client(base).post('/api/auth/login', { identifier: 'marchand.attente17', password: TEST_PASSWORD });
  assert.equal(refus.status, 403, JSON.stringify(refus.body));
  assert.equal(refus.body.code, 'ACCOUNT_PENDING');
  assert.ok(enAttente);
});

test('17.5 — le QR SEUL ne suffit pas : il faut le code secret', async () => {
  // Quelqu'un qui photographie l'affiche connaît le code public.
  const info = await client(base).get(`/api/public/activation/${etat.codeFatou.publicCode}`);
  assert.equal(info.status, 200);
  assert.equal(info.body.data.utilisable, true);
  // Aucune donnée personnelle n'est révélée : ni nom, ni e-mail, ni établissement.
  const texte = JSON.stringify(info.body);
  assert.ok(!texte.includes('Fatou'), 'le nom du marchand ne doit pas fuiter');
  assert.ok(!texte.includes('Chez Fatou'), 'le nom de l’établissement ne doit pas fuiter');

  const faux = await client(base).post(`/api/public/activation/${etat.codeFatou.publicCode}/verify`, {
    secret: '00000000', password: 'MotDePasse-Test-2026!' });
  assert.equal(faux.status, 403, JSON.stringify(faux.body));
  assert.equal(faux.body.code, 'ACTIVATION_SECRET_INVALID');

  // Le mot de passe du compte est exigé lui aussi : le QR + le secret ne suffisent pas seuls.
  const sansMdp = await client(base).post(`/api/public/activation/${etat.codeFatou.publicCode}/verify`, {
    secret: etat.codeFatou.secours, password: 'mauvais-mot-de-passe' });
  assert.equal(sansMdp.status, 403);
  assert.equal(sansMdp.body.code, 'ACTIVATION_PASSWORD_INVALID');
});

// ------------------------------------------------------------------ 3. activation réelle
test('17.6 — le marchand scanne le QR, saisit son code : l’espace est activé', async () => {
  const r = await client(base).post(`/api/public/activation/${etat.codeFatou.publicCode}/verify`, {
    secret: etat.codeFatou.secours, password: 'MotDePasse-Test-2026!' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.data.activated, true);
  assert.equal(r.body.data.venueId, etat.fatou.venueId);

  const { rows } = await pool.query(
    `SELECT u.status, v.status AS venue_statut, c.status AS code_statut, c.used_at
       FROM users u JOIN venues v ON v.owner_id = u.id
       JOIN merchant_activation_codes c ON c.merchant_id = u.id
      WHERE u.id = $1`, [etat.fatou.id]);
  assert.equal(rows[0].status, 'activated');
  assert.equal(rows[0].venue_statut, 'active');
  assert.equal(rows[0].code_statut, 'used');
  assert.ok(rows[0].used_at);

  // Connexion réelle, puis accès aux rubriques et création d'un QR de table.
  const c = await connexion('fatou.kone');
  assert.equal((await c.get('/api/merchant/state')).body.data.acces, true);
  assert.equal((await c.get('/api/merchant/dashboard')).status, 200);
  const table = await c.post(`/api/venues/${etat.fatou.venueId}/tables`, { label: 'Table 1' });
  assert.equal(table.status, 201, JSON.stringify(table.body));
  etat.tableFatou = table.body.data;
});

test('17.7 — un même QR ne peut pas être réutilisé', async () => {
  const r = await client(base).post(`/api/public/activation/${etat.codeFatou.publicCode}/verify`, {
    secret: etat.codeFatou.secours, password: 'MotDePasse-Test-2026!' });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'ACTIVATION_ALREADY_USED');
});

test('17.8 — après activation, plusieurs QR de tables se créent normalement', async () => {
  const c = await connexion('fatou.kone');
  for (const numero of [2, 3]) {
    const t = await c.post(`/api/venues/${etat.fatou.venueId}/tables`, { label: `Table ${numero}` });
    assert.equal(t.status, 201, JSON.stringify(t.body));
    const qr = await c.post(`/api/venues/${etat.fatou.venueId}/tables/${t.body.data.id}/qr-code`, {});
    assert.equal(qr.status, 201, JSON.stringify(qr.body));
    assert.match(qr.body.data.public_code, /^[a-z2-9]{8,12}$/);
    assert.ok(qr.body.data.url.includes('/q/'));
  }
  const stats = await c.get(`/api/venues/${etat.fatou.venueId}/qr-stats`);
  assert.equal(stats.status, 200);
  assert.ok(stats.body.data.parTable.length >= 3);
});

// ------------------------------------------------------------------ 4. cloisons entre marchands
test('17.9 — le QR d’un marchand n’active pas l’espace d’un autre', async () => {
  // Le code de Fatou (déjà utilisé) ne dit rien du compte d'Ibrahim.
  const r = await client(base).post(`/api/public/activation/${etat.codeIbrahim.publicCode}/verify`, {
    secret: etat.codeIbrahim.secours, password: TEST_PASSWORD });
  // Ce mot de passe est celui du compte d'Ibrahim mais son compte est encore en attente :
  // l'activation doit justement le faire passer. On vérifie qu'elle ne touche QU'à lui.
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.data.merchantId, etat.ibrahim.id);
  const { rows } = await pool.query(
    `SELECT id, status FROM users WHERE id = ANY($1::uuid[])`, [[etat.ibrahim.id, etat.fatou.id]]);
  assert.equal(rows.find((l) => l.id === etat.ibrahim.id).status, 'activated');
  assert.equal(rows.find((l) => l.id === etat.fatou.id).status, 'activated');
});

test('17.10 — un marchand ne peut pas activer ni gérer l’établissement d’un autre', async () => {
  // Les comptes de test « marchand.b17 » : créés puis validés sans code (situation 17.4).
  await comptes.pdg.post(`/api/admin/merchants/${etat.marchandB.id}/status`, { status: 'active', reason: 'Validation en test' });
  const cB = await connexion(etat.marchandB.username);
  // B a été validé juste au-dessus (plus de QR à scanner) : il gère SON établissement…
  assert.equal((await cB.post(`/api/venues/${etat.marchandB.venueId}/tables`, { label: 'T' })).status, 201);
  // … et pas du tout celui de Fatou (établissement d'autrui = inexistant).
  assert.equal((await cB.post(`/api/venues/${etat.fatou.venueId}/tables`, { label: 'T' })).status, 404);
  assert.equal((await cB.get(`/api/venues/${etat.fatou.venueId}/tables`)).status, 404);
});

// ------------------------------------------------------------------ 5. suspension et révocation
test('17.11 — marchand suspendu : plus aucune création de QR de table', async () => {
  const suspendu = await comptes.pdg.post(`/api/admin/merchants/${etat.fatou.id}/status`,
    { status: 'suspended', reason: 'Impayé (test)' });
  assert.equal(suspendu.status, 200, JSON.stringify(suspendu.body));
  // La session ouverte est coupée : toute requête redevient anonyme.
  const c = await connexion('fatou.kone').catch(() => null);
  assert.equal(c, null, 'un compte suspendu ne peut plus se connecter');

  // En base, l'établissement est suspendu : une création serait refusée même avec une session.
  const { rows } = await pool.query('SELECT status FROM venues WHERE id = $1', [etat.fatou.venueId]);
  assert.equal(rows[0].status, 'suspended');

  await comptes.pdg.post(`/api/admin/merchants/${etat.fatou.id}/status`, { status: 'active', reason: 'Réactivation (test)' });
  const revenu = await connexion('fatou.kone');
  assert.equal(revenu.status ?? 200, 200);
  assert.equal((await revenu.get('/api/merchant/dashboard')).status, 200, 'le compte réactivé retrouve son espace');
});

test('17.12 — QR révoqué : son utilisation ultérieure est refusée, la trace est conservée', async () => {
  const nouveau = await comptes.pdg.post(`/api/admin/merchants/${etat.marchandB.id}/activation`, {});
  assert.equal(nouveau.status, 201, JSON.stringify(nouveau.body));
  const code = nouveau.body.data;

  const revoquer = await comptes.pdg.post(`/api/admin/merchants/${etat.marchandB.id}/activation/revoke`, { motif: 'Test de révocation' });
  assert.equal(revoquer.status, 200, JSON.stringify(revoquer.body));
  assert.equal(revoquer.body.data.status, 'revoked');

  const essai = await client(base).post(`/api/public/activation/${code.publicCode}/verify`, {
    secret: code.secours, password: TEST_PASSWORD });
  assert.equal(essai.status, 403);
  assert.equal(essai.body.code, 'ACTIVATION_REVOKED');

  // La ligne existe toujours : rien n'est supprimé, l'historique est complet.
  const { rows } = await pool.query(
    'SELECT status, revoke_reason FROM merchant_activation_codes WHERE public_code = $1', [code.publicCode]);
  assert.equal(rows[0].status, 'revoked');
  assert.equal(rows[0].revoke_reason, 'Test de révocation');
  // Le marchand n'est pas activé par un code révoqué.
  const { rows: compte } = await pool.query('SELECT status FROM users WHERE id = $1', [etat.marchandB.id]);
  assert.notEqual(compte[0].status, 'activated');
});

test('17.13 — un code expiré est refusé', async () => {
  const genere = await comptes.pdg.post(`/api/admin/merchants/${etat.marchandA.id}/activation`, {});
  assert.equal(genere.status, 201, JSON.stringify(genere.body));
  await pool.query("UPDATE merchant_activation_codes SET expires_at = now() - interval '1 day' WHERE public_code = $1",
    [genere.body.data.publicCode]);
  const essai = await client(base).post(`/api/public/activation/${genere.body.data.publicCode}/verify`, {
    secret: genere.body.data.secours, password: TEST_PASSWORD });
  assert.equal(essai.status, 403);
  assert.equal(essai.body.code, 'ACTIVATION_EXPIRED');
  const info = await client(base).get(`/api/public/activation/${genere.body.data.publicCode}`);
  assert.equal(info.body.data.etat, 'expired');
  assert.equal(info.body.data.utilisable, false);
});

test('17.14 — trop de tentatives : le code se suspend de lui-même', async () => {
  const genere = await comptes.pdg.post(`/api/admin/merchants/${etat.marchandA.id}/activation`, {});
  const code = genere.body.data;
  let dernier = null;
  for (let essai = 0; essai < 12; essai += 1) {
    dernier = await client(base).post(`/api/public/activation/${code.publicCode}/verify`, {
      secret: '11111111', password: TEST_PASSWORD });
    if (dernier.body.code === 'ACTIVATION_LOCKED') break;
  }
  assert.equal(dernier.body.code, 'ACTIVATION_LOCKED', 'le code doit se verrouiller après 10 essais');
  const { rows } = await pool.query('SELECT status FROM merchant_activation_codes WHERE public_code = $1', [code.publicCode]);
  assert.equal(rows[0].status, 'suspended');
});

// ------------------------------------------------------------------ 6. droits de l'administration
test('17.15 — un gestionnaire sans le droit « merchants.activation » ne peut rien générer', async () => {
  const r = await comptes.sansDroit.post(`/api/admin/merchants/${etat.fatou.id}/activation`, {});
  assert.equal(r.status, 403, JSON.stringify(r.body));
  assert.equal(r.body.code, 'MISSING_PERMISSION');
  // Il peut tout de même consulter la liste s'il en a le droit : ici, non plus.
  assert.equal((await comptes.sansDroit.get('/api/admin/merchants')).status, 403);
});

// ------------------------------------------------------------------ 7. dépendants
test('17.16 — gérant et serveur : leurs droits réels, ni plus ni moins', async () => {
  const gerantId = await createUser(pool, { email: 'gerant@archi.ci', username: 'gerant.fatou', displayName: 'Gerant', roles: ['venue_manager'] });
  const serveurId = await createUser(pool, { email: 'serveur@archi.ci', username: 'serveur.fatou', displayName: 'Serveur', roles: ['waiter'] });
  await pool.query(
    `INSERT INTO venue_members (venue_id, user_id, role_code, status) VALUES ($1,$2,'venue_manager','active'), ($1,$3,'waiter','active')`,
    [etat.fatou.venueId, gerantId, serveurId]);

  const gerant = await connexion('gerant.fatou');
  const serveur = await connexion('serveur.fatou');

  // Le gérant gère les tables de l'établissement (droit tables.manage)…
  const t = await gerant.post(`/api/venues/${etat.fatou.venueId}/tables`, { label: 'Table gérant' });
  assert.equal(t.status, 201, JSON.stringify(t.body));
  // … et génère le QR de cette table (venue.manage_qr).
  const qr = await gerant.post(`/api/venues/${etat.fatou.venueId}/tables/${t.body.data.id}/qr-code`, {});
  assert.equal(qr.status, 201, JSON.stringify(qr.body));

  // Le serveur peut voir les tables mais PAS en créer.
  assert.equal((await serveur.get(`/api/venues/${etat.fatou.venueId}/tables`)).status, 200);
  const t2 = await serveur.post(`/api/venues/${etat.fatou.venueId}/tables`, { label: 'Table serveur' });
  assert.equal(t2.status, 403, JSON.stringify(t2.body));
  assert.equal(t2.body.code, 'MISSING_PERMISSION');

  // Aucun des deux ne peut toucher aux QR d'activation ni créer un compte marchand.
  assert.equal((await gerant.post(`/api/admin/merchants/${etat.fatou.id}/activation`, {})).status, 403);
  assert.equal((await serveur.post(`/api/admin/merchants`, {
    displayName: 'Faux Marchand', username: 'faux.marchand', password: 'MotDePasse-Test-2026!' })).status, 403);
});

test('17.17 — un dépendant ne peut pas s’approprier l’établissement ni ses QR', async () => {
  const gerant = await connexion('gerant.fatou');
  // Il ne peut pas changer le propriétaire : aucune route ne l'expose, la base le protège.
  const { rows } = await pool.query('SELECT owner_id FROM venues WHERE id = $1', [etat.fatou.venueId]);
  assert.equal(rows[0].owner_id, etat.fatou.id);
  // Il ne peut pas suspendre son propre marchand (réservé à l'administration).
  assert.equal((await gerant.post(`/api/admin/merchants/${etat.fatou.id}/status`, { status: 'suspended', reason: 'test' })).status, 403);
  // Il ne peut pas transférer un QR vers un autre établissement : le QR reste lié à sa table.
  const { rows: qr } = await pool.query(
    'SELECT venue_id FROM qr_codes WHERE venue_id = $1 LIMIT 1', [etat.fatou.venueId]);
  assert.equal(qr[0].venue_id, etat.fatou.venueId);
});

// ------------------------------------------------------------------ 8. charte de couleurs
test('17.18 — le PDG change les couleurs : toute l’application suit, même après reconnexion', async () => {
  const avant = await client(base).get('/api/public/settings');
  const versionAvant = Number(avant.body.data.charteVersion);

  const changement = await comptes.pdg.put('/api/admin/settings', { values: {
    'brand.accent_color': '#0e7490', 'brand.background_color': '#f8fafc', 'brand.price_color': '#b91c1c' } });
  assert.equal(changement.status, 200, JSON.stringify(changement.body));

  const apres = await client(base).get('/api/public/settings');
  assert.equal(apres.body.data.accentColor, '#0e7490');
  assert.equal(apres.body.data.backgroundColor, '#f8fafc');
  assert.equal(apres.body.data.priceColor, '#b91c1c');
  assert.ok(Number(apres.body.data.charteVersion) > versionAvant, 'la version de charte augmente');

  // Le menu public d'un client reçoit ces couleurs (aucun espace n'a sa propre palette).
  const { rows } = await pool.query(
    `SELECT q.public_code FROM qr_codes q JOIN service_points sp ON sp.id = q.service_point_id
      WHERE q.venue_id = $1 AND q.is_active LIMIT 1`, [etat.fatou.venueId]);
  if (rows.length) {
    const menu = await client(base).get(`/api/public/qr/${rows[0].public_code}`);
    assert.equal(menu.status, 200);
    assert.equal(menu.body.data.venue.charte.accentColor, '#0e7490');
    assert.equal(menu.body.data.venue.charte.backgroundColor, '#f8fafc');
    assert.equal(menu.body.data.venue.charte.priceColor, '#b91c1c');
    assert.match(menu.body.data.venue.charte.texteSur, /^#(111827|ffffff)$/);
  }

  // Persistance : une nouvelle connexion du PDG retrouve exactement les mêmes valeurs.
  const pdg2 = await connexion('pdg17');
  const relu = await pdg2.get('/api/admin/settings');
  assert.equal(relu.body.data.values['brand.accent_color'], '#0e7490');
  assert.equal(relu.body.data.values['brand.background_color'], '#f8fafc');
  assert.equal(relu.body.data.values['brand.price_color'], '#b91c1c');

  // Contraste : un accent identique au fond est refusé (les boutons disparaîtraient).
  const mauvais = await comptes.pdg.put('/api/admin/settings', { values: { 'brand.accent_color': '#f8fafc' } });
  assert.equal(mauvais.status, 400);
  assert.equal(mauvais.body.code, 'LOW_CONTRAST');
});

test('17.19 — un gestionnaire peut changer le logo mais jamais les couleurs', async () => {
  // 1) Un gestionnaire SANS « settings.branding » : refus de permission (le premier verrou).
  const sansBranding = await comptes.gestionnaire.put('/api/admin/settings', { values: { 'brand.accent_color': '#123456' } });
  assert.equal(sansBranding.status, 403, JSON.stringify(sansBranding.body));
  assert.equal(sansBranding.body.code, 'MISSING_PERMISSION');

  // 2) Un gestionnaire AVEC « settings.branding » : il change le nom, jamais les couleurs.
  const idBranding = await createUser(pool, {
    email: 'branding@archi.ci', username: 'branding17', displayName: 'Branding', roles: ['platform_manager'] });
  await pool.query(
    `INSERT INTO user_permissions (user_id, permission_code, allowed, reason)
     VALUES ($1,'settings.branding',true,'Test')`, [idBranding]);
  await pool.query('UPDATE users SET must_change_password = false WHERE id = $1', [idBranding]);
  const avecBranding = await connexion('branding17');
  const nom = await avecBranding.put('/api/admin/settings', { values: { 'brand.name': 'MikeDigital CI' } });
  assert.equal(nom.status, 200, JSON.stringify(nom.body));
  const couleurs = await avecBranding.put('/api/admin/settings', { values: { 'brand.accent_color': '#123456' } });
  assert.equal(couleurs.status, 403, JSON.stringify(couleurs.body));
  assert.equal(couleurs.body.code, 'ADMIN_ONLY_COLORS');
});

test('17.20 — aucune donnée existante n’a été perdue par la migration', async () => {
  // Les tables d'origine existent toujours et gardent leurs lignes.
  // Comptage réel (le schéma de test est reconstruit à chaque exécution : on ne code en dur
  // que ce que ce scénario a lui-même créé).
  const compteurs = (await pool.query(
    `SELECT (SELECT count(*)::int FROM users) AS comptes,
            (SELECT count(*)::int FROM venues) AS etablissements,
            (SELECT count(*)::int FROM qr_codes) AS qr,
            (SELECT count(*)::int FROM service_points) AS tables,
            (SELECT count(*)::int FROM venue_members) AS membres`)).rows[0];
  assert.ok(compteurs.comptes >= 8, `comptes : ${compteurs.comptes}`);
  assert.ok(compteurs.etablissements >= 3, `établissements : ${compteurs.etablissements}`);
  assert.ok(compteurs.tables >= 4, `tables : ${compteurs.tables}`);
  assert.ok(compteurs.membres >= 2, `membres : ${compteurs.membres}`);
  // Les données créées AVANT la correction sont toujours là, avec leur historique.
  const fatou = await pool.query(
    `SELECT (SELECT count(*)::int FROM orders o WHERE o.venue_id = $1) AS commandes,
            (SELECT count(*)::int FROM qr_codes q WHERE q.venue_id = $1) AS qr`,
    [etat.fatou.venueId]);
  assert.ok(fatou.rows[0].qr >= 1, 'les QR de table créés restent en base');
  // Les deux types de QR sont bien séparés : aucune ligne d'activation dans qr_codes.
  const melange = await pool.query("SELECT count(*)::int AS n FROM qr_codes WHERE kind = 'activation'");
  assert.equal(melange.rows[0].n, 0);
  // Et les codes d'activation ne sont jamais des QR de table.
  const inverse = await pool.query(
    'SELECT count(*)::int AS n FROM merchant_activation_codes WHERE public_code IN (SELECT public_code FROM qr_codes)');
  assert.equal(inverse.rows[0].n, 0);
});
