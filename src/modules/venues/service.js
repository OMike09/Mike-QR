'use strict';

// Accès aux établissements. C'est ICI que se joue l'isolation entre marchands : toute lecture ou
// écriture passe par venueAccess(), qui renvoie null si l'utilisateur n'a aucun droit sur la ligne.

const { notFound, forbidden, unauthorized } = require('../../http/http');

const {manager,lieux,portefeuille,memePaysLieu}=require('../admin/merchant-scope');

function createVenueService({ pool }) {
  /**
   * Vérifie qu'un utilisateur peut agir sur un établissement.
   * - le PDG peut tout ;
   * - le propriétaire (venues.owner_id) peut tout sur son établissement ;
   * - un membre actif (venue_members.status = 'active') peut ce que sa permission autorise.
   * Renvoie null si aucun droit : l'appelant répond alors 404 (et non 403), pour ne jamais
   * révéler l'existence d'un établissement à un marchand concurrent.
   */
  async function venueAccess(access, venueId) {
    if (!access || !venueId) return null;
    const { rows } = await pool.query(
      `SELECT v.id, v.name, v.slug, v.venue_type, v.status, v.currency, v.timezone,
              vt.profile AS type_profile,vt.registration_enabled AS type_enabled,v.ordering_enabled, v.hotel_directory_only, v.owner_id, v.settings,
              -- Plus de QR d'activation (décision A) : le propriétaire est « activé » dès que son
              -- compte est validé. On garde la colonne pour ne pas modifier les appelants.
              (u.status IN ('active', 'activated')) AS owner_activated,
              (v.owner_id = $2) AS is_owner,
              vm.role_code AS member_role, vm.employee_code, vm.permissions AS member_permissions,
              EXISTS (SELECT 1 FROM venue_merchant_accounts vma
                       WHERE vma.venue_id=v.id AND vma.user_id=$2 AND vma.status='active') AS is_merchant_member
         FROM venues v
         JOIN venue_types vt ON vt.code=v.venue_type
         JOIN users u ON u.id = v.owner_id
         LEFT JOIN venue_members vm ON vm.venue_id = v.id AND vm.user_id = $2 AND vm.status = 'active'
        WHERE v.id = $1 AND v.deleted_at IS NULL AND ($3::uuid IS NULL OR (${portefeuille('u','$3')} ${memePaysLieu('v','u')}))`, [venueId, access.userId,manager(access)]);
    if (!rows.length) return null;
    const venue = rows[0];
    const allowed = access.isPlatformAdmin || Boolean(manager(access)) || venue.is_owner || Boolean(venue.member_role) || venue.is_merchant_member;
    if (!allowed) return null;
    // RÈGLE FONDAMENTALE : un compte non validé par l'administration n'a accès à rien — pas même
    // à ses propres tables. Le personnel invité, lui, passe (c'est le marchand qui l'a fait entrer).
    // Le QR d'activation n'existe plus (décision A) : la validation du compte le remplace.
    if (venue.is_owner && !access.isPlatformAdmin && !venue.owner_activated) return null;
    return { ...venue, isPlatformAdmin: access.isPlatformAdmin };
  }

  /** Tous les établissements visibles par l'utilisateur (PDG : tous). */
  async function listVenues(access) {
    const { rows } = await pool.query(
      `SELECT v.id, v.name, v.slug, v.venue_type, v.status, v.city, v.created_at,vt.profile AS type_profile,vt.registration_enabled AS type_enabled,
              (v.owner_id = $1) AS is_owner, vm.role_code AS member_role,
              EXISTS (SELECT 1 FROM venue_merchant_accounts vma
                       WHERE vma.venue_id=v.id AND vma.user_id=$1 AND vma.status='active') AS is_merchant_member
         FROM venues v
         JOIN venue_types vt ON vt.code=v.venue_type
         LEFT JOIN venue_members vm ON vm.venue_id = v.id AND vm.user_id = $1 AND vm.status = 'active'
        WHERE v.deleted_at IS NULL AND ${lieux('v.id','$3')}
          AND ($2::boolean OR $3::uuid IS NOT NULL OR v.owner_id = $1 OR vm.role_code IS NOT NULL
               OR EXISTS (SELECT 1 FROM venue_merchant_accounts vma
                           WHERE vma.venue_id=v.id AND vma.user_id=$1 AND vma.status='active'))
        ORDER BY v.created_at DESC`, [access.userId, access.isPlatformAdmin,manager(access)]);
    return rows;
  }

  async function getVenueOr404(access, venueId, permission) {
    // Sans session, la réponse est 401 — et non 404 : l'absence d'authentification n'est pas
    // un problème d'isolation, elle doit être signalée comme telle au client.
    if (!access) throw unauthorized();
    const venue = await venueAccess(access, venueId);
    // Refus uniforme : ne jamais révéler l'existence de l'établissement d'un autre (règle 04.2).
    if (!venue) throw notFound('Établissement introuvable.');
    if (venue.hotel_directory_only && !access.isPlatformAdmin) throw forbidden('Cet établissement est réservé au service Hôtels et Résidences.', 'HOTEL_DIRECTORY_ONLY');
    if (permission && !access.can(permission)) throw forbidden(`Permission manquante : ${permission}.`, 'MISSING_PERMISSION');
    if(access.hotelRestaurantDerived?.has(permission)){
      if(venue.member_role!=='hotel_employee'||venue.member_permissions?.['hotel.restaurant']!==true||!(await pool.query('SELECT 1 FROM hotel_activities WHERE venue_id=$1 AND suspended_at IS NULL',[venueId])).rowCount)throw forbidden('Droit Restauration non attribué pour cet établissement.');
    }
    if(venue.type_profile==='common'&&venue.type_enabled&&/^(tables|orders)\./.test(permission||''))throw forbidden('Cette fonction métier ne fait pas partie du profil de cet établissement.','VENUE_FEATURE_DISABLED');
    return venue;
  }

  return { venueAccess, listVenues, getVenueOr404 };
}

module.exports = { createVenueService };
