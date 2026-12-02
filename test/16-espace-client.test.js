'use strict';

// Phase 6 — espace client, testé sur l'API réelle (deux établissements, plusieurs tables).
//
// Ce fichier couvre les règles qui doivent tenir même si l'interface était remplacée :
//   parcours public (table imposée par le QR), jeton de suivi distinct du numéro, impossibilité de
//   lire la commande d'autrui, mise à jour du suivi, annulation (directe / demande / refus),
//   paiement (choix seul, jamais de confirmation simulée), commandes multiples sur une table,
//   cloisonnement entre établissements, et compatibilité du contrat public existant.
//
// La recette NAVIGATEUR (Chromium, iPhone + Android émulés) est dans /home/user/recette/phase6 :
// elle vérifie l'interface elle-même (photos, panier, récupération après coupure réseau, etc.).

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
process.env.PUBLIC_BASE_URL = 'https://mikedigital.com';
const { freshDatabase, startServer, client, createUser, TEST_PASSWORD } = require('./helpers');

let pool; let serveur; let base;
let venueA; let venueB;
let marchandA; let marchandB; let serveurA; let serveuseB;
let tableA1; let tableA2; let tableB1;
let qrA1; let qrA2; let qrB1;
let produitA; let produitA2; let produitB; let produitEpuise;

const jeton = () => crypto.randomUUID();

async function connexion(identifiant) {
  const c = client(base);
  const r = await c.post('/api/auth/login', { identifier: identifiant, password: TEST_PASSWORD });
  assert.equal(r.status, 200, `connexion ${identifiant} : ${JSON.stringify(r.body)}`);
  return c;
}

/** Avance une commande par les routes réelles du personnel (phase 5). */
async function avancer(compte, numero, statuts) {
  if (statuts.includes('confirmed')) {
    const r = await compte.post(`/api/venues/${numero.venue || venueA}/orders/${numero.numero}/accepter`, {});
    assert.equal(r.status, 200, JSON.stringify(r.body));
  }
  for (const statut of statuts.filter((st) => st !== 'confirmed')) {
    const route = { preparing: 'preparer', ready: 'prete', served: 'servie' }[statut];
    const r = await compte.post(`/api/venues/${numero.venue || venueA}/orders/${numero.numero}/${route}`, {});
    assert.equal(r.status, 200, `${statut} : ${JSON.stringify(r.body)}`);
  }
}

async function commander(code, produits, extra = {}) {
  return client(base).post(`/api/public/qr/${code}/orders`, { customerPhone: '+225 07 00 00 00 00',
    items: produits, idempotencyKey: jeton(), ...extra,
  });
}

test.before(async () => {
  pool = await freshDatabase();
  serveur = await startServer(pool);
  base = serveur.base;

  await createUser(pool, { username: 'pdg6', displayName: 'PDG Phase 6', admin: true });

  // ---------------------------------------------------------------- établissement A
  const proprietaireA = await createUser(pool, { username: 'marchand.a6', displayName: 'Awa A', roles: ['merchant'] });
  const { rows: va } = await pool.query(
    `INSERT INTO venues (name, slug, venue_type, owner_id, city, status, phone, theme)
     VALUES ('Maquis A Phase 6', 'maquis-a6', 'maquis', $1, 'Abidjan', 'active', '0709000001', 'vert_blanc') RETURNING id`,
    [proprietaireA]);
  venueA = va[0].id;
  await pool.query(`INSERT INTO venue_members (venue_id, user_id, role_code) VALUES ($1,$2,'merchant')`, [venueA, proprietaireA]);
  const serveurIdA = await createUser(pool, { username: 'serveur.a6', displayName: 'Serveur A6', roles: ['waiter'] });
  await pool.query(`INSERT INTO venue_members (venue_id, user_id, role_code) VALUES ($1,$2,'waiter')`, [venueA, serveurIdA]);

  // ---------------------------------------------------------------- établissement B
  const proprietaireB = await createUser(pool, { username: 'marchand.b6', displayName: 'Bakary B', roles: ['merchant'] });
  const { rows: vb } = await pool.query(
    `INSERT INTO venues (name, slug, venue_type, owner_id, city, status, phone, theme)
     VALUES ('Resto B Phase 6', 'resto-b6', 'restaurant', $1, 'Abidjan', 'active', '0709000002', 'noir_or') RETURNING id`,
    [proprietaireB]);
  venueB = vb[0].id;
  await pool.query(`INSERT INTO venue_members (venue_id, user_id, role_code) VALUES ($1,$2,'merchant')`, [venueB, proprietaireB]);
  const serveuseIdB = await createUser(pool, { username: 'serveuse.b6', displayName: 'Serveuse B6', roles: ['waitress'] });
  await pool.query(`INSERT INTO venue_members (venue_id, user_id, role_code) VALUES ($1,$2,'waitress')`, [venueB, serveuseIdB]);

  marchandA = await connexion('marchand.a6');
  marchandB = await connexion('marchand.b6');
  serveurA = await connexion('serveur.a6');
  serveuseB = await connexion('serveuse.b6');

  // ---------------------------------------------------------------- tables, QR, produits
  tableA1 = (await marchandA.post(`/api/venues/${venueA}/tables`, { number: 1, label: 'Table 1', seats: 4 })).body.data;
  tableA2 = (await marchandA.post(`/api/venues/${venueA}/tables`, { number: 2, label: 'Terrasse', seats: 6 })).body.data;
  tableB1 = (await marchandB.post(`/api/venues/${venueB}/tables`, { number: 1, label: 'Table 1', seats: 2 })).body.data;
  qrA1 = (await marchandA.post(`/api/venues/${venueA}/tables/${tableA1.id}/qr-code`, {})).body.data.public_code;
  qrA2 = (await marchandA.post(`/api/venues/${venueA}/tables/${tableA2.id}/qr-code`, {})).body.data.public_code;
  qrB1 = (await marchandB.post(`/api/venues/${venueB}/tables/${tableB1.id}/qr-code`, {})).body.data.public_code;

  produitA = (await marchandA.post(`/api/venues/${venueA}/products`, { name: 'Poulet braisé', price: 5000 })).body.data;
  produitA2 = (await marchandA.post(`/api/venues/${venueA}/products`, { name: 'Attiéké', price: 1500 })).body.data;
  produitB = (await marchandB.post(`/api/venues/${venueB}/products`, { name: 'Poisson braisé', price: 6000 })).body.data;
  produitEpuise = (await marchandA.post(`/api/venues/${venueA}/products`, {
    name: 'Plat du jour épuisé', price: 1000 })).body.data;
  // Le vocabulaire exact du service marchand est vérifié au test 16.1 ; sinon on force l'épuisement
  // par la base, ce qui revient au même pour le comportement testé.
  await pool.query(`UPDATE products SET track_stock = true, stock_quantity = 0 WHERE id = $1`, [produitEpuise.id]);
});

test.after(async () => { await serveur.close(); await pool.end(); });

// =================================================================== parcours public

test('16.1 — le parcours public donne l’établissement, le thème, la table du QR et le menu', async () => {
  await pool.query(`UPDATE venues SET logo_url = 'https://exemple.test/logo.png', cover_url = 'https://exemple.test/cover.png' WHERE id = $1`, [venueA]);
  const r = await client(base).get(`/api/public/qr/${qrA1}`);
  assert.equal(r.status, 200);
  const d = r.body.data;
  assert.equal(d.venue.name, 'Maquis A Phase 6');
  assert.equal(d.venue.theme, 'vert_blanc');
  assert.equal(d.venue.logoUrl, 'https://exemple.test/logo.png');
  assert.equal(d.venue.coverUrl, 'https://exemple.test/cover.png');
  assert.equal(d.table.label, 'Table 01');
  assert.equal(d.table.locked, true);
  const noms = d.categories.flatMap((c) => c.products.map((p) => p.name));
  assert.ok(noms.includes('Poulet braisé') && noms.includes('Attiéké'));
  assert.ok(!noms.includes('Poisson braisé'), 'le menu ne contient jamais les produits d’un autre établissement');
  const epuise = d.categories.flatMap((c) => c.products).find((p) => p.name === 'Plat du jour épuisé');
  assert.equal(epuise.available, false, 'un produit sans stock est signalé indisponible');
  assert.equal(epuise.soldOut, true);
  assert.equal(epuise.price, 1000);
});

test('16.1bis — le parcours public ne propose AUCUN moyen de paiement (le règlement est au comptoir)', async () => {
  const r = await client(base).get(`/api/public/qr/${qrA1}`);
  assert.equal(r.status, 200);
  // Point 2 du cahier des charges : « le client commande, le serveur accepte, et il paie au comptoir ».
  // Le contrat public ne doit plus contenir de liste de moyens de paiement : un ancien client qui
  // l'aurait lue en dur ne peut donc plus afficher de choix.
  assert.equal(r.body.data.venue.paymentMethods, undefined,
    'la liste des moyens de paiement ne fait plus partie du contrat public');
});

test('16.2 — la table vient du QR : ni l’URL ni le corps de la requête ne peuvent la changer', async () => {
  const corps = { items: [{ productId: produitA.id, quantity: 1 }], idempotencyKey: jeton(),
    customerPhone: '+225 07 00 00 00 00',
    servicePointId: tableA2.id, tableId: tableA2.id, table: tableA2.id, tableNumber: 2 };
  const r = await client(base).post(`/api/public/qr/${qrA1}/orders?servicePointId=${tableA2.id}&table=2`, corps);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const detail = await marchandA.get(`/api/venues/${venueA}/orders/${r.body.data.reference}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.data.service_point_id, tableA1.id, 'la commande reste rattachée à la table du QR');
});

test('16.3 — un QR inconnu, remplacé ou d’une table désactivée ne donne aucun menu', async () => {
  const inconnu = await client(base).get('/api/public/qr/inexistant6');
  assert.equal(inconnu.status, 404);

  const remplace = (await marchandA.post(`/api/venues/${venueA}/tables/${tableA2.id}/qr-code`, { rotate: true })).body.data;
  const ancien = await client(base).get(`/api/public/qr/${qrA2}`);
  assert.equal(ancien.status, 404, 'un ancien QR ne donne plus accès au menu');
  qrA2actuel = remplace.public_code;
  assert.ok(qrA2actuel && qrA2actuel !== qrA2);

  await pool.query('UPDATE service_points SET is_active = false WHERE id = $1', [tableB1.id]);
  const desactivee = await client(base).get(`/api/public/qr/${qrB1}`);
  assert.equal(desactivee.status, 404);
  assert.match(desactivee.body.error, /désactivée/i);
  const commande = await commander(qrB1, [{ productId: produitB.id, quantity: 1 }]);
  assert.equal(commande.status, 404, 'aucune commande possible sur une table désactivée');
  await pool.query('UPDATE service_points SET is_active = true WHERE id = $1', [tableB1.id]);
});

test('16.4 — les prix et les disponibilités sont relus en base, jamais repris du navigateur', async () => {
  await pool.query('UPDATE products SET price_xof = 7000 WHERE id = $1', [produitA.id]);
  const r = await commander(qrA1, [{ productId: produitA.id, quantity: 2, price: 1, unitPrice: 1, lineTotal: 2 }]);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(Number(r.body.data.total), 14000, 'le total suit le prix en base, pas le prix annoncé');
  await pool.query('UPDATE products SET price_xof = 5000 WHERE id = $1', [produitA.id]);

  // Produit devenu indisponible entre l'affichage et l'envoi : refus explicite, rien n'est créé.
  await pool.query('UPDATE products SET is_available = false WHERE id = $1', [produitA2.id]);
  const indispo = await commander(qrA1, [{ productId: produitA2.id, quantity: 1 }]);
  assert.equal(indispo.status, 409);
  assert.equal(indispo.body.code, 'PRODUCT_UNAVAILABLE');
  await pool.query('UPDATE products SET is_available = true WHERE id = $1', [produitA2.id]);

  const stock = await commander(qrA1, [{ productId: produitEpuise.id, quantity: 2 }]);
  assert.equal(stock.status, 409);
  assert.ok(['INSUFFICIENT_STOCK', 'PRODUCT_UNAVAILABLE'].includes(stock.body.code));
});

// =================================================================== commande et suivi

test('16.5 — la commande renvoie un numéro lisible ET un jeton de suivi distinct', async () => {
  const r = await commander(qrA1, [{ productId: produitA.id, quantity: 1 }], {
    customerName: 'Client Suivi', customerPhone: '0709001122', customerNote: 'Sans piment' });
  assert.equal(r.status, 201);
  const d = r.body.data;
  assert.match(d.orderNumber, /^CMD-\d{5}$/);
  assert.ok(d.trackingToken && d.trackingToken.length >= 40, 'jeton long, non devinable');
  assert.ok(!d.trackingToken.includes(d.orderNumber), 'le jeton ne contient pas le numéro');
  assert.equal(d.trackingUrl, `/suivi/${d.trackingToken}`);
  // Le jeton est stocké haché : la base ne permet pas de le retrouver en clair.
  const { rows } = await pool.query(
    `SELECT t.token_hash FROM order_tracking_tokens t JOIN orders o ON o.id = t.order_id
      WHERE o.venue_id = $1 ORDER BY t.created_at DESC LIMIT 1`, [venueA]);
  assert.equal(rows[0].token_hash.length, 64);
  assert.notEqual(rows[0].token_hash, d.trackingToken);
});

test('16.6 — le suivi n’est lisible qu’avec le jeton, jamais avec le numéro de commande', async () => {
  const creee = await commander(qrA1, [{ productId: produitA2.id, quantity: 1 }], { customerName: 'Awa S.' });
  const { trackingToken, orderNumber } = creee.body.data;

  const avecJeton = await client(base).get(`/api/public/suivi/${trackingToken}`);
  assert.equal(avecJeton.status, 200);
  assert.equal(avecJeton.body.data.order.number, orderNumber);
  assert.equal(avecJeton.body.data.table.label, 'Table 01');

  for (const tentative of [orderNumber, orderNumber.replace('CMD-', ''), 'a'.repeat(43), 'x']) {
    const refus = await client(base).get(`/api/public/suivi/${encodeURIComponent(tentative)}`);
    assert.equal(refus.status, 404, `« ${tentative} » ne doit rien donner`);
  }

  // Le jeton d'une commande de B ne donne pas accès à la commande de A… et réciproquement.
  const creeeB = await commander(qrB1, [{ productId: produitB.id, quantity: 1 }]);
  const suiviB = await client(base).get(`/api/public/suivi/${creeeB.body.data.trackingToken}`);
  assert.equal(suiviB.status, 200);
  assert.equal(suiviB.body.data.venue.name, 'Resto B Phase 6');
  assert.equal(suiviB.body.data.order.number, creeeB.body.data.orderNumber);
});

test('16.7 — le suivi montre statuts, articles, quantités, total, paiement et historique', async () => {
  const creee = await commander(qrA1, [
    { productId: produitA.id, quantity: 2 }, { productId: produitA2.id, quantity: 3 },
  ], { customerName: 'Fatou', customerNote: 'Bien chaud' });
  const t = creee.body.data.trackingToken;

  await avancer(marchandA, { numero: creee.body.data.reference }, ['confirmed', 'preparing']);

  const r = await client(base).get(`/api/public/suivi/${t}`);
  const d = r.body.data;
  assert.equal(d.order.status, 'preparing');
  assert.equal(d.items.length, 2, JSON.stringify(d.items));
  // On vérifie par NOM : l'ordre de restitution des lignes ne doit pas décider du résultat du test.
  const parNom = Object.fromEntries(d.items.map((i) => [i.name, i]));
  assert.equal(parNom['Poulet braisé'].quantity, 2);
  assert.equal(parNom['Attiéké'].quantity, 3);
  assert.equal(parNom['Poulet braisé'].unitPrice, 5000);
  assert.equal(parNom['Attiéké'].total, 4500);
  assert.equal(Number(d.order.total), 5000 * 2 + 1500 * 3);
  assert.equal(d.order.amountDue, Number(d.order.total));
  assert.equal(d.order.paymentStatus, 'unpaid');
  const statuts = d.history.map((h) => h.status);
  // La création écrit elle-même une première ligne « pending » : l'historique complet est exposé.
  assert.equal(statuts[0], 'pending');
  assert.deepEqual(statuts.slice(1), ['confirmed', 'preparing']);
  assert.equal(d.order.customerName, 'Fatou');
  assert.ok(d.order.clientPaymentMethodLabel === '' || typeof d.order.clientPaymentMethodLabel === 'string');
});

test('16.8 — plusieurs commandes sur la même table : numéros distincts, aucune écrasée', async () => {
  const un = await commander(qrA1, [{ productId: produitA.id, quantity: 1 }]);
  const deux = await commander(qrA1, [{ productId: produitA.id, quantity: 2 }]);
  const trois = await commander(qrA1, [{ productId: produitA2.id, quantity: 1 }]);
  const numeros = [un, deux, trois].map((r) => r.body.data.orderNumber);
  assert.equal(new Set(numeros).size, 3, 'chaque commande a son propre numéro');
  const { rows } = await pool.query(
    `SELECT count(*)::int AS n FROM orders WHERE venue_id = $1 AND service_point_id = $2
      AND status NOT IN ('completed','cancelled','refused')`, [venueA, tableA1.id]);
  assert.ok(rows[0].n >= 3, 'le personnel voit toutes les commandes actives de la table');
  // Chaque suivi reste distinct.
  const suivis = await Promise.all([un, deux, trois].map((r) => client(base).get(`/api/public/suivi/${r.body.data.trackingToken}`)));
  const totaux = suivis.map((s) => Number(s.body.data.order.total));
  assert.deepEqual(totaux, [5000, 10000, 1500]);
});

test('16.9 — une clé d’envoi rejouée renvoie la même commande (protection anti-doublon)', async () => {
  const cle = jeton();
  const un = await client(base).post(`/api/public/qr/${qrA1}/orders`,
    { customerPhone: '+225 07 00 00 00 00', items: [{ productId: produitA.id, quantity: 1 }], idempotencyKey: cle });
  const deux = await client(base).post(`/api/public/qr/${qrA1}/orders`,
    { customerPhone: '+225 07 00 00 00 00', items: [{ productId: produitA.id, quantity: 1 }], idempotencyKey: cle });
  assert.equal(un.status, 201);
  assert.equal(deux.status, 200);
  assert.equal(deux.body.data.duplicated, true);
  assert.equal(deux.body.data.orderNumber, un.body.data.orderNumber);
  assert.ok(deux.body.data.trackingToken, 'le rejeu rend aussi un lien de suivi utilisable');
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM orders WHERE venue_id = $1 AND idempotency_key = $2',
    [venueA, cle]);
  assert.equal(rows[0].n, 1);

  const sansCle = await client(base).post(`/api/public/qr/${qrA1}/orders`, { customerPhone: '+225 07 00 00 00 00', items: [{ productId: produitA.id, quantity: 1 }] });
  assert.equal(sansCle.status, 400);
  assert.equal(sansCle.body.code, 'IDEMPOTENCY_KEY_REQUIRED');
});

// =================================================================== annulation

test('16.10 — une commande encore « reçue » est annulable par le client, avec motif et trace', async () => {
  const creee = await commander(qrA2recent(), [{ productId: produitA.id, quantity: 1 }]);
  const t = creee.body.data.trackingToken;
  const avant = await client(base).get(`/api/public/suivi/${t}`);
  assert.equal(avant.body.data.cancelPolicy.mode, 'direct');

  const annulation = await client(base).post(`/api/public/suivi/${t}/annulation`, { reason: 'Erreur de commande' });
  assert.equal(annulation.status, 200);
  assert.equal(annulation.body.data.cancelled, true);

  const apres = await client(base).get(`/api/public/suivi/${t}`);
  assert.equal(apres.body.data.order.status, 'cancelled');
  assert.equal(apres.body.data.order.cancelReason, 'Erreur de commande');
  assert.ok(apres.body.data.order.cancelledAt);
  assert.equal(apres.body.data.cancelPolicy.allowed, false);
  const { rows } = await pool.query(
    `SELECT h.status, h.source, h.reason, o.cancelled_at FROM order_status_history h
       JOIN orders o ON o.id = h.order_id WHERE o.id = (
         SELECT order_id FROM order_tracking_tokens WHERE token_hash = $1) AND h.status = 'cancelled'`,
    [crypto.createHash('sha256').update(t).digest('hex')]);
  assert.equal(rows.length, 1, 'l’annulation est tracée dans l’historique');
  assert.equal(rows[0].source, 'public');
  // La commande reste dans l'historique du personnel : jamais supprimée.
  const historique = await marchandA.get(`/api/venues/${venueA}/orders/historique?statut=cancelled`);
  assert.equal(historique.status, 200);
  const lignes = historique.body.data.lignes || historique.body.data.commandes || historique.body.data;
  assert.ok(Array.isArray(lignes), `forme inattendue : ${JSON.stringify(historique.body.data).slice(0, 200)}`);
  assert.ok(lignes.some((l) => l.reference === creee.body.data.reference || l.status === 'cancelled'),
    'la commande annulée reste dans l’historique du personnel');
});

const qrA2recent = () => qrA2actuel;
let qrA2actuel; // QR courant de la table 2 (il est remplacé au test 16.3)

test('16.11 — au-delà de la prise en charge, le client ne peut que DEMANDER l’annulation', async () => {
  const creee = await commander(qrA1, [{ productId: produitA.id, quantity: 1 }]);
  assert.equal(creee.status, 201, JSON.stringify(creee.body));
  const t = creee.body.data.trackingToken;
  await avancer(marchandA, { numero: creee.body.data.reference }, ['confirmed']);

  const politique = await client(base).get(`/api/public/suivi/${t}`);
  assert.equal(politique.body.data.cancelPolicy.mode, 'request');

  const demande = await client(base).post(`/api/public/suivi/${t}/annulation`, { reason: 'Je dois partir' });
  assert.equal(demande.status, 200);
  assert.equal(demande.body.data.cancelled, false);
  assert.ok(demande.body.data.request.id);
  // La commande n'a PAS été annulée par la demande.
  const apres = await client(base).get(`/api/public/suivi/${t}`);
  assert.equal(apres.body.data.order.status, 'confirmed');
  assert.ok(apres.body.data.cancelRequest, 'le client voit sa demande en attente');
  // Une seconde demande n'est pas empilée.
  const encore = await client(base).post(`/api/public/suivi/${t}/annulation`, { reason: 'Toujours là' });
  assert.equal(encore.status, 409);
  assert.equal(encore.body.code, 'CANCEL_ALREADY_REQUESTED');

  // Le personnel voit la demande et la refuse : la commande continue.
  const liste = await serveurA.get(`/api/venues/${venueA}/annulations`);
  assert.equal(liste.status, 200);
  const maDemande = liste.body.data.find((d) => d.orderId === demande.body.data.request.order_id
    || d.id === demande.body.data.request.id);
  assert.ok(maDemande, 'la demande apparaît dans la liste du personnel');
  // Un serveur peut refuser (traitement de commande) mais pas accepter (cela annule) : on vérifie
  // les deux, car chaque bouton doit correspondre à un droit réel.
  const refusServeur = await serveurA.post(`/api/venues/${venueA}/annulations/${maDemande.id}`, { decision: 'accepted' });
  assert.equal(refusServeur.status, 403, 'un serveur ne peut pas annuler lui-même une commande');
  const refus = await serveurA.post(`/api/venues/${venueA}/annulations/${maDemande.id}`, { decision: 'refused', note: 'Déjà en cuisine' });
  assert.equal(refus.status, 200, JSON.stringify(refus.body));
  const apresRefus = await client(base).get(`/api/public/suivi/${t}`);
  assert.equal(apresRefus.body.data.order.status, 'confirmed');
  assert.equal(apresRefus.body.data.cancelRequest, null);
});

test('16.12 — le personnel qui accepte une demande annule réellement la commande (trace complète)', async () => {
  const creee = await commander(qrA1, [{ productId: produitA2.id, quantity: 1 }]);
  const t = creee.body.data.trackingToken;
  await avancer(marchandA, { numero: creee.body.data.reference }, ['confirmed']);
  await client(base).post(`/api/public/suivi/${t}/annulation`, { reason: 'Changement d’avis' });
  const liste = await marchandA.get(`/api/venues/${venueA}/annulations`);
  const demande = liste.body.data.find((d) => d.reason === 'Changement d’avis');
  assert.ok(demande);
  const r = await marchandA.post(`/api/venues/${venueA}/annulations/${demande.id}`, { decision: 'accepted' });
  assert.equal(r.status, 200);
  const suivi = await client(base).get(`/api/public/suivi/${t}`);
  assert.equal(suivi.body.data.order.status, 'cancelled');
  assert.match(suivi.body.data.order.cancelReason, /Changement d’avis/);
  const { rows } = await pool.query(
    `SELECT id, decision, decided_by, decided_at FROM order_cancel_requests WHERE id = $1`, [demande.id]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].decision, 'accepted');
  assert.ok(rows[0].decided_by && rows[0].decided_at, 'la décision garde son auteur et sa date');
});

test('16.13 — une commande servie, refusée ou payée ne peut plus être annulée par le client', async () => {
  const creee = await commander(qrA1, [{ productId: produitA.id, quantity: 1 }]);
  const numero = creee.body.data.orderNumber;
  const t = creee.body.data.trackingToken;
  await avancer(marchandA, { numero: creee.body.data.reference }, ['confirmed', 'preparing', 'ready', 'served']);

  const suivi = await client(base).get(`/api/public/suivi/${t}`);
  assert.equal(suivi.body.data.order.status, 'served');
  assert.equal(suivi.body.data.cancelPolicy.allowed, false);
  assert.match(suivi.body.data.cancelPolicy.message, /servie/i);
  const refus = await client(base).post(`/api/public/suivi/${t}/annulation`, { reason: 'Trop tard' });
  assert.equal(refus.status, 409);
  assert.equal(refus.body.code, 'CANCEL_NOT_ALLOWED');
  const { rows } = await pool.query('SELECT status FROM orders WHERE venue_id = $1 AND order_number = $2',
    [venueA, Number(numero.replace('CMD-', ''))]);
  assert.equal(rows[0].status, 'served', 'la commande servie reste servie');
});

// =================================================================== paiement

test('16.14 — le client choisit un moyen de paiement, sans jamais simuler un encaissement', async () => {
  const creee = await commander(qrA1, [{ productId: produitA.id, quantity: 1 }], { paymentMethod: 'cash' });
  const t = creee.body.data.trackingToken;
  const avant = await client(base).get(`/api/public/suivi/${t}`);
  assert.equal(avant.body.data.order.clientPaymentMethod, 'cash');
  assert.equal(avant.body.data.order.clientPaymentMethodLabel, 'Espèces au comptoir');
  assert.equal(avant.body.data.order.paymentStatus, 'unpaid');
  assert.equal(avant.body.data.order.amountPaid, 0);

  const changement = await client(base).patch(`/api/public/suivi/${t}/paiement`, { method: 'mobile_money' });
  assert.equal(changement.status, 200);
  assert.equal(changement.body.data.confirmed, false, 'aucune confirmation de paiement n’est inventée');
  const apres = await client(base).get(`/api/public/suivi/${t}`);
  assert.equal(apres.body.data.order.clientPaymentMethod, 'mobile_money');
  assert.equal(apres.body.data.order.paymentStatus, 'unpaid', 'le statut de paiement ne bouge pas');

  const inconnu = await client(base).patch(`/api/public/suivi/${t}/paiement`, { method: 'wave_simule' });
  assert.equal(inconnu.status, 400);
  assert.equal(inconnu.body.code, 'PAYMENT_METHOD_INVALID');

  // Seul un encaissement réel (personne autorisée) passe la commande en « payée ».
  const encaisse = await marchandA.post(`/api/venues/${venueA}/orders/${creee.body.data.reference}/payments`,
    { amount: 5000, method: 'cash' });
  assert.equal(encaisse.status, 201, JSON.stringify(encaisse.body));
  const confirmation = await marchandA.post(`/api/venues/${venueA}/payments/${encaisse.body.data.payment.id}/confirm`, {});
  assert.equal(confirmation.status, 200, JSON.stringify(confirmation.body));
  const payee = await client(base).get(`/api/public/suivi/${t}`);
  assert.equal(payee.body.data.order.paymentStatus, 'paid');
  assert.equal(payee.body.data.order.amountDue, 0);
  assert.equal(payee.body.data.cancelPolicy.allowed, false, 'une commande payée ne s’annule pas depuis le suivi');
});

// =================================================================== cloisonnement

test('16.15 — deux établissements : menus, commandes et suivis strictement séparés', async () => {
  const menuA = await client(base).get(`/api/public/qr/${qrA1}`);
  const menuB = await client(base).get(`/api/public/qr/${qrB1}`);
  assert.equal(menuA.body.data.venue.theme, 'vert_blanc');
  assert.equal(menuB.body.data.venue.theme, 'noir_or');
  const nomsA = menuA.body.data.categories.flatMap((c) => c.products.map((p) => p.name));
  const nomsB = menuB.body.data.categories.flatMap((c) => c.products.map((p) => p.name));
  assert.ok(nomsA.includes('Poulet braisé') && !nomsA.includes('Poisson braisé'));
  assert.ok(nomsB.includes('Poisson braisé') && !nomsB.includes('Attiéké'));

  const creeeA = await commander(qrA1, [{ productId: produitA.id, quantity: 1 }]);
  const creeeB = await commander(qrB1, [{ productId: produitB.id, quantity: 1 }]);
  const { rows: ligneA } = await pool.query('SELECT venue_id FROM orders WHERE venue_id = $1 AND id = (SELECT order_id FROM order_tracking_tokens WHERE token_hash = $2)',
    [venueA, crypto.createHash('sha256').update(creeeA.body.data.trackingToken).digest('hex')]);
  assert.equal(ligneA[0].venue_id, venueA);
  void creeeB;

  // Le personnel de B ne peut pas lire ni accepter la commande de A.
  const { rows: commandeA } = await pool.query(`SELECT id, reference FROM orders WHERE venue_id = $1
    AND reference = $2`, [venueA, creeeA.body.data.orderNumber]);
  const lecture = await serveuseB.get(`/api/venues/${venueB}/orders/${commandeA[0].id}`);
  assert.equal(lecture.status, 404);
  const acceptation = await serveuseB.post(`/api/venues/${venueB}/orders/${commandeA[0].reference}/accepter`, {});
  assert.equal(acceptation.status, 404);
  // Les demandes d'annulation sont elles aussi cloisonnées.
  const demandes = await serveuseB.get(`/api/venues/${venueB}/annulations`);
  assert.equal(demandes.status, 200);
  assert.ok(demandes.body.data.every((d) => d.orderId !== commandeA[0].id));
});

test('16.16 — les droits du personnel ne changent pas : la serveuse ne gère ni la carte ni l’équipe', async () => {
  assert.equal((await serveurA.patch(`/api/merchant/venue`, { description: 'test' })).status, 403);
  assert.equal((await serveurA.get(`/api/venues/${venueA}/staff`)).status, 403);
  assert.equal((await serveurA.get(`/api/venues/${venueA}/orders/nouvelles`)).status, 200);
  assert.equal((await serveurA.get(`/api/venues/${venueA}/annulations`)).status, 200);
});

test('16.17 — un établissement fermé aux commandes refuse proprement', async () => {
  await pool.query('UPDATE venues SET ordering_enabled = false WHERE id = $1', [venueA]);
  const refus = await commander(qrA1, [{ productId: produitA.id, quantity: 1 }]);
  assert.equal(refus.status, 403);
  assert.equal(refus.body.code, 'ORDERING_CLOSED');
  await pool.query('UPDATE venues SET ordering_enabled = true WHERE id = $1', [venueA]);
});

test('16.18 — une commande vide ou sans produit valide est refusée par le serveur', async () => {
  const vide = await client(base).post(`/api/public/qr/${qrA1}/orders`, { customerPhone: '+225 07 00 00 00 00', items: [], idempotencyKey: jeton() });
  assert.equal(vide.status, 400);
  const etranger = await client(base).post(`/api/public/qr/${qrA1}/orders`,
    { customerPhone: '+225 07 00 00 00 00', items: [{ productId: produitB.id, quantity: 1 }], idempotencyKey: jeton() });
  assert.ok(etranger.status >= 400, 'un produit d’un autre établissement est refusé');
});
