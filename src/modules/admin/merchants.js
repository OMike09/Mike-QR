'use strict';

// Gestion des marchands par l'administration.
// Règles structurantes :
//  - un marchand est un utilisateur portant le rôle « merchant » ; ses établissements lui appartiennent ;
//  - les statuts sont ceux de la base : pending → active (validation), refused (motif obligatoire),
//    suspended / active (suspension, réactivation) ;
//  - une suspension révoque les sessions ouvertes : l'accès est coupé immédiatement ;
//  - une « suppression » est un ARCHIVAGE : aucune commande, aucun paiement, aucun historique supprimé.

const { badRequest, conflict, notFound, forbidden } = require('../../http/http');
const { withTransaction } = require('../../db/pool');
const {manager,portefeuille}=require('./merchant-scope');

// `correction` : l'administration demande une précision au marchand sans refuser son dossier.
const STATUTS = new Set(['pending', 'active', 'refused', 'suspended', 'correction']);

function createMerchantService({ pool }) {
  /**
   * Liste filtrable. Les filtres sont appliqués en SQL : aucun filtrage côté client.
   * `status` accepte la valeur spéciale « all ».
   */
  async function list({ search = '', status = 'all', city = '', venueId = '', limit = 50, offset = 0, responsable = null, from=null,to=null,merchantId=null } = {}) {
    const { rows } = await pool.query(
      `SELECT u.id, u.display_name, u.email, u.username, u.phone, u.status, u.status_reason,
              u.created_at, u.last_login_at, u.deleted_at,u.merchant_manager_id,
              (SELECT g.display_name FROM users g WHERE g.id=u.merchant_manager_id) AS responsable,
              (SELECT a.actor_label FROM audit_log a WHERE a.action='merchant.created' AND a.entity_type='user' AND a.entity_id=u.id::text ORDER BY a.occurred_at LIMIT 1) AS createur,
              count(DISTINCT v.id) FILTER (WHERE v.deleted_at IS NULL)::int AS venue_count,
              COALESCE(array_agg(DISTINCT v.name::text) FILTER (WHERE v.deleted_at IS NULL), '{}') AS venue_names,
              COALESCE(array_agg(DISTINCT v.city::text) FILTER (WHERE v.deleted_at IS NULL), '{}') AS cities,
              COALESCE(sum(o.total_xof) FILTER (WHERE o.payment_status = 'paid' AND o.status <> 'cancelled'), 0)::bigint AS revenue,
              count(DISTINCT o.id)::int AS order_count
         FROM users u
         LEFT JOIN venues v ON v.owner_id = u.id
         LEFT JOIN orders o ON o.venue_id = v.id
        WHERE EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'merchant')
          AND u.deleted_at IS NULL AND ($7::uuid IS NULL OR ${portefeuille('u','$7')})
          AND ($1 = '' OR u.display_name ILIKE '%' || $1 || '%' OR u.email ILIKE '%' || $1 || '%'
               OR u.username ILIKE '%' || $1 || '%' OR u.phone ILIKE '%' || $1 || '%')
          AND ($2 = 'all' OR u.status = $2 OR ($2 = 'active' AND u.status = 'activated'))
          AND ($3 = '' OR EXISTS (SELECT 1 FROM venues v2 WHERE v2.owner_id = u.id AND v2.city = $3 AND v2.deleted_at IS NULL))
          AND ($4::uuid IS NULL OR EXISTS (SELECT 1 FROM venues v3 WHERE v3.owner_id = u.id AND v3.id = $4 AND v3.deleted_at IS NULL))
          AND ($8::date IS NULL OR u.created_at >= $8::date)
          AND ($9::date IS NULL OR u.created_at < $9::date + 1)
          AND ($10::uuid IS NULL OR u.id=$10)
        GROUP BY u.id
        ORDER BY u.created_at DESC
        LIMIT $5 OFFSET $6`,
      [search.trim(), status, city.trim(), venueId || null, Math.min(200, Number(limit) || 50), Math.max(0, Number(offset) || 0), responsable,from,to,merchantId]);

    const { rows: villes } = await pool.query(
      `SELECT DISTINCT v.city FROM venues v JOIN users u ON u.id=v.owner_id WHERE v.deleted_at IS NULL AND v.city <> '' AND ($1::uuid IS NULL OR ${portefeuille('u','$1')}) ORDER BY v.city`,[responsable]);
    const { rows: etablissements } = await pool.query(
      `SELECT v.id, v.name FROM venues v JOIN users u ON u.id=v.owner_id WHERE v.deleted_at IS NULL AND ($1::uuid IS NULL OR ${portefeuille('u','$1')}) ORDER BY v.name`,[responsable]);
    const { rows: compteurs } = await pool.query(
      `SELECT count(*) FILTER (WHERE u.status = 'pending')::int AS pending,
              -- « activated » est un compte actif qui a utilisé son QR : il compte comme actif.
              count(*) FILTER (WHERE u.status IN ('active','activated'))::int AS active,
              count(*) FILTER (WHERE u.status = 'suspended')::int AS suspended,
              count(*) FILTER (WHERE u.status = 'refused')::int AS refused,
              count(*)::int AS total
         FROM users u
        WHERE u.deleted_at IS NULL AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'merchant') AND ($1::uuid IS NULL OR ${portefeuille('u','$1')})`,[responsable]);
    return { data: rows, filters: { cities: villes.map((v) => v.city), venues: etablissements }, counts: compteurs[0] };
  }

  async function detail(merchantId,responsable=null) {
    const { rows } = await pool.query(
      `SELECT u.id, u.display_name, u.email, u.username, u.phone, u.status, u.status_reason,
              u.created_at, u.last_login_at, u.must_change_password, u.deleted_at, u.email_verified_at,u.merchant_manager_id,
              (SELECT g.display_name FROM users g WHERE g.id=u.merchant_manager_id) AS responsable,
              (SELECT a.actor_label FROM audit_log a WHERE a.action='merchant.created' AND a.entity_type='user' AND a.entity_id=u.id::text ORDER BY a.occurred_at LIMIT 1) AS createur
         FROM users u
        WHERE u.id = $1 AND u.deleted_at IS NULL AND ($2::uuid IS NULL OR ${portefeuille('u','$2')})
          AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'merchant')`,
      [merchantId,responsable]);
    if (!rows.length) throw notFound('Marchand introuvable.');
    const merchant = rows[0];

    const { rows: venues } = await pool.query(
      `SELECT v.id, v.name, v.slug, v.venue_type, (SELECT label FROM venue_types WHERE code=v.venue_type) AS type_label, v.city, v.status, v.ordering_enabled, v.created_at,
              (SELECT count(*)::int FROM qr_codes q WHERE q.venue_id = v.id AND q.deleted_at IS NULL) AS qr_count,
              (SELECT count(*)::int FROM qr_codes q WHERE q.venue_id = v.id AND q.is_active AND q.deleted_at IS NULL) AS qr_active,
              (SELECT COALESCE(sum(q.scan_count),0)::int FROM qr_codes q WHERE q.venue_id = v.id) AS scans,
              (SELECT count(*)::int FROM orders o WHERE o.venue_id = v.id) AS orders,
              (SELECT count(*)::int FROM orders o WHERE o.venue_id = v.id AND o.status NOT IN ('completed','cancelled')) AS open_orders,
              (SELECT COALESCE(sum(o.total_xof),0)::bigint FROM orders o WHERE o.venue_id = v.id AND o.payment_status = 'paid' AND o.status <> 'cancelled') AS revenue
         FROM venues v WHERE v.owner_id = $1 AND v.deleted_at IS NULL ORDER BY v.created_at`, [merchantId]);

    const { rows: staff } = await pool.query(
      `SELECT vm.role_code, vm.employee_code, vm.status, u.display_name
         FROM venue_members vm JOIN users u ON u.id = vm.user_id
        WHERE vm.venue_id = ANY($1::uuid[]) AND vm.status <> 'removed' ORDER BY u.display_name`,
      [venues.map((v) => v.id)]);

    const { rows: history } = await pool.query(
      `SELECT occurred_at, actor_label, action, summary, entity_type
         FROM audit_log WHERE actor_id = $1 OR venue_id = ANY($2::uuid[])
        ORDER BY occurred_at DESC LIMIT 50`, [merchantId, venues.map((v) => v.id)]);

    return { ...merchant, venues, staff, history };
  }

  /** Change le statut d'un marchand et journalise l'opération, dans une seule transaction. */
  async function changeStatus({ merchantId, status, reason = '', actor, requestId = '', ip = '' }) {
    if (!STATUTS.has(status)) throw badRequest(`Statut inconnu : ${status}.`);
    if ((status === 'refused' || status === 'suspended' || status === 'correction') && String(reason).trim().length < 4) {
      throw badRequest('Un motif est obligatoire pour ce statut.', 'REASON_REQUIRED');
    }
    return withTransaction(pool, async (client) => {
      const { rows } = await client.query(
        `SELECT u.id, u.display_name, u.status FROM users u
          WHERE u.id = $1 AND u.deleted_at IS NULL AND ($2::uuid IS NULL OR ${portefeuille('u','$2')})
            AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'merchant')
          FOR UPDATE`, [merchantId,manager(actor)]);
      if (!rows.length) throw notFound('Marchand introuvable.');
      const avant = rows[0];
      if (status==='active' && ['pending','correction','refused'].includes(avant.status) && !actor.isPlatformAdmin) throw forbidden('La validation d’une demande d’ouverture est réservée au PDG.','ADMIN_ONLY');
      if (avant.status === status) throw conflict('Le compte est déjà dans ce statut.', 'STATUS_UNCHANGED');
      // Un compte refusé ne peut pas être « réactivé » : il faut d'abord le repasser par la validation.
      if (avant.status === 'refused' && status !== 'pending') {
        throw conflict('Un compte refusé doit repasser par la validation avant toute activation.', 'REFUSED_LOCKED');
      }
      const { rows: maj } = await client.query(
        `UPDATE users
            SET status = CASE
                  -- Un marchand réactivé qui avait déjà utilisé son QR d'activation retrouve
                  -- directement son statut « activated » : le retirer à chaque suspension
                  -- l'obligerait à rescanner un code qui n'existe plus.
                  WHEN $2 = 'active' AND EXISTS (SELECT 1 FROM merchant_activation_codes c
                                                  WHERE c.merchant_id = users.id AND c.status = 'used')
                  THEN 'activated' ELSE $2 END,
                status_reason = $3
          WHERE id = $1
         RETURNING id, display_name, status, status_reason`, [merchantId, status, String(reason).slice(0, 500)]);
      // Le marchand a déjà choisi son mot de passe à l'inscription, puis l'a confirmé en activant
      // son espace : l'exigence de changement ne doit pas survivre à la validation, sinon il serait
      // bloqué par la règle elle-même.
      await client.query(
        'UPDATE users SET must_change_password = false WHERE id = $1 AND status IN (\'active\', \'activated\')',
        [merchantId]);
      // Suspension / refus : toutes les sessions ouvertes sont révoquées immédiatement.
      if (status === 'suspended' || status === 'refused') {
        await client.query(
          `UPDATE sessions SET revoked_at = now(), revoked_reason = $2 WHERE user_id = $1 AND revoked_at IS NULL`,
          [merchantId, status]);
      }
      // Le compte et SES établissements avancent ensemble : valider un marchand sans ouvrir son
      // établissement le laisserait devant une porte fermée. On ne touche qu'aux établissements
      // qui suivent réellement le compte (en attente, actifs ou suspendus) — jamais aux fermés.
      const etablissementCible = { active: 'active', refused: 'suspended', suspended: 'suspended' }[status];
      if (etablissementCible) {
        await client.query(
          `UPDATE venues SET status = $2, status_reason = $3, updated_at = now()
            WHERE owner_id = $1 AND deleted_at IS NULL
              AND status IN ('pending','active','suspended')`,
          [merchantId, etablissementCible, String(reason).slice(0, 500)]);
      }
      const libelles = {
        active: avant.status === 'suspended' ? 'réactivé' : 'validé',
        refused: 'refusé', suspended: 'suspendu', pending: 'remis en attente de validation',
        correction: 'mis en correction (une précision est demandée au marchand)',
      };
      await client.query(
        `INSERT INTO audit_log (actor_id, actor_label, actor_role, action, entity_type, entity_id, summary, before_data, after_data, request_id)
         VALUES ($1,$2,$3,$4,'user',$5,$6,$7,$8,$9)`,
        [actor.userId, actor.displayName, (actor.roles || []).join(','),
          `merchant.${status === 'active' ? (avant.status === 'suspended' ? 'reactivated' : 'validated') : status}`,
          merchantId, `Compte marchand « ${avant.display_name} » ${libelles[status]}.${reason ? ` Motif : ${reason}` : ''}`,
          JSON.stringify({ status: avant.status }), JSON.stringify({ status, reason }), requestId]);
      return maj[0];
    });
  }

  /**
   * Archivage sécurisé. Refusé s'il reste des commandes ouvertes : on ne « supprime » jamais
   * un commerce en pleine activité. Aucune donnée commerciale n'est effacée.
   */
  async function archive({ merchantId, reason = '', actor, requestId = '' }) {
    if (String(reason).trim().length < 4) throw badRequest('Un motif est obligatoire pour une suppression.', 'REASON_REQUIRED');
    return withTransaction(pool, async (client) => {
      const { rows } = await client.query(
        `SELECT u.id, u.display_name, u.status FROM users u
          WHERE u.id = $1 AND u.deleted_at IS NULL AND ($2::uuid IS NULL OR ${portefeuille('u','$2')})
            AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'merchant')
          FOR UPDATE`, [merchantId,manager(actor)]);
      if (!rows.length) throw notFound('Marchand introuvable.');
      const { rows: ouvertes } = await client.query(
        `SELECT count(*)::int AS n FROM orders o JOIN venues v ON v.id = o.venue_id
          WHERE v.owner_id = $1 AND o.status NOT IN ('completed','cancelled')`, [merchantId]);
      if (ouvertes[0].n > 0) {
        throw conflict(`Impossible de supprimer : ${ouvertes[0].n} commande(s) encore ouverte(s). Clôturez-les d'abord.`, 'OPEN_ORDERS');
      }
      // Archives : le compte passe en « archived » et reçoit deleted_at. Les commandes, paiements et
      // historiques restent intacts (aucune suppression en cascade).
      await client.query(
        `UPDATE users SET status = 'archived', status_reason = $2, deleted_at = now() WHERE id = $1`,
        [merchantId, String(reason).slice(0, 500)]);
      await client.query(
        `UPDATE sessions SET revoked_at = now(), revoked_reason = 'archived' WHERE user_id = $1 AND revoked_at IS NULL`, [merchantId]);
      await client.query(
        `UPDATE venues SET status = 'closed', updated_at = now() WHERE owner_id = $1 AND deleted_at IS NULL`, [merchantId]);
      await client.query(
        `INSERT INTO audit_log (actor_id, actor_label, actor_role, action, entity_type, entity_id, summary, request_id)
         VALUES ($1,$2,$3,'merchant.archived','user',$4,$5,$6)`,
        [actor.userId, actor.displayName, (actor.roles || []).join(''), merchantId,
          `Compte marchand « ${rows[0].display_name} » archivé (aucune donnée commerciale supprimée). Motif : ${reason}`, requestId]);
      return { id: merchantId, status: 'archived' };
    });
  }

  /** Création d'un marchand par l'administration (inscription assistée). */
  async function create({ displayName, email, username, phone, passwordHash, city = 'Abidjan', venueName = '', venueType, actor, countryCode, branding={}, requestId = '' }) {
    return withTransaction(pool, async (client) => {
      if (!venueName && venueType) throw badRequest('Indiquez le nom de l’établissement.', 'VENUE_NAME_REQUIRED');
      const type = venueName ? await require('../venues/type-registry').findType(client, venueType) : null;
      if (venueName && !type?.registration_enabled) throw badRequest('Choisissez un type d’établissement proposé.', 'VENUE_TYPE');
      const pays=require('../countries/service');let code;const assigned=actor.roles?.includes('platform_agent')?(await require('./platform-agents').grant(client,actor,'create_merchant',true)).supervisor_id:manager(actor);
      if(pays.modeRecette()){
        if(actor.isPlatformAdmin)code=(await pays.paysObligatoire(client,countryCode)).code;
        else {
          const {rows:[g]}=await client.query(`SELECT u.country_code FROM users u JOIN platform_countries c ON c.code=u.country_code AND c.is_active WHERE u.id=$1 AND u.status IN ('active','activated') AND u.deleted_at IS NULL AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role_code='platform_manager') FOR SHARE OF u`,[assigned]);
          if(!g||countryCode&&countryCode!==g.country_code)throw badRequest('Le pays doit correspondre à celui du Gestionnaire.','COUNTRY_ASSIGNMENT_MISMATCH');code=g.country_code;
        }
      }
      const { rows } = await client.query(
        `INSERT INTO users (email, username, display_name, phone, password_hash, status, must_change_password,merchant_manager_id)
         VALUES ($1,$2,$3,$4,$5,$7,true,$6) RETURNING id, display_name, status`,
        [email || null, username || null, displayName, phone || '', passwordHash,assigned,venueName?'active':'pending']);
      const user = rows[0];
      if(code)await client.query("UPDATE users SET country_code=$2 WHERE id=$1",[user.id,code]);
      await client.query(`INSERT INTO user_roles (user_id, role_code, granted_by) VALUES ($1,'merchant',$2)`, [user.id, actor.userId]);
      let venue = null;
      if (venueName) {
        const slug = `${venueName}`.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
          .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || `etablissement-${user.id.slice(0, 8)}`;
        venue = (await client.query(
          `INSERT INTO venues (owner_id, name, slug, city, venue_type, status) VALUES ($1,$2,$3,$4,$5,'active') RETURNING id, name, status, venue_type`,
          [user.id, venueName, `${slug}-${user.id.slice(0, 4)}`, city, type.code])).rows[0];
      }
      if(venue)await require('../catalog/starter').ajouterCarteDeDepart(client,venue.id,type.code);
      if(venue)await require('../venues/public-contacts').save(client,venue.id,user.id,branding);
      else if(branding.logo||branding.cover||Object.values(branding.publicContacts||{}).some(Boolean))throw badRequest('Renseignez le nom de l’établissement pour ajouter ses coordonnées ou images.');
      if(code&&venue)await client.query("UPDATE venues SET country_code=$2 WHERE id=$1",[venue.id,code]);
      await client.query(
        `INSERT INTO audit_log (actor_id, actor_label, actor_role, action, entity_type, entity_id, summary, request_id)
         VALUES ($1,$2,$3,'merchant.created','user',$4,$5,$6)`,
        [actor.userId, actor.displayName, (actor.roles || []).join(''), user.id,
          `Marchand « ${displayName} » créé par l'administration${venue ? ' avec ouverture immédiate de son établissement' : ' sans établissement, en attente de validation'}.`, requestId]);
      return { ...user, venue,...(code?{countryCode:code}:{}) };
    });
  }

  return { list, detail, changeStatus, archive, create, STATUTS };
}

module.exports = { createMerchantService };
