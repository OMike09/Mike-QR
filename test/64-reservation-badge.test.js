'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
test('Badge Hôtel : 0 → 1 → 0, reprise réseau, réponse d’un ancien hôtel ignorée',async()=>{
 const window=new EventTarget(),document=new EventTarget(),navigator={onLine:true};let tick,pending=0,resolve,hold=false,sounds=0;window.HotelReservationSound={play(){sounds++;}};
 const a={textContent:'',setAttribute(){},hasAttribute(){return false;}},b={...a};
 const flush=()=>new Promise(setImmediate);
 vm.runInNewContext(fs.readFileSync(require.resolve('../public/hotellerie/reservation-badge.js'),'utf8'),{window,document,navigator,setInterval(f){tick=f;return 1;},clearInterval(){},API:{get(url){assert.match(url,/reservations\/pending-count$/);return hold?new Promise(r=>{resolve=r;}):Promise.resolve({pending});}}});
 const stop=window.HotelReservationBadge.watch('/hotel-a',()=>[a,b]);await flush();assert.equal(a.hidden,true);assert.equal(sounds,0);
 pending=1;await tick();assert.equal(a.textContent,'1');assert.equal(b.textContent,'1');assert.equal(sounds,1);await tick();assert.equal(sounds,1);
 navigator.onLine=false;pending=0;await tick();assert.equal(a.textContent,'1');
 navigator.onLine=true;window.dispatchEvent(new Event('online'));await flush();assert.equal(a.hidden,true);assert.equal(b.hidden,true);
 hold=true;const old=tick();stop();resolve({pending:9});await old;assert.equal(a.textContent,'');assert.equal(sounds,1);
});
