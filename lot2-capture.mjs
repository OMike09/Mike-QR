import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://127.0.0.1:4041';
const QR = process.env.QR || 'n8rq556rya';
const OUTPUT = '/home/user/preuves-lot2/01-client-stock-3.png';
const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
});
const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
await page.goto(`${BASE}/q/${QR}`, { waitUntil: 'networkidle' });
await page.waitForTimeout(700);
const product = page.getByText('Jus de gingembre — lot 2', { exact: true });
await product.waitFor({ state: 'visible', timeout: 10000 });
await product.scrollIntoViewIfNeeded();
const container = product.locator('xpath=ancestor::*[self::article or contains(@class,"produit") or contains(@class,"carte")][1]');
const count = await container.count();
const target = count ? container : product;
await target.screenshot({ path: OUTPUT });
const visibleText = await page.locator('body').innerText();
console.log('QR:', QR);
console.log('produit visible:', await product.count());
console.log('message « Plus que 3 disponibles »:', visibleText.includes('Plus que 3 disponibles'));
console.log('erreurs JavaScript:', errors.length ? JSON.stringify(errors) : 'aucune');
console.log('capture:', OUTPUT);
await browser.close();
