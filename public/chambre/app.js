'use strict';
const marker=new URLSearchParams(location.search).get('r')||'',form=document.querySelector('[data-room-request]'),status=document.querySelector('[data-room-request] + [role=status]');let key;
if(!/^[A-Za-z0-9_-]{22}$/.test(marker)){form.hidden=true;status.textContent='Ce QR de chambre n’est pas valide.';}
function roomId(){const bytes=atob(marker.replaceAll('-','+').replaceAll('_','/')+'==');
 const hex=Array.from(bytes,c=>c.charCodeAt(0).toString(16).padStart(2,'0')).join('');
 return hex.replace(/^(........)(....)(....)(....)(............)$/,'$1-$2-$3-$4-$5');}
if(/^[A-Za-z0-9_-]{22}$/.test(marker))fetch('/api/public/hotel-room/'+roomId()+'/identity',{cache:'no-store'}).then(async r=>{if(!r.ok)return;const {data}=await r.json();const label=document.querySelector('[data-room-name]');label.textContent=data.name+(data.number?' — Chambre n° '+data.number:'');label.hidden=false;document.querySelector('[data-open-menu]').hidden=false;}).catch(()=>{});
let quoted=null;
const extra=form.querySelector('[data-extra]'),zone=form.querySelector('[data-extension]'),button=form.querySelector('button');
function showMode(){const extension=form.elements.kind.value==='extension',short=/^HT-[A-Z0-9]{6}$/i.test(form.elements.reference.value.trim());document.querySelector('#phone-proof').hidden=!(short||extension);form.elements.phone.required=short||extension;zone.hidden=!extension;form.elements.departureDate.disabled=!extension;form.elements.departureDate.required=extension;form.querySelector('[data-message]').hidden=extension;form.elements.message.disabled=extension;form.elements.message.required=!extension;button.textContent=extension?'Vérifier le supplément':'Envoyer au personnel';extra.textContent='';quoted=null;}
form.addEventListener('input',()=>{key=null;showMode();});showMode();
form.onsubmit=async ev=>{ev.preventDefault();const button=form.querySelector('button');button.disabled=true;status.textContent='';try{
 const id=roomId();
 if(form.elements.kind.value==='extension'){
  const payload=Object.fromEntries(new FormData(form));if(quoted){const res=await fetch('/api/public/hotel-room/'+id+'/extension-request',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...payload,extraXof:quoted.extraXof,key:quoted.key})});const result=await res.json();if(!res.ok){showMode();throw Error(result.error?.message||result.error||'Impossible d’envoyer la demande.');}form.reset();showMode();status.textContent='Demande de prolongation envoyée. Votre départ n’a pas encore changé.';return;}const res=await fetch('/api/public/hotel-room/'+id+'/extension-quote',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});const result=await res.json();if(!res.ok)throw Error(result.error?.message||result.error||'Impossible de calculer le supplément.');
  if(JSON.stringify(Object.fromEntries(new FormData(form)))!==JSON.stringify(payload))return;
  const {extraXof,nights}=result.data;quoted={extraXof,key:crypto.randomUUID()};button.textContent='Demander la prolongation';const price=document.createElement('strong');price.className='room-extension-price';price.textContent='+'+new Intl.NumberFormat('fr-FR').format(extraXof)+' FCFA';extra.replaceChildren(document.createTextNode(nights+' nuitée(s) supplémentaire(s) · '),price);return;
 }
 key??=crypto.randomUUID();const payload={...Object.fromEntries(new FormData(form)),key};
 const r=await fetch('/api/public/hotel-room/'+id+'/requests',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),out=await r.json();if(!r.ok)throw Error(out.error||'Impossible d’envoyer la demande.');
 form.reset();showMode();key=null;status.textContent='Demande envoyée à la réception.';
}catch(err){status.textContent=err.message;}finally{button.disabled=false;}};

const menuButton=document.querySelector('[data-open-menu]'),menuZone=document.querySelector('[data-room-menu]'),orderForm=document.querySelector('[data-room-order]');
const cart=new Map(),money=v=>new Intl.NumberFormat('fr-FR').format(v)+' FCFA';let orderKey=null;
function updateCart(){const lines=[...cart.values()];orderForm.hidden=!lines.length;orderForm.querySelector('[data-cart-summary]').textContent=lines.map(x=>x.quantity+' × '+x.name).join(' · ')+(lines.length?' — Total indicatif : '+money(lines.reduce((v,x)=>v+x.quantity*x.price,0)):'');}
orderForm.addEventListener('input',()=>{orderKey=null;});
orderForm.onsubmit=async ev=>{ev.preventDefault();if(!cart.size)return;const submit=orderForm.querySelector('button'),note=orderForm.querySelector('[data-order-status]');submit.disabled=true;menuZone.querySelectorAll('[data-product-qty]').forEach(n=>n.disabled=true);note.textContent='Envoi…';
 try{orderKey??=crypto.randomUUID();const d=Object.fromEntries(new FormData(orderForm));const items=[...cart].map(([productId,p])=>({productId,quantity:p.quantity}));const res=await fetch('/api/public/hotel-room/'+roomId()+'/orders',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...d,items,key:orderKey})});const out=await res.json();if(!res.ok)throw Error(out.error?.message||out.error||'Impossible d’envoyer la commande.');cart.clear();orderKey=null;orderForm.reset();menuZone.querySelectorAll('[data-product-qty]').forEach(n=>n.value='0');updateCart();menuZone.querySelector('[data-menu-status]').textContent='Commande envoyée : '+out.data.reference+' — '+money(out.data.total)+'. Aucun paiement n’a été effectué.';
 }catch(err){note.textContent=err.message;}finally{submit.disabled=false;menuZone.querySelectorAll('[data-product-qty]').forEach(n=>n.disabled=false);}};
menuButton.onclick=async()=>{
 menuZone.hidden=!menuZone.hidden;menuButton.setAttribute('aria-expanded',String(!menuZone.hidden));if(menuZone.hidden||menuZone.dataset.loaded)return;
 const note=menuZone.querySelector('[data-menu-status]'),list=menuZone.querySelector('[data-menu-products]');note.textContent='Chargement du menu…';list.replaceChildren();
 try{const res=await fetch('/api/public/hotel-room/'+roomId()+'/menu',{cache:'no-store'});if(!res.ok)throw Error();const {data}=await res.json();
 for(const c of data.categories){const heading=document.createElement('h3');heading.textContent=c.name;list.append(heading);
  for(const p of c.products){const row=document.createElement('article'),line=document.createElement('p'),name=document.createElement('strong');name.textContent=p.name;line.append(name,document.createTextNode(' · '+money(p.price)+' · '+(p.soldOut?'Épuisé':p.restant==null?'Disponible':p.restant+' disponible(s)')));row.append(line);
   if(!p.soldOut){const label=document.createElement('label'),input=document.createElement('input');label.textContent='Quantité — '+p.name;input.type='number';input.min='0';input.max=String(Math.min(99,p.restant??99));input.step='1';input.value='0';input.dataset.productQty='';input.oninput=()=>{const q=Math.max(0,Math.min(Number(input.max),Math.floor(Number(input.value)||0)));if(q)cart.set(p.id,{name:p.name,price:p.price,quantity:q});else cart.delete(p.id);orderKey=null;updateCart();};label.append(input);row.append(label);}list.append(row);}}
 note.textContent=data.categories.length?'Les commandes sont livrées à votre chambre.':'Aucun produit au menu pour le moment.';menuZone.dataset.loaded='1';
 }catch{note.textContent='Le menu est momentanément indisponible.';}
};
