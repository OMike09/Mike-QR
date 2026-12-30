'use strict';

// Routes d'administration de la plateforme.
// Séparation stricte des espaces :
//   /api/admin/*        → PDG et gestionnaires de plateforme, chaque route exigeant SA permission ;
//   /api/manager/*      → espace gestionnaire : uniquement son propre compte, jamais les réglages PDG.
// Aucune route ne teste un rôle « en dur » : tout passe par les permissions de la phase 1.

const { badRequest, forbidden, notFound, unauthorized, conflict } = require('../http/http');

const {manager,lieux,verifierLieu,portefeuille}=require('../modules/admin/merchant-scope');
const {withTransaction}=require('../db/pool');
const { EN_ATTENTE, VALIDEE_PAYEE, MONTANT } = require('../modules/admin/stats');

function registerAdminRoutes(app, { merchants, managers, settings, activity, stats, qrDirectory, audit, config,
  publicQr = null, stock = null, apparence = null }) {
  // Changement de mot de passe imposé : tant qu'il n'a pas eu lieu, seul l'accès à son propre
  // compte (et la déconnexion) reste possible. Le contrôle est ici, côté serveur : l'interface
  // ne peut pas le contourner.
  const changerMotDePasseDAbord = (context) => {
    if (context.auth && context.auth.access.mustChangePassword) {
      throw forbidden('Votre mot de passe doit être changé avant de continuer.', 'PASSWORD_CHANGE_REQUIRED');
    }
  };
  const actor = (context) => ({ userId: context.auth.access.userId, displayName: context.auth.access.displayName, roles: context.auth.access.roles,isPlatformAdmin:context.auth.access.isPlatformAdmin });
  const need = (context, permission) => {
    if (!context.auth) throw unauthorized();
    if (!context.auth.access.can(permission)) throw forbidden(`Permission manquante : ${permission}.`, 'MISSING_PERMISSION');
    return context.auth.access;
  };
  const adminOnly = (context, message = 'Action réservée à l’administrateur général.') => {
    if (!context.auth) throw unauthorized();
    if (!context.auth.access.isPlatformAdmin) throw forbidden(message, 'ADMIN_ONLY');
  };

  const paysAdmin=require('../modules/countries/admin');
  const modePays=require('../modules/countries/service').modeRecette;
  const gardePays=c=>{changerMotDePasseDAbord(c);adminOnly(c);if(!modePays())throw notFound();c.res.setHeader('Cache-Control','no-store');};
  app.get('/api/admin/countries',async c=>{gardePays(c);return {data:await paysAdmin.liste(app.pool)};});
  app.get('/api/admin/countries/managers',async c=>{gardePays(c);return {data:await paysAdmin.gestionnaires(app.pool)};});
  app.put('/api/admin/countries/:countryCode/routing',async c=>{gardePays(c);return {data:await paysAdmin.reglerRoutage(app.pool,{countryCode:c.params.countryCode,managerId:c.body?.managerId,actor:actor(c)})};});
  app.put('/api/admin/managers/:managerId/country',async c=>{gardePays(c);return {data:await paysAdmin.affecterPays(app.pool,{managerId:c.params.managerId,countryCode:c.body?.countryCode,actor:actor(c)})};});

  const regularisation=require('../modules/countries/reconciliation');
  const gardeRegularisation=c=>{changerMotDePasseDAbord(c);adminOnly(c);if(modePays())throw notFound();c.res.setHeader('Cache-Control','no-store');};
  app.get('/api/admin/country-reconciliation',async c=>{gardeRegularisation(c);return {data:await regularisation.inventory(app.pool)};});
  app.put('/api/admin/country-reconciliation/:type/:id',async c=>{gardeRegularisation(c);return {data:await regularisation.qualify(app.pool,{type:c.params.type,id:c.params.id,data:c.body,actor:actor(c)})};});

  // ------------------------------------------------------------------ tableau de bord
  app.get('/api/admin/dashboard', async (context) => {
    changerMotDePasseDAbord(context);
    const access=need(context,'stats.view_platform'),responsable=manager(access);
    const multi=modePays();let range=multi?{multi}:null;const from=context.query.get('from'),to=context.query.get('to');
    if(multi&&(from!==null||to!==null)){
      const jour=x=>{if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x))return NaN;const t=Date.parse(x+'T00:00:00Z');return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===x?t:NaN;};
      const a=jour(from),b=jour(to);if(!Number.isFinite(a)||!Number.isFinite(b)||b<a||b-a>=90*86400000)throw badRequest('Indiquez une période valide de 90 jours maximum.','DASHBOARD_INVALID_PERIOD');range={multi,from,to};
    }
    const [tableau,serie]=await Promise.all([stats.dashboard(responsable),stats.dailySeries(Number(context.query.get('days')||7),responsable,range)]);
    if(!multi)return {data:{...tableau,series:serie}};
    const droits={orders:access.isPlatformAdmin||access.can('orders.view'),payments:access.isPlatformAdmin||access.can('payments.view'),audit:access.isPlatformAdmin||access.can('audit.view')};
    if(!droits.orders){tableau.orders=null;for(const j of serie)j.commandes=0;}
    else if(!droits.payments){delete tableau.orders.revenue;delete tableau.orders.paid;}
    if(!droits.audit)tableau.recentActivity=[];
    const periodMetrics=await stats.indicateursPeriode(responsable,serie,droits);
    return {data:{...tableau,series:serie,periodControls:true,periodMetrics}};
  });

  // ------------------------------------------------------------------ détail d'un indicateur
  // Chaque indicateur du tableau de bord mène à sa liste réelle (aucune liste inventée).
  app.get('/api/admin/dashboard/:metric', async (context) => {
    changerMotDePasseDAbord(context);
    const access = need(context, 'stats.view_platform');
    const { metric } = context.params;
    if(modePays()&&!access.isPlatformAdmin){
      if(metric.startsWith('orders')&&!access.can('orders.view'))throw forbidden();
      if(metric==='orders-paid'&&!access.can('payments.view'))throw forbidden();
    }
    const limite = Math.max(1, Math.min(200, Math.trunc(Number(context.query.get('limit')) || 50)));
    const commandes = (filtre = 'TRUE') => `SELECT o.id, o.reference, o.status, ${!modePays()||access.isPlatformAdmin||access.can('payments.view')?'o.payment_status,':''}
      ${!modePays()||access.isPlatformAdmin||access.can('payments.view')?`(${VALIDEE_PAYEE}) AS validated_paid, o.total_xof, ${MONTANT} AS dashboard_amount_xof,`:''} o.created_at, v.name AS venue_name
      FROM orders o JOIN venues v ON v.id=o.venue_id LEFT JOIN cash_receipts r ON r.order_id=o.id AND r.venue_id=o.venue_id
      WHERE ${filtre} AND ${lieux('o.venue_id','$2')} ORDER BY o.created_at DESC, o.id DESC LIMIT $1`;
    const requetes = {
      'merchants': `SELECT u.id, u.display_name, u.email, u.username, u.phone, u.status, u.created_at, u.last_login_at
                      FROM users u WHERE EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'merchant') AND ($2::uuid IS NULL OR ${portefeuille('u','$2')})
                     ORDER BY u.created_at DESC LIMIT $1`,
      'merchants-pending': `SELECT u.id, u.display_name, u.email, u.phone, u.created_at FROM users u
                      WHERE u.status = 'pending' AND u.deleted_at IS NULL
                        AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'merchant') AND ($2::uuid IS NULL OR ${portefeuille('u','$2')})
                     ORDER BY u.created_at LIMIT $1`,
      'merchants-active': `SELECT u.id, u.display_name, u.email, u.phone, u.last_login_at FROM users u
                      WHERE u.status IN ('active','activated') AND u.deleted_at IS NULL
                        AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'merchant') AND ($2::uuid IS NULL OR ${portefeuille('u','$2')})
                     ORDER BY u.display_name LIMIT $1`,
      'merchants-suspended': `SELECT u.id, u.display_name, u.email, u.status_reason, u.updated_at FROM users u
                      WHERE u.status = 'suspended' AND u.deleted_at IS NULL
                        AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'merchant') AND ($2::uuid IS NULL OR ${portefeuille('u','$2')})
                     ORDER BY u.updated_at DESC LIMIT $1`,
      'managers': `SELECT u.id, u.display_name, u.username, u.status, u.last_login_at FROM users u
                      WHERE u.deleted_at IS NULL
                        AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'platform_manager') AND ($2::uuid IS NULL OR u.id=$2)
                     ORDER BY u.display_name LIMIT $1`,
      'qr': `SELECT q.id, q.public_code, q.label, q.is_active, q.scan_count, v.name AS venue_name
               FROM qr_codes q JOIN venues v ON v.id = q.venue_id
              WHERE q.deleted_at IS NULL AND ${lieux('q.venue_id','$2')} ORDER BY q.created_at DESC LIMIT $1`,
      'orders': commandes(),
      'orders-open': commandes(EN_ATTENTE),
      'orders-confirmed': commandes("o.status IN ('confirmed','preparing','ready')"),
      'orders-paid': commandes(VALIDEE_PAYEE),
    };
    const sql = requetes[metric];
    if (!sql) throw notFound('Indicateur inconnu.');
    if (metric.startsWith('qr') && !access.can('qr.view_all')) throw forbidden('Permission manquante : qr.view_all.', 'MISSING_PERMISSION');
    if (metric.startsWith('orders') && !access.can('stats.view_platform')) throw forbidden('Permission manquante.', 'MISSING_PERMISSION');
    const { rows } = await app.pool.query(sql, [limite,manager(access)]);
    return { data: rows, metric };
  });

  // ------------------------------------------------------------------ marchands
  app.get('/api/admin/merchants', async (context) => {
    changerMotDePasseDAbord(context);
    const access=need(context, 'merchants.view');
    const date=cle=>{const v=context.query.get(cle);if(!v)return null;const t=new Date(v);if(!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(+t)||t.toISOString().slice(0,10)!==v)throw badRequest('Date invalide.');return v;};
    const from=date('from'),to=date('to');if(from&&to&&from>to)throw badRequest('Période invalide.');
    return { data: await merchants.list({from,to,merchantId:context.query.get('merchantId')||null,
      responsable:manager(access)||(access.isPlatformAdmin?context.query.get('managerId')||null:null),
      search: context.query.get('search') || '', status: context.query.get('status') || 'all',
      city: context.query.get('city') || '', venueId: context.query.get('venueId') || '',
      limit: context.query.get('limit') || 50, offset: context.query.get('offset') || 0,
    }) };
  });

  /**
   * Création d'un marchand par l'administration (PDG ou gestionnaire autorisé).
   * Si un établissement est renseigné, le compte et le lieu sont ouverts immédiatement.
   */
  const platformAgents=require('../modules/admin/platform-agents');
  platformAgents.register(app,{pool:app.pool});
  app.post('/api/admin/merchants', async (context) => {
    changerMotDePasseDAbord(context);
    const agent=context.auth?.access?.roles?.includes('platform_agent');
    const access=agent?context.auth.access:need(context,'merchants.validate');
    if(agent)await platformAgents.grant(app.pool,access,'create_merchant');
    if(!agent&&!access.isPlatformAdmin&&!access.roles.includes('platform_manager'))throw forbidden('Création réservée au PDG ou à un gestionnaire autorisé.', 'MISSING_PERMISSION');
    const corps = context.body || {};
    const { validatePassword, hashPassword } = require('../modules/security/passwords');
    const nom = String(corps.displayName || '').trim();
    if (nom.length < 3) throw badRequest('Indiquez le nom du responsable (3 caractères minimum).', 'NAME_REQUIRED');
    const username = String(corps.username || '').trim().toLowerCase().replace(/\s+/g, '.');
    const email = String(corps.email || '').trim().toLowerCase();
    if (!username && !email) throw badRequest('Un identifiant ou un e-mail est obligatoire.', 'IDENTIFIER_REQUIRED');
    if (email && !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email)) throw badRequest('Adresse e-mail invalide.', 'EMAIL_INVALID');
    const mdp = String(corps.password || '');
    const controle = validatePassword(mdp);
    if (!controle.ok) throw badRequest(controle.message, 'WEAK_PASSWORD');
    try {
      const resultat = await merchants.create({
        displayName: nom, email, username, countryCode:corps.countryCode, phone: String(corps.phone || '').slice(0, 30),
        passwordHash: await hashPassword(mdp), city: String(corps.city || 'Abidjan').slice(0, 60),
        venueName: String(corps.venueName || '').trim().slice(0, 120), venueType: corps.venueType,
        actor: { userId: access.userId, displayName: access.displayName, roles: [...access.roles],isPlatformAdmin:access.isPlatformAdmin },
        branding: access.isPlatformAdmin||manager(access)?{publicContacts:corps.publicContacts,logo:corps.logo,cover:corps.cover}:{},
        requestId: context.requestId,
      });
      return { data: resultat, status: 201 };
    } catch (erreur) {
      if (erreur.code === '23505') throw conflict('Cet identifiant ou cet e-mail est déjà utilisé.', 'IDENTIFIER_TAKEN');
      throw erreur;
    }
  });

  app.post('/api/admin/merchants/:merchantId/reset-access',async c=>{
    if(!modePays())throw notFound();changerMotDePasseDAbord(c);
    const access=need(c,'merchants.reset_access'),id=c.params.merchantId;
    if(c.body?.confirm!==true)throw badRequest('Confirmez la réinitialisation.','RESET_CONFIRMATION_REQUIRED');
    if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id))throw notFound();
    c.res.setHeader('Cache-Control','no-store');
    return {data:await require('../modules/auth/manager-reset').issue(app.pool,{id,actor:access,requestId:c.requestId,merchant:true})};
  });

  async function appareils(c,action){
    changerMotDePasseDAbord(c);
    const access=need(c,c.auth?.access.isPlatformAdmin?'platform.manage_users':'merchants.manage_devices'),scope=manager(access),id=c.params.accountId;
    const uuid=x=>/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x);
    if(!access.isPlatformAdmin&&!scope)throw forbidden();if(!uuid(id))throw notFound();c.res.setHeader('Cache-Control','no-store');
    return withTransaction(app.pool,async db=>{
      const {rows:[u]}=await db.query(`SELECT u.concurrent_session_limit AS limit FROM users u WHERE u.id=$1 AND u.deleted_at IS NULL AND ($2::uuid IS NULL OR (NOT u.is_platform_admin AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role_code='merchant') AND NOT EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role_code='platform_manager') AND ${portefeuille('u','$2')})) FOR UPDATE`,[id,scope]);if(!u)throw notFound();
      if(action==='limit') {const limit=c.body?.limit;if(!Number.isInteger(limit)||limit<1||limit>100)throw badRequest('Indiquez un nombre entier de 1 à 100.');await db.query('UPDATE users SET concurrent_session_limit=$2 WHERE id=$1',[id,limit]);u.limit=limit;}
      if(action==='revoke') {const sid=c.params.sessionId;if(!uuid(sid))throw notFound();const r=await db.query("UPDATE sessions SET revoked_at=now(),revoked_reason='admin_device_revoked' WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL",[sid,id]);if(!r.rowCount)throw notFound();}
      if(action!=='list') await db.query(`INSERT INTO audit_log(actor_id,action,entity_type,entity_id,summary,request_id) VALUES($1,$2,'user',$3,$4,$5)`,[access.userId,'auth.device_'+action,id,action==='limit'?'Nombre de sessions autorisées : '+u.limit:'Révocation de la session '+c.params.sessionId,c.requestId]);
      const {rows}=await db.query('SELECT id,created_at,last_seen_at,absolute_expires_at FROM sessions WHERE user_id=$1 AND revoked_at IS NULL AND idle_expires_at>now() AND absolute_expires_at>now() ORDER BY created_at DESC',[id]);return {data:{...u,sessions:rows}};
    });
  }
  app.get('/api/admin/accounts/:accountId/sessions',c=>appareils(c,'list'));
  app.put('/api/admin/accounts/:accountId/sessions',c=>appareils(c,'limit'));
  app.delete('/api/admin/accounts/:accountId/sessions/:sessionId',c=>appareils(c,'revoke'));

  app.get('/api/admin/merchants/:merchantId', async (context) => {
    changerMotDePasseDAbord(context);
    const access=need(context, 'merchants.view');
    return { data: await merchants.detail(context.params.merchantId,manager(access)) };
  });

  const profilePath='/api/admin/merchants/:merchantId/venues/:venueId/branding';
  async function venueBranding(c,write){
    changerMotDePasseDAbord(c); const a=need(c,write?'merchants.validate':'merchants.view'); const m=manager(a);
    if(!a.isPlatformAdmin&&!m)throw forbidden();
    if(![c.params.merchantId,c.params.venueId].every(x=>/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(x)))throw notFound();
    c.res.setHeader('Cache-Control','no-store');
    return {data:await withTransaction(app.pool,async db=>{
      const {rows:[v]}=await db.query(`SELECT v.id,v.owner_id,v.public_contacts,v.logo_url,v.cover_url,v.venue_type FROM venues v JOIN users u ON u.id=v.owner_id WHERE v.id=$1 AND v.owner_id=$2 AND v.deleted_at IS NULL AND u.deleted_at IS NULL AND ($3::uuid IS NULL OR ${portefeuille('u','$3')}) FOR UPDATE OF v,u`,[c.params.venueId,c.params.merchantId,m]);
      if(!v)throw notFound('Établissement introuvable.');if(!write)return v;
      if(v.venue_type==='hotel'&&(c.body?.cover||c.body?.supprimerCouverture))throw badRequest('La couverture hôtelière se modifie dans Mon Hôtel.');
      const r=await require('../modules/venues/public-contacts').save(db,v.id,v.owner_id,c.body||{});
      await db.query(`INSERT INTO audit_log(actor_id,venue_id,action,entity_type,entity_id,summary) VALUES($1,$2::uuid,'venue.branding_updated','venue',$2::text,'Coordonnées publiques ou visuels actualisés.')`,[a.userId,v.id]);return r;
    })};
  }
  app.get(profilePath,c=>venueBranding(c,false));app.patch(profilePath,c=>venueBranding(c,true));

  app.put('/api/admin/merchants/:merchantId/responsable', async context=>{
    changerMotDePasseDAbord(context);adminOnly(context);
    const cible=context.params.merchantId, responsable=context.body?.managerId;
    if(responsable!==null&&(typeof responsable!=='string'||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(responsable)))throw badRequest('Gestionnaire invalide.');
    return {data:await withTransaction(app.pool,async db=>{
      const multi=modePays();
      const g=responsable?(await db.query(`SELECT g.id${multi?',g.country_code':''} FROM users g WHERE g.id=$1 AND NOT g.is_platform_admin AND g.deleted_at IS NULL AND g.status='active' AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=g.id AND r.role_code='platform_manager') FOR SHARE`,[responsable])).rows[0]:null;
      if(responsable&&!g)throw notFound('Gestionnaire actif introuvable.');
      const {rows:[avant]}=await db.query(`SELECT merchant_manager_id${multi?',country_code':''} FROM users u WHERE id=$1 AND deleted_at IS NULL AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role_code='merchant') FOR UPDATE`,[cible]);
      if(!avant)throw notFound('Marchand introuvable.');
      if(multi&&g&&(!avant.country_code||avant.country_code!==g.country_code))throw conflict('Le Gestionnaire et le Marchand doivent être du même pays.','COUNTRY_ASSIGNMENT_MISMATCH');
      if(avant.merchant_manager_id!==responsable){
       await db.query('UPDATE users SET merchant_manager_id=$2 WHERE id=$1',[cible,responsable]);
       await db.query(`INSERT INTO audit_log(actor_id,actor_label,action,entity_type,entity_id,summary,before_data,after_data,request_id) VALUES($1,$2,'merchant.manager_assigned','user',$3,'Responsable du marchand modifié.',$4,$5,$6)`,[actor(context).userId,actor(context).displayName,cible,JSON.stringify(avant),JSON.stringify({merchant_manager_id:responsable}),context.requestId]);
      }
      return {id:cible,managerId:responsable};
    })};
  });

  app.get('/api/admin/merchants/:merchantId/photos', async context=>{
    changerMotDePasseDAbord(context);const access=need(context,'merchants.view');
    const {rows}=await app.pool.query(`SELECT v.id AS venue_id,p.slot,p.width,p.height FROM registration_venue_photos p JOIN venues v ON v.id=p.venue_id JOIN users u ON u.id=v.owner_id WHERE u.id=$1 AND u.deleted_at IS NULL AND v.deleted_at IS NULL AND ($2::uuid IS NULL OR ${portefeuille('u','$2')}) ORDER BY p.slot`,[context.params.merchantId,manager(access)]);
    return {data:rows};
  });
  app.get('/api/admin/merchants/:merchantId/photos/:venueId/:slot', async context=>{
    changerMotDePasseDAbord(context);const access=need(context,'merchants.view');
    const {rows:[p]}=await app.pool.query(`SELECT p.webp FROM registration_venue_photos p JOIN venues v ON v.id=p.venue_id JOIN users u ON u.id=v.owner_id WHERE u.id=$1 AND v.id=$2 AND p.slot=$3 AND u.deleted_at IS NULL AND v.deleted_at IS NULL AND ($4::uuid IS NULL OR ${portefeuille('u','$4')})`,[context.params.merchantId,context.params.venueId,context.params.slot,manager(access)]);
    if(!p)throw notFound('Photo introuvable.');return {raw:p.webp,contentType:'image/webp'};
  });

  app.post('/api/admin/merchants/:merchantId/status', async (context) => {
    changerMotDePasseDAbord(context);
    const access = need(context, 'merchants.view');
    const cible = context.body?.status;
    // `correction` : demander une précision au marchand. C'est un geste de validation (on ne
    // refuse pas), donc la même permission que la validation.
    const permission = { active: 'merchants.validate', refused: 'merchants.refuse', suspended: 'merchants.suspend',
      pending: 'merchants.validate', correction: 'merchants.validate' }[cible];
    if (!permission) throw badRequest('Statut invalide.');
    if (!access.can(permission)) throw forbidden(`Permission manquante : ${permission}.`, 'MISSING_PERMISSION');
    const resultat = await merchants.changeStatus({
      merchantId: context.params.merchantId, status: cible, reason: context.body?.reason || '',
      actor: actor(context), requestId: context.requestId, ip: context.ip });
    return { data: resultat };
  });

  app.delete('/api/admin/merchants/:merchantId', async (context) => {
    changerMotDePasseDAbord(context);
    need(context, 'merchants.archive');
    const resultat = await merchants.archive({
      merchantId: context.params.merchantId, reason: context.body?.reason || '',
      actor: actor(context), requestId: context.requestId });
    return { data: resultat };
  });

  // ------------------------------------------------------------------ gestionnaires
  app.get('/api/admin/managers', async (context) => {
    changerMotDePasseDAbord(context);
    const access = need(context, 'managers.view');
    return { data: await managers.list({
      search: context.query.get('search') || '', status: context.query.get('status') || 'all',
      callerId: access.userId, includeAll: access.can('managers.view') }) };
  });

  app.get('/api/admin/managers/permissions', async (context) => {
    changerMotDePasseDAbord(context);
    need(context, 'managers.view');
    return { data: await managers.delegablePermissions() };
  });

  app.get('/api/admin/managers/:managerId', async (context) => {
    changerMotDePasseDAbord(context);
    need(context, 'managers.view');
    return { data: await managers.detail(context.params.managerId) };
  });

  app.post('/api/admin/managers', async (context) => {
    changerMotDePasseDAbord(context);
    const access = need(context, 'managers.create');
    const countryRequired=modePays();if(countryRequired)adminOnly(context);
    // Créer un gestionnaire avec des droits que l'on n'a pas soi-même serait une élévation
    // de privilèges : chaque permission demandée doit être détenue par le créateur.
    for (const permission of context.body?.permissions || []) {
      if (!access.can(permission)) throw forbidden(`Vous ne pouvez pas déléguer ${permission} : vous ne la détenez pas.`, 'PRIVILEGE_ESCALATION');
    }
    return { data: await managers.create({ ...(context.body || {}), countryRequired, actor: {...actor(context),can:p=>access.can(p)}, requestId: context.requestId }), status: 201 };
  });

  app.patch('/api/admin/managers/:managerId', async (context) => {
    changerMotDePasseDAbord(context);
    const fields=context.body||{};
    if(Object.hasOwn(fields,'newPassword')||Object.hasOwn(fields,'confirmPassword'))adminOnly(context);
    else need(context,'managers.edit');
    return {data:await managers.update({managerId:context.params.managerId,fields,actor:actor(context),requestId:context.requestId})};
  });

  app.post('/api/admin/managers/:managerId/status', async (context) => {
    changerMotDePasseDAbord(context);
    need(context, 'managers.suspend');
    return { data: await managers.changeStatus({ managerId: context.params.managerId, status: context.body?.status,
      reason: context.body?.reason || '', actor: actor(context), requestId: context.requestId }) };
  });

  app.post('/api/admin/managers/:managerId/reset-access', async (context) => {
    changerMotDePasseDAbord(context);
    adminOnly(context, 'La réinitialisation d’accès est réservée à l’administrateur général.');
    context.res?.setHeader?.('Cache-Control','no-store');
    return {data:await require('../modules/auth/manager-reset').issue(app.pool,{id:context.params.managerId,
      actor:{...actor(context),isPlatformAdmin:true},requestId:context.requestId})};
  });

  app.get('/api/admin/manager-profiles',async c=>{
    gardePays(c);return {data:(await app.pool.query('SELECT code,label,permissions FROM manager_permission_profiles ORDER BY label,code')).rows};
  });
  app.put('/api/admin/manager-profiles/:code',async c=>{
    gardePays(c);const {code}=c.params,{label,permissions}=c.body||{},a=actor(c);
    if(!/^[a-z][a-z0-9_]{2,39}$/.test(code)||typeof label!=='string'||label.trim().length<3||label.trim().length>80||!Array.isArray(permissions)||permissions.length>100)throw badRequest('Profil de permissions invalide.');
    const droits=[...new Set(permissions)].sort();if(droits.some(p=>!managers.permissionsDisponibles().includes(p)))throw badRequest('Le profil contient une permission non délégable.','PERMISSION_NOT_DELEGABLE');
    return withTransaction(app.pool,async db=>{
      await db.query(`SELECT pg_advisory_xact_lock(hashtext($1))`,['manager-profile:'+code]);
      const {rows:[avant]}=await db.query('SELECT code,label,permissions FROM manager_permission_profiles WHERE code=$1',[code]);
      const {rows:[apres]}=await db.query(`INSERT INTO manager_permission_profiles(code,label,permissions,updated_by) VALUES($1,$2,$3,$4) ON CONFLICT(code) DO UPDATE SET label=EXCLUDED.label,permissions=EXCLUDED.permissions,updated_by=EXCLUDED.updated_by,updated_at=now() RETURNING code,label,permissions`,[code,label.trim(),droits,a.userId]);
      await db.query(`INSERT INTO audit_log(actor_id,actor_label,action,entity_type,entity_id,summary,before_data,after_data) VALUES($1,$2,'manager.profile_saved','permission_profile',$3,'Modification du modèle de permissions',$4,$5)`,[a.userId,a.displayName||'',code,JSON.stringify(avant||null),JSON.stringify(apres)]);
      return {data:apres};
    });
  });

  app.put('/api/admin/managers/:managerId/permissions', async (context) => {
    changerMotDePasseDAbord(context);
    const access = need(context, 'managers.permissions');
    adminOnly(context);
    for (const permission of context.body?.permissions || []) {
      if (!access.can(permission)) throw forbidden(`Vous ne pouvez pas accorder ${permission} : vous ne la détenez pas.`, 'PRIVILEGE_ESCALATION');
    }
    return { data: await managers.setPermissions({ managerId: context.params.managerId, permissions: context.body?.permissions || [],
      actor: actor(context), requestId: context.requestId }) };
  });

  // ------------------------------------------------------------------ QR et scans
  app.get('/api/admin/qr', async (context) => {
    changerMotDePasseDAbord(context);
    const responsable=manager(need(context,'qr.view_all'));
    return { data: await qrDirectory.list({responsable,
      venueId: context.query.get('venueId') || null, status: context.query.get('status') || 'all',
      search: context.query.get('search') || '', limit: context.query.get('limit') || 100, offset: context.query.get('offset') || 0 }) };
  });

  // -------- PHASE 6.5 : QR PUBLICS D'ÉTABLISSEMENT — consultation et contrôle seulement.
  // La GÉNÉRATION appartient au marchand (routes /api/venues/:id/qr-public). L'administration ne
  // peut pas créer d'affiche à sa place : elle peut constater, suspendre et révoquer.
  if (publicQr) {
    app.get('/api/admin/qr-publics', async (context) => {
      changerMotDePasseDAbord(context);
      const access=need(context, 'accounts.view');
      return { data: await publicQr.listerPourAdministration({responsable:manager(access),
        recherche: context.query.get('recherche') || context.query.get('search') || '',
        statut: context.query.get('statut') || context.query.get('status') || 'all',
        limite: context.query.get('limite') || context.query.get('limit') || 100 }) };
    });

    app.post('/api/admin/qr-publics/:qrId/revoquer', async (context) => {
      changerMotDePasseDAbord(context);
      const access=need(context, 'qr.public_revoke');
      const { rows } = await app.pool.query('SELECT venue_id FROM qr_codes WHERE id = $1 AND kind = \'venue\'', [context.params.qrId]);
      if (!rows.length) throw notFound('QR public introuvable.', 'PUBLIC_QR_NOT_FOUND');
      await verifierLieu(app.pool,rows[0].venue_id,access);
      return { data: await publicQr.revoquer({ venueId: rows[0].venue_id, qrId: context.params.qrId,
        motif: context.body?.motif || '', by: 'admin', actor: actor(context), requestId: context.requestId }) };
    });
  }

  // -------- PHASE 6.5 : STOCKS, vue d'ensemble réservée à l'administration.
  if (stock) {
    app.get('/api/admin/venues/:venueId/stocks', async (context) => {
      changerMotDePasseDAbord(context);
      const access=need(context, 'stock.view');await verifierLieu(app.pool,context.params.venueId,access);
      return { data: await stock.tableau(context.params.venueId, { limite: context.query.get('limit') || 200 }) };
    });
  }

  // ------------------------------------------------------------------ historique
  app.get('/api/admin/activity', async (context) => {
    changerMotDePasseDAbord(context);
    const access=need(context,'audit.view');
    return { data: await activity.list({responsable:manager(access)||(access.isPlatformAdmin?context.query.get('managerId')||null:null),
      actorId: context.query.get('actorId') || null, action: context.query.get('action') || '',
      venueId: context.query.get('venueId') || null, search: context.query.get('search') || '',
      from: context.query.get('from') || null, to: context.query.get('to') || null,
      result: context.query.get('result') || '', limit: context.query.get('limit') || 100, offset: context.query.get('offset') || 0 }) };
  });

  app.get('/api/admin/activity/export.csv', async (context) => {
    changerMotDePasseDAbord(context);
    const access=need(context,'audit.view');
    const csv = await activity.exportCsv({responsable:manager(access)||(access.isPlatformAdmin?context.query.get('managerId')||null:null),from:context.query.get('from')||null,to:context.query.get('to')||null,result:context.query.get('result')||'',
      actorId: context.query.get('actorId') || null, action: context.query.get('action') || '',
      venueId: context.query.get('venueId') || null, search: context.query.get('search') || '' });
    return { data: { csv, filename: `activite-${new Date().toISOString().slice(0, 10)}.csv` } };
  });

  // ------------------------------------------------------------------ paramètres
  app.put('/api/admin/navigation-palette', async context=>{
    changerMotDePasseDAbord(context);adminOnly(context);
    return {data:await require('../modules/admin/navigation-palette').enregistrer(app.pool,context.body?.couleurs,actor(context),context.requestId)};
  });

  app.get('/api/admin/settings', async (context) => {
    changerMotDePasseDAbord(context);
    if (!context.auth) throw unauthorized();
    if (!context.auth.access.can('settings.branding') && !context.auth.access.can('settings.general') && !context.auth.access.isPlatformAdmin) {
      throw forbidden('Permission manquante.', 'MISSING_PERMISSION');
    }
    const { values, meta } = await settings.all();
    const estPdg = context.auth.access.isPlatformAdmin;
    // Les paramètres sensibles ne sont pas simplement cachés dans l'interface : leur valeur
    // n'est pas renvoyée non plus à un gestionnaire. Les écritures sont vérifiées séparément
    // par le service de réglages.
    const clesReserveesPdg = [...settings.FAMILLES.security, ...(settings.FAMILLES.stock || []),
      ...(settings.FAMILLES.dashboard || []), 'stock.block_order_at_zero', 'stock.alert_staff_at_zero'];
    const masquer = Object.fromEntries(clesReserveesPdg.map((cle) => [cle, null]));
    const metaVisible = estPdg ? meta : meta.map((ligne) => clesReserveesPdg.includes(ligne.key)
      ? { ...ligne, value: null } : ligne);
    return { data: {
      values: estPdg ? values : { ...values, ...masquer },
      families: settings.FAMILLES, securityVisible: estPdg, meta: metaVisible } };
  });

  app.put('/api/admin/settings', async (context) => {
    changerMotDePasseDAbord(context);
    if (!context.auth) throw unauthorized();
    // Deux formes acceptées : { "brand.name": "…" } ou { values: { … } } (celle qu'envoie l'interface).
    const corps = context.body || {};
    const changes = corps.values && typeof corps.values === 'object' ? corps.values : corps;
    return { data: await settings.update({ changes, access: context.auth.access,
      actor: actor(context), requestId: context.requestId }) };
  });

  // ------------------------------------------------------------------ apparence par interface (point 3)
  // Le PDG seul personnalise : les permissions « settings.branding » ne suffisent pas à changer
  // l'apparence d'une autre interface que celle qu'il administre.
  const peutApparence = (context) => Boolean(context.auth && (context.auth.access.isPlatformAdmin
    || context.auth.access.can('settings.branding')));

  app.get('/api/admin/apparence', async (context) => {
    changerMotDePasseDAbord(context);
    if (!context.auth) throw unauthorized();
    if (!peutApparence(context)) throw forbidden('Permission manquante : personnaliser l’application.', 'MISSING_PERMISSION');
    return { data: {
      catalogue: apparence.catalogue(),
      interfaces: await apparence.publiques(),
      // Valeurs par défaut de la charte : « Annuler » et « Rétablir » y reviennent.
      globales: await settings.publicSettings(),
    } };
  });

  app.put('/api/admin/apparence/:interface', async (context) => {
    changerMotDePasseDAbord(context);
    if (!context.auth) throw unauthorized();
    // Les couleurs de la plateforme sont une décision du PDG (règle déjà tenue par les
    // paramètres). Un gestionnaire peut CONSULTER l'apparence, pas la modifier.
    if (!context.auth.access.isPlatformAdmin) {
      throw forbidden('Seul le PDG définit l’apparence de la plateforme.', 'ADMIN_ONLY_APPEARANCE');
    }
    const corps = context.body || {};
    // `portee` : 'interface' (défaut) ou 'toutes'. Rien n'est appliqué avant cet appel : l'écran
    // ne fait que prévisualiser.
    const portee = corps.portee === 'toutes' ? 'toutes' : 'interface';
    const resultat = await apparence.enregistrer({
      interfaceCle: context.params.interface, changements: corps.changements || {},
      portee, actor: actor(context),
    });
    await audit.record({ actor: actor(context), action: 'appearance.applied', entityType: 'apparence',
      entityId: null, summary: portee === 'toutes'
        ? 'Apparence appliquée à toute l’application.'
        : `Apparence appliquée à l’interface « ${context.params.interface} ».`,
      after: corps.changements || {}, ip: context.ip, requestId: context.requestId });
    return { data: resultat };
  });

  app.delete('/api/admin/apparence/:interface', async (context) => {
    changerMotDePasseDAbord(context);
    if (!context.auth) throw unauthorized();
    if (!context.auth.access.isPlatformAdmin) {
      throw forbidden('Seul le PDG définit l’apparence de la plateforme.', 'ADMIN_ONLY_APPEARANCE');
    }
    return { data: await apparence.retablir({ interfaceCle: context.params.interface, actor: actor(context) }) };
  });

  // ------------------------------------------------------------------ comptes et sessions (phase 1 conservée)
  app.get('/api/admin/users', async (context) => {
    changerMotDePasseDAbord(context);
    const access=need(context, 'platform.manage_users');
    const search = String(context.query.get('search') || '').trim();
    const { rows } = await app.pool.query(
      `SELECT u.id, u.display_name, u.email, u.username, u.phone, u.status, u.is_platform_admin, u.created_at, u.last_login_at,
              ARRAY(SELECT DISTINCT ur.role_code::text FROM user_roles ur WHERE ur.user_id = u.id) AS roles
         FROM users u
        WHERE u.deleted_at IS NULL AND ($2::uuid IS NULL OR ${portefeuille('u','$2')}) AND ($1 = '' OR u.display_name ILIKE '%'||$1||'%' OR u.email ILIKE '%'||$1||'%' OR u.username ILIKE '%'||$1||'%')
        ORDER BY u.created_at DESC LIMIT 200`, [search,manager(access)]);
    return { data: rows };
  });

  app.get('/api/admin/audit', async (context) => {
    changerMotDePasseDAbord(context);
    if(manager(context.auth?.access))adminOnly(context);
    need(context, 'platform.view_audit');
    return { data: await audit.list({ limit: Math.min(500, Number(context.query.get('limit') || 100)) }) };
  });

  app.get('/api/admin/sessions', async (context) => {
    changerMotDePasseDAbord(context);
    if(manager(context.auth?.access))adminOnly(context);
    need(context, 'platform.manage_users');
    const { rows } = await app.pool.query(
      `SELECT s.id, s.user_id, u.display_name, s.created_at, s.last_seen_at, s.absolute_expires_at
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.revoked_at IS NULL AND s.absolute_expires_at > now() ORDER BY s.last_seen_at DESC LIMIT 200`);
    return { data: rows };
  });

  app.delete('/api/admin/sessions/:sessionId', async (context) => {
    changerMotDePasseDAbord(context);
    if(manager(context.auth?.access))adminOnly(context);
    need(context, 'platform.manage_users');
    const { rowCount } = await app.pool.query(
      "UPDATE sessions SET revoked_at = now(), revoked_reason = 'admin_revoke' WHERE id = $1 AND revoked_at IS NULL", [context.params.sessionId]);
    if (!rowCount) throw notFound('Session introuvable ou déjà fermée.');
    await audit.record({ actor: actor(context), action: 'session.revoked', entityType: 'session',
      entityId: context.params.sessionId, summary: 'Session révoquée par l’administration.', ip: context.ip, requestId: context.requestId });
    return { data: { ok: true } };
  });


  // ------------------------------------------------------------------ établissements (vue PDG)
  app.get('/api/admin/venues', async (context) => {
    changerMotDePasseDAbord(context);
    const access=need(context, 'platform.manage_venues');
    const { rows } = await app.pool.query(
      `SELECT v.id, v.name, v.slug, v.venue_type, v.status, v.city, v.created_at,
              u.display_name AS owner_name, u.email AS owner_email
         FROM venues v JOIN users u ON u.id = v.owner_id
        WHERE v.deleted_at IS NULL AND ($1::uuid IS NULL OR ${portefeuille('u','$1')}) ORDER BY v.created_at DESC`,[manager(access)]);
    return { data: rows };
  });

  // ------------------------------------------------------------------ comptes : création et surcharges (phase 1 conservée)
  app.post('/api/admin/users', async (context) => {
    changerMotDePasseDAbord(context);
    const access = need(context, 'platform.manage_users');
    if(manager(access))adminOnly(context);
    const { hashPassword: hacher, validatePassword: valider, validateManagerPassword } = require('../modules/security/passwords');
    const corps = context.body || {};
    const controle = (Array.isArray(corps.roles) && corps.roles.includes('platform_manager') ? validateManagerPassword : valider)(corps.password);
    if (!controle.ok) throw badRequest(controle.message, 'WEAK_PASSWORD');
    if (!corps.displayName) throw badRequest('Le nom affiché est obligatoire.');
    const roles = Array.isArray(corps.roles) ? corps.roles : [];
    // Seul un administrateur général peut créer un autre administrateur général : la règle est
    // ici ET dans la base (un gestionnaire ne peut pas s'auto-promouvoir).
    if (roles.includes('platform_admin') && !access.isPlatformAdmin) {
      throw forbidden('Seul l’administrateur général peut créer un autre administrateur général.', 'ADMIN_ONLY');
    }
    const inconnus = roles.filter((role) => !['platform_manager', 'merchant', 'venue_manager', 'waiter', 'waitress', 'customer', 'platform_admin'].includes(role));
    if (inconnus.length) throw badRequest(`Rôle inconnu ou interdit : ${inconnus.join(', ')}.`);
    const hash = await hacher(corps.password);
    try {
      const client = await app.pool.connect();
      try {
        await client.query('BEGIN');
        const { rows } = await client.query(
          `INSERT INTO users (email, username, display_name, phone, password_hash, status, must_change_password, is_platform_admin)
           VALUES ($1,$2,$3,$4,$5,'active',true,$6) RETURNING id, display_name, email, username, created_at`,
          [corps.email || null, corps.username || null, String(corps.displayName).slice(0, 160), corps.phone || '',
            hash, roles.includes('platform_admin')]);
        for (const role of roles) {
          await client.query('INSERT INTO user_roles (user_id, role_code, granted_by) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
            [rows[0].id, role, access.userId]);
        }
        await client.query(
          `INSERT INTO audit_log (actor_id, actor_label, actor_role, action, entity_type, entity_id, summary, request_id)
           VALUES ($1,$2,$3,'user.created','user',$4,$5,$6)`,
          [access.userId, access.displayName, (access.roles || []).join(''), rows[0].id,
            `Compte « ${rows[0].display_name} » créé avec les rôles : ${roles.join(', ') || 'aucun'}.`, context.requestId]);
        await client.query('COMMIT');
        return { data: rows[0], status: 201 };
      } catch (error) {
        try { await client.query('ROLLBACK'); } catch (_) { /* connexion perdue */ }
        throw error;
      } finally { client.release(); }
    } catch (error) {
      if (error.code === '23505') throw require('../http/http').conflict('Cet e-mail ou cet identifiant est déjà utilisé.', 'IDENTIFIER_TAKEN');
      throw error;
    }
  });

  app.put('/api/admin/users/:userId/permissions/:permission', async (context) => {
    changerMotDePasseDAbord(context);
    if(manager(context.auth?.access))adminOnly(context);
    const access = need(context, 'platform.manage_users');
    const { userId, permission } = context.params;
    if (userId === access.userId) throw forbidden('Vous ne pouvez pas modifier vos propres permissions.', 'SELF_PERMISSION');
    const allowed = Boolean(context.body?.allowed);
    const connu = await app.pool.query('SELECT 1 FROM permissions WHERE code = $1', [permission]);
    if (!connu.rowCount) throw badRequest(`Permission inconnue : ${permission}.`);
    const existe = await app.pool.query('SELECT 1 FROM users WHERE id = $1 AND deleted_at IS NULL', [userId]);
    if (!existe.rowCount) throw notFound('Utilisateur introuvable.');
    await app.pool.query(
      `INSERT INTO user_permissions (user_id, permission_code, allowed, reason, granted_by) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (user_id, permission_code) DO UPDATE SET allowed = EXCLUDED.allowed, reason = EXCLUDED.reason, granted_at = now()`,
      [userId, permission, allowed, String(context.body?.reason || '').slice(0, 500), access.userId]);
    await audit.record({ actor: actor(context), action: allowed ? 'permission.granted' : 'permission.revoked',
      entityType: 'user', entityId: userId, summary: `Permission ${permission} ${allowed ? 'accordée' : 'retirée'} explicitement.`,
      ip: context.ip, requestId: context.requestId });
    return { data: { userId, permission, allowed } };
  });

  // ------------------------------------------------------------------ espace gestionnaire (soi-même)
  // Un gestionnaire n'a ici accès QU'À son propre compte. Aucune route ne permet de modifier
  // ses propres permissions ni les paramètres de sécurité.
  app.get('/api/manager/me', async (context) => {
    if (!context.auth) throw unauthorized();
    const access = context.auth.access;
    const { rows } = await app.pool.query(
      `SELECT u.id, u.display_name, u.email, u.username, u.phone, u.status, u.created_at, u.last_login_at, u.must_change_password
         FROM users u WHERE u.id = $1`, [access.userId]);
    const permissions = (await app.pool.query(
      `SELECT p.code, p.label, p.category FROM permissions p
        WHERE p.code = ANY($1::text[]) ORDER BY p.category, p.code`, [[...access.permissions]])).rows;
    return { data: { ...rows[0], isPlatformAdmin: access.isPlatformAdmin, permissions } };
  });

  app.patch('/api/manager/me', async (context) => {
    if (!context.auth) throw unauthorized();
    const access = context.auth.access;
    // Champs modifiables par soi-même : identité de contact uniquement. Ni statut, ni permissions.
    const champs = {};
    for (const cle of ['displayName', 'email', 'phone']) if (context.body?.[cle] !== undefined) champs[cle] = context.body[cle];
    if (!Object.keys(champs).length) throw badRequest('Aucune modification fournie.');
    const resultat = await managers.update({ managerId: access.userId, fields: champs, actor: actor(context), requestId: context.requestId });
    return { data: resultat };
  });


}

module.exports = { registerAdminRoutes };
