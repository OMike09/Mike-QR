'use strict';

// Quotas séparés pour gérants, serveurs et comptes Marchand par établissement.
// Toute création/réactivation est contrôlée côté serveur sous verrou de la ligne établissement.
// Règle durable (non configurable par le navigateur) : un compte suspendu réserve toujours une
// place; un compte retiré/archivé (removed_at/deleted_at) n'en réserve plus. Le propriétaire compte
// pour une place tant que son compte n'est pas archivé. NULL signifie « aucune limite ».

const { badRequest, conflict, notFound } = require('../../http/http');
const { withTransaction } = require('../../db/pool');

const GROUPE = { venue_manager: 'managers', waiter: 'servers', waitress: 'servers' };
const LIBELLES = {
  managers: { plusieurs: 'Gérants', max: 'max_managers' },
  hotelStaff: { plusieurs: 'Membres du personnel hôtelier', max: 'max_hotel_staff' },
  servers: { plusieurs: 'Serveurs', max: 'max_servers' },
  merchants: { plusieurs: 'Comptes Marchand', max: 'max_merchants' },
};
const ROLES_QUOTA = { managers: ['venue_manager'], servers: ['waiter', 'waitress'] };

function creerQuotasService({ pool }) {
  const compteMarchands = async (client, venueId) => {
    const { rows } = await client.query(
      `SELECT ((SELECT count(*) FROM venues v JOIN users owner ON owner.id=v.owner_id
                 WHERE v.id=$1 AND owner.deleted_at IS NULL AND owner.status <> 'archived')
              + (SELECT count(*) FROM venue_merchant_accounts m JOIN users u ON u.id=m.user_id
                 WHERE m.venue_id=$1 AND m.status IN ('active','suspended')
                   AND m.user_id <> (SELECT owner_id FROM venues WHERE id=$1)
                   AND u.deleted_at IS NULL AND u.status <> 'archived'))::int AS n`, [venueId]);
    return Number(rows[0]?.n || 0);
  };

  async function etat(venueId) {
    const { rows } = await pool.query(
      `SELECT v.max_managers, v.max_servers, v.max_merchants,v.max_hotel_staff,
              (SELECT count(*)::int FROM venue_members m WHERE m.venue_id=v.id AND m.status<>'removed' AND m.role_code='hotel_employee') AS hotel_staff_utilises,
              (SELECT count(*)::int FROM venue_members m
                WHERE m.venue_id=v.id AND m.status <> 'removed' AND m.role_code='venue_manager') AS managers_utilises,
              (SELECT count(*)::int FROM venue_members m
                WHERE m.venue_id=v.id AND m.status <> 'removed' AND m.role_code IN ('waiter','waitress')) AS servers_utilises
         FROM venues v WHERE v.id=$1 AND v.deleted_at IS NULL`, [venueId]);
    if (!rows.length) throw notFound('Établissement introuvable.', 'VENUE_NOT_FOUND');
    const ligne = rows[0];
    const merchantsUsed = await compteMarchands(pool, venueId);
    const formater = (groupe, used, max) => ({
      groupe, libelle: LIBELLES[groupe].plusieurs, utilises: Number(used),
      maximum: max === null ? null : Number(max),
      restants: max === null ? null : Math.max(0, Number(max) - Number(used)),
      atteint: max !== null && Number(used) >= Number(max),
      texte: max === null ? `${used} ${LIBELLES[groupe].plusieurs.toLowerCase()} (aucune limite)`
        : `${used} ${LIBELLES[groupe].plusieurs} sur ${max} autorisés`,
    });
    return {
      hotelStaff: formater('hotelStaff',ligne.hotel_staff_utilises,ligne.max_hotel_staff),
      managers: formater('managers', ligne.managers_utilises, ligne.max_managers),
      servers: formater('servers', ligne.servers_utilises, ligne.max_servers),
      merchants: formater('merchants', merchantsUsed, ligne.max_merchants),
    };
  }

  async function verifierPlace(client, venueId, role) {
    const groupe = GROUPE[role];
    if (!groupe) return;
    const { rows } = await client.query(
      'SELECT max_managers, max_servers FROM venues WHERE id=$1 FOR UPDATE', [venueId]);
    if (!rows.length) throw notFound('Établissement introuvable.', 'VENUE_NOT_FOUND');
    const maximum = rows[0][LIBELLES[groupe].max];
    if (maximum === null) return;
    const { rows: compte } = await client.query(
      `SELECT count(*)::int AS n FROM venue_members
        WHERE venue_id=$1 AND status <> 'removed' AND role_code=ANY($2::code_court[])`, [venueId, ROLES_QUOTA[groupe]]);
    if (Number(compte[0].n) >= Number(maximum)) {
      throw conflict(`${compte[0].n} ${LIBELLES[groupe].plusieurs} sur ${maximum} autorisés : aucune place n’est disponible.`,
        'STAFF_QUOTA_REACHED');
    }
  }

  async function verifierPlaceMarchand(client, venueId, merchantId) {
    const { rows: venueRows } = await client.query(
      'SELECT id, owner_id, max_merchants, status FROM venues WHERE id=$1 AND deleted_at IS NULL FOR UPDATE', [venueId]);
    if (!venueRows.length) throw notFound('Établissement introuvable.', 'VENUE_NOT_FOUND');
    const venue = venueRows[0];
    if (venue.status === 'closed') throw conflict('Un établissement fermé ne peut pas recevoir un compte Marchand.', 'VENUE_CLOSED');
    if (String(venue.owner_id) === String(merchantId)) {
      throw conflict('Le propriétaire est déjà inclus dans le quota et ne peut pas être rattaché une seconde fois.',
        'MERCHANT_ALREADY_OWNER');
    }
    const { rows: userRows } = await client.query(
      `SELECT u.id FROM users u WHERE u.id=$1 AND u.deleted_at IS NULL AND u.status IN ('active','activated')
         AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role_code='merchant') FOR UPDATE`, [merchantId]);
    if (!userRows.length) throw notFound('Compte Marchand actif introuvable.', 'MERCHANT_ACCOUNT_NOT_FOUND');
    const { rows: current } = await client.query(
      'SELECT status FROM venue_merchant_accounts WHERE venue_id=$1 AND user_id=$2 FOR UPDATE', [venueId, merchantId]);
    if (current[0] && current[0].status !== 'removed') return; // une réactivation ne consomme pas une deuxième place
    const used = await compteMarchands(client, venueId);
    if (venue.max_merchants !== null && used >= Number(venue.max_merchants)) {
      throw conflict(`${used} comptes Marchand sur ${venue.max_merchants} autorisés : augmentez le quota avant d’en ajouter un.`,
        'MERCHANT_QUOTA_REACHED');
    }
  }

  async function definir(venueId, { maxManagers, maxServers, maxMerchants, maxHotelStaff }, { actor } = {}) {
    for (const [name, value] of [['maxManagers', maxManagers], ['maxServers', maxServers], ['maxMerchants', maxMerchants], ['maxHotelStaff',maxHotelStaff]]) {
      if (value !== undefined && value !== null
          && (!Number.isInteger(Number(value)) || Number(value) < 0 || Number(value) > 500)) {
        throw badRequest(`${name} doit être un entier entre 0 et 500, ou vide pour « aucune limite ».`, 'QUOTA_INVALID');
      }
    }
    const result = await withTransaction(pool, async (client) => {
      const { rows } = await client.query(
        'SELECT id,name,max_managers,max_servers,max_merchants,max_hotel_staff FROM venues WHERE id=$1 AND deleted_at IS NULL FOR UPDATE', [venueId]);
      if (!rows.length) throw notFound('Établissement introuvable.', 'VENUE_NOT_FOUND');
      const before = rows[0];
      const fields = []; const values = [];
      for (const [input, column] of [['maxManagers','max_managers'],['maxServers','max_servers'],['maxMerchants','max_merchants'],['maxHotelStaff','max_hotel_staff']]) {
        const value = ({ maxManagers, maxServers, maxMerchants, maxHotelStaff })[input];
        if (value === undefined) continue;
        values.push(value === null || value === '' ? null : Number(value));
        fields.push(`${column}=$${values.length}`);
      }
      if (!fields.length) throw badRequest('Aucune limite fournie.', 'NOTHING_TO_CHANGE');
      values.push(venueId);
      await client.query(`UPDATE venues SET ${fields.join(',')} WHERE id=$${values.length}`, values);
      const apres = (input, ancien) => input === undefined ? ancien
        : (input === null || input === '' ? null : Number(input));
      const afficher = (valeur) => valeur === null ? '∞' : String(valeur);
      await client.query(
        `INSERT INTO audit_log (venue_id,actor_id,actor_label,action,entity_type,entity_id,summary,request_id)
         VALUES ($1::uuid,$2::uuid,$3,'staff.quotas_changed','venue',$4,$5,$6)`,
        [venueId, actor?.userId || null, actor?.displayName || 'Administration', String(venueId),
          `Quotas de ${before.name} modifiés : Marchands ${afficher(before.max_merchants)} → ${afficher(apres(maxMerchants, before.max_merchants))}, `
            + `gérants ${afficher(before.max_managers)} → ${afficher(apres(maxManagers, before.max_managers))}, `
            + `serveurs ${afficher(before.max_servers)} → ${afficher(apres(maxServers, before.max_servers))} ; personnel hôtelier ${afficher(before.max_hotel_staff)} → ${afficher(apres(maxHotelStaff,before.max_hotel_staff))}.`,
          '']);
      return true;
    });
    return result ? etat(venueId) : null;
  }

  async function listerMarchands(venueId) {
    const { rows } = await pool.query(
      `SELECT u.id,u.display_name,u.email,u.username,u.status AS user_status,
              'owner'::text AS account_status,true AS is_owner,NULL::timestamptz AS linked_at
         FROM venues v JOIN users u ON u.id=v.owner_id WHERE v.id=$1 AND v.deleted_at IS NULL
       UNION ALL
       SELECT u.id,u.display_name,u.email,u.username,u.status AS user_status,
              m.status AS account_status,false AS is_owner,m.created_at AS linked_at
         FROM venue_merchant_accounts m JOIN users u ON u.id=m.user_id
        WHERE m.venue_id=$1 AND m.status <> 'removed' AND u.deleted_at IS NULL AND u.status <> 'archived'
          AND m.user_id <> (SELECT owner_id FROM venues WHERE id=$1)
       ORDER BY is_owner DESC,display_name`, [venueId]);
    return rows;
  }

  async function attacherMarchand(venueId, merchantId, { actor } = {}) {
    return withTransaction(pool, async (client) => {
      if (!merchantId) throw badRequest('Choisissez un compte Marchand.', 'MERCHANT_ACCOUNT_REQUIRED');
      await verifierPlaceMarchand(client, venueId, merchantId);
      const { rows: existing } = await client.query(
        `SELECT id,venue_id,user_id,status,created_at FROM venue_merchant_accounts
          WHERE venue_id=$1 AND user_id=$2 FOR UPDATE`, [venueId, merchantId]);
      if (existing[0]?.status === 'active') return existing[0];
      const previousStatus = existing[0]?.status || null;
      const { rows } = await client.query(
        `INSERT INTO venue_merchant_accounts (venue_id,user_id,status,granted_by,removed_at)
         VALUES ($1,$2,'active',$3,NULL)
         ON CONFLICT (venue_id,user_id) DO UPDATE SET status='active',granted_by=EXCLUDED.granted_by,removed_at=NULL,updated_at=now()
         RETURNING id,venue_id,user_id,status,created_at`, [venueId, merchantId, actor?.userId || null]);
      await client.query(
        `INSERT INTO audit_log (venue_id,actor_id,actor_label,action,entity_type,entity_id,target_user_id,summary)
         VALUES ($1::uuid,$2::uuid,$3,'merchant.account_linked','user',$4,$5::uuid,$6)`,
        [venueId, actor?.userId || null, actor?.displayName || 'Administration', String(merchantId), merchantId,
          previousStatus ? `Compte Marchand ${merchantId} réactivé (${previousStatus} → active) dans l’établissement ${venueId}.`
            : `Compte Marchand ${merchantId} rattaché à l’établissement ${venueId}.`]);
      return rows[0];
    });
  }

  async function statutMarchand(venueId, merchantId, status, { actor } = {}) {
    if (!['active','suspended','removed'].includes(status)) throw badRequest('Statut attendu : active, suspended ou removed.', 'MERCHANT_LINK_STATUS');
    return withTransaction(pool, async (client) => {
      await client.query('SELECT id FROM venues WHERE id=$1 AND deleted_at IS NULL FOR UPDATE', [venueId]);
      const { rows } = await client.query(
        `SELECT m.id,m.status FROM venue_merchant_accounts m JOIN users u ON u.id=m.user_id
          WHERE m.venue_id=$1 AND m.user_id=$2 AND u.deleted_at IS NULL FOR UPDATE OF m`, [venueId, merchantId]);
      if (!rows.length) throw notFound('Compte Marchand rattaché introuvable.', 'MERCHANT_LINK_NOT_FOUND');
      if (rows[0].status === status) return { userId: merchantId, status };
      if (status === 'active' && rows[0].status === 'removed') await verifierPlaceMarchand(client, venueId, merchantId);
      await client.query(
        `UPDATE venue_merchant_accounts SET status=$3::code_court,
            removed_at=CASE WHEN $3::code_court='removed'::code_court THEN now() ELSE NULL END,updated_at=now()
          WHERE venue_id=$1 AND user_id=$2`, [venueId, merchantId, status]);
      await client.query(
        `INSERT INTO audit_log (venue_id,actor_id,actor_label,action,entity_type,entity_id,target_user_id,summary)
         VALUES ($1::uuid,$2::uuid,$3,'merchant.account_status','user',$4,$5::uuid,$6)`,
        [venueId, actor?.userId || null, actor?.displayName || 'Administration', String(merchantId), merchantId,
          `Lien du compte Marchand ${merchantId} : ${rows[0].status} → ${status}.`]);
      return { userId: merchantId, status };
    });
  }

  return { etat, verifierPlace, verifierPlaceMarchand, definir, listerMarchands, attacherMarchand, statutMarchand };
}

module.exports = { creerQuotasService, GROUPE, LIBELLES };
