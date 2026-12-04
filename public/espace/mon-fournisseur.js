/* ============================================================================================
   MON FOURNISSEUR & OFFRES D’APPROVISIONNEMENT (Point 5) — Espace Marchand
   --------------------------------------------------------------------------------------------
   Fonctionnalités reliées au serveur :
     • Liste des Fournisseurs partenaires rattachés par l'Administration ;
     • Autorisation explicite par établissement (« Partager mon Stock Restant avec ce Fournisseur ») ;
     • Raccourci direct de messagerie temps réel avec le Fournisseur ;
     • Validation de réception des livraisons → incrémente la Réserve + Dépense liée + KPIs Fournisseur ;
     • Cycle complet des Offres d’Approvisionnement :
       Brouillon → Publiée → Réponses reçues → Offre retenue → Livraison en cours → Livrée / Clôturée / Annulée.
   ============================================================================================ */

window.MON_FOURNISSEUR = (() => {
  'use strict';

  const { echapper, fcfa, dateHeure, message, chargement, vide, modale } = UI;

  const LIBELLES_OFFRE = {
    Brouillon: 'Brouillon',
    Publiee: 'Publiée',
    Reponses_recues: 'Réponses reçues',
    Offre_retenue: 'Offre retenue',
    Livraison_en_cours: 'Livraison en cours',
    Livree: 'Livrée',
    Cloturee: 'Clôturée',
    Annulee: 'Annulée',
  };

  async function vue(conteneur, etat) {
    const venueId = etat.etablissement?.id;
    if (!venueId) {
      conteneur.innerHTML = '<div class="message avertissement">Aucun établissement rattaché.</div>';
      return;
    }

    let onglet = 'fournisseurs';
    let donnees = null;
    let produitsCarte = [];

    const charger = async () => {
      conteneur.innerHTML = chargement('Chargement de vos fournisseurs et approvisionnements…');
      try {
        const [mf, st] = await Promise.all([
          API.get(`/api/venues/${venueId}/mon-fournisseur`),
          API.get(`/api/venues/${venueId}/stocks`).catch(() => ({ products: [] })),
        ]);
        donnees = mf;
        produitsCarte = st.products || [];
        dessiner();
      } catch (err) {
        conteneur.innerHTML = `<div class="message erreur">${echapper(err.message)}</div>`;
      }
    };

    const dessiner = () => {
      const fournisseurs = donnees.suppliers || [];
      const appels = donnees.tenders || [];
      const livraisons = donnees.deliveries || [];
      const enCours = livraisons.filter((d) => d.status === 'in_delivery');

      conteneur.innerHTML = `
        <div class="entete-page">
          <div>
            <div class="fil">${echapper(etat.etablissement?.name || '')}</div>
            <h1>Mon Fournisseur</h1>
            <p class="petit-texte">Pilotez vos fournisseurs rattachés, validez vos réceptions en réserve et publiez vos offres d’approvisionnement.</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="bouton" type="button" id="btn-nouvel-appel">+ Publier une Offre d’Approvisionnement</button>
          </div>
        </div>

        <div class="indicatifs">
          <div class="indicatif"><div class="valeur">${fournisseurs.length}</div><div class="libelle">Fournisseurs Rattachés</div></div>
          <div class="indicatif"><div class="valeur">${enCours.length}</div><div class="libelle">Livraisons à Réceptionner</div></div>
          <div class="indicatif"><div class="valeur">${appels.filter((t) => !['Cloturee', 'Annulee'].includes(t.status)).length}</div><div class="libelle">Offres d’Approvisionnement</div></div>
          <div class="indicatif"><div class="valeur">${livraisons.filter((d) => d.status === 'delivered').length}</div><div class="libelle">Livraisons Réceptionnées</div></div>
        </div>

        <div class="carte" style="margin-bottom:14px">
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="bouton ${onglet === 'fournisseurs' ? 'secondaire' : 'discret'} petit" type="button" data-onglet="fournisseurs">Fournisseurs Rattachés (${fournisseurs.length})</button>
            <button class="bouton ${onglet === 'livraisons' ? 'secondaire' : 'discret'} petit" type="button" data-onglet="livraisons">Livraisons &amp; Réceptions (${livraisons.length})</button>
            <button class="bouton ${onglet === 'offres' ? 'secondaire' : 'discret'} petit" type="button" data-onglet="offres">Offres d’Approvisionnement (${appels.length})</button>
          </div>
        </div>

        <div class="carte">
          ${onglet === 'fournisseurs' ? renduFournisseurs(fournisseurs) : ''}
          ${onglet === 'livraisons' ? renduLivraisons(livraisons) : ''}
          ${onglet === 'offres' ? renduOffres(appels) : ''}
        </div>`;

      conteneur.querySelectorAll('[data-onglet]').forEach((b) => {
        b.addEventListener('click', () => { onglet = b.dataset.onglet; dessiner(); });
      });

      conteneur.querySelector('#btn-nouvel-appel').addEventListener('click', () => modaleNouvelleOffre());

      conteneur.querySelectorAll('[data-partage-stock]').forEach((chk) => {
        chk.addEventListener('change', async () => {
          chk.disabled = true;
          try {
            await API.patch(`/api/venues/${venueId}/mon-fournisseur/${chk.dataset.partageStock}/settings`, {
              shareStock: chk.checked,
            });
            message(
              chk.checked
                ? 'Ce fournisseur peut désormais consulter vos quantités restantes autorisées.'
                : 'Le partage du stock restant avec ce fournisseur est désactivé.',
              'succes'
            );
          } catch (err) {
            chk.checked = !chk.checked;
            message(err.message, 'erreur');
          } finally {
            chk.disabled = false;
          }
        });
      });

      conteneur.querySelectorAll('[data-msg-fourn]').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (window.MESSAGES_ESPACE) window.MESSAGES_ESPACE.ouvrirConversationAvec(btn.dataset.msgFourn);
        });
      });

      conteneur.querySelectorAll('[data-confirmer-livraison]').forEach((btn) => {
        const liv = livraisons.find((d) => String(d.id) === String(btn.dataset.confirmerLivraison));
        if (liv) btn.addEventListener('click', () => modaleReceptionLivraison(liv));
      });

      conteneur.querySelectorAll('[data-publier-offre]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            await API.post(`/api/venues/${venueId}/mon-fournisseur/tenders/${btn.dataset.publierOffre}/status`, { status: 'Publiee' });
            message('Offre d’approvisionnement publiée auprès des fournisseurs !', 'succes');
            await charger();
          } catch (err) { message(err.message, 'erreur'); }
        });
      });

      conteneur.querySelectorAll('[data-annuler-offre]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            await API.post(`/api/venues/${venueId}/mon-fournisseur/tenders/${btn.dataset.annulerOffre}/status`, { status: 'Annulee' });
            message('Offre d’approvisionnement annulée.', 'info');
            await charger();
          } catch (err) { message(err.message, 'erreur'); }
        });
      });

      conteneur.querySelectorAll('[data-retenir-reponse]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          try {
            await API.post(
              `/api/venues/${venueId}/mon-fournisseur/tenders/${btn.dataset.tender}/bids/${btn.dataset.retenirReponse}/select`,
              {}
            );
            message('Proposition fournisseur retenue ! Une livraison en attente de réception a été créée.', 'succes');
            onglet = 'livraisons';
            await charger();
          } catch (err) {
            message(err.message, 'erreur');
            btn.disabled = false;
          }
        });
      });
    };

    const renduFournisseurs = (fournisseurs) => {
      if (!fournisseurs.length) {
        return vide({
          titre: 'Aucun Fournisseur Rattaché',
          texte: 'Demandez à l’Administration Générale de rattacher vos fournisseurs habituels à votre établissement.',
        });
      }
      return `<div class="liste">${fournisseurs.map((s) => `
        <article class="ligne" style="padding:14px;border:1px solid var(--bord);border-radius:12px;margin-bottom:10px;align-items:flex-start">
          <div style="flex:1;min-width:0">
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
              <strong style="font-size:1.05rem">${echapper(s.company_name)}</strong>
              <span class="etiquette actif">${echapper(s.zone || s.city || 'Partenaire')}</span>
            </div>
            <div class="petit-texte" style="margin-top:4px">
              Contact : ${echapper(s.contact_name || s.display_name)} · Tél : ${echapper(s.phone || '—')} · ${echapper(s.deliveries_count || 0)} livraison(s) validée(s)
            </div>
            <label class="interrupteur" style="margin-top:10px;display:inline-flex;gap:8px;align-items:center">
              <input type="checkbox" data-partage-stock="${echapper(s.id)}" ${s.share_stock ? 'checked' : ''}>
              <span class="petit-texte"><strong>Autoriser ce fournisseur à voir mon stock restant</strong> (uniquement les quantités, jamais vos ventes ni votre caisse)</span>
            </label>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="bouton secondaire petit" type="button" data-msg-fourn="${echapper(s.user_id)}">💬 Écrire un Message</button>
          </div>
        </article>`).join('')}</div>`;
    };

    const renduLivraisons = (livraisons) => {
      if (!livraisons.length) {
        return vide({ titre: 'Aucune Livraison', texte: 'Les livraisons expédiées par vos fournisseurs ou issues d’une offre retenue apparaissent ici.' });
      }
      return `<div class="tableau-defilant"><table class="tableau">
        <thead><tr><th>Réf.</th><th>Fournisseur</th><th>Articles</th><th>Montant</th><th>Statut</th><th>Action</th></tr></thead>
        <tbody>${livraisons.map((d) => {
          const items = Array.isArray(d.items) ? d.items : [];
          return `<tr>
            <td class="mono"><strong>${echapper(d.delivery_ref)}</strong><br><span class="petit-texte">${dateHeure(d.created_at)}</span></td>
            <td>${echapper(d.company_name || '—')}</td>
            <td>${items.map((it) => `${echapper(it.label)} : <strong>${it.quantity}</strong> ${echapper(it.unitLabel || '')}`).join('<br>')}</td>
            <td><strong>${fcfa(d.total_amount_xof)}</strong></td>
            <td><span class="etiquette ${d.status === 'delivered' ? 'actif' : 'attente'}">${d.status === 'delivered' ? 'Réceptionnée en Réserve' : 'Livraison en cours'}</span></td>
            <td>
              ${d.status === 'in_delivery'
                ? `<button class="bouton petit" type="button" data-confirmer-livraison="${echapper(d.id)}">✅ Valider la Réception</button>`
                : `<span class="petit-texte">Validée par ${echapper(d.received_by_name || '—')}</span>`}
            </td>
          </tr>`;
        }).join('')}</tbody>
      </table></div>`;
    };

    const renduOffres = (appels) => {
      if (!appels.length) {
        return vide({
          titre: 'Aucune Offre d’Approvisionnement',
          texte: 'Publiez vos besoins en casiers, boissons ou marchandises pour recevoir des propositions chiffrées de vos fournisseurs.',
        });
      }
      return `<div class="liste">${appels.map((t) => {
        const items = Array.isArray(t.items) ? t.items : [];
        const bids = Array.isArray(t.bids) ? t.bids : [];
        return `<article style="padding:14px;border:1px solid var(--bord);border-radius:12px;margin-bottom:12px">
          <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center">
            <div>
              <span class="mono petit-texte">${echapper(t.tender_ref)}</span> ·
              <strong>${echapper(t.title)}</strong>
              <span class="etiquette ${t.status === 'Livree' ? 'actif' : ''}" style="margin-left:6px">${echapper(LIBELLES_OFFRE[t.status] || t.status)}</span>
            </div>
            <div style="display:flex;gap:6px">
              ${t.status === 'Brouillon' ? `<button class="bouton petit" type="button" data-publier-offre="${echapper(t.id)}">Publier</button>` : ''}
              ${!['Livree', 'Cloturee', 'Annulee'].includes(t.status) ? `<button class="bouton discret petit" type="button" data-annuler-offre="${echapper(t.id)}">Annuler</button>` : ''}
            </div>
          </div>
          ${t.description ? `<p class="petit-texte" style="margin:6px 0">${echapper(t.description)}</p>` : ''}
          <div class="petit-texte" style="margin-top:6px">
            <strong>Besoins exprimés :</strong> ${items.map((it) => `${echapper(it.label)} (${it.quantity} ${echapper(it.unitLabel || '')})`).join(' · ')}
          </div>
          ${bids.length ? `<div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--bord)">
            <div class="petit-texte" style="font-weight:700;margin-bottom:6px">Propositions des Fournisseurs (${bids.length}) :</div>
            ${bids.map((b) => `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 10px;border-radius:8px;background:var(--carte-2);margin-bottom:6px;flex-wrap:wrap">
              <div>
                <strong>${echapper(b.company_name)}</strong> — <strong style="color:var(--prix)">${fcfa(b.total_amount_xof)}</strong>
                ${b.delivery_eta ? `<span class="petit-texte"> · Délai : ${echapper(b.delivery_eta)}</span>` : ''}
                ${b.note ? `<div class="petit-texte">${echapper(b.note)}</div>` : ''}
              </div>
              <div>
                ${b.status === 'accepted' ? '<span class="etiquette actif">Offre Retenue</span>'
                  : (['Publiee', 'Reponses_recues'].includes(t.status)
                    ? `<button class="bouton petit" type="button" data-tender="${echapper(t.id)}" data-retenir-reponse="${echapper(b.id)}">Retenir cette Offre</button>`
                    : `<span class="petit-texte">${echapper(b.status)}</span>`)}
              </div>
            </div>`).join('')}
          </div>` : '<div class="petit-texte" style="margin-top:8px;opacity:.75">Aucune proposition reçue pour le moment.</div>'}
        </article>`;
      }).join('')}</div>`;
    };

    const modaleReceptionLivraison = (liv) => {
      const items = Array.isArray(liv.items) ? liv.items : [];
      modale({
        titre: `Valider la Réception — ${liv.delivery_ref}`,
        taille: '620px',
        corps: `
          <p class="petit-texte">Associez chaque ligne reçue au produit correspondant pour incrémenter automatiquement votre <strong>Réserve</strong> et créer la dépense liée.</p>
          <div id="lignes-reception">
            ${items.map((it, idx) => `
              <div style="padding:10px;border:1px solid var(--bord);border-radius:10px;margin-bottom:8px" data-idx="${idx}">
                <div><strong>${echapper(it.label)}</strong> · Quantité annoncée : ${it.quantity} ${echapper(it.unitLabel || '')}</div>
                <div class="grille-deux" style="margin-top:8px">
                  <div class="champ" style="margin:0"><label class="petit-texte">Produit en Réserve à créditer</label>
                    <select data-rec-prod>
                      <option value="">— Article libre (sans fiche produit) —</option>
                      ${produitsCarte.map((p) => `<option value="${echapper(p.id)}" ${p.name.toLowerCase() === String(it.label || '').toLowerCase() ? 'selected' : ''}>${echapper(p.name)}</option>`).join('')}
                    </select>
                  </div>
                  <div class="champ" style="margin:0"><label class="petit-texte">Unités totales reçues en Réserve</label>
                    <input type="number" data-rec-unites min="0" step="1" value="${Number(it.quantity || 1) * Number(it.unitsPerPack || 1)}">
                  </div>
                </div>
              </div>`).join('')}
          </div>
          <div class="champ">
            <label for="rec-note">Observation de réception</label>
            <input type="text" id="rec-note" maxlength="240" placeholder="Ex. Marchandise conforme et complète">
          </div>
          <div class="message erreur" id="rec-err" hidden></div>`,
        actions: [
          { cle: 'annuler', libelle: 'Annuler', classe: 'secondaire', auClic: ({ fermer }) => fermer() },
          {
            cle: 'valider',
            libelle: 'Confirmer l’Entrée en Réserve',
            auClic: async ({ dialogue: d, fermer }) => {
              const err = d.querySelector('#rec-err');
              err.hidden = true;
              const receivedItems = items.map((it, idx) => {
                const bloc = d.querySelector(`[data-idx="${idx}"]`);
                const totalUnites = Number(bloc.querySelector('[data-rec-unites]').value || 0);
                return {
                  ...it,
                  productId: bloc.querySelector('[data-rec-prod]').value || null,
                  quantity: totalUnites,
                  unitsPerPack: 1,
                };
              });
              try {
                await API.post(`/api/venues/${venueId}/mon-fournisseur/deliveries/${liv.id}/confirm`, {
                  receivedItems,
                  note: d.querySelector('#rec-note').value.trim(),
                });
                fermer();
                message('Réception validée ! Votre Réserve et l’historique du fournisseur sont à jour.', 'succes');
                await charger();
              } catch (e) {
                err.textContent = e.message; err.hidden = false;
              }
            },
          },
        ],
      });
    };

    const modaleNouvelleOffre = () => {
      modale({
        titre: 'Nouvelle Offre d’Approvisionnement',
        taille: '580px',
        corps: `
          <div class="champ"><label for="of-titre">Titre du Besoin *</label>
            <input type="text" id="of-titre" maxlength="160" placeholder="Ex. Réapprovisionnement Casiers Bières &amp; Sucreries du Week-end">
          </div>
          <div class="grille-deux">
            <div class="champ"><label for="of-statut">Publication</label>
              <select id="of-statut">
                <option value="Publiee">Publier immédiatement aux Fournisseurs</option>
                <option value="Brouillon">Enregistrer comme Brouillon</option>
              </select>
            </div>
            <div class="champ"><label for="of-vis">Visibilité Fournisseurs</label>
              <select id="of-vis">
                <option value="linked">Mes Fournisseurs rattachés uniquement</option>
                <option value="all">Tous les Fournisseurs actifs de la plateforme</option>
              </select>
            </div>
          </div>
          <div class="grille-deux">
            <div class="champ"><label for="of-art">Article principal demandé *</label>
              <input type="text" id="of-art" maxlength="120" placeholder="Ex. Beaufort Lager (Casiers de 24)">
            </div>
            <div class="champ"><label for="of-qte">Quantité souhaitée *</label>
              <input type="number" id="of-qte" min="1" step="1" value="10">
            </div>
          </div>
          <div class="grille-deux">
            <div class="champ"><label for="of-unite">Unité</label>
              <input type="text" id="of-unite" value="casiers" maxlength="40">
            </div>
            <div class="champ"><label for="of-date">Date de livraison souhaitée</label>
              <input type="date" id="of-date">
            </div>
          </div>
          <div class="champ"><label for="of-desc">Précisions (consignes, horaires de livraison…)</label>
            <textarea id="of-desc" rows="2" maxlength="500"></textarea>
          </div>
          <div class="message erreur" id="of-err" hidden></div>`,
        actions: [
          { cle: 'annuler', libelle: 'Annuler', classe: 'secondaire', auClic: ({ fermer }) => fermer() },
          {
            cle: 'creer',
            libelle: 'Enregistrer l’Offre',
            auClic: async ({ dialogue: d, fermer }) => {
              const err = d.querySelector('#of-err');
              err.hidden = true;
              try {
                await API.post(`/api/venues/${venueId}/mon-fournisseur/tenders`, {
                  title: d.querySelector('#of-titre').value.trim(),
                  status: d.querySelector('#of-statut').value,
                  visibility: d.querySelector('#of-vis').value,
                  expectedAt: d.querySelector('#of-date').value || null,
                  description: d.querySelector('#of-desc').value.trim(),
                  items: [{
                    label: d.querySelector('#of-art').value.trim(),
                    quantity: Number(d.querySelector('#of-qte').value),
                    unitLabel: d.querySelector('#of-unite').value.trim() || 'casiers',
                    itemCategory: 'casiers',
                  }],
                });
                fermer();
                onglet = 'offres';
                message('Offre d’approvisionnement créée avec succès.', 'succes');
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
