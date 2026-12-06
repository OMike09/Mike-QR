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

test('35.1 — les routes Annonces ne sont plus exposées, avec ou sans session',async()=>{
 for(const c of [client(base),marchand]){
  assert.equal((await c.get('/api/merchant/announcements')).status,404);
  assert.equal((await c.get('/api/merchant/announcements/events')).status,404);
 }
});
