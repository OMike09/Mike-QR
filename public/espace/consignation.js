/* Gestion des dépôts consignés et des restitutions, avec historique immuable côté API. */
window.CONSIGNATION = (() => {
  'use strict';
  const { echapper, fcfa, dateHeure, vide, message, modale } = UI;
  const chemin = (venueId, suite = '') => `/api/venues/${encodeURIComponent(venueId)}/consignments/${suite}`;
  const uid = () => globalThis.crypto?.randomUUID?.()
    || `consign-${Date.now()}-${Math.random().toString(36).slice(2, 14)}`;

  function montrerCode(etat, code, transaction, { telephone = '', article = '', quantite = '', reste = false, expiresAt = null } = {}) {
    const etablissement = etat.etablissement?.name || 'Klean Services';
    const texte = [etablissement, reste ? 'Nouveau code pour le solde restant' : 'Reçu de consignation',
      `${quantite} ${article}`.trim(), `Code de retrait : ${code}`, dateHeure(transaction.created_at),
      expiresAt ? `Valable jusqu’au ${dateHeure(expiresAt)}` : '',
      'Présentez ce code au personnel. Il est utilisable une seule fois.'].filter(Boolean).join('\n');
    // Un numéro international est utilisé tel quel. Sans indicatif, WhatsApp ouvre son sélecteur.
    const brut = String(telephone).trim();
    const numero = brut.startsWith('+') ? brut.replace(/\D/g,'') : '';
    const lien = `https://wa.me/${numero}?text=${encodeURIComponent(texte)}`;
    modale({ titre: 'Code de Retrait', classe: 'recu-consignation',
      corps: `<pre style="white-space:pre-wrap;overflow-wrap:anywhere;font:inherit">${texte.split('\n').map(ligne=>ligne===`Code de retrait : ${code}`?`Code de retrait : <strong data-withdrawal-code style="display:inline-block;color:#b91c1c;background:#fff1f1;border-radius:8px;padding:.12em .35em;font-size:1.65rem;letter-spacing:.08em">${echapper(code)}</strong>`:echapper(ligne)).join('\n')}</pre>
        <p><a class="bouton secondaire" href="${echapper(lien)}" target="_blank" rel="noopener noreferrer">Partager sur WhatsApp</a></p>
        <p class="petit-texte">WhatsApp ouvre un message prérempli ; aucun message n’est envoyé automatiquement.</p>
        <p data-feedback role="status"></p>`,
      actions: [
        { cle:'copier', libelle:'Copier le code', auClic:async ({dialogue})=>{
          const feedback=dialogue.querySelector('[data-feedback]');
          try { await navigator.clipboard.writeText(code); feedback.textContent='Code copié.'; }
          catch (_) { feedback.textContent='Copie automatique indisponible : sélectionnez le code affiché.'; }
        } },
        ...(navigator.share ? [{cle:'partager',libelle:'Partager le Reçu',classe:'secondaire',auClic:async ({dialogue})=>{
          try { await navigator.share({title:'Reçu de consignation',text:texte}); } catch(e){if(e.name!=='AbortError')dialogue.querySelector('[data-feedback]').textContent='Partage indisponible.';}
        }}] : []),
        { cle:'imprimer', libelle:'Imprimer', classe:'secondaire', auClic:()=>window.print() },
        { cle:'fermer', libelle:'Fermer', classe:'secondaire', auClic:({fermer})=>fermer() },
      ] });
  }

  async function vue(conteneur, etat, initial=null) {
    const venueId = etat.etablissement?.id;
    const peut = etat.compte?.peut || {};
    const creer = Boolean(peut.creerConsignation);
    const gerer = Boolean(peut.gererConsignation);
    const recherche = String(conteneur.dataset.rechercheConsignation || '').trim().slice(0, 120);
    const paramsRecherche = new URLSearchParams({ q: recherche });
    if (!venueId) throw new Error('Aucun établissement actif n’est rattaché à ce compte.');
    if(!initial)conteneur.innerHTML = '<div class="chargement" role="status">Chargement des consignations…</div>';
    const queryTypes = gerer ? 'types?archives=1' : 'types';
    const lire=()=>Promise.all([
      API.get(chemin(venueId, queryTypes)),
      API.get(chemin(venueId, `balances?${paramsRecherche.toString()}&limit=300`)),
      API.get(chemin(venueId, `transactions?${paramsRecherche.toString()}&limit=100`)),
    ]);
    const [types, soldes, transactions]=initial||await lire();
    const actifs = types.filter((type) => type.is_active);
    conteneur.innerHTML = `
      <div class="entete-page"><div><h1>Consignation</h1>
        <p class="petit-texte">Gardez les articles ou l’argent d’un client et restituez-les sur présentation de son code.</p>
      </div></div>
      <div class="consignation-actions" role="group" aria-label="Actions de Consignation">
        ${creer ? '<button type="button" class="bouton" data-consigne="depot">Consigner</button>' : ''}
        <button type="button" class="bouton" data-consigne="retrait">${creer?'Retirer une Consignation':'Consulter les Soldes'}</button>
        <button type="button" class="bouton" data-consigne="historique">Historique</button>
        ${gerer ? '<button type="button" class="bouton" data-consigne="types">Types de Consigne</button>' : ''}
      </div>

      ${gerer ? `<section class="carte" aria-labelledby="titre-types-consigne">
        <h2 id="titre-types-consigne" style="margin-top:0">Types de consigne</h2>
        <p class="petit-texte">Le montant appliqué à un nouveau dépôt est conservé dans son historique; modifier le tarif ne change pas les dépôts déjà enregistrés.</p>
        <form id="form-type-consigne" class="formulaire">
          <div class="grille-deux">
            <label class="champ"><span>Nom *</span><input name="name" required minlength="2" maxlength="160" placeholder="Ex. bouteille de bière"></label>
            <label class="champ"><span>Unité *</span><input name="unitLabel" required maxlength="40" value="bouteille" placeholder="bouteille, caisse…"></label>
            <label class="champ"><span>Valeur de consigne (FCFA) *</span><input name="depositXof" type="number" min="0" max="1000000000" step="1" value="0" required></label>
          </div>
          <button class="bouton" type="submit">Ajouter le type</button>
        </form>
        <div style="overflow-x:auto;margin-top:14px"><table class="tableau"><thead><tr><th>Type</th><th>Unité</th><th style="text-align:right">Valeur actuelle</th><th>Dépôts historiques</th><th>État</th><th></th></tr></thead>
          <tbody>${types.length ? types.map((type) => `<tr>
            <td><strong>${echapper(type.name)}</strong></td><td>${echapper(type.unit_label)}</td>
            <td style="text-align:right">${fcfa(type.deposit_xof)}</td><td>${Number(type.deposits_count) || 0}</td>
            <td><span class="etiquette ${type.is_active ? 'actif' : 'inactif'}">${type.is_active ? 'Actif' : 'Archivé'}</span></td>
            <td class="actions-consigne">${type.is_active
              ? `<button class="bouton secondaire petit" type="button" data-modifier-type="${echapper(type.id)}">Modifier</button>
                 <button class="bouton discret petit" type="button" data-archiver-type="${echapper(type.id)}">Archiver</button>`
              : `<button class="bouton secondaire petit" type="button" data-reactiver-type="${echapper(type.id)}">Réactiver</button>`}</td>
          </tr>`).join('') : '<tr><td colspan="6" class="petit-texte">Aucun type de consigne enregistré.</td></tr>'}</tbody>
        </table></div>
      </section>` : ''}

      ${creer ? `<section class="carte" aria-labelledby="titre-depot-consigne">
        <h2 id="titre-depot-consigne" style="margin-top:0">Enregistrer un dépôt</h2>
        ${!actifs.length ? '<div class="message avertissement">Aucun type actif. Demandez à un responsable de configurer les types et leurs valeurs.</div>' : ''}
        <form id="form-depot-consigne" class="formulaire">
          <fieldset class="carte" style="min-width:0;margin:0 0 12px"><legend><strong>Contenu du dépôt</strong></legend>
            <label class="champ"><span>Nature du dépôt</span><select name="kind"><option value="free_items">Articles</option><option value="cash">Monnaie (FCFA)</option></select></label>
            <label class="champ" data-cash hidden><span>Montant déposé (FCFA)</span><input name="amount" type="number" min="1" max="1000000000" step="1" inputmode="numeric" required disabled></label>
            <label class="champ" data-free_items><span>Nom(s) et Quantité Déposée</span><textarea name="itemsDescription" rows="3" maxlength="1000" placeholder="Ex. : 2 tequilas et 1 Rhino" required></textarea></label>
            <label class="champ" data-free_items><span>Nombre d’unités à suivre</span><input name="quantity" type="number" min="1" step="1" value="1" required><small>Indiquez le nombre d’unités réellement déposé pour permettre un retrait partiel. Pour un lot indivisible, laissez 1.</small></label>
          </fieldset>
          <label class="champ"><span>Nom du client (facultatif)</span><input name="partyName" minlength="2" maxlength="120" autocomplete="name"></label>
          <label class="champ"><span>Numéro WhatsApp (facultatif)</span><input name="partyPhone" type="tel" maxlength="32" autocomplete="tel"></label>
          <label class="champ"><span>Description ou Observation (facultative)</span><textarea name="note" rows="2" maxlength="1000"></textarea></label>
          <button class="bouton" type="submit">Enregistrer le dépôt</button>
        </form>
      </section>` : ''}

      <section class="carte" aria-labelledby="titre-soldes-consigne">
        <h2 id="titre-soldes-consigne" style="margin-top:0">Soldes à restituer</h2>
        <p class="petit-texte">Une restitution est rattachée au dépôt d’origine; elle ne peut pas dépasser la quantité encore due. Le client peut présenter son code de dépôt pour faciliter la recherche.</p>
        <form id="filtre-consignation" class="filtres-consignation" role="search">
          <label class="champ"><span>Code de Retrait ou Référence du Dépôt</span><input name="q" maxlength="120" value="${echapper(recherche)}" autocomplete="off" placeholder="Nom, téléphone ou code"></label>
          <button class="bouton secondaire" type="submit">Rechercher</button>
          ${recherche ? '<button class="bouton discret" type="button" id="effacer-filtre-consignation">Effacer</button>' : ''}
        </form>
        <div style="overflow-x:auto"><table class="tableau"><thead><tr><th>Client / code</th><th>Article</th><th>Dépôt</th><th style="text-align:right">Déposé</th><th style="text-align:right">Restitué</th><th style="text-align:right">Solde</th><th style="text-align:right">Valeur ouverte</th><th></th></tr></thead>
          <tbody>${soldes.length ? soldes.map((lot) => `<tr>
            <td><strong>${echapper(lot.party_name || '—')}</strong><div class="code-client-consigne">Code client : <strong>${echapper(lot.public_code)}</strong></div>${lot.party_phone ? `<div class="petit-texte">${echapper(lot.party_phone)}</div>` : ''}</td>
            <td>${echapper(lot.items_description || lot.type_name)}<div class="petit-texte">${echapper(lot.unit_label)}</div></td>
            <td>${echapper(dateHeure(lot.deposited_at))}</td>
            <td style="text-align:right">${Number(lot.quantity_deposited)}</td>
            <td style="text-align:right">${Number(lot.quantity_returned)}</td>
            <td style="text-align:right"><strong>${Number(lot.quantity_outstanding)}</strong></td>
            <td style="text-align:right">${fcfa(lot.outstanding_xof)}</td>
            <td style="text-align:right">${creer ? `<button class="bouton secondaire petit" type="button" data-restituer="${echapper(lot.deposit_id)}" data-solde="${Number(lot.quantity_outstanding)}">Restituer</button>` : ''} ${gerer ? `<button class="bouton discret petit" type="button" data-renew="${echapper(lot.deposit_id)}">Renouveler le Code</button> <button type="button" class="bouton discret petit" data-cancel="${echapper(lot.deposit_id)}">Annuler le Dépôt</button>`:''}</td>
          </tr>`).join('') : '<tr><td colspan="8" class="petit-texte">Aucun dépôt en attente de restitution.</td></tr>'}</tbody>
        </table></div>
      </section>

      <section class="carte" aria-labelledby="titre-historique-consigne">
        <h2 id="titre-historique-consigne" style="margin-top:0">Historique des dépôts et restitutions</h2>
        ${transactions.length ? `<div style="overflow-x:auto"><table class="tableau"><thead><tr><th>Date</th><th>Opération</th><th>Code client</th><th>Client</th><th>Article</th><th style="text-align:right">Quantité</th><th style="text-align:right">Valeur</th><th>Note</th><th>Auteur</th></tr></thead>
          <tbody>${transactions.map((x) => `<tr>
            <td>${echapper(dateHeure(x.created_at))}</td>
            <td><span class="etiquette ${x.direction === 'deposit' ? 'info' : 'succes'}">${x.direction === 'deposit' ? 'Dépôt' : 'Restitution'}</span></td>
            <td><strong>${echapper(x.public_code || x.source_deposit_code || '—')}</strong></td>
            <td>${echapper(x.party_name || '—')}${x.party_phone ? `<div class="petit-texte">${echapper(x.party_phone)}</div>` : ''}</td>
            <td>${echapper(x.items_description || x.type_name)}</td><td style="text-align:right">${x.items_description ? `${Number(x.quantity)} unité(s)` : `${Number(x.quantity)} ${echapper(x.unit_label)}`}</td>
            <td style="text-align:right">${fcfa(x.total_xof)}</td><td>${echapper(x.note || '—')}</td><td>${echapper(x.actor_name || '—')}</td>
          </tr>`).join('')}</tbody>
        </table></div>` : vide({ titre: 'Aucune opération enregistrée', texte: 'Les dépôts et restitutions apparaîtront ici avec leur date, leur auteur et leur valeur.' })}
      </section>`;

    const panneaux={depot:'titre-depot-consigne',retrait:'titre-soldes-consigne',historique:'titre-historique-consigne',types:'titre-types-consigne'};
    const boutons=Array.from(conteneur.querySelectorAll('[data-consigne]'));
    function ouvrir(nom){
      conteneur.dataset.panneauConsignation=nom;
      for(const bouton of boutons){
        const actif=bouton.dataset.consigne===nom;
        bouton.setAttribute('aria-pressed',String(actif));
        bouton.classList.toggle('secondaire',!actif);
        const section=conteneur.querySelector(`#${panneaux[bouton.dataset.consigne]}`)?.closest('section');
        if(section)section.hidden=!actif;
      }
    }
    for(const bouton of boutons)bouton.onclick=()=>{ouvrir(bouton.dataset.consigne);if(bouton.dataset.consigne==='retrait')conteneur.querySelector('[name="q"]')?.focus();};
    ouvrir(boutons.some(b=>b.dataset.consigne===conteneur.dataset.panneauConsignation)?conteneur.dataset.panneauConsignation:creer?'depot':'retrait');

    conteneur.querySelector('#filtre-consignation')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const form=event.currentTarget;
      let q=String(new FormData(form).get('q') || '').trim().slice(0, 120);
      try {
        if (/^(?:[A-HJ-NP-Z2-9]{8}|[A-F0-9]{32})$/i.test(q)) {
          form.elements.namedItem('q').value='';
          q=(await API.post(chemin(venueId,'lookup'),{code:q})).reference;
        }
        conteneur.dataset.rechercheConsignation=q;
        await vue(conteneur, etat);
      } catch(e){message(e.message,'erreur');}
    });
    conteneur.querySelector('#effacer-filtre-consignation')?.addEventListener('click', async () => {
      conteneur.dataset.rechercheConsignation = '';
      await vue(conteneur, etat);
    });
    conteneur.querySelectorAll('[data-cancel]').forEach(b=>b.onclick=()=>{
      modale({titre:'Annuler un Dépôt Erroné',corps:'<p>L’historique sera conservé et le code invalidé. Cette action ne restitue ni argent ni produit.</p><label class="champ">Motif<textarea maxlength="500" data-motif></textarea></label><label><input type="checkbox" data-confirm> Aucun bien ni argent n’est détenu pour ce dépôt.</label><p role="alert" data-error></p>',actions:[
        {cle:'confirmer',libelle:'Annuler le Dépôt',auClic:async ({dialogue,fermer})=>{
          const button=dialogue.querySelector('[data-action="confirmer"]');button.disabled=true;
          try{await API.post(chemin(venueId,`deposits/${b.dataset.cancel}/cancel`),{motif:dialogue.querySelector('[data-motif]').value,noCustody:dialogue.querySelector('[data-confirm]').checked});fermer();await vue(conteneur,etat);}
          catch(e){dialogue.querySelector('[data-error]').textContent=e.message;button.disabled=false;}
        }}]});
    });
    conteneur.querySelectorAll('[data-renew]').forEach(b=>b.onclick=()=>{
      modale({titre:'Renouveler le Code de Retrait',corps:'<p>L’ancien code ne fonctionnera plus. Le solde reste inchangé.</p><label class="champ">Motif<textarea maxlength="500" data-motif></textarea></label><p role="alert" data-error></p>',actions:[
        {cle:'confirmer',libelle:'Renouveler',auClic:async ({dialogue,fermer})=>{
          const button=dialogue.querySelector('[data-action="confirmer"]');button.disabled=true;
          try{const result=await API.post(chemin(venueId,`deposits/${b.dataset.renew}/renew-code`),{motif:dialogue.querySelector('[data-motif]').value});fermer();
            montrerCode(etat,result.withdrawalCode,result.transaction,{telephone:result.transaction.party_phone,article:result.transaction.type_name,quantite:result.remaining,reste:true,expiresAt:result.withdrawalExpiresAt});
          }catch(e){dialogue.querySelector('[data-error]').textContent=e.message;button.disabled=false;}
        }}]});
    });
    if (gerer) brancherTypes(conteneur, venueId, etat, types);
    if (creer) {
      brancherDepot(conteneur, venueId, etat);
      brancherRestitutions(conteneur, venueId, etat, soldes);
    }
    let draft=false;conteneur.querySelectorAll('form:not(#filtre-consignation)').forEach(f=>f.addEventListener('input',()=>{draft=true;}));
    const filtre=conteneur.querySelector('#filtre-consignation [name=q]');const proteger=()=>draft||(filtre&&filtre.value.trim()!==recherche);
    window.SuiviVue?.lancer({anchor:conteneur.querySelector('[data-consigne]'),root:conteneur,lire,initial:[types, soldes, transactions],proteger,afficher:next=>vue(conteneur,etat,next)});
  }

  function brancherTypes(conteneur, venueId, etat, types) {
    const form = conteneur.querySelector('#form-type-consigne');
    form?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const bouton = form.querySelector('button[type="submit"]'); bouton.disabled = true;
      try {
        const data = Object.fromEntries(new FormData(form));
        data.depositXof = Number(data.depositXof);
        await API.post(chemin(venueId, 'types'), data);
        message('Type de consigne enregistré.', 'succes');
        await vue(conteneur, etat);
      } catch (erreur) { message(erreur.message, 'erreur'); }
      finally { bouton.disabled = false; }
    });
    conteneur.querySelectorAll('[data-modifier-type]').forEach((bouton) => bouton.addEventListener('click', () => {
      const type = types.find((x) => x.id === bouton.dataset.modifierType);
      if (!type) return;
      const id = encodeURIComponent(type.id);
      const corps = `<div class="formulaire">
        <label class="champ"><span>Nom *</span><input id="type-nom" required maxlength="160" value="${echapper(type.name)}"></label>
        <label class="champ"><span>Unité *</span><input id="type-unite" required maxlength="40" value="${echapper(type.unit_label)}"></label>
        <label class="champ"><span>Valeur de consigne (FCFA) *</span><input id="type-valeur" type="number" min="0" max="1000000000" step="1" required value="${Number(type.deposit_xof)}"></label>
        <p class="message erreur" id="erreur-type" hidden></p>
      </div>`;
      modale({ titre: `Modifier « ${type.name} »`, corps, actions: [
        { cle: 'retour', libelle: 'Annuler', classe: 'secondaire', auClic: ({ fermer }) => fermer() },
        { cle: 'enregistrer', libelle: 'Enregistrer', auClic: async ({ dialogue, fermer }) => {
          const name = dialogue.querySelector('#type-nom').value.trim();
          const unitLabel = dialogue.querySelector('#type-unite').value.trim();
          const depositXof = Number(dialogue.querySelector('#type-valeur').value);
          const erreur = dialogue.querySelector('#erreur-type');
          if (name.length < 2 || !unitLabel || !Number.isSafeInteger(depositXof) || depositXof < 0 || depositXof > 1000000000) {
            erreur.textContent = 'Vérifiez le nom, l’unité et le montant entier (0 à 1 000 000 000 FCFA).'; erreur.hidden = false; return;
          }
          const boutonAction = dialogue.querySelector('[data-action="enregistrer"]'); boutonAction.disabled = true;
          try {
            await API.patch(chemin(venueId, `types/${id}`), { name, unitLabel, depositXof });
            fermer(); message('Type de consigne modifié. Les dépôts antérieurs gardent leur montant.', 'succes');
            await vue(conteneur, etat);
          } catch (e) { erreur.textContent = e.message; erreur.hidden = false; boutonAction.disabled = false; }
        } },
      ] });
    }));
    conteneur.querySelectorAll('[data-archiver-type]').forEach((bouton) => bouton.addEventListener('click', () => {
      const type = types.find((x) => x.id === bouton.dataset.archiverType);
      modale({ titre: 'Archiver le type de consigne',
        corps: `<p>« ${echapper(type?.name || 'Ce type')} » ne sera plus proposé pour les nouveaux dépôts. Les dépôts et restitutions historiques restent conservés.</p>`,
        actions: [
          { cle: 'garder', libelle: 'Garder actif', classe: 'secondaire', auClic: ({ fermer }) => fermer() },
          { cle: 'archiver', libelle: 'Archiver', classe: 'danger', auClic: async ({ fermer }) => {
            try {
              await API.post(chemin(venueId, `types/${encodeURIComponent(bouton.dataset.archiverType)}/archive`), {});
              fermer(); message('Type archivé; son historique est conservé.', 'succes'); await vue(conteneur, etat);
            } catch (erreur) { message(erreur.message, 'erreur'); }
          } },
        ],
      });
    }));
    conteneur.querySelectorAll('[data-reactiver-type]').forEach((bouton) => bouton.addEventListener('click', async () => {
      bouton.disabled = true;
      try {
        await API.patch(chemin(venueId, `types/${encodeURIComponent(bouton.dataset.reactiverType)}`), { isActive: true });
        message('Type réactivé.', 'succes'); await vue(conteneur, etat);
      } catch (erreur) { message(erreur.message, 'erreur'); bouton.disabled = false; }
    }));
  }

  function brancherDepot(conteneur, venueId, etat) {
    const form = conteneur.querySelector('#form-depot-consigne');
    if (!form) return;
    const kind=form.elements.namedItem('kind');
    function actualiserNature(){
      for(const nature of ['free_items','cash'])for(const label of form.querySelectorAll(`[data-${nature}]`)){
        label.hidden=kind.value!==nature;
        if(label.hidden)label.style.display='none';else label.style.removeProperty('display');
        label.querySelector('input,select,textarea').disabled=label.hidden;
      }
    }
    kind.addEventListener('change',actualiserNature);actualiserNature();
    let idempotencyKey = uid();
    form.addEventListener('input', () => { idempotencyKey = uid(); });
    form.addEventListener('change', () => { idempotencyKey = uid(); });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const bouton = form.querySelector('button[type="submit"]'); bouton.disabled = true;
      try {
        const data = Object.fromEntries(new FormData(form));
        if(data.kind==='cash'){data.amount=Number(data.amount);data.currency='XOF';}
        data.idempotencyKey = idempotencyKey;
        data.secureWithdrawal = true;
        const resultat = await API.post(chemin(venueId, 'deposits'), data);
        message(resultat?.duplicate ? 'Dépôt déjà enregistré. Le code n’est pas réaffiché.' : 'Dépôt consigné enregistré.', 'succes');
        if (resultat.withdrawalCode) montrerCode(etat, resultat.withdrawalCode, resultat.transaction,
          {telephone:data.partyPhone, article:resultat.transaction.items_description || resultat.transaction.type_name, quantite:data.amount ?? '', expiresAt:resultat.withdrawalExpiresAt});
        await vue(conteneur, etat);
      } catch (erreur) { message(erreur.message, 'erreur'); bouton.disabled = false; }
    });
  }

  function brancherRestitutions(conteneur, venueId, etat, soldes) {
    conteneur.querySelectorAll('[data-restituer]').forEach((bouton) => bouton.addEventListener('click', () => {
      const lot = soldes.find((x) => x.deposit_id === bouton.dataset.restituer);
      if (!lot) return;
      const max = Number(lot.quantity_outstanding);
      const corps = `<p>Client : <strong>${echapper(lot.party_name || '—')}</strong>${lot.party_phone ? ` · ${echapper(lot.party_phone)}` : ''}</p>
        <p>Code client : <strong>${echapper(lot.public_code)}</strong></p>
        <p>${echapper(lot.items_description || lot.type_name)} — solde : <strong>${max} ${echapper(lot.unit_label)}</strong> · valeur unitaire ${fcfa(lot.unit_deposit_xof)}</p>
        ${lot.items_description && max === 1 ? '<input type="hidden" id="quantite-restitution" value="1">' : `<label class="champ"><span>${lot.cash_xof?'Montant restitué en FCFA':'Quantité restituée'} *</span><input id="quantite-restitution" type="number" min="1" max="${max}" step="1" inputmode="numeric" value="${max}" required></label>`}
        <label class="champ"><span>Code de retrait (nouveaux dépôts)</span><input id="code-restitution" maxlength="32" autocomplete="off"></label>
        <label class="champ"><span>Note (facultatif)</span><textarea id="note-restitution" maxlength="1000" rows="2"></textarea></label>
        <p class="petit-texte">La valeur est inscrite comme restitution de consigne; tout remboursement ou crédit doit être traité séparément selon votre procédure de caisse.</p>
        <p class="message erreur" id="erreur-restitution" hidden></p>`;
      let retryKey = uid(); let dernierEnvoi = null;
      modale({ titre: `Restituer — ${lot.items_description || lot.type_name}`, corps, actions: [
        { cle: 'retour', libelle: 'Annuler', classe: 'secondaire', auClic: ({ fermer }) => fermer() },
        { cle: 'confirmer', libelle: 'Enregistrer la restitution', auClic: async ({ dialogue, fermer }) => {
          const quantity = Number(dialogue.querySelector('#quantite-restitution').value);
          const note = dialogue.querySelector('#note-restitution').value.trim();
          const erreur = dialogue.querySelector('#erreur-restitution');
          if (!Number.isInteger(quantity) || quantity < 1 || quantity > max) {
            erreur.textContent = `Entrez un entier de 1 à ${max}.`; erreur.hidden = false; return;
          }
          const action = dialogue.querySelector('[data-action="confirmer"]'); action.disabled = true;
          try {
            const withdrawalCode = dialogue.querySelector('#code-restitution').value;
            const signature = JSON.stringify([quantity,note,withdrawalCode]);
            if (dernierEnvoi && dernierEnvoi !== signature) retryKey = uid();
            dernierEnvoi = signature;
            const resultat = await API.post(chemin(venueId, `deposits/${encodeURIComponent(lot.deposit_id)}/returns`), {
              quantity, note, idempotencyKey: retryKey, withdrawalCode,
            });
            fermer(); message(`${quantity} ${lot.unit_label} restituée(s).`, 'succes');
            if (resultat.withdrawalCode) montrerCode(etat, resultat.withdrawalCode, resultat.transaction,
              {telephone:lot.party_phone, article:lot.unit_label, quantite:max-quantity, reste:true, expiresAt:resultat.withdrawalExpiresAt});
            await vue(conteneur, etat);
          } catch (e) { erreur.textContent = e.message; erreur.hidden = false; action.disabled = false; }
        } },
      ] });
    }));
  }

  return { vue };
})();
