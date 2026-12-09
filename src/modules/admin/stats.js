'use strict';

// Statistiques de la plateforme. Toutes les valeurs viennent de la base, aucune n'est simulée.
// Définitions explicites (affichées telles quelles dans l'interface) :
//   • marchand      : utilisateur portant le rôle « merchant », non supprimé ;
//   • commande en attente : non acceptée (pending) ;
//   • commande validée et payée : servie/clôturée, ou déjà acceptée et explicitement payée.
//   • scan            : ouverture de menu par un visiteur distinct (les rechargements ne comptent pas) ;
//   • scan brut       : toutes les ouvertures enregistrées, y compris répétées.

const EN_ATTENTE = "o.status = 'pending'";
const VALIDEE_PAYEE = "(o.status IN ('served','completed') OR (o.payment_status = 'paid' AND o.status IN ('confirmed','preparing','ready')))";
const MONTANT = "CASE WHEN o.payment_status = 'refunded' THEN 0 ELSE COALESCE(r.amount_xof,o.total_xof) END";

const scope=require('./merchant-scope');

function createStatsService({ pool }) {
  async function dashboard(responsable=null) {
    const [merchants, managers, qr, scans, orders, venues] = await Promise.all([
      pool.query(`SELECT
          count(*)::int AS total,
          count(*) FILTER (WHERE u.status = 'pending')::int AS pending,
          count(*) FILTER (WHERE u.status IN ('active','activated'))::int AS active,
          count(*) FILTER (WHERE u.status = 'suspended')::int AS suspended,
          count(*) FILTER (WHERE u.status = 'refused')::int AS refused
        FROM users u
        WHERE u.deleted_at IS NULL AND ($1::uuid IS NULL OR u.merchant_manager_id=$1) AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'merchant')`,[responsable]),
      pool.query(`SELECT count(*)::int AS total, count(*) FILTER (WHERE u.status = 'active')::int AS active
        FROM users u WHERE u.deleted_at IS NULL AND ($1::uuid IS NULL OR u.id=$1)
          AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'platform_manager')`,[responsable]),
      pool.query(`SELECT count(*)::int AS total, count(*) FILTER (WHERE is_active)::int AS active
        FROM qr_codes q WHERE q.deleted_at IS NULL AND ${scope.lieux('q.venue_id','$1')}`,[responsable]),
      pool.query(`SELECT count(*)::int AS bruts, count(*) FILTER (WHERE NOT is_repeat)::int AS uniques
        FROM qr_scans s JOIN qr_codes q ON q.id=s.qr_code_id WHERE ${scope.lieux('q.venue_id','$1')}`,[responsable]),
      pool.query(`SELECT
          count(*)::int AS total,
          count(*) FILTER (WHERE ${EN_ATTENTE})::int AS pending,
          count(*) FILTER (WHERE ${EN_ATTENTE} AND o.created_at > now() - interval '24 hours')::int AS pending_24h,
          count(*) FILTER (WHERE ${VALIDEE_PAYEE})::int AS paid,
          COALESCE(sum(${MONTANT}) FILTER (WHERE ${VALIDEE_PAYEE}), 0)::bigint AS revenue
        FROM orders o LEFT JOIN cash_receipts r ON r.order_id=o.id AND r.venue_id=o.venue_id WHERE ${scope.lieux('o.venue_id','$1')}`,[responsable]),
      pool.query(`SELECT count(*)::int AS total,
          count(*) FILTER (WHERE status = 'pending')::int AS pending
        FROM venues v WHERE v.deleted_at IS NULL AND ${scope.lieux('v.id','$1')}`,[responsable]),
    ]);

    const { rows: activites } = await pool.query(
      `SELECT id, occurred_at, actor_label, actor_role, action, entity_type, entity_id, summary, venue_id
         FROM audit_log a WHERE ${scope.audit('a','$1')} ORDER BY occurred_at DESC LIMIT 12`,[responsable]);

    const m = merchants.rows[0];
    return {
      merchants: { total: m.total, pending: m.pending, active: m.active, suspended: m.suspended, refused: m.refused },
      managers: managers.rows[0],
      venues: venues.rows[0],
      qr: { total: qr.rows[0].total, active: qr.rows[0].active, scans: scans.rows[0].uniques, rawScans: scans.rows[0].bruts },
      orders: orders.rows[0],
      recentActivity: activites,
      generatedAt: new Date().toISOString(),
    };
  }

  /** Série journalière pour un graphique léger (7 ou 30 jours), calculée en base. */
  async function dailySeries(days = 7,responsable=null) {
    const { rows } = await pool.query(
      `WITH jours AS (
         SELECT generate_series(date_trunc('day', now()) - ($1::int - 1) * interval '1 day', date_trunc('day', now()), interval '1 day') AS jour
       )
       SELECT to_char(j.jour, 'YYYY-MM-DD') AS jour,
              (SELECT count(*)::int FROM orders o WHERE date_trunc('day', o.created_at) = j.jour AND ${scope.lieux('o.venue_id','$2')}) AS commandes,
              (SELECT count(*)::int FROM qr_scans s JOIN qr_codes q ON q.id=s.qr_code_id WHERE date_trunc('day', s.scanned_at) = j.jour AND NOT s.is_repeat AND ${scope.lieux('q.venue_id','$2')}) AS scans,
              (SELECT count(*)::int FROM users u WHERE date_trunc('day', u.created_at) = j.jour AND ($2::uuid IS NULL OR u.merchant_manager_id=$2)
                 AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'merchant')) AS marchands
         FROM jours j ORDER BY j.jour`, [Math.min(30, Math.max(7, Number(days) || 7)),responsable]);
    return rows;
  }

  return { dashboard, dailySeries };
}

module.exports = { createStatsService, EN_ATTENTE, VALIDEE_PAYEE, MONTANT };
