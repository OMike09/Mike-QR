'use strict';

// ============================================================================================
// QR PUBLIC DE L'ÉTABLISSEMENT (phase 6.5, point 3).
//
// Ce qui change : la GÉNÉRATION du QR public passe du PDG/gestionnaire au MARCHAND. Le PDG et les
// gestionnaires gardent la CONSULTATION, le CONTRÔLE et la RÉVOCATION.
//
// Ce qui NE change pas : le QR d'ACTIVATION du marchand reste entre les mains de l'administration
// (module activation). Les deux mécanismes sont volontairement séparés :
//   1. activation  → prouve que le marchand est habilité (PDG) ;
//   2. QR public   → ouvre le menu au client (marchand), une fois l'activation faite ;
//   3. QR de table → optionnel, désigne une table précise.
//
// Un QR public ne contient QUE le code public de l'établissement : ni identifiant, ni nom du
// responsable, ni téléphone, ni aucune donnée privée.
//
// Le QR public d'établissement réutilise la table `qr_codes` (kind = 'venue', service_point_id
// NULL). Les QR de table restent des lignes distinctes : les deux parcours de mesure des scans
// (module qr/service.js) n'ont donc pas besoin d'être dupliqués.
// ============================================================================================

const crypto = require('crypto');
const { conflict, forbidden, notFound } = require('../../http/http');
const {verifierLieu}=require('../admin/merchant-scope');
const { withTransaction } = require('../../db/pool');

const ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';   // sans caractères ambigus
const DUREE_JOURS = 365;

function createPublicQrService({ pool, config, audit }) {
  const url = (code) => `${config.publicBaseUrl.replace(/\/$/, '')}/q/${code}`;
  const codePublic = (longueur = 10) => {
    const octets = crypto.randomBytes(longueur);
    return Array.from(octets, (o) => ALPHABET[o % ALPHABET.length]).join('');
  };

  /**
   * Vérifie que l'appelant est LE MARCHAND PROPRIÉTAIRE de cet établissement (ou le PDG), et que
   * son accès est activé. C'est la règle du point 3 : la génération appartient au marchand.
   * Un gérant salarié, même doté de `venue.manage_qr`, ne génère pas le QR public de l'entreprise.
   */
  async function verifierMarchand(access, venueId) {
    const { rows } = await pool.query(
      `SELECT v.id, v.name, v.status, v.owner_id, u.status AS compte_statut,
              -- Plus de QR d'activation (décision A) : la validation du compte en tient lieu.
              (CASE WHEN u.status IN ('active', 'activated') THEN 1 ELSE 0 END)::int AS codes_utilises
         FROM venues v JOIN users u ON u.id = v.owner_id
        WHERE v.id = $1 AND v.deleted_at IS NULL`, [venueId]);
    if (!rows.length) throw notFound('Établissement introuvable.', 'VENUE_NOT_FOUND');
    const venue = rows[0];

    const estProprietaire = String(venue.owner_id) === String(access?.userId);
    if (!estProprietaire && !access?.isPlatformAdmin) {
      throw forbidden('Seul le marchand propriétaire de l’établissement peut générer son QR public.',
        'MERCHANT_QR_OWNER_ONLY');
    }
    // Décision A : un compte non validé n'accède à rien ; un compte validé n'a plus de QR à scanner.
    if (!['active', 'activated'].includes(venue.compte_statut)) {
      throw forbidden('Votre compte doit être validé par l’administration avant de générer '
        + 'le QR public de votre établissement.', 'MERCHANT_NOT_ACTIVATED');
    }
    if (venue.status !== 'active') {
      throw forbidden('Votre établissement n’est pas actif : le QR public ne peut pas être généré.', 'VENUE_INACTIVE');
    }
    return venue;
  }

  /** État du QR public : celui qui existe, ou l'information qu'il n'y en a pas. */
  async function etat(venueId) {
    const { rows } = await pool.query(
      `SELECT q.id, q.public_code, q.is_active, q.blocked_at, q.created_at, q.revoked_at, q.expires_at, q.scan_count,
              (SELECT count(*)::int FROM qr_scans s WHERE s.qr_code_id = q.id) AS scans
         FROM qr_codes q
        WHERE q.venue_id = $1 AND q.kind = 'venue' AND q.deleted_at IS NULL
        ORDER BY q.is_active DESC, q.created_at DESC LIMIT 1`, [venueId]);
    if (!rows.length) return { actif: null, historique: [] };
    const qr = rows[0];
    return {
      actif: {
        id: qr.id, publicCode: qr.public_code, url: url(qr.public_code), isActive: qr.is_active, blocked: Boolean(qr.blocked_at),
        creeLe: qr.created_at, revoqueLe: qr.revoked_at, expireLe: qr.expires_at,
        scans: qr.scans, sessionsUniques: qr.scan_count,
      },
    };
  }

  /**
   * Génère le QR public. S'il en existe déjà un actif, on REFUSE : on ne remplace pas une affiche
   * déjà imprimée sans le dire. Régénérer suppose une révocation explicite d'abord.
   */
  async function generer({ venueId, access, actor, requestId = '', ip = '', rotate = false }) {
    const venue = await verifierMarchand(access, venueId);
    const existant = await etat(venueId);
    if (!rotate&&(existant.actif?.isActive||existant.actif?.blocked)) {
      throw conflict('Votre établissement a déjà un QR public actif. Révoquez-le d’abord si vous voulez le remplacer.',
        'PUBLIC_QR_EXISTS');
    }
    for (let essai = 0; essai < 5; essai += 1) {
      const code = codePublic();
      try {
        return await withTransaction(pool, async (client) => {
          await client.query('SELECT id FROM venues WHERE id=$1 FOR UPDATE',[venueId]);
          if(rotate)await client.query("UPDATE qr_codes SET is_active=false,blocked_at=NULL,revoked_at=now() WHERE venue_id=$1 AND kind='venue' AND deleted_at IS NULL AND (is_active OR blocked_at IS NOT NULL)",[venueId]);
          const { rows } = await client.query(
            `INSERT INTO qr_codes (venue_id, service_point_id, kind, public_code, is_active, expires_at, created_by)
             VALUES ($1, NULL, 'venue', $2, true, now() + ($3 || ' days')::interval, $4)
             RETURNING id, public_code, created_at, expires_at`,
            [venueId, code, DUREE_JOURS, actor?.userId || null]);
          const qr = rows[0];
          await client.query(
            `INSERT INTO audit_log (venue_id, actor_id, actor_label, actor_role, action, entity_type, entity_id, summary, request_id)
             VALUES ($1,$2,$3,$4,'qr.public_generated','qr_code',$5,$6,$7)`,
            [venueId, actor?.userId || null, actor?.displayName || '', (actor?.roles || []).join(','), String(qr.id),
              `QR public de l’établissement ${venue.name} généré par le marchand.`, requestId]);
          return { id: qr.id, publicCode: qr.public_code, url: url(qr.public_code), expireLe: qr.expires_at };
        });
      } catch (erreur) {
        // Collision de code public (rarissime) : on retente. Toute autre erreur remonte.
        if (erreur.code === '23505' && essai < 4) continue;
        throw erreur;
      }
    }
    throw new Error('Génération impossible : aucun code libre après 5 tentatives.');
  }

  /** Révocation : le QR cesse immédiatement de fonctionner. Aucune ligne n'est supprimée. */
  async function revoquer({ venueId, qrId = null, motif = '', by = 'merchant', actor, requestId = '' }) {
    return withTransaction(pool, async client=>{
      await verifierLieu(client,venueId,actor,true);
    const { rows } = await client.query(
      `SELECT q.id, q.public_code, q.is_active, v.name
         FROM qr_codes q JOIN venues v ON v.id = q.venue_id
        WHERE q.venue_id = $1 AND q.kind = 'venue' AND q.deleted_at IS NULL
          AND ($2::uuid IS NULL OR q.id = $2)
        ORDER BY q.is_active DESC, q.created_at DESC LIMIT 1 FOR UPDATE OF q`, [venueId, qrId]);
    if (!rows.length) throw notFound('Aucun QR public à révoquer pour cet établissement.', 'PUBLIC_QR_NOT_FOUND');
    const qr = rows[0];
    if (!qr.is_active) return { id: qr.id, dejaRevoque: true };
      await client.query('UPDATE qr_codes SET is_active = false, revoked_at = now() WHERE id = $1', [qr.id]);
      await client.query(
        `INSERT INTO audit_log (venue_id, actor_id, actor_label, actor_role, action, entity_type, entity_id, summary, request_id)
         VALUES ($1,$2,$3,$4,'qr.public_revoked','qr_code',$5,$6,$7)`,
        [venueId, actor?.userId || null, actor?.displayName || '', (actor?.roles || []).join(','), String(qr.id),
          `QR public de ${qr.name} révoqué (${by === 'admin' ? 'administration' : 'marchand'})`
          + `${motif ? ` : ${String(motif).slice(0, 120)}` : ''}.`, requestId]);
    return { id: qr.id, revoque: true };
    });
  }

  /** Vue d'administration : tous les QR publics, pour consulter, contrôler ou révoquer. */
  async function listerPourAdministration({ recherche = '', statut = 'all', limite = 100,responsable=null } = {}) {
    const { rows } = await pool.query(
      `SELECT q.id, q.public_code, q.is_active, q.created_at, q.revoked_at,
              v.id AS venue_id, v.name AS venue_name, v.slug, v.city, v.status AS venue_status,
              u.display_name AS marchand,
              (SELECT count(*)::int FROM qr_scans s WHERE s.qr_code_id = q.id) AS scans
         FROM qr_codes q JOIN venues v ON v.id = q.venue_id JOIN users u ON u.id = v.owner_id
        WHERE q.kind = 'venue' AND q.deleted_at IS NULL AND ($4::uuid IS NULL OR u.merchant_manager_id=$4)
          AND ($1 = '' OR v.name ILIKE '%' || $1 || '%' OR u.display_name ILIKE '%' || $1 || '%'
               OR q.public_code ILIKE '%' || $1 || '%')
          AND ($2 = 'all' OR ($2 = 'actif' AND q.is_active) OR ($2 = 'revoque' AND NOT q.is_active))
        ORDER BY q.created_at DESC LIMIT $3`,
      [String(recherche).trim(), statut, Math.min(300, Number(limite) || 100),responsable]);
    return rows.map((ligne) => ({ ...ligne, url: url(ligne.public_code) }));
  }

  return { etat, generer, revoquer, listerPourAdministration, verifierMarchand, url };
}

module.exports = { createPublicQrService };
