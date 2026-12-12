'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { freshDatabase, emptyDatabase, createUser } = require('./helpers');
const { migrate, status, listMigrationFiles, MIGRATIONS_DIR } = require('../src/db/migrate');

test('01.1 — les migrations s’appliquent dans l’ordre et créent le schéma complet', async () => {
  const pool = await freshDatabase();
  const files = (await status(pool)).filter((row) => row.applied);
  assert.ok(files.length >= 5, `attendu au moins 5 migrations appliquées, obtenu ${files.length}`);
  const { rows } = await pool.query(
    `SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY 1`);
  const tables = rows.map((row) => row.table_name);
  for (const required of ['users', 'venues', 'venue_members', 'roles', 'permissions', 'products', 'orders', 'payments',
    'audit_log', 'sessions', 'purchase_receipts', 'purchase_receipt_items']) {
    assert.ok(tables.includes(required), `table manquante : ${required}`);
  }
  await pool.end();
});

test('01.2 — une migration est idempotente : la relancer ne change rien', async () => {
  const pool = await freshDatabase();
  const first = await migrate(pool);
  const second = await migrate(pool);
  assert.equal(second.applied.length, 0, 'aucune migration ne doit être rejouée');
  assert.equal(second.skipped.length, first.total);
  await pool.end();
});

test('01.3 — modifier une migration déjà appliquée est refusé (dérive de schéma)', async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const pool = await emptyDatabase();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-'));
  fs.writeFileSync(path.join(dir, '001_test.sql'), 'CREATE TABLE t1 (id int);');
  await migrate(pool, { dir });
  fs.writeFileSync(path.join(dir, '001_test.sql'), 'CREATE TABLE t1 (id int, extra text);');
  await assert.rejects(() => migrate(pool, { dir }), /modifiée après application/);
  await pool.end();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('01.4 — une migration fautive est annulée intégralement (transaction)', async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const pool = await emptyDatabase();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-'));
  fs.writeFileSync(path.join(dir, '001_bon.sql'), 'CREATE TABLE ok_table (id int);');
  fs.writeFileSync(path.join(dir, '002_fautif.sql'), 'CREATE TABLE presque (id int); SELECT colonne_inexistante FROM presque;');
  await assert.rejects(() => migrate(pool, { dir }), /échouée/);
  const { rows } = await pool.query("SELECT to_regclass('public.presque') AS t, to_regclass('public.ok_table') AS ok");
  assert.equal(rows[0].t, null, 'la table de la migration fautive ne doit pas exister');
  assert.equal(rows[0].ok, 'ok_table', 'la migration précédente reste appliquée');
  await pool.end();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('01.5 — migration 030 met à niveau un schéma 029 peuplé sans altérer ses données', async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const pool = await emptyDatabase();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-pre030-'));
  try {
    for (const file of listMigrationFiles(MIGRATIONS_DIR).filter((item) => item.version < 30)) {
      fs.copyFileSync(file.fullPath, path.join(dir, file.name));
    }
    const before = await migrate(pool, { dir });
    assert.equal(before.applied.length, 29, 'le schéma de départ correspond à la version 029');

    const ownerId = await createUser(pool, {
      username: 'owner.upgrade030', displayName: 'Propriétaire migration 030', roles: ['merchant'],
    });
    const venue = (await pool.query(
      `INSERT INTO venues (owner_id,name,slug,venue_type,city,status)
       VALUES ($1,'Établissement avant 030','avant-030-test','restaurant','Abidjan','active') RETURNING id`, [ownerId])).rows[0];
    const announcement = (await pool.query(
      `INSERT INTO announcements (title,body,audience,status,created_by,published_at)
       VALUES ('Annonce existante','Conserver ce texte','merchants','published',$1,now()) RETURNING id`, [ownerId])).rows[0];

    const upgrade = await migrate(pool);
    assert.deepEqual(upgrade.applied, ['030_modules_manquants.sql', '031_receptions_approvisionnement.sql', '032_consignment_integrity.sql', '033_consignment_customer_codes.sql', '034_maintenance_blocking.sql', '035_maintenance_panel.sql', '036_ticker.sql', '037_order_public_codes.sql', '038_internal_messages.sql', '039_message_images.sql', '040_consignment_withdrawal_credentials.sql', '041_consignment_attempt_limits.sql', '042_venue_expenses.sql', '043_shared_table_assignments.sql', '044_supplier_accounts.sql', '045_supplier_offers.sql', '046_order_push_subscriptions.sql', '047_consignment_cash.sql', '048_consignment_cancellations.sql', '049_expense_document_reference.sql', '050_expense_image.sql', '051_qr_shop_logo.sql', '052_ogevent.sql', '053_ogevent_organizations.sql', '054_consignment_free_items.sql', '055_ogevent_agent_limits.sql', '056_ogevent_initial_access.sql', '057_ogevent_applications.sql', '058_ogevent_messages.sql', '059_ogevent_agent_identities.sql', '060_order_notification_reads.sql', '061_cash_visibility.sql', '062_venue_credits.sql', '063_menu_popularity.sql', '064_qr_gallery.sql', '065_stock_expenses.sql', '066_context_vocabulary.sql', '067_product_image_framing.sql', '068_menu_public_live.sql', '069_manager_reset.sql', '070_merchant_scope_registration_photos.sql', '071_country_foundation.sql', '072_manager_profiles.sql', '073_hotellerie_foundation.sql', '074_hotel_reception.sql', '075_hotel_finance.sql', '076_hotel_offers.sql', '077_hotel_notifications.sql', '078_hotel_profile.sql', '079_hotel_staff.sql', '080_hotel_documents.sql', '081_account_session_limits.sql', '082_hotel_qr_branding.sql', '083_device_management_permission.sql', '084_venue_type_registry.sql', '085_venue_manual_receipts.sql', '086_hotel_room_requests.sql', '087_user_profile_photo.sql', '088_hotel_room_number.sql', '089_hotel_extension_requests.sql', '090_hotel_room_orders.sql', '091_hotel_staff_quota.sql', '092_product_name_country_approval.sql', '093_venue_feature_controls.sql']);
    const preserved = await pool.query(
      `SELECT v.name,v.max_merchants,a.body,a.audience,a.placement,a.max_impressions
         FROM venues v CROSS JOIN announcements a WHERE v.id=$1 AND a.id=$2`, [venue.id, announcement.id]);
    assert.equal(preserved.rows.length, 1);
    assert.equal(preserved.rows[0].name, 'Établissement avant 030');
    assert.equal(preserved.rows[0].max_merchants, 1, 'le quota par défaut s’applique aux établissements existants');
    assert.equal(preserved.rows[0].body, 'Conserver ce texte');
    assert.equal(preserved.rows[0].audience, 'merchants');
    assert.equal(preserved.rows[0].placement, 'feed');
    assert.equal(preserved.rows[0].max_impressions, 3);
    const permission = await pool.query("SELECT count(*)::int AS n FROM permissions WHERE code='tables.assign'");
    assert.equal(permission.rows[0].n, 1);
  } finally {
    await pool.end();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('01.6 — migrate:status observe les migrations sans modifier le schéma', async () => {
  const { spawnSync } = require('node:child_process');
  const path = require('node:path');
  const pool = await emptyDatabase();
  await pool.end();

  const commande = spawnSync(process.execPath, [path.join(__dirname, '..', 'src', 'db', 'migrate.js'), 'status'], {
    encoding: 'utf8', timeout: 30_000, env: process.env,
  });
  assert.equal(commande.error, undefined, commande.error?.message);
  assert.equal(commande.status, 0, commande.stderr);
  assert.match(commande.stdout, /Statut : 0\/\d+ migration\(s\) appliquée\(s\), 0 dérive\(s\)\./);

  const verification = require('./helpers').createPool();
  try {
    const { rows } = await verification.query("SELECT to_regclass('public.schema_migrations') AS table");
    assert.equal(rows[0].table, null, 'le statut ne crée même pas la table des migrations');
  } finally {
    await verification.end();
  }
});

test('la mise à niveau de la base Live 036 conserve les empreintes et les comptes',async()=>{
  const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'md-live036-'));
  const pool=await emptyDatabase();
  try{
    const files=listMigrationFiles(MIGRATIONS_DIR);
    for(const f of files.filter(f=>f.version<=36))fs.copyFileSync(f.fullPath,path.join(dir,f.name));
    assert.equal((await migrate(pool,{dir})).applied.length,36);
    const snapshot=async()=>(await pool.query('SELECT version,name,checksum FROM schema_migrations WHERE version<=36 ORDER BY version')).rows;
    const original=await snapshot();
    const id=await createUser(pool,{username:'upgrade.live036',displayName:'Compte à conserver',roles:['merchant']});
    assert.deepEqual((await migrate(pool)).applied,files.filter(f=>f.version>36).map(f=>f.name));
    assert.deepEqual(await snapshot(),original);
    assert.equal((await pool.query('SELECT username FROM users WHERE id=$1',[id])).rows[0].username,'upgrade.live036');
    assert.deepEqual((await migrate(pool)).applied,[]);
  }finally{await pool.end();fs.rmSync(dir,{recursive:true,force:true});}
});
