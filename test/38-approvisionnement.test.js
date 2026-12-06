'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { freshDatabase, startServer, client, createUser, TEST_PASSWORD } = require('./helpers');

let pool; let serveur; let base; let marchandA; let marchandB; let serveurA;
let venueA; let venueB; let produitA; let produitNonSuivi; let fournisseurA;

async function connexion(username) {
  const c = client(base);
  const r = await c.post('/api/auth/login', { identifier: username, password: TEST_PASSWORD });
  assert.equal(r.status, 200, `connexion ${username}: ${JSON.stringify(r.body)}`);
  return c;
}

async function creerProduit(api, venueId, nom, { trackStock = true, stockQuantity = 5 } = {}) {
  const r = await api.post(`/api/venues/${venueId}/products`, {
    name: nom, price: 1250, trackStock, stockQuantity, stockVisible: true,
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.data;
}

async function creerFournisseur(nom = 'Fournisseur Lot 7') {
  const r = await marchandA.post(`/api/venues/${venueA}/suppliers`, {
    name: nom, contact: 'Aïcha Koné', phone: '+225 07 00 00 00 01',
    email: 'achats@example.ci', notes: 'Livraison chaque lundi',
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.data;
}

async function creerBon({ reference = 'BA-LOT7-001', quantity = 10, productId = produitA.id } = {}) {
  const r = await marchandA.post(`/api/venues/${venueA}/purchase-orders`, {
    supplierId: fournisseurA.id, reference, notes: 'Commande de recette',
    items: [{ productId, quantityOrdered: quantity, unitCostXof: 425 }],
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.data;
}

test.before(async () => {
  pool = await freshDatabase();
  serveur = await startServer(pool);
  base = serveur.base;

  const ownerA = await createUser(pool, { username: 'marchand.appro.a', displayName: 'Marchand Appro A', roles: ['merchant'] });
  const ownerB = await createUser(pool, { username: 'marchand.appro.b', displayName: 'Marchand Appro B', roles: ['merchant'] });
  const idServeur = await createUser(pool, { username: 'serveur.appro.a', displayName: 'Serveur Appro A', roles: ['waiter'] });
  const a = await pool.query(
    `INSERT INTO venues (name,slug,venue_type,owner_id,city,status)
     VALUES ('Établissement Appro A','appro-a-lot7','restaurant',$1,'Abidjan','active') RETURNING id`, [ownerA]);
  const b = await pool.query(
    `INSERT INTO venues (name,slug,venue_type,owner_id,city,status)
     VALUES ('Établissement Appro B','appro-b-lot7','restaurant',$1,'Abidjan','active') RETURNING id`, [ownerB]);
  venueA = a.rows[0].id; venueB = b.rows[0].id;
  await pool.query(
    `INSERT INTO venue_members (venue_id,user_id,role_code,status) VALUES
      ($1,$2,'merchant','active'),($3,$4,'merchant','active'),($1,$5,'waiter','active')`,
    [venueA, ownerA, venueB, ownerB, idServeur]);

  marchandA = await connexion('marchand.appro.a');
  marchandB = await connexion('marchand.appro.b');
  serveurA = await connexion('serveur.appro.a');
  produitA = await creerProduit(marchandA, venueA, 'Jus de gingembre Appro', { stockQuantity: 5 });
  produitNonSuivi = await creerProduit(marchandA, venueA, 'Plat sans suivi Appro', { trackStock: false, stockQuantity: 0 });
  await creerProduit(marchandB, venueB, 'Produit privé autre établissement');
  fournisseurA = await creerFournisseur();
});

test('38.0 — état du compte et chargement de l’interface d’approvisionnement dans les deux espaces', async () => {
  const etat = await marchandA.get('/api/equipe/etat');
  assert.equal(etat.status, 200, JSON.stringify(etat.body));
  assert.equal(etat.body.data.etablissement.id, venueA);
  assert.equal(etat.body.data.peut.approvisionnement, true);
  assert.equal(etat.body.data.peut.acheterStock, true);
  assert.equal(etat.body.data.peut.transfererReserve, true);

  const script = await fetch(`${base}/espace/approvisionnement.js`);
  assert.equal(script.status, 200);
  assert.match(await script.text(), /window\.APPROVISIONNEMENT/);
  for (const pagePath of ['/espace/', '/equipe/']) {
    const page = await fetch(`${base}${pagePath}`);
    assert.equal(page.status, 200, pagePath);
    const html = await page.text();
    const chargementAppro = html.indexOf('/espace/approvisionnement.js');
    const chargementApp = html.indexOf('/espace/app.js');
    assert.ok(chargementAppro >= 0 && chargementAppro < chargementApp,
      `${pagePath} charge APPROVISIONNEMENT avant l’application principale`);
  }
});

test('38.1 — réception partielle idempotente, solde de réserve et transfert de stock atomiques', async () => {
  const bon = await creerBon({ quantity: 10 });
  assert.equal(bon.status, 'draft');
  assert.equal(bon.items[0].quantityOrdered, 10);
  assert.equal(Number(bon.items[0].unitCostXof), 425);

  let stock = await pool.query('SELECT stock_quantity FROM products WHERE id=$1', [produitA.id]);
  assert.equal(stock.rows[0].stock_quantity, 5, 'créer un bon ne modifie pas le stock vendable');
  let reserve = await marchandA.get(`/api/venues/${venueA}/reserve`);
  assert.equal(reserve.status, 200, JSON.stringify(reserve.body));
  assert.equal(reserve.body.data.find((p) => p.product_id === produitA.id).reserve_quantity, 0);

  const commandee = await marchandA.post(`/api/venues/${venueA}/purchase-orders/${bon.id}/commander`, {});
  assert.equal(commandee.status, 200, JSON.stringify(commandee.body));
  assert.equal(commandee.body.data.status, 'ordered');
  assert.ok(commandee.body.data.ordered_at);
  const commandeeRejouee = await marchandA.post(`/api/venues/${venueA}/purchase-orders/${bon.id}/commander`, {});
  assert.equal(commandeeRejouee.status, 200, 'marquer une seconde fois comme commandé est sans effet');

  const reception = { idempotencyKey: 'receipt-lot7-001', items: [{ productId: produitA.id, quantity: 4 }] };
  const partielle = await marchandA.post(`/api/venues/${venueA}/purchase-orders/${bon.id}/recevoir`, reception);
  assert.equal(partielle.status, 200, JSON.stringify(partielle.body));
  assert.equal(partielle.body.data.duplicate, false);
  assert.equal(partielle.body.data.bon.status, 'partial');
  assert.equal(partielle.body.data.bon.items[0].quantityReceived, 4);

  const reprise = await marchandA.post(`/api/venues/${venueA}/purchase-orders/${bon.id}/recevoir`, reception);
  assert.equal(reprise.status, 200, JSON.stringify(reprise.body));
  assert.equal(reprise.body.data.duplicate, true, 'rejouer la même clé ne crédite pas la réserve deux fois');
  assert.equal(reprise.body.data.receiptId, partielle.body.data.receiptId);
  reserve = await marchandA.get(`/api/venues/${venueA}/reserve`);
  assert.equal(reserve.body.data.find((p) => p.product_id === produitA.id).reserve_quantity, 4);
  stock = await pool.query('SELECT stock_quantity FROM products WHERE id=$1', [produitA.id]);
  assert.equal(stock.rows[0].stock_quantity, 5);

  const fin = await marchandA.post(`/api/venues/${venueA}/purchase-orders/${bon.id}/recevoir`, {
    idempotencyKey: 'receipt-lot7-002', items: [{ productId: produitA.id, quantity: 6 }],
  });
  assert.equal(fin.status, 200, JSON.stringify(fin.body));
  assert.equal(fin.body.data.bon.status, 'received');
  assert.ok(fin.body.data.bon.received_at);
  assert.equal(fin.body.data.bon.items[0].quantityReceived, 10);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM purchase_receipts WHERE purchase_order_id=$1', [bon.id])).rows[0].n, 2);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM purchase_receipt_items')).rows[0].n, 2);

  const transfer = await marchandA.post(`/api/venues/${venueA}/reserve/${produitA.id}/transferts`, { quantity: 7 });
  assert.equal(transfer.status, 201, JSON.stringify(transfer.body));
  assert.deepEqual({ reserveBefore: transfer.body.data.reserveBefore, reserveAfter: transfer.body.data.reserveAfter,
    salesBefore: transfer.body.data.salesBefore, salesAfter: transfer.body.data.salesAfter },
  { reserveBefore: 10, reserveAfter: 3, salesBefore: 5, salesAfter: 12 });
  const impossible = await marchandA.post(`/api/venues/${venueA}/reserve/${produitA.id}/transferts`, { quantity: 4 });
  assert.equal(impossible.status, 409);
  assert.equal(impossible.body.code, 'RESERVE_INSUFFICIENT');

  const etat = await marchandA.get(`/api/venues/${venueA}/reserve`);
  const ligne = etat.body.data.find((p) => p.product_id === produitA.id);
  assert.equal(ligne.reserve_quantity, 3);
  assert.equal(ligne.sales_quantity, 12);
  const movements = await marchandA.get(`/api/venues/${venueA}/reserve/mouvements?productId=${produitA.id}`);
  assert.equal(movements.status, 200);
  assert.equal(movements.body.data.length, 3, 'deux réceptions et un transfert sont historisés');
  assert.deepEqual(movements.body.data.map((m) => m.reason).sort(), ['purchase','purchase','transfer_to_sales']);
  const stockMoves = await pool.query(
    `SELECT delta,reason,quantite_avant,quantite_apres FROM stock_movements WHERE venue_id=$1 AND product_id=$2`,
    [venueA, produitA.id]);
  assert.equal(stockMoves.rows.length, 1, 'le mouvement vendable est distinct des réceptions en réserve');
  assert.deepEqual(stockMoves.rows[0], { delta: 7, reason: 'restock', quantite_avant: 5, quantite_apres: 12 });
  const audit = await pool.query(
    `SELECT count(*)::int AS n FROM audit_log WHERE venue_id=$1 AND action IN
      ('supplier.created','purchase_order.created','purchase_order.ordered','purchase_order.received','stock.reserve_transferred')`, [venueA]);
  assert.equal(audit.rows[0].n, 6, 'le service écrit aussi deux réceptions distinctes dans l’audit');
});

test('38.2 — isolation, droits dédiés et validation des fournisseurs/achats', async () => {
  const horsPerimetre = await marchandB.get(`/api/venues/${venueA}/suppliers`);
  assert.equal(horsPerimetre.status, 404, 'un autre marchand ne découvre pas les fournisseurs');
  const horsPerimetreBon = await marchandB.get(`/api/venues/${venueA}/purchase-orders`);
  assert.equal(horsPerimetreBon.status, 404);
  const serveurInterdit = await serveurA.post(`/api/venues/${venueA}/suppliers`, { name: 'Tentative serveur' });
  assert.equal(serveurInterdit.status, 403);
  assert.equal(serveurInterdit.body.code, 'MISSING_PERMISSION');
  const sansSession = await client(base).get(`/api/venues/${venueA}/suppliers`);
  assert.equal(sansSession.status, 401);

  for (const [payload, code] of [
    [{ name: 'x' }, 'SUPPLIER_NAME'],
    [{ name: 'Fournisseur invalide', email: 'pas-une-adresse' }, 'SUPPLIER_EMAIL'],
    [{ name: 'Téléphone invalide', phone: 'abc' }, 'SUPPLIER_PHONE'],
  ]) {
    const invalide = await marchandA.post(`/api/venues/${venueA}/suppliers`, payload);
    assert.equal(invalide.status, 400, JSON.stringify(invalide.body));
    assert.equal(invalide.body.code, code);
  }
  const autre = await creerFournisseur('Fournisseur Archives');
  const archive = await marchandA.post(`/api/venues/${venueA}/suppliers/${autre.id}/archive`, {});
  assert.equal(archive.status, 200);
  assert.equal(archive.body.data.status, 'archived');
  const avecArchives = await marchandA.get(`/api/venues/${venueA}/suppliers?archives=1`);
  assert.ok(avecArchives.body.data.some((s) => s.id === autre.id && s.status === 'archived'));
  const orderFournisseurArchive = await marchandA.post(`/api/venues/${venueA}/purchase-orders`, {
    supplierId: autre.id, reference: 'BA-ARCHIVE-01', items: [{ productId: produitA.id, quantityOrdered: 1 }],
  });
  assert.equal(orderFournisseurArchive.status, 404);

  const mauvaisProduit = await marchandA.post(`/api/venues/${venueA}/purchase-orders`, {
    supplierId: fournisseurA.id, reference: 'BA-NON-SUIVI',
    items: [{ productId: produitNonSuivi.id, quantityOrdered: 1 }],
  });
  assert.equal(mauvaisProduit.status, 409);
  assert.equal(mauvaisProduit.body.code, 'STOCK_NOT_TRACKED');
  const mauvaisNumero = await marchandA.post(`/api/venues/${venueA}/purchase-orders`, {
    supplierId: fournisseurA.id, reference: 'BA-QUANTITE-0',
    items: [{ productId: produitA.id, quantityOrdered: 0 }],
  });
  assert.equal(mauvaisNumero.status, 400);
  assert.equal(mauvaisNumero.body.code, 'PURCHASE_QUANTITY');
  const doublon = await marchandA.post(`/api/venues/${venueA}/purchase-orders`, {
    supplierId: fournisseurA.id, reference: 'BA-DOUBLON-PRODUIT', items: [
      { productId: produitA.id, quantityOrdered: 1 }, { productId: produitA.id, quantityOrdered: 1 },
    ],
  });
  assert.equal(doublon.status, 400);
  assert.equal(doublon.body.code, 'PURCHASE_DUPLICATE_PRODUCT');
});

test('38.3 — une réception refuse les dépassements, réutilise les clés dans leur périmètre et préserve les pièces', async () => {
  const bon = await creerBon({ reference: 'BA-LOT7-REJET', quantity: 3 });
  const avant = await marchandA.post(`/api/venues/${venueA}/purchase-orders/${bon.id}/recevoir`, {
    idempotencyKey: 'reception-lot7-003', items: [{ productId: produitA.id, quantity: 1 }],
  });
  assert.equal(avant.status, 409);
  assert.equal(avant.body.code, 'PURCHASE_STATUS', 'un brouillon doit être commandé avant réception');
  await marchandA.post(`/api/venues/${venueA}/purchase-orders/${bon.id}/commander`, {});
  const trop = await marchandA.post(`/api/venues/${venueA}/purchase-orders/${bon.id}/recevoir`, {
    idempotencyKey: 'reception-lot7-003', items: [{ productId: produitA.id, quantity: 4 }],
  });
  assert.equal(trop.status, 409);
  assert.equal(trop.body.code, 'RECEIPT_EXCEEDS_ORDER');
  const invalide = await marchandA.post(`/api/venues/${venueA}/purchase-orders/${bon.id}/recevoir`, {
    idempotencyKey: 'x', items: [{ productId: produitA.id, quantity: 1 }],
  });
  assert.equal(invalide.status, 400);
  assert.equal(invalide.body.code, 'IDEMPOTENCY_KEY');
  const reçu = await marchandA.post(`/api/venues/${venueA}/purchase-orders/${bon.id}/recevoir`, {
    idempotencyKey: 'reception-lot7-004', items: [{ productId: produitA.id, quantity: 1 }],
  });
  assert.equal(reçu.status, 200, JSON.stringify(reçu.body));
  const autreBon = await creerBon({ reference: 'BA-LOT7-REJET-2', quantity: 2 });
  await marchandA.post(`/api/venues/${venueA}/purchase-orders/${autreBon.id}/commander`, {});
  const cléRepriseAutreBon = await marchandA.post(`/api/venues/${venueA}/purchase-orders/${autreBon.id}/recevoir`, {
    idempotencyKey: 'reception-lot7-004', items: [{ productId: produitA.id, quantity: 1 }],
  });
  assert.equal(cléRepriseAutreBon.status, 409);
  assert.equal(cléRepriseAutreBon.body.code, 'IDEMPOTENCY_KEY_REUSED');
  const avantAnnulation = await pool.query('SELECT quantity FROM reserve_stock WHERE venue_id=$1 AND product_id=$2', [venueA, produitA.id]);
  const annule = await marchandA.post(`/api/venues/${venueA}/purchase-orders/${bon.id}/annuler`, {});
  assert.equal(annule.status, 200, JSON.stringify(annule.body));
  assert.equal(annule.body.data.status, 'cancelled');
  const apresAnnulation = await pool.query('SELECT quantity FROM reserve_stock WHERE venue_id=$1 AND product_id=$2', [venueA, produitA.id]);
  assert.equal(apresAnnulation.rows[0].quantity, avantAnnulation.rows[0].quantity,
    'annuler un bon partiellement reçu ne supprime pas la marchandise déjà reçue');
  const recuArchive = await marchandA.get(`/api/venues/${venueA}/purchase-orders/${bon.id}`);
  assert.equal(recuArchive.status, 200);
  assert.equal(recuArchive.body.data.items[0].quantityReceived, 1);
  const annulerRejeu = await marchandA.post(`/api/venues/${venueA}/purchase-orders/${bon.id}/annuler`, {});
  assert.equal(annulerRejeu.status, 200, 'annulation idempotente');
});

test('38.4 — deux transferts concurrents ne peuvent pas consommer deux fois la même réserve', async () => {
  const produitConcurrent = await creerProduit(marchandA, venueA, 'Produit transfert concurrent', { stockQuantity: 0 });
  const bon = await creerBon({ reference: 'BA-LOT7-CONCURRENCE', quantity: 10, productId: produitConcurrent.id });
  await marchandA.post(`/api/venues/${venueA}/purchase-orders/${bon.id}/commander`, {});
  const reçu = await marchandA.post(`/api/venues/${venueA}/purchase-orders/${bon.id}/recevoir`, {
    idempotencyKey: 'reception-lot7-concurrente', items: [{ productId: produitConcurrent.id, quantity: 10 }],
  });
  assert.equal(reçu.status, 200, JSON.stringify(reçu.body));

  const resultats = await Promise.all([
    marchandA.post(`/api/venues/${venueA}/reserve/${produitConcurrent.id}/transferts`, { quantity: 7 }),
    marchandA.post(`/api/venues/${venueA}/reserve/${produitConcurrent.id}/transferts`, { quantity: 7 }),
  ]);
  assert.deepEqual(resultats.map((r) => r.status).sort(), [201, 409]);
  const stocks = await pool.query(
    `SELECT r.quantity AS reserve,p.stock_quantity AS sales FROM reserve_stock r
      JOIN products p ON p.id=r.product_id WHERE r.venue_id=$1 AND r.product_id=$2`, [venueA, produitConcurrent.id]);
  assert.equal(stocks.rows[0].reserve, 3, 'une seule demande de 7 unités a pu être débitée des 10');
  assert.equal(stocks.rows[0].sales, 7, 'le stock vendable n’est crédité qu’une fois');
});

test.after(async () => {
  try { await serveur?.close(); } catch (_) { /* fermé */ }
  try { await pool?.end(); } catch (_) { /* fermé */ }
});

test('dépenses : cloisonnement, rejeu sans doublon et rapport de période', async () => {
  const url=`/api/venues/${venueA}/expenses`;
  const data={kind:'exceptional',category:'Transport',description:'Transport local',beneficiary:'Transporteur',documentReference:'Reçu T-014',documentImage:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jK1sAAAAASUVORK5CYII=',amount:1250,date:'2026-01-17',key:require('node:crypto').randomUUID()};
  const first=await marchandA.post(url,data);
  assert.equal(first.status,201,JSON.stringify(first.body));
  assert.equal((await marchandA.post(url,data)).body.data.id,first.body.data.id);
  assert.equal((await marchandA.post(url,{...data,amount:999})).status,409);
  assert.equal((await marchandB.get(url)).status,404);
  const report=await marchandA.get(`${url}?from=2026-01-01&to=2026-01-31&category=Transport`);
  assert.equal(report.body.data.rows.length,1);
  assert.equal(report.body.data.rows[0].has_document,true);
  assert.equal(report.body.data.rows[0].expense_kind,'exceptional');
  const log=await pool.query(`SELECT count(*)::int AS n FROM audit_log WHERE action='expense.created' AND entity_id=$1`,[first.body.data.id]);
  assert.equal(log.rows[0].n,1);
  assert.equal((await marchandA.get(`${url}?from=2026-01-01&to=2026-01-31&kind=operating`)).body.data.rows.length,0);
  const document=`${base}${url}/${first.body.data.id}/document`;
  const photo=await fetch(document,{headers:{cookie:marchandA.cookie}});
  assert.equal(photo.status,200);
  assert.equal(photo.headers.get('content-type'),'image/png');
  assert.equal(photo.headers.get('cache-control'),'private, no-store');
  assert.equal((await fetch(document,{headers:{cookie:marchandB.cookie}})).status,404);
  assert.equal(report.body.data.rows[0].document_reference,'Reçu T-014');
  assert.equal((await marchandA.post(url,{...data,documentReference:'Autre reçu'})).status,409);
  assert.deepEqual(report.body.data.totals,[{category:'Transport',total_xof:'1250',count:1}]);
});

test('les réceptions partielles alimentent le rapport sans double saisie', async () => {
  const url=`/api/venues/${venueA}/expenses`;
  const rep=await marchandA.get(`${url}?from=2000-01-01&to=2099-12-31&category=${encodeURIComponent('Achats de stock')}`);
  assert.equal(rep.status,200,JSON.stringify(rep.body));
  const expected=await pool.query(`SELECT r.id, sum(i.quantity::numeric*i.unit_cost_xof)::text AS amount FROM purchase_receipts r JOIN purchase_receipt_items i ON i.receipt_id=r.id WHERE r.venue_id=$1 GROUP BY r.id HAVING sum(i.quantity::numeric*i.unit_cost_xof)>0`,[venueA]);
  assert.ok(expected.rows.length>=2);
  assert.deepEqual(new Map(rep.body.data.rows.map(r=>[r.id,r.amount_xof])),new Map(expected.rows.map(r=>[r.id,r.amount])));
  assert.ok(rep.body.data.rows.every(r=>r.source==='receipt' && r.purchase_order_id));
});

test('le portail fournisseur ne voit que les réceptions de sa fiche liée', async () => {
  const {createUser,TEST_PASSWORD}=require('./helpers');
  await createUser(pool,{username:'pdg.supplier38',displayName:'PDG fournisseur',admin:true});
  const pdg=await connexion('pdg.supplier38');
  const path='/api/admin/supplier-accounts';
  assert.equal((await marchandA.get(path)).status,403);
  const created=await pdg.post(path,{company:'Entreprise 38',contact:'Contact test',username:'supplier.38',password:TEST_PASSWORD});
  assert.equal(created.status,201,JSON.stringify(created.body));
  const account=created.body.data.id;
  await pool.query('UPDATE users SET must_change_password=false WHERE id=$1',[account]);
  const supplier=client(base);
  const login=await supplier.post('/api/auth/login',{identifier:'supplier.38',password:TEST_PASSWORD});
  assert.equal(login.body.data.redirectTo,'/fournisseur/');
  assert.equal((await supplier.get('/api/supplier/dashboard')).body.data.deliveries.length,0);
  assert.equal((await pdg.put(`${path}/${account}/links/${fournisseurA.id}`,{})).status,200);
  const d=await supplier.get('/api/supplier/dashboard');
  assert.equal(d.status,200,JSON.stringify(d.body));assert.ok(d.body.data.deliveries.length>0);
  const profile={company:'Entreprise corrigée',contact:'Nouveau Responsable',categories:'Boissons'};
  assert.equal((await marchandA.put(`${path}/${account}/profile`,profile)).status,403);
  assert.equal((await pdg.put(`${path}/${account}/profile`,profile)).status,200);
  assert.equal((await supplier.get('/api/supplier/dashboard')).body.data.profile.company,profile.company);
  const temp='782416';
  assert.equal((await pdg.post(`${path}/${account}/reset-access`,{password:temp})).status,200);
  assert.equal((await supplier.get('/api/supplier/dashboard')).status,401);
  const relog=await supplier.post('/api/auth/login',{identifier:'supplier.38',password:temp});
  assert.equal(relog.status,200,JSON.stringify(relog.body));
  assert.equal((await pool.query('SELECT must_change_password FROM users WHERE id=$1',[account])).rows[0].must_change_password,true);
  await pool.query('UPDATE users SET must_change_password=false WHERE id=$1',[account]);
  await pdg.post(`${path}/${account}/reset-access`,{password:TEST_PASSWORD});
  await pool.query('UPDATE users SET must_change_password=false WHERE id=$1',[account]);
  assert.equal((await supplier.post('/api/auth/login',{identifier:'supplier.38',password:TEST_PASSWORD})).status,200);
  assert.equal((await supplier.get(`/api/venues/${venueA}/reserve`)).status,404);
  assert.deepEqual(d.body.data.sharedReserve,[]);
  const consent=`/api/venues/${venueA}/suppliers/${fournisseurA.id}/share-reserve`;
  assert.equal((await supplier.patch(consent,{enabled:true})).status,404);
  assert.equal((await marchandA.patch(consent,{enabled:true})).status,200);
  const shared=(await supplier.get('/api/supplier/dashboard')).body.data.sharedReserve;
  assert.ok(shared.some(r=>r.product_id===produitA.id));assert.ok(shared.every(r=>r.venue_id===venueA));
  assert.equal((await marchandA.patch(consent,{enabled:false})).status,200);
  assert.deepEqual((await supplier.get('/api/supplier/dashboard')).body.data.sharedReserve,[]);
  const owner=(await pool.query('SELECT owner_id FROM venues WHERE id=$1',[venueA])).rows[0].owner_id;
  const msg=await supplier.post('/api/messages',{venueId:venueA,recipientId:owner,key:require('node:crypto').randomUUID(),body:'Livraison confirmée'});
  assert.equal(msg.status,200,JSON.stringify(msg.body));
  assert.ok((await marchandA.get('/api/messages?box=inbox')).body.data.some(m=>m.id===msg.body.data.id));
  const forbidden=await supplier.post('/api/messages',{venueId:venueA,recipientId:login.body.data.user.id,key:require('node:crypto').randomUUID(),body:'Auto-message'});
  assert.equal(forbidden.status,400);
  assert.equal((await marchandB.get('/api/messages')).body.data.some(m=>m.id===msg.body.data.id),false);
  assert.equal((await pdg.get(`${path}/options`)).body.data.find(x=>x.id===fournisseurA.id).linked_user_id,account);
  assert.equal((await pdg.patch(`${path}/${account}`,{status:'suspended'})).status,200);
  assert.equal((await supplier.get('/api/supplier/dashboard')).status,401);
  assert.equal((await pdg.patch(`${path}/${account}`,{status:'active'})).status,200);

});

test('offre : publication, proposition, sélection atomique, réserve à la réception seulement', async () => {
  const supplier=await connexion('supplier.38');
  const path=`/api/venues/${venueA}/supplier-offers`,date=new Date(Date.now()+7*86400000).toISOString().slice(0,10);
  const created=await marchandA.post(path,{productId:produitA.id,quantity:25,price:300,place:'Abidjan',deadline:date,deliveryOn:date});
  assert.equal(created.status,201,JSON.stringify(created.body));const id=created.body.data.id;
  assert.equal((await supplier.get('/api/supplier/offers')).body.data.some(x=>x.id===id),false);
  assert.equal((await marchandA.patch(`${path}/${id}`,{status:'published'})).status,200);
  assert.equal((await marchandB.get(path)).status,404);
  assert.ok((await supplier.get('/api/supplier/offers')).body.data.some(x=>x.id===id));
  const proposal=await supplier.post(`/api/supplier/offers/${id}/reply`,{quantity:20,price:280,deliveryOn:date});
  assert.equal(proposal.status,200,JSON.stringify(proposal.body));
  const stock=async()=>Number((await marchandA.get(`/api/venues/${venueA}/reserve`)).body.data.find(x=>x.product_id===produitA.id).reserve_quantity);
  const before=await stock();
  const picks=await Promise.all([1,2].map(()=>marchandA.post(`${path}/${id}/select`,{replyId:proposal.body.data.id})));
  assert.deepEqual(picks.map(x=>x.status).sort(),[200,409],JSON.stringify(picks));assert.equal(await stock(),before);
  const order=picks.find(x=>x.status===200).body.data.purchaseOrderId;
  const receipt=await marchandA.post(`/api/venues/${venueA}/purchase-orders/${order}/recevoir`,{idempotencyKey:'supplier-offer-receipt',items:[{productId:produitA.id,quantity:20}]});
  assert.equal(receipt.status,200,JSON.stringify(receipt.body));assert.equal(await stock(),before+20);
  assert.equal((await marchandA.get(path)).body.data.find(x=>x.id===id).effective_status,'delivered');
});

test('inventaire de réserve : écrit une correction motivée sans toucher au stock de vente',async()=>{
 const p=`/api/venues/${venueA}/reserve/${produitA.id}/inventory`;
 const before=(await pool.query('SELECT quantity FROM reserve_stock WHERE venue_id=$1 AND product_id=$2',[venueA,produitA.id])).rows[0].quantity;
 const sales=(await pool.query('SELECT stock_quantity FROM products WHERE id=$1',[produitA.id])).rows[0].stock_quantity;
 const data={counted:before+1,expected:before,motif:'Écart de comptage constaté'};
 assert.equal((await marchandB.post(p,data)).status,404);
 const r=await marchandA.post(p,data);assert.equal(r.status,200,JSON.stringify(r.body));
 assert.equal((await marchandA.post(p,data)).status,409);
 assert.equal((await pool.query('SELECT stock_quantity FROM products WHERE id=$1',[produitA.id])).rows[0].stock_quantity,sales);
 assert.equal((await pool.query(`SELECT delta FROM reserve_movements WHERE product_id=$1 AND reason='adjustment' ORDER BY created_at DESC LIMIT 1`,[produitA.id])).rows[0].delta,1);
});
