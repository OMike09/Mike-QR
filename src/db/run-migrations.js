'use strict';

const { runMigrations } = require('./migrator');
const { closeDb } = require('./pool');

(async () => {
  try {
    const res = await runMigrations();
    console.log('[migrations] Terminées avec succès :', JSON.stringify(res));
    await closeDb();
    process.exit(0);
  } catch (err) {
    console.error('[migrations] Échec :', err);
    await closeDb();
    process.exit(1);
  }
})();
