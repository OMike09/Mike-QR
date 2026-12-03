/* Affiche les maintenances applicables comme avis informatifs; aucun accès n'est interrompu. */
window.MAINTENANCE_NOTICE = (() => {
  'use strict';
  let requeteEnCours = 0;
  let panneau;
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
      if (!notice?.blocking && panneau?.open) panneau.close();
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
      if (notice.blocking) {
        if (!panneau) {
          panneau = document.createElement('dialog');
          panneau.setAttribute('aria-label', 'Maintenance de la plateforme');
          panneau.setAttribute('style', 'box-sizing:border-box;width:100%;height:100%;max-width:none;max-height:none;margin:0;border:0;padding:clamp(24px,8vw,100px);background:#f4faf8;color:#102923');
          panneau.addEventListener('cancel', event => event.preventDefault());
          document.body.append(panneau);
        }
        const heading = document.createElement('h1');
        heading.textContent = `${notice.panel?.icon || '🚧'} ${notice.title}`;
        const note = document.createElement('p'); note.textContent = notice.panel?.note || '';
        const check = document.createElement('button'); check.textContent = 'Vérifier la disponibilité'; check.onclick = demarrer;
        panneau.style.borderTop = `8px solid ${notice.panel?.color || '#0c7668'}`;
        panneau.replaceChildren(heading, message.cloneNode(true), note, fin.cloneNode(true), document.createElement('p'), check);
        if (notice.panel?.logo) {
          const logo = document.createElement('img'); logo.src = notice.panel.logo; logo.alt = ''; logo.width = 90;
          panneau.prepend(logo);
        }
        if (!panneau.open) panneau.showModal();
      }
    } catch (_) {
      // Un avis de maintenance ne doit jamais empêcher l'ouverture d'un espace ou d'une opération.
    }
  }

  window.addEventListener('hashchange', demarrer);
  window.addEventListener('focus', demarrer);
  window.setInterval(demarrer, 10000);
  return { demarrer };
})();
