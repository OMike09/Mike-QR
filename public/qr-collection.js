'use strict';
window.QrCollection=(()=>{
  const statut={active:'Actif',blocked:'Bloqué',expired:'Expiré',disabled:'Indisponible'};
  const node=(tag,texte,classe)=>{const e=document.createElement(tag);if(texte)e.textContent=texte;if(classe)e.className=classe;return e;};
  function bouton(venueId){
    const b=node('button','Voir tous les codes QR','bouton secondaire qr-collection-open');
    b.type='button';b.addEventListener('click',()=>void ouvrir(venueId));return b;
  }
  async function ouvrir(venueId){
    if(document.querySelector('dialog.qr-collection[open]'))return;
    const endpoint='/api/venues/'+encodeURIComponent(venueId)+'/qr-collection';
    const dialog=node('dialog',null,'carte qr-collection');dialog.setAttribute('aria-labelledby','qr-collection-titre');
    const entete=node('div',null,'qr-collection-head'),titre=node('h2','Tous les codes QR');titre.id='qr-collection-titre';
    const fermer=node('button','Fermer','bouton secondaire');fermer.type='button';fermer.onclick=()=>dialog.close();
    entete.append(titre,fermer);const lieu=node('p',null,'petit-texte'),alerte=node('p','Chargement des codes QR…','petit-texte');alerte.setAttribute('role','status');
    const contenu=node('div');dialog.append(entete,lieu,alerte,contenu);document.body.append(dialog);
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});dialog.showModal();
    try{
      const {name,items,perPage}=await API.get(endpoint,{silencieux:true});
      if(!dialog.open)return;
      lieu.textContent=name;alerte.textContent='';
      if(!items.length){alerte.textContent='Aucun QR généré pour cet établissement.';return;}
      const barre=node('div',null,'qr-collection-tools');
      const selection=node('label',null,'qr-collection-label'),tous=node('input');tous.type='checkbox';selection.append(tous,document.createTextNode(' Tous les QR actifs'));
      const densite=node('label','QR par feuille A4'),quantite=node('select');
      for(const n of perPage)quantite.add(new Option(String(n),String(n),n===4,n===4));
      densite.append(quantite);
      const pdf=node('button','Télécharger le PDF','bouton');pdf.type='button';
      const compte=node('span',null,'petit-texte');compte.setAttribute('aria-live','polite');
      barre.append(selection,densite,pdf,compte);contenu.append(barre);
      const grille=node('div',null,'qr-collection-grid'),cases=[];contenu.append(grille);
      let enCours=false;
      const maj=()=>{const n=cases.filter(c=>c.checked).length;tous.checked=n>0&&n===cases.length;tous.indeterminate=n>0&&n<cases.length;tous.disabled=!cases.length;pdf.disabled=enCours||!n;compte.textContent=`${n} QR sélectionné${n>1?'s':''}`;};
      const url=(item,format,apercu=false)=>endpoint+'/image?'+new URLSearchParams({key:item.key,format,...(apercu?{preview:'1'}:{})});
      for(const item of items){
        const carte=node('article',null,'qr-collection-card');
        const ligne=node('div',null,'qr-collection-head');
        const libelle=node('label',null,'qr-collection-label');
        if(item.state==='active'){
          const c=node('input');c.type='checkbox';c.checked=true;c.value=item.key;c.onchange=maj;
          cases.push(c);libelle.append(c);
        }
        libelle.append(node('strong',item.label));ligne.append(libelle,node('small',statut[item.state]||'Indisponible','qr-collection-status'));carte.append(ligne,node('small',item.type,'petit-texte'));
        if(item.state==='active'){
          const image=node('img');image.alt='Code QR : '+item.label;image.loading='lazy';image.decoding='async';image.src=url(item,'png',true);image.width=160;image.height=220;carte.append(image);
          const actions=node('div',null,'qr-collection-formats');
          for(const f of ['png','jpeg','svg']){const a=node('a',f.toUpperCase(),'bouton secondaire petit');a.href=url(item,f);a.download='';a.setAttribute('aria-label',`Télécharger ${item.label} en ${f.toUpperCase()}`);actions.append(a);}
          carte.append(actions);
        }else carte.append(node('p','Ce QR ne peut pas être exporté dans cet état.','petit-texte'));
        grille.append(carte);
      }
      tous.onchange=()=>{for(const c of cases)c.checked=tous.checked;maj();};
      pdf.onclick=async()=>{
        const keys=cases.filter(c=>c.checked).map(c=>c.value);
        if(!keys.length||enCours)return;
        enCours=true;maj();alerte.textContent='Préparation du PDF…';
        try{
          const response=await fetch(endpoint+'/pdf',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({keys,perPage:Number(quantite.value)})});
          if(!response.ok){const e=await response.json().catch(()=>null);throw Error(e?.error||'PDF indisponible.');}
          const objet=URL.createObjectURL(await response.blob());const a=node('a');a.href=objet;a.download='codes-qr-etablissement.pdf';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(objet),30000);alerte.textContent='PDF prêt.';
        }catch(err){alerte.textContent=err.message||'Impossible de télécharger le PDF.';}
        finally{enCours=false;maj();}
      };
      maj();
    }catch(err){alerte.textContent=err.message||'Impossible de charger les codes QR.';}
  }
  return {ouvrir,bouton};
})();
