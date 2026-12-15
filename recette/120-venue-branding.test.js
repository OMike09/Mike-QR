'use strict';
const {test}=require('node:test'),A=require('node:assert/strict'),sharp=require('sharp');
const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('./helpers');
test('Inscription puis gestion des contacts et images, administrateur et gestionnaire cloisonnés',async()=>{
 const db=await freshDatabase();let s;try{
 const admin=await createUser(db,{username:'branding.pdg',displayName:'PDG',roles:['platform_admin'],admin:true});
 const g=await createUser(db,{username:'branding.gestion',displayName:'Gestionnaire',roles:['platform_manager']});
 const other=await createUser(db,{username:'branding.autre',displayName:'Autre gestionnaire',roles:['platform_manager']});
 await db.query("INSERT INTO user_permissions(user_id,permission_code,allowed,granted_by) SELECT u,p,true,$3 FROM unnest(ARRAY[$1::uuid,$2::uuid]) u CROSS JOIN unnest(ARRAY['merchants.view','merchants.validate']) p ON CONFLICT DO NOTHING",[g,other,admin]);
 const png=await sharp({create:{width:20,height:20,channels:3,background:'#101010'}}).extend({top:10,left:10,right:10,bottom:10,background:'white'}).png().toBuffer();const image='data:image/png;base64,'+png.toString('base64');
 s=await startServer(db);const guest=client(s.base);const made=await guest.post('/api/public/registration',{venueName:'Branding audit',venueType:'bar',city:'Abidjan',ownerName:'Marchand Audit',phone:'0708123456',password:TEST_PASSWORD,logo:image,cover:image,publicContacts:{phone2:'01 10 04 33 81',instagram:'@audit',publicEmail:'audit@example.test'}});A.equal(made.status,201,JSON.stringify(made.body));
 const {rows:[v]}=await db.query("SELECT * FROM venues WHERE name='Branding audit'");A.equal(v.public_contacts.phone2,'0110043381');A.ok(v.cover_url);const {rows:[logo]}=await db.query("SELECT width,height,mime,data FROM media WHERE venue_id=$1 AND kind='logo'",[v.id]);A.equal(logo.mime,'image/webp');A.equal(logo.width,20);A.equal(logo.height,20);
 await db.query('UPDATE users SET merchant_manager_id=$2 WHERE id=$1',[v.owner_id,g]);
 async function login(identifier){const c=client(s.base);const r=await c.post('/api/auth/login',{identifier,password:TEST_PASSWORD});A.equal(r.status,200,JSON.stringify(r.body));return c;}
 const a=await login('branding.pdg'),m=await login('branding.gestion'),o=await login('branding.autre');const url=`/api/admin/merchants/${v.owner_id}/venues/${v.id}/branding`;
 A.equal((await o.patch(url,{publicContacts:{facebook:'Non'}})).status,404);A.equal((await guest.patch(url,{publicContacts:{facebook:'Non'}})).status,401);
 A.equal((await m.patch(url,{publicContacts:{facebook:'OP VIP',whatsapp:'+2250757229748'},cover:image})).status,200);
 const result=await a.get(url);A.equal(result.body.data.public_contacts.instagram,'@audit');A.equal(result.body.data.public_contacts.facebook,'OP VIP');
 A.equal((await a.patch(url,{publicContacts:{website:'javascript:alert(1)'}})).status,400);
 const browser=await require('playwright').chromium.launch();try{const page=await browser.newPage();await page.goto(s.base+'/inscription/');await page.locator('#choose-merchant').click();await page.locator('#form-inscription input[name=public_phone2]').waitFor();await page.locator('#form-inscription input[data-brand-image=cover]').setInputFiles({name:'couverture.png',mimeType:'image/png',buffer:png});await page.locator('#form-inscription img[data-brand-preview=cover]:not([hidden])').waitFor();}finally{await browser.close();}
 const newMerchant=await a.post('/api/admin/merchants',{displayName:'Second marchand',username:'audit.brand.new',password:'563812',venueName:'Autre bar',logo:image,cover:image,publicContacts:{facebook:'Autre bar'}});A.equal(newMerchant.status,201,JSON.stringify(newMerchant.body));
 const {rows:[b]}=await db.query("SELECT public_contacts,logo_url,cover_url FROM venues WHERE name='Autre bar'");A.equal(b.public_contacts.facebook,'Autre bar');A.ok(b.logo_url&&b.cover_url);
 }finally{await s?.close();await db.end();}
});
