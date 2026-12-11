(() => {
 'use strict';
 const zone=document.querySelector('#emplacements-photos'), indication=document.querySelector('#etat-photos');
 if(!zone||!indication)return;
 const valeurs=[null,null],revisions=[0,0],actif=[false,false];
 async function preparer(file){
  if(file.size>8_000_000||!file.size)throw Error('Choisissez une photo de 8 Mo maximum.');
  if(!/\.(jpe?g|png|webp)$/i.test(file.name)||(file.type&&!/^image\/(jpeg|png|webp)$/.test(file.type)))throw Error('Format accepté : JPEG, JPG, PNG ou WebP.');
  const temporaire=URL.createObjectURL(file);
  try{
   const image=new Image();image.src=temporaire;await image.decode();
   if(image.naturalWidth*image.naturalHeight>32_000_000)throw Error('Photo trop grande : utilisez une résolution inférieure.');
   const toile=document.createElement('canvas');
   for(const [max,q] of [[1280,.82],[1120,.74],[960,.67],[768,.60]]){
    const ratio=Math.min(1,max/Math.max(image.naturalWidth,image.naturalHeight));
    toile.width=Math.max(1,Math.round(image.naturalWidth*ratio));toile.height=Math.max(1,Math.round(image.naturalHeight*ratio));
    const ctx=toile.getContext('2d',{alpha:false});ctx.fillStyle='white';ctx.fillRect(0,0,toile.width,toile.height);ctx.drawImage(image,0,0,toile.width,toile.height);
    let data=toile.toDataURL('image/webp',q);
    if(!data.startsWith('data:image/webp;'))data=toile.toDataURL('image/jpeg',q);
    if(data.split(',')[1].length*3/4<=390000)return data;
   }
   throw Error('Impossible de compresser cette photo. Essayez un autre fichier.');
  }finally{URL.revokeObjectURL(temporaire);}
 }
 for(let i=0;i<2;i++){
  const bloc=document.createElement('div');bloc.innerHTML=`<label class="champ">Photo ${i+1} (facultative)<input type="file" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"></label><img hidden width="140" alt="Aperçu de la photo ${i+1}"><button type="button" class="bouton secondaire" hidden>Supprimer la photo ${i+1}</button>`;zone.append(bloc);
  const input=bloc.querySelector('input'),img=bloc.querySelector('img'),supprimer=bloc.querySelector('button');
  input.addEventListener('change',async()=>{
   const file=input.files[0];if(!file)return;
   const generation=++revisions[i];actif[i]=true;indication.textContent=`Préparation de la photo ${i+1}…`;
   try{const data=await preparer(file);if(generation!==revisions[i])return;valeurs[i]=data;img.src=data;img.hidden=false;supprimer.hidden=false;indication.textContent=`Photo ${i+1} prête.`;}
   catch(e){if(generation===revisions[i])indication.textContent=`Photo ${i+1} : ${e.message||'fichier illisible'}`;}
   finally{if(generation===revisions[i]){actif[i]=false;input.value='';}}
  });
  supprimer.onclick=()=>{revisions[i]++;actif[i]=false;valeurs[i]=null;input.value='';img.removeAttribute('src');img.hidden=true;supprimer.hidden=true;indication.textContent=`Photo ${i+1} supprimée.`;};
 }
 window.PhotosInscription={valeurs:()=>valeurs.filter(Boolean),occupe:()=>actif.some(Boolean)};
})();
