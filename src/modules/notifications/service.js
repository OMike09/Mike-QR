'use strict';

// Notifications persistantes, isolées par utilisateur et établissement.
// Les alertes de rupture sont créées dans la transaction du mouvement de stock :
// aucune commande ou correction ne peut valider un passage à zéro sans sa notification.

const { notFound } = require('../../http/http');

function createNotificationService({ pool }) {
  /** Appelé par le service de stock pendant la transaction qui fait passer le produit à zéro. */
  async function alerterRupture(client, { venueId, productId, productName, quantiteAvant, source, orderId = null }) {
    const { rows: reglages } = await client.query(
      "SELECT value FROM platform_settings WHERE key = 'stock.alert_staff_at_zero'");
    const valeur = reglages[0]?.value;
    // Une base ancienne sans cette clé conserve le comportement historique activé par défaut.
    const active = !reglages.length || valeur === true || valeur === 'true';
    if (!active) return 0;

    const nom = String(productName || 'Produit').slice(0, 100);
    const titre = 'Rupture de stock';
    const corps = `Le produit « ${nom} » est épuisé. Pensez à le réapprovisionner.`;
    const { rowCount } = await client.query(
      `WITH candidats AS (
         SELECT v.owner_id AS user_id
           FROM venues v
          WHERE v.id = $1
         UNION
         SELECT u.merchant_manager_id FROM venues v JOIN users u ON u.id=v.owner_id
          WHERE v.id=$1 AND u.deleted_at IS NULL AND u.merchant_manager_id IS NOT NULL
         UNION
         SELECT vm.user_id
           FROM venue_members vm
          WHERE vm.venue_id = $1 AND vm.status = 'active'
            AND (NOT EXISTS(SELECT 1 FROM user_roles g WHERE g.user_id=vm.user_id AND g.role_code='platform_manager')
                 OR EXISTS(SELECT 1 FROM venues v JOIN users o ON o.id=v.owner_id WHERE v.id=$1 AND o.merchant_manager_id=vm.user_id AND o.deleted_at IS NULL))
       ), destinataires AS (
         SELECT u.id AS user_id
           FROM candidats c
           JOIN users u ON u.id = c.user_id
          WHERE u.deleted_at IS NULL
            AND u.status IN ('active','activated')
            AND NOT u.is_platform_admin
            AND NOT EXISTS (
              SELECT 1 FROM user_permissions refuse
               WHERE refuse.user_id = u.id
                 AND refuse.permission_code = 'notifications.view'
                 AND refuse.allowed = false
            )
            AND (
              EXISTS (
                SELECT 1
                  FROM user_roles ur
                  JOIN role_permissions rp ON rp.role_code = ur.role_code
                 WHERE ur.user_id = u.id AND rp.permission_code = 'notifications.view'
              )
              OR EXISTS (
                SELECT 1 FROM user_permissions accorde
                 WHERE accorde.user_id = u.id
                   AND accorde.permission_code = 'notifications.view'
                   AND accorde.allowed = true
              )
            )
       )
       INSERT INTO notifications (user_id, venue_id, kind, title, body, data)
       SELECT d.user_id, $1, 'stock.out', $5, $6,
              jsonb_build_object(
                'productId', $2::text,
                'productName', $3::text,
                'quantityBefore', $4::integer,
                'quantityAfter', 0,
                'source', $7::text,
                'orderId', $8::text
              )
         FROM destinataires d`,
      [venueId, productId, nom, Number(quantiteAvant), titre, corps, String(source || 'stock'), orderId]);
    return rowCount || 0;
  }

  /** Notifications non lues du seul compte connecté, dans le seul établissement demandé. */
  async function lister({ userId, venueId, limite = 20 }) {
    const borne = Math.max(1, Math.min(50, Number(limite) || 20));
    const { rows } = await pool.query(
      `SELECT id, kind, title, body, data, read_at, created_at
         FROM notifications
        WHERE user_id = $1 AND venue_id = $2 AND read_at IS NULL
        ORDER BY created_at DESC, id DESC
        LIMIT $3`, [userId, venueId, borne]);
    return { notifications: rows };
  }

  /** Marque comme vue une notification qui appartient bien à l'utilisateur et à l'établissement. */
  async function marquerVue({ notificationId, userId, venueId }) {
    const { rows } = await pool.query(
      `UPDATE notifications SET read_at = COALESCE(read_at, now())
        WHERE id = $1 AND user_id = $2 AND venue_id = $3
        RETURNING id, read_at`, [notificationId, userId, venueId]);
    if (!rows.length) throw notFound('Notification introuvable.', 'NOTIFICATION_NOT_FOUND');
    return rows[0];
  }

  return { alerterRupture, lister, marquerVue };
}

module.exports = { createNotificationService };
