'use strict';
(()=>{const a=document.querySelector('#platform-agents-link');if(!a)return;fetch('/api/platform-agents',{cache:'no-store'}).then(r=>{a.hidden=!r.ok;}).catch(()=>{});})();
