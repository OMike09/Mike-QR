'use strict';
const test=require('node:test'), A=require('node:assert/strict'), sharp=require('sharp');
const {ajouterLogos}=require('../src/modules/qr/collection');
const {planchePdf}=require('../src/modules/qr/planche');
let lectures=0;
const v={id:'00000000-0000-4000-8000-000000000001',name:'Salon recette'};
test('le PDF multi-QR insère chaque logo validé et respecte le mode sans logo',async()=>{
 const logo=await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="180" height="180"><circle cx="90" cy="90" r="68" fill="#166b50"/><path fill="#fff" d="M60 50h15v80H60zM76 88l37-38h19L96 89l40 41h-21z"/></svg>')).png().toBuffer();
 const pool={query:async(sql,[id])=>{A.equal(id,v.id);lectures++;return {rows:[{data:logo,qr_logo_enabled:true}]};}};
 const lignes=Array.from({length:10},(_,i)=>({label:'Salon '+String(i+1).padStart(2,'0'),kind:'table',url:`https://example.test/q/recette${i+1}`,source:i===1?'simple':undefined}));
 await ajouterLogos(pool,v,lignes);A.equal(lectures,1);A.ok(lignes[0].logo&&lignes[2].logo);A.equal(lignes[1].logo,undefined);
 const pdf=planchePdf(v,lignes,{perPage:9}).toString('latin1');
 A.match(pdf,/\/Type \/Pages \/Count 2 /);A.match(pdf,/\/Logo0 Do Q/);A.match(pdf,/\/Logo2 Do Q/);A.doesNotMatch(pdf,/\/Logo1 Do Q/);
 A.match(pdf,/\/SMask \d+ 0 R/);A.match(pdf,/\(Scannez pour consulter\)/);A.match(pdf,/\(le menu et commander\)/);
 const solo=planchePdf(v,[lignes[0]]).toString('latin1');A.match(solo,/\/Logo Do Q/);
});
