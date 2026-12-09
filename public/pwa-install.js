/* Installation PWA progressive: invite Chromium, instructions iOS, et aucun bouton dans l'app installée. */
(() => {
  'use strict';
  let invite = null;
  let bouton = null;
  let aide = null;
  let ios = false;

  const estInstallee = () => Boolean(navigator.standalone)
    || Boolean(window.matchMedia?.('(display-mode: standalone)').matches)
    || Boolean(window.matchMedia?.('(display-mode: window-controls-overlay)').matches);
  const estIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  function preparer() {
    bouton = document.getElementById('installer');
    if (!bouton) {
      const zone = document.getElementById('pwa-tools');
      if (!zone) return;
      bouton = document.createElement('button');
      bouton.id = 'installer';
      bouton.type = 'button';
      bouton.className = 'bouton secondaire';
      bouton.textContent = 'Installer l’application';
      bouton.hidden = true;
      zone.appendChild(bouton);
    }
    aide = document.getElementById('installer-aide');
    if (!aide) {
      aide = document.createElement('p');
      aide.id = 'installer-aide';
      aide.className = 'petit-texte';
      aide.hidden = true;
      bouton.insertAdjacentElement('afterend', aide);
    }
    if (estInstallee()) {
      bouton.hidden = true;
      aide.hidden = true;
      return;
    }
    ios = estIOS();
    if (ios) {
      bouton.hidden = false;
      bouton.textContent = 'Comment installer l’application';
      aide.textContent = 'Dans Safari, touchez Partager, puis « Sur l’écran d’accueil ». Confirmez avec « Ajouter ». L’installation n’est pas déclenchée automatiquement par le site.';
      aide.hidden = true;
    } else if (!invite) {
      bouton.hidden = true;
      aide.textContent = 'Si l’installation directe n’est pas proposée, ouvrez le menu du navigateur et choisissez « Installer l’application » ou « Ajouter à l’écran d’accueil ».';
      aide.hidden = false;
    }
  }

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    invite = event;
    preparer();
    if (bouton && !estInstallee()) {
      bouton.textContent = 'Installer l’application';
      bouton.hidden = false;
      if (aide) aide.hidden = true;
    }
  });

  window.addEventListener('appinstalled', () => {
    invite = null;
    preparer();
  });

  document.addEventListener('DOMContentLoaded', () => {
    preparer();
    bouton?.addEventListener('click', async () => {
      if (ios) {
        aide.hidden = !aide.hidden;
        return;
      }
      if (!invite) {
        if (aide) aide.hidden = !aide.hidden;
        return;
      }
      const action = invite;
      invite = null;
      try {
        await action.prompt();
        const choix = await action.userChoice;
        if (aide) {
          aide.textContent = choix?.outcome === 'accepted'
            ? 'Klean Services a été ajouté à vos applications.'
            : 'Installation annulée. Vous pourrez réessayer depuis ce bouton ou le menu du navigateur.';
          aide.hidden = false;
        }
      } catch (_) {
        if (aide) {
          aide.textContent = 'Le navigateur n’a pas pu ouvrir l’installation. Utilisez son menu « Installer l’application ».';
          aide.hidden = false;
        }
      } finally { preparer(); }
    });
  });
})();
