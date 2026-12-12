'use strict';
const sharp=require('sharp');
const {badRequest,unauthorized,notFound,forbidden}=require('../../http/http');
const types={platform_manager:'Compte Gestionnaire',merchant:'Compte Marchand',venue_manager:'Compte Gérant',waiter:'Compte Serveur',waitress:'Compte Serveuse',supplier:'Compte Fournisseur',ogevent:'Compte OgEvent',ogevent_agent:'Compte Agent OgEvent',hotel_employee:'Compte Personnel hôtelier'};
const hotel={reception:'Compte Réceptionniste',housekeeping:'Compte Femme ou homme de chambre',security:'Compte Vigile'};
function accountType(access,job){if(access.isPlatformAdmin||access.roles.includes('platform_admin'))return 'Compte Administrateur général';if(access.roles.includes('hotel_employee')&&Object.hasOwn(hotel,job))return hotel[job];return Object.keys(types).map(key=>access.roles.includes(key)?types[key]:null).find(Boolean)||'Compte Klean Services';}
function registerProfile(app){
 function access(c,write=false){c.res.setHeader('Cache-Control','private, no-store');const a=c.auth?.access;if(!a)throw unauthorized();if(write&&a.mustChangePassword)throw forbidden('Changez d’abord votre mot de passe provisoire.');return a;}
 app.get('/api/auth/profile',async c=>{
  const a=access(c),venue=c.auth.session?.venue_id;
  const {rows:[u]}=await app.pool.query(`SELECT u.username,p.updated_at,
   (SELECT m.permissions->>'hotel_job' FROM venue_members m WHERE m.user_id=u.id AND m.role_code='hotel_employee' AND m.status='active'
    ORDER BY (m.venue_id=$2::uuid) DESC NULLS LAST,m.joined_at DESC NULLS LAST,m.venue_id LIMIT 1) AS job
    FROM users u LEFT JOIN user_profile_photos p ON p.user_id=u.id WHERE u.id=$1 AND u.deleted_at IS NULL`,[a.userId,venue||null]);
  if(!u)throw notFound();return {data:{displayName:a.displayName,username:u.username,accountType:accountType(a,u.job),photoUrl:u.updated_at?'/api/auth/profile/photo?v='+encodeURIComponent(new Date(u.updated_at).toISOString()):null}};
 });
 app.get('/api/auth/profile/photo',async c=>{const a=access(c);const {rows:[p]}=await app.pool.query('SELECT image FROM user_profile_photos WHERE user_id=$1',[a.userId]);if(!p)throw notFound('Aucune photo de profil.');return {raw:p.image,contentType:'image/webp',headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}};});
 app.put('/api/auth/profile/photo',async c=>{
  const a=access(c,true),photo=c.body?.photo;
  if(typeof photo!=='string'||photo.length>700000)throw badRequest('Choisissez une image JPEG, PNG ou WebP de moins de 500 ko.');
  const match=/^data:image\/(?:jpeg|png|webp);base64,([a-z0-9+/]+={0,2})$/i.exec(photo);if(!match)throw badRequest('Image invalide.');
  let image;try{const file=sharp(Buffer.from(match[1],'base64'),{limitInputPixels:12000000,failOn:'error'});const meta=await file.metadata();if(!['jpeg','png','webp'].includes(meta.format))throw Error();image=await file.rotate().resize(256,256,{fit:'cover'}).webp({quality:83}).toBuffer();}catch{throw badRequest('Image invalide ou trop grande.');}
  await app.pool.query(`INSERT INTO user_profile_photos(user_id,image) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET image=EXCLUDED.image,updated_at=now()`,[a.userId,image]);return {data:{ok:true}};
 });
 app.delete('/api/auth/profile/photo',async c=>{const a=access(c,true);await app.pool.query('DELETE FROM user_profile_photos WHERE user_id=$1',[a.userId]);return {data:{ok:true}};});
}
module.exports={registerProfile,accountType};
