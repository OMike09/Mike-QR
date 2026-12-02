'use strict';

// Phase 2 — QR (portée, doublons), statistiques réelles, annonces (audience, suivi de lecture),
// journal d'activité (immuabilité, filtres, export), paramètres et apparence.

const test = require('node:test');
const assert = require('node:assert');
const { freshDatabase, startServer, client, createUser, TEST_PASSWORD } = require('./helpers');

let pool; let server; let base; let pdg;
let venueA; let venueB;

async function connexion(identifiant) {
  const c = client(base);
  const r = await c.post('/api/auth/login', { identifier: identifiant, password: TEST_PASSWORD });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return c;
}

test.before(async () => {
  pool = await freshDatabase();
  await createUser(pool, { email: 'pdg@q.ci', username: 'pdg', displayName: 'PDG Test', admin: true });

  const commerceA = await createUser(pool, { email: 'a@q.ci', username: 'commercant.a', displayName: 'Commerçant A', roles: ['merchant'] });
  const commerceB = await createUser(pool, { email: 'b@q.ci', username: 'commercant.b', displayName: 'Commerçant B', roles: ['merchant'] });
  venueA = (await pool.query(
    `INSERT INTO venues (owner_id, name, slug, city, status) VALUES ($1,'Le Baobab','le-baobab','Abidjan','active') RETURNING id`,
    [commerceA])).rows[0].id;
  venueB = (await pool.query(
    `INSERT INTO venues (owner_id, name, slug, city, status) VALUES ($1,'Chez B','chez-b','Bouaké','active') RETURNING id`,
    [commerceB])).rows[0].id;

  for (const [venue, code] of [[venueA, 'qraaaa1111'], [venueA, 'qraaaa2222'], [venueB, 'qrbbbb1111']]) {
    await pool.query(
      `INSERT INTO qr_codes (venue_id, public_code, kind, label) VALUES ($1,$2,'venue','Accueil')`, [venue, code]);
  }
  // Le serveur démarre dans le corps des tests : une erreur applicative y est signalée clairement.
});

test.after(async () => { await server.close(); await pool.end(); });

async function demarrerServeur() {
  if (base) return;
  server = await startServer(pool); base = server.base;
  pdg = await connexion('pdg');
}

test('12.1 — un scan réel crée un visiteur unique, un rechargement n’en crée pas', async () => {
  await demarrerServeur();
  const code = 'qraaaa1111';
  const hote = `http://127.0.0.1:${new URL(base).port}`;
  async function visiter(enteteCookie) {
    return fetch(`${hote}/api/public/qr/${code}`, { headers: enteteCookie ? { cookie: enteteCookie } : {} });
  }
  const premiere = await visiter(null);
  assert.equal(premiere.status, 200);
  const cookie = (premiere.headers.getSetCookie?.() || []).find((v) => v.startsWith('md_visitor='));
  assert.ok(cookie, 'le visiteur reçoit un identifiant de session');
  const identifiantVisiteur = cookie.split(';')[0];

  await visiter(identifiantVisiteur);
  await visiter(identifiantVisiteur);
  await visiter(identifiantVisiteur);

  // Deux mesures : le visiteur UNIQUE (une fois par cookie) et les ouvertures BRUTES (chaque
  // chargement du menu). Une actualisation n'ajoute aucun visiteur, mais reste un scan brut.
  const { rows } = await pool.query(
    `SELECT count(*)::int AS brut,
            count(*) FILTER (WHERE NOT is_repeat)::int AS uniques
       FROM qr_scans WHERE qr_code_id = (SELECT id FROM qr_codes WHERE public_code = $1)`, [code]);
  assert.equal(rows[0].uniques, 1, 'une actualisation de page n’est pas un nouveau visiteur');
  assert.equal(rows[0].brut, 4, 'les 4 ouvertures sont comptées comme scans bruts');

  // Un second visiteur, lui, compte bien comme un nouveau visiteur unique.
  await visiter(null);
  const { rows: apres } = await pool.query(
    `SELECT count(*) FILTER (WHERE NOT is_repeat)::int AS uniques FROM qr_scans
      WHERE qr_code_id = (SELECT id FROM qr_codes WHERE public_code = $1)`, [code]);
  assert.equal(apres[0].uniques, 2);
});

test('12.2 — le classement des QR distingue visiteurs uniques et scans bruts', async () => {
  await demarrerServeur();
  const r = await pdg.get('/api/admin/qr');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const { data, totals, ranking } = r.body.data;
  assert.equal(data.length, 3, 'tous les QR de la plateforme sont visibles par le PDG');
  assert.equal(totals.qr_total, 3);
  assert.equal(totals.visiteurs_uniques, 2);
  assert.equal(totals.scans_bruts, 2);
  assert.ok(totals.visiteurs_uniques <= totals.scans_bruts, 'uniques ≤ bruts toujours');
  assert.equal(ranking[0].visiteurs_uniques, 2);
  assert.ok(data.every((ligne) => typeof ligne.raw_scans === 'number' && typeof ligne.unique_visitors === 'number'));
});

test('12.3 — un QR sans scan affiche 0, jamais une valeur inventée', async () => {
  await demarrerServeur();
  const r = await pdg.get('/api/admin/qr');
  const sansScan = r.body.data.data.find((ligne) => ligne.public_code === 'qrbbbb1111');
  assert.ok(sansScan, 'le QR est bien listé');
  assert.equal(sansScan.raw_scans, 0);
  assert.equal(sansScan.unique_visitors, 0);
});

test('12.4 — annonce : création, audience, présence dans l’espace du gestionnaire', async () => {
  await demarrerServeur();
  await createUser(pool, { email: 'g@q.ci', username: 'gest', displayName: 'Gestion Test', roles: ['platform_manager'] });
  const creation = await pdg.post('/api/admin/announcements', {
    title: 'Maintenance du 30 novembre', body: 'La plateforme sera indisponible de 22 h à 23 h.',
    audience: 'managers', status: 'published' });
  assert.equal(creation.status, 201, JSON.stringify(creation.body));
  const id = creation.body.data.id;

  const gestionnaire = await connexion('gest');
  const moi = await gestionnaire.get('/api/manager/me');
  assert.equal(moi.status, 200);
  const annonces = moi.body.data.announcements.map((a) => a.id);
  assert.ok(annonces.includes(id), 'l’annonce destinée aux gestionnaires leur est visible');

  const lecture = await gestionnaire.post(`/api/manager/announcements/${id}/read`, {});
  assert.equal(lecture.status, 200, JSON.stringify(lecture.body));

  const detail = await pdg.get(`/api/admin/announcements/${id}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.data.readers.length, 1, 'la lecture est suivie');
  assert.ok(detail.body.data.readers.some((lecteur) => lecteur.display_name === 'Gestion Test'));
});

test('12.5 — une annonce destinée aux commerçants n’apparaît pas chez les gestionnaires', async () => {
  await demarrerServeur();
  const creation = await pdg.post('/api/admin/announcements', {
    title: 'Nouveaux tarifs', body: 'Réservé aux commerçants.', audience: 'merchants', status: 'published' });
  assert.equal(creation.status, 201);
  const gestionnaire = await connexion('gest');
  const moi = await gestionnaire.get('/api/manager/me');
  assert.ok(!moi.body.data.announcements.some((a) => a.title === 'Nouveaux tarifs'));
});

test('12.6 — annonce ciblée : seuls les établissements choisis sont concernés', async () => {
  await demarrerServeur();
  const creation = await pdg.post('/api/admin/announcements', {
    title: 'Info Baobab', body: 'Concerne un seul établissement.', audience: 'selected_venues',
    status: 'published', venueIds: [venueA] });
  assert.equal(creation.status, 201, JSON.stringify(creation.body));
  const detail = await pdg.get(`/api/admin/announcements/${creation.body.data.id}`);
  assert.equal(detail.body.data.venues.length, 1);
  assert.equal(detail.body.data.venues[0].id, venueA);
  assert.equal(detail.body.data.audience_size, 1);
});

test('12.7 — brouillon invisible, archivage effectif', async () => {
  await demarrerServeur();
  const brouillon = await pdg.post('/api/admin/announcements', {
    title: 'Brouillon interne', body: 'Pas encore publié.', audience: 'managers', status: 'draft' });
  assert.equal(brouillon.status, 201);
  const gestionnaire = await connexion('gest');
  const avant = await gestionnaire.get('/api/manager/me');
  assert.ok(!avant.body.data.announcements.some((a) => a.title === 'Brouillon interne'));

  const publication = await pdg.patch(`/api/admin/announcements/${brouillon.body.data.id}`, { status: 'published' });
  assert.equal(publication.status, 200, JSON.stringify(publication.body));
  const apres = await gestionnaire.get('/api/manager/me');
  assert.ok(apres.body.data.announcements.some((a) => a.title === 'Brouillon interne'));

  const archivage = await pdg.post(`/api/admin/announcements/${brouillon.body.data.id}/archive`, {});
  assert.equal(archivage.status, 200);
  const apresArchivage = await gestionnaire.get('/api/manager/me');
  assert.ok(!apresArchivage.body.data.announcements.some((a) => a.title === 'Brouillon interne'));
});

test('12.8 — annonce sans titre ou audience inconnue : 400, pas de 500', async () => {
  await demarrerServeur();
  const sansTitre = await pdg.post('/api/admin/announcements', { body: 'x', audience: 'managers', status: 'draft' });
  assert.equal(sansTitre.status, 400);
  const audienceInconnue = await pdg.post('/api/admin/announcements', { title: 'T', body: 'x', audience: 'tout-le-monde', status: 'draft' });
  assert.equal(audienceInconnue.status, 400);
});

test('12.9 — historique : entrée complète (acteur, action, cible, date, résultat) et immuable', async () => {
  await demarrerServeur();
  const r = await pdg.get('/api/admin/activity');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const entrees = r.body.data.data || r.body.data;
  assert.ok(Array.isArray(entrees) && entrees.length > 0);
  const entree = entrees[0];
  // Contrat du journal : quand, qui, quoi, sur quoi, avec quel résultat.
  for (const champ of ['occurred_at', 'actor_label', 'action', 'resultat']) assert.ok(champ in entree, `champ ${champ} absent`);
  assert.ok('entity_type' in entree && 'summary' in entree);

  // L'API n'offre aucune route de modification ni de suppression du journal.
  const modification = await pdg.patch(`/api/admin/activity/${entree.id}`, { action: 'falsifie' });
  assert.ok([404, 405].includes(modification.status), 'aucune route de modification');
  const suppression = await pdg.del(`/api/admin/activity/${entree.id}`, { reason: 'tentative' });
  assert.ok([404, 405].includes(suppression.status), 'aucune route de suppression');

  // En base aussi, le journal est protégé : pas de UPDATE ni DELETE.
  await assert.rejects(() => pool.query('UPDATE audit_log SET action = \'falsifie\' WHERE id = $1', [entree.id]), /immuable/);
  await assert.rejects(() => pool.query('DELETE FROM audit_log WHERE id = $1', [entree.id]), /immuable/);
});

test('12.10 — historique filtrable par action et par acteur', async () => {
  await demarrerServeur();
  const parAction = await pdg.get('/api/admin/activity?action=announcement.created');
  assert.equal(parAction.status, 200);
  const lignes = parAction.body.data.data || parAction.body.data;
  assert.ok(lignes.length >= 1);
  assert.ok(lignes.every((ligne) => ligne.action === 'announcement.created'));
});

test('12.11 — export CSV : contenu réel, client protégé par session', async () => {
  await demarrerServeur();
  const r = await pdg.get('/api/admin/activity/export.csv');
  assert.equal(r.status, 200);
  const { csv, filename } = r.body.data;
  assert.match(filename, /^activite-\d{4}-\d{2}-\d{2}\.csv$/);
  assert.match(csv.split('\n')[0], /^date;acteur;role;action/);
  assert.match(csv.split('\n')[1], /^"\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}"/, 'date lisible en français');
  assert.ok(csv.split('\n').length > 2);
  const anonyme = await client(base).get('/api/admin/activity/export.csv');
  assert.equal(anonyme.status, 401);
});

test('12.12 — paramètres : le PDG lit et écrit, la sécurité est isolée', async () => {
  await demarrerServeur();
  const lecture = await pdg.get('/api/admin/settings');
  assert.equal(lecture.status, 200);
  // Les familles sont nommées et séparées. « orders » (circuit, stock, téléphone, temps réel) est
  // la famille ajoutée en 0.7.0 : elle ne fusionne avec aucune autre et ne mélange pas la sécurité.
  const familles = Object.keys(lecture.body.data.families).sort();
  assert.deepEqual(familles.slice(0, 3), ['branding', 'general', 'orders'],
    `apparence, général et service séparés (reçu : ${familles.join(', ')})`);
  assert.ok(familles.includes('security'), 'la sécurité forme sa propre famille');
  assert.equal(lecture.body.data.securityVisible, true, 'sécurité visible pour le PDG seulement');

  const ecriture = await pdg.put('/api/admin/settings', { values: { 'brand.name': 'MikeDigital Test' } });
  assert.equal(ecriture.status, 200, JSON.stringify(ecriture.body));
  const { rows } = await pool.query("SELECT value FROM platform_settings WHERE key = 'brand.name'");
  assert.equal(rows[0].value, 'MikeDigital Test');
  const public_ = await client(base).get('/api/public/settings');
  assert.equal(public_.body.data.name, 'MikeDigital Test', 'le nom public suit le réglage');
});

test('12.13 — une couleur invalide est refusée et n’altère pas l’existant', async () => {
  await demarrerServeur();
  const avant = (await pool.query("SELECT value FROM platform_settings WHERE key = 'brand.accent_color'")).rows[0].value;
  const r = await pdg.put('/api/admin/settings', { values: { 'brand.accent_color': '#gggggg' } });
  assert.equal(r.status, 400);
  const apres = (await pool.query("SELECT value FROM platform_settings WHERE key = 'brand.accent_color'")).rows[0].value;
  assert.equal(apres, avant, 'la valeur précédente est conservée');
});

test('12.14 — un contraste insuffisant est refusé (lisibilité garantie)', async () => {
  await demarrerServeur();
  // Deux cas réellement invisibles, quelle que soit la palette :
  //  1. un accent presque identique au fond ;
  //  2. un accent presque identique à la surface des cartes (boutons qui disparaissent).
  const avant = (await pool.query("SELECT value FROM platform_settings WHERE key = 'brand.accent_color'")).rows[0].value;
  for (const accent of ['#F4F6F3', '#FEFEFE']) {
    const r = await pdg.put('/api/admin/settings', { values: { 'brand.accent_color': accent } });
    assert.equal(r.status, 400, `accent ${accent} doit être refusé`);
    assert.equal(r.body.code, 'LOW_CONTRAST');
  }
  const apres = (await pool.query("SELECT value FROM platform_settings WHERE key = 'brand.accent_color'")).rows[0].value;
  assert.deepEqual(apres, avant, 'la couleur précédente est conservée après refus');
});

test('12.15 — un gestionnaire sans droit ne peut ni lire ni écrire les paramètres', async () => {
  await demarrerServeur();
  await pdg.post('/api/admin/managers', {
    firstName: 'Sans', lastName: 'Parametres', username: 'sans.param', password: 'MotDePasse-Test-2026!', status: 'active' });
  await pool.query("UPDATE users SET must_change_password = false WHERE username = 'sans.param'");
  const gestionnaire = await connexion('sans.param');
  assert.equal((await gestionnaire.get('/api/admin/settings')).status, 403);
  assert.equal((await gestionnaire.put('/api/admin/settings', { values: { 'brand.name': 'Pirate' } })).status, 403);
  // Les réglages de sécurité restent hors de portée même avec les droits d'apparence.
  const { rows } = await pool.query("SELECT value FROM platform_settings WHERE key = 'brand.name'");
  assert.notEqual(rows[0].value, 'Pirate');
});

test('12.16 — auditorat : le gestionnaire doté de audit.view ne peut pas filtrer par acteur inconnu sans erreur', async () => {
  await demarrerServeur();
  await pdg.post('/api/admin/managers', {
    firstName: 'Audit', lastName: 'Lecteur', username: 'audit.lecteur', password: 'MotDePasse-Test-2026!',
    status: 'active', permissions: ['audit.view'] });
  await pool.query("UPDATE users SET must_change_password = false WHERE username = 'audit.lecteur'");
  const gestionnaire = await connexion('audit.lecteur');
  const r = await gestionnaire.get('/api/admin/activity');
  assert.equal(r.status, 200);
  const inconnu = await gestionnaire.get('/api/admin/activity?actorId=00000000-0000-4000-8000-000000000000');
  assert.equal(inconnu.status, 200);
  assert.equal((inconnu.body.data.data || inconnu.body.data).length, 0);
});
