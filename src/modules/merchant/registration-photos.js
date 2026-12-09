'use strict';
const sharp=require('sharp');
const {createHash}=require('node:crypto');
const {badRequest}=require('../../http/http');
const MAX_IN=400000, MAX_FINAL=220000;
async function optimiser(photos){
 if(photos===undefined)return [];
 if(!Array.isArray(photos)||photos.length>2)throw badRequest('Ajoutez au maximum deux photos.','PHOTO_LIMIT');
 const resultat=[];
 for(const [i,url] of photos.entries()){
  if(typeof url!=='string'||url.length>Math.ceil(MAX_IN/3)*4+32)throw badRequest(`Photo ${i+1} : fichier transmis trop volumineux.`,'PHOTO_SIZE');
  const m=/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(url);
  if(!m||m[2].length%4)throw badRequest(`Photo ${i+1} : fichier JPEG, PNG ou WebP attendu.`,'PHOTO_FORMAT');
  const bytes=Buffer.from(m[2],'base64');
  if(bytes.length>MAX_IN)throw badRequest(`Photo ${i+1} : fichier transmis trop volumineux.`,'PHOTO_SIZE');
  let sortie;
  try{
   const image=sharp(bytes,{failOn:'warning',limitInputPixels:16000000,sequentialRead:true});
   const meta=await image.metadata();
   if(meta.format!==m[1]||(meta.pages||1)>1||!meta.width||!meta.height)throw new Error('format');
   // Sharp enlève les métadonnées par défaut. Une seule version est conservée.
   for(const [taille,qualite] of [[1280,76],[1120,69],[960,63],[768,58]]){
    const variante=await image.clone().rotate().resize(taille,taille,{fit:'inside',withoutEnlargement:true}).webp({quality:qualite,effort:4}).toBuffer({resolveWithObject:true});
    if(variante.data.length<=MAX_FINAL){sortie=variante;break;}
   }
  }catch {throw badRequest(`Photo ${i+1} : image illisible, animée ou trop grande.`,'PHOTO_INVALID');}
  if(!sortie)throw badRequest(`Photo ${i+1} : impossible d’atteindre le poids maximal.`,'PHOTO_SIZE');
  const checksum=createHash('sha256').update(sortie.data).digest('hex');
  if(resultat.some(p=>p.checksum===checksum))throw badRequest('Choisissez deux photos différentes.','PHOTO_DUPLICATE');
  resultat.push({slot:i+1,width:sortie.info.width,height:sortie.info.height,data:sortie.data,checksum});
 }
 return resultat;
}
module.exports={optimiser};
