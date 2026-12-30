/* Menu public : le client scanne le QR de sa table, commande sans créer de compte.
   - la table est imposée par le QR : aucun sélecteur de table dans l'interface ;
   - une clé d'idempotence est générée une fois par panier : un double appui n'envoie pas deux fois ;
   - le total affiché est recalculé à partir de ce que le serveur renvoie, pas de nos hypothèses. */

(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const code = decodeURIComponent(window.location.pathname.split('/').filter(Boolean).pop() || '');
  const panier = new Map(); // productId -> quantité
  let menu = [];
  let cleIdempotence = null;

  const euros = (montant) => `${Number(montant).toLocaleString('fr-FR')} F CFA`;
  const message = (texte, type = 'erreur') => {
    const zone = $('#message');
    zone.textContent = texte;
    zone.className = `message visible ${type}`;
  };

  function nouvelleCle() {
    // Identifiant unique par panier : le serveur ignore les renvois portant la même clé.
    cleIdempotence = (crypto.randomUUID && crypto.randomUUID()) || `panier-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  function total() {
    return [...panier.entries()].reduce((somme, [id, quantite]) => {
      const article = menu.find((item) => item.id === id);
      return somme + (article ? article.price_xof * quantite : 0);
    }, 0);
  }

  function rafraichirPanier() {
    const nombre = [...panier.values()].reduce((a, b) => a + b, 0);
    $('#panier').hidden = nombre === 0;
    $('#resume-panier').textContent = nombre === 1 ? '1 article' : `${nombre} articles`;
    $('#total-panier').textContent = euros(total());
    document.querySelectorAll('.compteur').forEach((bloc) => {
      const quantite = panier.get(bloc.dataset.produit) || 0;
      bloc.querySelector('.nombre').textContent = quantite;
      bloc.querySelector('.moins').disabled = quantite === 0;
    });
  }

  function changerQuantite(id, delta) {
    const quantite = Math.max(0, Math.min(50, (panier.get(id) || 0) + delta));
    if (quantite === 0) panier.delete(id); else panier.set(id, quantite);
    rafraichirPanier();
  }

  function afficherMenu(donnees) {
    $('#lieu').textContent = donnees.venue.name;
    $('#statut').textContent = donnees.venue.orderingEnabled
      ? 'Composez votre commande, elle part directement en cuisine.'
      : 'Le service des commandes est momentanément fermé.';
    if (donnees.table) {
      $('#table').hidden = false;
      $('#table').textContent = `Vous êtes à : ${donnees.table.label}`;
    }
    menu = donnees.menu;
    const conteneur = $('#menu');
    let categorieCourante = null;
    for (const article of menu) {
      if (article.category !== categorieCourante) {
        categorieCourante = article.category;
        const titre = document.createElement('h2');
        titre.className = 'categorie';
        titre.textContent = categorieCourante || 'Autres';
        conteneur.append(titre);
      }
      const bloc = document.createElement('article');
      bloc.className = 'article';
      bloc.innerHTML = `
        <div class="infos">
          <div class="nom"></div>
          <div class="desc"></div>
          <div class="prix"></div>
        </div>
        <div class="compteur" data-produit="${article.id}">
          <button type="button" class="moins" aria-label="Retirer un ${''}">−</button>
          <span class="nombre" aria-live="polite">0</span>
          <button type="button" class="plus" aria-label="Ajouter un">+</button>
        </div>`;
      bloc.querySelector('.nom').textContent = article.name;
      bloc.querySelector('.desc').textContent = article.description || '';
      bloc.querySelector('.prix').textContent = article.price_xof == null ? 'Prix non renseigné' : euros(article.price_xof);
      if (article.price_xof == null) { bloc.querySelector('.compteur').remove(); conteneur.append(bloc); continue; }
      bloc.querySelector('.moins').addEventListener('click', () => changerQuantite(article.id, -1));
      bloc.querySelector('.plus').addEventListener('click', () => changerQuantite(article.id, 1));
      conteneur.append(bloc);
    }
    rafraichirPanier();
  }

  async function charger() {
    try {
      const reponse = await fetch(`/api/public/qr/${encodeURIComponent(code)}`);
      const donnees = await reponse.json();
      if (!reponse.ok) { message(donnees.error || 'Ce QR code n’est pas valide.'); $('#lieu').textContent = 'Menu indisponible'; return; }
      afficherMenu(donnees.data);
    } catch (_) {
      message('Connexion impossible. Vérifiez votre réseau puis rechargez la page.', 'info');
    }
  }

  $('#envoyer').addEventListener('click', async () => {
    if (!panier.size) return;
    if (!navigator.onLine) { message('Vous êtes hors ligne : la commande n’a pas été envoyée.', 'erreur'); return; }
    if (!cleIdempotence) nouvelleCle();
    const bouton = $('#envoyer');
    bouton.disabled = true; bouton.textContent = 'Envoi…';
    try {
      const reponse = await fetch(`/api/public/qr/${encodeURIComponent(code)}/orders`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idempotencyKey: cleIdempotence,
          items: [...panier.entries()].map(([productId, quantity]) => ({ productId, quantity })),
        }),
      });
      const donnees = await reponse.json().catch(() => ({}));
      if (!reponse.ok) { message(donnees.error || 'Commande refusée. Rien n’a été enregistré.'); bouton.disabled = false; bouton.textContent = 'Envoyer la commande'; return; }
      // Succès confirmé par le serveur : on affiche le numéro de commande renvoyé.
      panier.clear();
      cleIdempotence = null;
      rafraichirPanier();
      bouton.hidden = true;
      $('#panier').hidden = false;
      $('#resume-panier').textContent = `Commande ${donnees.data.reference} transmise`;
      $('#total-panier').textContent = euros(donnees.data.total);
      message('Commande envoyée. Elle est transmise à l’établissement.', 'succes');
      bouton.disabled = false; bouton.textContent = 'Envoyer la commande';
    } catch (_) {
      message('Le serveur n’a pas répondu : la commande n’a pas été enregistrée. Vous pouvez réessayer.', 'erreur');
      bouton.disabled = false; bouton.textContent = 'Envoyer la commande';
    }
  });

  const reseau = () => $('#hors-ligne').classList.toggle('visible', !navigator.onLine);
  window.addEventListener('online', reseau); window.addEventListener('offline', reseau); reseau();

  charger();
})();
