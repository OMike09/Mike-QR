'use strict';

// Routes d'exploitation : tables, QR, commandes, paiements. Réservées au personnel connecté.
// Le client final n'a que deux routes publiques, plus bas, et n'a jamais de session.

const { unauthorized, forbidden, notFound, badRequest } = require('../http/http');
const leases=require('../modules/qr/table-leases');
const { withTransaction } = require('../db/pool');
const { encoder } = require('../modules/qr/encodeur');
const sharp = require('sharp');
const zlib = require('node:zlib');
const { rendreQr } = require('../modules/qr/logo');
const { planchePdf } = require('../modules/qr/planche');
const { createClientService } = require('../modules/client/service');
const { libelleTable } = require('../modules/tables/libelle');

/**
 * Cette clé d'envoi correspond-elle à une commande DÉJÀ enregistrée pour cet établissement ?
 * Elle sert à une seule chose : ne pas répondre « téléphone manquant » à un client qui renvoie
 * son panier alors que sa commande EXISTE (réponse perdue, réseau coupé). Défaut trouvé en
 * vérifiant le colis sur une base neuve.
 */
async function commandeDejaRecue(pool, venueId, idempotencyKey) {
  try {
    const { rows } = await pool.query(
      'SELECT 1 FROM orders WHERE venue_id = $1::uuid AND idempotency_key = $2::text LIMIT 1', [venueId, idempotencyKey]);
    return rows.length > 0;
  } catch { return false; }
}

/**
 * Un numéro de téléphone saisi par un client tolère beaucoup de formes (« 0700000000 »,
 * « +225 07 00 00 00 00 », « 07-00-00-00-00 »). On ne juge pas la forme : on vérifie qu'il reste
 * ASSEZ DE CHIFFRES pour être joignable, et que ce n'est pas un chiffre répété.
 */
function telephoneValide(valeur) {
  const chiffres = String(valeur || '').replace(/[^0-9]/g, '');
  if (chiffres.length < 8 || chiffres.length > 15) return false;
  return new Set(chiffres).size >= 3;
}

/**
 * Le téléphone est-il obligatoire ? Réglage GLOBAL (`orders.phone_required`) ET réglage de
 * l'établissement (`venues.settings.phoneRequired`). Les deux doivent dire oui : un marchand ne
 * peut pas rendre le téléphone facultatif si le PDG l'a imposé, et inversement.
 * Base incomplète ou réglage absent → obligatoire (la règle la plus sûre).
 */
async function reglagePhoneRequis(pool, venueId = null) {
  try {
    const { rows } = await pool.query("SELECT value FROM platform_settings WHERE key = 'orders.phone_required'");
    const global = !rows.length ? true : (rows[0].value === true || rows[0].value === 'true');
    if (!global) return false;
    if (!venueId) return true;
    const { rows: etab } = await pool.query('SELECT settings FROM venues WHERE id = $1', [venueId]);
    const local = etab[0]?.settings?.phoneRequired;
    return typeof local === 'boolean' ? local : true;
  } catch { return true; }
}

const browser = require('../modules/client/tracking-browser');

function registerOperationsRoutes(app, { venues, tables, tableAssignments = null, qr, orders, circuit = null, audit, config,
  publicQr = null, stock = null, settings = null, announcements = null }) {
  const actor = (context) => ({ userId: context.auth.access.userId, displayName: context.auth.access.displayName, roles: context.auth.access.roles });
  const need = (context, permission) => {
    if (!context.auth) throw unauthorized();
    if (!context.auth.access.can(permission)) throw forbidden(`Permission manquante : ${permission}.`, 'MISSING_PERMISSION');
  };
  /** « CMD-00012 » ou identifiant technique → identifiant de la commande. */
  const resoudreCommande = async (venueId, valeur) => {
    const texte = String(valeur || '');
    if (/^[0-9a-f-]{36}$/i.test(texte)) return texte;
    if (/^(?=.*[a-z])(?=.*[0-9])[a-z0-9]{8}$/i.test(texte)) {
      const { rows } = await app.pool.query('SELECT id FROM orders WHERE venue_id=$1 AND reference=$2', [venueId, texte.toUpperCase()]);
      if (!rows.length) throw notFound('Commande introuvable dans cet établissement.', 'ORDER_NOT_FOUND');
      return rows[0].id;
    }
    const trouve = texte.match(/^(?:CMD-)?(\d{1,9})$/i);
    if (!trouve) throw badRequest('Identifiant de commande invalide.', 'ORDER_ID');
    const { rows } = await app.pool.query('SELECT id FROM orders WHERE venue_id = $1 AND order_number = $2',
      [venueId, Number(trouve[1])]);
    if (!rows.length) throw notFound('Commande introuvable dans cet établissement.', 'ORDER_NOT_FOUND');
    return rows[0].id;
  };
  // Isolation : un établissement d'autrui est traité comme inexistant (404 uniforme, règle 04.2).
  const venueFor = (context, permission) => venues.getVenueOr404(context.auth?.access, context.params.venueId, permission);
  /**
   * Verrou de validation. Le PDG n'est pas concerné (il administre). Pour un établissement dont le
   * compte propriétaire n'est pas validé, TOUTE la gestion est fermée : la lecture aussi, pour que
   * l'écran explique la situation au lieu d'afficher une liste trompeuse.
   * Décision A (point 6-A) : ce n'est plus le QR d'activation qui ouvre l'accès, mais la validation.
   */
  const exigerActivation = async (venue, context) => {
    if (context.auth?.access?.isPlatformAdmin) return;
    const { rows } = await app.pool.query(
      `SELECT u.status FROM users u WHERE u.id = $1 AND u.deleted_at IS NULL`, [venue.owner_id]);
    if (!rows.length || !['active', 'activated'].includes(rows[0].status)) {
      throw forbidden('Compte non validé : demandez la validation de votre établissement à l’administration.',
        'MERCHANT_NOT_ACTIVATED');
    }
  };

  // ------------------------------------------------------------------ tables
  app.get('/api/venues/:venueId/tables', async (context) => {
    const venue = await venueFor(context, 'tables.view');
    await exigerActivation(venue, context);
    const userId = context.query.get('mine') === '1' ? context.auth.access.userId : null;
    return { data: await tables.list(venue.id, { userId }) };
  });

  if (tableAssignments) {
    app.get('/api/venues/:venueId/table-assignments/options', async (context) => {
      const venue = await venueFor(context, 'tables.assign');
      return { data: { serveurs: await tableAssignments.serveurs(venue.id) } };
    });
    app.get('/api/venues/:venueId/tables/:tableId/assignment-history', async (context) => {
      const venue = await venueFor(context, 'tables.assign');
      return { data: await tableAssignments.historique(venue.id, context.params.tableId) };
    });
    app.put('/api/venues/:venueId/tables/:tableId/assignment', async (context) => {
      const venue = await venueFor(context, 'tables.assign');
      return { data: await tableAssignments.assigner(venue.id, context.params.tableId, context.body?.userId,
        { actorId: context.auth.access.userId, actorLabel: context.auth.access.displayName, note: context.body?.note || '', shared: context.body?.shared === true }) };
    });
    app.delete('/api/venues/:venueId/tables/:tableId/assignment', async (context) => {
      const venue = await venueFor(context, 'tables.assign');
      return { data: await tableAssignments.retirer(venue.id, context.params.tableId,
        { actorId: context.auth.access.userId, actorLabel: context.auth.access.displayName, note: context.body?.note || '' }) };
    });
  }

  app.post('/api/venues/:venueId/tables/:tableId/occupy', async (context) => {
    const venue = await venueFor(context, 'tables.occupy');
    const result = await tables.occupy(venue.id, context.params.tableId, {
      openedBy: context.auth.access.userId, guestCount: context.body?.guestCount ?? null });
    return { data: result };
  });

  app.post('/api/venues/:venueId/tables/:tableId/release', async (context) => {
    const venue = await venueFor(context, 'tables.release');
    const result = await tables.release(venue.id, context.params.tableId, {
      closedBy: context.auth.access.userId, reason: context.body?.reason });
    return { data: result };
  });

  app.get('/api/venues/:venueId/tables/:tableId', async (context) => {
    const venue = await venueFor(context, 'tables.view');
    return { data: await tables.detail(venue.id, context.params.tableId) };
  });

  app.post('/api/venues/:venueId/tables', async (context) => {
    const venue = await venueFor(context, 'tables.manage');
    const table = await tables.create(venue.id, {
      label: context.body?.label, number: context.body?.number, seats: context.body?.seats,
      zone: context.body?.zone, actorId: context.auth.access.userId });
    return { data: table, status: 201 };
  });

  app.patch('/api/venues/:venueId/tables/:tableId', async (context) => {
    const venue = await venueFor(context, 'tables.manage');
    const table = await tables.modifier(venue.id, context.params.tableId, {
      label: context.body?.label, number: context.body?.number, seats: context.body?.seats,
      zone: context.body?.zone, isActive: context.body?.isActive,
    }, { actorId: context.auth.access.userId });
    return { data: table };
  });

  // Suppression = archivage : rien n'est effacé, l'historique reste consultable.
  app.delete('/api/venues/:venueId/tables/:tableId', async (context) => {
    const venue = await venueFor(context, 'tables.manage');
    const table = await tables.archiver(venue.id, context.params.tableId, {
      actorId: context.auth.access.userId, motif: context.body?.motif });
    return { data: { ...table, archived: true } };
  });

  // Statistiques de scans : bruts et uniques, par table et par jour.
  app.get('/api/venues/:venueId/qr-stats', async (context) => {
    const venue = await venueFor(context, 'venue.view_stats');
    const { rows: totaux } = await app.pool.query(
      `SELECT count(*)::int AS scans_bruts,
              count(*) FILTER (WHERE scan_kind = 'unique')::int AS visiteurs_uniques,
              max(scanned_at) AS dernier_scan
         FROM qr_scans WHERE venue_id = $1`, [venue.id]);
    const { rows: parTable } = await app.pool.query(
      `SELECT sp.id, sp.label, sp.number, sp.is_active, sp.deleted_at,
              q.public_code, q.is_active AS qr_actif,
              count(s.id)::int AS scans_bruts,
              count(s.id) FILTER (WHERE s.scan_kind = 'unique')::int AS visiteurs_uniques,
              max(s.scanned_at) AS dernier_scan
         FROM service_points sp
         LEFT JOIN qr_codes q ON q.service_point_id = sp.id AND q.is_active AND q.deleted_at IS NULL
         LEFT JOIN qr_scans s ON s.qr_code_id = q.id
        WHERE sp.venue_id = $1 AND sp.kind = 'table'
        GROUP BY sp.id, q.public_code, q.is_active
        ORDER BY sp.number NULLS LAST, sp.label`, [venue.id]);
    const { rows: parJour } = await app.pool.query(
      `SELECT to_char(date_trunc('day', scanned_at), 'YYYY-MM-DD') AS jour,
              count(*)::int AS scans_bruts,
              count(*) FILTER (WHERE scan_kind = 'unique')::int AS visiteurs_uniques
         FROM qr_scans WHERE venue_id = $1 AND scanned_at > now() - interval '30 days'
        GROUP BY 1 ORDER BY 1 DESC`, [venue.id]);
    return { data: { totaux: totaux[0], parTable, parJour } };
  });

  // ------------------------------------------------------------------ QR codes
  app.get('/api/venues/:venueId/qr-codes', async (context) => {
    const venue = await venueFor(context, 'venue.manage_qr');
    await exigerActivation(venue, context);
    return { data: await qr.list(venue.id) };
  });

  app.post('/api/venues/:venueId/tables/:tableId/qr-code', async (context) => {
    const venue = await venueFor(context, 'venue.manage_qr');
    // Un QR de table n'existe que pour un espace marchand activé : la vérification est ici,
    // côté serveur, et pas seulement dans un bouton masqué de l'interface.
    await exigerActivation(venue, context);
    const rotation = Boolean(context.body?.rotate);
    const result = await qr.createForTable(venue.id, context.params.tableId, context.body || {},
      { actorId: context.auth.access.userId });
    if (result.created) {
      await audit.record({ actor: actor(context), venueId: venue.id, action: rotation ? 'qr.rotated' : 'qr.created',
        entityType: 'qr_code', entityId: result.id,
        summary: rotation
          ? `QR code régénéré : l'ancien lien est invalidé, le nouveau code public est ${result.public_code}.`
          : `QR code ${result.public_code} généré.`,
        ip: context.ip, requestId: context.requestId });
    }
    return { data: result, status: result.created ? 201 : 200 };
  });

  app.patch('/api/venues/:venueId/tables/:tableId/qr-code',async c=>{
    const venue=await venueFor(c,'venue.manage_qr');await exigerActivation(venue,c);const action=c.body?.action,id=c.body?.qrId;
    if(!['block','unblock','delete'].includes(action)||typeof id!=='string'||!/^[a-f0-9-]{36}$/i.test(id))throw badRequest('Action QR invalide.');
    return {data:await withTransaction(app.pool,async db=>{
      await db.query('SELECT id FROM service_points WHERE id=$1 AND venue_id=$2 FOR UPDATE',[c.params.tableId,venue.id]);
      const {rows:[q]}=await db.query(`UPDATE qr_codes SET is_active=($4='unblock'),blocked_at=CASE WHEN $4='block' THEN now() ELSE NULL END,deleted_at=CASE WHEN $4='delete' THEN now() ELSE NULL END,updated_at=now() WHERE id=$1 AND venue_id=$2 AND service_point_id=$3 AND kind='table' AND deleted_at IS NULL AND (is_active OR blocked_at IS NOT NULL) AND ($4<>'unblock' OR (blocked_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM qr_codes active WHERE active.service_point_id=$3 AND active.is_active AND active.deleted_at IS NULL AND active.id<>$1))) RETURNING id,is_active`,[id,venue.id,c.params.tableId,action]);
      if(!q)throw notFound('QR de table introuvable ou remplacé.');
      await db.query(`INSERT INTO audit_log(actor_id,venue_id,action,entity_type,entity_id,summary) VALUES($1,$2,$3,'qr_code',$4,'État du QR de table modifié.')`,[actor(c).userId,venue.id,'qr.'+action,id]);return q;
    })};
  });

  /**
   * Image du QR d'une table, rendue par le serveur : le lien encodé est TOUJOURS l'URL publique
   * calculée ici (domaine mikedigital.com), jamais une adresse d'hébergement technique.
   */
  app.get('/api/venues/:venueId/tables/:tableId/qr-image', async (context) => {
    const venue = await venueFor(context, 'venue.manage_qr');
    const code = String(context.params.tableId);
    const { rows } = await app.pool.query(
      `SELECT q.public_code, q.is_active FROM qr_codes q
        WHERE q.service_point_id = $1 AND q.venue_id = $2 AND q.is_active AND q.deleted_at IS NULL`,
      [code, venue.id]);
    if (!rows.length) throw notFound('Aucun QR actif pour cette table.', 'QR_NOT_FOUND');
    const url = qr.publicUrl(rows[0].public_code);
    const matrice = encoder(url, { niveau: 'H' });
    const format = String(context.query.get('format') || 'svg').toLowerCase();
    const largeur = Math.max(120, Math.min(2000, Number(context.query.get('taille')) || 600));
    const image = await rendreQr({pool:app.pool,venueId:venue.id,matrice,url,taillePixels:largeur,format,mode:context.query.get('mode'),badgeRond:true});
    return {raw:image.raw,contentType:format==='png'?'image/png':'image/svg+xml; charset=utf-8',headers:{'Cache-Control':'private, no-store','X-QR-Logo':image.logo?'applied':'simple',...(image.reason?{'X-QR-Logo-Reason':image.reason}:{})}};
  });

  /**
   * Planche PDF de tous les QR de l'établissement : une page par table, QR + numéro + consigne.
   * Le PDF est construit ici, sans bibliothèque : un QR vectoriel, net à l'impression.
   */
  app.get('/api/venues/:venueId/qr-planche.pdf', async (context) => {
    const venue = await venueFor(context, 'venue.manage_qr');
    const { rows } = await app.pool.query(
      `SELECT sp.number, sp.label, q.public_code
         FROM service_points sp
         JOIN qr_codes q ON q.service_point_id = sp.id AND q.is_active AND q.deleted_at IS NULL
        WHERE sp.venue_id = $1 AND sp.kind = 'table' AND sp.deleted_at IS NULL
        ORDER BY sp.number NULLS LAST, sp.label`, [venue.id]);
    if (!rows.length) throw notFound('Générez au moins un QR avant d’imprimer la planche.', 'NO_QR');
    const lignes=[];
    for(const ligne of rows){
      const url=qr.publicUrl(ligne.public_code);
      const image=await rendreQr({pool:app.pool,venueId:venue.id,url,matrice:encoder(url,{niveau:'H'}),taillePixels:600,format:'png',badgeRond:true});
      if(image.logo){
        const [rgb,alpha]=await Promise.all([
          sharp(image.tile).toColourspace('srgb').removeAlpha().raw().toBuffer(),
          sharp(image.tile).extractChannel('alpha').raw().toBuffer(),
        ]);
        ligne.logo={size:image.cover,offset:image.offset,width:image.width,compressed:zlib.deflateSync(rgb),alpha:zlib.deflateSync(alpha)};
      }
      lignes.push({...ligne,url});
    }
    const pdf=planchePdf(venue,lignes);
    return { raw: pdf, contentType: 'application/pdf',
      headers: { 'Content-Disposition': `inline; filename="qr-tables-${venue.slug || venue.id}.pdf"` } };
  });

  // ------------------------------------------------------------------ commandes
  app.get('/api/venues/:venueId/orders', async (context) => {
    const venue = await venueFor(context, 'orders.view');
    // `limit` absent → undefined (et non null) : sinon le SQL compare « NULL » et ne renvoie rien.
    const limite = context.query.get('limit');
    return { data: await orders.listOrders(venue.id, {
      status: context.query.get('status') || null,
      limit: limite === null || limite === '' ? 100 : Number(limite) }) };
  });

  app.post('/api/venues/:venueId/orders', async (context) => {
    const venue = await venueFor(context, 'orders.create');
    const result = await orders.createOrder({ venueId: venue.id, payload: context.body || {}, actorUserId: context.auth.access.userId });
    // Rejeu d'une même clé : on renvoie 200 avec la commande déjà créée, jamais un doublon.
    return { data: result, status: result.duplicated ? 200 : 201 };
  });

  app.post('/api/venues/:venueId/orders/:orderId/status', async (context) => {
    const venue = await venueFor(context, 'orders.update_status');
    const result = await orders.updateStatus(venue.id, await resoudreCommande(venue.id, context.params.orderId), {
      status: context.body?.status, actorUserId: context.auth.access.userId, reason: context.body?.reason });
    return { data: result };
  });

  // Le règlement d'une commande distincte de son traitement : c'est ici que l'espèce reçue est
  // enregistrée, puis confirmée séparément (permission payments.confirm).
  app.post('/api/venues/:venueId/orders/:orderId/payments', async (context) => {
    const venue = await venueFor(context, 'payments.record');
    const result = await orders.recordPayment(venue.id, await resoudreCommande(venue.id, context.params.orderId), {
      amount: context.body?.amount, method: context.body?.method, reference: context.body?.reference,
      actorUserId: context.auth.access.userId });
    return { data: result, status: 201 };
  });

  app.post('/api/venues/:venueId/payments/:paymentId/confirm', async (context) => {
    const venue = await venueFor(context, 'payments.confirm');
    const result = await orders.confirmPayment(venue.id, context.params.paymentId, { actorUserId: context.auth.access.userId });
    return { data: result };
  });

  // ------------------------------------------------------------------ public (client, sans compte)
  // Le QR détermine la table : le client ne choisit jamais sa table, et n'a pas de session.
  // Aucune de ces routes ne lit de table ni d'identifiant de commande dans l'URL : le seul
  // identifiant accepté est le JETON de suivi, remis une fois à la création.
  const client = createClientService({ pool: app.pool, orders, qr });

  const policyPath='/api/admin/qr-table-policy';
  const policyActor=c=>{c.res.setHeader('Cache-Control','no-store');const a=c.auth?.access;if(!a)throw unauthorized();if(a.mustChangePassword||!a.isPlatformAdmin&&!(a.roles?.includes('platform_manager')&&a.can('settings.general')))throw forbidden();return a;};
  app.get(policyPath,async c=>{policyActor(c);return {data:(await app.pool.query('SELECT connection_limit FROM qr_table_policy WHERE singleton')).rows[0]};});
  app.put(policyPath,async c=>{const a=policyActor(c),n=c.body?.connectionLimit;if(!Number.isInteger(n)||n<1||n>20)throw badRequest('Choisissez de 1 à 20 connexions par table.');
    const {rows:[data]}=await app.pool.query('UPDATE qr_table_policy SET connection_limit=$1 WHERE singleton RETURNING connection_limit',[n]);await audit.record({actor:a,action:'qr.table_connection_limit',entityType:'setting',summary:'Limite de connexions simultanées par table : '+n,ip:c.ip,requestId:c.requestId});return {data};});
  app.post('/api/public/qr/:code/activity',async c=>{c.res.setHeader('Cache-Control','no-store');const scan=await qr.resolve(c.params.code,null,{compter:false});if(scan.hotel_directory_only)throw forbidden('Ce QR est réservé aux Hôtels et Résidences.');const id=leases.table(scan);if(id)await withTransaction(app.pool,db=>leases.touch(db,id,c.cookies.md_visitor));return {data:{ok:true}};});
  app.get('/api/public/qr/:code', async (context) => {
    // Clé de visite : cookie posé une fois, réutilisé au rechargement → pas de double comptage.
    let visiteur = context.cookies['md_visitor'];
    if (!visiteur || !/^[a-f0-9]{32}$/.test(visiteur)) {
      visiteur = require('crypto').randomBytes(16).toString('hex');
      context.setCookie('md_visitor', visiteur, { maxAge: 60 * 60 * 24 * 7, sameSite: 'Lax', httpOnly: true, secure: config.cookieSecure });
    }
    context.res.setHeader('Cache-Control','no-store');
    const scan=await qr.resolve(context.params.code,null,{compter:false});
    if(scan.hotel_directory_only)return {data:{directoryOnly:true,venue:{name:scan.venue_name}}};
    const id=leases.table(scan);
    if(id)await withTransaction(app.pool,db=>leases.acquire(db,id,visiteur,context.query.get('actualisation')!=='1'));
    const [data]=await Promise.all([client.cataloguePour(scan),qr.compterScan(scan,visiteur)]);
    if (scan.ordering_enabled) {
      const {rows:formules}=await app.pool.query('SELECT produit_id,type,taille,boisson_imposee FROM kit78_formules_effectives WHERE venue_id=$1',[scan.venue_id]);
      if(formules.length){
        const parProduit=new Map(formules.map(f=>[f.produit_id,f]));
        const {rows:boissons}=await app.pool.query('SELECT id,nom,stock FROM kit76_boissons WHERE venue_id=$1 AND activer AND stock>0 ORDER BY lower(nom)',[scan.venue_id]);
        for(const c of data.categories||[]) for(const p of c.products||[]) {
          const f=parProduit.get(p.id);if(!f)continue;
          p.kit76={type:f.type,taille:f.taille,imposee:f.boisson_imposee};
          const choix=f.boisson_imposee?boissons.filter(b=>b.id===f.boisson_imposee):boissons;
          const suffisant=f.type==='uniforme'?choix.some(b=>b.stock>=f.taille):choix.length>=2&&choix.reduce((n,b)=>n+b.stock,0)>=f.taille;
          if(!suffisant){p.available=false;p.soldOut=true;p.kitStockInsuffisant=true;}
        }
        data.boissonsKits=boissons;
      }
    }
    return {data:{...data,tableSession:!!id}};
  });

  // Flux public des annonces : EventSource se reconnecte seul après une coupure. À la reprise,
  // le serveur renvoie l'état complet courant, donc aucune annonce publiée pendant la coupure
  // n'est perdue. Seules des annonces déjà publiques pour le QR concerné sont exposées.
  app.post('/api/public/qr/:code/orders', async (context) => {
    // `compter:false` : une commande n'est pas un scan, elle ne doit pas gonfler les statistiques.
    const scan = await qr.resolve(context.params.code, null, { compter: false });
    if (scan.hotel_directory_only || !scan.ordering_enabled) throw forbidden('Les commandes sont momentanément fermées pour cet établissement.', 'ORDERING_CLOSED');
    // Clé d'idempotence OBLIGATOIRE : c'est elle qui empêche un double envoi après une coupure
    // réseau (le client réessaie, le serveur reconnaît la clé et renvoie la MÊME commande).
    const idempotencyKey = String(context.body?.idempotencyKey || '').trim();
    if (!idempotencyKey) throw badRequest('Clé d’envoi manquante : rechargez la page.', 'IDEMPOTENCY_KEY_REQUIRED');

    // TÉLÉPHONE OBLIGATOIRE (demande du 1er décembre, point 4).
    // Le personnel doit pouvoir appeler le client : sans numéro, une commande de table est
    // impossible à rattacher en cas de litige. Le réglage peut être désactivé par le PDG.
    //
    // ORDRE VOLONTAIRE : le REJEU est vérifié d'abord. Un client qui renvoie son panier parce que
    // la première réponse s'est perdue ne doit jamais recevoir « téléphone manquant » pour une
    // commande qui EXISTE déjà. Défaut trouvé en vérifiant le colis sur une base neuve.
    const phoneRequis = await reglagePhoneRequis(context.app.pool, scan.venue_id);
    const telephone = String(context.body?.customerPhone || '').trim();
    const dejaRecue = phoneRequis && !telephoneValide(telephone)
      ? await commandeDejaRecue(app.pool, scan.venue_id, idempotencyKey) : false;
    if (phoneRequis && !telephoneValide(telephone) && !dejaRecue) {
      throw badRequest('Un numéro de téléphone valide est obligatoire pour envoyer la commande.',
        'PHONE_REQUIRED');
    }

    // LE MODE DE PAIEMENT N'EST PLUS DEMANDÉ AU CLIENT (point 4). Le champ reste ACCEPTÉ s'il est
    // envoyé par un ancien écran encore ouvert, mais il n'est plus ni exigé ni proposé : on ne
    // casse pas la compatibilité, on arrête de ralentir le parcours. Le règlement est confirmé
    // par le personnel au moment où il marque la commande « Servie ».
    const methode = String(context.body?.paymentMethod || '').trim();
    if (methode && !Object.prototype.hasOwnProperty.call(client.METHODES, methode)) {
      throw badRequest('Moyen de paiement inconnu.', 'PAYMENT_METHOD_INVALID');
    }
    // Aucun compte : la commande est rattachée à la table du QR, créée par le QR (created_by NULL).
    const result = await withTransaction(context.app.pool, async (db) => {
      const leaseId=leases.table(scan),lease=leaseId?await leases.beforeOrder(db,leaseId,context.cookies.md_visitor,idempotencyKey):null;
      const creee = await orders.createOrderWithClient(db, {
        venueId: scan.venue_id, items: context.body?.items || [], servicePointId: scan.service_point_id,
        qrCodeId: scan.id, customerName: context.body?.customerName, customerPhone: context.body?.customerPhone,
        customerNote: context.body?.customerNote, createdBy: null, idempotencyKey });
      // Le jeton n'est créé qu'avec la commande : un rejeu (duplicated) le retrouve tel quel.
      const jeton = await client.creerJeton(db, creee.order.id);
      if (methode && !creee.duplicated) {
        await db.query(`UPDATE orders SET client_payment_method = $2 WHERE id = $1`, [creee.order.id, methode]);
      }
      if(lease&&lease.replay!==Boolean(creee.duplicated))throw badRequest('Cette commande ne peut pas être rejouée.');
      if(lease&&!lease.replay)await leases.afterOrder(db,leaseId,lease.hash,idempotencyKey);
      let browserSecret;
      if (!creee.duplicated && browser.short(jeton)) {
        browserSecret = require('node:crypto').randomBytes(32).toString('hex');
        await db.query('UPDATE order_tracking_tokens SET browser_hash=$2 WHERE order_id=$1',[creee.order.id,browser.hash(browserSecret)]);
      }
      return { ...creee, jeton, browserSecret };
    });
    if (result.browserSecret) context.setCookie(browser.name(result.jeton),result.browserSecret,{path:'/api/public',maxAge:60*60*24*30,httpOnly:true,sameSite:'Strict',secure:config.cookieSecure});
    context.res.setHeader('Cache-Control','no-store');
    const { rows: [detail] } = await context.app.pool.query(
      `SELECT o.order_number, o.reference, o.total_xof, o.subtotal_xof, o.status, o.payment_status,
              o.created_at, sp.label AS table_label
         FROM orders o LEFT JOIN service_points sp ON sp.id = o.service_point_id WHERE o.id = $1`,
      [result.order.id]);
    const numero = detail.order_number !== null && detail.order_number !== undefined
      ? `CMD-${String(detail.order_number).padStart(5, '0')}` : detail.reference;
    return { data: {
      // `id` : identifiant technique de la commande. Utile au suivi (annulation demandée par le
      // client) et à la reprise après coupure ; il ne donne aucun droit supplémentaire, toutes les
      // routes qui l'utilisent revérifient la session et le jeton de suivi.
      id: result.order.id,
      orderNumber: numero, reference: detail.reference, total: Number(detail.total_xof), subtotal: Number(detail.subtotal_xof),
      status: detail.status, paymentStatus: detail.payment_status, createdAt: detail.created_at,
      // Libellé composé : « Table 08 », même si le marchand a nommé sa table « TABLE ».
      table: libelleTable(scan.table_label, scan.table_number), duplicated: Boolean(result.duplicated),
      // `trackingToken` : à conserver par le client (localStorage) pour retrouver SA commande.
      trackingToken: result.jeton,
      trackingUrl: `/suivi/${result.jeton}`,
    }, status: result.duplicated ? 200 : 201 };
  });


  // ============================================================ PHASE 6.5
  // -------- QR PUBLIC DE L'ÉTABLISSEMENT (généré par le marchand, consulté par l'administration)
  app.get('/api/public/venue-card/:code',async context=>{
    context.res.setHeader('Cache-Control','no-store');
    const {rows:[data]}=await app.pool.query(`SELECT v.name,v.description,v.city,v.address,v.phone,v.public_contacts,v.logo_url,v.cover_url,t.label AS type_label
      FROM qr_codes q JOIN venues v ON v.id=q.venue_id JOIN venue_types t ON t.code=v.venue_type
      JOIN users u ON u.id=v.owner_id WHERE q.public_code=$1 AND q.kind='venue' AND q.is_active
      AND q.deleted_at IS NULL AND (q.expires_at IS NULL OR q.expires_at>now()) AND v.deleted_at IS NULL AND v.status='active'
      AND u.deleted_at IS NULL AND u.status IN ('active','activated') AND t.profile='common' AND t.registration_enabled`,[context.params.code]);
    if(!data)throw notFound('Cette fiche n’est pas disponible.');return {data};
  });
  if (publicQr) {
    app.get('/api/venues/:venueId/qr-public', async (context) => {
      const venue = await venueFor(context, 'venue.manage_qr');
      await exigerActivation(venue, context);
      return { data: await publicQr.etat(venue.id) };
    });

    app.get('/api/venues/:venueId/qr-public/image', async context => {
      const venue=await venueFor(context,'venue.manage_qr');
      await exigerActivation(venue,context);
      const {actif}=await publicQr.etat(venue.id);
      if(!actif?.isActive)throw notFound('Aucun QR public actif.','QR_NOT_FOUND');
      const format=context.query.get('format')==='png'?'png':'svg';
      const image=await rendreQr({pool:app.pool,venueId:venue.id,url:actif.url,matrice:encoder(actif.url,{niveau:'H'}),format,mode:context.query.get('mode'),taillePixels:720,badgeRond:true});
      return {raw:image.raw,contentType:format==='png'?'image/png':'image/svg+xml; charset=utf-8',headers:{'Cache-Control':'private, no-store','X-QR-Logo':image.logo?'applied':'simple',...(image.reason?{'X-QR-Logo-Reason':image.reason}:{})}};
    });

    app.post('/api/venues/:venueId/qr-public', async (context) => {
      const venue = await venueFor(context, 'venue.manage_qr');
      await exigerActivation(venue, context);
      return { data: await publicQr.generer({
        venueId: venue.id, access: context.auth.access, actor: actor(context), requestId: context.requestId, ip: context.ip,rotate:context.body?.rotate===true }), status: 201 };
    });

    app.patch('/api/venues/:venueId/qr-public',async c=>{
      const venue=await venueFor(c,'venue.manage_qr');await exigerActivation(venue,c);await publicQr.verifierMarchand(c.auth.access,venue.id);
      const action=c.body?.action,id=c.body?.qrId;if(!['block','unblock','delete'].includes(action)||typeof id!=='string'||!/^[a-f0-9-]{36}$/i.test(id))throw badRequest('Action QR invalide.');
      return {data:await withTransaction(app.pool,async db=>{
        await db.query('SELECT id FROM venues WHERE id=$1 FOR UPDATE',[venue.id]);
        const {rows:[r]}=await db.query(`UPDATE qr_codes SET is_active=($3='unblock'),blocked_at=CASE WHEN $3='block' THEN now() ELSE NULL END,deleted_at=CASE WHEN $3='delete' THEN now() ELSE NULL END,updated_at=now() WHERE id=$1 AND venue_id=$2 AND kind='venue' AND deleted_at IS NULL AND (is_active OR blocked_at IS NOT NULL) AND ($3<>'unblock' OR (blocked_at IS NOT NULL AND (expires_at IS NULL OR expires_at>now()) AND NOT EXISTS(SELECT 1 FROM qr_codes a WHERE a.venue_id=$2 AND a.kind='venue' AND a.is_active AND a.deleted_at IS NULL AND a.id<>$1))) RETURNING id`,[id,venue.id,action]);
        if(!r)throw notFound('QR public introuvable, expiré ou remplacé.');await db.query(`INSERT INTO audit_log(actor_id,venue_id,action,entity_type,entity_id,summary) VALUES($1,$2,$3,'qr_code',$4,'État du QR public modifié.')`,[actor(c).userId,venue.id,'qr.public_'+action,id]);return r;
      })};
    });

    app.post('/api/venues/:venueId/qr-public/revoquer', async (context) => {
      const venue = await venueFor(context, 'venue.manage_qr');
      await exigerActivation(venue, context);
      return { data: await publicQr.revoquer({
        venueId: venue.id, qrId: context.body?.qrId || null, motif: context.body?.motif || '',
        by: 'merchant', actor: actor(context), requestId: context.requestId }) };
    });

    // -------- STOCKS (marchand et gérant autorisé)
    app.get('/api/venues/:venueId/stocks', async (context) => {
      const venue = await venueFor(context, 'stock.view');
      await exigerActivation(venue, context);
      return { data: await stock.tableau(venue.id, { limite: context.query.get('limit') || 200 }) };
    });

    app.get('/api/venues/:venueId/stocks/:productId', async (context) => {
      const venue = await venueFor(context, 'stock.view');
      await exigerActivation(venue, context);
      return { data: await stock.historique(venue.id, context.params.productId, { limite: context.query.get('limit') || 100 }) };
    });

    app.post('/api/venues/:venueId/stocks/:productId', async (context) => {
      const venue = await venueFor(context, 'stock.adjust');
      await exigerActivation(venue, context);
      return { data: await stock.ajuster({
        venueId: venue.id, productId: context.params.productId,
        delta: context.body?.delta ?? context.body?.quantite, motif: context.body?.motif || '',
        acteur: actor(context) }), status: 201 };
    });
  }

  // -------- suivi : le jeton remplace tout numéro de commande dans l'URL
  app.get('/api/public/suivi/:token', async (context) => {
    context.res.setHeader('Cache-Control','no-store');
    return { data: await client.suivi(context.params.token, context.ip, browser.proof(context,context.params.token)) };
  });

  app.post('/api/public/suivi/:token/annulation', async (context) => {
    return { data: await client.annuler(context.params.token, { motif: context.body?.reason, ip: context.ip, proof: browser.proof(context,context.params.token) }) };
  });

  app.patch('/api/public/suivi/:token/paiement', async (context) => {
    return { data: await client.choisirPaiement(context.params.token, context.body?.method, context.ip, browser.proof(context,context.params.token)) };
  });
}

module.exports = { registerOperationsRoutes };
