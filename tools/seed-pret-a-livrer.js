'use strict';

// ============================================================================================
// JEU « PRÊT À LIVRER » — de quoi montrer l'application complète sur une base neuve.
//
// Ce script ne contient AUCUNE donnée inventée au moment de l'exécution : établissement, tables,
// QR, catégories, produits et stock sont de vraies lignes de la base, créées par les mêmes tables
// que l'application utilise. Il est rejouable : un élément déjà présent est réutilisé.
//
//   node tools/seed-pret-a-livrer.js
//
// Il refuse de s'exécuter si NODE_ENV=production, sauf --force explicite : ce jeu est pour une
// démonstration, pas pour la base des clients.
//
// Ce qu'il crée :
//   • un établissement « Maquis Le Baobab » (Abidjan) avec 6 tables et leurs QR
//   • 4 catégories, 11 produits, dont 3 avec un stock suivi et visible (le point 3 du cahier)
//   • un compte marchand  : baobab      / Demo-Marche-2026!
//   • un compte serveur   : serveur     / Demo-Marche-2026!  (rôle serveuse, rattaché au Baobab)
//   • un QR général (sans table), pour les commandes « à emporter »
//
// Il n'y a PAS de compte PDG ici : sur une vraie livraison, le premier propriétaire se crée avec
// `node tools/creer-proprietaire.js`, qui impose le changement de mot de passe.
// ============================================================================================

const crypto = require('node:crypto');
const { createPool } = require('../src/db/pool');
const { hashPassword } = require('../src/modules/security/passwords');

const MOT_DE_PASSE = process.env.DEMO_PASSWORD || 'Demo-Marche-2026!';

const ETABLISSEMENT = {
  marchand: { email: 'baobab@demo.ci', username: 'baobab', displayName: 'Awa Koné' },
  serveur: { email: 'serveur@demo.ci', username: 'serveur', displayName: 'Awa Serveuse' },
  nom: 'Maquis Le Baobab',
  slug: 'maquis-baobab',
  type: 'maquis',
  ville: 'Abidjan',
  adresse: 'Rue des Jardins, Cocody',
  telephone: '0707123456',
  theme: 'vert_blanc',
  tables: 6,
  categories: [
    ['Bières', [
      ['Bière Flag 65 cl', 1500, 48],
      ['Castel 65 cl', 1500, 36],
      ['Bock 65 cl', 1200, 24],
    ]],
    ['Boissons gazeuses', [
      ['Coca-Cola 33 cl', 700, 60],
      ['Fanta Orange 33 cl', 700, 60],
      ['Eau minérale 50 cl', 500, 100],
    ]],
    ['Grillades', [
      ['Poulet braisé (1/2)', 3500, 12],
      ['Poisson braisé', 4000, 8],
      ['Brochettes de bœuf', 1500, 20],
    ]],
    ['Accompagnements', [
      ['Attiéké', 500, 30],
      ['Alloco', 700, 30],
    ]],
  ],
};

const ALPHABET_QR = 'abcdefghijkmnpqrstuvwxyz23456789';
function codePublic() {
  return Array.from(crypto.randomBytes(10), (octet) => ALPHABET_QR[octet % ALPHABET_QR.length]).join('');
}

async function garantirUtilisateur(pool, fiche, hash) {
  const { rows: existant } = await pool.query(
    'SELECT id FROM users WHERE deleted_at IS NULL AND (lower(email) = lower($1) OR lower(username) = lower($2))',
    [fiche.email, fiche.username]);
  if (existant[0]) return { id: existant[0].id, cree: false };
  const { rows } = await pool.query(
    `INSERT INTO users (email, username, display_name, password_hash, status, is_platform_admin, email_verified_at)
     VALUES ($1,$2,$3,$4,'active',false,now()) RETURNING id`,
    [fiche.email, fiche.username, fiche.displayName, hash]);
  return { id: rows[0].id, cree: true };
}

async function main() {
  if (process.env.NODE_ENV === 'production' && !process.argv.includes('--force')) {
    throw new Error('Jeu de démonstration refusé en production. Relancer avec --force si c’est volontaire.');
  }
  const pool = createPool();
  const hash = await hashPassword(MOT_DE_PASSE);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // ------------------------------------------------------------------ comptes
    const marchand = await garantirUtilisateur(client, ETABLISSEMENT.marchand, hash);
    const serveur = await garantirUtilisateur(client, ETABLISSEMENT.serveur, hash);

    const grant = async (userId, role) => {
      await client.query(
        `INSERT INTO user_roles (user_id, role_code) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [userId, role]);
    };
    await grant(marchand.id, 'merchant');
    await grant(serveur.id, 'waitress');

    // ------------------------------------------------------------------ établissement
    const { rows: venus } = await client.query(
      'SELECT id FROM venues WHERE owner_id = $1 ORDER BY created_at LIMIT 1', [marchand.id]);
    let venueId = venus[0] && venus[0].id;
    if (!venueId) {
      venueId = (await client.query(
        `INSERT INTO venues (owner_id, name, slug, venue_type, city, address, phone, status, theme, description)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'active',$8,$9) RETURNING id`,
        [marchand.id, ETABLISSEMENT.nom, ETABLISSEMENT.slug, ETABLISSEMENT.type, ETABLISSEMENT.ville,
          ETABLISSEMENT.adresse, ETABLISSEMENT.telephone, ETABLISSEMENT.theme,
          'Grillades au feu de bois, ambiance maquis.'])).rows[0].id;
    }
    await client.query('UPDATE venues SET status = $2, theme = $3 WHERE id = $1',
      [venueId, 'active', ETABLISSEMENT.theme]);

    // Le stock exact doit être autorisé au niveau de l'établissement (point 3 du cahier) :
    // sans ce réglage, le client ne voit que « disponible ».
    await client.query(
      `UPDATE venues SET settings = COALESCE(settings, '{}'::jsonb) || $2::jsonb,
              stock_display = 'exact'
       WHERE id = $1`,
      [venueId, JSON.stringify({ stockVisible: true, phoneRequired: true, soundEnabled: true, realtime: true })]);

    await client.query(
      `INSERT INTO venue_members (venue_id, user_id, role_code, status, joined_at)
       VALUES ($1,$2,'merchant','active',now()) ON CONFLICT (venue_id, user_id) DO NOTHING`,
      [venueId, marchand.id]);
    await client.query(
      `INSERT INTO venue_members (venue_id, user_id, role_code, status, joined_at)
       VALUES ($1,$2,'waitress','active',now()) ON CONFLICT (venue_id, user_id) DO NOTHING`,
      [venueId, serveur.id]);

    // ------------------------------------------------------------------ tables + QR
    for (let numero = 1; numero <= ETABLISSEMENT.tables; numero += 1) {
      let { rows: table } = await client.query(
        'SELECT id FROM service_points WHERE venue_id = $1 AND number = $2', [venueId, numero]);
      if (!table[0]) {
        table = (await client.query(
          'INSERT INTO service_points (venue_id, label, number) VALUES ($1,$2,$3) RETURNING id',
          [venueId, `Table ${String(numero).padStart(2, '0')}`, numero])).rows;
      }
      const { rowCount } = await client.query(
        'SELECT 1 FROM qr_codes WHERE venue_id = $1 AND service_point_id = $2', [venueId, table[0].id]);
      if (!rowCount) {
        await client.query(
          `INSERT INTO qr_codes (venue_id, service_point_id, public_code, kind, label)
           VALUES ($1,$2,$3,'table',$4)`,
          [venueId, table[0].id, codePublic(), `Table ${String(numero).padStart(2, '0')}`]);
      }
    }

    // QR général (aucune table) : utile pour une commande à emporter au comptoir.
    const { rowCount: qrGeneral } = await client.query(
      `SELECT 1 FROM qr_codes WHERE venue_id = $1 AND service_point_id IS NULL`, [venueId]);
    let codeGeneral = null;
    if (!qrGeneral) {
      codeGeneral = codePublic();
      await client.query(
        `INSERT INTO qr_codes (venue_id, service_point_id, public_code, kind, label)
         VALUES ($1,NULL,$2,'venue','Comptoir')`, [venueId, codeGeneral]);
    } else {
      codeGeneral = (await client.query(
        'SELECT public_code FROM qr_codes WHERE venue_id = $1 AND service_point_id IS NULL LIMIT 1',
        [venueId])).rows[0].public_code;
    }

    // ------------------------------------------------------------------ menu
    let positionCategorie = 10;
    for (const [nomCategorie, produits] of ETABLISSEMENT.categories) {
      let { rows: deja } = await client.query(
        'SELECT id FROM categories WHERE venue_id = $1 AND lower(name) = lower($2) AND deleted_at IS NULL',
        [venueId, nomCategorie]);
      let categorieId = deja[0] && deja[0].id;
      if (!categorieId) {
        categorieId = (await client.query(
          'INSERT INTO categories (venue_id, name, position) VALUES ($1,$2,$3) RETURNING id',
          [venueId, nomCategorie, positionCategorie])).rows[0].id;
      }
      positionCategorie += 10;

      let positionProduit = 10;
      for (const [nom, prix, stock] of produits) {
        const { rowCount } = await client.query(
          'SELECT 1 FROM products WHERE venue_id = $1 AND lower(name) = lower($2) AND deleted_at IS NULL',
          [venueId, nom]);
        if (!rowCount) {
          await client.query(
            `INSERT INTO products (venue_id, category_id, name, price_xof, position,
                                   track_stock, stock_quantity, stock_visible)
             VALUES ($1,$2,$3,$4,$5,true,$6,true)`,
            [venueId, categorieId, nom, prix, positionProduit, stock]);
        }
        positionProduit += 10;
      }
    }

    await client.query('COMMIT');

    // ------------------------------------------------------------------ récapitulatif réel
    const qr = (await pool.query(
      `SELECT q.public_code, COALESCE(s.label, q.label) AS point
         FROM qr_codes q LEFT JOIN service_points s ON s.id = q.service_point_id
        WHERE q.venue_id = $1 ORDER BY s.number NULLS LAST`, [venueId])).rows;
    const compte = (await pool.query(
      `SELECT (SELECT count(*) FROM categories WHERE venue_id = $1 AND deleted_at IS NULL) AS categories,
              (SELECT count(*) FROM products   WHERE venue_id = $1 AND deleted_at IS NULL) AS produits,
              (SELECT count(*) FROM products   WHERE venue_id = $1 AND track_stock AND deleted_at IS NULL) AS suivis`,
      [venueId])).rows[0];

    console.log('');
    console.log(`✔ ${ETABLISSEMENT.nom} — ${compte.categories} catégories, ${compte.produits} produits (dont ${compte.suivis} avec stock visible)`);
    console.log(`✔ Tables et QR : ${qr.filter((l) => l.point !== 'Comptoir').length} tables + 1 QR général`);
    console.log('');
    console.log('  Connexion marchand : baobab   / ' + MOT_DE_PASSE + '   → /espace/');
    console.log('  Connexion serveur  : serveur  / ' + MOT_DE_PASSE + '   → /equipe/');
    console.log('');
    console.log('  QR à ouvrir sur un téléphone :');
    for (const ligne of qr) console.log(`    ${ligne.point.padEnd(10)} /q/${ligne.public_code}`);
    console.log('');
  } catch (erreur) {
    await client.query('ROLLBACK').catch(() => {});
    throw erreur;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((erreur) => { console.error(erreur.message || erreur); process.exit(1); });
