'use strict';
const {test}=require('node:test');const a=require('node:assert/strict');const {readFileSync}=require('node:fs');const {chromium}=require('playwright');
test('Le contrôle du pass ne déplace pas la liste ; un filtre reste applicable et un pass révoqué ferme la liste',async()=>{
 const b=await chromium.launch(process.env.KLEAN_CHROMIUM?{executablePath:process.env.KLEAN_CHROMIUM}:{});try{
 const p=await b.newPage({viewport:{width:390,height:720}});await p.clock.install();let requests=0,closed=false;
 const rows=Array.from({length:25},(_,i)=>({name:`Résidence ${i}`,directory_type:'residence',city:'Abidjan',price:10000,slug:`demo-${i}`,categories:[{label:'Studio',count:1}]}));
 await p.route('https://recette.test/**',async r=>{const path=new URL(r.request().url()).pathname;if(path.startsWith('/api/')){requests++;return r.fulfill(closed?{status:403,json:{error:'Pass fermé'}}:{json:{data:{watermark:'demo',expiresAt:new Date(Date.now()+600000).toISOString(),rows}}});}const f=path.endsWith('.js')?'app.js':path.endsWith('.css')?'style.css':'index.html';return r.fulfill({contentType:f.endsWith('.js')?'application/javascript':f.endsWith('.css')?'text/css':'text/html',body:readFileSync('public/annuaire-hotels/'+f)});});
 await p.goto('https://recette.test/annuaire-hotels/');await p.locator('article').last().waitFor();await p.evaluate(()=>{window.firstCard=document.querySelector('article');scrollTo(0,850);});const y=await p.evaluate(()=>scrollY);a.ok(y>0);
 for(let i=0;i<2;i++){const done=p.waitForResponse('**/api/public/hotel-directory/venues?*');await p.clock.fastForward(15100);await done;}
 a.equal(requests,3);a.equal(await p.evaluate(()=>window.firstCard===document.querySelector('article')),true);a.equal(await p.evaluate(()=>scrollY),y);
 const filtered=p.waitForResponse('**/api/public/hotel-directory/venues?*');await p.locator('form').evaluate(f=>f.requestSubmit());await filtered;await p.waitForFunction(()=>window.firstCard!==document.querySelector('article'));
 closed=true;await p.clock.fastForward(15100);await p.getByText('Pass fermé',{exact:true}).waitFor();a.equal(await p.locator('article').count(),0);
 }finally{await b.close();}
});
