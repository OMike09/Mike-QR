(() => {
      'use strict';
      const $ = (id) => document.getElementById(id);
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

      const gestionnaire = new URLSearchParams(location.search).get('gestionnaire') === '1';
      if(gestionnaire){
        $('identifiant-gestionnaire').hidden=false;$('identifiant-reset').required=true;
        const code=$('code-acces');code.maxLength=6;code.inputMode='numeric';code.pattern='[0-9]{6}';
      }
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
          if(gestionnaire) await API.post('/api/auth/manager-reset/confirm',{identifier:$('identifiant-reset').value,code,password});
          else await API.post('/api/auth/password-reset/confirm',{token:code,password});
          formulaire.hidden = true;
          $('bloc-reussi').hidden = false;
        } catch (e) {
          erreur.textContent = e.message || 'Réinitialisation impossible. Le lien a peut-être expiré.';
          erreur.hidden = false;
        } finally { bouton.disabled = false; bouton.textContent = 'Enregistrer le nouveau mot de passe'; }
      });
    })();
