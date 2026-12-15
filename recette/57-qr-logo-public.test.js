'use strict';
const {test}=require('node:test');const A=require('node:assert/strict');const sharp=require('sharp'),decode=require('jsqr');
const {encoder}=require('../src/modules/qr/encodeur');const {rendreQr}=require('../src/modules/qr/logo');
async function lire(image,cote){const {data,info}=await sharp(image).resize(cote,cote).ensureAlpha().raw().toBuffer({resolveWithObject:true});return decode(new Uint8ClampedArray(data),info.width,info.height)?.data;}
test('QR public : badge rond personnalisé et formats scannables à 240 px, QR simple sans logo',async()=>{
 const url='https://example.org/q/merchant-menu';const matrice=encoder(url,{niveau:'H'});
 const marchand=await sharp({create:{width:180,height:100,channels:3,background:'#682866'}}).png().toBuffer();
 const pool={query:async(_sql,args)=>{A.equal(args[0],'recette');return {rows:[{data:marchand,qr_logo_enabled:true}]};}};
 for(const format of ['svg','png']){
  const qr=await rendreQr({pool,url,matrice,venueId:'recette',taillePixels:720,badgeRond:true,format});
  A.equal(qr.logo,true);A.equal(await lire(qr.raw,240),url);A.equal(await lire(qr.raw,720),url);
  const {data,info}=await sharp(qr.tile).ensureAlpha().raw().toBuffer({resolveWithObject:true});A.equal(data[3],0);const c=(Math.floor(info.width/2)+Math.floor(info.height/2)*info.width)*4;A.deepEqual([...data.subarray(c,c+4)],[104,40,102,255]);
 }
 const absent=await rendreQr({pool:{query:async()=>({rows:[]})},url,matrice,venueId:'recette',badgeRond:true});A.equal(absent.logo,false);A.equal(await lire(absent.raw,240),url);
 const simple=await rendreQr({pool,url,matrice,venueId:'recette',mode:'simple',badgeRond:true});A.equal(simple.logo,false);A.equal(await lire(simple.raw,240),url);
});

test('Logo historique sur fond blanc : transparence restaurée sur QR de table, public et hôtel',async()=>{
 const shape=Buffer.from('<svg width="120" height="120"><rect width="120" height="120" fill="white"/><circle cx="60" cy="60" r="43" fill="#302109"/><circle cx="60" cy="60" r="24" fill="#d9a644"/></svg>');
 const data=await sharp(shape).png().toBuffer();const pool={query:async()=>({rows:[{data,qr_logo_enabled:true}]})};
 for(const path of ['/q/Recette01','/fiche/Recette02','/hotel/?e=hotel-recette&a=1']){
  const url='https://example.org'+path;
  for(const format of ['png','svg']){
   const qr=await rendreQr({pool,url,matrice:encoder(url,{niveau:'H'}),venueId:'recette',taillePixels:720,badgeRond:true,format});
   A.equal(qr.logo,true);A.equal(await lire(qr.raw,240),url);A.equal(await lire(qr.raw,720),url);
   const tile=await sharp(qr.tile).ensureAlpha().raw().toBuffer();A.equal(tile[3],0);
   for(let i=0;i<tile.length;i+=4)A.ok(tile[i+3]<245||Math.min(tile[i],tile[i+1],tile[i+2])<246,'Pas de fond blanc opaque autour du logo');
  }
 }
});
