/* Fournisseurs, bons d'achat et stock de réserve. Toute écriture passe par l'API transactionnelle. */
window.APPROVISIONNEMENT = (() => {
  'use strict';
  const { echapper, fcfa, dateHeure, message, vide, modale } = UI;
  const chemin = (id, suite = '') => `/api/venues/${encodeURIComponent(id)}/${suite}`;
  const ETATS = {
    draft: ['Brouillon', 'info'], ordered: ['Commandé', 'avertissement'],
    partial: ['Réception partielle', 'avertissement'], received: ['Reçu', 'succes'], cancelled: ['Annulé', 'erreur'],
  };
  const MOUVEMENTS = {
    purchase: 'Réception fournisseur', transfer_to_sales: 'Transfert vers la vente', adjustment: 'Ajustement de réserve',
  };
  const uid = () => globalThis.crypto?.randomUUID?.()
    || `reception-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;

  async function vue(conteneur, etat) {
    const venueId = etat.etablissement?.id;
    const peut = etat.compte?.peut || {};
    conteneur.dataset.brouillonAppro = '';
    conteneur.oninput = e => { if (e.target.closest('form')) conteneur.dataset.brouillonAppro = 'oui'; };
    const achat = Boolean(peut.acheterStock);
    const transfert = Boolean(peut.transfererReserve);
    if (!venueId) throw new Error('Aucun établissement actif n’est rattaché à ce compte.');
    conteneur.innerHTML = '<div class="chargement" role="status">Chargement des approvisionnements…</div>';
    const [reserve, fournisseurs, bons, mouvements] = await Promise.all([
      API.get(chemin(venueId, 'reserve')),
      achat ? API.get(chemin(venueId, 'suppliers?archives=1')) : Promise.resolve([]),
      achat ? API.get(chemin(venueId, 'purchase-orders')) : Promise.resolve([]),
      API.get(chemin(venueId, 'reserve/mouvements?limit=20')),
    ]);
    const produits = reserve.filter((produit) => produit.track_stock);
    const actifs = fournisseurs.filter((fournisseur) => fournisseur.status === 'active');
    const optionsProduits = produits.map((produit) =>
      `<option value="${echapper(produit.product_id)}">${echapper(produit.name)} — vente : ${Number(produit.sales_quantity)} · réserve : ${Number(produit.reserve_quantity)}</option>`).join('');
    const ligneBon = () => `<div class="appro-ligne" data-ligne-bon>
      <label class="champ"><span>Produit suivi</span><select data-produit-bon required>${optionsProduits}</select></label>
      <label class="champ"><span>Nombre de conditionnements</span><input data-quantite-bon type="number" min="1" max="100000" step="1" value="1" required></label>
      <label class="champ"><span>Coût par unité de vente (FCFA)</span><input data-cout-bon type="number" min="0" max="1000000000" step="1" value="0" required></label>
      <label class="champ"><span>Conditionnement (ex. casier)</span><input data-conditionnement maxlength="40" value="unité" required></label>
      <label class="champ"><span>Unités par conditionnement</span><input data-conversion type="number" min="1" max="10000" value="1" required></label>
      <button class="bouton discret petit" type="button" data-retirer-ligne aria-label="Retirer cette ligne">Retirer</button>
    </div>`;

    conteneur.innerHTML = `
      <div class="entete-page"><div><div class="fil">Stocks · Approvisionnement</div><h1>Mon Fournisseur</h1>
        <p class="petit-texte">Les achats reçus entrent d’abord en réserve. Seul un transfert explicite les rend vendables; chaque étape conserve son historique.</p></div></div>
      <div class="grille-cartes">
        <div class="carte stat"><div class="valeur">${produits.length}</div><div class="libelle">Produits suivis</div></div>
        <div class="carte stat"><div class="valeur">${produits.reduce((s,p) => s + Number(p.reserve_quantity || 0), 0)}</div><div class="libelle">Unités en réserve</div></div>
        <div class="carte stat"><div class="valeur">${bons.filter((b) => ['ordered','partial'].includes(b.status)).length}</div><div class="libelle">Bons à recevoir</div></div>
      </div>

      ${achat && produits.length ? `<section class="carte"><h2>Inventaire de la Réserve</h2><form class="formulaire" data-reserve-count>
        <label class="champ">Produit <select name="productId" required>${optionsProduits}</select></label>
        <label class="champ">Quantité Physique Constatée <input name="counted" type="number" min="0" step="1" required></label>
        <label class="champ">Motif de la Correction <textarea name="motif" minlength="5" maxlength="200" required></textarea></label>
        <button class="bouton" type="submit">Enregistrer le Comptage</button>
      </form></section>` : ''}
      ${achat ? `<section class="carte" aria-labelledby="titre-fournisseurs">
        <h2 id="titre-fournisseurs" style="margin-top:0">Fournisseurs</h2>
        <form id="form-fournisseur" class="formulaire">
          <div class="grille-deux">
            <label class="champ"><span>Nom *</span><input name="name" required minlength="2" maxlength="120" autocomplete="organization"></label>
            <label class="champ"><span>Contact</span><input name="contact" maxlength="120" autocomplete="name"></label>
            <label class="champ"><span>Téléphone</span><input name="phone" type="tel" maxlength="32" autocomplete="tel"></label>
            <label class="champ"><span>E-mail</span><input name="email" type="email" maxlength="160" autocomplete="email"></label>
          </div>
          <label class="champ"><span>Notes (facultatif)</span><textarea name="notes" maxlength="1000" rows="2"></textarea></label>
          <button class="bouton" type="submit">Ajouter le fournisseur</button>
        </form>
        <div style="overflow-x:auto;margin-top:14px"><table class="tableau"><thead><tr><th>Fournisseur</th><th>Contact</th><th>Téléphone / e-mail</th><th>Bons</th><th>État</th><th></th></tr></thead>
          <tbody>${fournisseurs.length ? fournisseurs.map((f) => `<tr>
            <td><strong>${echapper(f.name)}</strong>${f.notes ? `<div class="petit-texte">${echapper(f.notes)}</div>` : ''}</td>
            <td>${echapper(f.contact || '—')}</td><td>${echapper(f.phone || '—')}<br><span class="petit-texte">${echapper(f.email || '')}</span></td>
            <td>${Number(f.purchase_orders_count) || 0}</td><td><span class="etiquette ${f.status === 'active' ? 'actif' : 'inactif'}">${f.status === 'active' ? 'Actif' : 'Archivé'}</span></td>
            <td>${f.status === 'active' ? `<button class="bouton discret petit" type="button" data-archiver-fournisseur="${echapper(f.id)}">Archiver</button>${f.share_reserve==null?'':` <button type="button" class="bouton secondaire petit" data-share-supplier="${echapper(f.id)}" data-enabled="${!f.share_reserve}">${f.share_reserve?'Arrêter le partage':'Partager la réserve'}</button>`}` : ''}</td>
          </tr>`).join('') : '<tr><td colspan="6" class="petit-texte">Aucun fournisseur enregistré.</td></tr>'}</tbody>
        </table></div>
      </section>

      <section class="carte" aria-labelledby="titre-nouveau-bon">
        <h2 id="titre-nouveau-bon" style="margin-top:0">Créer un bon d’achat</h2>
        ${!actifs.length ? '<div class="message avertissement">Ajoutez un fournisseur actif avant de créer un bon.</div>' : ''}
        ${!produits.length ? '<div class="message avertissement">Aucun produit ne suit actuellement son stock. Activez le suivi dans « Mes produits ».</div>' : ''}
        <form id="form-bon" class="formulaire">
          <div class="grille-deux">
            <label class="champ"><span>Fournisseur *</span><select name="supplierId" required ${!actifs.length ? 'disabled' : ''}>
              ${actifs.map((f) => `<option value="${echapper(f.id)}">${echapper(f.name)}</option>`).join('')}</select></label>
            <label class="champ"><span>Référence *</span><input name="reference" required minlength="2" maxlength="80" value="BA-${new Date().toISOString().slice(0,10).replaceAll('-','')}-${Math.random().toString(36).slice(2,6).toUpperCase()}"></label>
          </div>
          <label class="champ"><span>Note</span><textarea name="notes" maxlength="1000" rows="2" placeholder="Délai, consignes de livraison…"></textarea></label>
          <h3 style="margin:16px 0 6px">Lignes commandées</h3>
          <div id="lignes-bon">${produits.length ? ligneBon() : ''}</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
            <button class="bouton secondaire petit" type="button" id="ajouter-ligne-bon" ${!produits.length ? 'disabled' : ''}>+ Ajouter un produit</button>
            <button class="bouton" type="submit" ${!actifs.length || !produits.length ? 'disabled' : ''}>Enregistrer le brouillon</button>
          </div>
        </form>
      </section>` : ''}

      <section class="carte" aria-labelledby="titre-reserve">
        <h2 id="titre-reserve" style="margin-top:0">Stock de réserve et stock vendable</h2>
        <p class="petit-texte">Un transfert diminue la réserve et augmente le stock vendable dans une seule transaction.</p>
        <div style="overflow-x:auto"><table class="tableau"><thead><tr><th>Produit</th><th style="text-align:right">Vente</th><th style="text-align:right">Réserve</th><th></th></tr></thead>
          <tbody>${produits.length ? produits.map((p) => `<tr>
            <td>${echapper(p.name)}</td><td style="text-align:right">${Number(p.sales_quantity)}</td><td style="text-align:right"><strong>${Number(p.reserve_quantity)}</strong></td>
            <td style="text-align:right">${transfert && Number(p.reserve_quantity) > 0 ? `<button class="bouton secondaire petit" type="button" data-transferer="${echapper(p.product_id)}">Transférer vers la vente</button>` : ''}</td>
          </tr>`).join('') : '<tr><td colspan="4" class="petit-texte">Aucun produit suivi.</td></tr>'}</tbody>
        </table></div>
      </section>

      ${achat ? `<section class="carte" aria-labelledby="titre-bons">
        <h2 id="titre-bons" style="margin-top:0">Bons d’achat</h2>
        ${bons.length ? bons.map((bon) => {
          const [libelle, classe] = ETATS[bon.status] || [bon.status, 'info'];
          return `<article class="carte" data-bon="${echapper(bon.id)}" style="margin:12px 0;padding:14px">
            <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:flex-start">
              <div><h3 style="margin:0 0 4px">${echapper(bon.reference)} · ${echapper(bon.supplier_name)}</h3>
                <div class="petit-texte">Créé ${echapper(dateHeure(bon.created_at))}${bon.ordered_at ? ` · commandé ${echapper(dateHeure(bon.ordered_at))}` : ''}${bon.received_at ? ` · reçu ${echapper(dateHeure(bon.received_at))}` : ''}</div>
                ${bon.notes ? `<div class="petit-texte">${echapper(bon.notes)}</div>` : ''}</div>
              <span class="etiquette ${classe}">${echapper(libelle)}</span>
            </div>
            <div style="overflow-x:auto;margin-top:10px"><table class="tableau"><thead><tr><th>Produit</th><th style="text-align:right">Commandé</th><th style="text-align:right">Reçu</th><th style="text-align:right">Coût unitaire</th></tr></thead>
              <tbody>${bon.items.map((ligne) => `<tr><td>${echapper(ligne.name)}</td><td style="text-align:right">${Number(ligne.quantityOrdered)}</td><td style="text-align:right">${Number(ligne.quantityReceived)}</td><td style="text-align:right">${fcfa(ligne.unitCostXof)}</td></tr>`).join('')}</tbody>
            </table></div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
              ${bon.status === 'draft' ? `<button class="bouton secondaire petit" type="button" data-commander="${echapper(bon.id)}">Marquer comme commandé</button>` : ''}
              ${['ordered','partial'].includes(bon.status) ? `<button class="bouton petit" type="button" data-recevoir="${echapper(bon.id)}">Enregistrer une réception</button>` : ''}
              ${['draft','ordered','partial'].includes(bon.status) ? `<button class="bouton discret petit" type="button" data-annuler-bon="${echapper(bon.id)}">Annuler le bon</button>` : ''}
            </div>
          </article>`;
        }).join('') : vide({ titre: 'Aucun bon d’achat', texte: 'Créez un brouillon, puis marquez-le comme commandé avant d’enregistrer une livraison.' })}
      </section>` : ''}

      <section class="carte" aria-labelledby="titre-mouvements-reserve">
        <h2 id="titre-mouvements-reserve" style="margin-top:0">Historique de la réserve</h2>
        <div style="overflow-x:auto"><table class="tableau"><thead><tr><th>Date</th><th>Produit</th><th>Mouvement</th><th style="text-align:right">Avant → après</th><th>Bon / motif</th><th>Auteur</th></tr></thead>
          <tbody>${mouvements.length ? mouvements.map((m) => `<tr><td>${echapper(dateHeure(m.created_at))}</td><td>${echapper(m.product_name)}</td>
            <td>${echapper(MOUVEMENTS[m.reason] || m.reason)}</td><td style="text-align:right">${Number(m.quantity_before)} → ${Number(m.quantity_after)} (${Number(m.delta) > 0 ? '+' : ''}${Number(m.delta)})</td>
            <td>${echapper(m.purchase_reference || m.motif || '—')}</td><td>${echapper(m.actor_name || 'Système')}</td></tr>`).join('') : '<tr><td colspan="6" class="petit-texte">Aucun mouvement de réserve.</td></tr>'}</tbody>
        </table></div>
      </section>`;

    if (achat) brancherFournisseurs(conteneur, venueId, etat);
    if (achat) brancherBons(conteneur, venueId, etat, produits, ligneBon, bons);
    if (achat && window.SupplierOffers) {
      const offres=document.createElement('section');offres.className='carte';conteneur.prepend(offres);
      SupplierOffers.mount(offres,venueId);
    }
    brancherTransferts(conteneur, venueId, etat, produits, transfert);
  }

  function brancherFournisseurs(conteneur, venueId, etat) {
    const inventaire=conteneur.querySelector('[data-reserve-count]');
    inventaire?.addEventListener('submit',async e=>{
      e.preventDefault();const {productId,counted,motif}=Object.fromEntries(new FormData(inventaire));
      const produit=produits.find(p=>p.product_id===productId);if(!produit)return;
      const bouton=e.submitter;bouton.disabled=true;
      try{const r=await API.post(chemin(venueId,`reserve/${encodeURIComponent(productId)}/inventory`),{expected:Number(produit.reserve_quantity),counted:Number(counted),motif});
        message(r.changed?'Réserve corrigée, stock de vente inchangé.':'Le comptage confirme le solde de la réserve.','succes');await vue(conteneur,etat);
      }catch(err){message(err.message,'erreur');}finally{bouton.disabled=false;}
    });
    const form = conteneur.querySelector('#form-fournisseur');
    form?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const bouton = form.querySelector('button[type="submit"]'); bouton.disabled = true;
      try {
        const data = Object.fromEntries(new FormData(form));
        await API.post(chemin(venueId, 'suppliers'), data);
        message('Fournisseur enregistré.', 'succes');
        await vue(conteneur, etat);
      } catch (erreur) { message(erreur.message, 'erreur'); }
      finally { bouton.disabled = false; }
    });
    conteneur.querySelectorAll('[data-share-supplier]').forEach(button=>button.addEventListener('click',async()=>{
      const enabled=button.dataset.enabled==='true';
      if(!await UI.confirmer({titre:enabled?'Partager la réserve ?':'Arrêter le partage ?',texte:'Seuls les niveaux de réserve des produits déjà livrés par ce fournisseur sont concernés.',libelle:enabled?'Partager':'Arrêter'}))return;
      button.disabled=true;
      try{await API.patch(chemin(venueId,`suppliers/${encodeURIComponent(button.dataset.shareSupplier)}/share-reserve`),{enabled});await vue(conteneur,etat);}catch(e){message(e.message,'erreur');button.disabled=false;}
    }));
    conteneur.querySelectorAll('[data-archiver-fournisseur]').forEach((bouton) => bouton.addEventListener('click', () => {
      modale({ titre: 'Archiver le fournisseur', corps: '<p>Le fournisseur ne sera plus proposé pour de nouveaux bons. Les bons et réceptions existants seront conservés.</p>',
        actions: [
          { cle: 'annuler', libelle: 'Garder actif', classe: 'secondaire', auClic: ({ fermer }) => fermer() },
          { cle: 'confirmer', libelle: 'Archiver', classe: 'danger', auClic: async ({ fermer }) => {
            try { await API.post(chemin(venueId, `suppliers/${encodeURIComponent(bouton.dataset.archiverFournisseur)}/archive`), {}); fermer(); message('Fournisseur archivé; son historique est conservé.', 'succes'); await vue(conteneur, etat); }
            catch (erreur) { message(erreur.message, 'erreur'); }
          } },
        ],
      });
    }));
  }

  function brancherBons(conteneur, venueId, etat, produits, ligneBon, bons) {
    const lignes = conteneur.querySelector('#lignes-bon');
    conteneur.querySelector('#ajouter-ligne-bon')?.addEventListener('click', () => {
      lignes.insertAdjacentHTML('beforeend', ligneBon());
    });
    lignes?.addEventListener('click', (event) => {
      const bouton = event.target.closest('[data-retirer-ligne]');
      if (bouton && lignes.querySelectorAll('[data-ligne-bon]').length > 1) bouton.closest('[data-ligne-bon]').remove();
    });
    const form = conteneur.querySelector('#form-bon');
    form?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const bouton = form.querySelector('button[type="submit"]'); bouton.disabled = true;
      try {
        const items = [...form.querySelectorAll('[data-ligne-bon]')].map((ligne) => ({
          productId: ligne.querySelector('[data-produit-bon]').value,
          quantityOrdered: Number(ligne.querySelector('[data-quantite-bon]').value),packLabel:ligne.querySelector('[data-conditionnement]').value,packSize:Number(ligne.querySelector('[data-conversion]').value),
          unitCostXof: Number(ligne.querySelector('[data-cout-bon]').value),
        }));
        await API.post(chemin(venueId, 'purchase-orders'), {
          supplierId: form.elements.namedItem('supplierId').value,
          reference: form.elements.namedItem('reference').value,
          notes: form.elements.namedItem('notes').value,
          items,
        });
        message('Brouillon du bon d’achat enregistré. Marquez-le comme commandé avant une réception.', 'succes');
        await vue(conteneur, etat);
      } catch (erreur) { message(erreur.message, 'erreur'); }
      finally { bouton.disabled = false; }
    });
    conteneur.querySelectorAll('[data-commander]').forEach((bouton) => bouton.addEventListener('click', async () => {
      bouton.disabled = true;
      try {
        await API.post(chemin(venueId, `purchase-orders/${encodeURIComponent(bouton.dataset.commander)}/commander`), {});
        message('Bon marqué comme commandé.', 'succes'); await vue(conteneur, etat);
      } catch (erreur) { message(erreur.message, 'erreur'); bouton.disabled = false; }
    }));
    conteneur.querySelectorAll('[data-recevoir]').forEach((bouton) => bouton.addEventListener('click', () => {
      // Les lignes proviennent de la réponse API; le serveur les relit et les verrouille de nouveau.
      const commande = bons.find((b) => b.id === bouton.dataset.recevoir);
      if (!commande) { message('Impossible de relire les lignes du bon. Actualisez la page.', 'erreur'); return; }
      const aRecevoir = commande.items.filter((item) => Number(item.quantityOrdered) > Number(item.quantityReceived));
      ouvrirReception({ venueId, etat, bon: commande, items: aRecevoir, conteneur });
    }));
    conteneur.querySelectorAll('[data-annuler-bon]').forEach((bouton) => bouton.addEventListener('click', () => {
      modale({ titre: 'Annuler le bon', corps: '<p>Les quantités déjà reçues resteront en réserve. Seul le reliquat non livré sera clôturé.</p>',
        actions: [
          { cle: 'garder', libelle: 'Garder le bon', classe: 'secondaire', auClic: ({ fermer }) => fermer() },
          { cle: 'annuler', libelle: 'Annuler le bon', classe: 'danger', auClic: async ({ fermer }) => {
            try { await API.post(chemin(venueId, `purchase-orders/${encodeURIComponent(bouton.dataset.annulerBon)}/annuler`), {}); fermer(); message('Bon annulé. Les réceptions antérieures sont conservées.', 'succes'); await vue(conteneur, etat); }
            catch (erreur) { message(erreur.message, 'erreur'); }
          } },
        ],
      });
    }));
  }

  function ouvrirReception({ venueId, etat, bon, items, conteneur }) {
    const corps = `<p>Inscrivez uniquement les quantités livrées aujourd’hui. La réception est enregistrée une fois; réessayer la même requête ne double pas le stock.</p>
      <div style="overflow-x:auto"><table class="tableau"><thead><tr><th>Produit</th><th style="text-align:right">Commandé</th><th style="text-align:right">Déjà reçu</th><th style="width:140px">Reçu maintenant</th></tr></thead>
        <tbody>${items.map((item) => `<tr data-product="${echapper(item.productId)}"><td>${echapper(item.name)}</td><td style="text-align:right">${Number(item.quantityOrdered)}</td><td style="text-align:right">${Number(item.quantityReceived)}</td>
          <td><input data-quantite-recue type="number" min="0" max="${Number(item.quantityOrdered) - Number(item.quantityReceived)}" step="1" value="0" aria-label="Quantité reçue de ${echapper(item.name)}"></td></tr>`).join('')}</tbody>
      </table></div><p class="message erreur" id="erreur-reception" hidden></p>`;
    modale({ titre: `Réception — ${bon.reference}`, corps,
      actions: [
        { cle: 'fermer', libelle: 'Retour', classe: 'secondaire', auClic: ({ fermer }) => fermer() },
        { cle: 'enregistrer', libelle: 'Enregistrer la réception', auClic: async ({ dialogue, fermer }) => {
          const lignes = [...dialogue.querySelectorAll('tbody tr[data-product]')].map((row) => ({
            productId: row.dataset.product, quantity: Number(row.querySelector('[data-quantite-recue]').value),
          })).filter((item) => Number.isInteger(item.quantity) && item.quantity > 0);
          const erreur = dialogue.querySelector('#erreur-reception');
          if (!lignes.length) { erreur.textContent = 'Saisissez au moins une quantité reçue.'; erreur.hidden = false; return; }
          const bouton = dialogue.querySelector('[data-action="enregistrer"]'); bouton.disabled = true;
          try {
            const resultat = await API.post(chemin(venueId, `purchase-orders/${encodeURIComponent(bon.id)}/recevoir`), {
              idempotencyKey: uid(), items: lignes,
            });
            fermer();
            message(resultat.duplicate ? 'Cette réception avait déjà été enregistrée; aucun stock n’a été ajouté.'
              : `Réception enregistrée : ${lignes.reduce((s,l) => s + l.quantity, 0)} unité(s) en réserve.`, 'succes');
            await vue(conteneur, etat);
          } catch (e) { erreur.textContent = e.message; erreur.hidden = false; bouton.disabled = false; }
        } },
      ],
    });
  }

  function brancherTransferts(conteneur, venueId, etat, produits, autorise, rafraichir = () => vue(conteneur, etat)) {
    if (!autorise) return;
    conteneur.querySelectorAll('[data-transferer]').forEach((bouton) => bouton.addEventListener('click', () => {
      const produit = produits.find((p) => p.product_id === bouton.dataset.transferer);
      if (!produit) return;
      modale({ titre: `Transférer — ${produit.name}`,
        corps: `<p>Stock vendable : <strong>${Number(produit.sales_quantity)}</strong> · réserve : <strong>${Number(produit.reserve_quantity)}</strong></p>
          <label class="champ"><span>Quantité à rendre disponible à la vente</span>
            <input id="quantite-transfert" type="number" min="1" max="${Number(produit.reserve_quantity)}" step="1" inputmode="numeric" value="1" required></label>
          <p class="message erreur" id="erreur-transfert" hidden></p>`,
        actions: [
          { cle: 'retour', libelle: 'Retour', classe: 'secondaire', auClic: ({ fermer }) => fermer() },
          { cle: 'confirmer', libelle: 'Transférer', auClic: async ({ dialogue, fermer }) => {
            const quantity = Number(dialogue.querySelector('#quantite-transfert').value);
            const erreur = dialogue.querySelector('#erreur-transfert');
            if (!Number.isInteger(quantity) || quantity < 1 || quantity > Number(produit.reserve_quantity)) {
              erreur.textContent = `Entrez un entier de 1 à ${Number(produit.reserve_quantity)}.`; erreur.hidden = false; return;
            }
            const boutonAction = dialogue.querySelector('[data-action="confirmer"]'); boutonAction.disabled = true;
            try {
              await API.post(chemin(venueId, `reserve/${encodeURIComponent(produit.product_id)}/transferts`), { quantity });
              fermer(); message(`${quantity} unité(s) transférée(s) vers le stock vendable.`, 'succes'); await rafraichir();
            } catch (e) { erreur.textContent = e.message; erreur.hidden = false; boutonAction.disabled = false; }
          } },
        ],
      });
    }));
  }

  async function depenses(host, etat) {
    const endpoint=chemin(etat.etablissement.id,'expenses');
    host.innerHTML=`<section class="carte"><h1>Dépenses</h1><p class="petit-texte">Les achats de stock figurent automatiquement dans le rapport après réception, à leur coût enregistré. Saisissez ici uniquement les autres dépenses.</p>
      <form data-new class="formulaire">
      <label class="champ">Nature<select name="kind"><option value="operating">Fonctionnement</option><option value="exceptional">Exceptionnelle</option></select></label><label class="champ">Catégorie<input name="category" list="categories-depenses" required maxlength="80"></label>
      <datalist id="categories-depenses"><option value="Transport"><option value="Fournitures"><option value="Emballages"><option value="Autre"></datalist>
      <label class="champ">Motif<input name="description" required maxlength="500"></label>
      <label class="champ">Bénéficiaire<input name="beneficiary" maxlength="120"></label>
      <label class="champ">Référence du Justificatif (facultative)<input name="documentReference" maxlength="200" placeholder="Ex. reçu R-104"></label>
      <label class="champ">Photo du Justificatif (facultative)<input data-document type="file" accept="image/png,image/jpeg,image/webp"></label>
      <label class="champ">Montant (FCFA)<input name="amount" type="number" required min="1" max="1000000000" step="1"></label>
      <label class="champ">Date<input name="date" type="date" required></label>
      <button class="bouton" type="submit">Enregistrer la dépense</button></form><p role="status" data-status></p></section>
      <section class="carte"><h2>Rapport par Période</h2><form data-filters class="filtres"><label>Du <input type="date" name="from"></label><label>Au <input type="date" name="to"></label><label>Catégorie <input name="category" maxlength="80"></label><label>Nature <select name="kind"><option value="">Toutes</option><option value="purchase">Achats</option><option value="operating">Fonctionnement</option><option value="exceptional">Exceptionnelle</option></select></label><button class="bouton secondaire">Filtrer</button></form><div data-result></div></section>`;
    const add=host.querySelector('[data-new]'),filter=host.querySelector('[data-filters]'),status=host.querySelector('[data-status]'),result=host.querySelector('[data-result]');
    const today=new Date().toISOString().slice(0,10); add.elements.date.value=today;
    filter.elements.from.value=`${today.slice(0,7)}-01`;filter.elements.to.value=today;
    let key=null,seq=0;
    async function load(){const id=++seq;try{const {rows,totals}=await API.get(`${endpoint}?${new URLSearchParams(new FormData(filter))}`);if(id!==seq||!host.contains(result))return;
      result.innerHTML=`<h3>Totaux par Catégorie</h3>${totals.length?`<ul>${totals.map(t=>`<li>${echapper(t.category)} : ${fcfa(t.total_xof)} (${t.count})</li>`).join('')}</ul>`:'<p>Aucune dépense pour cette période.</p>'}
      <h3>Dernières Dépenses</h3><ul>${rows.map(r=>`<li>${echapper(r.incurred_on)} · ${echapper(r.category)} · ${echapper(r.description)}${r.beneficiary?` · ${echapper(r.beneficiary)}`:''} · ${fcfa(r.amount_xof)} · ${echapper(r.actor_name)}${r.document_reference?` · Justificatif : ${echapper(r.document_reference)}`:''}${r.has_document?` · <a href="${endpoint}/${encodeURIComponent(r.id)}/document" target="_blank" rel="noopener">Voir le Justificatif</a>`:''}</li>`).join('')}</ul>`;
    }catch(e){status.textContent=e.message;}}
    filter.onsubmit=e=>{e.preventDefault();load();};add.oninput=()=>{key=null;};
    add.onsubmit=async e=>{e.preventDefault();const button=e.submitter;button.disabled=true;try{key ||= crypto.randomUUID();const photo=add.querySelector('[data-document]').files[0];const data=Object.fromEntries(new FormData(add));if(photo)data.documentImage=await API.compresser(photo,{maxCote:800,qualite:.68});await API.post(endpoint,{...data,key});add.reset();add.elements.date.value=today;key=null;status.textContent='Dépense enregistrée.';await load();}catch(e){status.textContent=e.message;}finally{button.disabled=false;}};
    host.actualiserDepenses=load;
    await load();
  }

  // Les bons courants servent au formulaire de réception; l'API relit et verrouille leurs lignes
  // avant chaque mouvement, donc les données de la vue ne sont jamais une source d'autorité.
  async function combined(host,etat){
    const p=etat.compte?.peut||{},entries=[['Vente et ruptures',p.stocks,STOCKS.vue],['Achats et réserve',p.approvisionnement,vue],['Dépenses et justificatifs',p.acheterStock,depenses]].filter(x=>x[1]);
    host.innerHTML='<h1>Stocks et Dépenses</h1><nav class="filtres" aria-label="Parcours Stocks et Dépenses"></nav><div data-stock-panel></div>';const nav=host.querySelector('nav'),wrap=host.querySelector('[data-stock-panel]');
    async function show(index){host.dataset.domaineStock=entries[index][2]===depenses?'depenses':entries[index][2]===vue?'achats':'interne';window.dispatchEvent(new Event('md-onglet-stock'));for(const [i,b] of [...nav.children].entries())b.setAttribute('aria-pressed',String(i===index));const panel=document.createElement('div');wrap.replaceChildren(panel);try{await entries[index][2](panel,etat);}catch(err){panel.textContent=err.message;}}
    host.actualiserStockVente=async(appliquer,reporter,ds)=>{
      const i=[...nav.children].findIndex(b=>b.getAttribute('aria-pressed')==='true');const render=entries[i]?.[2],avant=wrap.firstElementChild;
      if(render===depenses){if(ds.has('depenses'))await avant?.actualiserDepenses?.();return;}
      if(!render||avant?.dataset.brouillonAppro==='oui'||!ds.has(host.dataset.domaineStock))return;
      const copie=document.createElement('div');await render(copie,etat);
      if(wrap.firstElementChild!==avant||avant?.dataset.brouillonAppro==='oui')return;
      if(!appliquer()){if(host.isConnected)reporter();return;}
      if(!copie.querySelector('.message.erreur'))wrap.replaceChildren(copie);
    };
    entries.forEach(([label],i)=>{const b=document.createElement('button');b.type='button';b.className='bouton secondaire';b.textContent=label;b.onclick=()=>show(i);nav.append(b);});if(entries.length)await show(0);
  }
  return { vue, brancherTransferts, depenses, combined };
})();
