'use strict';

// ============================================================================================
// STOCKS ET DISPONIBILITÉ (phase 6.5, point 5).
//
// La règle qui compte : le stock est la conséquence d'une VENTE, pas d'une intention. Chaque
// mouvement est une ligne de `stock_movements`, jamais un compteur modifié à la main. On peut donc
// toujours répondre à « d'où vient ce chiffre ? » et corriger sans mentir.
//
// FIABILITÉ, garantie par la base et non par l'interface :
//   • la sortie de stock se fait dans la MÊME transaction que la commande ;
//   • `UPDATE … WHERE stock_quantity >= $quantite` : deux ventes simultanées ne peuvent pas rendre
//     le stock négatif ni vendre deux fois la même bouteille (la seconde attend, puis échoue) ;
//   • l'annulation/refus RESTITUE le stock, une seule fois : un mouvement de sens inverse est écrit,
//     et la contrainte d'unicité empêche de le faire deux fois pour la même commande ;
//   • le réapprovisionnement est un mouvement explicite ('restock'), tracé avec son auteur.
// ============================================================================================

const { badRequest, conflict, forbidden, notFound } = require('../../http/http');
const { withTransaction } = require('../../db/pool');
const { createNotificationService } = require('../notifications/service');

function createStockService({ pool, audit, notifications = null }) {
  const notificationService = notifications || createNotificationService({ pool });
  /**
   * Réserve le stock d'une commande. À appeler DANS la transaction de création de la commande.
   * `FOR UPDATE` sur le produit : la ligne est verrouillée jusqu'au COMMIT, ce qui sérialise deux
   * commandes concurrentes sur le même produit. La condition `stock_quantity >= $2` fait le reste.
   */
  async function reserver(client, { venueId, lignes, orderId, acteurId = null }) {
    for (const ligne of lignes) {
      if (!ligne.product.track_stock) continue;
      const { rows } = await client.query(
        `UPDATE products SET stock_quantity = stock_quantity - $2
          WHERE id = $1 AND venue_id = $3 AND track_stock AND stock_quantity >= $2
          RETURNING stock_quantity`,
        [ligne.product.id, ligne.quantity, venueId]);
      if (!rows.length) {
        // Soit le stock a fondu entre la lecture et l'écriture, soit le produit n'est plus suivi.
        // La condition SQL `stock_quantity >= $2` GARANTIT qu'aucun stock négatif ne peut exister,
        // même avec deux commandes simultanées : c'est la base qui tranche, pas le code.
        throw conflict(`Stock insuffisant pour « ${ligne.product.name} » : il reste moins de ${ligne.quantity} unité(s).`,
          'INSUFFICIENT_STOCK');
      }
      const apres = Number(rows[0].stock_quantity);
      const avant = apres + Number(ligne.quantity);
      await client.query(
        `INSERT INTO stock_movements (venue_id, product_id, order_id, delta, reason, created_by,
                                      quantite_avant, quantite_apres, motif)
         VALUES ($1,$2,$3,$4,'order',$5,$6,$7,$8)`,
        [venueId, ligne.product.id, orderId, -ligne.quantity, acteurId,
          avant, apres, `Commande ${orderId ? 'enregistrée' : 'client'}`]);
      if (avant > 0 && apres === 0) {
        await notificationService.alerterRupture(client, {
          venueId, productId: ligne.product.id, productName: ligne.product.name,
          quantiteAvant: avant, source: 'order', orderId,
        });
      }
    }
  }

  /**
   * Restitue le stock d'une commande annulée ou refusée. Idempotent : la seconde restitution de la
   * même commande ne fait rien (il n'existe qu'un mouvement 'order' à contre-balancer).
   */
  async function restituer(client, { venueId, orderId, acteurId = null, motif = '' }) {
    // Verrou sur la commande : deux annulations simultanées ne peuvent pas restituer deux fois.
    await client.query('SELECT id FROM orders WHERE id = $1 AND venue_id = $2 FOR UPDATE', [orderId, venueId]);
    const { rows: sorties } = await client.query(
      `SELECT m.product_id, m.delta FROM stock_movements m
        WHERE m.order_id = $1 AND m.venue_id = $2 AND m.reason = 'order' FOR UPDATE`,
      [orderId, venueId]);
    for (const sortie of sorties) {
      const quantite = -sortie.delta;                      // delta négatif à la vente
      if (quantite <= 0) continue;
      const { rows: deja } = await client.query(
        `SELECT 1 FROM stock_movements WHERE order_id = $1 AND product_id = $2 AND reason = 'cancel'`,
        [orderId, sortie.product_id]);
      if (deja.length) continue;                           // déjà restitué : on ne double pas
      await client.query(
        `UPDATE products SET stock_quantity = stock_quantity + $2 WHERE id = $1`, [sortie.product_id, quantite]);
      const { rows: [actuel] } = await client.query(
        'SELECT stock_quantity FROM products WHERE id = $1', [sortie.product_id]);
      const apresRestitution = Number(actuel.stock_quantity);
      await client.query(
        `INSERT INTO stock_movements (venue_id, product_id, order_id, delta, reason, created_by,
                                      quantite_avant, quantite_apres, motif)
         VALUES ($1,$2,$3,$4,'cancel',$5,$6,$7,$8)`,
        [venueId, sortie.product_id, orderId, quantite, acteurId,
          apresRestitution - quantite, apresRestitution,
          `Commande annulée ou refusée${motif ? ` : ${String(motif).slice(0, 120)}` : ''}`]);
    }
    if (sorties.length) {
      await client.query(
        `INSERT INTO audit_log (venue_id, actor_id, actor_label, action, entity_type, entity_id, summary, request_id)
         VALUES ($1,$2,'','stock.restored','order',$3,$4,'')`,
        [venueId, acteurId, orderId,
          `Stock restitué (${sorties.length} produit(s))${motif ? ` : ${String(motif).slice(0, 120)}` : ''}.`]);
    }
    return sorties.length;
  }

  /** Réapprovisionnement ou correction. Delta positif = entrée, négatif = sortie motivée.
   * Peut recevoir le client d'une transaction existante pour rendre une correction d'inventaire
   * atomique avec la modification de la fiche produit.
   */
  async function ajuster({ venueId, productId, delta, motif = '', acteur, client: clientFourni = null }) {
    const valeur = Number(delta);
    if (!Number.isInteger(valeur) || valeur === 0) throw badRequest('Indiquez une quantité entière non nulle.', 'DELTA_INVALID');
    if (Math.abs(valeur) > 100000) throw badRequest('Quantité hors limites.', 'DELTA_INVALID');
    if (valeur < 0 && !String(motif).trim()) {
      throw badRequest('Une sortie manuelle de stock doit être motivée (casse, perte, inventaire).', 'REASON_REQUIRED');
    }
    const executer = async (client) => {
      const { rows } = await client.query(
        `SELECT id, name, track_stock, stock_quantity FROM products
          WHERE id = $1 AND venue_id = $2 AND deleted_at IS NULL FOR UPDATE`, [productId, venueId]);
      if (!rows.length) throw notFound('Produit introuvable dans cet établissement.', 'PRODUCT_NOT_FOUND');
      const produit = rows[0];
      if (!produit.track_stock) {
        throw conflict('Ce produit ne suit pas son stock : activez le suivi avant d’ajuster une quantité.',
          'STOCK_NOT_TRACKED');
      }
      if (Number(produit.stock_quantity) + valeur < 0) {
        throw conflict(`Impossible : le stock de « ${produit.name} » deviendrait négatif `
          + `(actuel : ${produit.stock_quantity}).`, 'NEGATIVE_STOCK');
      }
      const { rows: apres } = await client.query(
        `UPDATE products SET stock_quantity = stock_quantity + $2 WHERE id = $1 RETURNING stock_quantity`,
        [productId, valeur]);
      const raison = valeur > 0 ? 'restock' : 'adjustment';
      const motifFinal = String(motif || (valeur > 0 ? 'Réapprovisionnement' : 'Ajustement')).trim().slice(0, 200);
      await client.query(
        `INSERT INTO stock_movements (venue_id, product_id, delta, reason, created_by,
                                      quantite_avant, quantite_apres, motif)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [venueId, productId, valeur, raison, acteur?.userId || null,
          Number(produit.stock_quantity), Number(apres[0].stock_quantity), motifFinal]);
      const quantiteAvant = Number(produit.stock_quantity);
      const quantiteApres = Number(apres[0].stock_quantity);
      await client.query(
        `INSERT INTO audit_log (venue_id, actor_id, actor_label, action, entity_type, entity_id, summary, request_id)
         VALUES ($1,$2,$3,'stock.adjusted','product',$4,$5,'')`,
        [venueId, acteur?.userId || null, acteur?.displayName || '', String(productId),
          `Stock de « ${produit.name} » : ${quantiteAvant} → ${quantiteApres} (${valeur > 0 ? '+' : ''}${valeur})`
          + `${motifFinal ? ` — ${motifFinal.slice(0, 120)}` : ''}.`]);
      if (quantiteAvant > 0 && quantiteApres === 0) {
        await notificationService.alerterRupture(client, {
          venueId, productId, productName: produit.name,
          quantiteAvant, source: 'adjustment',
        });
      }
      return { productId, avant: quantiteAvant, apres: quantiteApres, delta: valeur };
    };
    // Ne jamais ouvrir une deuxième transaction si l'appelant en possède déjà une.
    return clientFourni ? executer(clientFourni) : withTransaction(pool, executer);
  }

  /** Tableau de bord des stocks : restant, vendu, entrées, ruptures, meilleures ventes. */
  async function tableau(venueId, { limite = 200 } = {}) {
    const { rows } = await pool.query(
      `SELECT v.product_id AS id, v.name, v.track_stock, v.restant AS stock_quantity,
              v.vendus, v.entrees, v.ajustements, v.annulations,
              p.price_xof, c.name AS categorie
         FROM v_stock_par_produit v
         JOIN products p ON p.id = v.product_id
         LEFT JOIN categories c ON c.id = p.category_id
        WHERE v.venue_id = $1 AND p.deleted_at IS NULL
        ORDER BY v.vendus DESC, v.name
        LIMIT $2`, [venueId, Math.min(500, Number(limite) || 200)]);

    const ruptures = rows.filter((r) => r.track_stock && Number(r.stock_quantity) <= 0);
    const suivis = rows.filter((r) => r.track_stock);
    return {
      produits: rows,
      resume: {
        suivis: suivis.length,
        ruptures: ruptures.length,
        unitesVendues: suivis.reduce((somme, r) => somme + Number(r.vendus), 0),
        unitesRestantes: suivis.reduce((somme, r) => somme + Number(r.stock_quantity), 0),
      },
      ruptures: ruptures.map((r) => ({ id: r.id, name: r.name, vendus: r.vendus })),
      meilleuresVentes: suivis.filter((r) => Number(r.vendus) > 0).slice(0, 10)
        .map((r) => ({ id: r.id, name: r.name, vendus: r.vendus, restant: r.stock_quantity })),
    };
  }

  /** Historique des mouvements d'un produit (vente, annulation, réappro, perte). */
  async function historique(venueId, productId, { limite = 100 } = {}) {
    const { rows: produit } = await pool.query(
      'SELECT id, name, track_stock, stock_quantity FROM products WHERE id = $1 AND venue_id = $2', [productId, venueId]);
    if (!produit.length) throw notFound('Produit introuvable dans cet établissement.', 'PRODUCT_NOT_FOUND');
    const { rows } = await pool.query(
      `SELECT m.id, m.delta, m.reason, m.created_at, m.order_id,
              m.quantite_avant, m.quantite_apres, m.motif, m.created_by,
              u.display_name AS auteur, o.reference AS commande
         FROM stock_movements m
         LEFT JOIN users u ON u.id = m.created_by
         LEFT JOIN orders o ON o.id = m.order_id
        WHERE m.product_id = $1 AND m.venue_id = $2
        ORDER BY m.created_at DESC LIMIT $3`, [productId, venueId, Math.min(300, Number(limite) || 100)]);
    return { produit: produit[0], mouvements: rows };
  }

  return { reserver, restituer, ajuster, tableau, historique };
}

module.exports = { createStockService };
