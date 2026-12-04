'use strict';

const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

let pgPool = null;
let pgliteInstance = null;
let pgliteInitPromise = null;
let txMutex = Promise.resolve();

function isExternalPostgres(url) {
  if (!url) return false;
  return !(/localhost|127\.0\.0\.1/.test(url)) || /render\.com|neon\.tech|supabase|railway/i.test(url);
}

async function getPglite() {
  if (pgliteInstance) return pgliteInstance;
  if (pgliteInitPromise) return pgliteInitPromise;
  pgliteInitPromise = (async () => {
    const { PGlite } = await import('@electric-sql/pglite');
    if (process.env.PGLITE_MEMORY === '1') {
      pgliteInstance = new PGlite();
    } else {
      const dir = process.env.PGLITE_DATA_DIR || path.join(__dirname, '..', '..', 'data', 'pgdata');
      fs.mkdirSync(path.dirname(dir), { recursive: true });
      pgliteInstance = new PGlite(dir);
    }
    await pgliteInstance.waitReady;
    return pgliteInstance;
  })();
  return pgliteInitPromise;
}

function getPgPool() {
  if (pgPool) return pgPool;
  const connectionString = process.env.DATABASE_URL;
  pgPool = new Pool({
    connectionString,
    max: Number(process.env.PG_POOL_MAX || 12),
    idleTimeoutMillis: 30000,
    ssl: process.env.PGSSLMODE === 'disable'
      ? false
      : (isExternalPostgres(connectionString) ? { rejectUnauthorized: false } : false),
  });
  return pgPool;
}

async function query(text, params = []) {
  if (process.env.DATABASE_URL) {
    const pool = getPgPool();
    return pool.query(text, params);
  }
  // Pour PGlite (connexion unique intégrée), on attend qu'aucune transaction active ne soit ouverte
  // par un autre appel parallèle avant d'exécuter une requête hors transaction.
  await txMutex;
  const db = await getPglite();
  const res = await db.query(text, params);
  return { rows: res.rows || [], rowCount: res.affectedRows ?? (res.rows ? res.rows.length : 0) };
}

async function execSql(sqlText) {
  if (process.env.DATABASE_URL) {
    const pool = getPgPool();
    return pool.query(sqlText);
  }
  const db = await getPglite();
  return db.exec(sqlText);
}

/**
 * Exécute `fn(client)` dans une transaction PostgreSQL ACID réelle (BEGIN / COMMIT / ROLLBACK).
 * Compatible à l'identique avec PostgreSQL Render (`pg.Pool`) et PostgreSQL embarqué (`PGlite`).
 */
async function withTransaction(fn) {
  if (process.env.DATABASE_URL) {
    const pool = getPgPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch (_) { /* ignore */ }
      throw err;
    } finally {
      client.release();
    }
  }

  let releaseMutex;
  const prev = txMutex;
  txMutex = new Promise((resolve) => { releaseMutex = resolve; });
  await prev;

  const db = await getPglite();
  const client = {
    query: async (text, params = []) => {
      const res = await db.query(text, params);
      return { rows: res.rows || [], rowCount: res.affectedRows ?? (res.rows ? res.rows.length : 0) };
    },
  };
  try {
    await db.exec('BEGIN;');
    const result = await fn(client);
    await db.exec('COMMIT;');
    return result;
  } catch (err) {
    try { await db.exec('ROLLBACK;'); } catch (_) { /* ignore */ }
    throw err;
  } finally {
    releaseMutex();
  }
}

async function closeDb() {
  if (pgPool) {
    await pgPool.end();
    pgPool = null;
  }
  if (pgliteInstance) {
    await pgliteInstance.close();
    pgliteInstance = null;
    pgliteInitPromise = null;
  }
}

module.exports = {
  query,
  execSql,
  withTransaction,
  closeDb,
  closePool: closeDb,
  usingExternalPostgres: () => Boolean(process.env.DATABASE_URL),
};
