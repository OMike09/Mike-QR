/* Appels réseau de l'espace marchand.
   Un seul endroit gère les erreurs : un 401 renvoie vers la connexion, un compte non validé
   vers l'écran d'attente. Aucune requête n'est laissée sans réponse visible. */

window.API = (() => {
  'use strict';

  class ErreurAPI extends Error {
    constructor(message, code, status, details) {
      super(message); this.code = code; this.status = status; this.details = details || null;
    }
  }

  async function appel(chemin, { methode = 'GET', corps = null, silencieux = false } = {}) {
    const options = { method: methode, headers: { Accept: 'application/json' }, credentials: 'same-origin' };
    const hotel=new URLSearchParams(location.search).get('restauration');
    if(hotel&&location.pathname==='/espace/'&&/^\/api\/(merchant|qr-gallery|equipe\/etat)(?:[/?]|$)/.test(chemin))options.headers['X-Klean-Hotel']=hotel;
    if (corps !== null) {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(corps);
    }
    let reponse;
    try {
      reponse = await fetch(chemin, options);
    } catch (_) {
      throw new ErreurAPI('Le serveur n’a pas répondu. Vérifiez votre connexion, puis réessayez.', 'RESEAU', 0);
    }
    const texte = await reponse.text();
    let donnees = {};
    try { donnees = texte ? JSON.parse(texte) : {}; } catch (_) { donnees = {}; }

    if (reponse.status === 401) {
      if (!silencieux) window.location.assign('/?suite=' + encodeURIComponent(window.location.pathname));
      throw new ErreurAPI('Votre session a expiré. Reconnectez-vous.', 'SESSION', 401);
    }
    if (!reponse.ok) {
      throw new ErreurAPI(donnees.error || `Erreur ${reponse.status}.`, donnees.code || 'ERREUR',
        reponse.status, donnees.details || null);
    }
    if(!silencieux)window.KleanConfirmation?.response(reponse,donnees,methode,chemin);
    return donnees.data !== undefined ? donnees.data : donnees;
  }

  const get = (chemin, options) => appel(chemin, options);
  const post = (chemin, corps, options) => appel(chemin, { ...options, methode: 'POST', corps });
  const patch = (chemin, corps, options) => appel(chemin, { ...options, methode: 'PATCH', corps });
  const put = (chemin, corps, options) => appel(chemin, { ...options, methode: 'PUT', corps });
  const del = (chemin, corps, options) => appel(chemin, { ...options, methode: 'DELETE', corps });

  /** Réduit une image choisie sur le téléphone avant l'envoi (le serveur a sa propre limite). */
  function compresser(fichier, { maxCote = 1400, qualite = 0.82 } = {}) {
    return new Promise((resoudre, rejeter) => {
      if (!fichier) { rejeter(new ErreurAPI('Aucun fichier.', 'FICHIER')); return; }
      if (!/^image\/(png|jpeg|webp)$/.test(fichier.type)) {
        rejeter(new ErreurAPI('Choisissez une image PNG, JPEG ou WebP.', 'TYPE')); return;
      }
      if (fichier.size > 12 * 1024 * 1024) {
        rejeter(new ErreurAPI('Cette image dépasse 12 Mo. Choisissez une photo plus légère.', 'TAILLE')); return;
      }
      const lecteur = new FileReader();
      lecteur.onerror = () => rejeter(new ErreurAPI('Lecture du fichier impossible.', 'LECTURE'));
      lecteur.onload = () => {
        const image = new Image();
        image.onerror = () => rejeter(new ErreurAPI('Ce fichier n’est pas une image lisible.', 'IMAGE'));
        image.onload = () => {
          const ratio = Math.min(1, maxCote / Math.max(image.width, image.height));
          const largeur = Math.max(1, Math.round(image.width * ratio));
          const hauteur = Math.max(1, Math.round(image.height * ratio));
          const toile = document.createElement('canvas');
          toile.width = largeur; toile.height = hauteur;
          const contexte = toile.getContext('2d');
          // Fond blanc : un PNG transparent devient lisible sur le thème noir.
          contexte.fillStyle = '#ffffff'; contexte.fillRect(0, 0, largeur, hauteur);
          contexte.drawImage(image, 0, 0, largeur, hauteur);
          // JPEG : plus léger, accepté partout, et la transparence n'apporte rien ici.
          resoudre(toile.toDataURL('image/jpeg', qualite));
        };
        image.src = String(lecteur.result);
      };
      lecteur.readAsDataURL(fichier);
    });
  }

  return { appel, get, post, patch, put, del, compresser, ErreurAPI };
})();
