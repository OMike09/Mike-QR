/* Accès à l'API. Un seul endroit gère : cookies, erreurs, 401 → retour à la connexion.
   Règle : toute opération affichée comme réussie a reçu une réponse 2xx du serveur. */

window.API = (() => {
  'use strict';

  class ApiError extends Error {
    constructor(status, payload) {
      super(payload?.error || `Erreur ${status}`);
      this.status = status;
      this.code = payload?.code || '';
      this.payload = payload;
    }
  }

  async function demander(methode, chemin, corps) {
    let reponse;
    try {
      reponse = await fetch(chemin, {
        method: methode,
        credentials: 'same-origin',
        headers: corps !== undefined ? { 'Content-Type': 'application/json' } : {},
        body: corps !== undefined ? JSON.stringify(corps) : undefined,
      });
    } catch (erreur) {
      throw new ApiError(0, { error: 'Le serveur n’a pas répondu. Vérifiez votre connexion : l’opération n’a pas été enregistrée.', code: 'OFFLINE' });
    }
    if (reponse.status === 401) {
      window.location.assign('/?expire=1');
      throw new ApiError(401, { error: 'Session expirée.', code: 'UNAUTHORIZED' });
    }
    const texte = await reponse.text();
    let donnees = null;
    try { donnees = texte ? JSON.parse(texte) : null; } catch (_) { donnees = { error: texte.slice(0, 200) }; }
    if (!reponse.ok) throw new ApiError(reponse.status, donnees);
    window.KleanConfirmation?.response(reponse,donnees,methode,chemin);
    return donnees?.data;
  }

  return {
    ApiError,
    get: (chemin) => demander('GET', chemin),
    post: (chemin, corps = {}) => demander('POST', chemin, corps),
    patch: (chemin, corps = {}) => demander('PATCH', chemin, corps),
    put: (chemin, corps = {}) => demander('PUT', chemin, corps),
    del: (chemin, corps = {}) => demander('DELETE', chemin, corps),
  };
})();
