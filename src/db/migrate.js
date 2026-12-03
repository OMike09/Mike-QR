'use strict';

// Exécuteur de migrations versionnées.
//  - Chaque fichier `migrations/NNN_nom.sql` s'applique UNE fois, dans l'ordre numérique.
//  - Chaque migration tourne dans SA transaction : si elle échoue, rien n'est appliqué.
//  - Un verrou consultatif PostgreSQL empêche deux instances de migrer en même temps.
//  - L'empreinte SHA-256 du fichier est enregistrée : un fichier modifié après coup est signalé.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MIGRATIONS_DIR = path.join(__dirname, 'migrations');
const LOCK_KEY = 962_015_001;

function listMigrationFiles(dir = MIGRATIONS_DIR) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((name) => /^\d{3}_[a-z0-9_]+\.sql$/.test(name))
    .sort()
    .map((name) => ({
      version: Number(name.slice(0, 3)),
      name,
      fullPath: path.join(dir, name),
      sql: fs.readFileSync(path.join(dir, name), 'utf8'),
    }));
}

async function ensureMigrationsTable(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version      integer PRIMARY KEY,
      name         text NOT NULL,
      checksum     text NOT NULL,
      applied_at   timestamptz NOT NULL DEFAULT now(),
      duration_ms  integer NOT NULL DEFAULT 0
    )`);
}

async function migrate(pool, options = {}) {
  const dir = options.dir || MIGRATIONS_DIR;
  const files = listMigrationFiles(dir);
  const applied = [];
  const skipped = [];
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
    await ensureMigrationsTable(client);
    const { rows } = await client.query('SELECT version, name, checksum FROM schema_migrations ORDER BY version');
    const done = new Map(rows.map((row) => [row.version, row]));
    for (const file of files) {
      const checksum = crypto.createHash('sha256').update(file.sql).digest('hex');
      const previous = done.get(file.version);
      if (previous) {
        if (previous.checksum !== checksum) {
          throw new Error(`La migration ${file.name} a été modifiée après application (empreinte différente). Créez une nouvelle migration au lieu de réécrire l'histoire.`);
        }
        skipped.push(file.name);
        continue;
      }
      const started = Date.now();
      try {
        await client.query('BEGIN');
        await client.query(file.sql);
        await client.query(
          'INSERT INTO schema_migrations (version, name, checksum, duration_ms) VALUES ($1,$2,$3,$4)',
          [file.version, file.name, checksum, Date.now() - started],
        );
        await client.query('COMMIT');
        applied.push(file.name);
      } catch (error) {
        await client.query('ROLLBACK');
        error.message = `Migration ${file.name} échouée : ${error.message}`;
        throw error;
      }
    }
    return { applied, skipped, total: files.length };
  } finally {
    try { await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]); } catch (_) { /* ignore */ }
    client.release();
  }
}

async function status(pool, dir = MIGRATIONS_DIR) {
  const files = listMigrationFiles(dir);
  const { rows } = await pool.query('SELECT to_regclass($1) AS t', ['public.schema_migrations']);
  if (!rows[0].t) return files.map((f) => ({ ...f, applied: false }));
  const { rows: done } = await pool.query('SELECT version, checksum, applied_at FROM schema_migrations');
  const map = new Map(done.map((row) => [row.version, row]));
  return files.map((f) => {
    const checksum = crypto.createHash('sha256').update(f.sql).digest('hex');
    const row = map.get(f.version);
    return { version: f.version, name: f.name, applied: Boolean(row), appliedAt: row?.applied_at || null,
      drift: Boolean(row && row.checksum !== checksum) };
  });
}

if (require.main === module) {
  const { createPool } = require('./pool');
  const pool = createPool();
  const action = process.argv[2] || 'migrate';
  const travail = action === 'status'
    ? status(pool).then((rows) => {
      const appliquees = rows.filter((row) => row.applied).length;
      const derivees = rows.filter((row) => row.drift);
      for (const row of rows) {
        const etat = row.drift ? 'DÉRIVE D’EMPREINTE' : row.applied ? 'appliquée' : 'à appliquer';
        console.log(`${String(row.version).padStart(3, '0')} ${row.name} — ${etat}`);
      }
      console.log(`Statut : ${appliquees}/${rows.length} migration(s) appliquée(s), ${derivees.length} dérive(s).`);
      if (derivees.length) process.exitCode = 1;
    })
    : action === 'migrate' || action === 'apply'
      ? migrate(pool).then((result) => {
        console.log(`Migrations : ${result.applied.length} appliquée(s), ${result.skipped.length} déjà en place (${result.total} au total).`);
        for (const name of result.applied) console.log(`  + ${name}`);
      })
      : Promise.reject(new Error('Usage : node src/db/migrate.js [status|migrate]'));
  travail
    .catch((error) => { console.error(error.message); process.exitCode = 1; })
    .finally(() => pool.end());
}

module.exports = { migrate, status, listMigrationFiles, MIGRATIONS_DIR };
