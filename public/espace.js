/* Espace minimal après connexion : il prouve que la session, les rôles et les permissions
   proviennent du serveur. Les tableaux de bord complets sont hors périmètre de cette phase. */

(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const message = (el, texte, type = 'erreur') => { el.textContent = texte; el.className = `message visible ${type}`; };

  // Afficher / masquer : un seul comportement, réutilisé pour tous les champs de mot de passe.
  document.querySelectorAll('.bouton-oeil').forEach((bouton) => {
    bouton.addEventListener('click', () => {
      const champ = document.getElementById(bouton.dataset.cible);
      const visible = champ.type === 'text';
      champ.type = visible ? 'password' : 'text';
      bouton.textContent = visible ? 'Afficher' : 'Masquer';
      bouton.setAttribute('aria-pressed', String(!visible));
      champ.focus();
    });
  });

  const reseau = () => $('#hors-ligne').classList.toggle('visible', !navigator.onLine);
  window.addEventListener('online', reseau); window.addEventListener('offline', reseau); reseau();

  async function charger() {
    const reponse = await fetch('/api/auth/me', { credentials: 'same-origin' });
    if (reponse.status === 401) { window.location.assign('/'); return; }
    const { data } = await reponse.json();
    $('#bonjour').textContent = `Bonjour ${data.user.displayName}`;
    $('#role').textContent = data.user.isPlatformAdmin
      ? 'Administrateur général de la plateforme'
      : `Rôles : ${(data.user.roles || []).join(', ') || 'aucun'}`;
    $('#session').textContent = `Session valable jusqu’à ${new Date(data.sessionExpiresAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })} (déconnexion automatique après 30 minutes d’inactivité).`;
    $('#session').textContent += ` ${data.permissions.length} permission(s) accordée(s).`;
    try {
      const lieux = await (await fetch('/api/venues', { credentials: 'same-origin' })).json();
      $('#etablissements').textContent = lieux.data?.length
        ? `Établissements : ${lieux.data.map((v) => v.name).join(', ')}`
        : 'Aucun établissement rattaché à ce compte.';
    } catch (_) { /* l'information reste secondaire */ }
  }
  charger().catch(() => { $('#role').textContent = 'Serveur injoignable. Rechargez la page.'; });

  $('#formulaire-mdp').addEventListener('submit', async (evenement) => {
    evenement.preventDefault();
    const zone = $('#message-mdp');
    const actuel = $('#actuel').value; const nouveau = $('#nouveau').value;
    if (!actuel || !nouveau) { message(zone, 'Renseignez les deux champs.'); return; }
    try {
      const reponse = await fetch('/api/auth/change-password', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
        body: JSON.stringify({ currentPassword: actuel, newPassword: nouveau }),
      });
      const donnees = await reponse.json().catch(() => ({}));
      if (!reponse.ok) { message(zone, donnees.error || 'Changement impossible.', 'erreur'); return; }
      message(zone, 'Mot de passe modifié. Reconnectez-vous avec le nouveau.', 'succes');
      setTimeout(() => window.location.assign('/'), 1400);
    } catch (_) { message(zone, 'Serveur injoignable : rien n’a été modifié.', 'erreur'); }
  });

  const confirmationDeconnexion = $('#confirmation-deconnexion');
  const boutonConfirmerDeconnexion = $('#confirmer-deconnexion');
  $('#deconnexion').addEventListener('click', () => confirmationDeconnexion.showModal());
  $('#annuler-deconnexion').addEventListener('click', () => confirmationDeconnexion.close());
  confirmationDeconnexion.addEventListener('click', (evenement) => {
    if (evenement.target === confirmationDeconnexion) confirmationDeconnexion.close();
  });
  boutonConfirmerDeconnexion.addEventListener('click', async () => {
    boutonConfirmerDeconnexion.disabled = true;
    try { await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }); } catch (_) { /* on sort quand même */ }
    window.location.assign('/?deconnexion=1');
  });
})();
