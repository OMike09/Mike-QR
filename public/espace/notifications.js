/* Alertes persistantes destinées au marchand et au personnel de l'établissement connecté. */
window.NOTIFICATIONS = (() => {
  'use strict';

  const INTERVALLE = 5000;
  let venueIdActuel = '';
  let minuterie = null;
  let requeteEnCours = false;
  let generation = 0;
  let signature = null;

  const conteneur = () => document.getElementById('notifications-stock');
  const echapper = (valeur) => window.UI?.echapper ? UI.echapper(valeur) : String(valeur || '');
  const chemin = (venueId) => `/api/venues/${encodeURIComponent(venueId)}/notifications`;

  function afficher(liste) {
    const zone = conteneur();
    if (!zone) return;
    const alertes = Array.isArray(liste) ? liste : [];
    const cle=JSON.stringify(alertes);if(cle===signature)return;signature=cle;
    if (!alertes.length) {
      zone.innerHTML = '';
      zone.hidden = true;
      return;
    }
    zone.hidden = false;
    zone.innerHTML = `<section aria-label="Notifications non lues">
      <h2 class="notifications-stock__titre">Notifications non lues (${alertes.length})</h2>
      <div class="notifications-stock__liste">${alertes.map((alerte) => `
        <article class="notification-stock" role="status">
          <div class="notification-stock__texte">
            <h3>${echapper(alerte.title || 'Notification')}</h3>
            <p>${echapper(alerte.body || '')}</p>
            <small>${echapper(UI.dateHeure(alerte.created_at))}</small>
          </div>
          <button type="button" class="bouton secondaire petit" data-notification-lue="${echapper(alerte.id)}">
            Marquer comme vue
          </button>
        </article>`).join('')}</div>
    </section>`;

    zone.querySelectorAll('[data-notification-lue]').forEach((bouton) => {
      bouton.addEventListener('click', async () => {
        bouton.disabled = true;
        try {
          await API.post(`${chemin(venueIdActuel)}/${encodeURIComponent(bouton.dataset.notificationLue)}/lire`, {});
          await actualiser();
        } catch (erreur) {
          bouton.disabled = false;
          UI.message(erreur.message || 'Impossible de mettre cette alerte à jour.', 'erreur');
        }
      });
    });
  }

  async function actualiser() {
    if (!venueIdActuel || requeteEnCours || document.visibilityState === 'hidden') return;
    requeteEnCours = true;
    const tour=generation;
    try {
      const donnees = await API.get(chemin(venueIdActuel));
      if(tour===generation)afficher(donnees.notifications || []);
    } catch (erreur) {
      // Un retrait de permission est pris en compte sans boucle de requêtes inutiles.
      if (tour===generation&&(erreur.status === 403 || erreur.status === 404)) arreter();
    } finally {
      if(tour===generation)requeteEnCours = false;
    }
  }

  function auRetourVisibilite() {
    if (document.visibilityState === 'visible') actualiser();
  }

  function arreter() {
    if (minuterie) clearInterval(minuterie);
    minuterie = null;
    generation++;requeteEnCours=false;signature=null;
    window.removeEventListener('online',actualiser);
    document.removeEventListener('visibilitychange', auRetourVisibilite);
    venueIdActuel = '';
    afficher([]);
  }

  function demarrer({ venueId, peutVoir = false } = {}) {
    arreter();
    if (!venueId || !peutVoir) return;
    venueIdActuel = String(venueId);
    document.addEventListener('visibilitychange', auRetourVisibilite);
    window.addEventListener('online',actualiser);
    actualiser();
    minuterie = setInterval(actualiser, INTERVALLE);
  }

  return { demarrer, arreter, actualiser };
})();
