'use strict';
window.VenueFeatures=(()=>{
 const base=id=>'/api/venues/'+encodeURIComponent(id)+'/feature-controls';
 const map={commandes:'orders',historique:'orders',tables:'tables','tables-stats':'tables',produits:'catalog',categories:'catalog',consignations:'credits',reservations:'hotel_reservations',reception:'hotel_reservations',calendrier:'hotel_reservations',clients:'hotel_reservations','demandes-chambres':'hotel_reservations'};
 const message='Cette fonctionnalité a été désactivée pour votre établissement. Contactez votre gestionnaire.';
 async function load(id){if(!id)return {};try{const d=await API.get(base(id),{silencieux:true});return Object.fromEntries(d.features.map(x=>[x.key,x]));}catch{return {};}}
 function state(flags,route){return flags?.[map[route]]||{};}
 async function panel(host,id,mode){if(!host||!id)return;const data=await API.get(base(id),{silencieux:true});if(mode==='admin'?!data.admin:!data.owner)return;
  const section=document.createElement('section');section.className='carte';const heading=document.createElement('h2');heading.textContent=mode==='admin'?'Fonctionnalités de l’établissement':'Fonctionnalités visibles par le personnel';section.append(heading);
  const note=document.createElement('p');note.setAttribute('role','status');
  for(const f of data.features){const label=document.createElement('label'),b=document.createElement('input');label.className='interrupteur';b.type='checkbox';b.checked=mode==='admin'?f.admin_disabled:f.staff_hidden;
   label.append(b,document.createTextNode((mode==='admin'?' Désactiver : ':' Masquer : ')+f.label));section.append(label);
   b.onchange=async()=>{const next=b.checked;b.disabled=true;try{await API.put(base(id)+'/'+encodeURIComponent(f.key),{mode,value:next});note.textContent='Réglage enregistré.';}catch(e){b.checked=!next;note.textContent=e.message;}finally{b.disabled=false;}};
  }
  section.append(note);host.append(section);
 }
 return {load,state,panel,message};
})();
