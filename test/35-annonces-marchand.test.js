'use strict';

// Intégration des communications ciblées du PDG dans l'espace Marchand/Équipe.
const test = require('node:test');
const assert = require('node:assert/strict');
const { freshDatabase, startServer, client, createUser, TEST_PASSWORD } = require('./helpers');

let pool; let serveur; let base; let pdg; let marchand; let venueId;

async function connecter(identifiant) {
  const c = client(base);
  const r = await c.post('/api/auth/login', { identifier: identifiant, password: TEST_PASSWORD });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return c;
}

test.before(async () => {
  pool = await freshDatabase();
  const pdgId = await createUser(pool, { username: 'pdg.annonces35', displayName: 'PDG Annonces 35', admin: true });
  const marchandId = await createUser(pool, { username: 'marchand.annonces35', displayName: 'Marchand Annonces 35', roles: ['merchant'] });
  const { rows: [venue] } = await pool.query(
    `INSERT INTO venues (name, slug, venue_type, owner_id, city, status, phone)
     VALUES ('Maquis Annonces 35', 'maquis-annonces-35', 'maquis', $1, 'Abidjan', 'active', '0700000035')
     RETURNING id`, [marchandId]);
  venueId = venue.id;
  await pool.query('INSERT INTO venue_members (venue_id, user_id, role_code, status) VALUES ($1,$2,\'merchant\',\'active\')',
    [venueId, marchandId]);
  ({ server: serveur, base } = await startServer(pool));
  pdg = await connecter('pdg.annonces35');
  marchand = await connecter('marchand.annonces35');
  assert.ok(pdg && marchand && pdgId);
});

test.after(async () => { await serveur.close(); await pool.end(); });

test('35.1 — un Marchand voit les annonces qui lui sont destinées dans son espace', async () => {
  const creation = await pdg.post('/api/admin/announcements', {
    title: 'Information plateforme', body: 'Une nouvelle communication est disponible.',
    audience: 'merchants', status: 'published', contentFormat: 'text',
  });
  assert.equal(creation.status, 201, JSON.stringify(creation.body));
  const id = creation.body.data.id;

  const liste = await marchand.get('/api/merchant/announcements');
  assert.equal(liste.status, 200, JSON.stringify(liste.body));
  const annonce = liste.body.data.find((item) => item.id === id);
  assert.ok(annonce, 'annonce visible dans le nouvel endpoint Marchand');
  assert.equal(annonce.read, false);

  const lue1 = await marchand.post(`/api/merchant/announcements/${id}/read`, {});
  const lue2 = await marchand.post(`/api/merchant/announcements/${id}/read`, {});
  assert.equal(lue1.status, 200, JSON.stringify(lue1.body));
  assert.equal(lue2.status, 200, 'marquer deux fois comme lue reste idempotent');
  const apres = await marchand.get('/api/merchant/announcements');
  assert.equal(apres.body.data.find((item) => item.id === id).read, true);

  const detail = await pdg.get(`/api/admin/announcements/${id}`);
  assert.equal(detail.status, 200, JSON.stringify(detail.body));
  assert.equal(detail.body.data.read_count, 1);
  assert.equal(detail.body.data.readers[0].display_name, 'Marchand Annonces 35');
});

test('35.2 — le flux SSE Marchand envoie un instantané durable à la connexion', async () => {
  await pdg.post('/api/admin/announcements', {
    title: 'Message temps réel', body: 'Ce message arrive par SSE.',
    audience: 'merchants', status: 'published', contentFormat: 'text',
  });
  const response = await fetch(`${base}/api/merchant/announcements/events`, {
    headers: { cookie: marchand.cookie, accept: 'text/event-stream' },
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/event-stream/);
  const reader = response.body.getReader();
  const { value } = await reader.read();
  const texte = new TextDecoder().decode(value);
  assert.match(texte, /event: annonces/);
  const charge = texte.match(/data: (\[[^\n]*\])/);
  assert.ok(charge, `instantané JSON absent : ${texte}`);
  const annonces = JSON.parse(charge[1]);
  assert.ok(annonces.some((item) => item.title === 'Message temps réel'));
  await reader.cancel();
});

test('35.3 — les communications du Marchand restent protégées par la session', async () => {
  const anonyme = client(base);
  const lecture = await anonyme.get('/api/merchant/announcements');
  assert.equal(lecture.status, 401);
  assert.equal(lecture.body.code, 'UNAUTHENTICATED');
});
