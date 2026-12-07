'use strict';
const { unauthorized, forbidden, badRequest, notFound, conflict } = require('../http/http');
const { withTransaction } = require('../db/pool');
const { hashPassword, validatePassword } = require('../modules/security/passwords');
const {menuEvents}=require('../modules/client/menu-events');
function registerSupplierAccounts(app,pool,venues,{auth,sessions}){
 const text=(x,n)=>String(x??'').trim().slice(0,n);
 const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
 const access=c=>{if(!c.auth)throw unauthorized();return c.auth.access;};
 const admin=c=>{const a=access(c);if(!a.isPlatformAdmin)throw forbidden('Action réservée au PDG.');return a;};
 const audit=(db,a,id,action)=>db.query(`INSERT INTO audit_log(actor_id,actor_label,action,entity_type,entity_id,summary) VALUES($1,$2,$3::text,'user',$4,$3::text)`,[a.userId,a.displayName,action,id]);
 app.get('/api/admin/supplier-accounts',async c=>{admin(c);return {data:(await pool.query(`SELECT p.*,u.username,u.status FROM supplier_profiles p JOIN users u ON u.id=p.user_id WHERE u.deleted_at IS NULL ORDER BY p.company LIMIT 200`)).rows};});
 app.get('/api/admin/supplier-accounts/options',async c=>{
   admin(c);
   const {rows}=await pool.query(`SELECT s.id,s.name,v.name AS venue_name,l.user_id AS linked_user_id
     FROM venue_suppliers s JOIN venues v ON v.id=s.venue_id LEFT JOIN supplier_account_links l ON l.supplier_id=s.id
     WHERE s.status='active' AND v.deleted_at IS NULL ORDER BY v.name,s.name LIMIT 1000`);
   return {data:rows};
 });
 app.post('/api/admin/supplier-accounts',async c=>{
   const a=admin(c),b=c.body||{}, company=text(b.company,120),contact=text(b.contact,120),username=text(b.username,60).toLowerCase();
   if(!company||!contact||! /^[a-z0-9._-]{3,60}$/.test(username))throw badRequest('Entreprise, contact et identifiant valides obligatoires.');
   const pw=validatePassword(b.password);if(!pw.ok)throw badRequest(pw.message);
   const hash=await hashPassword(b.password);
   try{return {status:201,data:await withTransaction(pool,async db=>{
     const {rows:[u]}=await db.query(`INSERT INTO users(username,display_name,password_hash,status,must_change_password) VALUES($1,$2,$3,'active',true) RETURNING id,username,status`,[username,contact,hash]);
     await db.query(`INSERT INTO user_roles(user_id,role_code,granted_by) VALUES($1,'supplier',$2)`,[u.id,a.userId]);
     await db.query(`INSERT INTO supplier_profiles VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[u.id,company,contact,text(b.phone,32),text(b.whatsapp,32),text(b.address,250),text(b.categories,500),text(b.commercialInfo,1000)]);
     await audit(db,a,u.id,'supplier.created');return u;
   })};}catch(e){if(e.code==='23505')throw conflict('Identifiant déjà utilisé.');throw e;}
 });
 app.put('/api/admin/supplier-accounts/:id/links/:supplierId',async c=>{
   const a=admin(c),{id,supplierId}=c.params;if(!uuid.test(id)||!uuid.test(supplierId))throw badRequest('Identifiant invalide.');
   try{return {data:await withTransaction(pool,async db=>{
     const {rows:[row]}=await db.query(`INSERT INTO supplier_account_links(user_id,supplier_id)
       SELECT p.user_id,s.id FROM supplier_profiles p CROSS JOIN venue_suppliers s JOIN venues v ON v.id=s.venue_id
       WHERE p.user_id=$1 AND s.id=$2 AND s.status='active' AND v.deleted_at IS NULL
       ON CONFLICT(user_id,supplier_id) DO UPDATE SET supplier_id=EXCLUDED.supplier_id RETURNING supplier_id`,[id,supplierId]);
     if(!row)throw notFound('Compte ou fiche fournisseur introuvable.');await audit(db,a,id,'supplier.linked');return row;
   })};}catch(e){if(e.code==='23505')throw conflict('Cette fiche est déjà liée à un autre compte.');throw e;}
 });
 app.put('/api/admin/supplier-accounts/:id/profile',async c=>{
   const a=admin(c),id=c.params.id,b=c.body||{},company=text(b.company,120),contact=text(b.contact,120);
   if(!uuid.test(id)||!company||!contact)throw badRequest('Entreprise et responsable obligatoires.');
   return {data:await withTransaction(pool,async db=>{
     const user=await db.query(`SELECT u.id FROM users u JOIN supplier_profiles p ON p.user_id=u.id WHERE u.id=$1 AND u.deleted_at IS NULL FOR UPDATE OF u`,[id]);
     if(!user.rowCount)throw notFound('Compte fournisseur introuvable.');
     const {rows:[profile]}=await db.query(`UPDATE supplier_profiles SET company=$2,contact=$3,phone=$4,whatsapp=$5,address=$6,categories=$7,commercial_info=$8 WHERE user_id=$1 RETURNING *`,[id,company,contact,text(b.phone,32),text(b.whatsapp,32),text(b.address,250),text(b.categories,500),text(b.commercialInfo,1000)]);
     await db.query('UPDATE users SET display_name=$2 WHERE id=$1',[id,contact]);
     await audit(db,a,id,'supplier.profile_updated');return profile;
   })};
 });
 app.post('/api/admin/supplier-accounts/:id/reset-access',async c=>{
   const a=admin(c),id=c.params.id,password=c.body?.password;
   if(!uuid.test(id))throw badRequest('Identifiant invalide.');
   const validation=validatePassword(password);if(!validation.ok)throw badRequest(validation.message);
   const hash=await hashPassword(password);
   return {data:await withTransaction(pool,async db=>{
     const r=await db.query(`UPDATE users u SET password_hash=$2,must_change_password=true WHERE u.id=$1 AND u.deleted_at IS NULL AND EXISTS(SELECT 1 FROM supplier_profiles p WHERE p.user_id=u.id)`,[id,hash]);
     if(!r.rowCount)throw notFound('Compte fournisseur introuvable.');
     await db.query(`UPDATE sessions SET revoked_at=now(),revoked_reason='supplier_access_reset' WHERE user_id=$1 AND revoked_at IS NULL`,[id]);
     await db.query(`UPDATE one_time_tokens SET used_at=now() WHERE user_id=$1 AND used_at IS NULL`,[id]);
     await audit(db,a,id,'supplier.access_reset');return {reset:true};
   })};
 });
 app.patch('/api/admin/supplier-accounts/:id',async c=>{
   const a=admin(c),id=c.params.id,b=c.body||{};
   if(!uuid.test(id)||!['active','suspended'].includes(b.status))throw badRequest('Statut invalide.');
   return {data:await withTransaction(pool,async db=>{
     const {rows:[row]}=await db.query(`UPDATE users u SET status=$2 WHERE u.id=$1 AND u.deleted_at IS NULL
       AND EXISTS(SELECT 1 FROM supplier_profiles p WHERE p.user_id=u.id) RETURNING u.id,u.status`,[id,b.status]);
     if(!row)throw notFound('Compte fournisseur introuvable.');
     if(b.status==='suspended')await db.query(`UPDATE sessions SET revoked_at=now(),revoked_reason='supplier_suspended' WHERE user_id=$1 AND revoked_at IS NULL`,[id]);
     await audit(db,a,id,b.status==='active'?'supplier.activated':'supplier.suspended');return row;
   })};
 });
 app.patch('/api/venues/:venueId/suppliers/:supplierId/share-reserve',async c=>{
   const a=access(c),{supplierId}=c.params,enabled=c.body?.enabled;
   if(!uuid.test(supplierId)||typeof enabled!=='boolean')throw badRequest('Choix de partage invalide.');
   const venue=await venues.getVenueOr404(a,c.params.venueId,'stock.purchase');
   return {data:await withTransaction(pool,async db=>{
     const {rows:[r]}=await db.query(`UPDATE supplier_account_links l SET share_reserve=$3 FROM venue_suppliers s WHERE l.supplier_id=s.id AND s.id=$1 AND s.venue_id=$2 AND s.status='active' RETURNING l.share_reserve`,[supplierId,venue.id,enabled]);
     if(!r)throw notFound('Fiche fournisseur liée introuvable.');
     await audit(db,a,supplierId,enabled?'supplier.reserve_shared':'supplier.reserve_hidden');return r;
   })};
 });
 const diffuser=menuEvents(pool);
 app.get('/api/supplier/events',async c=>{
  const verifier=async()=>{const a=(await auth.authenticate(c.cookies[sessions.COOKIE]))?.access;if(!a)throw unauthorized();if(a.mustChangePassword||!a.roles.includes('supplier'))throw forbidden();return a.userId;};
  const id=await verifier();await diffuser('fournisseur:'+id,c.res,async()=>{if(await verifier()!==id)throw unauthorized();});return {streamed:true};
 });
 app.get('/api/supplier/dashboard',async c=>{
   const a=access(c);if(!a.roles.includes('supplier'))throw forbidden('Compte fournisseur requis.');
   c.res.setHeader('Cache-Control','no-store');
   const {rows:[profile]}=await pool.query('SELECT company,contact FROM supplier_profiles WHERE user_id=$1',[a.userId]);if(!profile)throw notFound('Profil introuvable.');
   const {rows:deliveries}=await pool.query(`SELECT r.id,v.name AS venue_name,o.reference,r.received_at,
     json_agg(json_build_object('name',p.name,'quantity',i.quantity) ORDER BY p.name) AS items
     FROM supplier_account_links l JOIN venue_suppliers s ON s.id=l.supplier_id AND s.status='active'
     JOIN venues v ON v.id=s.venue_id AND v.deleted_at IS NULL JOIN purchase_orders o ON o.venue_id=v.id AND o.supplier_id=s.id
     JOIN purchase_receipts r ON r.purchase_order_id=o.id AND r.venue_id=v.id JOIN purchase_receipt_items i ON i.receipt_id=r.id
     JOIN products p ON p.id=i.product_id AND p.venue_id=v.id WHERE l.user_id=$1 GROUP BY r.id,v.id,o.id ORDER BY r.received_at DESC LIMIT 200`,[a.userId]);
   const {rows:sharedReserve}=await pool.query(`SELECT v.id AS venue_id,v.name AS venue_name,p.id AS product_id,p.name,rs.quantity
     FROM supplier_account_links l JOIN venue_suppliers s ON s.id=l.supplier_id AND s.status='active'
     JOIN venues v ON v.id=s.venue_id AND v.deleted_at IS NULL JOIN reserve_stock rs ON rs.venue_id=v.id
     JOIN products p ON p.id=rs.product_id AND p.venue_id=v.id AND p.deleted_at IS NULL
     WHERE l.user_id=$1 AND l.share_reserve AND EXISTS(
       SELECT 1 FROM purchase_orders o JOIN purchase_receipts r ON r.purchase_order_id=o.id AND r.venue_id=o.venue_id
       JOIN purchase_receipt_items i ON i.receipt_id=r.id WHERE o.venue_id=v.id AND o.supplier_id=s.id AND i.product_id=p.id)
     ORDER BY v.name,p.name LIMIT 200`,[a.userId]);
   return {data:{profile,deliveries,sharedReserve}};
 });
}
module.exports={registerSupplierAccounts};
