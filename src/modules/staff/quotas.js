'use strict';

// ============================================================================================
// QUOTAS DE PERSONNEL PAR ÉTABLISSEMENT (phase 6.5, point 4).
//
// Deux limites distinctes : gérants d'un côté, serveurs et serveuses de l'autre. Elles sont
// fixées par le PDG (ou un gestionnaire autorisé) et contrôlées ICI, côté serveur — l'interface
// n'est qu'une courtoisie.
//
// Règles :
//   • NULL = aucune limite (comportement d'avant la phase 6.5 : rien ne casse) ;
//   • le comptage ignore les membres retirés, et compte les comptes suspendus (une place est
//     occupée tant que le compte existe : sinon on contournerait la limite en suspendant) ;
//   • le comptage se fait SOUS VERROU de l'établissement, dans la transaction de création :
//     deux créations simultanées ne peuvent pas dépasser la limite.
// ============================================================================================

const { badRequest, conflict, forbidden, notFound } = require('../../http/http');

const GROUPE = {
  venue_manager: 'managers',
  waiter: 'servers',
  waitress: 'servers',
};

const LIBELLES = {
  managers: { un: 'Gérant', plusieurs: 'Gérants', max: 'max_managers' },
  servers: { un: 'Serveur / serveuse', plusieurs: 'Serveurs', max: 'max_servers' },
};

function creerQuotasService({ pool }) {
  /** Limites et occupation actuelles d'un établissement. */
  async function etat(venueId) {
    const { rows } = await pool.query(
      `SELECT v.max_managers, v.max_servers,
              (SELECT count(*)::int FROM venue_members m
                WHERE m.venue_id = v.id AND m.status <> 'removed' AND m.role_code = 'venue_manager') AS managers_utilises,
              (SELECT count(*)::int FROM venue_members m
                WHERE m.venue_id = v.id AND m.status <> 'removed' AND m.role_code IN ('waiter','waitress')) AS servers_utilises
         FROM venues v WHERE v.id = $1 AND v.deleted_at IS NULL`, [venueId]);
    if (!rows.length) throw notFound('Établissement introuvable.', 'VENUE_NOT_FOUND');
    const ligne = rows[0];
    const formater = (groupe, utilises, max) => ({
      groupe,
      libelle: LIBELLES[groupe].plusieurs,
      utilises,
      maximum: max === null ? null : Number(max),
      restants: max === null ? null : Math.max(0, Number(max) - utilises),
      atteint: max !== null && utilises >= Number(max),
      texte: max === null ? `${utilises} ${LIBELLES[groupe].plusieurs.toLowerCase()} (aucune limite)`
        : `${utilises} ${LIBELLES[groupe].plusieurs} sur ${max} autorisés`,
    });
    return {
      managers: formater('managers', ligne.managers_utilises, ligne.max_managers),
      servers: formater('servers', ligne.servers_utilises, ligne.max_servers),
    };
  }

  /**
   * Vérifie qu'une place est libre pour ce rôle. À appeler DANS la transaction de création, après
   * avoir verrouillé la ligne `venues` (FOR UPDATE) : le comptage est alors fiable même si deux
   * personnes créent un compte au même moment.
   */
  async function verifierPlace(client, venueId, role) {
    const groupe = GROUPE[role];
    if (!groupe) return;                                     // rôle hors quota (propriétaire…)
    const { rows } = await client.query(
      'SELECT max_managers, max_servers FROM venues WHERE id = $1 FOR UPDATE', [venueId]);
    if (!rows.length) throw notFound('Établissement introuvable.', 'VENUE_NOT_FOUND');
    const maximum = rows[0][LIBELLES[groupe].max];
    if (maximum === null) return;                            // aucune limite fixée
    const roles = groupe === 'managers' ? ['venue_manager'] : ['waiter', 'waitress'];
    const { rows: compte } = await client.query(
      `SELECT count(*)::int AS n FROM venue_members
        WHERE venue_id = $1 AND status <> 'removed'
          AND role_code = ANY($2::code_court[])`, [venueId, roles]);
    const utilises = compte[0].n;
    if (utilises >= Number(maximum)) {
      const libelle = LIBELLES[groupe].plusieurs;
      throw conflict(`${utilises} ${libelle} sur ${maximum} autorisés pour cet établissement : `
        + 'aucune place n’est disponible. Demandez à l’administration de relever la limite.',
      'STAFF_QUOTA_REACHED');
    }
  }

  /** Le PDG (ou un gestionnaire autorisé) fixe les limites. `null` retire la limite. */
  async function definir(venueId, { maxManagers, maxServers }, { actor, audit } = {}) {
    for (const [nom, valeur] of [['maxManagers', maxManagers], ['maxServers', maxServers]]) {
      if (valeur === undefined) continue;
      if (valeur !== null && (!Number.isInteger(Number(valeur)) || Number(valeur) < 0 || Number(valeur) > 500)) {
        throw badRequest(`${nom} doit être un entier entre 0 et 500, ou vide pour « aucune limite ».`, 'QUOTA_INVALID');
      }
    }
    const { rows } = await pool.query(
      'SELECT id, name, max_managers, max_servers FROM venues WHERE id = $1 AND deleted_at IS NULL', [venueId]);
    if (!rows.length) throw notFound('Établissement introuvable.', 'VENUE_NOT_FOUND');
    const avant = rows[0];

    const champs = [];
    const valeurs = [];
    if (maxManagers !== undefined) { valeurs.push(maxManagers === null ? null : Number(maxManagers)); champs.push(`max_managers = $${valeurs.length}`); }
    if (maxServers !== undefined) { valeurs.push(maxServers === null ? null : Number(maxServers)); champs.push(`max_servers = $${valeurs.length}`); }
    if (!champs.length) throw badRequest('Aucune limite fournie.', 'NOTHING_TO_CHANGE');
    valeurs.push(venueId);
    await pool.query(`UPDATE venues SET ${champs.join(', ')} WHERE id = $${valeurs.length}`, valeurs);

    if (audit) {
      await audit.record({
        actor: { userId: actor?.userId, displayName: actor?.displayName || '', roles: actor?.roles || [] },
        venueId, action: 'staff.quotas_changed', entityType: 'venue', entityId: String(venueId),
        summary: `Quotas de personnel de ${avant.name} : gérants ${avant.max_managers ?? '∞'} → ${maxManagers ?? avant.max_managers ?? '∞'}, `
          + `serveurs ${avant.max_servers ?? '∞'} → ${maxServers ?? avant.max_servers ?? '∞'}.`,
      });
    }
    return etat(venueId);
  }

  return { etat, verifierPlace, definir };
}

module.exports = { creerQuotasService, GROUPE, LIBELLES };
