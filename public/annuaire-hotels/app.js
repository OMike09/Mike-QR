'use strict';
(()=>{
 const $=id=>document.getElementById(id),box=$('catalogue'),status=$('status'),out=$('results'),legend=$('legend'),form=box.querySelector('form');let expires=0,serial=0,shownQuery=null,checking=false;
 const money=new Intl.NumberFormat('fr-CI');
 const tint=label=>{const k=label.normalize('NFD').replace(/\p{Diacritic}/gu,'').trim().toLowerCase();const n=['standard','confort','suite','studio','appartement'].indexOf(k);if(n>=0)return n;return k==='non classee'?5:Array.from(k).reduce((hash,c)=>(hash*31+c.codePointAt(0))>>>0,0)%6;};
 const create=(tag,text,cls)=>{const x=document.createElement(tag);x.textContent=text;if(cls)x.className=cls;return x;};
 const chip=(label,n)=>create('span','● '+label+(n==null?'':' · '+n),'l'+tint(label));
 const hide=message=>{shownQuery=null;box.hidden=true;out.replaceChildren();legend.replaceChildren();status.textContent=message;};
 async function search(){const turn=++serial;const query=new URLSearchParams(new FormData(form)).toString();if(box.hidden)status.textContent='Recherche…';try{const r=await fetch('/api/public/hotel-directory/venues?'+query,{cache:'no-store'});const j=await r.json();if(turn!==serial)return;if(!r.ok)throw Error(j.error||'Recherche indisponible.');const d=j.data;expires=Date.parse(d.expiresAt);if(expires<=Date.now())return hide('Le pass a expiré.');
  $('pass').textContent='Pass test · '+d.watermark+' · Expire à '+new Date(expires).toLocaleTimeString('fr-CI',{hour:'2-digit',minute:'2-digit'});legend.replaceChildren(...Array.from(new Set(d.rows.flatMap(r=>r.categories.map(c=>c.label)))).sort().map(l=>chip(l)));
  out.replaceChildren(...d.rows.map(r=>{const a=create('article','');a.append(create('h2',r.name),create('p',[r.directory_type==='residence'?'Résidence meublée':'Hôtel',r.city,r.address].filter(Boolean).join(' · ')),create('p','À partir de '+money.format(r.price)+' F CFA / nuit','price'));
   const counts=create('div','','counts');counts.append(...r.categories.map(c=>chip(c.label,c.count)));const l=create('a','Voir et réserver','open');l.href='/hotel/?'+new URLSearchParams({e:r.slug,annuaire:'1'});a.append(counts,l);return a;}));shownQuery=query;box.hidden=false;status.textContent=d.rows.length?'':'Aucun établissement disponible ne correspond à ces filtres.';
 }catch(e){if(turn===serial)hide(e.message);}}
 form.onsubmit=e=>{e.preventDefault();void search();};$('back').onclick=()=>{let origin='';try{origin=sessionStorage.getItem('klean.directory.source')||'';}catch{}if(/^\/q\/[A-Za-z0-9]{4,24}\/?$/.test(origin))location.assign(origin+'?reprise=1');else if(history.length>1)history.back();else location.assign('/');};
 // Contrôle silencieux : ne jamais remplacer les cartes pendant la lecture.
 async function checkPass(){
  if(document.hidden||box.hidden||checking||shownQuery===null)return;
  if(expires&&Date.now()>=expires){hide('Le pass a expiré.');return;}
  const turn=serial;checking=true;
  try{const r=await fetch('/api/public/hotel-directory/venues?'+shownQuery,{cache:'no-store'});
   if([401,403,404,410].includes(r.status)){const j=await r.json();if(turn===serial)hide(j.error||'Le pass n’est plus valable.');}
  }catch{/* Une coupure temporaire ne doit pas déplacer la liste. */}finally{checking=false;}
 }
 window.addEventListener('pageshow',e=>{if(e.persisted&&!box.hidden)void checkPass();else void search();});
 const timer=setInterval(checkPass,15000);
 window.addEventListener('pagehide',e=>{serial++;if(!e.persisted)clearInterval(timer);});
})();
