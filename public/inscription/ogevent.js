'use strict';
(()=>{
const $=id=>document.getElementById(id),form=$('ogevent-application');
function select(type){$('signup-ogevent').hidden=type!=='ogevent';$('bloc-inscription').hidden=type!=='merchant';$('bloc-confirmation').hidden=true;$('bloc-etat').hidden=true;}
$('choose-ogevent').onclick=()=>select('ogevent');$('choose-merchant').onclick=()=>select('merchant');
form.onsubmit=async e=>{e.preventDefault();const b=form.querySelector('button'),s=form.querySelector('[role=status]');b.disabled=true;try{await API.post('/api/public/ogevent/applications',Object.fromEntries(new FormData(form)));form.reset();s.textContent='Demande transmise pour validation. Le PDG vous communiquera le code initial après approbation.';}catch(error){s.textContent=error.message;}finally{b.disabled=false;}};
})();
