window.AdminConsignments=(()=>{
  async function vue(host){
    const {echapper}=UI;
    host.innerHTML='<section class="bloc"><h2>Consignations des Établissements</h2><form role="search"><label>Établissement ou référence <input name="q" maxlength="120"></label> <button type="submit">Rechercher</button></form><p role="status" data-result></p><div data-list style="overflow-x:auto"></div></section>';
    const form=host.querySelector('form'),list=host.querySelector('[data-list]'),status=host.querySelector('[data-result]');
    let request=0;
    async function load(){
      const sequence=++request;status.textContent='Chargement…';
      try{
        const rows=await API.get(`/api/admin/consignments?q=${encodeURIComponent(form.elements.q.value.trim())}`);
        if(sequence!==request)return;
        status.textContent=rows.length===100?'100 résultats les plus récents. Affinez la recherche au besoin.':`${rows.length} ${rows.length===1?'résultat':'résultats'}`;
        list.innerHTML=rows.length?`<table><thead><tr><th>Établissement</th><th>Référence</th><th>Client</th><th>Consignation</th><th>Solde</th><th>Date du Dépôt</th><th>Responsable</th></tr></thead><tbody>${rows.map(r=>`<tr>${[r.venue_name,r.public_code,r.party_name,r.type_name,r.cancelled?'Annulée':`${r.remaining} ${r.unit_label}`,new Date(r.created_at).toLocaleString('fr'),r.actor_name||'—'].map(x=>`<td>${echapper(x)}</td>`).join('')}</tr>`).join('')}</tbody></table>`:'';
      }catch(e){if(sequence===request){list.textContent='';status.textContent=e.message;}}
    }
    form.onsubmit=e=>{e.preventDefault();load();};await load();
  }
  return {vue};
})();
