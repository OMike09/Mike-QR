'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),{readFileSync}=require('node:fs'),{chromium}=require('playwright-core');
test('Page centrée : lien QR sans formulaire, retour sûr, codes invalides et deux destinations de suivi',async()=>{
 const bin=(await import(require.resolve('@sparticuz/chromium'))).default,b=await chromium.launch({executablePath:await bin.executablePath(),args:bin.args,headless:true});
 try{const p=await b.newPage({viewport:{width:390,height:780}});const read=f=>readFileSync('public/'+f,'utf8');
 await p.route('https://recette.test/**',r=>{const path=new URL(r.request().url()).pathname;if(path.startsWith('/q/'))return r.fulfill({contentType:'text/html',body:read('q.html')});if(path==='/suivre.html')return r.fulfill({contentType:'text/html',body:read('suivre.html')});if(path==='/suivre-code.js')return r.fulfill({contentType:'application/javascript',body:read('suivre-code.js')});if(path==='/client.js')return r.fulfill({contentType:'application/javascript',body:read('client.js').slice(read('client.js').indexOf('for(const link of document.querySelectorAll(\'[data-suivi-entree]\'))'))});return r.fulfill({body:''});});
 await p.goto('https://recette.test/q/TABLE01');a.equal(await p.locator('#suivi-code').count(),0);await p.locator('[data-suivi-entree]').first().click();await p.waitForURL('**/suivre.html?*');a.match(await p.locator('#retour').getAttribute('href'),/^\/q\/TABLE01\?reprise=1$/);
 const centered=await p.locator('.card').evaluate(x=>{const b=x.getBoundingClientRect();return Math.abs(b.left+b.width/2-innerWidth/2)<1;});a.equal(centered,true);
 const input=p.getByLabel('Code privé de suivi');await input.fill('CMD-12345');await p.getByRole('button',{name:'Vérifier le statut'}).click();await p.getByRole('status').getByText(/Collez le code/).waitFor();await input.fill('CMD-'+'X'.repeat(43));await p.getByRole('button',{name:'Vérifier le statut'}).click();await p.waitForURL('**/suivi/'+'X'.repeat(43));
 await p.goto('https://recette.test/suivre.html?retour=https%3A%2F%2Failleurs.test');a.equal(await p.locator('#retour').getAttribute('href'),'/');await input.fill('RES-'+'a'.repeat(32));await p.getByRole('button',{name:'Vérifier le statut'}).click();await p.waitForURL('**/hotel/#suivi='+'a'.repeat(32));
 }finally{await b.close();}
});
