/* Messages et annonces ciblés du PDG dans les espaces Marchand/Équipe.
   La base reste la source de vérité; le SSE transporte un instantané durable et idempotent. */
window.ANNONCES_MARCHAND = (() => {
  'use strict';

  const URL_LISTE = '/api/merchant/announcements';
  const URL_FLUX = `${URL_LISTE}/events`;
  let liste = null;
  let flux = null;
  let secours = null;
  let enCours = false;

  const echapper = (valeur) => window.UI?.echapper ? UI.echapper(valeur) : String(valeur ?? '');
  const date = (valeur) => valeur && window.UI?.dateHeure ? UI.dateHeure(valeur) : '';
  const urlSûre = (valeur) => {
    const texte = String(valeur || '').trim();
    if (texte.startsWith('/') && !texte.startsWith('//')) return texte;
    try { return new URL(texte).protocol === 'https:' ? texte : ''; } catch (_) { return ''; }
  };
  const nonLues = () => (liste || []).filter((annonce) => !annonce.read).length;

  function badge() {
    const cible = document.querySelector('#menu a[data-cle="annonces"] .badge-annonces');
    if (!cible) return;
    const n = nonLues();
    cible.textContent = n > 99 ? '99+' : String(n);
    cible.hidden = n === 0;
    cible.setAttribute('aria-label', `${n} message${n > 1 ? 's' : ''} non lu${n > 1 ? 's' : ''}`);
  }

  function carte(annonce) {
    const image = urlSûre(annonce.image_url || annonce.imageUrl);
    const video = urlSûre(annonce.video_url || annonce.videoUrl);
    const lien = urlSûre(annonce.link_url || annonce.linkUrl);
    const titre = echapper(annonce.title || 'Message de la plateforme');
    const contenu = echapper(annonce.body || '');
    const media = (annonce.content_format === 'video' && video)
      ? `<video class="annonce-marchand__media" controls preload="none" src="${echapper(video)}"></video>`
      : image ? `<img class="annonce-marchand__media" src="${echapper(image)}" alt="" loading="lazy">` : '';
    const action = lien
      ? `<a class="bouton secondaire petit" href="${echapper(lien)}" ${lien.startsWith('https://') ? 'target="_blank" rel="noopener noreferrer"' : ''}>${echapper(annonce.cta_label || annonce.ctaLabel || 'En savoir plus')}</a>`
      : '';
    const lu = Boolean(annonce.read);
    return `<article class="annonce-marchand${lu ? ' annonce-marchand--lue' : ''}" data-annonce="${echapper(annonce.id)}">
      <div class="annonce-marchand__entete"><h2>${titre}</h2><span class="annonce-marchand__etat">${lu ? 'Lue' : 'Nouvelle'}</span></div>
      ${media}<p>${contenu}</p>
      <div class="annonce-marchand__pied"><time datetime="${echapper(annonce.published_at || annonce.publishedAt || '')}">${echapper(date(annonce.published_at || annonce.publishedAt))}</time>
        <div class="annonce-marchand__actions">${action}${!lu ? `<button class="bouton discret petit" type="button" data-marquer-lu="${echapper(annonce.id)}">Marquer comme lue</button>` : ''}</div>
      </div>
    </article>`;
  }

  function afficher(conteneur, annonces = liste || []) {
    if (!conteneur) return;
    const tri = [...annonces].sort((a, b) => Number(Boolean(a.read)) - Number(Boolean(b.read))
      || new Date(b.published_at || b.publishedAt || 0) - new Date(a.published_at || a.publishedAt || 0));
    conteneur.innerHTML = `<section class="annonces-marchand" aria-labelledby="titre-annonces-marchand">
      <header class="entete-page"><div><p class="fil">Informations officielles</p><h1 id="titre-annonces-marchand">Annonces et messages</h1>
        <p class="petit-texte">Les communications envoyées par la plateforme pour votre compte ou votre établissement.</p></div></header>
      ${tri.length ? `<div class="annonces-marchand__liste">${tri.map(carte).join('')}</div>`
        : '<div class="carte"><p class="petit-texte">Aucun message pour le moment.</p></div>'}
    </section>`;
    conteneur.querySelectorAll('[data-marquer-lu]').forEach((bouton) => {
      bouton.addEventListener('click', async () => {
        bouton.disabled = true;
        try {
          await API.post(`${URL_LISTE}/${encodeURIComponent(bouton.dataset.marquerLu)}/read`, {});
          await actualiser();
        } catch (erreur) {
          bouton.disabled = false;
          UI.message(erreur.message || 'Impossible d’enregistrer la lecture.', 'erreur');
        }
      });
    });
  }

  function appliquer(donnees) {
    liste = Array.isArray(donnees) ? donnees : [];
    badge();
    if (window.location.hash.replace(/^#\/?/, '').split('?')[0] === 'annonces') {
      const conteneur = document.getElementById('vue');
      if (conteneur) afficher(conteneur, liste);
    }
  }

  async function actualiser() {
    if (enCours) return;
    enCours = true;
    try {
      const donnees = await API.get(URL_LISTE);
      appliquer(donnees);
    } catch (erreur) {
      if (erreur.status === 401 || erreur.status === 403) arreter();
      throw erreur;
    } finally { enCours = false; }
  }

  function demarrerSecours() {
    if (secours) return;
    secours = setInterval(() => actualiser().catch(() => {}), 20000);
  }

  function demarrer() {
    arreter();
    if (!('EventSource' in window)) { demarrerSecours(); actualiser().catch(() => {}); return; }
    flux = new EventSource(URL_FLUX);
    flux.addEventListener('annonces', (event) => {
      try { appliquer(JSON.parse(event.data)); } catch (_) { actualiser().catch(() => {}); }
    });
    flux.addEventListener('ferme', () => { flux?.close(); flux = null; demarrerSecours(); });
    flux.onopen = () => { if (secours) { clearInterval(secours); secours = null; } };
    flux.onerror = () => { demarrerSecours(); };
  }

  function arreter() {
    if (flux) flux.close();
    flux = null;
    if (secours) clearInterval(secours);
    secours = null;
  }

  async function vue(conteneur) {
    conteneur.innerHTML = UI.chargement('Chargement des annonces…');
    if (liste === null) await actualiser();
    afficher(conteneur, liste || []);
  }

  return { vue, demarrer, arreter, actualiser, nonLues };
})();
