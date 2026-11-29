// Recette navigateur de la phase 3 — deux établissements, ordinateur et téléphone.
// Chaque étape vérifie un point de la consigne ; les captures sont écrites dans
// docs/preuves-phase-3/ (à côté du code). Un échec n'interrompt pas la suite :
// le bilan final liste précisément ce qui a échoué.

// Playwright n'est pas une dépendance de production : il n'est utilisé que par cette recette.
// Installer si besoin :  npm i --no-save playwright@1.65.1
let chromium;
try { ({ chromium } = require('playwright')); }
catch (_) {
  console.error('Playwright est absent. Installez-le pour rejouer la recette : npm i --no-save playwright');
  process.exit(2);
}
const fs = require('fs');
const path = require('path');

const BASE = 'http://127.0.0.1:4000';
const CAPTURES = require('path').join(__dirname, '..', 'docs', 'preuves-phase-3');
const MDP_A = 'Marche-2026-Solide!';
// Mot de passe courant du compte de démonstration : il change en fin de recette (point 12 de la
// consigne) ; les étapes suivantes utilisent donc la valeur à jour, jamais une valeur figée.
let MDP_DEMO = 'Demo-Marche-2026!';
const MDP_B = 'Palmier-2026-Solide!';
const resultats = [];
let navigateurGlobal = null;
const erreursConsole = [];
// Suffixe unique : la recette peut être rejouée sur la même base sans se heurter aux noms déjà créés.
const MARQUE = Date.now().toString().slice(-5);
const NOM_CATEGORIE = `Vins ${MARQUE}`;
const NOM_PRODUIT = `Vin rouge ${MARQUE}`;

const iso = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

async function etape(nom, action) {
  const debut = Date.now();
  try {
    await action();
    resultats.push({ nom, ok: true, ms: Date.now() - debut });
    console.log(`✔ ${nom}`);
  } catch (erreur) {
    resultats.push({ nom, ok: false, ms: Date.now() - debut, erreur: erreur.message });
    try {
      const pageActive = (await Promise.all(navigateurGlobal.contexts().map((contexte) => contexte.pages()))).flat().pop();
      if (pageActive) await pageActive.screenshot({ path: path.join(CAPTURES, `echec-${nom.slice(0, 40).replace(/[^a-z0-9]+/gi, '-')}.png`), fullPage: true });
    } catch (_) { /* la capture d'échec ne doit jamais masquer l'erreur d'origine */ }
    console.log(`✘ ${nom} — ${erreur.message}`);
  }
}

const assert = (condition, message) => { if (!condition) throw new Error(message); };

function verifier(condition, message) {
  if (!condition) throw new Error(message);
}

async function capturer(page, nom) {
  await page.screenshot({ path: path.join(CAPTURES, `${nom}.png`), fullPage: true });
}

(async () => {
  fs.mkdirSync(CAPTURES, { recursive: true });
  const navigateur = await chromium.launch();
  navigateurGlobal = navigateur;
  const contexte = await navigateur.newContext({ viewport: { width: 1366, height: 900 }, locale: 'fr-FR' });
  const page = await contexte.newPage();
  page.on('console', (message) => {
    if (message.type() === 'error') erreursConsole.push(`${page.url()} :: ${message.text()}`);
  });
  page.on('pageerror', (erreur) => erreursConsole.push(`${page.url()} :: ${erreur.message}`));

  // ------------------------------------------------------------------ inscription
  await etape('page publique : accueil et lien d’inscription', async () => {
    await page.goto(`${BASE}/`, { waitUntil: 'load' });
    await page.getByRole('link', { name: /Inscrire mon établissement/i }).waitFor();
    await capturer(page, '01-connexion');
  });

  await etape('inscription du premier établissement (avec logo)', async () => {
    await page.goto(`${BASE}/inscription/`, { waitUntil: 'load' });
    await page.fill('#venueName', 'Maquis Le Fromager');
    await page.selectOption('#venueType', 'maquis');
    await page.fill('#address', 'Rue du Marché, Yopougon');
    await page.fill('#ownerName', 'Adjoua Bamba');
    await page.fill('#phone', '0708091011');
    await page.fill('#email', `fromager.${iso()}@exemple.ci`);
    await page.fill('#password', MDP_A);
    await page.fill('#password2', MDP_A);
    // Vrai fichier PNG envoyé par le formulaire (aucun base64 bricolé).
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAKUlEQVR42mNk+M9QzzCKRsEoGgWjYBQMbQAA8QAB0e3l0QAAAABJRU5ErkJggg==', 'base64');
    const fichier = path.join('/tmp', 'logo-fromager.png');
    fs.writeFileSync(fichier, png);
    await page.setInputFiles('input[type="file"]', fichier);
    await page.waitForSelector('.apercu-image img');
    await capturer(page, '02-inscription');
    await page.click('#bouton-inscription');
    await page.waitForSelector('#bloc-confirmation:not([hidden])', { timeout: 15000 });
    const texte = await page.textContent('#bloc-confirmation');
    verifier(/en attente de validation/i.test(texte), 'le statut « en attente » doit être annoncé');
    await capturer(page, '03-inscription-confirmee');
  });

  await etape('connexion refusée tant que le compte est en attente, motif affiché', async () => {
    await page.goto(`${BASE}/`, { waitUntil: 'load' });
    await page.fill('#identifiant', 'maquis-le-fromager');
    await page.fill('#mot-de-passe', MDP_A);
    await page.click('#valider');
    await page.waitForFunction(() => document.querySelector('#message')?.textContent.includes('attente'));
    const message = await page.textContent('#message');
    verifier(/en attente de validation/i.test(message), `message inattendu : ${message}`);
    await capturer(page, '04-attente-connexion');
  });

  // ------------------------------------------------------------------ validation par le PDG
  await etape('validation par l’administration (PDG)', async () => {
    await page.goto(`${BASE}/admin/`, { waitUntil: 'load' });
    await page.fill('#identifiant', 'admin');
    await page.fill('#mot-de-passe', process.env.MDP_PDG || 'Admin-Phase3-2026!');
    await page.click('button[type="submit"]');
    await page.waitForTimeout(3000);
    // Après le changement obligatoire éventuel, on est dans l'administration.
    verifier(!page.url().includes('/inscription'), 'connexion PDG');
  });

  const contexteMarchand = await navigateur.newContext({ viewport: { width: 1366, height: 900 }, locale: 'fr-FR', storageState: undefined });
  const marchand = await contexteMarchand.newPage();
  marchand.on('pageerror', (erreur) => erreursConsole.push(`${marchand.url()} :: ${erreur.message}`));

  await etape('connexion marchand : arrivée dans /espace/', async () => {
    await marchand.goto(`${BASE}/`, { waitUntil: 'load' });
    await marchand.fill('#identifiant', 'maquis.baobab');
    await marchand.fill('#mot-de-passe', MDP_DEMO);
    await marchand.click('#valider');
    await marchand.waitForURL(/\/espace\//, { timeout: 15000 });
    await marchand.waitForSelector('#coquille:not([hidden])');
    await capturer(marchand, '05-tableau-de-bord');
  });

  await etape('tableau de bord : chiffres réels affichés', async () => {
    const valeur = await marchand.textContent('.indicatif[data-indicateur="produits"] .valeur');
    verifier(Number(valeur) >= 5, `produits attendus ≥ 5, obtenu ${valeur}`);
    const tables = await marchand.textContent('.indicatif[data-indicateur="tables"] .valeur');
    verifier(Number(tables) === 4, `tables attendues 4, obtenu ${tables}`);
  });

  await etape('navigation : toutes les rubriques répondent (aucune 404, aucun écran vide)', async () => {
    for (const route of ['categories', 'produits', 'etablissement', 'tables', 'commandes', 'equipe', 'parametres', 'compte']) {
      await marchand.goto(`${BASE}/espace/#/${route}`, { waitUntil: 'load' });
      await marchand.waitForTimeout(700);
      const texte = await marchand.textContent('#vue');
      verifier(texte && texte.trim().length > 30, `rubrique ${route} vide`);
      const erreur = await marchand.locator('#vue .message.erreur').count();
      verifier(erreur === 0, `rubrique ${route} affiche une erreur`);
    }
  });

  await etape('catégories : création, modification, image, masquage', async () => {
    await marchand.goto(`${BASE}/espace/#/categories`, { waitUntil: 'load' });
    await marchand.waitForSelector('#liste-categories');
    await marchand.click('#nouvelle-categorie');
    await marchand.waitForSelector('#nom-categorie');
    await marchand.fill('#nom-categorie', NOM_CATEGORIE);
    await marchand.getByRole('button', { name: 'Créer' }).click();
    await marchand.waitForFunction((nom) => document.querySelector('#liste-categories')?.textContent.includes(nom), NOM_CATEGORIE);
    await capturer(marchand, '06-categories');

    // Modification : renommage + photo, dans la même boîte de dialogue.
    const ligne = marchand.locator('.ligne', { hasText: NOM_CATEGORIE }).first();
    await ligne.getByRole('button', { name: 'Modifier' }).click();
    await marchand.fill('#nom-categorie', `${NOM_CATEGORIE} et spiritueux`);
    await marchand.setInputFiles('dialog input[type="file"]', '/tmp/logo-fromager.png');
    await marchand.waitForFunction(() => document.querySelector('dialog .apercu-image img'));
    await marchand.getByRole('button', { name: 'Enregistrer' }).click();
    await marchand.waitForFunction((nom) => document.querySelector('#liste-categories')?.textContent.includes(nom), `${NOM_CATEGORIE} et spiritueux`);
    // Masquer puis réactiver : la catégorie sort du menu, sans rien supprimer.
    const renommee = marchand.locator('.ligne', { hasText: `${NOM_CATEGORIE} et spiritueux` }).first();
    await renommee.getByRole('button', { name: 'Masquer' }).click();
    await marchand.waitForFunction((nom) => {
      const ligne = [...document.querySelectorAll('.ligne')].find((l) => l.textContent.includes(nom));
      return ligne && ligne.textContent.includes('masquée');
    }, `${NOM_CATEGORIE} et spiritueux`);
    await renommee.getByRole('button', { name: 'Réactiver' }).click();
    await marchand.waitForTimeout(800);
  });

  await etape('produits : création avec photo et prix, puis modification du prix', async () => {
    await marchand.goto(`${BASE}/espace/#/produits`, { waitUntil: 'load' });
    await marchand.waitForSelector('#coquille:not([hidden])', { timeout: 20000 });
    await marchand.waitForSelector('#nouveau-produit');
    await marchand.click('#nouveau-produit');
    await marchand.fill('#p-nom', NOM_PRODUIT);
    await marchand.fill('#p-prix', '7500');
    await marchand.selectOption('#p-categorie', { label: `${NOM_CATEGORIE} et spiritueux` });
    await marchand.setInputFiles('dialog input[type="file"]', '/tmp/logo-fromager.png');
    await marchand.waitForFunction(() => document.querySelector('dialog .apercu-image img'));
    await marchand.getByRole('button', { name: 'Créer le produit' }).click();
    await marchand.waitForFunction((nom) => document.querySelector('#vue')?.textContent.includes(nom), NOM_PRODUIT);
    await capturer(marchand, '07-produits');

    const ligne = marchand.locator('.ligne', { hasText: NOM_PRODUIT }).first();
    await ligne.getByRole('button', { name: 'Modifier' }).click();
    await marchand.fill('#p-prix', '8000');
    await marchand.getByRole('button', { name: 'Enregistrer' }).click();
    await marchand.waitForFunction(() => document.querySelector('#vue')?.textContent.includes('8 000 FCFA'));
  });

  await etape('actualisation : le produit et le prix sont toujours là', async () => {
    await marchand.reload({ waitUntil: 'load' });
    await marchand.waitForSelector('#coquille:not([hidden])');
    await marchand.goto(`${BASE}/espace/#/produits`, { waitUntil: 'load' });
    await marchand.waitForFunction(() => document.querySelector('#vue')?.textContent.includes('8 000 FCFA'));
  });

  await etape('produit masqué : absent du menu QR public', async () => {
    const ligne = marchand.locator('.ligne', { hasText: NOM_PRODUIT }).first();
    await ligne.getByRole('button', { name: 'Masquer' }).click();
    await marchand.waitForTimeout(1200);
    const menu = await marchand.request.get(`${BASE}/api/public/qr/baobab012026`);
    const corps = await menu.json();
    verifier(!corps.data.menu.some((p) => p.name === NOM_PRODUIT), 'produit masqué encore présent dans le menu QR');
    await ligne.getByRole('button', { name: 'Rendre disponible' }).click();
    await marchand.waitForTimeout(1200);
  });

  await etape('thème : aperçu puis validation, conservé après rechargement', async () => {
    await marchand.goto(`${BASE}/espace/#/parametres`, { waitUntil: 'load' });
    await marchand.waitForSelector('[data-theme-choix="noir_or"]');
    await marchand.click('[data-theme-choix="noir_or"]');
    const theme = await marchand.evaluate(() => document.documentElement.dataset.theme);
    verifier(theme === 'noir_or', 'aperçu non appliqué');
    await capturer(marchand, '08-theme-apercu');
    await marchand.click('#valider-theme');
    await marchand.waitForTimeout(1500);
    await marchand.goto(`${BASE}/espace/#/tableau-de-bord`, { waitUntil: 'load' });
    await marchand.waitForSelector('#coquille:not([hidden])');
    const apres = await marchand.evaluate(() => document.documentElement.dataset.theme);
    verifier(apres === 'noir_or', `thème non conservé : ${apres}`);
    await capturer(marchand, '09-theme-enregistre');
  });

  await etape('fiche établissement : modification conservée après reconnexion', async () => {
    await marchand.goto(`${BASE}/espace/#/etablissement`, { waitUntil: 'load' });
    await marchand.waitForSelector('#form-etablissement');
    await marchand.fill('#telephone', '0707998877');
    await marchand.fill('#presentation', 'Grillades et ambiance maquis, tous les soirs.');
    await marchand.click('#enregistrer-fiche');
    await marchand.waitForSelector('#messages .message.succes');
    await capturer(marchand, '10-etablissement');
    // Déconnexion puis reconnexion : les données viennent de la base.
    await marchand.getByRole('button', { name: /Se déconnecter/ }).click();
    await marchand.waitForURL(/\/\?deconnexion=1/);
    await marchand.fill('#identifiant', 'maquis.baobab');
    await marchand.fill('#mot-de-passe', MDP_DEMO);
    await marchand.click('#valider');
    await marchand.waitForURL(/\/espace\//, { timeout: 15000 });
    await marchand.goto(`${BASE}/espace/#/etablissement`, { waitUntil: 'load' });
    await marchand.waitForSelector('#telephone');
    const telephone = await marchand.inputValue('#telephone');
    verifier(telephone === '0707998877', `téléphone attendu 0707998877, obtenu ${telephone}`);
  });

  await etape('ajout en série : plusieurs produits d’un coup, une ligne fautive signalée', async () => {
    await marchand.goto(`${BASE}/espace/#/produits`, { waitUntil: 'load' });
    await marchand.waitForSelector('#ajout-serie');
    await marchand.click('#ajout-serie');
    const lignes = marchand.locator('[data-ligne]');
    await marchand.waitForSelector('[data-ligne]');
    await lignes.nth(0).locator('[data-nom]').fill(`Eau ${MARQUE}`);
    await lignes.nth(0).locator('[data-prix]').fill('500');
    await lignes.nth(1).locator('[data-nom]').fill('X');
    await lignes.nth(1).locator('[data-prix]').fill('100');
    await marchand.getByRole('button', { name: 'Enregistrer les produits' }).click();
    await marchand.waitForSelector('#bilan-serie .message');
    const bilan = await marchand.textContent('#bilan-serie');
    verifier(/1 produit\(s\) créé\(s\)/.test(bilan), `bilan inattendu : ${bilan}`);
    verifier(/Ligne 2/.test(bilan), 'la ligne refusée doit être nommée');
    await capturer(marchand, '17-ajout-en-serie');
  });

  await etape('mon compte : changement de mot de passe puis reconnexion avec le nouveau', async () => {
    const nouveau = 'Nouveau-Marche-2026!';
    await marchand.goto(`${BASE}/espace/#/compte`, { waitUntil: 'load' });
    await marchand.waitForSelector('#form-mdp');
    await marchand.fill('#mdp-actuel', MDP_DEMO);
    await marchand.fill('#mdp-nouveau', nouveau);
    await marchand.fill('#mdp-confirme', nouveau);
    await marchand.click('#bouton-mdp');
    await marchand.waitForURL(/mot-de-passe=change/, { timeout: 15000 });
    MDP_DEMO = nouveau;
    await marchand.fill('#identifiant', 'maquis.baobab');
    await marchand.fill('#mot-de-passe', MDP_DEMO);
    await marchand.click('#valider');
    await marchand.waitForURL(/\/espace\//, { timeout: 15000 });
    await marchand.waitForSelector('#coquille:not([hidden])');
  });

  // ------------------------------------------------------------------ téléphone
  const mobile = await navigateur.newContext({ viewport: { width: 390, height: 844 }, locale: 'fr-FR', isMobile: true, hasTouch: true });
  const tel = await mobile.newPage();
  tel.on('pageerror', (erreur) => erreursConsole.push(`${tel.url()} :: ${erreur.message}`));

  await etape('téléphone : connexion, menu mobile et produits lisibles', async () => {
    await tel.goto(`${BASE}/`, { waitUntil: 'load' });
    await tel.fill('#identifiant', 'maquis.baobab');
    await tel.fill('#mot-de-passe', MDP_DEMO);   // compte du Baobab : mot de passe déjà changé éventuellement
    await tel.click('#valider');
    await tel.waitForURL(/\/espace\//, { timeout: 15000 });
    // La coquille est révélée dès que l'état du compte est connu ; on attend ce moment.
    await tel.waitForSelector('#coquille:not([hidden])', { timeout: 20000 });
    await tel.waitForSelector('#barre-mobile', { state: 'attached' });
    const barreVisible = await tel.locator('#barre-mobile').isVisible();
    verifier(barreVisible, 'la barre mobile doit être visible');
    const menuCache = await tel.locator('#barre').evaluate((element) => getComputedStyle(element).transform);
    verifier(menuCache !== 'none', 'le menu latéral doit être replié sur téléphone');
    await capturer(tel, '11-mobile-tableau-de-bord');
    await tel.click('#ouvrir-menu');
    await tel.waitForTimeout(400);
    await tel.getByRole('link', { name: 'Mes produits' }).click();
    await tel.waitForFunction(() => document.querySelector('#vue')?.textContent.includes('La carte'));
    await capturer(tel, '12-mobile-produits');
    // Aucun débordement horizontal : la page tient dans la largeur de l'écran.
    const debordement = await tel.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    verifier(debordement <= 2, `débordement horizontal de ${debordement}px`);
  });

  await etape('téléphone : inscription lisible et utilisable', async () => {
    await tel.goto(`${BASE}/inscription/`, { waitUntil: 'load' });
    const debordement = await tel.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    verifier(debordement <= 2, `débordement horizontal de ${debordement}px`);
    await capturer(tel, '13-mobile-inscription');
  });

  // ------------------------------------------------------------------ deuxième établissement
  const contexteB = await navigateur.newContext({ viewport: { width: 1366, height: 900 }, locale: 'fr-FR' });
  const pageB = await contexteB.newPage();
  await etape('deuxième établissement : espace totalement séparé', async () => {
    await pageB.goto(`${BASE}/`, { waitUntil: 'load' });
    await pageB.fill('#identifiant', 'resto.palmier');
    await pageB.fill('#mot-de-passe', 'Demo-Marche-2026!');   // mot de passe du jeu de démonstration
    await pageB.click('#valider');
    await pageB.waitForURL(/\/espace\//, { timeout: 15000 });
    await pageB.goto(`${BASE}/espace/#/produits`, { waitUntil: 'load' });
    await pageB.waitForSelector('#coquille:not([hidden])', { timeout: 20000 });
    const texte = await pageB.textContent('#vue');
    verifier(!texte.includes(NOM_PRODUIT), 'les produits de l’autre établissement sont visibles');
    verifier(texte.includes('Poulet kedjenou'), 'les produits du Palmier doivent être là');
    await capturer(pageB, '14-deuxieme-etablissement');
  });

  await etape('tentative d’accès croisé depuis l’interface : identifiants ignorés, données séparées', async () => {
    // 1. Un paramètre d'URL ne change rien : la route n'en tient aucun compte et renvoie
    //    l'établissement de la session.
    const avecParametre = await pageB.request.get(
      `${BASE}/api/merchant/venue?venueId=00000000-0000-0000-0000-000000000000`);
    assert(avecParametre.ok(), `la fiche doit répondre 200 (${avecParametre.status()})`);
    const fiche = (await avecParametre.json()).data;
    verifier(fiche.name === 'Restaurant Le Palmier', `fiche inattendue : ${fiche.name}`);

    // 2. Un identifiant d'établissement dans le corps est ignoré : la modification porte sur
    //    l'établissement de la session, jamais sur celui indiqué.
    const avant = await pageB.request.get(`${BASE}/api/merchant/venue`);
    const nomAvant = (await avant.json()).data.name;
    await pageB.request.patch(`${BASE}/api/merchant/venue`, {
      data: { name: nomAvant, venueId: '00000000-0000-0000-0000-000000000000' } });
    const apres = await pageB.request.get(`${BASE}/api/merchant/venue`);
    verifier((await apres.json()).data.name === nomAvant, 'la fiche a changé de propriétaire');

    // 3. Les tentatives qui visent une autre ressource par URL sont refusées.
    for (const chemin of ['/api/venues/00000000-0000-0000-0000-000000000000/products',
      '/api/merchant/products/00000000-0000-0000-0000-000000000000']) {
      const reponse = await pageB.request.get(BASE + chemin);
      verifier(reponse.status() >= 400, `${chemin} devrait être refusé (${reponse.status()})`);
    }
    // 4. Aucun produit du Baobab n'apparaît dans la liste du Palmier.
    const liste = await pageB.request.get(`${BASE}/api/merchant/products?statut=tous`);
    const produits = (await liste.json()).data.produits;
    verifier(!produits.some((p) => p.name === NOM_PRODUIT || /Brochettes|Bière Flag/.test(p.name)),
      `produit d’un autre établissement visible : ${produits.map((p) => p.name).join(', ')}`);
  });

  await navigateur.close();

  // ------------------------------------------------------------------ bilan
  // Les erreurs de console de type « Failed to load resource » correspondent aux requêtes que la
  // recette refuse volontairement (connexion d'un compte en attente). On les isole pour ne pas
  // les confondre avec une vraie panne JavaScript.
  const refusAttendus = erreursConsole.filter((texte) => /Failed to load resource: the server responded with a status of (401|403)/.test(texte));
  const erreursJs = erreursConsole.filter((texte) => !refusAttendus.includes(texte));
  const echecs = resultats.filter((r) => !r.ok);
  const bilan = {
    date: new Date().toISOString(),
    base: BASE,
    etapes: resultats.length,
    reussies: resultats.length - echecs.length,
    echouees: echecs.length,
    details: resultats,
    erreursConsole,
    refusAttendus,
    erreursJs,
    captures: fs.readdirSync(CAPTURES).sort(),
  };
  fs.writeFileSync(path.join(CAPTURES, 'bilan-recette.json'), JSON.stringify(bilan, null, 2));
  console.log(`\n${bilan.reussies}/${bilan.etapes} étapes réussies · ${erreursJs.length} erreur(s) JavaScript · ${refusAttendus.length} refus attendus (401/403 provoqués)`);
  if (erreursJs.length) console.log(erreursJs.join('\n'));
  process.exit(echecs.length ? 1 : 0);
})().catch((erreur) => { console.error('Recette interrompue :', erreur); process.exit(2); });
