'use strict';
// Confirme les écritures métier connues, jamais la lecture, l'authentification ni un test.
window.KleanConfirmation=(()=>{
 const writes=new Set(['POST','PUT','PATCH','DELETE']);
 const allowed=[
  /^\/api\/admin\/(?:accounts|apparence|countries|country-reconciliation|hotel|maintenance|manager-profiles|managers|merchants|navigation-palette|ogevent|qr-publics|service-settings|sessions|settings|supplier-accounts|ticker|users|venues)(?:\/|$)/,
  /^\/api\/(?:manager\/me|auth\/profile\/photo|auth\/change-password)$/,
  /^\/api\/merchant\/(?:cash-visibility|categories|products|theme|venue)(?:\/|$)/,
  /^\/api\/qr-gallery\/(?:admin|requests)(?:\/|$)/,
  /^\/api\/venues(?:\/[^/]+(?:\/(?:annulations|categories|circuit|consignments|credits|expenses|feature-controls|manual-receipts|orders|payments|procurement-offers|purchase-orders|qr-public|reserve|service-settings|staff|stocks|suppliers|supplier-offers|tables)(?:\/.*)?|\/hotel\/(?:activity\/request|blocks|categories|expenses|finance|guests|housekeeping|profile|public-ordering|qr-branding|rates|reception|reservations|room-requests|rooms|services|settings|team)(?:\/.*)?)?)?$/,
  /^\/api\/supplier\/offers\/[^/]+\/reply$/,
  /^\/api\/ogevent\/(?:organization|personal-pin|events(?:\/[^/]+\/(?:agents|participants|services|settings)(?:\/.*)?)?)$/,
  /^\/api\/(?:messages|ogevent\/messages\/[^/]+)$/,
 ];
 const silent=/(?:\/(?:lire|read|verify|lookup|preview|test|check|status-public|estimate|quote)(?:\/|$)|^\/api\/auth\/(?:login|logout))/;
 let el,timer,queued;
 function show(text){
  if(!el){el=document.createElement('div');el.className='klean-confirmation';el.dataset.kleanConfirmation='';el.setAttribute('role','status');el.setAttribute('aria-atomic','true');document.body.append(el);}
  clearTimeout(timer);clearTimeout(queued);
  el.hidden=false;el.replaceChildren();
  queued=setTimeout(()=>{const mark=document.createElement('span');mark.textContent='✓';mark.setAttribute('aria-hidden','true');const message=document.createElement('span');message.textContent=text;el.replaceChildren(mark,message);},30);
  timer=setTimeout(()=>{el.hidden=true;},4500);
 }
 function response(res,result,method,resource){
  if(!writes.has(method)||![200,201,204].includes(res?.status)||res.redirected)return;
  if(typeof resource!=='string'||!resource.startsWith('/api/'))return;
  const path=resource.split(/[?#]/,1)[0];
  if(silent.test(path)||!allowed.some(rule=>rule.test(path)))return;
  if(res.status!==204&&(!result||typeof result!=='object'||Array.isArray(result)||!('data' in result||result.ok===true)))return;
  const data=result?.data;
  if(result?.error||result?.ok===false||data?.error||data?.ok===false||data?.success===false||['error','failed','failure'].includes(data?.status))return;
  const message=/^\/api\/(?:messages$|ogevent\/messages\/)|\/reservations\/[^/]+\/messages$/.test(path)?'Message envoyé.':
   /\/housekeeping\/(?:assignments|[^/]+\/assignment)$/.test(path)?'Affectations enregistrées.':
   path==='/api/auth/change-password'?'Modification du mot de passe enregistrée.':
   method==='DELETE'?'Modification enregistrée.':'Action enregistrée.';
  show(message);
 }
 return {response};
})();
