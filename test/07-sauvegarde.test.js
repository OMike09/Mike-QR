'use strict';

// Sauvegarde : un dump réel, vérifiable, avec empreinte ; et une restauration effectivement testée.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { freshDatabase, createUser } = require('./helpers');
const { backup } = require('../tools/backup');
const config = require('../src/config');

let pool; let directory;

test.before(async () => {
  pool = await freshDatabase();
  await createUser(pool, { email: 'sauvegarde@test.ci', username: 'sauve', displayName: 'Sauvegarde' });
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'md-backup-'));
});

test.after(async () => { await pool.end(); fs.rmSync(directory, { recursive: true, force: true }); });

test('07.1 — le dump est produit, non vide, et son empreinte est enregistrée', async () => {
  const result = await backup({ directory, label: 'test' });
  const file = path.join(directory, result.file);
  assert.ok(fs.existsSync(file));
  assert.ok(result.bytes > 10_000, `taille inattendue : ${result.bytes}`);
  const digest = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  assert.equal(digest, result.sha256, 'l’empreinte du manifeste correspond au fichier');
  const manifest = fs.readFileSync(path.join(directory, 'MANIFESTE.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(manifest.at(-1).sha256, result.sha256);
  assert.ok(!manifest.at(-1).database.includes('postgres:postgres@'), 'le manifeste masque le mot de passe');
});

test('07.2 — le dump est lisible par pg_restore (archive valide)', async () => {
  const result = await backup({ directory, label: 'test' });
  const listing = execFileSync('pg_restore', ['--list', path.join(directory, result.file)], { encoding: 'utf8' });
  assert.match(listing, /TABLE DATA public users/);
  assert.match(listing, /TABLE DATA public audit_log/);
});

test('07.3 — une restauration réelle reproduit les données', async () => {
  const result = await backup({ directory, label: 'test' });
  const scratch = 'mikedigital_restauration_test';
  // Base de travail jetable, créée puis supprimée : on ne touche jamais à la base de développement.
  execFileSync('sudo', ['-u', 'postgres', 'dropdb', '--if-exists', scratch]);
  execFileSync('sudo', ['-u', 'postgres', 'createdb', '-O', decodeURIComponent(new URL(config.databaseUrl).username), scratch]);
  try {
    const url = config.databaseUrl.replace(/\/[^/]+$/, `/${scratch}`);
    execFileSync('pg_restore', ['--no-owner', '--no-privileges', '--dbname', url, path.join(directory, result.file)], { stdio: 'pipe' });
    const { Client } = require('pg');
    const client = new Client({ connectionString: url });
    await client.connect();
    const { rows } = await client.query("SELECT display_name FROM users WHERE username = 'sauve'");
    assert.equal(rows[0].display_name, 'Sauvegarde', 'la donnée restaurée est identique');
    const { rows: tables } = await client.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'");
    assert.ok(tables[0].n > 20);
    await client.end();
  } finally {
    execFileSync('sudo', ['-u', 'postgres', 'dropdb', '--if-exists', scratch]);
  }
});

test('07.4 — la rétention ne supprime jamais le dernier dump', async () => {
  const result = await backup({ directory, label: 'retention', retention: 1 });
  assert.deepEqual(result.purged, []);
  assert.ok(fs.existsSync(path.join(directory, result.file)));
});
