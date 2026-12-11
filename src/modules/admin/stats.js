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
const {portefeuille}=scope;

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
        WHERE u.deleted_at IS NULL AND ($1::uuid IS NULL OR ${portefeuille('u','$1')}) AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'merchant')`,[responsable]),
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
          count(DISTINCT o.id) FILTER (WHERE o.status IN ('confirmed','preparing','ready'))::int AS confirmed,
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
  async function dailySeries(days = 7,responsable=null,range=null) {
    const { rows } = await pool.query(
      `WITH jours AS (
         SELECT generate_series(COALESCE($3::date,CURRENT_DATE-($1::int-1)),COALESCE($4::date,CURRENT_DATE),interval '1 day') AS jour
       )
       SELECT to_char(j.jour, 'YYYY-MM-DD') AS jour,
              (SELECT count(*)::int FROM orders o WHERE date_trunc('day', o.created_at) = j.jour AND ${scope.lieux('o.venue_id','$2')}) AS commandes,
              (SELECT count(*)::int FROM qr_scans s JOIN qr_codes q ON q.id=s.qr_code_id WHERE date_trunc('day', s.scanned_at) = j.jour AND NOT s.is_repeat AND ${scope.lieux('q.venue_id','$2')}) AS scans,
              (SELECT count(*)::int FROM users u WHERE date_trunc('day', u.created_at) = j.jour AND ($2::uuid IS NULL OR ${portefeuille('u','$2')})
                 AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'merchant')) AS marchands
         FROM jours j ORDER BY j.jour`, [Math.min(range?.multi?90:30, Math.max(range?.multi?1:7,Math.trunc(Number(days))||7)),responsable,range?.from||null,range?.to||null]);
    return rows;
  }

  async function indicateursPeriode(responsable,series,droits){
    const from=series[0]?.jour,to=series.at(-1)?.jour;if(!from||!to)return null;
    const args=[from,to,responsable];
    const [commandes,decisions,classement,alertes]=await Promise.all([
      droits.orders?pool.query(`SELECT count(*)::int AS total,count(*) FILTER(WHERE o.status='pending')::int AS pending,
        count(*) FILTER(WHERE o.status IN ('served','completed'))::int AS served${droits.payments?`,count(*) FILTER(WHERE ${VALIDEE_PAYEE})::int AS paid,COALESCE(sum(${MONTANT}) FILTER(WHERE ${VALIDEE_PAYEE}),0)::bigint AS revenue`:''}
        FROM orders o ${droits.payments?'LEFT JOIN cash_receipts r ON r.order_id=o.id AND r.venue_id=o.venue_id':''}
        WHERE o.created_at >= $1::date AND o.created_at < ($2::date+1) AND ${scope.lieux('o.venue_id','$3')}`,args):null,
      droits.audit?pool.query(`SELECT count(*) FILTER(WHERE a.action='merchant.created')::int AS assisted,
        count(*) FILTER(WHERE a.action='merchant.validated')::int AS validated,count(*) FILTER(WHERE a.action='merchant.refused')::int AS refused
        FROM audit_log a JOIN users u ON u.id::text=a.entity_id AND a.entity_type='user'
        WHERE a.occurred_at >= $1::date AND a.occurred_at < ($2::date+1) AND ($3::uuid IS NULL OR ${portefeuille('u','$3')})`,args):null,
      droits.orders?pool.query(`SELECT v.id,v.name,count(*)::int AS commandes,count(*) FILTER(WHERE o.status IN ('served','completed'))::int AS servies
        FROM orders o JOIN venues v ON v.id=o.venue_id WHERE v.deleted_at IS NULL AND o.created_at >= $1::date AND o.created_at < ($2::date+1) AND ${scope.lieux('v.id','$3')}
        GROUP BY v.id,v.name ORDER BY commandes DESC,v.name,v.id LIMIT 10`,args):null,
      droits.orders?pool.query(`SELECT count(*)::int AS retard FROM orders o WHERE o.status='pending' AND o.created_at >= $1::date AND o.created_at < ($2::date+1) AND o.created_at <= now()-interval '24 hours' AND ${scope.lieux('o.venue_id','$3')}`,args):null,
    ]);
    return {from,to,ranking:classement?.rows||null,alerts:alertes?.rows[0]||null,merchants:series.reduce((n,j)=>n+j.marchands,0),orders:commandes?.rows[0]||null,decisions:decisions?.rows[0]||null};
  }

  return { dashboard, dailySeries, indicateursPeriode };
}

module.exports = { createStatsService, EN_ATTENTE, VALIDEE_PAYEE, MONTANT };
