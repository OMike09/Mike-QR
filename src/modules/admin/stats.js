'use strict';

// Statistiques de la plateforme. Toutes les valeurs viennent de la base, aucune n'est simulée.
// Définitions explicites (affichées telles quelles dans l'interface) :
//   • commerçant      : utilisateur portant le rôle « merchant », non supprimé ;
//   • commande en attente : tout statut sauf « completed » et « cancelled » ;
//   • commande validée et payée : payment_status = 'paid' et statut <> 'cancelled' ;
//   • scan            : ouverture de menu par un visiteur distinct (les rechargements ne comptent pas) ;
//   • scan brut       : toutes les ouvertures enregistrées, y compris répétées.

function createStatsService({ pool }) {
  async function dashboard() {
    const [merchants, managers, qr, scans, orders, venues] = await Promise.all([
      pool.query(`SELECT
          count(*)::int AS total,
          count(*) FILTER (WHERE u.status = 'pending')::int AS pending,
          count(*) FILTER (WHERE u.status = 'active')::int AS active,
          count(*) FILTER (WHERE u.status = 'suspended')::int AS suspended,
          count(*) FILTER (WHERE u.status = 'refused')::int AS refused
        FROM users u
        WHERE u.deleted_at IS NULL AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'merchant')`),
      pool.query(`SELECT count(*)::int AS total, count(*) FILTER (WHERE u.status = 'active')::int AS active
        FROM users u WHERE u.deleted_at IS NULL
          AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'platform_manager')`),
      pool.query(`SELECT count(*)::int AS total, count(*) FILTER (WHERE is_active)::int AS active
        FROM qr_codes WHERE deleted_at IS NULL`),
      pool.query(`SELECT count(*)::int AS bruts, count(*) FILTER (WHERE NOT is_repeat)::int AS uniques
        FROM qr_scans`),
      pool.query(`SELECT
          count(*)::int AS total,
          count(*) FILTER (WHERE status NOT IN ('completed','cancelled'))::int AS pending,
          count(*) FILTER (WHERE status NOT IN ('completed','cancelled') AND created_at > now() - interval '24 hours')::int AS pending_24h,
          count(*) FILTER (WHERE payment_status = 'paid' AND status <> 'cancelled')::int AS paid,
          COALESCE(sum(total_xof) FILTER (WHERE payment_status = 'paid' AND status <> 'cancelled'), 0)::bigint AS revenue
        FROM orders`),
      pool.query(`SELECT count(*)::int AS total,
          count(*) FILTER (WHERE status = 'pending')::int AS pending
        FROM venues WHERE deleted_at IS NULL`),
    ]);

    const { rows: activites } = await pool.query(
      `SELECT id, occurred_at, actor_label, actor_role, action, entity_type, entity_id, summary, venue_id
         FROM audit_log ORDER BY occurred_at DESC LIMIT 12`);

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
  async function dailySeries(days = 7) {
    const { rows } = await pool.query(
      `WITH jours AS (
         SELECT generate_series(date_trunc('day', now()) - ($1::int - 1) * interval '1 day', date_trunc('day', now()), interval '1 day') AS jour
       )
       SELECT to_char(j.jour, 'YYYY-MM-DD') AS jour,
              (SELECT count(*)::int FROM orders o WHERE date_trunc('day', o.created_at) = j.jour) AS commandes,
              (SELECT count(*)::int FROM qr_scans s WHERE date_trunc('day', s.scanned_at) = j.jour AND NOT s.is_repeat) AS scans,
              (SELECT count(*)::int FROM users u WHERE date_trunc('day', u.created_at) = j.jour
                 AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'merchant')) AS commercants
         FROM jours j ORDER BY j.jour`, [Math.min(30, Math.max(7, Number(days) || 7))]);
    return rows;
  }

  return { dashboard, dailySeries };
}

module.exports = { createStatsService };
