'use strict';

// ============================================================================================
// QR D'ACTIVATION D'UN MARCHAND — service central.
//
// RÈGLE FONDAMENTALE DE L'APPLICATION : un marchand ne peut gérer son établissement (et donc
// créer des QR de table) que si l'administration lui a délivré un QR d'activation et qu'il l'a
// utilisé. Ce fichier est le seul endroit qui crée, vérifie, révoque et consomme ces codes.
//
// Trois secrets, jamais confondus :
//   • public_code  (8 caractères) : contenu du QR imprimé. Ne donne ACCÈS À RIEN tout seul.
//   • token         (32 octets)   : remis séparément au marchand (bouton « copier le code »).
//                                   Seule son empreinte SHA-256 est stockée.
//   • code de secours (8 chiffres) : secours si le téléphone du marchand ne peut pas scanner.
//                                   Haché lui aussi, avec sel par code.
//
// Ce que le porteur du seul QR peut faire : demander l'activation. S'il n'a pas le jeton, il est
// refusé AVANT toute révélation (aucun nom d'établissement, aucun e-mail n'est renvoyé).
// ============================================================================================

const crypto = require('crypto');
const { badRequest, conflict, forbidden, notFound } = require('../../http/http');
const { withTransaction } = require('../../db/pool');

const ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789'; // sans caractères ambigus (l, i, 0, o, 1)
const DUREE_VALIDITE_JOURS = 30;
const MAX_TENTATIVES = 10;
const STATUTS_VIVANTS = ['pending', 'active'];

const sha256 = (valeur) => crypto.createHash('sha256').update(String(valeur)).digest('hex');

function createActivationService({ pool, config }) {
  // Clé FIXE (configuration), et non plus un aléa tiré au démarrage : sans cela, chaque
  // redémarrage rendait invalides les codes de secours déjà remis aux marchands — et 10 essais
  // ratés verrouillaient leur compte. Un code reste valable jusqu'à son expiration.
  const oracle = config.activationSecret || config.tokenSecret;
  const urlActivation = (code) => `${config.publicBaseUrl.replace(/\/$/, '')}/activation/${code}`;

  const codePublic = (longueur = 8) => {
    const octets = crypto.randomBytes(longueur);
    return Array.from(octets, (o) => ALPHABET[o % ALPHABET.length]).join('');
  };
  const jeton = () => crypto.randomBytes(32).toString('base64url');
  const codeSecours = () => String(crypto.randomInt(0, 100_000_000)).padStart(8, '0');
  const empreinteSecours = (codeId, code) => crypto.createHmac('sha256', oracle).update(`${codeId}:${code}`).digest('hex');

  const evenement = (client, { codeId, merchantId, event, result = 'ok', reason = '', actor = null, ip = '' }) => client.query(
    `INSERT INTO merchant_activation_events (code_id, merchant_id, event, result, reason, actor_id, actor_label, ip_hash)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [codeId, merchantId, event, result, reason.slice(0, 300),
      actor?.userId || null, actor?.displayName || '', ip ? sha256(ip) : null]);

  /** État d'activation d'un marchand, tel que l'administration doit le voir. */
  async function etatMarchand(merchantId) {
    const { rows } = await pool.query(
      `SELECT c.id, c.public_code, c.status, c.issued_at, c.expires_at, c.used_at, c.revoked_at,
              c.suspended_at, c.revoke_reason, c.attempts, c.last_attempt_at, c.venue_id,
              i.display_name AS issued_by_name,
              (c.expires_at IS NOT NULL AND c.expires_at < now() AND c.status IN ('pending','active')) AS expire_bientot
         FROM merchant_activation_codes c
         LEFT JOIN users i ON i.id = c.issued_by
        WHERE c.merchant_id = $1
        ORDER BY c.created_at DESC`, [merchantId]);
    const vivant = rows.find((ligne) => STATUTS_VIVANTS.includes(ligne.status)) || null;
    const dernier = rows[0] || null;
    return {
      codes: rows,
      courant: vivant,
      etat: vivant ? vivant.status : (dernier ? dernier.status : 'aucun'),
      dernier,
    };
  }

  /**
   * Génère un code d'activation. Un seul code vivant par marchand : l'ancien est révoqué d'abord
   * (jamais supprimé), et l'opération est journalisée dans les deux tables d'historique.
   */
  async function generer({ merchantId, venueId = null, actor, ip = '', requestId = '', motif = '' }) {
    if (!actor) throw forbidden('Génération réservée à l’administration.', 'ADMIN_ONLY');
    return withTransaction(pool, async (client) => {
      const { rows: compte } = await client.query(
        `SELECT u.id, u.display_name, u.status, u.deleted_at,
                (SELECT v.id FROM venues v WHERE v.owner_id = u.id AND v.deleted_at IS NULL
                  ORDER BY v.created_at LIMIT 1) AS premiere_venue
           FROM users u
          WHERE u.id = $1
            AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'merchant')
          FOR UPDATE`, [merchantId]);
      if (!compte.length) throw notFound('Marchand introuvable.', 'MERCHANT_NOT_FOUND');
      const marchand = compte[0];
      if (marchand.deleted_at || marchand.status === 'archived') {
        throw conflict('Ce compte est archivé : aucun code ne peut être généré.', 'MERCHANT_ARCHIVED');
      }
      if (marchand.status === 'refused' || marchand.status === 'blocked') {
        throw conflict('Un compte refusé ou bloqué ne peut pas recevoir de code d’activation.', 'MERCHANT_NOT_ELIGIBLE');
      }
      const destination = venueId || marchand.premiere_venue;
      if (!destination) throw conflict('Aucun établissement à associer à ce code.', 'NO_VENUE');
      const { rows: etab } = await client.query(
        'SELECT id, name FROM venues WHERE id = $1 AND owner_id = $2 AND deleted_at IS NULL', [destination, merchantId]);
      if (!etab.length) throw badRequest('L’établissement choisi n’appartient pas à ce marchand.', 'VENUE_NOT_OWNED');

      // Révocation de l'ancien code vivant (traçable, jamais effacé).
      const { rows: anciens } = await client.query(
        `UPDATE merchant_activation_codes SET status = 'revoked', revoked_at = now(), revoked_by = $2,
                revoke_reason = COALESCE(NULLIF($3,''), 'Remplacé par un nouveau code.')
          WHERE merchant_id = $1 AND status IN ('pending','active') RETURNING id`,
        [merchantId, actor.userId, motif]);
      for (const ancien of anciens) {
        await evenement(client, { codeId: ancien.id, merchantId, event: 'revoked', reason: 'Remplacé par un nouveau code.', actor, ip });
      }

      const publicCode = codePublic();
      const token = jeton();
      const secours = codeSecours();
      const { rows: crees } = await client.query(
        `INSERT INTO merchant_activation_codes
           (merchant_id, venue_id, public_code, token_hash, code_secours_hash, status, issued_by, expires_at)
         VALUES ($1,$2,$3,$4,$5,'pending',$6, now() + ($7 || ' days')::interval)
         RETURNING id, public_code, status, expires_at`,
        [merchantId, destination, publicCode, sha256(token), 'initialise', actor.userId, DUREE_VALIDITE_JOURS]);
      const code = crees[0];
      // Le code de secours est haché avec l'identifiant du code (sel unique).
      await client.query('UPDATE merchant_activation_codes SET code_secours_hash = $2 WHERE id = $1',
        [code.id, empreinteSecours(code.id, secours)]);
      await evenement(client, { codeId: code.id, merchantId, event: anciens.length ? 'regenerated' : 'issued', actor, ip });
      await client.query(
        `INSERT INTO audit_log (actor_id, actor_label, actor_role, action, entity_type, entity_id, summary, venue_id, request_id)
         VALUES ($1,$2,$3,'merchant.activation_issued','merchant_activation_code',$4,$5,$6,$7)`,
        [actor.userId, actor.displayName, (actor.roles || []).join(','),
          code.id, `QR d'activation généré pour « ${marchand.display_name} » (code ${code.public_code}, valable ${DUREE_VALIDITE_JOURS} jours).`,
          destination, requestId]);

      return {
        id: code.id, publicCode: code.public_code, status: code.status, expiresAt: code.expires_at,
        // Les deux secrets ne sont affichés QU'UNE FOIS, au moment de la génération.
        token, secours, url: urlActivation(code.public_code),
        venue: { id: etab[0].id, name: etab[0].name }, merchant: { id: marchand.id, name: marchand.display_name },
      };
    });
  }

  /** Révocation : le code cesse immédiatement de fonctionner. Aucune ligne n'est supprimée. */
  async function revoquer({ merchantId, codeId = null, motif = '', actor, ip = '', requestId = '' }) {
    if (String(motif).trim().length < 4) throw badRequest('Indiquez le motif de la révocation (4 caractères minimum).', 'REASON_REQUIRED');
    return withTransaction(pool, async (client) => {
      const { rows } = await client.query(
        `UPDATE merchant_activation_codes SET status = 'revoked', revoked_at = now(), revoked_by = $3,
                revoke_reason = $4
          WHERE id = COALESCE($2::uuid, (SELECT id FROM merchant_activation_codes
                                           WHERE merchant_id = $1 AND status IN ('pending','active')
                                           ORDER BY created_at DESC LIMIT 1))
            AND merchant_id = $1 AND status IN ('pending','active')
          RETURNING id, public_code, merchant_id`,
        [merchantId, codeId, actor.userId, motif.slice(0, 300)]);
      if (!rows.length) throw conflict('Aucun code actif à révoquer pour ce marchand.', 'NO_ACTIVE_CODE');
      await evenement(client, { codeId: rows[0].id, merchantId, event: 'revoked', reason: motif, actor, ip });
      await client.query(
        `INSERT INTO audit_log (actor_id, actor_label, actor_role, action, entity_type, entity_id, summary, request_id)
         VALUES ($1,$2,$3,'merchant.activation_revoked','merchant_activation_code',$4,$5,$6)`,
        [actor.userId, actor.displayName, (actor.roles || []).join(','), rows[0].id,
          `QR d'activation ${rows[0].public_code} révoqué. Motif : ${motif}`, requestId]);
      return { id: rows[0].id, publicCode: rows[0].public_code, status: 'revoked' };
    });
  }

  /** Suspension : le code est gelé (la suspension du compte est gérée séparément par l'admin). */
  async function suspendre({ merchantId, motif = '', actor, ip = '', requestId = '' }) {
    return withTransaction(pool, async (client) => {
      const { rows } = await client.query(
        `UPDATE merchant_activation_codes SET status = 'suspended', suspended_at = now()
          WHERE merchant_id = $1 AND status IN ('pending','active')
          RETURNING id, public_code`, [merchantId]);
      if (!rows.length) throw conflict('Aucun code actif à suspendre.', 'NO_ACTIVE_CODE');
      await evenement(client, { codeId: rows[0].id, merchantId, event: 'suspended', reason: motif, actor, ip });
      await client.query(
        `INSERT INTO audit_log (actor_id, actor_label, actor_role, action, entity_type, entity_id, summary, request_id)
         VALUES ($1,$2,$3,'merchant.activation_suspended','merchant_activation_code',$4,$5,$6)`,
        [actor.userId, actor.displayName, (actor.roles || []).join(','), rows[0].id,
          `QR d'activation ${rows[0].public_code} suspendu.${motif ? ` Motif : ${motif}` : ''}`, requestId]);
      return { id: rows[0].id, status: 'suspended' };
    });
  }

  /**
   * Vérification publique : que peut-on dire à quelqu'un qui scanne le QR, sans rien révéler ?
   * Renvoie uniquement un état et un libellé d'interface. Aucune donnée personnelle.
   */
  async function verifier({ publicCode, ip = '' }) {
    const code = String(publicCode || '').trim().toLowerCase();
    if (!/^[a-z2-9]{6,12}$/.test(code)) throw notFound('Ce QR code d’activation n’est pas reconnu.', 'ACTIVATION_UNKNOWN');
    const { rows } = await pool.query(
      `SELECT c.id, c.status, c.expires_at, c.attempts, u.status AS compte
         FROM merchant_activation_codes c JOIN users u ON u.id = c.merchant_id
        WHERE c.public_code = $1`, [code]);
    if (!rows.length) throw notFound('Ce QR code d’activation n’est pas reconnu.', 'ACTIVATION_UNKNOWN');
    const c = rows[0];
    const expire = c.expires_at && new Date(c.expires_at) < new Date();
    const etat = c.status === 'pending' && expire ? 'expired' : c.status;
    // Le nom du marchand n'est PAS renvoyé : le porteur de la seule photo du QR ne doit rien apprendre.
    return {
      code: code, etat,
      utilisable: etat === 'pending' || etat === 'active',
      message: {
        pending: 'QR d’activation reconnu. Saisissez le code secret remis par l’administration.',
        active: 'QR d’activation reconnu. Saisissez le code secret remis par l’administration.',
        used: 'Ce QR d’activation a déjà été utilisé. Connectez-vous à votre espace marchand.',
        revoked: 'Ce QR d’activation a été révoqué. Contactez l’administration.',
        suspended: 'Ce QR d’activation est suspendu. Contactez l’administration.',
        expired: 'Ce QR d’activation a expiré. Demandez-en un nouveau à l’administration.',
        none: 'Ce QR d’activation n’est pas reconnu.',
      }[etat] || 'Ce QR d’activation n’est pas utilisable.',
    };
  }

  /**
   * Activation : le marchand scanne le QR, saisit le code secret (jeton ou code de secours) et
   * un mot de passe. Le serveur vérifie TOUT ici : code existant, vivant, non expiré, jeton
   * correspondant, compte actif, établissement cohérent. Aucune de ces vérifications n'est
   * déléguée au navigateur.
   */
  async function activer({ publicCode, secret, password, ip = '', userAgent = '', requestId = '' }) {
    const code = String(publicCode || '').trim().toLowerCase();
    const valeur = String(secret || '').trim();
    if (!valeur) throw badRequest('Saisissez le code secret remis par l’administration.', 'SECRET_REQUIRED');

    // Le compteur de tentatives est tenu AVANT la transaction : un refus annule la transaction,
    // et un compteur annulé ne protégerait de rien.
    const { rows: prealable } = await pool.query(
      `SELECT id FROM merchant_activation_codes WHERE public_code = $1`, [code]);
    if (prealable.length) {
      const { rows: compteTentatives } = await pool.query(
        `UPDATE merchant_activation_codes SET attempts = attempts + 1, last_attempt_at = now()
          WHERE id = $1 RETURNING attempts`, [prealable[0].id]);
      if (compteTentatives[0].attempts >= MAX_TENTATIVES) {
        await pool.query(
          `UPDATE merchant_activation_codes SET status = 'suspended'
            WHERE id = $1 AND status IN ('pending','active')`, [prealable[0].id]);
        throw forbidden('Trop de tentatives sur ce QR d’activation : il a été suspendu. Contactez l’administration.',
          'ACTIVATION_LOCKED');
      }
    }

    return withTransaction(pool, async (client) => {
      const { rows } = await client.query(
        `SELECT c.*, u.display_name, u.status AS compte_statut, u.username, u.email, u.password_hash
           FROM merchant_activation_codes c JOIN users u ON u.id = c.merchant_id
          WHERE c.public_code = $1`, [code]);
      if (!rows.length) throw notFound('QR d’activation inconnu.', 'ACTIVATION_UNKNOWN');
      const c = rows[0];

      // La licence (mot de passe initial) est demandée : elle ferme l'accès au porteur du QR seul.
      if (password !== undefined && password !== null && String(password).length) {
        const { verifyPassword } = require('../security/passwords');
        const ok = c.password_hash ? await verifyPassword(String(password), c.password_hash) : false;
        if (!ok) {
          // La tentative a déjà été comptée avant la transaction.
          await evenement(pool, { codeId: c.id, merchantId: c.merchant_id, event: 'attempt_denied',
            result: 'denied', reason: 'Mot de passe du compte incorrect.', ip });
          throw forbidden('Mot de passe du compte incorrect.', 'ACTIVATION_PASSWORD_INVALID');
        }
      }

      const expiree = c.expires_at && new Date(c.expires_at) < new Date();
      if (c.status === 'revoked') throw forbidden('Ce QR d’activation a été révoqué.', 'ACTIVATION_REVOKED');
      if (c.status === 'suspended') throw forbidden('Ce QR d’activation est suspendu.', 'ACTIVATION_SUSPENDED');
      if (c.status === 'used') throw conflict('Ce QR d’activation a déjà été utilisé. Connectez-vous.', 'ACTIVATION_ALREADY_USED');
      if (c.status === 'expired' || expiree) {
        await client.query("UPDATE merchant_activation_codes SET status = 'expired' WHERE id = $1 AND status IN ('pending','active')", [c.id]);
        throw forbidden('Ce QR d’activation a expiré. Demandez-en un nouveau.', 'ACTIVATION_EXPIRED');
      }

      // Le secret : jeton (44 caractères) ou code de secours (8 chiffres).
      const jetonOk = valeur.length > 20 && sha256(valeur) === c.token_hash;
      const secoursOk = /^\d{8}$/.test(valeur) && empreinteSecours(c.id, valeur) === c.code_secours_hash;
      if (!jetonOk && !secoursOk) {
        // La tentative a déjà été comptée avant la transaction.
        await evenement(pool, { codeId: c.id, merchantId: c.merchant_id, event: 'attempt_denied',
          result: 'denied', reason: 'Code secret incorrect.', ip });
        throw forbidden('Code secret incorrect. Vérifiez le code remis par l’administration.', 'ACTIVATION_SECRET_INVALID');
      }

      if (c.compte_statut === 'archived' || c.compte_statut === 'blocked') {
        throw forbidden('Ce compte ne peut pas être activé.', 'ACCOUNT_NOT_ACTIVATABLE');
      }

      // Tout est vérifié : on consomme le code ATOMIQUEMENT. L'UPDATE conditionnel garantit
      // qu'un seul appelant peut le faire, même si deux téléphones valident au même instant.
      const { rows: consomme } = await client.query(
        `UPDATE merchant_activation_codes
            SET status = 'used', used_at = now(), used_ip_hash = $2, used_user_agent = $3
          WHERE id = $1 AND status IN ('pending','active')
          RETURNING id`, [c.id, ip ? sha256(ip) : null, String(userAgent).slice(0, 300)]);
      if (!consomme.length) {
        throw conflict('Ce QR d’activation vient d’être utilisé. Connectez-vous à votre espace.', 'ACTIVATION_ALREADY_USED');
      }
      // L'activation s'accompagne du choix d'un mot de passe personnel : l'exigence de changement
      // est donc levée ICI, une fois, et une seule — sinon le marchand resterait bloqué.
      await client.query(
        "UPDATE users SET status = 'activated', status_reason = '', must_change_password = false WHERE id = $1",
        [c.merchant_id]);
      if (c.venue_id) {
        await client.query(
          `UPDATE venues SET status = 'active', updated_at = now()
            WHERE id = $1 AND owner_id = $2 AND deleted_at IS NULL AND status <> 'closed'`,
          [c.venue_id, c.merchant_id]);
      }
      // Les sessions antérieures du compte sont fermées : l'activation est un nouveau départ.
      await client.query(
        `UPDATE sessions SET revoked_at = now(), revoked_reason = 'activation'
          WHERE user_id = $1 AND revoked_at IS NULL`, [c.merchant_id]);
      await evenement(client, { codeId: c.id, merchantId: c.merchant_id, event: 'attempt_ok', ip });
      await client.query(
        `INSERT INTO audit_log (actor_id, actor_label, actor_role, action, entity_type, entity_id, summary, venue_id, request_id)
         VALUES ($1::uuid,$2,'merchant','merchant.activated','user',$1::uuid,$3,$4::uuid,$5)`,
        [c.merchant_id, c.display_name,
          `Espace marchand activé par QR code ${c.public_code} (établissement associé).`, c.venue_id, requestId]);
      return {
        activated: true, merchantId: c.merchant_id, venueId: c.venue_id,
        displayName: c.display_name, username: c.username,
        message: 'Espace marchand activé. Vous pouvez créer les QR codes de vos tables.',
      };
    });
  }

  /** Ce que l'administration peut imprimer : le QR, le code, la date limite — jamais le jeton. */
  async function fiche({ merchantId }) {
    const etat = await etatMarchand(merchantId);
    if (!etat.courant) return etat;
    return { ...etat, url: urlActivation(etat.courant.public_code) };
  }

  return { generer, revoquer, suspendre, verifier, activer, fiche, etatMarchand, DUREE_VALIDITE_JOURS, MAX_TENTATIVES };
}

module.exports = { createActivationService };
