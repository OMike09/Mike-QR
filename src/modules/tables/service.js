'use strict';

// Tables (points de service) d'un établissement.
//
// Règles structurantes :
//  • le NUMÉRO est unique par établissement (index en base), mais deux établissements peuvent
//    chacun avoir leur « Table 1 » ; l'identifiant technique (UUID) est distinct du numéro ;
//  • une table « occupée » n'est jamais déduite d'un scan : elle le devient à l'enregistrement
//    d'une commande (voir `occupyForOrder`) ou sur action explicite du personnel ;
//  • libérer une table ne supprime aucune commande et n'annule aucun paiement : on clôt
//    l'occupation, on garde tout, et on prévient s'il reste une dette ;
//  • une table désactivée ou archivée refuse toute nouvelle commande (contrôlé en base).

const crypto = require('crypto');
const { conflict, notFound, badRequest, forbidden } = require('../../http/http');
const { withTransaction } = require('../../db/pool');
const { libelleTable, nomEnregistre } = require('./libelle');

const MAX_TABLES = 200;

function createTableService({ pool }) {
  /** Verrou par établissement : deux créations simultanées ne peuvent pas choisir le même numéro. */
  const verrou = async (client, venueId) => {
    const cle = BigInt('0x' + crypto.createHash('sha1').update(`tables:${venueId}`).digest('hex').slice(0, 15)).toString();
    await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [cle]);
  };

  /**
   * Liste complète, avec l'occupation en cours et, pour chaque table occupée, la commande
   * réelle qui l'occupe : client, référence, montant, paiement, nombre de commandes actives.
   */
  async function list(venueId, { userId = null } = {}) {
    const { rows } = await pool.query(
      `SELECT sp.id, sp.kind, sp.label, sp.number, sp.seats, sp.zone, sp.is_active, sp.created_at,
              ta.id AS assignment_id, ta.user_id AS assigned_user_id, ta.names AS assigned_user_name,
              ta.role_code AS assigned_role, ta.started_at AS assigned_at,
              o.id AS occupation_id, o.opened_at, o.guest_count,
              c.id AS commande_id, c.reference AS commande_reference, c.order_number, c.customer_name,
              c.total_xof, c.payment_status, c.status AS commande_statut,
              (SELECT count(*)::int FROM orders oc
                WHERE oc.service_point_id = sp.id AND oc.status NOT IN ('completed','cancelled')) AS commandes_actives,
              (SELECT COALESCE(sum(oc.total_xof),0)::bigint FROM orders oc
                WHERE oc.service_point_id = sp.id AND oc.status NOT IN ('completed','cancelled','refused')) AS montant_actif,
              (SELECT COALESCE(sum(oc.total_xof),0)::bigint FROM orders oc
                WHERE oc.service_point_id = sp.id AND oc.payment_status <> 'paid'
                  AND oc.status NOT IN ('cancelled','refused')) AS reste_du,
              (SELECT count(*)::int FROM orders oh WHERE oh.service_point_id = sp.id) AS commandes_historique,
              (SELECT count(*)::int FROM orders od WHERE od.service_point_id = sp.id
                 AND od.status IN ('pending','confirmed','preparing','ready')) AS commandes_a_traiter,
              qr.public_code, qr.is_active AS qr_active, qr.last_scan_at, qr.scan_count
         FROM service_points sp
         LEFT JOIN table_occupations o ON o.service_point_id = sp.id AND o.closed_at IS NULL
         LEFT JOIN LATERAL (
           SELECT a.id,a.user_id,a.started_at,vm.role_code,
             string_agg(u.display_name, ', ') OVER () AS names
           FROM table_assignments a JOIN users u ON u.id=a.user_id
           JOIN venue_members vm ON vm.venue_id=a.venue_id AND vm.user_id=a.user_id AND vm.status='active'
           WHERE a.service_point_id=sp.id AND a.venue_id=sp.venue_id AND a.ended_at IS NULL AND u.deleted_at IS NULL AND u.status='active'
           ORDER BY (a.user_id=$2) DESC NULLS LAST,a.started_at,a.id LIMIT 1
         ) ta ON true
         LEFT JOIN orders c ON c.id = (
                SELECT o2.id FROM orders o2
                 WHERE o2.service_point_id = sp.id AND o2.status NOT IN ('completed','cancelled')
                 ORDER BY o2.created_at DESC LIMIT 1)
         LEFT JOIN qr_codes qr ON qr.service_point_id = sp.id AND qr.kind = 'table'
                AND qr.is_active AND qr.deleted_at IS NULL
        WHERE sp.venue_id = $1 AND sp.deleted_at IS NULL
          AND ($2::uuid IS NULL OR ta.user_id=$2)
        ORDER BY sp.number NULLS LAST, sp.label`, [venueId, userId]);
    return rows.map((ligne) => ({
      ...ligne,
      label: libelleTable(ligne.label, ligne.number),
      statut: !ligne.is_active ? 'desactivee' : (ligne.occupation_id ? 'occupee' : 'disponible'),
    }));
  }

  async function detail(venueId, tableId) {
    const toutes = await list(venueId);
    const table = toutes.find((ligne) => ligne.id === tableId);
    if (!table) throw notFound('Table introuvable dans cet établissement.');
    const { rows: historique } = await pool.query(
      `SELECT o.id, o.opened_at, o.closed_at, o.guest_count, o.close_reason,
              (SELECT count(*)::int FROM orders ox WHERE ox.service_point_id = o.service_point_id
                 AND ox.created_at >= o.opened_at AND (o.closed_at IS NULL OR ox.created_at <= o.closed_at)) AS commandes,
              (SELECT COALESCE(sum(ox.total_xof),0)::bigint FROM orders ox WHERE ox.service_point_id = o.service_point_id
                 AND ox.created_at >= o.opened_at AND (o.closed_at IS NULL OR ox.created_at <= o.closed_at)) AS montant
         FROM table_occupations o WHERE o.service_point_id = $1 AND o.venue_id = $2
        ORDER BY o.opened_at DESC LIMIT 30`, [tableId, venueId]);
    return { ...table, historique };
  }

  /** Création : le numéro peut être choisi ; il est refusé s'il est déjà pris dans l'établissement. */
  async function create(venueId, input = {}) {
    return withTransaction(pool, async (client) => {
      await verrou(client, venueId);
      const { rows: compte } = await client.query(
        'SELECT count(*)::int AS n FROM service_points WHERE venue_id = $1 AND kind = $2 AND deleted_at IS NULL', [venueId, 'table']);
      if (compte[0].n >= MAX_TABLES) throw conflict(`Limite de ${MAX_TABLES} tables atteinte.`, 'TABLE_LIMIT');

      let numero = input.number === undefined || input.number === null || input.number === ''
        ? null : Number(input.number);
      if (numero !== null) {
        if (!Number.isInteger(numero) || numero < 1 || numero > 9999) {
          throw badRequest('Le numéro de table doit être un entier entre 1 et 9999.', 'TABLE_NUMBER');
        }
        const { rowCount } = await client.query(
          'SELECT 1 FROM service_points WHERE venue_id = $1 AND kind = $2 AND number = $3 AND deleted_at IS NULL',
          [venueId, 'table', numero]);
        if (rowCount) throw conflict(`La table n° ${numero} existe déjà dans cet établissement.`, 'TABLE_NUMBER_TAKEN');
      } else {
        const { rows: libre } = await client.query(
          `SELECT COALESCE(MAX(number), 0) + 1 AS suivant FROM service_points
            WHERE venue_id = $1 AND kind = 'table'`, [venueId]);
        numero = libre[0].suivant;
      }
      // Le nom enregistré PORTE le numéro : sans cela, le client lit « TABLE » sur son téléphone.
      const nom = String(nomEnregistre(input.label, numero)).slice(0, 80);
      const sieges = input.seats === undefined || input.seats === null || input.seats === ''
        ? null : Number(input.seats);
      if (sieges !== null && (!Number.isInteger(sieges) || sieges < 1 || sieges > 100)) {
        throw badRequest('Le nombre de places doit être un entier entre 1 et 100.', 'TABLE_SEATS');
      }
      const { rows } = await client.query(
        `INSERT INTO service_points (venue_id, kind, label, number, seats, zone)
         VALUES ($1,'table',$2,$3,$4,$5) RETURNING id, kind, label, number, seats, zone, is_active`,
        [venueId, nom, numero, sieges, String(input.zone || '').slice(0, 80)]);
      await client.query(
        `INSERT INTO audit_log (venue_id, actor_id, action, entity_type, entity_id, summary)
         VALUES ($1,$2,'table.created','service_point',$3,$4)`,
        [venueId, input.actorId || null, rows[0].id, `Table « ${nom} » (n° ${numero}) créée.`]);
      return rows[0];
    });
  }

  async function modifier(venueId, tableId, donnees = {}, { actorId = null } = {}) {
    return withTransaction(pool, async (client) => {
      await verrou(client, venueId);
      const { rows: existante } = await client.query(
        'SELECT id, label, number FROM service_points WHERE id = $1 AND venue_id = $2 AND deleted_at IS NULL', [tableId, venueId]);
      if (!existante.length) throw notFound('Table introuvable dans cet établissement.');
      const champs = []; const valeurs = [venueId, tableId]; let i = 3;
      const ajouter = (colonne, valeur) => { champs.push(`${colonne} = $${i}`); valeurs.push(valeur); i += 1; };
      // Numéro effectif de la table : celui qu'on renomme s'il change, sinon celui déjà en base.
      // Il sert à composer le nom, pour que le nom porte TOUJOURS le bon numéro.
      const numeroCourant = donnees.number !== undefined && donnees.number !== null && donnees.number !== ''
        ? Number(donnees.number) : Number(existante[0].number);

      if (donnees.number !== undefined && donnees.number !== null && donnees.number !== '') {
        const numero = Number(donnees.number);
        if (!Number.isInteger(numero) || numero < 1 || numero > 9999) throw badRequest('Numéro de table invalide.', 'TABLE_NUMBER');
        const { rowCount } = await client.query(
          'SELECT 1 FROM service_points WHERE venue_id = $1 AND kind = $2 AND number = $3 AND id <> $4 AND deleted_at IS NULL',
          [venueId, 'table', numero, tableId]);
        if (rowCount) throw conflict(`La table n° ${numero} existe déjà dans cet établissement.`, 'TABLE_NUMBER_TAKEN');
        ajouter('number', numero);
      }
      if (donnees.label !== undefined) {
        // Même règle qu'à la création : renommer « Terrasse » la table 3 donne « Terrasse 3 ».
        const nom = String(nomEnregistre(donnees.label, numeroCourant)).slice(0, 80);
        if (nom.length < 2) throw badRequest('Le nom de la table doit contenir au moins 2 caractères.', 'TABLE_LABEL');
        ajouter('label', nom);
      }
      // Changer le numéro d'une table sans changer son nom laisserait « Table 08 » sur la table 12 :
      // le nom suit toujours le numéro quand il n'a pas été fourni explicitement.
      if (donnees.number !== undefined && donnees.label === undefined
          && Number(donnees.number) !== Number(existante[0].number)) {
        // On repart du nom SANS son ancien numéro (« Table 12 » + 21 → « Table 21 », pas
        // « Table 12 21 »). Le suffixe numérique final n'est retiré que s'il EST l'ancien numéro.
        const ancien = String(existante[0].label || '');
        const sansNumero = ancien
          .replace(new RegExp(`(^|[^0-9])${Number(existante[0].number)}([^0-9]*)$`), '$1')
          .trim();
        ajouter('label', String(nomEnregistre(sansNumero, numeroCourant)).slice(0, 80));
      }
      if (donnees.seats !== undefined) {
        const sieges = donnees.seats === null || donnees.seats === '' ? null : Number(donnees.seats);
        if (sieges !== null && (!Number.isInteger(sieges) || sieges < 1 || sieges > 100)) throw badRequest('Nombre de places invalide.', 'TABLE_SEATS');
        ajouter('seats', sieges);
      }
      if (donnees.zone !== undefined) ajouter('zone', String(donnees.zone).slice(0, 80));
      if (donnees.isActive !== undefined) {
        // Désactiver une table occupée laisserait une occupation sans issue : on refuse.
        if (!donnees.isActive) {
          const { rowCount } = await client.query(
            'SELECT 1 FROM table_occupations WHERE service_point_id = $1 AND closed_at IS NULL', [tableId]);
          if (rowCount) throw conflict('Cette table est occupée : libérez-la avant de la désactiver.', 'TABLE_OCCUPIED');
        }
        ajouter('is_active', Boolean(donnees.isActive));
      }
      if (!champs.length) throw badRequest('Aucune modification fournie.', 'NOTHING_TO_UPDATE');
      const { rows } = await client.query(
        `UPDATE service_points SET ${champs.join(', ')}, updated_at = now()
          WHERE venue_id = $1 AND id = $2 AND deleted_at IS NULL
          RETURNING id, kind, label, number, seats, zone, is_active`, valeurs);
      await client.query(
        `INSERT INTO audit_log (venue_id, actor_id, action, entity_type, entity_id, summary)
         VALUES ($1,$2,'table.updated','service_point',$3,$4)`,
        [venueId, actorId, tableId, `Table « ${rows[0].label} » modifiée.`]);
      return rows[0];
    });
  }

  /**
   * Archivage : la table disparaît de l'interface mais rien n'est effacé. Refusé si une
   * occupation est en cours (il faut d'abord libérer) — l'historique reste consultable en base.
   */
  async function archiver(venueId, tableId, { actorId = null, motif = '' } = {}) {
    return withTransaction(pool, async (client) => {
      const { rows } = await client.query(
        `UPDATE service_points SET deleted_at = now(), is_active = false, updated_at = now()
          WHERE id = $1 AND venue_id = $2 AND deleted_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM table_occupations o WHERE o.service_point_id = $1 AND o.closed_at IS NULL)
          RETURNING id, label, number`, [tableId, venueId]);
      if (!rows.length) {
        const { rows: existe } = await client.query('SELECT id FROM service_points WHERE id = $1 AND venue_id = $2 AND deleted_at IS NULL', [tableId, venueId]);
        if (!existe.length) throw notFound('Table introuvable dans cet établissement.');
        throw conflict('Cette table est occupée : libérez-la avant de l’archiver.', 'TABLE_OCCUPIED');
      }
      // Le QR est désactivé (jamais supprimé : ses scans restent dans l'historique).
      await client.query(
        'UPDATE qr_codes SET is_active = false, updated_at = now() WHERE service_point_id = $1 AND is_active AND deleted_at IS NULL', [tableId]);
      await client.query(
        `UPDATE table_assignments SET ended_at=now(),note=CASE WHEN note='' THEN 'Attribution clôturée : table archivée.' ELSE note END
          WHERE venue_id=$1 AND service_point_id=$2 AND ended_at IS NULL`, [venueId, tableId]);
      await client.query(
        `INSERT INTO audit_log (venue_id, actor_id, action, entity_type, entity_id, summary)
         VALUES ($1,$2,'table.archived','service_point',$3,$4)`,
        [venueId, actorId, tableId, `Table « ${rows[0].label} » archivée (aucune commande supprimée).${motif ? ` Motif : ${motif}` : ''}`]);
      return rows[0];
    });
  }

  /** Occupation liée à une commande : idempotente, ne crée pas de doublon si déjà occupée. */
  async function occupyForOrder(client, { venueId, tableId, orderId = null, openedBy = null }) {
    const { rows: table } = await client.query(
      'SELECT id, label, number, is_active FROM service_points WHERE id = $1 AND venue_id = $2 AND deleted_at IS NULL FOR UPDATE',
      [tableId, venueId]);
    if (!table.length) throw notFound('Table introuvable dans cet établissement.');
    if (!table[0].is_active) throw conflict('Cette table est désactivée : aucune commande n’est acceptée.', 'TABLE_DISABLED');
    const { rows: ouverte } = await client.query(
      'SELECT id, opened_at FROM table_occupations WHERE service_point_id = $1 AND closed_at IS NULL', [tableId]);
    if (ouverte.length) return { occupation: ouverte[0], creee: false };
    const { rows } = await client.query(
      `INSERT INTO table_occupations (venue_id, service_point_id, opened_by, order_id)
       VALUES ($1,$2,$3,$4) RETURNING id, opened_at`, [venueId, tableId, openedBy, orderId]).catch(() => ({ rows: [] }));
    if (!rows.length) {
      // Course entre deux commandes simultanées : l'autre transaction a créé l'occupation.
      const { rows: seconde } = await client.query(
        'SELECT id, opened_at FROM table_occupations WHERE service_point_id = $1 AND closed_at IS NULL', [tableId]);
      return { occupation: seconde[0], creee: false };
    }
    await client.query(
      `INSERT INTO audit_log (venue_id, actor_id, action, entity_type, entity_id, summary)
       VALUES ($1,$2,'table.occupied','service_point',$3,$4)`,
      [venueId, openedBy, tableId, `${table[0].label} occupée par une commande.`]);
    return { occupation: rows[0], creee: true };
  }

  async function occupy(venueId, tableId, { openedBy, guestCount = null }) {
    return withTransaction(pool, async (client) => {
      const { rows: table } = await client.query(
        'SELECT id, label, number, is_active FROM service_points WHERE id = $1 AND venue_id = $2 AND deleted_at IS NULL', [tableId, venueId]);
      if (!table.length) throw notFound('Table introuvable dans cet établissement.');
      if (!table[0].is_active) throw conflict('Cette table est désactivée.', 'TABLE_DISABLED');
      try {
        const { rows } = await client.query(
          `INSERT INTO table_occupations (venue_id, service_point_id, opened_by, guest_count)
           VALUES ($1,$2,$3,$4) RETURNING id, opened_at`, [venueId, tableId, openedBy, guestCount]);
        await client.query(
          `INSERT INTO audit_log (venue_id, actor_id, action, entity_type, entity_id, summary)
           VALUES ($1,$2,'table.occupied','service_point',$3,$4)`,
          [venueId, openedBy, tableId, `${table[0].label} occupée.`]);
        return { ...rows[0], table: table[0] };
      } catch (error) {
        if (error.code === '23505') throw conflict(`${table[0].label} est déjà occupée.`, 'TABLE_ALREADY_OCCUPIED');
        throw error;
      }
    });
  }

  /**
   * Libération : clôt l'occupation, ne touche ni aux commandes ni aux paiements.
   * Si des commandes restent impayées, l'appelant doit avoir confirmé (force=true) : on renvoie
   * sinon un 409 détaillé pour que l'interface affiche l'avertissement AVANT d'agir.
   */
  async function release(venueId, tableId, { closedBy, reason = 'service_termine', force = false } = {}) {
    return withTransaction(pool, async (client) => {
      const { rows: table } = await client.query(
        'SELECT id, label, number FROM service_points WHERE id = $1 AND venue_id = $2 AND deleted_at IS NULL', [tableId, venueId]);
      if (!table.length) throw notFound('Table introuvable dans cet établissement.');
      const { rows: occupation } = await client.query(
        'SELECT id, opened_at FROM table_occupations WHERE service_point_id = $1 AND closed_at IS NULL FOR UPDATE', [tableId]);
      if (!occupation.length) throw badRequest('Cette table n’est pas occupée.', 'TABLE_NOT_OCCUPIED');

      // Dette réelle = total des commandes actives non soldées moins les paiements confirmés.
      const { rows: dette } = await client.query(
        `SELECT count(*)::int AS nombre,
                COALESCE(sum(o.total_xof - COALESCE((SELECT sum(p.amount_xof) FROM payments p
                            WHERE p.order_id = o.id AND p.status = 'confirmed'), 0)), 0)::bigint AS montant
           FROM orders o WHERE o.venue_id = $1 AND o.service_point_id = $2
            AND o.status NOT IN ('completed','cancelled','refused') AND o.payment_status <> 'paid'`, [venueId, tableId]);
      if (dette[0].nombre > 0 && !force) {
        const erreur = conflict(
          `${dette[0].nombre} commande(s) non payée(s) sur cette table (${dette[0].montant} F CFA). Confirmez la libération : rien ne sera effacé.`,
          'UNPAID_ORDERS');
        erreur.details = { commandesImpayees: dette[0].nombre, montantDu: Number(dette[0].montant) };
        throw erreur;
      }

      const { rows } = await client.query(
        `UPDATE table_occupations SET closed_at = now(), closed_by = $3, close_reason = $4
          WHERE id = $1 AND venue_id = $2 RETURNING id, opened_at, closed_at`,
        [occupation[0].id, venueId, closedBy, String(reason).slice(0, 120)]);
      await client.query(
        `INSERT INTO audit_log (venue_id, actor_id, action, entity_type, entity_id, summary)
         VALUES ($1,$2,'table.released','service_point',$3,$4)`,
        [venueId, closedBy, tableId,
          `${table[0].label} libérée.${dette[0].nombre ? ` ${dette[0].nombre} commande(s) impayée(s) conservée(s) : ${dette[0].montant} F CFA.` : ''}`]);
      return { ...rows[0], commandesImpayees: dette[0].nombre, montantDu: Number(dette[0].montant) };
    });
  }

  return { list, detail, create, modifier, archiver, occupy, occupyForOrder, release, MAX_TABLES };
}

module.exports = { createTableService };
