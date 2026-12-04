'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const webpush = require('web-push');
const { query, execSql } = require('./pool');
const { hashPassword, generateOrderCode } = require('../lib/crypto-auth');

const MIGRATIONS = [
  { version: 37, file: '037_sauvegardes_historiques.sql', name: 'sauvegardes_historiques_v070' },
  { version: 38, file: '038_commandes_8chars_et_encaissement_auto.sql', name: 'commandes_8chars_et_encaissement_auto' },
  { version: 39, file: '039_messagerie_interne_temps_reel.sql', name: 'messagerie_interne_temps_reel' },
  { version: 40, file: '040_consignations_code_unique.sql', name: 'consignations_code_unique' },
  { version: 41, file: '041_stocks_reserve_et_depenses.sql', name: 'stocks_reserve_et_depenses' },
  { version: 42, file: '042_fournisseurs_offres_et_livraisons.sql', name: 'fournisseurs_offres_et_livraisons' },
  { version: 43, file: '043_attributions_tables_serveurs.sql', name: 'attributions_tables_serveurs' },
  { version: 44, file: '044_push_pwa_et_police_client.sql', name: 'push_pwa_et_police_client' },
];

const EXPECTED_MIGRATION_VERSION = 44;

async function tableExists(tableName) {
  const res = await query(
    `SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = $1 LIMIT 1`,
    [tableName]
  );
  return res.rows.length > 0;
}

async function backupLegacyDataNonDestructive() {
  const legacyTables = [
    'consignment_types',
    'consignment_deposits',
    'consignment_transactions',
    'consignments',
    'suppliers',
    'purchase_orders',
    'purchase_order_items',
    'stock_movements',
    'announcements',
    'announcement_campaigns',
    'table_assignments',
  ];

  let backedUpRows = 0;
  for (const tbl of legacyTables) {
    if (!(await tableExists(tbl))) continue;
    try {
      const rowsRes = await query(`SELECT * FROM "${tbl}" LIMIT 5000`);
      for (const row of rowsRes.rows) {
        const rawId = row.id || crypto.createHash('sha1').update(JSON.stringify(row)).digest('hex').slice(0, 16);
        const snapId = `${tbl}:${rawId}`;
        const ins = await query(
          `INSERT INTO backup_v070_snapshots (id, source_table, row_data)
           VALUES ($1, $2, $3::jsonb)
           ON CONFLICT (id) DO NOTHING`,
          [snapId, tbl, JSON.stringify(row)]
        );
        backedUpRows += ins.rowCount || 0;
      }
    } catch (_) {
      // Ne jamais interrompre la migration si une ancienne table a une structure exotique
    }
  }

  // Migrer sans destruction les anciens fournisseurs locaux éventuels vers supplier_profiles + supplier_venue_links
  if (await tableExists('suppliers')) {
    try {
      const supRes = await query(`SELECT * FROM suppliers`);
      for (const s of supRes.rows) {
        const supId = `sup-legacy-${s.id}`;
        await query(
          `INSERT INTO supplier_profiles (id, company_name, contact_name, phone, email, commercial_info, status, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, COALESCE($8, NOW()))
           ON CONFLICT (id) DO NOTHING`,
          [
            supId,
            s.name || 'Fournisseur Historique',
            s.contact || s.name || 'Responsable',
            s.phone || '00000000',
            s.email || null,
            s.notes || null,
            s.status === 'archived' ? 'suspended' : 'active',
            s.created_at || null,
          ]
        );
        if (s.venue_id) {
          await query(
            `INSERT INTO supplier_venue_links (supplier_id, venue_id, share_remaining_stock, status)
             VALUES ($1, $2, FALSE, 'active')
             ON CONFLICT (supplier_id, venue_id) DO NOTHING`,
            [supId, String(s.venue_id)]
          );
        }
      }
    } catch (_) { /* facultatif */ }
  }

  // Migrer sans destruction les attributions de tables simples existantes
  try {
    const spRes = await query(
      `SELECT sp.id, sp.venue_id, sp.assigned_user_id, u.display_name, u.role
       FROM service_points sp
       LEFT JOIN users u ON u.id::text = sp.assigned_user_id::text
       WHERE sp.assigned_user_id IS NOT NULL`
    );
    for (const sp of spRes.rows) {
      await query(
        `INSERT INTO table_server_assignments (id, venue_id, service_point_id, user_id, user_display_name, role_code, note, is_active)
         SELECT $1, $2, $3, $4, $5, $6, 'Attribution historique migrée', TRUE
         WHERE NOT EXISTS (
           SELECT 1 FROM table_server_assignments
           WHERE service_point_id = $3 AND user_id = $4 AND is_active = TRUE
         )`,
        [
          `tsa-mig-${sp.id}-${sp.assigned_user_id}`,
          String(sp.venue_id),
          String(sp.id),
          String(sp.assigned_user_id),
          sp.display_name || 'Serveur',
          sp.role || 'waiter',
        ]
      );
    }
  } catch (_) { /* facultatif */ }

  return backedUpRows;
}

async function ensureDefaultSettings() {
  let vapid = {
    publicKey: process.env.VAPID_PUBLIC_KEY || '',
    privateKey: process.env.VAPID_PRIVATE_KEY || '',
  };
  if (!vapid.publicKey || !vapid.privateKey) {
    const existing = await query(`SELECT value FROM settings WHERE key = 'vapid.keys' LIMIT 1`);
    if (existing.rows.length && existing.rows[0].value?.publicKey) {
      vapid = existing.rows[0].value;
    } else {
      vapid = webpush.generateVAPIDKeys();
    }
  }

  const defaults = {
    'brand.name': 'MikeDigital',
    'brand.logo_url': '/icons/icone.svg',
    'brand.accent_color': '#0F766E',
    'brand.background_color': '#F5F7F4',
    'brand.price_color': '#eb0f0f',
    'brand.surface_color': '#FFFFFF',
    'brand.text_color': '#1F2937',
    'brand.heading_color': '#123C32',
    'brand.notification_color': '#D6A84F',
    'brand.charte_version': 9,
    'commerce.price_style': 'rouge_italique',
    'commerce.currency': 'XOF',
    'contact.email': 'contact@mikedigital.com',
    'contact.phone': '+225 07 00 00 00 00',
    'contact.address': 'Bouaké, Côte d’Ivoire',
    'client.font_size_px': 20,
    'client.default_font_size_px': 20,
    'stock.low_threshold_default': 5,
    'stock.warning_threshold_default': 2,
    'stock.allow_custom_messages': true,
    'stock.alert_staff_at_zero': true,
    'stock.quantity_color': '#dc2626',
    'stock.quantity_size': 'large',
    'stock.quantity_style': 'bold',
    'features.stock_visible': true,
    'features.realtime_orders': true,
    'orders.stock_visible_default': true,
    'orders.phone_required': true,
    'orders.sound_enabled': true,
    'orders.allow_berth_table': true,
    'consignments.allow_partial_withdrawal': true,
    'consignments.default_expiry_days': 30,
    'consignments.max_attempts': 5,
    'consignments.lock_minutes': 15,
    'security.session_idle_minutes': 240,
    'security.session_max_hours': 72,
    'security.max_login_attempts': 5,
    'security.lock_minutes': 15,
    'dashboard.merchant_cash_visible': true,
    'dashboard.merchant_cash_color': '#0F766E',
    'dashboard.merchant_cash_size': 'large',
    'dashboard.merchant_cash_style': 'bold',
    'vapid.keys': vapid,
    'interfaces.apparence': {
      global: {
        couleurs: {
          accent_color: '#0F766E',
          background_color: '#F5F7F4',
          surface_color: '#FFFFFF',
          text_color: '#1F2937',
          heading_color: '#123C32',
          notification_color: '#D6A84F',
          price_color: '#eb0f0f',
        },
        formes: {
          police: 'sans',
          taille_texte: 'grande',
          font_size_px: 20,
          boutons: 'arrondis',
          cartes: 'ombrées',
          bordures: 'fine',
          menu: 'sombre',
          notifications: 'pastille',
          statuts: 'pastilles',
        },
        forcees: [],
      },
      client: {
        couleurs: {
          accent_color: '#0F766E',
          background_color: '#F5F7F4',
          surface_color: '#FFFFFF',
          text_color: '#1F2937',
          heading_color: '#123C32',
          notification_color: '#D6A84F',
          price_color: '#eb0f0f',
        },
        formes: {
          police: 'sans',
          taille_texte: 'grande',
          font_size_px: 20,
          boutons: 'arrondis',
          cartes: 'ombrées',
          bordures: 'fine',
          menu: 'sombre',
          notifications: 'pastille',
          statuts: 'pastilles',
        },
        forcees: [],
      },
    },
  };

  for (const [key, val] of Object.entries(defaults)) {
    await query(
      `INSERT INTO settings (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO NOTHING`,
      [key, JSON.stringify(val)]
    );
  }
}

async function seedIfEmpty() {
  const countRes = await query(`SELECT COUNT(*)::int AS total FROM users`);
  if ((countRes.rows[0]?.total || 0) > 0) {
    return { seeded: false };
  }

  const adminPass = process.env.ADMIN_INITIAL_PASSWORD || 'MikeDigital@2026!';
  const passHash = await hashPassword(adminPass);

  const pdgId = 'usr-pdg-001';
  const managerId = 'usr-mgr-001';
  const merchantId = 'usr-mer-001';
  const gerantId = 'usr-ger-001';
  const serveuseId = 'usr-srv-001';
  const serveurId = 'usr-srv-002';
  const supplierUserId = 'usr-sup-001';
  const venueId = 'ven-baobab-001';
  const supplierId = 'sup-bouake-001';

  // 1. Comptes initiaux (uniquement sur base neuve vide)
  await query(
    `INSERT INTO users (id, username, email, phone, whatsapp, display_name, password_hash, role, is_platform_admin, status, venue_id, employee_code)
     VALUES
       ($1, 'pdg', 'pdg@mikedigital.com', '+2250700000001', '+2250700000001', 'PDG MikeDigital', $8, 'admin', TRUE, 'active', NULL, NULL),
       ($2, 'gestionnaire', 'gestionnaire@mikedigital.com', '+2250700000002', '+2250700000002', 'Kouadio Marc (Gestionnaire)', $8, 'manager', FALSE, 'active', NULL, NULL),
       ($3, 'baobab', 'marchand@mikedigital.com', '+2250708112233', '+2250708112233', 'Konan Yao (Marchand)', $8, 'merchant', FALSE, 'active', $9, 'DIR-01'),
       ($4, 'gerant.baobab', 'gerant@mikedigital.com', '+2250708112234', '+2250708112234', 'Bamba Fatou (Gérante Générale)', $8, 'general_manager', FALSE, 'active', $9, 'GER-01'),
       ($5, 'serveuse.awa', 'awa@mikedigital.com', '+2250708112235', '+2250708112235', 'Awa Touré', $8, 'waitress', FALSE, 'active', $9, 'SRV-01'),
       ($6, 'serveur.koffi', 'koffi@mikedigital.com', '+2250708112236', '+2250708112236', 'Koffi Jean', $8, 'waiter', FALSE, 'active', $9, 'SRV-02'),
       ($7, 'fournisseur.bouake', 'fournisseur@mikedigital.com', '+2250709445566', '+2250709445566', 'Soro Ibrahim (Boissons Bouaké)', $8, 'supplier', FALSE, 'active', NULL, NULL)`,
    [pdgId, managerId, merchantId, gerantId, serveuseId, serveurId, supplierUserId, passHash, venueId]
  );

  // Permissions du Gestionnaire
  const mgrPerms = [
    'stats.view_platform', 'merchants.view', 'merchants.validate', 'accounts.view',
    'qr.view_all', 'announcements.manage', 'audit.view', 'messages.manage', 'suppliers.view',
  ];
  for (const perm of mgrPerms) {
    await query(
      `INSERT INTO user_permissions (user_id, permission_code, granted) VALUES ($1, $2, TRUE) ON CONFLICT DO NOTHING`,
      [managerId, perm]
    );
  }

  // Établissement principal à Bouaké
  await query(
    `INSERT INTO venues (id, slug, name, venue_type, city, address, phone, email, description, owner_user_id, manager_user_id, status)
     VALUES ($1, 'maquis-le-baobab', 'Maquis Le Baobab', 'maquis', 'Bouaké', 'Quartier Commerce, Bouaké', '+225 07 08 11 22 33', 'contact@baobab.ci',
             'Grillades au feu de bois, bières fraîches et spécialités ivoiriennes à Bouaké.', $2, $3, 'active')`,
    [venueId, merchantId, managerId]
  );

  await query(
    `INSERT INTO manager_venues (manager_user_id, venue_id, assigned_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
    [managerId, venueId, pdgId]
  );

  // Catégories & Produits initiaux
  await query(
    `INSERT INTO categories (id, venue_id, name, description, sort_order, is_active) VALUES
       ('cat-bieres', $1, 'Bières et Boissons', 'Servies bien glacées', 1, TRUE),
       ('cat-grillades', $1, 'Grillades Maison', 'Braisées minute au charbon', 2, TRUE)`,
    [venueId]
  );

  await query(
    `INSERT INTO products (id, venue_id, category_id, name, description, price_xof, is_available, track_stock, stock_quantity, reserve_quantity, unit_label)
     VALUES
       ('prd-biere66', $1, 'cat-bieres', 'Bière Bock 66 cl', 'Bouteille glacée 66 cl', 1000, TRUE, TRUE, 30, 70, 'bouteille'),
       ('prd-youki', $1, 'cat-bieres', 'Youki Cocktail 50 cl', 'Boisson gazeuse fruitée', 600, TRUE, TRUE, 24, 48, 'bouteille'),
       ('prd-poulet', $1, 'cat-grillades', 'Poulet Braisé Entier', 'Servi avec attiéké, alloco et piment maison', 4500, TRUE, TRUE, 15, 10, 'plat'),
       ('prd-poisson', $1, 'cat-grillades', 'Carpe Braisée Moyenne', 'Carpe fraîche braisée et attiéké', 3500, TRUE, FALSE, 0, 0, 'plat')`,
    [venueId]
  );

  // Tables 01 à 05 + QR codes actifs + attributions initiales (Serveuse Awa : 01 & 04 ; Serveur Koffi : 02, 03 & 05)
  for (let n = 1; n <= 5; n += 1) {
    const tblId = `tbl-baobab-0${n}`;
    const label = `TABLE 0${n}`;
    const assignedId = (n === 1 || n === 4) ? serveuseId : serveurId;
    const assignedName = (n === 1 || n === 4) ? 'Awa Touré' : 'Koffi Jean';
    const assignedRole = (n === 1 || n === 4) ? 'waitress' : 'waiter';
    await query(
      `INSERT INTO service_points (id, venue_id, table_number, label, zone, capacity, status, is_active, assigned_user_id)
       VALUES ($1, $2, $3, $4, 'Salle Principale', 4, 'free', TRUE, $5)`,
      [tblId, venueId, n, label, assignedId]
    );
    await query(
      `INSERT INTO qr_codes (id, venue_id, service_point_id, kind, public_code, is_active, created_by)
       VALUES ($1, $2, $3, 'table', $4, TRUE, $5)`,
      [`qr-tbl-0${n}`, venueId, tblId, `BAOBAB-T0${n}`, merchantId]
    );
    await query(
      `INSERT INTO table_server_assignments (id, venue_id, service_point_id, user_id, user_display_name, role_code, note, assigned_by_user_id, assigned_by_name, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, 'Attribution de service initiale', $7, 'Konan Yao (Marchand)', TRUE)`,
      [`tsa-init-0${n}`, venueId, tblId, assignedId, assignedName, assignedRole, merchantId]
    );
  }

  // QR Public de l'établissement
  await query(
    `INSERT INTO qr_codes (id, venue_id, service_point_id, kind, public_code, is_active, created_by)
     VALUES ('qr-public-baobab', $1, NULL, 'venue_public', 'BAOBAB-MENU', TRUE, $2)`,
    [venueId, merchantId]
  );

  // Profil Fournisseur associé à l'établissement
  await query(
    `INSERT INTO supplier_profiles (id, user_id, company_name, contact_name, phone, whatsapp, email, address, city, product_categories, commercial_info, status, created_by)
     VALUES ($1, $2, 'Distribution Boissons Bouaké SARL', 'Soro Ibrahim', '+225 07 09 44 55 66', '+2250709445566',
             'fournisseur@mikedigital.com', 'Zone Industrielle, Route de Gonfreville', 'Bouaké',
             '["Boissons","Bouteilles","Casiers","Packs","Emballages"]'::jsonb,
             'Livraison sous 24h sur Bouaké et environs — Casiers et boissons en gros.', 'active', $3)`,
    [supplierId, supplierUserId, pdgId]
  );

  await query(
    `INSERT INTO supplier_venue_links (supplier_id, venue_id, share_remaining_stock, status, linked_by)
     VALUES ($1, $2, TRUE, 'active', $3)`,
    [supplierId, venueId, pdgId]
  );

  // Rétro-remplir tout ancien numéro de commande sans order_code éventuel
  const ordersNoCode = await query(`SELECT id FROM orders WHERE order_code IS NULL`);
  for (const row of ordersNoCode.rows) {
    const code = generateOrderCode();
    await query(`UPDATE orders SET order_code = $1, reference = COALESCE(reference, $1) WHERE id = $2`, [code, row.id]);
  }

  return { seeded: true };
}

async function runMigrations() {
  const migrationsDir = path.join(__dirname, '..', '..', 'migrations');

  // 1. Fondations rétrocompatibles (001..036)
  const baseSql = fs.readFileSync(path.join(migrationsDir, '001_fondations_retrocompatibles.sql'), 'utf8');
  await execSql(baseSql);

  // Si la base est neuve et n'a pas encore enregistré 36, marquer la base 36 comme présente
  await query(
    `INSERT INTO schema_migrations (version, name) VALUES (36, 'base_v070_retrocompatible') ON CONFLICT (version) DO NOTHING`
  );

  const appliedRes = await query(`SELECT version FROM schema_migrations ORDER BY version ASC`);
  const applied = new Set(appliedRes.rows.map((r) => Number(r.version)));

  let backedUpRows = 0;
  for (const mig of MIGRATIONS) {
    if (!applied.has(mig.version)) {
      const sql = fs.readFileSync(path.join(migrationsDir, mig.file), 'utf8');
      await execSql(sql);
      if (mig.version === 37) {
        backedUpRows = await backupLegacyDataNonDestructive();
      }
      await query(
        `INSERT INTO schema_migrations (version, name) VALUES ($1, $2) ON CONFLICT (version) DO NOTHING`,
        [mig.version, mig.name]
      );
    }
  }

  await ensureDefaultSettings();
  const seedInfo = await seedIfEmpty();

  const lastRes = await query(`SELECT COALESCE(MAX(version), 36)::int AS dernier FROM schema_migrations`);
  return {
    ok: true,
    dernier: lastRes.rows[0]?.dernier || EXPECTED_MIGRATION_VERSION,
    versionAttendue: EXPECTED_MIGRATION_VERSION,
    backedUpRows,
    seeded: seedInfo.seeded,
  };
}

module.exports = {
  runMigrations,
  EXPECTED_MIGRATION_VERSION,
};
