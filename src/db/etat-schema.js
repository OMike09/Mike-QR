'use strict';

// ============================================================================================
// ÉTAT DE SANTÉ RÉEL DU DÉPLOIEMENT.
//
// Le défaut constaté en production : `/api/health` répondait `{"ok":true}` alors que la base
// n'avait pas la migration 012. La commande d'un client échouait en 500 (`42P01`, table
// `order_tracking_tokens` inexistante) et le diagnostic restait muet : la supervision disait
// « tout va bien ».
//
// Ici, « en bonne santé » veut dire : la base est joignable **et** le schéma est à jour. Le test
// est une lecture de `schema_migrations` — sans effet de bord, sûr à appeler en boucle.
// ============================================================================================

const { listMigrationFiles } = require('./migrate');

// Pas de cache : un cache GLOBAL renverrait l'état d'une autre base quand deux instances ou deux
// bases cohabitent (constaté en test). La vérification coûte une lecture de `schema_migrations`,
// sur une route de supervision appelée rarement — la justesse passe avant le micro-gain.

/** Dernière migration livrée avec ce code (la plus haute version du dossier `migrations`). */
function versionAttendue() {
  const fichiers = listMigrationFiles();
  return fichiers.length ? fichiers[fichiers.length - 1].version : null;
}

/**
 * Vérifie que le schéma contient bien toutes les migrations livrées.
 * Ne lève jamais : renvoie un objet, pour que /api/health puisse toujours répondre.
 */
async function etatSchema(pool) {
  let valeur;
  try {
    const { rows } = await pool.query('SELECT to_regclass($1) AS t', ['public.schema_migrations']);
    if (!rows[0].t) {
      valeur = {
        ok: false, migration: 'absente',
        versionAttendue: versionAttendue(), dernier: null,
        message: 'La base ne contient aucune migration : exécutez `npm run migrate`.',
      };
    } else {
      const { rows: appliquees } = await pool.query('SELECT version FROM schema_migrations');
      const faites = new Set(appliquees.map((r) => r.version));
      const manquantes = listMigrationFiles().filter((f) => !faites.has(f.version)).map((f) => f.name);
      // Tri NUMÉRIQUE : « 9 » ne doit pas passer après « 13 » (piège du tri de chaînes).
      const trier = (liste) => liste.sort((a, b) => Number(a) - Number(b));
      const derniere = trier([...faites]).pop() || null;
      valeur = manquantes.length
        ? {
          ok: false, migration: 'en retard', dernier: derniere, versionAttendue: versionAttendue(),
          manquantes,
          message: `Schéma en retard : ${manquantes.length} migration(s) non appliquée(s) — exécutez \`npm run migrate\`. `
            + 'Les commandes et les pages publiques peuvent échouer tant que ce n’est pas fait.',
        }
        : { ok: true, migration: 'à jour', dernier: derniere, versionAttendue: versionAttendue() };
    }
  } catch (erreur) {
    // Base injoignable : c'est aussi un problème de santé, mais distinct d'un schéma en retard.
    valeur = { ok: false, migration: 'inconnu', message: `Base injoignable : ${erreur.message}` };
  }
  return valeur;
}

/** Conservé pour les appelants existants : sans cache, il n'y a rien à oublier. */
function oublierCache() { /* volontairement vide */ }

module.exports = { etatSchema, versionAttendue, oublierCache };
