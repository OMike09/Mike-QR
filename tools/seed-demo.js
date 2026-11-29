'use strict';

// Crée un jeu de données de DÉMONSTRATION dans la base de développement uniquement
// (refus explicite en production). Deux établissements cloisonnés, pour prouver l'isolation.

const config = require('../src/config');
const { createPool } = require('../src/db/pool');
const { hashPassword } = require('../src/modules/security/passwords');

const DEMO = {
  password: process.env.DEMO_PASSWORD || 'Demo-MikeDigital-2026!',
  pdg: { email: 'pdg@mikedigital.test', username: 'pdg', displayName: 'PDG MikeDigital' },
  manager: { email: 'gestion@mikedigital.test', username: 'gestion', displayName: 'Gestionnaire Plateforme' },
  merchantA: { email: 'baobab@mikedigital.test', username: 'baobab', displayName: 'Awa Koné' },
  merchantB: { email: 'lagune@mikedigital.test', username: 'lagune', displayName: 'Koffi Lagune' },
  staffA: { email: 'awa.serveuse@mikedigital.test', username: 'awa.serveuse', displayName: 'Awa Serveuse' },
};

async function seed(pool, options = {}) {
  if (config.production && !options.force) throw new Error('Le jeu de démonstration ne s’exécute jamais en production.');
  const hash = await hashPassword(DEMO.password);
  const client = await pool.connect();
  const ids = {};
  try {
    await client.query('BEGIN');
    const upsertUser = async ({ email, username, displayName }, { admin = false } = {}) => {
      // Un compte peut déjà exister sous le même identifiant sans e-mail (compte créé à la main) :
      // on le retrouve par e-mail OU par identifiant, sinon l'insertion violerait l'unicité.
      const existing = await client.query(
        `SELECT id FROM users WHERE deleted_at IS NULL AND (lower(email) = lower($1) OR lower(username) = lower($2))`,
        [email, username]);
      if (existing.rowCount) {
        await client.query(
          `UPDATE users SET display_name = $2, password_hash = $3, status = $4, is_platform_admin = $5,
                  email = COALESCE(NULLIF(email, ''), $6), email_verified_at = COALESCE(email_verified_at, now())
            WHERE id = $1`,
          [existing.rows[0].id, displayName, hash, 'active', admin, email]);
        return existing.rows[0].id;
      }
      const { rows } = await client.query(
        `INSERT INTO users (email, username, display_name, password_hash, status, must_change_password, is_platform_admin, email_verified_at)
         VALUES ($1,$2,$3,$4,'active',false,$5, now()) RETURNING id`, [email, username, displayName, hash, admin]);
      return rows[0].id;
    };
    // granted_by reste NULL ici : le jeu de démonstration n'a pas d'acteur humain à l'origine.
    const grant = async (userId, role) => client.query(
      'INSERT INTO user_roles (user_id, role_code) VALUES ($1,$2) ON CONFLICT DO NOTHING', [userId, role]);

    ids.pdg = await upsertUser(DEMO.pdg, { admin: true });
    ids.manager = await upsertUser(DEMO.manager);
    await grant(ids.manager, 'platform_manager');
    ids.merchantA = await upsertUser(DEMO.merchantA);
    await grant(ids.merchantA, 'merchant');
    ids.merchantB = await upsertUser(DEMO.merchantB);
    await grant(ids.merchantB, 'merchant');
    ids.staffA = await upsertUser(DEMO.staffA);
    await grant(ids.staffA, 'waitress');

    const venue = async (ownerId, name, slug, type) => {
      const existing = await client.query('SELECT id FROM venues WHERE slug = $1 AND deleted_at IS NULL', [slug]);
      if (existing.rowCount) return existing.rows[0].id;
      const { rows } = await client.query(
        `INSERT INTO venues (owner_id, name, slug, venue_type, city) VALUES ($1,$2,$3,$4,'Abidjan') RETURNING id`,
        [ownerId, name, slug, type]);
      return rows[0].id;
    };
    ids.venueA = await venue(ids.merchantA, 'Maquis Le Baobab', 'maquis-le-baobab', 'maquis');
    ids.venueB = await venue(ids.merchantB, 'Bar La Lagune', 'bar-la-lagune', 'bar');

    await client.query(`INSERT INTO venue_members (venue_id, user_id, role_code, status, employee_code, joined_at)
                        VALUES ($1,$2,'waitress','active','Serveuse 1', now()) ON CONFLICT (venue_id, user_id) DO NOTHING`, [ids.venueA, ids.staffA]);

    const category = async (venueId, name, position) => {
      const existing = await client.query('SELECT id FROM categories WHERE venue_id = $1 AND lower(name) = lower($2) AND deleted_at IS NULL', [venueId, name]);
      if (existing.rowCount) return existing.rows[0].id;
      return (await client.query('INSERT INTO categories (venue_id, name, position) VALUES ($1,$2,$3) RETURNING id', [venueId, name, position])).rows[0].id;
    };

    const catA = await category(ids.venueA, 'Plats', 1);
    await category(ids.venueA, 'Boissons', 2);
    const catB = await category(ids.venueB, 'Boissons', 1);

    const product = async (venueId, categoryId, name, price) => {
      const existing = await client.query('SELECT id FROM products WHERE venue_id = $1 AND lower(name) = lower($2) AND deleted_at IS NULL', [venueId, name]);
      if (existing.rowCount) return client.query('UPDATE products SET price_xof = $2 WHERE id = $1', [existing.rows[0].id, price]);
      return client.query('INSERT INTO products (venue_id, category_id, name, price_xof) VALUES ($1,$2,$3,$4)', [venueId, categoryId, name, price]);
    };
    await product(ids.venueA, catA, 'Poulet braisé', 4500);
    await product(ids.venueA, catA, 'Attiéké poisson', 3500);
    await product(ids.venueB, catB, 'Bière Flag', 1500);

    for (let i = 1; i <= 4; i += 1) {
      const exists = await client.query("SELECT 1 FROM service_points WHERE venue_id=$1 AND kind='table' AND number=$2 AND deleted_at IS NULL", [ids.venueA, i]);
      if (!exists.rowCount) await client.query("INSERT INTO service_points (venue_id, kind, label, number) VALUES ($1,'table',$2,$3)", [ids.venueA, `Table ${i}`, i]);
    }
    await client.query('COMMIT');
    return ids;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    throw error;
  } finally { client.release(); }
}

if (require.main === module) {
  const pool = createPool();
  seed(pool)
    .then((ids) => console.log('Démonstration créée :', ids))
    .catch((error) => { console.error(error.message); process.exitCode = 1; })
    .finally(() => pool.end());
}

module.exports = { seed, DEMO };
