'use strict';

// ============================================================================================
// CIRCUIT SIMPLIFIÉ DE COMMANDE — trois étapes, aucun formulaire d'encaissement.
//
//   NOUVELLE  ──(accepter)──►  ACCEPTÉE  ──(servir)──►  SERVIE
//
// Ce que ce module change, et pourquoi :
//
//   • « Servie » CONFIRME LE RÈGLEMENT. Le personnel a reçu l'argent et remis la commande : c'est
//     un seul geste. Auparavant, il fallait remplir une fiche (montant, moyen, référence) pour
//     clôturer, ce qui ralentissait le service. On n'invente AUCUN paiement : on date la
//     confirmation (`payment_confirmed_at`) et on garde la comptabilité honnête.
//
//   • L'UTILISATEUR, LA DATE ET L'HEURE sont enregistrés automatiquement à chaque étape
//     (`accepted_by`, `accepted_at`, `served_by`, `served_at`). Aucune saisie.
//
//   • LES ÉTAPES INTERMÉDIAIRES du circuit détaillé (En préparation, Prête) ne sont pas
//     supprimées de la base : des commandes peuvent s'y trouver. Elles sont RAMENÉES à
//     « Acceptée » à l'affichage, sans rien effacer. Une commande déjà « Prête » se sert
//     normalement.
//
//   • Le montant n'est jamais saisi : il vient de `total_xof`, calculé à partir du panier.
// ============================================================================================

const { badRequest, conflict, notFound } = require('../../http/http');
const { withTransaction } = require('../../db/pool');
const { libelleTable } = require('../tables/libelle');

/** Statuts internes ramenés aux trois étapes visibles par le personnel. */
const ETAPES = { nouvelle: ['pending'], acceptee: ['confirmed', 'preparing', 'ready'], servie: ['served', 'completed'] };

function etapeDe(statut) {
  if (ETAPES.nouvelle.includes(statut)) return 'nouvelle';
  if (ETAPES.acceptee.includes(statut)) return 'acceptee';
  if (ETAPES.servie.includes(statut)) return 'servie';
  return statut; // cancelled, refused : gardés tels quels, l'historique les affiche
}

/**
 * Journalise une transition dans `order_status_history`.
 * Colonnes réelles (vérifiées en base) : order_id, status, actor_id, actor_label, reason, source.
 * Le libellé d'acteur est obligatoire : on le relit, avec un repli explicite plutôt qu'une chaîne vide.
 */
async function journaliserStatut(client, { venueId, orderId, statut, acteurId, avant = '', motif = '' }) {
  // `venue_id` est obligatoire dans cette table : on le transmet, c'est aussi ce qui garantit
  // qu'aucune ligne de journal ne peut être rattachée à un autre établissement.
  const { rows } = await client.query('SELECT display_name FROM users WHERE id = $1', [acteurId]);
  const label = rows[0]?.display_name || 'Personnel';
  await client.query(
    `INSERT INTO order_status_history (venue_id, order_id, status, actor_id, actor_label, reason, source)
     VALUES ($1,$2,$3,$4,$5,$6,'staff')`,
    [venueId, orderId, statut, acteurId, label,
      String(motif || (avant ? `${avant} → ${statut}` : '')).slice(0, 300)]);
}

const {occuperAuService}=require('./occupation');

function createCircuitService({ pool, stock = null }) {
  /**
   * Accepte une commande. Idempotent : appeler deux fois ne crée pas d'erreur, renvoie l'état.
   * Refuse une commande déjà servie (on ne revient pas en arrière).
   */
  async function accepter({ venueId, orderId, acteurId }) {
    return withTransaction(pool, async (client) => {
      const { rows } = await client.query(
        'SELECT id, reference, status FROM orders WHERE venue_id = $1 AND id = $2 FOR UPDATE', [venueId, orderId]);
      if (!rows.length) throw notFound('Commande introuvable dans cet établissement.');
      const commande = rows[0];
      if (etapeDe(commande.status) === 'acceptee') return { order: commande, deja: true };
      if (etapeDe(commande.status) !== 'nouvelle') {
        throw conflict(`Cette commande est déjà « ${etapeDe(commande.status)} » : elle ne peut plus être acceptée.`,
          'INVALID_TRANSITION');
      }
      const { rows: maj } = await client.query(
        `UPDATE orders SET status = 'confirmed', accepted_at = now(), accepted_by = $3, updated_at = now()
          WHERE venue_id = $1 AND id = $2 RETURNING *`, [venueId, orderId, acteurId]);
      await journaliserStatut(client, { venueId, orderId, statut: 'confirmed', acteurId, avant: 'pending' });
      await client.query(
        `INSERT INTO audit_log (venue_id, actor_id, action, entity_type, entity_id, summary)
         VALUES ($1,$2,'order.accepted','order',$3,$4)`,
        [venueId, acteurId, orderId, `Commande ${commande.reference} acceptée.`]);
      return { order: maj[0], deja: false };
    });
  }

  /**
   * Marque une commande SERVIE : le personnel a reçu l'argent et remis la commande.
   * C'est le seul geste demandé. Aucun montant, aucun moyen de paiement, aucune référence.
   */
  async function servir({ venueId, orderId, acteurId }) {
    return withTransaction(pool, async (client) => {
      const { rows } = await client.query(
        'SELECT id, reference, status, total_xof, payment_status FROM orders WHERE venue_id = $1 AND id = $2 FOR UPDATE',
        [venueId, orderId]);
      if (!rows.length) throw notFound('Commande introuvable dans cet établissement.');
      const commande = rows[0];
      if (etapeDe(commande.status) === 'servie') {
        // Réparation idempotente d'un éventuel reçu manquant : la contrainte PRIMARY KEY sur
        // order_id garantit qu'un rejeu ne crédite jamais deux fois la caisse.
        await client.query(
          `INSERT INTO cash_receipts (order_id, venue_id, amount_xof, received_by, received_at, source)
           SELECT id, venue_id, total_xof, COALESCE(payment_confirmed_by, served_by),
                  COALESCE(served_at, payment_confirmed_at, updated_at), 'served'
             FROM orders WHERE id=$1 AND venue_id=$2 AND status IN ('served','completed')
           ON CONFLICT (order_id) DO NOTHING`, [orderId, venueId]);
        return { order: commande, deja: true };
      }
      if (etapeDe(commande.status) === 'nouvelle') {
        throw conflict('Acceptez la commande avant de la marquer servie.', 'NOT_ACCEPTED');
      }
      if (commande.status === 'cancelled' || commande.status === 'refused') {
        throw conflict('Cette commande a été annulée : elle ne peut pas être servie.', 'CANCELLED');
      }

      // Le statut « servie » suffit : plus besoin d'être « payée » pour clôturer. Le règlement est
      // confirmé par ce geste même, et daté. `payment_status` garde sa valeur d'origine : si un
      // paiement détaillé a été enregistré, il reste enregistré ; sinon il reste « unpaid », et
      // c'est `payment_confirmed_at` qui dit que l'argent a été reçu.
      const { rows: maj } = await client.query(
        `UPDATE orders
            SET status = 'served', served_at = now(), served_by = $3::uuid,
                payment_confirmed_at = COALESCE(payment_confirmed_at, now()),
                payment_confirmed_by = COALESCE(payment_confirmed_by, $3::uuid),
                updated_at = now()
          WHERE venue_id = $1 AND id = $2 RETURNING *`, [venueId, orderId, acteurId]);
      await occuperAuService(client,maj[0],acteurId);
      const recu = await client.query(
        `INSERT INTO cash_receipts (order_id, venue_id, amount_xof, received_by, received_at, source)
         VALUES ($1,$2,$3,$4,COALESCE($5::timestamptz, now()),'served')
         ON CONFLICT (order_id) DO NOTHING`,
        [orderId, venueId, Number(maj[0].total_xof), acteurId, maj[0].served_at]);
      await journaliserStatut(client, { venueId, orderId, statut: 'served', acteurId, avant: commande.status });
      await client.query(
        `INSERT INTO audit_log (venue_id, actor_id, action, entity_type, entity_id, summary)
         VALUES ($1,$2,'order.served','order',$3,$4)`,
        [venueId, acteurId, orderId,
          `Commande ${commande.reference} servie : règlement confirmé (${Number(commande.total_xof)} F CFA).`]);
      return { order: maj[0], deja: false, receiptCreated: recu.rowCount > 0 };
    });
  }

  /** Annule une commande non servie. Le stock réservé est restitué (jamais de perte silencieuse). */
  async function annuler({ venueId, orderId, acteurId, motif = '' }) {
    return withTransaction(pool, async (client) => {
      const { rows } = await client.query(
        'SELECT id, reference, status, payment_status FROM orders WHERE venue_id = $1 AND id = $2 FOR UPDATE',
        [venueId, orderId]);
      if (!rows.length) throw notFound('Commande introuvable dans cet établissement.');
      const commande = rows[0];
      if (etapeDe(commande.status) === 'servie') {
        throw conflict('Une commande servie ne peut plus être annulée : enregistrez un remboursement.', 'ALREADY_SERVED');
      }
      if (commande.status === 'cancelled') return { order: commande, deja: true };
      const { rows: maj } = await client.query(
        `UPDATE orders SET status = 'cancelled', cancelled_at = now(), cancel_reason = $3, updated_at = now()
          WHERE venue_id = $1 AND id = $2 RETURNING *`, [venueId, orderId, String(motif).slice(0, 300)]);
      if (stock) await stock.restituer(client, { venueId, orderId, acteurId, motif: motif || 'annulation' });
      await client.query('SELECT kit76_restituer($1,$2)',[venueId,orderId]);
      await client.query(
        `INSERT INTO audit_log (venue_id, actor_id, action, entity_type, entity_id, summary)
         VALUES ($1,$2,'order.cancelled','order',$3,$4)`,
        [venueId, acteurId, orderId, `Commande ${commande.reference} annulée.`]);
      return { order: maj[0], deja: false };
    });
  }

  /** Les trois vues demandées, avec les commandes du jour par défaut. */
  async function lignes({ venueId, etape = 'nouvelle', limite = 100 }) {
    if (!ETAPES[etape]) throw badRequest(`Étape inconnue : ${etape}.`);
    const { rows } = await pool.query(
      `SELECT o.id, o.reference, o.order_number, o.status, o.total_xof, o.created_at,
              o.customer_name, o.customer_phone, o.customer_note, o.served_at, o.accepted_at,
              o.payment_confirmed_at,
              COALESCE(o.table_label, sp.label) AS table_label,
              COALESCE(o.table_number, sp.number) AS table_number,
              ua.display_name AS acceptee_par, us.display_name AS servie_par,
              (SELECT COALESCE(json_agg(json_build_object('nom', oi.product_name, 'quantite', oi.quantity,
                                                          'prix', oi.unit_price_xof) ORDER BY oi.id), '[]'::json)
                 FROM order_items oi WHERE oi.order_id = o.id) AS articles
         FROM orders o
         LEFT JOIN service_points sp ON sp.id = o.service_point_id
         LEFT JOIN users ua ON ua.id = o.accepted_by
         LEFT JOIN users us ON us.id = o.served_by
        WHERE o.venue_id = $1 AND o.status = ANY($2::text[])
        ORDER BY ${etape === 'servie' ? 'o.served_at DESC NULLS LAST' : 'o.created_at ASC'}
        LIMIT $3`, [venueId, ETAPES[etape], Math.min(Number(limite) || 100, 300)]);
    return rows.map((l) => ({
      ...l,
      // Numéro garanti : « Table 08 », jamais « TABLE » (voir tables/libelle.js).
      table_label: libelleTable(l.table_label, l.table_number),
      etape: etapeDe(l.status),
    }));
  }

  /**
   * Les commandes SERVIES d'une journée (aujourd'hui par défaut). Sans date, on lit le jour en
   * cours ; avec une date, on relit une journée passée. Aucune ligne n'est modifiée : c'est la
   * consultation de l'historique, conservé comme avant.
   */
  async function servies({ venueId, jour = null, limite = 300, timezone = "Africa/Abidjan" }) {
    const filtreJour = `(r.received_at AT TIME ZONE COALESCE((SELECT name FROM pg_timezone_names WHERE name=$4),'Africa/Abidjan'))::date = COALESCE($2::date,
                (now() AT TIME ZONE COALESCE((SELECT name FROM pg_timezone_names WHERE name=$4),'Africa/Abidjan'))::date)`;
    const [{ rows }, { rows: totaux }] = await Promise.all([
      pool.query(
        `SELECT o.id, o.reference, o.order_number, o.status, o.total_xof, o.created_at, o.served_at,
                r.received_at, o.customer_name, o.customer_phone, o.customer_note,
                COALESCE(o.table_label, sp.label) AS table_label,
                COALESCE(o.table_number, sp.number) AS table_number,
                us.display_name AS servie_par,
                (SELECT COALESCE(json_agg(json_build_object('nom', oi.product_name, 'quantite', oi.quantity,
                                                            'prix', oi.unit_price_xof) ORDER BY oi.id), '[]'::json)
                   FROM order_items oi WHERE oi.order_id = o.id) AS articles
           FROM cash_receipts r JOIN orders o ON o.id=r.order_id
           LEFT JOIN service_points sp ON sp.id = o.service_point_id
           LEFT JOIN users us ON us.id = o.served_by
          WHERE r.venue_id = $1 AND o.status IN ('served','completed') AND ${filtreJour}
          ORDER BY r.received_at DESC
          LIMIT $3`, [venueId, jour, Math.min(Number(limite) || 300, 500),timezone]),
      pool.query(
        `SELECT COALESCE(sum(r.amount_xof),0)::bigint AS total, count(*)::int AS recus
           FROM cash_receipts r JOIN orders o ON o.id=r.order_id
          WHERE r.venue_id=$1 AND o.status IN ('served','completed') AND ${filtreJour.replaceAll("$4","$3")}`,
        [venueId, jour, timezone]),
    ]);
    for (const ligne of rows) ligne.table_label = libelleTable(ligne.table_label, ligne.table_number);
    return { jour: jour || null, commandes: rows, total: Number(totaux[0].total), reçus: totaux[0].recus };
  }

  /** Compteurs des trois vues — la source unique du badge du menu. */
  async function compteurs(venueId) {
    const { rows } = await pool.query(
      `SELECT
         count(*) FILTER (WHERE status = 'pending')::int AS nouvelle,
         count(*) FILTER (WHERE status IN ('confirmed','preparing','ready'))::int AS acceptee,
         count(*) FILTER (WHERE status IN ('served','completed') AND served_at >= date_trunc('day', now()))::int AS servie_jour
       FROM orders WHERE venue_id = $1`, [venueId]);
    return rows[0];
  }

  return { accepter, servir, annuler, lignes, servies, compteurs, ETAPES, etapeDe };
}

module.exports = { createCircuitService, ETAPES, etapeDe };
