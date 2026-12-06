'use strict';

// Configuration : refus de démarrer en production sans secrets valides, environnements séparés.

const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('child_process');
const path = require('path');

const racine = path.join(__dirname, '..');
const charger = (env) => execFileSync(process.execPath, ['-e', "require('./src/config')"], {
  cwd: racine, encoding: 'utf8', env: { PATH: process.env.PATH, ...env }, stdio: 'pipe',
});

test('09.1 — en production, une variable absente empêche le démarrage', () => {
  assert.throws(() => charger({ NODE_ENV: 'production', SESSION_SECRET: 'a'.repeat(40), TOKEN_SECRET: 'b'.repeat(40) }),
    (erreur) => /DATABASE_URL/.test(erreur.stderr + erreur.message));
});

test('09.2 — des secrets trop courts sont refusés', () => {
  assert.throws(() => charger({ NODE_ENV: 'production', DATABASE_URL: 'postgres://x/y', SESSION_SECRET: 'court', TOKEN_SECRET: 'b'.repeat(40) }),
    (erreur) => /32 caractères/.test(erreur.stderr + erreur.message));
});

test('09.3 — deux secrets identiques sont refusés', () => {
  const secret = 'c'.repeat(40);
  assert.throws(() => charger({ NODE_ENV: 'production', DATABASE_URL: 'postgres://x/y', SESSION_SECRET: secret, TOKEN_SECRET: secret }),
    (erreur) => /différents/.test(erreur.stderr + erreur.message));
});

test('09.4 — en développement, les valeurs de repli permettent de travailler', () => {
  assert.doesNotThrow(() => charger({ NODE_ENV: 'development' }));
});

test('09.5 — l’environnement de test est distinct de la production', async () => {
  const { freshDatabase } = require('./helpers');
  const config = require('../src/config');
  assert.equal(config.env, 'test');
  assert.match(config.databaseUrl, /mikedigital_(?:test|md79_[a-z_]+)$/, 'les tests ne touchent jamais la base de développement');
  const pool = await freshDatabase();
  const { rows } = await pool.query('SELECT current_database() AS base');
  assert.equal(rows[0].base, new URL(config.databaseUrl).pathname.slice(1));
  await pool.end();
});
