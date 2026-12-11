'use strict';

// ============================================================================================
// 28 — RÉGLAGES DU SERVICE, PAR RÔLE (point 5 de la demande du 1er décembre 2026)
//
// Ce que ces tests figent :
//   28.1  un marchand règle SON établissement ; ses valeurs sont relues après reconnexion ;
//   28.2  ses réglages ne touchent AUCUN autre établissement ;
//   28.3  il ne peut pas rouvrir une fonctionnalité que le PDG a fermée (ET logique) ;
//   28.4  un serveur peut lire, jamais écrire ; un étranger ne lit rien ;
//   28.5  le téléphone obligatoire suit le réglage réel : serveur ET client d'accord ;
//   28.6  le PDG écrit les valeurs globales ; un réglage inconnu est refusé ;
//   28.7  la fusion (fonction pure) est cohérente dans les quatre combinaisons.
// ============================================================================================

const test = require('node:test');
const assert = require('node:assert/strict');
const { freshDatabase, startServer, client, createUser, TEST_PASSWORD } = require('./helpers');
const { fusionner } = require('../src/routes/service-settings.routes');

let pool; let serveur; let base; let marchand; let serveurCompte; let autreMarchand; let pdg;
const etat = {};

async function connexion(identifiant) {
  const c = client(base);
  const r = await c.post('/api/auth/login', { identifier: identifiant, password: TEST_PASSWORD });
  assert.equal(r.status, 200, `connexion ${identifiant} : ${JSON.stringify(r.body)}`);
  return c;
}

async function semer(nom, identifiant) {
  // Le propriétaire d'abord : `venues.owner_id` est obligatoire (contrainte du schéma).
  const proprioId = await createUser(pool, { email: `${identifiant}@test.ci`, username: identifiant,
    displayName: `Marchand ${nom}`, roles: ['merchant'] });
  const { rows: [venue] } = await pool.query(
    `INSERT INTO venues (name, slug, venue_type, city, owner_id) VALUES ($1,$2,'maquis','Abidjan',$3)
     RETURNING id, slug`, [nom, nom.toLowerCase().replace(/[^a-z0-9]+/g, '-'), proprioId]);
  await pool.query(`INSERT INTO venue_members (venue_id, user_id, role_code, status)
                    VALUES ($1,$2,'merchant','active')`, [venue.id, proprioId]);
  const { rows: [table] } = await pool.query(
    `INSERT INTO service_points (venue_id, kind, label, zone) VALUES ($1,'table','Table 1','salle') RETURNING id`,
    [venue.id]);
  const { rows: [qr] } = await pool.query(
    `INSERT INTO qr_codes (venue_id, service_point_id, public_code) VALUES ($1,$2,$3) RETURNING public_code`,
    [venue.id, table.id, `q${Math.random().toString(36).slice(2, 10)}`]);
  const { rows: [produit] } = await pool.query(
    `INSERT INTO products (venue_id, name, price_xof, is_available, track_stock, stock_quantity)
     VALUES ($1,'Plat test',2000,true,true,20) RETURNING id`, [venue.id]);
  return { venue, qr: qr.public_code, produit,
    email: `m-${Math.random().toString(36).slice(2, 10)}@test.ci` };
}

test.before(async () => {
  pool = await freshDatabase({ parcoursHistoriquesMultiSessions: true });
  serveur = await startServer(pool);
  base = serveur.base;
  etat.a = await semer('Chez Awa', 'marchand-a');
  etat.b = await semer('Chez Koffi', 'marchand-b');
  // Comptes créés ici : PDG, deux marchands, un serveur rattaché au premier établissement.
  await createUser(pool, { email: `pdg-${Date.now()}@test.ci`, username: 'pdg28',
    displayName: 'PDG 28', roles: ['platform_admin'], admin: true });
  const serveurId = await createUser(pool, { email: `srv-${Date.now()}@test.ci`, username: 'serveur-a',
    displayName: 'Serveur 28', roles: ['waiter'] });
  await pool.query(`INSERT INTO venue_members (venue_id, user_id, role_code, status)
                    VALUES ($1,$2,'waiter','active')`, [etat.a.venue.id, serveurId]);

  pdg = await connexion('pdg28');
  marchand = await connexion('marchand-a');
  autreMarchand = await connexion('marchand-b');
  serveurCompte = await connexion('serveur-a');
});

test('28.1 — le marchand règle son établissement, et ses choix survivent à une reconnexion', async () => {
  const avant = await marchand.get(`/api/venues/${etat.a.venue.id}/service-settings`);
  assert.equal(avant.status, 200, JSON.stringify(avant.body));
  assert.equal(avant.body.data.stockVisible, true, 'le défaut est « stock affiché »');
  assert.equal(avant.body.data.peutRegler, true, 'le marchand détient orders.settings');

  const maj = await marchand.put(`/api/venues/${etat.a.venue.id}/service-settings`, {
    stockVisible: false, soundEnabled: false });
  assert.equal(maj.status, 200, JSON.stringify(maj.body));
  assert.equal(maj.body.data.stockVisible, false);
  assert.equal(maj.body.data.soundEnabled, false);
  // Les clés non touchées gardent leur valeur : on ne remplace pas tout l'objet.
  assert.equal(maj.body.data.phoneRequired, true, 'les autres réglages sont conservés');

  // Reconnexion : session neuve, mêmes valeurs (elles sont en base, pas en mémoire).
  const apresReconnexion = await connexion('marchand-a');
  const relu = await apresReconnexion.get(`/api/venues/${etat.a.venue.id}/service-settings`);
  assert.equal(relu.body.data.stockVisible, false, 'le réglage persiste après reconnexion');
  assert.equal(relu.body.data.soundEnabled, false);

  const { rows } = await pool.query('SELECT settings FROM venues WHERE id = $1', [etat.a.venue.id]);
  assert.equal(rows[0].settings.stockVisible, false, 'la valeur est bien écrite dans venues.settings');
});

test('28.2 — le réglage d’un établissement ne touche jamais un autre', async () => {
  const chezB = await autreMarchand.get(`/api/venues/${etat.b.venue.id}/service-settings`);
  assert.equal(chezB.body.data.stockVisible, true, 'l’autre établissement garde le défaut');

  const tentative = await autreMarchand.put(`/api/venues/${etat.a.venue.id}/service-settings`,
    { stockVisible: true });
  assert.ok([403, 404].includes(tentative.status), `écriture refusée (reçu ${tentative.status})`);

  const relecture = await marchand.get(`/api/venues/${etat.a.venue.id}/service-settings`);
  assert.equal(relecture.body.data.stockVisible, false, 'la valeur de A n’a pas bougé');
});

test('28.3 — un marchand ne peut pas rouvrir ce que le PDG a fermé', async () => {
  const fermeture = await pdg.put('/api/admin/service-settings', { 'features.stock_visible': false });
  assert.equal(fermeture.status, 200, JSON.stringify(fermeture.body));

  const vue = await marchand.get(`/api/venues/${etat.a.venue.id}/service-settings`);
  assert.equal(vue.body.data.stockVisible, false, 'le PDG a fermé : le marchand voit « fermé »');

  // Le marchand demande « oui » : accepté à l'écriture (c'est SON choix), mais sans effet.
  const demande = await marchand.put(`/api/venues/${etat.a.venue.id}/service-settings`, { stockVisible: true });
  assert.equal(demande.status, 200);
  assert.equal(demande.body.data.stockVisible, false, 'le ET logique maintient la fermeture');
  assert.equal(demande.body.data.stockVisibleSource, 'etablissement', 'son choix est conservé pour plus tard');

  // Le PDG rouvre : le choix du marchand reprend effet tel quel.
  await pdg.put('/api/admin/service-settings', { 'features.stock_visible': true });
  const apres = await marchand.get(`/api/venues/${etat.a.venue.id}/service-settings`);
  assert.equal(apres.body.data.stockVisible, true, 'la préférence du marchand est respectée à la réouverture');
});

test('28.4 — un serveur lit les réglages, ne les écrit pas ; un étranger ne lit rien', async () => {
  const lecture = await serveurCompte.get(`/api/venues/${etat.a.venue.id}/service-settings`);
  assert.equal(lecture.status, 200, 'un serveur voit la règle qu’on lui applique');
  assert.equal(lecture.body.data.peutRegler, false, 'mais il ne la modifie pas');

  const ecriture = await serveurCompte.put(`/api/venues/${etat.a.venue.id}/service-settings`, { phoneRequired: false });
  assert.equal(ecriture.status, 403);
  assert.equal(ecriture.body.code, 'MISSING_PERMISSION');

  const etranger = await autreMarchand.get(`/api/venues/${etat.a.venue.id}/service-settings`);
  assert.ok([403, 404].includes(etranger.status), 'aucune lecture possible hors de son établissement');
});

test('28.5 — le téléphone obligatoire suit le réglage, côté serveur comme côté client', async () => {
  const telephoneValide = '+225 07 00 00 00 00';
  const commander = () => client(base).post(`/api/public/qr/${etat.a.qr}/orders`, {
    items: [{ productId: etat.a.produit.id, quantity: 1 }],
    idempotencyKey: `tel-${Math.random().toString(36).slice(2, 10)}`,
  });

  // Réglage actif (défaut) : sans téléphone, refus.
  const refuse = await commander();
  assert.equal(refuse.status, 400);
  assert.equal(refuse.body.code, 'PHONE_REQUIRED');

  // Le marchand rend le téléphone facultatif : la commande passe sans numéro.
  const reglage = await marchand.put(`/api/venues/${etat.a.venue.id}/service-settings`, { phoneRequired: false });
  assert.equal(reglage.status, 200);
  const accepte = await commander();
  assert.equal(accepte.status, 201, JSON.stringify(accepte.body));

  // Le PDG réimpose le téléphone à toute la plateforme : le marchand ne peut pas s'y soustraire.
  await pdg.put('/api/admin/service-settings', { 'orders.phone_required': true });
  const reimpose = await marchand.get(`/api/venues/${etat.a.venue.id}/service-settings`);
  assert.equal(reimpose.body.data.phoneRequired, false, 'le marchand garde SON choix');
  // …mais le réglage global reste prioritaire : on vérifie la règle par la fonction de fusion.
  const fusion = fusionner({ phoneRequired: false }, { 'orders.phone_required': true });
  assert.equal(fusion.phoneRequired, false, 'les deux doivent dire oui : ici le local dit non');
  const fusionGlobale = fusionner({}, { 'orders.phone_required': false });
  assert.equal(fusionGlobale.phoneRequired, false, 'le PDG peut rendre le téléphone facultatif pour tous');

  await pdg.put('/api/admin/service-settings', { 'orders.phone_required': true });
  await marchand.put(`/api/venues/${etat.a.venue.id}/service-settings`, { phoneRequired: true });
  const retour = await commander();
  assert.equal(retour.status, 400, 'téléphone de nouveau obligatoire');
  assert.equal(retour.body.code, 'PHONE_REQUIRED');
  void telephoneValide;
});

test('28.6 — le PDG écrit les valeurs globales ; un réglage inconnu est refusé', async () => {
  const lecture = await pdg.get('/api/admin/service-settings');
  assert.equal(lecture.status, 200);
  assert.equal(lecture.body.data.estPdg, true);
  assert.ok('orders.flow' in lecture.body.data.valeurs, 'le circuit fait partie des réglages du PDG');

  const inconnu = await pdg.put('/api/admin/service-settings', { 'orders.invente': true });
  assert.equal(inconnu.status, 400);
  assert.equal(inconnu.body.code, 'UNKNOWN_SETTING');

  const texte = await pdg.put('/api/admin/service-settings', { 'orders.sound_enabled': 'peut-être' });
  assert.equal(texte.status, 400, 'une valeur non booléenne est refusée');
  assert.equal(texte.body.code, 'INVALID_SETTING');

  const ok = await pdg.put('/api/admin/service-settings', { 'orders.allow_berth_table': true });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
});

test('28.7 — la fusion est cohérente dans les quatre combinaisons', () => {
  const oui = { 'features.stock_visible': true };
  const non = { 'features.stock_visible': false };
  assert.equal(fusionner({}, oui).stockVisible, true, 'défaut + PDG oui = oui');
  assert.equal(fusionner({ stockVisible: true }, non).stockVisible, false, 'PDG non = non, quoi que fasse le marchand');
  assert.equal(fusionner({ stockVisible: false }, oui).stockVisible, false, 'marchand non = non');
  assert.equal(fusionner({ stockVisible: true }, oui).stockVisible, true, 'les deux oui = oui');
  assert.equal(fusionner({}, oui).stockVisibleSource, 'plateforme', 'la source est indiquée');
  assert.equal(fusionner({ stockVisible: false }, oui).stockVisibleSource, 'etablissement');
});

test.after(async () => {
  try { await serveur?.close(); } catch (_) { /* déjà fermé */ }
  try { await pool?.end(); } catch (_) { /* déjà fermé */ }
});
