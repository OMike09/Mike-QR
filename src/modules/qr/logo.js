'use strict';
const sharp = require('sharp');
const decode = require('jsqr');
const {versPng,versSvg} = require('./rendu');

async function rendreQr({pool, venueId, matrice, url, taillePixels=600, format='svg', mode='', badgeRond=false, imageData=null}) {
  const simple = (reason = 'simple-requested') => ({ logo:false, reason, raw:format==='png'?versPng(matrice,{taillePixels}):Buffer.from(versSvg(matrice,{taillePixels})) });
  if(mode==='simple')return simple();
  try {
    const logo = imageData ? {data:imageData,qr_logo_enabled:true} : (await pool.query(`SELECT v.qr_logo_enabled, m.data FROM venues v LEFT JOIN media m
      ON v.logo_url='/api/media/'||m.id::text AND m.venue_id=v.id AND m.kind='logo'
      WHERE v.id=$1`, [venueId])).rows[0];
    if(mode!=='logo' && !logo?.qr_logo_enabled)return simple('disabled');
    if(!logo?.data)return simple('missing-logo');
    const step=Math.floor(taillePixels/(matrice.taille+8));
    const width=step*(matrice.taille+8);
    for(const ratio of badgeRond ? [.32,.29,.26,.22,.20,.17,.14,.12] : [.22,.20,.17]){
    const cover=step*Math.max(3,Math.floor(matrice.taille*ratio));
    if(cover<16)break;
    const inset=badgeRond?Math.max(2,Math.round(cover*.14)):Math.max(2,step);
    const dimension=cover-2*inset;
    const mark=await sharp(logo.data,{limitInputPixels:16e6}).rotate().resize(dimension,dimension,{fit:'contain',background:'#fff'}).flatten({background:'#fff'}).png().toBuffer();
    const carre=await sharp(mark).extend({top:inset,bottom:inset,left:inset,right:inset,background:'#fff'}).png().toBuffer();
    const masque=badgeRond?Buffer.from(`<svg width="${cover}" height="${cover}"><circle cx="${cover/2}" cy="${cover/2}" r="${cover/2-1}" fill="white"/></svg>`):null;
    const tile=masque?await sharp(carre).ensureAlpha().composite([{input:masque,blend:'dest-in'}]).png().toBuffer():carre;
    const offset=Math.floor((width-cover)/2);
    const png=await sharp(versPng(matrice,{taillePixels})).composite([{input:tile,left:offset,top:offset}]).png().toBuffer();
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
module.exports={rendreQr};
