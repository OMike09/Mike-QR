/* Rubriques de la phase 5, partagées par /espace/ (marchand) et /equipe/ (personnel).
   Trois principes tenus ici :
     • chaque bouton correspond à une permission réelle ; le serveur la revérifie de toute façon ;
     • aucune donnée n'est inventée : une rubrique vide explique pourquoi elle est vide ;
     • une action qui échoue affiche le message du serveur, jamais un « échec » muet. */

window.VUES_COMMANDES = (() => {
  'use strict';

  const { echapper, fcfa, dateHeure, message, chargement, vide, modale } = UI;

  const LIBELLES_STATUT = {
    pending: 'Nouvelle', confirmed: 'Acceptée', preparing: 'En préparation', ready: 'Prête',
    served: 'Servie / remise au client', completed: 'Terminée', refused: 'Refusée', cancelled: 'Annulée',
  };
  const statutLisible = (statut) => LIBELLES_STATUT[statut] || statut;

  /** Confirmation explicite (jamais confirm() natif). */
  function confirmer({ titre, texte, libelle, danger = false }) {
    return new Promise((resoudre) => {
      let termine = false;
      modale({
        titre,
        corps: `<p>${texte}</p>`,
        actions: [
          { cle: 'annuler', libelle: 'Annuler', classe: 'secondaire', auClic: ({ fermer }) => { termine = true; fermer(); resoudre(false); } },
          { cle: 'valider', libelle, classe: danger ? 'danger' : '', auClic: ({ fermer }) => { termine = true; fermer(); resoudre(true); } },
        ],
        auFermer: () => { if (!termine) resoudre(false); },
      });
    });
  }

  /** Droit effectif : on lit l'état renvoyé par le serveur, jamais une supposition côté page. */
  const peut = (etat, cle) => Boolean(etat.compte && etat.compte.peut && etat.compte.peut[cle]);

  async function chargerEtat(etat) {
    if (etat.compte) return etat.compte;
    etat.compte = await API.get('/api/equipe/etat');
    return etat.compte;
  }

  const venueId = (etat) => (etat.etablissement && etat.etablissement.id) || null;

  function exigerEtablissement(etat, conteneur) {
    if (venueId(etat)) return true;
    conteneur.innerHTML = `<div class="entete-page"><div><h1>Commandes</h1></div></div>
      <div class="message avertissement">Aucun établissement n’est rattaché à votre compte. Demandez à votre responsable de vous ajouter à l’équipe.</div>`;
    return false;
  }

  // ------------------------------------------------------------------ détail d'une commande
  async function ouvrirDetail(etat, id) {
    const donnees = await API.get(`/api/venues/${venueId(etat)}/orders/${id}`);
    const commande = donnees.commande || donnees;
    // `historique` : les changements de statut (qui, quand, pourquoi). `journal` : le journal
    // d'audit de la commande (actions sensibles). Les deux viennent de la base.
    const etapes = donnees.historique || [];
    const journal = donnees.journal || [];
    const rules=await API.get('/api/merchant/context-vocabulary',{silencieux:true}).catch(()=>[]);
    const activity=String(etat.etablissement?.venue_type||'').toLowerCase();
    const vocabulary=rules.filter(r=>!r.category&&(!r.activity||r.activity===activity)&&(!r.task||r.task==='service')).sort((a,b)=>Number(b.scope!=='platform')-Number(a.scope!=='platform')+Number(!!b.activity)-Number(!!a.activity)+Number(!!b.task)-Number(!!a.task))[0];
    const itemHeading=(commande.articles||[]).reduce((sum,x)=>sum+Number(x.quantity||0),0)===1?(vocabulary?.singular||'Article'):(vocabulary?.plural||'Articles');
    const paiements = commande.paiements || [];
    modale({
      titre: commande.reference_affichee || commande.reference,
      taille: '640px',
      corps: `
        <div class="detail-commande">
          <div class="ligne-detail md-commande-focus"><span>Table</span><strong>${commande.table_number !== null && commande.table_number !== undefined ? `TABLE N° ${echapper(String(commande.table_number).padStart(2, '0'))}` : 'Sans table'}</strong></div>
          <div class="ligne-detail"><span>Reçue</span><strong>${dateHeure(commande.created_at)}</strong></div>
          <div class="ligne-detail"><span>Client</span><strong>${echapper(commande.customer_name || 'Non communiqué')}${commande.customer_phone ? ` · ${echapper(commande.customer_phone)}` : ''}${commande.prise_par?' (personnel)':''}</strong></div>
          <div class="ligne-detail"><span>Statut</span><strong>${echapper(commande.statut_libelle || commande.status)}</strong></div>
          <div class="ligne-detail"><span>Paiement</span><strong>${echapper(commande.paiement_libelle || commande.payment_status)}</strong></div>
          ${commande.servie_par ? `<div class="ligne-detail"><span>Servie par</span><strong>${echapper(typeof commande.servie_par==='string'?commande.servie_par:(commande.servie_par.nom||'—'))}</strong></div>` : ''}
          ${commande.prise_par?`<div class="ligne-detail"><span>Prise par</span><strong>${echapper(commande.prise_par)}</strong></div>`:''}
          ${commande.customer_note ? `<div class="ligne-detail"><span>Observation</span><strong>${echapper(commande.customer_note)}</strong></div>` : ''}
          ${commande.refusal_reason ? `<div class="ligne-detail"><span>Motif du refus</span><strong>${echapper(commande.refusal_reason)}</strong></div>` : ''}
          ${commande.cancel_reason ? `<div class="ligne-detail"><span>Motif de l’annulation</span><strong>${echapper(commande.cancel_reason)}</strong></div>` : ''}
          <h3>${echapper(itemHeading)}</h3>
          <ul class="articles-commande">${COMMANDES.articles(commande)}</ul>
          <div class="ligne-detail total md-commande-focus"><span>Total</span><strong>${fcfa(commande.total_xof)}</strong></div>
          ${paiements.length ? `<h3>Paiements</h3>
            <ul class="liste-paiements">${paiements.map((p) => `<li>
              <span>${fcfa(p.amount_xof)} · ${echapper(COMMANDES.LIBELLES_MOYEN[p.method] || p.method)}</span>
              <span class="petit-texte">${p.status === 'confirmed' ? `Confirmé le ${dateHeure(p.confirmed_at)}${p.confirme_par ? ` par ${echapper(p.confirme_par)}` : ''}` : 'Non comptabilisé'}</span>
            </li>`).join('')}</ul>` : '<p class="petit-texte">Aucun paiement enregistré.</p>'}
          ${etapes.length ? `<h3>Étapes du traitement</h3>
            <ul class="journal-commande">${etapes.map((ligne) => `<li>
              <span>${dateHeure(ligne.created_at)}</span>
              <strong>${echapper(statutLisible(ligne.status))}</strong>
              <span>${echapper(ligne.actor_label || (ligne.source === 'client' ? 'Client' : 'Système'))}${ligne.reason ? ` — ${echapper(ligne.reason)}` : ''}</span>
            </li>`).join('')}</ul>` : ''}
          ${journal.length ? `<h3>Journal des actions</h3>
            <ul class="journal-commande">${journal.map((ligne) => `<li>
              <span>${dateHeure(ligne.occurred_at)}</span>
              <span>${echapper(ligne.summary || ligne.action)}</span>
              <span class="petit-texte">${echapper(ligne.actor_label || 'Système')}</span>
            </li>`).join('')}</ul>` : ''}
        </div>`,
      actions: [{ cle: 'fermer', libelle: 'Fermer', classe: 'secondaire' }],
    });
  }

  // ------------------------------------------------------------------ actions
  async function agir(nom, commande, etat, { rafraichir, motif = null }) {
    const base = `/api/venues/${venueId(etat)}/orders/${commande.id}`;
    switch (nom) {
      case 'accepter':
        await API.post(`${base}/accepter`, {});
        message(`Commande ${commande.reference_affichee || commande.reference} acceptée.`, 'succes');
        break;
      case 'refuser': {
        const raison = await UI.demanderMotif({
          titre: `Refuser ${commande.reference_affichee || commande.reference} ?`,
          texte: 'Le client verra le motif. La commande reste dans l’historique : rien n’est effacé.',
          libelleConfirmation: 'Refuser la commande',
        });
        if (!raison) return;
        await API.post(`${base}/refuser`, { reason: raison });
        message('Commande refusée, motif enregistré.', 'succes');
        break;
      }
      case 'preparer': case 'prete': case 'servie': case 'terminee':
        await API.post(`${base}/${nom}`, {});
        message('Statut mis à jour.', 'succes');
        break;
      case 'annuler': {
        const raison = await UI.demanderMotif({
          titre: `Annuler ${commande.reference_affichee || commande.reference} ?`,
          texte: 'L’annulation est définitive et reste tracée avec son motif.',
          libelleConfirmation: 'Annuler la commande',
        });
        if (!raison) return;
        await API.post(`${base}/annuler`, { reason: raison });
        message('Commande annulée, motif enregistré.', 'succes');
        break;
      }
      case 'indisponible': {
        const raison = motif ?? await UI.demanderMotif({
          titre: 'Produit indisponible', obligatoire: false, danger: false,
          texte: 'La ligne sera retirée du total (le client ne paie pas ce qui n’est pas servi). Rien n’est effacé.',
          libelleConfirmation: 'Signaler indisponible',
        });
        if (raison === null) return;
        await API.post(`${base}/items/${commande.itemId}/indisponible`, { reason: raison || '' });
        message('Produit signalé indisponible, total recalculé.', 'succes');
        break;
      }
      case 'paiement': {
        // Paiement DÉJÀ enregistré, en attente de confirmation : on ne double pas l'écriture.
        const identifiant = commande.paiement_id;
        if (!identifiant) return;
        await API.post(`/api/venues/${venueId(etat)}/payments/${identifiant}/confirm`, {});
        message('Paiement confirmé : la commande est maintenant payée.', 'succes');
        break;
      }
      case 'payer':
        await encaisser(commande, etat);
        break;
      default:
        throw new Error(`Action inconnue : ${nom}`);
    }
    await rafraichir();
  }

  /** Encaissement réel : enregistrement puis confirmation par qui en a le droit. */
  async function encaisser(commande, etat) {
    const permis = await chargerEtat(etat);
    const reste = Number(commande.total_xof) - Number(commande.montant_paye || 0);
    return new Promise((resoudre) => {
      let termine = false;
      modale({
        titre: `Encaisser ${commande.reference_affichee || commande.reference}`,
        corps: `
          <div class="ligne-detail"><span>Total de la commande</span><strong>${fcfa(commande.total_xof)}</strong></div>
          <div class="ligne-detail"><span>Déjà payé</span><strong>${fcfa(commande.montant_paye || 0)}</strong></div>
          <div class="ligne-detail"><span>Reste à payer</span><strong>${fcfa(Math.max(0, reste))}</strong></div>
          <div class="champ"><label for="montant-encaisse">Montant reçu (F CFA)</label>
            <input type="number" id="montant-encaisse" min="1" step="1" value="${Math.max(0, reste)}"></div>
          <div class="champ"><label for="moyen-encaisse">Moyen de paiement</label>
            <select id="moyen-encaisse">
              <option value="cash">Espèces</option>
              <option value="mobile_money">Paiement mobile</option>
              <option value="card">Carte</option>
              <option value="transfer">Virement</option>
            </select></div>
          <div class="champ"><label for="reference-encaisse">Référence (facultatif)</label>
            <input type="text" id="reference-encaisse" maxlength="40" placeholder="N° de transaction"></div>
          ${permis.peut.confirmer ? '<p class="petit-texte">Le paiement sera enregistré puis confirmé immédiatement, puisque vous avez le droit de confirmation.</p>'
    : '<p class="petit-texte">Votre compte peut enregistrer un paiement. La confirmation revient à une personne qui en a le droit : la commande n’apparaîtra « payée » qu’après cette confirmation.</p>'}
          <div class="message erreur" id="erreur-encaissement" hidden></div>`,
        actions: [
          { cle: 'annuler', libelle: 'Annuler', classe: 'secondaire', auClic: ({ fermer }) => { termine = true; fermer(); resoudre(null); } },
          { cle: 'valider', libelle: 'Enregistrer le paiement', auClic: async ({ dialogue, fermer }) => {
            const montant = Number(dialogue.querySelector('#montant-encaisse').value);
            const moyen = dialogue.querySelector('#moyen-encaisse').value;
            const reference = dialogue.querySelector('#reference-encaisse').value.trim();
            const erreur = dialogue.querySelector('#erreur-encaissement');
            if (!Number.isInteger(montant) || montant <= 0) {
              erreur.textContent = 'Indiquez un montant entier, supérieur à zéro.'; erreur.hidden = false; return;
            }
            if (montant > reste) {
              erreur.textContent = `Le montant dépasse le reste à payer (${fcfa(reste)}).`; erreur.hidden = false; return;
            }
            try {
              const resultat = await API.post(`/api/venues/${venueId(etat)}/orders/${commande.id}/payments`,
                { amount: montant, method: moyen, reference });
              let confirme = false;
              if (permis.peut.confirmer && resultat.payment) {
                await API.post(`/api/venues/${venueId(etat)}/payments/${resultat.payment.id}/confirm`, {});
                confirme = true;
              }
              termine = true; fermer();
              message(confirme ? 'Paiement enregistré et confirmé.' : 'Paiement enregistré : il attend la confirmation d’une personne habilitée.',
                confirme ? 'succes' : 'info');
              resoudre(resultat);
            } catch (erreurApi) {
              erreur.textContent = erreurApi.message; erreur.hidden = false;
            }
          } },
        ],
        auFermer: () => { if (!termine) resoudre(null); },
      });
    }).then(async (resultat) => { if (resultat) await rafraichir(); });
  }

  // ------------------------------------------------------------------ vue : commandes
  function commandes() {
    return async (conteneur, etat) => {
      if (!exigerEtablissement(etat, conteneur)) return;
      const permis = await chargerEtat(etat);
      if (!permis.peut.commandes) {
        conteneur.innerHTML = `<div class="entete-page"><div><h1>Commandes</h1></div></div>
          <div class="message avertissement">Votre compte n’a pas accès aux commandes de cet établissement.
          Demandez au responsable de vous accorder le droit « consulter les commandes ».</div>`;
        return;
      }
      const peutFaire = {
        details: true, accepter: permis.peut.accepter, refuser: permis.peut.refuser,
        avancer: permis.peut.avancer, annuler: permis.peut.annuler,
        encaisser: (permis.peut.encaisser || permis.peut.confirmer),
        confirmer: permis.peut.confirmer,
        signaler: permis.peut.avancer,
      };

      conteneur.innerHTML = `
        <div class="entete-page">
          <div>
            <div class="fil">${echapper((etat.etablissement && etat.etablissement.name) || '')}</div>
            <h1>Commandes</h1>
            <p class="petit-texte">Les commandes à traiter, dans l’ordre où elles arrivent. Mise à jour automatique.</p>
          </div>
          <div class="actions-entete">
            <label class="interrupteur"><input type="checkbox" id="son-notifications" ${COMMANDES.notifications && true ? '' : ''}>
              <span>Alerte sonore</span></label>
            <button class="bouton secondaire" type="button" id="essayer-son">Tester le son</button>
          </div>
        </div>
        <div id="etat-flux" class="bandeau-flux" hidden></div>
        <div class="bande-compteurs" id="compteurs-commandes" aria-live="polite"></div>
        <div id="liste-a-traiter">${chargement('Chargement des commandes…')}</div>
        <section class="section-encaissement" id="section-encaissement" hidden>
          <h2>Paiements Historiques à Régulariser</h2>
          <p class="petit-texte">Le service est fait, le paiement n’est pas soldé. Tant qu’elle est là, la commande n’est pas « validée et payée ».</p>
          <div id="liste-a-encaisser"></div>
        </section>`;

      const zone = conteneur.querySelector('#liste-a-traiter');
      const zoneCompteurs = conteneur.querySelector('#compteurs-commandes');
      const bandeau = conteneur.querySelector('#etat-flux');

      const dessinerCompteurs = (compteurs) => {
        if (!compteurs) return;
        const cases = [
          ['nouvelles', 'Nouvelles', compteurs.nouvelles],
          ['acceptees', 'Acceptées', compteurs.acceptees],
          ['en_preparation', 'En préparation', compteurs.en_preparation],
          ['pretes', 'Prêtes', compteurs.pretes],
        ];
        zoneCompteurs.innerHTML = cases.map(([cle, libelle, valeur]) => `
          <div class="compteur ${cle}"><span class="valeur">${Number(valeur) || 0}</span><span class="libelle">${libelle}</span></div>`).join('');
      };

      const dessiner = (liste) => {
        if (!liste.length) {
          zone.innerHTML = vide({
            titre: 'Aucune commande à traiter',
            texte: 'Toutes les commandes reçues ont été traitées. Une nouvelle commande passée depuis un QR code s’affichera ici automatiquement.',
          });
          return;
        }
        zone.innerHTML = `<div class="grille-commandes">${liste.map((commande) => COMMANDES.carte(commande, peutFaire)).join('')}</div>`;
      };

      const rafraichir = async ({ silencieux = false } = {}) => {
        try {
          const donnees = await API.get(`/api/venues/${venueId(etat)}/orders/nouvelles`);
          dessiner(donnees.commandes || []);
          dessinerCompteurs(donnees.compteurs);
        } catch (erreur) {
          if (erreur.code === 'SESSION') return;
          if (!silencieux) {
            zone.innerHTML = `<div class="message erreur">${echapper(erreur.message)}</div>
              <button class="bouton secondaire" type="button" id="relancer">Réessayer</button>`;
            zone.querySelector('#relancer')?.addEventListener('click', () => rafraichir());
          }
        }
      };

      // Actions : délégation sur le conteneur, pour que les cartes redessinées restent actives.
      conteneur.addEventListener('click', async (evenement) => {
        const bouton = evenement.target.closest('button[data-action]');
        if (!bouton) return;
        const carte = bouton.closest('[data-commande]');
        const id = bouton.dataset.id;
        const action = bouton.dataset.action;
        bouton.disabled = true;
        try {
          if (action === 'details') { await ouvrirDetail(etat, id); return; }
          let commande = null;
          try {
            const detail = await API.get(`/api/venues/${venueId(etat)}/orders/${id}`);
            commande = detail.commande || detail;
          } catch (_) { commande = { id }; }
          await agir(action, { ...commande, id, itemId: commande.itemId,
            paiement_id: bouton.dataset.paiement || null }, etat,
          { rafraichir: async () => { await rafraichir(); await chargerEncaisser(); } });
        } catch (erreur) {
          if (erreur.code !== 'SESSION') message(erreur.message, 'erreur');
        } finally {
          bouton.disabled = false;
          if (carte) carte.classList.remove('mise-en-avant');
        }
      });

      // Signalement d'un produit indisponible : bouton par article, dans la carte.
      const zoneEncaisser = conteneur.querySelector('#liste-a-encaisser');
      const sectionEncaisser = conteneur.querySelector('#section-encaissement');

      const chargerEncaisser = async () => {
        if (!peutFaire.encaisser && !peutFaire.confirmer) { sectionEncaisser.hidden = true; return; }
        try {
          const donnees = await API.get(`/api/venues/${venueId(etat)}/orders/a-encaisser`);
          const liste = donnees.commandes || [];
          sectionEncaisser.hidden = liste.length === 0;
          zoneEncaisser.innerHTML = liste.map((commande) => COMMANDES.carte(commande, peutFaire)).join('');
        } catch (_) { sectionEncaisser.hidden = true; }
      };

      zoneEncaisser.addEventListener('click', async (evenement) => {
        const bouton = evenement.target.closest('button[data-action]');
        if (!bouton) return;
        bouton.disabled = true;
        try {
          const id = bouton.dataset.id;
          if (bouton.dataset.action === 'details') { await ouvrirDetail(etat, id); return; }
          const detail = await API.get(`/api/venues/${venueId(etat)}/orders/${id}`);
          await agir(bouton.dataset.action, { ...(detail.commande || detail), id, itemId: null,
            paiement_id: bouton.dataset.paiement || null }, etat, { rafraichir: async () => { await rafraichir(); await chargerEncaisser(); } });
        } catch (erreur) {
          if (erreur.code !== 'SESSION') message(erreur.message, 'erreur');
        } finally { bouton.disabled = false; }
      });

      zone.addEventListener('click', async (evenement) => {
        const bouton = evenement.target.closest('button[data-indisponible]');
        if (!bouton) return;
        const carte = bouton.closest('[data-commande]');
        bouton.disabled = true;
        try {
          await agir('indisponible', { id: carte.dataset.commande, itemId: bouton.dataset.indisponible,
            reference_affichee: carte.querySelector('.numero').textContent }, etat, { rafraichir });
        } catch (erreur) {
          if (erreur.code !== 'SESSION') message(erreur.message, 'erreur');
        } finally { bouton.disabled = false; }
      });

      await rafraichir();
      await chargerEncaisser();
      if (!peutFaire.accepter && !peutFaire.refuser && !peutFaire.avancer && !peutFaire.encaisser) {
        message('Votre compte peut consulter les commandes mais pas les traiter. Les boutons correspondants restent masqués.', 'info');
      }

      // Flux temps réel : aucun rechargement manuel. La permission est revérifiée par le serveur.
      const flux = COMMANDES.notifications({
        venueId: venueId(etat),
        surNouvelle: (nouvelles) => {
          const libelle = nouvelles.length === 1 ? 'Nouvelle commande reçue' : `${nouvelles.length} nouvelles commandes reçues`;
          const boite = message(`${libelle}.`, 'succes');
          if (boite) boite.setAttribute('role', 'alert');
          rafraichir({ silencieux: true });
        },
        surCompteurs: dessinerCompteurs,
        surEtat: (type) => {
          const textes = { 'hors-ligne': 'Hors ligne : les commandes déjà reçues restent affichées. Le suivi reprendra au retour du réseau.',
            reconnexion: 'Connexion au suivi interrompue : nouvelle tentative automatique.', 'en-ligne': '' };
          if (!textes[type]) { bandeau.hidden = true; return; }
          bandeau.hidden = false; bandeau.className = `bandeau-flux ${type}`; bandeau.textContent = textes[type];
        },
      });
      flux.demarrer();

      const caseSon = conteneur.querySelector('#son-notifications');
      caseSon.checked = flux.sonActif();
      caseSon.addEventListener('change', () => {
        flux.reglerSon(caseSon.checked);
        message(caseSon.checked ? 'Alerte sonore activée.' : 'Alerte sonore désactivée.', 'info');
      });
      conteneur.querySelector('#essayer-son').addEventListener('click', () => {
        flux.essayerSon();
        message(flux.sonActif() ? 'Son d’alerte joué.' : 'L’alerte sonore est désactivée : cochez « Alerte sonore ».', 'info');
      });

      // Le flux s'arrête en quittant la rubrique : aucune connexion oubliée en arrière-plan.
      const observateur = new MutationObserver(() => {
        if (!document.body.contains(conteneur)) { flux.arreter(); observateur.disconnect(); }
      });
      observateur.observe(document.getElementById('vue') || document.body, { childList: true });
    };
  }

  // ------------------------------------------------------------------ vue : validées et payées
  function commandesPayees() {
    return async (conteneur, etat) => {
      if (!exigerEtablissement(etat, conteneur)) return;
      const permis = await chargerEtat(etat);
      conteneur.innerHTML = `
        <div class="entete-page">
          <div>
            <div class="fil">${echapper((etat.etablissement && etat.etablissement.name) || '')}</div>
            <h1>Commandes validées et payées</h1>
            <p class="petit-texte">Une commande figure ici quand elle a été acceptée par une personne identifiée, servie, et que son paiement est confirmé. Les trois faits viennent de la base.</p>
          </div>
          <button class="bouton secondaire" type="button" id="actualiser-payees">Actualiser</button>
        </div>
        <div class="filtres-ligne">
          <div class="champ"><label for="payees-depuis">Depuis</label><input type="date" id="payees-depuis"></div>
          <div class="champ"><label for="payees-jusqua">Jusqu’au</label><input type="date" id="payees-jusqua"></div>
        </div>
        <div id="liste-payees">${chargement('Chargement…')}</div>`;

      const zone = conteneur.querySelector('#liste-payees');
      const charger = async () => {
        const depuis = conteneur.querySelector('#payees-depuis').value;
        const jusqua = conteneur.querySelector('#payees-jusqua').value;
        const parametres = new URLSearchParams();
        if (depuis) parametres.set('depuis', `${depuis}T00:00:00`);
        if (jusqua) parametres.set('jusqua', `${jusqua}T23:59:59`);
        try {
          const donnees = await API.get(`/api/venues/${venueId(etat)}/orders/validees-payees?${parametres}`);
          const liste = donnees.commandes || donnees || [];
          const total = liste.reduce((somme, commande) => somme + Number(commande.montant_paye || commande.total_xof || 0), 0);
          if (!liste.length) {
            zone.innerHTML = vide({
              titre: 'Aucune commande validée et payée sur cette période',
              texte: 'Une commande apparaît ici après son acceptation, sa remise au client et la confirmation de son paiement.',
            });
            return;
          }
          zone.innerHTML = `
            <div class="bande-total"><span>${liste.length} commande(s)</span>
              <span class="total-general">${fcfa(total)}</span></div>
            <div class="grille-commandes">${liste.map((commande) => COMMANDES.cartePayee(commande)).join('')}</div>`;
        } catch (erreur) {
          if (erreur.code === 'SESSION') return;
          zone.innerHTML = `<div class="message erreur">${echapper(erreur.message)}</div>`;
        }
      };
      conteneur.querySelector('#actualiser-payees').addEventListener('click', charger);
      conteneur.querySelectorAll('input[type="date"]').forEach((champ) => champ.addEventListener('change', charger));
      if (!permis.peut.commandes) {
        zone.innerHTML = '<div class="message avertissement">Votre compte n’a pas le droit de consulter les commandes.</div>';
        return;
      }
      await charger();
    };
  }

  // ------------------------------------------------------------------ vue : historique
  function historique() {
    return async (conteneur, etat) => {
      if (!exigerEtablissement(etat, conteneur)) return;
      const permis = await chargerEtat(etat);
      conteneur.innerHTML = `
        <div class="entete-page">
          <div>
            <div class="fil">${echapper((etat.etablissement && etat.etablissement.name) || '')}</div>
            <h1>Historique des Commandes</h1>
            <p class="petit-texte">Toutes les commandes, y compris refusées et annulées : rien n’est supprimé.</p>
          </div>
        </div>
        <form class="filtres-ligne" id="filtres-historique">
          <div class="champ"><label for="h-recherche">Rechercher</label>
            <input type="search" id="h-recherche" placeholder="Numéro, nom du client, téléphone"></div>
          <div class="champ"><label for="h-statut">Statut</label>
            <select id="h-statut"><option value="">Tous</option>
              <option value="pending">Nouvelle</option><option value="confirmed">Acceptée</option>
              <option value="preparing">En préparation</option><option value="ready">Prête</option>
              <option value="served">Servie</option><option value="completed">Terminée</option>
              <option value="refused">Refusée</option><option value="cancelled">Annulée</option></select></div>
          <div class="champ"><label for="h-paiement">Paiement</label>
            <select id="h-paiement"><option value="">Tous</option>
              <option value="unpaid">Non encaissée</option><option value="partial">Partiel</option>
              <option value="paid">Payé(es)</option><option value="refunded">Remboursée</option></select></div>
          <div class="champ"><label for="h-date">Date</label><input type="date" id="h-date"></div>
          <div class="champ"><label for="h-table">Table</label><input type="text" id="h-table" placeholder="Numéro ou nom" style="max-width:130px"></div>
          <button class="bouton" type="submit">Filtrer</button>
          <button class="bouton discret" type="button" id="h-effacer">Effacer les filtres</button>
        </form>
        <div id="liste-historique">${chargement('Chargement…')}</div>`;
      const zone = conteneur.querySelector('#liste-historique');
      const formulaire = conteneur.querySelector('#filtres-historique');
      let page = 1;

      const charger = async (numero = 1) => {
        page = numero;
        const parametres = new URLSearchParams({ page: String(numero), limite: '25' });
        for (const [champ, cle] of [['#h-recherche', 'q'], ['#h-statut', 'statut'], ['#h-paiement', 'paiement'],
          ['#h-date', 'date'], ['#h-table', 'table']]) {
          const valeur = conteneur.querySelector(champ).value.trim();
          if (valeur) parametres.set(cle, valeur);
        }
        zone.innerHTML = chargement('Recherche…');
        try {
          const donnees = await API.get(`/api/venues/${venueId(etat)}/orders/historique?${parametres}`);
          const liste = donnees.commandes || donnees || [];
          if (!liste.length) {
            zone.innerHTML = vide({ titre: 'Aucune commande ne correspond',
              texte: 'Modifiez la recherche ou effacez les filtres pour voir les commandes récentes.' });
            return;
          }
          zone.innerHTML = `
            <p class="petit-texte">${donnees.total !== undefined ? `${donnees.total} résultat(s) — page ${donnees.page} sur ${donnees.pages}` : ''}</p>
            <div class="tableau-defilant"><table class="tableau">
              <thead><tr><th>Commande</th><th>Date</th><th>Table</th><th>Client</th><th>Statut</th><th>Paiement</th><th>Total</th><th></th></tr></thead>
              <tbody>${liste.map((commande) => `<tr>
                <td><strong>${echapper(commande.reference_affichee || commande.reference)}</strong></td>
                <td>${dateHeure(commande.created_at)}</td>
                <td class="md-commande-focus">${commande.table_number !== null && commande.table_number !== undefined ? echapper(commande.table_number) : '—'}</td>
                <td>${echapper(commande.customer_name || '—')}</td>
                <td>${COMMANDES.pastille(commande)}</td>
                <td>${COMMANDES.pastillePaiement(commande)}</td>
                <td class="md-commande-focus">${fcfa(commande.total_xof)}</td>
                <td><button class="bouton discret petit" type="button" data-detail="${echapper(commande.id)}">Détails</button></td>
              </tr>`).join('')}</tbody></table></div>
            <div class="pagination">
              <button class="bouton secondaire petit" type="button" data-page="${numero - 1}" ${numero <= 1 ? 'disabled' : ''}>Précédent</button>
              <span class="petit-texte">Page ${donnees.page || numero}${donnees.pages ? ` / ${donnees.pages}` : ''}</span>
              <button class="bouton secondaire petit" type="button" data-page="${numero + 1}" ${donnees.pages && numero >= donnees.pages ? 'disabled' : ''}>Suivant</button>
            </div>`;
        } catch (erreur) {
          if (erreur.code === 'SESSION') return;
          zone.innerHTML = `<div class="message erreur">${echapper(erreur.message)}</div>`;
        }
      };

      formulaire.addEventListener('submit', (evenement) => { evenement.preventDefault(); charger(1); });
      conteneur.querySelector('#h-effacer').addEventListener('click', () => {
        formulaire.reset(); charger(1);
      });
      zone.addEventListener('click', async (evenement) => {
        const bouton = evenement.target.closest('button[data-detail], button[data-page]');
        if (!bouton) return;
        if (bouton.dataset.detail) { await ouvrirDetail(etat, bouton.dataset.detail).catch((e) => message(e.message, 'erreur')); return; }
        await charger(Number(bouton.dataset.page));
      });
      if (!permis.peut.commandes) {
        zone.innerHTML = '<div class="message avertissement">Votre compte n’a pas le droit de consulter les commandes.</div>';
        return;
      }
      await charger(1);
    };
  }

  return { commandes, commandesPayees, historique, ouvrirDetail, confirmer, peut, chargerEtat };
})();
