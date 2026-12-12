'use strict';
const { unauthorized, badRequest, notFound, conflict } = require('../http/http');
const { smallImage } = require('../modules/media/small-image');
const {portefeuille,memePaysLieu}=require('../modules/admin/merchant-scope');
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
// Un gestionnaire de plateforme est borné au propriétaire qui lui est attribué,
// même si un ancien rattachement comme membre subsiste ailleurs.
const scope = (user,v) => `(NOT EXISTS(SELECT 1 FROM user_roles g WHERE g.user_id=${user} AND g.role_code='platform_manager') OR EXISTS(SELECT 1 FROM users g WHERE g.id=${user} AND g.is_platform_admin) OR EXISTS(SELECT 1 FROM users o WHERE o.id=${v}.owner_id AND ${portefeuille('o',user)} ${memePaysLieu(v,'o')} AND o.deleted_at IS NULL))`;
const eligible = (user, venue) => `EXISTS(SELECT 1 FROM users mu WHERE mu.id=${user} AND mu.deleted_at IS NULL AND mu.status IN ('active','activated') AND ${scope(user,venue)} AND (mu.is_platform_admin OR ${venue}.owner_id=mu.id OR EXISTS(SELECT 1 FROM users o JOIN user_roles g ON g.user_id=mu.id AND g.role_code='platform_manager' WHERE o.id=${venue}.owner_id AND ${portefeuille('o','mu.id')} ${memePaysLieu(venue,'o')} AND o.deleted_at IS NULL) OR EXISTS(SELECT 1 FROM venue_merchant_accounts ma WHERE ma.venue_id=${venue}.id AND ma.user_id=mu.id AND ma.status='active') OR EXISTS(SELECT 1 FROM venue_members vm WHERE vm.venue_id=${venue}.id AND vm.user_id=mu.id AND vm.status='active' AND vm.role_code IN ('venue_manager','platform_manager'))))`;
const supplierRole = user => `EXISTS(SELECT 1 FROM user_roles mr WHERE mr.user_id=${user} AND mr.role_code='supplier')`;
const supplierLinked = (user,v) => `EXISTS(SELECT 1 FROM supplier_account_links ml JOIN venue_suppliers ms ON ms.id=ml.supplier_id JOIN users su ON su.id=ml.user_id WHERE ml.user_id=${user} AND ms.venue_id=${v}.id AND ms.status='active' AND su.deleted_at IS NULL AND su.status='active')`;
const merchant = (user,v) => `(${eligible(user,v)} AND (${v}.owner_id=${user} OR EXISTS(SELECT 1 FROM venue_merchant_accounts mm WHERE mm.user_id=${user} AND mm.venue_id=${v}.id AND mm.status='active'))) `;
const staff = (user,v) => `EXISTS(SELECT 1 FROM venue_members st JOIN users su ON su.id=st.user_id WHERE st.venue_id=${v}.id AND st.user_id=${user} AND st.status='active' AND st.role_code IN ('waiter','waitress','hotel_employee') AND su.deleted_at IS NULL AND su.status IN ('active','activated'))`;
const pdg = user => `EXISTS(SELECT 1 FROM users pa WHERE pa.id=${user} AND pa.is_platform_admin AND pa.deleted_at IS NULL AND pa.status IN ('active','activated'))`;
const supplierPartner = (user,v) => `(${merchant(user,v)} OR ${pdg(user)})`;
const pair = (a,b,v) => `(${scope(a,v)} AND ${scope(b,v)} AND ((NOT ${supplierRole(a)} AND NOT ${supplierRole(b)} AND ((${eligible(a,v)} AND (${eligible(b,v)} OR ${staff(b,v)})) OR (${staff(a,v)} AND (${eligible(b,v)} OR ${staff(b,v)})))) OR (${supplierRole(a)} AND NOT ${supplierRole(b)} AND ${supplierLinked(a,v)} AND ${supplierPartner(b,v)}) OR (${supplierRole(b)} AND NOT ${supplierRole(a)} AND ${supplierLinked(b,v)} AND ${supplierPartner(a,v)})))`;

const platformManager = (user,v) => `EXISTS(SELECT 1 FROM users g JOIN user_roles gr ON gr.user_id=g.id AND gr.role_code='platform_manager' JOIN users o ON o.id=${v}.owner_id WHERE g.id=${user} AND g.deleted_at IS NULL AND g.status IN ('active','activated') AND ${portefeuille('o',user)} ${memePaysLieu(v,'o')} AND o.deleted_at IS NULL)`;
const sendPair = (a,b,v) => `(${pair(a,b,v)} AND (NOT ${merchant(a,v)} OR ${pdg(b)} OR ${platformManager(b,v)}))`;

function registerMessages(app,pool,{auth,sessions,maintenance}){
 const actor=c=>{if(!c.auth||c.auth.access.mustChangePassword)throw unauthorized();c.res.setHeader('Cache-Control','no-store');return c.auth.access.userId;};
 const visible=`v.deleted_at IS NULL AND (m.sender_id=$1 OR m.recipient_id=$1) AND ${pair('m.sender_id','m.recipient_id','v')}`;
 app.get('/api/messages/contacts',async c=>{
   const id=actor(c); const venue=c.query.get('venue');
   if(venue && !uuid.test(venue)) throw badRequest('Établissement invalide.');
   const {rows}=await pool.query(`SELECT v.id,v.name FROM venues v WHERE v.deleted_at IS NULL AND ${scope('$1','v')} AND ((${supplierRole('$1')} AND ${supplierLinked('$1','v')}) OR (NOT ${supplierRole('$1')} AND (${eligible('$1','v')} OR ${staff('$1','v')}))) ORDER BY v.name LIMIT 200`,[id]);
   if(!venue)return {data:{venues:rows,contacts:[]}};
   if(!rows.some(v=>v.id===venue))throw notFound('Établissement introuvable.');
   const contacts=await pool.query(`SELECT u.id,u.display_name FROM venues v JOIN users u ON u.id<>$1 WHERE v.id=$2 AND v.deleted_at IS NULL AND ${sendPair('$1','u.id','v')} ORDER BY u.display_name LIMIT 200`,[id,venue]);
   return {data:{venues:rows,contacts:contacts.rows}};
 });
 app.get('/api/messages',async c=>{
   const id=actor(c);const box=c.query.get('box');const q=(c.query.get('q')||'').trim().slice(0,120);
   const peer=c.query.get('peer')||null;const venue=c.query.get('venue')||null;
   const limit=peer&&venue?Math.max(1,Math.min(500,parseInt(c.query.get('limit'),10)||50)):100;
   if ([peer,venue].some(x=>x&&!uuid.test(x))) throw badRequest('Filtre invalide.');
   const {rows}=await pool.query(`SELECT m.id,m.venue_id,m.sender_id,m.recipient_id,m.body,(m.image<>'') AS has_image,m.created_at,m.read_at,(m.recipient_id=$1) AS recu,v.name AS venue_name,s.display_name AS sender_name,r.display_name AS recipient_name FROM internal_messages m JOIN venues v ON v.id=m.venue_id JOIN users s ON s.id=m.sender_id JOIN users r ON r.id=m.recipient_id WHERE ${visible} AND ($2='' OR strpos(lower(m.body),lower($2))>0) AND ($3::uuid IS NULL OR $3 IN (m.sender_id,m.recipient_id)) AND ($4::uuid IS NULL OR v.id=$4) AND ($5='' OR ($5='inbox' AND m.recipient_id=$1) OR ($5='sent' AND m.sender_id=$1)) ORDER BY m.created_at DESC,m.id DESC LIMIT $6`,[id,q,peer,venue,['inbox','sent'].includes(box)?box:'',limit]);
   return {data:rows};
 });
 // Le contexte établissement reste obligatoire même lorsque le correspondant est identique.
 app.get('/api/messages/conversations',async c=>{
   const id=actor(c),q=(c.query.get('q')||'').trim().slice(0,120);
   const {rows}=await pool.query(`WITH accessible AS (
      SELECT m.id,m.venue_id,v.name AS venue_name,m.body,m.created_at,m.recipient_id,m.read_at,
        CASE WHEN m.sender_id=$1 THEN m.recipient_id ELSE m.sender_id END AS peer_id
      FROM internal_messages m JOIN venues v ON v.id=m.venue_id WHERE ${visible}
    ), ranked AS (
      SELECT x.*,row_number() OVER thread AS position,
        count(*) FILTER(WHERE recipient_id=$1 AND read_at IS NULL) OVER(PARTITION BY venue_id,peer_id)::int AS unread
      FROM accessible x WINDOW thread AS (PARTITION BY venue_id,peer_id ORDER BY created_at DESC,id DESC)
    ) SELECT r.venue_id,r.venue_name,r.peer_id,u.display_name AS peer_name,r.body AS preview,r.created_at,r.unread
    FROM ranked r JOIN users u ON u.id=r.peer_id WHERE r.position=1 AND ($2='' OR strpos(lower(u.display_name),lower($2))>0)
    ORDER BY r.created_at DESC,r.id DESC LIMIT 100`,[id,q]);
   return {data:rows};
 });
 app.post('/api/messages/conversations/read',async c=>{
   const id=actor(c),{peerId,venueId}=c.body||{};
   if(!uuid.test(peerId||'')||!uuid.test(venueId||''))throw badRequest('Conversation invalide.');
   const {rowCount}=await pool.query(`UPDATE internal_messages m SET read_at=now() FROM venues v
     WHERE v.id=m.venue_id AND ${visible} AND m.recipient_id=$1 AND m.sender_id=$2 AND m.venue_id=$3 AND m.read_at IS NULL`,[id,peerId,venueId]);
   return {data:{updated:rowCount}};
 });
 app.get('/api/messages/events',async c=>{
   const id=actor(c),res=c.res;
   res.setHeader('Content-Type','text/event-stream; charset=utf-8');
   res.setHeader('Cache-Control','no-store, no-transform');
   res.setHeader('X-Accel-Buffering','no');
   res.write('retry: 4000\n\n');
   let stopped=false,busy=false,previous='',timer,expiry;
   const close=()=>{stopped=true;clearInterval(timer);clearTimeout(expiry);};
   res.on('close',close);
   async function tick(){
     if(stopped||busy)return;busy=true;
     try{
       const live=await auth.authenticate(c.cookies[sessions.COOKIE]);
       if(!live||live.access.userId!==id||live.access.mustChangePassword || (!live.access.can('maintenance.manage') && await maintenance.pourRequete({userId:id,roles:live.access.roles,venueId:live.session?.venue_id,blockingOnly:true}))) {res.end();close();return;}
       const {rows:[state]}=await pool.query(`SELECT count(*)::int AS total,count(*) FILTER(WHERE m.recipient_id=$1 AND m.read_at IS NULL)::int AS unread,max(m.created_at) AS latest,max(m.read_at) AS last_read FROM internal_messages m JOIN venues v ON v.id=m.venue_id WHERE ${visible}`,[id]);
       if(stopped)return;
       const next=JSON.stringify(state);
       if(next!==previous){previous=next;res.write(`event: change\ndata: ${JSON.stringify({count:state.unread})}\n\n`);}else res.write(': heartbeat\n\n');
     }catch{if(!stopped)res.end();close();}finally{busy=false;}
   }
   timer=setInterval(tick,3000);timer.unref?.();expiry=setTimeout(()=>{res.end();close();},540000);expiry.unref?.();void tick();
   return {streamed:true};
 });
 app.get('/api/messages/unread',async c=>{
   const {rows}=await pool.query(`SELECT count(*)::int AS count FROM internal_messages m JOIN venues v ON v.id=m.venue_id WHERE ${visible} AND m.recipient_id=$1 AND m.read_at IS NULL`,[actor(c)]);
   return {data:rows[0]};
 });
 app.get('/api/messages/:id/image',async c=>{
   const id=actor(c);if(!uuid.test(c.params.id))throw badRequest('Message invalide.');
   const {rows:[row]}=await pool.query(`SELECT m.image FROM internal_messages m JOIN venues v ON v.id=m.venue_id WHERE ${visible} AND m.id=$2 AND m.image<>''`,[id,c.params.id]);
   if(!row)throw notFound('Image introuvable.');
   const parts=/^data:(image\/(?:png|jpeg|webp));base64,(.+)$/.exec(row.image);
   if(!parts)throw notFound('Image introuvable.');
   c.res.setHeader('X-Content-Type-Options','nosniff');
   c.res.setHeader('Content-Type',parts[1]);c.res.end(Buffer.from(parts[2],'base64'));return {streamed:true};
 });
 app.post('/api/messages',async c=>{
   const id=actor(c);const {venueId,recipientId,key}=c.body||{};const image=smallImage(c.body?.image);const body=String(c.body?.body??'').trim()||(image?'Image jointe':'');
   if(c.body?.image&&!image)throw badRequest('Image invalide : PNG, JPEG ou WebP, 100 ko maximum.');
   if(![venueId,recipientId,key].every(x=>uuid.test(x))||id===recipientId||!body||body.length>4000)throw badRequest('Vérifiez le destinataire et le message.');
   const {rows}=await pool.query(`INSERT INTO internal_messages(venue_id,sender_id,recipient_id,body,client_key,image) SELECT v.id,$1,$2,$4,$5,$6 FROM venues v WHERE v.id=$3 AND v.deleted_at IS NULL AND ${sendPair('$1','$2','v')} ON CONFLICT(sender_id,client_key) DO UPDATE SET client_key=EXCLUDED.client_key WHERE internal_messages.venue_id=EXCLUDED.venue_id AND internal_messages.recipient_id=EXCLUDED.recipient_id AND internal_messages.body=EXCLUDED.body AND internal_messages.image=EXCLUDED.image RETURNING id,created_at`,[id,recipientId,venueId,body,key,image]);
   if(!rows.length){const hit=await pool.query('SELECT 1 FROM internal_messages WHERE sender_id=$1 AND client_key=$2',[id,key]);if(hit.rowCount)throw conflict('Clé de message déjà utilisée.');throw notFound('Correspondant indisponible pour cet établissement.');}
   return {data:rows[0]};
 });
 app.post('/api/messages/:id/read',async c=>{
   const id=actor(c);if(!uuid.test(c.params.id))throw badRequest('Message invalide.');
   const {rows}=await pool.query(`UPDATE internal_messages m SET read_at=COALESCE(m.read_at,now()) FROM venues v WHERE v.id=m.venue_id AND ${visible} AND m.recipient_id=$1 AND m.id=$2 RETURNING m.read_at`,[id,c.params.id]);
   if(!rows.length)throw notFound('Message introuvable.');return {data:rows[0]};
 });
}
module.exports={registerMessages};
