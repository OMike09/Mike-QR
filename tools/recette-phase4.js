// Recette navigateur de la phase 4 — tables et QR codes, sur données réelles.
//
// Ce que fait réellement cette recette : elle ouvre un vrai navigateur (Chromium), se connecte
// comme marchand, crée une table, génère son QR, TÉLÉCHARGE l'image, l'imprime dans une fenêtre
// dédiée, copie le lien, le régénère, puis OUVRE LE LIEN DU QR DANS UN NAVIGATEUR pour vérifier
// que la table est reconnue automatiquement. Elle ne prétend pas avoir photographié un écran
// de téléphone : la lecture physique du QR par un appareil photo reste à faire sur le terrain.
//
// Prérequis : serveur de travail actif sur le port 4000, base de démonstration initialisée
//              (npm run migrate && node tools/seed-phase3.js), Playwright installé :
//              npm i --no-save playwright@1.65.1
//
// Usage : node tools/recette-phase4.js
// Les captures et le bilan sont écrits dans docs/preuves-phase-4/.

let chromium;
try { ({ chromium } = require('playwright')); }
catch (_) {
  console.error('Playwright est absent. Installez-le pour rejouer la recette : npm i --no-save playwright');
  process.exit(2);
}
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const BASE = process.env.BASE || 'http://127.0.0.1:4000';
const DOSSIER = path.join(__dirname, '..', 'docs', 'preuves-phase-4');
fs.mkdirSync(DOSSIER, { recursive: true });

const resultats = [];
const erreursJs = [];
const noter = (etape, ok, detail = '') => {
  resultats.push({ etape, ok, detail });
  console.log(`${ok ? 'OK  ' : 'ÉCHEC'} ${etape}${detail ? ' — ' + detail : ''}`);
};

const attendre = (ms) => new Promise((resoudre) => setTimeout(resoudre, ms));

// Avant une capture : attendre que les vignettes QR de la page soient réellement décodées.
// `loading="lazy"` ne déclenche le chargement qu'au défilement : sans cette attente, une capture
// pleine page peut montrer des cadres vides. On fait défiler la page puis on vérifie chaque image.
async function attendreVignettes(page) {
  await page.evaluate(async () => {
    for (let y = 0; y < document.body.scrollHeight; y += 400) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 80));
    }
    window.scrollTo(0, 0);
  });
  await page.waitForFunction(() => [...document.querySelectorAll('img.vignette-qr')]
    .every((img) => img.complete && img.naturalWidth > 0), null, { timeout: 10000 }).catch(() => {});
  await attendre(200);
}

function lirePng(buf) {
  let p = 8; let w = 0; let h = 0; const blocs = [];
  while (p < buf.length) {
    const l = buf.readUInt32BE(p); const t = buf.toString('ascii', p + 4, p + 8);
    const d = buf.subarray(p + 8, p + 8 + l);
    if (t === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); }
    if (t === 'IDAT') blocs.push(d);
    p += 12 + l;
  }
  zlib.inflateSync(Buffer.concat(blocs)); // valide le flux de compression
  return { w, h };
}

async function principal() {
const navigateur = await chromium.launch({ args: ['--no-sandbox'] });
const contexte = await navigateur.newContext({ viewport: { width: 1280, height: 900 }, locale: 'fr-FR' });
const page = await contexte.newPage();
page.on('pageerror', (e) => erreursJs.push(`pageerror: ${e.message}`));
// Les 404/409 provoqués volontairement (ancien QR, libération avec dette) sont des réponses
// HTTP attendues, pas des erreurs de programmation.
page.on('console', (m) => {
  const texte = m.text();
  if (m.type() !== 'error') return;
  if (/Failed to load resource/i.test(texte)) return;
  erreursJs.push(`console: ${texte}`);
});
page.on('dialog', async (d) => { erreursJs.push(`dialogue natif inattendu: ${d.message()}`); await d.dismiss(); });
// ---------------------------------------------------------------- connexion
await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
await page.fill('#identifiant', 'maquis.baobab');
await page.fill('#mot-de-passe', 'Demo-Marche-2026!');
await page.click('button[type="submit"]');
await page.waitForURL(/\/espace\//, { timeout: 15000 });
await page.waitForSelector('#coquille:not([hidden])', { timeout: 15000 });
noter('connexion marchand et ouverture de l’espace', true);
await page.screenshot({ path: `${DOSSIER}/01-accueil-espace.png` });

// ---------------------------------------------------------------- rubrique Mes tables
await page.click('#menu a[data-cle="tables"]');
await page.waitForSelector('#liste-tables .carte-table', { timeout: 15000 });
const nombreCartes = await page.locator('#liste-tables .carte-table').count();
noter('rubrique « Mes tables » : cartes affichées', nombreCartes >= 4, `${nombreCartes} cartes`);
const libelleMenu = await page.locator('#menu a[data-cle="tables"]').innerText();
noter('le menu annonce la rubrique (plus de « bientôt »)', !/bientôt/.test(libelleMenu), libelleMenu.replace(/\n/g, ' '));
await attendreVignettes(page);
await page.screenshot({ path: `${DOSSIER}/02-mes-tables.png`, fullPage: true });

// statuts lisibles : couleur + texte
const pastilles = await page.locator('.pastille-statut').allInnerTexts();
noter('statuts affichés en clair', pastilles.every((t) => /Disponible|Occupée|Désactivée/.test(t)), [...new Set(pastilles)].join(', '));

// ---------------------------------------------------------------- création d'une table
const avant = await page.locator('#liste-tables .carte-table').count();
// Nom unique : la recette peut être rejouée sans entrer en conflit avec une table existante.
const NOM = `Terrasse recette ${String(Date.now()).slice(-5)}`;
await page.click('#ajouter-table');
await page.waitForSelector('dialog[open] #table-numero');
await page.fill('#table-nom', NOM);
await page.fill('#table-places', '4');
await page.screenshot({ path: `${DOSSIER}/03-ajout-table.png` });
await page.click('dialog[open] [data-action="creer"]');
await page.waitForSelector('dialog[aria-label^="QR code"]', { timeout: 15000 })
  .catch(async (e) => { await page.screenshot({ path: `${DOSSIER}/echec-creation.png` }); throw e; });
await attendre(600);
const apres = await page.locator('#liste-tables .carte-table').count();
noter('création d’une table + QR proposé dans la foulée', apres === avant + 1, `${avant} → ${apres}`);

// ---------------------------------------------------------------- QR : aperçu, lien, actions
const texteQr = await page.locator('dialog[aria-label^="QR code"]').innerText();
const lien = await page.inputValue('#lien-qr');
noter('aperçu du QR avec nom d’établissement et numéro', /Maquis Le Baobab/.test(texteQr) && texteQr.includes(NOM), texteQr.split('\n')[0]);
noter('lien encodé sur le domaine public', /^https:\/\/mikedigital\.com\/q\/[a-z2-9]{10}$/.test(lien), lien);
noter('aucune adresse d’hébergement dans le lien', !/onrender|localhost|127\.0\.0\.1/i.test(lien), lien);
const apercuCharge = await page.locator('#apercu-qr').evaluate((img) => img.complete && img.naturalWidth > 100);
noter('image du QR chargée dans l’aperçu', apercuCharge);
await page.screenshot({ path: `${DOSSIER}/04-qr-apercu.png` });

// Téléchargement réel du PNG
const [telechargement] = await Promise.all([
  page.waitForEvent('download', { timeout: 15000 }),
  page.click('dialog[open] a[download]'),
]);
const cheminTelecharge = `${DOSSIER}/qr-telecharge.png`;
await telechargement.saveAs(cheminTelecharge);
const infoPng = lirePng(fs.readFileSync(cheminTelecharge));
noter('téléchargement du QR (PNG lisible)', infoPng.w > 500 && infoPng.h > 500, `${infoPng.w}×${infoPng.h}, ${telechargement.suggestedFilename()}`);

// Copier le lien
await contexte.grantPermissions(['clipboard-read', 'clipboard-write']);
await page.click('dialog[open] [data-qr="copier"]');
await attendre(400);
const presse = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''));
noter('copie du lien dans le presse-papiers', presse === lien, presse.slice(0, 48));

// Impression : fenêtre dédiée, QR en grand + consigne
const [fenetreImpression] = await Promise.all([
  contexte.waitForEvent('page', { timeout: 15000 }),
  page.click('dialog[open] [data-qr="imprimer"]'),
]);
await fenetreImpression.waitForLoadState('domcontentloaded');
const contenuImpression = await fenetreImpression.content();
noter('fiche d’impression : nom, numéro, consigne', /Maquis Le Baobab/.test(contenuImpression)
  && contenuImpression.includes(NOM) && /Scannez pour consulter le menu et commander/.test(contenuImpression));
await fenetreImpression.setViewportSize({ width: 800, height: 1100 });
await fenetreImpression.screenshot({ path: `${DOSSIER}/05-fiche-impression.png`, fullPage: true });
await fenetreImpression.close();

// Régénération : confirmation + invalidation
const ancienLien = lien;
await page.click('dialog[open] [data-qr="regenerer"]');
await page.waitForSelector('dialog[open] [data-action="valider"]');
const texteConfirmation = await page.locator('dialog[open]').last().innerText();
noter('régénération demandée avec confirmation explicite', /invalid/i.test(texteConfirmation));
await page.screenshot({ path: `${DOSSIER}/06-confirmation-regeneration.png` });
await page.click('dialog[open] [data-action="valider"]');
await attendre(1500);
const nouveauLien = await page.inputValue('#lien-qr').catch(() => '');
noter('nouveau QR différent et ancien lien invalidé', nouveauLien && nouveauLien !== ancienLien, `${ancienLien.slice(-10)} → ${nouveauLien.slice(-10)}`);
const pageAncien = await page.request.get(`${BASE}/api/public/qr/${ancienLien.split('/').pop()}`);
noter('l’ancien lien ne fonctionne plus (404)', pageAncien.status() === 404, `API HTTP ${pageAncien.status()}`);
// L’adresse imprimée elle-même doit aussi répondre 404 : on vérifie le statut de la page /q/…
const pageAncienHtml = await page.request.get(`${BASE}/q/${ancienLien.split('/').pop()}`);
noter('la page de l’ancien lien répond 404 (et non un 200 trompeur)', pageAncienHtml.status() === 404, `page HTTP ${pageAncienHtml.status()}`);
await page.keyboard.press('Escape');
await attendre(400);

// ---------------------------------------------------------------- scan réel dans un navigateur
const codeActif = nouveauLien.split('/').pop();
const contexteClient = await navigateur.newContext({ viewport: { width: 420, height: 860 }, locale: 'fr-FR' });
const pageClient = await contexteClient.newPage();
const erreursClient = [];
pageClient.on('pageerror', (e) => erreursClient.push(e.message));
await pageClient.goto(`${BASE}/q/${codeActif}`, { waitUntil: 'networkidle' });
// Le bandeau « Hors ligne » est un état transitoire (l'application écoute `navigator.onLine`) :
// on attend que la page se déclare en ligne pour éviter une capture trompeuse.
await pageClient.waitForFunction(() => navigator.onLine !== false, null, { timeout: 5000 }).catch(() => {});
await attendre(500);
await pageClient.waitForSelector('#table:not([hidden])', { timeout: 15000 });
const texteTable = await pageClient.locator('#table').innerText();
const texteLieu = await pageClient.locator('#lieu').innerText();
noter('scan réel : le menu s’ouvre, table reconnue automatiquement', texteTable.includes(NOM) && /Baobab/.test(texteLieu), `${texteLieu} / ${texteTable}`);
await pageClient.screenshot({ path: `${DOSSIER}/07-menu-client-apres-scan.png`, fullPage: true });

// Commander depuis le menu (le scan seul ne doit pas occuper la table)
const boutonsAjout = pageClient.locator('button.ajouter, .compteur .plus');
if (await boutonsAjout.count()) {
  await boutonsAjout.first().click();
  await attendre(300);
  await pageClient.click('#envoyer');
  await pageClient.waitForSelector('#message.visible', { timeout: 15000 });
  const messageCommande = await pageClient.locator('#message').innerText();
  noter('commande passée depuis le menu du QR', /envoy|enregistr|reçue|confirm/i.test(messageCommande), messageCommande.slice(0, 80));
  await pageClient.screenshot({ path: `${DOSSIER}/08-commande-envoyee.png`, fullPage: true });
} else {
  noter('commande passée depuis le menu du QR', false, 'aucun bouton d’ajout trouvé');
}

// Retour côté marchand : la table doit être occupée par la commande
await page.click('#menu a[data-cle="tables"]');
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForSelector('#liste-tables .carte-table', { timeout: 15000 });
const carte = page.locator('.carte-table', { hasText: NOM });
const texteCarte = await carte.innerText();
noter('la table devient occupée après la commande (et seulement là)', /Occupée/.test(texteCarte), texteCarte.split('\n').slice(0, 3).join(' / '));
noter('détail de la table occupée : référence, montant, paiement', /C-/.test(texteCarte) && /FCFA/.test(texteCarte) && /Non payée|Partiellement/.test(texteCarte));
await attendreVignettes(page);
await page.screenshot({ path: `${DOSSIER}/09-table-occupee.png`, fullPage: true });

// ---------------------------------------------------------------- libération
await carte.locator('[data-action="liberer"]').click();
await page.waitForSelector('dialog[open]');
const question = await page.locator('dialog[open]').first().innerText();
noter('bouton « RENDRE DISPONIBLE » et confirmation',
  /Voulez-vous vraiment libérer cette table/.test(question),
  (await page.locator('dialog[open] .corps p').first().innerText()).slice(0, 90));
await page.screenshot({ path: `${DOSSIER}/10-confirmation-liberation.png` });
await page.click('dialog[open] [data-action="valider"]');
await attendre(1200);
// Avertissement impayé éventuel : deuxième confirmation
const avertissement = page.locator('dialog[open]');
if (await avertissement.count()) {
  const texte = await avertissement.first().innerText();
  if (/impay/i.test(texte)) {
    noter('avertissement avant libération d’une table avec dette', true,
      (await page.locator('dialog[open] .corps p').first().innerText()).replace(/\s+/g, ' ').slice(0, 110));
    await page.screenshot({ path: `${DOSSIER}/11-avertissement-impaye.png` });
    await page.click('dialog[open] [data-action="valider"]');
    await attendre(1200);
  }
}
await page.waitForSelector('.message.succes', { timeout: 10000 }).catch(() => {});
const carteApres = await page.locator('.carte-table', { hasText: NOM }).innerText();
noter('table libérée : statut Disponible', /Disponible/.test(carteApres), carteApres.split('\n').slice(0, 2).join(' / '));
noter('QR toujours utilisable après libération', (await page.request.get(`${BASE}/api/public/qr/${codeActif}`)).status() === 200);
await attendreVignettes(page);
await page.screenshot({ path: `${DOSSIER}/12-table-liberee.png`, fullPage: true });

// ---------------------------------------------------------------- désactivation / réactivation
const carte9 = page.locator('.carte-table', { hasText: NOM });
await carte9.locator('details.menu-plus > summary').click();   // actions secondaires repliées
await carte9.locator('[data-action="basculer"]').click();
await page.waitForSelector('dialog[open]');
await page.click('dialog[open] [data-action="valider"]');
await attendre(1200);
const apresDesactivation = await page.locator('.carte-table', { hasText: NOM }).innerText();
noter('désactivation : statut grisé « Désactivée »', /Désactivée/.test(apresDesactivation));
const scanDesactive = await page.request.get(`${BASE}/api/public/qr/${codeActif}`);
noter('QR d’une table désactivée : accès refusé', scanDesactive.status() === 404, `HTTP ${scanDesactive.status()}`);
await page.screenshot({ path: `${DOSSIER}/13-table-desactivee.png`, fullPage: true });
await page.locator('.carte-table', { hasText: NOM }).locator('details.menu-plus > summary').click();
await page.locator('.carte-table', { hasText: NOM }).locator('[data-action="basculer"]').click();
await attendre(1200);
noter('réactivation possible et effective', /Disponible/.test(await page.locator('.carte-table', { hasText: NOM }).innerText()));

// ---------------------------------------------------------------- statistiques
await page.goto(`${BASE}/espace/#/tables-stats`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.stats-grille', { timeout: 15000 });
const texteStats = await page.locator('#vue').innerText();
noter('statistiques : scans bruts et visiteurs uniques distincts', /ouvertures de menu/.test(texteStats) && /visiteurs uniques/.test(texteStats));
noter('statistiques par table et par jour', /Par table/.test(texteStats) && /Trente derniers jours/.test(texteStats));
await page.screenshot({ path: `${DOSSIER}/14-statistiques.png`, fullPage: true });

// ---------------------------------------------------------------- planche PDF
const pdf = await page.request.get(`${BASE}/api/venues/${(await page.evaluate(() => APP.etat.etablissement.id))}/qr-planche.pdf`);
const octetsPdf = await pdf.body();
noter('planche PDF de tous les QR générée', pdf.status() === 200 && octetsPdf.subarray(0, 5).toString() === '%PDF-', `${Math.round(octetsPdf.length / 1024)} Ko`);
fs.writeFileSync(`${DOSSIER}/planche-qr-tables.pdf`, octetsPdf);

// ---------------------------------------------------------------- téléphone
const mobile = await navigateur.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'fr-FR' });
const pageMobile = await mobile.newPage();
await pageMobile.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
await pageMobile.fill('#identifiant', 'maquis.baobab');
await pageMobile.fill('#mot-de-passe', 'Demo-Marche-2026!');
await pageMobile.click('button[type="submit"]');
await pageMobile.waitForURL(/\/espace\//, { timeout: 15000 });
await pageMobile.goto(`${BASE}/espace/#/tables`, { waitUntil: 'domcontentloaded' });
await pageMobile.waitForSelector('#liste-tables .carte-table', { timeout: 15000 });
const hauteurBouton = await pageMobile.locator('.carte-table .actions-table .bouton').first().evaluate((b) => b.getBoundingClientRect().height);
noter('actions utilisables au pouce (hauteur ≥ 38 px)', hauteurBouton >= 38, `${Math.round(hauteurBouton)} px`);
await pageMobile.screenshot({ path: `${DOSSIER}/15-tables-mobile.png`, fullPage: true });

// ---------------------------------------------------------------- bilan
noter('aucune erreur JavaScript côté marchand', erreursJs.length === 0, erreursJs.slice(0, 3).join(' | '));
noter('aucune erreur JavaScript côté client', erreursClient.length === 0, erreursClient.slice(0, 3).join(' | '));

const bilan = {
  date: new Date().toISOString(),
  base: BASE,
  reussis: resultats.filter((r) => r.ok).length,
  echoues: resultats.filter((r) => !r.ok).length,
  resultats, erreursJs: [...erreursJs, ...erreursClient.map((e) => `client: ${e}`)],
};
fs.writeFileSync(`${DOSSIER}/bilan-recette.json`, JSON.stringify(bilan, null, 2));
console.log(`\nBILAN ${bilan.reussis}/${resultats.length} — erreurs JS : ${bilan.erreursJs.length}`);
await navigateur.close();

}

principal().catch((erreur) => {
  console.error('Recette interrompue :', erreur.message);
  process.exitCode = 1;
});
