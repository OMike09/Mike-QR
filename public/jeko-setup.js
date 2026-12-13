'use strict';
window.JekoSetup={async mount(root,venueId,cardClass='carte'){
 if(!venueId)return;
 const section=document.createElement('section');section.className=cardClass;section.dataset.jekoSetup='';
 section.innerHTML=`<h2>Paiements · Jèko</h2><p role="status" data-jeko-status>Vérification du statut…</p><div data-jeko-body hidden>
 <p>Établissement : <strong data-jeko-venue></strong></p>
 <p>Le raccordement attend l’activation de Klean Services par Jèko. Aucun paiement ni reversement n’est disponible.</p>
 <details><summary>J’ai déjà un compte Jèko</summary><p>Lorsque le service sera activé, Klean Services enverra une demande de rattachement. Le propriétaire ou directeur devra l’approuver dans Jèko.</p></details>
 <details><summary>Je n’ai pas de compte Jèko</summary><p>Lorsque le service sera activé, vous pourrez suivre le parcours d’inscription et de vérification d’identité de Jèko.</p></details>
 <p>Ne communiquez jamais votre PIN, votre code SMS ni votre clé API.</p></div>`;
 root.prepend(section);
 const status=section.querySelector('[data-jeko-status]');
 try{
  const setup=await API.get('/api/venues/'+encodeURIComponent(venueId)+'/jeko/setup');
  if(setup.venueId!==venueId||setup.status!=='not_connected'||setup.setupAvailable!==false||setup.checkoutEnabled!==false||setup.payoutEnabled!==false)throw Error('Statut indisponible');
  section.querySelector('[data-jeko-venue]').textContent=setup.venueName;
  status.textContent='Non connecté';section.querySelector('[data-jeko-body]').hidden=false;
 }catch{status.textContent='Impossible de vérifier la configuration Jèko.';}
}};
