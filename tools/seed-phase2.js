'use strict';

// Jeu de données de la PHASE 2 : comptes de test réels pour valider l'administration.
// Refusé en production. Toutes les données sont fictives.
//
//   admin@…        administrateur général (compte principal protégé)
//   gestion.complet  gestionnaire avec TOUTES les permissions délégables
//   gestion.limite   gestionnaire avec 3 permissions seulement (commerçants : consultation + validation, QR)
//   gestion.sansdroit gestionnaire sans aucune permission
//   commerçants : un validé, un en attente, un suspendu, un refusé (pour tester tous les états)

const config = require('../src/config');
const { createPool } = require('../src/db/pool');
const { hashPassword } = require('../src/modules/security/passwords');

const MOT_DE_PASSE = process.env.DEMO_PASSWORD || 'Demo-MikeDigital-2026!';

const COMPLETES = [
  'merchants.view', 'merchants.validate', 'merchants.refuse', 'merchants.suspend', 'merchants.archive',
  'managers.view', 'managers.create', 'managers.edit', 'managers.suspend', 'managers.permissions',
  'qr.view_all', 'stats.view_platform', 'announcements.manage', 'audit.view', 'support.manage',
  'settings.branding', 'settings.general',
];
const LIMITEES = ['merchants.view', 'merchants.validate', 'qr.view_all'];

async function creer(client, { email, username, displayName, phone = '', admin = false, role, statut = 'active', permissions = [] }) {
  const hash = await hashPassword(MOT_DE_PASSE);
  let user = (await client.query('SELECT id FROM users WHERE username = $1 AND deleted_at IS NULL', [username])).rows[0];
  if (!user) {
    user = (await client.query(
      `INSERT INTO users (email, username, display_name, phone, password_hash, status, must_change_password, is_platform_admin, email_verified_at)
       VALUES ($1,$2,$3,$4,$5,$6,false,$7, now()) RETURNING id`,
      [email, username, displayName, phone, hash, statut, admin])).rows[0];
  }
  if (role) {
    await client.query('INSERT INTO user_roles (user_id, role_code) VALUES ($1,$2) ON CONFLICT DO NOTHING', [user.id, role]);
  }
  if (admin) {
    await client.query('INSERT INTO platform_owners (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [user.id]);
  }
  for (const permission of permissions) {
    await client.query(
      `INSERT INTO user_permissions (user_id, permission_code, allowed, reason) VALUES ($1,$2,true,'Jeu de test phase 2')
       ON CONFLICT (user_id, permission_code) DO UPDATE SET allowed = true`, [user.id, permission]);
  }
  return user.id;
}

async function seed(pool) {
  if (config.production) throw new Error('Le jeu de test ne s’exécute jamais en production.');
  const client = await pool.connect();
  const ids = {};
  try {
    await client.query('BEGIN');

    ids.admin = await creer(client, { email: 'admin@mikedigital.test', username: 'admin', displayName: 'Awa Traoré (PDG)',
      phone: '+225 07 00 00 00 01', admin: true, role: 'platform_admin' });
    ids.complet = await creer(client, { email: 'gestion.complet@mikedigital.test', username: 'gestion.complet',
      displayName: 'Koffi Gestionnaire', phone: '+225 07 00 00 00 02', role: 'platform_manager', permissions: COMPLETES });
    ids.limite = await creer(client, { email: 'gestion.limite@mikedigital.test', username: 'gestion.limite',
      displayName: 'Fatou Assistante', phone: '+225 07 00 00 00 03', role: 'platform_manager', permissions: LIMITEES });
    ids.sansdroit = await creer(client, { email: 'gestion.vide@mikedigital.test', username: 'gestion.vide',
      displayName: 'Yao Sans-Droit', role: 'platform_manager', permissions: [] });

    // ---------------------------------------------------------------- commerçants dans tous les états
    const commercants = [
      { cle: 'actif', displayName: 'Awa Koné', username: 'baobab', email: 'baobab@mikedigital.test', statut: 'active',
        etablissement: { nom: 'Maquis Le Baobab', ville: 'Abidjan', slug: 'maquis-le-baobab' } },
      { cle: 'attente', displayName: 'Ibrahim Diallo', username: 'diallo', email: 'diallo@mikedigital.test', statut: 'pending',
        etablissement: { nom: 'Chez Ibrahim', ville: 'Bouaké', slug: 'chez-ibrahim' } },
      { cle: 'suspendu', displayName: 'Mariam Bamba', username: 'mariam', email: 'mariam@mikedigital.test', statut: 'suspended',
        motif: 'Impayé de l’abonnement (jeu de test)', etablissement: { nom: 'Maquis Mariam', ville: 'Yamoussoukro', slug: 'maquis-mariam' } },
      { cle: 'refuse', displayName: 'Serge Kipré', username: 'serge', email: 'serge@mikedigital.test', statut: 'refused',
        motif: 'Documents d’établissement manquants (jeu de test)', etablissement: { nom: 'Kipré Grill', ville: 'Abidjan', slug: 'kipre-grill' } },
    ];

    for (const commercant of commercants) {
      const hash = await hashPassword(MOT_DE_PASSE);
      let utilisateur = (await client.query('SELECT id FROM users WHERE username = $1', [commercant.username])).rows[0];
      if (!utilisateur) {
        utilisateur = (await client.query(
          `INSERT INTO users (email, username, display_name, phone, password_hash, status, status_reason, must_change_password, email_verified_at)
           VALUES ($1,$2,$3,'',$4,$5,$6,false, now()) RETURNING id`,
          [commercant.email, commercant.username, commercant.displayName, hash, commercant.statut, commercant.motif || ''])).rows[0];
        await client.query(`INSERT INTO user_roles (user_id, role_code) VALUES ($1,'merchant')`, [utilisateur.id]);
      }
      ids[commercant.cle] = utilisateur.id;

      let venue = (await client.query('SELECT id FROM venues WHERE slug = $1', [commercant.etablissement.slug])).rows[0];
      if (!venue) {
        venue = (await client.query(
          `INSERT INTO venues (owner_id, name, slug, venue_type, city, status, phone)
           VALUES ($1,$2,$3,'maquis',$4,$5,'') RETURNING id`,
          [utilisateur.id, commercant.etablissement.nom, commercant.etablissement.slug, commercant.etablissement.ville,
            commercant.statut === 'active' ? 'active' : 'pending'])).rows[0];

        // Catalogue et tables pour l'établissement actif : de quoi produire de vrais scans et commandes.
        const categorie = (await client.query(
          `INSERT INTO categories (venue_id, name, position) VALUES ($1,'Plats',1) RETURNING id`, [venue.id])).rows[0];
        const produits = commercant.cle === 'actif'
          ? [['Poulet braisé', 4500], ['Attiéké poisson', 3500], ['Bière Flag', 1500]]
          : [['Plat du jour', 3000]];
        for (const [nom, prix] of produits) {
          await client.query(`INSERT INTO products (venue_id, category_id, name, price_xof) VALUES ($1,$2,$3,$4)`,
            [venue.id, categorie.id, nom, prix]);
        }
        for (let numero = 1; numero <= (commercant.cle === 'actif' ? 4 : 1); numero += 1) {
          const table = (await client.query(
            `INSERT INTO service_points (venue_id, kind, label, number) VALUES ($1,'table',$2,$3) RETURNING id`,
            [venue.id, `Table ${numero}`, numero])).rows[0];
          const code = `${commercant.etablissement.slug.replace(/-/g, '').slice(0, 6)}${numero}${Math.random().toString(36).slice(2, 5)}`;
          await client.query(
            `INSERT INTO qr_codes (venue_id, service_point_id, public_code, kind, label) VALUES ($1,$2,$3,'table',$4)`,
            [venue.id, table.id, code, `Table ${numero}`]);
        }
      }
      ids[`venue_${commercant.cle}`] = venue.id;
    }

    await client.query('COMMIT');

    // ---------------------------------------------------------------- activité réelle : scans et commandes
    const pool2 = pool;
    const venueActif = ids.venue_actif;
    const qr = (await pool2.query('SELECT id, public_code FROM qr_codes WHERE venue_id = $1 ORDER BY public_code LIMIT 4', [venueActif])).rows;
    // 12 visiteurs uniques sur les 7 derniers jours + quelques rechargements (ne comptent pas).
    // 12 visiteurs distincts (1 scan chacun) + 5 rechargements du même visiteur sur le premier QR.
    for (let i = 0; i < 12; i += 1) {
      const cible = qr[i % qr.length];
      const quand = new Date(Date.now() - (i % 7) * 86400000 - i * 60000);
      await pool2.query(
        `INSERT INTO qr_scans (qr_code_id, venue_id, visitor_key, scanned_at)
         VALUES ($1::uuid,$2::uuid,$3::text,$4::timestamptz) ON CONFLICT DO NOTHING`,
        [cible.id, venueActif, `visiteur-${i}-${cible.id.slice(0, 6)}`, quand]);
    }
    const premier = qr[0];
    for (let i = 0; i < 5; i += 1) {
      await pool2.query(
        `INSERT INTO qr_scans (qr_code_id, venue_id, visitor_key, is_repeat, scanned_at)
         VALUES ($1::uuid,$2::uuid,$3::text,true,$4::timestamptz) ON CONFLICT DO NOTHING`,
        [premier.id, venueActif, `visiteur-0-${premier.id.slice(0, 6)}`, new Date(Date.now() - i * 3600000)]);
    }
    await pool2.query(`UPDATE qr_codes SET scan_count = (SELECT count(*) FROM qr_scans s WHERE s.qr_code_id = qr_codes.id)`);

    const produits = (await pool2.query('SELECT id, name, price_xof FROM products WHERE venue_id = $1 ORDER BY price_xof DESC', [venueActif])).rows;
    const etats = ['pending', 'pending', 'confirmed', 'preparing', 'served', 'completed', 'completed', 'completed', 'cancelled'];
    for (let i = 0; i < etats.length; i += 1) {
      const statut = etats[i];
      const produit = produits[i % produits.length];
      const quand = new Date(Date.now() - i * 5400000);
      const table = (await pool2.query('SELECT id FROM service_points WHERE venue_id = $1 ORDER BY number LIMIT 1', [venueActif])).rows[0];
      const commande = (await pool2.query(
        `INSERT INTO orders (venue_id, reference, idempotency_key, service_point_id, customer_name, status,
                             subtotal_xof, total_xof, payment_status, created_at)
         VALUES ($1::uuid,$2::text,$3::text,$4::uuid,$5::text,$6::text,$7::bigint,$7::bigint,$8::text,$9::timestamptz)
         RETURNING id`,
        [venueActif, `C-SEED-${String(i + 1).padStart(3, '0')}`, `seed-phase2-${i}`, table.id, `Client ${i + 1}`, statut,
          produit.price_xof, statut === 'completed' ? 'paid' : 'unpaid', quand])).rows[0];
      await pool2.query(
        `INSERT INTO order_items (order_id, product_id, product_name, unit_price_xof, quantity, line_total_xof)
         VALUES ($1::uuid,$2::uuid,$3::text,$4::bigint,1,$4::bigint)`, [commande.id, produit.id, produit.name, produit.price_xof]);
      if (statut === 'completed') {
        await pool2.query(
          `INSERT INTO payments (venue_id, order_id, amount_xof, method, status, confirmed_at, created_at)
           VALUES ($1::uuid,$2::uuid,$3::bigint,'cash','confirmed',$4::timestamptz,$4::timestamptz)`,
          [venueActif, commande.id, produit.price_xof, quand]);
      }
    }

    // ---------------------------------------------------------------- annonces de démonstration
    const adminId = ids.admin;
    const annonce = (await pool2.query(
      `INSERT INTO announcements (title, body, audience, status, published_at, created_by)
       VALUES ('Bienvenue sur la nouvelle plateforme','Votre espace administration est en ligne. Signalez toute anomalie à l’équipe.',
               'merchants','published', now(), $1) RETURNING id`, [adminId])).rows[0];
    await pool2.query(
      `INSERT INTO announcements (title, body, audience, status, published_at, expires_at, created_by)
       VALUES ('Maintenance planifiée','Une intervention est prévue dimanche de 2 h à 4 h. Les commandes resteront disponibles.',
               'managers','published', now(), now() + interval '21 days', $1)`, [adminId]);
    await pool2.query(`INSERT INTO announcement_reads (announcement_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [annonce.id, ids.actif]);

    return ids;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) { /* déjà terminée */ }
    throw error;
  } finally { client.release(); }
}

if (require.main === module) {
  const pool = createPool();
  seed(pool).then((ids) => { console.log('Comptes de test phase 2 prêts :', Object.keys(ids).length, 'identifiants'); })
    .catch((error) => { console.error(error.message); process.exitCode = 1; })
    .finally(() => pool.end());
}

module.exports = { seed, MOT_DE_PASSE, COMPLETES, LIMITEES };
