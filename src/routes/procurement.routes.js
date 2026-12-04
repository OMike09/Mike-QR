'use strict';

// Fournisseurs, bons d'achat et réserve : toutes les opérations sont cloisonnées par établissement.
const { unauthorized, forbidden, badRequest, conflict } = require('../http/http');

function registerProcurementRoutes(app, { venues, procurement }) {
  const actor = (context) => ({ userId: context.auth.access.userId,
    displayName: context.auth.access.displayName, roles: context.auth.access.roles });
  const venueFor = (context, permission) => venues.getVenueOr404(context.auth?.access,
    context.params.venueId, permission);
  const activation = async (venue, context) => {
    if (context.auth?.access?.isPlatformAdmin) return;
    const { rows } = await app.pool.query(
      `SELECT status FROM users WHERE id=$1 AND deleted_at IS NULL`, [venue.owner_id]);
    if (!rows.length || !['active','activated'].includes(rows[0].status)) {
      throw forbidden('Compte non validé : les approvisionnements ne sont pas encore ouverts.', 'MERCHANT_NOT_ACTIVATED');
    }
  };
  const ouvrir = async (context, permission) => {
    if (!context.auth) throw unauthorized();
    const venue = await venueFor(context, permission);
    await activation(venue, context);
    return venue;
  };
  const ouvrirReserve = async (context) => {
    if (!context.auth) throw unauthorized();
    const access = context.auth.access;
    const venue = await venues.getVenueOr404(access, context.params.venueId);
    if (!['stock.view','stock.purchase','stock.transfer'].some((permission) => access.can(permission))) {
      throw forbidden('Permission manquante pour consulter la réserve.', 'MISSING_PERMISSION');
    }
    await activation(venue, context);
    return venue;
  };
  const contexteAudit = (context) => ({ actor: actor(context), requestId: context.requestId });

  app.post('/api/venues/:venueId/reserve/:productId/inventory', async context => {
    const venue=await ouvrir(context,'stock.purchase');
    return {data:await procurement.inventorierReserve(venue.id,context.params.productId,context.body||{},contexteAudit(context))};
  });

  app.get('/api/venues/:venueId/suppliers', async (context) => {
    const venue = await ouvrir(context, 'stock.purchase');
    return { data: await procurement.listerFournisseurs(venue.id, { archives: context.query.get('archives') === '1' }) };
  });
  app.post('/api/venues/:venueId/suppliers', async (context) => {
    const venue = await ouvrir(context, 'stock.purchase');
    return { data: await procurement.creerFournisseur(venue.id, context.body || {}, contexteAudit(context)), status: 201 };
  });
  app.patch('/api/venues/:venueId/suppliers/:supplierId', async (context) => {
    const venue = await ouvrir(context, 'stock.purchase');
    return { data: await procurement.modifierFournisseur(venue.id, context.params.supplierId,
      context.body || {}, contexteAudit(context)) };
  });
  app.post('/api/venues/:venueId/suppliers/:supplierId/archive', async (context) => {
    const venue = await ouvrir(context, 'stock.purchase');
    return { data: await procurement.archiverFournisseur(venue.id, context.params.supplierId, contexteAudit(context)) };
  });

  app.get('/api/venues/:venueId/purchase-orders', async (context) => {
    const venue = await ouvrir(context, 'stock.purchase');
    return { data: await procurement.listerBons(venue.id, { limit: context.query.get('limit') || 100 }) };
  });
  app.get('/api/venues/:venueId/purchase-orders/:orderId', async (context) => {
    const venue = await ouvrir(context, 'stock.purchase');
    return { data: await procurement.lireBon(venue.id, context.params.orderId) };
  });
  app.post('/api/venues/:venueId/purchase-orders', async (context) => {
    const venue = await ouvrir(context, 'stock.purchase');
    return { data: await procurement.creerBon(venue.id, context.body || {}, contexteAudit(context)), status: 201 };
  });
  app.post('/api/venues/:venueId/purchase-orders/:orderId/commander', async (context) => {
    const venue = await ouvrir(context, 'stock.purchase');
    return { data: await procurement.marquerCommandee(venue.id, context.params.orderId, contexteAudit(context)) };
  });
  app.post('/api/venues/:venueId/purchase-orders/:orderId/recevoir', async (context) => {
    const venue = await ouvrir(context, 'stock.purchase');
    return { data: await procurement.recevoirBon(venue.id, context.params.orderId,
      context.body || {}, contexteAudit(context)) };
  });
  app.post('/api/venues/:venueId/purchase-orders/:orderId/annuler', async (context) => {
    const venue = await ouvrir(context, 'stock.purchase');
    return { data: await procurement.annulerBon(venue.id, context.params.orderId, contexteAudit(context)) };
  });

  const dateExpense = value => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '') || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,10)!==value) throw badRequest('Date de dépense invalide.');
    return value;
  };
  app.get('/api/venues/:venueId/expenses', async context => {
    const venue=await ouvrir(context,'stock.purchase');
    const today=new Date().toISOString().slice(0,10);
    const from=dateExpense(context.query.get('from') || `${today.slice(0,7)}-01`);
    const to=dateExpense(context.query.get('to') || today);
    if (from>to) throw badRequest('Période invalide.');
    const values=[venue.id,from,to,String(context.query.get('category')||'').trim().slice(0,80)];
    const source=`WITH lignes AS (
      SELECT e.id,e.category,e.description,e.beneficiary,e.amount_xof::numeric AS amount_xof,e.incurred_on,e.created_at,u.display_name AS actor_name,'manual' AS source,NULL::uuid AS purchase_order_id,e.document_reference
      FROM venue_expenses e JOIN users u ON u.id=e.actor_id WHERE e.venue_id=$1
      UNION ALL
      SELECT r.id,'Achats de stock','Réception '||o.reference,s.name,sum(i.quantity::numeric*i.unit_cost_xof),
        (r.received_at AT TIME ZONE 'UTC')::date,r.received_at,COALESCE(u.display_name,''),'receipt',o.id,''
      FROM purchase_receipts r JOIN purchase_orders o ON o.id=r.purchase_order_id AND o.venue_id=r.venue_id
      JOIN venue_suppliers s ON s.id=o.supplier_id AND s.venue_id=o.venue_id
      JOIN purchase_receipt_items i ON i.receipt_id=r.id LEFT JOIN users u ON u.id=r.received_by
      WHERE r.venue_id=$1 GROUP BY r.id,o.id,s.name,u.display_name
      HAVING sum(i.quantity::numeric*i.unit_cost_xof)>0
    ), periode AS (SELECT * FROM lignes WHERE incurred_on BETWEEN $2 AND $3 AND ($4='' OR category=$4))`;
    const [detail,report]=await Promise.all([
      app.pool.query(`${source} SELECT id,category,description,beneficiary,amount_xof::text,incurred_on::text,actor_name,source,purchase_order_id,document_reference FROM periode ORDER BY incurred_on DESC,created_at DESC,id DESC LIMIT 200`,values),
      app.pool.query(`${source} SELECT category,sum(amount_xof)::text AS total_xof,count(*)::int AS count FROM periode GROUP BY category ORDER BY category`,values),
    ]);
    return {data:{rows:detail.rows,totals:report.rows}};
  });
  app.post('/api/venues/:venueId/expenses', async context => {
    const venue=await ouvrir(context,'stock.purchase');
    const b=context.body||{}, category=String(b.category||'').trim(),description=String(b.description||'').trim(),beneficiary=String(b.beneficiary||'').trim();
    if(b.documentReference!=null && typeof b.documentReference!=='string')throw badRequest('Référence du justificatif invalide.');
    const documentReference=(b.documentReference||'').trim();
    if(documentReference.length>200)throw badRequest('La référence du justificatif dépasse 200 caractères.');
    const amount=Number(b.amount),date=dateExpense(b.date),key=String(b.key||'');
    if(!category||category.length>80||!description||description.length>500||beneficiary.length>120||!Number.isInteger(amount)||amount<1||amount>1000000000||! /^(?:[a-f0-9]{8})(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(key))throw badRequest('Vérifiez les champs de la dépense.');
    if (category.toLowerCase() === 'achats de stock') throw badRequest('Les achats de stock sont ajoutés automatiquement lors de la réception.');
    const {rows}=await app.pool.query(`INSERT INTO venue_expenses(venue_id,actor_id,category,description,beneficiary,amount_xof,incurred_on,client_key,document_reference) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
      ON CONFLICT(venue_id,actor_id,client_key) DO UPDATE SET client_key=EXCLUDED.client_key WHERE venue_expenses.category=EXCLUDED.category AND venue_expenses.description=EXCLUDED.description AND venue_expenses.beneficiary=EXCLUDED.beneficiary AND venue_expenses.amount_xof=EXCLUDED.amount_xof AND venue_expenses.incurred_on=EXCLUDED.incurred_on AND venue_expenses.document_reference=EXCLUDED.document_reference RETURNING id`,[venue.id,actor(context).userId,category,description,beneficiary,amount,date,key,documentReference]);
    if(!rows.length)throw conflict('Cette demande d’enregistrement a déjà été utilisée.');
    return {data:rows[0],status:201};
  });

  app.get('/api/venues/:venueId/reserve', async (context) => {
    const venue = await ouvrirReserve(context);
    return { data: await procurement.lireReserve(venue.id) };
  });
  app.get('/api/venues/:venueId/reserve/mouvements', async (context) => {
    const venue = await ouvrirReserve(context);
    return { data: await procurement.lireMouvementsReserve(venue.id, {
      productId: context.query.get('productId') || null, limit: context.query.get('limit') || 100,
    }) };
  });
  app.post('/api/venues/:venueId/reserve/:productId/transferts', async (context) => {
    const venue = await ouvrir(context, 'stock.transfer');
    return { data: await procurement.transfererVersVente(venue.id, context.params.productId,
      context.body || {}, contexteAudit(context)), status: 201 };
  });
}

module.exports = { registerProcurementRoutes };
