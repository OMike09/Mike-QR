'use strict';

// Connexion PostgreSQL : un seul pool pour toute l'application, avec un délai d'attente court pour
// ne jamais laisser une requête HTTP suspendue indéfiniment.

const { Pool } = require('pg');
const config = require('../config');

function createPool(connectionString = config.databaseUrl) {
  const pool = new Pool({
    connectionString,
    max: Number(process.env.PG_POOL_MAX || 10),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    application_name: 'mikedigital-qr',
  });
  pool.on('error', (error) => {
    // Un client inactif peut être fermé par le serveur : on journalise sans tuer le processus.
    console.error('[pg] client inactif en erreur :', error.message);
  });
  return pool;
}

/** Exécute une fonction dans une transaction. Rollback systématique en cas d'erreur. */
async function withTransaction(pool, work, isolation = 'READ COMMITTED') {
  const client = await pool.connect();
  try {
    await client.query(`BEGIN ISOLATION LEVEL ${isolation}`);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) { /* la connexion est déjà perdue */ }
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { createPool, withTransaction };
