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

const {manager,portefeuille}=require('../modules/admin/merchant-scope');

function registerDemandesRoutes(app, { merchants, audit, auth, sessions }) {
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

  async function compterEnAttente(responsable) {
    const { rows } = await app.pool.query(
      `SELECT count(*)::int AS n FROM users u
        WHERE u.status = 'pending' AND u.deleted_at IS NULL
          AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'merchant') AND ($1::uuid IS NULL OR ${portefeuille('u','$1')})`,[responsable]);
    return Number(rows[0]?.n || 0);
  }

  /**
   * Flux SSE protégé pour le badge des nouvelles inscriptions. Le client reçoit immédiatement le
   * compteur durable, puis les changements sans recharger la page. Le flux relit les permissions
   * à intervalles courts; révoquer merchants.view ferme aussi une connexion déjà ouverte.
   */
  app.get('/api/admin/inscriptions/events', async (context) => {
    const access = besoin(context, 'merchants.view');
    if (!auth || !sessions) throw forbidden('Flux de notifications indisponible.', 'EVENTS_UNAVAILABLE');

    const { res } = context;
    let dernier = await compterEnAttente(manager(access));
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.write(`event: compteur\ndata: ${JSON.stringify({ pending: dernier })}\n\n`);
    res.flushHeaders?.();

    let accessCourant=access;
    let ferme = false;
    let occupe = false;
    let battements = 0;
    let intervalle = null;
    let rotation = null;
    const fermer = () => {
      if (ferme) return;
      ferme = true;
      clearInterval(intervalle);
      clearTimeout(rotation);
    };
    res.on('close', fermer);

    intervalle = setInterval(async () => {
      if (ferme || res.writableEnded || occupe) return;
      occupe = true;
      battements += 1;
      try {
        // Revalidation toutes les 5 s : un droit retiré ou une session révoquée coupe le flux.
        if (battements % 5 === 0) {
          const courant = await auth.authenticate(context.cookies[sessions.COOKIE]);
          if (!courant || courant.access.userId !== access.userId
              || courant.access.mustChangePassword || !courant.access.can('merchants.view')) {
            res.write('event: ferme\ndata: {"raison":"permission"}\n\n');
            res.end();
            fermer();
            return;
          }
          accessCourant=courant.access;
        }
        const nombre = await compterEnAttente(manager(accessCourant));
        if (nombre !== dernier) {
          dernier = nombre;
          res.write(`event: compteur\ndata: ${JSON.stringify({ pending: nombre })}\n\n`);
        } else if (battements % 15 === 0) {
          res.write(': battement\n\n');
        }
      } catch (erreur) {
        console.error('[inscriptions] flux interrompu :', erreur.message);
        try { res.end(); } catch (_) { /* connexion déjà fermée */ }
        fermer();
      } finally {
        occupe = false;
      }
    }, 1000);
    intervalle.unref?.();
    // Rotation périodique : les EventSource se reconnectent automatiquement et reprennent le compte.
    rotation = setTimeout(() => {
      try { res.end(); } catch (_) { /* connexion déjà fermée */ }
      fermer();
    }, 9 * 60 * 1000);
    rotation.unref?.();
    return { streamed: true };
  });

  /**
   * Liste des demandes : les marchands dont le compte n'est pas encore ouvert, plus ceux dont la
   * demande a été instruite récemment. On s'appuie sur les comptes marchands et leur statut —
   * aucune table parallèle, donc aucune divergence possible entre les deux.
   */
  app.get('/api/admin/inscriptions', async (context) => {
    const access=besoin(context,'merchants.view'),responsable=manager(access),pays=require('../modules/countries/service');
    const file=pays.modeRecette()&&access.isPlatformAdmin;
    const unassigned=file&&context.query.get('unassigned')==='1';
    const country=file&&context.query.get('country')?(await pays.paysObligatoire(app.pool,context.query.get('country'))).code:null;
    const filtreFile=(a,b)=>file?`AND (${a}::text IS NULL OR u.country_code=${a}) AND (NOT ${b}::boolean OR (u.merchant_manager_id IS NULL AND u.status='pending'))`:'';
    const statut=context.query.get('statut')||'all';
    const filtre = ['pending', 'correction', 'refused'].includes(statut) ? statut : null;
    const { rows } = await app.pool.query(
      `SELECT u.id AS user_id, u.display_name, u.username, u.email, u.phone,
              ${file?'u.country_code,':''} u.status AS compte_statut, u.status_reason AS motif, u.created_at,
              v.name AS venue_name, v.venue_type, v.city, v.status AS etablissement_statut
         FROM users u
         LEFT JOIN LATERAL (
           SELECT name, venue_type, city, status FROM venues
            WHERE owner_id = u.id AND deleted_at IS NULL ORDER BY created_at LIMIT 1) v ON true
        WHERE u.deleted_at IS NULL
          AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'merchant')
          AND ($1::text IS NULL OR u.status = $1) AND ($2::uuid IS NULL OR ${portefeuille('u','$2')})
          ${filtreFile('$3','$4')}
        ORDER BY CASE u.status WHEN 'pending' THEN 0 WHEN 'correction' THEN 1 ELSE 2 END, u.created_at ASC
        LIMIT 200`, file?[filtre,responsable,country,unassigned]:[filtre,responsable]);
    const { rows: compteurs } = await app.pool.query(
      `SELECT u.status, count(*)::int AS n FROM users u
        WHERE u.deleted_at IS NULL
          AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'merchant')
          AND ($1::uuid IS NULL OR ${portefeuille('u','$1')}) ${filtreFile('$2','$3')} GROUP BY u.status`,file?[responsable,country,unassigned]:[responsable]);
    const par = Object.fromEntries(compteurs.map((l) => [l.status, l.n]));
    return {
      data: {
        demandes: rows.map((l) => ({
          id: l.user_id, user_id: l.user_id, display_name: l.display_name, username: l.username,
          email: l.email, phone: l.phone, venue_name: l.venue_name || '—',
          venue_type: l.venue_type || '—', city: l.city || '—',
          ...(file?{countryCode:l.country_code}:{}), demande_statut: l.compte_statut, motif: l.motif || '', created_at: l.created_at,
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
      actor: { userId: access.userId, displayName: access.displayName, roles: [...access.roles],isPlatformAdmin:access.isPlatformAdmin },
      requestId: context.requestId, ip: context.ip,
    });
    await audit.record({
      actor: { userId: access.userId, displayName: access.displayName, roles: [...access.roles],isPlatformAdmin:access.isPlatformAdmin },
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
