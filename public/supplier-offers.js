window.SupplierOffers=(()=>{
  const labels={draft:'Brouillon',published:'Publiée',replied:'Réponses Reçues',selected:'Offre Retenue',in_delivery:'Livraison en Cours',delivered:'Livrée',closed:'Clôturée',cancelled:'Annulée'};
  const field=(label,name,type='text',required=true)=>`<label class="champ">${label}<input name="${name}" type="${type}" ${required?'required':''} ${type==='number'?'min="0" step="1"':''}></label>`;
  function add(host,tag,text){const e=document.createElement(tag);e.textContent=text;host.append(e);return e;}
  async function mount(host,venueId,discret=false){
    const proteger=()=>discret&&(host.dataset.brouillonOffre==='oui'||(host.contains(document.activeElement)&&document.activeElement.matches('input,textarea,select')));
    if(proteger())return;
    const endpoint=venueId?`/api/venues/${encodeURIComponent(venueId)}/supplier-offers`:'/api/supplier/offers';
    let status;
    try{
      const [offers,products]=await Promise.all([API.get(endpoint),venueId?API.get(`/api/venues/${encodeURIComponent(venueId)}/reserve`):[]]);
      if(proteger())return;
      host.dataset.brouillonOffre='';
      host.oninput=e=>{if(e.target.closest('form'))host.dataset.brouillonOffre='oui';};
      host.replaceChildren();add(host,'h2','Offres d’Approvisionnement');status=add(host,'p','');status.setAttribute('role','status');
      function form(parent,html,submit,label){const f=document.createElement('form');f.className='formulaire';f.innerHTML=html;parent.append(f);const b=add(f,'button',label);b.className='bouton secondaire';f.onsubmit=async e=>{e.preventDefault();b.disabled=true;try{await submit(Object.fromEntries(new FormData(f)));await mount(host,venueId);}catch(e){status.textContent=e.message;b.disabled=false;}};return f;}
      function action(parent,label,fn){const b=add(parent,'button',label);b.type='button';b.className='bouton secondaire';b.onclick=async()=>{b.disabled=true;try{await fn();await mount(host,venueId);}catch(e){status.textContent=e.message;b.disabled=false;}};}
      if(venueId){const f=form(host,`<label class="champ">Produit<select name="productId" required></select></label>${field('Quantité','quantity','number')}${field('Prix unitaire souhaité (FCFA)','price','number',false)}${field('Lieu de livraison','place')}${field('Livraison souhaitée','deliveryOn','date')}${field('Date limite de réponse','deadline','date')}<label class="champ">Caractéristiques et conditions<textarea name="details" maxlength="2000"></textarea></label><label><input type="checkbox" name="publish"> Publier immédiatement</label>`,b=>API.post(endpoint,{...b,publish:b.publish==='on'}),'Enregistrer le besoin');for(const p of products.filter(p=>p.track_stock))f.elements.productId.add(new Option(p.name,p.product_id));}
      if(!offers.length)add(host,'p','Aucune offre pour le moment.');
      for(const o of offers){const card=add(host,'article','');card.className='carte';add(card,'h3',`${o.product_name} · ${labels[o.effective_status]||o.effective_status}`);add(card,'p',`${o.quantity} ${Number(o.quantity)===1?'unité':'unités'} — ${o.delivery_place} · livraison souhaitée : ${String(o.delivery_on).slice(0,10)} · réponse jusqu’au ${String(o.deadline).slice(0,10)}${o.target_price!=null?` · ${o.target_price} FCFA/unité souhaités`:''}`);if(o.venue_name)add(card,'p',o.venue_name);if(o.details)add(card,'p',o.details);
        if(venueId){const transition=status=>API.patch(`${endpoint}/${o.id}`,{status});if(o.effective_status==='draft')action(card,'Publier',()=>transition('published'));if(['draft','published','replied'].includes(o.effective_status))action(card,'Annuler',()=>transition('cancelled'));if(o.effective_status==='delivered')action(card,'Clôturer',()=>transition('closed'));for(const r of o.replies||[]){const line=add(card,'div',`${r.supplier_name} : ${r.quantity} × ${r.unit_cost_xof} FCFA, livraison le ${String(r.delivery_on).slice(0,10)}${r.note?` — ${r.note}`:''} `);if(['published','replied'].includes(o.effective_status))action(line,'Retenir la proposition',()=>API.post(`${endpoint}/${o.id}/select`,{replyId:r.id}));}}
        else if(['published','replied'].includes(o.effective_status)){const f=form(card,`${field('Quantité proposée','quantity','number')}${field('Prix unitaire proposé (FCFA)','price','number')}${field('Date de livraison','deliveryOn','date')}${field('Note','note','text',false)}`,b=>API.post(`${endpoint}/${o.id}/reply`,b),o.reply_id?'Modifier la réponse':'Envoyer une réponse');f.elements.quantity.value=o.quantity;f.elements.price.value=o.target_price??'';f.elements.deliveryOn.value=String(o.delivery_on).slice(0,10);}
      }
    }catch(e){if(status||!discret)(status||add(host,'p','')).textContent=e.message;}
  }
  return {mount,actualiser:host=>mount(host,null,true)};
})();
