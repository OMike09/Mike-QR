'use strict';
const webpush=require('web-push');
const {randomBytes,createHash}=require('node:crypto');
const DEVICE_COOKIE='md_push_device';
const deviceHash=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{43}$/.test(value)?createHash('sha256').update(value).digest('hex'):null;
async function revokePushDevice(pool,token){const hash=deviceHash(token);if(hash)await pool.query('DELETE FROM order_push_subscriptions WHERE device_hash=$1',[hash]);}
const {loadUserAccess}=require('../permissions/service');
const {createVenueService}=require('../venues/service');
const {createMaintenanceService}=require('../admin/maintenance');
const {badRequest,unauthorized,forbidden,conflict}=require('../../http/http');
const {manager,lieux}=require('../admin/merchant-scope');
const {withTransaction}=require('../../db/pool');
const exact=new Set(['fcm.googleapis.com','updates.push.services.mozilla.com','web.push.apple.com','wns2-par02p.notify.windows.com']);
function endpointValide(value){
 try{const u=new URL(value);return typeof value==='string'&&value.length<=2048&&u.protocol==='https:'&&!u.port&&!u.username&&!u.password&&!u.hash&&u.pathname.length>1&&
   (exact.has(u.hostname)||u.hostname.endsWith('.push.apple.com')||u.hostname.endsWith('.notify.windows.com'));}catch{return false;}
}
function cle(value,size){return typeof value==='string'&&/^[A-Za-z0-9_-]+$/.test(value)&&Buffer.from(value,'base64url').length===size;}
function configPush(env=process.env){
 const subject=env.WEB_PUSH_SUBJECT,publicKey=env.WEB_PUSH_PUBLIC_KEY,privateKey=env.WEB_PUSH_PRIVATE_KEY;
 if(!subject&&!publicKey&&!privateKey)return null;
 if(!/^mailto:[^\s@]+@[^\s@]+$|^https:\/\//.test(subject||'')||!cle(publicKey,65)||!cle(privateKey,32))throw Error('Configuration WEB_PUSH incomplète ou invalide.');
 return {subject,publicKey,privateKey};
}
async function hotelAccess(pool,venues,a,id){
 if(a.mustChangePassword)return null;
 let v;try{v=await venues.getVenueOr404(a,id);}catch(e){if([403,404].includes(e.status))return null;throw e;}
 if(!v.owner_activated||v.status!=='active'||!(v.is_owner||(!a.isPlatformAdmin&&!manager(a)&&v.member_role&&v.member_permissions?.['hotel.reservations']===true)))return null;
 return (await pool.query('SELECT 1 FROM hotel_activities WHERE venue_id=$1 AND suspended_at IS NULL',[id])).rowCount?v:null;
}
function registerOrderPush(app,pool,venues,config=configPush()){
 const actor=c=>{if(!c.auth)throw unauthorized();c.res.setHeader('Cache-Control','no-store');return c.auth.access;};
 async function scoped(c){const a=actor(c);if(a.mustChangePassword||!a.can('orders.view'))throw forbidden('Accès aux commandes requis.');const v=await venues.getVenueOr404(a,c.params.venueId,'orders.view');return {a,v};}
 app.get('/api/venues/:venueId/order-notifications',async c=>{const {a,v}=await scoped(c);const {rows:[r]}=await pool.query(`SELECT count(*)::int AS count,clock_timestamp() AS cutoff FROM orders o WHERE o.venue_id=$1 AND o.status='pending' AND NOT EXISTS(SELECT 1 FROM order_notification_reads r WHERE r.user_id=$2 AND r.order_id=o.id)`,[v.id,a.userId]);return {data:r};});
 app.post('/api/venues/:venueId/order-notifications/read',async c=>{const {a,v}=await scoped(c);const cutoff=c.body?.cutoff;if(typeof cutoff!=='string'||!Number.isFinite(Date.parse(cutoff)))throw badRequest('Repère de lecture invalide.');await pool.query(`INSERT INTO order_notification_reads(user_id,order_id) SELECT $2,id FROM orders WHERE venue_id=$1 AND status='pending' AND created_at<=least($3::timestamptz,now()) ON CONFLICT DO NOTHING`,[v.id,a.userId,cutoff]);return {data:{ok:true}};});
 app.get('/api/order-push/config',async c=>{const a=actor(c);const active=config ? (await pool.query(`SELECT p.venue_id FROM order_push_subscriptions p WHERE p.orders_enabled AND p.session_id=$1 AND ${lieux('p.venue_id','$2')} LIMIT 1`,[c.auth.session.id,manager(a)])).rows[0] : null;return {data:{publicKey:config?.publicKey||null,venueId:active?.venue_id||null}};});
 const hotelPath='/api/venues/:venueId/hotel/reservation-push';
 app.get(hotelPath,async c=>{const a=actor(c),v=await hotelAccess(pool,venues,a,c.params.venueId);if(!v)throw forbidden('Accès aux réservations requis.');const {rowCount}=await pool.query('SELECT 1 FROM order_push_subscriptions WHERE session_id=$1 AND venue_id=$2 AND hotel_enabled',[c.auth.session.id,v.id]);return {data:{publicKey:config?.publicKey||null,enabled:Boolean(rowCount)}};});
 const subscribe=hotel=>async c=>{
   const a=actor(c);if(!config)throw conflict('Notifications système non configurées.');
   const venue=hotel?await hotelAccess(pool,venues,a,c.params.venueId):await scoped(c).then(x=>x.v);
   if(!venue)throw forbidden('Accès aux réservations requis.');
   const {endpoint,keys}=c.body||{};
   if(!endpointValide(endpoint)||!cle(keys?.p256dh,65)||!cle(keys?.auth,16)||Buffer.from(keys.p256dh,'base64url')[0]!==4)throw badRequest('Abonnement Web Push invalide.');
   const currentDevice=c.cookies?.[DEVICE_COOKIE];const device=deviceHash(currentDevice)?currentDevice:randomBytes(32).toString('base64url');
   await withTransaction(pool,async db=>{
     const sessionId=c.auth.session.id;
     const {rowCount}=await db.query('SELECT id FROM sessions WHERE id=$1 AND revoked_at IS NULL FOR UPDATE',[sessionId]);if(!rowCount)throw unauthorized();
     const {rows:[row]}=await db.query(`INSERT INTO order_push_subscriptions AS p(endpoint,session_id,venue_id,keys,orders_enabled,hotel_enabled,device_hash) VALUES($1,$2,$3,$4,NOT $5::boolean,$5,$6)
       ON CONFLICT(endpoint) DO UPDATE SET session_id=EXCLUDED.session_id,venue_id=EXCLUDED.venue_id,keys=EXCLUDED.keys,device_hash=EXCLUDED.device_hash,
       orders_enabled=EXCLUDED.orders_enabled OR (p.session_id=$2 AND p.venue_id=$3 AND p.orders_enabled),
       hotel_enabled=EXCLUDED.hotel_enabled OR (p.session_id=$2 AND p.venue_id=$3 AND p.hotel_enabled),
       hotel_since=CASE WHEN p.session_id=$2 AND p.venue_id=$3 AND p.hotel_enabled THEN p.hotel_since ELSE now() END,
       last_hotel_at=CASE WHEN p.session_id=$2 AND p.venue_id=$3 AND p.hotel_enabled THEN p.last_hotel_at ELSE NULL END,
       last_count=CASE WHEN p.session_id=$2 AND p.venue_id=$3 AND p.orders_enabled THEN p.last_count ELSE NULL END,
       last_order_id=CASE WHEN p.session_id=$2 AND p.venue_id=$3 AND p.orders_enabled THEN p.last_order_id ELSE NULL END,
       last_order_at=CASE WHEN p.session_id=$2 AND p.venue_id=$3 AND p.orders_enabled THEN p.last_order_at ELSE NULL END,checked_at='-infinity'
       WHERE p.session_id=EXCLUDED.session_id OR NOT EXISTS(SELECT 1 FROM sessions s WHERE s.id=p.session_id AND s.revoked_at IS NULL AND s.idle_expires_at>now() AND s.absolute_expires_at>now()) RETURNING endpoint`,[endpoint,sessionId,venue.id,{p256dh:keys.p256dh,auth:keys.auth},hotel,deviceHash(device)]);
     if(!row)throw conflict('Abonnement déjà actif dans une autre session.');
     await db.query(`DELETE FROM order_push_subscriptions WHERE session_id=$1 AND endpoint<>$2`,[sessionId,endpoint]);
   });c.setCookie(DEVICE_COOKIE,device,{httpOnly:true,secure:true,sameSite:'Strict',path:'/',maxAge:86400*30});return {data:{enabled:true}};
 };
 app.post('/api/venues/:venueId/order-push',subscribe(false));app.post(hotelPath,subscribe(true));
 app.delete(hotelPath,async c=>{actor(c);await pool.query('UPDATE order_push_subscriptions SET hotel_enabled=false WHERE session_id=$1 AND venue_id=$2',[c.auth.session.id,c.params.venueId]);return {data:{enabled:false}};});
 app.delete('/api/order-push',async c=>{actor(c);await pool.query('UPDATE order_push_subscriptions SET orders_enabled=false WHERE session_id=$1',[c.auth.session.id]);return {data:{enabled:false}};});
}
function démarrerPush(pool,config=configPush(),send=(subscription,payload,opts)=>webpush.sendNotification(subscription,payload,opts)){
 if(!config)return ()=>{};
 const venues=createVenueService({pool}),maintenance=createMaintenanceService({pool});
 let busy=false,stopped=false;
 async function tick(){if(busy||stopped)return;busy=true;
   try{
     await pool.query(`DELETE FROM order_push_subscriptions p USING sessions s WHERE s.id=p.session_id AND (s.revoked_at IS NOT NULL OR s.absolute_expires_at<=now() OR (p.device_hash IS NULL AND s.idle_expires_at<=now()))`);
     const {rows}=await pool.query(`WITH due AS (SELECT endpoint FROM order_push_subscriptions WHERE (orders_enabled OR hotel_enabled) AND checked_at<now()-interval '12 seconds' ORDER BY checked_at LIMIT 50 FOR UPDATE SKIP LOCKED)
       UPDATE order_push_subscriptions p SET checked_at=now() FROM due WHERE p.endpoint=due.endpoint RETURNING p.*`);
     await Promise.allSettled(rows.map(async p=>{
       const params=[p.endpoint,p.session_id,p.venue_id];const remove=()=>pool.query('DELETE FROM order_push_subscriptions WHERE endpoint=$1 AND session_id=$2 AND venue_id=$3',params);
       const {rows:[s]}=await pool.query(`SELECT s.user_id FROM sessions s JOIN order_push_subscriptions p ON p.session_id=s.id WHERE p.endpoint=$1 AND s.id=$2 AND p.venue_id=$3 AND s.revoked_at IS NULL AND s.absolute_expires_at>now() AND (p.device_hash IS NOT NULL OR s.idle_expires_at>now())`,params);
       if(!s||!endpointValide(p.endpoint))return;
       const a=await loadUserAccess(pool,s.user_id);
       if(!a||!['active','activated'].includes(a.status)||a.mustChangePassword)return remove();
       let venue=null;
       if(p.orders_enabled!==false&&a.can('orders.view'))try{venue=await venues.getVenueOr404(a,p.venue_id,'orders.view');}catch(e){if(![403,404].includes(e.status))throw e;}
       const hotel=p.hotel_enabled?await hotelAccess(pool,venues,a,p.venue_id):null;
       if(!venue&&!hotel)return;
       const blocked=!a.can('maintenance.manage')&&await maintenance.pourRequete({userId:a.userId,roles:a.roles,venueId:p.venue_id,blockingOnly:true});
       if(hotel&&!blocked){
        const {rows:[h]}=await pool.query(`SELECT max(s.created_at) AS latest_at FROM hotel_room_schedule s WHERE s.venue_id=$1 AND s.state='pending' AND s.kind IN ('nightly','hourly') AND s.status_token_hash IS NOT NULL AND s.confirm_by>now() AND s.created_at>GREATEST($2::timestamptz,$3::timestamptz)`,[p.venue_id,p.hotel_since,p.last_hotel_at]);
        if(h.latest_at){try{await send({endpoint:p.endpoint,keys:p.keys},JSON.stringify({type:'hotel-reservation',venueId:p.venue_id,venueName:hotel.name}),{vapidDetails:config,TTL:120,topic:'klean-hotel-reservations',timeout:5000});await pool.query('UPDATE order_push_subscriptions SET last_hotel_at=GREATEST(last_hotel_at,$4) WHERE endpoint=$1 AND session_id=$2 AND venue_id=$3 AND hotel_enabled',[...params,h.latest_at]);}catch(e){if([404,410].includes(e.statusCode))return remove();}}
       }
       if(!venue)return;
       const {rows:[q]}=blocked?{rows:[{count:0,latest:null,latest_at:null}]}:await pool.query(`SELECT count(*)::int AS count,(array_agg(o.id ORDER BY o.created_at DESC,o.id DESC))[1] AS latest,max(o.created_at) AS latest_at FROM orders o WHERE o.venue_id=$1 AND o.status='pending' AND NOT EXISTS(SELECT 1 FROM order_notification_reads r WHERE r.user_id=$2 AND r.order_id=o.id)`,[p.venue_id,s.user_id]);
       if(p.last_count===q.count&&p.last_order_id===q.latest)return;
       try{await send({endpoint:p.endpoint,keys:p.keys},JSON.stringify({count:q.count,venueName:venue.name,newOrder:!!q.latest_at&&(!p.last_order_at||q.latest_at>p.last_order_at)}),{vapidDetails:config,TTL:60,topic:'mikedigital-orders',timeout:5000});}
       catch(e){if([404,410].includes(e.statusCode))return remove();return;}
       await pool.query('UPDATE order_push_subscriptions SET last_count=$4,last_order_id=$5,last_order_at=GREATEST(last_order_at,$6::timestamptz) WHERE endpoint=$1 AND session_id=$2 AND venue_id=$3',[...params,q.count,q.latest,q.latest_at]);
     }));
   }catch(e){if(!stopped)console.error('[order-push]',e.code||'worker_error');}finally{busy=false;}
 }
 const timer=setInterval(tick,5000);timer.unref?.();const stop=()=>{stopped=true;clearInterval(timer);};stop.tick=tick;return stop;
}
module.exports={endpointValide,configPush,registerOrderPush,démarrerPush,DEVICE_COOKIE,revokePushDevice};
