'use strict';

// Phase 3 — espace marchand, testé de bout en bout sur l'API réelle.
//
// Les 14 points de la consigne sont couverts dans l'ordre, avec DEUX établissements réels :
//   inscription 1 et 2 → validation (et refus motivé) par l'administration → connexion →
//   fiche établissement → catégories → produits (photos, prix) → modification/archivage →
//   thème → persistance après reconnexion → déconnexion/reconnexion →
//   tentative d'accès croisé → blocage d'un compte suspendu.

const test = require('node:test');
const assert = require('node:assert');
const { freshDatabase, startServer, client, createUser, activerProprietaire, TEST_PASSWORD } = require('./helpers');

let pool; let server; let base;
let pdg;                       // administrateur général
let gestionnaire;              // gestionnaire autorisé à valider
const MDP = '493721';   // mot de passe des deux marchands
let demandeA; let demandeB; let demandeC;

// Une image PNG 1×1 valide : le serveur vérifie la signature binaire, pas l'extension.
const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const inscription = (suffixe, extras = {}) => ({
  venueName: `Établissement ${suffixe}`,
  venueType: 'maquis',
  ownerName: `Responsable ${suffixe}`,
  phone: '0707000000',
  city: 'Abidjan',
  address: 'Rue des Jardins, Cocody',
  email: `marche.${suffixe.toLowerCase()}@exemple.ci`,
  password: MDP,
  ...extras,
});

async function connexion(identifiant, motDePasse = TEST_PASSWORD) {
  const c = client(base);
  const r = await c.post('/api/auth/login', { identifier: identifiant, password: motDePasse });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return { c, r };
}

test.before(async () => {
  pool = await freshDatabase({ parcoursHistoriquesMultiSessions: true });
  pdg = await createUser(pool, { email: 'pdg@marche.ci', username: 'pdg', displayName: 'PDG Marché', admin: true });
  gestionnaire = await createUser(pool, { email: 'gest@marche.ci', username: 'gestion', displayName: 'Gestion Marché', roles: ['platform_manager'] });
  // Le gestionnaire reçoit les droits de validation, comme le ferait le PDG dans l'administration.
  await pool.query(
    `INSERT INTO user_permissions (user_id, permission_code, granted_by, granted_at, allowed)
     SELECT $1, code, $2, now(), true FROM permissions
      WHERE code IN ('merchants.view','merchants.validate','merchants.refuse')
     ON CONFLICT DO NOTHING`, [gestionnaire, pdg]);
  ({ server, base } = await startServer(pool));
});

test.after(async () => { await server.close(); await pool.end(); });

// ---------------------------------------------------------------------------------------------
test('13.1 — deux inscriptions autonomes : comptes « en attente », aucun accès aux fonctions', async () => {
  const anonyme = client(base);
  const a = await anonyme.post('/api/public/registration', inscription('Baobab'));
  const b = await anonyme.post('/api/public/registration', inscription('Palmier', { venueType: 'bar', city: 'Bouaké' }));
  const c = await anonyme.post('/api/public/registration', inscription('Refusé', { venueType: 'restaurant' }));
  for (const r of [a, b, c]) assert.equal(r.status, 201, JSON.stringify(r.body));
  demandeA = a.body.data; demandeB = b.body.data; demandeC = c.body.data;

  assert.equal(demandeA.status, 'pending');
  assert.notEqual(demandeA.venueId, demandeB.venueId, 'deux établissements distincts');
  assert.ok(demandeA.username, 'un identifiant de connexion est proposé');

  const { rows } = await pool.query(
    `SELECT v.status AS venue_status, u.status AS user_status, u.status_reason
       FROM venues v JOIN users u ON u.id = v.owner_id WHERE v.id = ANY($1::uuid[])`,
    [[demandeA.venueId, demandeB.venueId, demandeC.venueId]]);
  for (const ligne of rows) {
    assert.equal(ligne.venue_status, 'pending');
    assert.equal(ligne.user_status, 'pending');
    assert.equal(ligne.status_reason, '');
  }
});

test('13.2 — règles d’inscription tenues par le serveur (doublon, mot de passe faible, téléphone)', async () => {
  const anonyme = client(base);
  const doublon = await anonyme.post('/api/public/registration', inscription('Baobab'));
  assert.equal(doublon.status, 409);
  assert.equal(doublon.body.code, 'EMAIL_TAKEN');

  const faible = await anonyme.post('/api/public/registration', inscription('Faible', { password: 'court' }));
  assert.equal(faible.status, 400);
  assert.equal(faible.body.code, 'WEAK_PASSWORD');

  const telephone = await anonyme.post('/api/public/registration', inscription('Tel', { phone: '12' }));
  assert.equal(telephone.status, 400);
  assert.equal(telephone.body.code, 'PHONE_INVALID');

  // Le logo facultatif est accepté et stocké dans la base (aucun chemin de fichier local).
  const avecLogo = await anonyme.post('/api/public/registration', inscription('Logo', { logo: PNG_1PX }));
  assert.equal(avecLogo.status, 201, JSON.stringify(avecLogo.body));
  const { rows } = await pool.query('SELECT logo_url FROM venues WHERE id = $1', [avecLogo.body.data.venueId]);
  assert.match(rows[0].logo_url, /^\/api\/media\//);
});

test('13.3 — un compte en attente ne peut pas se connecter : le motif est affiché', async () => {
  const c = client(base);
  const r = await c.post('/api/auth/login', { identifier: demandeA.username, password: MDP });
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'ACCOUNT_PENDING');
  assert.match(r.body.error, /en attente de validation/i);

  // Mauvais mot de passe : message générique, aucune indication sur le statut du compte.
  const faux = await client(base).post('/api/auth/login', { identifier: demandeA.username, password: 'Mauvais-Mot-2026!' });
  assert.equal(faux.status, 401);
  assert.doesNotMatch(faux.body.error, /attente|valid/i);
});

test('13.4 — suivi public de la demande : statut et motif lisibles sans session', async () => {
  const anonyme = client(base);
  const enAttente = await anonyme.post('/api/public/registration/status', { identifier: demandeA.username });
  assert.equal(enAttente.status, 200);
  assert.equal(enAttente.body.data.status, 'pending');
  assert.equal(enAttente.body.data.known, true);

  const inconnu = await anonyme.post('/api/public/registration/status', { identifier: 'personne.ici' });
  assert.equal(inconnu.body.data.known, false, 'aucune énumération de comptes');
});

test('13.5 — validation par un gestionnaire autorisé ; refus motivé enregistré et communiqué', async () => {
  const {c:admin}=await connexion('pdg');
  for(const dossier of [demandeA,demandeB,demandeC])assert.equal((await admin.put(`/api/admin/merchants/${dossier.id}/responsable`,{managerId:gestionnaire})).status,200);
  const { c: gest } = await connexion('gestion');
  const valideA = await gest.post(`/api/admin/merchants/${demandeA.id}/status`, { status: 'active' });
  const valideB = await gest.post(`/api/admin/merchants/${demandeB.id}/status`, { status: 'active' });
  assert.equal(valideA.status, 200, JSON.stringify(valideA.body));
  assert.equal(valideB.status, 200);

  // Étape suivante du parcours réel : les deux marchands utilisent leur QR d'activation.
  // (Le détail complet de ce parcours est vérifié par test/17 ; ici on prépare les données.)
  await activerProprietaire(pool, demandeA.id);
  await activerProprietaire(pool, demandeB.id);

  const refus = await gest.post(`/api/admin/merchants/${demandeC.id}/status`, {
    status: 'refused', reason: 'Fiche incomplète : adresse introuvable.' });
  assert.equal(refus.status, 200, JSON.stringify(refus.body));
  assert.match(refus.body.data.status_reason, /adresse introuvable/i);

  // Les établissements suivent le compte : lui seul ne peut pas s'auto-valider.
  const { rows } = await pool.query(
    'SELECT status FROM venues WHERE id = ANY($1::uuid[])', [[demandeA.venueId, demandeB.venueId]]);
  assert.deepEqual(rows.map((ligne) => ligne.status), ['active', 'active']);

  // Le demandeur refusé retrouve le motif, puis se voit refuser la connexion avec ce motif.
  const suivi = await client(base).post('/api/public/registration/status', { identifier: demandeC.username });
  assert.equal(suivi.body.data.status, 'refused');
  assert.match(suivi.body.data.reason, /adresse introuvable/i);
  const connexionRefusee = await client(base).post('/api/auth/login', { identifier: demandeC.username, password: MDP });
  assert.equal(connexionRefusee.status, 403);
  assert.equal(connexionRefusee.body.code, 'ACCOUNT_REFUSED');
  assert.match(connexionRefusee.body.details.motif, /adresse introuvable/i);

  // Un compte refusé ne peut pas se connecter même avec le bon mot de passe : aucun jeton émis.
  const { rows: sessions } = await pool.query('SELECT count(*)::int AS n FROM sessions WHERE user_id = $1', [demandeC.id]);
  assert.equal(sessions[0].n, 0);
});

test('13.6 — connexion marchand : redirection vers son espace, jamais vers l’administration', async () => {
  const { r } = await connexion(demandeA.username, MDP);
  assert.equal(r.body.data.redirectTo, '/espace/');
  assert.ok(!r.body.data.user.roles.includes('platform_admin'));
  // Le PDG, lui, reste dirigé vers l'administration.
  const pdgConnexion = await connexion('pdg');
  assert.equal(pdgConnexion.r.body.data.redirectTo, '/admin/');
});

test('13.7 — tableau de bord : chiffres réels, à zéro sur un établissement neuf, puis exacts', async () => {
  const { c } = await connexion(demandeA.username, MDP);
  const vide = await c.get('/api/merchant/dashboard');
  assert.equal(vide.status, 200, JSON.stringify(vide.body));
  assert.equal(vide.body.data.produits, 0);
  assert.equal(vide.body.data.categories, 0);
  assert.equal(vide.body.data.tables, 0);
  assert.equal(vide.body.data.commandesNouvelles, 0);
  assert.equal(vide.body.data.commandesPayees, 0);

  // On crée de vraies données : le tableau de bord doit suivre, sans chiffre inventé.
  await c.post('/api/merchant/categories', { name: 'Grillades' });
  const categorie = (await c.get('/api/merchant/categories')).body.data.categories[0];
  await c.post('/api/merchant/products', { name: 'Poulet braisé', price: 2500, categoryId: categorie.id });
  await c.post('/api/merchant/products', { name: 'Poisson grillé', price: 3000, categoryId: categorie.id, isAvailable: false });
  await pool.query(
    `INSERT INTO service_points (venue_id, label, number) VALUES ($1,'Table 1',1)`, [demandeA.venueId]);

  const apres = (await c.get('/api/merchant/dashboard')).body.data;
  assert.equal(apres.produits, 2);
  assert.equal(apres.produitsDisponibles, 1);
  assert.equal(apres.categories, 1);
  assert.equal(apres.tables, 1);
  assert.equal(apres.tablesLibres, 1);
  assert.equal(apres.tablesOccupees, 0);
});

test('13.8 — fiche établissement : modification persistante, images en base', async () => {
  const { c } = await connexion(demandeA.username, MDP);
  const modif = await c.patch('/api/merchant/venue', {
    name: 'Maquis Le Baobab', phone: '0707112233', address: 'Boulevard Latrille, Cocody',
    city: 'Abidjan', venueType: 'restaurant', description: 'Grillades au feu de bois.',
    logo: PNG_1PX, cover: PNG_1PX,
  });
  assert.equal(modif.status, 200, JSON.stringify(modif.body));
  assert.equal(modif.body.data.name, 'Maquis Le Baobab');
  assert.match(modif.body.data.logo_url, /^\/api\/media\//);
  assert.match(modif.body.data.cover_url, /^\/api\/media\//);

  // Relecture après reconnexion : les données viennent de la base, pas d'un cache d'écran.
  const { c: nouveau } = await connexion(demandeA.username, MDP);
  const fiche = (await nouveau.get('/api/merchant/venue')).body.data;
  assert.equal(fiche.name, 'Maquis Le Baobab');
  assert.equal(fiche.venue_type, 'restaurant');
  assert.equal(fiche.description, 'Grillades au feu de bois.');
  assert.match(fiche.logo_url, /^\/api\/media\//);

  // L'image est réellement servie, avec le bon type et sans session (établissement actif).
  const image = await fetch(`${base}${fiche.logo_url}`);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('content-type'), 'image/png');
  const octets = Buffer.from(await image.arrayBuffer());
  assert.ok(octets.length > 50, 'le contenu de l’image est bien renvoyé');
  assert.equal(octets[0], 0x89, 'signature PNG conservée');
});

test('13.9 — une image non conforme est refusée, et le refus est explicite', async () => {
  const { c } = await connexion(demandeA.username, MDP);
  const faux = await c.patch('/api/merchant/venue', { logo: 'data:image/png;base64,QUJDREVG' }); // « ABCDEF »
  assert.equal(faux.status, 400);
  assert.equal(faux.body.code, 'IMAGE_INVALID');

  const mauvaisType = await c.patch('/api/merchant/venue', { logo: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' });
  assert.equal(mauvaisType.status, 400);
  assert.equal(mauvaisType.body.code, 'IMAGE_TYPE');
});

test('13.10 — catégories : création, modification, image, masquage, réactivation, ordre, archivage', async () => {
  const { c } = await connexion(demandeA.username, MDP);
  const biere = await c.post('/api/merchant/categories', { name: 'Bières', description: 'Locales et importées' });
  assert.equal(biere.status, 201, JSON.stringify(biere.body));
  const idBiere = biere.body.data.id;

  const jus = await c.post('/api/merchant/categories', { name: 'Jus naturels', image: PNG_1PX });
  assert.equal(jus.status, 201);
  assert.match(jus.body.data.image_url, /^\/api\/media\//);

  const doublon = await c.post('/api/merchant/categories', { name: 'bières' });
  assert.equal(doublon.status, 409, 'la comparaison ignore la casse');
  assert.equal(doublon.body.code, 'DUPLICATE_CATEGORY');

  const renommee = await c.patch(`/api/merchant/categories/${idBiere}`, { name: 'Bières fraîches', description: 'Servies très froides' });
  assert.equal(renommee.body.data.name, 'Bières fraîches');

  // Image ajoutée puis remplacée : l'ancienne référence est remplacée, pas dupliquée à l'écran.
  const avecImage = await c.patch(`/api/merchant/categories/${idBiere}`, { image: PNG_1PX });
  assert.match(avecImage.body.data.image_url, /^\/api\/media\//);
  const remplacee = await c.patch(`/api/merchant/categories/${idBiere}`, { image: PNG_1PX });
  assert.notEqual(remplacee.body.data.image_url, avecImage.body.data.image_url);

  const masquee = await c.patch(`/api/merchant/categories/${idBiere}`, { isActive: false });
  assert.equal(masquee.body.data.is_active, false);
  const reactivee = await c.patch(`/api/merchant/categories/${idBiere}`, { isActive: true });
  assert.equal(reactivee.body.data.is_active, true);

  // Ordre d'affichage : « Jus naturels » passe devant « Bières fraîches ».
  const avant = (await c.get('/api/merchant/categories')).body.data.categories;
  const ordreInverse = [avant[1].id, avant[0].id, ...avant.slice(2).map((x) => x.id)];
  await c.post('/api/merchant/categories/reorder', { ordre: ordreInverse });
  const apres = (await c.get('/api/merchant/categories')).body.data.categories;
  assert.equal(apres[0].id, ordreInverse[0]);
  assert.deepEqual(apres.map((x) => x.id), ordreInverse);

  // Archiver une catégorie qui contient des produits est refusé (aucun produit ne disparaît
  // par surprise) ; une catégorie vide s'archive, sans effacer la ligne.
  const grillades = apres.find((x) => x.name === 'Grillades');
  const refus = await c.del(`/api/merchant/categories/${grillades.id}`);
  assert.equal(refus.status, 409);
  assert.equal(refus.body.code, 'CATEGORY_NOT_EMPTY');
  const vide = apres.find((x) => x.name === 'Jus naturels');
  const archivee = await c.del(`/api/merchant/categories/${vide.id}`);
  assert.equal(archivee.status, 200);
  const reste = (await c.get('/api/merchant/categories')).body.data.categories;
  assert.ok(!reste.some((x) => x.id === vide.id), 'catégorie archivée hors de la liste');
  const { rows: ligne } = await pool.query('SELECT deleted_at FROM categories WHERE id = $1', [vide.id]);
  assert.ok(ligne[0].deleted_at, 'suppression logique : la ligne est conservée');
});

test('13.11 — produits : prix FCFA entier, photo, catégorie, disponibilité, menu QR', async () => {
  const { c } = await connexion(demandeA.username, MDP);
  const categories = (await c.get('/api/merchant/categories')).body.data.categories;
  const categorie = categories.find((x) => x.name === 'Bières fraîches');

  const produit = await c.post('/api/merchant/products', {
    name: 'Bière Flag', price: 1500, description: '65 cl', categoryId: categorie.id, image: PNG_1PX });
  assert.equal(produit.status, 201, JSON.stringify(produit.body));
  assert.equal(produit.body.data.price_xof, 1500);
  assert.match(produit.body.data.image_url, /^\/api\/media\//);

  // Prix non entier ou négatif : refusé, message clair (le FCFA n'a pas de centimes).
  const decimal = await c.post('/api/merchant/products', { name: 'Produit décimal', price: 1500.5 });
  assert.equal(decimal.status, 400);
  assert.equal(decimal.body.code, 'PRODUCT_PRICE');
  const negatif = await c.post('/api/merchant/products', { name: 'Produit négatif', price: -10 });
  assert.equal(negatif.status, 400);

  // Catégorie d'un autre établissement : refusée même si son identifiant est valide en base.
  const { c: cB } = await connexion(demandeB.username, MDP);
  const categorieB = (await cB.post('/api/merchant/categories', { name: 'Cocktails' })).body.data;
  const croisee = await c.post('/api/merchant/products', { name: 'Produit croisé', price: 1000, categoryId: categorieB.id });
  assert.equal(croisee.status, 400);
  assert.equal(croisee.body.code, 'CATEGORY_FOREIGN');

  // Ajout en série : trois produits d'un coup, un refus n'empêche pas les autres.
  const serie = await c.post('/api/merchant/products', { produits: [
    { name: 'Eau minérale', price: 500 }, { name: 'Sucrerie', price: 300 },
    { name: 'x', price: 100 }] });
  assert.equal(serie.status, 201);
  assert.equal(serie.body.data.crees.length, 2);
  assert.equal(serie.body.data.refuses.length, 1);

  // Un produit indisponible sort du menu QR ; les autres y restent, photo comprise.
  await pool.query(
    `INSERT INTO service_points (venue_id, label, number) VALUES ($1,'Table 2',2)`, [demandeA.venueId]);
  const { rows: table } = await pool.query(
    'SELECT id FROM service_points WHERE venue_id = $1 ORDER BY number LIMIT 1', [demandeA.venueId]);
  await pool.query(
    `INSERT INTO qr_codes (venue_id, service_point_id, public_code, kind, label) VALUES ($1,$2,'qrbaobab01','table','Table 1')`,
    [demandeA.venueId, table[0].id]);

  const menuAvant = (await client(base).get('/api/public/qr/qrbaobab01')).body.data.menu;
  assert.ok(menuAvant.some((p) => p.name === 'Bière Flag'), 'produit disponible présent');
  assert.ok(menuAvant.some((p) => p.name === 'Eau minérale'));

  const idBiere = menuAvant.find((p) => p.name === 'Bière Flag').id;
  await c.patch(`/api/merchant/products/${idBiere}`, { isAvailable: false });
  const menuApres = (await client(base).get('/api/public/qr/qrbaobab01')).body.data.menu;
  assert.ok(!menuApres.some((p) => p.id === idBiere), 'produit indisponible absent du menu QR');
  assert.ok(!menuApres.some((p) => p.name === 'Poisson grillé'), 'produit masqué absent');
});

test('13.12 — modification du prix, masquage, réactivation et archivage d’un produit', async () => {
  const { c } = await connexion(demandeA.username, MDP);
  const liste = (await c.get('/api/merchant/products?statut=tous')).body.data.produits;
  const eau = liste.find((p) => p.name === 'Eau minérale');

  const prix = await c.patch(`/api/merchant/products/${eau.id}`, { price: 700 });
  assert.equal(prix.body.data.price_xof, 700);

  const renomme = await c.patch(`/api/merchant/products/${eau.id}`, { name: 'Eau minérale 50 cl' });
  assert.equal(renomme.body.data.name, 'Eau minérale 50 cl');

  const image = await c.patch(`/api/merchant/products/${eau.id}`, { image: PNG_1PX });
  assert.match(image.body.data.image_url, /^\/api\/media\//);

  await c.patch(`/api/merchant/products/${eau.id}`, { isAvailable: false });
  const indisponible = (await c.get('/api/merchant/products?statut=indisponibles')).body.data.produits;
  assert.ok(indisponible.some((p) => p.id === eau.id));
  await c.patch(`/api/merchant/products/${eau.id}`, { isAvailable: true });
  const disponible = (await c.get('/api/merchant/products?statut=actifs')).body.data.produits;
  assert.ok(disponible.some((p) => p.id === eau.id));

  // Archivage : la ligne reste en base (historique des commandes préservé), mais sort de la carte.
  const archive = await c.del(`/api/merchant/products/${eau.id}`);
  assert.equal(archive.status, 200);
  const apresArchivage = (await c.get('/api/merchant/products?statut=tous')).body.data.produits;
  assert.ok(!apresArchivage.some((p) => p.id === eau.id));
  const { rows } = await pool.query('SELECT deleted_at FROM products WHERE id = $1', [eau.id]);
  assert.ok(rows[0].deleted_at, 'suppression logique : la ligne est conservée');
});

test('13.13 — couleurs : imposées par le PDG, le marchand ne peut pas les changer', async () => {
  const { c } = await connexion(demandeA.username, MDP);
  // L'ancien choix libre est fermé côté serveur : la requête la plus directe est refusée.
  const refus = await c.put('/api/merchant/theme', { theme: 'noir_or' });
  assert.equal(refus.status, 403, JSON.stringify(refus.body));
  assert.equal(refus.body.code, 'THEME_IMPOSE');

  // La charte du PDG est exposée publiquement, avec ses trois couleurs et sa version.
  const fiche = await c.get('/api/merchant/venue');
  assert.equal(fiche.status, 200, JSON.stringify(fiche.body));
  const settings = await client(base).get('/api/public/settings');
  assert.equal(settings.status, 200);
  const charte = settings.body.data;
  assert.match(charte.accentColor, /^#[0-9a-f]{6}$/i);
  assert.match(charte.backgroundColor, /^#[0-9a-f]{6}$/i);
  assert.match(charte.priceColor, /^#[0-9a-f]{6}$/i);
  assert.ok(Number(charte.charteVersion) >= 1);

  // Les routes protégées restent protégées (aucun relâchement de sécurité).
  assert.equal((await client(base).get('/api/merchant/products')).status, 401);
});

test('13.14 — isolation : aucun accès croisé par URL, corps ou identifiant deviné', async () => {
  const { c: cA } = await connexion(demandeA.username, MDP);
  const { c: cB } = await connexion(demandeB.username, MDP);

  const produitsA = (await cA.get('/api/merchant/products?statut=tous')).body.data.produits;
  assert.ok(produitsA.length >= 2);
  const idProduitA = produitsA[0].id;

  // B ne voit pas les produits de A dans sa propre liste.
  const produitsB = (await cB.get('/api/merchant/products?statut=tous')).body.data.produits;
  assert.ok(!produitsB.some((p) => p.id === idProduitA), 'aucune fuite dans la liste');

  // B tente de modifier / archiver un produit de A en connaissant son identifiant : 404.
  const modification = await cB.patch(`/api/merchant/products/${idProduitA}`, { price: 1 });
  assert.equal(modification.status, 404);
  const archivage = await cB.del(`/api/merchant/products/${idProduitA}`);
  assert.equal(archivage.status, 404);

  // Le produit de A est intact après ces tentatives.
  const { rows } = await pool.query('SELECT price_xof, deleted_at FROM products WHERE id = $1', [idProduitA]);
  assert.notEqual(rows[0].price_xof, 1);
  assert.equal(rows[0].deleted_at, null);

  // Même chose sur les catégories et sur la fiche établissement.
  const categorieA = (await cA.get('/api/merchant/categories')).body.data.categories[0];
  assert.equal((await cB.patch(`/api/merchant/categories/${categorieA.id}`, { name: 'Détournée' })).status, 404);
  assert.equal((await cB.del(`/api/merchant/categories/${categorieA.id}`)).status, 404);
  const ficheB = (await cB.get('/api/merchant/venue')).body.data;
  assert.notEqual(ficheB.name, 'Maquis Le Baobab');
  assert.equal(ficheB.name, 'Établissement Palmier');

  // Aucune route ne prend un identifiant d'établissement : les adresses « croisées » n'existent pas.
  for (const route of [`/api/merchant/venue/${demandeA.venueId}`, `/api/venues/${demandeA.venueId}/products`]) {
    const r = await cB.get(route);
    assert.ok([401, 403, 404].includes(r.status), `${route} → ${r.status}`);
  }

  // Les compteurs sont bien ceux de chaque établissement.
  const tableauB = (await cB.get('/api/merchant/dashboard')).body.data;
  assert.equal(tableauB.categories, 1, 'B n’a qu’une catégorie (la sienne)');
});

test('13.15 — déconnexion : la session est fermée côté serveur et l’accès est refusé ensuite', async () => {
  const { c } = await connexion(demandeA.username, MDP);
  const cookie = c.cookie;
  const compter = async () => (await pool.query(
    `SELECT count(*)::int AS n FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE u.username = $1 AND s.revoked_at IS NULL`, [demandeA.username])).rows[0].n;
  assert.equal((await c.get('/api/merchant/state')).status, 200);
  const avant = await compter();
  const sortie = await c.post('/api/auth/logout');
  assert.equal(sortie.status, 200);

  // Le cookie est effacé par le serveur ; un rejeu du même cookie ne redonne aucun accès.
  assert.match(c.cookie, /^$|md_session=$/);
  assert.equal(await compter(), avant - 1, 'la session de cette connexion est révoquée en base');
  const rejeu = await fetch(`${base}/api/merchant/state`, { headers: { cookie } });
  assert.equal(rejeu.status, 401);
});

test('13.16 — compte suspendu : connexion refusée avec motif, sessions ouvertes coupées', async () => {
  const { c: cB } = await connexion(demandeB.username, MDP);
  assert.equal((await cB.get('/api/merchant/dashboard')).status, 200);

  const { c: pdgClient } = await connexion('pdg');
  const suspension = await pdgClient.post(`/api/admin/merchants/${demandeB.id}/status`, {
    status: 'suspended', reason: 'Impayé de l’abonnement.' });
  assert.equal(suspension.status, 200, JSON.stringify(suspension.body));

  // La session ouverte tombe immédiatement (révocation côté serveur).
  const apres = await cB.get('/api/merchant/dashboard');
  assert.equal(apres.status, 401);

  // La reconnexion est refusée, avec le motif enregistré.
  const reconnexion = await client(base).post('/api/auth/login', { identifier: demandeB.username, password: MDP });
  assert.equal(reconnexion.status, 403);
  assert.equal(reconnexion.body.code, 'ACCOUNT_SUSPENDED');
  assert.match(reconnexion.body.details.motif, /impayé/i);
  const suivi = await client(base).post('/api/public/registration/status', { identifier: demandeB.username });
  assert.equal(suivi.body.data.status, 'suspended');
  assert.match(suivi.body.data.reason, /impayé/i);
});

test('13.17 — un marchand ne peut jamais valider son propre compte ni ceux des autres', async () => {
  const { c: cA } = await connexion(demandeA.username, MDP);
  const auto = await cA.post(`/api/admin/merchants/${demandeA.id}/status`, { status: 'active' });
  assert.ok([401, 403].includes(auto.status), `auto-validation refusée (${auto.status})`);
  const autre = await cA.post(`/api/admin/merchants/${demandeC.id}/status`, { status: 'active' });
  assert.ok([401, 403].includes(autre.status));

  // Aucune route de l'espace marchand ne permet de changer son statut.
  const routes = ['/api/merchant/state', '/api/merchant/venue'];
  for (const route of routes) {
    const r = await cA.patch(route, { status: 'active' });
    assert.ok([400, 404, 405].includes(r.status), `${route} → ${r.status}`);
  }
  const { rows } = await pool.query('SELECT status FROM venues WHERE id = $1', [demandeA.venueId]);
  assert.equal(rows[0].status, 'active', 'le statut n’a pas bougé');
});

test('13.18 — pages publiques servies, aucune 404 sur les accès directs', async () => {
  for (const chemin of ['/espace/', '/inscription/', '/reinitialiser/?token=abcdefghijklmnopqrstuvwxyz01', '/']) {
    const r = await fetch(`${base}${chemin}`);
    assert.equal(r.status, 200, `${chemin} doit répondre 200`);
    const html = await r.text();
    assert.match(html, /<html/i);
  }
  // /espace et /inscription redirigent vers la version avec barre oblique (URL stable).
  for (const [chemin, cible] of [['/espace', '/espace/'], ['/inscription', '/inscription/']]) {
    const r = await fetch(`${base}${chemin}`, { redirect: 'manual' });
    assert.equal(r.status, 301);
    assert.equal(r.headers.get('location'), cible);
  }
  // Les ressources de l'espace marchand sont servies (aucune dépendance externe).
  for (const chemin of ['/espace/espace.css', '/espace/app.js', '/espace/vues.js', '/espace/ui.js',
    '/espace/api.js', '/espace/theme.js', '/inscription/inscription.js']) {
    const r = await fetch(`${base}${chemin}`);
    assert.equal(r.status, 200, `${chemin} doit être servi`);
  }
});

test('13.19 — les images d’un établissement non validé restent privées', async () => {
  // Le compte refusé (C) a été créé sans logo ; on en ajoute un directement en base via le service.
  const anonyme = client(base);
  const avecLogo = await anonyme.post('/api/public/registration', inscription('Privé', { logo: PNG_1PX }));
  assert.equal(avecLogo.status, 201);
  const { rows } = await pool.query('SELECT logo_url, owner_id FROM venues WHERE id = $1', [avecLogo.body.data.venueId]);
  const url = rows[0].logo_url;

  const public_ = await fetch(`${base}${url}`);
  assert.equal(public_.status, 404, 'image d’un établissement en attente : non publique');
  const { c: pdgClient } = await connexion('pdg');
  const prive = await pdgClient.get(url);
  assert.equal(prive.status, 200, 'accessible au PDG');
});
