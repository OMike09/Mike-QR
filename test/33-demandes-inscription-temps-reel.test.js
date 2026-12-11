'use strict';

// Module 1 — compteur rouge des demandes, flux SSE protégé et actions raccordées aux vraies routes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { freshDatabase, startServer, client, createUser, TEST_PASSWORD } = require('./helpers');

const DOSSIER = {
  venueName: 'Flux SSE inscription', venueType: 'maquis', ownerName: 'Aïcha Koné',
  phone: '0707000091', city: 'Abidjan', password: '817426',
};

let pool; let serveur; let base; let pdg; let sansDroit;

test.before(async () => {
  pool = await freshDatabase();
  serveur = await startServer(pool);
  base = serveur.base;
  await createUser(pool, { username: 'pdg.sse33', displayName: 'PDG SSE', admin: true });
  await createUser(pool, { username: 'manager.sse33', displayName: 'Gestionnaire SSE', roles: ['platform_manager'] });
  pdg = client(base);
  sansDroit = client(base);
  assert.equal((await pdg.post('/api/auth/login', { identifier: 'pdg.sse33', password: TEST_PASSWORD })).status, 200);
  assert.equal((await sansDroit.post('/api/auth/login', { identifier: 'manager.sse33', password: TEST_PASSWORD })).status, 200);
});

test.after(async () => { await serveur?.close(); await pool?.end(); });

async function lireTrameSse(reader, tampon, delaiMs = 5000) {
  let contenu = tampon.valeur;
  const lire = async () => {
    while (true) {
      const fin = contenu.indexOf('\n\n');
      if (fin >= 0) {
        const trame = contenu.slice(0, fin);
        contenu = contenu.slice(fin + 2);
        tampon.valeur = contenu;
        const ligne = trame.split(/\r?\n/).find((l) => l.startsWith('data: '));
        if (ligne) return JSON.parse(ligne.slice(6));
        continue;
      }
      const { value, done } = await reader.read();
      if (done) throw new Error('Flux SSE fermé avant le prochain compteur.');
      contenu += new TextDecoder().decode(value, { stream: true });
    }
  };
  let minuteur;
  try {
    return await Promise.race([
      lire(),
      new Promise((_, reject) => { minuteur = setTimeout(() => reject(new Error('Délai SSE dépassé.')), delaiMs); }),
    ]);
  } finally { clearTimeout(minuteur); }
}

test('33.1 — le PDG reçoit le compteur immédiatement, puis les hausses et baisses sans recharger', { timeout: 12000 }, async () => {
  const interdit = await sansDroit.get('/api/admin/inscriptions/events');
  assert.equal(interdit.status, 403, 'un gestionnaire sans merchants.view ne peut pas ouvrir le flux');

  const reponse = await fetch(`${base}/api/admin/inscriptions/events`, {
    headers: { cookie: pdg.cookie },
  });
  assert.equal(reponse.status, 200);
  assert.match(reponse.headers.get('content-type') || '', /text\/event-stream/);
  const reader = reponse.body.getReader();
  const tampon = { valeur: '' };
  try {
    const avant = await lireTrameSse(reader, tampon);
    assert.equal(Number.isInteger(avant.pending), true, 'le flux donne le compteur persistant dès l’ouverture');

    const depot = await client(base).post('/api/public/registration', DOSSIER);
    assert.equal(depot.status, 201, JSON.stringify(depot.body));
    const apresDepot = await lireTrameSse(reader, tampon);
    assert.equal(apresDepot.pending, avant.pending + 1, 'une seule nouvelle demande ajoute une unité au badge');

    const valide = await pdg.post(`/api/admin/merchants/${depot.body.data.id}/validation`, {});
    assert.equal(valide.status, 200, JSON.stringify(valide.body));
    const apresTraitement = await lireTrameSse(reader, tampon);
    assert.equal(apresTraitement.pending, avant.pending, 'le badge diminue automatiquement après traitement');
  } finally {
    await reader.cancel().catch(() => {});
  }
});

test('33.2 — les boutons d’inscription utilisent les routes serveur existantes', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin', 'vues.js'), 'utf8');
  assert.match(source, /\/api\/admin\/merchants\/\$\{id\}\/validation/);
  assert.match(source, /\/api\/admin\/merchants\/\$\{id\}\/refus/);
  assert.match(source, /\/api\/admin\/merchants\/\$\{id\}\/correction/);
  assert.doesNotMatch(source, /\/api\/admin\/inscriptions\/\$\{id\}\/(valider|refuser)/);
  assert.match(source, /data-demande="suspendre"/);
});

test('33.3 — la liste ouverte rattrape le dépôt et la validation après coupure',{skip:process.env.HOTEL_CHROMIUM!=='1'},async()=>{
 const dossier={...DOSSIER,venueName:'Dossier administratif synchro',phone:'0707000098'};
 await pool.query("UPDATE users SET concurrent_session_limit=2 WHERE username='pdg.sse33'");
 const writer=client(base);assert.equal((await writer.post('/api/auth/login',{identifier:'pdg.sse33',password:TEST_PASSWORD})).status,200);
 const browser=await require('playwright').chromium.launch();try{
  const ctx=await browser.newContext();const [name,value]=pdg.cookie.split('=');await ctx.addCookies([{name,value,url:base}]);
  const page=await ctx.newPage();await page.goto(base+'/admin/#/demandes');await page.getByRole('heading',{name:'Demandes d’Inscription',exact:true}).last().waitFor({timeout:8000});
  await page.getByText('Flux SSE inscription',{exact:true}).waitFor({timeout:8000});
  const depot=await client(base).post('/api/public/registration',dossier);assert.equal(depot.status,201,JSON.stringify(depot.body));
  const row=page.getByRole('row').filter({hasText:dossier.venueName});await row.getByRole('button',{name:'Valider',exact:true}).waitFor({timeout:10000});
  await ctx.setOffline(true);
  assert.equal((await writer.post(`/api/admin/merchants/${depot.body.data.id}/validation`,{})).status,200);
  assert.equal(await row.getByRole('button',{name:'Valider',exact:true}).count(),1);
  await ctx.setOffline(false);await row.getByRole('link',{name:'Voir la fiche'}).waitFor({timeout:10000});
  assert.equal((await sansDroit.get('/api/admin/inscriptions')).status,403);
 }finally{await browser.close();}
});
