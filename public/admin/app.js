/* Coquille de l'administration : session, droits, navigation, chargement des vues.
   L'interface n'accorde aucun droit : elle masque ce que le serveur refuse, et le serveur
   refuse de toute façon (un utilisateur qui force une URL reçoit un 403). */

window.Admin = (() => {
  'use strict';

  const etat = { moi: null, permissions: new Set(), isAdmin: false, mustChangePassword: false, galerie: false };

  const $ = (selecteur) => document.querySelector(selecteur);
  const zone = () => $('#zone');
  let fluxDemandes = null;

  function appliquerDroits() {
    // Le PDG détient tout par construction : on ne dépend pas de la liste renvoyée.
    const detient = (code) => etat.isAdmin || etat.permissions.has(code);
    document.querySelectorAll('#nav a').forEach((lien) => {
      const permission = lien.dataset.perm;
      const adminSeulement = lien.dataset.admin === 'true';
      const visible = (!permission || detient(permission))
        && (!adminSeulement || etat.isAdmin)
        && (lien.dataset.vue !== 'qr-gallery' || etat.galerie)
        && (lien.dataset.vue !== 'gestionnaires' || detient('managers.view'));
      lien.hidden = !visible;
    });
    // L'écran « Apparence » exige le même droit que le serveur ; sinon le lien mène à un refus.
    const apparence = document.querySelector('#nav a[data-vue="apparence"]');
    if (apparence) apparence.hidden = !detient('settings.branding');
    // Un gestionnaire sans droit d'administration n'a aucune raison de voir « Paramètres ».
    const parametres = document.querySelector('#nav a[data-vue="parametres"]');
    if (parametres) {
      parametres.hidden = !(detient('settings.branding') || detient('settings.general'));
    }
    regrouperMenu();
  }

  /**
   * Regroupe les liens VISIBLES en familles (§7). L'ordre des familles vient de familles.js :
   * un seul endroit à modifier pour réorganiser, sans toucher au HTML.
   * Une famille dont tous les liens sont masqués par les droits n'affiche pas son titre.
   */
  function regrouperMenu() {
    const nav = document.querySelector('#nav');
    if (!nav || !window.FAMILLES || !nav.querySelector('a[data-famille]')) return;
    if (nav.dataset.groupe === 'oui') { afficherFamilles(); return; }
    nav.dataset.groupe = 'oui';
    const liens = [...nav.querySelectorAll('a[data-vue]')];
    const familles = window.FAMILLES.administration;
    nav.innerHTML = '';
    for (const famille of familles) {
      const membres = liens.filter((l) => l.dataset.famille === famille.cle);
      if (!membres.length) continue;
      const bloc = document.createElement('div');
      bloc.className = 'famille';
      bloc.dataset.famille = famille.cle;
      const titre = document.createElement('div');
      titre.className = 'famille-titre';
      titre.textContent = famille.titre;
      titre.id = `famille-${famille.cle}`;
      bloc.appendChild(titre);
      membres.forEach((l) => bloc.appendChild(l));
      nav.appendChild(bloc);
    }
    // Sécurité : un lien sans famille déclarée n'est jamais perdu.
    const restants = liens.filter((l) => !l.dataset.famille || !familles.some((f) => f.cle === l.dataset.famille));
    if (restants.length) {
      const bloc = document.createElement('div');
      bloc.className = 'famille';
      const titre = document.createElement('div');
      titre.className = 'famille-titre';
      titre.textContent = 'Autres';
      bloc.appendChild(titre);
      restants.forEach((l) => bloc.appendChild(l));
      nav.appendChild(bloc);
    }
    afficherFamilles();
  }

  /** Un titre de famille dont toutes les rubriques sont masquées disparaît aussi. */
  function afficherFamilles() {
    document.querySelectorAll('#nav .famille').forEach((bloc) => {
      const vues = [...bloc.querySelectorAll('a[data-vue]')];
      const visible = vues.some((l) => !l.hidden);
      bloc.hidden = !visible;
    });
  }

  function peindreIdentite() {
    $('#nom-utilisateur').textContent = etat.moi.displayName;
    $('#role-utilisateur').textContent = etat.isAdmin ? 'Administrateur général' : 'Gestionnaire de plateforme';
    $('#avatar').textContent = (etat.moi.displayName || '?').split(/\s+/).map((mot) => mot[0]).slice(0, 2).join('').toUpperCase();
  }

  function appliquerBranding(branding) {
    if (!branding) return;
    // La charte du PDG prime : elle fixe accent, fond et couleur des prix partout.
    if (window.CHARTE) window.CHARTE.appliquer(branding);
    const racine = document.documentElement.style;
    if (/^#[0-9a-f]{6}$/i.test(branding.accentColor || '')) racine.setProperty('--accent', branding.accentColor);
    if (/^#[0-9a-f]{6}$/i.test(branding.backgroundColor || '')) racine.setProperty('--fond', branding.backgroundColor);
    if (branding.name) {
      document.title = `Administration — ${branding.name}`;
      $('#marque-nom').textContent = branding.name;
    }
  }

  // ---------------------------------------------------------------- navigation
  const ROUTES = {
    'tableau-de-bord': { titre: 'Tableau de Bord', rendu: ([indicateur]) => indicateur ? Vues.listeIndicateur(indicateur) : Vues.tableauDeBord() },
    'marchands': { titre: 'Marchands', rendu: (parametres) => Vues.marchands(parametres) },
    'marchands-fiche': { titre: 'Fiche marchand', rendu: (parametres) => Vues.ficheMarchand(parametres[0]) },
    'demandes': { titre: 'Demandes d’Inscription', rendu: () => Vues.demandes() },
    'gestionnaires': { titre: 'Gestionnaires', rendu: ([cible]) => Vues.gestionnaires(cible) },
    'fournisseurs': { titre: 'Comptes Fournisseurs', rendu: () => SupplierAccounts.vue(zone()) },
    consignations: { titre: "Consignations", rendu: () => AdminConsignments.vue(zone()) },
    'qr': { titre: 'Codes QR et Scans', rendu: () => Vues.qr() },
    'messages': { titre: 'Messages', rendu: () => MessagesInternes.vue(zone()) },
    'historique': { titre: 'Historique', rendu: (parametres) => Vues.historique(parametres) },
    // Point 3 : personnalisation par le PDG (couleurs et formes, par interface ou globalement).
    'apparence': { titre: 'Apparence', rendu: () => VueApparence.vue() },
    'parametres': { titre: 'Paramètres', rendu: (parametres) => Vues.parametres(parametres) },
    'mon-compte': { titre: 'Droits et accès', rendu: () => Vues.monCompte() },
    // Phase 6.5 : contrôle des comptes, QR publics (consultation/révocation), quotas de personnel.
    'hotellerie': { titre: 'Hôtellerie', rendu: () => HotelAdmin.afficher(zone()) },
    'qr-gallery': { titre: 'QR Gallerie', rendu: () => { if(etat.galerie)return AdminGallery.view(zone()); zone().textContent='QR Galerie indisponible pour ce compte dans ce mode.'; } },
    'context-vocabulary': { titre: 'Vocabulaire', rendu: () => etat.isAdmin && (zone().replaceChildren(),ContextVocabulary.mount(zone(),'/api/admin/context-vocabulary')) },
    'messages-ogevent': { titre: 'Messages OrgEvent', rendu: () => { if(!etat.isAdmin)return; const root=document.createElement('div');zone().replaceChildren(root);window.OgConversation.mount(root); } },
    'ogevent': { titre: 'OrgEvent (Organisateur d’événements)', rendu: () => Comptes.ogevent() },
    'comptes': { titre: 'Tous les Comptes', rendu: () => Comptes.vue() },
    'compte-fiche': { titre: 'Fiche du compte', rendu: (parametres) => Comptes.fiche(parametres[0]) },
    'qr-publics': { titre: 'QR codes publics', rendu: () => Comptes.qrPublics() },
    'quotas': { titre: 'Quotas de Personnel', rendu: () => Comptes.quotas() },
    'maintenance': { titre: 'Maintenance', rendu: () => MaintenanceAdmin.vue() },
  };

  function lireRoute() {
    const brut = (window.location.hash || '#/tableau-de-bord').replace(/^#\//, '');
    // La requête (?statut=pending) est séparée du chemin : sinon « marchands?statut=… »
    // ne correspondrait à aucune route et l'utilisateur retomberait sur le tableau de bord.
    const [chemin, requete] = brut.split('?');
    const [nom, ...chemins] = chemin.split('/');
    const parametres = requete ? [...chemins, requete] : chemins;
    return { nom: ROUTES[nom] ? nom : 'tableau-de-bord', parametres };
  }

  function surligner(nom) {
    document.querySelectorAll('#nav a').forEach((lien) => {
      const actif = lien.dataset.vue === nom || (nom === 'marchands-fiche' && lien.dataset.vue === 'marchands');
      lien.classList.toggle('actif', actif);
    });
  }

  // Rubrique d'accueil selon les droits : personne ne doit atterrir sur « Accès refusé ».
  function accueilSelonDroits() {
    const detient = (code) => etat.isAdmin || etat.permissions.has(code);
    if (detient('stats.view_platform')) return null;
    if (detient('merchants.view')) return '#/marchands';
    if (detient('qr.view_all')) return '#/qr';
    if (detient('maintenance.manage')) return '#/maintenance';
    if (detient('audit.view')) return '#/historique';
    return '#/mon-compte';
  }

  let renduVersion=0;
  async function rendre() {
    const version=++renduVersion,hash=window.location.hash;
    let { nom, parametres } = lireRoute();
    if (nom === 'tableau-de-bord') {
      const ailleurs = accueilSelonDroits();
      if (ailleurs) {
        window.location.hash = ailleurs;
        return;
      }
    }
    const route = ROUTES[nom];
    $('#titre-vue').textContent = route.titre;
    surligner(nom);
    fermerMenu();
    window.NavigationRetour?.mount(zone());
    zone().innerHTML = '<p class="chargement">Chargement…</p>';
    try {
      await route.rendu(parametres);
      if(version===renduVersion&&hash===window.location.hash)window.NavigationRetour?.rendered();
    } catch (erreur) {
      if(version!==renduVersion||hash!==window.location.hash)return;
      if (erreur?.code === 'PASSWORD_CHANGE_REQUIRED') {
        // Le serveur vient de refuser la requête : on affiche l'écran de changement, sans insister.
        afficherChangementImpose();
        return;
      }
      const refus = erreur?.status === 403;
      zone().innerHTML = `<div class="bloc"><h2>${refus ? 'Accès refusé' : 'Chargement impossible'}</h2>
        <p class="aide">${UI.echapper(refus
          ? 'Votre compte ne dispose pas de la permission nécessaire pour cette page. Demandez-la à l’administrateur général.'
          : erreur.message)}</p>
        ${refus ? '' : '<button type="button" class="principal" data-reessayer>Réessayer</button>'}</div>`;
      const boutonReessayer = zone().querySelector('[data-reessayer]');
      if (boutonReessayer) boutonReessayer.addEventListener('click', () => window.location.reload());
    }
  }

  // ---------------------------------------------------------------- menu mobile
  function ouvrirMenu() {
    $('#lateral').classList.add('ouverte');
    $('#voile').hidden = false;
    $('#burger').setAttribute('aria-expanded', 'true');
  }
  function fermerMenu() {
    $('#lateral').classList.remove('ouverte');
    $('#voile').hidden = true;
    $('#burger').setAttribute('aria-expanded', 'false');
  }

  // ---------------------------------------------------------------- demandes d'inscription : badge temps réel (SSE)
  function afficherCompteurDemandes(nombre) {
    const lien = $('#nav a[data-vue="demandes"]');
    const badge = $('#badge-demandes');
    if (!lien || !badge) return;
    const valeur = Math.max(0, Math.floor(Number(nombre) || 0));
    badge.textContent = valeur > 99 ? '99+' : String(valeur);
    badge.hidden = valeur === 0;
    const libelle = valeur ? `Demandes d’inscription : ${valeur} en attente` : 'Demandes d’inscription';
    lien.setAttribute('aria-label', libelle);
    lien.title = libelle;
  }

  function demarrerFluxDemandes() {
    fluxDemandes?.close();
    fluxDemandes = null;
    const autorise = etat.isAdmin || etat.permissions.has('merchants.view');
    if (!autorise || !window.EventSource) {
      afficherCompteurDemandes(0);
      return;
    }
    const source = new EventSource('/api/admin/inscriptions/events');
    fluxDemandes = source;
    source.addEventListener('compteur', (evenement) => {
      try { afficherCompteurDemandes(JSON.parse(evenement.data).pending); } catch (_) { /* trame invalide ignorée */ }
    });
    source.addEventListener('ferme', () => {
      source.close();
      if (fluxDemandes === source) fluxDemandes = null;
      afficherCompteurDemandes(0);
    });
    // En cas de coupure, EventSource se reconnecte et reçoit à nouveau le compteur durable.
  }

  /** Écran unique tant que le changement de mot de passe imposé n'a pas eu lieu : aucune donnée
   *  d'administration n'est demandée ni affichée (le serveur la refuserait de toute façon). */
  async function afficherChangementImpose() {
    if (!window.MDP_IMPOSE) return;
    $('#titre-vue').textContent = 'Premier accès';
    document.querySelectorAll('#nav a').forEach((lien) => { lien.hidden = true; });
    await MDP_IMPOSE.afficher(zone(), {
      nom: etat.moi?.display_name || etat.moi?.displayName || '',
      refaire: () => demarrer(),
    });
  }

  // ---------------------------------------------------------------- démarrage
  async function demarrer() {
    if (window.CHARTE) { await window.CHARTE.charger(); window.CHARTE.surveiller(); }
    const page = new URLSearchParams(window.location.search);
    if (page.get('expire')) {
      // Session expirée signalée par une page précédente : on revient à la connexion avec le
      // message. À la PREMIÈRE ouverture de /admin/ sans session, il n'y a rien d'« expiré » à
      // annoncer : l'API répond 401 et API.get renvoie vers la connexion, sans ce détour trompeur.
      const dejaSignale = sessionStorage.getItem('md-expire-signale') === '1';
      if (!dejaSignale) {
        sessionStorage.setItem('md-expire-signale', '1');
        window.location.assign('/?expire=1');
      }
      return;
    }
    let moi;
    try {
      moi = await API.get('/api/auth/me');
    } catch (_) { return; }  // API.get redirige déjà vers la connexion sur 401
    etat.moi = moi.user;
    etat.permissions = new Set(moi.permissions || []);
    etat.isAdmin = Boolean(moi.user.isPlatformAdmin);
    etat.galerie = etat.isAdmin;
    if (!etat.galerie && !moi.user.mustChangePassword && etat.permissions.has('gallery.publish_country')) {
      try { await API.get('/api/qr-gallery/admin/context'); etat.galerie = true; } catch (_) { /* Le serveur ne délègue pas la galerie à cette session. */ }
    }
    peindreIdentite();
    appliquerDroits();

    etat.mustChangePassword = Boolean(moi.user.mustChangePassword);
    if (etat.mustChangePassword) {
      // Mot de passe provisoire : MÊME écran que l'espace marchand et l'équipe (règles affichées,
      // contrôles avant envoi, jeton conservé). L'ancien écran « Premier accès » renvoyait vers
      // « Mon compte », où l'utilisateur devait deviner les règles.
      await afficherChangementImpose();
      return;
    }

    try {
      const branding = await API.get('/api/public/settings');
      appliquerBranding(branding);
    } catch (_) { /* on garde le thème par défaut */ }

    window.MAINTENANCE_NOTICE?.demarrer();
    if(etat.isAdmin) window.OgConversation?.watch();
    demarrerFluxDemandes();
    await rendre();
  }

  window.addEventListener('hashchange', rendre);
  document.addEventListener('DOMContentLoaded', () => {
    $('#burger').addEventListener('click', ouvrirMenu);
    $('#voile').addEventListener('click', fermerMenu);
    $('#nav').addEventListener('click', e => {if(e.target.closest('a[data-vue]')) fermerMenu();});
    document.addEventListener('keydown', (evenement) => { if (evenement.key === 'Escape') fermerMenu(); });
    $('#deconnexion').addEventListener('click', e => NavigationRetour.logout(e.currentTarget));
    const reseau = () => {
      const horsLigne = !navigator.onLine;
      $('#hors-ligne').classList.toggle('visible', horsLigne);
      $('#etat-reseau').classList.toggle('hors', horsLigne);
      $('#etat-reseau').title = horsLigne ? 'Hors ligne' : 'Connecté';
    };
    window.addEventListener('online', reseau); window.addEventListener('offline', reseau); reseau();
    demarrer();
  });

  return { etat, rendre, zone: () => zone(), fermerMenu,
    // Utilisé par les vues pour décider d'un affichage : le serveur reste seul juge des droits.
    estAdministrateur: () => Boolean(etat.isAdmin) };
})();
