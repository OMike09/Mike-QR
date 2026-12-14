'use strict';
const A=require('node:assert/strict');const {test}=require('node:test');const {chromium}=require('playwright');const {freshDatabase,startServer,client,createUser,TEST_PASSWORD}=require('./helpers');
test('Indicateurs commandes : deux colonnes à 360 px, liste confirmée et périmètre gestionnaire',async()=>{
 const pool=await freshDatabase();let s,b;try{
 const pdg=await createUser(pool,{username:'pdg89',displayName:'PDG',admin:true});const manager=await createUser(pool,{username:'mgr89',displayName:'Gestionnaire',roles:['platform_manager']});await pool.query("INSERT INTO user_permissions(user_id,permission_code,allowed,reason,granted_by) VALUES($1,'stats.view_platform',true,'Recette',$2)",[manager,pdg]);
 for(const [i,status] of ['confirmed','preparing','ready','pending'].entries()){
  const owner=await createUser(pool,{username:'owner89'+i,displayName:'Commerce',roles:['merchant']});if(i!==2)await pool.query('UPDATE users SET merchant_manager_id=$1 WHERE id=$2',[manager,owner]);
  const {rows:[v]}=await pool.query("INSERT INTO venues(owner_id,name,slug,venue_type,status) VALUES($1,$2,$3,'bar','active') RETURNING id",[owner,'Commerce '+i,'commerce89-'+i]);await pool.query('INSERT INTO orders (venue_id, reference, idempotency_key, status, subtotal_xof, total_xof) VALUES ($1,$2,$2,$3,500,500)',[v.id,'RECETTE89-'+i,status]);
 }
 s=await startServer(pool);b=await chromium.launch(process.env.KLEAN_CHROMIUM?{executablePath:process.env.KLEAN_CHROMIUM}:{});
 for(const [username,isAdmin,expected] of [['pdg89',true,3],['mgr89',false,2]]){
  const c=client(s.base);A.equal((await c.post('/api/auth/login',{identifier:username,password:TEST_PASSWORD})).status,200);const list=await c.get('/api/admin/dashboard/orders-confirmed');A.equal(list.status,200);A.equal(list.body.data.length,expected);A.ok(list.body.data.every(r=>['confirmed','preparing','ready'].includes(r.status)));
  const p=await b.newPage({viewport:{width:360,height:800}}),eq=c.cookie.indexOf('=');await p.context().addCookies([{name:c.cookie.slice(0,eq),value:c.cookie.slice(eq+1),url:s.base}]);await p.goto(s.base+'/hotel/');
  await p.setContent('<div id="zone"></div>');await p.addStyleTag({url:s.base+'/admin/admin.css?v=113'});
  await p.evaluate(isAdmin=>{window.Admin={etat:{isAdmin,permissions:new Set()},zone:()=>document.querySelector('#zone')};window.API={get:async url=>{const r=await fetch(url);if(!r.ok)throw Error(r.status);return (await r.json()).data;}};window.UI={echapper:String,argent:String,dateHeure:String,graphique:()=>'',tableau:(_,rows)=>rows.map(r=>r.reference||'').join(' ')};},isAdmin);
  await p.addScriptTag({url:s.base+'/admin/vues.js?v=135'});await p.evaluate(()=>Vues.tableauDeBord());const cards=p.locator('.grille-commandes a');A.equal(await cards.count(),4);const rects=await cards.evaluateAll(xs=>xs.map(x=>{const r=x.getBoundingClientRect();return [r.x,r.y];}));A.equal(rects[0][1],rects[1][1]);A.equal(rects[2][1],rects[3][1]);A.ok(rects[2][1]>rects[0][1]);const link=p.getByRole('link',{name:/Commandes confirmées/});A.equal(await link.getAttribute('href'),'#/tableau-de-bord/commandes-confirmees');await p.evaluate(()=>Vues.listeIndicateur('commandes-confirmees'));await p.getByRole('heading',{name:'Commandes confirmées'}).waitFor();await p.close();
 }
 }finally{await b?.close();await s?.close();await pool.end();}
});
