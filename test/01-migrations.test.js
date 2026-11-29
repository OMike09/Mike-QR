'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { freshDatabase, emptyDatabase } = require('./helpers');
const { migrate, status } = require('../src/db/migrate');

test('01.1 — les migrations s’appliquent dans l’ordre et créent le schéma complet', async () => {
  const pool = await freshDatabase();
  const files = (await status(pool)).filter((row) => row.applied);
  assert.ok(files.length >= 5, `attendu au moins 5 migrations appliquées, obtenu ${files.length}`);
  const { rows } = await pool.query(
    `SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY 1`);
  const tables = rows.map((row) => row.table_name);
  for (const required of ['users', 'venues', 'venue_members', 'roles', 'permissions', 'products', 'orders', 'payments', 'audit_log', 'sessions']) {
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
