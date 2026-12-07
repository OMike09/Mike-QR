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

  /** Rubriques visibles : on n'affiche que ce que le compte peut réellement ouvrir. */
  function rubriques() {
    const peut = (etat.compte && etat.compte.peut) || {};
    const toutes = [
      { cle: 'tableau-de-bord', titre: 'Tableau de Bord', vue: () => VUES.tableauDeBord, espaces: ['marchand'] },
      { cle: 'etablissement', titre: 'Mon Établissement', vue: () => VUES.etablissement, espaces: ['marchand'] },
      { cle: 'categories', titre: 'Catégories', vue: () => VUES.categories, espaces: ['marchand'] },
      { cle: 'produits', titre: 'Mes Produits', vue: () => VUES.produits, espaces: ['marchand'] },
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
      { cle: 'qr-public', titre: 'QR Public du Menu', vue: () => QR_PUBLIC.vue, espaces: ['marchand', 'personnel'],
        si: () => peut.qrPublic },
      // Phase 6.5 (§5) : stocks et ruptures. Lecture pour qui détient stock.view, gestes d'ajustement
      // seulement pour qui détient stock.adjust (le serveur le revérifie de toute façon).
      { cle:'stocks', titre:'Stocks et Dépenses', vue:()=>APPROVISIONNEMENT.combined, espaces:['marchand','personnel'], si:()=>peut.stocks||peut.approvisionnement||peut.acheterStock },
      { cle: 'consignations', titre: 'Consignations et Crédits', vue: () => CREDITS.combined,
        espaces: ['marchand', 'personnel'], si: () => peut.consignations },
      { cle: 'messages', titre: 'Messages', vue: () => MessagesInternes.vue, espaces: ['marchand','personnel'], si: () => ESPACE === 'marchand' || peut.equipe || peut.commandes },
      // Réglages qui changent le TRAVAIL du personnel : stock visible, téléphone, son.
      { cle: 'service-reglages', titre: 'Service des Commandes', vue: () => VUES_REGLAGES_SERVICE.vue(),
        espaces: ['marchand', 'personnel'], horsMenu: ESPACE === 'marchand', si: () => peut.parametres || peut.commandes },
      { cle: 'parametres', titre: 'Paramètres', vue: () => VUES.theme, espaces: ['marchand', 'personnel'],
        si: () => ESPACE === 'personnel' ? peut.commandes : peut.gererTables || peut.equipe || peut.parametres || peut.commandes },
      { cle: 'compte', titre: 'Mon Compte', vue: () => VUES.compte, espaces: ['marchand', 'personnel'] },
    ];
    return toutes.filter((rubrique) => rubrique.espaces.includes(ESPACE)
      && (!rubrique.si || rubrique.si()));
  }
  let RUBRIQUES = [];

  const ICONE = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>';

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

  function construireMenu() {
    RUBRIQUES = rubriques();
    const menu = document.getElementById('menu');
    const visibles = RUBRIQUES.filter((rubrique) => !rubrique.horsMenu);
    const familles = famillesDuProfil(visibles);
    const ligne = (rubrique) => `
      <a href="#/${rubrique.cle}" data-cle="${rubrique.cle}"${rubrique.famille ? ` data-famille="${rubrique.famille}"` : ''}>${ICONE}<span>${echapper(rubrique.titre)}</span>${rubrique.cle === 'messages' ? '<span data-badge-messages hidden style="background:#b91c1c;color:white;border-radius:999px;padding:0 6px"></span>' : rubrique.cle === 'annonces' ? '<span class="badge-annonces" hidden aria-label="0 message non lu">0</span>' : ''}</a>`;
    // Le compteur rouge n'est PAS écrit ici : le noyau (CIRCUIT) le pose sur le lien, depuis
    // n'importe quelle rubrique. Un menu reconstruit ne peut donc pas perdre le compteur ni en
    // afficher un périmé.
    // §7 : le menu est regroupé en familles. Un écran non déclaré n'est jamais perdu (famille « Autres »).
    let htmlMenu;
    if (familles) {
      const groupes = window.grouperEnFamilles(visibles, familles);
      const connues = new Set(familles.flatMap((f) => f.vues));
      htmlMenu = groupes.map((groupe) => `<div class="famille"><div class="famille-titre">${echapper(groupe.titre)}</div>`
        + groupe.rubriques.map((r) => ligne({ ...r, famille: connues.has(r.cle) ? groupe.cle : null })).join('')
        + '</div>').join('');
    } else {
      htmlMenu = visibles.map(ligne).join('');
    }
    menu.innerHTML = htmlMenu
      + '<div class="separateur"></div>'
      + `<button class="bouton discret" type="button" id="deconnexion" data-deconnexion style="justify-content:flex-start;width:100%">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><path d="M15 12H4m4-4-4 4 4 4"/><path d="M9 4h8a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H9"/></svg>
          <span>Se déconnecter</span></button>`;
    window.MessagesInternes?.badge();
  }

  /** Relit les droits effectifs (ils peuvent changer pendant la session, côté serveur). */
  async function rafraichirDroits() {
    const etatComplet = await API.get('/api/equipe/etat', { silencieux: true });
    etat.compte = { ...(etat.compte || {}), ...etatComplet.compte, peut: etatComplet.peut,
      permissions: etatComplet.permissions, espace: etatComplet.espace };
    if (!etat.etablissement && etatComplet.etablissement) etat.etablissement = etatComplet.etablissement;
    RUBRIQUES = rubriques();
    construireMenu();
    return etatComplet;
  }

  function afficherEtablissement() {
    const etab = etat.etablissement || {};
    const carte = document.getElementById('etab-carte');
    const logo = etab.logo
      ? `<img src="${echapper(etab.logo)}" alt="">`
      : '<div class="vignette-vide" style="display:flex;align-items:center;justify-content:center;background:var(--accent);color:var(--sur-accent);font-weight:700">'
        + echapper((etab.name || '?').slice(0, 1).toUpperCase()) + '</div>';
    carte.innerHTML = `${logo}<div style="min-width:0"><div class="nom">${echapper(etab.name || 'Établissement')}</div>
      <div class="type">${echapper(UI.TYPES_ETABLISSEMENT[etab.type] || '')}</div></div>`;
    document.getElementById('nom-etab-mobile').textContent = etab.name || 'Espace marchand';
    document.title = `${etab.name || 'Espace marchand'} — Mike Digital`;
    if (etat.compte) {
      document.getElementById('pied-barre').textContent = `${etat.compte.displayName || ''}`;
    }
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
      if (e.target.closest('a[data-cle]')) fermer();
    });
    document.addEventListener('keydown', e => {if(e.key==='Escape') fermer();});
    window.addEventListener('hashchange', fermer);
  }

  function connecterTempsReel(){
    if(typeof EventSource!=='function')return;
    const sources=new Map(), attente=new Set();let timer,occupe=false;
    const protege=()=>document.querySelector('dialog[open],#vue input:focus,#vue textarea:focus,#vue select:focus');
    const planifier=(delai=180)=>{clearTimeout(timer);timer=setTimeout(actualiser,delai);};
    async function actualiser(){
      if(occupe||!attente.size||document.hidden)return;
      occupe=true;
      const ds=new Set(attente);attente.clear();
      try{
        if(ds.has('droits')){
          const avant=new Set(etat.compte?.permissions||[]), ancien=etat.etablissement?.id;
          const info=await rafraichirDroits();
          if(info.compte?.motDePasseProvisoire||(ancien&&ancien!==info.etablissement?.id)){
            document.getElementById('vue').replaceChildren();location.reload();return;
          }
          const perte=[...avant].some(p=>!info.permissions?.includes(p));
          const gain=info.permissions?.some(p=>!avant.has(p));
          if(perte||!RUBRIQUES.some(r=>r.cle===etat.vueCourante)||(gain&&!protege()))await afficherVue();
          else marquerMenu(etat.vueCourante);
          if(gain&&sources.get('credits')?.readyState===EventSource.CLOSED)sources.delete('credits');
          reprendre();
        }
        const host=document.querySelector('#vue > .vue-interne'), cle=etat.vueCourante;
        if(!host)return;
        if(cle==='tableau-de-bord'&&(ds.has('caisse')||ds.has('droits-caisse'))){await host.actualiserCaisse?.();return;}
        const appli=()=>host.isConnected&&etat.vueCourante===cle&&!protege();
        const reporter=()=>{for(const d of ds)if(d!=='droits')attente.add(d);};
        if(protege()){reporter();return;}
        if(cle==='stocks')await host.actualiserStockVente?.(appli,reporter,ds);
        else if(cle==='consignations')await host.actualiserConsignes?.(appli,reporter,ds);
        else if(['produits','categories'].includes(cle)&&ds.has('interne')){
          const copie=document.createElement('div');copie.className='vue-interne';await VUES[cle](copie,etat);
          if(appli())host.replaceWith(copie);else if(host.isConnected)reporter();
        }
      }catch(e){if(e.status===401){document.getElementById('vue').replaceChildren();location.assign('/');}}
      finally{occupe=false;if(attente.size)planifier(450);}
    }
    function fermer(){for(const f of sources.values())f.close();sources.clear();clearTimeout(timer);}
    function reprendre(){
      if(document.hidden){fermer();return;}
      const id=etat.etablissement?.id;if(!id)return;
      const cle=location.hash.replace(/^#\/?/,'').split('?')[0]||'tableau-de-bord';
      const droits=etat.compte?.peut||{}, ds=['droits'];
      if(['produits','categories'].includes(cle))ds.push('interne');
      if(cle==='stocks'){
        const d=document.querySelector('#vue>.vue-interne')?.dataset.domaineStock;
        if(d==='depenses'&&droits.acheterStock)ds.push(d);else if(d==='achats'&&droits.approvisionnement)ds.push(d);else if(droits.stocks)ds.push('interne');
      }
      if(cle==='consignations'&&droits.consignations)ds.push('consignations','credits');
      if(cle==='tableau-de-bord'&&ESPACE==='marchand')ds.push('caisse','droits-caisse');
      for(const [d,f] of sources)if(!ds.includes(d)){f.close();sources.delete(d);}
      for(const d of ds)if(!sources.has(d)){
        const f=new EventSource(d==='droits'?'/api/account/permission-events':`/api/venues/${encodeURIComponent(id)}/catalogue-events?domaine=${d}`);
        const signal=()=>{attente.add(d);planifier();};
        f.addEventListener('menu',()=>{signal();if(d==='droits-caisse'&&sources.get('caisse')?.readyState===EventSource.CLOSED){sources.delete('caisse');reprendre();}});
        if(d==='droits')f.addEventListener('error',signal);
        sources.set(d,f);
      }
    }
    window.addEventListener('hashchange',reprendre);window.addEventListener('md-onglet-stock',reprendre);
    window.addEventListener('pageshow',reprendre);window.addEventListener('pagehide',fermer);
    document.addEventListener('visibilitychange',reprendre);reprendre();
  }

  async function afficherVue() {
    // Les droits doivent être chargés AVANT de résoudre une route directe (ex. #/commandes).
    // Sinon le premier rendu ne connaît que les permissions minimales de /api/merchant/state
    // et retombe silencieusement sur le tableau de bord, même si le rôle peut ouvrir cette vue.
    try {
      if (!etat.droitsFrais) await rafraichirDroits();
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
    marquerMenu(rubrique.cle);
    etat.vueCourante = rubrique.cle;
    // Remise en haut de page entre deux rubriques : sinon on arrive au milieu d'une liste.
    window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
    conteneur.innerHTML = UI.chargement('Chargement…');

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
      window.NavigationRetour?.rendered();
      window.dispatchEvent(new Event('md-onglet-stock'));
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
      <div class="marque" style="margin-bottom:20px">${ICONE} Mike Digital · Espace marchand</div>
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
    etat.compte = { statut: donnees.compte.statut, motif: donnees.compte.motif,
      peut: donnees.peut || {} };
    etat.etablissement = donnees.etablissement;
    window.OrderPush?.track(etat.etablissement?.id);
    etat.acces = Boolean(donnees.acces);
    etat.activation = donnees.activation || null;

    // L'état complet du compte (nom, permissions) vient de /api/merchant/me pour l'affichage.
    try {
      const moi = await API.get('/api/merchant/me', { silencieux: true });
      etat.compte.displayName = moi.display_name;
      etat.compte.username = moi.username;
    } catch (_) { /* facultatif : l'écran fonctionne sans */ }

    // La charte du PDG s'applique même quand l'accès est fermé : l'écran d'attente fait partie
    // de l'application et doit être aux mêmes couleurs que le reste.
    if (window.CHARTE) window.CHARTE.charger().then(() => window.CHARTE.surveiller());

    // Mot de passe provisoire : on demande le nouveau AVANT toute autre chose, y compris avant
    // l'écran d'état. Un compte sans accès ouvert doit lui aussi changer son mot de passe : sinon
    // il verrait l'écran d'activation au lieu de l'écran de changement, et resterait bloqué.
    if (donnees.compte && donnees.compte.motDePasseProvisoire) {
      demarrage.hidden = false;
      await MDP_IMPOSE.afficher(demarrage, {
        nom: donnees.compte.nom || '',
        refaire: () => demarrer(),
      });
      return;
    }

    if (!etat.acces) {
      demarrage.hidden = false;
      ecranEtat();
      return;
    }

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
    connecterTempsReel();
  }

  /** Démarrage de /equipe/ : l'état vient de /api/equipe/etat, qui ne demande aucun droit marchand. */
  async function demarrerPersonnel() {
    const demarrage = document.getElementById('demarrage');
    let donnees;
    try {
      donnees = await API.get('/api/equipe/etat');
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
    connecterTempsReel();
  }

  function majEtablissement(modifications) {
    etat.etablissement = { ...(etat.etablissement || {}), ...modifications };
    if (modifications.logo_url !== undefined) etat.etablissement.logo = modifications.logo_url;
    afficherEtablissement();
  }

  document.addEventListener('DOMContentLoaded', demarrer);

  return { etat, demarrer, afficherVue, majEtablissement, RUBRIQUES };
})();
