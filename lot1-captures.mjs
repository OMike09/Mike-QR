import { chromium } from 'playwright';
const B = 'http://127.0.0.1:4040';
const QR = process.env.QR;
const n = await chromium.launch();

// 1) Téléphone du client : le badge doit afficher « Table 02 »
const tel = await n.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await tel.newPage();
const erreurs = [];
page.on('pageerror', (e) => erreurs.push(e.message));
await page.goto(`${B}/q/${QR}`, { waitUntil: 'networkidle' });
await page.waitForTimeout(1200);
const badge = (await page.locator('#table').textContent()).trim();
await page.screenshot({ path: '/home/user/preuves-lot1/01-client-table-02.png' });
console.log('badge lu par le client :', JSON.stringify(badge));
console.log('erreurs JS :', erreurs.length);

// 2) Poste de service : le marchand doit voir « Table 02 » dans le formulaire + l'aperçu
const poste = await n.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
const p2 = await poste.newPage();
await p2.goto(`${B}/espace/`, { waitUntil: 'domcontentloaded' });
await p2.fill('input[name="identifier"], #identifiant', 'baobab').catch(() => {});
await p2.fill('#mot-de-passe', 'Demo-Marche-2026!');
await p2.keyboard.press('Enter');
await p2.waitForTimeout(2500);
await p2.goto(`${B}/espace/#tables`, { waitUntil: 'networkidle' }).catch(() => {});
await p2.waitForTimeout(2000);
await p2.screenshot({ path: '/home/user/preuves-lot1/02-marchand-liste-tables.png' });

// Ouvrir « Ajouter une table » pour photographier l'aperçu du nom
const bouton = p2.getByRole('button', { name: /ajouter une table/i }).first();
if (await bouton.count()) {
  await bouton.click();
  await p2.waitForTimeout(600);
  await p2.fill('#table-numero', '15');
  await p2.fill('#table-nom', 'Terrasse');
  await p2.waitForTimeout(400);
  const apercu = (await p2.locator('#apercu-nom-table').textContent()).trim();
  console.log('aperçu du nom :', JSON.stringify(apercu));
  await p2.screenshot({ path: '/home/user/preuves-lot1/03-marchand-apercu-nom.png' });
} else {
  console.log('bouton « Ajouter une table » introuvable — vérifier le libellé');
}
await n.close();
