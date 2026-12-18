'use strict';

// Images (logos, couvertures, photos de produits et de catégories).
// Choix structurant : l'image est stockée DANS PostgreSQL (bytea), pas sur le disque.
// Conséquences voulues :
//   • une sauvegarde SQL restitue les images, aucun fichier orphelin ni chemin cassé ;
//   • l'isolation est la même que pour le reste : chaque ligne porte venue_id ;
//   • le service reste le seul à écrire dans la table, et il valide le contenu réel
//     (signature binaire), pas seulement l'extension annoncée.

const crypto = require('crypto');
const { badRequest, notFound } = require('../../http/http');

// 2 Mo de contenu binaire : au-delà, une photo de menu n'a plus d'intérêt sur un téléphone.
const MAX_BYTES = 2 * 1024 * 1024;
// Une image encodée en base64 pèse ~1,37 fois plus : on borne l'entrée en conséquence.
const MAX_DATA_URL = Math.ceil(MAX_BYTES * 1.4) + 1024;

const TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

/** Vérifie la signature binaire : une extension ou un type déclaré ne suffit jamais. */
function typeReel(buffer) {
  if (buffer.length > 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'image/png';
  if (buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length > 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** Dimensions d'une image, sans dépendance : suffisant pour refuser les images absurdes. */
function dimensions(buffer, mime) {
  try {
    if (mime === 'image/png' && buffer.length > 24) {
      return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
    }
    if (mime === 'image/jpeg') {
      let offset = 2;
      while (offset + 9 < buffer.length) {
        if (buffer[offset] !== 0xff) { offset += 1; continue; }
        const marqueur = buffer[offset + 1];
        const longueur = buffer.readUInt16BE(offset + 2);
        // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15 portent les dimensions.
        if ((marqueur >= 0xc0 && marqueur <= 0xc3) || (marqueur >= 0xc5 && marqueur <= 0xc7)
          || (marqueur >= 0xc9 && marqueur <= 0xcb) || (marqueur >= 0xcd && marqueur <= 0xcf)) {
          return { width: buffer.readUInt16BE(offset + 7), height: buffer.readUInt16BE(offset + 5) };
        }
        offset += 2 + longueur;
      }
    }
  } catch (_) { /* dimensions inconnues : ce n'est pas bloquant */ }
  return { width: null, height: null };
}

function createMediaService({ pool }) {
  /** Décode une « data URL » (data:image/png;base64,…) en contenu vérifié. */
  function decoder(dataUrl) {
    const texte = String(dataUrl || '');
    if (!texte) throw badRequest('Aucune image fournie.', 'IMAGE_REQUIRED');
    if (texte.length > MAX_DATA_URL) throw badRequest('Image trop volumineuse (2 Mo maximum).', 'IMAGE_TOO_LARGE');
    const correspondance = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(texte);
    if (!correspondance) throw badRequest('Format d’image non pris en charge (PNG, JPEG ou WebP).', 'IMAGE_TYPE');
    const buffer = Buffer.from(correspondance[2].replace(/\s+/g, ''), 'base64');
    if (!buffer.length) throw badRequest('Image vide.', 'IMAGE_EMPTY');
    if (buffer.length > MAX_BYTES) throw badRequest('Image trop volumineuse (2 Mo maximum).', 'IMAGE_TOO_LARGE');
    const mime = typeReel(buffer);
    if (!mime || !TYPES[mime]) throw badRequest('Le fichier n’est pas une image valide (PNG, JPEG ou WebP).', 'IMAGE_INVALID');
    const { width, height } = dimensions(buffer, mime);
    return { buffer, mime, bytes: buffer.length, width, height };
  }

  /**
   * Enregistre une image pour un établissement et renvoie son URL publique.
   * `db` permet de participer à une transaction en cours : pendant une inscription, l'image et
   * le compte doivent réussir ou échouer ensemble (aucune image orpheline, aucune fiche à moitié créée).
   */
  async function enregistrer({ venueId, ownerId, kind, dataUrl, db = null }) {
    const image = decoder(dataUrl);
    if (kind === 'logo') {
      try {
        const info = await require('sharp')(image.buffer, { limitInputPixels: 24000000 }).metadata();
        if (!info.width || !info.height || info.width * info.height > 24000000) throw Error('Dimensions');
        image.width = info.width;
        image.height = info.height;
      } catch {
        throw badRequest('Logo illisible ou trop grand.','IMAGE_INVALID');
      }
    }
    const checksum = crypto.createHash('sha256').update(image.buffer).digest('hex');
    const { rows } = await (db || pool).query(
      `INSERT INTO media (venue_id, owner_id, kind, mime, bytes, width, height, data, checksum)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [venueId, ownerId, kind, image.mime, image.bytes, image.width, image.height, image.buffer, checksum]);
    return { id: rows[0].id, url: `/api/media/${rows[0].id}`, bytes: image.bytes, mime: image.mime,
      width: image.width, height: image.height };
  }

  /**
   * Lecture d'une image. Une image d'un établissement actif (ou fermé) est publique : elle
   * s'affiche dans le menu du client, sans connexion. Tant que l'établissement est en attente ou
   * suspendu, l'image reste privée : seul son propriétaire (ou le PDG) y accède.
   */
  async function lire(id, access) {
    const { rows } = await pool.query(
      `SELECT m.id, m.venue_id, m.mime, m.bytes, m.data, m.checksum, m.kind,
              v.status AS venue_status, v.owner_id
         FROM media m LEFT JOIN venues v ON v.id = m.venue_id WHERE m.id = $1`, [id]);
    if (!rows.length) throw notFound('Image introuvable.');
    const image = rows[0];
    let publique = image.venue_status === 'active' || image.venue_status === 'closed';
    if(image.kind==='hotel_room'){
      publique=image.venue_status==='active'&&Boolean((await pool.query(`SELECT 1 FROM hotel_activities h JOIN venues v ON v.id=h.venue_id JOIN users u ON u.id=v.owner_id WHERE h.venue_id=$1 AND h.suspended_at IS NULL AND v.deleted_at IS NULL AND u.deleted_at IS NULL AND u.status IN ('active','activated') AND ($2 IN (h.photo_1,h.photo_2) OR EXISTS(SELECT 1 FROM hotel_rooms r WHERE r.venue_id=h.venue_id AND r.archived_at IS NULL AND r.state='available' AND $2 IN (r.photo_1,r.photo_2))) LIMIT 1`,[image.venue_id,id])).rowCount);
      if(!publique&&access&&!access.mustChangePassword&&access.can('hotel.rooms')){
        const {rowCount}=await pool.query("SELECT 1 FROM venue_members WHERE venue_id=$1 AND user_id=$2 AND status='active' AND permissions->'hotel.rooms'='true'::jsonb",[image.venue_id,access.userId]);
        if(rowCount)return image;
      }
    }
    if (!publique) {
      const autorise = access && (access.isPlatformAdmin || access.userId === image.owner_id);
      if (!autorise && access && !access.mustChangePassword && access.can('merchants.view') && ['logo','cover'].includes(image.kind)){
        const {manager,portefeuille}=require('../admin/merchant-scope');const m=manager(access);
        if(m&&(await pool.query(`SELECT 1 FROM venues v JOIN users u ON u.id=v.owner_id WHERE v.id=$1 AND v.deleted_at IS NULL AND u.deleted_at IS NULL AND ${portefeuille('u','$2')}`,[image.venue_id,m])).rowCount)return image;
      }
      if (!autorise) throw notFound('Image introuvable.');
    }
    return image;
  }

  async function supprimer(id, venueId) {
    const { rowCount } = await pool.query('DELETE FROM media WHERE id = $1 AND venue_id = $2', [id, venueId]);
    return rowCount > 0;
  }

  return { enregistrer, lire, supprimer, decoder, MAX_BYTES, MAX_DATA_URL };
}

module.exports = { createMediaService, MAX_BYTES };
