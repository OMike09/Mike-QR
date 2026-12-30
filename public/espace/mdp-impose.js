/* ÉCRAN DE CHANGEMENT DE MOT DE PASSE IMPOSÉ (après réinitialisation par l'administration).
   Le fournisseur a donné un mot de passe PROVISOIRE : l'application doit le remplacer avant
   tout usage, sans faire recréer de compte et sans repasser par une inscription.

   Ce fichier sert aux QUATRE rôles qui utilisent cet espace (marchand, gérant, serveur, serveuse) :
   il s'appuie uniquement sur /api/auth/*, qui ne demande aucun droit particulier.
   Le serveur reste la seule autorité : tant que le mot de passe n'est pas changé, les actions de
   gestion renvoient 403 PASSWORD_CHANGE_REQUIRED, quoi qu'affiche le navigateur. */

window.MDP_IMPOSE = (() => {
  'use strict';

  // Échappement autonome : ce fichier est aussi chargé par /admin/, dont l'objet UI est différent.
  // Une dépendance croisée aurait suffi à casser l'écran sur l'un des deux espaces.
  const echapper = (valeur) => String(valeur ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /** Règles annoncées AVANT la saisie : deviner après coup est la première cause d'abandon. */
  const REGLES_PIN = [['six', 'Exactement 6 chiffres', (v) => v.length === 6 && /^[0-9]+$/.test(v)]];
  const REGLES_GESTIONNAIRE = [
    ['longueur', 'Exactement 8 caractères sans espace', v => v.length === 8 && /^[!-~]+$/.test(v)],
    ['maj', 'Au moins une lettre majuscule', v => /[A-Z]/.test(v)],
    ['chiffre', 'Au moins un chiffre', v => /[0-9]/.test(v)],
    ['symbole', 'Au moins un symbole', v => /[!-~]/.test(v.replace(/[A-Za-z0-9]/g, ''))],
  ];

  /**
   * Affiche l'écran. Renvoie une promesse résolue quand le mot de passe a été changé.
   * `conteneur` reçoit l'écran ; `options.refaire` est appelé pour réamorcer l'espace.
   */
  function afficher(conteneur, { nom = '', refaire = null, gestionnaire = false, ouvrirApres = null } = {}) {
    const REGLES = gestionnaire ? REGLES_GESTIONNAIRE : REGLES_PIN;
    const liste = REGLES.map(([cle, libelle]) => `
      <li data-regle="${cle}" class="regle"><span class="coche" aria-hidden="true">○</span> ${echapper(libelle)}</li>`).join('');

    conteneur.hidden = false;
    conteneur.innerHTML = `
      <div class="carte-publique mdp-impose">
        <div class="mdp-entete">
          <div class="mdp-icone" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="10.5" width="16" height="10" rx="2.5"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5"/><circle cx="12" cy="15.5" r="1.2"/></svg></div>
          <div>
            <h1>Choisissez votre mot de passe</h1>
            <p class="petit-texte" style="margin:4px 0 0">
              ${nom ? `${echapper(nom)}, votre` : 'Votre'} mot de passe a été créé par l’administration.
              Choisissez le vôtre maintenant : il vous servira à chaque connexion.
            </p>
          </div>
        </div>

        <form id="form-mdp-impose" novalidate>
          <label class="champ">
            <span>Mot de passe provisoire (celui qu’on vous a remis)</span>
            <div class="champ-mdp">
              <input id="mdp-provisoire" type="password" autocomplete="current-password" required>
              <button type="button" class="bouton-oeil" data-cible="mdp-provisoire" aria-pressed="false">Afficher</button>
            </div>
          </label>

          <label class="champ">
            <span>Votre nouveau mot de passe</span>
            <div class="champ-mdp">
              <input id="mdp-nouveau" type="password" autocomplete="new-password" required>
              <button type="button" class="bouton-oeil" data-cible="mdp-nouveau" aria-pressed="false">Afficher</button>
            </div>
          </label>

          <ul class="regles-mdp" id="regles-mdp" aria-live="polite">${liste}</ul>
          <div class="jauge-ligne">
            <div class="jauge" aria-hidden="true"><span id="jauge-mdp"></span></div>
            <span class="jauge-texte" id="jauge-texte" aria-live="polite">Robustesse : trop court</span>
          </div>

          <label class="champ">
            <span>Confirmez le nouveau mot de passe</span>
            <div class="champ-mdp">
              <input id="mdp-confirme" type="password" autocomplete="new-password" required>
              <button type="button" class="bouton-oeil" data-cible="mdp-confirme" aria-pressed="false">Afficher</button>
            </div>
          </label>

          <div class="message" id="erreur-mdp-impose" role="alert" hidden></div>
          <button type="submit" class="bouton" id="valider-mdp-impose" style="width:100%">Enregistrer mon mot de passe</button>
        </form>

        <p class="petit-texte" style="margin-top:14px">
          Vous n’avez pas de mot de passe provisoire ?
          <a href="/">Revenir à la page de connexion</a> · <a href="/mot-de-passe-oublie.html">Mot de passe oublié</a>
        </p>
      </div>`;

    const champNouveau = conteneur.querySelector('#mdp-nouveau');
    const confirme = conteneur.querySelector('#mdp-confirme');
    const erreur = conteneur.querySelector('#erreur-mdp-impose');
    const jauge = conteneur.querySelector('#jauge-mdp');

    // Boutons « Afficher » : mêmes règles que la page de connexion, aucune dépendance.
    conteneur.querySelectorAll('.bouton-oeil').forEach((bouton) => {
      bouton.addEventListener('click', () => {
        const champ = conteneur.querySelector(`#${bouton.dataset.cible}`);
        const visible = champ.type === 'text';
        champ.type = visible ? 'password' : 'text';
        bouton.textContent = visible ? 'Afficher' : 'Masquer';
        bouton.setAttribute('aria-pressed', String(!visible));
        champ.focus();
      });
    });

    /** Les règles se cochent à la frappe : on ne découvre pas l'exigence après l'échec. */
    function majRegles() {
      const valeur = champNouveau.value;
      conteneur.querySelectorAll('.regle').forEach((element) => {
        const [, , test] = REGLES.find(([cle]) => cle === element.dataset.regle);
        const ok = test(valeur);
        element.classList.toggle('ok', ok);
        element.querySelector('.coche').textContent = ok ? '✓' : '○';
      });
      const niveau = REGLES.filter(([, , test]) => test(valeur)).length;
      jauge.style.width = `${(niveau / REGLES.length) * 100}%`;
      const niveauTexte = niveau === REGLES.length ? 'conforme' : niveau < REGLES.length/2 ? 'faible' : 'incomplet';
      jauge.dataset.niveau = niveauTexte;
      const texte = conteneur.querySelector('#jauge-texte');
      if (texte) texte.textContent = 'Robustesse : ' + niveauTexte;
    }
    champNouveau.addEventListener('input', majRegles);
    majRegles();

    return new Promise((resolve) => {
      conteneur.querySelector('#form-mdp-impose').addEventListener('submit', async (evenement) => {
        evenement.preventDefault();
        const bouton = conteneur.querySelector('#valider-mdp-impose');
        const actuel = conteneur.querySelector('#mdp-provisoire').value;
        const nouveau = champNouveau.value;
        erreur.hidden = true;

        // Contrôles AVANT l'envoi : chaque refus dit précisément ce qui manque.
        if (!actuel) return montrer('Saisissez le mot de passe provisoire qui vous a été remis.');
        const manquantes = REGLES.filter(([, , test]) => !test(nouveau)).map(([, libelle]) => libelle);
        if (manquantes.length) return montrer(`Il manque : ${manquantes.join(', ').toLowerCase()}.`);
        if (nouveau !== confirme.value) return montrer('Les deux mots de passe ne correspondent pas.');
        if (nouveau === actuel) return montrer('Le nouveau mot de passe doit être différent du provisoire.');

        bouton.disabled = true;
        bouton.textContent = 'Enregistrement…';
        try {
          await API.post('/api/auth/change-password', { currentPassword: actuel, newPassword: nouveau });
          // Le serveur ferme les sessions et en ouvre une neuve : on réamorce l'espace avec la
          // session valide plutôt que de renvoyer l'utilisateur à la page de connexion.
          if (ouvrirApres) ouvrirApres();
          else confirmerPuisReprendre();
          resolve(true);
        } catch (ex) {
          bouton.disabled = false;
          bouton.textContent = 'Enregistrer mon mot de passe';
          montrer(ex.message || 'Le changement n’a pas abouti. Réessayez.');
        }
      });

      function montrer(texte) {
        erreur.textContent = texte;
        erreur.hidden = false;
        erreur.className = 'message erreur visible';
        return false;
      }

      function confirmerPuisReprendre() {
        conteneur.innerHTML = `
          <div class="carte-publique mdp-impose">
            <div class="mdp-icone ok" aria-hidden="true">✓</div>
            <h1>Mot de passe enregistré</h1>
            <p>Vous pouvez maintenant utiliser votre espace normalement.</p>
            <button type="button" class="bouton" id="continuer-mdp" style="width:100%">Continuer</button>
          </div>`;
        conteneur.querySelector('#continuer-mdp').addEventListener('click', async () => {
          if (refaire) await refaire();
        });
      }
    });
  }

  return { afficher, force: valeur => REGLES_PIN.filter(([, , test]) => test(valeur)).length, REGLES: REGLES_PIN };
})();
