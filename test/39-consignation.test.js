'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { freshDatabase, startServer, client, createUser, TEST_PASSWORD } = require('./helpers');

let pool; let server; let base; let marchandA; let marchandB; let serveurA;
let venueA; let venueB; let typeA;

async function connexion(username) {
  const api = client(base);
  const response = await api.post('/api/auth/login', { identifier: username, password: TEST_PASSWORD });
  assert.equal(response.status, 200, `connexion ${username}: ${JSON.stringify(response.body)}`);
  return api;
}

async function creerType({ name = 'Bouteille consignée 65 cl', unitLabel = 'bouteille', depositXof = 500 } = {}) {
  const response = await marchandA.post(`/api/venues/${venueA}/consignments/types`, { name, unitLabel, depositXof });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  return response.body.data;
}

async function creerDepot({
  typeId = typeA.id, quantity = 5, partyName = 'Client Consignation', partyPhone = '0700000000',
  note = 'Table 4', idempotencyKey = 'consign-test-depot-001', api = marchandA, venueId = venueA,
} = {}) {
  return api.post(`/api/venues/${venueId}/consignments/deposits`, {
    typeId, quantity, partyName, partyPhone, note, idempotencyKey,
  });
}

test.before(async () => {
  pool = await freshDatabase();
  server = await startServer(pool);
  base = server.base;
  const ownerA = await createUser(pool, { username: 'marchand.consign.a', displayName: 'Marchand Consignation A', roles: ['merchant'] });
  const ownerB = await createUser(pool, { username: 'marchand.consign.b', displayName: 'Marchand Consignation B', roles: ['merchant'] });
  const waiter = await createUser(pool, { username: 'serveur.consign.a', displayName: 'Serveur Consignation A', roles: ['waiter'] });
  const a = await pool.query(
    `INSERT INTO venues (name,slug,venue_type,owner_id,city,status)
     VALUES ('Établissement Consignation A','consign-a','restaurant',$1,'Abidjan','active') RETURNING id`, [ownerA]);
  const b = await pool.query(
    `INSERT INTO venues (name,slug,venue_type,owner_id,city,status)
     VALUES ('Établissement Consignation B','consign-b','restaurant',$1,'Abidjan','active') RETURNING id`, [ownerB]);
  venueA = a.rows[0].id; venueB = b.rows[0].id;
  await pool.query(
    `INSERT INTO venue_members (venue_id,user_id,role_code,status) VALUES
      ($1,$2,'merchant','active'),($3,$4,'merchant','active'),($1,$5,'waiter','active')`,
    [venueA, ownerA, venueB, ownerB, waiter]);
  marchandA = await connexion('marchand.consign.a');
  marchandB = await connexion('marchand.consign.b');
  serveurA = await connexion('serveur.consign.a');
  typeA = await creerType();
});

test('39.0 — permissions et écran de consignation sont raccordés aux deux espaces', async () => {
  const etatMarchand = await marchandA.get('/api/equipe/etat');
  assert.equal(etatMarchand.status, 200, JSON.stringify(etatMarchand.body));
  assert.equal(etatMarchand.body.data.etablissement.id, venueA);
  assert.equal(etatMarchand.body.data.peut.consignations, true);
  assert.equal(etatMarchand.body.data.peut.creerConsignation, true);
  assert.equal(etatMarchand.body.data.peut.gererConsignation, true);
  const etatServeur = await serveurA.get('/api/equipe/etat');
  assert.equal(etatServeur.status, 200);
  assert.equal(etatServeur.body.data.peut.consignations, true);
  assert.equal(etatServeur.body.data.peut.creerConsignation, true);
  assert.equal(etatServeur.body.data.peut.gererConsignation, false);

  const script = await fetch(`${base}/espace/consignation.js`);
  assert.equal(script.status, 200);
  assert.match(await script.text(), /window\.CONSIGNATION/);
  for (const path of ['/espace/', '/equipe/']) {
    const page = await fetch(`${base}${path}`);
    assert.equal(page.status, 200);
    const html = await page.text();
    const chargementConsignation = html.indexOf('/espace/consignation.js');
    const chargementApp = html.indexOf('/espace/app.js');
    assert.ok(chargementConsignation >= 0 && chargementConsignation < chargementApp,
      `${path} charge le module avant app.js`);
  }
});

test('39.1 — dépôt idempotent, tarif figé, restitutions partielles et solde append-only', async () => {
  const depot = await creerDepot();
  assert.equal(depot.status, 201, JSON.stringify(depot.body));
  assert.equal(depot.body.data.duplicate, false);
  assert.equal(depot.body.data.transaction.direction, 'deposit');
  assert.equal(depot.body.data.transaction.quantity, 5);
  assert.equal(Number(depot.body.data.transaction.unit_deposit_xof), 500);
  assert.equal(Number(depot.body.data.transaction.total_xof), 2500);
  assert.equal(depot.body.data.transaction.quantity_outstanding, 5);
  assert.match(depot.body.data.transaction.public_code, /^[A-F0-9]{16}$/,
    'le dépôt génère un code client imprimable et non séquentiel');

  const reprise = await creerDepot();
  assert.equal(reprise.status, 200);
  assert.equal(reprise.body.data.duplicate, true);
  assert.equal(reprise.body.data.transaction.id, depot.body.data.transaction.id);
  assert.equal(reprise.body.data.transaction.public_code, depot.body.data.transaction.public_code,
    'un rejeu retourne le même code client sans créer de second dépôt');

  const modification = await marchandA.patch(`/api/venues/${venueA}/consignments/types/${typeA.id}`,
    { depositXof: 750 });
  assert.equal(modification.status, 200, JSON.stringify(modification.body));
  const second = await marchandA.post(`/api/venues/${venueA}/consignments/deposits`, {
    typeId: typeA.id, quantity: 2, partyName: 'Client Consignation', partyPhone: '0700000000',
    note: 'Tarif modifié', idempotencyKey: 'consign-test-depot-002',
  });
  assert.equal(second.status, 201, JSON.stringify(second.body));
  assert.equal(Number(second.body.data.transaction.unit_deposit_xof), 750);
  assert.equal(Number(depot.body.data.transaction.unit_deposit_xof), 500, 'un dépôt ancien conserve sa valeur historique');

  const retourPartiel = await marchandA.post(
    `/api/venues/${venueA}/consignments/deposits/${depot.body.data.transaction.id}/returns`,
    { quantity: 2, note: 'Deux bouteilles rendues', idempotencyKey: 'consign-test-retour-001' });
  assert.equal(retourPartiel.status, 201, JSON.stringify(retourPartiel.body));
  assert.equal(retourPartiel.body.data.transaction.direction, 'return');
  assert.equal(Number(retourPartiel.body.data.transaction.total_xof), 1000);
  const replayRetour = await marchandA.post(
    `/api/venues/${venueA}/consignments/deposits/${depot.body.data.transaction.id}/returns`,
    { quantity: 2, note: 'Deux bouteilles rendues', idempotencyKey: 'consign-test-retour-001' });
  assert.equal(replayRetour.status, 200);
  assert.equal(replayRetour.body.data.duplicate, true);
  assert.equal(replayRetour.body.data.transaction.id, retourPartiel.body.data.transaction.id);

  const soldeApresPartiel = await marchandA.get(`/api/venues/${venueA}/consignments/balances?q=Client%20Consignation`);
  assert.equal(soldeApresPartiel.status, 200);
  const premierLot = soldeApresPartiel.body.data.find((lot) => lot.deposit_id === depot.body.data.transaction.id);
  assert.equal(premierLot.quantity_returned, 2);
  assert.equal(premierLot.quantity_outstanding, 3);
  assert.equal(Number(premierLot.outstanding_xof), 1500);
  const rechercheCode = await marchandA.get(`/api/venues/${venueA}/consignments/balances?q=${depot.body.data.transaction.public_code}`);
  assert.equal(rechercheCode.status, 200);
  assert.equal(rechercheCode.body.data.length, 1);
  assert.equal(rechercheCode.body.data[0].deposit_id, depot.body.data.transaction.id);

  const depassement = await marchandA.post(
    `/api/venues/${venueA}/consignments/deposits/${depot.body.data.transaction.id}/returns`,
    { quantity: 4, idempotencyKey: 'consign-test-retour-overshoot' });
  assert.equal(depassement.status, 409);
  assert.equal(depassement.body.code, 'CONSIGNMENT_RETURN_EXCEEDS_BALANCE');

  const retourFinal = await marchandA.post(
    `/api/venues/${venueA}/consignments/deposits/${depot.body.data.transaction.id}/returns`,
    { quantity: 3, note: 'Solde rendu', idempotencyKey: 'consign-test-retour-002' });
  assert.equal(retourFinal.status, 201, JSON.stringify(retourFinal.body));
  const soldesOuverts = await marchandA.get(`/api/venues/${venueA}/consignments/balances`);
  assert.equal(soldesOuverts.status, 200);
  assert.equal(soldesOuverts.body.data.length, 1, 'seul le second dépôt reste ouvert');
  const soldesComplets = await marchandA.get(`/api/venues/${venueA}/consignments/balances?closed=1`);
  assert.equal(soldesComplets.body.data.length, 2, 'le dépôt entièrement restitué reste consultable');
  const histoire = await marchandA.get(`/api/venues/${venueA}/consignments/transactions?limit=20`);
  assert.equal(histoire.status, 200);
  assert.equal(histoire.body.data.length, 4, 'un dépôt initial, un second dépôt et deux restitutions');
  assert.equal((await pool.query(
    'SELECT count(*)::int AS n FROM consignment_transactions WHERE venue_id=$1', [venueA])).rows[0].n, 4,
  'aucune transaction de journal n’est modifiée ou supprimée');
  await assert.rejects(
    () => pool.query('UPDATE consignment_transactions SET note=$2 WHERE id=$1', [depot.body.data.transaction.id, 'altération']),
    (error) => error.code === '55000', 'la base refuse la modification du journal append-only');
  await assert.rejects(
    () => pool.query('DELETE FROM consignment_transactions WHERE id=$1', [depot.body.data.transaction.id]),
    (error) => error.code === '55000', 'la base refuse la suppression du journal append-only');
  await assert.rejects(() => pool.query(
    `INSERT INTO consignment_transactions
       (venue_id,type_id,direction,source_deposit_id,quantity,unit_deposit_xof,total_xof,party_name,idempotency_key)
     VALUES ($1,$2,'return',$3,1,500,500,'Client Consignation','consign-direct-over-return')`,
    [venueA, typeA.id, depot.body.data.transaction.id]),
  (error) => error.code === '23514' && error.constraint === 'consignment_return_balance_check',
  'le déclencheur PostgreSQL refuse aussi une restitution qui dépasserait le dépôt');
});

test('39.2 — types archivés, validation, droits et isolation par établissement', async () => {
  const duplicat = await marchandA.post(`/api/venues/${venueA}/consignments/types`, {
    name: typeA.name, unitLabel: 'bouteille', depositXof: 500,
  });
  assert.equal(duplicat.status, 409);
  assert.equal(duplicat.body.code, 'CONSIGNMENT_TYPE_DUPLICATE');

  for (const [payload, code] of [
    [{ name: 'x', unitLabel: 'bouteille', depositXof: 100 }, 'CONSIGNMENT_TYPE_NAME'],
    [{ name: 'Type montant invalide', unitLabel: 'bouteille', depositXof: -1 }, 'CONSIGNMENT_AMOUNT'],
  ]) {
    const invalid = await marchandA.post(`/api/venues/${venueA}/consignments/types`, payload);
    assert.equal(invalid.status, 400, JSON.stringify(invalid.body));
    assert.equal(invalid.body.code, code);
  }
  const depotTelephoneInvalide = await marchandA.post(`/api/venues/${venueA}/consignments/deposits`, {
    typeId: typeA.id, quantity: 1, partyName: 'Client invalide', partyPhone: 'abc',
    idempotencyKey: 'consign-test-phone-invalid',
  });
  assert.equal(depotTelephoneInvalide.status, 400);
  assert.equal(depotTelephoneInvalide.body.code, 'CONSIGNMENT_PARTY_PHONE');

  const serveurTypeInterdit = await serveurA.post(`/api/venues/${venueA}/consignments/types`, {
    name: 'Type non autorisé', unitLabel: 'bouteille', depositXof: 100,
  });
  assert.equal(serveurTypeInterdit.status, 403);
  assert.equal(serveurTypeInterdit.body.code, 'MISSING_PERMISSION');
  assert.equal((await serveurA.get(`/api/venues/${venueA}/consignments/types`)).status, 200,
    'le serveur peut consulter les types actifs');
  const depotServeur = await serveurA.post(`/api/venues/${venueA}/consignments/deposits`, {
    typeId: typeA.id, quantity: 1, partyName: 'Client Serveur',
    idempotencyKey: 'consign-test-waiter-create',
  });
  assert.equal(depotServeur.status, 201, 'le rôle serveur peut enregistrer un dépôt sans gérer les types');

  const horsPerimetre = await marchandB.get(`/api/venues/${venueA}/consignments/balances`);
  assert.equal(horsPerimetre.status, 404);
  const horsType = await marchandB.get(`/api/venues/${venueA}/consignments/types`);
  assert.equal(horsType.status, 404);
  const depotPrive = (await pool.query(
    `SELECT id FROM consignment_transactions WHERE venue_id=$1 AND direction='deposit' ORDER BY created_at LIMIT 1`, [venueA])).rows[0];
  assert.ok(depotPrive);
  const autreVenue = await marchandB.post(`/api/venues/${venueB}/consignments/deposits/${depotPrive.id}/returns`, {
    quantity: 1, idempotencyKey: 'consign-test-wrong-venue',
  });
  assert.equal(autreVenue.status, 404);

  const archived = await marchandA.post(`/api/venues/${venueA}/consignments/types/${typeA.id}/archive`, {});
  assert.equal(archived.status, 200);
  assert.equal(archived.body.data.is_active, false);
  const typesActifs = await marchandA.get(`/api/venues/${venueA}/consignments/types`);
  assert.equal(typesActifs.body.data.some((type) => type.id === typeA.id), false);
  const typesArchives = await marchandA.get(`/api/venues/${venueA}/consignments/types?archives=1`);
  assert.equal(typesArchives.body.data.some((type) => type.id === typeA.id && !type.is_active), true);
  const depotTypeArchive = await marchandA.post(`/api/venues/${venueA}/consignments/deposits`, {
    typeId: typeA.id, quantity: 1, partyName: 'Client archivé',
    idempotencyKey: 'consign-test-archived-type',
  });
  assert.equal(depotTypeArchive.status, 404, 'un type archivé ne sert pas à un nouveau dépôt');
});

test('39.3 — clés d’idempotence réutilisées avec un autre contenu sont refusées', async () => {
  const reactivation = await marchandA.patch(`/api/venues/${venueA}/consignments/types/${typeA.id}`, { isActive: true });
  assert.equal(reactivation.status, 200, JSON.stringify(reactivation.body));
  const first = await marchandA.post(`/api/venues/${venueA}/consignments/deposits`, {
    typeId: typeA.id, quantity: 2, partyName: 'Client Idempotence',
    idempotencyKey: 'consign-test-key-reuse',
  });
  assert.equal(first.status, 201);
  const mismatch = await marchandA.post(`/api/venues/${venueA}/consignments/deposits`, {
    typeId: typeA.id, quantity: 3, partyName: 'Client Idempotence',
    idempotencyKey: 'consign-test-key-reuse',
  });
  assert.equal(mismatch.status, 409);
  assert.equal(mismatch.body.code, 'CONSIGNMENT_IDEMPOTENCY_REUSED');
  const keyRetour = await marchandA.post(
    `/api/venues/${venueA}/consignments/deposits/${first.body.data.transaction.id}/returns`,
    { quantity: 1, idempotencyKey: 'consign-test-key-cross-action' });
  assert.equal(keyRetour.status, 201);
  const keyMismatchAction = await marchandA.post(`/api/venues/${venueA}/consignments/deposits`, {
    typeId: typeA.id, quantity: 1, partyName: 'Autre client',
    idempotencyKey: 'consign-test-key-cross-action',
  });
  assert.equal(keyMismatchAction.status, 409);
  assert.equal(keyMismatchAction.body.code, 'CONSIGNMENT_IDEMPOTENCY_REUSED');
});

test('39.4 — les restitutions concurrentes ne dépassent pas le dépôt disponible', async () => {
  const depot = await marchandA.post(`/api/venues/${venueA}/consignments/deposits`, {
    typeId: typeA.id, quantity: 3, partyName: 'Client Concurrence',
    idempotencyKey: 'consign-test-concurrent-deposit',
  });
  assert.equal(depot.status, 201, JSON.stringify(depot.body));
  const results = await Promise.all([
    marchandA.post(`/api/venues/${venueA}/consignments/deposits/${depot.body.data.transaction.id}/returns`,
      { quantity: 2, idempotencyKey: 'consign-test-concurrent-return-1' }),
    marchandA.post(`/api/venues/${venueA}/consignments/deposits/${depot.body.data.transaction.id}/returns`,
      { quantity: 2, idempotencyKey: 'consign-test-concurrent-return-2' }),
  ]);
  assert.deepEqual(results.map((result) => result.status).sort(), [201, 409]);
  const balances = await marchandA.get(`/api/venues/${venueA}/consignments/balances?q=Client%20Concurrence`);
  assert.equal(balances.status, 200);
  assert.equal(balances.body.data[0].quantity_returned, 2);
  assert.equal(balances.body.data[0].quantity_outstanding, 1);
});

test('39.5 — une nouvelle tentative concurrente avec la même clé ne double pas une restitution', async () => {
  const depot = await marchandA.post(`/api/venues/${venueA}/consignments/deposits`, {
    typeId: typeA.id, quantity: 2, partyName: 'Client Idempotence Concurrente',
    idempotencyKey: 'consign-test-concurrent-idempotent-deposit',
  });
  assert.equal(depot.status, 201, JSON.stringify(depot.body));
  const cheminRetour = `/api/venues/${venueA}/consignments/deposits/${depot.body.data.transaction.id}/returns`;
  const requete = { quantity: 2, idempotencyKey: 'consign-test-concurrent-same-return' };
  const resultats = await Promise.all([marchandA.post(cheminRetour, requete), marchandA.post(cheminRetour, requete)]);
  assert.deepEqual(resultats.map((result) => result.status).sort(), [200, 201]);
  assert.equal(resultats.find((result) => result.status === 200).body.data.duplicate, true);
  const retours = await pool.query(
    `SELECT count(*)::int AS n,COALESCE(sum(quantity),0)::int AS quantity
       FROM consignment_transactions WHERE source_deposit_id=$1 AND direction='return'`,
    [depot.body.data.transaction.id]);
  assert.equal(retours.rows[0].n, 1);
  assert.equal(retours.rows[0].quantity, 2);
});

test('39.6 — une collision de code est retentée dans la même transaction sans l’invalider', async () => {
  const crypto = require('node:crypto');
  const { createConsignmentService } = require('../src/modules/catalog/consignment');
  const existant = (await pool.query(
    `SELECT public_code FROM consignment_transactions WHERE venue_id=$1 AND direction='deposit' LIMIT 1`, [venueA])).rows[0];
  assert.ok(existant?.public_code);
  const original = crypto.randomBytes;
  let appels = 0;
  let codeReussite;
  do {
    codeReussite = original.call(crypto, 8).toString('hex').toUpperCase();
  } while ((await pool.query(
    'SELECT 1 FROM consignment_transactions WHERE venue_id=$1 AND public_code=$2', [venueA, codeReussite])).rowCount);
  crypto.randomBytes = (size, ...args) => {
    if (size === 8) {
      appels += 1;
      return Buffer.from(appels === 1 ? existant.public_code : codeReussite, 'hex');
    }
    return original.call(crypto, size, ...args);
  };
  let resultat;
  try {
    const service = createConsignmentService({ pool });
    resultat = await service.creerDepot(venueA, {
      typeId: typeA.id, quantity: 1, partyName: 'Client Collision',
      idempotencyKey: 'consign-test-public-code-collision',
    });
  } finally {
    crypto.randomBytes = original;
  }
  assert.equal(appels, 2, 'un code existant est retenté une fois');
  assert.equal(resultat.duplicate, false);
  assert.equal(resultat.transaction.public_code, codeReussite);
  assert.ok((await pool.query(
    `SELECT 1 FROM consignment_transactions WHERE venue_id=$1 AND idempotency_key=$2`,
    [venueA, 'consign-test-public-code-collision'])).rowCount, 'la transaction a bien été validée');
});

test.after(async () => {
  try { await server?.close(); } catch (_) { /* déjà fermé */ }
  try { await pool?.end(); } catch (_) { /* déjà fermé */ }
});

test('le code protégé est remplacé après retrait partiel et inutilisable après le solde', async () => {
  const path=`/api/venues/${venueA}/consignments/deposits`;
  const d=await marchandA.post(path,{typeId:typeA.id,quantity:4,partyName:'Client code protégé',secureWithdrawal:true,idempotencyKey:'secure-deposit-rotation'});
  assert.equal(d.status,201,JSON.stringify(d.body));
  const {transaction,withdrawalCode}=d.body.data;
  assert.match(withdrawalCode,/^(?=.*[A-Z])(?=.*[2-9])[A-HJ-NP-Z2-9]{8}$/);
  const lookup=`/api/venues/${venueA}/consignments/lookup`;
  assert.equal((await marchandA.post(lookup,{code:withdrawalCode})).body.data.reference,transaction.public_code);
  assert.notEqual((await pool.query('SELECT code_hash FROM consignment_withdrawal_credentials WHERE deposit_id=$1',[transaction.id])).rows[0].code_hash,withdrawalCode);
  const retour=(code,key,quantity)=>marchandA.post(`${path}/${transaction.id}/returns`,{quantity,idempotencyKey:key,withdrawalCode:code});
  await pool.query(`INSERT INTO platform_settings(key,value) VALUES ('consignment.allow_partial','false'),('consignment.expiry_days','7') ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`);
  try {
    assert.equal((await retour(withdrawalCode,'partial-disabled',1)).body.code,'CONSIGNMENT_PARTIAL_DISABLED');
    await pool.query(`UPDATE platform_settings SET value='true' WHERE key='consignment.allow_partial'`);
  const partial=await retour(withdrawalCode,'secure-partial-rotation',1);
  assert.equal(partial.status,201,JSON.stringify(partial.body));
  assert.equal((await pool.query('SELECT ceil(extract(epoch FROM expires_at-now())/86400)::int AS days FROM consignment_withdrawal_credentials WHERE deposit_id=$1',[transaction.id])).rows[0].days,7);
  const next=partial.body.data.withdrawalCode;
  assert.match(next,/^(?=.*[A-Z])(?=.*[2-9])[A-HJ-NP-Z2-9]{8}$/); assert.notEqual(next,withdrawalCode);
  assert.equal((await retour(withdrawalCode,'secure-rejected-old-code',1)).body.code,'CONSIGNMENT_INVALID_WITHDRAWAL_CODE');
  assert.equal((await retour(next,'secure-final-rotation',3)).status,201);
  assert.equal((await marchandA.post(lookup,{code:next})).status,404);
  assert.equal((await retour(next,'secure-rejected-used-code',1)).body.code,'CONSIGNMENT_INVALID_WITHDRAWAL_CODE');
  } finally { await pool.query(`DELETE FROM platform_settings WHERE key IN ('consignment.allow_partial','consignment.expiry_days')`); }
});

test('après cinq erreurs de code, le verrou persiste et expire', async () => {
  await pool.query('DELETE FROM consignment_withdrawal_attempts');
  const path=`/api/venues/${venueA}/consignments/deposits`;
  const d=await marchandA.post(path,{typeId:typeA.id,quantity:1,partyName:'Client verrou',secureWithdrawal:true,idempotencyKey:'secure-lock-deposit'});
  assert.equal(d.status,201,JSON.stringify(d.body));
  const {transaction,withdrawalCode}=d.body.data;
  const retour=(code,key)=>marchandA.post(`${path}/${transaction.id}/returns`,{quantity:1,idempotencyKey:key,withdrawalCode:code});
  for(let i=0;i<5;i++) assert.equal((await retour('0'.repeat(32),`secure-wrong-code-${i}`)).status,409);
  const locked=await retour(withdrawalCode,'secure-valid-but-locked');
  assert.equal(locked.status,429);assert.equal(locked.body.code,'CONSIGNMENT_WITHDRAWAL_LOCKED');
  await pool.query("UPDATE consignment_withdrawal_attempts SET reset_at=now()-interval '1 second'");
  assert.equal((await retour(withdrawalCode,'secure-valid-after-lock')).status,201);
});

test('dépôt de 25 000 FCFA, retrait partiel et rotation du code sans mêler les types articles', async () => {
  const root=`/api/venues/${venueA}/consignments`;
  const data={kind:'cash',currency:'XOF',amount:25000,partyName:'Client Argent',idempotencyKey:'cash-deposit-25000'};
  assert.equal((await marchandA.post(`${root}/deposits`,{...data,currency:'EUR'})).status,400);
  const d=await marchandA.post(`${root}/deposits`,data);
  assert.equal(d.status,201,JSON.stringify(d.body));
  const {transaction,withdrawalCode}=d.body.data;
  assert.equal(Number(transaction.total_xof),25000);
  assert.equal((await marchandA.post(`${root}/deposits`,data)).status,200);
  const r=await marchandA.post(`${root}/deposits/${transaction.id}/returns`,{withdrawalCode,quantity:12000,idempotencyKey:'cash-return-12000'});
  assert.equal(r.status,201,JSON.stringify(r.body));
  assert.notEqual(r.body.data.withdrawalCode,withdrawalCode);
  const b=await marchandA.get(`${root}/balances?q=Client%20Argent`);
  assert.equal(Number(b.body.data[0].outstanding_xof),13000);
  assert.equal(b.body.data[0].cash_xof,true);
  assert.ok(!(await marchandA.get(`${root}/types?archives=1`)).body.data.some(x=>x.id===transaction.type_id));
});

test('le PDG consulte les soldes inter-établissements sans exposer de secret',async()=>{
  await createUser(pool,{username:'pdg.consign',displayName:'PDG Consignation',admin:true});
  const pdg=await connexion('pdg.consign');
  assert.equal((await marchandA.get('/api/admin/consignments')).status,403);
  const r=await pdg.get('/api/admin/consignments?q=Consignation%20A');
  assert.equal(r.status,200,JSON.stringify(r.body));
  assert.ok(r.body.data.some(x=>x.type_name==='Argent consigné'));
  assert.ok(r.body.data.every(x=>x.venue_name==='Établissement Consignation A'&&!('code_hash' in x)));
});

test('un renouvellement motivé invalide le code précédent sans mouvement de solde',async()=>{
 const path=`/api/venues/${venueA}/consignments/deposits`;
 await pool.query('DELETE FROM consignment_withdrawal_attempts');
 const d=(await marchandA.post(path,{typeId:typeA.id,quantity:2,partyName:'Code oublié',idempotencyKey:'renew-code-test',secureWithdrawal:true})).body.data;
 const r=await marchandA.post(`${path}/${d.transaction.id}/renew-code`,{motif:'Client a perdu son reçu'});
 assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.data.remaining,2);assert.notEqual(r.body.data.withdrawalCode,d.withdrawalCode);
 assert.equal((await marchandA.post(`${path}/${d.transaction.id}/returns`,{quantity:2,idempotencyKey:'renew-old-rejected',withdrawalCode:d.withdrawalCode})).status,409);
 assert.equal((await marchandA.post(`${path}/${d.transaction.id}/returns`,{quantity:2,idempotencyKey:'renew-new-accepted',withdrawalCode:r.body.data.withdrawalCode})).status,201);
});

test('annulation motivée : dépôt conservé, code invalidé et sortie des soldes',async()=>{
 const root=`/api/venues/${venueA}/consignments`;
 const d=(await marchandA.post(`${root}/deposits`,{typeId:typeA.id,quantity:2,partyName:'Dépôt erroné',idempotencyKey:'cancel-deposit-test',secureWithdrawal:true})).body.data;
 const p=`${root}/deposits/${d.transaction.id}`;
 assert.equal((await marchandA.post(`${p}/cancel`,{motif:'Saisie erronée'})).status,400);
 assert.equal((await marchandA.post(`${p}/cancel`,{motif:'Saisie erronée',noCustody:true})).status,200);
 assert.equal((await marchandA.post(`${p}/returns`,{quantity:2,withdrawalCode:d.withdrawalCode,idempotencyKey:'cancelled-return-test'})).status,409);
 assert.equal((await marchandA.get(`${root}/balances`)).body.data.some(x=>x.deposit_id===d.transaction.id),false);
 assert.equal((await pool.query('SELECT 1 FROM consignment_transactions WHERE id=$1',[d.transaction.id])).rowCount,1);
});

test('Consignation libre : description conservée, historique et retrait du lot avec code',async()=>{
  const base=`/api/venues/${venueA}/consignments`, itemsDescription='2 tequilas et 1 Rhino';
  const body={kind:'free_items',itemsDescription,secureWithdrawal:true,idempotencyKey:'depot-texte-libre'};
  const d=await marchandA.post(base+'/deposits',body);assert.equal(d.status,201,JSON.stringify(d.body));
  const {transaction,withdrawalCode}=d.body.data;assert.equal(transaction.items_description,itemsDescription);assert.equal(transaction.party_name,'');assert.match(withdrawalCode,/^[A-HJ-NP-Z2-9]{8}$/);
  assert.equal((await marchandA.post(base+'/deposits',{...body,itemsDescription:'Autre dépôt'})).status,409);
  const history=await marchandA.get(base+'/transactions?q=Rhino');assert.equal(history.status,200,JSON.stringify(history.body));assert.ok(history.body.data.some(x=>x.items_description===itemsDescription));
  const r=await marchandA.post(base+`/deposits/${transaction.id}/returns`,{quantity:1,withdrawalCode,idempotencyKey:'retour-texte-libre'});assert.equal(r.status,201,JSON.stringify(r.body));assert.equal(r.body.data.transaction.items_description,itemsDescription);
});
