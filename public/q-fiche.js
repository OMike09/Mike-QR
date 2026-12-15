'use strict';
(async()=>{
 const get=id=>document.getElementById(id),code=location.pathname.split('/')[2];
 try{
  const r=await fetch('/api/public/venue-card/'+encodeURIComponent(code),{cache:'no-store'});if(!r.ok)throw Error();
  const {data:v}=await r.json();document.title=v.name+' — Klean Services';
  get('nom').textContent=v.name;get('type').textContent=[v.type_label,v.city].filter(Boolean).join(' · ');
  for(const [id,url] of [['cover',v.cover_url],['logo',v.logo_url]])if(url){get(id).src=url;get(id).hidden=false;}
  if(v.cover_url)get('bandeau').classList.add('fiche-bandeau--couverture');
  for(const [id,text] of [['description',v.description],['adresse',v.address]])if(text){get(id).textContent=text;get(id).hidden=false;}
  const phone=String(v.phone||'').replace(/[\s().-]/g,'');if(/^\+?\d{6,18}$/.test(phone)){get('telephone').href='tel:'+phone;get('telephone').textContent='Appeler : '+v.phone;get('telephone').hidden=false;}
  const contacts=v.public_contacts||{},list=document.createElement('ul');for(const [k,label] of Object.entries({phone2:'Deuxième numéro',whatsapp:'WhatsApp',facebook:'Facebook',instagram:'Instagram',tiktok:'TikTok',publicEmail:'E-mail',website:'Site web'})){if(!contacts[k])continue;const item=document.createElement('li');item.textContent=label+' : '+contacts[k];list.append(item);}if(list.children.length)get('adresse').after(list);
  get('fiche').hidden=false;get('statut').hidden=true;
 }catch{get('statut').textContent='Cette fiche n’est pas disponible.';}
})();
