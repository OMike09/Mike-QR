/* Inscription d'un établissement + suivi de la demande.
   Le formulaire vérifie ce qui peut l'être avant l'envoi (pour éviter un aller-retour inutile),
   mais c'est le SERVEUR qui décide : les mêmes règles y sont appliquées, sans exception. */

(() => {
  'use strict';
  const { echapper, message } = UI;

  const el = (id) => document.getElementById(id);
  const blocs = { inscription: el('bloc-inscription'), confirmation: el('bloc-confirmation'), etat: el('bloc-etat') };

  function montrer(nom) {
    Object.entries(blocs).forEach(([cle, bloc]) => { bloc.hidden = cle !== nom; });
    window.scrollTo({ top: 0 });
  }

  // ------------------------------------------------------------ voir / masquer les mots de passe
  document.querySelectorAll('[data-voir]').forEach((bouton) => {
    bouton.addEventListener('click', () => {
      const entree = el(bouton.dataset.voir);
      const visible = entree.type === 'text';
      entree.type = visible ? 'password' : 'text';
      bouton.textContent = visible ? 'Afficher' : 'Masquer';
    });
  });

  // ------------------------------------------------------------ indicateur de robustesse
  const champMdp = el('password');
  champMdp.addEventListener('input', () => {
    const valeur = champMdp.value;
    el('force-mdp').textContent=!valeur?'':/^[0-9]{6}$/.test(valeur)?'Mot de passe conforme.':'Saisissez exactement 6 chiffres.';
  });

  const erreur = (champ, texte) => {
    const zone = document.querySelector(`[data-erreur="${champ}"]`);
    if (!zone) return;
    zone.textContent = texte || '';
    zone.hidden = !texte;
  };

  // ------------------------------------------------------------ logo
  const branding=el('coordonnees-inscription');branding.innerHTML=VenueBranding.contacts()+VenueBranding.images({},true);VenueBranding.preview(branding);
  const logo = UI.selecteurImage({ conteneur: el('zone-logo'), libelle: 'Choisir un logo' });

  const optionsPays=API.get('/api/public/registration/options').then(o=>{
    if(Array.isArray(o.venueTypes)){const champ=el('venueType'),previous=champ.value;champ.replaceChildren(...o.venueTypes.map(t=>new Option(t.label,t.code)));if(o.venueTypes.some(t=>t.code===previous))champ.value=previous;}
    if(o.countryRequired){const champ=el('countryCode');for(const p of o.countries)champ.add(new Option(p.name,p.code));champ.required=true;el('bloc-pays-inscription').style.display='';el('city').value='';}
    return o.countryRequired;
  }).catch(()=>null);

  // ------------------------------------------------------------ envoi du formulaire
  el('form-inscription').addEventListener('submit', async (evenement) => {
    evenement.preventDefault();
    const requis=await optionsPays;if(requis===null){message('Les options ne sont pas disponibles. Rechargez la page.', 'erreur');return;}
    ['countryCode','venueName', 'city', 'ownerName', 'phone', 'email', 'password', 'password2'].forEach((champ) => erreur(champ, ''));
    const valeurs = {
      venueName: el('venueName').value.trim(),
      venueType: el('venueType').value,
      city: el('city').value.trim(),
      address: el('address').value.trim(),
      ownerName: el('ownerName').value.trim(),
      phone: el('phone').value.trim(),
      email: el('email').value.trim(),
      password: el('password').value,
    };
    if(requis)valeurs.countryCode=el('countryCode').value;
    let valide = true;
    if(requis&&!valeurs.countryCode){erreur('countryCode','Sélectionnez votre pays.');valide=false;}
    if (valeurs.venueName.length < 2) { erreur('venueName', 'Indiquez le nom de votre établissement.'); valide = false; }
    if (!valeurs.city) { erreur('city', 'Indiquez votre ville.'); valide = false; }
    if (valeurs.ownerName.length < 3) { erreur('ownerName', 'Indiquez le nom et prénom du responsable.'); valide = false; }
    if (valeurs.phone.replace(/[\s.\-()]/g, '').replace(/^\+?225/, '').length < 8) { erreur('phone', 'Numéro incomplet : 8 à 10 chiffres.'); valide = false; }
    if (valeurs.email && !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(valeurs.email)) { erreur('email', 'Adresse e-mail invalide.'); valide = false; }
    if (!/^[0-9]{6}$/.test(valeurs.password)) { erreur('password', 'Saisissez exactement 6 chiffres.'); valide = false; }
    if (el('password2').value !== valeurs.password) { erreur('password2', 'Les deux mots de passe ne correspondent pas.'); valide = false; }
    if (!valide) { message('Vérifiez les champs signalés.', 'erreur'); return; }

    if(window.PhotosInscription?.occupe()){message('Attendez la préparation des photos.', 'erreur');return;}
    const photos=window.PhotosInscription?.valeurs()||[];
    if(photos.length)valeurs.photos=photos;
    if (logo.fichier) valeurs.logo = logo.fichier;
    const bouton = el('bouton-inscription');
    if(bouton.disabled)return;
    bouton.disabled = true; bouton.textContent = 'Envoi en cours…';
    try {
      Object.assign(valeurs,await VenueBranding.body(branding.closest('form')));
      const resultat = await API.post('/api/public/registration', valeurs);
      el('conf-etablissement').textContent = resultat.venueName;
      el('conf-identifiant').textContent = resultat.username;
      el('rappel-identifiant').innerHTML = `Notez votre identifiant : <strong>${echapper(resultat.username)}</strong>. `
        + 'Il vous servira à vous connecter ; votre adresse e-mail, si vous en avez indiqué une, fonctionne aussi.';
      montrer('confirmation');
    } catch (e) {
      // Le serveur indique le champ fautif quand il le connaît ; sinon le message reste lisible.
      const correspondances = {
        VENUE_NAME_REQUIRED: 'venueName', VENUE_NAME_LONG: 'venueName', OWNER_NAME_REQUIRED: 'ownerName',
        PHONE_INVALID: 'phone', PHONE_REQUIRED: 'phone', EMAIL_INVALID: 'email', WEAK_PASSWORD: 'password',
        EMAIL_TAKEN: 'email', CITY_REQUIRED: 'city',
      };
      const champ = correspondances[e.code];
      if (champ) erreur(champ, e.message);
      message(e.message, 'erreur');
      if (champ) { const entree = el(champ); entree.focus(); }
    } finally {
      bouton.disabled = false; bouton.textContent = 'Envoyer ma demande d’inscription';
    }
  });

  // ------------------------------------------------------------ suivi de la demande
  function afficherEtat(donnees) {
    const zone = el('resultat-etat');
    if (!donnees.known) {
      zone.innerHTML = `<div class="message info">Aucune demande ne correspond à cet identifiant.
        Vérifiez l’orthographe, ou <a href="/inscription/">créez votre établissement</a>.</div>`;
      return;
    }
    const statut = UI.STATUTS[donnees.status] || { libelle: donnees.status };
    const textes = {
      pending: 'Votre demande est en cours d’examen. Aucune action n’est nécessaire de votre part.',
      active: 'Votre établissement est validé : vous pouvez vous connecter dès maintenant.',
      refused: 'Votre demande a été refusée. Le motif enregistré est indiqué ci-dessous.',
      suspended: 'Votre accès est suspendu. Contactez l’administrateur de la plateforme.',
    };
    zone.innerHTML = `
      <div class="ligne-info"><dt>Établissement</dt><dd>${echapper(donnees.venueName || '—')}</dd></div>
      <div class="ligne-info"><dt>Statut</dt><dd>${echapper(statut.libelle)}</dd></div>
      ${donnees.reason ? `<div class="ligne-info"><dt>Motif communiqué</dt><dd>${echapper(donnees.reason)}</dd></div>` : ''}
      <div class="message ${donnees.status === 'active' ? 'succes' : donnees.status === 'refused' ? 'erreur' : 'info'}"
           style="margin-top:14px">${echapper(textes[donnees.status] || 'Statut inconnu.')}</div>
      ${donnees.status === 'active' ? '<a class="bouton" href="/">Me connecter</a>' : ''}`;
  }

  el('form-etat').addEventListener('submit', async (evenement) => {
    evenement.preventDefault();
    const identifiant = el('identifiant-etat').value.trim();
    if (!identifiant) { message('Indiquez votre identifiant ou votre e-mail.', 'erreur'); return; }
    const bouton = el('bouton-etat');
    bouton.disabled = true; bouton.textContent = 'Recherche…';
    try {
      const donnees = await API.post('/api/public/registration/status', { identifier: identifiant });
      afficherEtat(donnees);
    } catch (e) {
      el('resultat-etat').innerHTML = `<div class="message erreur">${echapper(e.message)}</div>`;
    } finally { bouton.disabled = false; bouton.textContent = 'Vérifier l’état'; }
  });

  el('voir-mon-etat').addEventListener('click', () => {
    el('identifiant-etat').value = el('conf-identifiant').textContent;
    montrer('etat');
  });

  // Accès direct par ancre (#etat) : le lien « Suivre ma demande » mène au bon écran.
  const ouvrirEtat = () => { if (window.location.hash === '#etat') montrer('etat'); };
  el('lien-etat').addEventListener('click', (evenement) => { evenement.preventDefault(); montrer('etat'); });
  ouvrirEtat();
})();
