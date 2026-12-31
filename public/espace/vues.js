/* Vues de l'espace marchand.
   Chaque vue reçoit son conteneur et l'état courant, puis affiche des données réelles.
   Aucune vue n'invente de chiffre : tout vient de /api/merchant/*. */

window.VUES = (() => {
  'use strict';

  const { echapper, fcfa, dateHeure, dateCourte, message, chargement, vide, modale, demanderMotif, selecteurImage } = UI;

  const badgeStatut = (statut) => {
    const info = UI.STATUTS[statut] || { libelle: statut || 'Inconnu', classe: 'info' };
    return `<span class="etiquette ${statut === 'active' ? 'actif' : statut === 'pending' ? 'inactif' : ''}">${echapper(info.libelle)}</span>`;
  };

  async function encaissementsManuels(host,etat){
    const endpoint='/api/venues/'+encodeURIComponent(etat.etablissement.id)+'/manual-receipts';
    host.innerHTML=`<section class="carte"><h1>Encaissements manuels</h1><p>Enregistrez uniquement un montant déjà reçu. Ce formulaire ne prélève aucun paiement.</p><form class="formulaire"><label class="champ">Référence du reçu<input name="reference" required maxlength="80"></label><label class="champ">Montant reçu (FCFA)<input name="amount" type="number" required min="1" max="1000000000"></label><label><input name="received" type="checkbox" required> Je confirme avoir reçu ce montant</label><button class="bouton" type="submit">Enregistrer</button></form><p role="status"></p></section><section class="carte"><h2>Derniers encaissements</h2><ul data-recettes></ul></section>`;
    const form=host.querySelector('form'),status=host.querySelector('[role=status]'),list=host.querySelector('[data-recettes]');
    const paint=rows=>{list.innerHTML=rows.length?rows.map(r=>`<li>${echapper(r.reference)} · ${fcfa(r.amount_xof)} · ${dateHeure(r.created_at)}</li>`).join(''):'<li>Aucun encaissement enregistré.</li>';};
    const lire=()=>API.get(endpoint,{silencieux:true});
    form.onsubmit=async ev=>{ev.preventDefault();ev.submitter.disabled=true;const f=new FormData(form);try{await API.post(endpoint,{reference:f.get('reference'),amount:f.get('amount'),received:f.has('received')});form.reset();status.textContent='Encaissement enregistré.';paint(await lire());}catch(err){status.textContent=err.message;}finally{ev.submitter.disabled=false;}};
    const initial=await lire();paint(initial);window.SuiviVue?.lancer({anchor:list,root:host,lire,initial,afficher:paint});
  }

  // ---------------------------------------------------------------- tableau de bord
  async function tableauDeBord(conteneur) {
    conteneur.innerHTML = chargement('Chargement de vos chiffres…');
    const donnees = await API.get('/api/merchant/dashboard');
    const etab = donnees.etablissement;
    if(etab.type_profile==='common'&&etab.type_enabled){
      conteneur.classList.add('dashboard-emeraude');
      conteneur.innerHTML=`${FicheBandeau(etab,{status:badgeStatut(etab.status),subtitle:[etab.type_label,etab.city].filter(Boolean).join(' · ')})}
        <section class="carte"><h2>Activité récente</h2>${donnees.activite.length?`<ul>${donnees.activite.map(l=>`<li>${dateHeure(l.occurred_at)} · ${echapper(l.summary)}</li>`).join('')}</ul>`:'<p>Aucune activité enregistrée.</p>'}</section>`;
      return;
    }
    conteneur.classList.add('dashboard-emeraude');
    const indicateur = (valeur, libelle, detail, lien, cle) => `
      <a class="indicatif" href="${lien}" data-indicateur="${cle}">
        <span class="fleche" aria-hidden="true">→</span>
        <div class="valeur">${valeur}</div><div class="libelle">${echapper(libelle)}</div>
        ${detail ? `<div class="detail">${echapper(detail)}</div>` : ''}
      </a>`;
    conteneur.innerHTML = `
      ${FicheBandeau(etab,{status:badgeStatut(etab.status),subtitle:[etab.type_label||UI.TYPES_ETABLISSEMENT[etab.venue_type]||'Établissement',etab.city].filter(Boolean).join(' · '),detail:`Chiffres lus dans la base à ${dateHeure(donnees.genereLe)}.`})}
      <div class="indicatifs">
        ${indicateur(donnees.commandesNouvelles, 'Nouvelles commandes', 'À confirmer', '#/commandes?etape=nouvelle', 'commandes-nouvelles')}
        ${donnees.commandesConfirmees != null ? indicateur(donnees.commandesConfirmees, 'Commandes en cours', 'Acceptées et en cours de service', '#/commandes?etape=acceptee', 'commandes-confirmees') : ''}
        ${indicateur(donnees.commandesPayees, 'Commandes servies', 'Commandes effectivement servies', '#/commandes?etape=servie', 'commandes-payees')}
        <a class="indicatif" href="#/tables" data-indicateur="tables">
          <span class="fleche" aria-hidden="true">→</span>
          <div class="tables-duo">
            <div><div class="valeur">${echapper(donnees.tables)}</div><div class="libelle">Tables</div></div>
            <div><div class="valeur tables-occupees">${echapper(donnees.tablesOccupees)}</div><div class="libelle">Tables occupées</div></div>
          </div>
          <div class="detail">${echapper(donnees.tablesLibres)} libre(s)</div>
        </a>
        ${donnees.encaisseJour!=null?indicateur(fcfa(donnees.encaisseJour),'Total Encaissé du jour','Jour local de l’établissement','#totaux-journaliers','encaisse-jour'):''}
        ${donnees.cashVisible !== false ? indicateur(fcfa(donnees.encaisse), 'Total Encaissé', 'Encaissements et remboursements reçus', '#/commandes', 'encaisse') : ''}
        ${indicateur(donnees.produits, 'Produits au menu', `${donnees.produitsDisponibles} disponible(s)`, '#/produits', 'produits')}
        ${indicateur(donnees.categories, 'Catégories', 'Organisation du menu', '#/categories', 'categories')}
      </div>
      <div class="deux-colonnes">
        <section class="carte">
          <div class="entete-carte"><h2>Dernières commandes</h2><a href="#/commandes" class="petit-texte">Voir tout</a></div>
          ${donnees.dernieresCommandes.length ? `<div class="liste">${donnees.dernieresCommandes.map((commande) => `
            <div class="ligne-info"><span>${echapper(commande.reference)} · ${dateHeure(commande.created_at)}</span>
              <span>${fcfa(commande.total_xof)}</span></div>`).join('')}</div>`
    : '<p class="petit-texte">Aucune commande enregistrée pour le moment.</p>'}
        </section>
        ${donnees.encaisseJour!=null?'<section class="carte" id="totaux-journaliers"><h2>Totaux Journaliers</h2><form data-daily-filter><label>Du <input name="from" type="date"></label> <label>Au <input name="to" type="date"></label> <button type="submit" class="bouton secondaire">Filtrer</button></form><div data-daily-list></div><button type="button" class="bouton secondaire" data-daily-more>Voir tout</button></section>':''}
        <section class="carte">
          <div class="entete-carte"><h2>Activité récente</h2></div>
          ${donnees.activite.length ? `<div class="liste">${donnees.activite.map((ligne) => `
            <div style="padding:8px 0;border-bottom:1px solid var(--bord)">
              <div style="font-size:.9rem">${echapper(ligne.summary)}</div>
              <div class="petit-texte">${dateHeure(ligne.occurred_at)}</div></div>`).join('')}</div>`
    : '<p class="petit-texte">Aucune activité enregistrée.</p>'}
        </section>
      </div>`;
    const dashboard=conteneur.querySelector('.indicatifs');
    const refresh=setInterval(async()=>{
      if(!dashboard.isConnected){clearInterval(refresh);return;}if(document.hidden)return;
      try{const d=await API.get('/api/merchant/dashboard',{silencieux:true});if(!dashboard.isConnected)return;
        for(const [key,value] of [['commandes-nouvelles',d.commandesNouvelles],['commandes-confirmees',d.commandesConfirmees],['commandes-payees',d.commandesPayees],['encaisse-jour',d.encaisseJour],['encaisse',d.encaisse]]){const card=dashboard.querySelector(`[data-indicateur="${key}"]`);if(!card)continue;card.hidden=value==null;card.querySelector('.valeur').textContent=value==null?'':key.startsWith('commandes-')?value:fcfa(value);}
        const section=conteneur.querySelector('#totaux-journaliers');if(section&&d.encaisseJour==null){section.hidden=true;section.querySelector('[data-daily-list]').replaceChildren();}
      }catch(_){/* le prochain rafraîchissement réessaie */}
    },20000);
    const daily=conteneur.querySelector('[data-daily-list]'),more=conteneur.querySelector('[data-daily-more]');
    if(daily&&more){let cursor='',loading=false;const endpoint='/api/merchant/daily-receipts',filter=conteneur.querySelector('[data-daily-filter]');
      const dayLabel=d=>d.split('-').reverse().join('/');
      const load=async()=>{if(loading)return;loading=true;more.disabled=true;try{const {days}=await API.get(endpoint+'?limit=7&'+new URLSearchParams(new FormData(filter))+(cursor?'&before='+encodeURIComponent(cursor):''));for(const d of days){const row=document.createElement('p');row.textContent=`${dayLabel(d.day)} · ${d.served} commande(s) · ${d.quantity} unité(s) · ${fcfa(d.total)} `;const button=document.createElement('button');button.type='button';button.className='bouton petit secondaire';button.textContent='Voir détails';button.onclick=async()=>{try{const x=await API.get(endpoint+'?day='+encodeURIComponent(d.day));modale({titre:'Journée du '+dayLabel(x.day),corps:`<ul>${x.items.map(i=>`<li>${echapper(i.product_name)} · ${echapper(i.category||'Sans catégorie')} · ${Number(i.quantity)} × ${fcfa(i.unit_price_xof)} = ${fcfa(i.total)}</li>`).join('')}</ul><p>Remboursements de crédits : ${fcfa(x.credit_payments||0)}</p><p><strong>Total : ${fcfa(x.total)}</strong></p>`});}catch(e){message(e.message,'erreur');}};row.append(button);daily.append(row);}if(!days.length&&!cursor)daily.textContent='Aucun encaissement enregistré.';cursor=days.at(-1)?.day||cursor;more.hidden=days.length<7;}catch(e){message(e.message,'erreur');}finally{more.disabled=false;loading=false;}};more.onclick=load;filter.onsubmit=e=>{e.preventDefault();if(loading)return;cursor='';daily.replaceChildren();void load();};conteneur.querySelector('[data-indicateur="encaisse-jour"]')?.addEventListener('click',e=>{e.preventDefault();daily.closest('section').scrollIntoView({block:'start'});});void load();}
    const encaisse = conteneur.querySelector('[data-indicateur="encaisse"]');
    if (encaisse) {
      if (/^#[0-9a-f]{6}$/i.test(donnees.cashColor || '')) encaisse.style.setProperty('--cash-color', donnees.cashColor);
      const taillesCaisse = { small: '1.45rem', medium: '1.9rem', large: '2.35rem' };
      const stylesCaisse = { normal: ['400','normal'], bold: ['700','normal'], italic: ['400','italic'] };
      const [poids, style] = stylesCaisse[donnees.cashStyle] || stylesCaisse.bold;
      encaisse.style.setProperty('--cash-size', taillesCaisse[donnees.cashSize] || taillesCaisse.medium);
      encaisse.style.setProperty('--cash-weight', poids);
      encaisse.style.setProperty('--cash-style', style);
    }
  }

  // ---------------------------------------------------------------- mon établissement
  async function etablissement(conteneur) {
    conteneur.innerHTML = chargement('Chargement de votre fiche…');
    const donnees = await API.get('/api/merchant/venue');
    conteneur.innerHTML = `
      <div class="entete-page"><div><div class="fil">Mon Établissement</div><h1>Fiche de l’établissement</h1>
        <p class="petit-texte">Ces informations apparaissent sur votre page publique et votre menu.</p></div></div>
      <div class="carte">
        <form id="form-etablissement" novalidate>
          <div class="grille-deux">
            <div class="champ"><label for="nom">Nom de l’établissement</label>
              <input id="nom" name="name" type="text" required maxlength="120" value="${echapper(donnees.name)}"></div>
            <div class="champ"><label for="type">Type</label>
              <select id="type" name="venueType">
                ${Object.entries({...UI.TYPES_ETABLISSEMENT,...(donnees.type_label?{[donnees.venue_type]:donnees.type_label}:{})}).map(([cle, libelle]) =>
                  `<option value="${echapper(cle)}" ${donnees.venue_type === cle ? 'selected' : ''}>${echapper(libelle)}</option>`).join('')}
              </select></div>
            <div class="champ"><label for="telephone">Téléphone</label>
              <input id="telephone" name="phone" type="tel" inputmode="tel" value="${echapper(donnees.phone || '')}"
                     placeholder="07 07 00 00 00"></div>
            <div class="champ"><label for="ville">Ville</label>
              <input id="ville" name="city" type="text" maxlength="60" value="${echapper(donnees.city || '')}"></div>
          </div>
          <div class="champ"><label for="adresse">Adresse</label>
            <input id="adresse" name="address" type="text" maxlength="300" value="${echapper(donnees.address || '')}"
                   placeholder="Rue, quartier, repère"></div>
          ${VenueBranding.contacts(donnees.public_contacts)}
          <div class="champ"><label for="presentation">Présentation</label>
            <textarea id="presentation" name="description" maxlength="1500"
              placeholder="Quelques mots sur votre maison, vos spécialités…">${echapper(donnees.description || '')}</textarea></div>

          <div class="champ"><button class="bouton secondaire" id="ouvrir-signature" type="button" aria-expanded="false">Signature</button><div id="zone-signature" hidden><label for="signature-couverture">Phrase affichée en bas à droite de la couverture</label><input id="signature-couverture" name="coverSignature" maxlength="120" value="${echapper(donnees.cover_signature||'')}"></div></div>
          <div class="grille-deux">
            <div class="champ"><label>Logo</label><div id="zone-logo"></div></div>
            ${donnees.venue_type==='hotel'?'<p>La couverture se modifie dans <a href="/hotellerie/#mon-hotel">Mon Hôtel</a>.</p>':'<div class="champ"><label>Photo de couverture</label><div id="zone-cover"></div></div>'}
          </div>

          <label class="champ"><span>Logo de la boutique sur mes QR Codes</span><input type="checkbox" name="qrLogoEnabled" ${donnees.qr_logo_enabled ? 'checked' : ''}></label>
          <p class="petit-texte">Utilise le logo ci-dessus. Sans logo valide, le QR reste simple. <a href="#/qr-public">Voir le QR public</a></p>
          <div class="separation"></div>
          <div class="ligne-info"><dt>Statut de l’établissement</dt><dd>${badgeStatut(donnees.status)}</dd></div>
          <div class="ligne-info"><dt>Adresse de votre page publique</dt>
            <dd><a href="/q/…" data-lien-public>/${echapper(donnees.slug)}</a></dd></div>
          <div class="ligne-info"><dt>Commandes en ligne</dt>
            <dd><label style="display:flex;gap:8px;align-items:center;font-weight:400">
              <input type="checkbox" name="orderingEnabled" ${donnees.ordering_enabled ? 'checked' : ''}> Autoriser la commande depuis le menu</label></dd></div>
          <div class="separation"></div>
          <div style="display:flex;gap:10px;flex-wrap:wrap">
            <button class="bouton" type="submit" id="enregistrer-fiche">Enregistrer les modifications</button>
            <a class="bouton secondaire" href="#/tableau-de-bord">Annuler</a>
          </div>
        </form>
      </div>`;

    const signature=conteneur.querySelector('#ouvrir-signature');signature.onclick=()=>{const zone=conteneur.querySelector('#zone-signature');zone.hidden=!zone.hidden;signature.setAttribute('aria-expanded',String(!zone.hidden));if(!zone.hidden)zone.querySelector('input').focus();};
    const logo = selecteurImage({ conteneur: conteneur.querySelector('#zone-logo'), urlActuelle: donnees.logo_url, libelle: 'Choisir un logo' });
    const cover = donnees.venue_type==='hotel'?null:selecteurImage({ conteneur: conteneur.querySelector('#zone-cover'), urlActuelle: donnees.cover_url, forme: 'large', libelle: 'Choisir une couverture' });
    // Le lien public réel est celui du QR : on renvoie vers la liste des QR de la phase 4.
    const lienPublic = conteneur.querySelector('[data-lien-public]');
    if (lienPublic) {
      lienPublic.href = '#/tables';
      lienPublic.title = 'Votre page publique s’obtient avec les QR de table (phase 4).';
    }

    conteneur.querySelector('#form-etablissement').addEventListener('submit', async (evenement) => {
      evenement.preventDefault();
      const formulaire = evenement.currentTarget;
      const bouton = formulaire.querySelector('#enregistrer-fiche');
      const donneesEnvoi = {
        name: formulaire.name.value, venueType: formulaire.venueType.value,
        phone: formulaire.phone.value, city: formulaire.city.value,
        address: formulaire.address.value, description: formulaire.description.value, publicContacts:VenueBranding.from(formulaire), coverSignature:formulaire.elements.coverSignature.value,
        orderingEnabled: formulaire.orderingEnabled.checked, qrLogoEnabled: formulaire.qrLogoEnabled.checked,
      };
      if (logo.fichier) donneesEnvoi.logo = logo.fichier;
      if (logo.retirer) donneesEnvoi.supprimerLogo = true;
      if (cover?.fichier) donneesEnvoi.cover = cover.fichier;
      if (cover?.retirer) donneesEnvoi.supprimerCouverture = true;
      bouton.disabled = true; bouton.textContent = 'Enregistrement…';
      try {
        const maj = await API.patch('/api/merchant/venue', donneesEnvoi);
        APP.majEtablissement({ name: maj.name, logo_url: maj.logo_url, cover_url: maj.cover_url });
        message('Votre fiche est enregistrée. Elle est conservée après déconnexion.', 'succes');
        await etablissement(conteneur);
      } catch (erreur) {
        message(erreur.message, 'erreur');
      } finally {
        bouton.disabled = false; bouton.textContent = 'Enregistrer les modifications';
      }
    });
  }

  // ---------------------------------------------------------------- catégories
  function lignesJournalKits77(data){
    const libelles={reapprovisionnement:'Réapprovisionnement',initialisation:'Stock initial',ajustement:'Correction du stock'};
    return `<p><strong>${echapper(data.jour||'Aujourd’hui')}</strong> · heure de l’établissement</p>${data.mouvements?.length?`<ul>${data.mouvements.map(x=>`<li><strong>${echapper(x.heure)} · ${echapper(x.boisson_nom)} : ${Number(x.variation)>0?'+':''}${Number(x.variation)} bouteille(s)</strong><br><small>Stock ${Number(x.avant)} → ${Number(x.apres)} · ${echapper(libelles[x.nature]||'Mouvement')} · ${echapper(x.acteur_nom)}</small></li>`).join('')}</ul>`:'<p>Aucune saisie de stock pour les kits aujourd’hui.</p>'}${data.limite?'<p>200 mouvements les plus récents affichés.</p>':''}`;
  }

  async function stockKits76(apres,parent=null) {
    try {
      const {boissons}=await API.get('/api/merchant/kit-stock');
      const suggestions=['Beaufort','Desperados','Heineken','Budweiser','Castel Beer','Flag Spéciale','Guinness','Tuborg'];
      const lignes=boissons.concat(suggestions.filter(n=>!boissons.some(b=>b.nom.toLowerCase()===n.toLowerCase())).map(n=>({nom:n,stock:0})));
      const rangee=(b,i)=>`<div class="champ" data-stock-ligne="${i}"><label>${echapper(b.nom)} <input type="number" data-stock min="0" max="1000000" step="1" value="${Number(b.stock)}"></label></div>`;
      const {dialogue}=modale({titre:'Kit(s) — Stock de bouteilles',parent,corps:`<p>Indiquez le nombre de bouteilles disponibles, pas le nombre de kits. Sans stock renseigné, la quantité est de 0. Ce même stock sert aux deux formules.</p><p><button type="button" class="bouton secondaire" data-reappro-toggle ${boissons.some(b=>b.activer!==false)?'':'disabled'}>Ajouter au stock</button> <button type="button" class="bouton secondaire" data-journal-kit>Journal du jour</button></p><div data-reappro hidden><p>Indiquez seulement le nombre de bouteilles livrées. L’ajout s’applique au stock actuel.</p><label>Boisson <select data-reappro-boisson>${boissons.filter(b=>b.activer!==false).map(b=>`<option value="${echapper(b.id)}">${echapper(b.nom)}</option>`).join('')}</select></label><label>Nombre de bouteilles à ajouter <input data-reappro-quantite type="number" min="1" max="1000000" step="1" required></label> <button type="button" data-reappro-valider>Confirmer l’ajout</button><p data-reappro-etat role="status"></p></div><div data-journal-resultat hidden aria-live="polite"></div><div data-stock-liste>${lignes.map(rangee).join('')}</div><button class="bouton secondaire" type="button" data-ajouter-boisson>+ Ajouter un nom</button><div data-nouveau-panneau hidden><label>Nom <input data-nouveau-nom maxlength="80"></label> <button type="button" data-confirmer-nom>Ajouter</button> <button type="button" data-annuler-nom>Annuler</button><p data-erreur-nom aria-live="polite"></p></div><p role="alert"></p>`,actions:[{cle:'annuler',libelle:'Fermer' ,auClic:({fermer})=>fermer()},{cle:'valider',libelle:'Enregistrer le stock',attendre:true,auClic:async({dialogue:d,fermer})=>{
        const err=d.querySelector('[role=alert]');err.textContent='';try{
          const champs=[...d.querySelectorAll('[data-stock]')];
          if(champs.some(c=>!c.checkValidity()))throw Error('Chaque quantité doit être un entier entre 0 et 1 000 000.');
          const changements=champs.map((c,i)=>({...lignes[i],attendu:lignes[i].stock,stock:Number(c.value)})).filter(b=>b.stock!==b.attendu||b.nouveau);
          if(changements.length)await API.post('/api/merchant/kit-stock',{boissons:changements});
          fermer();message('Stock des kits enregistré.','succes');await apres();
        }catch(e){err.textContent=e.message;err.scrollIntoView({block:'nearest'});}
      }}]});
      const bloc=dialogue.querySelector('[data-reappro]'), journal=dialogue.querySelector('[data-journal-resultat]');
      const affichageJournal=async()=>{journal.hidden=false;journal.textContent='Chargement du journal…';try{journal.innerHTML=lignesJournalKits77(await API.get('/api/merchant/kit-stock/journal-jour'));}catch(e){journal.textContent=e.message;}};
      dialogue.querySelector('[data-journal-kit]').onclick=()=>journal.hidden?affichageJournal():journal.hidden=true;
      dialogue.querySelector('[data-reappro-toggle]').onclick=()=>{bloc.hidden=!bloc.hidden;if(!bloc.hidden)bloc.querySelector('[data-reappro-quantite]').focus();};
      const bouton=bloc.querySelector('[data-reappro-valider]'), nombre=bloc.querySelector('[data-reappro-quantite]'), select=bloc.querySelector('[data-reappro-boisson]'), etat=bloc.querySelector('[data-reappro-etat]');
      let tentative=null;
      bouton.onclick=async()=>{
        if(bouton.disabled)return;
        const i=lignes.findIndex(b=>b.id===select.value),original=lignes[i], champ=dialogue.querySelector(`[data-stock-ligne="${i}"] [data-stock]`),quantite=nombre.valueAsNumber;
        if(!original||!nombre.checkValidity()){etat.textContent='Choisissez la boisson et indiquez un nombre entier positif.';return;}
        if(Number(champ.value)!==original.stock){etat.textContent='Cette boisson a une correction non enregistrée. Enregistrez-la ou remettez la valeur précédente avant un ajout.';return;}
        if(!tentative||tentative.boissonId!==original.id||tentative.quantite!==quantite)tentative={boissonId:original.id,quantite,requeteId:crypto.randomUUID()};
        bouton.disabled=true;etat.textContent='Ajout en cours…';
        try{
          const {boisson,rejoue}=await API.post('/api/merchant/kit-stock/reapprovisionnement',tentative);
          const sansCorrection=Number(champ.value)===original.stock;
          lignes[i]=boisson;if(sansCorrection)champ.value=boisson.stock;
          nombre.value='';tentative=null;
          etat.textContent=rejoue?`Ajout déjà enregistré. Stock actuel : ${boisson.stock}.`:`${boisson.nom} : +${quantite}. Stock actuel : ${boisson.stock}.`;
          await affichageJournal();
        }catch(e){etat.textContent=e.message;}finally{bouton.disabled=false;}
      };
      const panneau=dialogue.querySelector('[data-nouveau-panneau]'), champ=panneau.querySelector('[data-nouveau-nom]'), erreur=panneau.querySelector('[data-erreur-nom]');
      dialogue.querySelector('[data-ajouter-boisson]').onclick=()=>{panneau.hidden=false;erreur.textContent='';champ.focus();};
      panneau.querySelector('[data-annuler-nom]').onclick=()=>{panneau.hidden=true;champ.value='';};
      panneau.querySelector('[data-confirmer-nom]').onclick=()=>{
        const nom=champ.value.trim().replace(/\s+/g,' ');
        if(!nom||lignes.some(b=>b.nom.toLowerCase()===nom.toLowerCase())){erreur.textContent='Saisissez un nom qui n’est pas déjà dans la liste.';return;}
        const b={nom,stock:0,nouveau:true};const i=lignes.push(b)-1;dialogue.querySelector('[data-stock-liste]').insertAdjacentHTML('beforeend',rangee(b,i));panneau.hidden=true;champ.value='';dialogue.querySelector(`[data-stock-ligne="${i}"] input`).focus();
      };
    }catch(e){message(e.message,'erreur');}
  }

  async function chargerPhotoModeleKit(url) {
    const r=await fetch(url);
    if(!r.ok)throw Error('Photo modèle indisponible. Choisissez une image dans QR Galerie ou réessayez.');
    const data=await r.arrayBuffer(), o=new Uint8Array(data);
    // Le serveur statique peut servir un JPG avec application/octet-stream.
    // Déterminer le vrai format à partir des octets, jamais du Content-Type HTTP.
    const sig=(debut,valeurs)=>valeurs.every((v,i)=>o[debut+i]===v);
    const mime=sig(0,[255,216,255])?'image/jpeg':sig(0,[137,80,78,71,13,10,26,10])?'image/png':sig(0,[82,73,70,70])&&sig(8,[87,69,66,80])?'image/webp':'';
    if(!mime)throw Error('La photo modèle est illisible. Choisissez une image dans QR Galerie.');
    if(data.byteLength>2*1024*1024)throw Error('La photo modèle dépasse 2 Mo. Choisissez une image dans QR Galerie.');
    return new Promise((ok,no)=>{
      const fr=new FileReader();fr.onload=()=>ok(fr.result);fr.onerror=()=>no(Error('Impossible de lire la photo modèle. Choisissez une image dans QR Galerie.'));
      fr.readAsDataURL(new Blob([data],{type:mime}));
    });
  }

  async function modeleKit(apres) {
    const types=['uniforme','mixte'];
    const titre=t=>t==='mixte'?'Kit mixte':'Kit uniforme';
    const modeles={uniforme:'/kits/uniforme-heineken-33cl.jpg',mixte:'/kits/mixte-heineken-desperados-beaufort-33cl.jpg'};
    const tailleDe=p=>Number((p?.description||'').match(/(\d+) boissons? par kit/i)?.[1]||3);
    const prixDe=p=>Number(p?.price_xof??p?.price)||0;
    const estKit=s=>/^kit(?:s|\(s\))?$/i.test(String(s||'').trim());
    const lire=async()=>{const [c,p]=await Promise.all([API.get('/api/merchant/categories'),API.get('/api/merchant/products?statut=tous')]);const cats=c.categories.filter(x=>estKit(x.name));return {cat:cats.find(x=>x.is_active)||cats[0],produits:p.produits.filter(x=>cats.some(c=>c.id===x.category_id))};};
    const bases=(data,t)=>data.produits.filter(p=>p.name.trim().toLowerCase()===titre(t).toLowerCase()).sort((a,b)=>Number(b.is_available)-Number(a.is_available)||String(a.id).localeCompare(String(b.id)));
    const photos=new Map();
    try{
      const init=await lire();
      const items=Object.fromEntries(types.map(t=>[t,bases(init,t)[0]]));
      const initBase=types.map(t=>items[t]).find(p=>p?.is_available)||items.uniforme||items.mixte;
      const dejaDifferents=items.uniforme&&items.mixte&&(tailleDe(items.uniforme)!==tailleDe(items.mixte)||prixDe(items.uniforme)!==prixDe(items.mixte));
      const {dialogue}=modale({titre:'Configurer les deux formules Kit',corps:`
        <p>Choisissez une formule ou les deux. Le nombre de bouteilles et le prix par kit sont communs aux options activées. Vous pouvez enregistrer une formule même si le stock est à zéro.</p>
        <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px">${types.map(t=>{const x=items[t];return `<fieldset data-formule="${t}" style="min-width:0;margin:0;padding:8px;border:1px solid #b4cabc;border-radius:10px"><legend>${titre(t)}</legend><img src="${echapper(x?.image_url||modeles[t])}" alt="Photo ${titre(t)}" data-kit-photo style="display:block;width:100%;height:clamp(76px,16vw,145px);object-fit:contain;border-radius:8px"><button type="button" class="bouton secondaire petit" data-kit-galerie style="width:100%;margin-top:6px">Choisir dans QR Galerie<span class="sr-only"> — ${titre(t)}</span></button><small data-kit-photo-nom aria-live="polite">${x?.image_url?'':'Photo par défaut · 33 cl'}</small><label style="display:block;margin-top:8px"><input type="checkbox" data-actif ${x?.is_available?'checked':''}> Proposer au client</label></fieldset>`;}).join('')}</div>
        <p><button type="button" class="bouton secondaire" data-stock-kit>Noms et quantités des boissons pour les kits</button></p>
        <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px"><div class="champ"><label>Nombre de bouteilles par kit <input data-taille type="number" min="1" max="24" value="${tailleDe(initBase)}" style="width:100%"></label></div><div class="champ"><label>Prix par kit (F CFA) <input data-prix type="number" min="1" step="1" value="${prixDe(initBase)||''}" style="width:100%"></label></div></div>
        ${dejaDifferents?'<p class="petit-texte">Vos anciens réglages diffèrent. En enregistrant, vous appliquez les valeurs ci-dessus aux deux options cochées.</p>':''}
        <p role="alert"></p>`,actions:[{cle:'annuler',libelle:'Annuler',classe:'secondaire',auClic:({fermer})=>fermer()},{cle:'valider',libelle:'Enregistrer les formules',attendre:true,auClic:async({dialogue:d,fermer})=>{
          const err=d.querySelector('[role=alert]');err.textContent='';
          try{
            const choix=types.filter(t=>d.querySelector(`[data-formule="${t}"] [data-actif]`).checked);
            const brouillons=types.filter(t=>!choix.includes(t)&&photos.has(t)&&!items[t]);
            const regler=[...choix,...brouillons];
            const taille=Number(d.querySelector('[data-taille]').value),prix=Number(d.querySelector('[data-prix]').value);
            if(regler.length&&(!Number.isInteger(taille)||taille<(regler.includes('mixte')?2:1)||taille>24||!Number.isSafeInteger(prix)||prix<1))throw Error(regler.includes('mixte')?'Pour le mixte, indiquez de 2 à 24 bouteilles et un prix entier positif.':'Indiquez de 1 à 24 bouteilles et un prix entier positif.');
            let data=await lire();let cat=data.cat;
            if(regler.length){
              if(cat&&!cat.is_active)throw Error('Réactivez la catégorie Kit(s) dans Catégories.');
              if(!cat){await API.post('/api/merchant/categories',{name:'Kit(s)',serviceMode:'direct'});data=await lire();cat=data.cat;if(!cat?.id)throw Error('Catégorie Kit(s) introuvable.');}
            }
            const garder=new Set();
            for(const t of regler){
              let ex=bases(data,t)[0];
              const corps={name:titre(t),price:prix,description:titre(t)+' · '+taille+' boissons par kit',categoryId:cat.id,serviceMode:'direct',...(photos.has(t)?{galleryEntryId:photos.get(t)}:{})};
              if(ex){await API.patch('/api/merchant/products/'+encodeURIComponent(ex.id),corps);}
              else{
                if(!corps.galleryEntryId)corps.image=await chargerPhotoModeleKit(modeles[t]);
                await API.post('/api/merchant/products',{...corps,isAvailable:false,trackStock:false});data=await lire();ex=bases(data,t)[0];
              }
              if(!ex?.id)throw Error('La formule '+titre(t)+' est introuvable après enregistrement.');
              if(!choix.includes(t))continue;
              await API.post('/api/merchant/kit-stock/formule',{produitId:ex.id,boissonId:null,actif:true});
              garder.add(ex.id);
              if(!ex.is_available)await API.patch('/api/merchant/products/'+encodeURIComponent(ex.id),{isAvailable:true});
            }
            for(const t of types.filter(t=>!regler.includes(t)&&photos.has(t))){const ex=bases(data,t)[0];if(ex)await API.patch('/api/merchant/products/'+encodeURIComponent(ex.id),{galleryEntryId:photos.get(t)});}
            for(const p of data.produits.filter(x=>x.is_available&&!garder.has(x.id)))await API.patch('/api/merchant/products/'+encodeURIComponent(p.id),{isAvailable:false});
            fermer();message('Formules kit enregistrées.','succes');await apres();
          }catch(e){err.textContent=e.message;err.scrollIntoView({block:'nearest'});}
        }}]});
      dialogue.querySelector('[data-stock-kit]').onclick=()=>stockKits76(()=>{},dialogue);
      for(const carte of dialogue.querySelectorAll('[data-formule]')){
        carte.querySelector('[data-kit-galerie]').onclick=()=>{
          const t=carte.dataset.formule;
          GalleryPicker.open(item=>{
            if(!item?.id||!item.imageUrl)return;
            photos.set(t,item.id);
            carte.querySelector('[data-kit-photo]').src=item.imageUrl;
            carte.querySelector('[data-kit-photo-nom]').textContent='Sélection : '+item.name;
          },{parent:dialogue});
        };
      }
    }catch(e){message(e.message,'erreur');}
  }

  async function categories(conteneur,etat=null,initial=null) {
    if(!initial)conteneur.innerHTML = chargement('Chargement de vos catégories…');
    const lire=()=>API.get('/api/merchant/categories');const donnees=initial||await lire();
    conteneur.innerHTML = `
      <div class="entete-page"><div><div class="fil">Catégories</div><h1>Organisation du menu</h1>
        <p class="petit-texte">L’ordre ci-dessous est celui du menu vu par vos clients. ${donnees.categories.length}/${donnees.max} catégories.</p></div>
        <button class="bouton secondaire" id="modeles-kits" type="button">Kit(s)</button> <button class="bouton" id="nouvelle-categorie" type="button">+ Nouvelle catégorie</button></div>
      <div class="carte">
        <div id="liste-categories">${donnees.categories.length ? `
          <div class="liste">${donnees.categories.map((categorie, index) => `
            <div class="ligne" data-categorie="${categorie.id}">
              <div class="photo">${categorie.image_url ? `<img class="photo" src="${echapper(categorie.image_url)}" alt="">` : '<span>sans image</span>'}</div>
              <div>
                <div class="titre">${echapper(categorie.name)} ${categorie.is_active ? '' : '<span class="etiquette inactif">masquée</span>'}</div>
                <div class="sous">${categorie.produits} produit(s)${categorie.description ? ` · ${echapper(categorie.description)}` : ''}</div>
              </div>
              <div class="actions">
                <button class="bouton discret petit" type="button" data-monter="${categorie.id}" ${index === 0 ? 'disabled' : ''} aria-label="Monter">↑</button>
                <button class="bouton discret petit" type="button" data-descendre="${categorie.id}" ${index === donnees.categories.length - 1 ? 'disabled' : ''} aria-label="Descendre">↓</button>
                <button class="bouton secondaire petit" type="button" data-modifier="${categorie.id}">Modifier</button>
                <button class="bouton secondaire petit" type="button" data-basculer="${categorie.id}">${categorie.is_active ? 'Masquer' : 'Réactiver'}</button>
                <button class="bouton danger petit" type="button" data-archiver="${categorie.id}">Archiver</button>
              </div>
            </div>`).join('')}</div>`
    : vide({ titre: 'Aucune catégorie', texte: 'Commencez par créer « Bières », « Grillades » ou ce qui correspond à votre carte.',
      action: '<button class="bouton" type="button" data-exemple>Créer une première catégorie</button>' })}
        </div>
      </div>
      <div class="carte">
        <h2>Exemples de catégories</h2>
        <p class="petit-texte">Ces boutons créent une catégorie réelle, que vous pourrez renommer ou supprimer. Rien n’est imposé.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${['Bières', 'Boissons gazeuses', 'Jus', 'Eau', 'Vins', 'Spiritueux', 'Plats', 'Grillades', 'Accompagnements']
    .map((nom) => `<button class="bouton secondaire petit" type="button" data-suggestion="${nom}">+ ${nom}</button>`).join('')}
        </div>
      </div>`;

    const rafraichir = () => categories(conteneur);
    const action = async (promesse, succes) => {
      try { await promesse; message(succes, 'succes'); await rafraichir(); }
      catch (erreur) { message(erreur.message, 'erreur'); }
    };

    const ouvrirFormulaire = (categorie = null) => {
      const estEdition = Boolean(categorie);
      let image;
      const { dialogue } = modale({
        titre: estEdition ? 'Modifier la catégorie' : 'Nouvelle catégorie',
        corps: `<div class="champ"><label for="nom-categorie">Nom</label>
            <input id="nom-categorie" type="text" maxlength="60" value="${echapper(categorie?.name || '')}" placeholder="Ex. Grillades">
            <span class="aide">Ce nom apparaît en tête de section dans le menu.</span></div>
          <div class="champ"><label for="description-categorie">Description (facultative)</label>
            <input id="description-categorie" type="text" maxlength="300" value="${echapper(categorie?.description || '')}"></div>
          <div class="champ"><label for="mode-categorie">Ce que contient cette catégorie</label>
            <select id="mode-categorie">
              <option value="" ${!categorie || !categorie.service_mode ? 'selected' : ''}>Non défini (chaque produit décide)</option>
              <option value="direct" ${categorie && categorie.service_mode === 'direct' ? 'selected' : ''}>Boissons : servies tout de suite</option>
              <option value="prepared" ${categorie && categorie.service_mode === 'prepared' ? 'selected' : ''}>Plats : à préparer</option>
            </select>
            <span class="aide">S’applique à tous les produits de la catégorie qui n’ont pas leur propre réglage.</span></div>
          <div class="champ"><label>Image (facultative)</label><div id="zone-image-categorie"></div></div>
          <div class="erreur-champ" id="erreur-categorie" hidden></div>`,
        actions: [
          { cle: 'annuler', libelle: 'Annuler', classe: 'secondaire', auClic: ({ fermer }) => fermer() },
          { cle: 'valider', libelle: estEdition ? 'Enregistrer' : 'Créer', auClic: async ({ dialogue: d }) => {
            const nom = d.querySelector('#nom-categorie').value.trim();
            const erreur = d.querySelector('#erreur-categorie');
            if (nom.length < 2) { erreur.textContent = 'Indiquez un nom d’au moins 2 caractères.'; erreur.hidden = false; return; }
            const corps = { name: nom, description: d.querySelector('#description-categorie').value.trim(),
              serviceMode: d.querySelector('#mode-categorie').value };
            if (image.fichier) corps.image = image.fichier;
            if (image.retirer) corps.supprimerImage = true;
            try {
              if (estEdition) await API.patch(`/api/merchant/categories/${categorie.id}`, corps);
              else await API.post('/api/merchant/categories', corps);
              dialogue.close();
              message(estEdition ? 'Catégorie modifiée.' : `Catégorie « ${nom} » créée.`, 'succes');
              await rafraichir();
            } catch (e) { erreur.textContent = e.message; erreur.hidden = false; }
          } },
        ],
      });
      image = selecteurImage({ conteneur: dialogue.querySelector('#zone-image-categorie'),
        urlActuelle: categorie?.image_url || '', libelle: 'Choisir une image' });
      setTimeout(() => dialogue.querySelector('#nom-categorie').focus(), 30);
    };

    conteneur.querySelector('#modeles-kits').onclick=()=>modeleKit(rafraichir);
    conteneur.querySelector('#nouvelle-categorie').addEventListener('click', () => ouvrirFormulaire());
    conteneur.querySelector('[data-exemple]')?.addEventListener('click', () => ouvrirFormulaire());
    conteneur.querySelectorAll('[data-suggestion]').forEach((bouton) => bouton.addEventListener('click', () => {
      action(API.post('/api/merchant/categories', { name: bouton.dataset.suggestion }), `Catégorie « ${bouton.dataset.suggestion} » créée.`);
    }));
    const parId = Object.fromEntries(donnees.categories.map((c) => [c.id, c]));
    conteneur.querySelectorAll('[data-modifier]').forEach((bouton) => bouton.addEventListener('click', () => ouvrirFormulaire(parId[bouton.dataset.modifier])));
    conteneur.querySelectorAll('[data-basculer]').forEach((bouton) => bouton.addEventListener('click', () => {
      const categorie = parId[bouton.dataset.basculer];
      action(API.patch(`/api/merchant/categories/${categorie.id}`, { isActive: !categorie.is_active }),
        categorie.is_active ? `« ${categorie.name} » masquée du menu.` : `« ${categorie.name} » réactivée.`);
    }));
    conteneur.querySelectorAll('[data-archiver]').forEach((bouton) => bouton.addEventListener('click', async () => {
      const categorie = parId[bouton.dataset.archiver];
      const motif = await demanderMotif({
        titre: `Archiver « ${categorie.name} » ?`,
        texte: 'La catégorie disparaîtra du menu. Elle ne peut être archivée que si elle ne contient plus de produit. Aucune donnée n’est effacée.',
        libelleConfirmation: 'Archiver',
      });
      if (motif === null) return;
      action(API.del(`/api/merchant/categories/${categorie.id}`), `Catégorie « ${categorie.name} » archivée.`);
    }));
    const deplacer = async (id, sens) => {
      const ordre = donnees.categories.map((c) => c.id);
      const index = ordre.indexOf(id);
      const cible = index + sens;
      if (cible < 0 || cible >= ordre.length) return;
      [ordre[index], ordre[cible]] = [ordre[cible], ordre[index]];
      action(API.post('/api/merchant/categories/reorder', { ordre }), 'Ordre d’affichage enregistré.');
    };
    conteneur.querySelectorAll('[data-monter]').forEach((b) => b.addEventListener('click', () => deplacer(b.dataset.monter, -1)));
    conteneur.querySelectorAll('[data-descendre]').forEach((b) => b.addEventListener('click', () => deplacer(b.dataset.descendre, 1)));
    window.SuiviVue?.lancer({anchor:conteneur.querySelector('#liste-categories'),root:conteneur,lire,initial:donnees,afficher:next=>categories(conteneur,etat,next)});
  }

  // ---------------------------------------------------------------- produits
  async function produits(conteneur, etat, initial=null) {
    const filtres = etat.filtresProduits || { categorie: '', recherche: '', statut: 'tous' };
    if(!initial)conteneur.innerHTML = chargement('Chargement de votre carte…');
    const lire=()=>Promise.all([
      API.get(`/api/merchant/products?statut=${encodeURIComponent(filtres.statut)}&categorie=${encodeURIComponent(filtres.categorie)}&recherche=${encodeURIComponent(filtres.recherche)}`),
      API.get('/api/merchant/categories'),
    ]);
    const [donnees,listeCategories]=initial||await lire();
    const venueId = etat.etablissement?.id;
    const transfert = Boolean(venueId && etat.compte?.peut?.transfererReserve && window.APPROVISIONNEMENT);
    let reserve=initial?.[2]||[];
    let erreurReserve=initial?.[3]||'';
    if (transfert&&!initial) {
      try { reserve = await API.get(`/api/venues/${encodeURIComponent(venueId)}/reserve`); }
      catch (_) { erreurReserve = 'Réserve temporairement indisponible : aucun transfert ne peut être lancé ici.'; }
    }
    const reserveParProduit = new Map(reserve.filter(p => p.track_stock).map(p => [p.product_id,p]));
    const categoriesActives = listeCategories.categories.filter((c) => c.is_active);
    conteneur.innerHTML = `
      <div class="entete-page"><div><div class="fil">Mes Produits</div><h1>La carte</h1>
        <p class="petit-texte">${donnees.compteurs.total} produit(s) · ${donnees.compteurs.disponibles} disponible(s) · ${donnees.compteurs.sans_photo} sans photo.</p></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="bouton secondaire" type="button" id="creer-kit">Kit(s)</button>
          <button class="bouton secondaire" type="button" id="ajout-serie">Ajout en série</button>
          <button class="bouton" type="button" id="nouveau-produit">+ Nouveau produit</button></div></div>

      <div class="carte">
        <form class="filtres" id="filtres-produits">
          <div class="champ"><label for="f-recherche">Rechercher</label>
            <input id="f-recherche" type="search" placeholder="Nom du produit" value="${echapper(filtres.recherche)}"></div>
          <div class="champ"><label for="f-categorie">Catégorie</label>
            <select id="f-categorie"><option value="">Toutes</option>
              ${listeCategories.categories.map((c) => `<option value="${c.id}" ${filtres.categorie === c.id ? 'selected' : ''}>${echapper(c.name)}</option>`).join('')}
            </select></div>
          <div class="champ"><label for="f-statut">Disponibilité</label>
            <select id="f-statut">
              <option value="tous" ${filtres.statut === 'tous' ? 'selected' : ''}>Tous</option>
              <option value="actifs" ${filtres.statut === 'actifs' ? 'selected' : ''}>Disponibles seulement</option>
              <option value="indisponibles" ${filtres.statut === 'indisponibles' ? 'selected' : ''}>Indisponibles seulement</option>
            </select></div>
        </form>
      </div>

      <div class="carte">
        ${erreurReserve ? `<p role="status">${erreurReserve}</p>` : ''}
        ${donnees.produits.length ? `<div class="liste">${donnees.produits.map((produit) => `
          <div class="ligne" data-produit="${produit.id}">
            <div>${produit.image_url ? `<img class="photo" src="${echapper(produit.image_url)}" alt="">`
    : '<div class="photo-vide">sans photo</div>'}</div>
            <div>
              <div class="titre">${echapper(produit.name)} ${produit.is_available ? '' : '<span class="etiquette inactif">indisponible</span>'}</div>
              <div class="sous">${echapper(produit.category_name || 'Sans catégorie')}${produit.description ? ` · ${echapper(produit.description)}` : ''}</div>
            </div>
            <div>
              <div class="prix" style="text-align:right">${produit.price_xof == null ? 'Prix à renseigner' : fcfa(produit.price_xof)}</div>
              <div class="actions" style="margin-top:8px">
                ${Number(reserveParProduit.get(produit.id)?.reserve_quantity) > 0 ? `<button class="bouton secondaire petit" type="button" data-transferer="${echapper(produit.id)}">Transférer vers la vente</button>` : ''}
                <button class="bouton secondaire petit" type="button" data-modifier-produit="${produit.id}">Modifier</button>
                <button class="bouton secondaire petit" type="button" data-basculer-produit="${produit.id}">${produit.is_available ? 'Masquer' : 'Rendre disponible'}</button>
                <button class="bouton danger petit" type="button" data-archiver-produit="${produit.id}">Archiver</button>
              </div>
            </div>
          </div>`).join('')}</div>`
    : vide({ titre: 'Aucun produit dans cette sélection', texte: 'Créez votre premier produit : un nom, un prix en FCFA, une catégorie.',
      action: '<button class="bouton" type="button" data-premier-produit>Ajouter un produit</button>' })}
      </div>`;

    const rafraichir = () => produits(conteneur, APP.etat);
    conteneur.querySelector('#filtres-produits').addEventListener('change', (evenement) => {
      const formulaire = evenement.currentTarget;
      APP.etat.filtresProduits = {
        recherche: formulaire.querySelector('#f-recherche').value.trim(),
        categorie: formulaire.querySelector('#f-categorie').value,
        statut: formulaire.querySelector('#f-statut').value,
      };
      rafraichir();
    });
    conteneur.querySelector('#f-recherche').addEventListener('keydown', (evenement) => {
      if (evenement.key === 'Enter') { evenement.preventDefault(); conteneur.querySelector('#f-recherche').dispatchEvent(new Event('change', { bubbles: true })); }
    });

    const parId = Object.fromEntries(donnees.produits.map((p) => [p.id, p]));
    const apres = async (promesse, succes) => {
      try { await promesse; message(succes, 'succes'); await rafraichir(); }
      catch (erreur) { message(erreur.message, 'erreur'); }
    };

    /**
   * Aperçu du message client pendant la saisie du stock : même règle que le serveur
   * (stock-niveaux.js), pour que le marchand n'ait pas de surprise après publication.
   */
  function brancherApercuStock(dialogue, produit = null) {
    const zone = dialogue.querySelector('#apercu-stock');
    const q = dialogue.querySelector('#p-quantite');
    const seuilF = dialogue.querySelector('#p-seuil-faible');
    const seuilC = dialogue.querySelector('#p-seuil-critique');
    const visible = dialogue.querySelector('#p-stock-visible');
    const msgs = ['#p-msg-faible', '#p-msg-critique', '#p-msg-epuise'].map((sel) => dialogue.querySelector(sel));
    if (!zone || !q || !seuilF || !seuilC) return;
    const maj = () => {
      const quantite = q.value === '' ? null : Number(q.value);
      if (quantite === null || !Number.isFinite(quantite)) {
        zone.textContent = 'Indiquez une quantité pour voir ce que lira le client.';
        zone.classList.add('vide'); return;
      }
      zone.classList.remove('vide');
      if (visible && !visible.checked) {
        zone.textContent = 'Quantité masquée : le client ne verra aucun chiffre (le stock reste décompté).';
        return;
      }
      const faible = Number(seuilF.value || 0);
      const critique = Number(seuilC.value || 0);
      let texte;
      if (quantite <= 0) texte = msgs[2].value.trim() || 'Produit momentanément indisponible';
      else if (critique > 0 && quantite <= critique) texte = msgs[1].value.trim() || 'Dernières unités disponibles';
      else if (faible > 0 && quantite <= faible) texte = msgs[0].value.trim() || (quantite === 1 ? 'Plus qu’1 disponible' : `Plus que ${quantite} disponibles`);
      else texte = quantite === 1 ? 'Dernier disponible' : `${quantite} disponibles`;
      zone.textContent = `Le client lira : « ${texte} »`;
    };
    const suivi = dialogue.querySelector('#p-suivi');
    // La case « suivre le stock » doit être COCHÉE pour que le client voie un chiffre : on
    // l'active par défaut dès qu'une quantité est saisie, sinon le formulaire mentirait.
    const refletSuivi = () => {
      const zoneStock = dialogue.querySelector('#zone-stock');
      if (zoneStock) zoneStock.classList.toggle('suivi-coupe', !suivi.checked);
      // En édition, une fiche non suivie ne peut pas corriger la quantité en douce.
      // Si le suivi est coupé, on restaure le stock mémorisé et on désactive le champ.
      if (produit && q) {
        q.disabled = !suivi.checked;
        if (!suivi.checked) q.value = String(Number(produit.stock_quantity || 0));
      }
      if (!suivi.checked) {
        zone.textContent = 'Suivi du stock désactivé : aucune quantité ne sera décomptée ni affichée.';
        zone.classList.add('vide');
      } else {
        maj();
      }
    };
    [q, seuilF, seuilC, visible, ...msgs].forEach((el) => { if (el) el.addEventListener('input', maj); });
    if (suivi) suivi.addEventListener('change', refletSuivi);
    refletSuivi();
  }

  const formulaireProduit = async (produit = null) => {
      const estEdition = Boolean(produit);
      const produitKit=listeCategories.categories.some(c=>String(c.id)===String(produit?.category_id)&&/^kit(?:s|\(s\))?$/i.test(c.name.trim()));
      const tailleActuelle=Number((produit?.description||'').match(/(?:^|[·—])\s*([1-9]|1[0-9]|2[0-4]) boissons? par kit\b/i)?.[1]||3);
      let image;
      const { dialogue } = modale({
        titre: estEdition ? 'Modifier le produit' : 'Nouveau produit',
        corps: `<div class="champ"><label for="p-nom">Nom du produit</label>
            <input id="p-nom" list="p-noms-valides" autocomplete="off" type="text" maxlength="100" value="${echapper(produit?.name || '')}" placeholder="Ex. Poulet braisé"><datalist id="p-noms-valides"></datalist><small>Les noms validés dans votre pays sont proposés pendant la saisie.</small></div>
          <div class="grille-deux">
            <div class="champ"><label for="p-prix">Prix (FCFA)</label>
              <input id="p-prix" type="number" inputmode="numeric" min="0" step="1" value="${produit?.price_xof ?? ''}" placeholder="2500">
              <span class="aide">Nombre entier, sans virgule.</span></div>
            <div class="champ"><label for="p-categorie">Catégorie</label>
              <select id="p-categorie"><option value="">Sans catégorie</option>
                ${categoriesActives.map((c) => `<option value="${c.id}" ${produit?.category_id === c.id ? 'selected' : ''}>${echapper(c.name)}</option>`).join('')}
              </select></div>
          </div>
          ${produitKit?`<div class="champ"><label for="p-kit-taille">Boissons par kit</label><input id="p-kit-taille" type="number" min="1" max="24" step="1" value="${tailleActuelle}"></div>`:''}
          <div class="champ"><label for="p-description">Description (facultative)</label>
            <textarea id="p-description" maxlength="600" placeholder="Accompagnement, portion, précisions…">${echapper(produit?.description || '')}</textarea></div>
          <div class="champ"><label>Photo (facultative)</label><div id="zone-image-produit"></div><button type="button" class="bouton secondaire" data-pick-gallery>Depuis QR Gallerie</button><span data-picked-gallery></span></div><fieldset data-cadrage-local><legend>Cadrage de votre photo sur le menu QR</legend><label class="champ">Affichage<select id="p-fit">${[['auto','Automatique'],['cover','Remplir sans déformer'],['contain','Photo entière']].map(([v,l])=>`<option value="${v}" ${(produit?.image_fit || 'contain')===v?'selected':''}>${l}</option>`).join('')}</select></label><label class="champ">Position horizontale<input type="range" id="p-focus-x" min="0" max="100" value="${Number(produit?.image_focus_x??50)}"></label><label class="champ">Position verticale<input type="range" id="p-focus-y" min="0" max="100" value="${Number(produit?.image_focus_y??45)}"></label></fieldset><section class="apercu-client-produit" aria-label="Aperçu dans le menu client"><strong>Aperçu dans le menu client</strong><p class="petit-texte">Vérifiez le cadrage avant d’enregistrer. Choisissez « Photo entière » pour éviter le zoom.</p><div class="product-photo-frame" data-apercu-client></div></section>
          <div class="grille-deux">
            <div class="champ"><label for="p-mode">Comment ce produit est-il servi ?</label>
              <select id="p-mode">
                <option value="" ${!produit || produit.service_mode === '' ? 'selected' : ''}>Suivre la catégorie</option>
                <option value="direct" ${produit && produit.service_mode === 'direct' ? 'selected' : ''}>Service direct (boisson) : « OK, servi »</option>
                <option value="prepared" ${produit && produit.service_mode === 'prepared' ? 'selected' : ''}>À préparer (plat, grillade)</option>
              </select>
              <span class="aide">Le parcours de la commande dépend de ce réglage.</span></div>
            <div class="champ"><label style="display:flex;gap:8px;align-items:center">
              <input type="checkbox" id="p-suivi" ${produit && produit.track_stock ? 'checked' : ''}>
              Suivre le stock</label>
            </div>
          </div>

          <!-- ============ STOCK : quantités, seuils et messages (lot 2) ============ -->
          <fieldset id="zone-stock" class="bloc-stock">
            <legend>Stock et quantité</legend>

            <div class="grille-deux">
              <div class="champ">
                <label for="p-quantite">${estEdition ? 'Quantité disponible actuelle' : 'Quantité initiale'}</label>
                <input id="p-quantite" type="number" min="0" step="1" inputmode="numeric"
                  value="${estEdition ? Number(produit.stock_quantity || 0) : ''}" placeholder="Ex. 20">
                <span class="aide" id="aide-quantite">${estEdition
                  ? 'Corrigez le chiffre SEULEMENT en cas d’inventaire. Un réapprovisionnement normal passe par la rubrique Stocks, qui garde une trace.'
                  : 'Ce que vous avez en réserve aujourd’hui.'}</span>
              </div>
              <div class="champ">
                <label style="display:flex;gap:8px;align-items:center">
                  <input type="checkbox" id="p-stock-visible" ${!produit || produit.stock_visible !== false ? 'checked' : ''}>
                  Afficher la quantité aux clients</label>
                <span class="aide">Décoché, le client ne voit aucun chiffre… mais le stock est quand même décompté.</span>
              </div>
            </div>

            <div class="grille-deux">
              <div class="champ">
                <label for="p-seuil-faible">Seuil « stock faible »</label>
                <input id="p-seuil-faible" type="number" min="0" step="1" inputmode="numeric"
                  value="${produit ? Number(produit.stock_low_threshold ?? 5) : 5}">
                <span class="aide">À ce seuil ou en dessous, le client lit « Plus que N disponibles ». 0 = pas d’alerte.</span>
              </div>
              <div class="champ">
                <label for="p-seuil-critique">Seuil « dernières unités »</label>
                <input id="p-seuil-critique" type="number" min="0" step="1" inputmode="numeric"
                  value="${produit ? Number(produit.stock_warning_threshold ?? 2) : 2}">
                <span class="aide">À ce seuil ou en dessous, le client lit « Dernières unités disponibles ».</span>
              </div>
            </div>

            <div class="champ">
              <label for="p-msg-faible">Message « stock faible » (facultatif)</label>
              <input id="p-msg-faible" type="text" maxlength="160"
                value="${echapper(produit?.stock_low_message || '')}" placeholder="Laisser vide pour « Plus que 3 disponibles »">
            </div>
            <div class="champ">
              <label for="p-msg-critique">Message « dernières unités » (facultatif)</label>
              <input id="p-msg-critique" type="text" maxlength="160"
                value="${echapper(produit?.stock_warning_message || '')}" placeholder="Laisser vide pour « Dernières unités disponibles »">
            </div>
            <div class="champ">
              <label for="p-msg-epuise">Message quand le produit est épuisé (facultatif)</label>
              <input id="p-msg-epuise" type="text" maxlength="160"
                value="${echapper(produit?.stock_out_message || '')}" placeholder="Laisser vide pour « Produit momentanément indisponible »">
            </div>

            <p class="apercu-stock" id="apercu-stock" aria-live="polite"></p>
          </fieldset>
          <div class="champ"><label style="display:flex;gap:8px;align-items:center">
            <input type="checkbox" id="p-disponible" ${produit ? (produit.is_available ? 'checked' : '') : 'checked'}>
            Visible sur le menu public</label>
            <span class="aide">Masquez les articles que vous ne vendez pas. Sans prix, un article visible reste consultable, mais ne peut pas être commandé.</span></div>
          <div class="erreur-champ" id="erreur-produit" hidden></div>`,
        actions: [
          { cle: 'annuler', libelle: 'Annuler', classe: 'secondaire', auClic: ({ fermer }) => fermer() },
          { attendre: true, cle: 'valider', libelle: estEdition ? 'Enregistrer' : 'Créer le produit', auClic: async ({ dialogue: d }) => {
            const erreur = d.querySelector('#erreur-produit');
            const nom = d.querySelector('#p-nom').value.trim();
            const prixBrut = d.querySelector('#p-prix').value;
            if (nom.length < 2) { erreur.textContent = 'Indiquez un nom d’au moins 2 caractères.'; erreur.hidden = false; return; }
            const sansPrix = prixBrut === '' && estEdition && produit.price_xof == null;
            if (!sansPrix && !/^\d+$/.test(String(prixBrut))) { erreur.textContent = 'Le prix doit être un nombre entier de francs CFA.'; erreur.hidden = false; return; }
            const suivi = d.querySelector('#p-suivi').checked;
            const seuilFaible = Number(d.querySelector('#p-seuil-faible').value || 0);
            const seuilCritique = Number(d.querySelector('#p-seuil-critique').value || 0);
            if (!Number.isInteger(seuilFaible) || seuilFaible < 0 || !Number.isInteger(seuilCritique) || seuilCritique < 0) {
              erreur.textContent = 'Les seuils doivent être des nombres entiers positifs (0 pour désactiver).';
              erreur.hidden = false; return;
            }
            if (seuilCritique > seuilFaible) {
              erreur.textContent = 'Le seuil « dernières unités » ne peut pas dépasser le seuil « stock faible ».';
              erreur.hidden = false; return;
            }
            const corps = { name: nom, ...(sansPrix ? {} : {price: Number(prixBrut)}), description: d.querySelector('#p-description').value.trim(),
              categoryId: d.querySelector('#p-categorie').value || null, isAvailable: d.querySelector('#p-disponible').checked,
              serviceMode: d.querySelector('#p-mode').value, trackStock: suivi,
              stockVisible: d.querySelector('#p-stock-visible').checked,
              seuilFaible, seuilCritique,
              messageFaible: d.querySelector('#p-msg-faible').value.trim() || null,
              messageCritique: d.querySelector('#p-msg-critique').value.trim() || null,
              messageEpuise: d.querySelector('#p-msg-epuise').value.trim() || null };
            const tailleChamp=d.querySelector('#p-kit-taille');
            if(tailleChamp){const taille=Number(tailleChamp.value),mix=/kit\s+mixte/i.test(nom+' '+corps.description);if(!Number.isInteger(taille)||taille<(mix?2:1)||taille>24){erreur.textContent='Nombre de boissons par kit invalide.';erreur.hidden=false;return;}const base=corps.description.replace(/(?:^|[·—])\s*\d+ boissons? par kit\b/gi,'').trim().replace(/^(Kit uniforme — )\d+(?=\s*×)/i,(_,prefix)=>prefix+taille);corps.description=base.slice(0,569).trim()+' · '+taille+' boissons par kit';}
            const quantiteChamp = d.querySelector('#p-quantite');
            const quantite = quantiteChamp.value === '' ? null : Number(quantiteChamp.value);
            if (quantite !== null && (!Number.isInteger(quantite) || quantite < 0)) {
              erreur.textContent = 'Indiquez une quantité entière (0 si le produit n’est pas encore en stock).';
              erreur.hidden = false; return;
            }
            if (!estEdition) corps.stockQuantity = quantite || 0; // conserve le stock initial même si le suivi est activé plus tard
            // En modification, la quantité ne change QUE si le marchand l'a réellement corrigée :
            // sinon on ne touche pas au stock et aucun mouvement n'est écrit.
            if (estEdition && quantite !== null && quantite !== Number(produit.stock_quantity || 0)) {
              corps.correctionQuantite = quantite;
            }
            if (image.chargement) { erreur.textContent = 'Attendez la préparation de la photo.'; erreur.hidden = false; return; }
            corps.imageFraming={fit:d.querySelector('#p-fit').value,x:Number(d.querySelector('#p-focus-x').value),y:Number(d.querySelector('#p-focus-y').value)};
            if(d.dataset.galleryId&&!image.fichier&&!image.retirer)corps.galleryEntryId=d.dataset.galleryId;
            if (image.fichier) corps.image = image.fichier;
            if (image.retirer) corps.supprimerImage = true;
            try {
              if (estEdition) await API.patch(`/api/merchant/products/${produit.id}`, corps);
              else await API.post('/api/merchant/products', corps);
              dialogue.close();
              message(estEdition ? 'Produit modifié.' : `Produit « ${nom} » créé.`, 'succes');
              await rafraichir();
            } catch (e) { erreur.textContent = e.message; erreur.hidden = false; }
          } },
        ],
      });
      brancherApercuStock(dialogue, produit);
      const cadre = dialogue.querySelector('[data-apercu-client]');
      const nameInput=dialogue.querySelector('#p-nom'),suggestions=dialogue.querySelector('#p-noms-valides');let nameTimer, nameVersion=0;
      nameInput.addEventListener('input',()=>{const q=nameInput.value.trim(),ver=++nameVersion;clearTimeout(nameTimer);suggestions.replaceChildren();if(q.length<2)return;
        nameTimer=setTimeout(async()=>{try{const rows=await API.get('/api/qr-gallery/approved-names?q='+encodeURIComponent(q),{silencieux:true});if(ver===nameVersion&&suggestions.isConnected)suggestions.replaceChildren(...rows.map(r=>new Option(r.name,r.name)));}catch{}},250);});
      const selection = dialogue.querySelector('[data-picked-gallery]');
      let urlGalerie = '';
      const cadrage = () => ({ fit: dialogue.querySelector('#p-fit').value,
        x: Number(dialogue.querySelector('#p-focus-x').value), y: Number(dialogue.querySelector('#p-focus-y').value) });
      const afficherApercu = () => {
        dialogue.querySelector('[data-cadrage-local]').hidden = Boolean(urlGalerie);
        cadre.closest('section').hidden = Boolean(urlGalerie);
        const url = image.retirer ? '' : (image.fichier || urlGalerie || produit?.image_url || '');
        if (!url) { cadre.textContent = 'Aucune photo sélectionnée'; return; }
        let img = cadre.querySelector('img');
        if (!img) {
          img = document.createElement('img'); img.alt = 'Aperçu de la photo dans le menu client';
          img.addEventListener('error', () => { cadre.textContent = 'Aperçu indisponible pour cette photo.'; });
          cadre.replaceChildren(img);
        }
        ProductPhoto.apply(img, cadrage());
        if (img.getAttribute('src') !== url) img.src = url;
      };
      const viderGalerie = () => { delete dialogue.dataset.galleryId; urlGalerie = ''; selection.textContent = ''; };
      image = selecteurImage({ conteneur: dialogue.querySelector('#zone-image-produit'),
        urlActuelle: produit?.image_url || '', libelle: 'Choisir une photo', auChangement: () => { viderGalerie(); afficherApercu(); } });
      dialogue.querySelector('[data-pick-gallery]').onclick = () => GalleryPicker.open(item => {
        image.fichier = null; image.retirer = false;
        urlGalerie = item.imageUrl; dialogue.dataset.galleryId = item.id;
        selection.replaceChildren(document.createTextNode('Image sélectionnée : ' + item.name + ' — cadrage de QR Gallerie conservé. '));
        const retirer = document.createElement('button'); retirer.type = 'button'; retirer.className = 'bouton secondaire petit'; retirer.textContent = 'Retirer la sélection';
        retirer.onclick = () => { viderGalerie(); afficherApercu(); }; selection.append(retirer);
        afficherApercu();
      }, { parent: dialogue, name: dialogue.querySelector('#p-nom').value });
      for (const id of ['#p-fit','#p-focus-x','#p-focus-y']) dialogue.querySelector(id).addEventListener('input', afficherApercu);
      afficherApercu();
      setTimeout(() => dialogue.querySelector('#p-nom').focus(), 30);
    };

    conteneur.querySelector('#creer-kit').onclick=()=>modeleKit(rafraichir);
    conteneur.querySelector('#nouveau-produit').addEventListener('click', () => formulaireProduit());
    if (transfert) APPROVISIONNEMENT.brancherTransferts(conteneur, venueId, etat, reserve, true, () => produits(conteneur, etat));
    conteneur.querySelector('[data-premier-produit]')?.addEventListener('click', () => formulaireProduit());
    conteneur.querySelectorAll('[data-modifier-produit]').forEach((bouton) => bouton.addEventListener('click', () => formulaireProduit(parId[bouton.dataset.modifierProduit])));
    conteneur.querySelectorAll('[data-basculer-produit]').forEach((bouton) => bouton.addEventListener('click', () => {
      const produit = parId[bouton.dataset.basculerProduit];
      apres(API.patch(`/api/merchant/products/${produit.id}`, { isAvailable: !produit.is_available }),
        produit.is_available ? `« ${produit.name} » n’est plus proposé au menu.` : `« ${produit.name} » est de nouveau disponible.`);
    }));
    conteneur.querySelectorAll('[data-archiver-produit]').forEach((bouton) => bouton.addEventListener('click', async () => {
      const produit = parId[bouton.dataset.archiverProduit];
      const motif = await demanderMotif({ titre: `Archiver « ${produit.name} » ?`,
        texte: 'Le produit disparaîtra de votre carte. Les commandes déjà passées restent intactes.',
        libelleConfirmation: 'Archiver' });
      if (motif === null) return;
      apres(API.del(`/api/merchant/products/${produit.id}`), `« ${produit.name} » archivé.`);
    }));

    conteneur.querySelector('#ajout-serie').addEventListener('click', () => {
      let ligne = 0;
      const ligneHtml = () => `
        <div class="grille-serie" data-ligne="${++ligne}">
          <label class="champ">Nom du produit<input type="text" data-nom maxlength="100"></label>
          <label class="champ">Prix (F CFA)<input type="number" data-prix min="0" step="1" inputmode="numeric"></label>
          <label class="champ">Quantité disponible<input type="number" data-quantite min="0" max="1000000" step="1" inputmode="numeric" placeholder="Ex. 20"></label>
          <label class="champ">Catégorie<select data-categorie><option value="">Sans catégorie</option>
            ${categoriesActives.map((c) => `<option value="${c.id}">${echapper(c.name)}</option>`).join('')}</select></label>
          <button type="button" class="bouton secondaire" data-series-gallery>QR Gallerie</button><button class="bouton danger petit" type="button" data-retirer-ligne aria-label="Retirer cette ligne">✕</button>
          <details data-details-serie style="grid-column:1/-1;border-top:1px solid var(--bord,#d6e2df);padding-top:8px">
            <summary style="cursor:pointer;font-weight:700">Détails du produit et du stock</summary>
            <div style="display:grid;gap:10px;margin-top:10px">
              <label class="champ">Description (facultative)<textarea data-description maxlength="600" placeholder="Accompagnement, portion, précisions…"></textarea></label>
              <div class="grille-deux">
                <label class="champ">Mode de service<select data-mode><option value="">Suivre la catégorie</option><option value="direct">Service direct (boisson)</option><option value="prepared">À préparer (plat, grillade)</option></select></label>
                <label class="champ">Suivre le stock<select data-suivi><option value="auto">Oui si une quantité est renseignée</option><option value="oui">Toujours suivre le stock</option><option value="non">Ne pas suivre le stock</option></select></label>
              </div>
              <div class="grille-deux">
                <label><input type="checkbox" data-visible-menu checked style="width:auto;min-height:0"> Visible sur le menu public</label>
                <label><input type="checkbox" data-stock-visible checked style="width:auto;min-height:0"> Afficher la quantité aux clients</label>
              </div>
              <div class="grille-deux">
                <label class="champ">Seuil « stock faible »<input type="number" data-seuil-faible min="0" step="1" inputmode="numeric" value="5"><small>0 = pas d’alerte de stock faible.</small></label>
                <label class="champ">Seuil « dernières unités »<input type="number" data-seuil-critique min="0" step="1" inputmode="numeric" value="2"><small>Ne doit pas dépasser le seuil de stock faible.</small></label>
              </div>
              <label class="champ">Message « stock faible » (facultatif)<input type="text" data-msg-faible maxlength="160" placeholder="Laisser vide pour utiliser le message par défaut"></label>
              <label class="champ">Message « dernières unités » (facultatif)<input type="text" data-msg-critique maxlength="160" placeholder="Dernières unités disponibles"></label>
              <label class="champ">Message quand le produit est épuisé (facultatif)<input type="text" data-msg-epuise maxlength="160" placeholder="Produit momentanément indisponible"></label>
            </div>
          </details>
        </div>`;
      const { dialogue } = modale({
        titre: 'Ajouter plusieurs produits d’un coup',
        taille: 'min(940px, calc(100vw - 24px))',
        corps: `<p class="petit-texte">Saisissez jusqu’à 50 produits. Chaque ligne est enregistrée séparément : un refus n’empêche pas les autres. Par défaut, saisir une quantité active le suivi du stock. Ouvrez les détails pour changer ce comportement et régler les alertes de chaque produit.</p>
          <div id="lignes-serie">${ligneHtml()}${ligneHtml()}</div>
          <button class="bouton secondaire petit" type="button" id="ajouter-ligne">+ Ajouter une ligne</button>
          <div id="bilan-serie" style="margin-top:12px"></div>`,
        actions: [
          { cle: 'fermer', libelle: 'Fermer', classe: 'secondaire', auClic: ({ fermer }) => { dialogue.close(); rafraichir(); } },
          { cle: 'enregistrer', attendre: true, libelle: 'Enregistrer les produits', auClic: async ({ dialogue: d }) => {
            const lignes = [...d.querySelectorAll('[data-ligne]')].map((rangee,index) => {
              const champQuantite=rangee.querySelector('[data-quantite]');
              const quantite=champQuantite.validity.badInput?'invalide':champQuantite.value;
              const champ=cle=>rangee.querySelector(`[data-${cle}]`);
              const suivi=champ('suivi').value;
              const seuil=cle=>champ(cle).validity.badInput?'invalide':(champ(cle).value||'0');
              return {rangee,numero:index+1,produit:{
                name:rangee.querySelector('[data-nom]').value.trim(),price:rangee.querySelector('[data-prix]').value,
                categoryId:rangee.querySelector('[data-categorie]').value||null,galleryEntryId:rangee.dataset.galleryId||undefined,
                ...(quantite===''?{}:{stockQuantity:quantite}),
                trackStock:suivi==='oui'||(suivi==='auto'&&quantite!==''),
                description:champ('description').value.trim(),serviceMode:champ('mode').value,
                isAvailable:champ('visible-menu').checked,stockVisible:champ('stock-visible').checked,
                seuilFaible:seuil('seuil-faible'),seuilCritique:seuil('seuil-critique'),
                messageFaible:champ('msg-faible').value.trim()||null,messageCritique:champ('msg-critique').value.trim()||null,
                messageEpuise:champ('msg-epuise').value.trim()||null,
              }};
            }).filter(({produit})=>produit.name&&produit.price!=='');
            const corps=lignes.map(({produit})=>produit);
            if (!corps.length) { d.querySelector('#bilan-serie').innerHTML = '<div class="message erreur">Aucune ligne complète à enregistrer.</div>'; return; }
            try {
              const bilan = await API.post('/api/merchant/products', { produits: corps });
              d.querySelector('#bilan-serie').innerHTML = `<div class="message succes">${bilan.crees.length} produit(s) créé(s).</div>`
                + (bilan.refuses.length ? `<div class="message erreur">${bilan.refuses.map((r) => `Ligne ${lignes[r.ligne-1]?.numero ?? r.ligne} (${echapper(r.nom)}) : ${echapper(r.message)}`).join('<br>')}</div>` : '');
              const refusees=new Set(bilan.refuses.map(r=>r.ligne));
              lignes.forEach(({rangee},index)=>{
                if(refusees.has(index+1))return;
                rangee.querySelectorAll('input, textarea, select').forEach(champ=>{
                  if(champ.type==='checkbox')champ.checked=champ.defaultChecked;
                  else if(champ.tagName==='SELECT')champ.selectedIndex=0;
                  else champ.value=champ.defaultValue||'';
                });
                rangee.querySelector('[data-details-serie]').open=false;
                delete rangee.dataset.galleryId;
                rangee.querySelector('[data-series-gallery]').textContent='QR Gallerie';
              });
            } catch (erreur) {
              d.querySelector('#bilan-serie').innerHTML = `<div class="message erreur">${echapper(erreur.message)}</div>`;
            }
          } },
        ],
      });
      dialogue.addEventListener('click',ev=>{const button=ev.target.closest('[data-series-gallery]');if(!button)return;const row=button.closest('[data-ligne]');GalleryPicker.open(item=>{row.dataset.galleryId=item.id;button.textContent=item.name;const nom=row.querySelector('[data-nom]');if(!nom.value.trim())nom.value=item.name;},{parent:dialogue,name:row.querySelector('[data-nom]').value});});
      dialogue.querySelector('#ajouter-ligne').addEventListener('click', () => {
        if(dialogue.querySelectorAll('[data-ligne]').length>=50)return;
        dialogue.querySelector('#lignes-serie').insertAdjacentHTML('beforeend', ligneHtml());
      });
      dialogue.addEventListener('click', () => {});
      dialogue.addEventListener('click', (evenement) => {
        const bouton = evenement.target.closest('[data-retirer-ligne]');
        if (bouton) {
          const rangees = dialogue.querySelectorAll('[data-ligne]');
          if (rangees.length > 1) bouton.closest('[data-ligne]').remove();
        }
      });
    });
    window.SuiviVue?.lancer({anchor:conteneur.querySelector('#filtres-produits'),root:conteneur,lire:async()=>{
      const data=await lire();if(!transfert)return [...data,[],''];try{return [...data,await API.get(`/api/venues/${encodeURIComponent(venueId)}/reserve`),''];}catch{return [...data,[],'Réserve temporairement indisponible : aucun transfert ne peut être lancé ici.'];}
    },initial:[donnees,listeCategories,reserve,erreurReserve],afficher:next=>produits(conteneur,etat,next)});
  }

  // ---------------------------------------------------------------- apparence (charte imposée)
  async function theme(conteneur, etat) {
    conteneur.innerHTML = chargement('Chargement de votre apparence…');
    const charte = window.CHARTE ? window.CHARTE.courante() : { accentColor: '#f59e0b', backgroundColor: '#0f172a', priceColor: '#dc2626' };
    const style = `
      <div class="entete-page"><div><div class="fil">Klean Services</div><h1>Paramètres</h1>
        <p class="petit-texte">Les couleurs de la plateforme sont définies par l’administration et s’appliquent à tous les espaces.</p></div></div>
      ${etat.compte?.peut?.parametres || etat.compte?.peut?.commandes ? '<section class="carte"><h2>Service des Commandes</h2><a class="bouton secondaire" href="#/service-reglages">Ouvrir les réglages de service</a></section>' : ''}
      ${etat.compte?.peut?.commandes ? '<section class="carte"><h2>Notifications des Nouvelles Commandes</h2><label class="interrupteur"><input type="checkbox" data-son-commandes> <span>Alerte sonore</span></label> <button type="button" class="bouton secondaire" data-tester-son-commandes>Tester le son</button><p role="status" data-etat-son-commandes></p><div data-order-push-panel></div></section>' : ''}
      <section class="carte" data-qr-logo-settings hidden><h2>Logo de la boutique sur mes QR Codes</h2><label><input type="checkbox" data-qr-logo-toggle> Intégrer mon logo aux QR publics et de table</label> <button type="button" data-save-qr-logo>Enregistrer</button><p role="status" data-qr-logo-status></p><p><a href="#/etablissement">Ajouter ou changer le logo</a> · <a href="#/qr-public">Prévisualiser les QR</a></p></section>
      <div class="carte">
        <h2>Couleurs de la plateforme</h2>
        <p>Vous ne pouvez pas les modifier : la charte est identique pour l’administration, les gestionnaires, les marchands, les gérants et les serveurs. Un changement décidé par le PDG s’applique ici automatiquement.</p>
        <div style="display:flex;gap:14px;flex-wrap:wrap;margin:14px 0">
          <div style="text-align:center">
            <div style="width:64px;height:64px;border-radius:14px;background:${charte.accentColor};border:1px solid var(--bord)"></div>
            <small>Accent<br><span class="mono">${echapper(charte.accentColor)}</span></small>
          </div>
          <div style="text-align:center">
            <div style="width:64px;height:64px;border-radius:14px;background:${charte.backgroundColor};border:1px solid var(--bord)"></div>
            <small>Fond<br><span class="mono">${echapper(charte.backgroundColor)}</span></small>
          </div>
          <div style="text-align:center">
            <div style="width:64px;height:64px;border-radius:14px;background:${charte.priceColor};border:1px solid var(--bord)"></div>
            <small>Prix<br><span class="mono">${echapper(charte.priceColor)}</span></small>
          </div>
        </div>
        <p class="petit-texte">Version de la charte : ${Number(charte.charteVersion || 1)}.</p>
      </div>
      <div class="carte">
        <h2>Ce que vous personnalisez vous-même</h2>
        <ul style="margin:0 0 0 18px">
          <li>Le nom, la description et l’adresse de votre établissement.</li>
          <li>Votre logo et vos photos de produits.</li>
          <li>Vos catégories, vos prix et la disponibilité de vos plats.</li>
        </ul>
        <p class="petit-texte" style="margin-top:10px">La couleur des boutons, des menus, des tableaux et des pages de connexion reste celle du PDG.</p>
      </div>
      <div class="carte">
        <h2>Aperçu de votre menu public</h2>
        <div style="max-width:360px;border:1px solid var(--bord);border-radius:14px;overflow:hidden">
          <div style="padding:16px;background:var(--accent);color:var(--sur-accent)">
            <div style="font-weight:700">${echapper(etat.etablissement?.name || 'Votre établissement')}</div>
            <div style="font-size:.85rem;opacity:.85">TABLE 04 · Menu</div>
          </div>
          <div style="padding:14px;background:var(--carte)">
            <div style="font-size:.78rem;letter-spacing:.06em;text-transform:uppercase;color:var(--texte-doux)">Grillades</div>
            <div style="display:flex;justify-content:space-between;margin-top:8px">
              <span>Poulet braisé</span><strong style="color:var(--prix)">2 500 FCFA</strong></div>
            <div style="display:flex;justify-content:space-between;margin-top:6px;color:var(--texte-doux)">
              <span>Poisson grillé</span><strong style="color:var(--prix)">3 000 FCFA</strong></div>
            <button class="bouton petit" type="button" style="margin-top:14px;pointer-events:none">Commander</button>
          </div>
        </div>
      </div>`;
    conteneur.innerHTML = style;
    if(document.getElementById('coquille')?.dataset.espace==='marchand'&&etat.etablissement?.isOwner&&etat.compte?.roles?.includes('merchant'))void window.JekoSetup?.mount(conteneur,etat.etablissement?.id);
    const qrSettings=conteneur.querySelector('[data-qr-logo-settings]');
    if (document.getElementById('coquille')?.dataset.espace === 'marchand' && etat.etablissement?.id) await (async()=>{
      try {
        const details=await API.get('/api/merchant/venue',{silencieux:true});
        const toggle=qrSettings.querySelector('[data-qr-logo-toggle]'), status=qrSettings.querySelector('[data-qr-logo-status]');
        const button=qrSettings.querySelector('[data-save-qr-logo]');toggle.checked=Boolean(details.qr_logo_enabled);qrSettings.hidden=false;
        button.onclick=async()=>{button.disabled=true;try{const value=await API.patch('/api/merchant/venue',{qrLogoEnabled:toggle.checked});toggle.checked=Boolean(value.qr_logo_enabled);status.textContent='Réglage enregistré.';}catch(error){status.textContent=error.message;}finally{button.disabled=false;}};
      } catch (_) { /* Réglage non accessible à ce compte. */ }
    })();
    if(document.getElementById('coquille')?.dataset.espace==='marchand'){
      const rights=await API.get('/api/merchant/cash-visibility',{silencieux:true}).catch(()=>null);
      if(rights){const section=document.createElement('section');section.className='carte';section.innerHTML=`<h2>Visibilité des encaissements</h2><p>Ces réglages ne masquent pas les chiffres au propriétaire.</p><form class="formulaire" data-cash-permissions><label><input type="checkbox" name="daily" ${rights.daily?'checked':''}> Autoriser le total du jour au personnel désigné</label><label><input type="checkbox" name="total" ${rights.total?'checked':''}> Autoriser le total cumulé au personnel désigné</label><fieldset><legend>Autorisations individuelles</legend>${rights.members.map(m=>`<div data-cash-member="${m.id}"><strong>${echapper(m.display_name)}</strong> <label><input type="checkbox" data-daily ${m.daily?'checked':''}> Jour</label> <label><input type="checkbox" data-total ${m.total?'checked':''}> Cumul</label></div>`).join('')}</fieldset><button class="bouton">Enregistrer</button><p role="status"></p></form>`;conteneur.append(section);
      const form=section.querySelector('form');form.onsubmit=async e=>{e.preventDefault();const button=form.querySelector('button'),out=form.querySelector('[role=status]');button.disabled=true;try{await API.post('/api/merchant/cash-visibility',{daily:form.elements.daily.checked,total:form.elements.total.checked,grants:[...form.querySelectorAll('[data-cash-member]')].map(m=>({id:m.dataset.cashMember,daily:m.querySelector('[data-daily]').checked,total:m.querySelector('[data-total]').checked}))});out.textContent='Autorisations enregistrées.';}catch(error){out.textContent=error.message;}finally{button.disabled=false;}};
      }
    }
    if(document.getElementById('coquille')?.dataset.espace==='marchand'){
      const path='/api/merchant/menu-popularity',data=await API.get(path,{silencieux:true}).catch(()=>null);
      if(data){const card=document.createElement('section');card.className='carte';card.innerHTML=`<h2>Popularité du menu</h2><form><label class="champ">Mode<select name="mode"><option value="automatic">Popularité automatique</option><option value="manual">Popularité manuelle</option></select></label><label class="champ">Période<select name="period"><option value="7">7 jours</option><option value="30">30 jours</option><option value="90">90 jours</option><option value="0">Historique complet</option></select></label><label class="champ">Limite par catégorie<select name="top"><option>10</option><option>15</option><option>20</option></select></label><div data-manual><label class="champ">Rechercher un produit<input type="search" name="search"></label><div data-products></div><ol data-order></ol></div><button class="bouton">Enregistrer la popularité</button><p role="status"></p></form>`;conteneur.append(card);
       const f=card.querySelector('form'),selection=[...data.config.product_ids],products=new Map(data.products.map(p=>[p.id,p]));f.elements.mode.value=data.config.mode;f.elements.period.value=data.config.period;f.elements.top.value=data.config.top_count;
       const draw=()=>{const manual=card.querySelector('[data-manual]'),list=card.querySelector('[data-products]'),order=card.querySelector('[data-order]');manual.hidden=f.elements.mode.value!=='manual';list.replaceChildren();order.replaceChildren();const q=f.elements.search.value.trim().toLowerCase();for(const p of data.products.filter(p=>(p.name+' '+(p.category||'')).toLowerCase().includes(q)).slice(0,100)){const label=document.createElement('label'),check=document.createElement('input');check.type='checkbox';check.checked=selection.includes(p.id);check.onchange=()=>{if(check.checked)selection.push(p.id);else selection.splice(selection.indexOf(p.id),1);draw();};label.append(check,document.createTextNode(' '+p.name+' · '+(p.category||'Autres')));list.append(label,document.createElement('br'));}selection.forEach((id,i)=>{const li=document.createElement('li');li.textContent=products.get(id)?.name||'Produit indisponible';for(const [label,step] of [['Monter',-1],['Descendre',1],['Retirer',0]]){const b=document.createElement('button');b.type='button';b.textContent=label;b.disabled=step!==0&&(i+step<0||i+step>=selection.length);b.onclick=()=>{if(step===0)selection.splice(i,1);else [selection[i],selection[i+step]]=[selection[i+step],selection[i]];draw();};li.append(b);}order.append(li);});};
       f.elements.search.oninput=draw;f.elements.mode.onchange=draw;draw();f.onsubmit=async ev=>{ev.preventDefault();const out=f.querySelector('[role=status]');try{await API.post(path,{mode:f.elements.mode.value,period:Number(f.elements.period.value),top:Number(f.elements.top.value),ids:f.elements.mode.value==='manual'?selection:[]});out.textContent='Classement enregistré.';}catch(error){out.textContent=error.message;}};
      }
    }
    if(etat.etablissement?.id&&document.getElementById('coquille')?.dataset.espace==='marchand'){
      const url=`/api/venues/${encodeURIComponent(etat.etablissement.id)}/credits/permissions`;
      const members=await API.get(url,{silencieux:true}).catch(()=>null);
      if(members){const card=document.createElement('section');card.className='carte';card.innerHTML='<h2>Autorisations de crédit</h2><p>Le remboursement nécessite aussi la consultation.</p>';conteneur.append(card);for(const m of members){const f=document.createElement('form');f.className='filtres';f.innerHTML=`<strong>${echapper(m.display_name)}</strong> <label><input type="checkbox" name="view" ${m.view?'checked':''}> Consulter</label> <label><input type="checkbox" name="create" ${m.create?'checked':''}> Créer</label> <label><input type="checkbox" name="pay" ${m.pay?'checked':''}> Rembourser</label> <button type="submit" class="bouton secondaire">Enregistrer</button> <span role="status"></span>`;card.append(f);f.onsubmit=async ev=>{ev.preventDefault();const b=f.querySelector('button'),out=f.querySelector('[role=status]');b.disabled=true;try{await API.post(url,{userId:m.id,view:f.elements.view.checked,create:f.elements.create.checked,pay:f.elements.pay.checked});out.textContent='Enregistré.';}catch(err){out.textContent=err.message;}finally{b.disabled=false;}};}}
    }
    if(document.getElementById('coquille')?.dataset.espace==='marchand') await ContextVocabulary.mount(conteneur,'/api/merchant/context-vocabulary');
    if(etat.etablissement?.isOwner)VenueFeatures.panel(conteneur,etat.etablissement.id,'staff').catch(()=>{});
    const son=conteneur.querySelector('[data-son-commandes]');
    if(son && window.CIRCUIT){
      const retour=conteneur.querySelector('[data-etat-son-commandes]');
      son.checked=window.CIRCUIT.sonActif();
      son.onchange=()=>{window.CIRCUIT.reglerSon(son.checked);retour.textContent=son.checked?'Alerte sonore activée.':'Alerte sonore désactivée.';};
      conteneur.querySelector('[data-tester-son-commandes]').onclick=()=>{
        retour.textContent=window.CIRCUIT.bip({forcer:true})?'Son d’alerte lancé.':'Son indisponible dans ce navigateur. Le compteur visuel reste actif.';
      };
    }
    window.OrderPush?.mount(etat.etablissement?.id,conteneur.querySelector('[data-order-push-panel]'));
    if (window.CHARTE) await window.CHARTE.charger();
  }

  // ---------------------------------------------------------------- mon compte
  async function compte(conteneur) {
    conteneur.innerHTML = chargement('Chargement de votre compte…');
    const moi = await API.get('/api/merchant/me');
    conteneur.innerHTML = `
      <div class="entete-page"><div><div class="fil">Mon Compte</div><h1>Identifiants et sécurité</h1></div></div>
      <div class="carte">
        <div class="ligne-info"><dt>Responsable</dt><dd>${echapper(moi.display_name)}</dd></div>
        <div class="ligne-info"><dt>Identifiant de connexion</dt><dd>${echapper(moi.username || '—')}</dd></div>
        <div class="ligne-info"><dt>Téléphone</dt><dd>${echapper(moi.phone || '—')}</dd></div>
        <div class="ligne-info"><dt>E-mail</dt><dd>${echapper(moi.email || 'non renseigné')}</dd></div>
        <div class="ligne-info"><dt>Statut du compte</dt><dd>${badgeStatut(moi.status)}</dd></div>
        <div class="ligne-info"><dt>Dernière connexion</dt><dd>${dateHeure(moi.last_login_at)}</dd></div>
      </div>
      <div class="carte">
        <h2>Changer mon mot de passe</h2>
        <p class="petit-texte">6 chiffres exactement, avec au moins trois types de caractères. Vos autres sessions seront fermées.</p>
        <form id="form-mdp" novalidate>
          <div class="champ"><label for="mdp-actuel">Mot de passe actuel</label>
            <div class="champ-mot-de-passe"><input id="mdp-actuel" type="password" autocomplete="current-password">
              <button type="button" class="voir-mdp" data-voir="mdp-actuel">Afficher</button></div></div>
          <div class="grille-deux">
            <div class="champ"><label for="mdp-nouveau">Nouveau mot de passe</label>
              <div class="champ-mot-de-passe"><input id="mdp-nouveau" type="password" autocomplete="new-password">
                <button type="button" class="voir-mdp" data-voir="mdp-nouveau">Afficher</button></div></div>
            <div class="champ"><label for="mdp-confirme">Confirmer</label>
              <div class="champ-mot-de-passe"><input id="mdp-confirme" type="password" autocomplete="new-password">
                <button type="button" class="voir-mdp" data-voir="mdp-confirme">Afficher</button></div></div>
          </div>
          <div class="erreur-champ" id="erreur-mdp" hidden></div>
          <button class="bouton" type="submit" id="bouton-mdp">Changer le mot de passe</button>
        </form>
      </div>`;
    conteneur.querySelectorAll('[data-voir]').forEach((bouton) => bouton.addEventListener('click', () => {
      const entree = conteneur.querySelector(`#${bouton.dataset.voir}`);
      const visible = entree.type === 'text';
      entree.type = visible ? 'password' : 'text';
      bouton.textContent = visible ? 'Afficher' : 'Masquer';
    }));
    conteneur.querySelector('#form-mdp').addEventListener('submit', async (evenement) => {
      evenement.preventDefault();
      const erreur = conteneur.querySelector('#erreur-mdp');
      const actuel = conteneur.querySelector('#mdp-actuel').value;
      const nouveau = conteneur.querySelector('#mdp-nouveau').value;
      const confirme = conteneur.querySelector('#mdp-confirme').value;
      erreur.hidden = true;
      if (nouveau !== confirme) { erreur.textContent = 'Les deux nouveaux mots de passe ne correspondent pas.'; erreur.hidden = false; return; }
      try {
        await API.post('/api/auth/change-password', { currentPassword: actuel, newPassword: nouveau });
        window.location.assign('/?mot-de-passe=change');
      } catch (e) { erreur.textContent = e.message; erreur.hidden = false; }
    });
  }

  // ---------------------------------------------------------------- rubriques à venir
  function aVenir(titre, description, points) {
    return (conteneur) => {
      conteneur.innerHTML = `
        <div class="entete-bientot">
          <div class="pictogramme" aria-hidden="true">
            <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
              <circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
          </div>
          <h1>${echapper(titre)}</h1>
          <p>${echapper(description)}</p>
          <div class="message info" style="text-align:left">
            <strong>Cette rubrique n’est pas encore disponible.</strong>
            <p style="margin:8px 0 0">Elle fait partie de la phase suivante. Rien n’est simulé ici : aucune donnée fictive, aucun bouton sans effet.</p>
          </div>
          <div class="carte" style="text-align:left">
            <h2>Ce qui sera possible</h2>
            <ul>${points.map((point) => `<li>${echapper(point)}</li>`).join('')}</ul>
          </div>
          <p class="petit-texte" style="margin-top:16px">En attendant, votre menu et votre fiche fonctionnent déjà : <a href="#/produits">Mes Produits</a> · <a href="#/etablissement">Mon Établissement</a>.</p>
        </div>`;
    };
  }

  return {
    tableauDeBord, encaissementsManuels, etablissement, categories, produits, theme, compte,
    commandes: aVenir('Commandes', 'Le suivi des commandes arrive à la phase suivante.',
      ['Recevoir les commandes passées par les clients', 'Confirmer, préparer, servir', 'Encaisser et suivre les paiements']),
    equipe: aVenir('Mon équipe', 'La gestion des employés arrive à la phase suivante.',
      ['Inviter un serveur ou un gérant', 'Définir ses droits', 'Retirer un accès immédiatement']),
  };
})();
