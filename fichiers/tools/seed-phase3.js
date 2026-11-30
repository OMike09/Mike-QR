'use strict';

// Jeu de démonstration de la phase 3 : deux établissements marchands réels, pour vérifier
// l'espace marchand sur un serveur de travail. Aucun chiffre n'est inventé : produits, catégories,
// tables et QR sont de vraies lignes de la base, et les comptes sont de vrais comptes marchands.
//
//   node tools/seed-phase3.js
//
// Rejouable : si un élément existe déjà, il est réutilisé plutôt que dupliqué.

const { createPool } = require('../src/db/pool');
const { hashPassword } = require('../src/modules/security/passwords');

const MOT_DE_PASSE = 'Demo-Marche-2026!';

const ETABLISSEMENTS = [
  {
    identifiant: 'maquis.baobab', nom: 'Maquis Le Baobab', type: 'maquis', ville: 'Abidjan',
    adresse: 'Rue des Jardins, Cocody', telephone: '0707123456', responsable: 'Awa Koné',
    email: 'baobab@demo.ci', theme: 'vert_blanc',
    categories: [
      ['Bières', [['Bière Flag 65 cl', 1500], ['Castel 65 cl', 1500], ['Bock 65 cl', 1200]]],
      ['Boissons gazeuses', [['Coca-Cola 33 cl', 700], ['Fanta Orange', 700]]],
      ['Grillades', [['Poulet braisé (1/2)', 3500], ['Poisson braisé', 4000], ['Brochettes de bœuf', 1500]]],
      ['Accompagnements', [['Attiéké', 500], ['Alloco', 700]]],
    ],
  },
  {
    identifiant: 'resto.palmier', nom: 'Restaurant Le Palmier', type: 'restaurant', ville: 'Bouaké',
    adresse: 'Avenue Houphouët-Boigny', telephone: '0505987654', responsable: 'Ibrahim Traoré',
    email: 'palmier@demo.ci', theme: 'noir_or',
    categories: [
      ['Plats', [['Poulet kedjenou', 3000], ['Riz sauce arachide', 2500], ['Poisson capitaine', 4500]]],
      ['Jus naturels', [['Jus de bissap', 800], ['Jus de gingembre', 800]]],
      ['Vins', [['Vin rouge (verre)', 2000]]],
    ],
  },
];

async function main() {
  const pool = createPool();
  const hash = await hashPassword(MOT_DE_PASSE);
  for (const fiche of ETABLISSEMENTS) {
    const { rows: existant } = await pool.query('SELECT id, username FROM users WHERE username = $1', [fiche.identifiant]);
    let utilisateur = existant[0];
    if (utilisateur) {
      // Jeu de démonstration rejouable : le mot de passe de démonstration est rétabli, ce qui
      // permet de refaire une recette après un changement de mot de passe.
      await pool.query(
        `UPDATE users SET password_hash = $2, status = 'active', failed_login_count = 0, locked_until = NULL,
                must_change_password = false WHERE id = $1`, [utilisateur.id, hash]);
    }
    if (!utilisateur) {
      const { rows } = await pool.query(
        `INSERT INTO users (email, username, display_name, phone, password_hash, status, email_verified_at)
         VALUES ($1,$2,$3,$4,$5,'active', now()) RETURNING id, username`,
        [fiche.email, fiche.identifiant, fiche.responsable, fiche.telephone, hash]);
      utilisateur = rows[0];
      await pool.query("INSERT INTO user_roles (user_id, role_code) VALUES ($1,'merchant')", [utilisateur.id]);
    }
    const { rows: venus } = await pool.query('SELECT id FROM venues WHERE owner_id = $1', [utilisateur.id]);
    let venueId = venus[0] && venus[0].id;
    if (!venueId) {
      const slug = fiche.identifiant.replace(/\./g, '-');
      venueId = (await pool.query(
        `INSERT INTO venues (owner_id, name, slug, venue_type, city, address, phone, status, theme, description)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'active',$8,$9) RETURNING id`,
        [utilisateur.id, fiche.nom, slug, fiche.type, fiche.ville, fiche.adresse, fiche.telephone, fiche.theme,
          fiche.type === 'restaurant' ? 'Cuisine ivoirienne, service en salle.' : 'Grillades au feu de bois, ambiance maquis.'])).rows[0].id;
    }
    await pool.query('UPDATE venues SET status = $2, theme = $3 WHERE id = $1', [venueId, 'active', fiche.theme]);

    // Rattachement du propriétaire à son établissement. Sans cette ligne, le compte existe mais
    // n'est rattaché à rien : /api/admin/merchants ne le liste pas (jointure sur venues.owner_id
    // pour la liste, venue_members pour les droits) et la recette devient impossible.
    await pool.query(
      `INSERT INTO venue_members (venue_id, user_id, role_code, status, joined_at)
       VALUES ($1,$2,'merchant','active',now())
       ON CONFLICT (venue_id, user_id) DO NOTHING`, [venueId, utilisateur.id]);

    // Tables + QR réels (ils servent aussi au menu public).
    for (let numero = 1; numero <= 4; numero += 1) {
      const { rows: table } = await pool.query(
        `INSERT INTO service_points (venue_id, label, number) VALUES ($1,$2,$3)
         ON CONFLICT DO NOTHING RETURNING id`, [venueId, `Table ${numero}`, numero]);
      if (table[0]) {
        // Phase 4 : plus de code prédictible (« baobab012026 »). Un code public est un
        // identifiant opaque de 10 caractères, tiré au hasard, comme en production.
        const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789';
        const code = Array.from(require('crypto').randomBytes(10), (octet) => alphabet[octet % alphabet.length]).join('');
        await pool.query(
          `INSERT INTO qr_codes (venue_id, service_point_id, public_code, kind, label)
           VALUES ($1,$2,$3,'table',$4) ON CONFLICT DO NOTHING`,
          [venueId, table[0].id, code, `Table ${numero}`]);
      }
    }

    for (const [nomCategorie, produits] of fiche.categories) {
      const { rows: deja } = await pool.query(
        'SELECT id FROM categories WHERE venue_id = $1 AND lower(name) = lower($2) AND deleted_at IS NULL', [venueId, nomCategorie]);
      let categorieId = deja[0] && deja[0].id;
      if (!categorieId) {
        const { rows } = await pool.query(
          'INSERT INTO categories (venue_id, name, position) VALUES ($1,$2,$3) RETURNING id',
          [venueId, nomCategorie, fiche.categories.findIndex(([n]) => n === nomCategorie) * 10 + 10]);
        categorieId = rows[0].id;
      }
      for (const [nom, prix] of produits) {
        const { rowCount } = await pool.query(
          'SELECT 1 FROM products WHERE venue_id = $1 AND lower(name) = lower($2) AND deleted_at IS NULL', [venueId, nom]);
        if (!rowCount) {
          await pool.query(
            'INSERT INTO products (venue_id, category_id, name, price_xof, position) VALUES ($1,$2,$3,$4,$5)',
            [venueId, categorieId, nom, prix, produits.findIndex(([n]) => n === nom) * 10 + 10]);
        }
      }
    }
    console.log(`✔ ${fiche.nom} — connexion : ${fiche.identifiant}`);
  }
  console.log(`\nMot de passe des deux comptes de démonstration : ${MOT_DE_PASSE}`);
  await pool.end();
}

main().catch((erreur) => { console.error(erreur); process.exit(1); });
