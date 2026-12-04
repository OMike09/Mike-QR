/* ============================================================================================
   STOCKS ET DÉPENSES (Point 4 — Reconstruction Complète)
   --------------------------------------------------------------------------------------------
   Sépare clairement et sans confusion :
     1. Les Achats (entrées en Réserve + Dépense liée automatiquement sans doublon) ;
     2. Le Stock en Réserve (entrepôt / arrière-boutique) ;
     3. Le Stock Mis en Vente dans « Mes Produits » (alimenté par transfert atomique depuis la Réserve) ;
     4. Les Quantités Vendues (décomptées une seule fois lors du service des commandes) ;
     5. Les Dépenses opérationnelles & Rapports par période / catégorie + Export CSV.
   ============================================================================================ */

window.STOCKS = (() => {
  'use strict';

  const { echapper, fcfa, dateHeure, message, chargement, vide, modale } = UI;

  const CATEGORIES_DEPENSES = {
    achat_stock: 'Achats de Marchandises / Boissons',
    transport: 'Transport & Livraison',
    glace: 'Glace & Froid',
    gaz: 'Gaz & Cuisine',
    electricite: 'Électricité & Eau',
    emballages: 'Emballages & Consommables',
    entretien: 'Entretien & Hygiène',
    salaires: 'Personnel & Primes',
    divers: 'Autres Charges Diverses',
  };

  async function vue(conteneur, etat) {
    const venueId = etat.etablissement?.id;
    if (!venueId) {
      conteneur.innerHTML = '<div class="message avertissement">Aucun établissement rattaché.</div>';
      return;
    }

    const peutAjuster = Boolean(etat.compte?.peut?.ajusterStock || etat.compte?.peut?.approvisionnement || etat.compte?.isOwner);
    let onglet = 'stocks';
    let donnees = null;
    let depensesData = null;
    let filtreCatDep = '';
    let filtreDebut = '';
    let filtreFin = '';

    const charger = async () => {
      conteneur.innerHTML = chargement('Chargement des stocks et des dépenses…');
      try {
        const paramsDep = new URLSearchParams();
        if (filtreCatDep) paramsDep.set('category', filtreCatDep);
        if (filtreDebut) paramsDep.set('from', `${filtreDebut}T00:00:00`);
        if (filtreFin) paramsDep.set('to', `${filtreFin}T23:59:59`);

        [donnees, depensesData] = await Promise.all([
          API.get(`/api/venues/${venueId}/stocks`),
          API.get(`/api/venues/${venueId}/expenses?${paramsDep}`),
        ]);
        dessiner();
      } catch (err) {
        conteneur.innerHTML = `<div class="message erreur">${echapper(err.message)}</div>`;
      }
    };

    const dessiner = () => {
      const kpi = donnees.kpis || {};
      const produits = donnees.products || [];
      const fournisseurs = donnees.suppliers || [];

      conteneur.innerHTML = `
        <div class="entete-page">
          <div>
            <div class="fil">${echapper(etat.etablissement?.name || '')}</div>
            <h1>Stocks et Dépenses</h1>
            <p class="petit-texte">Les achats alimentent votre <strong>Réserve</strong> et créent leur dépense liée. Le transfert vers <strong>Mes Produits</strong> déduit la réserve et alimente la vente.</p>
          </div>
          ${peutAjuster ? `<div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="bouton" type="button" id="btn-nouvel-achat">+ Enregistrer un Achat (Réserve)</button>
            <button class="bouton secondaire" type="button" id="btn-nouvelle-depense">+ Nouvelle Dépense</button>
          </div>` : ''}
        </div>

        <div class="indicatifs">
          <div class="indicatif"><div class="valeur">${Number(kpi.total_reserve_units || 0).toLocaleString('fr-FR')}</div><div class="libelle">Unités en Réserve</div><div class="detail">Stock entrepôt disponible</div></div>
          <div class="indicatif"><div class="valeur">${Number(kpi.total_sales_units || 0).toLocaleString('fr-FR')}</div><div class="libelle">En Vente (Mes Produits)</div><div class="detail">${kpi.out_of_stock_count || 0} rupture(s) · ${kpi.low_stock_count || 0} stock faible</div></div>
          <div class="indicatif"><div class="valeur">${Number(kpi.total_sold_units || 0).toLocaleString('fr-FR')}</div><div class="libelle">Quantités Vendues</div><div class="detail">Servies aux clients</div></div>
          <div class="indicatif"><div class="valeur">${fcfa(kpi.total_expenses_xof || 0)}</div><div class="libelle">Total des Dépenses</div><div class="detail">Dont ${fcfa(kpi.total_purchases_xof || 0)} d’achats</div></div>
        </div>

        <div class="carte" style="margin-bottom:14px">
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="bouton ${onglet === 'stocks' ? 'secondaire' : 'discret'} petit" type="button" data-onglet="stocks">Réserve &amp; Stock de Vente</button>
            <button class="bouton ${onglet === 'achats' ? 'secondaire' : 'discret'} petit" type="button" data-onglet="achats">Historique des Achats (${(donnees.purchases || []).length})</button>
            <button class="bouton ${onglet === 'depenses' ? 'secondaire' : 'discret'} petit" type="button" data-onglet="depenses">Dépenses &amp; Rapports</button>
            <button class="bouton ${onglet === 'journal' ? 'secondaire' : 'discret'} petit" type="button" data-onglet="journal">Journal des Mouvements</button>
          </div>
        </div>

        <div class="carte" id="zone-stocks-contenu">
          ${onglet === 'stocks' ? renduStocks(produits) : ''}
          ${onglet === 'achats' ? renduAchats(donnees.purchases || []) : ''}
          ${onglet === 'depenses' ? renduDepenses() : ''}
          ${onglet === 'journal' ? renduJournal(donnees.ledger || []) : ''}
        </div>`;

      conteneur.querySelectorAll('[data-onglet]').forEach((b) => {
        b.addEventListener('click', () => { onglet = b.dataset.onglet; dessiner(); });
      });

      conteneur.querySelector('#btn-nouvel-achat')?.addEventListener('click', () => modaleAchat(produits, fournisseurs));
      conteneur.querySelector('#btn-nouvelle-depense')?.addEventListener('click', () => modaleDepense(fournisseurs));

      conteneur.querySelectorAll('[data-transferer]').forEach((btn) => {
        const prod = produits.find((p) => String(p.id) === String(btn.dataset.transferer));
        if (prod) btn.addEventListener('click', () => modaleTransfert(prod));
      });

      conteneur.querySelectorAll('[data-ajuster]').forEach((btn) => {
        const prod = produits.find((p) => String(p.id) === String(btn.dataset.ajuster));
        if (prod) btn.addEventListener('click', () => modaleInventaire(prod));
      });

      const formFiltreDep = conteneur.querySelector('#form-filtre-depenses');
      if (formFiltreDep) {
        formFiltreDep.addEventListener('submit', (ev) => {
          ev.preventDefault();
          filtreCatDep = conteneur.querySelector('#dep-filtre-cat').value;
          filtreDebut = conteneur.querySelector('#dep-debut').value;
          filtreFin = conteneur.querySelector('#dep-fin').value;
          charger();
        });
      }
    };

    const renduStocks = (produits) => {
      if (!produits.length) {
        return vide({ titre: 'Aucun Produit Créé', texte: 'Ajoutez vos boissons et plats dans « Mes Produits » ou créez un achat pour alimenter votre réserve.' });
      }
      return `<div class="tableau-defilant"><table class="tableau">
        <thead><tr>
          <th>Produit</th><th>Catégorie</th><th>En Réserve</th><th>En Vente (Mes Produits)</th><th>Vendus</th><th>Pertes / Écarts</th><th>Actions</th>
        </tr></thead>
        <tbody>${produits.map((p) => {
          const res = Number(p.reserve_quantity || 0);
          const vte = Number(p.sales_quantity ?? p.stock_quantity ?? 0);
          const rupture = p.track_stock && vte <= 0;
          return `<tr>
            <td><strong>${echapper(p.name)}</strong><br><span class="petit-texte">${fcfa(p.price_xof)}</span></td>
            <td>${echapper(p.category_name || '—')}</td>
            <td><strong style="color:var(--accent)">${res}</strong> ${echapper(p.reserve_unit_label || 'unité(s)')}</td>
            <td>
              <strong>${p.track_stock ? vte : 'Non suivi'}</strong>
              ${rupture ? ' <span class="etiquette inactif">Rupture</span>' : ''}
            </td>
            <td>${Number(p.sold_quantity || 0)}</td>
            <td>${Number(p.loss_quantity || 0)}</td>
            <td>
              ${peutAjuster ? `<div style="display:flex;gap:6px;flex-wrap:wrap">
                <button class="bouton secondaire petit" type="button" data-transferer="${echapper(p.id)}" ${res <= 0 ? 'disabled title="Réserve vide"' : ''}>→ Vers Mes Produits</button>
                <button class="bouton discret petit" type="button" data-ajuster="${echapper(p.id)}">Inventaire / Perte</button>
              </div>` : '—'}
            </td>
          </tr>`;
        }).join('')}</tbody>
      </table></div>`;
    };

    const renduAchats = (achats) => {
      if (!achats.length) {
        return vide({ titre: 'Aucun Achat Enregistré', texte: 'Enregistrez vos achats de casiers, bouteilles, packs ou fournitures : la réserve et la dépense liée sont mises à jour automatiquement.' });
      }
      return `<div class="tableau-defilant"><table class="tableau">
        <thead><tr><th>Date</th><th>Réf.</th><th>Fournisseur</th><th>Articles Entrés en Réserve</th><th>Montant Total</th><th>Auteur</th></tr></thead>
        <tbody>${achats.map((a) => {
          const items = Array.isArray(a.items) ? a.items : [];
          return `<tr>
            <td>${dateHeure(a.purchased_at)}</td>
            <td class="mono">${echapper(a.purchase_ref)}</td>
            <td>${echapper(a.supplier_name || 'Achat direct')}</td>
            <td>${items.map((it) => `${echapper(it.label)} : <strong>+${it.totalUnits}</strong> (${it.quantity} ${echapper(it.unitLabel || '')})`).join('<br>')}</td>
            <td><strong>${fcfa(a.total_amount_xof)}</strong></td>
            <td class="petit-texte">${echapper(a.created_by_name || '—')}</td>
          </tr>`;
        }).join('')}</tbody>
      </table></div>`;
    };

    const renduDepenses = () => {
      const liste = depensesData?.expenses || [];
      const parCat = depensesData?.byCategory || [];
      const totalPeriode = Number(depensesData?.totalXof || 0);
      const paramsCsv = new URLSearchParams({ format: 'csv' });
      if (filtreCatDep) paramsCsv.set('category', filtreCatDep);
      if (filtreDebut) paramsCsv.set('from', `${filtreDebut}T00:00:00`);
      if (filtreFin) paramsCsv.set('to', `${filtreFin}T23:59:59`);

      return `
        <form id="form-filtre-depenses" class="filtres-ligne" style="margin-bottom:14px">
          <div class="champ"><label for="dep-filtre-cat">Catégorie</label>
            <select id="dep-filtre-cat"><option value="">Toutes</option>
              ${Object.entries(CATEGORIES_DEPENSES).map(([k, lbl]) => `<option value="${k}" ${filtreCatDep === k ? 'selected' : ''}>${echapper(lbl)}</option>`).join('')}
            </select></div>
          <div class="champ"><label for="dep-debut">Du</label><input type="date" id="dep-debut" value="${echapper(filtreDebut)}"></div>
          <div class="champ"><label for="dep-fin">Au</label><input type="date" id="dep-fin" value="${echapper(filtreFin)}"></div>
          <button class="bouton secondaire" type="submit">Filtrer</button>
          <a class="bouton discret" href="/api/venues/${encodeURIComponent(venueId)}/expenses/report?${paramsCsv}" target="_blank" rel="noopener">📥 Exporter CSV</a>
        </form>

        <div class="bande-total" style="margin-bottom:14px">
          <span><strong>${liste.length}</strong> dépense(s) sur la sélection</span>
          <span class="total-general">Total : ${fcfa(totalPeriode)}</span>
        </div>

        ${parCat.length ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px">
          ${parCat.map((c) => `<span class="etiquette">${echapper(CATEGORIES_DEPENSES[c.category] || c.category)} : <strong>${fcfa(c.total_xof)}</strong> (${c.count})</span>`).join('')}
        </div>` : ''}

        ${liste.length ? `<div class="tableau-defilant"><table class="tableau">
          <thead><tr><th>Date</th><th>Réf.</th><th>Catégorie</th><th>Libellé</th><th>Source</th><th>Montant</th><th>Auteur</th></tr></thead>
          <tbody>${liste.map((e) => `<tr>
            <td>${dateHeure(e.spent_at)}</td>
            <td class="mono">${echapper(e.expense_ref)}</td>
            <td>${echapper(CATEGORIES_DEPENSES[e.category] || e.category)}</td>
            <td><strong>${echapper(e.title)}</strong>${e.note ? `<br><span class="petit-texte">${echapper(e.note)}</span>` : ''}</td>
            <td>${e.linked_purchase_id ? '<span class="etiquette actif">Liée à un Achat</span>' : '<span class="etiquette">Charge directe</span>'}</td>
            <td><strong>${fcfa(e.amount_xof)}</strong></td>
            <td class="petit-texte">${echapper(e.created_by_name || '—')}</td>
          </tr>`).join('')}</tbody>
        </table></div>` : vide({ titre: 'Aucune Dépense sur cette Période', texte: 'Les achats de stock et les charges enregistrées apparaîtront ici.' })}`;
    };

    const renduJournal = (lignes) => {
      if (!lignes.length) {
        return vide({ titre: 'Aucun Mouvement', texte: 'Tous les achats, transferts réserve → vente, ventes et inventaires sont tracés ici.' });
      }
      return `<div class="tableau-defilant"><table class="tableau">
        <thead><tr><th>Date</th><th>Produit</th><th>Opération</th><th>Réserve (Avant → Après)</th><th>Vente (Avant → Après)</th><th>Motif / Détail</th><th>Auteur</th></tr></thead>
        <tbody>${lignes.map((l) => `<tr>
          <td>${dateHeure(l.created_at)}</td>
          <td><strong>${echapper(l.product_name || '—')}</strong></td>
          <td class="mono">${echapper(l.movement_type)}</td>
          <td>${l.before_reserve ?? 0} → <strong>${l.after_reserve ?? 0}</strong> (${l.delta_reserve >= 0 ? `+${l.delta_reserve}` : l.delta_reserve})</td>
          <td>${l.before_sales ?? 0} → <strong>${l.after_sales ?? 0}</strong> (${l.delta_sales >= 0 ? `+${l.delta_sales}` : l.delta_sales})</td>
          <td class="petit-texte">${echapper(l.reason || '—')}</td>
          <td class="petit-texte">${echapper(l.actor_name || '—')}</td>
        </tr>`).join('')}</tbody>
      </table></div>`;
    };

    const modaleTransfert = (prod) => {
      const maxRes = Number(prod.reserve_quantity || 0);
      modale({
        titre: `Transférer vers « Mes Produits » — ${prod.name}`,
        taille: '480px',
        corps: `
          <p class="petit-texte">Ce transfert déduit immédiatement votre <strong>Réserve</strong> et augmente d’autant la quantité disponible à la vente dans <strong>Mes Produits</strong>.</p>
          <div class="ligne-detail"><span>Disponible en Réserve</span><strong>${maxRes}</strong></div>
          <div class="ligne-detail"><span>Actuellement en Vente</span><strong>${Number(prod.sales_quantity ?? prod.stock_quantity ?? 0)}</strong></div>
          <div class="champ" style="margin-top:10px">
            <label for="tr-qte">Quantité à Transférer vers la Vente *</label>
            <input type="number" id="tr-qte" min="1" max="${maxRes}" step="1" value="${Math.min(10, maxRes)}">
          </div>
          <div class="champ">
            <label for="tr-note">Observation (facultative)</label>
            <input type="text" id="tr-note" maxlength="160" placeholder="Ex. Mise au frais comptoir du soir">
          </div>
          <div class="message erreur" id="tr-err" hidden></div>`,
        actions: [
          { cle: 'annuler', libelle: 'Annuler', classe: 'secondaire', auClic: ({ fermer }) => fermer() },
          {
            cle: 'valider',
            libelle: 'Transférer vers Mes Produits',
            auClic: async ({ dialogue: d, fermer }) => {
              const err = d.querySelector('#tr-err');
              err.hidden = true;
              const qte = Number(d.querySelector('#tr-qte').value);
              try {
                const res = await API.post(`/api/venues/${venueId}/stocks/transfer-to-sales`, {
                  productId: prod.id,
                  quantity: qte,
                  reason: d.querySelector('#tr-note').value.trim(),
                });
                fermer();
                message(`Transfert effectué : Réserve = ${res.afterReserve}, En vente = ${res.afterSales}.`, 'succes');
                await charger();
              } catch (e) {
                err.textContent = e.message; err.hidden = false;
              }
            },
          },
        ],
      });
    };

    const modaleAchat = (produits, fournisseurs) => {
      const { dialogue } = modale({
        titre: 'Enregistrer un Achat (Entrée en Réserve + Dépense Liée)',
        taille: '640px',
        corps: `
          <p class="petit-texte">L’achat incrémente la <strong>Réserve</strong> et enregistre automatiquement une dépense unique liée (aucune double saisie).</p>
          <div class="grille-deux">
            <div class="champ"><label for="ac-prod">Produit rattaché (ou nouveau)</label>
              <select id="ac-prod">
                <option value="">— Saisir un article libre / fourniture —</option>
                ${produits.map((p) => `<option value="${echapper(p.id)}" data-nom="${echapper(p.name)}">${echapper(p.name)} (Réserve : ${p.reserve_quantity || 0})</option>`).join('')}
              </select>
            </div>
            <div class="champ"><label for="ac-libelle">Désignation de l’Article *</label>
              <input type="text" id="ac-libelle" maxlength="120" placeholder="Ex. Casier Beaufort 24 bouteilles">
            </div>
          </div>
          <div class="grille-deux">
            <div class="champ"><label for="ac-cat">Type d’Article</label>
              <select id="ac-cat">
                <option value="boissons">Boissons</option>
                <option value="casiers">Casiers</option>
                <option value="bouteilles">Bouteilles</option>
                <option value="packs">Packs</option>
                <option value="emballages">Emballages</option>
                <option value="fournitures">Fournitures / Divers</option>
              </select>
            </div>
            <div class="champ"><label for="ac-fourn">Fournisseur (facultatif)</label>
              <select id="ac-fourn">
                <option value="">Achat comptant / Autre fournisseur</option>
                ${fournisseurs.map((s) => `<option value="${echapper(s.id)}" data-nom="${echapper(s.company_name)}">${echapper(s.company_name)}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="grille-deux">
            <div class="champ"><label for="ac-qte">Nombre de Casiers / Packs / Unités *</label>
              <input type="number" id="ac-qte" min="1" step="1" value="1">
            </div>
            <div class="champ"><label for="ac-par-pack">Unités par Casier / Pack (1 si à l’unité)</label>
              <input type="number" id="ac-par-pack" min="1" step="1" value="1">
            </div>
          </div>
          <div class="grille-deux">
            <div class="champ"><label for="ac-cout">Coût Total de l’Achat (FCFA) *</label>
              <input type="number" id="ac-cout" min="0" step="50" placeholder="25000">
            </div>
            <div class="champ"><label for="ac-facture">N° Facture / Reçu (facultatif)</label>
              <input type="text" id="ac-facture" maxlength="80" placeholder="FAC-2026-01">
            </div>
          </div>
          <div class="message erreur" id="ac-err" hidden></div>`,
        actions: [
          { cle: 'annuler', libelle: 'Annuler', classe: 'secondaire', auClic: ({ fermer }) => fermer() },
          {
            cle: 'valider',
            libelle: 'Enregistrer en Réserve',
            auClic: async ({ dialogue: d, fermer }) => {
              const err = d.querySelector('#ac-err');
              err.hidden = true;
              const prodId = d.querySelector('#ac-prod').value || null;
              const nomSaisi = d.querySelector('#ac-libelle').value.trim();
              const qte = Number(d.querySelector('#ac-qte').value);
              const parPack = Math.max(1, Number(d.querySelector('#ac-par-pack').value) || 1);
              const coutTotal = Number(d.querySelector('#ac-cout').value || 0);
              const supSel = d.querySelector('#ac-fourn');
              const supplierId = supSel.value || null;
              const supplierName = supSel.selectedOptions[0]?.dataset?.nom || null;

              if (!prodId && nomSaisi.length < 2) {
                err.textContent = 'Choisissez un produit ou indiquez sa désignation.'; err.hidden = false; return;
              }
              try {
                await API.post(`/api/venues/${venueId}/stocks/purchases`, {
                  supplierId,
                  supplierName,
                  invoiceRef: d.querySelector('#ac-facture').value.trim() || null,
                  items: [{
                    productId: prodId,
                    label: nomSaisi || d.querySelector('#ac-prod').selectedOptions[0]?.dataset?.nom || 'Article',
                    itemCategory: d.querySelector('#ac-cat').value,
                    unitLabel: parPack > 1 ? `lot(s) de ${parPack}` : 'unité(s)',
                    quantity: qte,
                    unitsPerPack: parPack,
                    lineTotalXof: coutTotal,
                  }],
                });
                fermer();
                message('Achat enregistré en Réserve et dépense automatiquement liée !', 'succes');
                await charger();
              } catch (e) {
                err.textContent = e.message; err.hidden = false;
              }
            },
          },
        ],
      });

      const selProd = dialogue.querySelector('#ac-prod');
      selProd.addEventListener('change', () => {
        const nom = selProd.selectedOptions[0]?.dataset?.nom || '';
        if (nom && !dialogue.querySelector('#ac-libelle').value) {
          dialogue.querySelector('#ac-libelle').value = nom;
        }
      });
    };

    const modaleInventaire = (prod) => {
      modale({
        titre: `Inventaire Physique / Ajustement — ${prod.name}`,
        taille: '500px',
        corps: `
          <div class="champ"><label for="inv-cible">Emplacement Concerné</label>
            <select id="inv-cible">
              <option value="sales">Stock en Vente (actuel : ${Number(prod.sales_quantity ?? prod.stock_quantity ?? 0)})</option>
              <option value="reserve">Stock en Réserve (actuel : ${Number(prod.reserve_quantity || 0)})</option>
            </select>
          </div>
          <div class="grille-deux">
            <div class="champ"><label for="inv-type">Nature de l’Écart</label>
              <select id="inv-type">
                <option value="inventory">Comptage d’Inventaire Physique</option>
                <option value="breakage">Casse</option>
                <option value="loss">Perte / Manquant</option>
                <option value="expiry">Péremption</option>
              </select>
            </div>
            <div class="champ"><label for="inv-qte">Nouvelle Quantité Réelle Comptée *</label>
              <input type="number" id="inv-qte" min="0" step="1" value="${Number(prod.sales_quantity ?? prod.stock_quantity ?? 0)}">
            </div>
          </div>
          <div class="champ">
            <label for="inv-motif">Motif Obligatoire (Audit) *</label>
            <input type="text" id="inv-motif" maxlength="240" placeholder="Ex. Inventaire de clôture hebdomadaire / 2 bouteilles cassées">
          </div>
          <div class="message erreur" id="inv-err" hidden></div>`,
        actions: [
          { cle: 'annuler', libelle: 'Annuler', classe: 'secondaire', auClic: ({ fermer }) => fermer() },
          {
            cle: 'valider',
            libelle: 'Valider l’Ajustement',
            auClic: async ({ dialogue: d, fermer }) => {
              const err = d.querySelector('#inv-err');
              err.hidden = true;
              try {
                await API.post(`/api/venues/${venueId}/stocks/inventory-adjustment`, {
                  productId: prod.id,
                  target: d.querySelector('#inv-cible').value,
                  adjustmentType: d.querySelector('#inv-type').value,
                  newQuantity: Number(d.querySelector('#inv-qte').value),
                  reason: d.querySelector('#inv-motif').value.trim(),
                });
                fermer();
                message('Ajustement d’inventaire enregistré et tracé dans le journal.', 'succes');
                await charger();
              } catch (e) {
                err.textContent = e.message; err.hidden = false;
              }
            },
          },
        ],
      });
    };

    const modaleDepense = (fournisseurs) => {
      modale({
        titre: 'Enregistrer une Dépense Opérationnelle',
        taille: '520px',
        corps: `
          <div class="grille-deux">
            <div class="champ"><label for="dp-cat">Catégorie *</label>
              <select id="dp-cat">
                ${Object.entries(CATEGORIES_DEPENSES).filter(([k]) => k !== 'achat_stock').map(([k, lbl]) => `<option value="${k}">${echapper(lbl)}</option>`).join('')}
              </select>
            </div>
            <div class="champ"><label for="dp-montant">Montant (FCFA) *</label>
              <input type="number" id="dp-montant" min="1" step="50" placeholder="5000">
            </div>
          </div>
          <div class="champ"><label for="dp-titre">Libellé de la Dépense *</label>
            <input type="text" id="dp-titre" maxlength="160" placeholder="Ex. Achat de barres de glace, Recharge bouteille de gaz…">
          </div>
          <div class="grille-deux">
            <div class="champ"><label for="dp-moyen">Moyen de Règlement</label>
              <select id="dp-moyen">
                <option value="cash">Espèces</option>
                <option value="mobile_money">Mobile Money</option>
                <option value="transfer">Virement</option>
              </select>
            </div>
            <div class="champ"><label for="dp-fourn">Bénéficiaire / Fournisseur</label>
              <select id="dp-fourn">
                <option value="">Autre bénéficiaire</option>
                ${fournisseurs.map((s) => `<option value="${echapper(s.id)}" data-nom="${echapper(s.company_name)}">${echapper(s.company_name)}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="champ"><label for="dp-note">Note / Référence justificatif</label>
            <input type="text" id="dp-note" maxlength="240" placeholder="Reçu n°…">
          </div>
          <div class="message erreur" id="dp-err" hidden></div>`,
        actions: [
          { cle: 'annuler', libelle: 'Annuler', classe: 'secondaire', auClic: ({ fermer }) => fermer() },
          {
            cle: 'valider',
            libelle: 'Enregistrer la Dépense',
            auClic: async ({ dialogue: d, fermer }) => {
              const err = d.querySelector('#dp-err');
              err.hidden = true;
              const supSel = d.querySelector('#dp-fourn');
              try {
                await API.post(`/api/venues/${venueId}/expenses`, {
                  category: d.querySelector('#dp-cat').value,
                  amountXof: Number(d.querySelector('#dp-montant').value),
                  title: d.querySelector('#dp-titre').value.trim(),
                  paymentMethod: d.querySelector('#dp-moyen').value,
                  supplierId: supSel.value || null,
                  supplierName: supSel.selectedOptions[0]?.dataset?.nom || null,
                  note: d.querySelector('#dp-note').value.trim() || null,
                });
                fermer();
                onglet = 'depenses';
                message('Dépense enregistrée avec succès.', 'succes');
                await charger();
              } catch (e) {
                err.textContent = e.message; err.hidden = false;
              }
            },
          },
        ],
      });
    };

    await charger();
  }

  return { vue };
})();
