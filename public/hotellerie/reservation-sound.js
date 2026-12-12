'use strict';
window.HotelReservationSound=(()=>{
 const key='klean.hotel.reservation-sound';let audio,enabled=false;
 try{enabled=localStorage.getItem(key)==='on';}catch{}
 function play(){
  if(!enabled||audio?.state!=='running')return false;
  const tone=audio.createOscillator(),gain=audio.createGain(),now=audio.currentTime;
  tone.frequency.value=740;gain.gain.setValueAtTime(.08,now);gain.gain.exponentialRampToValueAtTime(.001,now+.28);
  tone.connect(gain);gain.connect(audio.destination);tone.start(now);tone.stop(now+.28);return true;
 }
 async function unlock(){const Context=window.AudioContext||window.webkitAudioContext;if(!Context)throw Error('Ce navigateur ne prend pas en charge le son.');audio??=new Context();if(audio.state!=='running')await audio.resume();}
 // Certains navigateurs exigent un nouveau geste après chaque ouverture de la page.
 window.addEventListener('pointerdown',()=>{if(enabled)void unlock().catch(()=>{});});
 function settings(target){
  const card=document.createElement('section');card.className='carte';card.innerHTML='<h2>Son de notification</h2><p>Jouer un son quand le nombre de réservations en attente augmente. Ce réglage est propre à ce navigateur.</p><button class="bouton secondaire" type="button"></button> <button class="bouton secondaire" type="button" data-test-son>Tester le son</button><p role="status"></p>';
  const toggle=card.querySelector('button'),test=card.querySelector('[data-test-son]'),status=card.querySelector('[role=status]');
  const paint=()=>{toggle.textContent=enabled?'Désactiver le son':'Activer le son';test.disabled=!enabled;};
  async function run(action){toggle.disabled=true;try{await action();}catch(err){status.textContent=err.message;}finally{toggle.disabled=false;paint();}}
  toggle.onclick=()=>run(async()=>{if(!enabled)await unlock();enabled=!enabled;try{localStorage.setItem(key,enabled?'on':'off');}catch{}status.textContent=enabled?(play()?'Son activé.':'Son activé. Touchez la page pour autoriser la lecture.'):'Son désactivé.';});
  test.onclick=()=>run(async()=>{await unlock();status.textContent=play()?'Son de test joué.':'Lecture bloquée par le navigateur.';});
  paint();target.prepend(card);
 }
 return {play,settings};
})();
