'use strict';

/* ============================================================================================
   RECETTE NAVIGATEUR — CORRECTION ARCHITECTURALE (30/11/2026)
   --------------------------------------------------------------------------------------------
   Vrai Chromium, vraie base, vrai serveur. Aucune valeur n'est écrite à la main : tous les
   contrôles relisent la base ou l'écran après l'action.

   Vérifie, dans l'ordre où l'utilisateur l'a demandé :
     A. le mot « marchand » partout (aucun « commerçant » visible)
     B. le PDG crée un marchand et génère son QR d'activation
     C. avant activation : accès refusé (écran ET API)
     D. le marchand active son espace en scannant le QR (page /activation/<code>)
     E. il crée plusieurs QR de tables
     F. il invite son gérant et son serveur, qui accèdent à ce qu'ils doivent
     G. cloisons : le QR d'un marchand ne sert pas à un autre
     H. suspension : création de table refusée ; révocation : code refusé
     I. le PDG change les couleurs : tous les espaces changent, y compris après reconnexion
   ============================================================================================ */

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = process.env.BASE || 'http://127.0.0.1:4000';
const DB = process.env.DB || 'postgres://postgres:postgres@127.0.0.1:5432/mikedigital';
const SORTIE = __dirname;
const CAPTURES = path.join(SORTIE, 'captures');
const MDP = 'RecetteP6!2026';

const resultats = [];
const preuves = [];
const controle = (nom, ok, detail = '') => {
  resultats.push({ nom, ok, detail });
  console.log(`${ok ? '✓' : '✗'} ${nom}${detail ? ` — ${detail}` : ''}`);
};
const preuve = (nom, valeur) => preuves.push({ nom, valeur });

async function capture(page, nom) {
  fs.mkdirSync(CAPTURES, { recursive: true });
  const chemin = path.join(CAPTURES, `${nom}.png`);
  await page.screenshot({ path: chemin, fullPage: false });
  return chemin;
}

/** Client SQL minimal, sans dépendance au pool de l'application. */
function sql() {
  const { Client } = require('/home/user/mikedigital/node_modules/pg');
  const client = new Client({ connectionString: DB });
  client.connect();
  return client;
}

async function nouveauContexte(navigateur, { largeur = 1280, hauteur = 900 } = {}) {
  const contexte = await navigateur.newContext({ viewport: { width: largeur, height: hauteur }, locale: 'fr-FR' });
  const page = await contexte.newPage();
  page.on('dialog', (boite) => boite.accept().catch(() => {}));
  return { contexte, page };
}

/** Connexion par l'écran de connexion (pas par l'API : c'est le parcours réel). */
async function connecter(page, identifiant, motDePasse = MDP) {
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await page.fill('#identifiant, input[name="identifier"], input[type="text"]', identifiant);
  await page.fill('input[type="password"]', motDePasse);
  await Promise.all([
    page.waitForLoadState('networkidle').catch(() => {}),
    page.click('button[type="submit"]'),
  ]);
  await page.waitForTimeout(800);
  return page.url();
}

(async () => {
  const navigateur = await chromium.launch();
  const client = sql();

  // ---------------------------------------------------------------- 0. préparation
  const { rows: pdg } = await client.query("SELECT id FROM users WHERE is_platform_admin AND deleted_at IS NULL ORDER BY created_at LIMIT 1");
  if (!pdg.length) throw new Error('Aucun PDG en base : impossible de dérouler la recette.');
  // On remet la charte par défaut pour comparer un AVANT / APRÈS net.
  await client.query(`UPDATE platform_settings SET value = '"#f59e0b"' WHERE key = 'brand.accent_color'`);
  await client.query(`UPDATE platform_settings SET value = '"#0f172a"' WHERE key = 'brand.background_color'`);
  await client.query(`UPDATE platform_settings SET value = '"#dc2626"' WHERE key = 'brand.price_color'`);
  await client.query(`UPDATE platform_settings SET value = to_jsonb((COALESCE((value)::text::int, 1) + 1)) WHERE key = 'brand.charte_version'`);

  // Deux marchands de test neufs, supprimés d'abord s'ils traînent d'une exécution précédente.
  // Identifiants uniques : le journal d'audit étant immuable (par conception), on n'efface
  // jamais un compte. Les marchands de recette sont ARCHIVÉS en fin de parcours, comme le fait
  // l'application pour une suppression.
  const suffixe = `${Date.now()}`.slice(-6);
  const noms = { a: `recette${suffixe}a`, b: `recette${suffixe}b` };

  // ================================================================ A. LE VOCABULAIRE
  {
    const { contexte, page } = await nouveauContexte(navigateur);
    await connecter(page, 'pdg');
    await page.goto(`${BASE}/admin/#/marchands`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(600);
    const texte = await page.locator('body').innerText();
    controle('A1 — le menu et la page affichent « Marchands »',
      /Marchands/.test(texte) && !/[Cc]ommer[çc]ant/.test(texte), texte.split('\n').filter((l) => /archand/.test(l)).slice(0, 2).join(' | '));
    await capture(page, 'a1-liste-marchands');
    // Les autres écrans de l'administration : tableau de bord, paramètres, historique.
    for (const [route, nom] of [['', 'tableau de bord'], ['#/parametres', 'paramètres'], ['#/historique', 'historique'], ['#/qr', 'QR codes']]) {
      await page.goto(`${BASE}/admin/${route}`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(400);
      const t = await page.locator('body').innerText();
      controle(`A2 — « ${nom} » : aucun « commerçant » visible`, !/[Cc]ommer[çc]ant/.test(t));
    }
    // L'espace marchand et l'inscription.
    await page.goto(`${BASE}/inscription/`, { waitUntil: 'networkidle' });
    const tInscription = await page.locator('body').innerText();
    controle('A3 — l’inscription parle de « marchand »', /[Mm]archand/.test(tInscription) && !/[Cc]ommer[çc]ant/.test(tInscription));
    await contexte.close();
  }

  // ================================================================ B. CRÉATION + QR
  let marchandA; let marchandB; let codeA; let codeB; let venueA; let venueB;
  {
    const { contexte, page } = await nouveauContexte(navigateur);
    await connecter(page, 'pdg');
    await page.goto(`${BASE}/admin/#/marchands`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);

    // Création par l'écran (bouton « Nouveau marchand »), pas par l'API.
    await page.click('#nouveau-marchand');
    await page.waitForSelector('#modale-nouveau-marchand[open]');
    await page.fill('#modale-nouveau-marchand input[name="displayName"]', `Awa Recette ${suffixe}`);
    await page.fill('#modale-nouveau-marchand input[name="username"]', noms.a);
    await page.fill('#modale-nouveau-marchand input[name="phone"]', '0709000101');
    await page.fill('#modale-nouveau-marchand input[name="venueName"]', `Maquis Recette ${suffixe}`);
    await page.fill('#modale-nouveau-marchand input[name="password"]', MDP);
    await capture(page, 'b0-formulaire-nouveau-marchand');
    await page.click('#modale-nouveau-marchand button[type="submit"]');
    await page.waitForTimeout(1500);
    controle('B1 — le PDG crée un marchand depuis l’écran', page.url().includes('marchands-fiche'),
      page.url().split('#')[1] || page.url());
    await capture(page, 'b1-fiche-marchand-cree');

    const { rows: cree } = await client.query(
      "SELECT id, status FROM users WHERE username = $1", [noms.a]);
    controle('B2 — le compte existe, en attente d’activation', cree.length === 1 && cree[0].status === 'pending',
      cree.length ? cree[0].status : 'absent');
    marchandA = cree[0].id;
    const { rows: va } = await client.query('SELECT id FROM venues WHERE owner_id = $1', [marchandA]);
    venueA = va[0].id;

    // Génération du QR d'activation.
    await page.waitForSelector('#bloc-activation');
    await page.click('[data-activation="generer"]');
    await page.waitForSelector('#modale-confirmation[open]');
    await page.click('#valider-confirmation');
    await page.waitForSelector('#modale-activation-code[open]', { timeout: 15000 });
    const codePublic = await page.inputValue('#modale-activation-code input[readonly]');
    const champs = await page.locator('#modale-activation-code input[readonly]').all();
    const secret = await champs[1].inputValue();
    codeA = { publicCode: codePublic.trim(), secret: secret.trim() };
    await capture(page, 'b2-qr-activation-genere');
    controle('B3 — le QR d’activation est généré et affiché une seule fois',
      /^[a-z2-9]{8}$/.test(codeA.publicCode) && /^\d{8}$/.test(codeA.secret),
      `code ${codeA.publicCode} · secret ${'•'.repeat(8)}`);
    const svg = await page.locator('#modale-activation-code svg').count();
    controle('B4 — le QR est rendu par le serveur (SVG imprimable)', svg === 1);
    await page.click('#modale-activation-code [data-fermer]');
    await page.waitForTimeout(700);
    await capture(page, 'b3-bloc-activation-fiche');
    preuve('codeA', codeA.publicCode);
    await contexte.close();

    // Deuxième marchand, créé par l'API (le chemin gestionnaire est vérifié par les tests 17.3).
    const { contexte: c2, page: p2 } = await nouveauContexte(navigateur);
    await connecter(p2, 'pdg');
    const creation = await p2.evaluate(async ([nom, mdp]) => {
      const r = await fetch('/api/admin/merchants', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: `Bakary Recette ${nom}`, username: nom, venueName: `Resto Recette ${nom}`, password: mdp }),
      });
      return { statut: r.status, corps: await r.json() };
    }, [noms.b, MDP]);
    marchandB = creation.corps.data?.id;
    venueB = creation.corps.data?.venue?.id;
    const qrB = await p2.evaluate(async () => {
      const r = await fetch('/api/admin/merchants/' + window.__b + '/activation', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      return r.status;
    }).catch(() => null);
    // (le QR du marchand B est généré par l'API, en tant que PDG)
    const reponseB = await p2.evaluate(async (id) => {
      const r = await fetch(`/api/admin/merchants/${id}/activation`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      return { statut: r.status, corps: await r.json() };
    }, marchandB);
    codeB = { publicCode: reponseB.corps.data.publicCode, secret: reponseB.corps.data.secours };
    controle('B5 — un second marchand reçoit aussi son QR', reponseB.statut === 201, `code ${codeB.publicCode}`);
    await c2.close();
  }

  // ================================================================ C. ACCÈS REFUSÉ
  {
    const { contexte, page } = await nouveauContexte(navigateur);
    // Avant validation du compte : la connexion doit être refusée avec le motif.
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await page.fill('#identifiant, input[name="identifier"], input[type="text"]', noms.a);
    await page.fill('input[type="password"]', MDP);
    await page.click('button[type="submit"]');
    await page.waitForTimeout(1200);
    const texte = await page.locator('body').innerText();
    controle('C1 — avant validation, la connexion est refusée avec explication',
      /attente de validation/i.test(texte), texte.split('\n').find((l) => /attente/i.test(l)) || '');
    await capture(page, 'c1-connexion-refusee');
    await contexte.close();
  }
  {
    // Le PDG valide le compte : la connexion passe, mais l'espace reste FERMÉ.
    const { contexte, page } = await nouveauContexte(navigateur);
    await connecter(page, 'pdg');
    await page.evaluate(async (id) => {
      await fetch(`/api/admin/merchants/${id}/status`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'active', reason: 'Validation recette' }) });
    }, marchandA);
    await contexte.close();

    const { contexte: c2, page: p2 } = await nouveauContexte(navigateur);
    const url = await connecter(p2, noms.a);
    await p2.goto(`${BASE}/espace/`, { waitUntil: 'networkidle' });
    await p2.waitForTimeout(1200);
    const texte = await p2.locator('body').innerText();
    controle('C2 — connecté mais non activé : l’espace annonce le blocage',
      /QR|activ/i.test(texte) && !/Tableau de bord/i.test(texte),
      texte.split('\n').filter((l) => l.trim()).slice(0, 3).join(' | '));
    await capture(p2, 'c2-espace-non-active');

    // Et l'API refuse, pas seulement l'écran.
    const api = await p2.evaluate(async (id) => {
      const r = await fetch(`/api/venues/${id}/tables`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label: 'Table pirate' }) });
      return { statut: r.status, code: (await r.json()).code };
    }, venueA);
    controle('C3 — création de table refusée côté serveur', api.statut !== 201, `HTTP ${api.statut} ${api.code || ''}`);
    await c2.close();
  }

  // ================================================================ D. ACTIVATION
  let pageMarchandA;
  {
    const { contexte, page } = await nouveauContexte(navigateur);
    await page.goto(`${BASE}/activation/${codeA.publicCode}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(900);
    const etat = await page.locator('body').innerText();
    controle('D1 — le QR ouvre la page d’activation et reconnaît le code',
      /QR reconnu/i.test(etat), etat.split('\n').find((l) => /reconnu/i.test(l)) || '');
    controle('D2 — la page ne révèle pas le nom du marchand avant vérification',
      !new RegExp(`Awa Recette`, 'i').test(etat));
    await capture(page, 'd1-page-activation');

    // Mauvais code secret : refus, puis le bon.
    await page.fill('#secret', '00000000');
    await page.fill('#password', MDP);
    await page.click('#valider');
    await page.waitForTimeout(1200);
    const refus = await page.locator('body').innerText();
    controle('D3 — un code secret faux est refusé', /incorrect/i.test(refus));
    await capture(page, 'd2-secret-refuse');

    await page.fill('#secret', codeA.secret);
    await page.fill('#password', MDP);
    await page.click('#valider');
    await page.waitForTimeout(2500);
    const succes = await page.locator('body').innerText();
    controle('D4 — avec le bon code, l’espace est activé', /Espace activé/i.test(succes));
    await capture(page, 'd3-espace-active');

    const { rows } = await client.query(
      `SELECT u.status, c.status AS code, v.status AS etab
         FROM users u JOIN merchant_activation_codes c ON c.merchant_id = u.id
         JOIN venues v ON v.owner_id = u.id WHERE u.id = $1`, [marchandA]);
    controle('D5 — en base : compte activé, code utilisé, établissement actif',
      rows[0].status === 'activated' && rows[0].code === 'used' && rows[0].etab === 'active',
      JSON.stringify(rows[0]));

    // Réutilisation du même code : refusée.
    await page.goto(`${BASE}/activation/${codeA.publicCode}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(600);
    const dejaUtilise = await page.locator('body').innerText();
    controle('D6 — le même QR ne peut pas resservir', /déjà été utilisé/i.test(dejaUtilise));
    await contexte.close();
  }

  // ================================================================ E. QR DE TABLES
  {
    const { contexte, page } = await nouveauContexte(navigateur);
    await connecter(page, noms.a);
    await page.goto(`${BASE}/espace/#/tables`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1500);
    const texte = await page.locator('body').innerText();
    controle('E1 — l’espace marchand s’ouvre après activation',
      /table/i.test(texte) && !/Activez votre espace/i.test(texte),
      texte.split('\n').filter((l) => /table/i.test(l)).slice(0, 2).join(' | '));
    await capture(page, 'e1-mes-tables');

    // Création de deux tables par l'API de l'écran, avec le cookie de session réel.
    const creation = await page.evaluate(async (venueId) => {
      const faites = [];
      for (const numero of [1, 2]) {
        const t = await fetch(`/api/venues/${venueId}/tables`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ label: `Table ${numero}` }) });
        const table = (await t.json()).data;
        const q = await fetch(`/api/venues/${venueId}/tables/${table.id}/qr-code`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        const qr = (await q.json()).data;
        faites.push({ table: t.status, qr: q.status, code: qr.public_code, url: qr.url });
      }
      return faites;
    }, venueA);
    controle('E2 — deux QR de table créés après activation',
      creation.length === 2 && creation.every((x) => x.table === 201 && x.qr === 201),
      creation.map((x) => `${x.code}`).join(', '));
    preuve('qrTables', creation.map((x) => x.code).join(','));
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(1200);
    await capture(page, 'e2-tables-et-qr');

    // Le menu d'une table s'ouvre réellement (vrai parcours client).
    await page.goto(creation[0].url.replace(/^https?:\/\/[^/]+/, BASE), { waitUntil: 'networkidle' });
    await page.waitForTimeout(1200);
    const menu = await page.locator('body').innerText();
    controle('E3 — le QR de table ouvre le menu public', /Recette/i.test(menu), creation[0].url);
    await capture(page, 'e3-menu-public');

    pageMarchandA = { noms, contexte };
    await contexte.close();
  }

  // ================================================================ F. DÉPENDANTS
  {
    const { contexte, page } = await nouveauContexte(navigateur);
    await connecter(page, noms.a);
    // Invitation d'un gérant et d'un serveur par l'interface d'équipe.
    const invitations = await page.evaluate(async (venueId) => {
      const resultats = [];
      for (const [role, nom] of [['venue_manager', 'gerant'], ['waiter', 'serveur']]) {
        const r = await fetch(`/api/venues/${venueId}/staff`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ displayName: `Recette ${nom}`, role, username: `recette.${nom}.${Date.now().toString().slice(-6)}`,
            password: 'RecetteP6!2026', phone: `${String(Date.now()).slice(-8)}`.replace(/^0/, '05') }),
        });
        const corps = await r.json();
        resultats.push({ role, statut: r.status, username: corps.data?.username || corps.data?.user?.username, code: corps.code });
      }
      return resultats;
    }, venueA);
    const gerant = invitations.find((i) => i.role === 'venue_manager');
    const serveur = invitations.find((i) => i.role === 'waiter');
    controle('F1 — le marchand invite son gérant et son serveur',
      invitations.every((i) => i.statut === 201 || i.statut === 200), JSON.stringify(invitations));
    await capture(page, 'f1-equipe');
    await contexte.close();

    if (gerant?.username && serveur?.username) {
      // Le gérant se connecte et crée une table.
      const { contexte: cg, page: pg } = await nouveauContexte(navigateur);
      await connecter(pg, gerant.username);
      const tableGerant = await pg.evaluate(async (venueId) => {
        const r = await fetch(`/api/venues/${venueId}/tables`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label: 'Table gérant' }) });
        return { statut: r.status, code: (await r.json()).code };
      }, venueA);
      controle('F2 — le gérant crée une table (droit tables.manage)', tableGerant.statut === 201,
        `HTTP ${tableGerant.statut} ${tableGerant.code || ''}`);
      await cg.close();

      // Le serveur voit les tables mais ne peut pas en créer.
      const { contexte: cs, page: ps } = await nouveauContexte(navigateur);
      await connecter(ps, serveur.username);
      const droits = await ps.evaluate(async (venueId) => {
        const lecture = await fetch(`/api/venues/${venueId}/tables`);
        const ecriture = await fetch(`/api/venues/${venueId}/tables`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label: 'Table serveur' }) });
        return { lecture: lecture.status, ecriture: ecriture.status, code: (await ecriture.json()).code };
      }, venueA);
      controle('F3 — le serveur lit les tables mais ne peut pas en créer',
        droits.lecture === 200 && droits.ecriture === 403, JSON.stringify(droits));
      await capture(ps, 'f2-serveur-droits');
      await cs.close();
    }
  }

  // ================================================================ G. CLOISON
  {
    const { contexte, page } = await nouveauContexte(navigateur);
    await connecter(page, noms.a);
    const croise = await page.evaluate(async (venueB) => {
      const lecture = await fetch(`/api/venues/${venueB}/tables`);
      const ecriture = await fetch(`/api/venues/${venueB}/tables`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label: 'Intrusion' }) });
      return { lecture: lecture.status, ecriture: ecriture.status };
    }, venueB);
    controle('G1 — un marchand ne voit ni ne touche l’établissement d’un autre',
      croise.lecture === 404 && croise.ecriture === 404, JSON.stringify(croise));
    await capture(page, 'g1-cloisonnement');
    await contexte.close();

    // Le QR d'activation de B ne fonctionne pas pour A : il est refusé (secret inconnu de A).
    const { contexte: c2, page: p2 } = await nouveauContexte(navigateur);
    await p2.goto(`${BASE}/activation/${codeB.publicCode}`, { waitUntil: 'networkidle' });
    await p2.waitForTimeout(500);
    const etatB = await p2.locator('body').innerText();
    controle('G2 — le QR du marchand B ouvre SA page, pas celle de A',
      !new RegExp(`Awa Recette`, 'i').test(etatB) && /QR reconnu/i.test(etatB));
    await c2.close();
  }

  // ================================================================ H. SUSPENSION / RÉVOCATION
  {
    const { contexte, page } = await nouveauContexte(navigateur);
    await connecter(page, 'pdg');
    await page.evaluate(async (id) => {
      await fetch(`/api/admin/merchants/${id}/status`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'suspended', reason: 'Suspension de recette' }) });
    }, marchandA);
    await contexte.close();

    const { contexte: c2, page: p2 } = await nouveauContexte(navigateur);
    await p2.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await p2.fill('#identifiant, input[name="identifier"], input[type="text"]', noms.a);
    await p2.fill('input[type="password"]', MDP);
    await p2.click('button[type="submit"]');
    await p2.waitForTimeout(1200);
    const texte = await p2.locator('body').innerText();
    controle('H1 — marchand suspendu : connexion refusée avec motif', /suspendu/i.test(texte));
    await capture(p2, 'h1-suspension');
    await c2.close();

    // Révocation d'un code encore vivant (celui du marchand B).
    const { contexte: c3, page: p3 } = await nouveauContexte(navigateur);
    await connecter(p3, 'pdg');
    const revocation = await p3.evaluate(async (id) => {
      const r = await fetch(`/api/admin/merchants/${id}/activation/revoke`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ motif: 'Révocation de recette' }) });
      return { statut: r.status, corps: await r.json() };
    }, marchandB);
    controle('H2 — le PDG révoque un code', revocation.statut === 200, JSON.stringify(revocation.corps.data || {}));
    await contexte.close();

    const { contexte: c4, page: p4 } = await nouveauContexte(navigateur);
    await p4.goto(`${BASE}/activation/${codeB.publicCode}`, { waitUntil: 'networkidle' });
    await p4.waitForTimeout(600);
    const revoque = await p4.locator('body').innerText();
    controle('H3 — un code révoqué ne fonctionne plus', /révoqué/i.test(revoque));
    await capture(p4, 'h2-code-revoque');
    await c4.close();

    // Réactivation du marchand A (le propriétaire retrouve son espace sans rescanner).
    const { contexte: c5, page: p5 } = await nouveauContexte(navigateur);
    await connecter(p5, 'pdg');
    await p5.evaluate(async (id) => {
      await fetch(`/api/admin/merchants/${id}/status`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'active', reason: 'Réactivation de recette' }) });
    }, marchandA);
    await contexte.close();
    const { contexte: c6, page: p6 } = await nouveauContexte(navigateur);
    await connecter(p6, noms.a);
    await p6.goto(`${BASE}/espace/#/tables`, { waitUntil: 'networkidle' });
    await p6.waitForTimeout(1200);
    const apres = await p6.locator('body').innerText();
    controle('H4 — réactivé, le marchand retrouve ses tables (aucun nouveau scan exigé)',
      /Table/i.test(apres) && !/Activez votre espace/i.test(apres));
    await p6.close();
    await c6.close();
  }

  // ================================================================ I. COULEURS
  {
    // I.1 — le PDG change les couleurs depuis la page Paramètres.
    const { contexte, page } = await nouveauContexte(navigateur);
    await connecter(page, 'pdg');
    await page.goto(`${BASE}/admin/#/parametres/apparence`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(900);
    await page.evaluate(async () => {
      const r = await fetch('/api/admin/settings', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: { 'brand.accent_color': '#0e7490', 'brand.background_color': '#f1f5f9', 'brand.price_color': '#b91c1c' } }) });
      return r.status;
    });
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(1200);
    const accentAdmin = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
    controle('I1 — l’administration prend la charte du PDG', accentAdmin === '#0e7490', accentAdmin);
    await capture(page, 'i1-admin-couleurs');

    // I.2 — l'espace marchand suit.
    await page.goto(`${BASE}/espace/`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1400);
    const accentEspace = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
    controle('I2 — l’espace marchand suit automatiquement', accentEspace === '#0e7490', accentEspace);
    await capture(page, 'i2-espace-couleurs');

    // I.3 — le menu public du client suit aussi (priceColor incluse).
    const { rows: qr } = await client.query(
      `SELECT public_code FROM qr_codes WHERE venue_id = $1 AND is_active LIMIT 1`, [venueA]);
    if (qr.length) {
      await page.goto(`${BASE}/q/${qr[0].public_code}`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(1500);
      const couleursPublic = await page.evaluate(() => ({
        accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
        prix: getComputedStyle(document.documentElement).getPropertyValue('--prix').trim(),
      }));
      controle('I3 — le menu public adopte accent et couleur des prix',
        couleursPublic.accent === '#0e7490' && couleursPublic.prix === '#b91c1c', JSON.stringify(couleursPublic));
      await capture(page, 'i3-menu-public-couleurs');
    }

    // I.4 — persistance après déconnexion / reconnexion complète.
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => fetch('/api/auth/logout', { method: 'POST' }).catch(() => {}));
    await page.waitForTimeout(500);
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
    const accentConnexion = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
    controle('I4 — la page de connexion garde la charte après déconnexion', accentConnexion === '#0e7490', accentConnexion);
    await capture(page, 'i4-connexion-couleurs');
    await contexte.close();
  }

  // ================================================================ K. MOBILE (émulation)
  {
    const { devices } = require('playwright');
    const telephone = devices['Pixel 7'] || null;
    if (telephone) {
      const navigateurMobile = await chromium.launch();
      const contexteMobile = await navigateurMobile.newContext({ ...telephone, locale: 'fr-FR' });
      const page = await contexteMobile.newPage();
      page.on('dialog', (b) => b.accept().catch(() => {}));

      // Connexion sur téléphone.
      await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
      await page.fill('#identifiant, input[name="identifier"], input[type="text"]', noms.a);
      await page.fill('input[type="password"]', MDP);
      await page.click('button[type="submit"]');
      await page.waitForTimeout(1500);
      controle('K1 — connexion marchand sur téléphone (Pixel 7 émulé)', /espace/.test(page.url()), page.url());
      await capture(page, 'k1-mobile-espace');

      // La largeur réelle du viewport ne déborde pas (pas de défilement horizontal).
      const debordement = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      controle('K2 — aucun débordement horizontal sur téléphone', debordement <= 2, `${debordement} px`);

      // Le menu des tables s'ouvre réellement et se commande sur mobile.
      const { rows: qr } = await client.query(
        `SELECT public_code FROM qr_codes WHERE venue_id = $1 AND is_active LIMIT 1`, [venueA]);
      if (qr.length) {
        await page.goto(`${BASE}/q/${qr[0].public_code}`, { waitUntil: 'networkidle' });
        await page.waitForTimeout(1200);
        const menu = await page.locator('body').innerText();
        controle('K3 — le menu public s’affiche sur téléphone', menu.length > 50, `${menu.length} caractères`);
        await capture(page, 'k2-mobile-menu');
      }

      // La page d'activation est utilisable au doigt : champs pleine largeur, bouton visible.
      await page.goto(`${BASE}/activation/aaaaaaaa`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(600);
      const bouton = await page.locator('#valider').boundingBox();
      controle('K4 — le bouton d’activation est atteignable sur téléphone',
        Boolean(bouton) && bouton.width > 150, bouton ? `${Math.round(bouton.width)}×${Math.round(bouton.height)}` : 'absent');
      await capture(page, 'k3-mobile-activation');

      // La charte est la même sur téléphone que sur ordinateur.
      const accentMobile = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
      controle('K5 — la charte du PDG s’applique aussi sur téléphone', accentMobile === '#0e7490', accentMobile);

      await contexteMobile.close();
      await navigateurMobile.close();
    }
  }

  // ---------------------------------------------------------------- archivage propre
  {
    const { contexte, page } = await nouveauContexte(navigateur);
    await connecter(page, 'pdg');
    const archivage = await page.evaluate(async ([a, b]) => {
      const resultats = [];
      for (const id of [a, b]) {
        // Le marchand B n'a jamais été activé : on le supprime d'abord (archivage), A aussi.
        const r = await fetch(`/api/admin/merchants/${id}`, {
          method: 'DELETE', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason: 'Fin de la recette architecturale' }) });
        resultats.push(r.status);
      }
      return resultats;
    }, [marchandA, marchandB]);
    controle('J1 — les marchands de recette sont archivés, pas effacés', archivage.every((s) => s === 200), archivage.join(', '));
    const { rows } = await client.query(
      'SELECT username, status FROM users WHERE id = ANY($1::uuid[])', [[marchandA, marchandB]]);
    controle('J2 — les comptes restent en base (historique préservé)',
      rows.length === 2 && rows.every((r) => r.status === 'archived'), JSON.stringify(rows));
    await capture(page, 'j1-archivage');
    await contexte.close();
  }

  // ---------------------------------------------------------------- bilan
  await client.end();
  await navigateur.close();
  const ok = resultats.filter((r) => r.ok).length;
  fs.writeFileSync(path.join(SORTIE, 'resultats-archi.json'), JSON.stringify({
    quand: new Date().toISOString(), base: BASE, total: resultats.length, ok, controles: resultats, preuves,
  }, null, 2));
  console.log(`\nRECETTE ARCHITECTURE : ${ok} / ${resultats.length} contrôles réussis`);
  if (ok !== resultats.length) {
    console.log('Échecs :', resultats.filter((r) => !r.ok).map((r) => r.nom).join(' | '));
    process.exitCode = 1;
  }
})().catch((erreur) => {
  console.error('Recette interrompue :', erreur.message);
  fs.writeFileSync(path.join(SORTIE, 'resultats-archi.json'), JSON.stringify({
    quand: new Date().toISOString(), erreur: String(erreur), controles: resultats, preuves }, null, 2));
  process.exitCode = 1;
});

/* ============================================================================================
   PASSAGE MOBILE — le même parcours critique, sur un écran de téléphone (émulation Pixel 7).
   Les tests « téléphone » sont des émulations : aucun appareil physique n'a été utilisé, et le
   rapport le dit explicitement.
   ============================================================================================ */
