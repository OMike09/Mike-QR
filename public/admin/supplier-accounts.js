window.SupplierAccounts = (() => {
  const path='/api/admin/supplier-accounts';
  const {echapper,confirmer}=UI;
  async function vue(host){
    host.innerHTML='<p role="status">Chargement des comptes fournisseurs…</p>';
    const [accounts,links]=await Promise.all([API.get(path),API.get(`${path}/options`)]);
    host.innerHTML=`<section class="bloc"><h2>Créer un Compte Fournisseur</h2><form class="formulaire" data-create>
      ${[['company','Entreprise'],['contact','Responsable'],['username','Identifiant'],['phone','Téléphone'],['whatsapp','WhatsApp'],['address','Adresse'],['categories','Catégories de produits'],['commercialInfo','Informations commerciales']].map(([key,label],i)=>`<label class="champ">${label}<input name="${key}" ${i<3?'required':''}></label>`).join('')}
      <label class="champ">Mot de passe provisoire<input name="password" required type="password" autocomplete="new-password"></label><button class="principal">Créer le compte</button>
      </form></section><section class="bloc"><h2>Comptes Fournisseurs</h2><p data-info role="status"></p><div data-accounts></div></section>`;
    const list=host.querySelector('[data-accounts]'),info=host.querySelector('[data-info]');
    function act(form, fn){form.onsubmit=async e=>{e.preventDefault();const button=e.submitter;button.disabled=true;try{await fn(Object.fromEntries(new FormData(form)));await vue(host);}catch(e){info.textContent=e.message;}finally{button.disabled=false;}};}
    act(host.querySelector('[data-create]'),data=>API.post(path,data));
    if(!accounts.length)list.textContent='Aucun compte fournisseur.';
    for(const a of accounts){
      const article=document.createElement('article');article.className='bloc';
      const linked=links.filter(s=>s.linked_user_id===a.user_id);
      const free=links.filter(s=>!s.linked_user_id);
      article.innerHTML=`<h3>${echapper(a.company)}</h3><p>${echapper(a.contact)} · ${echapper(a.username)} · ${a.status==='active'?'Actif':'Suspendu'}</p>
        <p>Fiches liées : ${linked.map(x=>`${echapper(x.venue_name)} — ${echapper(x.name)}`).join(', ')||'Aucune'}</p>
        ${free.length?`<form data-link><label>Fiche à associer <select required name="supplierId"><option value="">Choisir…</option>${free.map(x=>`<option value="${echapper(x.id)}">${echapper(x.venue_name)} — ${echapper(x.name)}</option>`).join('')}</select></label><button class="secondaire">Associer</button></form>`:''}
        <details><summary>Modifier le Profil</summary><form class="formulaire" data-profile>
        ${[['company','Entreprise'],['contact','Responsable'],['phone','Téléphone'],['whatsapp','WhatsApp'],['address','Adresse'],['categories','Catégories de produits'],['commercialInfo','Informations commerciales']].map(([key,label],i)=>`<label class="champ">${label}<input name="${key}" value="${echapper(a[key==='commercialInfo'?'commercial_info':key]||'')}" ${i<2?'required':''}></label>`).join('')}
        <button type="submit">Enregistrer le Profil</button></form></details>
        <details><summary>Réinitialiser l’Accès</summary><form class="formulaire" data-reset><label class="champ">Nouveau mot de passe provisoire<input name="password" type="password" required autocomplete="new-password"></label><button type="submit">Réinitialiser et Fermer les Sessions</button></form></details>
        <button type="button" class="secondaire" data-toggle>${a.status==='active'?'Suspendre':'Réactiver'}</button>`;
      act(article.querySelector('[data-profile]'),data=>API.put(`${path}/${a.user_id}/profile`,data));
      act(article.querySelector('[data-reset]'),data=>API.post(`${path}/${a.user_id}/reset-access`,data));
      const link=article.querySelector('[data-link]');if(link)act(link,({supplierId})=>API.put(`${path}/${a.user_id}/links/${supplierId}`,{}));
      const toggle=article.querySelector('[data-toggle]');toggle.onclick=async()=>{const suspend=a.status==='active';if(!await confirmer({titre:suspend?'Suspendre ce fournisseur ?':'Réactiver ce fournisseur ?',texte:suspend?'Les sessions de ce compte seront fermées.':'Le compte pourra de nouveau se connecter.',libelle:suspend?'Suspendre':'Réactiver',danger:suspend}))return;toggle.disabled=true;try{await API.patch(`${path}/${a.user_id}`,{status:suspend?'suspended':'active'});await vue(host);}catch(e){info.textContent=e.message;toggle.disabled=false;}};
      list.append(article);
    }
  }
  return {vue};
})();
