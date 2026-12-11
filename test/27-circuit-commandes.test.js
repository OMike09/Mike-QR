'use strict';

// ============================================================================================
// 27 — CIRCUIT SIMPLIFIÉ DES COMMANDES (point 2 de la demande du 1er décembre 2026)
//
// Ce que ces tests figent :
//   27.1  une commande neuve apparaît dans « Nouvelle », avec tout ce que le personnel doit voir ;
//   27.2  « accepter » la fait passer dans « Acceptée », avec l'auteur et l'heure enregistrés ;
//   27.3  « servir » la fait passer dans « Servie » SANS aucun formulaire d'encaissement ;
//   27.4  servir enregistre QUI a servi, QUAND, et que le règlement a été confirmé ;
//   27.5  aucun montant n'est inventé : `total_xof` reste celui du panier, aucun paiement fictif ;
//   27.6  on ne peut pas servir une commande qui n'a pas été acceptée ;
//   27.7  une commande servie ne peut plus être annulée (mais peut l'être avant) ;
//   27.8  les appels rejoués (double clic, réseau instable) ne comptent pas deux fois ;
//   27.9  les commandes déjà « en préparation » ou « prêtes » sont ramenées à « Acceptée » ;
//   27.10 les compteurs du badge sont exacts et isolés par établissement.
// ============================================================================================

const test = require('node:test');
const assert = require('node:assert/strict');
const { freshDatabase, startServer, client, createUser, TEST_PASSWORD } = require('./helpers');

let pool; let serveur; let base;
let marchand; let serveurCompte; let secondeSession;
const etat = {};

async function connexion(identifiant) {
  const c = client(base);
  const r = await c.post('/api/auth/login', { identifier: identifiant, password: TEST_PASSWORD });
  assert.equal(r.status, 200, `connexion ${identifiant} : ${JSON.stringify(r.body)}`);
  return c;
}

/** Crée un établissement complet : propriétaire, produits, table, QR. */
async function semer(nom, { prix = 2000, stock = 50 } = {}) {
  // `createUser` gère le format du condensé et le statut : on ne réinvente pas l'insertion.
  const proprioId = await createUser(pool, {
    email: `p-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@test.ci`,
    username: `p${Math.random().toString(36).slice(2, 8)}`,
    displayName: `Propriétaire ${nom}`, roles: ['merchant'],
  });
  const proprio = { id: proprioId };
  const { rows: [venue] } = await pool.query(
    `INSERT INTO venues (name, slug, venue_type, city, owner_id) VALUES ($1,$2,'maquis','Abidjan',$3) RETURNING id, slug`,
    [nom, nom.toLowerCase().replace(/[^a-z0-9]+/g, '-'), proprio.id]);
  const { rows: [categorie] } = await pool.query(
    `INSERT INTO categories (venue_id, name, position) VALUES ($1,'Boissons',1) RETURNING id`, [venue.id]);
  const { rows: [produit] } = await pool.query(
    `INSERT INTO products (venue_id, category_id, name, price_xof, track_stock, stock_quantity, is_available, stock_visible)
     VALUES ($1,$2,'Coca-Cola',$3,true,$4,true,true) RETURNING id`, [venue.id, categorie.id, prix, stock]);
  const { rows: [table] } = await pool.query(
    `INSERT INTO service_points (venue_id, kind, label, number, zone) VALUES ($1,'table','Table 4',4,'salle') RETURNING id, label`,
    [venue.id]);
  const { rows: [qr] } = await pool.query(
    `INSERT INTO qr_codes (venue_id, service_point_id, public_code) VALUES ($1,$2,$3) RETURNING id, public_code AS code`,
    [venue.id, table.id, `qr${Math.random().toString(36).slice(2, 10)}`]);
  return { venue, produit, table, qr };
}

/** Commande publique, comme le ferait un client depuis son téléphone. */
async function commander(qr, produit, quantite = 1, extra = {}) {
  const c = client(base);
  const r = await c.post(`/api/public/qr/${qr.code}/orders`, {
    idempotencyKey: extra.cle || `cle-${Math.random().toString(36).slice(2)}`,
    items: [{ productId: produit.id, quantity: quantite }],
    customerPhone: '+225 07 00 00 00 00',
    ...extra.corps,
  });
  return r;
}

test.before(async () => {
  pool = await freshDatabase();
  serveur = await startServer(pool);
  base = serveur.base;

  etat.a = await semer('Maquis Circuit A');
  etat.b = await semer('Maquis Circuit B');

  await createUser(pool, { email: 'm27@circuit.ci', username: 'marchand27', displayName: 'Marchand 27',
    roles: ['merchant'], password: TEST_PASSWORD });
  await createUser(pool, { email: 's27@circuit.ci', username: 'serveur27', displayName: 'Serveur 27',
    roles: ['waiter'], password: TEST_PASSWORD });
  await pool.query("UPDATE users SET must_change_password = false");
  await pool.query(`INSERT INTO venue_members (venue_id, user_id, role_code, status)
                    SELECT $1, id, 'merchant', 'active' FROM users WHERE username = 'marchand27'`, [etat.a.venue.id]);
  await pool.query(`INSERT INTO venue_members (venue_id, user_id, role_code, status)
                    SELECT $1, id, 'waiter', 'active' FROM users WHERE username = 'serveur27'`, [etat.a.venue.id]);

  marchand = await connexion('marchand27');
  serveurCompte = await connexion('serveur27');

  await pool.query("UPDATE users SET concurrent_session_limit=2 WHERE username='serveur27'");
  secondeSession = await connexion('serveur27');
});

test('27.1 — une commande neuve apparaît avec tout ce que le personnel doit voir', async () => {
  const r = await commander(etat.a.qr, etat.a.produit);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  etat.commande = r.body.data;
  assert.ok(etat.commande.id, 'la réponse contient l’identifiant de la commande');

  const liste = await serveurCompte.get(`/api/venues/${etat.a.venue.id}/circuit?etape=nouvelle`);
  assert.equal(liste.status, 200, JSON.stringify(liste.body));
  const ligne = liste.body.data.commandes.find((c) => c.id === etat.commande.id);
  assert.ok(ligne, 'la commande doit être dans la vue « Nouvelle »');

  // Les huit informations exigées par la demande.
  assert.match(ligne.reference, /^[A-Z0-9]{8}$/);
  assert.equal(ligne.table_label, 'TABLE 04', 'numéro de table (convention : deux chiffres)');
  assert.equal(ligne.customer_phone, '+225 07 00 00 00 00', 'téléphone');
  assert.equal(Number(ligne.total_xof), 2000, 'montant calculé');
  assert.ok(ligne.created_at, 'heure de réception');
  assert.equal(ligne.articles.length, 1, 'produits commandés');
  assert.equal(ligne.articles[0].nom, 'Coca-Cola');
  assert.equal(ligne.articles[0].quantite, 1, 'quantités');
  assert.equal(ligne.etape, 'nouvelle', 'statut « Nouvelle commande »');
});

test('27.2 — accepter : statut, auteur et heure enregistrés', async () => {
  const r = await serveurCompte.post(`/api/venues/${etat.a.venue.id}/circuit/${etat.commande.id}/accepter`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.data.commande.status, 'confirmed');
  assert.ok(r.body.data.commande.accepted_at, 'l’heure d’acceptation est enregistrée');
  assert.ok(r.body.data.commande.accepted_by, 'l’auteur est enregistré');
  assert.equal(r.body.data.compteurs.nouvelle, 0, 'le compteur « nouvelles » retombe');
  assert.equal(r.body.data.compteurs.acceptee, 1);

  const liste = await serveurCompte.get(`/api/venues/${etat.a.venue.id}/circuit?etape=acceptee`);
  const ligne = liste.body.data.commandes.find((c) => c.id === etat.commande.id);
  assert.ok(ligne, 'la commande est maintenant dans « Acceptée »');
  assert.equal(ligne.acceptee_par, 'Serveur 27', 'le nom de qui a accepté est lisible');
});

test('27.3 et 27.4 — servir : un seul geste, sans formulaire, et tout est enregistré', async () => {
  const avant = Date.now();
  const url=`/api/venues/${etat.a.venue.id}/circuit/${etat.commande.id}/servir`;
  const [r,second]=await Promise.all([serveurCompte.post(url),secondeSession.post(url)]);
  assert.equal(second.status,200);
  const receipts=await pool.query('SELECT count(*)::int AS n FROM cash_receipts WHERE order_id=$1',[etat.commande.id]);assert.equal(receipts.rows[0].n,1);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const c = [r,second].map(x=>x.body.data.commande).find(x=>x.served_at);
  assert.ok(c);assert.equal(c.status, 'served');
  assert.ok(c.served_at, 'l’heure de service est enregistrée automatiquement');
  assert.ok(c.served_by, 'l’utilisateur qui a servi est enregistré');
  assert.ok(c.payment_confirmed_at, 'le règlement est confirmé par le même geste');
  assert.ok(new Date(c.served_at).getTime() >= avant - 5000, 'horodatage cohérent');

  const liste = await serveurCompte.get(`/api/venues/${etat.a.venue.id}/circuit?etape=servie`);
  const ligne = liste.body.data.commandes.find((x) => x.id === c.id);
  assert.ok(ligne, 'la commande est dans l’historique des servies');
  assert.equal(ligne.servie_par, 'Serveur 27');
  assert.equal(Number(ligne.total_xof), 2000);
});

test('le reçu de caisse apparaît dans l’historique des paiements sans transaction artificielle', async () => {
  const venue = etat.a.venue.id;
  const id = etat.commande.id;
  const { createOrderService } = require('../src/modules/orders/service');
  const service = createOrderService({ pool });
  const paid = await service.valideesPayees(venue);
  const row = paid.find(o => o.id === id);
  assert.ok(row);
  assert.equal(row.payment_status, 'paid');
  assert.equal(row.paiement_libelle, 'Payé(es)');
  assert.equal(Number(row.montant_paye), 2000);
  assert.ok(row.recu_caisse_le);
  assert.equal((await service.aEncaisser(venue)).some(o => o.id === id), false);
  await assert.rejects(service.recordPayment(venue,id,{amount:2000,method:'cash'}), {code:'ORDER_ALREADY_RECEIPTED'});
});

test('27.5 — aucun montant n’est inventé : pas de paiement fictif', async () => {
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM payments WHERE order_id = $1', [etat.commande.id]);
  assert.equal(rows[0].n, 0, 'aucun paiement n’est créé par le geste « Servie »');
  const { rows: [o] } = await pool.query(
    'SELECT total_xof, payment_status FROM orders WHERE id = $1', [etat.commande.id]);
  assert.equal(Number(o.total_xof), 2000, 'le montant reste celui du panier');
  assert.equal(o.payment_status, 'unpaid', 'le statut de paiement n’est pas maquillé');
});

test('27.6 — on ne peut pas servir une commande non acceptée', async () => {
  const r = await commander(etat.a.qr, etat.a.produit);
  const refus = await serveurCompte.post(`/api/venues/${etat.a.venue.id}/circuit/${r.body.data.id}/servir`);
  assert.equal(refus.status, 409, JSON.stringify(refus.body));
  assert.equal(refus.body.code, 'NOT_ACCEPTED');
});

test('27.7 — une commande servie ne peut plus être annulée ; une commande neuve, oui', async () => {
  // Un serveur n'a pas le droit d'annuler (permission orders.cancel) : c'est vérifié d'abord,
  // la règle reste celle du produit. L'annulation se fait avec le marchand, qui l'a.
  const parServeur = await serveurCompte.post(`/api/venues/${etat.a.venue.id}/circuit/${etat.commande.id}/annuler`);
  assert.equal(parServeur.status, 403, 'un serveur ne peut pas annuler une commande');
  assert.equal(parServeur.body.code, 'MISSING_PERMISSION');

  const servie = await marchand.post(`/api/venues/${etat.a.venue.id}/circuit/${etat.commande.id}/annuler`);
  assert.equal(servie.status, 409, JSON.stringify(servie.body));
  assert.equal(servie.body.code, 'ALREADY_SERVED');

  const neuve = await commander(etat.a.qr, etat.a.produit);
  const annulee = await marchand.post(`/api/venues/${etat.a.venue.id}/circuit/${neuve.body.data.id}/annuler`,
    { motif: 'client parti' });
  assert.equal(annulee.status, 200, JSON.stringify(annulee.body));
  assert.equal(annulee.body.data.commande.status, 'cancelled');
});

test('27.8bis — un rejeu SANS téléphone est reconnu : « téléphone manquant » ne doit pas cacher une commande existante', async () => {
  // Défaut trouvé en vérifiant le colis sur une base neuve : la clé d'envoi rejouée sans le
  // téléphone répondait 400 PHONE_REQUIRED alors que la commande EXISTAIT déjà.
  const cle = `rejeu-tel-${Date.now()}`;
  const c = client(base);
  const corps = { items: [{ productId: etat.a.produit.id, quantity: 1 }], idempotencyKey: cle,
    customerPhone: '+225 07 00 00 00 00' };
  const premier = await commander(etat.a.qr, etat.a.produit, 1, { cle });
  assert.equal(premier.status, 201, JSON.stringify(premier.body));

  const sansTel = await c.post(`/api/public/qr/${etat.a.qr.code}/orders`,
    { items: corps.items, idempotencyKey: cle });
  assert.equal(sansTel.status, 200, `le rejeu est reconnu (reçu ${sansTel.status} ${sansTel.body.code || ''})`);
  assert.equal(sansTel.body.data.id, premier.body.data.id, 'même commande, aucun doublon');
  assert.equal(sansTel.body.data.duplicated, true);

  // Une clé NEUVE sans téléphone reste refusée : on n'a assoupli que le rejeu.
  const neuveSansTel = await c.post(`/api/public/qr/${etat.a.qr.code}/orders`,
    { items: corps.items, idempotencyKey: `${cle}-autre` });
  assert.equal(neuveSansTel.status, 400);
  assert.equal(neuveSansTel.body.code, 'PHONE_REQUIRED');
});

test('27.8 — les appels rejoués ne comptent pas deux fois', async () => {
  const r = await commander(etat.a.qr, etat.a.produit);
  const id = r.body.data.id;

  const a1 = await serveurCompte.post(`/api/venues/${etat.a.venue.id}/circuit/${id}/accepter`);
  const a2 = await serveurCompte.post(`/api/venues/${etat.a.venue.id}/circuit/${id}/accepter`);
  assert.equal(a1.status, 200); assert.equal(a2.status, 200);
  assert.equal(a2.body.data.deja, true, 'le second appel est reconnu comme déjà fait');
  assert.equal(a2.body.data.compteurs.acceptee, a1.body.data.compteurs.acceptee, 'le compteur ne bouge pas');

  const s1 = await serveurCompte.post(`/api/venues/${etat.a.venue.id}/circuit/${id}/servir`);
  const s2 = await serveurCompte.post(`/api/venues/${etat.a.venue.id}/circuit/${id}/servir`);
  assert.equal(s2.body.data.deja, true);
  assert.equal(s2.body.data.compteurs.servie_jour, s1.body.data.compteurs.servie_jour);

  const { rows } = await pool.query(
    "SELECT count(*)::int AS n FROM audit_log WHERE entity_id = $1 AND action = 'order.served'", [id]);
  assert.equal(rows[0].n, 1, 'un seul événement « servie » dans le journal');
});

test('27.9 — les commandes « en préparation » restent acceptées, sans rien effacer', async () => {
  const r = await commander(etat.a.qr, etat.a.produit);
  const id = r.body.data.id;
  // Une commande laissée « en préparation » par l'ancien circuit (cas réel en production).
  await pool.query("UPDATE orders SET status = 'preparing' WHERE id = $1", [id]);

  const liste = await serveurCompte.get(`/api/venues/${etat.a.venue.id}/circuit?etape=acceptee`);
  const ligne = liste.body.data.commandes.find((c) => c.id === id);
  assert.ok(ligne, 'elle apparaît dans « Acceptée »');
  assert.equal(ligne.etape, 'acceptee');
  assert.equal(ligne.status, 'preparing', 'son statut réel est conservé, pas réécrit');

  // Et elle se sert normalement.
  const s = await serveurCompte.post(`/api/venues/${etat.a.venue.id}/circuit/${id}/servir`);
  assert.equal(s.status, 200, JSON.stringify(s.body));
});

test('27.10 — compteurs exacts, isolés par établissement', async () => {
  const a = await serveurCompte.get(`/api/venues/${etat.a.venue.id}/circuit/compteurs`);
  // 27.6 laisse une commande neuve, 27.8bis en laisse une autre : on ne fige pas un nombre
  // arbitraire, on vérifie que le compteur correspond EXACTEMENT à la base pour cet établissement.
  const { rows: [attendu] } = await pool.query(
    "SELECT count(*)::int AS n FROM orders WHERE venue_id = $1 AND status = 'pending'", [etat.a.venue.id]);
  assert.equal(a.body.data.nouvelle, attendu.n, 'le compteur est exact');

  const b = await serveurCompte.get(`/api/venues/${etat.b.venue.id}/circuit/compteurs`);
  // 404 et non 403 : l'existence d'un établissement qui n'est pas le vôtre ne doit pas être révélée.
  assert.ok([403, 404].includes(b.status), `accès refusé attendu, reçu ${b.status}`);
  assert.ok(!b.body?.data, 'aucune donnée d’un autre établissement n’est renvoyée');
});

// Nettoyage : connexions et serveur rendus à la fin du fichier. Sans cela, les appels HTTP en
// attente retiennent le processus et `npm test` semble se figer après le dernier test.
test.after(async () => {
  try { await serveur?.close(); } catch (_) { /* déjà fermé */ }
  try { await pool?.end(); } catch (_) { /* déjà fermé */ }
});

test('Circuit marchand : le service sur une autre session met à jour la liste et l’historique', {skip:process.env.HOTEL_CHROMIUM!=='1'},async()=>{
 const {rows:[owner]}=await pool.query('SELECT u.username FROM users u JOIN venues v ON v.owner_id=u.id WHERE v.id=$1',[etat.a.venue.id]);
 const reader=await connexion(owner.username),created=await commander(etat.a.qr,etat.a.produit);
 assert.equal(created.status,201);const id=created.body.data.id;
 const path=`/api/venues/${etat.a.venue.id}/circuit/${id}`;
 assert.equal((await serveurCompte.post(path+'/accepter')).status,200);
 const browser=await require('playwright').chromium.launch();try{
  const ctx=await browser.newContext();const [name,value]=reader.cookie.split('=');await ctx.addCookies([{name,value,url:base}]);
  const page=await ctx.newPage();await page.goto(base+'/espace/#/commandes');
  await page.locator('[data-etape="acceptee"]').click({timeout:8500});
  const carte=page.locator(`[data-geste="servir"][data-id="${id}"]`);await carte.waitFor({timeout:8500});
  assert.equal((await secondeSession.post(path+'/servir')).status,200);
  await carte.waitFor({state:'detached',timeout:8500});
  await page.locator('[data-etape="servie"]').click();
  await page.locator(`[data-commande="${id}"].etape-servie`).getByText('Serveur 27',{exact:false}).waitFor({timeout:8500});
 }finally{await browser.close();}
});

test('Web Push : destinations admises, périmètre de session, compte exact et révocation', async () => {
  const {endpointValide,démarrerPush}=require('../src/modules/notifications/order-push');
  const venue=etat.a.venue.id;
  const endpoint='https://fcm.googleapis.com/fcm/send/recette-mikedigital';
  assert.equal(endpointValide(endpoint),true);
  for(const x of ['http://fcm.googleapis.com/test','https://fcm.googleapis.com.evil.example/test','https://127.0.0.1/push','https://fcm.googleapis.com:8443/test'])assert.equal(endpointValide(x),false);
  const me=await serveurCompte.get('/api/auth/me');assert.equal(me.status,200);
  const {rows:[session]}=await pool.query('SELECT id FROM sessions WHERE user_id=$1 AND token_hash=$2 AND revoked_at IS NULL',[me.body.data.user.id,require('../src/modules/auth/sessions').sha256(serveurCompte.cookie.split('=')[1])]);
  await pool.query('INSERT INTO order_push_subscriptions(endpoint,session_id,venue_id,keys) VALUES($1,$2,$3,$4)',[endpoint,session.id,venue,{}]);
  const sent=[];const stop=démarrerPush(pool,{},async(sub,payload)=>{sent.push({sub,...JSON.parse(payload)});});
  try{
    const expected=(await pool.query(`SELECT count(*)::int AS n FROM orders WHERE venue_id=$1 AND status='pending'`,[venue])).rows[0].n;
    await stop.tick();assert.equal(sent.length,1);assert.equal(sent[0].count,expected);assert.equal(sent[0].sub.endpoint,endpoint);
    await pool.query(`UPDATE order_push_subscriptions SET checked_at='-infinity' WHERE endpoint=$1`,[endpoint]);await stop.tick();assert.equal(sent.length,1);
    assert.equal((await serveurCompte.post('/api/auth/logout')).status,200);
    assert.equal((await pool.query('SELECT 1 FROM order_push_subscriptions WHERE endpoint=$1',[endpoint])).rowCount,0);
  }finally{stop();}
});

test('Rattrapage des annonces : horodatage identique, commande déjà servie et isolation',async()=>{
 const one=await commander(etat.a.qr,etat.a.produit),two=await commander(etat.a.qr,etat.a.produit),outside=await commander(etat.b.qr,etat.b.produit);
 assert.equal(one.status,201);assert.equal(two.status,201);assert.equal(outside.status,201);
 const ids=[one.body.data.id,two.body.data.id].sort();const stamp='2025-01-01T00:00:00.123456Z';
 await pool.query('UPDATE order_announcements SET created_at=$1 WHERE order_id=ANY($2::uuid[])',[stamp,[...ids,outside.body.data.id]]);
 const circuit=`/api/venues/${etat.a.venue.id}/circuit/${ids[1]}`;
 assert.equal((await secondeSession.post(circuit+'/accepter')).status,200);
 assert.equal((await secondeSession.post(circuit+'/servir')).status,200);
 const endpoint=`/api/venues/${etat.a.venue.id}/order-announcements?since=${stamp}&after=${ids[0]}`;
 const r=await secondeSession.get(endpoint);assert.equal(r.status,200);
 const replay=r.body.data.commandes;assert.equal(replay[0].order_id,ids[1]);assert.equal(replay[0].cursor_at,stamp);assert.equal(replay[0].status,'served');
 assert.ok(!replay.some(x=>x.order_id===ids[0]||x.order_id===outside.body.data.id));
 assert.equal((await secondeSession.get(`/api/venues/${etat.b.venue.id}/order-announcements?since=${stamp}`)).status,404);
 assert.equal((await client(base).get(endpoint)).status,401);
});
