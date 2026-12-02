'use strict';

// =================================================================================================
// LOT 2 — STOCK ET QUANTITÉS : tests d'intégration sur la vraie API et PostgreSQL.
// 16 scénarios : niveaux client, formulaire marchand, contrôles serveur, historique d'audit,
// masquage des quantités, rupture, anti-rejeu et concurrence. Aucun stock n'est mocké.
// =================================================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { freshDatabase, startServer, client, createUser, TEST_PASSWORD } = require('./helpers');
const { niveauStock } = require('../src/modules/catalog/stock-niveaux');

let pool; let serveur; let base; let marchand; let venueId; let userId;
let productId; let qrCode;
const nomProduit = 'Jus de gingembre — lot 2';
const motDePasse = TEST_PASSWORD;

async function connecter(username) {
  const c = client(base);
  const r = await c.post('/api/auth/login', { identifier: username, password: motDePasse });
  assert.equal(r.status, 200, `connexion ${username}: ${JSON.stringify(r.body)}`);
  return c;
}

async function stockCourant() {
  const { rows } = await pool.query('SELECT stock_quantity FROM products WHERE id = $1', [productId]);
  return Number(rows[0].stock_quantity);
}

async function ajuster(delta, motif = '') {
  return marchand.post(`/api/venues/${venueId}/stocks/${productId}`, { delta, motif });
}

async function menuProduit() {
  const r = await client(base).get(`/api/public/qr/${qrCode}`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.data.categories.flatMap((c) => c.products).find((p) => p.id === productId);
}

async function commander({ key, quantity = 1 } = {}) {
  return client(base).post(`/api/public/qr/${qrCode}/orders`, {
    customerPhone: '+225 07 00 00 00 00',
    items: [{ productId, quantity }],
    idempotencyKey: key || `stock-lot2-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  });
}

test.before(async () => {
  pool = await freshDatabase();
  serveur = await startServer(pool);
  base = serveur.base;

  userId = await createUser(pool, {
    username: 'marchand.stock.lot2', displayName: 'Marchand Stock Lot 2', roles: ['merchant'],
  });
  const { rows: [venue] } = await pool.query(
    `INSERT INTO venues (name, slug, venue_type, owner_id, city, status, phone)
     VALUES ('Établissement Stock Lot 2', 'etablissement-stock-lot-2', 'restaurant', $1, 'Abidjan', 'active', '0709000030')
     RETURNING id`, [userId]);
  venueId = venue.id;
  await pool.query(
    `INSERT INTO venue_members (venue_id, user_id, role_code, status) VALUES ($1,$2,'merchant','active')`,
    [venueId, userId]);
  marchand = await connecter('marchand.stock.lot2');

  const table = await marchand.post(`/api/venues/${venueId}/tables`, { number: 730, label: 'TABLE', seats: 2 });
  assert.equal(table.status, 201, JSON.stringify(table.body));
  const qr = await marchand.post(`/api/venues/${venueId}/tables/${table.body.data.id}/qr-code`, {});
  assert.ok([200, 201].includes(qr.status), JSON.stringify(qr.body));
  qrCode = qr.body.data.public_code;
});

test.after(async () => {
  if (serveur) await serveur.close();
  if (pool) await pool.end();
});

// 30.1
 test('30.1 — les quatre niveaux retournent une étiquette, un message et une commandabilité cohérents', () => {
  assert.deepEqual(niveauStock({ stock: 20 }), {
    niveau: 'normal', etiquette: 'disponible', message: '20 disponibles', restant: 20, commandable: true,
  });
  assert.deepEqual(niveauStock({ stock: 5 }), {
    niveau: 'faible', etiquette: 'stock_faible', message: 'Plus que 5 disponibles', restant: 5, commandable: true,
  });
  assert.equal(niveauStock({ stock: 2 }).niveau, 'critique');
  assert.equal(niveauStock({ stock: 2 }).message, 'Dernières unités disponibles');
  assert.deepEqual(niveauStock({ stock: 0 }), {
    niveau: 'epuise', etiquette: 'epuise', message: 'Produit momentanément indisponible', restant: 0, commandable: false,
  });
});

// 30.2
 test('30.2 — seuils à zéro désactivent seulement leurs niveaux, jamais le blocage à zéro stock', () => {
  assert.equal(niveauStock({ stock: 1, seuilFaible: 0, seuilCritique: 0 }).niveau, 'normal');
  assert.equal(niveauStock({ stock: 0, seuilFaible: 0, seuilCritique: 0 }).niveau, 'epuise');
  assert.equal(niveauStock({ stock: 4, seuilFaible: 5, seuilCritique: 0 }).niveau, 'faible');
});

// 30.3
 test('30.3 — messages marchands personnalisés appliqués, et neutralisés si la plateforme les interdit', () => {
  const p = { stock: 3, seuilFaible: 5, seuilCritique: 2, messageFaible: 'Dépêchez-vous, il en reste trois !' };
  assert.equal(niveauStock(p).message, 'Dépêchez-vous, il en reste trois !');
  assert.equal(niveauStock({ ...p, messagesAutorises: false }).message, 'Plus que 3 disponibles');
  assert.equal(niveauStock({ stock: 1, messageEpuise: 'Personnalisé' }).message, 'Dernières unités disponibles');
  assert.equal(niveauStock({ stock: 0, messageEpuise: 'Revenez demain !' }).message, 'Revenez demain !');
});

// 30.4
 test('30.4 — Ajouter un produit enregistre quantité initiale, suivi, visibilité, seuils et messages', async () => {
  const r = await marchand.post('/api/merchant/products', {
    name: nomProduit, price: 2500, serviceMode: 'direct', trackStock: true, stockQuantity: 8,
    stockVisible: true, seuilFaible: 5, seuilCritique: 2,
    messageFaible: 'Dépêchez-vous !', messageCritique: 'Il en reste très peu !', messageEpuise: 'Rupture — réappro bientôt.',
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  productId = r.body.data.id;
  const { rows } = await pool.query(
    `SELECT track_stock, stock_quantity, stock_visible, stock_low_threshold, stock_warning_threshold,
            stock_low_message, stock_warning_message, stock_out_message
       FROM products WHERE id = $1`, [productId]);
  assert.deepEqual(rows[0], {
    track_stock: true, stock_quantity: 8, stock_visible: true,
    stock_low_threshold: 5, stock_warning_threshold: 2,
    stock_low_message: 'Dépêchez-vous !', stock_warning_message: 'Il en reste très peu !',
    stock_out_message: 'Rupture — réappro bientôt.',
  });
});

// 30.5
 test('30.5 — création refuse un seuil critique supérieur au seuil faible', async () => {
  const r = await marchand.post('/api/merchant/products', {
    name: 'Seuils incohérents', price: 100, trackStock: true, stockQuantity: 1,
    seuilFaible: 2, seuilCritique: 3,
  });
  assert.equal(r.status, 400, JSON.stringify(r.body));
  assert.equal(r.body.code, 'STOCK_THRESHOLDS');
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM products WHERE venue_id=$1 AND name='Seuils incohérents'", [venueId]);
  assert.equal(rows[0].n, 0, 'aucune ligne partielle n’a été créée');
});

// 30.6
 test('30.6 — création refuse une quantité initiale négative ou non entière', async () => {
  for (const [name, quantity] of [['Stock négatif', -1], ['Stock fractionnaire', 1.5]]) {
    const r = await marchand.post('/api/merchant/products', {
      name, price: 100, trackStock: true, stockQuantity: quantity,
    });
    assert.equal(r.status, 400, `${name}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body.code, 'STOCK_QUANTITY');
  }
});

// 30.7
 test('30.7 — la liste Marchand renvoie les paramètres nécessaires au formulaire Modifier produit', async () => {
  const r = await marchand.get('/api/merchant/products');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const p = r.body.data.produits.find((x) => x.id === productId);
  assert.ok(p);
  assert.equal(Number(p.stock_quantity), 8);
  assert.equal(p.stock_visible, true);
  assert.equal(Number(p.stock_low_threshold), 5);
  assert.equal(Number(p.stock_warning_threshold), 2);
  assert.equal(p.stock_low_message, 'Dépêchez-vous !');
  assert.equal(p.stock_warning_message, 'Il en reste très peu !');
  assert.equal(p.stock_out_message, 'Rupture — réappro bientôt.');
});

// 30.8
 test('30.8 — Modifier produit enregistre les seuils, messages et affichage sans toucher à la quantité', async () => {
  const r = await marchand.patch(`/api/merchant/products/${productId}`, {
    stockVisible: false, seuilFaible: 6, seuilCritique: 3,
    messageFaible: 'Plus que quelques-uns !', messageCritique: 'Derniers exemplaires !', messageEpuise: 'Tout est parti.',
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const { rows } = await pool.query(
    `SELECT stock_quantity, stock_visible, stock_low_threshold, stock_warning_threshold,
            stock_low_message, stock_warning_message, stock_out_message
       FROM products WHERE id = $1`, [productId]);
  assert.deepEqual(rows[0], {
    stock_quantity: 8, stock_visible: false, stock_low_threshold: 6, stock_warning_threshold: 3,
    stock_low_message: 'Plus que quelques-uns !', stock_warning_message: 'Derniers exemplaires !',
    stock_out_message: 'Tout est parti.',
  });
});

// 30.9
 test('30.9 — seuil incohérent au PATCH est rejeté sans enregistrer les autres champs du même PATCH', async () => {
  const r = await marchand.patch(`/api/merchant/products/${productId}`, {
    name: 'Ne devrait pas être enregistré', seuilFaible: 1,
  });
  assert.equal(r.status, 400, JSON.stringify(r.body));
  assert.equal(r.body.code, 'STOCK_THRESHOLDS');
  const { rows } = await pool.query('SELECT name, stock_low_threshold FROM products WHERE id=$1', [productId]);
  assert.equal(rows[0].name, nomProduit);
  assert.equal(rows[0].stock_low_threshold, 6);
});

// 30.10
 test('30.10 — le PATCH de produit ne permet pas une écriture de quantité sans mouvement explicite', async () => {
  const r = await marchand.patch(`/api/merchant/products/${productId}`, { stockQuantity: 999 });
  assert.equal(r.status, 400, JSON.stringify(r.body));
  assert.equal(r.body.code, 'STOCK_VIA_STOCK_MODULE');
  assert.equal(await stockCourant(), 8);
});

// 30.11
 test('30.11 — la correction d’inventaire dans Modifier produit est un mouvement atomique, signé et attribué', async () => {
  const r = await marchand.patch(`/api/merchant/products/${productId}`, { correctionQuantite: 10 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(await stockCourant(), 10);
  const { rows } = await pool.query(
    `SELECT delta, reason, created_by, quantite_avant, quantite_apres, motif, created_at
       FROM stock_movements WHERE product_id=$1 ORDER BY created_at DESC LIMIT 1`, [productId]);
  assert.equal(Number(rows[0].delta), 2);
  assert.equal(rows[0].reason, 'restock');
  assert.equal(rows[0].created_by, userId);
  assert.equal(rows[0].quantite_avant, 8);
  assert.equal(rows[0].quantite_apres, 10);
  assert.equal(rows[0].motif, 'Correction depuis la fiche produit');
  assert.ok(rows[0].created_at instanceof Date || Boolean(rows[0].created_at));
});

// 30.12
 test('30.12 — renvoyer la même correction ne crée pas un mouvement supplémentaire', async () => {
  const avant = await pool.query('SELECT count(*)::int AS n FROM stock_movements WHERE product_id=$1', [productId]);
  const r = await marchand.patch(`/api/merchant/products/${productId}`, { correctionQuantite: 10 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const apres = await pool.query('SELECT count(*)::int AS n FROM stock_movements WHERE product_id=$1', [productId]);
  assert.equal(apres.rows[0].n, avant.rows[0].n);
  assert.equal(await stockCourant(), 10);
  const invalide = await marchand.patch(`/api/merchant/products/${productId}`, { correctionQuantite: -1 });
  assert.equal(invalide.status, 400);
  assert.equal(invalide.body.code, 'STOCK_CORRECTION');
  assert.equal(await stockCourant(), 10);
});

// 30.13
 test('30.13 — l’ajustement de stock écrit la date, l’auteur, le motif et le stock avant/après', async () => {
  const r = await ajuster(2, 'Livraison fournisseur');
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(r.body.data, { productId, avant: 10, apres: 12, delta: 2 });
  const history = await marchand.get(`/api/venues/${venueId}/stocks/${productId}`);
  assert.equal(history.status, 200, JSON.stringify(history.body));
  const mouvement = history.body.data.mouvements.find((m) => m.motif === 'Livraison fournisseur');
  assert.ok(mouvement, 'le motif figure dans l’historique servi par l’API');
  assert.equal(Number(mouvement.quantite_avant), 10);
  assert.equal(Number(mouvement.quantite_apres), 12);
  assert.equal(mouvement.auteur, 'Marchand Stock Lot 2');
  assert.ok(mouvement.created_at);
});

// 30.14
 test('30.14 — une sortie sans motif, une valeur nulle ou un stock négatif sont refusés', async () => {
  const sansMotif = await ajuster(-1, '   ');
  assert.equal(sansMotif.status, 400);
  assert.equal(sansMotif.body.code, 'REASON_REQUIRED');
  const zero = await ajuster(0, 'test');
  assert.equal(zero.status, 400);
  assert.equal(zero.body.code, 'DELTA_INVALID');
  const negatif = await ajuster(-999, 'Erreur inventaire');
  assert.equal(negatif.status, 409);
  assert.equal(negatif.body.code, 'NEGATIVE_STOCK');
  assert.equal(await stockCourant(), 12);
});

// 30.15
 test('30.15 — à trois unités, le menu client montre le message serveur, y compris la personnalisation', async () => {
  await pool.query("UPDATE venues SET stock_display='exact' WHERE id=$1", [venueId]);
  await marchand.patch(`/api/merchant/products/${productId}`, {
    stockVisible: true, seuilFaible: 5, seuilCritique: 2, messageFaible: 'Dépêchez-vous, il en reste trois !',
  });
  const mouvement = await ajuster(-9, 'Préparation de la capture stock 3');
  assert.equal(mouvement.status, 201, JSON.stringify(mouvement.body));
  assert.equal(await stockCourant(), 3);

  // Réglage réellement lu en base : quand l’option personnalisée est fermée par le PDG,
  // le message du marchand est ignoré et le texte plateforme reste affiché.
  await pool.query("UPDATE platform_settings SET value='false'::jsonb WHERE key='stock.allow_custom_messages'");
  let p = await menuProduit();
  assert.equal(p.stock.niveau, 'faible');
  assert.equal(p.stock.restant, 3);
  assert.equal(p.stock.message, 'Plus que 3 disponibles');
  assert.equal(p.available, true);

  await pool.query("UPDATE platform_settings SET value='true'::jsonb WHERE key='stock.allow_custom_messages'");
  p = await menuProduit();
  assert.equal(p.stock.message, 'Dépêchez-vous, il en reste trois !');

  await marchand.patch(`/api/merchant/products/${productId}`, { messageFaible: null });
  p = await menuProduit();
  assert.equal(p.stock.message, 'Plus que 3 disponibles');
  assert.equal(p.stock.niveau, 'faible');
});

// 30.16
 test('30.16 — quantité masquée et rupture non commandable; rejeu et double commande ne déduisent jamais deux fois', async () => {
  await marchand.patch(`/api/merchant/products/${productId}`, { stockVisible: false });
  const masque = await menuProduit();
  assert.equal(masque.stock.mode, 'disponible');
  assert.equal(masque.stock.restant, undefined);
  assert.equal(masque.restant, null);
  assert.equal(masque.stockVisible, false);

  const vide = await ajuster(-3, 'Mise à zéro pour tester le blocage');
  assert.equal(vide.status, 201, JSON.stringify(vide.body));
  const rupture = await menuProduit();
  assert.equal(rupture.soldOut, true);
  assert.equal(rupture.available, false);
  assert.equal(rupture.stock.disponible, false);
  const refus = await commander({ key: 'stock-zero-refuse-30', quantity: 1 });
  assert.equal(refus.status, 409, JSON.stringify(refus.body));
  assert.equal(refus.body.code, 'INSUFFICIENT_STOCK');
  assert.equal(await stockCourant(), 0);

  // Double clic/reconnexion avec la même clé : la commande existante est renvoyée même si le stock est à 0.
  await ajuster(1, 'Une unité pour le test idempotent');
  const cle = 'stock-replay-derniere-unite-30';
  const premiere = await commander({ key: cle });
  assert.equal(premiere.status, 201, JSON.stringify(premiere.body));
  const { rows: avantRejeu } = await pool.query(
    "SELECT count(*)::int AS n FROM stock_movements WHERE product_id=$1 AND reason='order'", [productId]);
  const rejeu = await commander({ key: cle });
  assert.equal(rejeu.status, 200, JSON.stringify(rejeu.body));
  assert.equal(rejeu.body.data.duplicated, true);
  assert.equal(rejeu.body.data.orderNumber, premiere.body.data.orderNumber);
  assert.equal(await stockCourant(), 0);
  const { rows: apresRejeu } = await pool.query(
    "SELECT count(*)::int AS n FROM stock_movements WHERE product_id=$1 AND reason='order'", [productId]);
  assert.equal(apresRejeu[0].n, avantRejeu[0].n, 'le rejeu ne crée aucune sortie de stock');

  // Deux clés différentes sur la dernière unité : une seule commande peut prendre la ligne.
  await ajuster(1, 'Une unité pour le test concurrent');
  const [a, b] = await Promise.all([
    commander({ key: 'stock-concurrent-commande-A-30' }),
    commander({ key: 'stock-concurrent-commande-B-30' }),
  ]);
  assert.deepEqual([a.status, b.status].sort(), [201, 409]);
  assert.equal(await stockCourant(), 0, 'le stock ne devient jamais négatif');
  const { rows: dernierMouvement } = await pool.query(
    `SELECT quantite_avant, quantite_apres, delta FROM stock_movements
      WHERE product_id=$1 AND reason='order' ORDER BY created_at DESC LIMIT 1`, [productId]);
  assert.equal(dernierMouvement[0].quantite_avant, 1);
  assert.equal(dernierMouvement[0].quantite_apres, 0);
  assert.equal(Number(dernierMouvement[0].delta), -1);
});
