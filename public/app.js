/* MikeDigital — logique de l'écran de connexion (fondations).
   Principes :
   - aucune opération n'est annoncée comme réussie avant la réponse du serveur ;
   - l'interface ne décide jamais des droits : elle affiche seulement ce que l'API renvoie ;
   - le bouton « Afficher » ne modifie que l'affichage local du champ. */

(() => {
  'use strict';

  const $ = (selector) => document.querySelector(selector);
  const formulaire = $('#formulaire');
  const champIdentifiant = $('#identifiant');
  const champMotDePasse = $('#mot-de-passe');
  const boutonOeil = $('#afficher-mdp');
  const boutonValider = $('#valider');
  const zoneMessage = $('#message');
  const drapeauHorsLigne = $('#hors-ligne');

  // ---------------------------------------------------------------- messages
  function afficherMessage(texte, type = 'erreur') {
    zoneMessage.textContent = texte;
    zoneMessage.className = `message visible ${type}`;
  }
  function effacerMessage() {
    zoneMessage.textContent = '';
    zoneMessage.className = 'message';
  }

  // ---------------------------------------------------------------- afficher / masquer
  boutonOeil.addEventListener('click', () => {
    const visible = champMotDePasse.type === 'text';
    champMotDePasse.type = visible ? 'password' : 'text';
    boutonOeil.textContent = visible ? 'Afficher' : 'Masquer';
    boutonOeil.setAttribute('aria-pressed', String(!visible));
    // Le curseur reste en fin de saisie : on ne fait pas perdre sa place à l'utilisateur.
    const position = champMotDePasse.value.length;
    champMotDePasse.focus();
    try { champMotDePasse.setSelectionRange(position, position); } catch (_) { /* champ non texte */ }
  });

  // ---------------------------------------------------------------- état réseau
  function majReseau() {
    drapeauHorsLigne.classList.toggle('visible', !navigator.onLine);
    if (!navigator.onLine) afficherMessage('Vous êtes hors ligne. La connexion nécessite Internet.', 'info');
    else if (zoneMessage.textContent.startsWith('Vous êtes hors ligne')) effacerMessage();
  }
  window.addEventListener('online', majReseau);
  window.addEventListener('offline', majReseau);
  majReseau();

  // ---------------------------------------------------------------- connexion
  // Message d'arrivée : déconnexion volontaire ou mot de passe changé. Rien n'est inventé.
  const parametres = new URLSearchParams(window.location.search);
  if (parametres.has('inactivite')) afficherMessage('Votre session est terminée. Reconnectez-vous pour continuer.');
  if (parametres.get('deconnexion')) {
    afficherMessage('Vous êtes déconnecté. Votre session a été fermée sur le serveur.', 'succes');
  } else if (parametres.get('mot-de-passe') === 'change') {
    afficherMessage('Mot de passe changé. Reconnectez-vous avec votre nouveau mot de passe.', 'succes');
  }

  let renouvellement=null;
  const blocRenouvellement=$('#renouvellement-gestionnaire');
  const fermerRenouvellement=()=>{renouvellement=null;blocRenouvellement.hidden=true;boutonValider.textContent='Se connecter';$('#nouveau-gestionnaire-mdp').value='';$('#confirmer-gestionnaire-mdp').value='';};
  [champIdentifiant,champMotDePasse].forEach(champ=>champ.addEventListener('input',fermerRenouvellement));
  const modeConnexion = $('#mode-connexion');
  const actualiserMode = () => {
    const initial = modeConnexion.value === 'initial';
    fermerRenouvellement();
    champMotDePasse.value = '';
    champMotDePasse.inputMode = initial ? 'numeric' : 'text';
    champMotDePasse.autocomplete = initial ? 'one-time-code' : 'current-password';
    $('#libelle-secret').textContent = initial ? 'Code initial OrgEvent (6 chiffres)' : 'Mot de passe';
  };
  if (new URLSearchParams(location.search).get('ogevent') === 'initial') {
    modeConnexion.value = 'initial';
    actualiserMode();
  }
  modeConnexion.addEventListener('change', actualiserMode);
  formulaire.addEventListener('submit', async (evenement) => {
    evenement.preventDefault();
    effacerMessage();

    // Les caractères invisibles (espaces insécables, marques de direction) sont retirés avant
    // l'envoi : un copier-coller depuis un document ne doit pas empêcher la connexion.
    const nettoyer = (texte) => String(texte).replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g, '');
    const identifiant = nettoyer(champIdentifiant.value).trim();
    const motDePasse = nettoyer(champMotDePasse.value);

    if (!identifiant || !motDePasse) {
      afficherMessage('Renseignez votre identifiant et votre mot de passe.');
      (!identifiant ? champIdentifiant : champMotDePasse).focus();
      return;
    }

    const premiereConnexion = modeConnexion.value === 'initial';
    if (premiereConnexion && !/^[0-9]{6}$/.test(motDePasse)) {
      afficherMessage('Saisissez le code initial OrgEvent à 6 chiffres.');
      champMotDePasse.focus();
      return;
    }
    boutonValider.disabled = true;
    modeConnexion.disabled = true;
    boutonValider.textContent = 'Connexion…';

    try {
      if(renouvellement){
        const password=$('#nouveau-gestionnaire-mdp').value;
        if(password!==$('#confirmer-gestionnaire-mdp').value){afficherMessage('Saisissez deux fois le même nouveau mot de passe.');return;}
        const changement=await fetch('/api/auth/manager-reset/confirm',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({identifier:identifiant,code:motDePasse,password})});
        if(!changement.ok){const erreur=await changement.json().catch(()=>({}));afficherMessage(erreur.error||'Réinitialisation impossible.');return;}
        fermerRenouvellement();champMotDePasse.value='';afficherMessage('Mot de passe enregistré. Connectez-vous avec votre nouveau mot de passe.','succes');champMotDePasse.focus();return;
      }
      const reponse = await fetch(premiereConnexion ? '/api/auth/ogevent/initial' : '/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(premiereConnexion ? { identifier: identifiant, code: motDePasse } : { identifier: identifiant, password: motDePasse }),
      });
      const donnees = await reponse.json().catch(() => ({}));

      if (!reponse.ok) {
        // Messages fournis par le serveur : un seul endroit décide du texte, pas l'interface.
        const motif = donnees?.details?.motif;
        // `essais_restants` n'est renseigné que si l'identifiant existe : on l'affiche à part,
        // sans jamais modifier le message principal (qui reste identique dans tous les cas).
        const restants = donnees?.details?.essais_restants;
        afficherMessage((donnees.error || 'Connexion impossible. Réessayez.')
          + (motif ? ` Motif : ${motif}` : '')
          + (restants !== undefined ? ` Essais restants avant verrouillage : ${restants}.` : ''), 'erreur');
        champMotDePasse.value = '';
        champMotDePasse.focus();
        return;
      }

      if(donnees.data?.managerResetRequired){renouvellement=true;blocRenouvellement.hidden=false;$('#regle-renouvellement').textContent=donnees.data.managerPassword?'8 caractères, dont une majuscule, un chiffre et un symbole, sans espace.':'Choisissez un nouveau mot de passe personnel de 6 chiffres.';$('#nouveau-gestionnaire-mdp').focus();return;}
      // Succès confirmé par le serveur uniquement.
      afficherMessage(`Bienvenue ${donnees.data?.user?.displayName || ''}.`.trim(), 'succes');
      window.location.assign(donnees.data?.redirectTo || '/espace/');
    } catch (erreur) {
      afficherMessage('Le serveur n’a pas répondu. Vérifiez votre connexion : rien n’a été enregistré.', 'erreur');
    } finally {
      boutonValider.disabled = false;
      modeConnexion.disabled = false;
      boutonValider.textContent = renouvellement?'Enregistrer le nouveau mot de passe':'Se connecter';
    }
  });

  // L’installation est gérée par /pwa-install.js, partagé par la connexion et les espaces de travail.

  // Charte du PDG : appliquée dès l'ouverture, puis suivie (un changement se voit sans recharger).
  if (window.CHARTE) {
    window.CHARTE.charger().then(() => window.CHARTE.surveiller());
  }

  // ---------------------------------------------------------------- PWA : version + mises à jour
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', async () => {
      try {
        const enregistrement = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
        const banniere = $('#banniere-maj');
        enregistrement.addEventListener('updatefound', () => {
          const nouveau = enregistrement.installing;
          if (!nouveau) return;
          nouveau.addEventListener('statechange', () => {
            if (nouveau.state === 'installed' && navigator.serviceWorker.controller) banniere.classList.add('visible');
          });
        });
        $('#maj-maintenant').addEventListener('click', () => {
          enregistrement.waiting?.postMessage({ type: 'SKIP_WAITING' });
          window.location.reload();
        });
        $('#maj-plus-tard').addEventListener('click', () => banniere.classList.remove('visible'));
      } catch (_) { /* le service worker est un confort, jamais un prérequis */ }
    });
  }

  fetch('/api/health').then((r) => r.json()).then((donnees) => {
    $('#version').textContent = donnees.version || '—';
  }).catch(() => { $('#version').textContent = 'hors ligne'; });
})();
