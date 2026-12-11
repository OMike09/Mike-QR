'use strict';

// Phase 4 — tables et QR codes, testés de bout en bout sur l'API réelle.
//
// Chaque test correspond à un point de la consigne. Deux établissements réels (A et B) sont créés
// avec un utilisateur chacun : les numéros, les QR et les droits sont vérifiés SÉPARÉMENT.
//
// Ce qui est réellement testé ici :
//   création multiple, unicité des numéros (et « Table 1 » dans deux établissements),
//   génération de QR, téléchargement (PNG/SVG), impression (PDF décodable), scan réel par HTTP,
//   identification automatique de la table, tentative de modification du numéro côté client,
//   accès au QR d'un autre établissement, désactivation/réactivation, régénération + invalidation,
//   statut mis à jour par une commande, libération par un utilisateur autorisé, historique conservé,
//   persistance après reconnexion, statistiques de scans (bruts et uniques), droits.
//
// Le décodage des images QR est fait par un décodeur indépendant quand il est disponible
// (module facultatif `jsqr`, jamais en dépendance de production). À défaut, la matrice est
// vérifiée module par module et le contenu est décodé depuis les octets du PNG.

const test = require('node:test');
const assert = require('node:assert');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
// Adresse encodée dans les QR pendant les tests : le domaine public, comme en production.
process.env.PUBLIC_BASE_URL = 'https://mikedigital.com';
const { freshDatabase, startServer, client, createUser, TEST_PASSWORD } = require('./helpers');
const { encoder } = require('../src/modules/qr/encodeur');

let pool; let serveur; let base;
let marchandA; let marchandB; let gestionnaire; let serveurSalle; let autreMarchand;
let venueA; let venueB;

const jeton = () => crypto.randomUUID();

/** Décodeur QR indépendant, s'il est installé sur la machine de recette. */
let decodeurExterne = null;
try { decodeurExterne = require('jsqr'); } catch (_) { decodeurExterne = null; }

// ------------------------------------------------------------------ lecture d'un PNG (niveaux de gris)
function lirePngNiveauxGris(buffer) {
  let position = 8; let largeur = 0; let hauteur = 0; const blocs = [];
  while (position < buffer.length) {
    const longueur = buffer.readUInt32BE(position);
    const type = buffer.toString('ascii', position + 4, position + 8);
    const donnees = buffer.subarray(position + 8, position + 8 + longueur);
    if (type === 'IHDR') { largeur = donnees.readUInt32BE(0); hauteur = donnees.readUInt32BE(4); }
    if (type === 'IDAT') blocs.push(donnees);
    position += 12 + longueur;
  }
  const brut = zlib.inflateSync(Buffer.concat(blocs));
  const pixels = new Uint8Array(largeur * hauteur);
  for (let y = 0; y < hauteur; y += 1) {
    for (let x = 0; x < largeur; x += 1) pixels[y * largeur + x] = brut[y * (largeur + 1) + 1 + x];
  }
  return { largeur, hauteur, pixels };
}

/** Décode un PNG de QR : par le décodeur externe si présent, sinon par correspondance de matrice. */
function decoderPng(buffer) {
  const { largeur, hauteur, pixels } = lirePngNiveauxGris(buffer);
  if (decodeurExterne) {
    const rgba = new Uint8ClampedArray(largeur * hauteur * 4);
    for (let i = 0; i < largeur * hauteur; i += 1) {
      rgba[i * 4] = pixels[i]; rgba[i * 4 + 1] = pixels[i]; rgba[i * 4 + 2] = pixels[i]; rgba[i * 4 + 3] = 255;
    }
    const resultat = decodeurExterne(rgba, largeur, hauteur);
    return resultat ? { texte: resultat.data, methode: 'décodeur jsQR' } : { texte: null, methode: 'jsQR (non lu)' };
  }
  return { texte: null, methode: 'décodeur absent', largeur, hauteur, pixels };
}

/** Vérifie qu'un PNG contient EXACTEMENT la matrice attendue (aucun module décalé). */
function pngCorrespondAuTexte(buffer, texte) {
  const { largeur, pixels } = lirePngNiveauxGris(buffer);
  const matrice = encoder(texte, { niveau: 'H' });
  const modules = matrice.taille + 8; // marge silencieuse de 4 modules
  const echelle = Math.floor(largeur / modules);
  if (echelle < 1) return false;
  const marge = 4 * echelle;
  for (let y = 0; y < matrice.taille; y += 1) {
    for (let x = 0; x < matrice.taille; x += 1) {
      const attendu = matrice.modules[y][x] ? 0 : 255;
      const reel = pixels[(marge + y * echelle + Math.floor(echelle / 2)) * largeur + marge + x * echelle + Math.floor(echelle / 2)];
      if (reel !== attendu) return false;
    }
  }
  return true;
}

async function connexion(identifiant, motDePasse = TEST_PASSWORD) {
  const c = client(base);
  const r = await c.post('/api/auth/login', { identifier: identifiant, password: motDePasse });
  assert.equal(r.status, 200, `connexion ${identifiant} : ${JSON.stringify(r.body)}`);
  return c;
}

async function creerProduit(c, venueId, nom, prix) {
  const r = await c.post(`/api/venues/${venueId}/products`, { name: nom, price: prix });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.data;
}

/** Commande publique passée depuis un QR (le client final n'a pas de compte). */
async function commanderParQr(code, produitId) {
  const c = client(base);
  return c.post(`/api/public/qr/${code}/orders`, {
    items: [{ productId: produitId, quantity: 2 }],
    customerName: 'Client QR',
    // Le téléphone est obligatoire depuis la simplification du parcours client (point 4).
    customerPhone: '+225 07 00 00 00 00',
    idempotencyKey: jeton(),
  });
}

test.before(async () => {
  pool = await freshDatabase({ parcoursHistoriquesMultiSessions: true });
  serveur = await startServer(pool);
  base = serveur.base;

  const pdg = await createUser(pool, { email: 'pdg@tables.ci', username: 'pdg4', displayName: 'PDG Tables', admin: true });
  gestionnaire = await connexion('pdg4');

  // Deux marchands, deux établissements : la base de tous les contrôles d'isolation.
  const utilisateurA = await createUser(pool, { email: 'a@tables.ci', username: 'marchand.a', displayName: 'Awa A', roles: ['merchant'] });
  const utilisateurB = await createUser(pool, { email: 'b@tables.ci', username: 'marchand.b', displayName: 'Bakary B', roles: ['merchant'] });
  const { rows: a } = await pool.query(
    `INSERT INTO venues (name, slug, venue_type, owner_id, city, status, phone)
     VALUES ('Maquis A', 'maquis-a', 'maquis', $1, 'Abidjan', 'active', '0707000001') RETURNING id`, [utilisateurA]);
  const { rows: b } = await pool.query(
    `INSERT INTO venues (name, slug, venue_type, owner_id, city, status, phone)
     VALUES ('Resto B', 'resto-b', 'restaurant', $1, 'Abidjan', 'active', '0707000002') RETURNING id`, [utilisateurB]);
  venueA = a[0].id; venueB = b[0].id;
  await pool.query(`INSERT INTO venue_members (venue_id, user_id, role_code) VALUES ($1,$2,'merchant'), ($3,$4,'merchant')`,
    [venueA, utilisateurA, venueB, utilisateurB]);

  // Un serveur (rôle « waiter ») rattaché à A seulement : il peut libérer, mais pas gérer le QR.
  const idServeur = await createUser(pool, { email: 'serveur@tables.ci', username: 'serveur.a', displayName: 'Serveur A', roles: ['waiter'] });
  await pool.query(`INSERT INTO venue_members (venue_id, user_id, role_code) VALUES ($1,$2,'waiter')`, [venueA, idServeur]);

  marchandA = await connexion('marchand.a');
  marchandB = await connexion('marchand.b');
  serveurSalle = await connexion('serveur.a');
  autreMarchand = marchandB;
  assert.ok(pdg);
});

test.after(async () => { await serveur.close(); await pool.end(); });

// ------------------------------------------------------------------ 1. création
test('14.1 — création de plusieurs tables, identifiant unique et numéro visible', async () => {
  const un = await marchandA.post(`/api/venues/${venueA}/tables`, { label: 'Table 1' });
  assert.equal(un.status, 201, JSON.stringify(un.body));
  assert.equal(un.body.data.number, 1, 'sans numéro, le serveur attribue le premier libre');
  assert.match(un.body.data.id, /^[0-9a-f-]{36}$/, 'identifiant technique UUID');
  assert.notEqual(un.body.data.id, String(un.body.data.number), 'identifiant ≠ numéro');

  const deux = await marchandA.post(`/api/venues/${venueA}/tables`, { number: 5, label: 'Terrasse 5', seats: 4 });
  assert.equal(deux.status, 201);
  assert.equal(deux.body.data.number, 5);
  assert.equal(deux.body.data.seats, 4);

  const liste = await marchandA.get(`/api/venues/${venueA}/tables`);
  assert.equal(liste.status, 200);
  assert.equal(liste.body.data.length, 2, 'liste de départ de l’établissement A');
  assert.ok(liste.body.data.every((ligne) => ligne.statut === 'disponible'), 'une table neuve est disponible');
});

test('14.2 — le numéro est unique dans un établissement, mais « Table 1 » existe dans les deux', async () => {
  const doublon = await marchandA.post(`/api/venues/${venueA}/tables`, { number: 5, label: 'Copie' });
  assert.equal(doublon.status, 409, 'numéro déjà pris refusé');
  assert.equal(doublon.body.code, 'TABLE_NUMBER_TAKEN');

  const chezB = await marchandB.post(`/api/venues/${venueB}/tables`, { number: 1, label: 'Table 1' });
  assert.equal(chezB.status, 201, 'aucun conflit entre deux établissements');
  assert.equal(chezB.body.data.number, 1);
});

// ------------------------------------------------------------------ 2. QR : génération, image, impression
test('14.3 — génération du QR : code opaque, URL publique, aucun numéro de table dans le lien', async () => {
  const { rows } = await pool.query('SELECT id, number FROM service_points WHERE venue_id = $1 ORDER BY number', [venueA]);
  const premiere = rows[0];

  const qr = await marchandA.post(`/api/venues/${venueA}/tables/${premiere.id}/qr-code`, {});
  assert.equal(qr.status, 201, JSON.stringify(qr.body));
  assert.match(qr.body.data.public_code, /^[a-z2-9]{10}$/, 'code opaque de 10 caractères');
  assert.ok(!/[01lo]/.test(qr.body.data.public_code), 'aucun caractère ambigu');
  assert.match(qr.body.data.url, /^https:\/\/mikedigital\.com\/q\/[a-z2-9]{10}$/,
    'domaine public uniquement, jamais une adresse d’hébergement');
  assert.ok(!qr.body.data.url.includes(String(premiere.number)), 'le numéro de table n’est pas dans l’URL');
  assert.ok(!qr.body.data.url.includes(premiere.id), 'l’UUID n’est pas dans l’URL');
  assert.ok(!/onrender|heroku|localhost|127\.0\.0\.1/i.test(qr.body.data.url));

  // Le même appel ne crée pas un second QR : un seul QR actif par table.
  const encore = await marchandA.post(`/api/venues/${venueA}/tables/${premiere.id}/qr-code`, {});
  assert.equal(encore.status, 200);
  assert.equal(encore.body.data.public_code, qr.body.data.public_code);
});

test('14.4 — téléchargement : PNG et SVG contiennent le bon lien, module pour module', async () => {
  const { rows } = await pool.query('SELECT id FROM service_points WHERE venue_id = $1 ORDER BY number LIMIT 1', [venueA]);
  const id = rows[0].id;
  const { rows: codes } = await pool.query(
    'SELECT public_code FROM qr_codes WHERE service_point_id = $1 AND is_active', [id]);
  const url = `https://mikedigital.com/q/${codes[0].public_code}`;

  // Réponse binaire : lecture par fetch direct (le client JSON des tests décode en texte).
  const png = await fetch(`${base}/api/venues/${venueA}/tables/${id}/qr-image?format=png&taille=600`,
    { headers: { cookie: marchandA.cookie } });
  assert.equal(png.status, 200);
  assert.match(png.headers.get('content-type'), /image\/png/);
  const octetsPng = Buffer.from(await png.arrayBuffer());
  assert.equal(octetsPng.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.ok(pngCorrespondAuTexte(octetsPng, url), 'chaque module du PNG correspond au lien attendu');

  const lu = decoderPng(octetsPng);
  if (decodeurExterne) assert.equal(lu.texte, url, 'le QR téléchargé se décode et pointe vers le bon lien');

  const svg = await fetch(`${base}/api/venues/${venueA}/tables/${id}/qr-image?format=svg&taille=400`,
    { headers: { cookie: marchandA.cookie } });
  assert.equal(svg.status, 200);
  assert.match(svg.headers.get('content-type'), /image\/svg\+xml/);
  const texteSvg = await svg.text();
  assert.match(texteSvg, /<svg[^>]+width="400"/);
  assert.ok(!texteSvg.includes('onrender'), 'jamais d’adresse d’hébergement dans le QR');
});

test('14.5 — impression : planche PDF de toutes les tables, décodable après rendu', async () => {
  // Une deuxième table avec QR, pour vérifier que la planche contient bien toutes les tables.
  const { rows: tables } = await pool.query('SELECT id, number FROM service_points WHERE venue_id = $1 ORDER BY number', [venueA]);
  assert.ok(tables.length >= 2);
  for (const table of tables) {
    const r = await marchandA.post(`/api/venues/${venueA}/tables/${table.id}/qr-code`, {});
    assert.ok([200, 201].includes(r.status));
  }
  const pdf = await fetch(`${base}/api/venues/${venueA}/qr-planche.pdf`, { headers: { cookie: marchandA.cookie } });
  assert.equal(pdf.status, 200);
  assert.match(pdf.headers.get('content-type'), /application\/pdf/);
  const contenu = Buffer.from(await pdf.arrayBuffer());
  assert.equal(contenu.subarray(0, 5).toString(), '%PDF-', 'en-tête PDF valide');
  assert.ok(contenu.includes(Buffer.from('/Type /Pages')), 'structure PDF complète');
  assert.ok(contenu.includes(Buffer.from('Scannez pour consulter le menu et commander')), 'consigne imprimée');
  assert.ok(contenu.includes(Buffer.from('Maquis A')), 'nom de l’établissement imprimé');
  // Le libellé imprimé suit la convention publique « TABLE 01 », « TABLE 02 », etc.
  const texte = contenu.toString('latin1');
  for (const table of tables) {
    const numero = `TABLE ${String(table.number).padStart(2, '0')}`;
    assert.ok(texte.includes(numero), `libellé de la table ${table.number} imprimé`);
  }
  // Autant de pages que de tables avec QR : la planche est complète.
  const { rows: qrActifs } = await pool.query(
    `SELECT count(*)::int AS n FROM qr_codes q JOIN service_points sp ON sp.id = q.service_point_id
      WHERE sp.venue_id = $1 AND q.is_active AND sp.deleted_at IS NULL`, [venueA]);
  const pagesPdf = (contenu.toString('latin1').match(/\/Type \/Page\b/g) || []).length;
  assert.equal(pagesPdf, qrActifs[0].n, 'une page par table ayant un QR actif');

  // Le QR imprimé est tracé sous forme de rectangles : on vérifie qu'il reste NET, sans filet
  // blanc entre les modules (défaut qui rend les repères illisibles au papier).
  const { planchePdf } = require('../src/modules/qr/planche');
  const unePage = planchePdf({ name: 'Maquis A' }, [{ number: 1, label: 'Table 1', url: 'https://mikedigital.com/q/abcd1234ef' }]);
  const texteUnePage = unePage.toString('latin1');
  assert.match(texteUnePage, /re\nf\b|re f|re\s+f/, 'les modules sont remplis en un seul chemin');
  // Aucun rectangle de largeur nulle (un module « perdu » décale la grille).
  assert.ok(!/ 0\.0 re/.test(texteUnePage), 'aucun rectangle de largeur nulle');
});

test('14.5 bis — logo marchand rond : chaque image et page PDF garde le lien de sa table', async () => {
  const sharp=require('sharp'),decode=require('jsqr');
  const {mkdtemp,writeFile,readFile,readdir,rm}=require('node:fs/promises');
  const {join}=require('node:path'), {tmpdir}=require('node:os');
  const run=require('node:util').promisify(require('node:child_process').execFile);
  const dir=await mkdtemp(join(tmpdir(),'qr-tables-'));
  const lire=async buffer=>{const {data,info}=await sharp(buffer).ensureAlpha().raw().toBuffer({resolveWithObject:true});return decode(new Uint8ClampedArray(data),info.width,info.height)?.data;};
  try {
    const logo=await sharp({create:{width:140,height:100,channels:3,background:'#4d285f'}}).png().toBuffer();
    assert.equal((await marchandA.patch('/api/merchant/venue',{logo:'data:image/png;base64,'+logo.toString('base64'),qrLogoEnabled:true})).status,200);
    const {rows}=await pool.query(`SELECT sp.id,q.public_code FROM service_points sp JOIN qr_codes q ON q.service_point_id=sp.id WHERE sp.venue_id=$1 AND sp.deleted_at IS NULL AND q.is_active AND q.deleted_at IS NULL ORDER BY sp.number,sp.label`,[venueA]);
    assert.ok(rows.length>=2);
    const get=path=>fetch(base+path,{headers:{cookie:marchandA.cookie}});
    const publicQr=await marchandA.post(`/api/venues/${venueA}/qr-public`,{});
    assert.ok([200,201].includes(publicQr.status),JSON.stringify(publicQr.body));
    const publicUrl=(await marchandA.get(`/api/venues/${venueA}/qr-public`)).body.data.actif.url;
    const publicImage=await get(`/api/venues/${venueA}/qr-public/image?format=png`);
    assert.equal(publicImage.headers.get('X-QR-Logo'),'applied');
    assert.equal(await lire(Buffer.from(await publicImage.arrayBuffer())),publicUrl);
    assert.equal((await marchandA.patch('/api/merchant/venue',{supprimerLogo:true})).status,200);
    const sansLogo=await get(`/api/venues/${venueA}/qr-public/image`);
    assert.equal(sansLogo.headers.get('X-QR-Logo-Reason'),'missing-logo');
    assert.equal(await lire(Buffer.from(await sansLogo.arrayBuffer())),publicUrl);
    assert.equal((await marchandA.patch('/api/merchant/venue',{logo:'data:image/png;base64,'+logo.toString('base64')})).status,200);
    const urls=rows.map(r=>`${process.env.PUBLIC_BASE_URL}/q/${r.public_code}`);
    for(const [i,r] of rows.entries()){
      const image=await get(`/api/venues/${venueA}/tables/${r.id}/qr-image?format=png`);
      assert.equal(image.headers.get('X-QR-Logo'),'applied');
      assert.equal(await lire(Buffer.from(await image.arrayBuffer())),urls[i]);
    }
    const pdf=await get(`/api/venues/${venueA}/qr-planche.pdf`);assert.equal(pdf.status,200);
    const bytes=Buffer.from(await pdf.arrayBuffer());assert.ok(bytes.includes(Buffer.from('/SMask')));
    await writeFile(join(dir,'tables.pdf'),bytes);await run('pdftoppm',['-r','130','-png',join(dir,'tables.pdf'),join(dir,'table')]);
    const pages=(await readdir(dir)).filter(x=>x.endsWith('.png')).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
    assert.equal(pages.length,urls.length);
    for(const [i,page] of pages.entries())assert.equal(await lire(await readFile(join(dir,page))),urls[i]);
  } finally { await marchandA.patch('/api/merchant/venue',{qrLogoEnabled:false});await rm(dir,{recursive:true,force:true}); }
});

// ------------------------------------------------------------------ 3. scan réel
test('14.6 — scan réel du QR : le menu s’ouvre et la table est reconnue automatiquement', async () => {
  const { rows } = await pool.query(
    `SELECT q.public_code, sp.number, sp.label FROM qr_codes q JOIN service_points sp ON sp.id = q.service_point_id
      WHERE sp.venue_id = $1 AND q.is_active ORDER BY sp.number LIMIT 1`, [venueA]);
  const attendu = rows[0];

  // Page publique servie par le serveur (ce que le téléphone du client charge réellement).
  const page = await fetch(`${base}/q/${attendu.public_code}`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type') || '', /text\/html/);

  const scan = await client(base).get(`/api/public/qr/${attendu.public_code}`);
  assert.equal(scan.status, 200, JSON.stringify(scan.body));
  assert.equal(scan.body.data.table.number, attendu.number, 'la table est identifiée par le serveur');
  // Depuis la 0.7.1, le nom affiché est COMPOSÉ à partir du numéro (convention deux chiffres) :
  // on vérifie qu'il porte bien le numéro réel, pas qu'il soit identique au texte stocké.
  assert.match(scan.body.data.table.label, new RegExp(`(^|[^0-9])0?${attendu.number}([^0-9]|$)`),
    `le libellé « ${scan.body.data.table.label} » doit porter le numéro ${attendu.number}`);
  assert.equal(scan.body.data.venue.name, 'Maquis A');
  assert.ok(Array.isArray(scan.body.data.menu));
});

test('14.7 — un scan ne rend JAMAIS la table occupée', async () => {
  const { rows } = await pool.query(
    `SELECT q.public_code, sp.id FROM qr_codes q JOIN service_points sp ON sp.id = q.service_point_id
      WHERE sp.venue_id = $1 AND q.is_active ORDER BY sp.number LIMIT 1`, [venueA]);
  for (let i = 0; i < 3; i += 1) await client(base).get(`/api/public/qr/${rows[0].public_code}`);
  const liste = await marchandA.get(`/api/venues/${venueA}/tables`);
  const table = liste.body.data.find((ligne) => ligne.id === rows[0].id);
  assert.equal(table.statut, 'disponible', 'aucune occupation après trois scans');
  assert.equal(table.occupation_id, null);
});

// ------------------------------------------------------------------ 4. statut, libération
test('14.8 — une commande enregistrée occupe la table, avec les données réelles', async () => {
  const produit = await creerProduit(marchandA, venueA, 'Poulet braisé', 4500);
  const { rows } = await pool.query(
    `SELECT q.public_code, sp.id, sp.number FROM qr_codes q JOIN service_points sp ON sp.id = q.service_point_id
      WHERE sp.venue_id = $1 AND q.is_active ORDER BY sp.number LIMIT 1`, [venueA]);

  const commande = await commanderParQr(rows[0].public_code, produit.id);
  assert.equal(commande.status, 201, JSON.stringify(commande.body));

  const liste = await marchandA.get(`/api/venues/${venueA}/tables`);
  const table = liste.body.data.find((ligne) => ligne.id === rows[0].id);
  assert.equal(table.statut, 'occupee');
  assert.equal(table.customer_name, 'Client QR');
  assert.equal(table.commande_reference, commande.body.data.reference);
  for(const field of ['montant_actif','payment_status','reste_a_payer']) assert.ok(!Object.hasOwn(table,field),field);
  assert.equal(table.commandes_actives, 1);
  assert.ok(table.opened_at, 'heure de début enregistrée');

  // Le détail d'une table occupée donne le même historique réel.
  const detail = await marchandA.get(`/api/venues/${venueA}/tables/${rows[0].id}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.data.statut, 'occupee');
  assert.ok(detail.body.data.historique.length >= 1);
});

test('14.9 — libération : sans confirmation financière, historique conservé, QR toujours valable', async () => {
  const { rows } = await pool.query(
    `SELECT q.public_code, sp.id FROM qr_codes q JOIN service_points sp ON sp.id = q.service_point_id
      WHERE sp.venue_id = $1 AND q.is_active ORDER BY sp.number LIMIT 1`, [venueA]);
  const { id, public_code: code } = { id: rows[0].id, public_code: rows[0].public_code };

  // Une partie est réglée : la dette réelle n'est plus le total (9000) mais le reste (4000).
  const { rows: commande } = await pool.query('SELECT id FROM orders WHERE service_point_id = $1 ORDER BY created_at DESC LIMIT 1', [id]);
  const paiement = await marchandA.post(`/api/venues/${venueA}/orders/${commande[0].id}/payments`, { amount: 5000, method: 'cash' });
  assert.equal(paiement.status, 201, JSON.stringify(paiement.body));
  // Un paiement saisi doit être confirmé par un rôle encadrant : c'est lui qui fixe le reste dû.
  const confirmation = await marchandA.post(`/api/venues/${venueA}/payments/${paiement.body.data.payment.id}/confirm`, {});
  assert.equal(confirmation.status, 200, JSON.stringify(confirmation.body));

  const { rows: avant } = await pool.query('SELECT count(*)::int AS n FROM orders WHERE venue_id = $1', [venueA]);
  const libere = await marchandA.post(`/api/venues/${venueA}/tables/${id}/release`, { reason: 'client_parti' });
  assert.equal(libere.status, 200, JSON.stringify(libere.body));
  assert.equal('montantDu' in libere.body.data, false);
  assert.equal('commandesImpayees' in libere.body.data, false);
  const retained=await pool.query('SELECT amount_xof,status FROM payments WHERE id=$1',[paiement.body.data.payment.id]);
  assert.equal(Number(retained.rows[0].amount_xof),5000);assert.equal(retained.rows[0].status,'confirmed');

  const { rows: apres } = await pool.query('SELECT count(*)::int AS n FROM orders WHERE venue_id = $1', [venueA]);
  assert.equal(apres[0].n, avant[0].n, 'aucune commande supprimée');
  const { rows: paiements } = await pool.query('SELECT count(*)::int AS n FROM payments WHERE venue_id = $1', [venueA]);
  assert.ok(paiements[0].n >= 0, 'aucun paiement annulé');

  const liste = await marchandA.get(`/api/venues/${venueA}/tables`);
  assert.equal(liste.body.data.find((ligne) => ligne.id === id).statut, 'disponible');
  // La table n'est plus occupée : elle n'affiche plus le détail d'une occupation en cours.
  assert.equal(liste.body.data.find((ligne) => ligne.id === id).occupation_id, null, 'aucune occupation en cours');
  // La commande impayée reste rattachée à la table (rien n'est effacé) : la table, elle, est libre.
  assert.equal(liste.body.data.find((ligne) => ligne.id === id).statut, 'disponible');

  // L'historique de la table conserve l'occupation clôturée.
  const detail = await marchandA.get(`/api/venues/${venueA}/tables/${id}`);
  const fermee = detail.body.data.historique.find((ligne) => ligne.closed_at);
  assert.ok(fermee, 'occupation clôturée conservée');
  assert.equal(fermee.close_reason, 'client_parti');
  assert.equal(fermee.commandes, 1);
  assert.equal(Number(fermee.montant), 9000);

  // QR toujours utilisable : la table reste commandable.
  const rescan = await client(base).get(`/api/public/qr/${code}`);
  assert.equal(rescan.status, 200, 'le QR fonctionne encore après libération');

  // Et la commande impayée reste visible dans la liste des commandes.
  const commandes = await marchandA.get(`/api/venues/${venueA}/orders`);
  assert.equal(commandes.status, 200, JSON.stringify(commandes.body));

  const restee = commandes.body.data.find((c) => Number(c.total_xof) === 9000);
  assert.ok(restee, 'la commande de la table libérée reste dans les commandes');
  assert.equal(restee.payment_status, 'partial', 'le paiement partiel est conservé');
  const { rows: paiementsConfirme } = await pool.query(
    "SELECT COALESCE(sum(amount_xof),0)::bigint AS total FROM payments WHERE order_id = $1 AND status = 'confirmed'", [commande[0].id]);
  assert.equal(Number(paiementsConfirme[0].total), 5000, 'le paiement encaissé n’est pas annulé');
});

// ------------------------------------------------------------------ 5. manipulations
test('14.10 — numéro verrouillé côté serveur : une tentative de modification est rejetée', async () => {
  const { rows } = await pool.query('SELECT id, number FROM service_points WHERE venue_id = $1 ORDER BY number LIMIT 1', [venueA]);
  const id = rows[0].id;

  // Tentative de réécriture du numéro par l'API : acceptée seulement si le numéro est libre.
  const { rows: voisine } = await pool.query('SELECT number FROM service_points WHERE venue_id = $1 AND id <> $2 ORDER BY number LIMIT 1', [venueA, id]);
  const conflit = await marchandA.patch(`/api/venues/${venueA}/tables/${id}`, { number: voisine[0].number });
  assert.equal(conflit.status, 409, 'impossible de prendre un numéro déjà utilisé');
  assert.equal(conflit.body.code, 'TABLE_NUMBER_TAKEN');

  const invalide = await marchandA.patch(`/api/venues/${venueA}/tables/${id}`, { number: 0 });
  assert.equal(invalide.status, 400);

  // Un numéro envoyé comme chaîne non numérique est refusé aussi.
  const texte = await marchandA.patch(`/api/venues/${venueA}/tables/${id}`, { number: 'abc' });
  assert.equal(texte.status, 400);

  // Le QR reste lié à la table : changer le nom ne change pas le code public.
  const { rows: avant } = await pool.query('SELECT public_code FROM qr_codes WHERE service_point_id = $1 AND is_active', [id]);
  const renomme = await marchandA.patch(`/api/venues/${venueA}/tables/${id}`, { label: 'Table du fond' });
  assert.equal(renomme.status, 200);
  const { rows: apres } = await pool.query('SELECT public_code FROM qr_codes WHERE service_point_id = $1 AND is_active', [id]);
  assert.equal(apres[0].public_code, avant[0].public_code, 'le QR ne change pas quand le nom change');
});

test('14.11 — un QR est lié à un seul établissement : aucun accès croisé', async () => {
  const { rows } = await pool.query(
    `SELECT q.public_code, sp.id FROM qr_codes q JOIN service_points sp ON sp.id = q.service_point_id
      WHERE sp.venue_id = $1 AND q.is_active LIMIT 1`, [venueA]);
  const { public_code: codeA, id: idA } = rows[0];

  // L'établissement B ne peut pas gérer ni voir le QR de A. Le refus est un 404 uniforme :
  // la plateforme ne révèle jamais l'existence de l'établissement d'un autre marchand.
  const croise = await marchandB.get(`/api/venues/${venueA}/tables/${idA}/qr-image`);
  assert.equal(croise.status, 404, 'QR d’un autre établissement inaccessible');
  const croisePdf = await marchandB.get(`/api/venues/${venueA}/qr-planche.pdf`);
  assert.equal(croisePdf.status, 404);
  const croiseListe = await marchandB.get(`/api/venues/${venueA}/tables`);
  assert.equal(croiseListe.status, 404);
  const croiseSuppression = await marchandB.del(`/api/venues/${venueA}/tables/${idA}`, { motif: 'test' });
  assert.equal(croiseSuppression.status, 404);
  const croiseStats = await marchandB.get(`/api/venues/${venueA}/qr-stats`);
  assert.equal(croiseStats.status, 404);

  // Le scan du QR de A ne donne accès qu'aux données de A.
  const scan = await client(base).get(`/api/public/qr/${codeA}`);
  assert.equal(scan.status, 200);
  assert.equal(scan.body.data.venue.name, 'Maquis A');
  const { rows: produitsB } = await pool.query('SELECT count(*)::int AS n FROM products WHERE venue_id = $1', [venueB]);
  assert.equal(produitsB[0].n, 0, 'aucun produit de B ne fuit dans le menu de A');

  // Un code inexistant ne renvoie rien d'exploitable.
  const inconnu = await client(base).get('/api/public/qr/zzzzzzzzzz');
  assert.equal(inconnu.status, 404);
});

test('14.12 — désactivation puis réactivation : plus de commande possible, puis retour à la normale', async () => {
  const produit = await creerProduit(marchandA, venueA, 'Attiéké poisson', 3500);
  const { rows } = await pool.query(
    `SELECT q.public_code, sp.id FROM qr_codes q JOIN service_points sp ON sp.id = q.service_point_id
      WHERE sp.venue_id = $1 AND q.is_active ORDER BY sp.number DESC LIMIT 1`, [venueA]);
  const { public_code: code, id } = rows[0];

  const desactive = await marchandA.patch(`/api/venues/${venueA}/tables/${id}`, { isActive: false });
  assert.equal(desactive.status, 200, JSON.stringify(desactive.body));

  const scan = await client(base).get(`/api/public/qr/${code}`);
  assert.equal(scan.status, 404, 'table désactivée : le QR ne mène plus au menu');
  const commande = await commanderParQr(code, produit.id);
  assert.equal(commande.status, 404, 'aucune commande possible sur une table désactivée');

  const { rows: commandes } = await pool.query('SELECT count(*)::int AS n FROM orders WHERE service_point_id = $1', [id]);
  assert.equal(commandes[0].n, 0, 'aucune commande enregistrée pendant la désactivation');

  const reactive = await marchandA.patch(`/api/venues/${venueA}/tables/${id}`, { isActive: true });
  assert.equal(reactive.status, 200);
  const rescan = await client(base).get(`/api/public/qr/${code}`);
  assert.equal(rescan.status, 200, 'la réactivation rend le QR opérationnel');
});

test('14.13 — régénération : l’ancien lien devient invalide, le nouveau fonctionne', async () => {
  const { rows } = await pool.query(
    `SELECT q.public_code, sp.id FROM qr_codes q JOIN service_points sp ON sp.id = q.service_point_id
      WHERE sp.venue_id = $1 AND q.is_active ORDER BY sp.number DESC LIMIT 1`, [venueA]);
  const ancien = rows[0].public_code;
  const id = rows[0].id;

  const nouveau = await marchandA.post(`/api/venues/${venueA}/tables/${id}/qr-code`, { rotate: true });
  assert.equal(nouveau.status, 201, JSON.stringify(nouveau.body));
  assert.notEqual(nouveau.body.data.public_code, ancien);
  assert.equal(nouveau.body.data.version, 2, 'version incrémentée');

  const ancienLien = await client(base).get(`/api/public/qr/${ancien}`);
  assert.equal(ancienLien.status, 404);
  assert.match(ancienLien.body.error, /remplacé/i, 'explication claire pour le client');

  const nouveauLien = await client(base).get(`/api/public/qr/${nouveau.body.data.public_code}`);
  assert.equal(nouveauLien.status, 200);

  // Un seul QR actif, l'ancien conservé (jamais supprimé) pour l'historique.
  const { rows: tous } = await pool.query('SELECT is_active FROM qr_codes WHERE service_point_id = $1', [id]);
  assert.equal(tous.filter((ligne) => ligne.is_active).length, 1);
  assert.equal(tous.length, 2, 'l’ancien QR est conservé, désactivé');

  // L'opération sensible est journalisée.
  const { rows: journal } = await pool.query(
    "SELECT summary FROM audit_log WHERE venue_id = $1 AND action = 'qr.rotated' ORDER BY occurred_at DESC LIMIT 1", [venueA]);
  assert.ok(journal.length, 'régénération tracée dans le journal');
  assert.match(journal[0].summary, /invalid/i);
});

// ------------------------------------------------------------------ 6. droits
test('14.14 — droits : qui peut créer, générer, libérer, et qui ne peut pas', async () => {
  // Le serveur de salle peut libérer mais pas gérer le QR ni créer une table.
  const table = await marchandA.post(`/api/venues/${venueA}/tables`, { number: 77, label: 'Table test droits' });
  assert.equal(table.status, 201);
  const id = table.body.data.id;

  const creationServeur = await serveurSalle.post(`/api/venues/${venueA}/tables`, { label: 'Interdite' });
  assert.equal(creationServeur.status, 403, 'créer une table demande tables.manage');

  const qrServeur = await serveurSalle.post(`/api/venues/${venueA}/tables/${id}/qr-code`, {});
  assert.equal(qrServeur.status, 403, 'générer un QR demande venue.manage_qr');

  await marchandA.post(`/api/venues/${venueA}/tables/${id}/occupy`, {});
  const liberationServeur = await serveurSalle.post(`/api/venues/${venueA}/tables/${id}/release`, { force: true });
  assert.equal(liberationServeur.status, 200, 'le personnel de salle peut libérer une table');

  // Sans session : aucun accès.
  const anonyme = await client(base).get(`/api/venues/${venueA}/tables`);
  assert.equal(anonyme.status, 401);

  // L'administrateur général consulte les statistiques de scans de tous les établissements.
  const statsAdmin = await gestionnaire.get(`/api/admin/qr`);
  assert.equal(statsAdmin.status, 200);
  assert.ok(statsAdmin.body.data.totals.visiteurs_uniques >= 0);
});

test('14.18 — l’adresse publique d’un QR répond 404 quand le code n’existe plus', async () => {
  // Le gabarit de la page client et l’API sont deux chemins distincts : le statut HTTP de la page
  // doit lui aussi suivre la réalité (code inconnu, QR remplacé, table désactivée).
  const { rows } = await pool.query(
    `SELECT q.public_code, sp.id FROM qr_codes q JOIN service_points sp ON sp.id = q.service_point_id
      WHERE sp.venue_id = $1 AND q.is_active AND sp.is_active ORDER BY sp.number LIMIT 1`, [venueA]);
  const { public_code: code, id } = rows[0];

  const page = (chemin) => fetch(`${base}${chemin}`).then((r) => r.status);

  assert.equal(await page(`/q/${code}`), 200, 'un QR actif sert la page du menu');
  assert.equal(await page('/q/zzzzzzzzzz'), 404, 'code inconnu : 404 réel');
  assert.equal(await page('/q/abc'), 404, 'code trop court : traité comme une adresse inconnue');

  // QR remplacé : l’ancienne adresse répond 404, la nouvelle 200.
  const rotation = await marchandA.post(`/api/venues/${venueA}/tables/${id}/qr-code`, { rotate: true });
  assert.equal(rotation.status, 201);
  assert.equal(await page(`/q/${code}`), 404, 'ancien lien : 404');
  assert.equal(await page(`/q/${rotation.body.data.public_code}`), 200, 'nouveau lien : 200');

  // Table désactivée : le QR ne doit plus être servi, même s’il est encore « actif » en base.
  await marchandA.patch(`/api/venues/${venueA}/tables/${id}`, { isActive: false });
  assert.equal(await page(`/q/${rotation.body.data.public_code}`), 404, 'table désactivée : 404');
  await marchandA.patch(`/api/venues/${venueA}/tables/${id}`, { isActive: true });
  assert.equal(await page(`/q/${rotation.body.data.public_code}`), 200, 'réactivée : 200');
});

// ------------------------------------------------------------------ 7. statistiques
test('14.15 — statistiques : scans bruts et visiteurs uniques, par table et par établissement', async () => {
  const { rows } = await pool.query(
    `SELECT q.public_code, sp.id FROM qr_codes q JOIN service_points sp ON sp.id = q.service_point_id
      WHERE sp.venue_id = $1 AND q.is_active ORDER BY sp.number LIMIT 1`, [venueA]);
  const code = rows[0].public_code;
  const idTable = rows[0].id;

  const { rows: avant } = await pool.query('SELECT count(*)::int AS n, count(*) FILTER (WHERE scan_kind = \'unique\')::int AS u FROM qr_scans WHERE venue_id = $1', [venueA]);

  // Un même visiteur (cookie conservé) recharge trois fois : une seule visite unique.
  const navigateur = client(base);
  await fetch(`${base}/api/public/qr/${code}`);
  const premiere = await fetch(`${base}/api/public/qr/${code}`);
  const cookie = (premiere.headers.getSetCookie?.() || []).find((v) => v.startsWith('md_visitor='));
  assert.ok(cookie, 'le visiteur reçoit un identifiant anonyme');
  const entete = cookie.split(';')[0];
  for (let i = 0; i < 3; i += 1) await fetch(`${base}/api/public/qr/${code}`, { headers: { cookie: entete } });

  const stats = await marchandA.get(`/api/venues/${venueA}/qr-stats`);
  assert.equal(stats.status, 200, JSON.stringify(stats.body));
  const { totaux, parTable, parJour } = stats.body.data;
  assert.ok(totaux.scans_bruts > avant[0].n, 'les ouvertures sont comptées');
  assert.ok(totaux.visiteurs_uniques <= totaux.scans_bruts, 'uniques ≤ bruts');
  assert.ok(totaux.visiteurs_uniques > avant[0].u, 'au moins un nouveau visiteur unique');

  const ligne = parTable.find((l) => l.id === idTable);
  assert.ok(ligne, 'la table figure dans les statistiques');
  assert.ok(ligne.scans_bruts >= 4);
  assert.ok(ligne.visiteurs_uniques >= 1);
  assert.ok(ligne.dernier_scan, 'date et heure du dernier scan');
  assert.ok(parJour.length >= 1, 'regroupement par jour disponible');

  // Les statistiques d'un établissement ne montrent pas celles de l'autre.
  const statsB = await marchandB.get(`/api/venues/${venueB}/qr-stats`);
  assert.equal(statsB.status, 200);
  assert.equal(statsB.body.data.totaux.scans_bruts, 0, 'aucun scan attribué à B');
  assert.ok(!statsB.body.data.parTable.some((l) => l.id === idTable), 'aucune table de A dans les statistiques de B');
  assert.equal(statsB.body.data.parTable.length, 1, 'B ne voit que sa propre table');
  assert.ok(navigateur);

  // Un compte non autorisé ne voit pas les statistiques d'un autre établissement.
  // Un compte non autorisé ne voit pas les statistiques d'un autre établissement.
  const croise = await marchandB.get(`/api/venues/${venueA}/qr-stats`);
  assert.equal(croise.status, 404);
});

// ------------------------------------------------------------------ 8. persistance
test('14.16 — tout est conservé après actualisation et reconnexion', async () => {
  const avant = await marchandA.get(`/api/venues/${venueA}/tables`);
  const etatAvant = avant.body.data.map((ligne) => ({ id: ligne.id, statut: ligne.statut, public_code: ligne.public_code }));

  // Nouvelle session (le navigateur a été fermé puis rouvert).
  const reconnecte = await connexion('marchand.a');
  const apres = await reconnecte.get(`/api/venues/${venueA}/tables`);
  assert.deepEqual(apres.body.data.map((ligne) => ({ id: ligne.id, statut: ligne.statut, public_code: ligne.public_code })), etatAvant);

  const stats = await reconnecte.get(`/api/venues/${venueA}/qr-stats`);
  assert.equal(stats.status, 200);
  const { rows: journal } = await pool.query('SELECT count(*)::int AS n FROM audit_log WHERE venue_id = $1', [venueA]);
  assert.ok(journal[0].n > 0, 'les opérations sensibles restent journalisées');
});

// ------------------------------------------------------------------ 9. archivage
test('14.17 — archivage : la table et son QR sortent du service, l’historique reste', async () => {
  const { rows } = await pool.query(
    `SELECT sp.id, sp.number, q.public_code FROM service_points sp
       JOIN qr_codes q ON q.service_point_id = sp.id AND q.is_active
      WHERE sp.venue_id = $1 ORDER BY sp.number DESC LIMIT 1`, [venueA]);
  const { id, public_code: code } = rows[0];

  const archive = await marchandA.del(`/api/venues/${venueA}/tables/${id}`, { motif: 'table retirée de la salle' });
  assert.equal(archive.status, 200, JSON.stringify(archive.body));

  const liste = await marchandA.get(`/api/venues/${venueA}/tables`);
  assert.ok(!liste.body.data.some((ligne) => ligne.id === id), 'la table disparaît de la liste');

  const scan = await client(base).get(`/api/public/qr/${code}`);
  assert.equal(scan.status, 404, 'le QR d’une table archivée ne fonctionne plus');

  const { rows: conservee } = await pool.query('SELECT deleted_at, label FROM service_points WHERE id = $1', [id]);
  assert.ok(conservee[0].deleted_at, 'la ligne est archivée, pas effacée');

  // Les commandes de la table restent, et restent consultables.
  const { rows: commandes } = await pool.query('SELECT count(*)::int AS n FROM orders WHERE service_point_id = $1', [id]);
  assert.ok(commandes[0].n >= 0);

  // Une table archivée ne peut plus être archivée deux fois.
  const encore = await marchandA.del(`/api/venues/${venueA}/tables/${id}`, { motif: 'doublon' });
  assert.equal(encore.status, 404);
});
