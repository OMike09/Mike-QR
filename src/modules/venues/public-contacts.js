'use strict';
const {badRequest}=require('../../http/http');
const keys=['phone2','whatsapp','facebook','instagram','tiktok','publicEmail','website'];
function parse(value){
 if(value===undefined)return undefined;
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!keys.includes(k)))throw badRequest('Coordonnées publiques invalides.');
 const out={};for(const key of keys){if(!Object.hasOwn(value,key))continue;
 const v=value[key];if(typeof v!=='string'||v.length>160||/[\u0000-\u001f\u007f]/.test(v))throw badRequest('Coordonnée publique invalide.');let s=v.trim();
 if(s&&['phone2','whatsapp'].includes(key)){s=s.replace(/[ ().-]/g,'');if(!/^\+?\d{8,15}$/.test(s))throw badRequest('Téléphone supplémentaire ou WhatsApp invalide.');}
 if(s&&key==='publicEmail'&&!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s))throw badRequest('E-mail public invalide.');
 if(s&&key==='website'){try{const u=new URL(s);if(u.protocol!=='https:'||u.username||u.password)throw Error();}catch{throw badRequest('Utilisez une adresse de site commençant par https://.');}}
 out[key]=s;
 }return out;
}
async function save(db,venue,owner,input){
 const contacts=parse(input.publicContacts);const {createMediaService}=require('../media/service');const media=createMediaService({pool:db});
 const values=[venue];const sets=[];const add=(k,v,cast='')=>{values.push(v);sets.push(`${k}=$${values.length}${cast}`);};
 if(contacts)add('public_contacts',contacts,'::jsonb');
 if(contacts)sets[0]=`public_contacts=public_contacts || $2::jsonb`;
 for(const [k,col,remove] of [['logo','logo_url','supprimerLogo'],['cover','cover_url','supprimerCouverture']]){
 if(input[k])add(col,(await media.enregistrer({venueId:venue,ownerId:owner,kind:k,dataUrl:input[k],db})).url);else if(input[remove]===true)add(col,'');
 }
 if(sets.length)await db.query(`UPDATE venues SET ${sets.join(',')},updated_at=now() WHERE id=$1`,values);
 return (await db.query('SELECT public_contacts,logo_url,cover_url FROM venues WHERE id=$1',[venue])).rows[0];
}
module.exports={parse,save};
