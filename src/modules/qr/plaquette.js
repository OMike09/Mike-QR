'use strict';
const svgText=x=>String(x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
function consignes(label,publicQr=false,ordering=true,kind){
 if(kind==='hotel')return ['Scannez pour découvrir','l’hébergement et ses services'];
 if(kind==='room')return ['Scannez pour consulter','les services de votre chambre'];
 if(publicQr)return ['Scannez pour consulter','les informations du lieu'];
 if(/^(chambre|suite|studio|appartement|logement|villa)\b/i.test(label))return ['Scannez pour consulter','les services de votre chambre'];
 return ['Scannez pour consulter',ordering?'le menu et commander':'le menu'];
}
async function habillerQr({sharp,raw,label,format,publicQr=false,ordering=true,kind}){
 const {width:q,height}=await sharp(raw).metadata();
 const bord=Math.max(6,Math.round(q*.03)),w=q+bord*2,haut=Math.round(q*.17),bas=Math.round(q*.26),h=haut+height+bas;
 const ligne=(s,y,max)=>{const size=Math.min(q*max,w*.91/(Math.max(1,[...s].length)*.71));return `<text x="${w/2}" y="${y}" text-anchor="middle" font-family="DejaVu Sans, sans-serif" font-size="${size}" font-weight="bold" fill="white">${svgText(s)}</text>`;};
 const [a,b]=consignes(label,publicQr,ordering,kind);
 const fond=`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="100%" height="100%" fill="black"/>${ligne(String(label||'MENU').trim().toLocaleUpperCase('fr'),haut*.72,.094)}${ligne(a,haut+height+bas*.40,.083)}${ligne(b,haut+height+bas*.77,.083)}`;
 if(format==='svg')return Buffer.from(`${fond}<image x="${bord}" y="${haut}" width="${q}" height="${height}" image-rendering="pixelated" href="data:image/png;base64,${raw.toString('base64')}"/></svg>`);
 return sharp(Buffer.from(fond+'</svg>')).composite([{input:raw,left:bord,top:haut}]).png().toBuffer();
}
module.exports={habillerQr,consignes};
