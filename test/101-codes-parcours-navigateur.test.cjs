'use strict';
const {test}=require('node:test'),A=require('node:assert/strict'),fs=require('node:fs'),{chromium}=require('playwright-core');
test('Navigateur : partage au destinataire, code vert, saisie depuis le QR et passage au rouge',async()=>{
 const bin=(await import(require.resolve('@sparticuz/chromium'))).default,b=await chromium.launch({executablePath:await bin.executablePath(),args:bin.args,headless:true});
 try{const p=await b.newPage({viewport:{width:390,height:780}});p.setDefaultTimeout(6000);let codes=[],who='pdg';const read=f=>fs.readFileSync('public/'+f,'utf8');const venue={id:'venue',name:'Maquis Démo',venue_type:'maquis'};
 await p.route('https://recette.test/**',async r=>{const u=new URL(r.request().url()),path=u.pathname,send=(data,status=200)=>r.fulfill({status,json:{data}});
  if(path==='/codes-reservation.html'||path==='/codes-reservation.js'||path==='/annuaire-hotels/entree.js')return r.fulfill({contentType:path.endsWith('.js')?'application/javascript':'text/html',body:read(path.slice(1))});
  if(path==='/api/reservation-codes/policy')return send({manage:who==='pdg',required:true,enabled:true});if(path==='/api/reservation-codes/eligible-issuers')return send([]);
  if(path==='/api/reservation-codes/received')return send(who==='gerant'?codes:[]);
  if(path==='/api/reservation-codes/venues')return send(who==='pdg'?[venue]:[]);
  if(path==='/api/reservation-codes/venues/venue'){if(r.request().method()==='POST'){const d=r.request().postDataJSON();A.deepEqual(d,{count:1,recipientId:'agent'});codes=[{code:'RES-1D3TE4',recipient:'Gérant Démo',venue_name:'Maquis Démo',used_at:null}];return send(codes,201);}return send({venue,recipients:[{id:'agent',display_name:'Gérant Démo'}],codes,publicQr:'MAQUIS1'});}
  if(path==='/q/MAQUIS1')return r.fulfill({contentType:'text/html',body:'<html data-qr-menu-ready="1"><meta charset="utf-8"><button id="hotel-directory-entry" hidden>Hôtels et Résidences</button><p id="hotel-directory-entry-status"></p><script src="/annuaire-hotels/entree.js"></script></html>'});
  if(path==='/api/public/hotel-directory/status')return send({enabled:true,codeRequired:true});
  if(path==='/api/public/hotel-directory/pass'){const body=r.request().postDataJSON();A.deepEqual(body,{qr:'MAQUIS1',accessCode:'RES-1D3TE4'});codes[0].used_at=new Date().toISOString();return send({expiresAt:new Date(Date.now()+7200000).toISOString()});}
  return r.fulfill({contentType:'text/html',body:'<h1>Hôtels et Résidences</h1>'});});
 await p.goto('https://recette.test/codes-reservation.html');await p.getByLabel('Destinataire').selectOption('agent');await p.getByRole('button',{name:'Générer et partager'}).click();await p.locator('#sent .active').getByText('RES-1D3TE4').waitFor();
 who='gerant';await p.reload();await p.locator('#received .active').getByText('RES-1D3TE4').waitFor();A.equal(await p.locator('#issue').isVisible(),false);
 await p.goto('https://recette.test/q/MAQUIS1');await p.getByRole('button',{name:'Hôtels et Résidences'}).click();await p.getByLabel('Code d’accès').fill('RES-1D3TE4');await p.getByRole('button',{name:'Ouvrir l’annuaire'}).click();await p.waitForURL('**/annuaire-hotels/');
 await p.goto('https://recette.test/codes-reservation.html');await p.locator('#received .used').getByText('RES-1D3TE4').waitFor();A.equal(await p.locator('#received .copy').count(),0);
 who='pdg';await p.reload();await p.locator('#sent .used').getByText('RES-1D3TE4').waitFor();
 }finally{await b.close();}
});
