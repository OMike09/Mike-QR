// Validation d'une inscription par l'administration, depuis l'interface réelle du PDG.
// Utilisé par la recette phase 3 : on ne simule rien, on clique dans l'écran d'administration.

// Playwright n'est pas une dépendance de production : il n'est utilisé que par cette recette.
// Installer si besoin :  npm i --no-save playwright@1.65.1
let chromium;
try { ({ chromium } = require('playwright')); }
catch (_) {
  console.error('Playwright est absent. Installez-le pour rejouer la recette : npm i --no-save playwright');
  process.exit(2);
}

const BASE = process.env.BASE || 'http://127.0.0.1:4000';
const IDENTIFIANT_PDG = process.env.PDG_IDENTIFIANT || 'admin';
const MDP_PDG = process.env.PDG_MOT_DE_PASSE || 'Admin-Phase3-2026!';
const IDENTIFIANT_MARCHAND = process.env.MARCHAND_IDENTIFIANT || 'maquis-le-fromager';
// Texte visible dans la liste des demandes : nom du responsable ou nom de l'établissement.
const TEXTE_DEMANDE = new RegExp(process.env.MARCHAND_TEXTE || 'Fromager|Adjoua', 'i');
const CAPTURES = require('path').join(__dirname, '..', 'docs', 'preuves-phase-3');

(async () => {
  const navigateur = await chromium.launch();
  const contexte = await navigateur.newContext({ viewport: { width: 1366, height: 900 }, locale: 'fr-FR' });
  const page = await contexte.newPage();
  try {
    // La connexion se fait sur la page publique ; le serveur renvoie le PDG vers /admin/.
    await page.goto(`${BASE}/`, { waitUntil: 'load' });
    await page.fill('#identifiant', IDENTIFIANT_PDG);
    await page.fill('#mot-de-passe', MDP_PDG);
    await page.click('#valider');
    await page.waitForURL(/\/admin\//, { timeout: 20000 });
    await page.goto(`${BASE}/admin/#/commercants?statut=pending`, { waitUntil: 'load' });
    await page.waitForSelector('table tbody tr', { timeout: 15000 });
    await page.screenshot({ path: `${CAPTURES}/15-admin-demandes.png`, fullPage: true });

    // La demande du Fromager doit figurer dans les inscriptions en attente.
    const ligne = page.locator('table tbody tr', { hasText: TEXTE_DEMANDE }).first();
    await ligne.waitFor({ timeout: 10000 });
    await ligne.click();
    await page.getByRole('button', { name: /Valider l’inscription|Valider l'inscription/ }).click();
    await page.locator('#valider-confirmation').click();
    await page.waitForTimeout(2500);
    const texte = await page.textContent('body');
    if (!/actif|valid/i.test(texte)) throw new Error('la validation ne semble pas avoir abouti');
    await page.screenshot({ path: `${CAPTURES}/16-admin-validation.png`, fullPage: true });
    console.log(`✔ inscription validée depuis l’administration (${IDENTIFIANT_MARCHAND})`);
    await navigateur.close();
    process.exit(0);
  } catch (erreur) {
    await page.screenshot({ path: `${CAPTURES}/echec-validation-admin.png`, fullPage: true }).catch(() => {});
    console.error('✘ validation par l’administration :', erreur.message);
    await navigateur.close();
    process.exit(1);
  }
})();
