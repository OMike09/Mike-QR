'use strict';

// Lot 2 / 5 / 6 : campagnes et ciblage d'annonces, lecture publique reprise en SSE,
// reçus idempotents au passage « Servie », visibilité PDG et couleur globale des quantités.

const test = require('node:test');
const assert = require('node:assert/strict');
const { freshDatabase, startServer, client, createUser, TEST_PASSWORD } = require('./helpers');

let pool; let serveur; let base;
let pdg; let marchand; let gerant; let serveurCompte;
let venueId; const codeQr = 'lot34venueqr';

async function connexion(identifiant) {
  const compte = client(base);
  const resultat = await compte.post('/api/auth/login', { identifier: identifiant, password: TEST_PASSWORD });
  assert.equal(resultat.status, 200, `connexion ${identifiant} : ${JSON.stringify(resultat.body)}`);
  return compte;
}

test.before(async () => {
  pool = await freshDatabase();
  serveur = await startServer(pool);
  base = serveur.base;

  await createUser(pool, { email: 'pdg@lot34.ci', username: 'pdg.lot34', displayName: 'PDG Lot 34', admin: true });
  const marchandId = await createUser(pool, { email: 'marchand@lot34.ci', username: 'marchand.lot34', displayName: 'Marchand Lot 34', roles: ['merchant'] });
  const gerantId = await createUser(pool, { email: 'gerant@lot34.ci', username: 'gerant.lot34', displayName: 'Gérant Lot 34', roles: ['venue_manager'] });
  const serveurId = await createUser(pool, { email: 'serveur@lot34.ci', username: 'serveur.lot34', displayName: 'Serveur Lot 34', roles: ['waiter'] });
  venueId = (await pool.query(
    `INSERT INTO venues (owner_id, name, slug, venue_type, city, status, phone)
     VALUES ($1, 'Établissement Lot 34', 'etab-lot34', 'restaurant', 'Abidjan', 'active', '0707003400') RETURNING id`,
    [marchandId])).rows[0].id;
  await pool.query(
    `INSERT INTO venue_members (venue_id, user_id, role_code) VALUES
      ($1,$2,'merchant'), ($1,$3,'venue_manager'), ($1,$4,'waiter')`,
    [venueId, marchandId, gerantId, serveurId]);
  await pool.query(
    `INSERT INTO qr_codes (venue_id, public_code, kind, label) VALUES ($1,$2,'venue','Accueil')`,
    [venueId, codeQr]);

  pdg = await connexion('pdg.lot34');
  marchand = await connexion('marchand.lot34');
  gerant = await connexion('gerant.lot34');
  serveurCompte = await connexion('serveur.lot34');
});

test.after(async () => { await serveur.close(); await pool.end(); });

test('34.1 — ciblage par rôle, lectures de comptes et décompte d’audience sans doublons', async () => {
  const creation = await pdg.post('/api/admin/announcements', {
    title: 'Consigne aux serveurs', body: 'Vérifier le numéro de table avant le service.',
    audience: 'roles', roleCodes: ['waiter'], status: 'published', contentFormat: 'text',
  });
  assert.equal(creation.status, 201, JSON.stringify(creation.body));
  const id = creation.body.data.id;

  const pourServeur = await serveurCompte.get('/api/manager/me');
  assert.equal(pourServeur.status, 200, JSON.stringify(pourServeur.body));
  assert.ok(pourServeur.body.data.announcements.some((a) => a.id === id), 'le rôle ciblé reçoit l’annonce');
  const pourGerant = await gerant.get('/api/manager/me');
  assert.equal(pourGerant.status, 200);
  assert.ok(!pourGerant.body.data.announcements.some((a) => a.id === id), 'un rôle non ciblé ne la reçoit pas');

  const lecture1 = await serveurCompte.post(`/api/manager/announcements/${id}/read`, {});
  const lecture2 = await serveurCompte.post(`/api/manager/announcements/${id}/read`, {});
  assert.equal(lecture1.status, 200, JSON.stringify(lecture1.body));
  assert.equal(lecture2.status, 200, 'un rejeu de lecture est sans effet secondaire');
  const detail = await pdg.get(`/api/admin/announcements/${id}`);
  assert.equal(detail.status, 200, JSON.stringify(detail.body));
  assert.equal(detail.body.data.audience_size, 1);
  assert.equal(detail.body.data.read_count, 1);
  assert.equal(detail.body.data.read_rate, 100);
});

test('34.2 — campagne, programmation et pause bloquent bien la diffusion', async () => {
  const campagne = await pdg.post('/api/admin/announcement-campaigns', {
    name: 'Campagne Lot 34', description: 'Validation des annonces programmées.',
  });
  assert.equal(campagne.status, 201, JSON.stringify(campagne.body));
  const campagneId = campagne.body.data.id;
  const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const expiration = new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString();
  const creation = await pdg.post('/api/admin/announcements', {
    title: 'Annonce programmée', body: 'Publication à une date future.', audience: 'merchants',
    status: 'published', publishedAt: future, expiresAt: expiration, campaignId: campagneId,
  });
  assert.equal(creation.status, 201, JSON.stringify(creation.body));
  const annonceId = creation.body.data.id;

  const filtrées = await pdg.get(`/api/admin/announcements?campaignId=${campagneId}`);
  assert.equal(filtrées.status, 200, JSON.stringify(filtrées.body));
  assert.equal(filtrées.body.data.length, 1);
  assert.equal(filtrées.body.data[0].scheduled, true);
  const statistiques = await pdg.get(`/api/admin/announcement-campaigns/${campagneId}/stats`);
  assert.equal(statistiques.status, 200, JSON.stringify(statistiques.body));
  assert.equal(statistiques.body.data.announcements, 1);
  assert.equal(statistiques.body.data.live, 0);
  assert.ok(!(await marchand.get('/api/manager/me')).body.data.announcements.some((a) => a.id === annonceId),
    'une annonce future ne s’affiche pas avant sa date');

  const miseEnPause = await pdg.patch(`/api/admin/announcement-campaigns/${campagneId}`, {
    name: campagne.body.data.name, description: campagne.body.data.description, status: 'paused',
  });
  assert.equal(miseEnPause.status, 200, JSON.stringify(miseEnPause.body));
  const dansLePassé = new Date(Date.now() - 60 * 1000).toISOString();
  const publiée = await pdg.patch(`/api/admin/announcements/${annonceId}`, {
    status: 'published', publishedAt: dansLePassé, expiresAt: expiration,
  });
  assert.equal(publiée.status, 200, JSON.stringify(publiée.body));
  assert.ok(!(await marchand.get('/api/manager/me')).body.data.announcements.some((a) => a.id === annonceId),
    'la campagne en pause suspend la diffusion sans supprimer l’annonce');

  const reprise = await pdg.patch(`/api/admin/announcement-campaigns/${campagneId}`, {
    name: campagne.body.data.name, description: campagne.body.data.description, status: 'active',
  });
  assert.equal(reprise.status, 200);
  assert.ok((await marchand.get('/api/manager/me')).body.data.announcements.some((a) => a.id === annonceId),
    'la reprise remet en ligne l’annonce encore valide');
});

test('34.3 — annonces du QR en SSE, reconnexion par instantané et lectures visiteur idempotentes', async () => {
  const creation = await pdg.post('/api/admin/announcements', {
    title: 'Information au menu', body: 'Nouveau plat disponible.', audience: 'selected_venues',
    venueIds: [venueId], status: 'published', contentFormat: 'image', imageUrl: '/icons/icone.svg',
  });
  assert.equal(creation.status, 201, JSON.stringify(creation.body));
  const id = creation.body.data.id;

  const menu = await fetch(`${base}/api/public/qr/${codeQr}`);
  assert.equal(menu.status, 200);
  const contenu = await menu.json();
  assert.ok(contenu.data.announcements.some((a) => a.id === id && a.contentFormat === 'image'),
    'le format média est fourni au menu public');
  const cookieVisiteur = (menu.headers.getSetCookie?.() || []).find((c) => c.startsWith('md_visitor='))?.split(';')[0];
  assert.ok(cookieVisiteur, 'le visiteur anonyme reçoit une clé de déduplication');

  const flux = await fetch(`${base}/api/public/qr/${codeQr}/announcements/events`);
  assert.equal(flux.status, 200);
  assert.match(flux.headers.get('content-type') || '', /text\/event-stream/);
  const lecteur = flux.body.getReader();
  const premier = await lecteur.read();
  const evenement = new TextDecoder().decode(premier.value);
  assert.match(evenement, /event: annonces/);
  assert.ok(evenement.includes(id), 'le flux envoie l’instantané complet au branchement/rebranchement');
  const charge = evenement.match(/^data: (.+)$/m);
  assert.ok(charge, 'l’événement SSE porte un instantané JSON');
  const annonceSse = JSON.parse(charge[1]).find((a) => a.id === id);
  assert.equal(annonceSse.contentFormat, 'image');
  assert.equal(annonceSse.imageUrl, '/icons/icone.svg', 'le flux reprend le contrat camelCase du menu QR');
  await lecteur.cancel();

  for (let i = 0; i < 2; i += 1) {
    const lu = await fetch(`${base}/api/public/qr/${codeQr}/announcements/${id}/read`, {
      method: 'POST', headers: { cookie: cookieVisiteur },
    });
    assert.equal(lu.status, 200, await lu.text());
  }
  const nombre = await pool.query('SELECT count(*)::int AS n FROM announcement_guest_reads WHERE announcement_id=$1', [id]);
  assert.equal(nombre.rows[0].n, 1, 'une même visite ne compte qu’une seule fois');
});

test('34.4 — « Servie » crée un reçu unique; le PDG peut masquer le total sans effacer la caisse', async () => {
  const { rows } = await pool.query(
    `INSERT INTO orders (venue_id, reference, idempotency_key, customer_phone, status,
                        subtotal_xof, total_xof, payment_status)
     VALUES ($1,'TEMP-LOT34','cash-receipt-lot34','0707003410','pending',7250,7250,'unpaid') RETURNING id`,
    [venueId]);
  const orderId = rows[0].id;

  const acceptee = await marchand.post(`/api/venues/${venueId}/circuit/${orderId}/accepter`, {});
  assert.equal(acceptee.status, 200, JSON.stringify(acceptee.body));
  const servie = await marchand.post(`/api/venues/${venueId}/circuit/${orderId}/servir`, {});
  assert.equal(servie.status, 200, JSON.stringify(servie.body));
  assert.equal(servie.body.data.commande.status, 'served');
  const rejouee = await marchand.post(`/api/venues/${venueId}/circuit/${orderId}/servir`, {});
  assert.equal(rejouee.status, 200, JSON.stringify(rejouee.body));
  assert.equal(rejouee.body.data.deja, true);

  const recu = await pool.query('SELECT amount_xof, received_by, source FROM cash_receipts WHERE order_id=$1', [orderId]);
  assert.equal(recu.rows.length, 1, 'clé primaire et transaction empêchent le doublon');
  assert.equal(Number(recu.rows[0].amount_xof), 7250);
  assert.equal(recu.rows[0].source, 'served');
  const historique = await marchand.get(`/api/venues/${venueId}/circuit/servies`);
  assert.equal(historique.status, 200, JSON.stringify(historique.body));
  assert.equal(historique.body.data.total, 7250, 'le total quotidien lit les reçus, pas un second calcul indépendant');
  assert.equal(historique.body.data.reçus, 1);

  let tableau = await marchand.get('/api/merchant/dashboard');
  assert.equal(tableau.status, 200, JSON.stringify(tableau.body));
  assert.equal(Number(tableau.body.data.encaisse), 7250);
  assert.equal(tableau.body.data.cashVisible, true);
  assert.equal(tableau.body.data.cashColor, '#DC2626');
  assert.equal(tableau.body.data.cashSize, 'medium');
  assert.equal(tableau.body.data.cashStyle, 'bold');
  const dashboardGerant = await gerant.get('/api/merchant/dashboard');
  assert.equal(dashboardGerant.status, 200, JSON.stringify(dashboardGerant.body));
  assert.equal(dashboardGerant.body.data.cashVisible, true, 'le rôle gérant est autorisé par défaut');
  const dashboardServeur = await serveurCompte.get('/api/merchant/dashboard');
  assert.equal(dashboardServeur.status, 200, JSON.stringify(dashboardServeur.body));
  assert.equal(dashboardServeur.body.data.cashVisible, false, 'le rôle serveur est masqué par défaut');
  assert.equal(dashboardServeur.body.data.encaisse, null, 'le total n’est pas transmis à un rôle non autorisé');

  const invalidRole = await pdg.put('/api/admin/settings', { values: { 'dashboard.merchant_cash_roles': ['merchant','unknown'] } });
  assert.equal(invalidRole.status, 400);
  assert.equal(invalidRole.body.code, 'CASH_ROLES');
  const invalidStyle = await pdg.put('/api/admin/settings', { values: { 'dashboard.merchant_cash_style': 'blink' } });
  assert.equal(invalidStyle.status, 400);
  assert.equal(invalidStyle.body.code, 'CASH_PRESENTATION');

  const changement = await pdg.put('/api/admin/settings', { values: {
    'dashboard.merchant_cash_visible': false,
    'dashboard.merchant_cash_color': '#123ABC', 'dashboard.merchant_cash_size': 'large',
    'dashboard.merchant_cash_style': 'italic', 'dashboard.merchant_cash_roles': ['merchant'],
    'stock.quantity_color': '#123ABC',
    'stock.quantity_size': 'large', 'stock.quantity_style': 'italic',
  } });
  assert.equal(changement.status, 200, JSON.stringify(changement.body));
  tableau = await marchand.get('/api/merchant/dashboard');
  assert.equal(tableau.status, 200);
  assert.equal(tableau.body.data.cashVisible, false);
  assert.equal(Number(tableau.body.data.encaisse), 7250, 'masquer le total ne supprime pas les reçus pour un rôle autorisé');
  assert.equal(tableau.body.data.cashColor, '#123ABC');
  assert.equal(tableau.body.data.cashSize, 'large');
  assert.equal(tableau.body.data.cashStyle, 'italic');
  const dashboardGerantApres = await gerant.get('/api/merchant/dashboard');
  assert.equal(dashboardGerantApres.body.data.cashVisible, false);
  assert.equal(dashboardGerantApres.body.data.encaisse, null, 'le rôle exclu ne reçoit pas le total dans la réponse API');
  const menu = await fetch(`${base}/api/public/qr/${codeQr}`);
  const menuData = await menu.json();
  assert.equal(menuData.data.venue.charte.quantityColor, '#123ABC');
  assert.equal(menuData.data.venue.charte.quantitySize, 'large');
  assert.equal(menuData.data.venue.charte.quantityStyle, 'italic');

  const refus = await marchand.put('/api/admin/settings', { values: { 'stock.quantity_color': '#111111' } });
  assert.equal(refus.status, 403, 'un marchand ne peut pas changer le réglage global du PDG');
});
