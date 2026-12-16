'use strict';
// Import local : aucun chemin de l’archive n’est extrait sur disque.
async function lireColisGalerie(file){
 const limite=40*1024*1024, maxImage=2000000;
 if(file.size>limite)throw Error('Archive limitée à 40 Mo.');
 const buf=await file.arrayBuffer(),b=new Uint8Array(buf),d=new DataView(buf),txt=new TextDecoder('utf-8',{fatal:true});
 let end=-1;for(let i=b.length-22;i>=Math.max(0,b.length-65557);i--)if(d.getUint32(i,true)===0x06054b50&&i+22+d.getUint16(i+20,true)===b.length){end=i;break;}
 if(end<0||d.getUint16(end+4,true)||d.getUint16(end+6,true))throw Error('Archive ZIP illisible ou fractionnée.');
 const count=d.getUint16(end+10,true),start=d.getUint32(end+16,true);let pos=start,total=0;
 if(count>250||count!==d.getUint16(end+8,true)||start+d.getUint32(end+12,true)!==end)throw Error('Archive ZIP non prise en charge.');
 const items=new Map();
 for(let i=0;i<count;i++){
  if(pos+46>end||d.getUint32(pos,true)!==0x02014b50)throw Error('Index ZIP invalide.');
  const flags=d.getUint16(pos+8,true),method=d.getUint16(pos+10,true),packed=d.getUint32(pos+20,true),size=d.getUint32(pos+24,true),nameSize=d.getUint16(pos+28,true),offset=d.getUint32(pos+42,true);
  const next=pos+46+nameSize+d.getUint16(pos+30,true)+d.getUint16(pos+32,true);
  if(next>end)throw Error('Index ZIP incomplet.');
  const name=txt.decode(b.subarray(pos+46,pos+46+nameSize));pos=next;
  if(!/\.(jpg|jpeg|png|webp)$/i.test(name)&&name!=='Liste-des-51-images.csv'&&!/(^|\/)Liste-des-\d+-images\.csv$/i.test(name))continue;
  if(name.startsWith('/')||name.includes('\\')||name.split('/').includes('..')||items.has(name)||flags&1||![0,8].includes(method)||size<1||size>maxImage||(total+=size)>limite)throw Error('Archive non compatible : chemin, compression ou taille de fichier incorrecte.');
  if(offset+30>start||d.getUint32(offset,true)!==0x04034b50||d.getUint16(offset+8,true)!==method)throw Error('En-tête ZIP invalide.');
  const p=offset+30+d.getUint16(offset+26,true)+d.getUint16(offset+28,true);
  if(p+packed>start)throw Error('Données ZIP incomplètes.');
  items.set(name,{method,size,bytes:b.subarray(p,p+packed)});
 }
 if(pos!==end)throw Error('Index ZIP incomplet.');
 const read=async item=>{
  if(item.method===0){if(item.bytes.length!==item.size)throw Error('Taille ZIP incorrecte.');return item.bytes;}
  if(typeof DecompressionStream!=='function')throw Error('Ce navigateur ne peut pas ouvrir le ZIP. Essaie Chrome, Edge ou Firefox à jour.');
  const reader=new Blob([item.bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(),out=new Uint8Array(item.size);let p=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;if(p+value.length>out.length)throw Error('Taille décompressée excessive.');out.set(value,p);p+=value.length;}}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  if(p!==out.length)throw Error('Fichier ZIP incomplet.');return out;
 };
 const images=[...items.keys()].filter(n=>/\.(jpg|jpeg|png|webp)$/i.test(n));if(!images.length||images.length>100)throw Error('Le colis doit contenir entre 1 et 100 images.');
 const index=[...items.keys()].filter(n=>/(^|\/)Liste-des-\d+-images\.csv$/i.test(n));if(index.length>1)throw Error('Plusieurs listes CSV dans le colis.');
 const ident=new Map();
 if(index.length){
  const csv=txt.decode(await read(items.get(index[0]))).replace(/^\uFEFF/,'');
  // Les champs de ce manifeste sont séparés par des points-virgules et peuvent être entre guillemets.
  function colonnes(ligne){const out=[];let s='',q=false;for(let i=0;i<ligne.length;i++){const c=ligne[i];if(c==='"'){if(q&&ligne[i+1]==='"'){s+='"';i++;}else q=!q;}else if(c===';'&&!q){out.push(s);s='';}else s+=c;}if(q)throw Error('Liste CSV illisible.');return [...out,s];}
  const prefix=index[0].slice(0,index[0].lastIndexOf('/')+1);
  const lines=csv.split(/\r?\n/).filter(x=>x.trim());const head=colonnes(lines.shift()||'');
  const ni=head.indexOf('Nom à publier'),ci=head.indexOf('Catégorie'),fi=head.indexOf('Fichier JPG');if([ni,ci,fi].includes(-1))throw Error('Colonnes de la liste CSV non reconnues.');
  for(const l of lines){const row=colonnes(l),p=prefix+(row[fi]||'');if(!images.includes(p)||ident.has(p))throw Error('Image absente ou répétée dans la liste CSV : '+p);ident.set(p,[row[ni].trim(),row[ci].trim()]);}
  if(ident.size!==images.length)throw Error('Certaines images ne figurent pas dans la liste CSV.');
 }
 const out=[];
 for(const path of images){const parts=path.split('/'),filename=parts.pop(),ext=filename.split('.').pop().toLowerCase();
  const [name,category]=ident.get(path)||[filename.replace(/\.[^.]+$/,'').replace(/^\d+[-_ .]+/,'').replace(/[-_]+/g,' '),parts.pop()||'Boissons'];
  if(name.length<2||name.length>120||category.length<2||category.length>80)throw Error('Nom ou catégorie invalide : '+filename);
  out.push({name,category,filename,blob:new Blob([await read(items.get(path))],{type:'image/'+(ext==='jpg'?'jpeg':ext)})});
 }
 return out;
}
window.AdminGallery={async view(root){
 const hash=window.location.hash,e=UI.echapper;let state='pending',epoch=0;const [cfg,scope]=await Promise.all([API.get('/api/public/registration/options'),API.get('/api/qr-gallery/admin/context')]);if(window.location.hash!==hash)return;const pays=scope.multi?cfg.countries:[];const options=pays.map(p=>`<option value="${e(p.code)}">${e(p.name)}</option>`).join('');
 root.innerHTML=`<section class="bloc"><h2>QR Galerie</h2><div class="actions-fiche"><button type="button" class="secondaire" data-gallery="pending">Nouvelles Images – En attente de validation</button> <button type="button" class="secondaire" data-gallery="published">Bibliothèque officielle</button> <button type="button" class="secondaire" data-gallery="refused">Refusées</button> <button type="button" class="secondaire" data-gallery="withdrawn">Retirées</button> <button type="button" class="principal" id="new-gallery-entry">Ajouter une image</button> <button type="button" class="principal" id="import-gallery-zip">Importer un colis ZIP</button></div><div data-gallery-batch></div>${pays.length&&scope.isAdmin?`<label class="champ">Filtrer par pays<select data-gallery-country><option value="">Tous les pays</option>${options}</select></label>`:''}<p role="status"></p><div data-gallery-list></div><div data-gallery-editor></div></section>`;
 const list=root.querySelector('[data-gallery-list]'),editor=root.querySelector('[data-gallery-editor]'),status=root.querySelector('[role=status]');
 const home=editor.parentElement;
 function placer(item){const card=item?.id?list.querySelector(`[data-entry="${item.id}"]`):null;if(card)card.append(editor);else home.insertBefore(editor,list);}
 const batch=root.querySelector('[data-gallery-batch]');let importEnCours=false;
 function importer(){
  if(importEnCours)return;
  batch.innerHTML=`<form class="bloc"><h3>Importer des images en série</h3><p>Choisis le colis ZIP. Rien n’est publié avant confirmation. Les doublons seront ignorés et signalés ; aucun article existant ne sera remplacé.</p>${pays.length?`<label class="champ">Pays de publication<select name="countryCode" required ${scope.countryCode?'disabled':''}><option value="">Choisir le pays</option>${options}</select></label>`:''}<label class="champ">Colis ZIP<input type="file" name="zip" accept=".zip,application/zip" required></label><p data-batch-status role="status"></p><details hidden data-batch-preview><summary>Vérifier les noms et les catégories</summary><ol></ol></details><button type="submit" disabled>Tout publier</button> <button type="button" data-close-import>Fermer</button><ul data-batch-errors></ul></form>`;
  const f=batch.querySelector('form'),zip=f.elements.zip,sel=f.elements.countryCode,msg=f.querySelector('[data-batch-status]'),details=f.querySelector('details'),preview=details.querySelector('ol'),errors=f.querySelector('[data-batch-errors]'),submit=f.querySelector('[type=submit]'),close=f.querySelector('[data-close-import]');let rows=[],epochZip=0;
  if(sel&&scope.countryCode)sel.value=scope.countryCode;else if(sel&&filtre?.value)sel.value=filtre.value;
  close.onclick=()=>{epochZip++;batch.replaceChildren();};
  zip.onchange=async()=>{const rev=++epochZip;rows=[];submit.disabled=true;details.hidden=true;preview.replaceChildren();errors.replaceChildren();if(!zip.files[0]){msg.textContent='';return;}msg.textContent='Lecture du colis…';try{
   const result=await lireColisGalerie(zip.files[0]);if(rev!==epochZip)return;rows=result;
   for(const r of rows){const li=document.createElement('li');li.textContent=r.name+' — '+r.category;preview.append(li);}
   details.hidden=false;submit.disabled=false;submit.textContent=`Tout publier (${rows.length})`;msg.textContent=`${rows.length} images prêtes. Vérifie la liste avant de publier.`;
  }catch(err){if(rev===epochZip)msg.textContent=err.message;}};
  f.onsubmit=async ev=>{ev.preventDefault();if(importEnCours||!rows.length||sel&&!sel.value)return;
   importEnCours=true;zip.disabled=true;submit.disabled=true;close.disabled=true;if(sel)sel.disabled=true;errors.replaceChildren();
   let ok=0,ko=0;const countryCode=sel?.value;
   try{for(const [i,r] of rows.entries()){
    msg.textContent=`Publication ${i+1}/${rows.length} : ${r.name}`;
    try{const image=await new Promise((resolve,reject)=>{const rd=new FileReader();rd.onload=()=>resolve(rd.result);rd.onerror=()=>reject(Error('Fichier illisible.'));rd.readAsDataURL(r.blob);});
     await API.post('/api/qr-gallery/admin/'+(sel?'country-publish':'publish'),{name:r.name,category:r.category,image,...(sel?{countryCode}:{})});ok++;
    }catch(err){ko++;const li=document.createElement('li');li.style.color='#b42318';li.textContent=r.name+' : '+err.message;errors.append(li);}
   }
   msg.textContent=`Import terminé : ${ok} publiée(s), ${ko} non publiée(s).`;rows=[];if(ok&&f.isConnected){state='published';await load();}
   }finally{importEnCours=false;zip.disabled=false;zip.value='';close.disabled=false;if(sel&&!scope.countryCode)sel.disabled=false;}
  };
  zip.focus();
 }
 root.querySelector('#import-gallery-zip').onclick=importer;
 const filtre=root.querySelector('[data-gallery-country]');if(filtre)filtre.onchange=()=>{editor.replaceChildren();void load();};
 const preview=id=>'/api/qr-gallery/admin/preview/'+encodeURIComponent(id);
 async function load(){placer();editor.replaceChildren();for(const b of root.querySelectorAll('[data-gallery]'))b.setAttribute('aria-pressed',String(b.dataset.gallery===state));const rev=++epoch;try{const rows=await API.get('/api/qr-gallery/admin?state='+state+(filtre?.value?'&country='+encodeURIComponent(filtre.value):''));if(rev!==epoch)return;list.innerHTML=rows.length?rows.map(x=>`<article class="bloc" data-entry="${e(x.id)}"><h3>${e(x.name)} · ${e(x.category)}</h3><p>${e(x.venue_name||'Administration')} ${pays.length?'· '+e(x.countryCode||'Pays non renseigné'):''} · ${e(UI.dateHeure(x.created_at))}</p>${x.blob_id?`<img src="${preview(x.blob_id)}" width="140" alt="Aperçu de l’image" style="object-fit:contain;max-height:140px">`:''}${x.doublons?.length?`<p style="color:#b42318;font-weight:bold" role="alert">Doublon à vérifier : ${e(x.doublons.join(', '))}</p>`:''}${x.reason?`<p>${e(x.reason)}</p>`:''}<p>${(['pending','published'].includes(state)&&(!pays.length||x.countryCode))?`<button type="button" data-edit="${e(x.id)}">Modifier / publier</button>`:scope.isAdmin?`<button type="button" data-delete-entry="${e(x.id)}">Supprimer</button>`:''}</p></article>`).join(''):'<p>Aucune image dans cette liste.</p>';
 if(scope.isAdmin&&pays.length)for(const item of rows.filter(x=>state==='published'||(state==='pending'&&!x.countryCode))){
   const article=list.querySelector(`[data-entry="${item.id}"]`);if(!article)continue;
   const bouton=document.createElement('button');bouton.type='button';bouton.textContent=item.countryCode?'Déplacer vers un autre pays':'Attribuer un pays à l’image historique';article.append(bouton);bouton.onclick=()=>deplacer(item);
 }
 for(const item of rows){list.querySelector(`[data-edit="${item.id}"]`)?.addEventListener('click',()=>edit(item));list.querySelector(`[data-delete-entry="${item.id}"]`)?.addEventListener('click',()=>decision(item,'delete'));}
 }catch(err){if(rev===epoch)status.textContent=err.message;}}
 function decision(item,action){
   const retirer=action==='withdraw',supprimer=action==='delete';placer(item);
   editor.innerHTML=`<form class="bloc"><h3>${supprimer?'Supprimer définitivement':retirer?'Retirer':'Refuser'} : ${e(item.name)}</h3><p>${supprimer?'Cette entrée sera supprimée de la galerie. Les fichiers déjà utilisés par des produits ou des cadeaux sont conservés.':retirer?'L’image ne sera plus proposée dans la bibliothèque.':'Cette demande ne sera pas publiée.'}</p><label class="champ">Motif<input name="reason" minlength="3" maxlength="300" required></label>${supprimer?'<label><input type="checkbox" name="confirm" required> Je confirme la suppression définitive de cette entrée.</label>':''}<button type="submit">Confirmer</button> <button type="button" data-cancel>Annuler</button><p role="alert" style="color:#b42318"></p></form>`;
   const f=editor.querySelector('form'),btn=f.querySelector('[type=submit]');f.querySelector('[data-cancel]').onclick=()=>['pending','published'].includes(item.state)?edit(item):editor.replaceChildren();f.elements.reason.focus();
   f.onsubmit=async ev=>{ev.preventDefault();if(btn.disabled)return;btn.disabled=true;try{const reason=f.elements.reason.value.trim();await API.post(`/api/qr-gallery/admin/${item.id}/${supprimer?'delete':'decision'}`,supprimer?{reason,confirm:f.elements.confirm.checked}:{state:retirer?'withdrawn':'refused',reason});status.textContent=supprimer?'Entrée supprimée définitivement.':retirer?'Image retirée du catalogue.':'Demande refusée.';await load();}catch(err){f.querySelector('[role=alert]').textContent=err.message;}finally{btn.disabled=false;}};
 }
 function deplacer(item){
   placer(item);editor.innerHTML=`<form class="bloc" data-move-gallery><h3>Déplacer ${e(item.name)}</h3><p>Les produits utilisant déjà l’image la conserveront.</p>
     <label class="champ">Nouveau pays<select name="countryCode" required><option value="">Choisir le pays</option>${pays.filter(p=>p.code!==item.countryCode).map(p=>`<option value="${e(p.code)}">${e(p.name)}</option>`).join('')}</select></label>
     <label class="champ">Motif<input name="reason" minlength="3" maxlength="300" required></label>
     <label class="champ"><span><input name="confirm" type="checkbox" required> Je confirme le changement de pays de cette entrée</span></label>
     <button type="submit">Confirmer le déplacement</button> <button type="button" data-cancel>Annuler</button><p role="alert"></p></form>`;
   const f=editor.querySelector('form');f.querySelector('[data-cancel]').onclick=()=>editor.replaceChildren();f.scrollIntoView({block:'start'});
   f.onsubmit=async ev=>{ev.preventDefault();const b=f.querySelector('[type=submit]');if(b.disabled)return;b.disabled=true;try{
      await API.post(`/api/qr-gallery/admin/${encodeURIComponent(item.id)}/move`,{fromCountryCode:item.countryCode,countryCode:f.elements.countryCode.value,reason:f.elements.reason.value,confirm:f.elements.confirm.checked});
      editor.replaceChildren();status.textContent='Image déplacée.';await load();
   }catch(err){f.querySelector('[role=alert]').textContent=err.message;}finally{b.disabled=false;}};
   f.elements.countryCode.focus();
 }
 async function edit(item={}){placer(item);editor.innerHTML=`<form class="bloc" data-edit-gallery><h3>${item.id?'Modifier : '+e(item.name):'Préparer et publier une image'}</h3>${item.id?`<div class="actions-fiche"><button type="button" data-replace>Remplacer</button> ${item.blob_id?`<a href="/api/qr-gallery/admin/download/${e(item.id)}" download>Télécharger</a>`:''} ${scope.isAdmin?'<button type="button" class="danger" data-delete>Supprimer</button>':''} ${scope.isAdmin&&item.state==='published'?'<button type="button" data-withdraw>Retirer du catalogue</button>':''} ${item.state==='pending'?'<button type="button" data-refuse>Refuser</button>':''}</div>`:''}${pays.length?`<label class="champ">Pays de publication<select name="countryCode" required ${item.id||scope.countryCode?'disabled':''}><option value="">Choisir le pays</option>${options}</select></label><label class="champ">Marque<input name="brand" maxlength="120" value="${e(item.brand||'')}"></label>`:''}<label class="champ">Nom<input name="name" required maxlength="120" value="${e(item.name||'')}"></label><label class="champ">Catégorie<input name="category" required maxlength="80" value="${e(item.category||'')}"></label><label class="champ">Image de remplacement<input name="file" type="file" accept="image/png,image/jpeg,image/webp"></label><label class="champ">Luminosité<input name="brightness" type="range" min="0.6" max="1.5" step="0.05" value="1"></label><label class="champ"><input name="sharpen" type="checkbox"> Améliorer la netteté à la publication</label><fieldset><legend>Cadrage en pixels (facultatif)</legend><label>Gauche <input name="left" type="number" min="0"></label> <label>Haut <input name="top" type="number" min="0"></label> <label>Largeur <input name="width" type="number" min="1"></label> <label>Hauteur <input name="height" type="number" min="1"></label></fieldset><button type="button" data-preview>Aperçu du cadrage</button><canvas style="display:block;max-width:100%;height:auto"></canvas><button type="submit">Publier dans QR Galerie</button><button type="button" data-cancel>Annuler</button><p role="status"></p></form>`;
 const f=editor.querySelector('form');f.querySelector('[data-replace]')?.addEventListener('click',()=>f.elements.file.click());for(const action of ['delete','withdraw','refuse'])f.querySelector('[data-'+action+']')?.addEventListener('click',()=>decision(item,action));if(f.elements.countryCode&&(item.id||scope.countryCode))f.elements.countryCode.value=item.countryCode||scope.countryCode;const message=f.querySelector('[role=status]'),canvas=f.querySelector('canvas');f.elements.name.focus({preventScroll:true});editor.scrollIntoView({block:'nearest'});message.style.color='#b42318';let src=item.blob_id?preview(item.blob_id):'',url='';function crop(){const values=['left','top','width','height'].map(k=>f.elements[k].value);if(values.every(x=>x===''))return null;if(values.some(x=>x===''))throw Error('Complétez les quatre champs de cadrage.');return Object.fromEntries(['left','top','width','height'].map((k,i)=>[k,Number(values[i])]));}
 const refresh=async()=>{if(!src)return;try{const img=new Image();img.src=src;await img.decode();const box=crop()||{left:0,top:0,width:img.naturalWidth,height:img.naturalHeight};if(box.left+box.width>img.naturalWidth||box.top+box.height>img.naturalHeight)throw Error('Le cadrage dépasse les limites de l’image.');const scale=Math.min(1,480/Math.max(box.width,box.height));canvas.width=Math.max(1,Math.round(box.width*scale));canvas.height=Math.max(1,Math.round(box.height*scale));const ctx=canvas.getContext('2d');ctx.filter=`brightness(${Number(f.elements.brightness.value)})`;ctx.drawImage(img,box.left,box.top,box.width,box.height,0,0,canvas.width,canvas.height);message.textContent=`Image originale : ${img.naturalWidth} × ${img.naturalHeight} px`;return true;}catch(err){message.textContent=err.message;return false;}};
 f.elements.file.onchange=()=>{if(url)URL.revokeObjectURL(url);const file=f.elements.file.files[0];url=file?URL.createObjectURL(file):'';src=url||(item.blob_id?preview(item.blob_id):'');void refresh();};f.querySelector('[data-preview]').onclick=refresh;f.querySelector('[data-cancel]').onclick=()=>{if(url)URL.revokeObjectURL(url);editor.replaceChildren();};void refresh();
 f.onsubmit=async ev=>{ev.preventDefault();const submit=f.querySelector('[type=submit]');submit.disabled=true;try{const box=crop(),b=Number(f.elements.brightness.value),sharp=f.elements.sharpen.checked;const payload={id:item.id,name:f.elements.name.value,category:f.elements.category.value,crop:box,brightness:b,sharpen:sharp};const file=f.elements.file.files[0];if(file||box||b!==1||sharp){if(!src)throw Error('Choisissez une image.');if(!await refresh())throw Error('Vérifiez l’aperçu.');const blob=file||await (await fetch(src,{cache:'no-store'})).blob();if(blob.size>2000000)throw Error('Image limitée à 2 Mo.');payload.image=await new Promise((ok,no)=>{const reader=new FileReader();reader.onload=()=>ok(reader.result);reader.onerror=()=>no(Error('Image illisible.'));reader.readAsDataURL(blob);});}await API.post('/api/qr-gallery/admin/'+(pays.length?'country-publish':'publish'),{...payload,...(pays.length?{countryCode:f.elements.countryCode.value,brand:f.elements.brand.value}:{})});if(url)URL.revokeObjectURL(url);editor.replaceChildren();status.textContent='Image publiée.';state='published';await load();}catch(err){message.textContent=err.message;}finally{submit.disabled=false;}};
 }
 for(const b of root.querySelectorAll('[data-gallery]'))b.onclick=async()=>{state=b.dataset.gallery;editor.replaceChildren();await load();};root.querySelector('#new-gallery-entry').onclick=()=>edit();await load();
}};
