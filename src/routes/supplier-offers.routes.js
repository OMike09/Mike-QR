'use strict';
const { unauthorized, forbidden, badRequest, notFound, conflict }=require('../http/http');
const { withTransaction }=require('../db/pool');
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const str=(v,n)=>String(v??'').trim().slice(0,n);
const today=()=>new Date().toISOString().slice(0,10);
const date=v=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(v||'')||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v)throw badRequest('Date invalide.');return v;};
const integer=(v,min,max)=>{if(v==null||String(v).trim()===''||!Number.isInteger(Number(v))||Number(v)<min||Number(v)>max)throw badRequest('Quantité ou coût invalide.');return Number(v);};
const state=`CASE WHEN o.status='selected' AND p.status='received' THEN 'delivered' WHEN o.status='selected' AND p.status IN ('ordered','partial') THEN 'in_delivery' WHEN o.status='selected' AND p.status='cancelled' THEN 'cancelled' WHEN o.status='published' AND EXISTS(SELECT 1 FROM supplier_offer_replies r WHERE r.offer_id=o.id) THEN 'replied' ELSE o.status END`;
function registerSupplierOffers(app,pool,venues){
 const access=c=>{if(!c.auth)throw unauthorized();c.res.setHeader('Cache-Control','no-store');return c.auth.access;};
 const merchant=async c=>{const a=access(c),v=await venues.getVenueOr404(a,c.params.venueId,'stock.purchase');return {a,v};};
 const supplier=c=>{const a=access(c);if(!a.roles.includes('supplier'))throw forbidden('Compte fournisseur requis.');return a;};
 const audit=(db,a,venue,id,action)=>db.query(`INSERT INTO audit_log(venue_id,actor_id,actor_label,action,entity_type,entity_id,summary) VALUES($1,$2,$3,$4::text,'supplier_offer',$5,$4::text)`,[venue,a.userId,a.displayName,action,id]);
 const base='/api/venues/:venueId/supplier-offers';
 app.get(base,async c=>{const {v}=await merchant(c);return {data:(await pool.query(`SELECT o.*,pr.name AS product_name,${state} AS effective_status,
   (SELECT COALESCE(json_agg(json_build_object('id',r.id,'supplier_name',s.name,'quantity',r.quantity,'unit_cost_xof',r.unit_cost_xof,'delivery_on',r.delivery_on,'note',r.note) ORDER BY r.updated_at),'[]'::json) FROM supplier_offer_replies r JOIN venue_suppliers s ON s.id=r.supplier_id WHERE r.offer_id=o.id) AS replies
   FROM supplier_offers o JOIN products pr ON pr.id=o.product_id LEFT JOIN purchase_orders p ON p.id=o.purchase_order_id WHERE o.venue_id=$1 ORDER BY o.created_at DESC LIMIT 100`,[v.id])).rows};});
 app.post(base,async c=>{const {a,v}=await merchant(c);const b=c.body||{},delivery=date(b.deliveryOn),deadline=date(b.deadline),place=str(b.place,200);
   if(!uuid.test(b.productId)||!place||deadline<today()||delivery<deadline)throw badRequest('Produit, lieu ou échéance invalide.');
   const quantity=integer(b.quantity,1,100000),price=b.price===''||b.price==null?null:integer(b.price,0,1000000000);
   return {status:201,data:await withTransaction(pool,async db=>{const {rows:[r]}=await db.query(`INSERT INTO supplier_offers(venue_id,product_id,quantity,target_price,delivery_place,details,delivery_on,deadline,status,created_by)
     SELECT $1,id,$3,$4,$5,$6,$7,$8,$9,$10 FROM products WHERE id=$2 AND venue_id=$1 AND track_stock AND deleted_at IS NULL RETURNING id,status`,[v.id,b.productId,quantity,price,place,str(b.details,2000),delivery,deadline,b.publish===true?'published':'draft',a.userId]);if(!r)throw notFound('Produit suivi introuvable.');await audit(db,a,v.id,r.id,'supplier_offer.created');return r;})};
 });
 app.patch(`${base}/:id`,async c=>{const {a,v}=await merchant(c);const status=c.body?.status;if(!uuid.test(c.params.id)||!['published','cancelled','closed'].includes(status))throw badRequest('Transition invalide.');
   return {data:await withTransaction(pool,async db=>{const {rows:[r]}=await db.query(`UPDATE supplier_offers o SET status=$3::text WHERE id=$1 AND venue_id=$2 AND (($3='published' AND status='draft' AND deadline>=CURRENT_DATE) OR ($3='cancelled' AND status IN ('draft','published')) OR ($3='closed' AND status='selected' AND EXISTS(SELECT 1 FROM purchase_orders p WHERE p.id=o.purchase_order_id AND p.status='received'))) RETURNING id,status`,[c.params.id,v.id,status]);if(!r)throw conflict('Transition indisponible.');await audit(db,a,v.id,r.id,'supplier_offer.status');return r;})};
 });
 app.get('/api/supplier/offers',async c=>{const a=supplier(c);return {data:(await pool.query(`SELECT o.id,o.quantity,o.target_price,o.delivery_place,o.details,o.delivery_on,o.deadline,pr.name AS product_name,v.name AS venue_name,${state} AS effective_status,r.id AS reply_id
   FROM supplier_offers o JOIN venues v ON v.id=o.venue_id AND v.deleted_at IS NULL JOIN products pr ON pr.id=o.product_id LEFT JOIN purchase_orders p ON p.id=o.purchase_order_id LEFT JOIN supplier_offer_replies r ON r.offer_id=o.id AND r.user_id=$1
   WHERE ((o.status='published' AND o.deadline>=CURRENT_DATE) OR p.supplier_id=r.supplier_id)
   AND EXISTS(SELECT 1 FROM supplier_account_links l JOIN venue_suppliers s ON s.id=l.supplier_id WHERE l.user_id=$1 AND s.venue_id=o.venue_id AND s.status='active' AND (o.status='published' OR s.id=p.supplier_id)) ORDER BY o.created_at DESC LIMIT 100`,[a.userId])).rows};});
 app.post('/api/supplier/offers/:id/reply',async c=>{const a=supplier(c),b=c.body||{},id=c.params.id;if(!uuid.test(id))throw badRequest('Offre invalide.');const delivery=date(b.deliveryOn);if(delivery<today())throw badRequest('Date de livraison passée.');
   return {data:await withTransaction(pool,async db=>{const {rows:[o]}=await db.query(`SELECT o.venue_id,s.id AS supplier_id FROM supplier_offers o JOIN venues v ON v.id=o.venue_id AND v.deleted_at IS NULL JOIN venue_suppliers s ON s.venue_id=o.venue_id AND s.status='active' JOIN supplier_account_links l ON l.supplier_id=s.id AND l.user_id=$2 WHERE o.id=$1 AND o.status='published' AND o.deadline>=CURRENT_DATE ORDER BY s.id LIMIT 1 FOR UPDATE OF o`,[id,a.userId]);if(!o)throw notFound('Offre indisponible.');
     const {rows:[r]}=await db.query(`INSERT INTO supplier_offer_replies(offer_id,supplier_id,user_id,quantity,unit_cost_xof,delivery_on,note) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(offer_id,user_id) DO UPDATE SET supplier_id=EXCLUDED.supplier_id,quantity=EXCLUDED.quantity,unit_cost_xof=EXCLUDED.unit_cost_xof,delivery_on=EXCLUDED.delivery_on,note=EXCLUDED.note,updated_at=now() RETURNING id`,[id,o.supplier_id,a.userId,integer(b.quantity,1,100000),integer(b.price,0,1000000000),delivery,str(b.note,1000)]);
     await audit(db,a,o.venue_id,id,'supplier_offer.replied');return r;})};
 });
 app.post(`${base}/:id/select`,async c=>{const {a,v}=await merchant(c);const id=c.params.id,reply=c.body?.replyId;if(!uuid.test(id)||!uuid.test(reply))throw badRequest('Proposition invalide.');
   return {data:await withTransaction(pool,async db=>{const {rows:[o]}=await db.query(`SELECT o.id,o.product_id,r.supplier_id,r.quantity,r.unit_cost_xof,r.delivery_on FROM supplier_offers o JOIN supplier_offer_replies r ON r.offer_id=o.id AND r.id=$3 JOIN venue_suppliers s ON s.id=r.supplier_id AND s.venue_id=o.venue_id AND s.status='active' JOIN supplier_account_links l ON l.supplier_id=s.id AND l.user_id=r.user_id JOIN users u ON u.id=l.user_id AND u.status='active' AND u.deleted_at IS NULL JOIN products p ON p.id=o.product_id AND p.venue_id=o.venue_id AND p.track_stock AND p.deleted_at IS NULL WHERE o.id=$1 AND o.venue_id=$2 AND o.status='published' AND r.delivery_on>=CURRENT_DATE FOR UPDATE OF o,s,p`,[id,v.id,reply]);if(!o)throw conflict('La proposition ne peut plus être retenue.');
     const {rows:[order]}=await db.query(`INSERT INTO purchase_orders(venue_id,supplier_id,status,reference,notes,created_by,ordered_at) VALUES($1,$2,'ordered',$3,$4,$5,now()) RETURNING id`,[v.id,o.supplier_id,`OFFRE-${id}`,`Livraison proposée : ${String(o.delivery_on).slice(0,15)}`,a.userId]);
     await db.query(`INSERT INTO purchase_order_items(purchase_order_id,product_id,quantity_ordered,unit_cost_xof) VALUES($1,$2,$3,$4)`,[order.id,o.product_id,o.quantity,o.unit_cost_xof]);await db.query(`UPDATE supplier_offers SET status='selected',purchase_order_id=$2 WHERE id=$1`,[id,order.id]);await audit(db,a,v.id,id,'supplier_offer.selected');return {purchaseOrderId:order.id};})};
 });
}
module.exports={registerSupplierOffers};
