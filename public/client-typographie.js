'use strict';
(()=>{
 let busy=false;
 async function refresh(){if(busy||document.hidden)return;busy=true;
  try{const r=await fetch('/api/public/settings',{cache:'no-store'});if(!r.ok)return;const {data}=await r.json();if(['large','extra_large','maximum'].includes(data?.clientTextSize))document.documentElement.dataset.clientTextSize=data.clientTextSize;}
  catch{}finally{busy=false;}
 }
 setInterval(refresh,5000);document.addEventListener('visibilitychange',refresh);window.addEventListener('focus',refresh);
})();
