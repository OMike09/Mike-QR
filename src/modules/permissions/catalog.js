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
  'payments.view', 'payments.record', 'payments.confirm', 'payments.refund',
  'notifications.view', 'qr.scan_public',
];

module.exports = { PERMISSIONS };
