'use strict';

// PWA : manifeste, icônes, service worker, écran de connexion (bouton afficher/masquer),
// et la règle d'or : rien n'est « réussi » sans confirmation du serveur.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { freshDatabase, startServer, client, createUser, TEST_PASSWORD } = require('./helpers');

let pool; let server; let base;
const publicDir = path.join(__dirname, '..', 'public');

test.before(async () => { pool = await freshDatabase(); server = await startServer(pool); base = server.base; });
test.after(async () => { await server.close(); await pool.end(); });

test('08.1 — le manifeste est valide et complet pour iPhone/Android/ordinateur', async () => {
  const manifeste = JSON.parse(fs.readFileSync(path.join(publicDir, 'manifest.webmanifest'), 'utf8'));
  assert.ok(manifeste.name && manifeste.short_name);
  assert.equal(manifeste.display, 'standalone');
  assert.ok(manifeste.start_url && manifeste.scope);
  assert.equal(manifeste.theme_color, '#0f172a');
  assert.ok(manifeste.background_color);
  const tailles = manifeste.icons.map((icone) => icone.sizes);
  assert.ok(tailles.includes('192x192') && tailles.includes('512x512'), 'tailles minimales Chromium');
  assert.ok(manifeste.icons.some((icone) => icone.purpose === 'maskable'), 'icône masquable Android');
  for (const icone of manifeste.icons) {
    assert.ok(fs.existsSync(path.join(publicDir, new URL(icone.src,"https://local.test").pathname)), `fichier d'icône manquant : ${icone.src}`);
  }
});

test('08.2 — chaque icône est un vrai PNG de la bonne dimension', async () => {
  const attendu = { 'qria-192.png': 192, 'qria-512.png': 512, 'qria-maskable-512.png': 512, 'qria-touch-180.png': 180, 'qria-favicon-32.png': 32 };
  for (const [fichier, taille] of Object.entries(attendu)) {
    const buffer = fs.readFileSync(path.join(publicDir, 'icons', fichier));
    assert.equal(buffer.subarray(1, 4).toString(), 'PNG', `${fichier} n'est pas un PNG`);
    assert.equal(buffer.readUInt32BE(16), taille, `largeur de ${fichier}`);
    assert.equal(buffer.readUInt32BE(20), taille, `hauteur de ${fichier}`);
  }
});

test('08.3 — le service worker ne met JAMAIS en cache les appels API', async () => {
  const source = fs.readFileSync(path.join(publicDir, 'sw.js'), 'utf8');
  assert.match(source, /startsWith\('\/api\/'\)/, 'règle API présente');
  const blocApi = source.slice(source.indexOf("startsWith('/api/')"), source.indexOf("request.method !== 'GET'"));
  assert.ok(!/caches\.open|cache\.put|caches\.match/.test(blocApi), 'aucune écriture de cache dans la branche API');
  assert.match(source, /OFFLINE/, 'réponse explicite hors ligne');
  assert.match(source, /const VERSION = 'md-v[0-9]+(?:\.[0-9]+)?'/, 'le cache change pour livrer le panneau de maintenance partout');
  assert.match(source, /'\/espace\/'/, 'l’espace Marchand est précaché');
  assert.match(source, /'\/equipe\/'/, 'l’espace Équipe est précaché');
  assert.match(source, /'\/espace\.html'/, 'la page de session est précachée');
  assert.match(source, /'\/espace\.js'/, 'le script de la page de session est précaché');
  assert.match(source, /'\/pwa-install\.js'/, 'le script d’installation est précaché');
  assert.match(source, /'\/espace\/notifications\.js'/, 'le module d’alertes est précaché pour le personnel');
  assert.match(source, /'\/espace\/approvisionnement\.js(?:\?v=\d+)?'/, 'les fournisseurs et la réserve sont précachés');
  assert.match(source, /'\/espace\/consignation\.js\?v=\d+'/, 'la consignation est précachée');
  assert.match(source, /'\/maintenance-notice\.js'/, 'les avis de maintenance sont précachés');
  assert.match(source, /'\/admin\/maintenance\.js'/, 'la gestion de maintenance est précachée');
  assert.ok(!source.includes('/espace/annonces.js'), 'le module Annonces retiré ne doit plus être précaché');
  assert.match(source, /'\/admin\/app\.js\?v=\d+'/, 'la nouvelle interface d’administration est précachée');
});

test('08.4 — les fichiers PWA sont servis avec les bons types et en-têtes', async () => {
  const manifeste = await fetch(`${base}/manifest.webmanifest`);
  assert.equal(manifeste.status, 200);
  assert.match(manifeste.headers.get('content-type'), /application\/manifest\+json/);
  const sw = await fetch(`${base}/sw.js`);
  assert.equal(sw.status, 200);
  assert.match(sw.headers.get('content-type'), /javascript/);
  assert.equal(sw.headers.get('service-worker-allowed'), '/');
  assert.equal(sw.headers.get('cache-control'), 'no-cache', 'le service worker doit toujours être revalidé');
});

test('08.5 — l’écran de connexion contient le bouton afficher/masquer, accessible', async () => {
  const html = await (await fetch(`${base}/`)).text();
  assert.match(html, /id="afficher-mdp"/);
  assert.match(html, /aria-pressed="false"/);
  assert.match(html, /aria-controls="mot-de-passe"/);
  assert.match(html, /type="password"[\s\S]*?id="mot-de-passe"|id="mot-de-passe"[\s\S]*?type="password"/);
  const js = await (await fetch(`${base}/app.js`)).text();
  assert.match(js, /champMotDePasse\.type = visible \? 'password' : 'text'/, 'bascule réelle du type du champ');
  assert.match(js, /Afficher[\s\S]*Masquer/);
});

test('08.6 — l’interface n’affiche de succès qu’après une réponse serveur 2xx', async () => {
  const js = await (await fetch(`${base}/app.js`)).text();
  const bloc = js.slice(js.indexOf("const reponse = await fetch(premiereConnexion"), js.indexOf('// ---------------------------------------------------------------- PWA'));
  const positionOk = bloc.indexOf('if (!reponse.ok)');
  const positionSucces = bloc.indexOf("afficherMessage(`Bienvenue");
  assert.ok(positionOk > 0 && positionSucces > positionOk, 'le message de succès suit le contrôle du statut');
});

test('08.7 — une URL de QR publique sert l’interface client, sans adresse technique', async () => {
  // Le statut de la page suit la réalité : un code inexistant est signalé 404 (voir 14.18).
  const page = await fetch(`${base}/q/abcdef2345`);
  assert.equal(page.status, 404, 'code inconnu : page servie avec un statut 404');
  const html = await page.text();
  // Phase 6 : l'interface client est servie par /client.js (menu, panier, confirmation).
  assert.match(html, /client\.js/, 'la page client est bien servie, avec son explication');
  assert.ok(!html.includes('.html'), 'l’URL publique ne expose pas de chemin technique');
  // Un code manifestement invalide ne doit pas servir n'importe quel fichier.
  assert.equal((await fetch(`${base}/q/ab`)).status, 404, 'code trop court : aucune page servie');
  assert.equal((await fetch(`${base}/nimporte/quoi`)).status, 404, 'chemin inconnu sans extension : 404');
});

test('08.8 — la page hors ligne existe et ne promet rien qui n’ait été enregistré', async () => {
  const html = await (await fetch(`${base}/offline.html`)).text();
  assert.match(html, /hors ligne/i);
  assert.match(html, /Aucune opération n’a été enregistrée/);
});

test('08.9 — la politique de sécurité du contenu interdit les scripts tiers', async () => {
  const reponse = await fetch(`${base}/`);
  const csp = reponse.headers.get('content-security-policy');
  assert.match(csp, /script-src 'self'/);
  assert.ok(!csp.includes("script-src 'self' 'unsafe-inline'"), 'aucun script inline autorisé');
  assert.match(csp, /frame-ancestors 'none'/);
});

test('08.10 — le menu public affiche les prix en italique, dans la couleur choisie par le PDG', async () => {
  // La couleur n'est plus figée en dur : elle vient de la charte (--prix), donc de la palette
  // par défaut ou de la personnalisation du PDG. Ce qui est promis, c'est le style italique gras
  // ET le fait que la couleur soit paramétrable — pas une valeur hexadécimale particulière.
  const css = await (await fetch(`${base}/styles.css`)).text();
  assert.match(css, /\.article \.prix \{[^}]*color:\s*var\(--prix[^}]*font-style:\s*italic/);
  assert.match(css, /font-style:\s*italic[^}]*font-weight:\s*700/);
});
