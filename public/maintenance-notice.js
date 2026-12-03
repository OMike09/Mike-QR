/* Affiche les maintenances applicables comme avis informatifs; aucun accès n'est interrompu. */
window.MAINTENANCE_NOTICE = (() => {
  'use strict';
  let requeteEnCours = 0;
  const dateHeure = (value) => {
    if (!value) return '—';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
  };

  function fonctionCourante() {
    const route = String(window.location.hash || '').replace(/^#\/?/, '').split(/[/?]/)[0].toLowerCase();
    if (route.includes('paiement') || route.includes('caisse')) return 'payments';
    if (route.includes('commande') || route.includes('circuit')) return 'orders';
    if (route.includes('approvisionnement') || route.includes('stocks')) return 'stock';
    if (route.includes('produit') || route.includes('categorie') || route.includes('etablissement')) return 'catalog';
    if (route.includes('table') || route.includes('qr') || route.includes('service') || route.includes('consignation')) return 'service';
    if (route.includes('inscription') || route.includes('demande')) return 'registration';
    if (window.location.pathname.startsWith('/admin/')) return 'admin';
    return 'api.write';
  }

  async function demarrer() {
    const mount = document.getElementById('maintenance-notice');
    if (!mount || !window.API) return;
    const courant = ++requeteEnCours;
    try {
      const fonction = encodeURIComponent(fonctionCourante());
      const notice = await API.get(`/api/maintenance/current?function=${fonction}`, { silencieux: true });
      if (courant !== requeteEnCours) return;
      if (!notice?.message) {
        mount.replaceChildren();
        mount.hidden = true;
        return;
      }
      const titre = document.createElement('strong');
      titre.textContent = `Maintenance en cours : ${notice.title}`;
      const message = document.createElement('p');
      message.textContent = notice.message;
      const fin = document.createElement('small');
      fin.textContent = `Fin prévue : ${dateHeure(notice.ends_at)}`;
      mount.replaceChildren(titre, message, fin);
      mount.hidden = false;
    } catch (_) {
      // Un avis de maintenance ne doit jamais empêcher l'ouverture d'un espace ou d'une opération.
    }
  }

  window.addEventListener('hashchange', demarrer);
  return { demarrer };
})();
