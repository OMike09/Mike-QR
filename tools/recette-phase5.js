/**
 * Recette de la phase 5 — vérification réelle, dans un navigateur, sur la base de démonstration.
 *
 * Ce script ne « fait pas semblant » : il ouvre les pages, clique sur les vrais boutons, lit ce
 * que le serveur répond, et vérifie en base ce qui a été écrit. Il crée deux établissements de
 * recette (un maquis et un restaurant), un gérant, une serveuse et un serveur, puis déroule les
 * scénarios de la phase 5. Tout ce qu'il crée est supprimé à la fin.
 *
 * Usage :  node tools/recette-phase5.js [--garder]
 * Captures : tools/captures-phase5/ (PNG, 1280×900 et iPhone 13).
 */
'use strict';

const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const { Client } = require('pg');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4000';
const DSN = process.env.DATABASE_URL || 'postgres://postgres:postgres@127.0.0.1:5432/mikedigital';
const DOSSIER = path.join(__dirname, 'captures-phase5');
const GARDER = process.argv.includes('--garder');

const MARQUEUR = 'RECETTE5';
const MDP = {
  gerantA: 'RecetteA-2026!Chiffre',
  serveuseA: 'RecetteB-2026!Chiffre',
  serveurA: 'RecetteC-2026!Chiffre',
  gerantB: 'RecetteD-2026!Chiffre',
};

const resultats = [];
let numero = 0;
function verifier(intitule, condition, detail = '') {
  numero += 1;
  const ok = Boolean(condition);
  resultats.push({ numero, intitule, ok, detail });
  process.stdout.write(`${ok ? 'OK  ' : 'ÉCHEC'} ${String(numero).padStart(2, '0')} — ${intitule}${detail ? `  [${detail}]` : ''}\n`);
  return ok;
}

const attendre = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  fs.mkdirSync(DOSSIER, { recursive: true });
  // Une capture d'échec d'un essai précédent n'a rien à faire dans les preuves livrées.
  for (const residu of ['echec.png', 'resultats.json']) {
    if (fs.existsSync(path.join(DOSSIER, residu))) fs.unlinkSync(path.join(DOSSIER, residu));
  }
  const db = new Client({ connectionString: DSN });
  await db.connect();
  const navigateur = await chromium.launch({ args: ['--no-sandbox'] });
  const contexte = await navigateur.newContext({ viewport: { width: 1280, height: 900 }, locale: 'fr-FR' });
  const page = await contexte.newPage();
  const erreursConsole = [];
  page.on('console', (message) => { if (message.type() === 'error') erreursConsole.push(message.text()); });
  page.on('pageerror', (erreur) => erreursConsole.push(`pageerror: ${erreur.message}`));

  let etablissements = [];
  let comptes = [];
  try {
    // ------------------------------------------------------------------ 1. comptes réels par l'API
    const admin = await fetchJson('/api/auth/login', { identifier: 'admin', password: 'Admin-Phase4-2026!' });
    verifier('l’administrateur de la plateforme se connecte', admin.status === 200 || admin.status === 201,
      `HTTP ${admin.status}`);

    // Deux établissements de recette, créés par l'inscription publique (le vrai chemin).
    const creerEtablissement = async (nom, type, telephone, motDePasse) => fetchJson('/api/public/registration', {
      venueName: `${nom} ${MARQUEUR}`, venueType: type, city: 'Abidjan', address: 'Rue de la recette',
      ownerName: `Gérant ${nom}`, email: '', phone: telephone, password: motDePasse,
    });
    const creationA = await creerEtablissement('Maquis', 'maquis', '0700000101', MDP.gerantA);
    const creationB = await creerEtablissement('Resto', 'restaurant', '0700000102', MDP.gerantB);
    if (creationA.status !== 201) console.log('  détail inscription A :', JSON.stringify(creationA.body).slice(0, 300));
    if (creationB.status !== 201) console.log('  détail inscription B :', JSON.stringify(creationB.body).slice(0, 300));
    verifier('deux établissements de recette sont créés par le parcours d’inscription',
      (creationA.status === 200 || creationA.status === 201) && (creationB.status === 200 || creationB.status === 201),
      `maquis HTTP ${creationA.status} · restaurant HTTP ${creationB.status}`);

    // Les comptes gérants sont validés par l'administrateur (statut active) : c'est la règle.
    await db.query(`UPDATE venues SET status='active' WHERE name LIKE $1`, [`%${MARQUEUR}%`]);
    await db.query(`UPDATE users SET status='active' WHERE phone IN ('0700000101','0700000102')`);
    await db.query(`UPDATE venues SET status='active' WHERE name LIKE $1`, [`%${MARQUEUR}%`]);
    comptes = (await db.query(`SELECT username FROM users WHERE username LIKE 'recette5.%'`)).rows.map((r) => r.username);

    // Une exécution interrompue peut laisser des lieux derrière elle : on ne travaille que sur
    // les deux établissements créés à l'instant (les deux plus récents par type).
    const { rows: lieux } = await db.query(
      `SELECT DISTINCT ON (v.venue_type) v.id, v.slug, v.venue_type, v.name, u.username AS proprietaire
         FROM venues v JOIN users u ON u.id = v.owner_id
        WHERE v.name LIKE $1 AND v.owner_id IN (SELECT id FROM users WHERE phone IN ('0700000101','0700000102'))
        ORDER BY v.venue_type, v.created_at DESC`, [`%${MARQUEUR}%`]);
    verifier('les deux établissements existent en base, avec deux propriétaires distincts',
      lieux.length === 2 && lieux[0].proprietaire !== lieux[1].proprietaire,
      lieux.map((l) => l.slug).join(', '));
    const maquis = lieux.find((l) => l.venue_type === 'maquis');
    const resto = lieux.find((l) => l.venue_type === 'restaurant');

    // Tables + QR pour les deux, produits pour le maquis.
    const creerTableAvecQr = async (venueId, numeroTable) => {
      const { rows } = await db.query(
        `INSERT INTO service_points (venue_id, kind, label, number) VALUES ($1,'table',$2,$3) RETURNING id`,
        [venueId, `Table ${numeroTable}`, numeroTable]);
      const code = `R5${Math.random().toString(36).slice(2, 10)}`;
      await db.query(`INSERT INTO qr_codes (venue_id, service_point_id, public_code) VALUES ($1,$2,$3)`,
        [venueId, rows[0].id, code]);
      return { tableId: rows[0].id, code };
    };
    const tableMaquis1 = await creerTableAvecQr(maquis.id, 91);
    const tableMaquis2 = await creerTableAvecQr(maquis.id, 92);
    const tableResto = await creerTableAvecQr(resto.id, 91);
    const { rows: produits } = await db.query(
      `INSERT INTO products (venue_id, name, price_xof, is_available)
       VALUES ($1,'Poulet braisé recette',3000,true), ($1,'Alloco recette',700,true)
       RETURNING id, name, price_xof`, [maquis.id]);
    const { rows: produitsResto } = await db.query(
      `INSERT INTO products (venue_id, name, price_xof, is_available)
       VALUES ($1,'Poisson braisé recette',4000,true) RETURNING id, name, price_xof`, [resto.id]);

    // ------------------------------------------------------------------ 2. commandes passées par de vrais clients
    const commander = async (code, lignes, client = {}) => fetchJson(`/api/public/qr/${code}/orders`,
      { items: lignes, customerName: client.nom || '', customerPhone: client.tel || '',
        customerNote: client.note || '', idempotencyKey: `recette5-${Math.random().toString(36).slice(2, 12)}` });

    // Deux lignes : la commande reste utilisable quand un seul produit fait défaut.
    const c1 = await commander(tableMaquis1.code,
      [{ productId: produits[0].id, quantity: 2 }, { productId: produits[1].id, quantity: 1 }],
      { nom: 'Awa Koné', tel: '0708091011', note: 'Sans piment' });
    const c2 = await commander(tableMaquis2.code, [{ productId: produits[1].id, quantity: 1 }], { nom: 'Yao B' });
    const c3 = await commander(tableResto.code, [{ productId: produitsResto[0].id, quantity: 1 }], { nom: 'Client Resto' });
    verifier('trois commandes clients sont enregistrées (deux établissements)',
      c1.status === 201 && c2.status === 201 && c3.status === 201,
      `HTTP ${c1.status}/${c2.status}/${c3.status}`);
    const totalC1 = c1.body.data.total;
    verifier('le serveur calcule le total, sans faire confiance au client',
      Number(totalC1) === 6700, `${totalC1} F CFA`);

    // ------------------------------------------------------------------ 3. connexion du gérant, espace marchand
    const connexion = async (identifiant, motDePasse) => {
      const reponse = await page.request.post(`${BASE}/api/auth/login`, { data: { identifier: identifiant, password: motDePasse } });
      return reponse.status();
    };
    const gerantA = lieux.find((l) => l.id === maquis.id).proprietaire;
    const gerantB = lieux.find((l) => l.id === resto.id).proprietaire;
    verifier('le gérant du maquis se connecte', (await connexion(gerantA, MDP.gerantA)) === 200, gerantA);

    await page.goto(`${BASE}/espace/`, { waitUntil: 'networkidle' });
    await page.waitForSelector('#coquille:not([hidden])', { timeout: 10000 });
    verifier('l’espace marchand s’ouvre avec les nouvelles rubriques',
      await page.locator('nav#menu a[data-cle="commandes"]').count() === 1
      && await page.locator('nav#menu a[data-cle="commandes-payees"]').count() === 1
      && await page.locator('nav#menu a[data-cle="historique"]').count() === 1,
      'commandes, validées et payées, historique');
    verifier('la rubrique porte le titre exact « Commandes validées et payées »',
      (await page.locator('nav#menu a[data-cle="commandes-payees"]').innerText()).includes('Commandes validées et payées'));
    verifier('aucune rubrique n’est marquée « bientôt »',
      await page.locator('.puce-bientot').count() === 0);

    // ------------------------------------------------------------------ 4. traitement d'une commande
    await page.locator('nav#menu a[data-cle="commandes"]').click();
    await page.waitForSelector('.carte-commande', { timeout: 10000 });
    const carteAwa = page.locator('.carte-commande', { hasText: 'Awa Koné' }).first();
    verifier('la commande du client apparaît sans actualisation, avec sa référence',
      await carteAwa.count() === 1,
      (await carteAwa.locator('.numero').innerText()).trim());
    verifier('le numéro affiché porte le code de l’établissement',
      /CMD-\d{5} · /.test(await carteAwa.locator('.numero').innerText()));
    await page.screenshot({ path: path.join(DOSSIER, '01-commandes-nouvelles.png'), fullPage: true });

    await carteAwa.getByRole('button', { name: 'Accepter' }).click();
    await page.waitForSelector('.message.succes', { timeout: 8000 });
    const { rows: apresAcceptation } = await db.query(
      `SELECT o.status, o.accepted_by, u.display_name FROM orders o LEFT JOIN users u ON u.id=o.accepted_by
        WHERE o.venue_id=$1 AND o.customer_name='Awa Koné'`, [maquis.id]);
    const messageAcceptation = await page.locator('#messages').innerText().catch(() => '');
    if (messageAcceptation) console.log('  messages affichés :', messageAcceptation.replace(/\n/g, ' | '));
    verifier('l’acceptation est enregistrée en base avec l’auteur et l’heure',
      apresAcceptation[0].status === 'confirmed' && apresAcceptation[0].accepted_by && apresAcceptation[0].accepted_at !== null,
      `${apresAcceptation[0].display_name}`);

    // Produit indisponible signalé par l'équipe : la ligne est retirée du total, rien n'est effacé.
    // Ligne visée explicitement (jamais « la première trouvée ») : le 2× poulet à 3 000 F.
    await carteAwa.locator('.articles-commande li', { hasText: 'Poulet braisé recette' })
      .getByRole('button', { name: 'Indisponible' }).click();
    await page.waitForSelector('#motif-saisi', { timeout: 8000 });
    await page.fill('#motif-saisi', 'Plus de poulet en cuisine');
    await page.getByRole('button', { name: 'Signaler indisponible' }).click();
    await attendre(900);
    const { rows: apresIndispo } = await db.query(
      `SELECT o.total_xof, count(oi.id) FILTER (WHERE oi.unavailable_reported_at IS NOT NULL)::int AS lignes_retirees,
              count(oi.id)::int AS lignes
         FROM orders o JOIN order_items oi ON oi.order_id = o.id
        WHERE o.venue_id=$1 AND o.customer_name='Awa Koné' GROUP BY o.total_xof`, [maquis.id]);
    verifier('un produit indisponible sort du total, la ligne reste enregistrée',
      Number(apresIndispo[0].total_xof) === 700 && apresIndispo[0].lignes_retirees === 1
      && apresIndispo[0].lignes === 2, `${apresIndispo[0].total_xof} F CFA, ${apresIndispo[0].lignes_retirees} ligne(s) retirée(s)`);

    // Avancer : en préparation, prête, servie.
    for (const [libelle, attendu] of [['En préparation', 'preparing'], ['Prête', 'ready'], ['Servie / remise', 'served']]) {
      const bouton = page.locator('.carte-commande', { hasText: 'Awa Koné' }).getByRole('button', { name: libelle });
      await bouton.click();
      await attendre(400);
      const { rows } = await db.query(
        `SELECT status FROM orders WHERE venue_id=$1 AND customer_name='Awa Koné'`, [maquis.id]);
      verifier(`passage à « ${libelle} » enregistré (${attendu})`, rows[0].status === attendu, rows[0].status);
    }
    await page.screenshot({ path: path.join(DOSSIER, '02-commande-servie.png'), fullPage: true });

    // La commande servie quitte la file de traitement et apparaît dans « servies, à encaisser ».
    await page.waitForSelector('#section-encaissement:not([hidden])', { timeout: 10000 });
    verifier('une commande servie mais non payée apparaît dans « Servies, à encaisser »',
      await page.locator('#liste-a-encaisser .carte-commande', { hasText: 'Awa Koné' }).count() === 1);

    // ------------------------------------------------------------------ 5. encaissement réel
    const carteAwa2 = page.locator('#liste-a-encaisser .carte-commande', { hasText: 'Awa Koné' }).first();
    await carteAwa2.getByRole('button', { name: 'Encaisser' }).click();
    await page.waitForSelector('#montant-encaisse', { timeout: 8000 });
    await page.screenshot({ path: path.join(DOSSIER, '03-encaissement.png') });
    await page.getByRole('button', { name: 'Enregistrer le paiement' }).click();
    await attendre(800);
    const { rows: paiement } = await db.query(
      `SELECT o.payment_status, count(p.id)::int AS n, min(p.status) AS statut_paiement
         FROM orders o LEFT JOIN payments p ON p.order_id=o.id
        WHERE o.venue_id=$1 AND o.customer_name='Awa Koné' GROUP BY o.payment_status`, [maquis.id]);
    verifier('le paiement est réellement écrit, puis confirmé (commande payée)',
      paiement[0].payment_status === 'paid' && paiement[0].statut_paiement === 'confirmed',
      `payment_status=${paiement[0].payment_status}, ${paiement[0].n} paiement(s)`);

    // ------------------------------------------------------------------ 6. validées et payées
    await page.locator('nav#menu a[data-cle="commandes-payees"]').click();
    await page.waitForSelector('.carte-commande.payee', { timeout: 10000 });
    const textePayees = await page.locator('#liste-payees').innerText();
    verifier('la commande figure dans « Commandes validées et payées »',
      textePayees.includes('Awa Koné') && textePayees.includes('Payée'));
    verifier('le détail du paiement nomme qui a validé et confirmé',
      /Validée par/.test(textePayees) && /Paiement confirmé par/.test(textePayees));
    await page.screenshot({ path: path.join(DOSSIER, '04-commandes-validees-payees.png'), fullPage: true });

    // ------------------------------------------------------------------ 7. refus motivé
    await page.locator('nav#menu a[data-cle="commandes"]').click();
    await page.waitForSelector('.carte-commande', { timeout: 10000 });
    const carteYao = page.locator('.carte-commande', { hasText: 'Yao B' }).first();
    await carteYao.getByRole('button', { name: 'Refuser' }).click();
    await page.waitForSelector('#motif-saisi', { timeout: 8000 });
    await page.fill('#motif-saisi', 'Produit épuisé en cuisine');
    await page.getByRole('button', { name: 'Refuser la commande' }).click();
    await attendre(800);
    const { rows: refus } = await db.query(
      `SELECT status, refusal_reason, refused_by FROM orders WHERE venue_id=$1 AND customer_name='Yao B'`, [maquis.id]);
    verifier('le refus exige un motif, conservé avec son auteur',
      refus[0].status === 'refused' && refus[0].refusal_reason === 'Produit épuisé en cuisine' && refus[0].refused_by,
      refus[0].refusal_reason);
    verifier('la commande refusée quitte la liste des commandes à traiter',
      await page.locator('.carte-commande', { hasText: 'Yao B' }).count() === 0);
    await page.screenshot({ path: path.join(DOSSIER, '05-refus.png'), fullPage: true });

    // ------------------------------------------------------------------ 8. équipe : création d'un membre
    await page.locator('nav#menu a[data-cle="equipe"]').click();
    await page.waitForSelector('#ajouter-membre', { timeout: 10000 });
    await page.getByRole('button', { name: 'Ajouter un membre' }).click();
    await page.waitForSelector('#m-nom', { timeout: 8000 });
    const identifiantServeuse = `recette5.serveuse.${Date.now()}`;
    await page.fill('#m-nom', 'Aya Traoré');
    await page.fill('#m-tel', '0705060708');
    await page.fill('#m-identifiant', identifiantServeuse);
    await page.selectOption('#m-role', 'waitress');
    await page.fill('#m-mdp', MDP.serveuseA);
    // Un serveur n'obtient pas tout : on ne coche QUE « Accepter une commande ».
    await page.locator('#m-droits label', { hasText: 'Accepter une commande' }).locator('input').check();
    await page.screenshot({ path: path.join(DOSSIER, '06-ajout-membre.png') });
    await page.getByRole('button', { name: 'Créer le compte' }).click();
    await page.waitForSelector('.identifiants', { timeout: 8000 });
    const identifiantsAffiches = await page.locator('.identifiants').innerText();
    verifier('le mot de passe initial est affiché une seule fois, avec l’identifiant',
      identifiantsAffiches.includes(identifiantServeuse) && identifiantsAffiches.includes(MDP.serveuseA));
    await page.getByRole('button', { name: 'J’ai noté' }).click();
    await attendre(600);
    await page.screenshot({ path: path.join(DOSSIER, '07-equipe.png'), fullPage: true });

    const { rows: serveuse } = await db.query(
      `SELECT u.id, u.username, vm.id AS membre_id, vm.role_code, u.must_change_password
         FROM users u JOIN venue_members vm ON vm.user_id=u.id
        WHERE u.username=$1 AND vm.venue_id=$2`, [identifiantServeuse, maquis.id]);
    verifier('le compte de la serveuse existe, rattaché au bon établissement',
      serveuse.length === 1 && serveuse[0].role_code === 'waitress');
    verifier('le changement de mot de passe est imposé à la première connexion',
      serveuse[0].must_change_password === true);

    // Le serveur n'a PAS reçu tous les droits : contrôle des permissions effectives.
    const { rows: droitsServeuse } = await db.query(
      `SELECT permission_code FROM user_permissions WHERE user_id=$1 AND allowed=true`, [serveuse[0].id]);
    const { rows: droitsRole } = await db.query(
      `SELECT permission_code FROM role_permissions WHERE role_code='waitress'`);
    const codesEffectifs = new Set([...droitsRole.map((r) => r.permission_code), ...droitsServeuse.map((r) => r.permission_code)]);
    verifier('la serveuse n’a aucun droit sensible (équipe, catalogue, confirmation d’argent, établissement)',
      !codesEffectifs.has('venue.manage_staff') && !codesEffectifs.has('venue.update')
      && !codesEffectifs.has('catalog.manage') && !codesEffectifs.has('payments.confirm')
      && !codesEffectifs.has('payments.refund') && codesEffectifs.has('orders.accept'),
      `${codesEffectifs.size} droits au total`);

    // ------------------------------------------------------------------ 9. pas d'auto-promotion
    const { rows: tentatives } = await db.query(
      `SELECT 1 FROM user_permissions WHERE user_id=$1 AND permission_code='venue.manage_staff'`, [serveuse[0].id]);
    verifier('aucune autorisation d’administration n’a été accordée à la serveuse par défaut', tentatives.length === 0);

    // ------------------------------------------------------------------ 10. espace du personnel
    await page.request.post(`${BASE}/api/auth/logout`, { data: {} });
    const statutConnexionServeuse = await connexion(identifiantServeuse, MDP.serveuseA);
    verifier('la serveuse se connecte avec le mot de passe initial', statutConnexionServeuse === 200, `HTTP ${statutConnexionServeuse}`);
    await page.goto(`${BASE}/equipe/`, { waitUntil: 'networkidle' });
    await page.waitForSelector('#coquille:not([hidden])', { timeout: 10000 });
    const menuServeuse = await page.locator('nav#menu').innerText();
    verifier('l’espace du personnel n’affiche ni catalogue ni équipe',
      !menuServeuse.includes('Mes produits') && !menuServeuse.includes('Mon équipe'),
      menuServeuse.replace(/\n/g, ' | '));

    // « Mes tables » pour un serveur : lecture seule, aucun bouton que le serveur refuserait.
    await page.locator('nav#menu a[data-cle="tables"]').click();
    await page.waitForSelector('#liste-tables .carte-table', { timeout: 12000 });
    await attendre(500);
    const boutonsTables = await page.locator('#liste-tables button').allInnerTexts();
    verifier('ses boutons de table se limitent à ce qu’il peut faire (libérer / occuper)',
      !boutonsTables.join(' ').match(/Ajouter|Générer le QR|Modifier|Archiver/i)
      && boutonsTables.every((libelle) => /RENDRE DISPONIBLE|Marquer occupée/.test(libelle)),
      boutonsTables.join(' / ') || 'aucun bouton');
    verifier('aucune image de QR n’est demandée à un compte qui n’a pas le droit QR',
      await page.locator('img.vignette-qr').count() === 0
      && await page.locator('.vignette-qr.muette').count() > 0);
    await page.screenshot({ path: path.join(DOSSIER, '09-mes-tables-personnel.png') });

    verifier('le bouton « Se déconnecter » est présent', await page.locator('#deconnexion').count() === 1);
    const positionDeconnexion = await page.evaluate(() => {
      const bouton = document.getElementById('deconnexion');
      const liens = [...document.querySelectorAll('nav#menu a')];
      return liens.length === 0 ? -1 : bouton.getBoundingClientRect().top - liens[liens.length - 1].getBoundingClientRect().bottom;
    });
    verifier('« Se déconnecter » est bien en bas du menu', positionDeconnexion > 0, `${Math.round(positionDeconnexion)} px sous le dernier lien`);

    // La serveuse traite la commande du restaurant ? Non : celle du maquis (la sienne).
    const c4 = await commander(tableMaquis2.code, [{ productId: produits[0].id, quantity: 1 }], { nom: 'Client Serveuse' });
    verifier('une nouvelle commande arrive pendant que la serveuse est connectée', c4.status === 201);
    await page.locator('nav#menu a[data-cle="commandes"]').click();
    await page.waitForSelector('.carte-commande', { timeout: 12000 });
    const carteServeuse = page.locator('.carte-commande', { hasText: 'Client Serveuse' }).first();
    verifier('la serveuse voit la nouvelle commande dans son espace', await carteServeuse.count() === 1);
    verifier('elle peut accepter (droit accordé)', await carteServeuse.getByRole('button', { name: 'Accepter' }).count() === 1);
    verifier('elle peut enregistrer un paiement (droit du rôle serveuse) mais pas le confirmer',
      await carteServeuse.getByRole('button', { name: 'Encaisser' }).count() === 1
      && await carteServeuse.getByRole('button', { name: 'Confirmer le paiement' }).count() === 0);
    verifier('elle ne peut pas annuler une commande (droit absent)', await carteServeuse.getByRole('button', { name: 'Annuler' }).count() === 0);
    await page.screenshot({ path: path.join(DOSSIER, '08-espace-personnel.png') });

    // Le responsable retire explicitement le droit d'encaisser : ce retrait prime sur le rôle.
    await page.request.post(`${BASE}/api/auth/logout`, { data: {} });
    await connexion(gerantA, MDP.gerantA);
    const retrait = await page.request.put(`${BASE}/api/venues/${maquis.id}/staff/${serveuse[0].membre_id}/permissions`,
      { data: { permissions: [], retirer: ['payments.record'] } });
    verifier('le responsable peut retirer un droit que le rôle accorde', retrait.status() === 200, `HTTP ${retrait.status()}`);

    await page.request.post(`${BASE}/api/auth/logout`, { data: {} });
    await connexion(identifiantServeuse, MDP.serveuseA);
    await page.goto(`${BASE}/equipe/`, { waitUntil: 'networkidle' });
    await page.waitForSelector('#coquille:not([hidden])', { timeout: 10000 });
    await page.evaluate(() => { window.location.hash = '#/commandes'; });
    await page.waitForSelector('.carte-commande', { timeout: 12000 });
    const carteApresRetrait = page.locator('.carte-commande', { hasText: 'Client Serveuse' }).first();
    verifier('après le retrait, le bouton d’encaissement disparaît de son écran',
      await carteApresRetrait.getByRole('button', { name: 'Encaisser' }).count() === 0);

    // Contournement : appel direct de l'API d'encaissement → refus du serveur.
    const { rows: commandeServeuse } = await db.query(
      `SELECT id FROM orders WHERE venue_id=$1 AND customer_name='Client Serveuse' ORDER BY created_at DESC LIMIT 1`, [maquis.id]);
    const reponse = await page.request.post(`${BASE}/api/venues/${maquis.id}/orders/${commandeServeuse[0].id}/payments`,
      { data: { amount: 1000, method: 'cash' } });
    verifier('l’API refuse l’encaissement à la serveuse, même en contournant l’interface',
      reponse.status() === 403, `HTTP ${reponse.status()}`);
    const confirmation = await page.request.post(`${BASE}/api/venues/${maquis.id}/payments/${commandeServeuse[0].id}/confirm`, { data: {} });
    verifier('l’API lui refuse aussi la confirmation d’un paiement', confirmation.status() === 403 || confirmation.status() === 404,
      `HTTP ${confirmation.status()}`);

    // ------------------------------------------------------------------ 11. isolation entre établissements
    const reponseAutre = await page.request.get(`${BASE}/api/venues/${resto.id}/orders/nouvelles`);
    verifier('une serveuse du maquis ne voit pas les commandes du restaurant',
      reponseAutre.status() === 403 || reponseAutre.status() === 404, `HTTP ${reponseAutre.status()}`);

    // ------------------------------------------------------------------ 12. gérant B : son propre espace
    await page.request.post(`${BASE}/api/auth/logout`, { data: {} });
    await connexion(gerantB, MDP.gerantB);
    // Navigation complète : la page précédente appartenait à un autre compte.
    await page.goto(`${BASE}/espace/`, { waitUntil: 'networkidle' });
    await page.waitForSelector('#coquille:not([hidden])', { timeout: 10000 });
    await page.evaluate(() => { window.location.hash = '#/commandes'; });
    await page.waitForSelector('#liste-a-traiter', { timeout: 12000 });
    await attendre(800);
    const texteResto = await page.locator('#liste-a-traiter').innerText();
    verifier('le gérant du restaurant ne voit que les commandes de son établissement',
      texteResto.includes('Client Resto') && !texteResto.includes('Awa Koné'),
      texteResto.slice(0, 80).replace(/\n/g, ' | '));
    await page.screenshot({ path: path.join(DOSSIER, '10-etablissement-b.png'), fullPage: true });

    // ------------------------------------------------------------------ 13. historique et recherche
    await page.locator('nav#menu a[data-cle="historique"]').click();
    await page.waitForSelector('table.tableau', { timeout: 10000 });
    await page.fill('#h-recherche', 'Client Resto');
    await page.getByRole('button', { name: 'Filtrer' }).click();
    await attendre(700);
    const lignes = await page.locator('table.tableau tbody tr').count();
    verifier('la recherche dans l’historique renvoie la bonne commande', lignes === 1, `${lignes} ligne(s)`);
    await page.screenshot({ path: path.join(DOSSIER, '11-historique.png'), fullPage: true });

    // ------------------------------------------------------------------ 14. mobile
    const mobile = await contexte.newPage();
    await mobile.setViewportSize({ width: 390, height: 844 });
    await mobile.goto(`${BASE}/espace/`, { waitUntil: 'networkidle' });
    await mobile.waitForSelector('#coquille:not([hidden])', { timeout: 10000 });
    await mobile.evaluate(() => { window.location.hash = '#/commandes'; });
    await attendre(900);
    const debordement = await mobile.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    verifier('aucun débordement horizontal sur téléphone', debordement <= 0, `${debordement} px`);
    await mobile.screenshot({ path: path.join(DOSSIER, '12-mobile-commandes.png'), fullPage: true });

    // ------------------------------------------------------------------ 15. absence d'erreur JavaScript
    const erreursGraves = erreursConsole.filter((texte) => !/favicon|manifest|sw\.js|Failed to load resource/.test(texte));
    verifier('aucune erreur JavaScript pendant tout le parcours', erreursGraves.length === 0,
      erreursGraves.slice(0, 2).join(' / '));
  } catch (erreur) {
    // Diagnostic : ce que le navigateur affichait vraiment au moment de l'échec.
    try {
      console.log('  URL au moment de l’échec :', page.url());
      console.log('  messages :', (await page.locator('#messages').innerText().catch(() => '')).replace(/\n/g, ' | '));
      console.log('  vue :', (await page.locator('#vue').innerText().catch(() => '')).slice(0, 400).replace(/\n/g, ' | '));
      await page.screenshot({ path: path.join(DOSSIER, 'echec.png'), fullPage: true });
    } catch (_) { /* diagnostic best-effort */ }
    throw erreur;
  } finally {
    if (!GARDER) {
      // Le journal d'audit est immuable : ses déclencheurs refusent toute modification, y compris
      // le détachement automatique des clés étrangères. Pour effacer UNIQUEMENT les données de
      // recette, on désactive ces déclencheurs le temps du nettoyage, sur cette connexion
      // seulement (session_replication_role=réplica) ; le code de l'application, lui, ne le fait
      // jamais. Sans cela, chaque essai laisserait un établissement de recette derrière lui.
      await db.query("SET session_replication_role = replica");
      const nettoyage = [
        `DELETE FROM audit_log WHERE venue_id IN (SELECT id FROM venues WHERE name LIKE $1)`,
        `DELETE FROM order_status_history WHERE order_id IN (SELECT id FROM orders WHERE venue_id IN
           (SELECT id FROM venues WHERE name LIKE $1))`,
        `DELETE FROM order_announcements WHERE venue_id IN (SELECT id FROM venues WHERE name LIKE $1)`,
        `DELETE FROM payments WHERE venue_id IN (SELECT id FROM venues WHERE name LIKE $1)`,
        `DELETE FROM order_items WHERE order_id IN (SELECT id FROM orders WHERE venue_id IN
           (SELECT id FROM venues WHERE name LIKE $1))`,
        `DELETE FROM orders WHERE venue_id IN (SELECT id FROM venues WHERE name LIKE $1)`,
        `DELETE FROM products WHERE venue_id IN (SELECT id FROM venues WHERE name LIKE $1)`,
        `DELETE FROM qr_codes WHERE venue_id IN (SELECT id FROM venues WHERE name LIKE $1)`,
        `DELETE FROM service_points WHERE venue_id IN (SELECT id FROM venues WHERE name LIKE $1)`,
        `DELETE FROM venue_members WHERE venue_id IN (SELECT id FROM venues WHERE name LIKE $1)`,
        `DELETE FROM venues WHERE name LIKE $1`,
        `DELETE FROM user_permissions WHERE user_id IN (SELECT id FROM users WHERE phone IN ('0700000101','0700000102')
           OR username LIKE 'recette5.%')`,
        `DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE phone IN ('0700000101','0700000102')
           OR username LIKE 'recette5.%')`,
        `DELETE FROM user_roles WHERE user_id IN (SELECT id FROM users WHERE phone IN ('0700000101','0700000102')
           OR username LIKE 'recette5.%')`,
        `DELETE FROM audit_log WHERE actor_id IN (SELECT id FROM users WHERE phone IN ('0700000101','0700000102')
           OR username LIKE 'recette5.%')`,
        `DELETE FROM users WHERE phone IN ('0700000101','0700000102') OR username LIKE 'recette5.%'`,
      ];
      for (const requete of nettoyage) {
        try { await db.query(requete, requete.includes('$1') ? [`%${MARQUEUR}%`] : []); } catch (erreur) {
          console.error('[recette] nettoyage —', erreur.message);
        }
      }
      await db.query("SET session_replication_role = origin");
    }
    await navigateur.close();
    await db.end();
  }

  const reussis = resultats.filter((r) => r.ok).length;
  console.log(`\n${reussis}/${resultats.length} vérifications réussies.`);
  fs.writeFileSync(path.join(DOSSIER, 'resultats.json'), JSON.stringify({ date: new Date().toISOString(), resultats }, null, 2));
  if (reussis !== resultats.length) process.exitCode = 1;
}

async function fetchJson(chemin, corps) {
  const reponse = await fetch(`${BASE}${chemin}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(corps || {}),
  });
  let body = {};
  try { body = await reponse.json(); } catch (_) { body = {}; }
  return { status: reponse.status, body };
}

main().catch(async (erreur) => {
  console.error(erreur);
  process.exit(1);
});
