'use strict';
(()=>{
 const $=id=>document.getElementById(id);
 try{const p=new URL(document.referrer);if(p.origin===location.origin&&['/espace/','/equipe/','/hotellerie/','/admin/','/ogevent/','/fournisseur/','/espace.html'].includes(p.pathname))$('retour').href=p.pathname+p.search;}catch{}
 async function api(path,method='GET',body){const r=await fetch('/api/auth/'+path,{method,cache:'no-store',...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});const j=await r.json();if(!r.ok)throw Error(j.error||'Action impossible.');window.KleanConfirmation?.response(r,j,method,'/api/auth/'+path);return j.data;}
 async function paint(){const p=await api('profile');$('type').textContent=p.accountType;$('identite').textContent=[p.displayName,p.username].filter(Boolean).join(' · ');$('photo').hidden=$('retirer').hidden=!p.photoUrl;if(p.photoUrl)$('photo').src=p.photoUrl;else $('photo').removeAttribute('src');$('profil').hidden=false;$('chargement').hidden=true;}
 async function compress(file){if(!file||!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>15000000)throw Error('Choisissez une photo JPEG, PNG ou WebP de 15 Mo maximum.');
  const bitmap=await createImageBitmap(file);try{const c=document.createElement('canvas');c.width=c.height=256;const side=Math.min(bitmap.width,bitmap.height);c.getContext('2d').drawImage(bitmap,(bitmap.width-side)/2,(bitmap.height-side)/2,side,side,0,0,256,256);return c.toDataURL('image/webp',.86);}finally{bitmap.close();}}
 async function task(button,status,fn){button.disabled=true;status.textContent='';try{await fn();}catch(e){status.textContent=e.message;}finally{button.disabled=false;}}
 $('photo-form').onsubmit=ev=>{ev.preventDefault();void task(ev.submitter,$('photo-status'),async()=>{const photo=await compress(ev.target.elements.image.files[0]);await api('profile/photo','PUT',{photo});await paint();ev.target.reset();$('photo-status').textContent='Photo enregistrée.';});};
 $('retirer').onclick=ev=>void task(ev.currentTarget,$('photo-status'),async()=>{await api('profile/photo','DELETE');await paint();$('photo-status').textContent='Photo retirée.';});
 $('mdp').onsubmit=ev=>{ev.preventDefault();void task(ev.submitter,$('mdp-status'),async()=>{const {currentPassword,newPassword,confirmation}=Object.fromEntries(new FormData(ev.target));if(newPassword!==confirmation)throw Error('Les nouveaux mots de passe ne correspondent pas.');const r=await api('change-password','POST',{currentPassword,newPassword});ev.target.reset();$('mdp-status').textContent=r.sessionConservee?'Mot de passe modifié.':'Mot de passe modifié. Reconnectez-vous.';});};
 void paint().catch(e=>{$('chargement').textContent=e.message+' Connectez-vous pour ouvrir Mon Compte.';});
})();
