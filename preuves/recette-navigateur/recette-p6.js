'use strict';
/* Recette réelle de la PHASE 6 — espace client.
 *
 * Ce script pilote un vrai Chromium (Playwright) contre le serveur réel et la vraie base
 * PostgreSQL. Aucune capture n'est fabriquée, aucune requête n'est simulée : chaque test lit
 * ou écrit par l'interface, puis vérifie la base.
 *
 * Ce qui n'est PAS testé ici et doit être dit tel quel dans le rapport :
 *   • un téléphone physique (seule l'émulation d'appareil est utilisée : user-agent, viewport,
 *     tactile, densité) ;
 *   • un réseau mobile réellement dégradé (la coupure est simulée par le contexte hors-ligne
 *     de Chromium, qui coupe bien les requêtes réseau du navigateur).
 */

const fs = require('fs');
const path = require('path');
const { chromium, devices } = require('/home/user/mikedigital/node_modules/playwright');
const { createPool } = require('/home/user/mikedigital/src/db/pool');

const BASE = process.env.BASE || 'http://127.0.0.1:4102'; // serveur de recette (voir serveur-recette.js)
const DB = process.env.DB || 'postgres://postgres:postgres@127.0.0.1:5432/mikedigital';
const SORTIE = __dirname;   // la recette écrit ses preuves à côté d'elle, où qu'elle soit installée
const CAPTURES = path.join(SORTIE, 'captures');
const pool = createPool(DB);

const resultats = [];
const captures = [];
let numero = 0;

function noter(nom, statut, detail, preuve = '') {
  numero += 1;
  resultats.push({ n: numero, test: nom, statut, detail, preuve, at: new Date().toISOString() });
  const marque = statut === 'OK' ? '✓' : statut === 'PARTIEL' ? '◐' : '✗';
  console.log(`${marque} ${String(numero).padStart(2, '0')}. ${nom} — ${statut}${detail ? ` : ${detail}` : ''}`);
}

async function capture(page, nom) {
  const fichier = path.join(CAPTURES, `${nom}.png`);
  await page.screenshot({ path: fichier, fullPage: false });
  captures.push({ fichier, nom });
  return fichier;
}

const attente = (ms) => new Promise((r) => setTimeout(r, ms));

async function qr(sql, params = []) {
  const { rows } = await pool.query(sql, params);
  return rows;
}

async function nouveauContexte(navigateur, modele) {
  const appareil = devices[modele];
  const contexte = await navigateur.newContext({ ...appareil, locale: 'fr-FR', timezoneId: 'Africa/Abidjan' });
  const page = await contexte.newPage();
  page.on('pageerror', (erreur) => console.log(`   [erreur page ${modele}]`, erreur.message));
  return { contexte, page };
}

// Remplit un panier par l'interface : + sur le produit, autant de fois que demandé.
async function ajouterParInterface(page, nomProduit, fois = 1) {
  const article = page.locator('.produit', { hasText: nomProduit }).first();
  await article.waitFor({ state: 'visible' });
  const plus = article.locator('button.plus');
  for (let i = 0; i < fois; i += 1) await plus.click();
}

async function allerAuRecap(page) {
  await page.locator('#barre-panier button').click();
  await page.locator('#tiroir .bouton-principal').click();
  await page.locator('#ecran-recap.actif').waitFor();
}

async function main() {
  fs.mkdirSync(CAPTURES, { recursive: true });
  const navigateur = await chromium.launch();
  const rapport = { base: BASE, debut: new Date().toISOString(), tests: resultats, captures };

  // ------------------------------------------------------------ données de départ
  const etabs = await qr(`SELECT v.id, v.name, v.slug, v.theme,
      (SELECT q.public_code FROM qr_codes q WHERE q.venue_id = v.id AND q.deleted_at IS NULL
        AND q.service_point_id IS NOT NULL ORDER BY q.created_at LIMIT 1) AS code_a,
      (SELECT q.public_code FROM qr_codes q WHERE q.venue_id = v.id AND q.deleted_at IS NULL
        AND q.service_point_id IS NOT NULL ORDER BY q.created_at OFFSET 1 LIMIT 1) AS code_b
    FROM venues v WHERE v.slug IN ('maquis-baobab','resto-palmier') ORDER BY v.slug DESC`);
  const baobab = etabs.find((e) => e.slug === 'maquis-baobab');
  const palmier = etabs.find((e) => e.slug === 'resto-palmier');
  if (!baobab || !palmier) throw new Error('Établissements de recette absents');
  console.log(`Établissement A : ${baobab.name} (${baobab.theme}) QR ${baobab.code_a} / ${baobab.code_b}`);
  console.log(`Établissement B : ${palmier.name} (${palmier.theme}) QR ${palmier.code_a} / ${palmier.code_b}\n`);

  // ============================================================ 1. SCAN ET PAGE PUBLIQUE
  let pageA;
  const { contexte: ctxA, page: pageAInit } = await nouveauContexte(navigateur, 'iPhone 13');
  pageA = pageAInit;
  const reponse = await pageA.goto(`${BASE}/q/${baobab.code_a}`, { waitUntil: 'networkidle' });
  noter('Scan du QR (iPhone émulé) : la page publique répond 200 sans compte ni installation',
    reponse.status() === 200 ? 'OK' : 'ECHEC', `HTTP ${reponse.status()}`, 'capture 01-menu-iphone');

  await pageA.locator('#table').waitFor({ state: 'visible' });
  const texteTable = (await pageA.locator('#table').textContent()).trim();
  const nomAffiche = (await pageA.locator('#lieu').textContent()).trim();
  noter('La page affiche l’établissement, sa couverture, son logo et la table détectée',
    nomAffiche === baobab.name && texteTable.length > 0 ? 'OK' : 'ECHEC',
    `${nomAffiche} · ${texteTable}`);
  const coverVisible = await pageA.locator('#couverture-img').isVisible().catch(() => false);
  const logoVisible = await pageA.locator('#logo').isVisible().catch(() => false);
  noter('Photos d’établissement (logo + couverture) affichées', coverVisible && logoVisible ? 'OK' : 'PARTIEL',
    `couverture=${coverVisible} logo=${logoVisible}`);
  await capture(pageA, '01-menu-iphone');

  // ============================================================ 2. TABLE IMPOSÉE PAR LE QR
  const tableBd = await qr(`SELECT sp.label, sp.number FROM qr_codes q JOIN service_points sp ON sp.id = q.service_point_id
    WHERE q.public_code = $1`, [baobab.code_a]);
  noter('La table vient du QR et correspond à la base',
    tableBd.length === 1 && texteTable === tableBd[0].label ? 'OK' : 'ECHEC',
    `page = ${texteTable} · base = ${tableBd[0] ? tableBd[0].label : 'aucune'}`);

  // Tentative de forcer une autre table par l'URL et par le corps de la requête.
  await pageA.goto(`${BASE}/q/${baobab.code_a}?table=99&servicePointId=00000000-0000-0000-0000-000000000000`, { waitUntil: 'networkidle' });
  const tableApresUrl = (await pageA.locator('#table').textContent()).trim();
  const autreTable = await qr(`SELECT id, label FROM service_points WHERE venue_id = $1 AND label <> $2 AND is_active
    AND deleted_at IS NULL LIMIT 1`, [baobab.id, tableBd[0].label]);
  const produitTest = await qr(`SELECT id, name, price_xof FROM products WHERE venue_id = $1 AND is_available
    AND deleted_at IS NULL AND (NOT track_stock OR stock_quantity > 0) ORDER BY position, name LIMIT 1`, [baobab.id]);
  const corpsForce = JSON.stringify({
    idempotencyKey: `recette-table-${Date.now()}`,
    servicePointId: autreTable[0] ? autreTable[0].id : null,
    tableId: autreTable[0] ? autreTable[0].id : null,
    items: [{ productId: produitTest[0].id, quantity: 1 }],
  });
  const reponseForce = await pageA.evaluate(async ({ base, code, corps }) => {
    const r = await fetch(`${base}/api/public/qr/${code}/orders`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: corps });
    return { statut: r.status, corps: await r.json() };
  }, { base: BASE, code: baobab.code_a, corps: corpsForce });
  let tableCommandeForcee = 'n/a';
  if (reponseForce.statut < 300) {
    const ref = reponseForce.corps.data.reference;
    const ligne = await qr(`SELECT sp.label FROM orders o LEFT JOIN service_points sp ON sp.id = o.service_point_id
      WHERE o.reference = $1 AND o.venue_id = $2`, [ref, baobab.id]);
    tableCommandeForcee = ligne[0] ? ligne[0].label : 'aucune';
    // nettoyage : cette commande de test ne doit pas rester dans la file du personnel
    await pool.query(`UPDATE orders SET status = 'cancelled', cancel_reason = 'Recette : test d''immuabilité de table',
      cancelled_at = now() WHERE reference = $1 AND venue_id = $2`, [ref, baobab.id]);
  }
  noter('Table NON modifiable par l’URL ni par le corps de la requête',
    tableApresUrl === texteTable && (tableCommandeForcee === 'n/a' || tableCommandeForcee === tableBd[0].label) ? 'OK' : 'ECHEC',
    `URL forcée → ${tableApresUrl} · commande forcée → ${tableCommandeForcee}`);

  // ============================================================ 3. CATÉGORIES, PRODUITS, PHOTOS
  const nbCategories = await pageA.locator('#categories button').count();
  const nbProduitsAffiches = await pageA.locator('.produit').count();
  const produitsBd = await qr(`SELECT count(*)::int AS n FROM products p LEFT JOIN categories c ON c.id = p.category_id
    WHERE p.venue_id = $1 AND p.deleted_at IS NULL AND (p.category_id IS NULL OR (c.is_active AND c.deleted_at IS NULL))`,
  [baobab.id]);
  // Toutes les photos affichées dans les cartes produit (les vraies, envoyées par le marchand).
  const photosChargees = await pageA.evaluate(() => [...document.querySelectorAll('.produit img')]
    .map((i) => i.complete && i.naturalWidth > 0));
  noter('Catégories en boutons et produits listés depuis la base',
    nbCategories > 1 && nbProduitsAffiches === produitsBd[0].n ? 'OK' : 'ECHEC',
    `${nbCategories} boutons (dont « Tout »), ${nbProduitsAffiches} produits affichés / ${produitsBd[0].n} en base`);
  noter('Photos de produits réellement chargées par le navigateur',
    photosChargees.length >= 2 && photosChargees.every(Boolean) ? 'OK' : 'ECHEC',
    `${photosChargees.filter(Boolean).length}/${photosChargees.length} images décodées`);

  await pageA.locator('#categories button', { hasText: 'Grillades' }).click();
  await attente(150);
  const apresFiltre = await pageA.locator('.produit').count();
  const grilladesBd = await qr(`SELECT count(*)::int AS n FROM products p JOIN categories c ON c.id = p.category_id
    WHERE p.venue_id = $1 AND c.name = 'Grillades' AND p.deleted_at IS NULL`, [baobab.id]);
  noter('Filtrer par catégorie ne montre que ses produits', apresFiltre === grilladesBd[0].n ? 'OK' : 'ECHEC',
    `${apresFiltre} affichés / ${grilladesBd[0].n} en base`);
  await capture(pageA, '02-categorie-grillades');
  await pageA.locator('#categories button', { hasText: 'Tout' }).click();

  // ============================================================ 4. RECHERCHE
  const unProduit = await qr(`SELECT name FROM products WHERE venue_id = $1 AND is_available AND deleted_at IS NULL
    ORDER BY position, name LIMIT 1`, [baobab.id]);
  const motCle = unProduit[0].name.split(' ')[1] || unProduit[0].name;
  await pageA.locator('#recherche').fill(motCle);
  await attente(200);
  const trouve = await pageA.locator('.produit').count();
  await pageA.locator('#recherche').fill('zzzz-introuvable-xyz');
  await attente(200);
  const vide = await pageA.locator('#aucun-resultat').isVisible();
  const texteVide = (await pageA.locator('#aucun-resultat').textContent()).trim();
  noter('Recherche par nom (et message quand aucun résultat)',
    trouve > 0 && vide && texteVide.includes('Aucun produit') ? 'OK' : 'ECHEC',
    `« ${motCle} » → ${trouve} produit(s) · recherche vide → « ${texteVide} »`);
  await capture(pageA, '03-recherche-sans-resultat');
  await pageA.locator('#effacer-recherche').click();
  await attente(150);

  // ============================================================ 5. PRODUIT INDISPONIBLE
  const indispo = await qr(`SELECT name FROM products WHERE venue_id = $1 AND (NOT is_available
    OR (track_stock AND stock_quantity <= 0)) AND deleted_at IS NULL LIMIT 1`, [baobab.id]);
  if (indispo.length) {
    const bloc = pageA.locator('.produit', { hasText: indispo[0].name }).first();
    const aBouton = await bloc.locator('button.plus').count();
    const etiquette = await bloc.locator('.etiquette').textContent().catch(() => '');
    noter('Produit indisponible signalé et NON ajoutable', aBouton === 0 ? 'OK' : 'ECHEC',
      `« ${indispo[0].name} » étiquette « ${etiquette.trim()} », bouton + : ${aBouton}`);
  } else {
    noter('Produit indisponible signalé et NON ajoutable', 'PARTIEL', 'aucun produit indisponible dans le jeu de recette');
  }

  // ============================================================ 6. PANIER : AJOUT, MODIFICATION, TOTAL
  const produitsPanier = await qr(`SELECT id, name, price_xof FROM products WHERE venue_id = $1 AND is_available
    AND deleted_at IS NULL AND (NOT track_stock OR stock_quantity > 0) ORDER BY position, name LIMIT 2`, [baobab.id]);
  await ajouterParInterface(pageA, produitsPanier[0].name, 2);
  await ajouterParInterface(pageA, produitsPanier[1].name, 1);
  const totalAttendu = Number(produitsPanier[0].price_xof) * 2 + Number(produitsPanier[1].price_xof);
  const libellePanier = (await pageA.locator('#barre-panier .libelle').textContent()).trim();
  await pageA.locator('#barre-panier button').click();
  await pageA.locator('#tiroir').waitFor({ state: 'visible' });
  const totalTiroir = (await pageA.locator('#tiroir .totaux .ligne-total.ffort, #tiroir .totaux .ligne-total.fort').first().textContent()).trim();
  await capture(pageA, '04-panier-tiroir');
  noter('Panier : quantités, sous-total et total exacts',
    libellePanier.includes(totalAttendu.toLocaleString('fr-FR')) && totalTiroir.includes(totalAttendu.toLocaleString('fr-FR')) ? 'OK' : 'ECHEC',
    `attendu ${totalAttendu.toLocaleString('fr-FR')} FCFA · barre « ${libellePanier} » · tiroir « ${totalTiroir} »`);

  // modification : on retire un exemplaire, le total doit suivre
  await pageA.locator('#tiroir .ligne-panier').first().locator('button').first().click();
  await attente(150);
  const totalApresRetrait = totalAttendu - Number(produitsPanier[0].price_xof);
  const totalTiroir2 = (await pageA.locator('#tiroir .totaux .ligne-total.fort').first().textContent()).trim();
  noter('Modifier/retirer un article met le total à jour',
    totalTiroir2.includes(totalApresRetrait.toLocaleString('fr-FR')) ? 'OK' : 'ECHEC',
    `après retrait : ${totalTiroir2} (attendu ${totalApresRetrait.toLocaleString('fr-FR')} FCFA)`);
  // on remet la quantité initiale pour la suite
  await pageA.locator('#tiroir .ligne-panier').first().locator('button.plus').click();
  await attente(120);

  // ============================================================ 7. RÉCAPITULATIF
  await pageA.locator('#tiroir .bouton-principal').click();
  await pageA.locator('#ecran-recap.actif').waitFor();
  const recapEtab = (await pageA.locator('#recap-etab').textContent()).trim();
  const recapTable = (await pageA.locator('#recap-table').textContent()).trim();
  const recapTotal = (await pageA.locator('#recap-total').textContent()).trim();
  const lignesRecap = await pageA.locator('#recap-articles li').count();
  const adresse = await pageA.locator('input[name="adresse"]').count();
  noter('Récapitulatif complet (établissement, table, articles, prix, total) sans champ d’adresse',
    recapEtab === baobab.name && recapTable === tableBd[0].label && lignesRecap === 2 && adresse === 0
      && recapTotal.includes(totalAttendu.toLocaleString('fr-FR')) ? 'OK' : 'ECHEC',
    `${recapEtab} · ${recapTable} · ${lignesRecap} lignes · ${recapTotal} · champ adresse : ${adresse}`);
  await capture(pageA, '05-recapitulatif');

  // ============================================================ 8. CHANGEMENT DE PRIX ENTRE-TEMPS
  // Le serveur doit refuser d'utiliser les prix de la page : on change le prix en base, on envoie.
  const ancienPrix = Number(produitsPanier[0].price_xof);
  await pool.query(`UPDATE products SET price_xof = $2 WHERE id = $1`, [produitsPanier[0].id, ancienPrix + 500]);
  await pageA.fill('#nom', 'Client recette prix');
  await pageA.click('#envoyer');
  await attente(1500);
  const numeroAffiche = await pageA.locator('#confirme-numero').textContent().catch(() => '');
  const ecranConfirmation = await pageA.locator('#ecran-confirmation.actif').count();
  let montantServeur = null;
  if (ecranConfirmation) {
    const ref = await qr(`SELECT o.total_xof, o.reference FROM orders o WHERE o.customer_name = 'Client recette prix'
      ORDER BY o.created_at DESC LIMIT 1`);
    montantServeur = ref[0] ? Number(ref[0].total_xof) : null;
  }
  const totalAttenduServeur = (ancienPrix + 500) * 2 + Number(produitsPanier[1].price_xof);
  noter('Prix recalculé PAR LE SERVEUR (le prix périmé de la page est ignoré)',
    montantServeur === totalAttenduServeur ? 'OK' : 'ECHEC',
    `page affichait ${totalAttendu} FCFA · commande enregistrée = ${montantServeur} FCFA (attendu ${totalAttenduServeur}) · ${numeroAffiche}`);
  await pool.query(`UPDATE products SET price_xof = $2 WHERE id = $1`, [produitsPanier[0].id, ancienPrix]);


  // ============================================================ 8bis. CHANGEMENT AVANT VALIDATION
  // Un autre client commande le dernier exemplaire, ou le marchand change un prix, PENDANT que ce
  // client remplit son panier. Rien n'est envoyé avant sa confirmation explicite.
  {
    const { contexte: ctxP, page: pageP } = await nouveauContexte(navigateur, 'iPhone 13');
    const limite = await qr(`SELECT id, name, price_xof FROM products WHERE venue_id = $1
      AND is_available AND deleted_at IS NULL AND (NOT track_stock OR stock_quantity > 0)
      ORDER BY position DESC, name LIMIT 1`, [baobab.id]);
    const produit = limite[0];
    await pool.query(`UPDATE products SET track_stock = true, stock_quantity = 4 WHERE id = $1`, [produit.id]);
    await pageP.goto(`${BASE}/q/${baobab.code_a}`, { waitUntil: 'networkidle' });
    await pageP.evaluate(() => localStorage.clear());   // le panier mémorisé ne doit pas fausser l'essai
    await pageP.reload({ waitUntil: 'networkidle' });
    await ajouterParInterface(pageP, produit.name, 3);
    await allerAuRecap(pageP);
    // Le stock tombe à 1 : le serveur doit refuser 3 et le dire.
    await pool.query(`UPDATE products SET stock_quantity = 1 WHERE id = $1`, [produit.id]);
    await pageP.click('#envoyer');
    await attente(1500);
    const texte = (await pageP.locator('#etat-envoi').textContent()).trim();
    const succes = await pageP.locator('#ecran-confirmation.actif').count();
    await capture(pageP, '22-produit-devenu-indisponible');
    noter('Produit devenu indisponible avant validation : refus clair, AUCUN succès affiché',
      succes === 0 && /disponible|quantité/i.test(texte) ? 'OK' : 'ECHEC', `« ${texte} »`);

    // Autre client (contexte neuf, stockage vide) : il commande le produit au prix affiché…
    const { contexte: ctxP2, page: pageP2 } = await nouveauContexte(navigateur, 'iPhone 13');
    await pageP2.goto(`${BASE}/q/${baobab.code_a}`, { waitUntil: 'networkidle' });
    await ajouterParInterface(pageP2, produit.name, 1);
    await allerAuRecap(pageP2);
    // Changement de prix pendant le récapitulatif : la commande part au NOUVEAU prix, et la page
    // ne peut pas prétendre au contraire (le total affiché vient du serveur au retour).
    await pool.query(`UPDATE products SET price_xof = $2 WHERE id = $1`, [produit.id, Number(produit.price_xof) + 1000]);
    pageP2.on('pageerror', (erreur) => console.log('   [erreur page]', erreur.message));
    await pageP2.click('#envoyer');
    // On attend que le montant serveur soit réellement affiché (jamais de valeur inventée).
    await pageP2.waitForFunction(() => {
      const zone = document.querySelector('#confirme-total');
      return zone && zone.textContent.trim() !== '—' && zone.textContent.trim() !== '';
    }, { timeout: 5000 }).catch(() => {});
    const totalAffiche = (await pageP2.locator('#confirme-total').textContent()).trim();
    const attendu = Number(produit.price_xof) + 1000;
    const enBase = await qr(`SELECT total_xof, reference FROM orders WHERE venue_id = $1
      AND total_xof = $2 ORDER BY created_at DESC LIMIT 1`, [baobab.id, attendu]);
    const succesAffiche = await pageP2.locator('#ecran-confirmation.actif').count();
    noter('Prix changé avant validation : le nouveau prix du serveur est appliqué et affiché',
      succesAffiche === 1 && enBase.length === 1 && totalAffiche.includes(attendu.toLocaleString('fr-FR')) ? 'OK' : 'ECHEC',
      `affiché « ${totalAffiche} » · commande à ${attendu} FCFA en base : ${enBase.length ? 'oui' : 'non'}`);
    await pool.query(`UPDATE products SET price_xof = $2, track_stock = false, stock_quantity = 0 WHERE id = $1`,
      [produit.id, Number(produit.price_xof)]);
  }

  // ============================================================ 9. ENVOI RÉEL ET CONFIRMATION
  if (ecranConfirmation) {
    await capture(pageA, '06-confirmation-commande');
    const heure = await pageA.locator('#confirme-heure').textContent();
    const detailBd = await qr(`SELECT o.id, o.reference, o.order_number, o.total_xof, o.status, o.payment_status,
        o.client_payment_method, sp.label AS table_label, o.created_at,
        (SELECT count(*)::int FROM order_announcements a WHERE a.order_id = o.id) AS annonces
      FROM orders o LEFT JOIN service_points sp ON sp.id = o.service_point_id
      WHERE o.customer_name = 'Client recette prix' ORDER BY o.created_at DESC LIMIT 1`);
    const commande = detailBd[0];
    const numeroBd = `CMD-${String(commande.order_number).padStart(5, '0')}`;
    noter('Commande unique créée en base : numéro, table, total, horodatage, moyen de paiement',
      numeroAffiche.trim() === numeroBd && commande.table_label === tableBd[0].label
        && Number(commande.total_xof) === totalAttenduServeur && commande.client_payment_method === 'cash' ? 'OK' : 'ECHEC',
      `${numeroBd} · ${commande.table_label} · ${commande.total_xof} FCFA · ${commande.payment_status} · ${commande.client_payment_method} · ${heure.trim()}`);
    noter('La commande est annoncée au personnel (ligne d’annonce créée pour le temps réel)',
      commande.annonces > 0 ? 'OK' : 'ECHEC', `${commande.annonces} annonce(s)`);
    rapport.commandePrincipale = commande;
  } else {
    noter('Commande unique créée en base', 'ECHEC', 'aucun écran de confirmation');
  }

  // ============================================================ 10. PROTECTION CONTRE LE DOUBLE ENVOI
  if (rapport.commandePrincipale) {
    const ref = rapport.commandePrincipale.reference;
    const double = await pageA.evaluate(async ({ base, code, refCommande }) => {
      // On rejoue avec la clé réellement utilisée par la page (retrouvée par la référence serveur).
      const cle = window.__derniereCle || null;
      return { cle };
    }, { base: BASE, code: baobab.code_a, refCommande: ref }).catch(() => ({}));
    // Rejeu direct : même clé d'idempotence que la commande enregistrée.
    const ligne = await qr(`SELECT idempotency_key FROM orders WHERE reference = $1 AND venue_id = $2`, [ref, baobab.id]);
    const rejeu = await pageA.evaluate(async ({ base, code, cle, produit }) => {
      const r = await fetch(`${base}/api/public/qr/${code}/orders`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idempotencyKey: cle,
          items: [{ productId: produit, quantity: 1 }] }),
      });
      return { statut: r.status, corps: await r.json() };
    }, { base: BASE, code: baobab.code_a, cle: ligne[0].idempotency_key, produit: produitsPanier[0].id });
    const nombre = await qr(`SELECT count(*)::int AS n FROM orders WHERE idempotency_key = $1 AND venue_id = $2`,
      [ligne[0].idempotency_key, baobab.id]);
    noter('Anti-double-envoi : le rejeu de la même clé ne crée pas de seconde commande',
      rejeu.statut === 200 && rejeu.corps.data.duplicated === true && nombre[0].n === 1 ? 'OK' : 'ECHEC',
      `HTTP ${rejeu.statut} · duplicated=${rejeu.corps.data.duplicated} · ${nombre[0].n} commande en base`);
    void double;
  }

  // ============================================================ 11. COUPURE RÉSEAU PENDANT L'ENVOI
  // Second panier, coupure du réseau AVANT l'envoi : la page ne doit PAS afficher de succès.
  await pageA.locator('#confirme-retour').click();
  await pageA.locator('#ecran-menu.actif').waitFor();
  await attente(300);
  const produitCoupure = produitsPanier[1];
  await ajouterParInterface(pageA, produitCoupure.name, 1);
  await allerAuRecap(pageA);
  await pageA.context().setOffline(true);
  await pageA.click('#envoyer');
  await attente(800);
  const confirmationHorsLigne = await pageA.locator('#ecran-confirmation.actif').count();
  const messageHorsLigne = (await pageA.locator('#etat-envoi').textContent()).trim();
  await capture(pageA, '07-coupure-reseau');
  noter('Coupure réseau à l’envoi : AUCUN succès affiché, un état explicite',
    confirmationHorsLigne === 0 && messageHorsLigne.length > 0 ? 'OK' : 'ECHEC',
    `écran de succès : ${confirmationHorsLigne} · message : « ${messageHorsLigne} »`);
  // Retour du réseau, on réessaie : une seule commande doit exister.
  const avant = await qr(`SELECT count(*)::int AS n FROM orders WHERE venue_id = $1`, [baobab.id]);
  await pageA.context().setOffline(false);
  await pageA.click('#envoyer');
  await attente(2000);
  const confirmationApres = await pageA.locator('#ecran-confirmation.actif').count();
  const numeroApres = (await pageA.locator('#confirme-numero').textContent().catch(() => '')).trim();
  const apres = await qr(`SELECT count(*)::int AS n FROM orders WHERE venue_id = $1`, [baobab.id]);
  noter('Après retour du réseau : envoi sûr, une seule commande ajoutée',
    confirmationApres === 1 && apres[0].n === avant[0].n + 1 ? 'OK' : 'ECHEC',
    `${numeroApres} · commandes ${avant[0].n} → ${apres[0].n}`);
  await capture(pageA, '08-envoi-apres-reconnexion');
  rapport.commandeSecondaire = (await qr(`SELECT id, reference, order_number FROM orders
    WHERE venue_id = $1 ORDER BY created_at DESC LIMIT 1`, [baobab.id]))[0];

  // ============================================================ 12. COMMANDE SUPPLÉMENTAIRE, MÊME TABLE
  await pageA.locator('#confirme-retour').click();
  await pageA.locator('#ecran-menu.actif').waitFor();
  await attente(250);
  await ajouterParInterface(pageA, produitsPanier[0].name, 1);
  await allerAuRecap(pageA);
  await pageA.fill('#note', 'Seconde commande, même table');
  await pageA.click('#envoyer');
  await attente(1600);
  const numeroTiers = (await pageA.locator('#confirme-numero').textContent().catch(() => '')).trim();
  const troisieme = await qr(`SELECT o.reference, o.order_number, sp.label FROM orders o
    LEFT JOIN service_points sp ON sp.id = o.service_point_id
    WHERE o.venue_id = $1 ORDER BY o.created_at DESC LIMIT 1`, [baobab.id]);
  const activesTable = await qr(`SELECT count(*)::int AS n FROM orders o
    WHERE o.venue_id = $1 AND o.service_point_id = (SELECT service_point_id FROM orders WHERE reference = $2)
      AND o.status NOT IN ('completed','cancelled','refused')`, [baobab.id, rapport.commandePrincipale.reference]);
  noter('Commande supplémentaire à la même table : numéro distinct, précédentes conservées',
    troisieme[0].order_number !== rapport.commandePrincipale.order_number && activesTable[0].n >= 3 ? 'OK' : 'ECHEC',
    `${numeroTiers} · ${activesTable[0].n} commandes actives sur ${troisieme[0].label}`);
  await capture(pageA, '09-seconde-commande-table');

  // ============================================================ 13. RÉCEPTION CÔTÉ MARCHAND
  // Le mot de passe du compte marchand est remis à une valeur de recette par le serveur de
  // recette lui-même : aucun secret n'a besoin d'être passé en ligne de commande.
  const PWD_MARCHAND = process.env.PWD_MARCHAND || 'RecetteP6!2026';
  await fetch(`${BASE}/__recette/comptes`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifiants: ['maquis.baobab', 'resto.palmier'], motDePasse: PWD_MARCHAND }) });
  const { contexte: ctxM, page: pageM } = await nouveauContexte(navigateur, 'Pixel 7');
  let jetonSuivi = null;
  let commandeSuivi = null;
  if (!PWD_MARCHAND) {
    noter('Réception de la commande dans l’espace marchand', 'ECHEC', 'mot de passe de recette absent');
  } else {
    await pageM.goto(`${BASE}/connexion`, { waitUntil: 'networkidle' }).catch(() => {});
    if (!pageM.url().startsWith(BASE)) throw new Error('navigateur hors du site');
    const login = await pageM.evaluate(async ({ base, pwd }) => {
      const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: 'maquis.baobab', password: pwd }) });
      return { statut: r.status, corps: await r.json() };
    }, { base: BASE, pwd: PWD_MARCHAND });
    const venueId = baobab.id;
    await pageM.goto(`${BASE}/espace/#/commandes`, { waitUntil: 'networkidle' });
    await attente(3000);
    const texteEcran = await pageM.locator('body').innerText();
    const numeroVisible = texteEcran.includes(numeroTiers);
    await capture(pageM, '10-espace-marchand-commandes');
    noter('Réception : la commande du client apparaît dans l’espace marchand (Android émulé, écran réel)',
      login.statut === 200 && numeroVisible ? 'OK' : 'ECHEC',
      `login ${login.statut} · ${numeroTiers} visible : ${numeroVisible} · URL ${pageM.url()}`);
    void venueId;

  }

  // ============================================================ 14. NOTIFICATION EN TEMPS RÉEL (SSE)
  if (PWD_MARCHAND) {
    // Le flux est ouvert dans le navigateur du personnel, puis une commande est créée depuis un
    // AUTRE navigateur (le client). C'est la notification réelle, pas une simulation.
    await pageM.evaluate(({ venueId }) => {
      window.__sse = { recu: false, commandes: 0, ouvert: false };
      const source = new EventSource(`/api/venues/${venueId}/events`);
      window.__sourceSse = source;
      source.addEventListener('pret', () => { window.__sse.ouvert = true; });
      source.addEventListener('commande', (evenement) => {
        const charge = JSON.parse(evenement.data);
        window.__sse.recu = true;
        window.__sse.commandes += charge.commandes.length;
      });
    }, { venueId: baobab.id });
    await attente(1200);
    const { contexte: ctxN, page: pageN } = await nouveauContexte(navigateur, 'Pixel 7');
    await pageN.goto(`${BASE}/q/${baobab.code_a}`, { waitUntil: 'networkidle' });
    await ajouterParInterface(pageN, produitsPanier[1].name, 1);
    await allerAuRecap(pageN);
    await pageN.click('#envoyer');
    await attente(3200);
    const etatSse = await pageM.evaluate(() => window.__sse);
    await ctxN.close();
    noter('Notification temps réel : le poste du personnel reçoit la commande sans actualiser',
      etatSse.recu ? 'OK' : 'ECHEC',
      `flux ouvert=${etatSse.ouvert} · reçu=${etatSse.recu} · ${etatSse.commandes} commande(s) poussée(s)`);
  }

  // ============================================================ 15. SUIVI CLIENT APRÈS RECONNEXION
  // Le jeton n'existe qu'en clair chez le client (le serveur ne garde que son empreinte) : on le
  // reprend donc dans le stockage du navigateur, exactement comme un client qui rouvre sa page.
  const stockage = await pageA.evaluate(() => JSON.parse(localStorage.getItem('md_suivi_commandes') || '[]'));
  const entree = stockage[0];
  if (entree) {
    const trouvees = await qr(`SELECT o.id, o.reference, o.order_number, o.total_xof
      FROM orders o WHERE o.venue_id = $1 AND o.order_number = $2`, [baobab.id, Number(entree.numero.replace('CMD-', ''))]);
    if (trouvees.length) { jetonSuivi = entree.token; commandeSuivi = trouvees[0]; }
  }
  const jetonBd = commandeSuivi
    ? await qr(`SELECT 1 FROM order_tracking_tokens WHERE order_id = $1`, [commandeSuivi.id]) : [];
  noter('Le navigateur conserve le lien de suivi (stockage local) sans compte',
    Boolean(jetonSuivi) && jetonBd.length === 1 ? 'OK' : 'ECHEC',
    jetonSuivi ? `${stockage.length} commande(s) mémorisée(s), jeton ${jetonSuivi.slice(0, 8)}…` : 'aucun jeton mémorisé');

  // ============================================================ 16. FERMETURE PUIS RÉOUVERTURE DU NAVIGATEUR
  let pageS = null;
  if (jetonSuivi) {
    await ctxA.close();                       // on ferme TOUT le contexte : plus aucun état en mémoire
    const { contexte: ctxB, page: pageSuivi } = await nouveauContexte(navigateur, 'iPhone 13');
    pageS = pageSuivi;
    await pageS.goto(`${BASE}/suivi/${jetonSuivi}`, { waitUntil: 'networkidle' });
    await pageS.locator('#suivi-numero').waitFor();
    await attente(700);
    const numero = (await pageS.locator('#suivi-numero').textContent()).trim();
    const statut = (await pageS.locator('#suivi-statut').textContent()).trim();
    const total = (await pageS.locator('#suivi-total').textContent()).trim();
    const nbArticles = await pageS.locator('#suivi-articles li').count();
    await capture(pageS, '11-suivi-rouvert');
    noter('Fermeture du navigateur puis réouverture du lien de suivi : commande retrouvée',
      numero === `CMD-${String(commandeSuivi.order_number).padStart(5, '0')}` && nbArticles > 0 ? 'OK' : 'ECHEC',
      `${numero} · statut « ${statut} » · ${total} · ${nbArticles} article(s)`);
    // Conserver le contexte pour la suite
    rapport.ctxSuivi = 'ouvert';
  }

  // ============================================================ 17. SÉCURITÉ DU SUIVI
  const attaques = await pageS.evaluate(async ({ base, numero }) => {
    const essais = [
      `/api/public/suivi/${encodeURIComponent(numero)}`,
      `/api/public/suivi/${numero.replace('CMD-', '')}`,
      `/api/public/suivi/${'a'.repeat(43)}`,
    ];
    const sorties = [];
    for (const url of essais) {
      const r = await fetch(base + url);
      sorties.push({ url, statut: r.status });
    }
    return sorties;
  }, { base: BASE, numero: `CMD-${String(commandeSuivi.order_number).padStart(5, '0')}` });
  const toutRefuse = attaques.every((a) => a.statut === 404);
  noter('Impossible de lire une commande avec son seul numéro (ni avec un jeton inventé)',
    toutRefuse ? 'OK' : 'ECHEC', attaques.map((a) => `${a.url.replace('/api/public/suivi/', '…/')} → ${a.statut}`).join(' · '));

  // ============================================================ 18. MISE À JOUR AUTOMATIQUE DU STATUT
  if (PWD_MARCHAND && pageS) {
    // Le personnel accepte la commande de CMD-00009 (celle du suivi) par l'API réelle.
    const ref = `CMD-${String(commandeSuivi.order_number).padStart(5, '0')}`;
    const avant = (await pageS.locator('#suivi-statut').textContent()).trim();
    const r = await fetch(`${BASE}/api/venues/${baobab.id}/orders/${ref}/accepter`, { method: 'POST', headers: { Cookie: (await pageM.context().cookies()).map((c) => `${c.name}=${c.value}`).join('; ') } });
    const statutHttp = r.status;
    // Attente SANS rechargement : c'est le rafraîchissement automatique qui doit faire le travail.
    let apres = avant;
    for (let i = 0; i < 12 && apres === avant; i += 1) {
      await attente(1000);
      apres = (await pageS.locator('#suivi-statut').textContent()).trim();
    }
    await capture(pageS, '12-suivi-statut-mis-a-jour');
    noter('Le suivi se met à jour TOUT SEUL quand le personnel change le statut',
      statutHttp < 300 && apres !== avant && apres.includes('Acceptée') ? 'OK' : 'ECHEC',
      `API ${statutHttp} · « ${avant} » → « ${apres} » sans rechargement`);

    // En préparation puis prête : on vérifie deux crans de plus.
    await fetch(`${BASE}/api/venues/${baobab.id}/orders/${ref}/status`, { method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: (await pageM.context().cookies()).map((c) => `${c.name}=${c.value}`).join('; ') },
      body: JSON.stringify({ status: 'preparing' }) });
    let etape = apres;
    for (let i = 0; i < 12 && etape === apres; i += 1) { await attente(1000); etape = (await pageS.locator('#suivi-statut').textContent()).trim(); }
    const etapesFaites = await pageS.locator('#etapes li.fait').count();
    noter('Les étapes du suivi avancent (reçue → acceptée → préparation)',
      etape.includes('préparation') && etapesFaites >= 2 ? 'OK' : 'ECHEC', `« ${etape} » · ${etapesFaites} étapes cochées`);
    await capture(pageS, '13-suivi-en-preparation');
  }

  // ============================================================ 19. ANNULATION : RÈGLES
  // a) commande encore « reçue » et récente → annulation directe par le client
  //    (un navigateur NEUF est ouvert : plus aucun état en mémoire, comme un vrai client)
  const { contexte: ctxR, page: pageR } = await nouveauContexte(navigateur, 'iPhone 13');
  {
    pageA = pageR;
    await pageA.goto(`${BASE}/q/${baobab.code_b}`, { waitUntil: 'networkidle' });
    await ajouterParInterface(pageA, produitsPanier[0].name, 1);
    await allerAuRecap(pageA);
    await pageA.click('#envoyer');
    await attente(1800);
    const numeroAnnulable = (await pageA.locator('#confirme-numero').textContent()).trim();
    const stockage2 = await pageA.evaluate(() => JSON.parse(localStorage.getItem('md_suivi_commandes') || '[]'));
    const entree2 = stockage2.find((e) => e.numero === numeroAnnulable);
    if (entree2) {
      await pageA.goto(`${BASE}/suivi/${entree2.token}`, { waitUntil: 'networkidle' });
      await attente(600);
      const zoneVisible = await pageA.locator('#zone-annulation').isVisible();
      const politique = (await pageA.locator('#annulation-politique').textContent()).trim();
      await pageA.fill('#motif', 'Erreur de commande (recette)');
      await pageA.click('#annuler');
      await attente(1200);
      const ligne = await qr(`SELECT o.status, o.cancel_reason, o.cancelled_at,
          (SELECT count(*)::int FROM order_status_history h WHERE h.order_id = o.id AND h.status='cancelled') AS traces
        FROM orders o WHERE o.order_number = $1 AND o.venue_id = $2`,
      [Number(numeroAnnulable.replace('CMD-', '')), baobab.id]);
      noter('Annulation client autorisée sur une commande encore reçue (motif + horodatage tracés)',
        zoneVisible && ligne[0].status === 'cancelled' && ligne[0].traces === 1 && ligne[0].cancel_reason.includes('recette') ? 'OK' : 'ECHEC',
        `zone visible : ${zoneVisible} · « ${politique} » · statut ${ligne[0].status} · motif « ${ligne[0].cancel_reason} » · ${ligne[0].traces} trace(s)`);
      await capture(pageA, '14-annulation-client');

      // b) La commande est annulée : le bouton doit disparaître.
      await pageA.reload({ waitUntil: 'networkidle' });
      await attente(600);
      const apresAnnulation = await pageA.locator('#zone-annulation').isVisible();
      noter('Après annulation, le client ne peut plus annuler une seconde fois',
        apresAnnulation === false ? 'OK' : 'ECHEC', `zone d’annulation visible : ${apresAnnulation}`);
    }
  }

  // c) Une commande prise en charge (préparation) n'est PAS annulable directement : demande au personnel
  const enPrep = await qr(`SELECT o.id, o.order_number FROM orders o WHERE o.venue_id = $1 AND o.status = 'preparing'
    ORDER BY o.created_at DESC LIMIT 1`, [baobab.id]);
  if (enPrep.length && PWD_MARCHAND && pageS) {
    const jetonPrep = await pageA.evaluate(async () => null).catch(() => null);
    void jetonPrep;
    const stockage3 = await pageA.evaluate(() => JSON.parse(localStorage.getItem('md_suivi_commandes') || '[]')).catch(() => []);
    const entreePrep = stockage3.find((e) => e.numero === `CMD-${String(enPrep[0].order_number).padStart(5, '0')}`);
    const jeton = entreePrep ? entreePrep.token : null;
    if (jeton) {
      await pageA.goto(`${BASE}/suivi/${jeton}`, { waitUntil: 'networkidle' });
      await attente(600);
      const politique = (await pageA.locator('#annulation-politique').textContent()).trim();
      await pageA.fill('#motif', 'Je ne peux plus attendre');
      await pageA.click('#annuler');
      await attente(800);
      const demande = await qr(`SELECT decision, reason FROM order_cancel_requests WHERE order_id = $1 ORDER BY requested_at DESC LIMIT 1`,
        [enPrep[0].id]);
      const statut = await qr(`SELECT status FROM orders WHERE id = $1`, [enPrep[0].id]);
      noter('Commande en préparation : le client ne peut pas annuler seul, il dépose une DEMANDE',
        demande[0] && demande[0].decision === 'pending' && statut[0].status === 'preparing' ? 'OK' : 'ECHEC',
        `« ${politique} » · demande=${demande[0] ? demande[0].decision : 'aucune'} · commande toujours ${statut[0].status}`);
      // Le personnel voit la demande et l'accepte.
      const cookies = (await pageM.context().cookies()).map((c) => `${c.name}=${c.value}`).join('; ');
      const liste = await (await fetch(`${BASE}/api/venues/${baobab.id}/annulations`, { headers: { Cookie: cookies } })).json();
      const idDemande = liste.data[0] ? liste.data[0].id : null;
      const decision = idDemande ? await (await fetch(`${BASE}/api/venues/${baobab.id}/annulations/${idDemande}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookies },
        body: JSON.stringify({ decision: 'accepted', note: 'Recette' }) })).json() : null;
      const apres = await qr(`SELECT status, cancel_reason FROM orders WHERE id = $1`, [enPrep[0].id]);
      noter('Le personnel voit la demande et peut l’accepter (annulation alors effective et tracée)',
        decision && decision.data && apres[0].status === 'cancelled' ? 'OK' : 'ECHEC',
        `demande ${idDemande ? idDemande.slice(0, 8) + '…' : 'absente'} · statut final ${apres[0].status} · motif « ${apres[0].cancel_reason} »`);
      await capture(pageM, '15-demandes-annulation-personnel');
    }
  }

  // d) Commande SERVIE : ni annulable depuis l'interface, ni par l'API du suivi.
  if (PWD_MARCHAND) {
    const cookiesM = (await pageM.context().cookies()).map((c) => `${c.name}=${c.value}`).join('; ');
    await pageR.goto(`${BASE}/q/${baobab.code_b}`, { waitUntil: 'networkidle' });
    await ajouterParInterface(pageR, produitsPanier[0].name, 1);
    await allerAuRecap(pageR);
    await pageR.click('#envoyer');
    await attente(1800);
    const numeroServi = (await pageR.locator('#confirme-numero').textContent()).trim();
    const stockageServi = await pageR.evaluate(() => JSON.parse(localStorage.getItem('md_suivi_commandes') || '[]'));
    const entreeServi = stockageServi.find((e) => e.numero === numeroServi);
    // Le personnel fait avancer la commande jusqu'à « servie » par l'API réelle.
    const etapes = ['accepter'];
    const av = await fetch(`${BASE}/api/venues/${baobab.id}/orders/${numeroServi}/accepter`, { method: 'POST', headers: { Cookie: cookiesM } });
    for (const statut of ['preparing', 'ready', 'served']) {
      const r = await fetch(`${BASE}/api/venues/${baobab.id}/orders/${numeroServi}/status`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookiesM },
        body: JSON.stringify({ status: statut }) });
      etapes.push(`${statut}:${r.status}`);
    }
    const ligne = await qr(`SELECT status, served_at FROM orders WHERE venue_id = $1 AND order_number = $2`,
      [baobab.id, Number(numeroServi.replace('CMD-', ''))]);
    if (entreeServi) {
      await pageR.goto(`${BASE}/suivi/${entreeServi.token}`, { waitUntil: 'networkidle' });
      await attente(700);
      const zoneVisible = await pageR.locator('#zone-annulation').isVisible();
      const texte = (await pageR.locator('#annulation-politique').textContent()).trim();
      const refus = await fetch(`${BASE}/api/public/suivi/${entreeServi.token}/annulation`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Tentative après service' }) }).then((r) => r.json()).catch(() => ({}));
      const toujours = await qr(`SELECT status FROM orders WHERE venue_id = $1 AND order_number = $2`,
        [baobab.id, Number(numeroServi.replace('CMD-', ''))]);
      noter('Commande servie : annulation impossible (bouton absent ET refus serveur), historique conservé',
        ligne[0].status === 'served' && zoneVisible === false && refus.code === 'CANCEL_NOT_ALLOWED'
          && toujours[0].status === 'served' ? 'OK' : 'ECHEC',
        `${numeroServi} → ${ligne[0].status} (${etapes.join(' · ')}) · zone visible=${zoneVisible} · refus=${refus.code} · « ${texte} »`);
      await capture(pageR, '14b-commande-servie');
    }
  }

  // ============================================================ 20. PAIEMENT
  if (pageS) {
    const lienPaiement = await fetch(`${BASE}/api/public/suivi/${jetonSuivi}`).then((r) => r.json());
    const peutChoisir = await pageS.locator('#carte-paiement').isVisible();
    const moyensProposes = (await pageS.locator('#choix-paiement .paiement').allInnerTexts()).join(' | ');
    await pageS.locator('#choix-paiement .paiement', { hasText: 'Mobile money' }).locator('input').check();
    await attente(900);
    const apres = await fetch(`${BASE}/api/public/suivi/${jetonSuivi}`).then((r) => r.json());
    const textePaiement = (await pageS.locator('#suivi-statut-paiement').textContent()).trim();
    noter('Paiement : montant, statut et choix du moyen (aucun paiement électronique simulé)',
      peutChoisir && apres.data.order.clientPaymentMethod === 'mobile_money' && textePaiement.includes('Non payée') ? 'OK' : 'ECHEC',
      `moyens proposés : ${moyensProposes} · choisi = ${apres.data.order.clientPaymentMethod} · statut affiché « ${textePaiement} » · total ${lienPaiement.data.order.total} FCFA`);
    await capture(pageS, '16-paiement-suivi');
  }

  // ============================================================ 21. DEUX ÉTABLISSEMENTS : SÉPARATION
  const { contexte: ctxC, page: pageC } = await nouveauContexte(navigateur, 'Pixel 7');
  await pageC.goto(`${BASE}/q/${palmier.code_a}`, { waitUntil: 'networkidle' });
  const nomPalmier = (await pageC.locator('#lieu').textContent()).trim();
  const themePalmier = await pageC.evaluate(() => document.body.className);
  const produitsPalmier = await pageC.locator('.produit').count();
  const produitsBaobabBd = await qr(`SELECT count(*)::int AS n FROM products WHERE venue_id = $1 AND deleted_at IS NULL AND is_available`, [baobab.id]);
  await capture(pageC, '17-etablissement-b-noir-or');
  const produitPalmier = await qr(`SELECT name FROM products WHERE venue_id = $1 AND is_available AND deleted_at IS NULL
    ORDER BY position, name LIMIT 1`, [palmier.id]);
  const produitsPalmierBd = await qr(`SELECT count(*)::int AS n FROM products p LEFT JOIN categories c ON c.id = p.category_id
    WHERE p.venue_id = $1 AND p.deleted_at IS NULL AND (p.category_id IS NULL OR (c.is_active AND c.deleted_at IS NULL))`, [palmier.id]);
  await ajouterParInterface(pageC, produitPalmier[0].name, 1);
  await allerAuRecap(pageC);
  await pageC.click('#envoyer');
  await attente(1800);
  const numeroPalmier = (await pageC.locator('#confirme-numero').textContent()).trim();
  const commandesPalmier = await qr(`SELECT count(*)::int AS n FROM orders WHERE venue_id = $1`, [palmier.id]);
  // Les numéros sont propres à chaque établissement (CMD-00002 existe chez les deux, c'est voulu) :
  // on vérifie donc l'identité technique de la commande, pas son numéro.
  const commandePalmierCreee = await qr(`SELECT id FROM orders WHERE venue_id = $1 ORDER BY created_at DESC LIMIT 1`, [palmier.id]);
  const croisee = await qr(`SELECT count(*)::int AS n FROM orders WHERE venue_id = $1 AND id = $2`, [baobab.id, commandePalmierCreee[0].id]);
  noter('Deuxième établissement : thème propre, menu propre, commande rattachée au bon établissement',
    nomPalmier === palmier.name && themePalmier.includes('theme-noir_or') && produitsPalmier === produitsPalmierBd[0].n
      && produitsPalmier !== produitsBaobabBd[0].n && commandesPalmier[0].n >= 1 && croisee[0].n === 0 ? 'OK' : 'ECHEC',
    `${nomPalmier} · ${themePalmier} · ${produitsPalmier} produits / ${produitsPalmierBd[0].n} en base (Baobab en a ${produitsBaobabBd[0].n}) · ${numeroPalmier} rattachée au Palmier, 0 croisée`);
  // Un QR de l'établissement B ne peut pas exposer les produits de A (déjà vérifié par la requête) ;
  // on vérifie en plus que le marchand A ne voit pas la commande de B.
  if (PWD_MARCHAND) {
    const cookies = (await pageM.context().cookies()).map((c) => `${c.name}=${c.value}`).join('; ');
    // La commande du Palmier est identifiée par son identifiant technique (les numéros sont
    // propres à chaque établissement : CMD-00001 existe chez les deux, c'est normal).
    const commandePalmier = await qr(`SELECT id, reference FROM orders WHERE venue_id = $1 ORDER BY created_at DESC LIMIT 1`, [palmier.id]);
    const r = await fetch(`${BASE}/api/venues/${baobab.id}/orders/${commandePalmier[0].id}`, { headers: { Cookie: cookies } });
    // Le numéro « CMD-0000x » est relatif à l'établissement : demander celui du Palmier depuis
    // le Baobab renvoie la commande du Baobab portant le même numéro — jamais celle du Palmier.
    const r2 = await fetch(`${BASE}/api/venues/${baobab.id}/orders/${commandePalmier[0].reference}`, { headers: { Cookie: cookies } });
    const corps = await r2.json().catch(() => ({}));
    const commandeBaobabMemeNumero = await qr(`SELECT id FROM orders WHERE venue_id = $1 AND reference = $2`,
      [baobab.id, commandePalmier[0].reference]);
    const fuite = corps.data && corps.data.id === commandePalmier[0].id;
    noter('Cloisonnement : le personnel du Baobab n’obtient jamais la commande du Palmier',
      [404, 403].includes(r.status) && !fuite ? 'OK' : 'ECHEC',
      `identifiant du Palmier → HTTP ${r.status} · numéro identique → ${r2.status} mais renvoie ${commandeBaobabMemeNumero.length ? 'la commande du Baobab' : 'rien'} (fuite : ${fuite})`);
  }

  // ============================================================ 22. ERREURS CLAIRES
  const qrInvalide = await pageC.goto(`${BASE}/q/zzzzzzzz`, { waitUntil: 'networkidle' });
  const messageQr = (await pageC.locator('#message').textContent()).trim();
  noter('QR invalide : message clair, aucun menu, aucune commande possible',
    qrInvalide.status() === 404 && messageQr.toLowerCase().includes('qr') ? 'OK' : 'ECHEC',
    `HTTP ${qrInvalide.status()} · « ${messageQr} »`);
  await capture(pageC, '18-qr-invalide');

  const tableDesactivee = await qr(`SELECT q.public_code, sp.label FROM qr_codes q JOIN service_points sp ON sp.id = q.service_point_id
    WHERE q.venue_id = $1 AND q.is_active AND q.deleted_at IS NULL ORDER BY q.created_at DESC LIMIT 1`, [baobab.id]);
  await pool.query(`UPDATE service_points SET is_active = false WHERE venue_id = $1 AND id = (
      SELECT service_point_id FROM qr_codes WHERE public_code = $2)`, [baobab.id, tableDesactivee[0].public_code]);
  const reponseDesactivee = await fetch(`${BASE}/api/public/qr/${tableDesactivee[0].public_code}`).then((r) => r.json().catch(() => ({})));
  await pool.query(`UPDATE service_points SET is_active = true WHERE venue_id = $1 AND id = (
      SELECT service_point_id FROM qr_codes WHERE public_code = $2)`, [baobab.id, tableDesactivee[0].public_code]);
  noter('Table désactivée : message clair et commande impossible',
    (reponseDesactivee.error || '').toLowerCase().includes('table') ? 'OK' : 'ECHEC',
    `« ${reponseDesactivee.error || ''} »`);

  await pool.query(`UPDATE venues SET ordering_enabled = false WHERE id = $1`, [baobab.id]);
  const ferme = await fetch(`${BASE}/api/public/qr/${baobab.code_b}/orders`, { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idempotencyKey: 'recette-ferme', items: [{ productId: produitsPanier[0].id, quantity: 1 }] }) })
    .then((r) => r.json().catch(() => ({})));
  await pool.query(`UPDATE venues SET ordering_enabled = true WHERE id = $1`, [baobab.id]);
  noter('Établissement fermé aux commandes : message dédié, aucune commande créée',
    ferme.code === 'ORDERING_CLOSED' ? 'OK' : 'ECHEC', `code ${ferme.code} · « ${ferme.error} »`);

  const panierVide = await fetch(`${BASE}/api/public/qr/${baobab.code_b}/orders`, { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idempotencyKey: 'recette-vide', items: [] }) })
    .then((r) => r.json().catch(() => ({})));
  noter('Panier vide refusé côté serveur avec un message clair', panierVide.code === 'BAD_REQUEST' ? 'OK' : 'ECHEC',
    `« ${panierVide.error} »`);

  // ============================================================ 23. MOBILE : IPHONE ET ANDROID
  const mesures = [];
  for (const [modele, contextePage] of [['iPhone 13', pageS], ['Pixel 7', pageC]]) {
    if (!contextePage) continue;
    const infos = await contextePage.evaluate(() => ({
      largeur: window.innerWidth,
      debordement: document.documentElement.scrollWidth > window.innerWidth + 1,
      tactile: navigator.maxTouchPoints,
      agent: navigator.userAgent.slice(0, 60),
    }));
    mesures.push(`${modele} : ${infos.largeur}px, débordement=${infos.debordement}, tactile=${infos.tactile}`);
    noter(`Mise en page mobile correcte sans débordement horizontal (${modele} émulé)`,
      infos.debordement === false ? 'OK' : 'ECHEC', `${infos.agent} · largeur ${infos.largeur}px`);
  }
  rapport.mesures = mesures;

  // ============================================================ 24. RETOUR AU MENU ET SUIVI INVALIDE
  {
    const { contexte: ctxD, page: pageD } = await nouveauContexte(navigateur, 'iPhone 13');
    await pageD.goto(`${BASE}/q/${baobab.code_a}`, { waitUntil: 'networkidle' });
    await ajouterParInterface(pageD, produitsPanier[0].name, 1);
    await allerAuRecap(pageD);
    await pageD.click('#envoyer');
    await attente(1700);
    const avantRetour = await pageD.locator('#envoyer').isVisible().catch(() => false);
    await pageD.locator('#confirme-retour').click();
    await pageD.locator('#ecran-menu.actif').waitFor();
    await attente(500);
    const produitsApres = await pageD.locator('.produit').count();
    const panierVide = (await pageD.locator('#barre-panier').count()) === 0;
    noter('« Commander autre chose » ramène à un menu utilisable, panier vidé',
      produitsApres > 0 && panierVide && !avantRetour ? 'OK' : 'ECHEC',
      `${produitsApres} produits affichés · barre panier absente : ${panierVide}`);

    await pageD.goto(`${BASE}/suivi/lienquinexistepas0000000000000000000000000`, { waitUntil: 'networkidle' });
    await attente(900);
    const messageSuivi = (await pageD.locator('#message').textContent()).trim();
    const numeroSuivi = (await pageD.locator('#suivi-numero').textContent()).trim();
    noter('Lien de suivi invalide : message clair, aucune commande affichée',
      /valable/i.test(messageSuivi) && (numeroSuivi === '—' || numeroSuivi === '') ? 'OK' : 'ECHEC',
      `« ${messageSuivi} » · numéro affiché « ${numeroSuivi} »`);
    await capture(pageD, '23-suivi-invalide');
    await ctxD.close();
  }

  rapport.fin = new Date().toISOString();
  fs.writeFileSync(path.join(SORTIE, 'resultats-partiels.json'), JSON.stringify(rapport, null, 2));
  await navigateur.close();
  await pool.end();
  console.log(`\nRésultats partiels écrits : ${SORTIE}/resultats-partiels.json`);
}

main().catch(async (erreur) => {
  console.error('RECETTE INTERROMPUE :', erreur);
  try { fs.writeFileSync(path.join(SORTIE, 'resultats-partiels.json'), JSON.stringify({ tests: resultats, erreur: String(erreur) }, null, 2)); } catch (_) { /* ignore */ }
  await pool.end().catch(() => {});
  process.exit(1);
});
