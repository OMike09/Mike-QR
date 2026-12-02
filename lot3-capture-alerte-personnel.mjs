import { chromium } from 'playwright';

const navigateur = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const contextePersonnel = await navigateur.newContext({ viewport: { width: 1440, height: 1000 } });
const contexteMarchand = await navigateur.newContext({ viewport: { width: 1440, height: 1000 } });
const personnel = await contextePersonnel.newPage();
const marchand = await contexteMarchand.newPage();
const erreursConsole = [];
for (const page of [personnel, marchand]) {
  page.on('pageerror', (erreur) => erreursConsole.push(erreur.message));
  page.on('console', (message) => { if (message.type() === 'error') erreursConsole.push(message.text()); });
}

const connecter = async (page, identifiant, motDePasse, urlAttendue) => {
  await page.goto('http://127.0.0.1:4043/', { waitUntil: 'domcontentloaded' });
  await page.locator('#identifiant').fill(identifiant);
  await page.locator('#mot-de-passe').fill(motDePasse);
  await page.locator('#formulaire button[type=submit]').click();
  await page.waitForURL(urlAttendue, { timeout: 15000 });
};

try {
  await connecter(personnel, 'serveur.lot3.demo', 'Demo-Serveur-Stock-2026!', '**/equipe/**');
  await personnel.locator('#coquille').waitFor({ state: 'visible' });
  await personnel.locator('#notifications-stock').waitFor({ state: 'attached' });

  await connecter(marchand, 'marchand.lot3.demo', 'Demo-Marchand-Stock-2026!', '**/espace/**');
  const resultat = await marchand.evaluate(async () => {
    const reponse = await fetch('/api/venues/784520bf-1c08-4331-9d1e-38dfbd99ff7a/stocks/e1d8ade7-b2dc-4abd-b55b-d470586c5d24', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ delta: -1, motif: 'Vérification navigateur de l’alerte' }),
    });
    return { status: reponse.status, data: await reponse.json() };
  });
  if (resultat.status !== 201) throw new Error(`Ajustement de preuve refusé : ${JSON.stringify(resultat)}`);

  await personnel.getByRole('heading', { name: 'Rupture de stock', exact: true })
    .waitFor({ state: 'visible', timeout: 20000 });
  await personnel.getByText('est épuisé.', { exact: false }).waitFor({ state: 'visible' });
  await personnel.screenshot({ path: '/home/user/preuves-lot3/03-alerte-stock-espace-personnel.png', fullPage: true });
  await personnel.setViewportSize({ width: 390, height: 844 });
  await personnel.waitForTimeout(250);
  const dimensionsMobile = await personnel.evaluate(() => ({
    largeurFenetre: innerWidth, largeurDocument: document.documentElement.scrollWidth,
  }));
  if (dimensionsMobile.largeurDocument > dimensionsMobile.largeurFenetre) {
    throw new Error(`Débordement mobile : ${JSON.stringify(dimensionsMobile)}`);
  }
  await personnel.screenshot({ path: '/home/user/preuves-lot3/04-alerte-stock-espace-personnel-mobile.png', fullPage: true });

  const nombreAvant = await personnel.locator('.notification-stock').count();
  await personnel.getByRole('button', { name: 'Marquer comme vue' }).click();
  await personnel.locator('#notifications-stock').waitFor({ state: 'hidden', timeout: 5000 });

  if (erreursConsole.length) throw new Error(`Erreurs navigateur : ${erreursConsole.join(' | ')}`);
  console.log(JSON.stringify({
    pagePersonnel: personnel.url(),
    ajustement: resultat.status,
    alertesAfficheesAvantAcquittement: nombreAvant,
    dimensionsMobile,
    acquittement: 'l’alerte disparaît après « Marquer comme vue »',
    erreursConsole,
    captures: ['/home/user/preuves-lot3/03-alerte-stock-espace-personnel.png',
      '/home/user/preuves-lot3/04-alerte-stock-espace-personnel-mobile.png'],
  }, null, 2));
} finally {
  await contextePersonnel.close();
  await contexteMarchand.close();
  await navigateur.close();
}
