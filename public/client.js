/* Espace client (phase 6) — page menu d'un QR de table.
 *
 * Ce que ce fichier NE fait pas, volontairement :
 *   • il n'envoie jamais de prix : le serveur relit les prix en base (règle de la phase 4) ;
 *   • il ne propose jamais de choisir une table : elle vient du QR, un seul endroit la connaît ;
 *   • il n'affiche jamais « commande envoyée » avant la réponse du serveur.
 *
 * Ce qu'il fait :
 *   • catégories, recherche, photos, disponibilité ;
 *   • panier (tiroir) avec quantités, sous-total, total ;
 *   • récapitulatif complet + formulaire court + paiement prévu ;
 *   • envoi idempotent : la même clé est réutilisée tant que le serveur n'a pas répondu,
 *     donc une coupure réseau ne peut pas créer de doublon ;
 *   • conservation locale du jeton de suivi (localStorage) pour retrouver la commande. */

(() => {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const code = decodeURIComponent(window.location.pathname.split('/').filter(Boolean).pop() || '');
  const CLE_SUIVI = 'md_suivi_commandes';
  const CLE_PANIER = `md_panier_${code}`;

  const etat = {
    donnees: null,
    theme: 'vert_blanc',
    panier: new Map(),      // productId -> quantité
    produits: new Map(),    // productId -> produit (référentiel courant)
    categorie: null,
    recherche: '',
    cleEnvoi: null,         // clé d'idempotence du panier en cours
    envoiEnCours: false,
  };

  const fcfa = (montant) => `${Number(montant).toLocaleString('fr-FR')} FCFA`;
  const nombre = valeur => `${valeur} ${valeur===1?'produit':'produits'}`;

  const definirTexte = (sel, texte) => { const zone = $(sel); if (zone) zone.textContent = texte; };
  const definirMasque = (sel, masque) => { const zone = $(sel); if (zone) zone.hidden = masque; };

  function message(texte, type = 'erreur') {
    const zone = $('#message');
    if (!zone) return;            // un affichage manquant ne doit JAMAIS interrompre un envoi
    zone.textContent = texte || '';
    zone.className = `message ${texte ? 'visible ' : ''}${type}`;
  }

  // ------------------------------------------------------------------ réseau
  async function api(chemin, options = {}) {
    const reponse = await fetch(chemin, {
      method: options.method || 'GET',
      headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
      body: options.body ? JSON.stringify(options.body) : undefined,
      credentials: 'same-origin',
      cache: 'no-store',
      signal: options.signal,
    });
    let charge = null;
    try { charge = await reponse.json(); } catch (_) { charge = null; }
    if (!reponse.ok) {
      const erreur = new Error((charge && charge.error) || `Erreur ${reponse.status}`);
      erreur.code = (charge && charge.code) || `HTTP_${reponse.status}`;
      erreur.status = reponse.status;
      throw erreur;
    }
    return charge ? charge.data : null;
  }

  function surveillerReseau() {
    const bandeau = $('#bandeau-reseau');
    const maj = () => { if (bandeau) bandeau.hidden = navigator.onLine !== false; };
    window.addEventListener('online', maj);
    window.addEventListener('offline', maj);
    maj();
  }

  // ------------------------------------------------------------------ écrans
  function afficher(id) {
    document.querySelectorAll('.ecran').forEach((bloc) => bloc.classList.toggle('actif', bloc.id === id));
    // La barre de panier ne vit que sur l'écran menu : ailleurs elle masquerait les boutons.
    const barre = $('#barre-panier');
    if (id !== 'ecran-menu' && barre) barre.remove();
    if (id === 'ecran-menu') afficherBarrePanier();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  // ------------------------------------------------------------------ couleurs
  /* Le menu public prend les couleurs de la CHARTE DU PDG, pas celles d'un établissement :
     un client qui passe d'un maquis à un restaurant ne doit pas voir changer la charte.
     `donnees.venue.charte` est calculée par le serveur à chaque appel. */
  function appliquerTheme(donnees) {
    const charte = (donnees && donnees.venue && donnees.venue.charte) || null;
    etat.theme = (donnees && donnees.venue && donnees.venue.theme) || 'vert_blanc';
    // La classe historique reste posée (compatibilité), mais les variables CSS viennent d'ici.
    document.body.className = 'page-client';
    document.body.dataset.charteForcee = 'oui';
    if (!charte) return;
    const racine = document.documentElement;
    racine.dataset.clientTextSize = charte.clientTextSize || 'large';
    racine.style.setProperty('--accent', charte.accentColor);
    racine.style.setProperty('--accent-texte', charte.texteSur || '#111827');
    racine.style.setProperty('--fond', charte.backgroundColor);
    racine.style.setProperty('--prix', charte.priceColor);
    if (/^#[0-9a-f]{6}$/i.test(charte.quantityColor || '')) {
      racine.style.setProperty('--stock-quantity', charte.quantityColor);
    } else {
      racine.style.setProperty('--stock-quantity', '#DC2626');
    }
    const tailles = { small: '0.72rem', medium: '0.82rem', large: '0.98rem' };
    const styles = { normal: ['400', 'normal'], bold: ['700', 'normal'], italic: ['400', 'italic'] };
    const [poids, style] = styles[charte.quantityStyle] || styles.bold;
    racine.style.setProperty('--stock-quantity-size', tailles[charte.quantitySize] || tailles.medium);
    racine.style.setProperty('--stock-quantity-weight', poids);
    racine.style.setProperty('--stock-quantity-style', style);
    const sombre = (() => {
      const c = (v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
      const hex = charte.backgroundColor;
      return 0.2126 * c(parseInt(hex.slice(1, 3), 16)) + 0.7152 * c(parseInt(hex.slice(3, 5), 16))
        + 0.0722 * c(parseInt(hex.slice(5, 7), 16)) < 0.35;
    })();
    racine.style.setProperty('--carte', sombre ? '#1b1b1f' : '#ffffff');
    racine.style.setProperty('--carte-2', sombre ? '#242428' : '#f2f6f9');
    racine.style.setProperty('--texte', sombre ? '#f8fafc' : '#0f172a');
    racine.style.setProperty('--discret', sombre ? '#b6bfcc' : '#5b6b7c');
    racine.style.setProperty('--bord', sombre ? '#3a3a42' : '#d8e2ea');
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', charte.backgroundColor);
  }

  // ------------------------------------------------------------------ menu
  const estKit = nom => /^kit(?:s|\(s\))?$/i.test(String(nom||'').trim());
  const FILTRE_KITS=':kits:';
  let typeKit='';
  const modeKit=p=>p.kit76?.type||(/kit\s+mixte/i.test(`${p.name} ${p.description||''}`)?'mixte':'uniforme');
  const stockageKits='md_kit_'+code;
  let compositions={};try{compositions=JSON.parse(sessionStorage.getItem(stockageKits)||'{}')||{};}catch(_){}
  function sauverKits(){try{sessionStorage.setItem(stockageKits,JSON.stringify(compositions));}catch(_){}}
  function retourPersonnel(){if(new URLSearchParams(location.search).get('service')!=='1')return '';try{const p=JSON.parse(sessionStorage.getItem('md_staff_table')||'null');return p?.code===code&&p.expire>Date.now()&&['/espace/','/equipe/'].includes(p.retour)?p.retour+'#/commandes':'';}catch(_){return '';}}
  const tailleKit=p=>p.kit76?.taille||Number((p.description||'').match(/(?:^|[·—])\s*([1-9]|1[0-9]|2[0-4]) boissons? par kit\b/i)?.[1]||3);
  function composerKit(produit,quantiteInitiale){
    const mix=modeKit(produit)==='mixte', taille=tailleKit(produit), regle=produit.kit76;
    const groupes=!!regle&&!mix&&!regle.imposee;
    const dlg=document.createElement('dialog');dlg.className='qr-kit-dialog';
    dlg.innerHTML=`<form><h2></h2><div class="qr-kit-entete"><label>Nombre de kits <input name="qty" type="number" min="1" max="${plafond(produit)}" required value="1"></label><output data-kit-count aria-live="polite"></output></div><p class="qr-kit-note"><strong>NB :</strong> ${taille} bouteilles par kit. ${mix?'Répartissez les boissons sur tous les kits.':groupes?'Chaque kit contient des bouteilles identiques.':'Choisissez la boisson de votre kit uniforme.'}</p><div data-lines></div><button type="button" data-add ${mix||groupes?'':'hidden'}>${groupes?'+ Ajouter un autre kit uniforme':'+ Ajouter une boisson'}</button><p data-kit-feedback aria-live="polite"></p><p data-price><span data-kit-unit></span><strong>Total : <span data-kit-total></span></strong></p><p role="alert"></p><div class="qr-kit-actions"><button type="submit">Mettre au panier</button><button type="button" data-close>Annuler</button></div></form>`;
    const f=dlg.querySelector('form'),zone=dlg.querySelector('[data-lines]'),ajout=dlg.querySelector('[data-add]');dlg.querySelector('h2').textContent=produit.name;
    if(produit.imageUrl){const photo=document.createElement('img');photo.src=produit.imageUrl;photo.alt='Photo d’exemple du kit choisi';photo.className='qr-kit-photo';dlg.querySelector('h2').after(photo);}
    f.elements.qty.value=quantiteInitiale??(etat.panier.get(produit.id)||1);
    const boissons=(etat.donnees.boissonsKits||[]).filter(b=>!regle?.imposee||regle.imposee===b.id);
    const preset=regle?(regle.imposee?boissons.map(b=>({id:b.id,n:b.nom,q:taille})):[]):String(produit.description||'').split(' · ').slice(2).join(' · ').split(' + ').map(l=>l.match(/^(\d+) × (.+)$/)).filter(Boolean).map(m=>({q:Number(m[1]),n:m[2]}));
    const fixe=preset.length>0&&preset.reduce((a,r)=>a+r.q,0)===taille;
    const requis=()=>{const n=Number(f.elements.qty.value);return Number.isInteger(n)&&n>=1&&n<=plafond(produit)?n*taille:0;};
    const lire=()=>fixe?preset.map(r=>({id:r.id,n:r.n,q:r.q*(requis()/taille)})):[...zone.children].map(r=>{
      const champ=r.querySelector('[name=boisson]'),nb=Number(r.querySelector('[name=nb]')?.value||0);
      return {id:regle?champ.value:undefined,n:regle?(boissons.find(b=>b.id===champ.value)?.nom||''):champ.value.trim().replace(/\s+/g,' '),q:groupes?nb*taille:mix?nb:requis()};
    }).filter(x=>x.n||(mix||groupes)&&x.q!==0);
    const ligneScindable=()=>[...zone.children].reverse().find(r=>{const champ=r.querySelector('[name=boisson]'),nb=Number(r.querySelector('[name=nb]')?.value);return !!champ?.value.trim()&&Number.isInteger(nb)&&nb>=2;});
    const maj=()=>{const max=requis(),c=lire().filter(x=>x.n).reduce((a,x)=>a+(Number.isInteger(x.q)&&x.q>0?x.q:0),0),plein=max>0&&c===max,over=max>0&&c>max;
      const badge=dlg.querySelector('[data-kit-count]');badge.textContent=groupes?`${c/taille}/${max/taille} kits · ${c}/${max} bouteilles`:`${c}/${max} boissons`;badge.dataset.etat=over?'depasse':plein?'complet':'';
      dlg.querySelector('[data-kit-feedback]').textContent=over?(groupes?'Trop de kits répartis. Réduisez le nombre sur une ligne.':'Nombre dépassé : retirez des boissons.'):plein?(groupes?'Tous les kits sont répartis.':'Nombre de boissons atteint.'):'';
      dlg.querySelector('[data-kit-unit]').textContent=fcfa(produit.price)+' / kit';
      dlg.querySelector('[data-kit-total]').textContent=fcfa(produit.price*(Number(f.elements.qty.value)||0));
      if(!fixe&&(mix||groupes)){
        const limite=zone.children.length>=Math.min(8,groupes?(max/taille||1):(max||2));
        ajout.disabled=groupes?(!max||over||limite||(plein&&!ligneScindable())):plein||over||limite;
        if(groupes){
          const aide=dlg.querySelector('[data-kit-feedback]');aide.classList.add('qr-kit-aide-rouge');
          if(max===taille&&!over)aide.textContent='Pour ajouter un kit, augmentez « Nombre de kits » en haut.';
          else if(!ajout.disabled&&plein)aide.textContent='Pour ajouter un kit, augmentez « Nombre de kits » en haut.';
          else if(max&&!over&&!plein&&zone.children.length>1)aide.textContent='Choisissez la boisson sur la nouvelle ligne. Le nombre total de kits ne change pas.';
        }
      }
    };
    function rendreLigne(n='',q=0,id=''){
      const r=document.createElement('div');r.className='kit-ligne'+(mix||groupes?' kit-ligne-avec-quantite':'');r.innerHTML='<label>Boisson <input name="boisson" maxlength="32"></label>'+((mix||groupes)?`<label>${groupes?'Nombre de kits':'Quantité'} <input name="nb" type="number" min="${groupes?1:0}" step="1"></label> <button type="button" data-remove aria-label="Retirer cette ligne">−</button>`:'');
      if(regle){const select=document.createElement('select');select.name='boisson';select.append(new Option('Choisir une boisson',''));for(const b of boissons.filter(b=>b.stock>=(mix?1:taille)))select.append(new Option(b.nom,b.id));const label=r.querySelector('[name=boisson]').parentElement;r.querySelector('[name=boisson]').replaceWith(select);select.value=id;const stock=document.createElement('small');stock.className='qr-kit-stock';label.append(stock);const majStock=()=>{const b=boissons.find(x=>x.id===select.value);stock.textContent=b?b.stock+' disponibles':'';};select.addEventListener('input',majStock);majStock();}else r.querySelector('[name=boisson]').value=n;
      if(mix||groupes){r.querySelector('[name=nb]').value=groupes?(q/taille||1):(q||'');r.querySelector('[data-remove]').onclick=()=>{if(zone.children.length>(groupes?1:2))r.remove();else{r.querySelector('[name=boisson]').value='';r.querySelector('[name=nb]').value=groupes?'1':'';r.querySelector('[name=boisson]').dispatchEvent(new Event('input',{bubbles:true}));}dlg.querySelector('[role=alert]').textContent='';maj();};}zone.append(r);
    }
    const rows=compositions[produit.id]?.version===2?compositions[produit.id].rows:[];
    if(fixe){const p=document.createElement('p');p.textContent='Bouteilles incluses par kit : '+preset.map(r=>r.q+' × '+r.n).join(' + ');zone.append(p);ajout.hidden=true;f.querySelector('p').textContent=taille+' bouteilles par kit. Choisissez le nombre de kits.';}
    else if(rows.length)rows.forEach(r=>rendreLigne(r.n,r.q,r.id));else{rendreLigne();if(mix)rendreLigne();}
    const effacerErreur=()=>{dlg.querySelector('[role=alert]').textContent='';};
    ajout.onclick=()=>{if(ajout.disabled)return;effacerErreur();
      if(groupes&&lire().filter(x=>x.n).reduce((n,x)=>n+x.q,0)===requis()){
        const champ=ligneScindable()?.querySelector('[name=nb]');if(!champ)return;champ.value=Number(champ.value)-1;
      }
      rendreLigne();maj();if(groupes)zone.lastElementChild.querySelector('[name=boisson]').focus();
    };f.oninput=()=>{effacerErreur();maj();};maj();
    dlg.querySelector('[data-close]').onclick=()=>dlg.close();dlg.addEventListener('close',()=>dlg.remove(),{once:true});
    f.onsubmit=e=>{e.preventDefault();const choix=lire(),total=requis();
      if(!total||choix.some(x=>!x.n||!Number.isInteger(x.q)||x.q<1||groupes&&x.q%taille!==0)||choix.reduce((a,x)=>a+x.q,0)!==total||mix&&new Set(choix.map(x=>x.n.toLowerCase())).size<2){dlg.querySelector('[role=alert]').textContent=groupes?`Répartissez exactement ${total/taille} kits entiers entre les boissons.`:`Indiquez exactement ${total} boissons au total${mix?' et au moins deux boissons différentes':''}.`;return;}
      if(regle){const totaux=new Map();for(const x of choix)totaux.set(x.id,(totaux.get(x.id)||0)+x.q);if([...totaux].some(([id,n])=>n>(boissons.find(b=>b.id===id)?.stock||0))){dlg.querySelector('[role=alert]').textContent='Le stock ne permet pas cette composition.';return;}}
      const texte=choix.map(x=>x.q+' × '+x.n).join(' + ');if(texte.length>200){dlg.querySelector('[role=alert]').textContent='Composition trop longue : réduisez le nombre de boissons différentes.';return;}
      const qty=Number(f.elements.qty.value);compositions[produit.id]={version:2,rows:choix,texte,total};sauverKits();
      const delta=qty-(etat.panier.get(produit.id)||0);changerQuantite(produit.id,delta,true);dlg.close();message('Kit configuré dans le panier.','info');
    };document.body.append(dlg);dlg.showModal();
  }

  function produitsAffiches() {
    if (!etat.donnees) return [];
    const tous = etat.donnees.categories.flatMap((categorie) => categorie.products);
    const variante=p=>/^Kit uniforme — /i.test(p.name);
    const kits=new Map();for(const p of tous.filter(p=>estKit(p.categorieNom)&&(p.available||p.kitStockInsuffisant)&&!variante(p)).sort((a,b)=>Number(b.available)-Number(a.available)||String(a.id).localeCompare(String(b.id))))if(!kits.has(modeKit(p)))kits.set(modeKit(p),p);
    const filtre = etat.recherche.trim().toLowerCase();
    return tous.filter((produit) => {
      if(estKit(produit.categorieNom)&&(etat.categorie!==FILTRE_KITS||(variante(produit)?!produit.available:kits.get(modeKit(produit))!==produit)))return false;
      const dansCategorie = !etat.categorie || (etat.categorie===FILTRE_KITS ? estKit(produit.categorieNom)&&(!typeKit||modeKit(produit)===typeKit) : produit.categorieId === etat.categorie);
      if (!filtre) return dansCategorie;
      const texte = `${produit.name} ${produit.description || ''}`.toLowerCase();
      return texte.includes(filtre) && (dansCategorie || !etat.categorie);
    });
  }

  function afficherCategories() {
    const nav = $('#categories');
    nav.innerHTML = '';
    if (!etat.donnees) return;
    const toutes = document.createElement('button');
    toutes.type = 'button';
    toutes.textContent = 'Tout';
    toutes.setAttribute('aria-pressed', String(!etat.categorie));
    toutes.addEventListener('click', () => { etat.categorie = null; afficherCategories(); afficherMenu(); });
    nav.appendChild(toutes);
    const kits=document.createElement('button');kits.type='button';kits.textContent='Kit';kits.setAttribute('aria-pressed',String(etat.categorie===FILTRE_KITS));
    kits.onclick=()=>{etat.categorie=FILTRE_KITS;etat.recherche='';$('#recherche').value='';definirMasque('#effacer-recherche',true);afficherCategories();afficherMenu();void actualiserMenuOuvert();};nav.append(kits);
    const modes=new Set(etat.donnees.categories.filter(c=>estKit(c.name)).flatMap(c=>c.products.filter(p=>p.available).map(modeKit)));
    if(typeKit&&!modes.has(typeKit))typeKit='';

    etat.donnees.categories.filter(c=>!estKit(c.name)).forEach((categorie) => {
      const bouton = document.createElement('button');
      bouton.type = 'button';
      bouton.textContent = categorie.name;
      bouton.dataset.categorie = categorie.id || 'sans';
      bouton.setAttribute('aria-pressed', String(etat.categorie === (categorie.id || 'sans')));
      bouton.addEventListener('click', () => {
        etat.categorie = categorie.id || 'sans';
        etat.recherche = '';
        $('#recherche').value = '';
        definirMasque('#effacer-recherche', true);
        afficherCategories();
        afficherMenu();
      });
      nav.appendChild(bouton);
    });
  }

  function blocProduit(produit, conserverPhoto, immediate=false) {
    const article = document.createElement('article');
    article.className = `produit${produit.available || produit.price == null ? '' : ' indisponible'}`;
    article.dataset.produit = produit.id;

    if(!conserverPhoto){
    const photo = document.createElement('div');
    photo.className = produit.imageUrl ? 'photo product-photo-frame' : 'photo';
    if (produit.imageUrl) {
      const img = document.createElement('img');
      window.ProductPhoto?.apply?.(img,produit.imageFraming);
      img.addEventListener('error',()=>{const placeholder=document.createElement('span');placeholder.className='sans-photo';placeholder.textContent='Photo indisponible';photo.classList.remove('product-photo-frame');img.replaceWith(placeholder);},{once:true});
      img.alt = produit.name;
      img.loading = immediate ? 'eager' : 'lazy';
      img.src = produit.imageUrl;
      img.decoding = 'async';
      photo.appendChild(img);
    } else {
      const vide = document.createElement('div');
      vide.className = 'sans-photo';
      // SVG en ligne plutôt qu'un emoji : un emoji s'affiche comme une case vide sur certains
      // téléphones Android anciens, ce qui ressemblait à une image cassée chez un nouveau marchand.
      vide.innerHTML = '<svg viewBox="0 0 24 24" width="34" height="34" aria-hidden="true" '
        + 'fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">'
        + '<path d="M4 18h16"/><path d="M6 18a6 6 0 0 1 12 0"/>'
        + '<path d="M12 5v3"/><path d="M9 6.5c0-1.4 1.3-2.5 3-2.5s3 1.1 3 2.5"/></svg>';
      photo.appendChild(vide);
    }

    photo.dataset.photoSignature=JSON.stringify([produit.imageUrl||null,produit.imageFraming||null,produit.name]);
    article.append(photo);
    }
    const infos = document.createElement('div');
    const nom = document.createElement('div');
    nom.className = 'nom';
    nom.textContent = produit.name;
    if (estKit(produit.categorieNom) && produit.imageUrl) {
      const exemple = document.createElement('em');
      exemple.className = 'kit-exemple-carte';
      exemple.textContent = '(À titre d’exemple)';
      nom.append(' ', exemple);
    }
    infos.appendChild(nom);
    if(produit.popular){const tag=document.createElement('span');tag.className='produit-populaire';tag.textContent='Populaire';infos.appendChild(tag);}
    if (produit.description || estKit(produit.categorieNom)) {
      const desc = document.createElement('p');
      desc.className = 'desc';
      desc.textContent = estKit(produit.categorieNom) && !/\d+ boissons? par kit/i.test(produit.description||'') ? `${tailleKit(produit)} boissons par kit${produit.description?' · '+produit.description:''}` : produit.description;
      infos.appendChild(desc);
    }
    if (!produit.available && produit.price != null) {
      const etiquette = document.createElement('span');
      etiquette.className = 'etiquette';
      etiquette.textContent = produit.kitStockInsuffisant ? 'Stock insuffisant pour ce kit' : produit.soldOut ? 'Épuisé' : 'Indisponible';
      infos.appendChild(etiquette);
    }

    // QUANTITÉ RESTANTE, près du prix (demande du 1er décembre, point 3).
    // Le serveur ne transmet `restant` que si le marchand ET l'établissement acceptent d'afficher
    // le chiffre : on ne devine rien, on ne montre jamais un stock masqué.
    const restant = Number.isFinite(Number(produit.restant)) && produit.restant !== null
      ? Number(produit.restant) : null;
    // Le SERVEUR décide du niveau et du texte (normal / faible / critique / épuisé) : le navigateur
    // ne recompose aucun message, sinon le même stock s'afficherait différemment selon l'appareil.
    if (produit.stock && produit.stock.mode === 'exact') {
      const stock = document.createElement('div');
      const niveau = produit.stock.niveau || 'normal';
      stock.className = `stock-restant${niveau === 'normal' ? '' : ` ${niveau}`}`;
      stock.textContent = produit.stock.message
        || (restant !== null && restant > 0 ? `Il en reste ${restant}` : 'Épuisé');
      // L'attribut permet aux contrôles (et aux lecteurs d'écran) de savoir de quel niveau il s'agit.
      stock.dataset.niveau = niveau;
      infos.appendChild(stock);
    }

    const pied = document.createElement('div');
    pied.className = 'pied';
    const prix = document.createElement('span');
    prix.className = 'prix';
    prix.textContent = produit.price == null ? 'Prix non renseigné' : fcfa(produit.price);
    pied.appendChild(prix);

    if (produit.available) {
      if(estKit(produit.categorieNom)){const b=document.createElement('button');b.type='button';b.className='qr-kit-composer';b.textContent='Composer le lot';b.onclick=()=>composerKit(produit);pied.append(b);}else pied.appendChild(construireCompteur(produit.id));
    }
    infos.appendChild(pied);
    article.append(infos);
    return article;
  }

  function construireCompteur(produitId) {
    const bloc = document.createElement('div');
    bloc.className = 'compteur';
    bloc.dataset.produit = produitId;
    const moins = document.createElement('button');
    moins.type = 'button';
    moins.textContent = '−';
    moins.setAttribute('aria-label', 'Retirer un exemplaire');
    const valeur = document.createElement('span');
    valeur.className = 'nombre';
    valeur.textContent = String(etat.panier.get(produitId) || 0);
    const plus = document.createElement('button');
    plus.type = 'button';
    plus.className = 'plus';
    plus.textContent = '+';
    plus.setAttribute('aria-label', 'Ajouter un exemplaire');
    moins.disabled = (etat.panier.get(produitId) || 0) <= 0;
    plus.addEventListener('click', () => changerQuantite(produitId, +1));
    moins.addEventListener('click', () => changerQuantite(produitId, -1));
    bloc.append(moins, valeur, plus);
    return bloc;
  }

  function signalerMenuVide() {
    // Cas réel : plus aucun produit visible (tous masqués, ou toutes les catégories désactivées).
    // Sans ce message, la page reste sur « Chargement… » et le client conclut que « ça ne passe pas ».
    const vide = $('#aucun-produit');
    if (vide) { vide.hidden = false; return; }
    const zone = document.querySelector('main') || document.body;
    const bloc = document.createElement('p');
    bloc.id = 'aucun-produit';
    bloc.className = 'message info visible';
    bloc.textContent = 'La carte est momentanément vide. Demandez le menu au personnel.';
    zone.prepend(bloc);
  }

  function afficherMenu() {
    const zone = $('#menu');
    const anciens=new Map(Array.from(zone.children).map(n=>[n.dataset.cleMenu,n]));
    const noeuds=[];
    const liste = produitsAffiches();
    const aucun = $('#aucun-resultat');
    if (!liste.length) {
      zone.replaceChildren();
      aucun.hidden = false;
      aucun.textContent = etat.recherche
        ? `Aucun produit ne correspond à « ${etat.recherche} ».`
        : etat.categorie===FILTRE_KITS ? 'Aucun kit proposé pour le moment.' : 'Aucun produit disponible pour le moment.';
      return;
    }
    aucun.hidden = true;
    // Groupes lisibles : catégorie en titre quand on affiche « Tout » sans recherche.
    let derniereCategorie = null;
    liste.forEach((produit,index) => {
      if (!etat.categorie && !etat.recherche && produit.categorieNom !== derniereCategorie) {
        derniereCategorie = produit.categorieNom;
        const cle='categorie:'+String(produit.categorieId);
        const titre = anciens.get(cle)||document.createElement('h2');
        titre.dataset.cleMenu=cle;
        titre.className = 'groupe-categorie';
        titre.textContent = derniereCategorie;
        noeuds.push(titre);
      }
      const cle='produit:'+produit.id, old=anciens.get(cle), signature=JSON.stringify([produit,etat.panier.get(produit.id)||0]);
      if(old?.dataset.signature===signature){noeuds.push(old);return;}
      const photo=old?.firstElementChild;
      const same=photo?.dataset.photoSignature===JSON.stringify([produit.imageUrl||null,produit.imageFraming||null,produit.name]);
      const node=blocProduit(produit,same,index<2);
      if(old){if(same)old.lastElementChild.remove();else old.replaceChildren();
       old.append(...node.children);old.className=node.className;old.dataset.signature=signature;noeuds.push(old);
      }else{node.dataset.cleMenu=cle;node.dataset.signature=signature;noeuds.push(node);}
    });
    const garder=new Set(noeuds);for(const n of [...zone.children])if(!garder.has(n))n.remove();
    noeuds.forEach((n,i)=>{if(zone.children[i]!==n)zone.insertBefore(n,zone.children[i]||null);});
  }



  // ------------------------------------------------------------------ panier
  /** Plafond réel d'un produit : son stock s'il est suivi, sinon 99 (limite du panier). */
  function plafond(produit) {
    if (!produit) return 99;
    const suivi = produit.stockSuivi || (produit.stock && produit.stock.mode);
    if (!suivi) return 99;
    const restant = produit.restant !== null && produit.restant !== undefined
      ? Number(produit.restant) : Number(produit.stock && produit.stock.restant);
    if (!Number.isFinite(restant)) return 99;
    return Math.max(0, Math.min(99, restant));
  }

  function changerQuantite(produitId, delta, depuisKit=false) {
    const produit = etat.produits.get(produitId);
    if (!produit || !produit.available) return;
    const actuelle = etat.panier.get(produitId) || 0;
    // On bloque AVANT l'envoi, pas après : le client voit tout de suite qu'il ne peut pas en
    // prendre davantage. Le serveur reste le juge final (stock réservé en transaction).
    const limite = plafond(produit);
    const nouvelle = Math.max(0, Math.min(limite, actuelle + delta));
    if(estKit(produit.categorieNom)&&!depuisKit&&nouvelle>0&&nouvelle!==actuelle){composerKit(produit,nouvelle);return;}
    if (delta > 0 && nouvelle === actuelle && limite > 0) {
      message(`Il ne reste que ${limite} × ${produit.name} : quantité maximale atteinte.`, 'info');
      return;
    }
    if (limite === 0) {
      message(`${produit.name} vient d’être épuisé.`, 'erreur');
      return;
    }
    if (nouvelle === 0) {etat.panier.delete(produitId);delete compositions[produitId];sauverKits();}
    else etat.panier.set(produitId, nouvelle);
    // Toute modification du panier invalide la clé d'envoi : le prochain envoi est un NOUVEAU panier.
    etat.cleEnvoi = null;
    sauverPanier();
    rafraichirCompteurs();
    afficherBarrePanier();
    const tiroir = $('#tiroir');
    if (tiroir && !tiroir.hidden) afficherTiroir();   // le tiroir n'existe pas tant qu'il n'est pas ouvert
  }

  function totalPanier() {
    let total = 0;
    for (const [id, quantite] of etat.panier) {
      const produit = etat.produits.get(id);
      if (produit) total += Number(produit.price) * quantite;
    }
    return total;
  }

  function nombreArticles() {
    let total = 0;
    for (const quantite of etat.panier.values()) total += quantite;
    return total;
  }

  function rafraichirCompteurs() {
    document.querySelectorAll('.compteur').forEach((bloc) => {
      const quantite = etat.panier.get(bloc.dataset.produit) || 0;
      bloc.querySelector('.nombre').textContent = String(quantite);
      const moins = bloc.querySelector('button');
      if (moins) moins.disabled = quantite <= 0;
      const plus = bloc.querySelector('button.plus');
      const produit = etat.produits.get(bloc.dataset.produit);
      // Le bouton « + » s'arrête au stock réel : plus de commande refusée après coup.
      if (plus && produit) plus.disabled = quantite >= plafond(produit);
    });
  }

  /** Après un rechargement du menu, on recale le panier sur les stocks réels (jamais au-delà). */
  function recalerPanierSurStock() {
    let retire = 0;
    for (const [id, quantite] of [...etat.panier.entries()]) {
      const produit = etat.produits.get(id);
      if (!produit?.available) { etat.panier.delete(id); retire += 1; continue; }
      const limite = plafond(produit);
      if (limite === 0) { etat.panier.delete(id); retire += 1; continue; }
      if (quantite > limite) { etat.panier.set(id, limite); retire += 1; }
    }
    if (retire) {
      etat.cleEnvoi = null;
      sauverPanier();
      message('Le stock a changé : votre panier a été ajusté aux quantités réellement disponibles.', 'info');
    }
  }

  function sauverPanier() {
    try {
      const contenu = [...etat.panier.entries()];
      if (!contenu.length) localStorage.removeItem(CLE_PANIER);
      else localStorage.setItem(CLE_PANIER, JSON.stringify(contenu));
    } catch (_) { /* navigation privée : le panier reste en mémoire */ }
  }

  function restaurerPanier() {
    try {
      const brut = localStorage.getItem(CLE_PANIER);
      if (!brut) return;
      const contenu = JSON.parse(brut);
      if (!Array.isArray(contenu)) return;
      contenu.forEach(([id, quantite]) => {
        const produit = etat.produits.get(id);
        if (produit && produit.available && Number(quantite) > 0) {
          etat.panier.set(id, Math.min(plafond(produit), Number(quantite)));
        }
      });
    } catch (_) { /* contenu illisible : on repart d'un panier vide */ }
  }

  function afficherBarrePanier() {
    let barre = $('#barre-panier');
    const compte = nombreArticles();
    if (!$('#ecran-menu')?.classList.contains('actif') || !compte) { if (barre) barre.remove(); return; }
    if (!barre) {
      barre = document.createElement('div');
      barre.id = 'barre-panier';
      barre.className = 'barre-panier';
      barre.innerHTML = '<button type="button" class="bouton-panier">'
        + '<span class="bulle"></span><span class="libelle">Voir mon panier</span></button>';
      barre.querySelector('button').addEventListener('click', ouvrirTiroir);
      document.body.appendChild(barre);
    }
    barre.querySelector('.bulle').textContent = String(compte);
    barre.querySelector('.libelle').textContent = `${nombre(compte)} · ${fcfa(totalPanier())}`;
  }

  function ouvrirTiroir() {
    let voile = $('#voile');
    let tiroir = $('#tiroir');
    if (!voile) {
      voile = document.createElement('div');
      voile.id = 'voile';
      voile.className = 'voile';
      voile.addEventListener('click', fermerTiroir);
      document.body.appendChild(voile);
    }
    if (!tiroir) {
      tiroir = document.createElement('div');
      tiroir.id = 'tiroir';
      tiroir.className = 'tiroir';
      tiroir.setAttribute('role', 'dialog');
      tiroir.setAttribute('aria-label', 'Mon panier');
      document.body.appendChild(tiroir);
    }
    voile.hidden = false;
    tiroir.hidden = false;
    afficherTiroir();
  }

  function fermerTiroir() {
    const voile = $('#voile');
    const tiroir = $('#tiroir');
    if (voile) voile.hidden = true;
    if (tiroir) tiroir.hidden = true;
  }

  function afficherTiroir() {
    const tiroir = $('#tiroir');
    if (!tiroir) return;
    tiroir.innerHTML = '';
    const entete = document.createElement('header');
    const titre = document.createElement('h2');
    titre.textContent = 'Mon panier';
    const fermer = document.createElement('button');
    fermer.type = 'button';
    fermer.textContent = '✕';
    fermer.setAttribute('aria-label', 'Fermer le panier');
    fermer.addEventListener('click', fermerTiroir);
    entete.append(titre, fermer);
    tiroir.appendChild(entete);

    if (!etat.panier.size) {
      const vide = document.createElement('p');
      vide.className = 'vide';
      vide.textContent = 'Votre panier est vide.';
      tiroir.appendChild(vide);
      return;
    }

    for (const [id, quantite] of etat.panier) {
      const produit = etat.produits.get(id);
      if (!produit) continue;
      const ligne = document.createElement('div');
      ligne.className = 'ligne-panier';
      const gauche = document.createElement('div');
      const nom = document.createElement('div');
      nom.className = 'nom';
      nom.textContent = produit.name;
      const prixLigne = document.createElement('div');
      prixLigne.className = 'prix-ligne';
      prixLigne.textContent = `${fcfa(produit.price)} × ${quantite} = ${fcfa(Number(produit.price) * quantite)}`;
      gauche.append(nom, prixLigne);

      const actions = document.createElement('div');
      actions.className = 'actions';
      const compteur = construireCompteur(id);
      const supprimer = document.createElement('button');
      supprimer.type = 'button';
      supprimer.className = 'supprimer';
      supprimer.textContent = 'Supprimer';
      supprimer.addEventListener('click', () => { etat.panier.delete(id); etat.cleEnvoi = null; sauverPanier(); rafraichirCompteurs(); afficherBarrePanier(); afficherTiroir(); });
      actions.append(compteur, supprimer);
      ligne.append(gauche, actions);
      tiroir.appendChild(ligne);
    }

    const totaux = document.createElement('div');
    totaux.className = 'totaux';
    totaux.innerHTML = `<div class="ligne-total fort"><span>Total</span><span>${fcfa(totalPanier())}</span></div>
      <p class="discret">Le total définitif est recalculé par le serveur avec les prix en base.</p>`;
    tiroir.appendChild(totaux);

    const continuer = document.createElement('button');
    continuer.type = 'button';
    continuer.className = 'bouton-principal';
    continuer.textContent = 'Continuer ma commande';
    continuer.addEventListener('click', () => { fermerTiroir(); afficherRecap(); });
    tiroir.appendChild(continuer);
  }

  // ------------------------------------------------------------------ récapitulatif
  function lignesPanier() {
    const lignes = [];
    for (const [id, quantite] of etat.panier) {
      const produit = etat.produits.get(id);
      if (produit) lignes.push({ produit, quantite, total: Number(produit.price) * quantite });
    }
    return lignes;
  }

  function afficherRecap({ automatique = false } = {}) {
    if (!etat.panier.size) { message('Votre panier est vide.'); return; }
    if (!automatique) message('');
    // Un bouton désactivé sans explication est une impasse : le client croit à une panne.
    const ferme = !etat.donnees.venue.orderingEnabled;
    if (ferme) message('Les commandes en ligne sont fermées pour cet établissement : adressez-vous directement au personnel.', 'info');
    fermerTiroir();
    const lignes = lignesPanier();
    definirTexte('#recap-etab', etat.donnees.venue.name);
    definirTexte('#recap-table', etat.donnees.table ? `${etat.donnees.table.label}` : 'À emporter / comptoir');
    const liste = $('#recap-articles');
    liste.innerHTML = '';
    lignes.forEach(({ produit, quantite, total }) => {
      const li = document.createElement('li');
      const desc=document.createElement('div'),nom=document.createElement('div'),unite=document.createElement('div'),montant=document.createElement('div');
      nom.textContent=produit.name;unite.className='unite';unite.textContent=`${fcfa(produit.price)} × ${quantite}`;
      desc.append(nom,unite);
      if(estKit(produit.categorieNom)&&compositions[produit.id]?.texte){const kit=document.createElement('small');kit.className='unite';kit.textContent=compositions[produit.id].texte;desc.append(kit);}
      montant.className='montant';montant.textContent=fcfa(total);li.append(desc,montant);
      liste.appendChild(li);
    });
    definirTexte('#recap-sous-total', fcfa(totalPanier()));
    definirTexte('#recap-total', fcfa(totalPanier()));
    const envoyer = $('#envoyer');
    if (envoyer) {
      envoyer.disabled = ferme;
      envoyer.title = ferme ? 'Les commandes en ligne sont fermées pour cet établissement.' : '';
      envoyer.textContent = ferme ? 'COMMANDES FERMÉES' : 'VÉRIFIER AVANT ENVOI';
    }
    if (!automatique) afficher('ecran-recap');
  }

  // ------------------------------------------------------------------ envoi
  function nouvelleCle() {
    // Une clé par panier : réutilisée telle quelle en cas de nouvel essai après coupure.
    return (crypto.randomUUID && crypto.randomUUID())
      || `panier-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function memoriserSuivi(entree) {
    try {
      const brut = JSON.parse(localStorage.getItem(CLE_SUIVI) || '[]');
      const liste = Array.isArray(brut) ? brut.filter((e) => e && e.token) : [];
      liste.unshift(entree);
      localStorage.setItem(CLE_SUIVI, JSON.stringify(liste.slice(0, 12)));
    } catch (_) { /* stockage indisponible : le lien reste affiché à l'écran */ }
  }

  function signalerChamp(id,texte){
    definirTexte('#erreur-'+id,texte);
    const champ=$('#'+id);if(texte)champ.setAttribute('aria-invalid','true');else champ.removeAttribute('aria-invalid');
  }
  function verifierContact(){
    const plan=etat.donnees?.phonePlan;
    const tel=QRContact.phone($('#telephone').value,plan)?'':QRContact.message(plan);
    const nom=QRContact.name($('#nom').value)?'':'Indiquez votre nom avant d’envoyer la commande.';
    signalerChamp('telephone',tel);signalerChamp('nom',nom);
    if(tel||nom){definirTexte('#etat-envoi','Vérifiez vos informations avant d’envoyer la commande.');$('#'+(tel?'telephone':'nom')).focus();return false;}
    definirTexte('#etat-envoi','');return true;
  }

  let tableManaged=false, tableFinished=false, tableDeadline=0, lastTouch=0, touching=false, pendingTouch=null;
  function tableState(active){document.documentElement.dataset.qrMenuReady=active?'1':'0';document.dispatchEvent(new Event('qr-menu-state'));}
  function stopTable(text,retry=false){if($('#validation-commande')?.open)$('#validation-commande').close();tableFinished=true;clearTimeout(pendingTouch);tableState(false);definirTexte('#table-session-message',text);definirMasque('#table-session-retry',!retry);afficher('ecran-session-table');}
  function checkIdle(){if(tableManaged&&!tableFinished&&tableDeadline&&Date.now()>=tableDeadline&&!etat.envoiEnCours)stopTable('Session terminée après une minute sans activité. Scannez à nouveau le QR de votre table pour commander.');}
  function noteActivity(){if(!tableManaged||tableFinished||document.hidden)return;checkIdle();if(tableFinished)return;
    tableDeadline=Date.now()+60000;clearTimeout(pendingTouch);pendingTouch=setTimeout(async()=>{
      if(touching||tableFinished||document.hidden)return;touching=true;lastTouch=Date.now();
      try{await api(`/api/public/qr/${encodeURIComponent(code)}/activity`,{method:'POST',body:{}});}
      catch(err){if(err.code==='TABLE_SESSION_EXPIRED'&&!etat.envoiEnCours)stopTable(err.message);}
      finally{touching=false;}
    },Math.max(0,900-(Date.now()-lastTouch)));
  }
  for(const event of ['pointerdown','touchstart','keydown','input','wheel'])document.addEventListener(event,noteActivity,{passive:true});
  setInterval(checkIdle,1000);document.addEventListener('visibilitychange',checkIdle);

  let revisionValidation='';
  function signatureValidation(){return JSON.stringify([lignesPanier().map(({produit,quantite,total})=>[produit.id,quantite,total,compositions[produit.id]?.texte]),$('#telephone').value.trim(),$('#nom').value.trim(),$('#note').value.trim()]);}
  function ouvrirValidation(){
    if(etat.envoiEnCours||tableFinished||!etat.panier.size||!etat.donnees?.venue.orderingEnabled||!verifierContact())return;
    revisionValidation=signatureValidation();
    definirTexte('#validation-lieu',[$('#recap-etab').textContent,$('#recap-table').textContent].filter(Boolean).join(' · '));
    definirTexte('#validation-total','Total à payer : '+fcfa(totalPanier()));
    definirTexte('#validation-tel',$('#telephone').value.trim());
    definirTexte('#validation-nom',$('#nom').value.trim());
    definirTexte('#validation-note',$('#note').value.trim()||'Aucune note');
    const liste=$('#validation-articles');liste.replaceChildren();
    for(const {produit,quantite,total} of lignesPanier()){
      const li=document.createElement('li');li.textContent=`${quantite} × ${produit.name} — ${fcfa(total)}`;
      if(estKit(produit.categorieNom)&&compositions[produit.id]?.texte){const detail=document.createElement('div');detail.textContent=compositions[produit.id].texte;li.append(detail);}
      liste.append(li);
    }
    const dialogue=$('#validation-commande');if(!dialogue.open)dialogue.showModal();
  }

  async function envoyerCommande() {
    if(!etat.donnees?.venue.orderingEnabled)return;
    if (etat.envoiEnCours || tableFinished) return;           // anti-double-appui
    if (!etat.panier.size) { message('Votre panier est vide.'); return; }

    if(!verifierContact())return;
    if (navigator.onLine === false) {
      definirTexte('#etat-envoi', 'Vous êtes hors ligne : la commande n’a pas été envoyée.');
      return;
    }
    if (!etat.cleEnvoi) etat.cleEnvoi = nouvelleCle();
    const cle = etat.cleEnvoi;
    etat.envoiEnCours = true;
    const bouton = $('#envoyer');
    bouton.disabled = true;
    bouton.textContent = 'ENVOI EN COURS…';
    definirTexte('#etat-envoi', 'Envoi sécurisé, ne fermez pas la page.');
    message('');

    const lignes=lignesPanier();const kitsChoisis=lignes.filter(x=>estKit(x.produit.categorieNom));
    const noteKit=kitsChoisis.filter(x=>!x.produit.kit76).map(x=>`[KIT] ${x.quantite} × Kit ${modeKit(x.produit)} — ${compositions[x.produit.id]?.total||0} boissons au total : ${compositions[x.produit.id]?.texte||''}`).join(' ; ');
    const noteComplete=[noteKit,($('#note')?.value||'').trim()].filter(Boolean).join(' | ');
    if(kitsChoisis.some(x=>!compositions[x.produit.id]?.texte||compositions[x.produit.id]?.version!==2||compositions[x.produit.id]?.total!==tailleKit(x.produit)*x.quantite||x.produit.kit76&&compositions[x.produit.id]?.rows?.some(r=>!r.id))||noteComplete.length>500){etat.envoiEnCours=false;$('#envoyer').disabled=false;$('#envoyer').textContent='VÉRIFIER AVANT ENVOI';definirTexte('#etat-envoi','Vérifiez la composition des kits ou raccourcissez votre note.');return;}
    const corps = {
      idempotencyKey: cle,
      ...(retourPersonnel()?{staffOrder:true}:{}),
      items: lignesPanier().map(({ produit, quantite }) => ({ productId: produit.id, quantity: quantite, ...(estKit(produit.categorieNom)?(produit.kit76?{bouteillesKit:compositions[produit.id]?.rows.map(r=>({id:r.id,nombre:r.q}))}:{note:compositions[produit.id]?.texte}):{}) })),
      customerName: ($('#nom') ? $('#nom').value : '').trim() || undefined,
      customerPhone: ($('#telephone') ? $('#telephone').value : '').trim() || undefined,
      customerNote: noteComplete || undefined,
      // AUCUN mode de paiement n'est plus envoyé : le client règle auprès du personnel. Le serveur
      // accepte encore ce champ pour les écrans déjà ouverts, mais il n'est plus demandé.
    };

    try {
      const donnees = await api(`/api/public/qr/${encodeURIComponent(code)}/orders`, { method: 'POST', body: corps });
      if(tableManaged){tableFinished=true;clearTimeout(pendingTouch);tableState(false);$('#confirme-retour').hidden=false;definirMasque('#confirme-table-fin',true);}
      // Succès UNIQUEMENT sur réponse du serveur. La commande EXISTE : un défaut d'affichage ne doit
      // jamais faire croire à un échec ni permettre un second envoi (la clé reste posée jusque-là).
      try {
        afficherConfirmation(donnees, corps);
      } catch (erreurAffichage) {
        console.error('[confirmation] affichage incomplet :', erreurAffichage);
        definirTexte('#etat-envoi', `Commande ${donnees.orderNumber} enregistrée. Utilisez le lien de suivi.`);
      }
      etat.panier.clear();compositions={};sauverKits();
      sauverPanier();
      etat.cleEnvoi = null;
    } catch (erreur) {
      if(erreur.code==='TABLE_SESSION_EXPIRED')stopTable(erreur.message);else afficherErreurEnvoi(erreur, corps);
    } finally {
      etat.envoiEnCours = false;
      bouton.disabled = false;
      bouton.textContent = 'VÉRIFIER AVANT ENVOI';
    }
  }

  function afficherConfirmation(donnees, corps) {
    // La section visée doit exister : sans elle, l'écran de succès resterait invisible alors que la
    // commande EST enregistrée — c'est le pire des cas. On le dit, sans jamais prétendre au succès.
    if (!$('#ecran-confirmation')) {
      definirTexte('#etat-envoi', `Commande enregistrée (${donnees.orderNumber}) : ouvrez le lien de suivi.`);
      return;
    }
    definirTexte('#confirme-numero', donnees.orderNumber);
    definirTexte('#confirme-table', donnees.table || (etat.donnees.table ? etat.donnees.table.label : '—'));
    definirTexte('#confirme-total', fcfa(donnees.total));
    definirTexte('#confirme-heure', `Envoyée à ${new Date(donnees.createdAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`);
    const lien = donnees.trackingToken ? `/suivi/${donnees.trackingToken}` : '#';
    const retour=retourPersonnel(), boutonRetour=$('#retour-personnel');
    if(retour&&boutonRetour){boutonRetour.hidden=false;boutonRetour.href=retour;if(donnees.trackingToken)try{sessionStorage.setItem('md_staff_suivi_'+donnees.trackingToken,retour);}catch(_){}}
    else if(donnees.trackingToken)try{sessionStorage.setItem('md_public_suivi_'+donnees.trackingToken,'/q/'+encodeURIComponent(code));}catch(_){}
    const lienSuivi = $('#confirme-suivi');
    if (lienSuivi) {
      lienSuivi.setAttribute('href', lien);
      lienSuivi.hidden = !donnees.trackingToken;
    }
    const codeUnique=Boolean(donnees.trackingToken&&donnees.trackingToken===donnees.orderNumber);
    const codeClient=codeUnique?donnees.orderNumber:donnees.trackingToken?'CMD-'+donnees.trackingToken:'';
    definirMasque('#confirme-code', !donnees.trackingToken);
    definirMasque('#confirme-code-ancien', codeUnique);
    definirTexte('#confirme-code-texte',codeUnique?'':codeClient);
    definirTexte('#confirme-numero-label',codeUnique?'Code de commande et de suivi':'Code de commande');
    definirTexte('#copier-code-etat', '');
    $('#copier-code').onclick=async()=>{try{await navigator.clipboard.writeText(codeClient);definirTexte('#copier-code-etat','Code copié.');}catch{definirTexte('#copier-code-etat','Sélectionnez le code pour le copier.');}};
    if (donnees.trackingToken) {
      memoriserSuivi({
        token: donnees.trackingToken, numero: donnees.orderNumber, total: donnees.total,
        table: donnees.table || '', etablissement: etat.donnees.venue.name,
        date: donnees.createdAt, statut: donnees.status,
      });
    }
    afficher('ecran-confirmation');
    definirTexte('#confirme-detail', donnees.duplicated
      ? 'Cette commande avait déjà été reçue : elle n’a pas été envoyée deux fois.'
      : 'Le personnel vient de la recevoir.');
  }

  function afficherErreurEnvoi(erreur, corps) {
    const messages = {
      PRODUCT_UNAVAILABLE: 'Un produit de votre panier vient d’être retiré de la carte.',
      INSUFFICIENT_STOCK: 'La quantité demandée n’est plus disponible pour un produit.',
      TABLE_DISABLED: 'Cette table est désactivée : demandez le personnel.',
      TABLE_NOT_FOUND: 'Table inconnue pour ce QR code : scannez à nouveau le QR de votre table.',
      ORDERING_CLOSED: 'Les commandes sont momentanément fermées pour cet établissement.',
      QR_NOT_FOUND: 'Ce QR code n’est plus valable.',
      PRICE_CHANGED: 'Les prix ont changé : vérifiez votre récapitulatif avant de renvoyer.',
      IDEMPOTENCY_KEY_REQUIRED: 'Envoi refusé : rechargez la page puis recommencez.',
      NETWORK: 'Connexion perdue pendant l’envoi. Votre commande n’a PAS été confirmée.',
      // Refus serveur qui laissaient le client devant une erreur brute :
      VENUE_UNAVAILABLE: 'Cet établissement n’accepte pas de commandes pour le moment. Adressez-vous au personnel.',
      TABLE_INACTIVE: 'Cette table n’est plus active : demandez le personnel ou scannez le QR d’une autre table.',
      SERVICE_UNAVAILABLE: 'Le service des commandes est momentanément indisponible. Réessayez dans un instant, ou appelez le personnel.',
      DATABASE_NOT_MIGRATED: 'Le service des commandes n’est pas encore ouvert sur ce site. Votre commande n’a PAS été enregistrée : commandez directement auprès du personnel.',
    };
    // Une panne serveur (500, 503, base en retard) ne doit jamais s’afficher comme un texte
    // technique : le client lit ce qu’il peut faire, le détail reste dans la console.
    // Codes techniques (SQLSTATE, INTERNAL…) : jamais affichés au client, quel que soit le statut.
    const technique = /^[0-9]{5}$/.test(erreur.code || '') || ['INTERNAL', 'HTTP_500', 'HTTP_502', 'HTTP_503', 'HTTP_504'].includes(erreur.code);
    const panneServeur = technique || !erreur.code || erreur.statut >= 500;
    if (panneServeur) console.error('[commande] échec serveur :', erreur.statut, erreur.code, erreur.message);
    const texte = messages[erreur.code]
      || (panneServeur ? messages.SERVICE_UNAVAILABLE : erreur.message)
      || 'L’envoi a échoué.';
    const etat = $('#etat-envoi');
    if (etat) etat.textContent = texte;
    message(texte);
    if(['PHONE_REQUIRED','NAME_REQUIRED'].includes(erreur.code)){const id=erreur.code==='PHONE_REQUIRED'?'telephone':'nom';signalerChamp(id,texte);$('#'+id).focus();}

    if (erreur.code === 'PRODUCT_UNAVAILABLE' || erreur.code === 'INSUFFICIENT_STOCK' || erreur.code === 'PRICE_CHANGED') {
      // Le serveur fait foi : on recharge le menu puis on réaffiche le récapitulatif à confirmer.
      message(`${texte} Vérifiez le nouveau panier ci-dessous.`, 'info');
      rechargerMenu({ garderPanier: true }).then(() => afficherRecap()).catch(() => {});
    }
  }

  // ------------------------------------------------------------------ chargement
  let signatureMenu;
  let generationMenu = 0;
  let synchroMenu = false;
  let signalMenuEnAttente = false;

  async function rechargerMenu({ garderPanier = false, automatique = false } = {}) {
    const generation = ++generationMenu;
    const donnees = await api(`/api/public/qr/${encodeURIComponent(code)}${automatique || new URLSearchParams(location.search).get('reprise')==='1' ? '?actualisation=1' : ''}`, {
      signal: automatique && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(8000) : undefined,
    });
    if (generation !== generationMenu || (automatique && (etat.envoiEnCours || etat.cleEnvoi))) return etat.donnees;
    if(donnees.directoryOnly){
      $('#nom-annuaire-seul').textContent=donnees.venue.name;
      const b=$('#hotel-directory-entry'),zone=$('#annuaire-seul-action');b.textContent='Hôtels et Résidences';zone.append(b,$('#hotel-directory-entry-status'));
      afficher('ecran-annuaire-seul');tableState(true);return donnees;
    }
    const signature = JSON.stringify(donnees);
    if (automatique && signature === signatureMenu) return etat.donnees;
    signatureMenu = signature;
    const recapOuvert = automatique && $('#ecran-recap').classList.contains('actif');
    const tiroirOuvert = automatique && $('#tiroir') && !$('#tiroir').hidden;
    etat.donnees = donnees;
    if(!automatique){tableManaged=donnees.tableSession===true;tableDeadline=tableManaged?Date.now()+60000:0;}
    appliquerTheme(donnees);
    $('#lieu').textContent = donnees.venue.name;
    $('#bienvenue-qr').hidden = false;
    $('#statut').textContent = donnees.venue.orderingEnabled
      ? 'Commandez depuis votre table.'
      : 'Les commandes sont momentanément fermées.';
    const badge = $('#table');
    if (donnees.table) {
      badge.hidden = false;
      // Le libellé arrive déjà au format demandé (« TABLE 08 »). Le filet de sécurité
      // ci-dessous évite qu'un ancien serveur renvoie un nom sans numéro.
      const numero = donnees.table.number;
      const libelle = donnees.table.label && /[0-9]/.test(donnees.table.label)
        ? donnees.table.label
        : `TABLE ${numero !== undefined && numero !== null ? String(numero).padStart(2, '0') : ''}`.trim();
      badge.textContent = libelle;
      badge.setAttribute('aria-label', `Vous commandez pour la ${libelle}`);
    } else {
      badge.hidden = true;
    }
    if(!automatique)tableState(true);
    if (donnees.venue.logoUrl) {
      const logo = $('#logo');
      if(logo.getAttribute('src')!==donnees.venue.logoUrl)logo.src = donnees.venue.logoUrl;
      logo.hidden = false;
    }
    const signatureCover=$('#signature-couverture');if(signatureCover){signatureCover.textContent=donnees.venue.coverSignature||'';signatureCover.hidden=!donnees.venue.coverSignature;}
    if (donnees.venue.coverUrl) {
      if($('#couverture-img').getAttribute('src')!==donnees.venue.coverUrl)$('#couverture-img').src = donnees.venue.coverUrl;
      definirMasque('#couverture', false);
    }
    definirMasque('#zone-recherche', !donnees.categories.length);
    $('#envoyer').disabled = !donnees.venue.orderingEnabled;

    etat.produits.clear();
    etat.donnees.categories.forEach((categorie) => {
      categorie.products.forEach((produit) => {
        produit.categorieId = categorie.id || 'sans';
        produit.categorieNom = categorie.name;
        etat.produits.set(produit.id, produit);
      });
    });
    if (!garderPanier) { etat.panier.clear(); restaurerPanier(); }
    // Le stock a pu changer depuis l'ouverture de la page (ou depuis hier, panier mémorisé) :
    // on recale le panier AVANT d'afficher, jamais après le refus du serveur.
    recalerPanierSurStock();
    afficherCategories();
    afficherMenu();
    afficherBarrePanier();
    if (tiroirOuvert) afficherTiroir();
    if (recapOuvert) {
      if (etat.panier.size) afficherRecap({ automatique: true });
      else afficher('ecran-menu');
    }
    return donnees;
  }

  async function actualiserMenuOuvert() {
    if (tableFinished || !etat.donnees || synchroMenu || document.hidden || navigator.onLine === false
        || etat.envoiEnCours || etat.cleEnvoi) return;
    synchroMenu = true;
    try { await rechargerMenu({ garderPanier: true, automatique: true }); }
    catch (err) { if(err.code==='TABLE_SESSION_EXPIRED')stopTable(err.message); }
    finally {
      synchroMenu = false;
      if (signalMenuEnAttente) { signalMenuEnAttente = false; void actualiserMenuOuvert(); }
    }
  }

  function choisirPlacePersonnel(){
    if(new URLSearchParams(location.search).get('prise')!=='1')return false;
    let etape;try{etape=JSON.parse(sessionStorage.getItem('md_prise_commande')||'null');}catch(_){}
    if(!etape||etape.expire<Date.now()||!Array.isArray(etape.places)||!etape.places.some(p=>p.code===code))return false;
    const dlg=document.createElement('dialog');dlg.setAttribute('aria-labelledby','titre-place-personnel');
    Object.assign(dlg.style,{width:'min(90vw, 540px)',borderRadius:'16px',padding:'20px',border:'1px solid #9aaebd'});
    const h=document.createElement('h2');h.id='titre-place-personnel';h.textContent='Choisir la table ou le salon';dlg.append(h);
    const lien=document.createElement('div');Object.assign(lien.style,{display:'flex',flexWrap:'wrap',gap:'10px',maxHeight:'50vh',overflow:'auto'});
    const retour=()=>{sessionStorage.removeItem('md_prise_commande');location.replace(etape.retour==='/equipe/'?'/equipe/#/commandes':'/espace/#/commandes');};
    for(const place of etape.places){if(!/^[a-zA-Z0-9-]{3,80}$/.test(place.code))continue;const bouton=document.createElement('button');bouton.type='button';bouton.textContent=String(place.label||'Table');Object.assign(bouton.style,{padding:'12px',background:'#175347',color:'white',border:'0',borderRadius:'8px'});bouton.onclick=()=>{sessionStorage.setItem('md_staff_table',JSON.stringify({code:place.code,retour:etape.retour,expire:Date.now()+7200000}));sessionStorage.removeItem('md_prise_commande');location.replace('/q/'+encodeURIComponent(place.code)+'?service=1');};lien.append(bouton);}
    const annuler=document.createElement('button');annuler.type='button';annuler.textContent='Retour aux commandes';annuler.style.marginTop='14px';annuler.onclick=retour;dlg.addEventListener('cancel',e=>{e.preventDefault();retour();});dlg.append(lien,annuler);document.body.append(dlg);dlg.showModal();return true;
  }
  async function demarrer() {
    if(choisirPlacePersonnel())return;
    surveillerReseau();
    try {
      const donnees = await rechargerMenu();
      if(donnees?.directoryOnly)return;
      setInterval(actualiserMenuOuvert, 5000);
      if (typeof EventSource === 'function') {
        let flux;
        const reprendre = () => {
          if (document.hidden) { flux?.close(); flux = null; return; }
          if (!flux) {
            flux = new EventSource(`/api/public/qr/${encodeURIComponent(code)}/menu-events`);
            flux.addEventListener('menu', () => {
              if (synchroMenu) signalMenuEnAttente = true;
              else void actualiserMenuOuvert();
            });
          }
        };
        document.addEventListener('visibilitychange', reprendre);
        window.addEventListener('pagehide', () => { flux?.close(); flux = null; });
        window.addEventListener('pageshow', reprendre);
        reprendre();
      }
      window.addEventListener('online', actualiserMenuOuvert);
      window.addEventListener('pageshow', actualiserMenuOuvert);
      document.addEventListener('visibilitychange', actualiserMenuOuvert);
      if (!donnees.categories.length) message('La carte de cet établissement est vide pour le moment.', 'info');
    } catch (erreur) {
      if(erreur.code==='TABLE_SESSION_BUSY'||erreur.code==='TABLE_SESSION_EXPIRED'){stopTable(erreur.message,erreur.code==='TABLE_SESSION_BUSY');return;}
      const messages = {
        NOT_FOUND: 'Ce QR code n’existe pas ou a été retiré. Demandez le QR de votre table au personnel.',
        VENUE_UNAVAILABLE: 'Cet établissement n’accepte pas de commandes pour le moment.',
        HTTP_404: 'Ce QR code n’existe pas ou a été retiré.',
      };
      $('#statut').textContent = 'Menu indisponible';
      message(messages[erreur.code] || `Impossible de charger le menu (${erreur.message}).`);
      definirMasque('#zone-recherche', true);
    }
  }

  // ------------------------------------------------------------------ événements
  document.addEventListener('DOMContentLoaded', () => {
    $('#recherche').addEventListener('input', (evenement) => {
      etat.recherche = evenement.target.value;
      definirMasque('#effacer-recherche', !etat.recherche);
      afficherMenu();
    });
    $('#effacer-recherche').addEventListener('click', () => {
      etat.recherche = '';
      $('#recherche').value = '';
      definirMasque('#effacer-recherche', true);
      afficherMenu();
    });
    $('#retour-recap').addEventListener('click', () => { afficher('ecran-menu'); afficherBarrePanier(); });
    $('#modifier-panier').onclick=()=>{$('#validation-commande').close();afficher('ecran-menu');ouvrirTiroir();};
    $('#modifier-infos').onclick=()=>{$('#validation-commande').close();$('#telephone').focus();};
    $('#confirmer-envoi').onclick=()=>{if(signatureValidation()!==revisionValidation){ouvrirValidation();return;}$('#validation-commande').close();void envoyerCommande();};
    for(const id of ['telephone','nom'])$('#'+id).addEventListener('input',()=>signalerChamp(id,''));
    $('#envoyer').addEventListener('click', ouvrirValidation);
    $('#formulaire').addEventListener('submit',e=>{e.preventDefault();ouvrirValidation();});
    $('#table-session-retry').onclick=()=>location.reload();
    $('#confirme-retour').addEventListener('click', () => {
      if(tableFinished){location.assign('/q/'+encodeURIComponent(code));return;}
      afficher('ecran-menu');
      rechargerMenu().catch(() => {});
    });
    window.addEventListener('beforeunload', () => { if(etat.donnees) sauverPanier(); });
    demarrer();
  });
})();

for(const link of document.querySelectorAll('[data-suivi-entree]')){
 const path=location.pathname;if(/^\/q\/[a-zA-Z0-9-]{3,60}\/?$/.test(path))link.href='/suivre.html?'+new URLSearchParams({retour:path});
}
