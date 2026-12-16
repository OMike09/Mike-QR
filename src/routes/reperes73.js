'use strict';
const {badRequest,forbidden,unauthorized}=require('../http/http');
const codePattern=/^MCH-(HT|BR|RT|ET)[A-Z0-9]{8}$/;
async function auteurCommandePersonnel(context,scan,venues){
 if(context.body?.staffOrder!==true)return null;
 const access=context.auth?.access;
 if(!access)throw unauthorized('Reconnectez-vous pour prendre une commande.');
 const venue=await venues.getVenueOr404(access,scan.venue_id,'orders.create');
 if(!scan.service_point_id||!['bar','restaurant','maquis'].includes(venue.venue_type))throw forbidden('Table ou salon non autorisé.');
 if(venue.is_owner||venue.is_merchant_member||venue.member_role==='venue_manager')return access.userId;
 if(!['waiter','waitress'].includes(venue.member_role))throw forbidden('Compte non autorisé pour cette prise de commande.');
 const r=await context.app.pool.query(`SELECT 1 FROM table_assignments WHERE venue_id=$1 AND service_point_id=$2 AND user_id=$3 AND started_at<=now() AND ended_at IS NULL`,[scan.venue_id,scan.service_point_id,access.userId]);
 if(!r.rowCount)throw forbidden('Cette table ou ce salon ne vous est pas affecté actuellement.','TABLE_NOT_ASSIGNED');
 return access.userId;
}
function registerReperes(app,venues){
 const req=c=>{const q=String(c.query.get('q')||'').trim();if(q.length<2||q.length>100)throw badRequest('Saisissez entre 2 et 100 caractères.');return q;};
 const publicSql=`SELECT v.name,v.city,v.venue_type,v.merchant_lookup_code,q.public_code FROM venues v JOIN users u ON u.id=v.owner_id LEFT JOIN LATERAL(SELECT public_code FROM qr_codes WHERE venue_id=v.id AND kind='venue' AND is_active AND deleted_at IS NULL AND (expires_at IS NULL OR expires_at>now()) ORDER BY created_at DESC LIMIT 1) q ON true WHERE v.deleted_at IS NULL AND v.status='active' AND u.status IN ('active','activated') AND u.deleted_at IS NULL`;
 app.get('/api/public/reperes',async c=>{const q=req(c),code=q.toUpperCase();const exact=code.startsWith('MCH-');if(exact&&!codePattern.test(code))return {data:[]};const r=await app.pool.query(publicSql+` AND (CASE WHEN $2::boolean THEN v.merchant_lookup_code=$1 ELSE strpos(lower(concat_ws(' ',v.name,v.city,v.venue_type)),lower($1))>0 END) ORDER BY v.name LIMIT 20`,[exact?code:q,exact]);return {data:r.rows.map(({name,city,venue_type,merchant_lookup_code,public_code})=>({name,city,type:venue_type,code:merchant_lookup_code,url:public_code?'/q/'+encodeURIComponent(public_code):null}))};});
 app.get('/api/reperes-marchands',async c=>{const access=c.auth?.access;if(!access)throw unauthorized();if(!access.isPlatformAdmin&&!access.can('merchants.view'))throw forbidden();const q=req(c),scope=access.isPlatformAdmin?null:(await venues.listVenues(access)).map(v=>v.id);const r=await app.pool.query(`SELECT id,name,city,venue_type,merchant_lookup_code AS code FROM venues WHERE deleted_at IS NULL AND ($2::uuid[] IS NULL OR id=ANY($2::uuid[])) AND (merchant_lookup_code=upper($1) OR (NOT upper($1) LIKE 'MCH-%' AND strpos(lower(concat_ws(' ',name,city,venue_type)),lower($1))>0)) ORDER BY name LIMIT 20`,[q,scope]);return {data:r.rows};});
 app.get('/api/reperes-marchands/:venueId/equipe',async c=>{const access=c.auth?.access;if(!access)throw unauthorized();if(!access.isPlatformAdmin&&!access.can('merchants.view'))throw forbidden();const v=await venues.getVenueOr404(access,c.params.venueId);const {rows}=await app.pool.query(`SELECT u.display_name AS nom,vm.role_code AS role,vm.employee_code AS numero FROM venue_members vm JOIN users u ON u.id=vm.user_id WHERE vm.venue_id=$1 AND vm.role_code IN ('waiter','waitress') AND vm.status<>'removed' AND u.deleted_at IS NULL ORDER BY u.display_name`,[v.id]);return {data:rows};});
 app.get('/api/venues/:venueId/repere-marchand',async c=>{const v=await venues.getVenueOr404(c.auth?.access,c.params.venueId);const {rows}=await app.pool.query('SELECT merchant_lookup_code AS code FROM venues WHERE id=$1',[v.id]);return {data:rows[0]};});
}
module.exports={auteurCommandePersonnel,registerReperes};
