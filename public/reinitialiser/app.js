(() => {
      'use strict';
      const $ = (id) => document.getElementById(id);
      if(new URLSearchParams(location.search).get('gestionnaire')==='1'){location.replace('/');return;}
      const jeton = new URLSearchParams(window.location.search).get('token') || '';
      const formulaire = $('form-reinitialisation');

      document.querySelectorAll('[data-voir]').forEach((bouton) => bouton.addEventListener('click', () => {
        const entree = $(bouton.dataset.voir);
        const visible = entree.type === 'text';
        entree.type = visible ? 'password' : 'text';
        bouton.textContent = visible ? 'Afficher' : 'Masquer';
      }));

      $('mdp').addEventListener('input', (evenement) => {
        const valeur = evenement.target.value;
        $('force-mdp').textContent=!valeur?'':/^[0-9]{6}$/.test(valeur)?'Mot de passe conforme.':'Saisissez exactement 6 chiffres.';
      });

      $('code-acces').value = jeton;
      if (jeton) history.replaceState(null, '', location.pathname);

      formulaire.addEventListener('submit', async (evenement) => {
        evenement.preventDefault();
        const erreur = $('erreur');
        erreur.hidden = true;
        if ($('mdp').value !== $('mdp2').value) {
          erreur.textContent = 'Les deux mots de passe ne correspondent pas.'; erreur.hidden = false; return;
        }
        const bouton = $('valider');
        bouton.disabled = true; bouton.textContent = 'Enregistrement…';
        try {
          const code=$('code-acces').value.trim(), password=$('mdp').value;
          await API.post('/api/auth/password-reset/confirm',{token:code,password});
          formulaire.hidden = true;
          $('bloc-reussi').hidden = false;
        } catch (e) {
          erreur.textContent = e.message || 'Réinitialisation impossible. Le lien a peut-être expiré.';
          erreur.hidden = false;
        } finally { bouton.disabled = false; bouton.textContent = 'Enregistrer le nouveau mot de passe'; }
      });
    })();
