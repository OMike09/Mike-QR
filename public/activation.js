/* Page publique d'activation d'un marchand.
   Elle ne décide RIEN : le serveur vérifie le code, le secret, l'expiration, la révocation et le
   mot de passe. Ici, on se contente d'afficher ce que le serveur répond et de guider la personne. */

(() => {
  'use strict';

  const $ = (selecteur) => document.querySelector(selecteur);
  const code = (() => {
    const trouve = window.location.pathname.match(/^\/activation\/([A-Za-z0-9]{6,12})\/?$/);
    return trouve ? trouve[1].toLowerCase() : '';
  })();

  function message(texte, type = 'info') {
    const zone = $('#messages');
    zone.innerHTML = `<div class="message ${type}">${texte}</div>`;
  }

  function montrerEtat(donnees) {
    const bloc = $('#etat-code');
    bloc.hidden = false;
    const couleurs = { pending: 'info', active: 'info', used: 'succes', revoked: 'erreur', suspended: 'erreur', expired: 'erreur' };
    $('#etat-texte').innerHTML = `<div class="message ${couleurs[donnees.etat] || 'info'}">
      <strong>${donnees.utilisable ? 'QR reconnu' : 'QR non utilisable'}</strong> — ${donnees.message}</div>`;
    if (!donnees.utilisable) {
      $('#form-activation').querySelectorAll('input, button').forEach((champ) => { champ.disabled = true; });
    }
  }

  async function appeler(chemin, options = {}) {
    const reponse = await fetch(chemin, {
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      ...options,
    });
    const corps = await reponse.json().catch(() => ({}));
    if (!reponse.ok) {
      // Le serveur répond { error: "message", code: "…" } ; on accepte aussi la forme imbriquée.
      const message = typeof corps.error === 'string' ? corps.error : (corps.error?.message || 'Action impossible.');
      const erreur = new Error(message);
      erreur.code = corps.code || corps.error?.code || '';
      throw erreur;
    }
    return corps.data;
  }

  async function demarrer() {
    if (window.CHARTE) { await window.CHARTE.charger(); window.CHARTE.surveiller(); }
    if (!code) {
      message('Aucun QR code d’activation dans l’adresse. Scannez le QR remis par l’administration.', 'erreur');
      $('#form-activation').querySelectorAll('input, button').forEach((champ) => { champ.disabled = true; });
      return;
    }
    $('#code').value = code;
    try {
      montrerEtat(await appeler(`/api/public/activation/${encodeURIComponent(code)}`));
    } catch (erreur) {
      message(erreur.message, 'erreur');
      $('#form-activation').querySelectorAll('input, button').forEach((champ) => { champ.disabled = true; });
    }
  }

  // Afficher / masquer le mot de passe : même comportement que la connexion.
  document.addEventListener('click', (evenement) => {
    const bouton = evenement.target.closest('[data-oeil]');
    if (!bouton) return;
    const champ = document.getElementById(bouton.dataset.oeil);
    const visible = champ.type === 'text';
    champ.type = visible ? 'password' : 'text';
    bouton.textContent = visible ? 'Afficher' : 'Masquer';
    bouton.setAttribute('aria-label', visible ? 'Afficher le mot de passe' : 'Masquer le mot de passe');
  });

  $('#form-activation').addEventListener('submit', async (evenement) => {
    evenement.preventDefault();
    const bouton = $('#valider');
    const valeurCode = $('#code').value.trim().toLowerCase();
    const secret = $('#secret').value.trim();
    const password = $('#password').value;
    if (!/^[a-z2-9]{6,12}$/.test(valeurCode)) return message('Le code du QR doit faire 8 caractères (lettres et chiffres).', 'erreur');
    if (!secret) return message('Saisissez le code secret remis par l’administration.', 'erreur');
    if (!password) return message('Saisissez le mot de passe de votre compte.', 'erreur');

    bouton.disabled = true;
    bouton.textContent = 'Vérification…';
    try {
      const resultat = await appeler(`/api/public/activation/${encodeURIComponent(valeurCode)}/verify`, {
        method: 'POST', body: JSON.stringify({ secret, password }),
      });
      $('#bloc-activation').hidden = true;
      $('#bloc-succes').hidden = false;
      $('#succes-texte').textContent = resultat.message || 'Votre espace marchand est activé.';
    } catch (erreur) {
      message(erreur.message, 'erreur');
      // Un refus pour code faux ne doit pas révéler si le code existe : le message est le même.
      if (erreur.code === 'ACTIVATION_SECRET_INVALID') $('#secret').select();
      // On remet à jour l'état du code (une tentative de trop peut l'avoir suspendu).
      try { montrerEtat(await appeler(`/api/public/activation/${encodeURIComponent(valeurCode)}`)); } catch (_) { /* rien */ }
    } finally {
      bouton.disabled = false;
      bouton.textContent = 'Activer mon espace';
    }
  });

  demarrer();
})();
