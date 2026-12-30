'use strict';

// Sessions serveur. Le cookie ne porte qu'un jeton opaque ; la base garde l'empreinte SHA-256.
// Trois garde-fous : inactivité selon le rôle, durée absolue (12 h par défaut), révocation immédiate.

const crypto = require('crypto');
const { withTransaction } = require('../../db/pool');
const { conflict, unauthorized } = require('../../http/http');

const interactionRole = (user) => `EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id=${user} AND r.role_code IN ('merchant','platform_manager'))`;
const interactionDeadline = (alias) => `LEAST(${alias}.last_seen_at + interval '10 minutes', ${alias}.absolute_expires_at)`;

const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');

function createSessionService({ pool, config }) {
  const COOKIE = 'md_session';

  async function create(userId, { venueId = null, userAgent = '', ip = '', existingToken = null } = {}, db = null) {
    if (!db) return withTransaction(pool, tx => create(userId,{venueId,userAgent,ip,existingToken},tx));
    const {rows:[user]}=await db.query(`SELECT concurrent_session_limit, ${interactionRole('users.id')} AS interaction_idle FROM users WHERE id=$1 AND deleted_at IS NULL AND status IN ('active','activated') FOR UPDATE`,[userId]);
    if(!user)throw unauthorized();
    const active=await db.query(`SELECT id,token_hash,created_at,idle_expires_at,absolute_expires_at FROM sessions s WHERE user_id=$1 AND revoked_at IS NULL AND idle_expires_at>now() AND absolute_expires_at>now() AND (NOT $2::boolean OR ${interactionDeadline('s')}>now())`,[userId,user.interaction_idle]);
    const same=existingToken&&active.rows.find(x=>x.token_hash===sha256(existingToken));
    if(same)return {token:existingToken,session:same};
    if(active.rowCount>=user.concurrent_session_limit)throw conflict('Connexion impossible : ce compte est déjà connecté sur un autre appareil. Veuillez réessayer ultérieurement ou contacter l’administrateur de votre établissement.','SESSION_LIMIT');
    const token = crypto.randomBytes(32).toString('base64url');
    const idleMinutes = user.interaction_idle ? 10 : config.sessionIdleMinutes;
    const maxHours = config.sessionMaxHours;
    const { rows } = await db.query(
      `INSERT INTO sessions (user_id, venue_id, token_hash, user_agent, ip_hash, idle_expires_at, absolute_expires_at)
       VALUES ($1,$2,$3,$4,$5, now() + ($6 || ' minutes')::interval, now() + ($7 || ' hours')::interval)
       RETURNING id, created_at, idle_expires_at, absolute_expires_at`,
      [userId, venueId, sha256(token), userAgent.slice(0, 300), ip ? sha256(ip) : null, idleMinutes, maxHours]);
    return { token, session: rows[0] };
  }

  /** Vérifie un jeton. Seuls les comptes hors de la règle des gestes prolongent ici leur session. */
  async function verify(token) {
    if (!token) return null;
    const { rows } = await pool.query(
      `SELECT s.id, s.user_id, s.venue_id, s.absolute_expires_at,
              ${interactionRole('s.user_id')} AS interaction_idle,
              ${interactionDeadline('s')} AS interaction_deadline,
              u.status AS user_status, u.is_platform_admin, u.display_name
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1 AND s.revoked_at IS NULL
          AND s.idle_expires_at > now() AND s.absolute_expires_at > now()
          AND (NOT ${interactionRole('s.user_id')} OR ${interactionDeadline('s')} > now())
          AND u.deleted_at IS NULL AND u.status IN ('active','activated')`, [sha256(token)]);
    if (!rows.length) return null;
    const session = rows[0];
    // Prolongation de l'inactivité, sans jamais dépasser la durée absolue.
    if (!session.interaction_idle) await pool.query(
      `UPDATE sessions SET last_seen_at = now(),
              idle_expires_at = LEAST(now() + ($2 || ' minutes')::interval, absolute_expires_at)
        WHERE id = $1`, [session.id, config.sessionIdleMinutes]);
    return session;
  }

  async function recordInteraction(sessionId) {
    const { rows } = await pool.query(
      `UPDATE sessions s SET last_seen_at=now(), idle_expires_at=LEAST(now()+interval '10 minutes',s.absolute_expires_at)
       WHERE s.id=$1 AND s.revoked_at IS NULL AND s.idle_expires_at>now()
         AND ${interactionDeadline('s')}>now() AND ${interactionRole('s.user_id')}
       RETURNING idle_expires_at`, [sessionId]);
    return rows[0]?.idle_expires_at || null;
  }

  async function revoke(token, reason = 'logout') {
    if (!token) return false;
    const { rowCount } = await pool.query(
      'UPDATE sessions SET revoked_at = now(), revoked_reason = $2 WHERE token_hash = $1 AND revoked_at IS NULL',
      [sha256(token), reason]);
    return rowCount > 0;
  }

  /**
   * Révocation de toutes les sessions SAUF une. Sert au changement de mot de passe : les autres
   * appareils sont déconnectés (le mot de passe a changé), celui depuis lequel l'utilisateur vient
   * d'agir reste ouvert — mais son jeton est remplacé juste après par `remplacerJeton`.
   */
  async function revokeAllSauf(userId, saufId, reason = 'password_changed') {
    const { rowCount } = await pool.query(
      `UPDATE sessions SET revoked_at = now(), revoked_reason = $2
        WHERE user_id = $1 AND revoked_at IS NULL AND id IS DISTINCT FROM $3::uuid`,
      [userId, reason, saufId]);
    return rowCount;
  }

  /** Nouveau jeton opaque pour une session conservée : un cookie volé avant le changement meurt. */
  async function remplacerJeton(sessionId) {
    const token = crypto.randomBytes(32).toString('base64url');
    const { rows } = await pool.query(
      `UPDATE sessions SET token_hash = $2, last_seen_at = now(),
              idle_expires_at = LEAST(now() + (CASE WHEN ${interactionRole('sessions.user_id')} THEN interval '10 minutes' ELSE ($3 || ' minutes')::interval END), absolute_expires_at)
        WHERE id = $1 AND revoked_at IS NULL RETURNING id`, [sessionId, sha256(token), config.sessionIdleMinutes]);
    return rows.length ? token : null;
  }

  async function revokeAllForUser(userId, reason = 'password_changed') {
    const { rowCount } = await pool.query(
      'UPDATE sessions SET revoked_at = now(), revoked_reason = $2 WHERE user_id = $1 AND revoked_at IS NULL',
      [userId, reason]);
    return rowCount;
  }

  function setCookie(context, token) {
    const maxAge = config.sessionMaxHours * 3600;
    context.setCookie(COOKIE, token, {
      httpOnly: true, secure: config.cookieSecure, sameSite: 'Strict', maxAge,
      domain: config.cookieDomain || undefined,
    });
  }

  function clearCookie(context) {
    context.clearCookie(COOKIE, { secure: config.cookieSecure, sameSite: 'Strict', domain: config.cookieDomain || undefined });
  }

  /** Ménage : supprime les sessions expirées depuis plus de 30 jours (aucune donnée utile). */
  async function purgeExpired() {
    const { rowCount } = await pool.query(
      "DELETE FROM sessions WHERE absolute_expires_at < now() - interval '30 days'");
    return rowCount;
  }

  return { COOKIE, create, verify, recordInteraction, revoke, revokeAllForUser, revokeAllSauf, remplacerJeton, setCookie, clearCookie, purgeExpired, sha256 };
}

module.exports = { createSessionService, sha256 };
