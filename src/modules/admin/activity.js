'use strict';

// Journal d'activité : lecture du journal immuable (audit_log), avec filtres.
// Aucune écriture, aucune suppression possible : les triggers de la phase 1 l'interdisent en base.
// Les connexions et déconnexions sont enregistrées par le service d'authentification.

const { badRequest } = require('../../http/http');

const scope=require('./merchant-scope');

function createActivityService({ pool }) {
  async function list({ actorId = null, action = '', venueId = null, search = '', from = null, to = null, result = '', limit = 100, offset = 0, responsable=null } = {}) {
    const { rows } = await pool.query(
      `SELECT a.id, a.occurred_at, a.actor_id, a.actor_label, a.actor_role, a.action, a.entity_type,
              a.entity_id, a.summary, a.venue_id, v.name AS venue_name, a.request_id,
              CASE WHEN a.action LIKE '%.refused' OR a.action LIKE '%failed%' OR a.action = 'auth.login_failed'
                   THEN 'refus' ELSE 'succes' END AS resultat
         FROM audit_log a LEFT JOIN venues v ON v.id = a.venue_id
        WHERE ${scope.audit('a','$10')} AND ($1::uuid IS NULL OR a.actor_id = $1)
          AND ($2 = '' OR a.action = $2)
          AND ($3::uuid IS NULL OR a.venue_id = $3)
          AND ($4 = '' OR a.summary ILIKE '%' || $4 || '%' OR a.actor_label ILIKE '%' || $4 || '%')
          AND ($5::timestamptz IS NULL OR a.occurred_at >= $5)
          AND ($6::timestamptz IS NULL OR a.occurred_at <= $6)
          AND ($7 = '' OR ($7 = 'refus') = (a.action LIKE '%.refused' OR a.action LIKE '%failed%' OR a.action = 'auth.login_failed'))
        ORDER BY a.occurred_at DESC LIMIT $8 OFFSET $9`,
      [actorId, action, venueId, search.trim(), from, to, result, Math.min(500, Number(limit) || 100), Math.max(0, Number(offset) || 0),responsable]);

    const { rows: actions } = await pool.query(
      `SELECT action, count(*)::int AS n FROM audit_log a WHERE ${scope.audit('a','$1')} GROUP BY action ORDER BY n DESC LIMIT 40`,[responsable]);
    const { rows: acteurs } = await pool.query(
      `SELECT DISTINCT actor_id, actor_label FROM audit_log a WHERE actor_id IS NOT NULL AND ${scope.audit('a','$1')} ORDER BY actor_label LIMIT 200`,[responsable]);
    return { data: rows, filters: { actions, actors: acteurs } };
  }

  /** Export CSV du journal filtré (demande d'exploitation courante, sans dépendance). */
  async function exportCsv(filters, limit = 5000) {
    const { data } = await list({ ...filters, limit, offset: 0 });
    const entetes = ['date', 'acteur', 'role', 'action', 'cible', 'resultat', 'resume', 'etablissement'];
    const echapper = (valeur) => `"${String(valeur ?? '').replace(/"/g, '""')}"`;
    // Dates lisibles en français (JJ/MM/AAAA HH:MM), pas la forme brute de JavaScript.
    const quand = (valeur) => {
      const d = new Date(valeur);
      const deux = (n) => String(n).padStart(2, '0');
      return `${deux(d.getDate())}/${deux(d.getMonth() + 1)}/${d.getFullYear()} ${deux(d.getHours())}:${deux(d.getMinutes())}`;
    };
    const lignes = data.map((ligne) => [quand(ligne.occurred_at), ligne.actor_label, ligne.actor_role, ligne.action,
      ligne.entity_type, ligne.resultat, ligne.summary, ligne.venue_name || ''].map(echapper).join(';'));
    return [entetes.join(';'), ...lignes].join('\n');
  }

  return { list, exportCsv };
}

module.exports = { createActivityService };
