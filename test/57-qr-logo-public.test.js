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
