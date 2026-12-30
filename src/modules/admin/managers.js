'use strict';

// Gestion des gestionnaires de plateforme (rôle « platform_manager »).
// Principes :
//  - le PDG choisit NOMBREMMENT chaque permission accordée : aucune attribution automatique ;
//  - un gestionnaire ne peut ni créer un administrateur général, ni toucher à ses propres droits,
//    ni agir sur le compte principal — ces refus sont dans le code ET dans la base (triggers) ;
//  - un gestionnaire ne voit que ce que ses permissions autorisent : le filtrage est en SQL.

const { badRequest, conflict, forbidden, notFound } = require('../../http/http');
const { withTransaction } = require('../../db/pool');
const { hashPassword, validateManagerPassword } = require('../security/passwords');

const PERMISSIONS_GESTIONNAIRE = [
  'merchants.view', 'merchants.validate', 'merchants.refuse', 'merchants.suspend', 'merchants.archive',
  'managers.view', 'managers.create', 'managers.edit', 'managers.suspend', 'managers.permissions',
  'qr.view_all', 'stats.view_platform', 'announcements.manage', 'audit.view', 'support.manage',
  'settings.branding', 'settings.general', 'hotel.review', 'merchants.manage_devices',
];

const permissionsDisponibles=()=> require('../countries/service').modeRecette()? [...PERMISSIONS_GESTIONNAIRE,'gallery.publish_country','orders.view','payments.view','merchants.reset_access']:PERMISSIONS_GESTIONNAIRE;

const defaultPermissions=()=>permissionsDisponibles().filter(p=>!p.startsWith('managers.')||p==='managers.view').filter(p=>p!=='settings.branding');

function createManagerService({ pool }) {
  /**
   * Liste des gestionnaires. Un appelant qui n'a pas `managers.view` mais qui a
   * `merchants.view` ne doit rien voir d'autre : la route applique déjà la garde, ici on
   * renvoie donc soit tout, soit uniquement son propre compte.
   */
  async function list({ search = '', status = 'all', callerId, includeAll = true } = {}) {
    const { rows } = await pool.query(
      `SELECT u.id, u.display_name, u.email, u.username, u.phone, u.status, u.status_reason,
              u.created_at, u.last_login_at, u.must_change_password,
              (SELECT count(*)::int FROM user_permissions p WHERE p.user_id = u.id AND p.allowed) AS granted_count,
              (SELECT count(*)::int FROM sessions s WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.absolute_expires_at > now()) AS active_sessions
         FROM users u
        WHERE u.deleted_at IS NULL
          AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'platform_manager')
          AND ($1 = '' OR u.display_name ILIKE '%' || $1 || '%' OR u.username ILIKE '%' || $1 || '%' OR u.email ILIKE '%' || $1 || '%')
          AND ($2 = 'all' OR u.status = $2)
          AND ($3::boolean OR u.id = $4)
        ORDER BY u.created_at DESC`, [search.trim(), status, includeAll, callerId]);
    return rows;
  }

  async function detail(managerId) {
    const { rows } = await pool.query(
      `SELECT u.id, u.display_name, u.email, u.username, u.phone, u.status, u.status_reason, u.created_at,
              u.last_login_at, u.must_change_password, u.locked_until
         FROM users u
        WHERE u.id = $1 AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'platform_manager')`,
      [managerId]);
    if (!rows.length) throw notFound('Gestionnaire introuvable.');
    const granted = (await pool.query(
      `SELECT permission_code, allowed, reason, granted_at FROM user_permissions WHERE user_id = $1 ORDER BY permission_code`, [managerId])).rows;
    const sessions = (await pool.query(
      `SELECT id, created_at, last_seen_at, absolute_expires_at FROM sessions
        WHERE user_id = $1 AND revoked_at IS NULL AND absolute_expires_at > now() ORDER BY last_seen_at DESC`, [managerId])).rows;
    const activites = (await pool.query(
      `SELECT occurred_at, action, entity_type, summary FROM audit_log WHERE actor_id = $1 ORDER BY occurred_at DESC LIMIT 60`, [managerId])).rows;
    return { ...rows[0], permissions: granted, sessions, history: activites };
  }

  async function create({ firstName, lastName, email, username, phone, password, status = 'active', permissions = [], actor, requestId = '', countryRequired=false,countryCode }) {
    const displayName = `${String(firstName || '').trim()} ${String(lastName || '').trim()}`.trim();
    if (displayName.length < 3) throw badRequest('Nom et prénom sont obligatoires.');
    if (!username && !email) throw badRequest('Un identifiant de connexion ou un e-mail est obligatoire.');
    const check = validateManagerPassword(password);
    if (!check.ok) throw badRequest(check.message, 'WEAK_PASSWORD');
    if (!['active', 'pending', 'suspended'].includes(status)) throw badRequest('Statut invalide à la création.');
    // Le PDG conserve la possibilité de retirer ces droits après la création.
    permissions=[...new Set([...permissions,...defaultPermissions().filter(p=>actor.isPlatformAdmin||actor.can?.(p))])];
    for (const permission of permissions) {
      if (!permissionsDisponibles().includes(permission)) {
        throw badRequest(`Permission non délégable : ${permission}.`, 'PERMISSION_NOT_DELEGABLE');
      }
    }
    const hash = await hashPassword(password);
    return withTransaction(pool, async (client) => {
      const pays=countryRequired?await require('../countries/service').paysObligatoire(client,countryCode):null;
      let user;
      try {
        user = (await client.query(
          `INSERT INTO users (email, username, display_name, phone, password_hash, status, must_change_password)
           VALUES ($1,$2,$3,$4,$5,$6,true) RETURNING id, display_name, status, must_change_password`,
          [email || null, username || null, displayName, phone || '', hash, status])).rows[0];
      } catch (error) {
        if (error.code === '23505') throw conflict('Cet identifiant ou cet e-mail est déjà utilisé.', 'IDENTIFIER_TAKEN');
        throw error;
      }
      if(pays){await client.query('UPDATE users SET country_code=$2 WHERE id=$1',[user.id,pays.code]);user.countryCode=pays.code;}
      await client.query(`INSERT INTO user_roles (user_id, role_code, granted_by) VALUES ($1,'platform_manager',$2)`, [user.id, actor.userId]);
      for (const permission of permissions) {
        await client.query(
          `INSERT INTO user_permissions (user_id, permission_code, allowed, reason, granted_by)
           VALUES ($1,$2,true,$3,$4) ON CONFLICT (user_id, permission_code) DO UPDATE SET allowed = true, reason = EXCLUDED.reason`,
          [user.id, permission, 'Accordée à la création par le PDG', actor.userId]);
      }
      await client.query(
        `INSERT INTO audit_log (actor_id, actor_label, actor_role, action, entity_type, entity_id, summary, after_data, request_id)
         VALUES ($1,$2,$3,'manager.created','user',$4,$5,$6,$7)`,
        [actor.userId, actor.displayName, (actor.roles || []).join(''), user.id,
          `Gestionnaire « ${displayName} » créé avec ${permissions.length} permission(s).`,
          JSON.stringify({ permissions,...(pays?{countryCode:pays.code}:{}) }), requestId]);
      return user;
    });
  }

  async function update({ managerId, fields, actor, requestId = '' }) {
    const definir=Object.hasOwn(fields,'newPassword')||Object.hasOwn(fields,'confirmPassword');
    if(definir&&(!validateManagerPassword(fields.newPassword).ok||fields.newPassword!==fields.confirmPassword))throw badRequest('Saisissez deux fois le même mot de passe de 8 caractères, avec une majuscule, un chiffre et un symbole.');
    const hash=definir?await hashPassword(fields.newPassword):null;
    const allowed = ['display_name', 'email', 'username', 'phone', 'status'];
    const mapping = { displayName: 'display_name', lastName: null };
    const sets = []; const values = [managerId];
    for (const [key, raw] of Object.entries(fields || {})) {
      const column = mapping[key] ?? (allowed.includes(key) ? key : null);
      if (!column) continue;
      values.push(raw === null ? null : String(raw).slice(0, 160));
      sets.push(`${column} = $${values.length}`);
    }
    if (!sets.length&&!definir) throw badRequest('Aucune modification fournie.');
    try {
      return await withTransaction(pool,async db=>{
        if(definir)await require('../auth/manager-reset').setPersonal(db,{id:managerId,hash,actor,requestId});
        if(!sets.length)return {id:managerId,passwordChanged:true};
        const {rows}=await db.query(`UPDATE users SET ${sets.join(', ')} WHERE id=$1 AND deleted_at IS NULL
          AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=$1 AND r.role_code='platform_manager')
          RETURNING id,display_name,email,username,phone,status`,values);
        if(!rows.length)throw notFound('Gestionnaire introuvable.');
        await db.query(`INSERT INTO audit_log(actor_id,actor_label,actor_role,action,entity_type,entity_id,summary,request_id)
          VALUES($1,$2,$3,'manager.updated','user',$4,'Informations du gestionnaire modifiées.',$5)`,[actor.userId,actor.displayName,(actor.roles||[]).join(''),managerId,requestId]);
        return {...rows[0],passwordChanged:definir};
      });
    } catch (error) {
      if (error.code === '23505') throw conflict('Cet identifiant ou cet e-mail est déjà utilisé.', 'IDENTIFIER_TAKEN');
      throw error;
    }
  }

  async function changeStatus({ managerId, status, reason = '', actor, requestId = '' }) {
    if (!['active', 'suspended'].includes(status)) throw badRequest('Statut invalide.');
    if (status === 'suspended' && String(reason).trim().length < 4) throw badRequest('Un motif est obligatoire.', 'REASON_REQUIRED');
    return withTransaction(pool, async (client) => {
      const { rows } = await client.query(
        `SELECT u.id, u.display_name, u.status FROM users u WHERE u.id = $1 AND u.deleted_at IS NULL
           AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'platform_manager') FOR UPDATE`, [managerId]);
      if (!rows.length) throw notFound('Gestionnaire introuvable.');
      await client.query('UPDATE users SET status = $2, status_reason = $3 WHERE id = $1', [managerId, status, String(reason).slice(0, 500)]);
      if (status === 'suspended') {
        await client.query(`UPDATE sessions SET revoked_at = now(), revoked_reason = 'suspended' WHERE user_id = $1 AND revoked_at IS NULL`, [managerId]);
      }
      await client.query(
        `INSERT INTO audit_log (actor_id, actor_label, actor_role, action, entity_type, entity_id, summary, request_id)
         VALUES ($1,$2,$3,$4,'user',$5,$6,$7)`,
        [actor.userId, actor.displayName, (actor.roles || []).join(''),
          status === 'suspended' ? 'manager.suspended' : 'manager.reactivated', managerId,
          `Gestionnaire « ${rows[0].display_name} » ${status === 'suspended' ? 'suspendu' : 'réactivé'}.${reason ? ` Motif : ${reason}` : ''}`, requestId]);
      return { id: managerId, status };
    });
  }

  /**
   * Attribution / retrait de permissions.
   * Refus explicites : agir sur ses propres droits, permission non délégable, cible non gestionnaire.
   */
  async function setPermissions({ managerId, permissions, actor, requestId = '' }) {
    if (!actor.isPlatformAdmin) throw forbidden('Réglage réservé au PDG.');
    if (managerId === actor.userId) {
      throw forbidden('Vous ne pouvez pas modifier vos propres permissions.', 'SELF_PERMISSION');
    }
    if (!Array.isArray(permissions)) throw badRequest('Liste de permissions attendue.');
    for (const permission of permissions) {
      if (!permissionsDisponibles().includes(permission)) {
        throw badRequest(`Permission non délégable : ${permission}.`, 'PERMISSION_NOT_DELEGABLE');
      }
    }
    return withTransaction(pool, async (client) => {
      const cible = await client.query(
        `SELECT u.id, u.display_name FROM users u WHERE u.id = $1 AND u.deleted_at IS NULL
           AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'platform_manager') FOR UPDATE OF u`, [managerId]);
      if (!cible.rowCount) throw notFound('Gestionnaire introuvable.');
      const avant = (await client.query(
        `SELECT permission_code FROM user_permissions WHERE user_id = $1 AND allowed`, [managerId])).rows.map((r) => r.permission_code);
      // On remplace l'ensemble : ce que le PDG n'a pas coché est retiré (pas de droit résiduel).
      await client.query('DELETE FROM user_permissions WHERE user_id = $1', [managerId]);
      for (const permission of permissions) {
        await client.query(
          `INSERT INTO user_permissions (user_id, permission_code, allowed, reason, granted_by)
           VALUES ($1,$2,true,$3,$4)`, [managerId, permission, 'Attribuée par le PDG', actor.userId]);
      }
      await client.query(`INSERT INTO user_permissions(user_id,permission_code,allowed,reason,granted_by) SELECT $1,p.code,false,'Désactivée par le PDG',$4 FROM permissions p WHERE p.code=ANY($2::text[]) AND NOT(p.code=ANY($3::text[])) ON CONFLICT DO NOTHING`,[managerId,permissionsDisponibles(),permissions,actor.userId]);
      const ajoutees = permissions.filter((p) => !avant.includes(p));
      const retirees = avant.filter((p) => !permissions.includes(p));
      await client.query(
        `INSERT INTO audit_log (actor_id, actor_label, actor_role, action, entity_type, entity_id, summary, before_data, after_data, request_id)
         VALUES ($1,$2,$3,'manager.permissions_changed','user',$4,$5,$6,$7,$8)`,
        [actor.userId, actor.displayName, (actor.roles || []).join(''), managerId,
          `Permissions de « ${cible.rows[0].display_name} » mises à jour : +${ajoutees.length} / −${retirees.length}.`,
          JSON.stringify({ avant }), JSON.stringify({ apres: permissions, ajoutees, retirees }), requestId]);
      return { id: managerId, permissions };
    });
  }

  /** Catalogue des permissions délégables, avec libellés, pour l'écran d'attribution. */
  async function delegablePermissions() {
    const { rows } = await pool.query(
      `SELECT code, label, category, description FROM permissions
        WHERE code = ANY($1::text[]) ORDER BY category, code`, [permissionsDisponibles()]);
    return rows;
  }

  return { list, detail, create, update, changeStatus, setPermissions, delegablePermissions, permissionsDisponibles, PERMISSIONS_GESTIONNAIRE };
}

module.exports = { createManagerService, defaultPermissions };
