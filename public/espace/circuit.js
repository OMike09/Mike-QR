/* ============================================================================================
   CIRCUIT DE COMMANDE — noyau partagé par TOUTE la page (demande du 1er décembre 2025).
   --------------------------------------------------------------------------------------------
   Un seul flux temps réel pour l'application entière. Auparavant, le suivi des commandes
   n'était ouvert que dans la rubrique « Commandes » : un serveur sur « Mes tables » ne recevait
   ni notification, ni son, ni compteur. Ce fichier corrige exactement cela.

   Ce qu'il garantit :
     • UN SEUL abonnement SSE par page (pas un par vue) : pas de doublon d'alerte ;
     • le compteur rouge du menu est mis à jour depuis N'IMPORTE QUELLE rubrique ;
     • la liste des nouvelles commandes est partagée : les trois vues la lisent sans la recharger ;
     • si le temps réel tombe, un sondage de secours (20 s) maintient le compteur, et un bandeau
       annonce l'état — une commande n'est jamais perdue silencieusement ;
     • pas de fausse alerte au retour sur l'onglet : seules les commandes réellement nouvelles
       (identifiant jamais vu) déclenchent le son et le message.
   ============================================================================================ */

window.CIRCUIT = (() => {
  'use strict';

  const AUDIO = { cle: 'md-circuit-son', defaut: true };
  const abonnes = new Map();      // type d'évènement → ensemble de fonctions
  const etat = {
    demarre: false,
    venueId: null,
    source: null,
    sondage: null,
    compteurs: { nouvelle: 0, acceptee: 0, servie_jour: 0 },
    nouvelles: [],                // les commandes « Nouvelle », partagées entre les vues
    etatFlux: 'inconnu',          // 'en-ligne' | 'reconnexion' | 'hors-ligne' | 'secours' | 'inconnu'
    dejaVues: new Set(),          // identifiants déjà annoncés : aucune alerte en double
    curseur: null,
    rattrapageActif: false,
    generation: 0,
    sonDisponible: true,
  };

  const emettre = (type, charge) => {
    (abonnes.get(type) || new Set()).forEach((f) => {
      try { f(charge); } catch (erreur) { console.error('[circuit] abonné en erreur :', erreur); }
    });
  };

  /** S'abonner. Renvoie la fonction de désabonnement (à appeler en quittant une vue). */
  function sur(type, fonction) {
    if (!abonnes.has(type)) abonnes.set(type, new Set());
    abonnes.get(type).add(fonction);
    return () => abonnes.get(type)?.delete(fonction);
  }

  // ------------------------------------------------------------------ son
  const sonActif = () => localStorage.getItem(AUDIO.cle) !== 'non';

  function contexteAudio() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) { etat.sonDisponible = false; return null; }
    if (!window.__mdAudio) {
      try { window.__mdAudio = new AudioCtx(); } catch (_) { etat.sonDisponible = false; return null; }
    }
    // Un navigateur peut suspendre le contexte tant que l'utilisateur n'a pas interagi :
    // on le reprend à chaque essai, sans jamais bloquer l'affichage.
    if (window.__mdAudio.state === 'suspended') window.__mdAudio.resume().catch(() => {});
    return window.__mdAudio;
  }

  /**
   * Bip d'alerte : deux notes courtes, plus audibles qu'une seule dans un lieu bruyant.
   * Ne lève JAMAIS d'erreur : si le son est impossible (politique du navigateur, appareil muet),
   * on prévient visuellement — le personnel doit toujours savoir qu'une commande est arrivée.
   */
  function bip({ forcer = false } = {}) {
    if (!forcer && !sonActif()) return false;
    try {
      const ctx = contexteAudio();
      if (!ctx) return false;
      const jouer = (frequence, debut, duree) => {
        const oscillateur = ctx.createOscillator();
        const gain = ctx.createGain();
        oscillateur.type = 'sine';
        oscillateur.frequency.value = frequence;
        gain.gain.setValueAtTime(0.0001, ctx.currentTime + debut);
        gain.gain.exponentialRampToValueAtTime(0.14, ctx.currentTime + debut + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + debut + duree);
        oscillateur.connect(gain).connect(ctx.destination);
        oscillateur.start(ctx.currentTime + debut);
        oscillateur.stop(ctx.currentTime + debut + duree + 0.01);
      };
      jouer(880, 0, 0.18);
      jouer(1180, 0.2, 0.22);
      return true;
    } catch (_) {
      etat.sonDisponible = false;
      return false;
    }
  }

  function reglerSon(actif) {
    localStorage.setItem(AUDIO.cle, actif ? 'oui' : 'non');
    emettre('son', actif);
  }

  // ------------------------------------------------------------------ compteurs et badge
  let dernierBadgeNatif = null;
  function badgeNatif(n) {
    if (n === dernierBadgeNatif) return;
    dernierBadgeNatif = n;
    try {
      const action = n ? navigator.setAppBadge?.(n) : navigator.clearAppBadge?.();
      action?.catch(() => { if (dernierBadgeNatif === n) dernierBadgeNatif = null; });
    } catch (_) { dernierBadgeNatif = null; }
  }
  /** Dessine le compteur rouge dans le menu, quelle que soit la rubrique ouverte. */
  function dessinerBadge(valeur) {
    const n = Math.max(0, Math.trunc(Number(valeur) || 0));
    // Le badge de l’icône est synchronisé avec les lectures du compte par OrderPush.
    document.querySelectorAll('#menu a[data-cle="commandes"], #menu a[data-cle="circuit"]').forEach((lien) => {
      let puce = lien.querySelector('.puce-nombre');
      if (n <= 0) { puce?.remove(); return; }
      if (!puce) {
        puce = document.createElement('span');
        puce.className = 'puce-nombre';
        lien.appendChild(puce);
      }
      puce.textContent = n > 99 ? '99+' : String(n);
      puce.setAttribute('aria-label', `${n} nouvelle${n > 1 ? 's' : ''} commande${n > 1 ? 's' : ''}`);
    });
    // Le titre de l'onglet suit : un serveur qui a l'onglet en arrière-plan voit le changement.
    const base = (document.title || '').replace(/^\(\d+\+?\)\s*/, '');
    document.title = n > 0 ? `(${n > 99 ? '99+' : n}) ${base}` : base;
  }

  /**
   * Le flux historique (`/orders/events`) nomme le compteur `nouvelles`, le circuit `nouvelle`.
   * Les deux alimentent la même page : on ramène tout au vocabulaire du circuit, sinon le badge
   * resterait figé alors que la commande est bien arrivée (défaut constaté en recette).
   */
  function normaliserCompteurs(compteurs) {
    const c = { ...compteurs };
    if (c.nouvelle === undefined && c.nouvelles !== undefined) c.nouvelle = Number(c.nouvelles) || 0;
    if (c.acceptee === undefined && c.en_cours !== undefined) c.acceptee = Number(c.en_cours) || 0;
    if (c.servie_jour === undefined && c.servies !== undefined) c.servie_jour = Number(c.servies) || 0;
    return c;
  }

  function majCompteurs(compteurs) {
    if (!compteurs) return;
    etat.compteurs = { ...etat.compteurs, ...normaliserCompteurs(compteurs) };
    dessinerBadge(etat.compteurs.nouvelle);
    emettre('compteurs', etat.compteurs);
  }

  // ------------------------------------------------------------------ flux temps réel
  const parametres=()=>new URLSearchParams({since:etat.curseur.at,...(etat.curseur.id?{after:etat.curseur.id}:{})});
  const avancerCurseur=commandes=>{
    for(const c of commandes){if(!c.cursor_at||!c.order_id)continue;const key=c.cursor_at+'|'+c.order_id;
      if(key>etat.curseur.at+'|'+(etat.curseur.id||''))etat.curseur={at:c.cursor_at,id:c.order_id};}
  };
  function traiterPaquet(donnees, { silencieux = false, rattrapage = false } = {}) {
    if (!donnees) return;
    if (donnees.compteurs) majCompteurs(donnees.compteurs);
    const recues = donnees.commandes || [];
    avancerCurseur(recues);
    const nouvelles = recues.filter((c) => {
      const id = c.order_id || c.id;
      if (!id || etat.dejaVues.has(id)) return false;
      etat.dejaVues.add(id);
      return true;
    });
    if (nouvelles.length) {
      etat.nouvelles = [...nouvelles, ...etat.nouvelles].slice(0, 300);
      emettre('nouvelles', { commandes: nouvelles, silencieux: silencieux || rattrapage });
      // Le son seulement pour une VRAIE nouveauté, jamais au rattrapage d'une coupure :
      // sinon, une reconnexion ferait sonner des commandes déjà traitées.
      if (!silencieux && !rattrapage) {
        const joue = bip();
        annoncer(nouvelles.length);
        emettre('alerte', { sonJoue: joue, nombre: nouvelles.length });
      }
    }
    emettre('donnees', { commandes: recues, compteurs: etat.compteurs });
  }

  /**
   * Annonce VISIBLE d'une nouvelle commande, quelle que soit la rubrique ouverte.
   * Elle vivait auparavant dans la vue « Commandes » : un serveur sur « Mes tables » n'entendait
   * qu'un bip, sans message. C'est ici, une seule fois, pour toute la page — donc sans doublon.
   */
  function annoncer(nombre) {
    if (!window.UI || typeof UI.message !== 'function') return;
    const texte = nombre === 1 ? 'Nouvelle commande reçue.' : `${nombre} nouvelles commandes reçues.`;
    const boite = UI.message(texte, 'succes');
    if (!boite) return;
    boite.setAttribute('role', 'alert');
    // Si le son n'a pas pu être joué, on le dit : l'alerte visuelle suffit à travailler.
    if (!etat.sonDisponible) {
      const precision = document.createElement('span');
      precision.className = 'petit-texte';
      precision.textContent = ' (le son est indisponible sur cet appareil)';
      boite.appendChild(precision);
    }
  }

  function majEtat(type) {
    etat.etatFlux = type;
    emettre('etat', type);
  }

  async function rafraichirCompteurs() {
    if (!etat.venueId) return;
    try {
      const compteurs = await API.get(`/api/venues/${etat.venueId}/circuit/compteurs`, { silencieux: true });
      majCompteurs(compteurs);
    } catch (_) { /* réseau absent : le prochain tour réessaiera */ }
  }

  /** La liste des commandes « Nouvelle », chargée une fois puis tenue à jour par le flux. */
  async function rafraichirNouvelles() {
    if (!etat.venueId) return [];
    const donnees = await API.get(`/api/venues/${etat.venueId}/circuit?etape=nouvelle`, { silencieux: true });
    etat.nouvelles = donnees.commandes || [];
    etat.nouvelles.forEach((c) => etat.dejaVues.add(c.id));
    if (donnees.compteurs) majCompteurs(donnees.compteurs);
    emettre('liste', etat.nouvelles);
    return etat.nouvelles;
  }

  function ouvrirFlux() {
    if (etat.source || !window.EventSource || !etat.venueId) return;
    try {
      etat.source = new EventSource(
        `/api/venues/${etat.venueId}/events?${parametres()}`);
    } catch (_) { etat.source = null; return; }

    etat.source.addEventListener('commande', (evenement) => {
      try { traiterPaquet(JSON.parse(evenement.data)); }
      catch (_) { /* trame illisible : le sondage de secours rattrapera */ }
    });
    etat.source.addEventListener('ouvert', () => majEtat('en-ligne'));
    etat.source.onopen = () => majEtat('en-ligne');
    etat.source.addEventListener('ferme', () => { fermerFlux(); majEtat('secours'); });
    etat.source.onerror = () => {
      fermerFlux();
      majEtat(navigator.onLine ? 'reconnexion' : 'hors-ligne');
      // Le sondage de secours prend le relais immédiatement, puis retente le flux.
      rafraichirCompteurs();
    };
  }

  function fermerFlux() { etat.source?.close(); etat.source = null; }

  function demarrerSondage() {
    if (etat.sondage) return;
    etat.sondage = setInterval(async () => {
      if (document.hidden || !navigator.onLine) return;
      // Toutes les 20 s : le compteur reste juste même si le flux est coupé par un pare-feu.
      if(!etat.source){await rattraperAnnonces();ouvrirFlux();}else await rafraichirCompteurs();          // nouvelle tentative, avec le curseur à jour
    }, 20000);
  }

  /**
   * Démarre le suivi pour un établissement. Appelé UNE fois par page, dès que l'établissement
   * est connu. Sans effet si déjà démarré pour le même établissement (aucun doublon de flux).
   */
  function demarrer(venueId) {
    if (!venueId) return;
    if (etat.demarre && etat.venueId === venueId) return;
    arreter();
    etat.venueId = venueId;
    etat.demarre = true;
    etat.curseur={at:new Date(Date.now()-5000).toISOString().replace(/Z$/,'000Z'),id:null};
    etat.dejaVues.clear();
    rafraichirCompteurs();
    rafraichirNouvelles().catch(() => {});
    ouvrirFlux();
    demarrerSondage();
    window.addEventListener('online', auRetourReseau);
    window.addEventListener('offline', horsReseau);
    document.addEventListener('visibilitychange', auRetourOnglet);
  }

  function arreter() {
    fermerFlux();
    if (etat.sondage) clearInterval(etat.sondage);
    etat.sondage = null;
    etat.demarre = false;etat.generation++;etat.rattrapageActif=false;
    window.removeEventListener('online', auRetourReseau);
    window.removeEventListener('offline', horsReseau);
    document.removeEventListener('visibilitychange', auRetourOnglet);
  }

  async function rattraperAnnonces(){
    if(!etat.demarre||etat.rattrapageActif||!navigator.onLine)return;
    const generation=etat.generation,venue=etat.venueId;etat.rattrapageActif=true;
    try{for(let i=0;i<10;i++){
      const data=await API.get(`/api/venues/${venue}/order-announcements?${parametres()}`,{silencieux:true});
      if(generation!==etat.generation)return;
      traiterPaquet(data,{rattrapage:true});if(data.commandes.length<50)break;
    }}catch{}finally{if(generation===etat.generation)etat.rattrapageActif=false;}
  }
  async function auRetourReseau() {
    majEtat('en-ligne');fermerFlux();await rattraperAnnonces();if(etat.demarre)ouvrirFlux();
  }

  function horsReseau() { fermerFlux();majEtat('hors-ligne'); }

  async function auRetourOnglet() {
    if (document.hidden) return;
    await rafraichirCompteurs();
    if (!etat.source) ouvrirFlux();
  }

  // ------------------------------------------------------------------ actions du circuit
  async function agir(action, orderId, { motif = null } = {}) {
    const chemin = `/api/venues/${etat.venueId}/circuit/${orderId}/${action}`;
    const resultat = await API.post(chemin, motif ? { motif } : {});
    if (resultat?.compteurs) majCompteurs(resultat.compteurs);
    // On retire la commande de la liste partagée : elle n'est plus « Nouvelle ».
    if (action === 'accepter' || action === 'annuler') {
      etat.nouvelles = etat.nouvelles.filter((c) => c.id !== orderId);
      emettre('liste', etat.nouvelles);
    }
    emettre('action', { action, orderId, resultat });
    return resultat;
  }

  /**
   * Lit une des trois vues. `etape` : nouvelle | acceptee | servie.
   * « servie » passe par /circuit/servies, qui lit le JOUR (et accepte une date passée) tout en
   * renvoyant les compteurs : l'écran n'a donc jamais besoin d'un second appel.
   */
  async function lire(etape, { jour = null } = {}) {
    const chemin = etape === 'servie'
      ? `/api/venues/${etat.venueId}/circuit/servies${jour ? `?jour=${encodeURIComponent(jour)}` : ''}`
      : `/api/venues/${etat.venueId}/circuit?etape=${etape}`;
    const donnees = await API.get(chemin, { silencieux: true });
    if (donnees.compteurs) majCompteurs(donnees.compteurs);
    if (etape === 'nouvelle') { etat.nouvelles = donnees.commandes || []; }
    return donnees;
  }

  return {
    demarrer, arreter, sur, agir, lire,
    rafraichirCompteurs, rafraichirNouvelles,
    majCompteurs, normaliserCompteurs, dessinerBadge, traiterPaquet, annoncer,
    bip, reglerSon, sonActif,
    etat,
    /** Compatibilité : certaines vues appelaient `COMMANDES.notifications(...)`. */
    notificationsCompat: { demarrer: () => demarrer(etat.venueId), arreter },
  };
})();
