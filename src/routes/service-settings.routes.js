'use strict';

// ============================================================================================
// RÉGLAGES DU SERVICE — ce que le marchand décide pour SON établissement (point 5).
//
//   GET  /api/venues/:venueId/service-settings
//   PUT  /api/venues/:venueId/service-settings
//   GET  /api/admin/service-settings        (PDG / gestionnaire délégué : valeurs globales)
//   PUT  /api/admin/service-settings
//
// Deux niveaux, jamais confondus :
//   • le PDG pose les VALEURS GLOBALES (`platform_settings`), y compris les interrupteurs
//     `features.*` qui ferment une fonctionnalité à toute la plateforme ;
//   • le marchand règle SON établissement (`venues.settings`), dans les limites laissées par le PDG.
// Ce que le marchand règle ne peut jamais rouvrir ce que le PDG a fermé : la fusion est faite ici.
// ============================================================================================

const { unauthorized, forbidden, badRequest } = require('../http/http');
const { withTransaction } = require('../db/pool');

/** Les clés qu'un établissement peut régler, avec leur type et leur repli global. */
const CLES_ETABLISSEMENT = {
  stockVisible: { global: 'features.stock_visible', type: 'boolean', defaut: true },
  phoneRequired: { global: 'orders.phone_required', type: 'boolean', defaut: true },
  soundEnabled: { global: 'orders.sound_enabled', type: 'boolean', defaut: true },
  stockVisibleDefaut: { global: 'orders.stock_visible_default', type: 'boolean', defaut: true },
  allowBerthTable: { global: 'orders.allow_berth_table', type: 'boolean', defaut: true },
  realtime: { global: 'features.realtime_orders', type: 'boolean', defaut: true },
};

/** Les clés réservées au PDG (aucun marchand ne les écrit). */
const CLES_PLATEFORME = ['orders.flow', 'orders.phone_required', 'orders.sound_enabled',
  'orders.stock_visible_default', 'orders.allow_berth_table',
  'features.stock_visible', 'features.realtime_orders', 'features.public_ordering'];

/**
 * Fusionne : le réglage de l'établissement s'applique DANS la limite du réglage global.
 * Une seule règle, un ET logique — c'est elle qui empêche un marchand de rouvrir ce que le PDG
 * a fermé. Fonction pure, exportée pour être testable sans serveur.
 */
function fusionner(reglagesEtablissement, valeursGlobales) {
  const resultat = {};
  for (const [cle, definition] of Object.entries(CLES_ETABLISSEMENT)) {
    const global = interpreter(valeursGlobales[definition.global]);
    const local = reglagesEtablissement[cle];
    const valeurGlobale = global === null ? definition.defaut : global;
    const valeurLocale = typeof local === 'boolean' ? local : valeurGlobale;
    resultat[cle] = valeurGlobale && valeurLocale;
    resultat[`${cle}Source`] = typeof local === 'boolean' ? 'etablissement' : 'plateforme';
  }
  return resultat;
}

function interpreter(valeur) {
  if (valeur === true || valeur === 'true') return true;
  if (valeur === false || valeur === 'false') return false;
  return null;
}

function registerServiceSettingsRoutes(app, { venues, settings }) {
  const access = (context) => context.auth?.access || null;

  const besoin = (context, permission) => {
    if (!context.auth) throw unauthorized();
    if (context.auth.access.mustChangePassword) {
      throw forbidden('Votre mot de passe doit être changé avant de continuer.', 'PASSWORD_CHANGE_REQUIRED');
    }
    if (permission && !context.auth.access.can(permission)) {
      throw forbidden(`Permission manquante : ${permission}.`, 'MISSING_PERMISSION');
    }
    return context.auth.access;
  };

  /** Valeurs globales, avec les défauts du code si la base ne les a pas encore. */
  async function globales() {
    const { values } = await settings.all();
    return values;
  }

  // ------------------------------------------------------------------ établissement : lire
  app.get('/api/venues/:venueId/service-settings', async (context) => {
    besoin(context, 'orders.view');
    const venue = await venues.getVenueOr404(access(context), context.params.venueId, 'orders.view');
    const valeursGlobales = await globales();
    const { rows } = await app.pool.query('SELECT settings FROM venues WHERE id = $1', [venue.id]);
    const locaux = rows[0]?.settings || {};
    return { data: {
      ...fusionner(locaux, valeursGlobales),
      peutRegler: Boolean(access(context).can('orders.settings')),
      valeursGlobales: Object.fromEntries(Object.values(CLES_ETABLISSEMENT)
        .map((d) => [d.global, valeursGlobales[d.global] ?? d.defaut])),
    } };
  });

  // ------------------------------------------------------------------ établissement : écrire
  app.put('/api/venues/:venueId/service-settings', async (context) => {
    besoin(context, 'orders.settings');
    const venue = await venues.getVenueOr404(access(context), context.params.venueId, 'orders.settings');
    const corps = context.body || {};
    const changements = {};
    for (const [cle, valeur] of Object.entries(corps)) {
      if (!CLES_ETABLISSEMENT[cle]) throw badRequest(`Réglage inconnu : ${cle}.`, 'UNKNOWN_SETTING');
      const booleen = interpreter(valeur);
      if (booleen === null) throw badRequest(`« ${cle} » attend vrai ou faux.`, 'INVALID_SETTING');
      changements[cle] = booleen;
    }
    if (!Object.keys(changements).length) throw badRequest('Aucun réglage fourni.', 'NO_SETTING');

    const resultat = await withTransaction(app.pool, async (client) => {
      // `jsonb || jsonb` : on ne remplace pas le reste des réglages de l'établissement.
      const { rows } = await client.query(
        `UPDATE venues SET settings = COALESCE(settings, '{}'::jsonb) || $2::jsonb, updated_at = now()
          WHERE id = $1 RETURNING settings`, [venue.id, JSON.stringify(changements)]);
      await client.query(
        `INSERT INTO audit_log (venue_id, actor_id, action, entity_type, entity_id, summary, after_data)
         VALUES ($1::uuid,$2::uuid,'venue.service_settings','venue',$1::uuid,$3,$4::jsonb)`,
        [venue.id, access(context).userId,
          `Réglages du service modifiés : ${Object.entries(changements).map(([c, v]) => `${c}=${v ? 'oui' : 'non'}`).join(', ')}.`,
          JSON.stringify(changements)]);
      return rows[0].settings;
    });
    return { data: fusionner(resultat, await globales()) };
  });

  // ------------------------------------------------------------------ PDG / gestionnaire délégué
  const peutGlobal = (context) => Boolean(context.auth)
    && (context.auth.access.isPlatformAdmin || context.auth.access.can('orders.settings'));

  app.get('/api/admin/service-settings', async (context) => {
    if (!context.auth) throw unauthorized();
    if (!peutGlobal(context)) throw forbidden('Permission manquante : orders.settings.', 'MISSING_PERMISSION');
    const valeurs = await globales();
    return { data: {
      estPdg: Boolean(context.auth.access.isPlatformAdmin),
      valeurs: Object.fromEntries(CLES_PLATEFORME.map((cle) => [cle, valeurs[cle]])),
      // Un gestionnaire voit les interrupteurs du PDG, sans pouvoir les changer.
      interrupteurs: ['features.stock_visible', 'features.realtime_orders', 'features.public_ordering'],
    } };
  });

  app.put('/api/admin/service-settings', async (context) => {
    if (!context.auth) throw unauthorized();
    const estPdg = Boolean(context.auth.access.isPlatformAdmin);
    if (!estPdg && !context.auth.access.can('orders.settings')) {
      throw forbidden('Permission manquante : orders.settings.', 'MISSING_PERMISSION');
    }
    const corps = context.body || {};
    const changements = {};
    for (const [cle, valeur] of Object.entries(corps)) {
      if (!CLES_PLATEFORME.includes(cle)) throw badRequest(`Réglage inconnu : ${cle}.`, 'UNKNOWN_SETTING');
      if (cle.startsWith('features.') && !estPdg) {
        throw forbidden('Seul le PDG active ou désactive une fonctionnalité de la plateforme.',
          'ADMIN_ONLY_FEATURE');
      }
      if (cle === 'orders.flow' && !estPdg) {
        throw forbidden('Le circuit des commandes est fixé par le PDG.', 'ADMIN_ONLY_FLOW');
      }
      const booleen = interpreter(valeur);
      if (cle !== 'orders.flow' && booleen === null) {
        throw badRequest(`« ${cle} » attend vrai ou faux.`, 'INVALID_SETTING');
      }
      changements[cle] = cle === 'orders.flow' ? String(valeur) : booleen;
    }
    if (!Object.keys(changements).length) throw badRequest('Aucun réglage fourni.', 'NO_SETTING');
    const resultat = await settings.update({ changes: changements, access: context.auth.access,
      actor: { userId: context.auth.access.userId }, requestId: context.requestId });
    return { data: { valeurs: resultat?.values || await globales() } };
  });
}

module.exports = { registerServiceSettingsRoutes, CLES_ETABLISSEMENT, CLES_PLATEFORME, fusionner };
