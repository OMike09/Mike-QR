/* Navigation locale aux espaces authentifiés : ne renvoie jamais vers une origine externe. */
window.NavigationRetour=(()=>{
 const token=history.state?.mdRouteToken || Math.random().toString(36).slice(2);
 const scroll=new Map(), drafts=new WeakMap();
 let depth=history.state?.mdRouteToken===token?history.state.mdRouteDepth||0:0;
 let route=location.hash, root, button, touch, pending=false, signingOut=false;
 function values(form){return JSON.stringify(Array.from(new FormData(form),([k,v])=>[k,typeof v==='string'?v:[v.name,v.size,v.lastModified]]));}
 const editable=form=>form instanceof HTMLFormElement&&!form.matches('[role=search],[data-filter],[data-filters],[data-navigation-ignore]')&&!!form.querySelector('input:not([type=hidden]),textarea,select');
 function dirty(){return !!root&&Array.from(root.querySelectorAll('form')).some(f=>drafts.has(f)&&drafts.get(f)!==values(f));}
 const consent=()=>!dirty()||window.confirm('Des modifications ne sont pas enregistrées. Quitter cette page ?');
 function save(){if(root)scroll.set(route,{page:window.scrollY,panel:root.parentElement?.scrollTop||0});}
 function draw(){if(button)button.hidden=depth<1||!location.hash||/^#\/?tableau-de-bord$/.test(location.hash);}
 function back(){if(depth<1||pending||!consent())return;save();pending=true;history.back();setTimeout(()=>{pending=false;},800);}
 function rendered(){const position=scroll.get(location.hash);if(!position)return;requestAnimationFrame(()=>{window.scrollTo(0,position.page);if(root?.parentElement)root.parentElement.scrollTop=position.panel;});}
 function mount(container){
   if(!container||root)return;
   root=container;history.replaceState({...history.state,mdRouteToken:token,mdRouteDepth:depth},'');
   button=document.createElement('button');button.type='button';button.className='bouton secondaire';button.style.marginBlock='.5rem';button.textContent='← Retour';button.addEventListener('click',back);root.before(button);draw();
   const capture=e=>{const f=e.target.form;if(editable(f)&&root.contains(f)&&!drafts.has(f))drafts.set(f,values(f));};
   root.addEventListener('focusin',capture);root.addEventListener('pointerdown',capture,true);
   root.addEventListener('reset',e=>drafts.delete(e.target));
   document.addEventListener('click',e=>{const a=e.target.closest?.('a[href^="#/"]');if(!a||a.hash===route||e.button!==0||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;if(!consent()){e.preventDefault();e.stopImmediatePropagation();return;}save();},true);
   window.addEventListener('hashchange',()=>{
     const state=history.state;
     if(location.hash===route)return;
     if(state?.mdRouteToken===token){depth=state.mdRouteDepth||0;}
     else{depth+=1;history.replaceState({...state,mdRouteToken:token,mdRouteDepth:depth},'');}
     route=location.hash;pending=false;draw();
   },true);
   window.addEventListener('beforeunload',e=>{if(!signingOut&&dirty()){e.preventDefault();e.returnValue='';}});
   // En Safari les gestes système ont priorité : le navigateur gère son propre retour.
   const standalone=matchMedia('(display-mode: standalone)').matches||navigator.standalone;
   if(/iPhone|iPad|iPod/.test(navigator.userAgent)&&!standalone)return;
   document.addEventListener('touchstart',e=>{
     const point=e.touches[0];touch=null;
     if(e.touches.length!==1||!point||point.clientX<9||point.clientX>28||depth<1||button.hidden||
       document.querySelector('dialog[open],.lateral.ouverte,#barre.ouverte')||e.target.closest?.('input,textarea,select,button,a,table,canvas,[contenteditable], [data-no-swipe]'))return;
     for(let el=e.target;el&&el!==document.body;el=el.parentElement)if(el.scrollWidth>el.clientWidth+8&&/auto|scroll/.test(getComputedStyle(el).overflowX))return;
     touch={x:point.clientX,y:point.clientY,start:performance.now()};
   },{passive:true});
   document.addEventListener('touchcancel',()=>{touch=null;},{passive:true});
   document.addEventListener('touchmove',e=>{if(touch&&Math.abs(e.touches[0].clientY-touch.y)>40)touch=null;},{passive:true});
   document.addEventListener('touchend',e=>{
     const start=touch;touch=null;if(!start)return;const p=e.changedTouches[0];
     if(p&&p.clientX-start.x>80&&Math.abs(p.clientY-start.y)<35&&performance.now()-start.start<750)back();
   },{passive:true});
 }
 window.addEventListener('pageshow',e=>{if(e.persisted){document.documentElement.style.visibility='hidden';location.reload();}});
 async function logout(button){
   if(signingOut)return;
   signingOut=true;if(button)button.disabled=true;
   try{
     const response=await fetch('/api/auth/logout',{method:'POST',credentials:'same-origin',cache:'no-store'});
     if(!response.ok)throw new Error('logout');
     window.CIRCUIT?.arreter();window.MessagesInternes?.arreter();
     document.documentElement.style.visibility='hidden';
     location.replace('/');
   }catch{
     signingOut=false;if(button)button.disabled=false;
     window.alert('La session n’a pas pu être fermée. Vérifiez la connexion et réessayez.');
   }
 }
 return {mount,rendered,back,consent,logout};
})();
