'use strict';

// Catalogue des permissions : une seule source de vérité, partagée par le serveur et testée.
// Le format « domaine.action » évite les permissions fourre-tout.

const PERMISSIONS = [
  'platform.manage_users', 'platform.manage_venues', 'platform.manage_managers',
  'platform.view_audit', 'platform.manage_settings', 'platform.impersonate',
  'venue.view', 'venue.update', 'venue.manage_staff', 'venue.manage_settings',
  'venue.manage_qr', 'venue.view_stats',
  'catalog.view', 'catalog.manage', 'catalog.delete',
  'tables.view', 'tables.manage', 'tables.occupy', 'tables.release',
  'orders.view', 'orders.create', 'orders.update_status', 'orders.cancel',
  // Phase 5 — traitement d'une commande : accepter / refuser, et lever le signalement d'un produit.
  'orders.accept', 'orders.refuse', 'orders.edit',
  'payments.view', 'payments.record', 'payments.confirm', 'payments.refund',
  'notifications.view', 'qr.scan_public',
  // Phase 2 — administration de la plateforme (délégables au cas par cas par le PDG).
  'merchants.view', 'merchants.validate', 'merchants.refuse', 'merchants.suspend', 'merchants.archive',
  'managers.view', 'managers.create', 'managers.edit', 'managers.suspend', 'managers.permissions',
  'qr.view_all', 'stats.view_platform', 'announcements.manage', 'audit.view', 'support.manage',
  'settings.branding', 'settings.general',
  // Phase 6.5 — contrôle des comptes, quotas de personnel, QR public, stocks.
  'accounts.view', 'accounts.edit', 'accounts.reset_password', 'accounts.suspend',
  'staff.quotas', 'qr.public_revoke', 'stock.view', 'stock.adjust', 'tables.assign',
  'stock.purchase', 'stock.transfer', 'consignment.view', 'consignment.create',
  'consignment.manage', 'maintenance.manage',
  'hotel.rooms', 'hotel.reservations', 'hotel.review',
];

module.exports = { PERMISSIONS };
