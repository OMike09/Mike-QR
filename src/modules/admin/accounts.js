'use strict';

// ============================================================================================
// CONTRÔLE DES COMPTES PAR L'ADMINISTRATEUR GÉNÉRAL (phase 6.5, point 1).
//
// Un seul endroit pour voir et agir sur TOUS les comptes : gestionnaires, marchands, gérants,
// serveurs. Ce module ne réimplémente pas les règles métier existantes — il s'appuie sur les
// services en place (managers, merchants, staff) là où ils existent, et complète ce qui manquait :
//   • lister tous les comptes, tous rôles confondus, avec leurs établissements ;
//   • modifier les informations d'un compte (identifiant compris, sous conditions) ;
//   • réinitialiser un accès : mot de passe provisoire affiché UNE fois, changement imposé ;
//   • activer / suspendre / réactiver, avec motif et trace ;
//   • voir l'historique des actions sur un compte.
//
// RÈGLES DE SÉCURITÉ (vérifiées ici, côté serveur, jamais seulement à l'écran) :
//   • aucun mot de passe n'est jamais lu, affiché ni renvoyé — seul un mot de passe provisoire
//     fraîchement généré est transmis une fois, à celui qui vient de le créer ;
//   • le compte principal du PDG ne peut être ni suspendu, ni archivé, ni renvoyé à un rôle
//     inférieur ; ses droits ne peuvent pas être retirés par un gestionnaire ;
//   • chaque intervention est écrite dans le journal d'audit (immuable) ET dans password_resets.
// ============================================================================================

const crypto = require('crypto');
const { badRequest, conflict, forbidden, notFound } = require('../../http/http');
const {manager,verifierMarchand,portefeuille}=require('./merchant-scope');
const verrouillerPortee=(db,id,acteur)=>manager(acteur)?verifierMarchand(db,id,acteur,true):undefined;
const { withTransaction } = require('../../db/pool');
const { hashPassword, validatePassword } = require('../security/passwords');

// Rôles « gérables » par ce module. Le compte du PDG est visible mais protégé.
const ROLES_GERES = {
  ogevent: 'OgEvent',
  ogevent_agent: 'Agent OgEvent',
  supplier: 'Fournisseur',
  waitress: 'Serveuse',
  platform_manager: 'Gestionnaire',
  merchant: 'Marchand',
  venue_manager: 'Gérant',
  waiter: 'Serveur / serveuse',
};

const STATUTS = ['pending', 'active', 'activated', 'suspended', 'blocked', 'archived'];

/** Mot de passe provisoire : lisible à voix haute, sans caractère ambigu. */
function motDePasseProvisoire() {
  return String(crypto.randomInt(0,1000000)).padStart(6,'0');
}

function createAccountsService({ pool, audit }) {
  // ------------------------------------------------------------------ lecture
  /** Tous les comptes, quel que soit leur rôle. Aucun hash, aucun jeton. */
  async function lister({ recherche = '', role = '', statut = '', limite = 200, decalage = 0,responsable=null } = {}) {
    const { rows } = await pool.query(
      `SELECT u.id, u.display_name, u.username, u.email, u.phone, u.status, u.status_reason,
              u.created_at, u.last_login_at, u.must_change_password, u.is_platform_admin,
              u.last_admin_change_at,
              COALESCE((SELECT array_agg(r.role_code::text ORDER BY r.role_code::text)
                          FROM user_roles r WHERE r.user_id = u.id), '{}') AS roles,
              -- ::text obligatoire : un tableau de varchar n'est pas décodé par le pilote, il
              -- arriverait sous forme de chaîne « {…} » et l'interface planterait à l'affichage.
              COALESCE((SELECT array_agg(DISTINCT v.name::text ORDER BY v.name::text)
                          FROM venue_members m JOIN venues v ON v.id = m.venue_id
                         WHERE m.user_id = u.id AND m.removed_at IS NULL), '{}') AS etablissements,
              COALESCE((SELECT array_agg(DISTINCT v.id::text)
                          FROM venue_members m JOIN venues v ON v.id = m.venue_id
                         WHERE m.user_id = u.id AND m.removed_at IS NULL), '{}') AS etablissement_ids
         FROM users u
        WHERE u.deleted_at IS NULL
          AND ($6::uuid IS NULL OR (${portefeuille('u','$6')} AND EXISTS(SELECT 1 FROM user_roles mr WHERE mr.user_id=u.id AND mr.role_code='merchant')))
          AND ($1 = '' OR u.display_name ILIKE '%' || $1 || '%' OR u.username ILIKE '%' || $1 || '%'
               OR COALESCE(u.email, '') ILIKE '%' || $1 || '%' OR COALESCE(u.phone, '') LIKE '%' || $1 || '%')
          AND ($2 = '' OR EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = $2))
          AND ($3 = '' OR u.status = $3)
        ORDER BY u.is_platform_admin DESC, u.created_at DESC
        LIMIT $4 OFFSET $5`,
      [String(recherche).trim(), role, statut, Math.min(500, Number(limite) || 200), Math.max(0, Number(decalage) || 0),responsable]);
    // Le compte principal est signalé comme protégé : l'interface n'a pas à deviner la règle.
    return rows.map((ligne) => ({
      ...ligne,
      protege: Boolean(ligne.is_platform_admin),
      roles_libelles: ligne.roles.map((code) => ROLES_GERES[code] || (code === 'platform_admin' ? 'Administrateur général' : code)),
    }));
  }

  async function detail(compteId) {
    const { rows } = await pool.query(
      `SELECT u.id, u.display_name, u.username, u.email, u.phone, u.status, u.status_reason,
              u.created_at, u.last_login_at, u.must_change_password, u.is_platform_admin, u.deleted_at
         FROM users u WHERE u.id = $1`, [compteId]);
    if (!rows.length) throw notFound('Compte introuvable.', 'ACCOUNT_NOT_FOUND');
    const compte = rows[0];
    const { rows: roles } = await pool.query('SELECT role_code FROM user_roles WHERE user_id = $1 ORDER BY role_code', [compteId]);
    const { rows: etablissements } = await pool.query(
      `SELECT v.id, v.name, v.status, m.role_code
         FROM venue_members m JOIN venues v ON v.id = m.venue_id
        WHERE m.user_id = $1 AND m.removed_at IS NULL ORDER BY v.name`, [compteId]);
    const { rows: permissions } = await pool.query(
      `SELECT permission_code, allowed FROM user_permissions WHERE user_id = $1 ORDER BY permission_code`, [compteId]);
    return { ...compte, protege: compte.is_platform_admin, roles: roles.map((r) => r.role_code),
      etablissements, permissions };
  }

  // ------------------------------------------------------------------ garde-fous
  /**
   * Le compte principal du PDG est intouchable par cette voie :
   *  • on ne le suspend pas, on ne l'archive pas ;
   *  • on ne lui retire pas son rôle d'administrateur ;
   *  • on ne le réinitialise pas depuis un autre compte (il utilise « mot de passe oublié »).
   */
  async function verifierNonProtege(compteId, action) {
    const { rows } = await pool.query(
      'SELECT id, is_platform_admin, display_name FROM users WHERE id = $1 AND deleted_at IS NULL', [compteId]);
    if (!rows.length) throw notFound('Compte introuvable.', 'ACCOUNT_NOT_FOUND');
    if (rows[0].is_platform_admin) {
      throw forbidden(`Le compte principal (${rows[0].display_name}) est protégé : ${action} n’est pas autorisé. `
        + 'Il ne peut être ni suspendu, ni supprimé, ni privé de ses droits.', 'PRIMARY_ACCOUNT_PROTECTED');
    }
    return rows[0];
  }

  /** Un gestionnaire ne peut pas agir sur un autre gestionnaire au-delà de ses propres droits. */
  function verifierPortee(caller, cible) {
    if (caller?.isPlatformAdmin) return;
    if ((cible.roles || []).includes('platform_manager')) {
      throw forbidden('Seul l’administrateur général peut modifier un compte de gestionnaire.',
        'ONLY_OWNER_CAN_EDIT_MANAGER');
    }
  }

  // ------------------------------------------------------------------ modification
  /**
   * Modifie les informations d'un compte. Chaque champ est optionnel ; seuls ceux fournis changent.
   * L'identifiant peut être changé : il reste unique, normalisé, et l'opération est journalisée.
   */
  async function modifier({ compteId, champs = {}, actor, requestId = '', ip = '' }) {
    const avant = await detail(compteId);
    verifierPortee(actor, avant);

    const maj = [];
    const valeurs = [];
    const ajouter = (colonne, valeur) => { valeurs.push(valeur); maj.push(`${colonne} = $${valeurs.length}`); };

    if (champs.displayName !== undefined) {
      const nom = String(champs.displayName).trim();
      if (nom.length < 3 || nom.length > 120) throw badRequest('Le nom doit faire entre 3 et 120 caractères.', 'NAME_INVALID');
      ajouter('display_name', nom);
    }
    if (champs.email !== undefined) {
      const email = String(champs.email).trim().toLowerCase();
      if (email && !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email)) throw badRequest('Adresse e-mail invalide.', 'EMAIL_INVALID');
      ajouter('email', email || null);
    }
    if (champs.phone !== undefined) {
      const tel = String(champs.phone).replace(/[\s.()-]/g, '');
      if (tel && !/^(225)?\d{8,10}$/.test(tel)) throw badRequest('Numéro de téléphone invalide (8 à 10 chiffres).', 'PHONE_INVALID');
      ajouter('phone', tel);
    }
    if (champs.username !== undefined) {
      // Changer un identifiant est une opération sensible : on l'accepte pour le PDG, on la refuse
      // aux gestionnaires sur un compte marchand (l'identifiant est la clé de connexion du marchand).
      if (!actor?.isPlatformAdmin) {
        throw forbidden('Seul l’administrateur général peut modifier un identifiant de connexion.', 'USERNAME_OWNER_ONLY');
      }
      const identifiant = String(champs.username).trim().toLowerCase().replace(/\s+/g, '.');
      if (!/^[a-z0-9._-]{3,40}$/.test(identifiant)) {
        throw badRequest('Identifiant invalide (3 à 40 caractères : lettres, chiffres, point, tiret).', 'USERNAME_INVALID');
      }
      if (identifiant !== avant.username) {
        const { rows: pris } = await pool.query('SELECT 1 FROM users WHERE username = $1 AND id <> $2', [identifiant, compteId]);
        if (pris.length) throw conflict('Cet identifiant est déjà utilisé par un autre compte.', 'USERNAME_TAKEN');
      }
      ajouter('username', identifiant);
    }

    if (!maj.length) throw badRequest('Aucune modification fournie.', 'NOTHING_TO_CHANGE');

    return withTransaction(pool, async (client) => {
      await verrouillerPortee(client,compteId,actor);
      valeurs.push(compteId, actor?.userId || null);
      const { rows } = await client.query(
        `UPDATE users SET ${maj.join(', ')}, last_admin_change_at = now(),
                last_admin_change_by = $${valeurs.length}
          WHERE id = $${valeurs.length - 1} AND deleted_at IS NULL
          RETURNING id, display_name, username, email, phone, status`,
        valeurs);
      if (!rows.length) throw notFound('Compte introuvable.', 'ACCOUNT_NOT_FOUND');

      // L'identifiant est aussi l'identifiant de connexion : on invalide les sessions ouvertes,
      // sinon une personne déjà connectée continuerait d'agir sur l'ancien identifiant.
      if (champs.username !== undefined && rows[0].username !== avant.username) {
        await client.query(
          `UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [compteId]);
      }

      await client.query(
        `INSERT INTO audit_log (actor_id, actor_label, action, entity_type, entity_id, summary, before_data, after_data)
         VALUES ($1,$2,'account.updated','user',$3,$4,$5::jsonb,$6::jsonb)`,
        [actor?.userId || null, actor?.displayName || '', compteId,
          `Compte ${avant.username} modifié par l’administrateur : ${Object.keys(champs).join(', ')}.`,
          JSON.stringify({ username: avant.username, displayName: avant.display_name, email: avant.email, phone: avant.phone }),
          JSON.stringify({ username: rows[0].username, displayName: rows[0].display_name, email: rows[0].email, phone: rows[0].phone })]);
      return rows[0];
    });
  }

  // ------------------------------------------------------------------ réinitialisation d'accès
  /**
   * Réinitialise l'accès d'un compte :
   *  • un mot de passe provisoire est généré côté serveur et renvoyé UNE fois ;
   *  • il n'est jamais stocké en clair (seul son hash entre en base) ;
   *  • `must_change_password` est posé : l'utilisateur devra choisir le sien à la prochaine
   *    connexion, et toutes ses sessions ouvertes sont révoquées immédiatement.
   */
  async function reinitialiserAcces({ compteId, actor, reason = '', requestId = '', ip = '' }) {
    const cible = await verifierNonProtege(compteId, 'la réinitialisation du mot de passe');
    if(cible.roles?.includes('platform_manager')) throw forbidden('Utilisez la rubrique Gestionnaires pour émettre un code provisoire.');
    const provisoire = motDePasseProvisoire();
    const controle = validatePassword(provisoire);
    if (!controle.ok) throw new Error(`Mot de passe provisoire invalide : ${controle.message}`); // ne doit jamais arriver
    const hash = await hashPassword(provisoire);

    await withTransaction(pool, async (client) => {
      await verrouillerPortee(client,compteId,actor);
      await client.query(
        `UPDATE users SET password_hash = $2, password_algo = 'bcrypt', must_change_password = true,
                failed_login_count = 0, locked_until = NULL, last_admin_change_at = now(),
                last_admin_change_by = $3
          WHERE id = $1`,
        [compteId, hash, actor?.userId || null]);
      await client.query(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [compteId]);
      await client.query(
        `INSERT INTO password_resets (user_id, actor_id, actor_label, mode, temp_password, must_change, reason)
         VALUES ($1,$2,$3,'temporaire',true,true,$4)`,
        [compteId, actor?.userId || null, actor?.displayName || '', String(reason).slice(0, 300)]);
      await client.query(
        `INSERT INTO audit_log (actor_id, actor_label, action, entity_type, entity_id, summary)
         VALUES ($1,$2,'account.password_reset','user',$3,$4)`,
        [actor?.userId || null, actor?.displayName || '', compteId,
          `Mot de passe réinitialisé pour ${cible.display_name} : accès provisoire remis une seule fois, changement imposé.`]);
    });

    // Le mot de passe provisoire ne repasse JAMAIS par la base ni par un journal.
    return { compteId, identifiant: cible.username || cible.display_name, motDePasseProvisoire: provisoire,
      changementImpose: true, message: 'Communiquez ce mot de passe de vive voix ou par SMS, jamais par écrit public. '
        + 'Il ne sera plus affiché.' };
  }

  // ------------------------------------------------------------------ statut
  /** Active, suspend ou réactive un compte. `archived` reste réservé aux archivages métier. */
  async function changerStatut({ compteId, statut, motif = '', actor, requestId = '', ip = '' }) {
    if (!['active', 'activated', 'suspended', 'blocked'].includes(statut)) {
      throw badRequest('Statut cible invalide.', 'STATUS_INVALID');
    }
    if (['suspended', 'blocked'].includes(statut)) await verifierNonProtege(compteId, 'la suspension');
    const cible = await detail(compteId);
    verifierPortee(actor, cible);
    if (cible.status === statut) return cible;

    await withTransaction(pool, async (client) => {
      await verrouillerPortee(client,compteId,actor);
      const {rows:[current]}=await client.query('SELECT status,status_reason FROM users WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',[compteId]);
      if(!current)throw notFound('Compte introuvable.');
      if(current.status==='blocked'&&current.status_reason==='login_failures')throw conflict('Réinitialisez les accès avec un code temporaire pour débloquer ce compte.', 'RESET_REQUIRED');
      await client.query(
        `UPDATE users SET status = $2, status_reason = $3, last_admin_change_at = now(), last_admin_change_by = $4
          WHERE id = $1`, [compteId, statut, String(motif).slice(0, 300), actor?.userId || null]);
      // Suspendre, c'est fermer immédiatement : les sessions ouvertes ne survivent pas au refus.
      if (statut !== 'active' && statut !== 'activated') {
        await client.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [compteId]);
      }
      await client.query(
        `INSERT INTO audit_log (actor_id, actor_label, action, entity_type, entity_id, summary)
         VALUES ($1,$2,'account.status_changed','user',$3,$4)`,
        [actor?.userId || null, actor?.displayName || '', compteId,
          `Compte ${cible.username} : ${cible.status} → ${statut}${motif ? ` (${String(motif).slice(0, 120)})` : ''}.`]);
    });
    return detail(compteId);
  }

  /**
   * Ferme toutes les sessions ouvertes d'un compte SANS toucher au mot de passe : utile quand un
   * téléphone a été perdu ou qu'un membre quitte l'établissement. Le compte n'est pas suspendu.
   */
  async function revoquerSessions({ compteId, actor, motif = '' }) {
    const cible = await detail(compteId);
    return withTransaction(pool,async db=>{
    await verrouillerPortee(db,compteId,actor);
    const { rowCount } = await db.query(
      `UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [compteId]);
    await db.query(
      `INSERT INTO audit_log (actor_id, actor_label, actor_role, action, entity_type, entity_id, summary, request_id)
       VALUES ($1,$2,$3,'account.sessions_revoked','user',$4,$5,'')`,
      [actor?.userId || null, actor?.displayName || '', (actor?.roles || []).join(','), compteId,
        `${rowCount} session(s) de ${cible.display_name} fermée(s)${motif ? ` : ${String(motif).slice(0, 120)}` : ''}.`]);
    return { compteId, sessionsFermees: rowCount };
    });
  }

  // ------------------------------------------------------------------ historique
  async function emettreCodeAcces({compteId, actor, motif}) {
    const raison = typeof motif === 'string' ? motif.trim() : '';
    if (!raison || raison.length > 300) throw badRequest('Indiquez le motif de la réinitialisation.');
    const token = crypto.randomBytes(32).toString('base64url');
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    const inaccessible = await hashPassword(crypto.randomBytes(32).toString('hex'));
    await withTransaction(pool, async db => {
      await verrouillerPortee(db,compteId,actor);
      const {rows:[user]} = await db.query('SELECT id,is_platform_admin,status FROM users WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',[compteId]);
      if (!user) throw notFound('Compte introuvable.');
      if (user.is_platform_admin) throw forbidden('Le compte PDG est protégé.');
      const {rows} = await db.query('SELECT role_code FROM user_roles WHERE user_id=$1',[compteId]);
      if(rows.some(row=>row.role_code==='platform_manager'))throw forbidden('Utilisez la rubrique Gestionnaires pour émettre un code provisoire.');
      verifierPortee(actor,{roles:rows.map(row=>row.role_code)});
      await db.query(`UPDATE users SET password_hash=$2, password_algo='bcrypt', must_change_password=true,last_admin_change_at=now(),last_admin_change_by=$3 WHERE id=$1`,[compteId,inaccessible,actor.userId]);
      if ((await db.query("SELECT to_regclass('user_password_extras') IS NOT NULL AS present")).rows[0].present)
        await db.query('DELETE FROM user_password_extras WHERE user_id=$1',[compteId]);
      await db.query('UPDATE one_time_tokens SET used_at=now() WHERE user_id=$1 AND used_at IS NULL',[compteId]);
      await db.query("UPDATE sessions SET revoked_at=now(),revoked_reason='password_reset' WHERE user_id=$1 AND revoked_at IS NULL",[compteId]);
      await db.query(`INSERT INTO one_time_tokens(user_id,purpose,token_hash,expires_at,metadata) VALUES ($1,'password_reset',$2,now()+interval '30 minutes','{"adminIssued":true}')`,[compteId,hash]);
      await db.query(`INSERT INTO audit_log(actor_id,actor_label,action,entity_type,entity_id,summary) VALUES($1,$2,'account.password_reset_issued','user',$3,$4)`,[actor.userId,actor.displayName,compteId,raison]);
    });
    return {code:token, validiteMinutes:30};
  }

  async function supprimer({compteId, motif, actor, confirmation}) {
    if (!actor?.isPlatformAdmin) throw forbidden('Action réservée au PDG.');
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(compteId)) throw badRequest('Compte invalide.');
    const reason=typeof motif==='string'?motif.trim():'';
    if(reason.length<5||reason.length>300)throw badRequest('Indiquez un motif de 5 à 300 caractères.');
    return withTransaction(pool,async db=>{
      const {rows:[c]}=await db.query('SELECT id,is_platform_admin,deleted_at,username,email,password_hash,display_name FROM users WHERE id=$1 FOR UPDATE',[compteId]);
      if(!c)throw notFound('Compte introuvable.');
      if(c.id===actor.userId||c.is_platform_admin)throw forbidden('Un compte PDG est protégé.','ACCOUNT_PROTECTED');
      if (c.deleted_at && c.username === `deleted-${compteId}`) return {supprime:true};
      if (confirmation !== (c.username || c.email || c.display_name)) throw badRequest('La confirmation ne correspond pas au compte.');
      if ((await db.query('SELECT 1 FROM venues WHERE owner_id=$1 AND deleted_at IS NULL LIMIT 1',[compteId])).rowCount)
        throw conflict('Transférez d’abord la propriété des établissements de ce compte.', 'ACCOUNT_OWNS_VENUES');
      await db.query(`UPDATE users SET status='archived',deleted_at=COALESCE(deleted_at,now()),status_reason='',last_admin_change_at=now(),last_admin_change_by=$2,
        email=NULL,username=$3,display_name='Compte supprimé',phone='',password_hash=NULL, password_updated_at=NULL,
        must_change_password=false,failed_login_count=0,locked_until=NULL,email_verified_at=NULL,phone_verified_at=NULL,last_login_at=NULL WHERE id=$1`,[compteId,actor.userId,`deleted-${compteId}`]);
      await db.query("UPDATE venue_members SET status='removed',removed_at=COALESCE(removed_at,now()),employee_code='',permissions='{}' WHERE user_id=$1",[compteId]);
      await db.query("UPDATE venue_merchant_accounts SET status='removed',removed_at=COALESCE(removed_at,now()) WHERE user_id=$1",[compteId]);
      await db.query('UPDATE table_assignments SET ended_at=now() WHERE user_id=$1 AND ended_at IS NULL',[compteId]);
      for(const sql of ['DELETE FROM user_permissions WHERE user_id=$1','DELETE FROM user_roles WHERE user_id=$1',
        'DELETE FROM supplier_account_links WHERE user_id=$1', 'DELETE FROM supplier_profiles WHERE user_id=$1',
        'DELETE FROM order_push_subscriptions WHERE session_id IN (SELECT id FROM sessions WHERE user_id=$1)']) await db.query(sql,[compteId]);
      if ((await db.query("SELECT to_regclass('user_password_extras') IS NOT NULL AS present")).rows[0].present)
        await db.query('DELETE FROM user_password_extras WHERE user_id=$1',[compteId]);
      await db.query(`UPDATE sessions SET revoked_at=now(),revoked_reason='account_removed' WHERE user_id=$1 AND revoked_at IS NULL`,[compteId]);
      await db.query(`UPDATE one_time_tokens SET used_at=now() WHERE user_id=$1 AND used_at IS NULL`,[compteId]);
      await db.query(`INSERT INTO audit_log(actor_id,actor_label,action,entity_type,entity_id,summary) VALUES($1,$2,'account.removed','user',$3,$4)`,[actor.userId,actor.displayName,compteId,reason]);
      return {supprime:true};
    });
  }

  /** Historique des interventions sur un compte, lu dans le journal immuable. */
  async function historique(compteId, { limite = 100 } = {}) {
    const { rows } = await pool.query(
      `SELECT a.id, a.occurred_at, a.action, a.summary, a.actor_label, a.result,
              a.before_data, a.after_data
         FROM audit_log a
        WHERE a.entity_type = 'user' AND a.entity_id = $1::text
        ORDER BY a.occurred_at DESC LIMIT $2`, [compteId, Math.min(300, Number(limite) || 100)]);
    return rows;
  }

  return { lister, detail, modifier, supprimer, emettreCodeAcces, reinitialiserAcces, changerStatut, revoquerSessions, historique, ROLES_GERES, STATUTS };
}

module.exports = { createAccountsService, ROLES_GERES, motDePasseProvisoire };
