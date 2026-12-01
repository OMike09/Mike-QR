'use strict';

// ============================================================================================
// RUBRIQUE « DEMANDES D'INSCRIPTION » (§6).
//
// L'inscription publique existait déjà (/api/public/registration) : ce fichier n'en recrée pas
// une seconde. Il ajoute exactement ce qui manquait — l'INSTRUCTION des demandes :
//
//   GET  /api/admin/inscriptions                     liste + compteurs
//   POST /api/admin/merchants/:id/validation         valider
//   POST /api/admin/merchants/:id/refus              refuser (motif obligatoire)
//   POST /api/admin/merchants/:id/correction         demander une correction (motif obligatoire)
//
// La validation et le refus passent par le service marchand existant : une seule implémentation
// de « ouvrir un compte », donc un seul comportement à maintenir.
// ============================================================================================

const { unauthorized, forbidden, badRequest, notFound } = require('../http/http');

function registerDemandesRoutes(app, { merchants, audit }) {
  const besoin = (context, permission) => {
    if (!context.auth) throw unauthorized();
    if (context.auth.access.mustChangePassword) {
      throw forbidden('Votre mot de passe doit être changé avant de continuer.', 'PASSWORD_CHANGE_REQUIRED');
    }
    if (!context.auth.access.can(permission)) {
      throw forbidden(`Permission manquante : ${permission}.`, 'MISSING_PERMISSION');
    }
    return context.auth.access;
  };

  /**
   * Liste des demandes : les marchands dont le compte n'est pas encore ouvert, plus ceux dont la
   * demande a été instruite récemment. On s'appuie sur les comptes marchands et leur statut —
   * aucune table parallèle, donc aucune divergence possible entre les deux.
   */
  app.get('/api/admin/inscriptions', async (context) => {
    besoin(context, 'merchants.view');
    const { statut = 'all' } = context.query || {};
    const filtre = ['pending', 'correction', 'refused'].includes(statut) ? statut : null;
    const { rows } = await app.pool.query(
      `SELECT u.id AS user_id, u.display_name, u.username, u.email, u.phone,
              u.status AS compte_statut, u.status_reason AS motif, u.created_at,
              v.name AS venue_name, v.venue_type, v.city, v.status AS etablissement_statut
         FROM users u
         LEFT JOIN LATERAL (
           SELECT name, venue_type, city, status FROM venues
            WHERE owner_id = u.id AND deleted_at IS NULL ORDER BY created_at LIMIT 1) v ON true
        WHERE u.deleted_at IS NULL
          AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'merchant')
          AND ($1::text IS NULL OR u.status = $1)
        ORDER BY CASE u.status WHEN 'pending' THEN 0 WHEN 'correction' THEN 1 ELSE 2 END, u.created_at ASC
        LIMIT 200`, [filtre]);
    const { rows: compteurs } = await app.pool.query(
      `SELECT u.status, count(*)::int AS n FROM users u
        WHERE u.deleted_at IS NULL
          AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'merchant')
        GROUP BY u.status`);
    const par = Object.fromEntries(compteurs.map((l) => [l.status, l.n]));
    return {
      data: {
        demandes: rows.map((l) => ({
          id: l.user_id, user_id: l.user_id, display_name: l.display_name, username: l.username,
          email: l.email, phone: l.phone, venue_name: l.venue_name || '—',
          venue_type: l.venue_type || '—', city: l.city || '—',
          demande_statut: l.compte_statut, motif: l.motif || '', created_at: l.created_at,
        })),
        compteurs: {
          pending: par.pending || 0, correction: par.correction || 0,
          validated: (par.active || 0) + (par.activated || 0), refused: par.refused || 0,
          total: compteurs.reduce((s, l) => s + l.n, 0),
        },
      },
    };
  });

  const instruire = (cible, permission, action) => async (context) => {
    const access = besoin(context, permission);
    const { motif = '' } = context.body || {};
    const resultat = await merchants.changeStatus({
      merchantId: context.params.id, status: cible, reason: motif,
      actor: { userId: access.userId, displayName: access.displayName, roles: [...access.roles] },
      requestId: context.requestId, ip: context.ip,
    });
    await audit.record({
      actor: { userId: access.userId, displayName: access.displayName, roles: [...access.roles] },
      action: `merchant.application_${action}`, entityType: 'user', entityId: context.params.id,
      summary: `Demande d'inscription ${action === 'validated' ? 'validée' : action === 'refused' ? 'refusée' : 'mise en correction'}${motif ? ` : ${motif}` : ''}.`,
      ip: context.ip, requestId: context.requestId,
    }).catch(() => {});
    return { data: { ...resultat, action } };
  };

  app.post('/api/admin/merchants/:id/validation', instruire('active', 'merchants.validate', 'validated'));
  app.post('/api/admin/merchants/:id/refus', instruire('refused', 'merchants.refuse', 'refused'));
  app.post('/api/admin/merchants/:id/correction', instruire('correction', 'merchants.validate', 'correction'));
}

module.exports = { registerDemandesRoutes };
