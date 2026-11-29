/* Demande de réinitialisation : le message renvoyé est volontairement identique
   que le compte existe ou non. */

(() => {
  const formulaire = document.getElementById('formulaire-demande');
  const message = document.getElementById('message');
  const bouton = document.getElementById('envoyer');
  const afficher = (texte, type) => { message.textContent = texte; message.className = `message visible ${type}`; };

  formulaire.addEventListener('submit', async (evenement) => {
    evenement.preventDefault();
    const identifiant = document.getElementById('identifiant').value.trim();
    if (!identifiant) { afficher('Indiquez votre identifiant ou votre e-mail.', 'erreur'); return; }
    bouton.disabled = true; bouton.textContent = 'Envoi…';
    try {
      const reponse = await fetch('/api/auth/password-reset/request', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: identifiant }),
      });
      const donnees = await reponse.json().catch(() => ({}));
      // Le message est identique que le compte existe ou non : aucune énumération possible.
      afficher(donnees.data?.message || donnees.error || 'Demande envoyée.', reponse.ok ? 'succes' : 'erreur');
    } catch (_) {
      afficher('Le serveur n’a pas répondu. Rien n’a été enregistré.', 'erreur');
    } finally { bouton.disabled = false; bouton.textContent = 'Recevoir le lien'; }
  });
})();
