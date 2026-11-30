/* Coquille de l'administration : session, droits, navigation, chargement des vues.
   L'interface n'accorde aucun droit : elle masque ce que le serveur refuse, et le serveur
   refuse de toute façon (un utilisateur qui force une URL reçoit un 403). */

window.Admin = (() => {
  'use strict';

  const etat = { moi: null, permissions: new Set(), isAdmin: false, mustChangePassword: false };

  const $ = (selecteur) => document.querySelector(selecteur);
  const zone = () => $('#zone');

  function appliquerDroits() {
    // Le PDG détient tout par construction : on ne dépend pas de la liste renvoyée.
    const detient = (code) => etat.isAdmin || etat.permissions.has(code);
    document.querySelectorAll('#nav a').forEach((lien) => {
      const permission = lien.dataset.perm;
      const adminSeulement = lien.dataset.admin === 'true';
      const visible = (!permission || detient(permission))
        && (!adminSeulement || etat.isAdmin)
        && (lien.dataset.vue !== 'gestionnaires' || detient('managers.view'));
      lien.hidden = !visible;
    });
    // Un gestionnaire sans droit d'administration n'a aucune raison de voir « Paramètres ».
    const parametres = document.querySelector('#nav a[data-vue="parametres"]');
    if (parametres) {
      parametres.hidden = !(detient('settings.branding') || detient('settings.general'));
    }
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
    'tableau-de-bord': { titre: 'Tableau de bord', rendu: () => Vues.tableauDeBord() },
    'marchands': { titre: 'Marchands', rendu: (parametres) => Vues.marchands(parametres) },
    'marchands-fiche': { titre: 'Fiche marchand', rendu: (parametres) => Vues.ficheMarchand(parametres[0]) },
    'gestionnaires': { titre: 'Gestionnaires', rendu: () => Vues.gestionnaires() },
    'qr': { titre: 'QR codes & scans', rendu: () => Vues.qr() },
    'annonces': { titre: 'Annonces', rendu: (parametres) => Vues.annonces(parametres) },
    'historique': { titre: 'Historique', rendu: (parametres) => Vues.historique(parametres) },
    'parametres': { titre: 'Paramètres', rendu: (parametres) => Vues.parametres(parametres) },
    'mon-compte': { titre: 'Mon compte', rendu: () => Vues.monCompte() },
    // Phase 6.5 : contrôle des comptes, QR publics (consultation/révocation), quotas de personnel.
    'comptes': { titre: 'Tous les comptes', rendu: () => Comptes.vue() },
    'compte-fiche': { titre: 'Fiche du compte', rendu: (parametres) => Comptes.fiche(parametres[0]) },
    'qr-publics': { titre: 'QR codes publics', rendu: () => Comptes.qrPublics() },
    'quotas': { titre: 'Quotas de personnel', rendu: () => Comptes.quotas() },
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
    if (detient('announcements.manage')) return '#/annonces';
    if (detient('audit.view')) return '#/historique';
    return '#/mon-compte';
  }

  async function rendre() {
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
    zone().innerHTML = '<p class="chargement">Chargement…</p>';
    try {
      await route.rendu(parametres);
    } catch (erreur) {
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

  // ---------------------------------------------------------------- annonces non lues
  async function rafraichirAnnonces() {
    try {
      const donnees = await API.get('/api/manager/me');
      const nonLues = (donnees.announcements || []).filter((a) => !a.read);
      const pastille = $('#pastille-annonces');
      pastille.textContent = String(nonLues.length);
      pastille.hidden = nonLues.length === 0;
      $('#cloche').title = nonLues.length ? `${nonLues.length} annonce(s) non lue(s)` : 'Aucune annonce non lue';
    } catch (_) { /* la cloche est un confort */ }
  }

  /** Écran unique tant que le changement de mot de passe imposé n'a pas eu lieu : aucune donnée
   *  d'administration n'est demandée ni affichée (le serveur la refuserait de toute façon). */
  function afficherChangementImpose() {
    $('#titre-vue').textContent = 'Premier accès';
    document.querySelectorAll('#nav a').forEach((lien) => { lien.hidden = lien.dataset.vue !== 'mon-compte'; });
    zone().innerHTML = `<div class="bloc" style="border-color:rgba(245,158,11,.5)">
      <h2 style="margin:0 0 6px">Changement de mot de passe obligatoire</h2>
      <p class="aide" style="margin:0 0 12px">Votre mot de passe a été créé par un administrateur général.
        Choisissez le vôtre : l'accès au reste de la plateforme sera ouvert immédiatement après.</p>
      <button type="button" class="principal" id="aller-mon-compte">Choisir mon mot de passe</button></div>`;
    document.getElementById('aller-mon-compte').addEventListener('click', () => {
      if (!window.location.hash.includes('mon-compte')) window.location.hash = '#/mon-compte';
      else rendre();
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
    peindreIdentite();
    appliquerDroits();

    etat.mustChangePassword = Boolean(moi.user.mustChangePassword);
    if (etat.mustChangePassword) {
      // Premier accès : on propose immédiatement le changement, et l'écran reste bloqué là.
      afficherChangementImpose();
      if (!window.location.hash.includes('mon-compte')) {
        window.location.hash = '#/mon-compte';
        return;
      }
      return;   // la vue « Mon compte » se charge elle-même
    }

    try {
      const branding = await API.get('/api/public/settings');
      appliquerBranding(branding);
    } catch (_) { /* on garde le thème par défaut */ }

    rafraichirAnnonces();
    await rendre();
  }

  window.addEventListener('hashchange', rendre);
  document.addEventListener('DOMContentLoaded', () => {
    $('#burger').addEventListener('click', ouvrirMenu);
    $('#voile').addEventListener('click', fermerMenu);
    document.addEventListener('keydown', (evenement) => { if (evenement.key === 'Escape') fermerMenu(); });
    $('#deconnexion').addEventListener('click', async () => {
      const accord = await UI.confirmer({ titre: 'Se déconnecter ?', texte: 'Votre session sera fermée sur cet appareil.',
        libelle: 'Se déconnecter', danger: false });
      if (!accord) return;
      try { await API.post('/api/auth/logout'); } catch (_) { /* on quitte quand même */ }
      window.location.assign('/');
    });
    $('#cloche').addEventListener('click', () => { window.location.hash = '#/mon-compte'; });
    const reseau = () => {
      const horsLigne = !navigator.onLine;
      $('#hors-ligne').classList.toggle('visible', horsLigne);
      $('#etat-reseau').classList.toggle('hors', horsLigne);
      $('#etat-reseau').title = horsLigne ? 'Hors ligne' : 'Connecté';
    };
    window.addEventListener('online', reseau); window.addEventListener('offline', reseau); reseau();
    demarrer();
  });

  return { etat, rendre, rafraichirAnnonces, zone: () => zone(), fermerMenu,
    // Utilisé par les vues pour décider d'un affichage : le serveur reste seul juge des droits.
    estAdministrateur: () => Boolean(etat.isAdmin) };
})();
