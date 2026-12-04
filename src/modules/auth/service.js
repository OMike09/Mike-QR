'use strict';

// Connexion, déconnexion, récupération et changement de mot de passe.
// Règles appliquées ici, et pas dans les routes (donc impossibles à contourner) :
//  - compteur de tentatives par identifiant ET par adresse, fenêtre glissante ;
//  - verrouillage temporaire du compte après N échecs ;
//  - message d'erreur identique que l'identifiant existe ou non (pas d'énumération de comptes) ;
//  - changement de mot de passe ⇒ révocation de toutes les sessions ;
//  - jeton de réinitialisation à usage unique, stocké haché, valable 30 minutes.

const crypto = require('crypto');
const { badRequest, unauthorized, tooMany, forbidden } = require('../../http/http');
const { validatePassword, hashPassword, verifyPassword } = require('../security/passwords');
const { loadUserAccess } = require('../permissions/service');

function createAuthService({ pool, sessions, config }) {
  const sha256 = sessions.sha256;

  async function findByIdentifier(identifier) {
    const value = String(identifier || '').trim();
    if (!value) return null;
    const { rows } = await pool.query(
      `SELECT id, email, username, display_name, phone, password_hash, status, status_reason, must_change_password,
              failed_login_count, locked_until, is_platform_admin, deleted_at
         FROM users
        WHERE deleted_at IS NULL AND (lower(email) = lower($1) OR lower(username) = lower($1))
        LIMIT 1`, [value]);
    return rows[0] || null;
  }

  async function recordAttempt(identifier, success, reason, ip, userAgent) {
    await pool.query(
      'INSERT INTO login_attempts (identifier, success, reason, ip_hash, user_agent) VALUES ($1,$2,$3,$4,$5)',
      [String(identifier || '').slice(0, 160), success, reason, ip ? sha256(ip) : null, String(userAgent || '').slice(0, 300)]);
  }

  /** Trop de tentatives récentes pour cet identifiant ou cette adresse ? */
  async function isRateLimited(identifier, ip) {
    const { rows } = await pool.query(
      `SELECT
         count(*) FILTER (WHERE lower(identifier) = lower($1) AND success = false) AS par_identifiant,
         count(*) FILTER (WHERE ip_hash = $2 AND success = false) AS par_adresse
       FROM login_attempts
       WHERE created_at > now() - ($3 || ' minutes')::interval`,
      [String(identifier || ''), ip ? sha256(ip) : '', config.loginWindowMinutes]);
    const row = rows[0] || {};
    return Number(row.par_identifiant) >= config.loginMaxAttempts || Number(row.par_adresse) >= config.loginMaxAttemptsPerIp;
  }

  /**
   * Mot de passe supplémentaire déclaré pour un compte (table `user_password_extras`).
   * La table est facultative : si elle n'existe pas, la réponse est simplement « non ».
   * Chaque haché est comparé séparément ; un seul suffit. Le retrait d'un ancien mot de passe se
   * fait en supprimant sa ligne — aucune autre action n'est nécessaire.
   */
  async function verifierMotDePasseSupplementaire(userId, password) {
    try {
      const { rows } = await pool.query(
        'SELECT password_hash FROM user_password_extras WHERE user_id = $1', [userId]);
      for (const ligne of rows) {
        if (await verifyPassword(password, ligne.password_hash)) return true;
      }
      return false;
    } catch (error) {
      if (error.code === '42P01') return false; // table non installée : comportement normal
      throw error;
    }
  }

  async function login({ identifier, password, ip, userAgent, venueId = null }) {
    const started = Date.now();
    if (!identifier || !password) throw badRequest('Identifiant et mot de passe obligatoires.');
    if (await isRateLimited(identifier, ip)) {
      throw tooMany('Trop de tentatives. Réessayez dans quelques minutes.', 'RATE_LIMITED');
    }
    // On ne garde que les caractères réellement écrits (lettres, chiffres, ponctuation courante) :
    // un caractère de contrôle ou un octet nul venu d'un copier-coller ne doit pas produire une
    // requête refusée par PostgreSQL (« erreur interne » incompréhensible pour la personne).
    // (Deux caractères peuvent aussi venir d'un clavier : à l'écran ils sont invisibles, mais ils
    // font échouer la requête. Ils sont retirés comme les autres caractères de contrôle.)
    const identifiant = String(identifier).replace(/[\u0000-\u001F\u007F]|[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g, '').slice(0, 160);
    const user = await findByIdentifier(identifiant);
    // Coût constant proche même si l'utilisateur n'existe pas (protection contre l'analyse de temps).
    let ok = user ? await verifyPassword(password, user.password_hash) : await verifyPassword(password, '$2a$12$' + 'x'.repeat(53));
    // Un compte peut conserver, en plus de son mot de passe actuel, un ancien mot de passe déclaré
    // en base (table optionnelle `user_password_extras`). Cas d'usage : reprise d'exploitation, où
    // les personnes ont l'ancien mot de passe en tête et le nouveau dans un fichier.
    if (!ok && user) ok = await verifierMotDePasseSupplementaire(user.id, password);
    // Mot de passe CORRECT mais compte non actif : on peut alors expliquer pourquoi, sans jamais
    // révéler l'existence d'un compte à quelqu'un qui ne connaît pas le mot de passe.
    if (user && ok && user.status !== 'active' && user.status !== 'activated') {
      await recordAttempt(identifiant, false, `status_${user.status}`, ip, userAgent);
      const messages = {
        pending: 'Votre compte est en attente de validation. Vous recevrez l’autorisation dès qu’un administrateur l’aura validé.',
        refused: 'Votre inscription a été refusée.',
        suspended: 'Votre compte est suspendu. Contactez l’administrateur de la plateforme.',
        blocked: 'Votre compte est bloqué. Contactez l’administrateur de la plateforme.',
        archived: 'Ce compte n’existe plus. Contactez l’administrateur de la plateforme.',
        // Statut introduit avec l'inscription autonome : l'administration a demandé une
        // correction, le motif est transmis pour que le marchand sache EXACTEMENT quoi corriger.
        correction: 'L’administration demande une correction de votre dossier. Le motif est indiqué ci-dessous : corrigez votre demande depuis la page d’inscription.',
      };
      const erreur = forbidden(messages[user.status] || 'Ce compte n’est pas actif.', `ACCOUNT_${user.status.toUpperCase()}`);
      erreur.details = { statut: user.status, motif: user.status_reason || '' };
      throw erreur;
    }
    if (!user || !ok) {
      await recordAttempt(identifiant, false, user ? 'bad_password' : 'unknown_user', ip, userAgent);
      if (user) {
        const { rows } = await pool.query(
          `UPDATE users SET failed_login_count = failed_login_count + 1,
                  locked_until = CASE WHEN failed_login_count + 1 >= $2 THEN now() + ($3 || ' minutes')::interval ELSE locked_until END
            WHERE id = $1 RETURNING failed_login_count, locked_until`, [user.id, config.loginMaxAttempts, config.accountLockMinutes]);
        if (rows[0]?.locked_until) {
          console.warn('[auth] compte verrouillé jusqu’à', rows[0].locked_until, 'pour', user.id);
        }
      }
      // Le détail est volontairement sobre mais utile : une personne qui se trompe de mot de passe
      // doit savoir combien d'essais il lui reste, et être prévenue d'un verrouillage.
      const verrou = user ? (await pool.query(
        'SELECT failed_login_count, locked_until FROM users WHERE id = $1', [user.id])).rows[0] : null;
      if (verrou?.locked_until && new Date(verrou.locked_until) > new Date()) {
        const minutes = Math.max(1, Math.ceil((new Date(verrou.locked_until) - Date.now()) / 60000));
        throw tooMany(`Trop d’essais sur ce compte : il est verrouillé ${minutes} minute(s). `
          + 'Attendez la fin du verrouillage, puis réessayez avec le bon mot de passe.', 'ACCOUNT_LOCKED');
      }
      // Le message reste STRICTEMENT identique, que le compte existe ou non : c'est une règle de
      // sécurité (test 02.2), sinon l'écran devient un annuaire de comptes. Le nombre d'essais
      // restants est donc seulement dans `details`, que l'interface affiche séparément.
      const erreur = unauthorized('Identifiant ou mot de passe incorrect.', 'INVALID_CREDENTIALS');
      if (user) {
        erreur.details = { essais_restants: Math.max(0, config.loginMaxAttempts - Number(verrou?.failed_login_count || 0)) };
      }
      throw erreur;
    }
    if (user.status !== 'active' && user.status !== 'activated') {
      await recordAttempt(identifiant, false, `status_${user.status}`, ip, userAgent);
      throw forbidden('Ce compte n’est pas actif. Contactez l’administrateur.', 'ACCOUNT_INACTIVE');
    }
    if (user.locked_until && new Date(user.locked_until) > new Date()) {
      const minutes = Math.ceil((new Date(user.locked_until) - Date.now()) / 60000);
      throw tooMany(`Compte temporairement verrouillé. Réessayez dans ${minutes} minute(s).`, 'ACCOUNT_LOCKED');
    }
    await pool.query('UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = now() WHERE id = $1', [user.id]);
    await recordAttempt(identifier, true, 'password', ip, userAgent);
    const { token, session } = await sessions.create(user.id, { venueId, userAgent, ip });
    // Redirection décidée ICI, côté serveur : un marchand ne doit jamais atterrir dans
    // l'administration de la plateforme, et inversement.
    const { rows: roles } = await pool.query(
      "SELECT role_code::text AS role FROM user_roles WHERE user_id = $1", [user.id]);
    const codes = roles.map((ligne) => ligne.role);
    const plaque = user.is_platform_admin || codes.includes('platform_admin') || codes.includes('platform_manager');
    // Un membre d'équipe (serveur, serveuse) n'a pas le droit `venue.update` : l'espace marchand lui
    // afficherait un tableau de bord qu'il ne peut pas lire. Il va donc sur l'espace du personnel.
    const siens = plaque ? [] : await permissionsDe(user.id);
    const gestion = siens.some((code) => /^(venue\.update|venue\.manage_staff|catalog\.manage|catalog\.delete)$/.test(code));
    const equipe = !plaque && !gestion
      && Boolean((await pool.query(
        `SELECT 1 FROM venue_members vm JOIN venues v ON v.id = vm.venue_id
          WHERE vm.user_id = $1 AND vm.status = 'active' AND v.status = 'active' AND v.deleted_at IS NULL
          LIMIT 1`, [user.id])).rowCount);
    const redirection = plaque ? '/admin/' : codes.includes('supplier') ? '/fournisseur/' : (equipe ? '/equipe/' : '/espace/');
    return { token, session, redirectTo: redirection,
      user: { id: user.id, displayName: user.display_name, mustChangePassword: user.must_change_password,
        isPlatformAdmin: user.is_platform_admin, roles: codes }, durationMs: Date.now() - started };
  }

  /** Permissions effectives : rôle + surcharges individuelles (positives et négatives). */
  async function permissionsDe(userId) {
    const { rows } = await pool.query(
      `SELECT permission_code FROM role_permissions WHERE role_code IN
         (SELECT role_code::text FROM user_roles WHERE user_id = $1)
       UNION SELECT permission_code FROM user_permissions WHERE user_id = $1 AND allowed = true
       EXCEPT SELECT permission_code FROM user_permissions WHERE user_id = $1 AND allowed = false`, [userId]);
    return rows.map((ligne) => ligne.permission_code);
  }

  /**
   * `sessionCouranteId` : la session d'où vient le changement. Elle est ÉPARGNÉE par la révocation,
   * et un nouveau jeton lui est délivré (l'ancien est invalidé). Sans cela, changer son mot de passe
   * imposé déconnectait l'utilisateur et le renvoyait à la page de connexion : il devait retaper son
   * mot de passe à peine créé. L'exigence est l'« accès direct à l'espace ».
   */
  async function changePassword(userId, { currentPassword, newPassword, pin = false, sessionCouranteId = null }) {
    const { rows } = await pool.query('SELECT password_hash FROM users WHERE id = $1 AND deleted_at IS NULL', [userId]);
    if (!rows.length) throw unauthorized();
    if (rows[0].password_hash && !(await verifyPassword(currentPassword, rows[0].password_hash))) {
      throw unauthorized('Le mot de passe actuel est incorrect.', 'WRONG_CURRENT_PASSWORD');
    }
    const check = validatePassword(newPassword, { pin });
    if (!check.ok) throw badRequest(check.message, 'WEAK_PASSWORD');
    const hash = await hashPassword(newPassword);
    await pool.query('UPDATE users SET password_hash = $2, password_algo = $3, password_updated_at = now(), must_change_password = false WHERE id = $1',
      [userId, hash, pin ? 'bcrypt-pin6' : 'bcrypt']);
    const revoked = await sessions.revokeAllSauf(userId, sessionCouranteId, 'password_changed');
    // Le jeton de la session courante est remplacé : vol de cookie antérieur inutilisable, mais
    // l'utilisateur reste dans son espace sans se reconnecter.
    const nouveau = sessionCouranteId ? await sessions.remplacerJeton(sessionCouranteId) : null;
    return { revokedSessions: revoked, nouveauJeton: nouveau };
  }

  /** Demande de réinitialisation : crée un jeton à usage unique. La réponse est toujours identique. */
  async function requestPasswordReset(identifier, ip) {
    const user = await findByIdentifier(identifier);
    if (!user) return { delivered: false };
    const token = crypto.randomBytes(32).toString('base64url');
    await pool.query(
      `INSERT INTO one_time_tokens (user_id, purpose, token_hash, expires_at, metadata)
       VALUES ($1,'password_reset',$2, now() + interval '30 minutes', $3)`,
      [user.id, sha256(token), JSON.stringify({ requestedIp: ip ? sha256(ip) : null })]);
    return { delivered: true, token, expiresInMinutes: 30, userId: user.id };
  }

  async function resetPasswordWithToken(token, newPassword) {
    const check = validatePassword(newPassword);
    if (!check.ok) throw badRequest(check.message, 'WEAK_PASSWORD');
    const hash = await hashPassword(newPassword);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `UPDATE one_time_tokens SET used_at = now()
          WHERE token_hash = $1 AND purpose = 'password_reset' AND used_at IS NULL AND expires_at > now()
          RETURNING user_id`, [sha256(token)]);
      if (!rows.length) throw badRequest('Ce lien est invalide ou a expiré. Demandez-en un nouveau.', 'TOKEN_INVALID');
      await client.query('UPDATE users SET password_hash = $2, password_algo = $3, password_updated_at = now(), must_change_password = false, failed_login_count = 0, locked_until = NULL WHERE id = $1',
        [rows[0].user_id, hash, 'bcrypt']);
      await client.query('COMMIT');
      await sessions.revokeAllForUser(rows[0].user_id, 'password_reset');
      return { userId: rows[0].user_id };
    } catch (error) { try { await client.query('ROLLBACK'); } catch (_) {} throw error; }
    finally { client.release(); }
  }

  /** Contexte d'authentification complet, rechargé à chaque requête (droits à jour). */
  async function authenticate(token) {
    const session = await sessions.verify(token);
    if (!session) return null;
    const access = await loadUserAccess(pool, session.user_id);
    if (!access) return null;
    return { session, access };
  }

  return { login, changePassword, requestPasswordReset, resetPasswordWithToken, authenticate, findByIdentifier, isRateLimited };
}

module.exports = { createAuthService };
