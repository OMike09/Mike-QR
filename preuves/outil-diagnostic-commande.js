const { chromium } = require('/home/user/mikedigital/node_modules/playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:4000';
(async () => {
  const code = process.argv[2];
  const b = await chromium.launch();
  const p = await b.newPage();
  const journal = [];
  p.on('console', (m) => { if (m.type() === 'error') journal.push('CONSOLE ' + m.text()); });
  p.on('pageerror', (e) => journal.push('PAGEERROR ' + e.message));
  p.on('requestfailed', (r) => journal.push('REQFAIL ' + r.url().replace(BASE, '') + ' ' + (r.failure()?.errorText || '')));
  p.on('response', async (r) => {
    if (!r.url().includes('/api/')) return;
    let corps = ''; try { corps = (await r.text()).slice(0, 300); } catch (_) {}
    journal.push(`API ${r.status()} ${r.request().method()} ${r.url().replace(BASE, '')} ${corps}`);
  });
  await p.goto(`${BASE}/q/${code}`, { waitUntil: 'networkidle' });
  await p.waitForTimeout(1000);
  console.log('LIEU:', (await p.locator('#lieu').textContent().catch(() => '—'))?.trim(), '| produits:', await p.locator('.produit').count());

  await p.locator('.produit button.plus').first().click();
  await p.waitForTimeout(400);
  await p.locator('#barre-panier button').click();          // 1. ouvrir le panier
  await p.waitForTimeout(500);
  const continuer = p.getByRole('button', { name: /Continuer ma commande/i });
  console.log('bouton « Continuer » visible:', await continuer.isVisible().catch(() => false));
  await continuer.click();                                   // 2. récapitulatif
  await p.waitForTimeout(700);
  console.log('RECAP actif:', await p.locator('#ecran-recap.actif').count(), '| #envoyer visible:', await p.locator('#envoyer').isVisible().catch(() => false));
  await p.click('#envoyer');                                 // 3. envoyer
  await p.waitForTimeout(3000);
  console.log('ETAT:', (await p.locator('#etat-envoi').textContent().catch(() => '—'))?.trim());
  console.log('CONFIRMATION:', await p.locator('#ecran-confirmation.actif').count(), '| NUMERO:', (await p.locator('#confirme-numero').textContent().catch(() => '—'))?.trim());
  await p.screenshot({ path: '/tmp/apres-envoi.png', fullPage: false });
  console.log('--- JOURNAL ---'); journal.forEach((j) => console.log(j));
  await b.close();
})();
