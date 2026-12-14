'use strict';
window.OgConversation={watch(){
 let count=0,latest,busy=false,timer;
 const paint=()=>document.querySelectorAll('[data-message-count]').forEach(b=>{b.textContent=count||'';b.hidden=!count;b.setAttribute('aria-label',`${count} ${Number(count)===1?'message non lu':'messages non lus'}`);});
 async function check(){if(busy)return;busy=true;try{
  const r=await fetch('/api/ogevent/messages/inbox',{cache:'no-store'});if(!r.ok)return;
  const {data}=await r.json(),incoming=BigInt(data.latestIncoming||'0');
  if(latest!==undefined&&incoming>latest)window.MessagesInternes?.signal('Nouveau message OrgEvent');
  latest=incoming;count=data.unread;paint();
 }catch{}finally{busy=false;}}
 const start=()=>{if(!timer){void check();timer=setInterval(check,4000);}};
 const stop=()=>{clearInterval(timer);timer=null;};
 window.addEventListener('pagehide',stop);window.addEventListener('pageshow',start);
 start();return paint;
},mount(root){
 const el=(tag,text)=>{const x=document.createElement(tag);x.textContent=text||'';return x;};
 const title=el('h2','Messages OrgEvent'),sound=el('button','Activer le son'),picker=el('select'),list=el('ol'),form=el('form'),body=el('textarea'),send=el('button','Envoyer'),status=el('p'),older=el('button','Messages précédents');
 picker.setAttribute('aria-label','Organisateur');body.setAttribute('aria-label','Votre message');body.maxLength=3000;body.required=true;status.setAttribute('role','status');form.append(body,send);sound.type='button';root.replaceChildren(title,sound,picker,older,list,form,status);window.MessagesInternes?.bindSound(sound,e=>status.textContent=e.message);
 let selected='',old=[],fresh=[],busy=false;
 async function request(path,data){const r=await fetch('/api/ogevent/messages/'+path,{cache:'no-store',...(data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{})});const x=await r.json();if(!r.ok)throw Error(x.error||'Erreur de messagerie');window.KleanConfirmation?.response(r,x,data?'POST':'GET','/api/ogevent/messages/'+path);return x.data;}
 function paint(){list.replaceChildren(...[...fresh,...old].reverse().map(m=>el('li',`${m.from_admin?'Administration':'OrgEvent'} · ${new Date(m.sent_at).toLocaleString('fr')} — ${m.body}`)));}
 async function update(){if(busy)return;busy=true;try{const inbox=await request('inbox');if(!root.isConnected)return;const keep=selected;picker.replaceChildren(...inbox.threads.map(x=>new Option(x.display_name+(x.unread?` (${x.unread})`:''),x.id)));if([...picker.options].some(o=>o.value===keep))picker.value=keep;if(selected!==picker.value){selected=picker.value;old=[];fresh=[];}picker.hidden=picker.options.length<2;form.hidden=!selected;older.hidden=!selected;if(!selected)return;const current=selected,rows=await request(current);if(current!==selected||!root.isConnected)return;fresh=rows.filter(m=>!old.some(x=>x.id===m.id));paint();if(rows.length&&!document.hidden)await request(current+'/read',{through:rows[0].id});}catch(e){status.textContent=e.message;}finally{busy=false;}}
 picker.onchange=()=>{selected=picker.value;old=[];fresh=[];list.replaceChildren();void update();};
 older.onclick=async()=>{try{const last=(old.length?old:fresh).at(-1);if(!last)return;const rows=await request(selected+'?before='+last.id);old.push(...rows);paint();if(!rows.length)status.textContent='Début de la conversation.';}catch(e){status.textContent=e.message;}};
 form.onsubmit=async e=>{e.preventDefault();send.disabled=true;try{await request(selected,{body:body.value});body.value='';status.textContent='';await update();}catch(error){status.textContent=error.message;}finally{send.disabled=false;}};
 void update();const timer=setInterval(()=>{if(!root.isConnected){clearInterval(timer);return;}void update();},4000);
}};
