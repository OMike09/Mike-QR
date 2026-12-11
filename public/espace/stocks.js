/* STOCKS (phase 6.5, point 5) — côté marchand.
   Ce que l'écran montre : quantités restantes, unités vendues, ruptures, meilleures ventes, et
   l'historique complet des mouvements d'un produit. Ce qu'il permet : réapprovisionner, corriger
   avec un motif, et choisir ce que le CLIENT voit (« Disponible / Indisponible » ou la quantité
   exacte). Aucun chiffre n'est calculé ici : tout vient du serveur, qui s'appuie sur les mouvements. */

window.STOCKS = (() => {
  'use strict';

  const { echapper, message, chargement, modale, demanderMotif, fcfa } = UI;

  const RAISONS = {
    order: { libelle: 'Vente', classe: 'info' },
    cancel: { libelle: 'Annulation (restitution)', classe: 'avertissement' },
    restock: { libelle: 'Réapprovisionnement', classe: 'succes' },
    adjustment: { libelle: 'Correction', classe: 'info' },
    loss: { libelle: 'Perte / casse', classe: 'erreur' },
  };

  function badgeStock(produit) {
    if (!produit.track_stock) return '<span class="etiquette">Suivi désactivé</span>';
    const reste = Number(produit.stock_quantity);
    if (reste <= 0) return '<span class="etiquette erreur">Rupture de stock</span>';
    if (reste <= 5) return `<span class="etiquette avertissement">${reste} restant(s)</span>`;
    return `<span class="etiquette succes">${reste} en stock</span>`;
  }

  async function vue(conteneur, etat, initial=null) {
    const id = etat.etablissement && etat.etablissement.id;
    if (!id) { conteneur.innerHTML = `<div class="carte">${UI.vide({ titre: 'Aucun établissement', texte: 'Aucun établissement rattaché.' })}</div>`; return; }
    if(!initial)conteneur.innerHTML = chargement('Lecture des stocks…');

    const lire=()=>Promise.all([
      API.get(`/api/venues/${id}/stocks`),
      API.get('/api/merchant/venue').then(x=>({stock_display:x.stock_display})).catch(()=>({stock_display:'disponible'})),
    ]);
    let donnees,reglages;
    try {
      [donnees,reglages]=initial||await lire();
    } catch (erreur) {
      conteneur.innerHTML = `<div class="carte"><div class="message erreur">${echapper(erreur.message)}</div></div>`;
      return;
    }
    const peutAjuster = Boolean(etat.compte?.peut?.ajusterStock);
    const { resume, produits, ruptures, meilleuresVentes } = donnees;
    const affichage = (reglages && (reglages.stock_display || reglages.stockDisplay)) || 'disponible';

    const lignes = produits.map((p) => `
      <tr data-produit="${echapper(p.id)}">
        <td><strong>${echapper(p.name)}</strong>
          <div class="petit-texte">${echapper(p.categorie || 'Sans catégorie')}${p.price_xof ? ` · ${fcfa(p.price_xof)}` : ''}</div></td>
        <td style="text-align:right">${p.track_stock ? Number(p.vendus) : '—'}</td>
        <td style="text-align:right">${p.track_stock ? Number(p.stock_quantity) : '—'}</td>
        <td>${badgeStock(p)}</td>
        <td style="text-align:right">
          ${peutAjuster ? `<button class="bouton secondaire petit" type="button" data-ajouter="${echapper(p.id)}">Réapprovisionner</button>
          <button class="bouton discret petit" type="button" data-historique="${echapper(p.id)}">Historique</button>` : ''}
        </td>
      </tr>`).join('');

    conteneur.innerHTML = `
      ${resume.ruptures ? `<div class="message avertissement" role="status">
        <strong>${resume.ruptures} produit(s) en rupture de stock.</strong> Ils restent visibles au menu, marqués
        « Rupture de stock », et ne peuvent pas être commandés.</div>` : ''}
      <div class="grille-cartes">
        <div class="carte stat"><div class="valeur">${resume.suivis}</div><div class="libelle">Produits suivis</div></div>
        <div class="carte stat"><div class="valeur">${resume.unitesVendues}</div><div class="libelle">Unités vendues</div></div>
        <div class="carte stat"><div class="valeur">${resume.unitesRestantes}</div><div class="libelle">Unités restantes</div></div>
        <div class="carte stat"><div class="valeur">${resume.ruptures}</div><div class="libelle">En rupture</div></div>
      </div>

      <div class="carte">
        <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:center">
          <h2 style="margin:0">Ce que vos clients voient</h2>
          <div style="display:flex;gap:8px">
            <button class="bouton ${affichage === 'disponible' ? '' : 'secondaire'} petit" type="button" data-affichage="disponible">
              « Disponible / Indisponible »</button>
            <button class="bouton ${affichage === 'exact' ? '' : 'secondaire'} petit" type="button" data-affichage="exact">
              Quantité exacte</button>
          </div>
        </div>
        <p class="petit-texte" style="margin:10px 0 0">
          ${affichage === 'exact'
            ? 'Vos clients voient le nombre exact d’unités restantes.'
            : 'Vos clients savent seulement si le produit est disponible. Le chiffre reste privé.'}
          Dans les deux cas, un produit à zéro est marqué « Rupture de stock » et n’est pas commandable.
        </p>
      </div>

      ${meilleuresVentes.length ? `<div class="carte">
        <h2 style="margin-top:0">Meilleures ventes</h2>
        <ol class="petit-texte" style="margin:8px 0 0 18px;line-height:1.8">
          ${meilleuresVentes.map((v) => `<li>${echapper(v.name)} — <strong>${v.vendus}</strong> vendu(s), ${v.restant} restant(s)</li>`).join('')}
        </ol></div>` : ''}

      <div class="carte">
        <h2 style="margin-top:0">Tous les produits</h2>
        <div style="overflow-x:auto">
          <table class="tableau">
            <thead><tr><th>Produit</th><th style="text-align:right">Vendus</th><th style="text-align:right">Restants</th>
              <th>État</th><th></th></tr></thead>
            <tbody>${lignes || '<tr><td colspan="5" class="petit-texte">Aucun produit dans cet établissement.</td></tr>'}</tbody>
          </table>
        </div>
      </div>
      ${ruptures.length ? `<div class="carte">
        <h2 style="margin-top:0">Ruptures de stock</h2>
        <p class="petit-texte">Ces produits apparaissent « Rupture de stock » au menu et ne sont pas commandables.</p>
        <ul class="petit-texte" style="margin:8px 0 0 18px;line-height:1.7">
          ${ruptures.map((r) => `<li>${echapper(r.name)}</li>`).join('')}
        </ul></div>` : ''}
      <p class="petit-texte">Rappel : une commande annulée ou refusée RESTITUE automatiquement le stock. Rien n’est déduit définitivement.</p>`;

    // ------------------------------------------------------------ changement d'affichage client
    conteneur.querySelectorAll('[data-affichage]').forEach((bouton) => {
      bouton.addEventListener('click', async () => {
        const mode = bouton.dataset.affichage;
        if (mode === affichage) return;
        try {
          await API.patch('/api/merchant/venue', { stockDisplay: mode });
          message(mode === 'exact' ? 'Vos clients voient désormais la quantité exacte.' : 'Vos clients voient désormais seulement la disponibilité.', 'succes');
          await vue(conteneur, etat);
        } catch (erreur) { message(erreur.message, 'erreur'); }
      });
    });

    // ------------------------------------------------------------ réapprovisionnement / correction
    conteneur.querySelectorAll('[data-ajouter]').forEach((bouton) => {
      bouton.addEventListener('click', () => {
        const produit = produits.find((p) => p.id === bouton.dataset.ajouter);
        ouvrirAjustement({ id, produit, conteneur, etat });
      });
    });

    // ------------------------------------------------------------ historique
    conteneur.querySelectorAll('[data-historique]').forEach((bouton) => {
      bouton.addEventListener('click', async () => {
        try {
          const detail = await API.get(`/api/venues/${id}/stocks/${bouton.dataset.historique}`);
          const mouvements = detail.mouvements || [];
          modale({
            titre: `Historique — ${detail.produit.name}`,
            // Le tableau contient maintenant sept champs d’audit : lui donner de la largeur évite
            // de rendre invisibles l’auteur et le motif sur un écran de bureau.
            taille: 'min(1120px, calc(100vw - 24px))',
            largeurMax: 'min(1120px, calc(100vw - 24px))',
            corps: `<p class="petit-texte">Stock actuel : <strong>${detail.produit.stock_quantity}</strong>. `
              + `Chaque ligne est un mouvement enregistré, avec son auteur.</p>
              <div style="overflow-x:auto;margin-top:10px"><table class="tableau">
                <thead><tr><th>Date</th><th>Mouvement</th><th>Avant → après</th><th style="text-align:right">Variation</th>
                  <th>Motif</th><th>Commande</th><th>Auteur</th></tr></thead>
                <tbody>${mouvements.length ? mouvements.map((m) => `<tr>
                  <td class="petit-texte">${echapper(UI.dateHeure(m.created_at))}</td>
                  <td><span class="etiquette ${(RAISONS[m.reason] || {}).classe || ''}">${echapper((RAISONS[m.reason] || {}).libelle || m.reason)}</span></td>
                  <td style="white-space:nowrap">${m.quantite_avant == null ? '—' : Number(m.quantite_avant)} → ${m.quantite_apres == null ? '—' : Number(m.quantite_apres)}</td>
                  <td style="text-align:right">${Number(m.delta) > 0 ? '+' : ''}${Number(m.delta)}</td>
                  <td class="petit-texte">${echapper(m.motif || '—')}</td>
                  <td class="petit-texte">${echapper(m.commande || '—')}</td>
                  <td class="petit-texte">${echapper(m.auteur || 'Système')}</td>
                </tr>`).join('') : '<tr><td colspan="7" class="petit-texte">Aucun mouvement enregistré : le stock n’a jamais bougé.</td></tr>'}</tbody>
              </table></div>`,
            actions: [{ cle: 'fermer', libelle: 'Fermer', classe: 'secondaire', auClic: ({ fermer }) => fermer() }],
          });
        } catch (erreur) { message(erreur.message, 'erreur'); }
      });
    });
    window.SuiviVue?.lancer({anchor:conteneur.querySelector('[data-affichage]'),root:conteneur,lire,initial:[donnees,reglages],afficher:next=>vue(conteneur,etat,next)});
  }

  /** Formulaire d'ajustement : entrée simple, ou sortie motivée (casse, perte, inventaire). */
  function ouvrirAjustement({ id, produit, conteneur, etat }) {
    const { dialogue, fermer } = modale({
      titre: `Stock — ${produit.name}`,
      corps: `<p class="petit-texte">Stock actuel : <strong>${produit.stock_quantity}</strong>. `
        + `Le nouveau stock sera calculé et enregistré avec son motif.</p>
        <div class="champ"><label for="stock-delta">Quantité à ajouter (ou à retirer, avec un signe −)</label>
          <input id="stock-delta" type="number" step="1" inputmode="numeric" placeholder="Ex. 24">
          <span class="erreur-champ" id="stock-erreur" hidden></span></div>
        <div class="champ"><label for="stock-motif">Motif (obligatoire pour un retrait)</label>
          <input id="stock-motif" type="text" maxlength="200" placeholder="Ex. : livraison du fournisseur, casse, inventaire"></div>`,
      actions: [
        { cle: 'annuler', libelle: 'Annuler', classe: 'secondaire', auClic: ({ fermer: f }) => f() },
        { cle: 'valider', libelle: 'Enregistrer', auClic: async ({ dialogue: d, fermer: f }) => {
          const delta = Number(d.querySelector('#stock-delta').value);
          const motif = d.querySelector('#stock-motif').value.trim();
          const erreur = d.querySelector('#stock-erreur');
          if (!Number.isInteger(delta) || delta === 0) { erreur.textContent = 'Indiquez une quantité entière, différente de zéro.'; erreur.hidden = false; return; }
          if (delta < 0 && motif.length < 3) { erreur.textContent = 'Un retrait doit être motivé (casse, perte, inventaire…).'; erreur.hidden = false; return; }
          try {
            await API.post(`/api/venues/${id}/stocks/${produit.id}`, { delta, motif });
            f();
            message(`Stock mis à jour : ${produit.name}.`, 'succes');
            await vue(conteneur, etat);
          } catch (e) { erreur.textContent = e.message; erreur.hidden = false; }
        } },
      ],
    });
    dialogue.querySelector('#stock-delta').focus();
    return fermer;
  }

  return { vue };
})();
