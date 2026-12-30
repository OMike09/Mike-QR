/* Amorçage de l'espace marchand.
   Deux situations seulement au démarrage :
     • compte validé → coquille complète, navigation par ancre (#/produits…) ;
     • compte en attente / refusé / suspendu → écran d'état avec le motif, sans aucune rubrique.
   Aucun écran ne reste vide : si une donnée manque, un message l'explique. */

window.APP = (() => {
  'use strict';

  const { echapper, message, viderMessages, confirmer } = UI;

  const etat = {
    compte: null,
    etablissement: null,
    acces: false,
    filtresProduits: { categorie: '', recherche: '', statut: 'tous' },
    vueCourante: '',
  };

  // Délégation : les boutons des écrans d'état sont créés après le chargement.
  document.addEventListener('click', (evenement) => {
    const cible = evenement.target instanceof Element ? evenement.target.closest('[data-deconnexion]') : null;
    if (!cible) return;
    evenement.preventDefault();
    NavigationRetour.logout(cible);
  });

  // L'espace est fixé par la page qui nous sert : /espace/ (marchand) ou /equipe/ (personnel).
  // Les deux partagent les mêmes scripts et les mêmes routes ; seules les rubriques diffèrent.
  const ESPACE = (document.getElementById('coquille') || {}).dataset
    ? (document.getElementById('coquille').dataset.espace || 'marchand') : 'marchand';

  const hotelRestauration = new URLSearchParams(location.search).get('restauration');
  const restaurationActive = () => Boolean(hotelRestauration && (etat.etablissement?.isOwner||etat.compte?.roles?.includes('hotel_employee')) && etat.etablissement?.type==='hotel' && hotelRestauration===etat.etablissement.id);
  const restaurationVues = new Set(['commandes','historique','tables','tables-stats','consignations','produits','categories','service-reglages','parametres']);

  /** Rubriques visibles : on n'affiche que ce que le compte peut réellement ouvrir. */
  function rubriques() {
    const peut = (etat.compte && etat.compte.peut) || {};
    const commun=etat.etablissement?.typeProfile==='common'&&etat.etablissement?.typeEnabled;
    const toutes = [
      { cle: 'tableau-de-bord', titre: 'Tableau de Bord', vue: () => VUES.tableauDeBord, espaces: ['marchand'], si: () => peut.qrPublic || etat.compte?.roles?.includes('merchant') },
      { cle: 'tableau-de-bord', titre: 'Tableau de Bord', vue: () => tableauEquipe, espaces: ['marchand', 'personnel'], si: () => !peut.qrPublic && !etat.compte?.roles?.includes('merchant') },
      { cle: 'etablissement', titre: 'Mon Établissement', vue: () => VUES.etablissement, espaces: ['marchand'], si: () => peut.qrPublic || etat.compte?.permissions?.includes('venue.update') },
      { cle: 'categories', titre: 'Catégories', vue: () => VUES.categories, espaces: ['marchand'], si: () => peut.qrPublic || etat.compte?.permissions?.includes('catalog.manage') },
      { cle: 'produits', titre: 'Mes Produits', vue: () => VUES.produits, espaces: ['marchand'], si: () => peut.qrPublic || etat.compte?.permissions?.includes('catalog.manage') },
      { cle: 'tables', titre: 'Mes Tables', vue: () => TABLES.vue, espaces: ['marchand', 'personnel'], si: () => peut.tables },
      { cle: 'tables-stats', titre: 'Statistiques de Scans', vue: () => TABLES.vueStats, espaces: ['marchand', 'personnel'],
        horsMenu: true, si: () => peut.stats },
      // Une seule rubrique « Commandes » : elle contient les trois vues (Nouvelles / Acceptées /
      // Servies). L'ancienne rubrique « Commandes validées et payées » n'est plus proposée : les
      // commandes servies se lisent dans la troisième vue et dans l'historique.
      { cle: 'commandes', titre: 'Commandes', vue: () => VUES_CIRCUIT.service(),
        espaces: ['marchand', 'personnel'], si: () => peut.commandes },
      { cle: 'historique', titre: 'Historique des Commandes', vue: () => VUES_COMMANDES.historique(),
        espaces: ['marchand', 'personnel'], si: () => peut.commandes },
      { cle: 'equipe', titre: 'Mon Équipe', vue: () => VUES_EQUIPE.vue, espaces: ['marchand', 'personnel'], si: () => peut.equipe },
      // Phase 6.5 (§3) : le QR public du menu appartient au marchand propriétaire, lui seul le
      // génère et le révoque. La rubrique n'apparaît pas aux autres comptes (serveur compris).
      { cle: 'qr-public', titre: etat.etablissement?.typeProfile==='common'&&etat.etablissement?.typeEnabled?'QR public de l’établissement':'QR Public du Menu', vue: () => QR_PUBLIC.vue, espaces: ['marchand', 'personnel'],
        si: () => peut.qrPublic },
      // Phase 6.5 (§5) : stocks et ruptures. Lecture pour qui détient stock.view, gestes d'ajustement
      // seulement pour qui détient stock.adjust (le serveur le revérifie de toute façon).
      { cle:'stocks', titre:commun?'Dépenses et justificatifs':'Stocks et Dépenses', vue:()=>commun?APPROVISIONNEMENT.depenses:APPROVISIONNEMENT.combined, espaces:['marchand','personnel'], si:()=>commun?peut.acheterStock:(peut.stocks||peut.approvisionnement||peut.acheterStock) },
      { cle: 'consignations', titre: 'Consignations et Crédits', vue: () => CREDITS.combined,
        espaces: ['marchand', 'personnel'], si: () => peut.consignations },
      { cle:'encaissements-manuels',titre:'Encaissements manuels',vue:()=>VUES.encaissementsManuels,espaces:['marchand'],si:()=>commun&&etat.etablissement?.isOwner },
      { cle: 'messages', titre: 'Messages', vue: () => MessagesInternes.vue, espaces: ['marchand','personnel'], si: () => ESPACE === 'marchand' || peut.equipe || peut.commandes },
      // Réglages qui changent le TRAVAIL du personnel : stock visible, téléphone, son.
      { cle: 'service-reglages', titre: 'Service des Commandes', vue: () => VUES_REGLAGES_SERVICE.vue(),
        espaces: ['marchand', 'personnel'], horsMenu: ESPACE === 'marchand', si: () => peut.parametres || peut.commandes },
      { cle: 'parametres', titre: 'Paramètres', vue: () => VUES.theme, espaces: ['marchand', 'personnel'],
        si: () => ESPACE === 'personnel' ? peut.commandes : peut.gererTables || peut.equipe || peut.parametres || peut.commandes },
      { cle: 'compte', titre: 'Mon Compte', horsMenu:true, vue: () => VUES.compte, espaces: ['marchand', 'personnel'] },
    ];
    const metier=new Set(['tables','tables-stats','commandes','historique','service-reglages']);
    return toutes.filter(r=>!restaurationActive()||restaurationVues.has(r.cle)).filter((rubrique) => !(commun&&!restaurationActive()&&metier.has(rubrique.cle))).filter((rubrique) => rubrique.espaces.includes(ESPACE)
      && (!rubrique.si || rubrique.si()));
  }
  async function tableauEquipe(conteneur) {
    const { compte, etablissement } = etat;
    const peut = compte?.peut || {};
    const role = compte?.roles?.includes('venue_manager') ? 'Gérant' :
      compte?.roles?.includes('waitress') ? 'Serveuse' : 'Service';
    let nouvelles = null;
    let confirmees = null;
    if (peut.commandes && etablissement?.id) {
      try {
        const compteurs = await API.get(`/api/venues/${encodeURIComponent(etablissement.id)}/orders/compteurs`);
        nouvelles = Number(compteurs.nouvelles ?? 0);
        confirmees = [compteurs.acceptees, compteurs.en_preparation, compteurs.pretes]
          .reduce((total, valeur) => total + Number(valeur ?? 0), 0);
      } catch (_) { /* le lien de service reste utilisable si les compteurs sont indisponibles */ }
    }
    const liens = [[peut.commandes,'commandes','Consulter les commandes'],[peut.tables,'tables','Voir les tables'],
      [peut.stats,'tables-stats','Voir les statistiques de scans'],[peut.equipe,'equipe','Gérer l’équipe'],
      [peut.stocks || peut.approvisionnement,'stocks','Stocks et dépenses'],[peut.consignations,'consignations','Consignations et crédits']];
    conteneur.innerHTML = `<div class="entete-page"><div><h1>Tableau de bord · ${role}</h1>
      <p>${echapper(etablissement?.name || '')}</p></div></div><section class="carte">
      ${nouvelles !== null ? `<p class="compteur-service">Nouvelles commandes : <strong>${nouvelles}</strong></p>` : ''}
      ${confirmees !== null ? `<p><a class="bouton secondaire" href="#/commandes?etape=acceptee">Commandes en cours : <strong>${confirmees}</strong></a></p>` : ''}
      <div class="actions-fiche">${liens.filter(([accord])=>accord).map(([, route, libelle])=>
        `<a class="bouton secondaire" href="#/${route}">${libelle}</a>`).join('')}</div>
      ${liens.some(([accord])=>accord) ? '' : '<p>Aucune action de service n’est autorisée pour votre compte.</p>'}</section>`;
  }
  let RUBRIQUES = [];

  const dessinsMenu = Object.freeze({
    'tableau-de-bord': '<path d="M3 11 12 3l9 8M5 10v10h14V10M10 20v-6h4v6"/>',
    etablissement: '<path d="M4 10v10h16V10M3 10l2-6h14l2 6M3 10h18M9 20v-6h6v6"/>',
    categories: '<path d="M3 7h7l2 2h9v10H3zM3 7V5h7l2 2h7v2"/>',
    produits: '<path d="M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10M8 5l9 4v3"/>',
    tables: '<path d="M3 9h18v4H3zM6 13v7m12-7v7M6 9V6h12v3"/>',
    'tables-stats': '<path d="M4 4v16h16M8 16v-4m5 4V8m5 8V5"/>',
    commandes: '<path d="M8 5H5v16h14V5h-3M9 3h6v4H9zM8 11h8m-8 4h8m-8 3h5"/>',
    historique: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l4 2"/>',
    equipe: '<circle cx="9" cy="7" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2M16 4a3 3 0 0 1 0 6m2 4a5 5 0 0 1 3 4v2"/>',
    'qr-public': '<path d="M3 3h6v6H3zM15 3h6v6h-6zM3 15h6v6H3zM13 12h3v4h5m-8 1v4h4v-2m4 1v1"/>',
    stocks: '<path d="M3 9h18v11H3zM2 5h20v4H2zM9 13h6"/>',
    consignations: '<path d="M4 6h15l2 3v10H4zM4 6V4h13m4 7h-7v5h7m-4-2h.1"/>',
    'encaissements-manuels': '<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.1m12 0h.1"/>',
    messages: '<path d="M4 4h16v12H9l-5 4zM8 8h8m-8 4h6"/>',
    'service-reglages': '<path d="M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-6 2v4"/>',
    parametres: '<path d="M10 3h4l.6 2.6 2 .9L19 5.3l2 3.4-1.9 1.8v2.9l1.9 1.8-2 3.4-2.4-1.2-2 .9L14 21h-4l-.6-2.6-2-.9L5 18.7l-2-3.4 1.9-1.8v-2.9L3 8.8l2-3.4 2.4 1.2 2-.9z"/><circle cx="12" cy="12" r="3"/>',
    compte: '<circle cx="12" cy="8" r="4"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/>',
    cadeaux: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M5 12v8h14v-8M12 8v12M12 8H8a2.5 2.5 0 1 1 2.2-3.7L12 8zm0 0h4a2.5 2.5 0 1 0-2.2-3.7L12 8z"/>',
    reservations: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18m-13 5 2 2 5-4"/>',
    'prise-commande': '<path d="M4 6h12M4 11h9M4 16h5m7 0h6m-3-3v6"/>',
  });
  const iconeMenu = cle => `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false" style="flex-shrink:0">${Object.hasOwn(dessinsMenu, cle) ? dessinsMenu[cle] : '<path d="M5 6h14M5 12h14M5 18h14"/>'}</svg>`;

  window.KleanIconeLienMenu = (lien, cle) => {
    lien.classList.add('menu-lien-illustre');
    lien.insertAdjacentHTML('afterbegin', iconeMenu(cle));
  };

  function marquerMenu(cle) {
    document.querySelectorAll('#menu a[data-cle]').forEach((lien) => {
      if (lien.dataset.cle === cle) lien.setAttribute('aria-current', 'page');
      else lien.removeAttribute('aria-current');
    });
  }

  /**
   * Familles du profil courant.
   * Attention : ESPACE désigne l'INTERFACE ouverte (/espace/ ou /equipe/), pas le métier de la
   * personne. Un gérant se connecte sur /espace/ et se voit proposer les rubriques de son rôle :
   * c'est donc la présence des rubriques de direction qui décide, et non l'URL.
   */
  function famillesDuProfil(visibles) {
    if (!window.FAMILLES || !window.grouperEnFamilles) return null;
    const cles = new Set((visibles || []).map((r) => r.cle));
    const direction = ['produits', 'categories', 'etablissement', 'equipe'].some((c) => cles.has(c));
    return window.FAMILLES[direction ? 'marchand' : 'equipe'];
  }

  const prisesSurPlace = () => ['bar','restaurant','maquis'].includes(String(etat.etablissement?.type||etat.etablissement?.venue_type||'').toLowerCase());
  async function ouvrirPriseCommande() {
    const id=etat.etablissement?.id;
    if(!id||!prisesSurPlace()||!etat.compte?.peut?.commandes)return;
    try {
      const roles=etat.compte?.roles||[];const affectationsSeules=ESPACE==='personnel'&&roles.some(r=>['waiter','waitress'].includes(r))&&!roles.includes('venue_manager');
      const tables=await API.get(`/api/venues/${encodeURIComponent(id)}/tables${affectationsSeules?'?mine=1':''}`);
      const places=(Array.isArray(tables)?tables:[]).filter(t=>t.qr_active&&t.is_active!==false&&t.statut!=='desactivee'&&/^[a-zA-Z0-9-]{3,80}$/.test(t.public_code||'')).map(t=>({code:t.public_code,label:t.label||`Table ${t.number??''}`}));
      if(!places.length){UI.message('Aucune table ou salon avec un QR actif. Activez un QR dans Mes tables.','erreur');return;}
      sessionStorage.setItem('md_prise_commande',JSON.stringify({places,expire:Date.now()+300000,retour:location.pathname}));
      location.assign('/q/'+encodeURIComponent(places[0].code)+'?prise=1');
    }catch(e){UI.message(e.message||'Impossible de charger les tables et salons.','erreur');}
  }

  function construireMenu() {
    RUBRIQUES = rubriques();
    const menu = document.getElementById('menu');
    const visibles = RUBRIQUES.filter((rubrique) => !rubrique.horsMenu && !(ESPACE==='personnel'&&VenueFeatures.state(etat.featureFlags,rubrique.cle).staff_hidden&&!VenueFeatures.state(etat.featureFlags,rubrique.cle).admin_disabled));
    menu.onclick=e=>{if(e.target.closest('[data-prise-commande]')){e.preventDefault();void ouvrirPriseCommande();}};
    const bas = ['messages','parametres'].map(cle=>visibles.find(r=>r.cle===cle)).filter(Boolean);
    const travail = visibles.filter(r=>!bas.includes(r));
    const familles = famillesDuProfil(travail);
    const ligne = (rubrique) => `
      <a href="#/${rubrique.cle}" data-cle="${rubrique.cle}"${rubrique.famille ? ` data-famille="${rubrique.famille}"` : ''}>${iconeMenu(rubrique.cle)}<span>${echapper(rubrique.titre)}</span>${rubrique.cle === 'messages' ? '<span data-badge-messages hidden style="background:#b91c1c;color:white;border-radius:999px;padding:0 6px"></span>' : rubrique.cle === 'annonces' ? '<span class="badge-annonces" hidden aria-label="0 message non lu">0</span>' : ''}</a>${rubrique.cle==='commandes'&&prisesSurPlace()?`<a href="#/commandes" data-prise-commande>${iconeMenu('prise-commande')}<span>Prendre une commande</span></a>`:''}`;
    // Le compteur rouge n'est PAS écrit ici : le noyau (CIRCUIT) le pose sur le lien, depuis
    // n'importe quelle rubrique. Un menu reconstruit ne peut donc pas perdre le compteur ni en
    // afficher un périmé.
    // §7 : le menu est regroupé en familles. Un écran non déclaré n'est jamais perdu (famille « Autres »).
    let htmlMenu;
    if (familles) {
      const groupes = window.grouperEnFamilles(travail, familles);
      const connues = new Set(familles.flatMap((f) => f.vues));
      htmlMenu = groupes.map((groupe) => `<div class="famille"><div class="famille-titre">${echapper(groupe.titre)}</div>`
        + groupe.rubriques.map((r) => ligne({ ...r, famille: connues.has(r.cle) ? groupe.cle : null })).join('')
        + '</div>').join('');
    } else {
      htmlMenu = travail.map(ligne).join('');
    }
    menu.innerHTML = (restaurationActive()?`<a href="/hotellerie/?hotel=${encodeURIComponent(hotelRestauration)}#restauration">← Retour à Hôtellerie</a><div class="famille-titre">Restauration</div>`:'') + htmlMenu
      + '<div class="separateur"></div>'
      + `<div data-account-menu hidden>${bas.map(ligne).join('')}</div><button class="bouton discret" type="button" id="deconnexion" data-deconnexion style="justify-content:flex-start;width:100%">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><path d="M15 12H4m4-4-4 4 4 4"/><path d="M9 4h8a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H9"/></svg>
          <span>Se déconnecter</span></button>`;
    window.MessagesInternes?.badge();
  }

  /** Relit les droits effectifs (ils peuvent changer pendant la session, côté serveur). */
  async function rafraichirDroits() {
    const etatComplet = await API.get('/api/equipe/etat'+(hotelRestauration?'?restauration='+encodeURIComponent(hotelRestauration):''), { silencieux: true });
    etat.compte = { ...(etat.compte || {}), ...etatComplet.compte, peut: etatComplet.peut,
      permissions: etatComplet.permissions, espace: etatComplet.espace };
    if (!etat.etablissement && etatComplet.etablissement) etat.etablissement = etatComplet.etablissement;
    etat.featureFlags=await VenueFeatures.load(etat.etablissement?.id);
    RUBRIQUES = rubriques();
    construireMenu();
    return etatComplet;
  }

  function afficherEtablissement() {
    const etab = etat.etablissement || {};
    const carte = document.getElementById('etab-carte');
    const sousTitre = [UI.TYPES_ETABLISSEMENT[etab.type], etab.city || etab.ville].filter(Boolean).join(' · ');
    carte.innerHTML = `<div style="min-width:0"><div class="nom">${echapper(etab.name || 'Établissement')}</div>
      ${sousTitre ? `<div class="type">${echapper(sousTitre)}</div>` : ''}</div>`;
    document.getElementById('nom-etab-mobile').textContent = etab.name || 'Espace marchand';
    document.title = `${etab.name || 'Espace marchand'} — Klean Services`;

  }

  /** Mouvement du menu sur téléphone : le bouton reste utilisable, le voile ferme. */
  function menuMobile() {
    const barre = document.getElementById('barre');
    const bouton = document.getElementById('ouvrir-menu');
    const voile = document.getElementById('voile');
    const fermer = () => {
      barre.classList.remove('ouverte'); voile.hidden = true; bouton.setAttribute('aria-expanded', 'false');
    };
    bouton.addEventListener('click', () => {
      const ouvert = barre.classList.toggle('ouverte');
      voile.hidden = !ouvert;
      bouton.setAttribute('aria-expanded', String(ouvert));
    });
    voile.addEventListener('click', fermer);
    document.getElementById('menu').addEventListener('click', e => {
      const lien=e.target.closest('a[data-cle]');
      if (lien) fermer();
      if (ESPACE==='personnel' && lien?.dataset.cle==='commandes' && ['#/commandes','#/circuit'].includes(location.hash) && lien.hash===location.hash) {e.preventDefault();void afficherVue();}
    });
    document.addEventListener('keydown', e => {if(e.key==='Escape') fermer();});
    window.addEventListener('hashchange', fermer);
  }

  async function afficherVue() {
    // Les droits doivent être chargés AVANT de résoudre une route directe (ex. #/commandes).
    // Sinon le premier rendu ne connaît que les permissions minimales de /api/merchant/state
    // et retombe silencieusement sur le tableau de bord, même si le rôle peut ouvrir cette vue.
    try {
      await rafraichirDroits();
      etat.droitsFrais = true;
    } catch (_) { /* la vue expliquera le refus éventuel */ }
    const cle = (window.location.hash.replace(/^#\/?/, '') || 'tableau-de-bord').split('?')[0];
    if (!RUBRIQUES.length) RUBRIQUES = rubriques();
    const rubrique = RUBRIQUES.find((r) => r.cle === cle) || RUBRIQUES[0];
    const conteneur = document.getElementById('vue');
    window.NavigationRetour?.mount(conteneur);
    viderMessages();
    // Une boîte de dialogue ouverte appartient à la rubrique quittée : on la referme, sinon
    // elle recouvrirait la nouvelle page et bloquerait les clics.
    document.querySelectorAll('dialog[open]').forEach((dialogue) => dialogue.close());
    const flag=VenueFeatures.state(etat.featureFlags,rubrique.cle);if(flag.admin_disabled||ESPACE==='personnel'&&flag.staff_hidden){conteneur.innerHTML='<p class="message avertissement" role="alert"></p>';conteneur.firstElementChild.textContent=flag.admin_disabled?VenueFeatures.message:'Cette fonctionnalité n’est pas accessible depuis votre compte personnel.';return;}
    marquerMenu(rubrique.cle);
    etat.vueCourante = rubrique.cle;
    // Conserver l’ancienne vue pendant le chargement évite le saut vers le haut.
    if(!conteneur.firstElementChild)conteneur.innerHTML = UI.chargement('Chargement…');

    // Chaque affichage porte un numéro. Une vue lente (rafraîchissement d'une liste, réseau)
    // ne peut plus écraser la rubrique ouverte entre-temps : seule la dernière gagne.
    etat.rendu = (etat.rendu || 0) + 1;
    const monRendu = etat.rendu;
    // La vue travaille dans un conteneur détaché, puis on échange le contenu d'un bloc :
    // jamais d'écran à moitié dessiné, jamais de bouton cliquable avant les données.
    // La vue dessine dans un bloc neuf, hors du document. Une fois terminée, ce bloc REMPLACE
    // le précédent : il reste ensuite attaché, donc les rafraîchissements internes des vues
    // (après un ajout de produit, par exemple) continuent de fonctionner normalement.
    const cible = document.createElement('div');
    cible.className = 'vue-interne';
    try {
      await rubrique.vue()(cible, etat);
      if (monRendu !== etat.rendu) return;
      conteneur.replaceChildren(cible);
      // Aucun déplacement programmatique après le rendu de la rubrique.
      // La rubrique ouverte peut avoir changé le contenu du menu (compteurs, droits) : on le
      // reconstruit et on remet la marque « page courante », sinon deux entrées semblent actives.
      construireMenu();
      marquerMenu(rubrique.cle);
    } catch (erreur) {
      if (erreur.code === 'SESSION') return;
      if (monRendu !== etat.rendu) return;
      conteneur.innerHTML = `<div class="carte"><div class="message erreur">${echapper(erreur.message)}</div>
        <button class="bouton secondaire" type="button" id="reessayer">Réessayer</button></div>`;
      conteneur.querySelector('#reessayer')?.addEventListener('click', afficherVue);
    }
  }

  /** Écran d'attente / refus / suspension : le motif est affiché tel qu'enregistré. */
  function ecranEtat() {
    const etab = etat.etablissement || {};
    const compte = etat.compte || {};
    const statut = compte.statut || 'pending';
    const motif = compte.motif || etab.statusMotif || '';
    const textes = {
      pending: {
        titre: 'Votre inscription est en attente de validation',
        texte: 'Un administrateur de la plateforme doit approuver votre établissement. Vous recevrez l’autorisation dès que ce sera fait : il suffira alors de vous reconnecter.',
        classe: 'info',
      },
      refused: {
        titre: 'Votre inscription a été refusée',
        texte: 'Votre demande n’a pas été acceptée. Le motif enregistré par l’administrateur est indiqué ci-dessous.',
        classe: 'erreur',
      },
      suspended: {
        titre: 'Votre accès est suspendu',
        texte: 'Votre compte ne peut plus accéder à l’espace marchand pour le moment. Contactez l’administrateur de la plateforme.',
        classe: 'erreur',
      },
      archived: {
        titre: 'Ce compte n’est plus actif',
        texte: 'Contactez l’administrateur de la plateforme pour toute question.',
        classe: 'erreur',
      },
    };
    // Le QR d'activation a été RETIRÉ (décision A) : un compte validé n'attend plus de QR. S'il
    // n'a pas d'établissement, c'est un rattachement qui manque, et le message doit le dire ainsi.
    const texte = textes[statut] || textes.pending;
    const sansEtablissement = ['active', 'activated'].includes(statut) && !etat.etablissement;
    document.getElementById('demarrage').innerHTML = `
      <div class="marque" style="margin-bottom:20px">${iconeMenu('etablissement')} Klean Services · Espace marchand</div>
      <div class="carte-publique">
        <h1>${echapper(texte.titre)}</h1>
        <div class="message ${texte.classe}">${echapper(texte.texte)}</div>
        ${sansEtablissement ? `<div class="separation"></div>
        <p style="font-weight:600;margin-bottom:6px">Que faire maintenant</p>
        <p style="margin:0 0 10px">Votre compte est validé, mais aucun établissement n’y est encore rattaché.
          Demandez à l’administration de rattacher votre établissement à ce compte. Aucun QR code n’est
          nécessaire : vous vous connectez avec votre identifiant et votre mot de passe.</p>` : ''}
        <div class="ligne-info"><dt>Établissement</dt><dd>${echapper(etab.name || '—')}</dd></div>
        <div class="ligne-info"><dt>Statut</dt><dd>${echapper((UI.STATUTS[statut] || {}).libelle || statut)}</dd></div>
        ${motif ? `<div class="ligne-info"><dt>Motif communiqué</dt><dd>${echapper(motif)}</dd></div>` : ''}
        <div class="separation"></div>
        <div style="display:flex;gap:10px;flex-wrap:wrap">
          <button class="bouton" type="button" id="revérifier">Vérifier à nouveau</button>
          <button class="bouton secondaire" type="button" data-deconnexion>Se déconnecter</button>
        </div>
        <p class="petit-texte" style="margin-top:14px">Vous pouvez aussi consulter l’état de votre demande sans vous connecter : <a href="/inscription/#etat">suivre ma demande</a>.</p>
      </div>`;
    document.getElementById('revérifier').addEventListener('click', () => window.location.reload());
    document.getElementById('demarrage').hidden = false;
  }

  async function demarrer() {
    if (ESPACE === 'personnel') { await demarrerPersonnel(); return; }
    let reponse;
    try {
      reponse = await API.appel('/api/merchant/state', { silencieux: false }).then((data) => ({ ok: true, data }))
        .catch((erreur) => ({ ok: false, erreur }));
    } catch (_) {
      reponse = { ok: false, erreur: { message: 'Serveur injoignable.' } };
    }
    const demarrage = document.getElementById('demarrage');
    if (!reponse.ok) {
      const erreur = reponse.erreur || {};
      if (erreur.code === 'SESSION' || erreur.status === 401) return;   // redirection déjà lancée
      demarrage.innerHTML = `<div class="carte-publique"><h1>Espace indisponible</h1>
        <div class="message erreur">${echapper(erreur.message || 'Le serveur n’a pas répondu.')}</div>
        <button class="bouton" type="button" data-reessayer>Réessayer</button>
        <p class="petit-texte" style="margin-top:14px"><a href="/">Revenir à la page de connexion</a></p></div>`;
      demarrage.querySelector('[data-reessayer]')?.addEventListener('click', () => window.location.reload());
      return;
    }
    const donnees = reponse.data;
    etat.compte = { statut: donnees.compte.statut, motif: donnees.compte.motif, displayName: donnees.compte.nom,
      peut: donnees.peut || {} };
    etat.etablissement = donnees.etablissement;
    window.OrderPush?.track(etat.etablissement?.id);
    etat.acces = Boolean(donnees.acces);
    etat.activation = donnees.activation || null;

    // La charte du PDG s'applique même quand l'accès est fermé : l'écran d'attente fait partie
    // de l'application et doit être aux mêmes couleurs que le reste.
    if (window.CHARTE) window.CHARTE.charger().then(() => window.CHARTE.surveiller());

    // Mot de passe provisoire : on demande le nouveau AVANT toute autre chose, y compris avant
    // l'écran d'état. Un compte sans accès ouvert doit lui aussi changer son mot de passe : sinon
    // il verrait l'écran d'activation au lieu de l'écran de changement, et resterait bloqué.
    const accueilHotel = etat.acces && etat.etablissement?.type === 'hotel' && !restaurationActive()
      ? '/hotellerie/?hotel='+encodeURIComponent(etat.etablissement.id) : null;
    if (donnees.compte && donnees.compte.motDePasseProvisoire) {
      demarrage.hidden = false;
      await MDP_IMPOSE.afficher(demarrage, {
        nom: donnees.compte.nom || '',
        ouvrirApres: accueilHotel ? () => location.replace(accueilHotel) : null,
        refaire: () => demarrer(),
      });
      return;
    }

    if (!etat.acces) {
      demarrage.hidden = false;
      ecranEtat();
      return;
    }

    if (accueilHotel) { location.replace(accueilHotel); return; }

    // L'identifiant d'affichage est facultatif et ne doit pas bloquer l'ouverture de l'espace.
    void API.get('/api/merchant/me', { silencieux: true }).then(moi => {
      etat.compte.displayName = moi.display_name;
      etat.compte.username = moi.username;
    }).catch(() => {});

    // Thème enregistré, appliqué avant d'afficher quoi que ce soit.
    if (window.CHARTE) window.CHARTE.charger().then(() => window.CHARTE.surveiller());

    demarrage.hidden = true;
    document.getElementById('coquille').hidden = false;
    window.MAINTENANCE_NOTICE?.demarrer();
    construireMenu();
    afficherEtablissement();
    menuMobile();
    if (window.NOTIFICATIONS) NOTIFICATIONS.demarrer({
      venueId: etat.etablissement && etat.etablissement.id,
      peutVoir: Boolean(etat.compte?.peut?.notifications),
    });
    // LE SUIVI DES COMMANDES DÉMARRE ICI, PAS DANS LA RUBRIQUE « COMMANDES ».
    // Conséquence directe : un serveur qui travaille sur « Mes tables » reçoit quand même le
    // compteur rouge, le son et le message d'alerte. Le badge est ensuite tenu à jour depuis
    // n'importe quelle page (voir public/espace/circuit.js).
    if (window.CIRCUIT) {
      CIRCUIT.demarrer(etat.etablissement && etat.etablissement.id);
      // Un menu reconstruit (droits rechargés) doit retrouver son compteur immédiatement.
      const redessiner = () => CIRCUIT.dessinerBadge(CIRCUIT.etat.compteurs.nouvelle);
      CIRCUIT.sur('compteurs', redessiner);
      // Observation SANS `subtree` : on veut réagir à une reconstruction du menu (innerHTML),
      // pas à l'ajout de la puce elle-même — sinon le badge se redessinerait sans fin.
      new MutationObserver(redessiner).observe(document.getElementById('menu') || document.body,
        { childList: true });
    }
    await afficherVue();
    window.addEventListener('hashchange', afficherVue);
  }

  /** Démarrage de /equipe/ : l'état vient de /api/equipe/etat, qui ne demande aucun droit marchand. */
  async function demarrerPersonnel() {
    const demarrage = document.getElementById('demarrage');
    let donnees;
    try {
      donnees = await API.get('/api/equipe/etat'+(hotelRestauration?'?restauration='+encodeURIComponent(hotelRestauration):''));
    } catch (erreur) {
      if (erreur.code === 'SESSION' || erreur.status === 401) return;   // redirection déjà lancée
      demarrage.innerHTML = `<div class="carte-publique"><h1>Espace indisponible</h1>
        <div class="message erreur">${echapper(erreur.message)}</div>
        <button class="bouton" type="button" id="reessayer-equipe">Réessayer</button>
        <p class="petit-texte" style="margin-top:14px"><a href="/">Revenir à la page de connexion</a></p></div>`;
      demarrage.querySelector('#reessayer-equipe')?.addEventListener('click', () => window.location.reload());
      return;
    }
    etat.compte = { ...donnees.compte, peut: donnees.peut, permissions: donnees.permissions };
    // Mot de passe provisoire : avant l'écran « aucun établissement », sinon un serveur ou un gérant
    // pas encore rattaché resterait bloqué sur ce message sans jamais pouvoir changer son mot de passe.
    if (donnees.compte && donnees.compte.motDePasseProvisoire) {
      demarrage.hidden = false;
      await MDP_IMPOSE.afficher(demarrage, {
        nom: donnees.compte.nom || '',
        refaire: () => demarrer(),
      });
      return;
    }
    if (donnees.compte?.roles?.includes('hotel_employee') && !(hotelRestauration===donnees.etablissement?.id&&donnees.peut?.commandes)) { location.replace('/hotellerie/'); return; }
    etat.etablissement = donnees.etablissement;
    window.OrderPush?.track(etat.etablissement?.id);
    etat.droitsFrais = true;
    if (!etat.etablissement) {
      demarrage.innerHTML = `<div class="carte-publique"><h1>Aucun établissement</h1>
        <div class="message avertissement">Votre compte n’est rattaché à aucun établissement.
        Demandez à votre responsable de vous ajouter à son équipe.</div>
        <button class="bouton secondaire" type="button" data-deconnexion>Se déconnecter</button></div>`;
      return;
    }
    if (window.CHARTE) window.CHARTE.charger().then(() => window.CHARTE.surveiller());
    demarrage.hidden = true;
    document.getElementById('coquille').hidden = false;
    window.MAINTENANCE_NOTICE?.demarrer();
    // Les droits effectifs d'abord, le menu ensuite : on n'affiche jamais une rubrique
    // que le serveur refuserait d'ouvrir.
    try { await rafraichirDroits(); } catch (_) { /* le menu restera minimal, sans erreur */ }
    construireMenu();
    afficherEtablissement();
    menuMobile();
    if (window.NOTIFICATIONS) NOTIFICATIONS.demarrer({
      venueId: etat.etablissement && etat.etablissement.id,
      peutVoir: Boolean(etat.compte?.peut?.notifications),
    });
    // LE SUIVI DES COMMANDES DÉMARRE ICI, PAS DANS LA RUBRIQUE « COMMANDES ».
    // Conséquence directe : un serveur qui travaille sur « Mes tables » reçoit quand même le
    // compteur rouge, le son et le message d'alerte. Le badge est ensuite tenu à jour depuis
    // n'importe quelle page (voir public/espace/circuit.js).
    if (window.CIRCUIT) {
      CIRCUIT.demarrer(etat.etablissement && etat.etablissement.id);
      // Un menu reconstruit (droits rechargés) doit retrouver son compteur immédiatement.
      const redessiner = () => CIRCUIT.dessinerBadge(CIRCUIT.etat.compteurs.nouvelle);
      CIRCUIT.sur('compteurs', redessiner);
      // Observation SANS `subtree` : on veut réagir à une reconstruction du menu (innerHTML),
      // pas à l'ajout de la puce elle-même — sinon le badge se redessinerait sans fin.
      new MutationObserver(redessiner).observe(document.getElementById('menu') || document.body,
        { childList: true });
    }
    await afficherVue();
    window.addEventListener('hashchange', afficherVue);
  }

  function majEtablissement(modifications) {
    etat.etablissement = { ...(etat.etablissement || {}), ...modifications };
    if (modifications.logo_url !== undefined) etat.etablissement.logo = modifications.logo_url;
    afficherEtablissement();
  }

  document.addEventListener('DOMContentLoaded', () => {
    void demarrer().catch(() => {
      const accueil = document.getElementById('demarrage');
      if (!accueil || accueil.hidden) return;
      accueil.innerHTML = '<div class="carte-publique"><h1>Impossible d’ouvrir votre espace</h1><p>Rechargez la page ou revenez à la connexion.</p><button type="button" class="bouton" data-recharger>Réessayer</button> <a href="/">Connexion</a></div>';
      accueil.querySelector('[data-recharger]').onclick = () => location.reload();
    });
  });

  return { etat, demarrer, afficherVue, majEtablissement, RUBRIQUES };
})();
