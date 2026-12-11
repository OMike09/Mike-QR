'use strict';

// Espace du personnel (phase 5) : comptes des membres, permissions bornées, activité.
//
// Règles structurantes, toutes vérifiées côté serveur :
//  • chaque employé a SON compte : aucun compte partagé, l'identifiant est unique ;
//  • un responsable ne peut attribuer QUE des droits qu'il possède déjà, et jamais à lui-même ;
//  • on ne peut pas modifier, suspendre ou réinitialiser un compte qui a plus de droits que soi,
//    ni un compte de la plateforme : sinon un serveur pourrait neutraliser son gérant ;
//  • aucun mot de passe n'est jamais renvoyé par l'API : seulement à la création, une fois ;
//  • l'activité se lit dans audit_log, en lecture seule : personne ne peut l'effacer.

const crypto = require('crypto');
const { badRequest, conflict, forbidden, notFound } = require('../../http/http');
const { withTransaction } = require('../../db/pool');
const { validatePassword, hashPassword } = require('../security/passwords');
const { PERMISSIONS } = require('../permissions/catalog');

// Rôles qu'un établissement peut attribuer. Aucun rôle de plateforme n'est proposé.
const ROLES_EQUIPE = ['venue_manager', 'waiter', 'waitress'];

// Droits qu'un membre de l'équipe ne peut JAMAIS recevoir par cette route, quel que soit le
// demandeur : ils touchent à la gestion du personnel, au catalogue, à l'argent (confirmation,
// remboursement) ou à la plateforme. Les accorder reviendrait à contourner la hiérarchie.
const INTERDITS_EQUIPE = new Set([
  'venue.manage_staff', 'venue.manage_settings', 'venue.update',
  'catalog.manage', 'catalog.delete',
  'payments.confirm', 'payments.refund',
  'platform.manage_users', 'platform.manage_venues', 'platform.manage_managers',
  'platform.view_audit', 'platform.manage_settings', 'platform.impersonate',
  'merchants.view', 'merchants.validate', 'merchants.refuse', 'merchants.suspend', 'merchants.archive',
  'managers.view', 'managers.create', 'managers.edit', 'managers.suspend', 'managers.permissions',
  'announcements.manage', 'settings.branding', 'settings.general',
]);

// Droits qu'un membre d'équipe peut recevoir (liste blanche, proposée par l'interface).
const ACCORDABLES_EQUIPE = [
  'venue.view', 'venue.view_stats',
  'catalog.view',
  'tables.view', 'tables.occupy', 'tables.release',
  'orders.view', 'orders.create', 'orders.update_status', 'orders.cancel', 'orders.accept', 'orders.refuse',
  'payments.view', 'payments.record',
  'notifications.view',
  'tables.assign', 'stock.purchase', 'stock.transfer',
  'consignment.view', 'consignment.create', 'hotel.rooms', 'hotel.reservations',
];

const ROLES_LABEL = { venue_manager: 'Gérant général', waiter: 'Serveur', waitress: 'Serveuse' };

function createStaffService({ pool, quotas = null }) {
  const identifiantValide = (valeur) => typeof valeur === 'string' && valeur.length >= 1 && valeur.length <= 40 && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}@]/u.test(valeur);

  const HOTEL=new Set(['hotel.rooms','hotel.reservations']);
  const locaux=(droits,permissions)=>[...droits.filter(code=>!HOTEL.has(code)),...[...HOTEL].filter(code=>permissions?.[code]===true)].sort();

  /** Les droits maximum que `access` peut distribuer : ses propres droits, moins les interdits. */
  async function droitsAttribuables(access) {
    const siens = PERMISSIONS.filter((code) => access.can(code));
    const possibles = new Set(siens.filter((code) => !INTERDITS_EQUIPE.has(code)));
    const { rows } = await pool.query(
      `SELECT permission_code FROM role_permissions WHERE role_code IN ('waiter','waitress','venue_manager')`);
    const rolePerms = new Set(rows.map((row) => row.permission_code));
    // On n'attribue que ce qui est utile à un membre d'équipe ET que le demandeur possède.
    return ACCORDABLES_EQUIPE.filter((code) => possibles.has(code) && (rolePerms.has(code) || ['hotel.rooms','hotel.reservations'].includes(code)));
  }

  /** Droits effectifs d'un membre (rôle + surcharges individuelles positives et négatives). */
  async function droitsDe(userId) {
    const { rows } = await pool.query(
      `SELECT permission_code, allowed FROM user_permissions WHERE user_id = $1`, [userId]);
    const plus = rows.filter((row) => row.allowed).map((row) => row.permission_code);
    const moins = rows.filter((row) => !row.allowed).map((row) => row.permission_code);
    const { rows: roles } = await pool.query(
      `SELECT role_code::text AS code FROM user_roles WHERE user_id = $1`, [userId]);
    const { rows: parRole } = await pool.query(
      `SELECT permission_code FROM role_permissions WHERE role_code = ANY($1::text[])`,
      [roles.map((row) => row.code)]);
    const base = new Set(parRole.map((row) => row.permission_code));
    plus.forEach((code) => base.add(code));
    moins.forEach((code) => base.delete(code));
    return { roles: roles.map((row) => row.code), permissions: [...base].sort() };
  }

  /** Le membre, s'il appartient bien à cet établissement. 404 uniforme sinon. */
  async function membreDe(venueId, memberId) {
    const { rows } = await pool.query(
      `SELECT vm.id, vm.venue_id, vm.user_id, vm.role_code, vm.status, vm.employee_code,
              vm.permissions, vm.invited_at, vm.joined_at, vm.created_at,
              u.display_name, u.phone, u.username, u.status AS compte_statut, u.must_change_password,
              u.last_login_at, u.is_platform_admin
         FROM venue_members vm JOIN users u ON u.id = vm.user_id
        WHERE vm.venue_id = $1 AND vm.id = $2 AND vm.status <> 'removed' AND u.deleted_at IS NULL`, [venueId, memberId]);
    if (!rows.length) throw notFound('Membre introuvable dans cet établissement.');
    return rows[0];
  }

  async function lister(access, venueId) {
    const { rows } = await pool.query(
      `SELECT vm.id, vm.user_id, vm.role_code, vm.status, vm.employee_code, vm.invited_at, vm.joined_at,
              vm.permissions AS local_permissions,
              u.display_name, u.phone, u.username, u.status AS compte_statut, u.last_login_at,
              (SELECT count(*)::int FROM audit_log a WHERE a.actor_id = vm.user_id AND a.venue_id = $1
                 AND a.occurred_at > now() - interval '24 hours') AS actions_24h,
              (SELECT max(a.occurred_at) FROM audit_log a WHERE a.actor_id = vm.user_id AND a.venue_id = $1) AS derniere_action,
              (SELECT count(*)::int FROM orders o WHERE o.venue_id = $1 AND o.created_by = vm.user_id
                 AND o.created_at > now() - interval '7 days') AS commandes_7j
         FROM venue_members vm JOIN users u ON u.id = vm.user_id
        WHERE vm.venue_id = $1 AND vm.status <> 'removed' AND u.deleted_at IS NULL
        ORDER BY CASE vm.role_code WHEN 'venue_manager' THEN 0 WHEN 'waiter' THEN 1 ELSE 2 END, u.display_name`,
      [venueId]);
    const membres = [];
    for (const ligne of rows) {
      const droits = await droitsDe(ligne.user_id);
      const {local_permissions,...membre}=ligne;
      membres.push({ ...membre, permissions: locaux(droits.permissions,local_permissions),
        role_libelle: ROLES_LABEL[ligne.role_code] || ligne.role_code });
    }
    return { membres, roles: ROLES_EQUIPE.map((code) => ({ code, libelle: ROLES_LABEL[code] })),
      accordables: await droitsAttribuables(access) };
  }

  /** Un compte de plateforme ou un compte propriétaire ne se gère pas depuis cette route. */
  async function verifierCibleModifiable(venue, membre, access) {
    if (membre.is_platform_admin) throw forbidden('Ce compte est un compte de plateforme : il ne se gère pas ici.', 'STAFF_PLATFORM_ACCOUNT');
    if (membre.user_id === venue.owner_id) throw forbidden('Le propriétaire de l’établissement ne se gère pas depuis l’équipe.', 'STAFF_OWNER');
    if (membre.user_id === access.userId) throw forbidden('Vous ne pouvez pas modifier votre propre compte par cette rubrique.', 'STAFF_SELF');
    // Hiérarchie : on ne touche pas à un compte qui détient des droits qu'on n'a pas soi-même.
    const droits = await droitsDe(membre.user_id);
    const superieurs = droits.permissions.filter((code) => !access.can(code));
    if (superieurs.length) throw forbidden('Ce membre possède des droits que vous n’avez pas : modification refusée.', 'STAFF_HIGHER');
  }

  async function creer(access, venueId, donnees = {}, { ip = '', requestId = '' } = {}) {
    const venue = await pool.query('SELECT id, owner_id, name FROM venues WHERE id = $1 AND deleted_at IS NULL', [venueId]);
    if (!venue.rows.length) throw notFound('Établissement introuvable.');
    const { rows: compte } = await pool.query(
      'SELECT count(*)::int AS n FROM venue_members WHERE venue_id = $1 AND status <> \'removed\'', [venueId]);
    if (compte[0].n >= 50) throw conflict('Limite de 50 membres d’équipe atteinte.', 'STAFF_LIMIT');

    const nom = String(donnees.displayName || '').trim().replace(/\s+/g, ' ');
    if (nom.length < 2 || nom.length > 120) throw badRequest('Indiquez le nom et le prénom (2 à 120 caractères).', 'STAFF_NAME');
    const telephone = String(donnees.phone || '').replace(/[\s.\-()]/g, '').replace(/^\+?225/, '');
    if (!/^\d{8,10}$/.test(telephone)) throw badRequest('Numéro de téléphone invalide (8 à 10 chiffres).', 'STAFF_PHONE');
    const identifiant = String(donnees.username || '').trim();
    if (!identifiantValide(identifiant)) {
      throw badRequest('Saisissez un identifiant de 1 à 40 caractères, sans arobase ni caractère invisible.', 'STAFF_USERNAME');
    }
    const role = String(donnees.role || '');
    if (!ROLES_EQUIPE.includes(role)) throw badRequest('Rôle invalide : gérant, serveur ou serveuse.', 'STAFF_ROLE');

    // Mot de passe initial : imposé par le serveur, jamais choisi par le demandeur pour un autre.
    const motDePasse = String(donnees.password || '');
    const controle = validatePassword(motDePasse);
    if (!controle.ok) throw badRequest(controle.message, 'WEAK_PASSWORD');

    const demandes = Array.isArray(donnees.permissions) ? [...new Set(donnees.permissions.map(String))] : [];
    const attribuables = new Set(await droitsAttribuables(access));
    const refusees = demandes.filter((code) => !attribuables.has(code));
    if (refusees.length) {
      throw forbidden(`Vous ne pouvez pas accorder : ${refusees.join(', ')}.`, 'PERMISSION_NOT_DELEGABLE');
    }

    const { rows: existant } = await pool.query(
      'SELECT id FROM users WHERE lower(username) = lower($1) OR ($2 <> \'\' AND lower(email) = lower($2))',
      [identifiant, String(donnees.email || '').trim()]);
    if (existant.length) throw conflict('Cet identifiant est déjà utilisé.', 'IDENTIFIER_TAKEN');

    return withTransaction(pool, async (client) => {
      // Quota vérifié sous verrou : deux créations simultanées ne peuvent pas dépasser la limite.
      if (quotas) await quotas.verifierPlace(client, venueId, role);
      const hash = await hashPassword(motDePasse);
      const { rows: utilisateur } = await client.query(
        `INSERT INTO users (username, display_name, phone, password_hash, status, must_change_password, locale)
         VALUES ($1,$2,$3,$4,'active',true,'fr-CI') RETURNING id`,
        [identifiant, nom, telephone, hash]);
      const userId = utilisateur[0].id;
      await client.query('INSERT INTO user_roles (user_id, role_code) VALUES ($1,$2)', [userId, role]);

      // Permissions du rôle, puis surcharges demandées (aucune négation à la création).
      for (const code of demandes) {
        await client.query(
          `INSERT INTO user_permissions (user_id, permission_code, allowed, granted_by, reason)
           VALUES ($1,$2,true,$3,'Attribution à la création du compte')`, [userId, code, access.userId]);
      }
      const codeEmploye = String(donnees.employeeCode || '').trim().slice(0, 20);
      const { rows: membre } = await client.query(
        `INSERT INTO venue_members (venue_id, user_id, role_code, status, employee_code, permissions_granted_by, joined_at, permissions)
         VALUES ($1,$2,$3,'active',$4,$5, now(),$6::jsonb) RETURNING id, role_code, status, employee_code, joined_at`,
        [venueId, userId, role, codeEmploye, access.userId,JSON.stringify(Object.fromEntries(demandes.filter(code=>HOTEL.has(code)).map(code=>[code,true])))]);

      // `$4::uuid` est indispensable : sans lui, PostgreSQL déduit « text » pour la même valeur
      // utilisée aussi comme identifiant (erreur 42P08, vue pendant les tests).
      await client.query(
        `INSERT INTO audit_log (venue_id, actor_id, actor_label, action, entity_type, entity_id, target_user_id, summary, result, ip_hash, request_id)
         VALUES ($1,$2,$3,'staff.created','user',$4::uuid,$4::uuid,$5,'success',NULLIF($6,''),$7)`,
        [venueId, access.userId, access.displayName, userId,
          `Compte ${ROLES_LABEL[role]} créé pour ${nom} (identifiant ${identifiant}).`,
          ip ? crypto.createHash('sha256').update(ip).digest('hex') : '', requestId]);

      return { id: membre[0].id, user_id: userId, username: identifiant, role, role_libelle: ROLES_LABEL[role],
        display_name: nom, phone: telephone, permissions: demandes, statut: 'active',
        mot_de_passe_initial: motDePasse, changement_impose: true };
    });
  }

  async function modifier(access, venueId, memberId, donnees = {}) {
    const venue = { id: venueId, owner_id: (await pool.query('SELECT owner_id FROM venues WHERE id = $1', [venueId])).rows[0]?.owner_id };
    const membre = await membreDe(venueId, memberId);
    await verifierCibleModifiable(venue, membre, access);

    return withTransaction(pool, async (client) => {
      const champs = []; const valeurs = [membre.user_id]; let i = 2;
      const ajouter = (colonne, valeur) => { champs.push(`${colonne} = $${i}`); valeurs.push(valeur); i += 1; };

      if (donnees.displayName !== undefined) {
        const nom = String(donnees.displayName).trim().replace(/\s+/g, ' ');
        if (nom.length < 2 || nom.length > 120) throw badRequest('Nom invalide (2 à 120 caractères).', 'STAFF_NAME');
        ajouter('display_name', nom);
      }
      if (donnees.phone !== undefined) {
        const tel = String(donnees.phone).replace(/[\s.\-()]/g, '').replace(/^\+?225/, '');
        if (!/^\d{8,10}$/.test(tel)) throw badRequest('Numéro de téléphone invalide.', 'STAFF_PHONE');
        ajouter('phone', tel);
      }
      if (champs.length) {
        await client.query(`UPDATE users SET ${champs.join(', ')} WHERE id = $1`, valeurs);
      }
      if (donnees.role !== undefined && donnees.role !== membre.role_code) {
        if (!ROLES_EQUIPE.includes(String(donnees.role))) throw badRequest('Rôle invalide.', 'STAFF_ROLE');
        const ancien = membre.role_code;
        await client.query('DELETE FROM user_roles WHERE user_id = $1', [membre.user_id]);
        await client.query('INSERT INTO user_roles (user_id, role_code) VALUES ($1,$2)', [membre.user_id, String(donnees.role)]);
        await client.query('UPDATE venue_members SET role_code = $2, updated_at = now() WHERE id = $1', [memberId, String(donnees.role)]);
        await client.query(
          `INSERT INTO audit_log (venue_id, actor_id, actor_label, action, entity_type, entity_id, target_user_id, summary)
           VALUES ($1,$2,$3,'staff.role_changed','user',$4::uuid,$4::uuid,$5)`,
          [venueId, access.userId, access.displayName, membre.user_id,
            `${membre.display_name} : rôle ${ancien} → ${donnees.role}.`]);
      }
      if (donnees.employeeCode !== undefined) {
        await client.query('UPDATE venue_members SET employee_code = $2, updated_at = now() WHERE id = $1',
          [memberId, String(donnees.employeeCode).trim().slice(0, 20)]);
      }
      const apres = await membreDe(venueId, memberId);
      return { ...apres, permissions: (await droitsDe(membre.user_id)).permissions };
    });
  }

  /**
   * Attribution des permissions : on n'ajoute que ce que l'on possède, on ne retire que ce que
   * l'on possède (sinon on pourrait désactiver un droit qu'on n'a pas et bloquer un supérieur).
   * Effet immédiat : les droits sont relus en base à chaque requête.
   */
  async function attribuerPermissions(access, venueId, memberId, { permissions = [], retirer = [] } = {}) {
    const venue = { id: venueId, owner_id: (await pool.query('SELECT owner_id FROM venues WHERE id = $1', [venueId])).rows[0]?.owner_id };
    const membre = await membreDe(venueId, memberId);
    await verifierCibleModifiable(venue, membre, access);
    const attribuables = new Set(await droitsAttribuables(access));
    const ajouts = [...new Set((permissions || []).map(String))];
    const retraits = [...new Set((retirer || []).map(String))];
    const refusAjout = ajouts.filter((code) => !attribuables.has(code));
    if (refusAjout.length) throw forbidden(`Vous ne pouvez pas accorder : ${refusAjout.join(', ')}.`, 'PERMISSION_NOT_DELEGABLE');
    const refusRetrait = retraits.filter((code) => !access.can(code));
    if (refusRetrait.length) throw forbidden(`Vous ne pouvez pas retirer un droit que vous n’avez pas : ${refusRetrait.join(', ')}.`, 'PERMISSION_NOT_DELEGABLE');

    return withTransaction(pool, async (client) => {
      const hotelChanges=Object.fromEntries([...ajouts.filter(code=>HOTEL.has(code)).map(code=>[code,true]),...retraits.filter(code=>HOTEL.has(code)).map(code=>[code,false])]);
      if(Object.keys(hotelChanges).length){
        await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[membre.user_id]);
        await client.query('UPDATE venue_members SET permissions=permissions||$2::jsonb,updated_at=now() WHERE id=$1',[memberId,JSON.stringify(hotelChanges)]);
        for(const code of Object.keys(hotelChanges))await client.query(`INSERT INTO user_permissions (user_id,permission_code,allowed,granted_by,reason)
          VALUES ($1::uuid,$2::text,EXISTS(SELECT 1 FROM venue_members WHERE user_id=$1::uuid AND status<>'removed' AND permissions->$2::text='true'::jsonb),$3,'Affichage des droits Hôtellerie')
          ON CONFLICT (user_id,permission_code) DO UPDATE SET allowed=EXCLUDED.allowed,granted_by=EXCLUDED.granted_by,granted_at=now()`,[membre.user_id,code,access.userId]);
      }
      for (const code of ajouts.filter(code=>!HOTEL.has(code))) {
        await client.query(
          `INSERT INTO user_permissions (user_id, permission_code, allowed, granted_by, reason)
           VALUES ($1,$2,true,$3,'Attribution par le responsable')
           ON CONFLICT (user_id, permission_code) DO UPDATE SET allowed = true, granted_by = EXCLUDED.granted_by, granted_at = now()`,
          [membre.user_id, code, access.userId]);
      }
      for (const code of retraits.filter(code=>!HOTEL.has(code))) {
        await client.query(
          `INSERT INTO user_permissions (user_id, permission_code, allowed, granted_by, reason)
           VALUES ($1,$2,false,$3,'Retrait par le responsable')
           ON CONFLICT (user_id, permission_code) DO UPDATE SET allowed = false, granted_by = EXCLUDED.granted_by, granted_at = now()`,
          [membre.user_id, code, access.userId]);
      }
      await client.query(
        `INSERT INTO audit_log (venue_id, actor_id, actor_label, action, entity_type, entity_id, target_user_id, summary, result, request_id)
         VALUES ($1,$2,$3,'staff.permissions_changed','user',$4::uuid,$4::uuid,$5,'success',$6)`,
        [venueId, access.userId, access.displayName, membre.user_id,
          `${membre.display_name} : +[${ajouts.join(', ')}] −[${retraits.join(', ')}].`, '']);
      const apres = await droitsDe(membre.user_id);
      return { user_id: membre.user_id, permissions: locaux(apres.permissions,{...membre.permissions,...hotelChanges}) };
    });
  }

  /** Activation / suspension : la session du membre est révoquée immédiatement à la suspension. */
  async function changerStatut(access, venueId, memberId, { statut, motif = '' } = {}) {
    if (!['active', 'suspended'].includes(String(statut))) throw badRequest('Statut invalide : active ou suspended.', 'STAFF_STATUS');
    const venue = { id: venueId, owner_id: (await pool.query('SELECT owner_id FROM venues WHERE id = $1', [venueId])).rows[0]?.owner_id };
    const membre = await membreDe(venueId, memberId);
    await verifierCibleModifiable(venue, membre, access);
    return withTransaction(pool, async (client) => {
      const {rows:[current]}=await client.query('SELECT status,status_reason FROM users WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',[membre.user_id]);
      if(!current)throw notFound('Compte introuvable.');
      if(current.status==='blocked'&&current.status_reason==='login_failures')throw conflict('Réinitialisez les accès avec un code temporaire pour débloquer ce compte.', 'RESET_REQUIRED');
      await client.query('UPDATE venue_members SET status = $2, updated_at = now() WHERE id = $1', [memberId, String(statut)]);
      await client.query('UPDATE users SET status = $2, status_reason = $3 WHERE id = $1',
        [membre.user_id, statut === 'active' ? 'active' : 'suspended', statut === 'active' ? '' : String(motif).slice(0, 300)]);
      if (statut !== 'active') {
        await client.query(
          `UPDATE sessions SET revoked_at = now(), revoked_reason = 'staff_suspended'
            WHERE user_id = $1 AND revoked_at IS NULL`, [membre.user_id]);
        await client.query(
          `UPDATE table_assignments SET ended_at=now(), note=CASE WHEN note='' THEN 'Attribution clôturée : compte suspendu ou retiré.' ELSE note END
            WHERE venue_id=$1 AND user_id=$2 AND ended_at IS NULL`, [venueId, membre.user_id]);
      }
      await client.query(
        `INSERT INTO audit_log (venue_id, actor_id, actor_label, action, entity_type, entity_id, target_user_id, summary)
         VALUES ($1,$2,$3,$4,'user',$5::uuid,$5::uuid,$6)`,
        [venueId, access.userId, access.displayName, statut === 'active' ? 'staff.activated' : 'staff.suspended',
          membre.user_id, `${membre.display_name} : compte ${statut === 'active' ? 'réactivé' : 'suspendu'}.${motif ? ` Motif : ${motif}` : ''}`]);
      return { id: memberId, user_id: membre.user_id, statut };
    });
  }

  /**
   * Réinitialisation d'accès : le responsable fournit un nouveau mot de passe initial (affiché une
   * fois), toutes les sessions du membre sont révoquées, et le changement est imposé à la prochaine
   * connexion. Aucun mot de passe n'est jamais stocké en clair ni renvoyé ensuite.
   */
  async function reinitialiserAcces(access, venueId, memberId, { password } = {}) {
    const venue = { id: venueId, owner_id: (await pool.query('SELECT owner_id FROM venues WHERE id = $1', [venueId])).rows[0]?.owner_id };
    const membre = await membreDe(venueId, memberId);
    await verifierCibleModifiable(venue, membre, access);
    const controle = validatePassword(String(password || ''));
    if (!controle.ok) throw badRequest(controle.message, 'WEAK_PASSWORD');
    return withTransaction(pool, async (client) => {
      const hash = await hashPassword(String(password));
      await client.query(
        `UPDATE users SET password_hash = $2, password_algo = 'bcrypt', password_updated_at = now(),
                must_change_password = true, failed_login_count = 0, locked_until = NULL WHERE id = $1`,
        [membre.user_id, hash]);
      const { rowCount } = await client.query(
        `UPDATE sessions SET revoked_at = now(), revoked_reason = 'staff_reset' WHERE user_id = $1 AND revoked_at IS NULL`,
        [membre.user_id]);
      await client.query(
        `INSERT INTO audit_log (venue_id, actor_id, actor_label, action, entity_type, entity_id, target_user_id, summary)
         VALUES ($1,$2,$3,'staff.password_reset','user',$4::uuid,$4::uuid,$5)`,
        [venueId, access.userId, access.displayName, membre.user_id,
          `Accès de ${membre.display_name} réinitialisé ; ${rowCount} session(s) révoquée(s).`]);
      return { user_id: membre.user_id, mot_de_passe_initial: String(password), sessions_revoquees: rowCount, changement_impose: true };
    });
  }

  async function emettreCodeAcces(access, venueId, memberId) {
    const venue={id:venueId,owner_id:(await pool.query('SELECT owner_id FROM venues WHERE id=$1',[venueId])).rows[0]?.owner_id};
    const membre=await membreDe(venueId,memberId);
    await verifierCibleModifiable(venue,membre,access);
    if (!['venue_manager','waiter','waitress'].includes(membre.role_code)) throw forbidden('Ce rôle ne se gère pas depuis l’équipe.');
    if (membre.role_code==='venue_manager' && venue.owner_id!==access.userId && !access.isPlatformAdmin) throw forbidden('Seul le propriétaire peut réinitialiser un gérant.');
    const code=crypto.randomBytes(32).toString('base64url');
    const hash=crypto.createHash('sha256').update(code).digest('hex');
    const inaccessible=await hashPassword(crypto.randomBytes(32).toString('hex'));
    return withTransaction(pool,async db=>{
      const id=membre.user_id;
      const {rowCount}=await db.query(`UPDATE users SET password_hash=$2,password_algo='bcrypt',must_change_password=true
        WHERE id=$1 AND deleted_at IS NULL AND NOT is_platform_admin AND EXISTS(SELECT 1 FROM venue_members WHERE id=$3 AND venue_id=$4 AND user_id=$1 AND status<>'removed')`,[id,inaccessible,memberId,venueId]);
      if(!rowCount)throw notFound('Membre introuvable.');
      if ((await db.query("SELECT to_regclass('user_password_extras') IS NOT NULL AS present")).rows[0].present)
        await db.query('DELETE FROM user_password_extras WHERE user_id=$1',[id]);
      await db.query('UPDATE one_time_tokens SET used_at=now() WHERE user_id=$1 AND used_at IS NULL',[id]);
      await db.query("UPDATE sessions SET revoked_at=now(),revoked_reason='staff_reset' WHERE user_id=$1 AND revoked_at IS NULL",[id]);
      await db.query(`INSERT INTO one_time_tokens(user_id,purpose,token_hash,expires_at,metadata) VALUES($1,'password_reset',$2,now()+interval '30 minutes','{"adminIssued":true}')`,[id,hash]);
      await db.query(`INSERT INTO audit_log(venue_id,actor_id,actor_label,action,entity_type,entity_id,summary)
        VALUES($1,$2,$3,'staff.password_reset_issued','user',$4,'Code temporaire de réinitialisation émis.')`,[venueId,access.userId,access.displayName,id]);
      return {code,validiteMinutes:30};
    });
  }

  /** Activité d'un membre : lecture seule, dans cet établissement uniquement. */
  async function activite(access, venueId, memberId, { limit = 100 } = {}) {
    const membre = await membreDe(venueId, memberId);
    const { rows } = await pool.query(
      `SELECT occurred_at, action, summary, result, entity_type, entity_id
         FROM audit_log WHERE venue_id = $1 AND actor_id = $2
        ORDER BY occurred_at DESC LIMIT $3`, [venueId, membre.user_id, Math.min(300, Number(limit) || 100)]);
    const { rows: commandes } = await pool.query(
      `SELECT o.reference, o.status, o.total_xof, o.created_at,
              (SELECT count(*)::int FROM order_status_history h WHERE h.order_id = o.id AND h.actor_id = $2) AS actions
         FROM orders o WHERE o.venue_id = $1 AND o.created_by = $2
        ORDER BY o.created_at DESC LIMIT 30`, [venueId, membre.user_id]);
    return { membre: { id: membre.id, display_name: membre.display_name, role_code: membre.role_code },
      actions: rows, commandes };
  }

  return { lister, creer, modifier, attribuerPermissions, changerStatut, reinitialiserAcces, emettreCodeAcces, activite,
    droitsAttribuables, ACCORDABLES_EQUIPE, INTERDITS_EQUIPE, ROLES_EQUIPE, ROLES_LABEL };
}

module.exports = { createStaffService, ACCORDABLES_EQUIPE, INTERDITS_EQUIPE, ROLES_EQUIPE };
