import { chromium } from 'playwright';

const navigateur = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const page = await navigateur.newPage({ viewport: { width: 1440, height: 1100 }, deviceScaleFactor: 1 });
const erreursConsole = [];
page.on('pageerror', (erreur) => erreursConsole.push(erreur.message));
page.on('console', (message) => { if (message.type() === 'error') erreursConsole.push(message.text()); });

try {
  await page.goto('http://127.0.0.1:4043/', { waitUntil: 'domcontentloaded' });
  await page.locator('#identifiant').fill('pdg.lot3.demo');
  await page.locator('#mot-de-passe').fill('Demo-Lot3-Stock-2026!');
  await page.locator('#formulaire button[type=submit]').click();
  await page.waitForURL('**/admin/**', { timeout: 15000 });
  await page.locator('#zone').waitFor({ state: 'visible' });
  await page.locator('#nav a[data-vue="parametres"]').click();
  await page.locator('button[data-onglet="stock"]').waitFor({ state: 'visible' });
  await page.locator('button[data-onglet="stock"]').click();
  await page.locator('#formulaire-stock-global').waitFor({ state: 'visible' });

  const faible = page.locator('input[name="stock.low_threshold_default"]');
  const critique = page.locator('input[name="stock.warning_threshold_default"]');
  if (await faible.inputValue() !== '5' || await critique.inputValue() !== '2') {
    throw new Error(`Valeurs initiales inattendues: faible=${await faible.inputValue()}, critique=${await critique.inputValue()}`);
  }

  // Contrôle navigateur : une paire incohérente est refusée avant l'envoi.
  await faible.fill('1');
  await critique.fill('2');
  await page.locator('#formulaire-stock-global button[type=submit]').click();
  const messageInvalide = await page.locator('#message-stock-global').textContent();
  if (!messageInvalide.includes('ne peut pas dépasser')) throw new Error(`Contrôle seuil non affiché: ${messageInvalide}`);

  // Remet les valeurs de démonstration, enregistre et prouve le message de succès.
  await faible.fill('5');
  await critique.fill('2');
  const messages = page.locator('input[name="stock.allow_custom_messages"]');
  if (!(await messages.isChecked())) await messages.check();
  const alerte = page.locator('input[name="stock.alert_staff_at_zero"]');
  if (!(await alerte.isChecked())) throw new Error('L’alerte au personnel devrait être activée par défaut.');
  await page.locator('#formulaire-stock-global button[type=submit]').click();
  await page.getByText('Réglages globaux de stock enregistrés.', { exact: false }).waitFor({ state: 'visible' });
  await page.waitForTimeout(250);
  await page.screenshot({ path: '/home/user/preuves-lot3/01-pdg-reglages-stock.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  // Si la barre latérale était restée ouverte au redimensionnement depuis le bureau, on la ferme
  // par la commande normale de l'application avant la capture mobile.
  await page.evaluate(() => window.Admin.fermerMenu());
  await page.waitForTimeout(220);
  const dimensionsMobile = await page.evaluate(() => ({ largeurFenetre: innerWidth, largeurDocument: document.documentElement.scrollWidth }));
  if (dimensionsMobile.largeurDocument > dimensionsMobile.largeurFenetre) {
    throw new Error(`Débordement horizontal mobile: ${JSON.stringify(dimensionsMobile)}`);
  }
  await page.screenshot({ path: '/home/user/preuves-lot3/02-pdg-reglages-stock-mobile.png', fullPage: true });

  if (erreursConsole.length) throw new Error(`Erreurs navigateur: ${erreursConsole.join(' | ')}`);
  console.log(JSON.stringify({
    url: page.url(),
    faible: await faible.inputValue(),
    critique: await critique.inputValue(),
    messagesPersonnalises: await messages.isChecked(),
    alertePersonnel: await alerte.isChecked(),
    messageInvalide,
    messageSucces: await page.locator('#message-stock-global').textContent(),
    dimensionsMobile,
    captures: ['/home/user/preuves-lot3/01-pdg-reglages-stock.png', '/home/user/preuves-lot3/02-pdg-reglages-stock-mobile.png'],
    erreursConsole,
  }, null, 2));
} finally {
  await navigateur.close();
}
