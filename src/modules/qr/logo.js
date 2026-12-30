'use strict';
const sharp = require('sharp');
const decode = require('jsqr');
const {trimLogo}=require('../media/logo-trim');
const {versPng,versSvg} = require('./rendu');

async function lireLogo(pool,venueId){
  const {rows:[logo]}=await pool.query(`SELECT v.qr_logo_enabled, m.data FROM venues v LEFT JOIN media m
    ON v.logo_url='/api/media/'||m.id::text AND m.venue_id=v.id AND m.kind='logo'
    WHERE v.id=$1`,[venueId]);
  return logo||null;
}

async function rendreQr({pool, venueId, matrice, url, taillePixels=600, format='svg', mode='', badgeRond=false, imageData=null, logoRecord}) {
  const simple = (reason = 'simple-requested') => ({ logo:false, reason, raw:format==='png'?versPng(matrice,{taillePixels}):Buffer.from(versSvg(matrice,{taillePixels})) });
  if(mode==='simple')return simple();
  try {
    const logo = imageData ? {data:imageData,qr_logo_enabled:true} : (logoRecord===undefined?await lireLogo(pool,venueId):logoRecord);
    if(mode!=='logo' && !logo?.qr_logo_enabled)return simple('disabled');
    if(!logo?.data)return simple('missing-logo');
    const source=(!imageData ? await trimLogo({buffer:logo.data}) : {buffer:logo.data}).buffer;
    const base=versPng(matrice,{taillePixels});
    const step=Math.floor(taillePixels/(matrice.taille+8));
    const width=step*(matrice.taille+8);
    for(const ratio of badgeRond ? [.32,.29,.26,.22,.20,.17,.14,.12] : [.22,.20,.17]){
    const cover=step*Math.max(3,Math.floor(matrice.taille*ratio));
    if(cover<16)break;
    // Le QR reste visible dans les pixels transparents : aucun aplat blanc ajouté au logo.
    const tile=await sharp(source,{limitInputPixels:16e6}).rotate().ensureAlpha().resize(cover,cover,{fit:'contain',background:{r:0,g:0,b:0,alpha:0}}).png().toBuffer();
    const offset=Math.floor((width-cover)/2);
    const png=await sharp(base).composite([{input:tile,left:offset,top:offset}]).png().toBuffer();
    let readable=true;
    for (const size of [width,Math.min(width,240)]) {
      const {data,info}=await sharp(png).resize(size,size).ensureAlpha().raw().toBuffer({resolveWithObject:true});
      if(decode(new Uint8ClampedArray(data),info.width,info.height,{inversionAttempts:'dontInvert'})?.data!==url){readable=false;break;}
    }
    if(!readable)continue;
    const ref=`<image x="${offset}" y="${offset}" width="${cover}" height="${cover}" href="data:image/png;base64,${tile.toString('base64')}"/>`;
    return {logo:true,tile,offset,cover,width, raw:format==='png'?png:Buffer.from(versSvg(matrice,{taillePixels:width}).replace('</svg>',ref+'</svg>'))};
    }
    return simple('unreadable');
  } catch {return simple('render-error');}
}
module.exports={rendreQr,lireLogo};
