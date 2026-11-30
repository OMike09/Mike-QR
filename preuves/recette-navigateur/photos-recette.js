'use strict';
// Recette visuelle phase 6 : le marchand téléverse de VRAIES photos par l'API (comme son écran le
// fait), puis on vérifie que le navigateur les décode et les affiche dans la page client.
// Les images « theme-test-*.png » ne servent qu'à vérifier le thème d'un établissement sans photo :
// elles ne sont jamais présentées comme des photos de plat dans les captures.

const fs = require('fs');
const path = require('path');
const { chromium, devices } = require('/home/user/mikedigital/node_modules/playwright');
const { createPool } = require('/home/user/mikedigital/src/db/pool');

const BASE = 'http://127.0.0.1:4101';
const pool = createPool('postgres://postgres:postgres@127.0.0.1:5432/mikedigital');
const PHOTOS = path.join(__dirname, 'photos');
const CAPTURES = path.join(__dirname, 'captures');

const dataUrl = (fichier) => `data:image/${fichier.endsWith('.png') ? 'png' : 'jpeg'};base64,${fs.readFileSync(`${PHOTOS}/${fichier}`).toString('base64')}`;

async function login(identifiant, password) {
  const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: identifiant, password }) });
  if (r.status !== 200) throw new Error(`login ${identifiant} → ${r.status}`);
  return (r.headers.getSetCookie ? r.headers.getSetCookie() : [r.headers.get('set-cookie')])
    .map((c) => String(c).split(';')[0]).join('; ');
}

async function main() {
  const pwd = process.env.PWD_MARCHAND;
  if (!pwd) throw new Error('PWD_MARCHAND manquant');
  const sorties = {};
  // ---------------- établissement A : vraies photos de plats
  const cookieA = await login('maquis.baobab', pwd);
  const { rows: produitsA } = await pool.query(`SELECT id, name FROM products
    WHERE venue_id = (SELECT id FROM venues WHERE slug='maquis-baobab') AND deleted_at IS NULL
    ORDER BY position, name LIMIT 4`);
  const photos = ['attieke-600.jpg', 'biere-600.jpg', 'poulet-600.jpg'];
  const affectations = [];
  for (let i = 0; i < produitsA.length; i += 1) {
    const fichier = photos[i % photos.length];
    const r = await fetch(`${BASE}/api/merchant/products/${produitsA[i].id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ image: dataUrl(fichier) }) });
    const corps = await r.json().catch(() => ({}));
    affectations.push({ produit: produitsA[i].name, fichier, http: r.status, url: corps.data && corps.data.image_url });
  }
  const rCover = await fetch(`${BASE}/api/merchant/venue`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: cookieA },
    body: JSON.stringify({ cover: dataUrl('couverture-1200.jpg'), logo: dataUrl('poulet-600.jpg') }) });
  sorties.etablissementA = { produits: affectations, couverture: rCover.status };
  // Catégories : une image de catégorie aussi.
  const { rows: catsA } = await pool.query(`SELECT id, name FROM categories
    WHERE venue_id = (SELECT id FROM venues WHERE slug='maquis-baobab') AND deleted_at IS NULL ORDER BY position LIMIT 1`);
  if (catsA.length) {
    const r = await fetch(`${BASE}/api/merchant/categories/${catsA[0].id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ image: dataUrl('poulet-600.jpg') }) });
    sorties.etablissementA.categorie = { nom: catsA[0].name, http: r.status };
  }

  // ---------------- établissement B : images de test (thème uniquement)
  const cookieB = await login('resto.palmier', pwd);
  const { rows: produitsB } = await pool.query(`SELECT id, name FROM products
    WHERE venue_id = (SELECT id FROM venues WHERE slug='resto-palmier') AND deleted_at IS NULL
    ORDER BY position, name LIMIT 2`);
  sorties.etablissementB = [];
  for (let i = 0; i < produitsB.length; i += 1) {
    const r = await fetch(`${BASE}/api/merchant/products/${produitsB[i].id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: cookieB },
      body: JSON.stringify({ image: dataUrl(`theme-test-${i + 1}.png`) }) });
    sorties.etablissementB.push({ produit: produitsB[i].name, http: r.status });
  }

  // ---------------- vérification dans un vrai navigateur
  const navigateur = await chromium.launch();
  const contexte = await navigateur.newContext({ ...devices['iPhone 13'], locale: 'fr-FR' });
  const page = await contexte.newPage();
  const { rows: qrA } = await pool.query(`SELECT q.public_code FROM qr_codes q WHERE q.venue_id =
    (SELECT id FROM venues WHERE slug='maquis-baobab') AND q.deleted_at IS NULL AND q.service_point_id IS NOT NULL ORDER BY q.created_at LIMIT 1`);
  await page.goto(`${BASE}/q/${qrA[0].public_code}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  const images = await page.evaluate(() => [...document.querySelectorAll('.produit img')].map((i) => ({
    src: i.getAttribute('src'), chargee: i.complete && i.naturalWidth > 0, largeur: i.naturalWidth,
    tailleOctets: null, // renseignée par le serveur ci-dessous
  })));
  const tailles = {};
  for (const image of images) {
    if (!image.src) continue;
    const r = await fetch(`${BASE}${image.src}`);
    tailles[image.src] = Number(r.headers.get('content-length') || 0);
  }
  images.forEach((i) => { i.tailleOctets = tailles[i.src] || 0; });
  await page.screenshot({ path: `${CAPTURES}/19-photos-reelles-menu.png` });
  await page.locator('.produit').first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${CAPTURES}/20-photo-produit-zoom.png`, clip: { x: 0, y: 0, width: 390, height: 640 } });

  const { rows: qrB } = await pool.query(`SELECT q.public_code FROM qr_codes q WHERE q.venue_id =
    (SELECT id FROM venues WHERE slug='resto-palmier') AND q.deleted_at IS NULL AND q.service_point_id IS NOT NULL ORDER BY q.created_at LIMIT 1`);
  await page.goto(`${BASE}/q/${qrB[0].public_code}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${CAPTURES}/21-deuxieme-etablissement-theme.png` });

  sorties.navigateur = { images, poidsTotal: Object.values(tailles).reduce((a, b) => a + b, 0) };
  console.log(JSON.stringify(sorties, null, 2));
  await navigateur.close();
  await pool.end();
}
main().catch(async (e) => { console.error(e); await pool.end(); process.exit(1); });
