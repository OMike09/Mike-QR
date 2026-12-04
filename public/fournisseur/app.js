/* ============================================================================================
   ESPACE FOURNISSEUR DÉDIÉ (Points 5B, 5C, 5D, 5E) — MikeDigital
   --------------------------------------------------------------------------------------------
   Isolation stricte vérifiée côté serveur (/api/supplier/*) :
     • Le fournisseur consulte uniquement ses livraisons, ses établissements rattachés, les offres
       d’approvisionnement publiées et sa messagerie ;
     • Il ne voit le stock restant d’un établissement QUE si ce marchand l’a explicitement autorisé ;
     • Il n’a jamais accès aux ventes, encaissements, réserves internes ou données d’autres fournisseurs.
   ============================================================================================ */

window.FOURNISSEUR_APP = (() => {
  'use strict';

  const { echapper, fcfa, dateHeure, message, viderMessages, chargement, vide, modale, confirmer } = UI;

  const etat = {
    compte: null,
    donnees: null,
    vueCourante: 'tableau-de-bord',
  };

  const RUBRIQUES = [
    { cle: 'tableau-de-bord', titre: 'Tableau de Bord', famille: 'Pilotage' },
    { cle: 'etablissements', titre: 'Établissements Desservis', famille: 'Partenariats' },
    { cle: 'offres', titre: 'Offres d’Approvisionnement', famille: 'Partenariats' },
    { cle: 'livraisons', titre: 'Mes Livraisons', famille: 'Partenariats' },
    { cle: 'messages', titre: 'Messages', famille: 'Communication' },
    { cle: 'parametres', titre: 'Paramètres et Notifications', famille: 'Compte' },
    { cle: 'compte', titre: 'Mon Compte', famille: 'Compte' },
  ];

  async function chargerDonnees() {
    etat.donnees = await API.get('/api/supplier/dashboard');
    if (window.MESSAGES_ESPACE) {
      MESSAGES_ESPACE.dessinerBadgeMenu(etat.donnees.unreadMessages || 0);
    }
    return etat.donnees;
  }

  function construireMenu() {
    const menu = document.getElementById('menu');
    const familles = ['Pilotage', 'Partenariats', 'Communication', 'Compte'];
    menu.innerHTML = familles.map((fam) => {
      const items = RUBRIQUES.filter((r) => r.famille === fam);
      return `<div class="famille"><div class="famille-titre">${echapper(fam)}</div>`
        + items.map((r) => `<a href="#/${r.cle}" data-cle="${r.cle}"><span>${echapper(r.titre)}</span>${r.cle === 'messages' ? '<span class="puce-nombre" hidden>0</span>' : ''}</a>`).join('')
        + '</div>';
    }).join('')
      + '<div class="separateur"></div>'
      + `<button class="bouton discret" type="button" id="btn-deconnexion-fourn" style="justify-content:flex-start;width:100%"><span>Se déconnecter</span></button>`;

    menu.querySelector('#btn-deconnexion-fourn')?.addEventListener('click', async () => {
      const ok = await confirmer({ titre: 'Se déconnecter ?', texte: 'Votre session Fournisseur sera fermée sur cet appareil.', libelle: 'Se déconnecter' });
      if (!ok) return;
      try { await window.PUSH_BADGE?.desabonnerCourant?.(); } catch (_) {}
      try { await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }); } catch (_) {}
      window.location.assign('/?deconnexion=1');
    });
  }

  function peindreProfil() {
    const p = etat.donnees?.profile || {};
    const carte = document.getElementById('etab-carte');
    carte.innerHTML = `<div class="vignette-vide" style="display:flex;align-items:center;justify-content:center;background:var(--accent);color:var(--sur-accent);font-weight:700">${echapper((p.company_name || 'F').slice(0, 1).toUpperCase())}</div>
      <div style="min-width:0"><div class="nom">${echapper(p.company_name || 'Fournisseur')}</div><div class="type">${echapper(p.city || 'Partenaire')}</div></div>`;
    document.getElementById('nom-etab-mobile').textContent = p.company_name || 'Espace Fournisseur';
    document.getElementById('pied-barre').textContent = etat.compte?.displayName || '';
  }

  async function vueTableauDeBord(conteneur) {
    await chargerDonnees();
    const k = etat.donnees.kpis || {};
    const livs = (etat.donnees.deliveries || []).slice(0, 6);
    conteneur.innerHTML = `
      <div class="entete-page">
        <div>
          <div class="fil">Espace Fournisseur · ${echapper(etat.donnees.profile?.company_name || '')}</div>
          <h1>Tableau de Bord</h1>
          <p class="petit-texte">Indicateurs mis à jour en temps réel dès validation des réceptions par les établissements.</p>
        </div>
        <a class="bouton" href="#/livraisons">+ Déclarer une Livraison</a>
      </div>
      <div class="indicatifs">
        <div class="indicatif"><div class="valeur">${Number(k.deliveredCrates || 0).toLocaleString('fr-FR')}</div><div class="libelle">Casiers Livrés</div><div class="detail">Réceptions validées</div></div>
        <div class="indicatif"><div class="valeur">${Number(k.deliveredDrinks || 0).toLocaleString('fr-FR')}</div><div class="libelle">Boissons / Bouteilles Livrées</div><div class="detail">Unités livrées</div></div>
        <div class="indicatif"><div class="valeur">${Number(k.deliveredGoods || 0).toLocaleString('fr-FR')}</div><div class="libelle">Autres Marchandises</div><div class="detail">Colis &amp; fournitures</div></div>
        <div class="indicatif"><div class="valeur">${fcfa(k.totalDeliveredXof || 0)}</div><div class="libelle">Volume Livré Validé</div><div class="detail">${k.deliveredCount || 0} livraison(s) confirmée(s)</div></div>
        <div class="indicatif"><div class="valeur">${k.servedVenuesCount || 0}</div><div class="libelle">Établissements Desservis</div><div class="detail">${k.pendingDeliveriesCount || 0} en cours de réception</div></div>
      </div>
      <div class="carte">
        <div class="entete-carte"><h2>Dernières Livraisons</h2><a href="#/livraisons" class="petit-texte">Tout voir</a></div>
        ${livs.length ? `<div class="tableau-defilant"><table class="tableau">
          <thead><tr><th>Réf.</th><th>Établissement</th><th>Date</th><th>Montant</th><th>Statut</th></tr></thead>
          <tbody>${livs.map((d) => `<tr>
            <td class="mono">${echapper(d.delivery_ref)}</td>
            <td><strong>${echapper(d.venue_name)}</strong> · ${echapper(d.venue_city || '')}</td>
            <td>${dateHeure(d.created_at)}</td>
            <td>${fcfa(d.total_amount_xof)}</td>
            <td><span class="etiquette ${d.status === 'delivered' ? 'actif' : 'attente'}">${d.status === 'delivered' ? 'Réception Validée' : 'En cours de livraison'}</span></td>
          </tr>`).join('')}</tbody>
        </table></div>` : vide({ titre: 'Aucune Livraison', texte: 'Vos expéditions et livraisons validées apparaîtront ici.' })}
      </div>`;
  }

  async function vueEtablissements(conteneur) {
    await chargerDonnees();
    const venues = etat.donnees.venues || [];
    const stocksPartages = etat.donnees.sharedVenueStocks || {};

    conteneur.innerHTML = `
      <div class="entete-page">
        <div>
          <div class="fil">Partenariats</div>
          <h1>Établissements Desservis</h1>
          <p class="petit-texte">Les quantités restantes ne s’affichent que pour les établissements vous ayant accordé une autorisation explicite.</p>
        </div>
      </div>
      ${venues.length ? `<div class="grille-stocks-partages">${venues.map((v) => {
        const prods = stocksPartages[v.id] || null;
        return `<article class="carte-etab-fournisseur">
          <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">
            <div>
              <strong style="font-size:1.05rem">${echapper(v.name)}</strong>
              <div class="petit-texte">${echapper(v.city || '')} · Tél : ${echapper(v.phone || '—')}</div>
            </div>
            <span class="etiquette ${v.share_stock ? 'actif' : ''}">${v.share_stock ? 'Stock Partagé' : 'Stock Privé'}</span>
          </div>
          ${v.share_stock && Array.isArray(prods) ? `
            <div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--bord)">
              <div class="petit-texte" style="font-weight:700;margin-bottom:6px">Quantités Restantes Autorisées :</div>
              ${prods.length ? `<ul style="margin:0;padding-left:16px;font-size:.88rem">
                ${prods.map((p) => `<li>${echapper(p.name)} : <strong>${p.remaining_quantity}</strong> ${p.low_stock ? '<span style="color:#dc2626">(Bas)</span>' : ''}</li>`).join('')}
              </ul>` : '<p class="petit-texte">Aucun produit suivi publié.</p>'}
            </div>` : '<p class="petit-texte" style="margin-top:10px;opacity:.75">Cet établissement n’a pas activé le partage de son stock restant.</p>'}
        </article>`;
      }).join('')}</div>` : vide({ titre: 'Aucun Établissement Rattaché', texte: 'L’Administration Générale rattachera vos établissements partenaires.' })}`;
  }

  async function vueOffres(conteneur) {
    await chargerDonnees();
    const offres = etat.donnees.tenders || [];

    conteneur.innerHTML = `
      <div class="entete-page">
        <div>
          <div class="fil">Appels d’Offres Marchands</div>
          <h1>Offres d’Approvisionnement</h1>
          <p class="petit-texte">Répondez aux besoins publiés par vos établissements avec votre tarif et votre délai de livraison.</p>
        </div>
      </div>
      <div class="carte">
        ${offres.length ? `<div class="liste">${offres.map((t) => {
          const items = Array.isArray(t.items) ? t.items : [];
          return `<article style="padding:14px;border:1px solid var(--bord);border-radius:12px;margin-bottom:12px">
            <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center">
              <div>
                <span class="mono petit-texte">${echapper(t.tender_ref)}</span> ·
                <strong>${echapper(t.title)}</strong> — <span style="color:var(--accent)">${echapper(t.venue_name)} (${echapper(t.venue_city || '')})</span>
              </div>
              <span class="etiquette">${echapper(t.status)}</span>
            </div>
            ${t.description ? `<p class="petit-texte" style="margin:6px 0">${echapper(t.description)}</p>` : ''}
            <div class="petit-texte"><strong>Articles demandés :</strong> ${items.map((it) => `${echapper(it.label)} (${it.quantity} ${echapper(it.unitLabel || '')})`).join(' · ')}</div>
            <div style="margin-top:10px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
              ${t.my_bid
                ? `<span class="petit-texte">Votre offre envoyée : <strong>${fcfa(t.my_bid.total_amount_xof)}</strong> (${echapper(t.my_bid.status)})</span>`
                : '<span class="petit-texte">Vous n’avez pas encore proposé de tarif.</span>'}
              ${['Publiee', 'Reponses_recues'].includes(t.status)
                ? `<button class="bouton petit" type="button" data-repondre-offre="${echapper(t.id)}">${t.my_bid ? 'Modifier mon Offre' : 'Proposer une Offre'}</button>`
                : ''}
            </div>
          </article>`;
        }).join('')}</div>` : vide({ titre: 'Aucune Offre Publiée', texte: 'Les demandes d’approvisionnement publiées par les établissements apparaissent ici.' })}
      </div>`;

    conteneur.querySelectorAll('[data-repondre-offre]').forEach((btn) => {
      const t = offres.find((x) => String(x.id) === String(btn.dataset.repondreOffre));
      if (!t) return;
      btn.addEventListener('click', () => {
        modale({
          titre: `Répondre à ${t.tender_ref} — ${t.venue_name}`,
          taille: '500px',
          corps: `
            <div class="champ"><label for="bid-montant">Montant Total Proposé (FCFA) *</label>
              <input type="number" id="bid-montant" min="100" step="50" value="${t.my_bid?.total_amount_xof || ''}" placeholder="125000">
            </div>
            <div class="champ"><label for="bid-eta">Délai / Créneau de Livraison Proposé</label>
              <input type="text" id="bid-eta" maxlength="100" value="${echapper(t.my_bid?.delivery_eta || '')}" placeholder="Ex. Demain avant 10h00">
            </div>
            <div class="champ"><label for="bid-note">Détails &amp; Conditions</label>
              <textarea id="bid-note" rows="3" maxlength="400" placeholder="Transport inclus, consignes casiers…">${echapper(t.my_bid?.note || '')}</textarea>
            </div>
            <div class="message erreur" id="bid-err" hidden></div>`,
          actions: [
            { cle: 'annuler', libelle: 'Annuler', classe: 'secondaire', auClic: ({ fermer }) => fermer() },
            {
              cle: 'envoyer',
              libelle: 'Envoyer ma Proposition',
              auClic: async ({ dialogue: d, fermer }) => {
                const err = d.querySelector('#bid-err');
                err.hidden = true;
                try {
                  await API.post(`/api/supplier/tenders/${t.id}/bids`, {
                    totalAmountXof: Number(d.querySelector('#bid-montant').value),
                    deliveryEta: d.querySelector('#bid-eta').value.trim(),
                    note: d.querySelector('#bid-note').value.trim(),
                    proposedItems: t.items || [],
                  });
                  fermer();
                  message('Votre proposition a été transmise à l’établissement !', 'succes');
                  await vueOffres(conteneur);
                } catch (e) { err.textContent = e.message; err.hidden = false; }
              },
            },
          ],
        });
      });
    });
  }

  async function vueLivraisons(conteneur) {
    await chargerDonnees();
    const livs = etat.donnees.deliveries || [];
    const venues = etat.donnees.venues || [];

    conteneur.innerHTML = `
      <div class="entete-page">
        <div>
          <div class="fil">Suivi Logistique</div>
          <h1>Mes Livraisons</h1>
          <p class="petit-texte">Déclarez vos expéditions : le stock du marchand est incrémenté dès qu’il valide la réception.</p>
        </div>
        ${venues.length ? '<button class="bouton" type="button" id="btn-declarer-livraison">+ Nouvelle Livraison</button>' : ''}
      </div>
      <div class="carte">
        ${livs.length ? `<div class="tableau-defilant"><table class="tableau">
          <thead><tr><th>Réf.</th><th>Établissement</th><th>Articles</th><th>Montant</th><th>Statut</th></tr></thead>
          <tbody>${livs.map((d) => `<tr>
            <td class="mono"><strong>${echapper(d.delivery_ref)}</strong><br><span class="petit-texte">${dateHeure(d.created_at)}</span></td>
            <td><strong>${echapper(d.venue_name)}</strong></td>
            <td>${(d.items || []).map((it) => `${echapper(it.label)} (${it.quantity} ${echapper(it.unitLabel || '')})`).join('<br>')}</td>
            <td><strong>${fcfa(d.total_amount_xof)}</strong></td>
            <td><span class="etiquette ${d.status === 'delivered' ? 'actif' : 'attente'}">${d.status === 'delivered' ? `Validée le ${dateHeure(d.delivered_at)}` : 'En attente validation marchand'}</span></td>
          </tr>`).join('')}</tbody>
        </table></div>` : vide({ titre: 'Aucune Livraison', texte: 'Déclarez une expédition vers un établissement rattaché.' })}
      </div>`;

    conteneur.querySelector('#btn-declarer-livraison')?.addEventListener('click', () => {
      modale({
        titre: 'Déclarer une Livraison vers un Établissement',
        taille: '540px',
        corps: `
          <div class="champ"><label for="dl-venue">Établissement Destinataire *</label>
            <select id="dl-venue">${venues.map((v) => `<option value="${echapper(v.id)}">${echapper(v.name)} (${echapper(v.city || '')})</option>`).join('')}</select>
          </div>
          <div class="grille-deux">
            <div class="champ"><label for="dl-cat">Catégorie d’Article</label>
              <select id="dl-cat">
                <option value="casiers">Casiers</option>
                <option value="boissons">Boissons / Bouteilles</option>
                <option value="marchandises">Autres Marchandises</option>
              </select>
            </div>
            <div class="champ"><label for="dl-art">Désignation *</label>
              <input type="text" id="dl-art" maxlength="120" placeholder="Ex. Casier Bock 65cl">
            </div>
          </div>
          <div class="grille-deux">
            <div class="champ"><label for="dl-qte">Quantité Expédiée *</label>
              <input type="number" id="dl-qte" min="1" step="1" value="10">
            </div>
            <div class="champ"><label for="dl-montant">Montant Facturé (FCFA) *</label>
              <input type="number" id="dl-montant" min="0" step="50" placeholder="85000">
            </div>
          </div>
          <div class="champ"><label for="dl-note">Bon de livraison / Observation</label>
            <input type="text" id="dl-note" maxlength="200" placeholder="BL n°…">
          </div>
          <div class="message erreur" id="dl-err" hidden></div>`,
        actions: [
          { cle: 'annuler', libelle: 'Annuler', classe: 'secondaire', auClic: ({ fermer }) => fermer() },
          {
            cle: 'envoyer',
            libelle: 'Envoyer le Bon de Livraison',
            auClic: async ({ dialogue: d, fermer }) => {
              const err = d.querySelector('#dl-err');
              err.hidden = true;
              const cat = d.querySelector('#dl-cat').value;
              try {
                await API.post('/api/supplier/deliveries', {
                  venueId: d.querySelector('#dl-venue').value,
                  totalAmountXof: Number(d.querySelector('#dl-montant').value || 0),
                  note: d.querySelector('#dl-note').value.trim(),
                  items: [{
                    label: d.querySelector('#dl-art').value.trim(),
                    itemCategory: cat,
                    quantity: Number(d.querySelector('#dl-qte').value),
                    unitLabel: cat === 'casiers' ? 'casiers' : 'unités',
                  }],
                });
                fermer();
                message('Livraison déclarée ! L’établissement peut maintenant valider sa réception.', 'succes');
                await vueLivraisons(conteneur);
              } catch (e) { err.textContent = e.message; err.hidden = false; }
            },
          },
        ],
      });
    });
  }

  async function vueParametres(conteneur) {
    const etatPush = window.PUSH_BADGE ? await window.PUSH_BADGE.etatAbonnement() : { webPush: false, appBadge: false, abonneLocal: false };
    conteneur.innerHTML = `
      <div class="entete-page"><div><div class="fil">Compte Fournisseur</div><h1>Paramètres et Notifications</h1></div></div>
      <div class="carte">
        <h2>Notifications en Arrière-Plan et Badge d’Icône</h2>
        <div class="ligne-info"><span>Web Push (VAPID)</span><strong>${etatPush.webPush ? (etatPush.abonneLocal ? 'Activé sur cet appareil' : 'Disponible') : 'Non supporté'}</strong></div>
        <div class="ligne-info"><span>Badge numérique d’icône</span><strong>${etatPush.appBadge ? 'Supporté' : 'Remplacé par le badge interne'}</strong></div>
        <div style="display:flex;gap:8px;margin-top:12px">
          <button class="bouton" type="button" id="fourn-push-on">${etatPush.abonneLocal ? 'Synchroniser' : 'Activer les Notifications'}</button>
          ${etatPush.abonneLocal ? '<button class="bouton secondaire" type="button" id="fourn-push-off">Désactiver</button>' : ''}
        </div>
      </div>`;
    conteneur.querySelector('#fourn-push-on')?.addEventListener('click', async () => {
      try { await window.PUSH_BADGE.abonnerCourant(); message('Notifications activées.', 'succes'); await vueParametres(conteneur); }
      catch (e) { message(e.message, 'erreur'); }
    });
    conteneur.querySelector('#fourn-push-off')?.addEventListener('click', async () => {
      await window.PUSH_BADGE.desabonnerCourant(); message('Notifications désactivées.', 'info'); await vueParametres(conteneur);
    });
  }

  async function vueCompte(conteneur) {
    const p = etat.donnees?.profile || {};
    conteneur.innerHTML = `
      <div class="entete-page"><div><div class="fil">Sécurité</div><h1>Mon Compte</h1></div></div>
      <div class="carte">
        <div class="ligne-info"><dt>Entreprise</dt><dd><strong>${echapper(p.company_name || '—')}</strong></dd></div>
        <div class="ligne-info"><dt>Responsable</dt><dd>${echapper(etat.compte?.displayName || '—')}</dd></div>
        <div class="ligne-info"><dt>Identifiant</dt><dd class="mono">${echapper(etat.compte?.username || '—')}</dd></div>
        <div class="ligne-info"><dt>Téléphone</dt><dd>${echapper(p.phone || etat.compte?.phone || '—')}</dd></div>
      </div>
      <div class="carte">
        <h2>Changer mon Mot de Passe</h2>
        <form id="form-mdp-fourn">
          <div class="champ"><label for="f-actuel">Mot de passe actuel</label><input type="password" id="f-actuel" required></div>
          <div class="grille-deux">
            <div class="champ"><label for="f-nouveau">Nouveau mot de passe (12 car. min.)</label><input type="password" id="f-nouveau" required></div>
            <div class="champ"><label for="f-conf">Confirmer</label><input type="password" id="f-conf" required></div>
          </div>
          <button class="bouton" type="submit">Enregistrer le Nouveau Mot de Passe</button>
        </form>
      </div>`;
    conteneur.querySelector('#form-mdp-fourn').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const n = conteneur.querySelector('#f-nouveau').value;
      if (n !== conteneur.querySelector('#f-conf').value) { message('Les mots de passe ne correspondent pas.', 'erreur'); return; }
      try {
        await API.post('/api/auth/change-password', { currentPassword: conteneur.querySelector('#f-actuel').value, newPassword: n });
        window.location.assign('/?mot-de-passe=change');
      } catch (e) { message(e.message, 'erreur'); }
    });
  }

  async function rendre() {
    viderMessages();
    const cle = (window.location.hash.replace(/^#\/?/, '') || 'tableau-de-bord').split('?')[0];
    etat.vueCourante = RUBRIQUES.some((r) => r.cle === cle) ? cle : 'tableau-de-bord';
    document.querySelectorAll('#menu a[data-cle]').forEach((a) => {
      if (a.dataset.cle === etat.vueCourante) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    const conteneur = document.getElementById('vue');
    conteneur.innerHTML = chargement('Chargement…');
    try {
      if (etat.vueCourante === 'tableau-de-bord') await vueTableauDeBord(conteneur);
      else if (etat.vueCourante === 'etablissements') await vueEtablissements(conteneur);
      else if (etat.vueCourante === 'offres') await vueOffres(conteneur);
      else if (etat.vueCourante === 'livraisons') await vueLivraisons(conteneur);
      else if (etat.vueCourante === 'messages') await MESSAGES_ESPACE.vue(conteneur, etat);
      else if (etat.vueCourante === 'parametres') await vueParametres(conteneur);
      else await vueCompte(conteneur);
    } catch (e) {
      conteneur.innerHTML = `<div class="message erreur">${echapper(e.message)}</div>`;
    }
  }

  async function demarrer() {
    if (window.CHARTE) window.CHARTE.charger().then(() => window.CHARTE.surveiller());
    const demarrage = document.getElementById('demarrage');
    try {
      const moi = await API.get('/api/auth/me');
      if (moi.user?.role !== 'supplier') {
        window.location.assign('/');
        return;
      }
      etat.compte = moi.user;
      if (moi.user.mustChangePassword) {
        await MDP_IMPOSE.afficher(demarrage, { nom: moi.user.displayName, refaire: () => demarrer() });
        return;
      }
      await chargerDonnees();
      demarrage.hidden = true;
      document.getElementById('coquille').hidden = false;
      construireMenu();
      peindreProfil();

      const barre = document.getElementById('barre');
      const voile = document.getElementById('voile');
      document.getElementById('ouvrir-menu').addEventListener('click', () => {
        const o = barre.classList.toggle('ouverte');
        voile.hidden = !o;
      });
      voile.addEventListener('click', () => { barre.classList.remove('ouverte'); voile.hidden = true; });
      document.querySelectorAll('#menu a').forEach((a) => a.addEventListener('click', () => { barre.classList.remove('ouverte'); voile.hidden = true; }));

      if (window.MESSAGES_ESPACE) MESSAGES_ESPACE.demarrerFlux();
      if (window.PUSH_BADGE) window.PUSH_BADGE.synchroniserCompteur();

      await rendre();
      window.addEventListener('hashchange', rendre);
    } catch (e) {
      if (e.status === 401) return;
      demarrage.innerHTML = `<div class="carte-publique"><h1>Espace Fournisseur indisponible</h1><div class="message erreur">${echapper(e.message)}</div><a class="bouton" href="/">Retour à la connexion</a></div>`;
    }
  }

  document.addEventListener('DOMContentLoaded', demarrer);
  return { etat, demarrer };
})();
