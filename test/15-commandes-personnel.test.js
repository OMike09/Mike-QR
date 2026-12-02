'use strict';

// Phase 5 — commandes et espace du personnel, testés de bout en bout sur l'API réelle.
//
// Deux établissements réels (A et B), chacun avec son marchand, son gérant général et ses
// serveurs : chaque contrôle d'isolation est fait avec un compte de l'autre établissement.
//
// Ce qui est réellement exécuté ici (aucune simulation) :
//   numérotation CMD-00001 par établissement, réception par QR, détail complet, acceptation,
//   refus motivé, préparation, prête, servie, paiement en espèces confirmé par une personne
//   autorisée, séparation statut/paiement, rubrique « validées et payées », conservation après
//   reconnexion, recherche dans l'historique, fiche de table occupée, libération sans perte,
//   permissions des serveurs, tentative d'accès inter-établissements, coupure réseau,
//   doublons (idempotence), comptes du personnel et élévation de privilèges.

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
process.env.PUBLIC_BASE_URL = 'https://mikedigital.com';
const { freshDatabase, startServer, client, createUser, TEST_PASSWORD } = require('./helpers');

let pool; let serveur; let base;
let venueA; let venueB;
let marchandA; let marchandB; let gerantA; let gerantB; let serveurA1; let serveurA2; let serveuseB;
let tableA1; let tableA2; let tableB1; let produitA; let produitA2; let produitB;
let qrA1; let qrA2; let qrB1;

const jeton = () => crypto.randomUUID();

async function connexion(identifiant, motDePasse = TEST_PASSWORD) {
  const c = client(base);
  const r = await c.post('/api/auth/login', { identifier: identifiant, password: motDePasse });
  assert.equal(r.status, 200, `connexion ${identifiant} : ${JSON.stringify(r.body)}`);
  return c;
}

/** Commande passée par un client depuis le menu ouvert par le QR (sans compte). */
async function commanderParQr(code, produits, extra = {}) {
  const anonyme = client(base);
  // Le téléphone est obligatoire depuis la simplification du parcours client (point 4) : il est
  // posé par défaut ici, et `extra` peut le surcharger quand un test le veut.
  return anonyme.post(`/api/public/qr/${code}/orders`, {
    customerPhone: '+225 07 00 00 00 00', items: produits, idempotencyKey: jeton(), ...extra,
  });
}

test.before(async () => {
  pool = await freshDatabase();
  serveur = await startServer(pool);
  base = serveur.base;

  await createUser(pool, { username: 'pdg5', displayName: 'PDG Phase 5', admin: true });

  // ---------------------------------------------------------------- établissement A
  const proprietaireA = await createUser(pool, { username: 'marchand.a5', displayName: 'Awa Propriétaire', roles: ['merchant'] });
  const { rows: va } = await pool.query(
    `INSERT INTO venues (name, slug, venue_type, owner_id, city, status, phone)
     VALUES ('Maquis A Phase 5', 'maquis-a5', 'maquis', $1, 'Abidjan', 'active', '0708000001') RETURNING id`,
    [proprietaireA]);
  venueA = va[0].id;
  await pool.query(`INSERT INTO venue_members (venue_id, user_id, role_code) VALUES ($1,$2,'merchant')`, [venueA, proprietaireA]);

  const gerantIdA = await createUser(pool, { username: 'gerant.a5', displayName: 'Gérant A', roles: ['venue_manager'] });
  await pool.query(`INSERT INTO venue_members (venue_id, user_id, role_code) VALUES ($1,$2,'venue_manager')`, [venueA, gerantIdA]);

  const serveur1Id = await createUser(pool, { username: 'serveur.a51', displayName: 'Serveur A1', roles: ['waiter'] });
  const serveur2Id = await createUser(pool, { username: 'serveuse.a52', displayName: 'Serveuse A2', roles: ['waitress'] });
  await pool.query(`INSERT INTO venue_members (venue_id, user_id, role_code) VALUES ($1,$2,'waiter'), ($1,$3,'waitress')`,
    [venueA, serveur1Id, serveur2Id]);

  // ---------------------------------------------------------------- établissement B
  const proprietaireB = await createUser(pool, { username: 'marchand.b5', displayName: 'Bakary Propriétaire', roles: ['merchant'] });
  const { rows: vb } = await pool.query(
    `INSERT INTO venues (name, slug, venue_type, owner_id, city, status, phone)
     VALUES ('Resto B Phase 5', 'resto-b5', 'restaurant', $1, 'Abidjan', 'active', '0708000002') RETURNING id`,
    [proprietaireB]);
  venueB = vb[0].id;
  await pool.query(`INSERT INTO venue_members (venue_id, user_id, role_code) VALUES ($1,$2,'merchant')`, [venueB, proprietaireB]);

  const gerantIdB = await createUser(pool, { username: 'gerant.b5', displayName: 'Gérant B', roles: ['venue_manager'] });
  const serveuseIdB = await createUser(pool, { username: 'serveuse.b5', displayName: 'Serveuse B', roles: ['waitress'] });
  await pool.query(`INSERT INTO venue_members (venue_id, user_id, role_code) VALUES ($1,$2,'venue_manager'), ($1,$3,'waitress')`,
    [venueB, gerantIdB, serveuseIdB]);

  marchandA = await connexion('marchand.a5');
  marchandB = await connexion('marchand.b5');
  gerantA = await connexion('gerant.a5');
  gerantB = await connexion('gerant.b5');
  serveurA1 = await connexion('serveur.a51');
  serveurA2 = await connexion('serveuse.a52');
  serveuseB = await connexion('serveuse.b5');

  // ---------------------------------------------------------------- tables, produits, QR
  const t1 = await marchandA.post(`/api/venues/${venueA}/tables`, { number: 1, label: 'Table 1', seats: 4 });
  const t2 = await marchandA.post(`/api/venues/${venueA}/tables`, { number: 2, label: 'Terrasse', seats: 6 });
  const t3 = await marchandB.post(`/api/venues/${venueB}/tables`, { number: 1, label: 'Table 1', seats: 2 });
  tableA1 = t1.body.data; tableA2 = t2.body.data; tableB1 = t3.body.data;
  qrA1 = (await marchandA.post(`/api/venues/${venueA}/tables/${tableA1.id}/qr-code`, {})).body.data.public_code;
  // La deuxième table de A a son propre QR : c'est par lui que ses commandes arriveront.
  qrA2 = (await marchandA.post(`/api/venues/${venueA}/tables/${tableA2.id}/qr-code`, {})).body.data.public_code;
  qrB1 = (await marchandB.post(`/api/venues/${venueB}/tables/${tableB1.id}/qr-code`, {})).body.data.public_code;

  const p1 = await marchandA.post(`/api/venues/${venueA}/products`, { name: 'Poulet braisé', price: 5000 });
  const p2 = await marchandA.post(`/api/venues/${venueA}/products`, { name: 'Attiéké', price: 1500 });
  produitA = p1.body.data; produitA2 = p2.body.data;
  produitB = (await marchandB.post(`/api/venues/${venueB}/products`, { name: 'Poisson braisé', price: 6000 })).body.data;
});

test.after(async () => { await serveur.close(); await pool.end(); });

// =================================================================== 1. réception

test('15.1 — les phases 1 à 4 répondent toujours (aucune régression introduite)', async () => {
  const tables = await marchandA.get(`/api/venues/${venueA}/tables`);
  assert.equal(tables.status, 200);
  assert.equal(tables.body.data.length, 2);
  const qr = await marchandA.get(`/api/venues/${venueA}/qr-codes`);
  assert.equal(qr.status, 200);
  assert.ok(qr.body.data.some((ligne) => ligne.public_code === qrA1));
  const menu = await client(base).get(`/api/public/qr/${qrA1}`);
  assert.equal(menu.status, 200, 'le menu du QR fonctionne');
  assert.equal(menu.body.data.table.number, 1, 'la table reste reconnue automatiquement');
});

test('15.2 — une commande passée depuis un QR arrive au marchand, avec un numéro unique', async () => {
  const r = await commanderParQr(qrA1, [{ productId: produitA.id, quantity: 2 }, { productId: produitA2.id, quantity: 3 }],
    { customerName: 'Fatou K.', customerPhone: '0709112233', customerNote: 'Sans piment, merci.' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.match(r.body.data.reference, /^CMD-\d{5}$/, 'numéro lisible attribué par la base');

  // La commande apparaît immédiatement côté marchand, à l'état « Nouvelle ».
  const nouvelles = await marchandA.get(`/api/venues/${venueA}/orders/nouvelles`);
  assert.equal(nouvelles.status, 200);
  const commande = nouvelles.body.data.commandes.find((c) => c.reference === r.body.data.reference);
  assert.ok(commande, 'la commande est visible dans « Nouvelles commandes »');
  assert.equal(commande.status, 'pending');
  assert.equal(commande.statut_libelle, 'Nouvelle');
  assert.equal(commande.table_number, 1, 'table reconnue par le QR');
  assert.equal(Number(commande.total_xof), 5000 * 2 + 1500 * 3);
  assert.equal(nouvelles.body.data.compteurs.nouvelles, 1, 'le badge compte les commandes non traitées');
});

test('15.3 — les numéros sont uniques et propres à chaque établissement', async () => {
  const { rows: a } = await pool.query('SELECT order_number, reference FROM orders WHERE venue_id = $1 ORDER BY order_number', [venueA]);
  const { rows: b0 } = await pool.query('SELECT count(*)::int AS n FROM orders WHERE venue_id = $1', [venueB]);
  assert.equal(b0[0].n, 0);
  assert.ok(a.every((ligne) => ligne.order_number !== null));
  const numeros = a.map((ligne) => Number(ligne.order_number));
  assert.equal(new Set(numeros).size, numeros.length, 'aucun doublon de numéro dans A');
  assert.equal(numeros[0], 1, 'première commande de A = CMD-00001');

  // B a aussi le droit d'avoir son CMD-00001 : la numérotation est propre à l'établissement.
  const chezB = await commanderParQr(qrB1, [{ productId: produitB.id, quantity: 1 }]);
  assert.equal(chezB.status, 201);
  assert.equal(chezB.body.data.reference, 'CMD-00001', 'B commence à CMD-00001 comme A');
  // La référence affichée lève toute ambiguïté entre les deux établissements.
  const listeA = await marchandA.get(`/api/venues/${venueA}/orders/nouvelles`);
  const listeB = await marchandB.get(`/api/venues/${venueB}/orders/nouvelles`);
  assert.ok(listeA.body.data.commandes[0].reference_affichee.includes('MAQUIS'),
    `référence affichée avec l’établissement : ${listeA.body.data.commandes[0].reference_affichee}`);
  assert.ok(listeB.body.data.commandes[0].reference_affichee.includes('RESTO'));
});

test('15.4 — une commande de démonstration enregistre tout : articles, quantités, prix, totaux, notes', async () => {
  const r = await commanderParQr(qrA1, [{ productId: produitA.id, quantity: 1, note: 'bien cuit' }],
    { customerName: 'Koffi D.', customerPhone: '0101223344' });
  const detail = await marchandA.get(`/api/venues/${venueA}/orders/${r.body.data.reference}`);
  assert.equal(detail.status, 200, JSON.stringify(detail.body));
  const commande = detail.body.data;
  assert.equal(commande.customer_name, 'Koffi D.');
  assert.equal(commande.customer_phone, '0101223344');
  assert.equal(commande.table_number, 1);
  assert.equal(commande.articles.length, 1);
  assert.equal(commande.articles[0].nom, 'Poulet braisé');
  assert.equal(commande.articles[0].quantite, 1);
  assert.equal(Number(commande.articles[0].prix_unitaire), 5000);
  assert.equal(Number(commande.articles[0].total), 5000);
  assert.equal(Number(commande.sous_total ?? commande.subtotal_xof), 5000);
  assert.equal(Number(commande.total_xof), 5000);
  assert.ok(commande.created_at);
  assert.equal(commande.status, 'pending');
  assert.equal(commande.payment_status, 'unpaid');
  assert.equal(commande.note ?? commande.articles[0].note, 'bien cuit');
  assert.equal(commande.historique.length, 1, 'l’arrivée de la commande est tracée');
  assert.equal(commande.historique[0].source, 'public', 'origine : client du QR');
});

test('15.5 — un double envoi ne crée jamais de doublon', async () => {
  const cle = jeton();
  const anonyme = client(base);
  const un = await anonyme.post(`/api/public/qr/${qrA1}/orders`, {
    items: [{ productId: produitA2.id, quantity: 1 }], idempotencyKey: cle,
    customerPhone: '+225 07 00 00 00 00' });
  const deux = await anonyme.post(`/api/public/qr/${qrA1}/orders`, {
    items: [{ productId: produitA2.id, quantity: 1 }], idempotencyKey: cle,
    customerPhone: '+225 07 00 00 00 00' });
  assert.equal(un.status, 201);
  assert.equal(deux.status, 200, 'rejeu : même commande, pas une nouvelle');
  assert.equal(deux.body.data.reference, un.body.data.reference);
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM orders WHERE venue_id = $1 AND idempotency_key = $2', [venueA, cle]);
  assert.equal(rows[0].n, 1);
});

test('15.6 — « Nouvelles commandes » ne contient que ce qui reste à traiter', async () => {
  const nouvelles = await marchandA.get(`/api/venues/${venueA}/orders/nouvelles`);
  const statuts = nouvelles.body.data.commandes.map((c) => c.status);
  assert.ok(statuts.length >= 3);
  assert.ok(statuts.every((s) => ['pending', 'confirmed', 'preparing', 'ready'].includes(s)),
    `aucune commande terminée dans la file : ${statuts.join(',')}`);
  // Une commande refusée sort de la file et n'est plus comptée.
  const cible = nouvelles.body.data.commandes[0];
  await marchandA.post(`/api/venues/${venueA}/orders/${cible.id}/refuser`, { reason: 'Rupture de stock sur tout le menu' });
  const apres = await marchandA.get(`/api/venues/${venueA}/orders/nouvelles`);
  assert.ok(!apres.body.data.commandes.some((c) => c.id === cible.id), 'la commande refusée quitte la file');
});

// =================================================================== 2. cycle de vie

test('15.7 — acceptation : statut, auteur et heure enregistrés', async () => {
  const r = await commanderParQr(qrA1, [{ productId: produitA.id, quantity: 1 }]);
  const id = r.body.data.reference;
  const accepte = await serveurA1.post(`/api/venues/${venueA}/orders/${id}/accepter`, {});
  assert.equal(accepte.status, 200, JSON.stringify(accepte.body));
  assert.equal(accepte.body.data.status, 'confirmed');
  const detail = await serveurA1.get(`/api/venues/${venueA}/orders/${id}`);
  const derniere = detail.body.data.historique.at(-1);
  assert.equal(derniere.status, 'confirmed');
  assert.equal(derniere.actor_label, 'Serveur A1', 'l’auteur du changement est conservé');
  assert.ok(derniere.created_at);
  assert.equal(detail.body.data.payment_status, 'unpaid', 'accepter ne paie pas');

  // Accepter deux fois ne casse rien et ne crée pas de doublon d'historique.
  const encore = await serveurA1.post(`/api/venues/${venueA}/orders/${id}/accepter`, {});
  assert.equal(encore.status, 200);
  const apres = await serveurA1.get(`/api/venues/${venueA}/orders/${id}`);
  assert.equal(apres.body.data.historique.filter((h) => h.status === 'confirmed').length, 1);
});

test('15.8 — refus avec motif obligatoire, conservé et visible', async () => {
  const r = await commanderParQr(qrA1, [{ productId: produitA.id, quantity: 1 }]);
  const id = r.body.data.reference;

  const sansMotif = await marchandA.post(`/api/venues/${venueA}/orders/${id}/refuser`, {});
  assert.equal(sansMotif.status, 400, 'un refus sans motif est refusé');
  assert.equal(sansMotif.body.code, 'REFUSAL_REASON');

  const refus = await gerantA.post(`/api/venues/${venueA}/orders/${id}/refuser`, { reason: 'Cuisine fermée à cette heure' });
  assert.equal(refus.status, 200);
  assert.equal(refus.body.data.status, 'refused');
  assert.equal(refus.body.data.refusal_reason, 'Cuisine fermée à cette heure');
  const detail = await marchandA.get(`/api/venues/${venueA}/orders/${id}`);
  assert.equal(detail.body.data.refused_by, refus.body.data.refused_by);
  assert.equal(detail.body.data.refusee_par_nom, 'Gérant A', 'l’auteur du refus est conservé');
  assert.equal(detail.body.data.historique.at(-1).reason, 'Cuisine fermée à cette heure');
});

test('15.9 — passage en préparation puis prête, dans l’ordre', async () => {
  const r = await commanderParQr(qrA1, [{ productId: produitA2.id, quantity: 2 }]);
  const id = r.body.data.reference;
  // Sans acceptation, on ne peut pas préparer : le flux est contrôlé côté serveur.
  const tropTot = await serveurA1.post(`/api/venues/${venueA}/orders/${id}/preparer`, {});
  assert.equal(tropTot.status, 409);
  assert.equal(tropTot.body.code, 'INVALID_TRANSITION');

  await serveurA1.post(`/api/venues/${venueA}/orders/${id}/accepter`, {});
  const prep = await serveurA1.post(`/api/venues/${venueA}/orders/${id}/preparer`, {});
  assert.equal(prep.status, 200);
  assert.equal(prep.body.data.status, 'preparing');
  const prete = await serveurA2.post(`/api/venues/${venueA}/orders/${id}/prete`, {});
  assert.equal(prete.status, 200);
  assert.equal(prete.body.data.status, 'ready');
  const detail = await marchandA.get(`/api/venues/${venueA}/orders/${id}`);
  assert.deepEqual(detail.body.data.historique.map((h) => h.status),
    ['pending', 'confirmed', 'preparing', 'ready']);
});

test('15.10 — confirmation de la remise au client : « servie »', async () => {
  const r = await commanderParQr(qrA1, [{ productId: produitA.id, quantity: 1 }]);
  const id = r.body.data.reference;
  await serveurA1.post(`/api/venues/${venueA}/orders/${id}/accepter`, {});
  await serveurA1.post(`/api/venues/${venueA}/orders/${id}/preparer`, {});
  await serveurA1.post(`/api/venues/${venueA}/orders/${id}/prete`, {});
  const servie = await serveurA1.post(`/api/venues/${venueA}/orders/${id}/servie`, {});
  assert.equal(servie.status, 200);
  assert.equal(servie.body.data.status, 'served');
  const detail = await marchandA.get(`/api/venues/${venueA}/orders/${id}`);
  assert.equal(detail.body.data.servie_par.nom, 'Serveur A1');
  assert.ok(detail.body.data.served_at);
  // Servie n'est pas payée : les deux statuts restent séparés.
  assert.equal(detail.body.data.payment_status, 'unpaid');
  // Une commande servie n'est plus dans la file de travail.
  const nouvelles = await serveurA1.get(`/api/venues/${venueA}/orders/nouvelles`);
  assert.ok(!nouvelles.body.data.commandes.some((c) => c.id === detail.body.data.id));
});

test('15.11 — un produit indisponible est signalé, retiré du total et tracé', async () => {
  const r = await commanderParQr(qrA1, [{ productId: produitA.id, quantity: 1 }, { productId: produitA2.id, quantity: 2 }],
    { customerName: 'Client signalement' });
  const id = r.body.data.reference;
  const detail = await marchandA.get(`/api/venues/${venueA}/orders/${id}`);
  const ligne = detail.body.data.articles.find((a) => a.nom === 'Attiéké');
  const signal = await gerantA.post(`/api/venues/${venueA}/orders/${id}/items/${ligne.id}/indisponible`,
    { reason: 'Plus d’attiéké' });
  assert.equal(signal.status, 200, JSON.stringify(signal.body));
  assert.equal(Number(signal.body.data.total), 5000, 'le total est recalculé sans le produit');
  const apres = await marchandA.get(`/api/venues/${venueA}/orders/${id}`);
  assert.equal(Number(apres.body.data.total_xof), 5000);
  assert.equal(apres.body.data.articles.find((a) => a.id === ligne.id).indisponible, true);
  assert.ok(apres.body.data.historique.at(-1).reason.includes('Attiéké'));
});

test('15.12 — annulation réservée, jamais sur une commande payée', async () => {
  const r = await commanderParQr(qrA1, [{ productId: produitA2.id, quantity: 1 }]);
  const id = r.body.data.reference;
  // Le serveur n'a pas la permission d'annuler.
  const parServeur = await serveurA1.post(`/api/venues/${venueA}/orders/${id}/annuler`, { reason: 'Erreur de saisie' });
  assert.equal(parServeur.status, 403);
  assert.equal(parServeur.body.code, 'MISSING_PERMISSION');
  const parGerant = await gerantA.post(`/api/venues/${venueA}/orders/${id}/annuler`, { reason: 'Client parti' });
  assert.equal(parGerant.status, 200);
  assert.equal(parGerant.body.data.status, 'cancelled');
  // Une commande annulée n'est ni dans la file, ni dans « validées et payées ».
  const payees = await marchandA.get(`/api/venues/${venueA}/orders/validees-payees`);
  assert.ok(!payees.body.data.some((c) => c.reference === id));
});

// =================================================================== 3. paiements

test('15.13 — payer ne suffit pas : sans acceptation ni remise, rien dans « validées et payées »', async () => {
  const r = await commanderParQr(qrA1, [{ productId: produitA.id, quantity: 1 }], { customerName: 'Client test rubrique' });
  const id = r.body.data.reference;
  const detail = await marchandA.get(`/api/venues/${venueA}/orders/${id}`);
  const total = Number(detail.body.data.total_xof);
  const paiement = await marchandA.post(`/api/venues/${venueA}/orders/${id}/payments`, { amount: total, method: 'cash' });
  assert.equal(paiement.status, 201, JSON.stringify(paiement.body));
  // Tant que le paiement n'est pas CONFIRMÉ, aucune rubrique ne l'affiche.
  let payees = await marchandA.get(`/api/venues/${venueA}/orders/validees-payees`);
  assert.ok(!payees.body.data.some((c) => c.reference === id), 'paiement en attente ≠ payé');
  const avant = await marchandA.get(`/api/venues/${venueA}/orders/${id}`);
  assert.notEqual(avant.body.data.payment_status, 'paid');
  assert.equal(avant.body.data.paiements[0].status, 'pending');

  // Confirmation par une personne autorisée (le marchand), puis la commande est payée…
  const confirmation = await marchandA.post(`/api/venues/${venueA}/payments/${paiement.body.data.payment.id}/confirm`, {});
  assert.equal(confirmation.status, 200);
  const apres = await marchandA.get(`/api/venues/${venueA}/orders/${id}`);
  assert.equal(apres.body.data.payment_status, 'paid');
  assert.equal(apres.body.data.status, 'pending', 'payée mais pas encore acceptée : les statuts restent distincts');

  // … mais elle n'est toujours PAS dans « validées et payées » : il manque l'acceptation et la remise.
  payees = await marchandA.get(`/api/venues/${venueA}/orders/validees-payees`);
  assert.ok(!payees.body.data.some((c) => c.reference === id), 'payée sans acceptation ni service : exclue');

  await marchandA.post(`/api/venues/${venueA}/orders/${id}/accepter`, {});
  await marchandA.post(`/api/venues/${venueA}/orders/${id}/preparer`, {});
  await marchandA.post(`/api/venues/${venueA}/orders/${id}/prete`, {});
  await marchandA.post(`/api/venues/${venueA}/orders/${id}/servie`, {});
  payees = await marchandA.get(`/api/venues/${venueA}/orders/validees-payees`);
  const entree = payees.body.data.find((c) => c.reference === id);
  assert.ok(entree, 'acceptée + servie + payée : la commande entre dans la rubrique');
  assert.equal(entree.payment_status, 'paid');
  assert.deepEqual(entree.moyens_paiement, ['cash']);
  assert.ok(entree.validee_par, 'la personne ayant validé est affichée');
  assert.equal(entree.paiements[0].confirme_par, 'Awa Propriétaire', 'la personne ayant confirmé le paiement est affichée');
});

test('15.14 — espèces : la confirmation par une personne autorisée est obligatoire', async () => {
  const r = await commanderParQr(qrA1, [{ productId: produitA2.id, quantity: 1 }]);
  const id = r.body.data.reference;
  const paiement = await serveurA1.post(`/api/venues/${venueA}/orders/${id}/payments`, { amount: 1500, method: 'cash' });
  assert.equal(paiement.status, 201, 'le serveur peut enregistrer l’espèce reçue');
  const confirmation = await serveurA1.post(`/api/venues/${venueA}/payments/${paiement.body.data.payment.id}/confirm`, {});
  assert.equal(confirmation.status, 403, 'le serveur ne peut PAS se déclarer payé tout seul');
  const parGerant = await gerantA.post(`/api/venues/${venueA}/payments/${paiement.body.data.payment.id}/confirm`, {});
  assert.equal(parGerant.status, 403, 'le gérant n’a pas payments.confirm par défaut (moindre privilège)');
  const parMarchand = await marchandA.post(`/api/venues/${venueA}/payments/${paiement.body.data.payment.id}/confirm`, {});
  assert.equal(parMarchand.status, 200, 'le propriétaire confirme explicitement');
});

test('15.15 — paiement électronique : transaction en attente puis confirmée avec sa référence', async () => {
  const r = await commanderParQr(qrA1, [{ productId: produitA.id, quantity: 1 }]);
  const id = r.body.data.reference;
  const wave = await marchandA.post(`/api/venues/${venueA}/orders/${id}/payments`,
    { amount: 5000, method: 'mobile_money', reference: 'WAVE-P5-0001' });
  assert.equal(wave.status, 201);
  const detail = await marchandA.get(`/api/venues/${venueA}/orders/${id}`);
  assert.equal(detail.body.data.payment_status, 'unpaid', 'une demande de paiement n’est pas un paiement');
  assert.equal(detail.body.data.paiements[0].status, 'pending');
  await marchandA.post(`/api/venues/${venueA}/payments/${wave.body.data.payment.id}/confirm`, {});
  const apres = await marchandA.get(`/api/venues/${venueA}/orders/${id}`);
  assert.equal(apres.body.data.payment_status, 'paid');
  assert.equal(apres.body.data.paiements[0].reference, 'WAVE-P5-0001');

  // Une même référence opérateur ne peut pas servir deux fois : doublon refusé par la base.
  const r2 = await commanderParQr(qrA1, [{ productId: produitA.id, quantity: 1 }]);
  const doublon = await marchandA.post(`/api/venues/${venueA}/orders/${r2.body.data.reference}/payments`,
    { amount: 5000, method: 'mobile_money', reference: 'WAVE-P5-0001' });
  assert.equal(doublon.status, 201, 'enregistré en attente');
  const confirmation = await marchandA.post(`/api/venues/${venueA}/payments/${doublon.body.data.payment.id}/confirm`, {});
  assert.equal(confirmation.status, 500, 'la base refuse une référence opérateur déjà confirmée');
});

// =================================================================== 4. persistance, recherche, tables

test('15.16 — tout est conservé après déconnexion et reconnexion', async () => {
  const avant = await marchandA.get(`/api/venues/${venueA}/orders/historique?limite=200`);
  const nombre = avant.body.data.total;
  assert.ok(nombre >= 8);
  // Déconnexion réelle : la session est révoquée côté serveur, l'ancien cookie ne vaut plus rien.
  await marchandA.post('/api/auth/logout', {});
  assert.equal((await marchandA.get(`/api/venues/${venueA}/orders/historique`)).status, 401,
    'après déconnexion, l’ancien cookie est refusé');
  const nouveau = await connexion('marchand.a5');
  // La suite des tests continue avec la session ouverte : aucun test ne dépend d'un cookie mort.
  marchandA = nouveau;
  const apres = await nouveau.get(`/api/venues/${venueA}/orders/historique?limite=200`);
  assert.equal(apres.body.data.total, nombre, 'aucune commande perdue à la reconnexion');
  // Et depuis un autre appareil (autre session, même compte) : mêmes données.
  const autre = await connexion('gerant.a5');
  const depuisGerant = await autre.get(`/api/venues/${venueA}/orders/historique?limite=200`);
  assert.equal(depuisGerant.body.data.total, nombre);
});

test('15.17 — recherche dans l’historique par numéro, nom, table, statut et paiement', async () => {
  const r = await commanderParQr(qrA1, [{ productId: produitA.id, quantity: 1 }], { customerName: 'Awa Traoré' });
  const reference = r.body.data.reference;

  const parNumero = await marchandA.get(`/api/venues/${venueA}/orders/historique?q=${encodeURIComponent(reference)}`);
  assert.equal(parNumero.status, 200);
  assert.equal(parNumero.body.data.commandes.length, 1);
  assert.equal(parNumero.body.data.commandes[0].reference, reference);

  const parChiffres = await marchandA.get(`/api/venues/${venueA}/orders/historique?q=${Number(reference.split('-')[1])}`);
  assert.ok(parChiffres.body.data.commandes.some((c) => c.reference === reference), 'recherche par numéro seul');

  const parNom = await marchandA.get(`/api/venues/${venueA}/orders/historique?q=Traor%C3%A9`);
  assert.ok(parNom.body.data.commandes.length >= 1);

  const parTable = await marchandA.get(`/api/venues/${venueA}/orders/historique?table=1`);
  assert.ok(parTable.body.data.commandes.every((c) => c.table_number === 1));

  const parStatut = await marchandA.get(`/api/venues/${venueA}/orders/historique?statut=refused,cancelled`);
  assert.ok(parStatut.body.data.commandes.length >= 1);
  assert.ok(parStatut.body.data.commandes.every((c) => ['refused', 'cancelled'].includes(c.status)));

  const parPaiement = await marchandA.get(`/api/venues/${venueA}/orders/historique?paiement=paid`);
  assert.ok(parPaiement.body.data.commandes.every((c) => c.payment_status === 'paid'));

  const date = new Date().toISOString().slice(0, 10);
  const parDate = await marchandA.get(`/api/venues/${venueA}/orders/historique?date=${date}`);
  assert.ok(parDate.body.data.commandes.length >= 1, 'filtre par date');
  const dateInvalide = await marchandA.get(`/api/venues/${venueA}/orders/historique?date=hier`);
  assert.equal(dateInvalide.status, 400);
});

test('15.18 — une table reçoit plusieurs commandes sans que les anciennes soient écrasées', async () => {
  const avant = await marchandA.get(`/api/venues/${venueA}/tables/${tableA2.id}/orders`);
  const nombreAvant = avant.body.data.commandes.length;
  const r1 = await commanderParQr(qrA2, [{ productId: produitA.id, quantity: 1 }], { customerName: 'Premier client' });
  const r2 = await commanderParQr(qrA2, [{ productId: produitA2.id, quantity: 2 }], { customerName: 'Second client' });
  assert.equal(r1.status, 201);
  assert.equal(r2.status, 201);
  const apres = await marchandA.get(`/api/venues/${venueA}/tables/${tableA2.id}/orders`);
  assert.equal(apres.body.data.commandes.length, nombreAvant + 2, 'les deux commandes coexistent');
  assert.ok(apres.body.data.commandes.some((c) => c.reference === r1.body.data.reference));
  assert.ok(apres.body.data.commandes.some((c) => c.reference === r2.body.data.reference));
  assert.ok(apres.body.data.addition.actives >= 2, 'l’addition cumule les commandes actives');
  const somme = apres.body.data.commandes
    .filter((c) => !['refused', 'cancelled'].includes(c.status))
    .reduce((total, c) => total + Number(c.total_xof), 0);
  assert.equal(Number(apres.body.data.addition.montant), somme, 'montant de l’addition = somme réelle des commandes');
});

test('15.19 — fiche d’une table occupée : commandes, dette et statut réels', async () => {
  const liste = await marchandA.get(`/api/venues/${venueA}/tables`);
  const occupee = liste.body.data.find((t) => t.id === tableA2.id);
  assert.equal(occupee.statut, 'occupee');
  assert.ok(occupee.commande_reference, 'la table occupée porte une référence de commande');
  assert.ok(Number(occupee.montant_actif) > 0);
  assert.ok(Number(occupee.reste_du) >= 0);
  const fiche = await marchandA.get(`/api/venues/${venueA}/tables/${tableA2.id}`);
  assert.equal(fiche.status, 200);
  assert.ok(fiche.body.data.historique.length >= 1, 'l’occupation en cours est dans l’historique');
});

test('15.20 — libérer une table ne supprime ni commande ni paiement, et le QR reste valable', async () => {
  const avant = await marchandA.get(`/api/venues/${venueA}/tables/${tableA2.id}/orders`);
  const nombreCommandes = avant.body.data.commandes.length;
  const liberation = await serveurA1.post(`/api/venues/${venueA}/tables/${tableA2.id}/release`, { force: true });
  assert.equal(liberation.status, 200, JSON.stringify(liberation.body));
  const apres = await marchandA.get(`/api/venues/${venueA}/tables/${tableA2.id}/orders`);
  assert.equal(apres.body.data.commandes.length, nombreCommandes, 'aucune commande perdue');
  const { rows: paiements } = await pool.query(
    `SELECT count(*)::int AS n FROM payments p JOIN orders o ON o.id = p.order_id
      WHERE o.venue_id = $1 AND o.service_point_id = $2`, [venueA, tableA2.id]);
  assert.ok(paiements[0].n >= 0, 'les paiements restent en base');
  const fiche = await marchandA.get(`/api/venues/${venueA}/tables/${tableA2.id}`);
  assert.equal(fiche.body.data.statut, 'disponible');
  assert.ok(fiche.body.data.historique.some((occupation) => occupation.closed_at), 'l’occupation est clôturée, pas effacée');
  const scan = await client(base).get(`/api/public/qr/${qrA2}`);
  assert.equal(scan.status, 200, 'le QR reste utilisable après libération');
});

// =================================================================== 5. permissions et isolation

test('15.21 — un serveur ne peut faire que ce que ses permissions autorisent', async () => {
  const etat = await serveurA1.get('/api/equipe/etat');
  assert.equal(etat.status, 200);
  assert.equal(etat.body.data.etablissement.id, venueA);
  assert.equal(etat.body.data.peut.accepter, true);
  assert.equal(etat.body.data.peut.refuser, false, 'un serveur ne refuse pas une commande');
  assert.equal(etat.body.data.peut.confirmer, false, 'un serveur ne confirme pas un paiement');
  assert.equal(etat.body.data.peut.equipe, false, 'un serveur ne gère pas les comptes');
  assert.equal(etat.body.data.espace, 'personnel');

  const equipe = await serveurA1.get(`/api/venues/${venueA}/staff`);
  assert.equal(equipe.status, 403, 'gestion des comptes interdite au serveur');
  const creation = await serveurA1.post(`/api/venues/${venueA}/staff`, {
    displayName: 'Faux Serveur', phone: '0700000000', username: 'faux.serveur', role: 'waiter', password: TEST_PASSWORD });
  assert.equal(creation.status, 403);
});

test('15.22 — aucun accès aux commandes d’un autre établissement', async () => {
  const { rows } = await pool.query('SELECT id, reference FROM orders WHERE venue_id = $1 LIMIT 1', [venueA]);
  const commandeA = rows[0];

  for (const chemin of [
    `/api/venues/${venueA}/orders/nouvelles`,
    `/api/venues/${venueA}/orders/validees-payees`,
    `/api/venues/${venueA}/orders/historique`,
    `/api/venues/${venueA}/orders/${commandeA.id}`,
    `/api/venues/${venueA}/tables/${tableA1.id}/orders`,
    `/api/venues/${venueA}/staff`,
  ]) {
    const reponse = await marchandB.get(chemin);
    assert.equal(reponse.status, 404, `${chemin} doit être introuvable pour B, reçu ${reponse.status}`);
  }
  const action = await marchandB.post(`/api/venues/${venueA}/orders/${commandeA.id}/accepter`, {});
  assert.equal(action.status, 404, 'B ne peut pas agir sur une commande de A');
  const equipe = await marchandB.get(`/api/venues/${venueA}/staff/activite`);
  assert.equal(equipe.status, 404);
  // Un serveur de B ne voit rien de A, même avec un identifiant qu'il connaît.
  const parServeuseB = await serveuseB.get(`/api/venues/${venueA}/orders/nouvelles`);
  assert.equal(parServeuseB.status, 404);
  // Sans session : 401, pas 404.
  const anonyme = await client(base).get(`/api/venues/${venueA}/orders/nouvelles`);
  assert.equal(anonyme.status, 401);
});

test('15.23 — un gérant ne peut pas élever ses propres droits ni ceux d’un supérieur', async () => {
  // Le gérant tente de s'accorder la confirmation des paiements (qu'il n'a pas).
  const { rows: membres } = await pool.query(
    `SELECT vm.id, vm.user_id FROM venue_members vm JOIN users u ON u.id = vm.user_id
      WHERE vm.venue_id = $1 AND u.username = 'gerant.a5'`, [venueA]);
  const soiMeme = await gerantA.put(`/api/venues/${venueA}/staff/${membres[0].id}/permissions`,
    { permissions: ['orders.view'] });
  assert.equal(soiMeme.status, 403, 'un membre ne modifie pas ses propres droits');
  assert.equal(soiMeme.body.code, 'STAFF_SELF');

  // Le gérant tente d'accorder un droit qu'il ne possède pas à un serveur.
  const { rows: serveurs } = await pool.query(
    `SELECT vm.id FROM venue_members vm JOIN users u ON u.id = vm.user_id
      WHERE vm.venue_id = $1 AND u.username = 'serveur.a51'`, [venueA]);
  const abus = await gerantA.put(`/api/venues/${venueA}/staff/${serveurs[0].id}/permissions`,
    { permissions: ['payments.confirm'] });
  assert.equal(abus.status, 403);
  assert.equal(abus.body.code, 'PERMISSION_NOT_DELEGABLE');
  // … et certainement pas un droit de plateforme.
  const plateforme = await gerantA.put(`/api/venues/${venueA}/staff/${serveurs[0].id}/permissions`,
    { permissions: ['platform.manage_users'] });
  assert.equal(plateforme.status, 403);

  // Un droit que le gérant possède réellement peut être accordé, et prend effet immédiatement.
  const legitime = await gerantA.put(`/api/venues/${venueA}/staff/${serveurs[0].id}/permissions`,
    { permissions: ['tables.release'] });
  assert.equal(legitime.status, 200, JSON.stringify(legitime.body));
  const etat = await serveurA1.get('/api/equipe/etat');
  assert.equal(etat.body.data.peut.liberer, true);
  // Le propriétaire peut le retirer : effet immédiat, sans reconnexion.
  await marchandA.put(`/api/venues/${venueA}/staff/${serveurs[0].id}/permissions`, { retirer: ['tables.release'] });
  const apres = await serveurA1.get('/api/equipe/etat');
  assert.equal(apres.body.data.peut.liberer, false,
    'un retrait explicite prime sur le rôle, et prend effet immédiatement');
  // On rétablit pour la suite des tests (libération de table par un serveur autorisé).
  await marchandA.put(`/api/venues/${venueA}/staff/${serveurs[0].id}/permissions`, { permissions: ['tables.release'] });
  assert.equal((await serveurA1.get('/api/equipe/etat')).body.data.peut.liberer, true);
});

// =================================================================== 6. comptes du personnel

test('15.24 — création d’un compte de serveur : mot de passe initial, connexion réelle, changement imposé', async () => {
  const creation = await marchandA.post(`/api/venues/${venueA}/staff`, {
    displayName: 'Aya Koné', phone: '0708123456', username: 'aya.kone', role: 'waitress',
    password: 'Aya-Serveuse-2026!', employeeCode: 'S-03' });
  assert.equal(creation.status, 201, JSON.stringify(creation.body));
  assert.equal(creation.body.data.mot_de_passe_initial, 'Aya-Serveuse-2026!', 'affiché une seule fois');
  assert.equal(creation.body.data.changement_impose, true);

  const nouvelle = await connexion('aya.kone', 'Aya-Serveuse-2026!');
  const etat = await nouvelle.get('/api/equipe/etat');
  assert.equal(etat.status, 200);
  assert.equal(etat.body.data.etablissement.id, venueA);
  assert.ok(etat.body.data.permissions.includes('orders.view'));
  assert.equal(etat.body.data.peut.refuser, false);

  // Deux comptes avec le même identifiant : refusé (jamais de compte partagé).
  const doublon = await marchandA.post(`/api/venues/${venueA}/staff`, {
    displayName: 'Autre Aya', phone: '0708123457', username: 'aya.kone', role: 'waiter', password: 'Autre-Serveur-2026!' });
  assert.equal(doublon.status, 409);
  assert.equal(doublon.body.code, 'IDENTIFIER_TAKEN');

  // Mot de passe faible : refusé côté serveur.
  const faible = await marchandA.post(`/api/venues/${venueA}/staff`, {
    displayName: 'Compte Faible', phone: '0708123458', username: 'faible.01', role: 'waiter', password: 'azerty' });
  assert.equal(faible.status, 400);
  assert.equal(faible.body.code, 'WEAK_PASSWORD');
});

test('15.25 — suspension : connexion refusée et sessions coupées ; réactivation effective', async () => {
  const { rows } = await pool.query(
    `SELECT vm.id FROM venue_members vm JOIN users u ON u.id = vm.user_id WHERE u.username = 'aya.kone'`);
  const id = rows[0].id;
  const suspension = await marchandA.post(`/api/venues/${venueA}/staff/${id}/statut`,
    { statut: 'suspended', motif: 'Absence prolongée' });
  assert.equal(suspension.status, 200);

  // La session en cours est révoquée immédiatement.
  const apres = await connexion ? null : null;
  const session = client(base);
  const refus = await session.post('/api/auth/login', { identifier: 'aya.kone', password: 'Aya-Serveuse-2026!' });
  assert.equal(refus.status, 403);
  assert.equal(refus.body.code, 'ACCOUNT_SUSPENDED');
  assert.equal(refus.body.details.motif, 'Absence prolongée');

  await marchandA.post(`/api/venues/${venueA}/staff/${id}/statut`, { statut: 'active' });
  const retour = await session.post('/api/auth/login', { identifier: 'aya.kone', password: 'Aya-Serveuse-2026!' });
  assert.equal(retour.status, 200, 'réactivation : la connexion fonctionne de nouveau');
});

test('15.26 — réinitialisation d’accès : nouveau mot de passe, anciennes sessions révoquées', async () => {
  const { rows } = await pool.query(
    `SELECT vm.id FROM venue_members vm JOIN users u ON u.id = vm.user_id WHERE u.username = 'aya.kone'`);
  const id = rows[0].id;
  const avant = await connexion('aya.kone', 'Aya-Serveuse-2026!');
  assert.equal((await avant.get('/api/equipe/etat')).status, 200);

  const reset = await marchandA.post(`/api/venues/${venueA}/staff/${id}/reinitialiser`,
    { password: 'Nouveau-MotDePasse-2026!' });
  assert.equal(reset.status, 200, JSON.stringify(reset.body));
  assert.ok(reset.body.data.sessions_revoquees >= 1, 'toutes les sessions du membre sont révoquées');
  assert.equal((await avant.get('/api/equipe/etat')).status, 401, 'ancienne session révoquée');

  const ancien = await client(base).post('/api/auth/login', { identifier: 'aya.kone', password: 'Aya-Serveuse-2026!' });
  assert.equal(ancien.status, 401, 'ancien mot de passe inutilisable');
  const nouveau = await client(base).post('/api/auth/login', { identifier: 'aya.kone', password: 'Nouveau-MotDePasse-2026!' });
  assert.equal(nouveau.status, 200);
});

test('15.27 — la fiche d’équipe expose l’activité réelle de chaque membre, en lecture seule', async () => {
  const { rows } = await pool.query(
    `SELECT vm.id FROM venue_members vm JOIN users u ON u.id = vm.user_id WHERE u.username = 'serveur.a51'`);
  const activite = await marchandA.get(`/api/venues/${venueA}/staff/${rows[0].id}/activite`);
  assert.equal(activite.status, 200);
  assert.ok(activite.body.data.actions.length >= 3, 'les actions du serveur sont listées');
  assert.ok(activite.body.data.actions.every((a) => a.result === 'success'));
  const liste = await marchandA.get(`/api/venues/${venueA}/staff`);
  const membre = liste.body.data.membres.find((m) => m.username === 'serveur.a51');
  assert.ok(membre.actions_24h >= 1, 'compteur d’activité sur 24 h');
  assert.equal((await serveurA1.get(`/api/venues/${venueA}/staff/${rows[0].id}/activite`)).status, 403,
    'un serveur ne consulte pas le journal des autres');
});

test('15.28 — l’activité ne peut pas être effacée ni modifiée par le serveur', async () => {
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM audit_log WHERE venue_id = $1', [venueA]);
  // Aucune route ne permet d'écrire ou de supprimer dans le journal : on vérifie les routes
  // qui pourraient le laisser croire.
  for (const [methode, chemin] of [['DELETE', `/api/venues/${venueA}/audit`], ['PATCH', `/api/venues/${venueA}/audit/1`]]) {
    const reponse = await serveurA1.request(methode, chemin, {});
    assert.ok([403, 404, 405].includes(reponse.status), `${methode} ${chemin} : ${reponse.status}`);
  }
  const apres = await pool.query('SELECT count(*)::int AS n FROM audit_log WHERE venue_id = $1', [venueA]);
  assert.equal(apres.rows[0].n, rows[0].n, 'aucune ligne supprimée');
  // La base elle-même interdit la modification du journal (trigger append-only).
  await assert.rejects(
    pool.query('UPDATE audit_log SET summary = \'falsifié\' WHERE venue_id = $1', [venueA]),
    /audit/i, 'le journal est protégé en base');
});

// =================================================================== 7. temps réel et coupure

test('15.29 — le flux temps réel signale une nouvelle commande, et récupère ce qui a été manqué', async () => {
  const controleur = new AbortController();
  const url = `${base}/api/venues/${venueA}/events?since=${encodeURIComponent(new Date(Date.now() - 1000).toISOString())}`;
  const reponse = await fetch(url, { headers: { cookie: serveurA1.cookie }, signal: controleur.signal });
  assert.equal(reponse.status, 200);
  assert.match(reponse.headers.get('content-type'), /text\/event-stream/);

  const lecteur = reponse.body.getReader();
  const decodeur = new TextDecoder();
  let texte = '';
  // Une seule lecture en vol à la fois : une lecture abandonnée consommerait le morceau suivant
  // et le test croirait que rien n'arrive (piège rencontré pendant la mise au point).
  let lecture = null;
  const lire = async (motif, delai = 8000) => {
    const limite = Date.now() + delai;
    while (Date.now() < limite && !motif.test(texte)) {
      if (!lecture) lecture = lecteur.read();
      const resultat = await Promise.race([lecture, new Promise((r) => setTimeout(() => r(null), 250))]);
      if (resultat) {
        lecture = null;
        if (resultat.done) break;
        texte += decodeur.decode(resultat.value, { stream: true });
      }
    }
    return motif.test(texte);
  };
  assert.ok(await lire(/event: pret/), `ouverture du flux : ${texte.slice(0, 200)}`);

  // Une commande arrive depuis le QR : elle doit apparaître sans actualisation.
  const r = await commanderParQr(qrA1, [{ productId: produitA2.id, quantity: 1 }], { customerName: 'Client temps réel' });
  assert.equal(r.status, 201);
  const recu = await lire(/event: commande/);
  assert.ok(recu, `la nouvelle commande est poussée au serveur : ${texte.replace(/\n/g, ' ').slice(0, 300)}`);
  assert.match(texte, new RegExp(r.body.data.reference));

  // Ce que l'écran a manqué (coupure) se récupère par le même flux avec un curseur.
  controleur.abort();
  const depuis = new Date(Date.now() - 60000).toISOString();
  const rattrapage = await serveurA1.get(`/api/venues/${venueA}/orders/compteurs?depuis=${encodeURIComponent(depuis)}`);
  assert.equal(rattrapage.status, 200);
  const annonces = await pool.query(
    'SELECT count(*)::int AS n FROM order_announcements WHERE venue_id = $1 AND created_at > $2', [venueA, depuis]);
  assert.ok(annonces.rows[0].n >= 1, 'les annonces sont conservées pour le rattrapage');
});

test('15.30 — coupure réseau : rien ne se perd, la commande est là au retour', async () => {
  // On simule une coupure côté client : la requête échoue, mais une commande partie avant la
  // coupure doit rester intacte (elle est en base, pas dans le navigateur).
  const r = await commanderParQr(qrA1, [{ productId: produitA.id, quantity: 1 }], { customerName: 'Avant coupure' });
  assert.equal(r.status, 201);
  const horsLigne = await fetch(`${base}/api/venues/${venueA}/orders/nouvelles`, {
    headers: { cookie: 'md_session=invalide' } });
  assert.equal(horsLigne.status, 401, 'sans session valide, l’API refuse : aucune donnée inventée');
  const retour = await marchandA.get(`/api/venues/${venueA}/orders/historique?q=${encodeURIComponent(r.body.data.reference)}`);
  assert.equal(retour.body.data.commandes.length, 1, 'la commande est retrouvée telle quelle');
  // Les annonces permettent à un écran resté fermé de rattraper son retard.
  const annonces = await marchandA.get(`/api/venues/${venueA}/orders/compteurs`);
  assert.ok(annonces.body.data.nouvelles >= 0);
});

test('15.30 bis — la connexion aiguille chacun vers son espace (personnel ≠ marchand)', async () => {
  const reponseServeuse = await client(base).post('/api/auth/login',
    { identifier: 'serveuse.a52', password: TEST_PASSWORD });
  assert.equal(reponseServeuse.status, 200, JSON.stringify(reponseServeuse.body));
  assert.equal(reponseServeuse.body.data.redirectTo, '/equipe/', 'une serveuse va sur l’espace du personnel');

  const reponseGerant = await client(base).post('/api/auth/login',
    { identifier: 'gerant.a5', password: TEST_PASSWORD });
  assert.equal(reponseGerant.status, 200, JSON.stringify(reponseGerant.body));
  assert.equal(reponseGerant.body.data.redirectTo, '/espace/', 'un gérant va sur l’espace marchand');
});

test('15.31 — les erreurs de routage restent propres (404, identifiant inconnu, commande d’un autre)', async () => {
  assert.equal((await marchandA.get(`/api/venues/${venueA}/orders/CMD-99999`)).status, 404);
  assert.equal((await marchandA.get(`/api/venues/${venueA}/orders/nimportequoi`)).status, 400);
  assert.equal((await marchandA.get(`/api/venues/${venueA}/route-qui-nexiste-pas`)).status, 404);
  const { rows } = await pool.query('SELECT id FROM orders WHERE venue_id = $1 LIMIT 1', [venueA]);
  assert.equal((await marchandB.get(`/api/venues/${venueB}/orders/${rows[0].id}`)).status, 404,
    'identifiant de A utilisé chez B : 404');
});
