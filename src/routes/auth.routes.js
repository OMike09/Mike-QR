'use strict';

// Routes d'authentification. Chaque route est fine : la logique vit dans le service.
// Le cookie est posé ici, et nulle part ailleurs.

const { badRequest, unauthorized, forbidden } = require('../http/http');

function registerAuthRoutes(app, { auth, sessions, audit, config }) {
  require("../modules/auth/profile").registerProfile(app);
  const loginIp = (context) => context.ip;

  app.post('/api/auth/login', async (context) => {
    const { identifier, password } = context.body || {};
    if(typeof identifier==='string' && identifier.trim() && identifier.length<=160 && typeof password==='string' && /^[0-9]{6}$/.test(password)){
      const provisoire=await require('../modules/auth/manager-reset').confirm(app.pool,{identifier,code:password,verifyOnly:true,requestId:context.requestId});
      if(provisoire){context.res.setHeader('Cache-Control','no-store');return {data:provisoire};}
    }
    let result;
    try {
      result = await auth.login({
        identifier, password, ip: loginIp(context), userAgent: context.userAgent, existingToken: context.cookies[sessions.COOKIE],
        venueId: (context.body && context.body.venueId) || null,
      });
    } catch (error) {
      // Tentative refusée : la trace est écrite SANS révéler si le compte existe.
      await audit.record({ actor: null, action: 'auth.login_failed', entityType: 'session',
        summary: `Connexion refusée pour l'identifiant saisi (${String(identifier || '').slice(0, 60)}).`,
        ip: context.ip, requestId: context.requestId }).catch(() => {});
      throw error;
    }
    sessions.setCookie(context, result.token);
    await audit.record({
      actor: { userId: result.user.id, displayName: result.user.displayName, roles: [] },
      action: 'auth.login', entityType: 'user', entityId: result.user.id,
      summary: `Connexion réussie de ${result.user.displayName}.`, ip: context.ip, requestId: context.requestId,
    });
    return { data: { user: result.user, redirectTo: result.redirectTo, mustChangePassword: result.user.mustChangePassword } };
  });

  app.post('/api/auth/logout', async (context) => {
    const token = context.cookies[sessions.COOKIE];
    const qui = context.auth?.access;
    await sessions.revoke(token, 'logout');
    if (context.auth?.session?.id) await context.app.pool.query('DELETE FROM order_push_subscriptions WHERE session_id=$1', [context.auth.session.id]).catch(() => {});
    sessions.clearCookie(context);
    if (qui) {
      await audit.record({ actor: { userId: qui.userId, displayName: qui.displayName, roles: qui.roles },
        action: 'auth.logout', entityType: 'session', summary: `Déconnexion de ${qui.displayName}.`,
        ip: context.ip, requestId: context.requestId }).catch(() => {});
    }
    return { data: { ok: true } };
  });

  app.get('/api/auth/me', async (context) => {
    // `context.auth` est posé par le middleware d'authentification (voir server.js).
    if (!context.auth) throw unauthorized();
    const { access, session } = context.auth;
    return {
      data: {
        user: { id: access.userId, displayName: access.displayName, isPlatformAdmin: access.isPlatformAdmin,
          roles: access.roles, status: access.status, mustChangePassword: Boolean(access.mustChangePassword) },
        venueId: session.venue_id,
        permissions: [...access.permissions].sort(),
        revoked: [...access.revoked].sort(),
        sessionExpiresAt: session.absolute_expires_at,
      },
    };
  });

  app.post('/api/auth/change-password', async (context) => {
    if (!context.auth) throw unauthorized();
    const { currentPassword, newPassword } = context.body || {};
    const result = await auth.changePassword(context.auth.access.userId,
      { currentPassword, newPassword, sessionCouranteId: context.auth.session?.id || null });
    await audit.record({
      actor: { userId: context.auth.access.userId, displayName: context.auth.access.displayName, roles: context.auth.access.roles },
      action: 'auth.password_changed', entityType: 'user', entityId: context.auth.access.userId,
      summary: `Mot de passe changé ; ${result.revokedSessions} session(s) révoquée(s).`,
      ip: context.ip, requestId: context.requestId,
    });
    // La session courante survit au changement (jeton remplacé) : l'utilisateur entre directement
    // dans son espace, il ne retape pas le mot de passe qu'il vient de choisir. Les AUTRES sessions
    // sont révoquées, et un cookie volé avant le changement ne vaut plus rien.
    if (result.nouveauJeton) sessions.setCookie(context, result.nouveauJeton);
    else sessions.clearCookie(context);
    return { data: { ok: true, revokedSessions: result.revokedSessions, sessionConservee: Boolean(result.nouveauJeton) } };
  });

  app.post('/api/auth/manager-reset/confirm', async context=>{
    const {identifier,code,password}=context.body||{};
    return {data:await require('../modules/auth/manager-reset').confirm(app.pool,{identifier,code,password,requestId:context.requestId})};
  });

  app.post('/api/auth/password-reset/request', async (context) => {
    const { identifier } = context.body || {};
    if (!identifier) throw badRequest('Indiquez votre identifiant ou votre e-mail.');
    const result = await auth.requestPasswordReset(identifier, context.ip);
    // Réponse strictement identique, que le compte existe ou non : pas d'énumération.
    const payload = { data: { requested: true, message: 'Si ce compte existe, un lien de réinitialisation vient d’être créé.' } };
    // En développement uniquement, le lien est renvoyé pour permettre la recette ; jamais en production.
    if (!config.production && result.token) payload.data.resetLink = `/reinitialiser/?token=${result.token}`;
    return payload;
  });

  app.post('/api/auth/password-reset/confirm', async (context) => {
    const { token, password } = context.body || {};
    if (!token || !password) throw badRequest('Jeton et nouveau mot de passe obligatoires.');
    const result = await auth.resetPasswordWithToken(token, password);
    await audit.record({
      actor: { userId: result.userId, displayName: 'Utilisateur', roles: [] },
      action: 'auth.password_reset', entityType: 'user', entityId: result.userId,
      summary: 'Mot de passe réinitialisé par lien à usage unique.', ip: context.ip, requestId: context.requestId,
    });
    return { data: { ok: true } };
  });

}

module.exports = { registerAuthRoutes };
