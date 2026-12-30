/* Suivi de commande (phase 6) — page /suivi/<jeton>.
 *
 * Le jeton est la seule clé d'accès : il n'est pas le numéro de commande et ne peut pas être
 * deviné. Le numéro (CMD-00012) n'est affiché qu'à titre de repère pour parler au personnel.
 * La page se rafraîchit toute seule : le suivi ne demande aucun rechargement manuel. */

(() => {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const jeton = decodeURIComponent(window.location.pathname.split('/').filter(Boolean).pop() || '');
  try{const publicQr=sessionStorage.getItem('md_public_suivi_'+jeton)||'';const retour=/^\/q\/[a-zA-Z0-9-]{3,80}$/.test(publicQr)?publicQr:sessionStorage.getItem('md_staff_suivi_'+jeton);if(retour&&(/^\/q\/[a-zA-Z0-9-]{3,80}$/.test(retour)||['/espace/#/commandes','/equipe/#/commandes'].includes(retour))){const a=document.createElement('a');a.href=retour;a.textContent='← Retour aux commandes';a.className='bouton-secondaire';a.style.cssText='display:block;width:max-content;max-width:90%;margin:12px auto;padding:12px;background:#175747;color:white;border-radius:8px';document.body.prepend(a);}}catch(_){}
  const CLE_SUIVI = 'md_suivi_commandes';
  const INTERVALLE = 4000;
  const STATUTS = {
    pending: { libelle: 'Reçue', classe: 'attente', etape: 0 },
    confirmed: { libelle: 'Acceptée', classe: 'attente', etape: 1 },
    preparing: { libelle: 'En préparation', classe: 'attente', etape: 2 },
    ready: { libelle: 'Prête', classe: 'ok', etape: 3 },
    served: { libelle: 'Servie', classe: 'ok', etape: 4 },
    completed: { libelle: 'Terminée', classe: 'ok', etape: 5 },
    refused: { libelle: 'Refusée', classe: 'ko', etape: -1 },
    cancelled: { libelle: 'Annulée', classe: 'ko', etape: -1 },
  };
  const ETAPES = [
    ['pending', 'Commande reçue'],
    ['confirmed', 'Acceptée par le personnel'],
    ['preparing', 'En préparation'],
    ['ready', 'Prête à être servie'],
    ['served', 'Servie'],
  ];

  const fcfa = (montant) => `${Number(montant).toLocaleString('fr-FR')} FCFA`;
  const heure = (valeur) => (valeur ? new Date(valeur).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '');

  let dernierStatut = null;
  let minuterie = null;

  function message(texte, type = 'erreur') {
    const limite=$('#suivi-limite-statut');
    if(limite){limite.textContent=texte;return;}
    const zone = $('#message');
    zone.textContent = texte || '';
    zone.className = `message ${texte ? 'visible ' : ''}${type}`;
  }

  async function api(chemin, options = {}) {
    const reponse = await fetch(chemin, {
      method: options.method || 'GET',
      headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
      body: options.body ? JSON.stringify(options.body) : undefined,
      cache: 'no-store',
      credentials: 'same-origin',
    });
    let charge = null;
    try { charge = await reponse.json(); } catch (_) { charge = null; }
    if (!reponse.ok) {
      const erreur = new Error((charge && charge.error) || `Erreur ${reponse.status}`);
      erreur.code = (charge && charge.code) || `HTTP_${reponse.status}`;
      throw erreur;
    }
    return charge ? charge.data : null;
  }

  function appliquerTheme(theme) {
    document.body.className = `page-client theme-${theme || 'vert_blanc'}`;
  }

  function afficherEtapes(donnees) {
    const etapes = $('#etapes');
    etapes.innerHTML = '';
    const statut = donnees.order.status;
    const infos = STATUTS[statut] || { etape: 0 };
    const historique = new Map(donnees.history.map((h) => [h.status, h.at]));
    if (statut === 'cancelled' || statut === 'refused') {
      ETAPES.forEach(([cle, libelle]) => {
        const li = document.createElement('li');
        li.className = historique.has(cle) ? 'fait' : '';
        li.innerHTML = `<span class="puce">${historique.has(cle) ? '✓' : '·'}</span><div>${libelle}
          <div class="heure">${historique.has(cle) ? heure(historique.get(cle)) : ''}</div></div>`;
        etapes.appendChild(li);
      });
      const liFin = document.createElement('li');
      liFin.className = 'courant';
      liFin.innerHTML = `<span class="puce">✕</span><div>${STATUTS[statut].libelle}
        <div class="heure">${heure(donnees.order.cancelledAt || donnees.order.refusedAt)}</div>
        <div class="heure">${donnees.order.cancelReason || donnees.order.refusalReason || ''}</div></div>`;
      etapes.appendChild(liFin);
      return;
    }
    ETAPES.forEach(([cle, libelle], index) => {
      const li = document.createElement('li');
      const fait = historique.has(cle) || infos.etape > index;
      const courant = infos.etape === index && statut !== 'completed';
      li.className = `${fait ? 'fait' : ''} ${courant ? 'courant' : ''}`;
      const quand = historique.get(cle);
      li.innerHTML = `<span class="puce">${fait ? '✓' : index + 1}</span><div>${libelle}
        <div class="heure">${quand ? heure(quand) : courant ? 'en cours…' : ''}</div></div>`;
      etapes.appendChild(li);
    });
  }

  function afficher(donnees) {
    if(donnees.limited){
      const existing=$('#suivi-limite-statut');
      if(existing){existing.textContent='Statut : '+(STATUTS[donnees.order.status]?.libelle||'En cours');return;}
      const panel=document.createElement('section');panel.style.cssText='max-width:580px;margin:32px auto;padding:24px';
      const title=document.createElement('h1');title.textContent='Suivi de commande';
      const status=document.createElement('p');status.id='suivi-limite-statut';status.setAttribute('role','status');status.textContent='Statut : '+(STATUTS[donnees.order.status]?.libelle||'En cours');
      const help=document.createElement('p');help.textContent='Les détails et le cadeau sont réservés au navigateur utilisé lors de la commande. Pour une commande passée avant la mise à jour, adressez-vous à l’établissement.';
      const back=document.createElement('a');back.href='/suivre';back.textContent='Suivre une autre commande';
      panel.append(title,status,help,back);document.body.replaceChildren(panel);return;
    }
    appliquerTheme(donnees.venue.theme);
    document.documentElement.dataset.clientTextSize = donnees.venue.clientTextSize || 'large';
    $('#suivi-etab').textContent = donnees.venue.name;
    $('#suivi-numero').textContent = donnees.order.number;
    $('#suivi-meta').textContent = [
      donnees.table ? donnees.table.label : '',
      new Date(donnees.order.createdAt).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }),
    ].filter(Boolean).join(' · ');

    const infos = STATUTS[donnees.order.status] || { libelle: donnees.order.status, classe: '' };
    const badge = $('#suivi-statut');
    badge.textContent = infos.libelle;
    badge.className = `badge-statut ${infos.classe || ''}`;

    afficherEtapes(donnees);

    $('#suivi-total').textContent = fcfa(donnees.order.total);
    $('#suivi-paye').textContent = fcfa(donnees.order.amountPaid);
    $('#suivi-reste').textContent = fcfa(donnees.order.amountDue);
    const paiements = { unpaid: 'Non payée', partial: 'Partiellement payée', paid: 'Payée', refunded: 'Remboursée' };
    $('#suivi-statut-paiement').textContent = paiements[donnees.order.paymentStatus] || donnees.order.paymentStatus;
    // Point 2 du cahier : aucun choix de moyen de paiement. Le client commande, le serveur accepte,
    // et le règlement se fait au comptoir. On dit seulement quand l'argent a été reçu.
    $('#suivi-moyen').textContent = donnees.order.paymentStatus === 'paid'
      ? 'Réglée au comptoir.'
      : 'Règlement au comptoir, à la fin du service.';

    const liste = $('#suivi-articles');
    liste.innerHTML = '';
    donnees.items.forEach((article) => {
      const li = document.createElement('li');
      li.innerHTML = `<div><div>${article.name}</div>
        <div class="unite">${fcfa(article.unitPrice)} × ${article.quantity}${article.unavailable ? ' · indisponible' : ''}</div>
        ${article.note ? `<div class="unite">« ${article.note} »</div>` : ''}</div>
        <div class="montant">${fcfa(article.total)}</div>`;
      liste.appendChild(li);
    });

    // Annulation : bouton visible seulement si le serveur l'autorise.
    const zone = $('#zone-annulation');
    const politique = donnees.cancelPolicy || { allowed: false };
    zone.hidden = !politique.allowed;
    $('#annulation-politique').textContent = politique.message || '';
    const formulaire = $('#annulation-formulaire');
    const enAttente = Boolean(donnees.cancelRequest);
    formulaire.hidden = !politique.allowed || enAttente;
    $('#annulation-etat').textContent = enAttente
      ? `Demande envoyée à ${heure(donnees.cancelRequest.requestedAt)} — le personnel doit la valider. Motif : « ${donnees.cancelRequest.reason} ».`
      : '';

    $('#rappel').textContent = donnees.order.customerName
      ? `Commande au nom de ${donnees.order.customerName}. Conservation du lien : ce lien est personnel, ne le partagez pas.`
      : 'Conservez ce lien pour retrouver votre commande : il est personnel, ne le partagez pas.';

    document.title = `${donnees.order.number} — suivi de commande`;
    if (dernierStatut && dernierStatut !== donnees.order.status) {
      const libelle = (STATUTS[donnees.order.status] || {}).libelle || donnees.order.status;
      message(`Nouveau statut : ${libelle}.`, 'ok');
    }
    dernierStatut = donnees.order.status;
    memoriser(donnees);
  }

  function memoriser(donnees) {
    try {
      const brut = JSON.parse(localStorage.getItem(CLE_SUIVI) || '[]');
      const liste = Array.isArray(brut) ? brut.filter((e) => e && e.token && e.token !== jeton) : [];
      liste.unshift({
        token: jeton, numero: donnees.order.number, total: donnees.order.total,
        table: donnees.table ? donnees.table.label : '', etablissement: donnees.venue.name,
        date: donnees.order.createdAt, statut: donnees.order.status,
      });
      localStorage.setItem(CLE_SUIVI, JSON.stringify(liste.slice(0, 12)));
    } catch (_) { /* stockage indisponible : sans conséquence */ }
  }

  async function annuler() {
    const motif = $('#motif').value.trim() || 'Annulation demandée par le client';
    const bouton = $('#annuler');
    bouton.disabled = true;
    try {
      const resultat = await api(`/api/public/suivi/${encodeURIComponent(jeton)}/annulation`, { method: 'POST', body: { reason: motif } });
      if (resultat.cancelled) message('Commande annulée.', 'ok');
      else message('Demande d’annulation envoyée au personnel.', 'ok');
      await rafraichir();
    } catch (erreur) {
      message(erreur.message);
    } finally {
      bouton.disabled = false;
    }
  }

  let flux, lecture = false, aRelire = false, invalide = false;
  function fermerFlux() { flux?.close(); flux = null; }
  function ouvrirFlux() {
    if (invalide || flux || document.hidden || navigator.onLine === false || typeof EventSource !== 'function') return;
    flux = new EventSource(`/api/public/suivi/${encodeURIComponent(jeton)}/events`);
    flux.addEventListener('menu', () => { if (lecture) aRelire = true; else void rafraichir(); });
  }
  async function rafraichir() {
    if (lecture || invalide) return;
    lecture = true;
    try {
      const donnees = await api(`/api/public/suivi/${encodeURIComponent(jeton)}`);
      afficher(donnees);
      if (!donnees.limited) ouvrirFlux();
      const termine = ['completed', 'cancelled', 'refused', 'served'].includes(donnees.order.status);
      // Une commande servie peut encore être clôturée : on ralentit, on ne coupe jamais.
      planifier(termine ? 20000 : INTERVALLE);
    } catch (erreur) {
      if (erreur.code === 'TRACKING_NOT_FOUND' || erreur.code === 'HTTP_404') {
        message('Ce lien de suivi n’est pas valable. Vérifiez l’adresse reçue après votre commande.');
        invalide = true; fermerFlux(); planifier(null);
        return;
      }
      message('Connexion interrompue : nouvelle tentative automatique…', 'info');
      planifier(INTERVALLE * 2);
    } finally {
      lecture = false;
      if (aRelire) { aRelire = false; void rafraichir(); }
    }
  }

  function planifier(delai) {
    if (minuterie) clearTimeout(minuterie);
    if (delai) minuterie = setTimeout(rafraichir, delai);
  }

  document.addEventListener('DOMContentLoaded', () => {
    const bandeau = $('#bandeau-reseau');
    const majReseau = () => { bandeau.hidden = navigator.onLine !== false; };
    window.addEventListener('online', () => { majReseau(); rafraichir(); });
    window.addEventListener('offline', () => { majReseau(); fermerFlux(); });
    majReseau();
    // Retour sur l'onglet : on relit tout de suite l'état réel.
    document.addEventListener('visibilitychange', () => { if (document.hidden) fermerFlux(); else rafraichir(); });
    window.addEventListener('pagehide', fermerFlux);
    window.addEventListener('pageshow', () => { if (!document.hidden) rafraichir(); });
    $('#annuler').addEventListener('click', annuler);
    rafraichir();
  });
})();
