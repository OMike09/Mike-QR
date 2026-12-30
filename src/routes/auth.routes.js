'use strict';

// Routes d'authentification. Chaque route est fine : la logique vit dans le service.
// Le cookie est posé ici, et nulle part ailleurs.

const { badRequest, unauthorized, forbidden, notFound } = require('../http/http');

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
    const {DEVICE_COOKIE,revokePushDevice}=require('../modules/notifications/order-push');
    await revokePushDevice(context.app.pool,context.cookies[DEVICE_COOKIE]);
    context.setCookie(DEVICE_COOKIE,'',{httpOnly:true,secure:true,sameSite:'Strict',path:'/',maxAge:0});
    sessions.clearCookie(context);
    if (qui) {
      await audit.record({ actor: { userId: qui.userId, displayName: qui.displayName, roles: qui.roles },
        action: 'auth.logout', entityType: 'session', summary: `Déconnexion de ${qui.displayName}.`,
        ip: context.ip, requestId: context.requestId }).catch(() => {});
    }
    return { data: { ok: true } };
  });

  const idleState = async (context, touch = false) => {
    context.res.setHeader('Cache-Control','private, no-store');
    const session = context.auth?.session;
    if (!session) throw unauthorized();
    if (!session.interaction_idle) return { data: { enabled: false } };
    const deadline = touch ? await sessions.recordInteraction(session.id) : session.interaction_deadline;
    if (!deadline) throw unauthorized();
    return { data: { enabled: true, remainingMs: Math.max(0, new Date(deadline).getTime()-Date.now()) } };
  };
  app.get('/api/auth/idle', context => idleState(context));
  app.post('/api/auth/idle', context => idleState(context, true));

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

  const requireAdminSession=context=>{context.res.setHeader('Cache-Control','private, no-store');const a=context.auth?.access;if(!a)throw unauthorized();if(!a.isPlatformAdmin||a.mustChangePassword)throw forbidden();return a;};
  const sessionRef=id=>'S-'+sessions.sha256(id).slice(0,10).toUpperCase();
  const labelAgent=ua=>{
    const os=/Android/i.test(ua)?'Android':/iPhone|iPad|iPod/i.test(ua)?'iPhone ou iPad':/Windows/i.test(ua)?'Windows':/Mac OS/i.test(ua)?'macOS':/Linux/i.test(ua)?'Linux':'Appareil inconnu';
    const browser=/Edg/i.test(ua)?'Edge':/Firefox|FxiOS/i.test(ua)?'Firefox':/Chrome|CriOS/i.test(ua)?'Chrome':/Safari/i.test(ua)?'Safari':'Navigateur inconnu';return os+' · '+browser;
  };
  app.get('/api/auth/admin-sessions',async c=>{const a=requireAdminSession(c);const {rows}=await app.pool.query(`SELECT id,user_agent,created_at,last_seen_at FROM sessions WHERE user_id=$1 AND revoked_at IS NULL AND idle_expires_at>now() AND absolute_expires_at>now() ORDER BY last_seen_at DESC,id`,[a.userId]);
    return {data:rows.map(r=>({reference:sessionRef(r.id),device:labelAgent(r.user_agent||''),createdAt:r.created_at,lastSeenAt:r.last_seen_at,current:r.id===c.auth.session.id}))};
  });
  app.post('/api/auth/admin-sessions/revoke',async c=>{const a=requireAdminSession(c),ref=c.body?.reference;if(typeof ref!=='string'||!/^S-[A-F0-9]{10}$/.test(ref))throw notFound('Session introuvable.');
    const {rows}=await app.pool.query(`SELECT id FROM sessions WHERE user_id=$1 AND revoked_at IS NULL AND idle_expires_at>now() AND absolute_expires_at>now()`,[a.userId]);const target=rows.find(r=>sessionRef(r.id)===ref);
    if(!target)throw notFound('Session introuvable.');if(target.id===c.auth.session.id)throw badRequest('Pour fermer cet appareil, utilisez « Se déconnecter ».');
    const result=await app.pool.query(`UPDATE sessions SET revoked_at=now(),revoked_reason='admin_self_service' WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL RETURNING id`,[target.id,a.userId]);
    if(!result.rowCount)throw notFound('Session introuvable.');await app.pool.query('DELETE FROM order_push_subscriptions WHERE session_id=$1',[target.id]);
    await audit.record({actor:a,action:'auth.session_revoked',entityType:'session',entityId:target.id,summary:'Session fermée par le titulaire : '+ref,ip:c.ip,requestId:c.requestId});return {data:{ok:true}};
  });
  app.post('/api/auth/admin-sessions/recovery-code',async c=>{const a=requireAdminSession(c);const data=await auth.createSessionRecovery(a.userId,c.body?.password,c.auth.session.id,{ip:c.ip,userAgent:c.userAgent});
    await audit.record({actor:a,action:'auth.recovery_code_created',entityType:'user',entityId:a.userId,summary:'Code de secours de session renouvelé.',ip:c.ip,requestId:c.requestId});return {data};
  });
  app.post('/api/auth/admin-sessions/recover',async c=>{c.res.setHeader('Cache-Control','private, no-store');const d=c.body||{},result=await auth.recoverAdminSessions(d.identifier,d.password,d.code,{ip:c.ip,userAgent:c.userAgent});
    await audit.record({actor:{userId:result.userId,displayName:'Administrateur'},action:'auth.sessions_recovered',entityType:'user',entityId:result.userId,summary:'Sessions fermées après vérification du code de secours.',ip:c.ip,requestId:c.requestId});return {data:{ok:true}};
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
