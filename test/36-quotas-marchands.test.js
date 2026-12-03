'use strict';

// Module 3 : plafond propre aux comptes Marchand, contrôle serveur concurrent et accès du compte lié.
const test = require('node:test');
const assert = require('node:assert/strict');
const { freshDatabase, startServer, client, createUser, TEST_PASSWORD } = require('./helpers');

let pool; let server; let base; let pdg; let owner; let venueId; let marchandA; let marchandB;
async function connecter(login) {
  const c = client(base);
  const r = await c.post('/api/auth/login', { identifier: login, password: TEST_PASSWORD });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return c;
}

test.before(async () => {
  pool = await freshDatabase(); server = await startServer(pool); base = server.base;
  const adminId = await createUser(pool, { username: 'pdg.quota36', displayName: 'PDG Quotas', admin: true });
  const ownerId = await createUser(pool, { username: 'owner.quota36', displayName: 'Propriétaire Quotas', roles: ['merchant'] });
  const accountA = await createUser(pool, { username: 'marchand.a36', displayName: 'Marchand A', roles: ['merchant'] });
  const accountB = await createUser(pool, { username: 'marchand.b36', displayName: 'Marchand B', roles: ['merchant'] });
  venueId = (await pool.query(
    `INSERT INTO venues (owner_id,name,slug,venue_type,city,status)
     VALUES ($1,'Établissement Quotas','etab-quota36','restaurant','Abidjan','active') RETURNING id`, [ownerId])).rows[0].id;
  pdg = await connecter('pdg.quota36'); owner = await connecter('owner.quota36');
  marchandA = await connecter('marchand.a36'); marchandB = await connecter('marchand.b36');
  owner.id = ownerId; owner.userId = ownerId;
  marchandA.userId = accountA; marchandB.userId = accountB;
});

test.after(async () => { await server.close(); await pool.end(); });

test('36.1 — quota Marchand distinct : propriétaire compté et plafond vérifié côté serveur', async () => {
  const initial = await pdg.get(`/api/admin/venues/${venueId}/quotas`);
  assert.equal(initial.status, 200, JSON.stringify(initial.body));
  assert.equal(initial.body.data.merchants.utilises, 1, 'le propriétaire occupe une place');
  assert.equal(initial.body.data.merchants.maximum, 1, 'valeur par défaut explicite');
  const ownerDuplique = await pdg.post(`/api/admin/venues/${venueId}/merchant-accounts`, { userId: owner.userId });
  assert.equal(ownerDuplique.status, 409, 'le propriétaire ne peut pas occuper deux places');
  assert.equal(ownerDuplique.body.code, 'MERCHANT_ALREADY_OWNER');
  const blocked = await pdg.post(`/api/admin/venues/${venueId}/merchant-accounts`, { userId: marchandA.userId });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.code, 'MERCHANT_QUOTA_REACHED');

  const changed = await pdg.put(`/api/admin/venues/${venueId}/quotas`, { maxMerchants: 2 });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  assert.equal(changed.body.data.merchants.maximum, 2);
});

test('36.2 — verrou établissement : deux rattachements simultanés ne dépassent pas le quota', async () => {
  const [a, b] = await Promise.all([
    pdg.post(`/api/admin/venues/${venueId}/merchant-accounts`, { userId: marchandA.userId }),
    pdg.post(`/api/admin/venues/${venueId}/merchant-accounts`, { userId: marchandB.userId }),
  ]);
  assert.deepEqual([a.status,b.status].sort(), [201,409], `résultats concurrents: ${a.status}, ${b.status}`);
  const etat = await pdg.get(`/api/admin/venues/${venueId}/quotas`);
  assert.equal(etat.body.data.merchants.utilises, 2);
  const lienId = a.status === 201 ? marchandA.userId : marchandB.userId;
  linkedId = lienId; linkedClient = a.status === 201 ? marchandA : marchandB;
  const lien = await pool.query('SELECT status FROM venue_merchant_accounts WHERE venue_id=$1 AND user_id=$2', [venueId, lienId]);
  assert.equal(lien.rows[0].status, 'active');
});

test('36.3 — compte Marchand lié accède uniquement à l’établissement autorisé; retrait libère la place sans effacer le compte', async () => {
  const compteLie = aCompteLie();
  const rattache = await pdg.get(`/api/admin/venues/${venueId}/merchant-accounts`);
  assert.equal(rattache.status, 200);
  const entree = rattache.body.data.find((x) => x.id === compteLie.id);
  assert.ok(entree && !entree.is_owner);
  const etat = await compteLie.client.get('/api/merchant/state');
  assert.equal(etat.status, 200, JSON.stringify(etat.body));
  assert.equal(etat.body.data.etablissement.id, venueId);
  const dashboard = await compteLie.client.get('/api/merchant/dashboard');
  assert.equal(dashboard.status, 200, JSON.stringify(dashboard.body));

  const autreVenue = await pool.query("INSERT INTO venues (owner_id,name,slug,status) VALUES ($1,'Autre établissement','autre-quota36','active') RETURNING id", [owner.userId]);
  const interdit = await compteLie.client.get(`/api/venues/${autreVenue.rows[0].id}/tables`);
  assert.equal(interdit.status, 404, 'l’accès inter-établissements n’est pas accordé');

  const retrait = await pdg.post(`/api/admin/venues/${venueId}/merchant-accounts/${compteLie.id}/status`, { status: 'removed' });
  assert.equal(retrait.status, 200, JSON.stringify(retrait.body));
  const quota = await pdg.get(`/api/admin/venues/${venueId}/quotas`);
  assert.equal(quota.body.data.merchants.utilises, 1, 'un lien retiré libère une place');
  const compteExiste = await pool.query('SELECT deleted_at FROM users WHERE id=$1', [compteLie.id]);
  assert.equal(compteExiste.rows[0].deleted_at, null, 'aucun compte ni donnée historique n’est supprimé');
  const accesApresRetrait = await compteLie.client.get('/api/merchant/state');
  assert.equal(accesApresRetrait.status, 200);
  assert.equal(accesApresRetrait.body.data.etablissement, null, 'le retrait du lien retire immédiatement cet accès au workspace');
  assert.equal((await compteLie.client.get('/api/merchant/dashboard')).status, 404,
    'un compte retiré ne peut plus utiliser les routes métier du workspace');
});

test('36.4 — suspension réserve une place, réactivation ne double pas le lien, retrait et archivage libèrent le quota', async () => {
  const reactiver = await pdg.post(`/api/admin/venues/${venueId}/merchant-accounts/${linkedId}/status`, { status: 'active' });
  assert.equal(reactiver.status, 200, JSON.stringify(reactiver.body));
  assert.equal((await pdg.get(`/api/admin/venues/${venueId}/quotas`)).body.data.merchants.utilises, 2);

  const suspendre = await pdg.post(`/api/admin/venues/${venueId}/merchant-accounts/${linkedId}/status`, { status: 'suspended' });
  assert.equal(suspendre.status, 200);
  assert.equal((await pdg.get(`/api/admin/venues/${venueId}/quotas`)).body.data.merchants.utilises, 2,
    'un lien suspendu continue de réserver une place');
  const etatSuspendu = await linkedClient.get('/api/merchant/state');
  assert.equal(etatSuspendu.status, 200);
  assert.equal(etatSuspendu.body.data.etablissement, null,
    'un lien suspendu conserve sa place mais perd l’accès au workspace');
  assert.equal((await linkedClient.get('/api/merchant/dashboard')).status, 404);

  const relier = await pdg.post(`/api/admin/venues/${venueId}/merchant-accounts`, { userId: linkedId });
  assert.equal(relier.status, 201);
  assert.equal(relier.body.data.status, 'active');
  const auditsAvant = await pool.query("SELECT count(*)::int AS n FROM audit_log WHERE venue_id=$1 AND action='merchant.account_linked'", [venueId]);
  const idempotent = await pdg.post(`/api/admin/venues/${venueId}/merchant-accounts`, { userId: linkedId });
  assert.equal(idempotent.status, 201);
  const auditsApres = await pool.query("SELECT count(*)::int AS n FROM audit_log WHERE venue_id=$1 AND action='merchant.account_linked'", [venueId]);
  assert.equal(auditsApres.rows[0].n, auditsAvant.rows[0].n, 'un rattachement déjà actif ne produit pas un audit en double');

  const retirer = await pdg.post(`/api/admin/venues/${venueId}/merchant-accounts/${linkedId}/status`, { status: 'removed' });
  assert.equal(retirer.status, 200);
  assert.equal((await pdg.get(`/api/admin/venues/${venueId}/quotas`)).body.data.merchants.utilises, 1);

  await pdg.post(`/api/admin/venues/${venueId}/merchant-accounts`, { userId: linkedId });
  await pool.query("UPDATE users SET status='archived' WHERE id=$1", [linkedId]);
  assert.equal((await pdg.get(`/api/admin/venues/${venueId}/quotas`)).body.data.merchants.utilises, 1,
    'un compte utilisateur archivé ne réserve plus une place');
  const comptes = await pdg.get(`/api/admin/venues/${venueId}/merchant-accounts`);
  assert.equal(comptes.body.data.some((x) => x.id === linkedId), false, 'un compte archivé ne figure plus dans les comptes rattachés actifs');
});

test('36.5 — l’administration des liens est protégée par permission et session', async () => {
  const anonyme = client(base);
  assert.equal((await anonyme.get(`/api/admin/venues/${venueId}/merchant-accounts`)).status, 401);
  assert.equal((await owner.get(`/api/admin/venues/${venueId}/merchant-accounts`)).status, 403);
});

function aCompteLie() {
  return { id: linkedId, client: linkedClient };
}
let linkedId; let linkedClient;
