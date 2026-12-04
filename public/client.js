/* Espace client (phase 6) — page menu d'un QR de table.
 *
 * Ce que ce fichier NE fait pas, volontairement :
 *   • il n'envoie jamais de prix : le serveur relit les prix en base (règle de la phase 4) ;
 *   • il ne propose jamais de choisir une table : elle vient du QR, un seul endroit la connaît ;
 *   • il n'affiche jamais « commande envoyée » avant la réponse du serveur.
 *
 * Ce qu'il fait :
 *   • catégories, recherche, photos, disponibilité ;
 *   • panier (tiroir) avec quantités, sous-total, total ;
 *   • récapitulatif complet + formulaire court + paiement prévu ;
 *   • envoi idempotent : la même clé est réutilisée tant que le serveur n'a pas répondu,
 *     donc une coupure réseau ne peut pas créer de doublon ;
 *   • conservation locale du jeton de suivi (localStorage) pour retrouver la commande. */

(() => {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const code = decodeURIComponent(window.location.pathname.split('/').filter(Boolean).pop() || '');
  const CLE_SUIVI = 'md_suivi_commandes';
  const CLE_PANIER = `md_panier_${code}`;

  const etat = {
    donnees: null,
    theme: 'vert_blanc',
    panier: new Map(),      // productId -> quantité
    produits: new Map(),    // productId -> produit (référentiel courant)
    categorie: null,
    recherche: '',
    cleEnvoi: null,         // clé d'idempotence du panier en cours
    envoiEnCours: false,
    annoncesLues: new Set(),
    fluxAnnonces: null,
  };

  const fcfa = (montant) => `${Number(montant).toLocaleString('fr-FR')} FCFA`;
  const nombre = (valeur) => (valeur === 1 ? '1 article' : `${valeur} articles`);

  const definirTexte = (sel, texte) => { const zone = $(sel); if (zone) zone.textContent = texte; };
  const definirMasque = (sel, masque) => { const zone = $(sel); if (zone) zone.hidden = masque; };

  function message(texte, type = 'erreur') {
    const zone = $('#message');
    if (!zone) return;            // un affichage manquant ne doit JAMAIS interrompre un envoi
    zone.textContent = texte || '';
    zone.className = `message ${texte ? 'visible ' : ''}${type}`;
  }

  // ------------------------------------------------------------------ réseau
  async function api(chemin, options = {}) {
    const reponse = await fetch(chemin, {
      method: options.method || 'GET',
      headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
      body: options.body ? JSON.stringify(options.body) : undefined,
      credentials: 'same-origin',
      cache: 'no-store',
    });
    let charge = null;
    try { charge = await reponse.json(); } catch (_) { charge = null; }
    if (!reponse.ok) {
      const erreur = new Error((charge && charge.error) || `Erreur ${reponse.status}`);
      erreur.code = (charge && charge.code) || `HTTP_${reponse.status}`;
      erreur.status = reponse.status;
      throw erreur;
    }
    return charge ? charge.data : null;
  }

  function surveillerReseau() {
    const bandeau = $('#bandeau-reseau');
    const maj = () => { if (bandeau) bandeau.hidden = navigator.onLine !== false; };
    window.addEventListener('online', maj);
    window.addEventListener('offline', maj);
    maj();
  }

  // ------------------------------------------------------------------ écrans
  function afficher(id) {
    document.querySelectorAll('.ecran').forEach((bloc) => bloc.classList.toggle('actif', bloc.id === id));
    // La barre de panier ne vit que sur l'écran menu : ailleurs elle masquerait les boutons.
    const barre = $('#barre-panier');
    if (id !== 'ecran-menu' && barre) barre.remove();
    if (id === 'ecran-menu') afficherBarrePanier();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  // ------------------------------------------------------------------ couleurs
  /* Le menu public prend les couleurs de la CHARTE DU PDG, pas celles d'un établissement :
     un client qui passe d'un maquis à un restaurant ne doit pas voir changer la charte.
     `donnees.venue.charte` est calculée par le serveur à chaque appel. */
  function appliquerTheme(donnees) {
    const charte = (donnees && donnees.venue && donnees.venue.charte) || null;
    etat.theme = (donnees && donnees.venue && donnees.venue.theme) || 'vert_blanc';
    // La classe historique reste posée (compatibilité), mais les variables CSS viennent d'ici.
    document.body.className = 'page-client';
    document.body.dataset.charteForcee = 'oui';
    if (!charte) return;
    const racine = document.documentElement;
    const tailleClientPx = Math.max(16, Math.min(28, Number(charte.fontSizePx) || 20));
    racine.style.setProperty('--taille-interface-client', `${tailleClientPx}px`);
    racine.style.setProperty('--accent', charte.accentColor);
    racine.style.setProperty('--accent-texte', charte.texteSur || '#111827');
    racine.style.setProperty('--fond', charte.backgroundColor);
    racine.style.setProperty('--prix', charte.priceColor);
    if (/^#[0-9a-f]{6}$/i.test(charte.quantityColor || '')) {
      racine.style.setProperty('--stock-quantity', charte.quantityColor);
    } else {
      racine.style.setProperty('--stock-quantity', '#DC2626');
    }
    const tailles = { small: '0.72rem', medium: '0.82rem', large: '0.98rem' };
    const styles = { normal: ['400', 'normal'], bold: ['700', 'normal'], italic: ['400', 'italic'] };
    const [poids, style] = styles[charte.quantityStyle] || styles.bold;
    racine.style.setProperty('--stock-quantity-size', tailles[charte.quantitySize] || tailles.medium);
    racine.style.setProperty('--stock-quantity-weight', poids);
    racine.style.setProperty('--stock-quantity-style', style);
    const sombre = (() => {
      const c = (v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
      const hex = charte.backgroundColor;
      return 0.2126 * c(parseInt(hex.slice(1, 3), 16)) + 0.7152 * c(parseInt(hex.slice(3, 5), 16))
        + 0.0722 * c(parseInt(hex.slice(5, 7), 16)) < 0.35;
    })();
    racine.style.setProperty('--carte', sombre ? '#1b1b1f' : '#ffffff');
    racine.style.setProperty('--carte-2', sombre ? '#242428' : '#f2f6f9');
    racine.style.setProperty('--texte', sombre ? '#f8fafc' : '#0f172a');
    racine.style.setProperty('--discret', sombre ? '#b6bfcc' : '#5b6b7c');
    racine.style.setProperty('--bord', sombre ? '#3a3a42' : '#d8e2ea');
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', charte.backgroundColor);
  }

  // ------------------------------------------------------------------ menu
  function produitsAffiches() {
    if (!etat.donnees) return [];
    const tous = etat.donnees.categories.flatMap((categorie) => categorie.products);
    const filtre = etat.recherche.trim().toLowerCase();
    return tous.filter((produit) => {
      const dansCategorie = !etat.categorie || produit.categorieId === etat.categorie;
      if (!filtre) return dansCategorie;
      const texte = `${produit.name} ${produit.description || ''}`.toLowerCase();
      return texte.includes(filtre) && (dansCategorie || !etat.categorie);
    });
  }

  function afficherCategories() {
    const nav = $('#categories');
    nav.innerHTML = '';
    if (!etat.donnees) return;
    const toutes = document.createElement('button');
    toutes.type = 'button';
    toutes.textContent = 'Tout';
    toutes.setAttribute('aria-pressed', String(!etat.categorie));
    toutes.addEventListener('click', () => { etat.categorie = null; afficherCategories(); afficherMenu(); });
    nav.appendChild(toutes);
    etat.donnees.categories.forEach((categorie) => {
      const bouton = document.createElement('button');
      bouton.type = 'button';
      bouton.textContent = categorie.name;
      bouton.dataset.categorie = categorie.id || 'sans';
      bouton.setAttribute('aria-pressed', String(etat.categorie === (categorie.id || 'sans')));
      bouton.addEventListener('click', () => {
        etat.categorie = categorie.id || 'sans';
        etat.recherche = '';
        $('#recherche').value = '';
        definirMasque('#effacer-recherche', true);
        afficherCategories();
        afficherMenu();
      });
      nav.appendChild(bouton);
    });
  }

  function blocProduit(produit) {
    const article = document.createElement('article');
    article.className = `produit${produit.available ? '' : ' indisponible'}`;
    article.dataset.produit = produit.id;

    const photo = document.createElement('div');
    photo.className = 'photo';
    if (produit.imageUrl) {
      const img = document.createElement('img');
      img.src = produit.imageUrl;
      img.alt = produit.name;
      img.loading = 'lazy';
      img.decoding = 'async';
      photo.appendChild(img);
    } else {
      const vide = document.createElement('div');
      vide.className = 'sans-photo';
      // SVG en ligne plutôt qu'un emoji : un emoji s'affiche comme une case vide sur certains
      // téléphones Android anciens, ce qui ressemblait à une image cassée chez un nouveau marchand.
      vide.innerHTML = '<svg viewBox="0 0 24 24" width="34" height="34" aria-hidden="true" '
        + 'fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">'
        + '<path d="M4 18h16"/><path d="M6 18a6 6 0 0 1 12 0"/>'
        + '<path d="M12 5v3"/><path d="M9 6.5c0-1.4 1.3-2.5 3-2.5s3 1.1 3 2.5"/></svg>';
      photo.appendChild(vide);
    }

    const infos = document.createElement('div');
    const nom = document.createElement('div');
    nom.className = 'nom';
    nom.textContent = produit.name;
    infos.appendChild(nom);
    if (produit.description) {
      const desc = document.createElement('p');
      desc.className = 'desc';
      desc.textContent = produit.description;
      infos.appendChild(desc);
    }
    if (!produit.available) {
      const etiquette = document.createElement('span');
      etiquette.className = 'etiquette';
      etiquette.textContent = produit.soldOut ? 'Épuisé' : 'Indisponible';
      infos.appendChild(etiquette);
    }

    // QUANTITÉ RESTANTE, près du prix (demande du 1er décembre, point 3).
    // Le serveur ne transmet `restant` que si le marchand ET l'établissement acceptent d'afficher
    // le chiffre : on ne devine rien, on ne montre jamais un stock masqué.
    const restant = Number.isFinite(Number(produit.restant)) && produit.restant !== null
      ? Number(produit.restant) : null;
    // Le SERVEUR décide du niveau et du texte (normal / faible / critique / épuisé) : le navigateur
    // ne recompose aucun message, sinon le même stock s'afficherait différemment selon l'appareil.
    if (produit.stock && produit.stock.mode === 'exact') {
      const stock = document.createElement('div');
      const niveau = produit.stock.niveau || 'normal';
      stock.className = `stock-restant${niveau === 'normal' ? '' : ` ${niveau}`}`;
      stock.textContent = produit.stock.message
        || (restant !== null && restant > 0 ? `Il en reste ${restant}` : 'Épuisé');
      // L'attribut permet aux contrôles (et aux lecteurs d'écran) de savoir de quel niveau il s'agit.
      stock.dataset.niveau = niveau;
      infos.appendChild(stock);
    }

    const pied = document.createElement('div');
    pied.className = 'pied';
    const prix = document.createElement('span');
    prix.className = 'prix';
    prix.textContent = fcfa(produit.price);
    pied.appendChild(prix);

    if (produit.available) {
      pied.appendChild(construireCompteur(produit.id));
    }
    infos.appendChild(pied);
    article.append(photo, infos);
    return article;
  }

  function construireCompteur(produitId) {
    const bloc = document.createElement('div');
    bloc.className = 'compteur';
    bloc.dataset.produit = produitId;
    const moins = document.createElement('button');
    moins.type = 'button';
    moins.textContent = '−';
    moins.setAttribute('aria-label', 'Retirer un exemplaire');
    const valeur = document.createElement('span');
    valeur.className = 'nombre';
    valeur.textContent = String(etat.panier.get(produitId) || 0);
    const plus = document.createElement('button');
    plus.type = 'button';
    plus.className = 'plus';
    plus.textContent = '+';
    plus.setAttribute('aria-label', 'Ajouter un exemplaire');
    moins.disabled = (etat.panier.get(produitId) || 0) <= 0;
    plus.addEventListener('click', () => changerQuantite(produitId, +1));
    moins.addEventListener('click', () => changerQuantite(produitId, -1));
    bloc.append(moins, valeur, plus);
    return bloc;
  }

  function signalerMenuVide() {
    // Cas réel : plus aucun produit visible (tous masqués, ou toutes les catégories désactivées).
    // Sans ce message, la page reste sur « Chargement… » et le client conclut que « ça ne passe pas ».
    const vide = $('#aucun-produit');
    if (vide) { vide.hidden = false; return; }
    const zone = document.querySelector('main') || document.body;
    const bloc = document.createElement('p');
    bloc.id = 'aucun-produit';
    bloc.className = 'message info visible';
    bloc.textContent = 'La carte est momentanément vide. Demandez le menu au personnel.';
    zone.prepend(bloc);
  }

  function afficherMenu() {
    const zone = $('#menu');
    zone.innerHTML = '';
    const liste = produitsAffiches();
    const aucun = $('#aucun-resultat');
    if (!liste.length) {
      aucun.hidden = false;
      aucun.textContent = etat.recherche
        ? `Aucun produit ne correspond à « ${etat.recherche} ».`
        : 'Aucun produit disponible pour le moment.';
      return;
    }
    aucun.hidden = true;
    // Groupes lisibles : catégorie en titre quand on affiche « Tout » sans recherche.
    let derniereCategorie = null;
    liste.forEach((produit) => {
      if (!etat.categorie && !etat.recherche && produit.categorieNom !== derniereCategorie) {
        derniereCategorie = produit.categorieNom;
        const titre = document.createElement('h2');
        titre.className = 'groupe-categorie';
        titre.textContent = derniereCategorie;
        zone.appendChild(titre);
      }
      zone.appendChild(blocProduit(produit));
    });
  }

  // ------------------------------------------------------------------ annonces publiques
  function afficherAnnonces(annonces = []) {
    const zone = $('#annonces');
    if (!zone) return;
    zone.replaceChildren();
    for (const annonce of annonces) {
      const article = document.createElement('article');
      article.className = 'annonce-client';
      const titre = document.createElement('h2');
      titre.textContent = annonce.title || 'Information';
      article.appendChild(titre);
      if (annonce.body) {
        const texte = document.createElement('p');
        texte.textContent = annonce.body;
        article.appendChild(texte);
      }
      if (annonce.imageUrl) {
        const image = document.createElement('img');
        image.src = annonce.imageUrl;
        image.alt = '';
        image.loading = 'lazy';
        article.appendChild(image);
      }
      if (annonce.contentFormat === 'video' && annonce.videoUrl) {
        const video = document.createElement('video');
        video.src = annonce.videoUrl;
        video.controls = true;
        video.playsInline = true;
        video.preload = 'none';
        article.appendChild(video);
      }
      if (annonce.contentFormat === 'link' && annonce.linkUrl) {
        const lien = document.createElement('a');
        lien.href = annonce.linkUrl;
        lien.textContent = annonce.ctaLabel || 'En savoir plus';
        lien.className = 'annonce-lien';
        lien.rel = 'noopener noreferrer';
        if (/^https:\/\//i.test(annonce.linkUrl)) lien.target = '_blank';
        article.appendChild(lien);
      }
      zone.appendChild(article);
      if (annonce.id && !etat.annoncesLues.has(annonce.id)) {
        etat.annoncesLues.add(annonce.id);
        api(`/api/public/qr/${encodeURIComponent(code)}/announcements/${encodeURIComponent(annonce.id)}/read`,
          { method: 'POST', body: {} }).catch(() => {});
      }
    }
  }

  function connecterFluxAnnonces() {
    if (etat.fluxAnnonces || typeof window.EventSource !== 'function') return;
    const flux = new EventSource(`/api/public/qr/${encodeURIComponent(code)}/announcements/events`);
    flux.addEventListener('annonces', (evenement) => {
      try {
        const liste = JSON.parse(evenement.data);
        if (Array.isArray(liste)) {
          if (etat.donnees) etat.donnees.announcements = liste;
          afficherAnnonces(liste);
        }
      } catch (_) { /* un événement invalide n'empêche pas la reconnexion automatique */ }
    });
    // EventSource réessaie automatiquement après une coupure. Le serveur renvoie un instantané
    // complet sur chaque connexion, donc les annonces publiées hors ligne sont récupérées.
    etat.fluxAnnonces = flux;
  }

  // ------------------------------------------------------------------ panier
  /** Plafond réel d'un produit : son stock s'il est suivi, sinon 99 (limite du panier). */
  function plafond(produit) {
    if (!produit) return 99;
    const suivi = produit.stockSuivi || (produit.stock && produit.stock.mode);
    if (!suivi) return 99;
    const restant = produit.restant !== null && produit.restant !== undefined
      ? Number(produit.restant) : Number(produit.stock && produit.stock.restant);
    if (!Number.isFinite(restant)) return 99;
    return Math.max(0, Math.min(99, restant));
  }

  function changerQuantite(produitId, delta) {
    const produit = etat.produits.get(produitId);
    if (!produit || !produit.available) return;
    const actuelle = etat.panier.get(produitId) || 0;
    // On bloque AVANT l'envoi, pas après : le client voit tout de suite qu'il ne peut pas en
    // prendre davantage. Le serveur reste le juge final (stock réservé en transaction).
    const limite = plafond(produit);
    const nouvelle = Math.max(0, Math.min(limite, actuelle + delta));
    if (delta > 0 && nouvelle === actuelle && limite > 0) {
      message(`Il ne reste que ${limite} × ${produit.name} : quantité maximale atteinte.`, 'info');
      return;
    }
    if (limite === 0) {
      message(`${produit.name} vient d’être épuisé.`, 'erreur');
      return;
    }
    if (nouvelle === 0) etat.panier.delete(produitId);
    else etat.panier.set(produitId, nouvelle);
    // Toute modification du panier invalide la clé d'envoi : le prochain envoi est un NOUVEAU panier.
    etat.cleEnvoi = null;
    sauverPanier();
    rafraichirCompteurs();
    afficherBarrePanier();
    const tiroir = $('#tiroir');
    if (tiroir && !tiroir.hidden) afficherTiroir();   // le tiroir n'existe pas tant qu'il n'est pas ouvert
  }

  function totalPanier() {
    let total = 0;
    for (const [id, quantite] of etat.panier) {
      const produit = etat.produits.get(id);
      if (produit) total += Number(produit.price) * quantite;
    }
    return total;
  }

  function nombreArticles() {
    let total = 0;
    for (const quantite of etat.panier.values()) total += quantite;
    return total;
  }

  function rafraichirCompteurs() {
    document.querySelectorAll('.compteur').forEach((bloc) => {
      const quantite = etat.panier.get(bloc.dataset.produit) || 0;
      bloc.querySelector('.nombre').textContent = String(quantite);
      const moins = bloc.querySelector('button');
      if (moins) moins.disabled = quantite <= 0;
      const plus = bloc.querySelector('button.plus');
      const produit = etat.produits.get(bloc.dataset.produit);
      // Le bouton « + » s'arrête au stock réel : plus de commande refusée après coup.
      if (plus && produit) plus.disabled = quantite >= plafond(produit);
    });
  }

  /** Après un rechargement du menu, on recale le panier sur les stocks réels (jamais au-delà). */
  function recalerPanierSurStock() {
    let retire = 0;
    for (const [id, quantite] of [...etat.panier.entries()]) {
      const produit = etat.produits.get(id);
      if (!produit) { etat.panier.delete(id); continue; }
      const limite = plafond(produit);
      if (limite === 0) { etat.panier.delete(id); retire += 1; continue; }
      if (quantite > limite) { etat.panier.set(id, limite); retire += 1; }
    }
    if (retire) {
      etat.cleEnvoi = null;
      sauverPanier();
      message('Le stock a changé : votre panier a été ajusté aux quantités réellement disponibles.', 'info');
    }
  }

  function sauverPanier() {
    try {
      const contenu = [...etat.panier.entries()];
      if (!contenu.length) localStorage.removeItem(CLE_PANIER);
      else localStorage.setItem(CLE_PANIER, JSON.stringify(contenu));
    } catch (_) { /* navigation privée : le panier reste en mémoire */ }
  }

  function restaurerPanier() {
    try {
      const brut = localStorage.getItem(CLE_PANIER);
      if (!brut) return;
      const contenu = JSON.parse(brut);
      if (!Array.isArray(contenu)) return;
      contenu.forEach(([id, quantite]) => {
        const produit = etat.produits.get(id);
        if (produit && produit.available && Number(quantite) > 0) {
          etat.panier.set(id, Math.min(plafond(produit), Number(quantite)));
        }
      });
    } catch (_) { /* contenu illisible : on repart d'un panier vide */ }
  }

  function afficherBarrePanier() {
    let barre = $('#barre-panier');
    const compte = nombreArticles();
    if (!compte) { if (barre) barre.remove(); return; }
    if (!barre) {
      barre = document.createElement('div');
      barre.id = 'barre-panier';
      barre.className = 'barre-panier';
      barre.innerHTML = '<button type="button" class="bouton-panier">'
        + '<span class="bulle"></span><span class="libelle">Voir mon panier</span></button>';
      barre.querySelector('button').addEventListener('click', ouvrirTiroir);
      document.body.appendChild(barre);
    }
    barre.querySelector('.bulle').textContent = String(compte);
    barre.querySelector('.libelle').textContent = `${nombre(compte)} · ${fcfa(totalPanier())}`;
  }

  function ouvrirTiroir() {
    let voile = $('#voile');
    let tiroir = $('#tiroir');
    if (!voile) {
      voile = document.createElement('div');
      voile.id = 'voile';
      voile.className = 'voile';
      voile.addEventListener('click', fermerTiroir);
      document.body.appendChild(voile);
    }
    if (!tiroir) {
      tiroir = document.createElement('div');
      tiroir.id = 'tiroir';
      tiroir.className = 'tiroir';
      tiroir.setAttribute('role', 'dialog');
      tiroir.setAttribute('aria-label', 'Mon panier');
      document.body.appendChild(tiroir);
    }
    voile.hidden = false;
    tiroir.hidden = false;
    afficherTiroir();
  }

  function fermerTiroir() {
    const voile = $('#voile');
    const tiroir = $('#tiroir');
    if (voile) voile.hidden = true;
    if (tiroir) tiroir.hidden = true;
  }

  function afficherTiroir() {
    const tiroir = $('#tiroir');
    if (!tiroir) return;
    tiroir.innerHTML = '';
    const entete = document.createElement('header');
    const titre = document.createElement('h2');
    titre.textContent = 'Mon panier';
    const fermer = document.createElement('button');
    fermer.type = 'button';
    fermer.textContent = '✕';
    fermer.setAttribute('aria-label', 'Fermer le panier');
    fermer.addEventListener('click', fermerTiroir);
    entete.append(titre, fermer);
    tiroir.appendChild(entete);

    if (!etat.panier.size) {
      const vide = document.createElement('p');
      vide.className = 'vide';
      vide.textContent = 'Votre panier est vide.';
      tiroir.appendChild(vide);
      return;
    }

    for (const [id, quantite] of etat.panier) {
      const produit = etat.produits.get(id);
      if (!produit) continue;
      const ligne = document.createElement('div');
      ligne.className = 'ligne-panier';
      const gauche = document.createElement('div');
      const nom = document.createElement('div');
      nom.className = 'nom';
      nom.textContent = produit.name;
      const prixLigne = document.createElement('div');
      prixLigne.className = 'prix-ligne';
      prixLigne.textContent = `${fcfa(produit.price)} × ${quantite} = ${fcfa(Number(produit.price) * quantite)}`;
      gauche.append(nom, prixLigne);

      const actions = document.createElement('div');
      actions.className = 'actions';
      const compteur = construireCompteur(id);
      const supprimer = document.createElement('button');
      supprimer.type = 'button';
      supprimer.className = 'supprimer';
      supprimer.textContent = 'Supprimer';
      supprimer.addEventListener('click', () => { etat.panier.delete(id); etat.cleEnvoi = null; sauverPanier(); rafraichirCompteurs(); afficherBarrePanier(); afficherTiroir(); });
      actions.append(compteur, supprimer);
      ligne.append(gauche, actions);
      tiroir.appendChild(ligne);
    }

    const totaux = document.createElement('div');
    totaux.className = 'totaux';
    totaux.innerHTML = `<div class="ligne-total fort"><span>Total</span><span>${fcfa(totalPanier())}</span></div>
      <p class="discret">Le total définitif est recalculé par le serveur avec les prix en base.</p>`;
    tiroir.appendChild(totaux);

    const continuer = document.createElement('button');
    continuer.type = 'button';
    continuer.className = 'bouton-principal';
    continuer.textContent = 'Continuer ma commande';
    continuer.addEventListener('click', () => { fermerTiroir(); afficherRecap(); });
    tiroir.appendChild(continuer);
  }

  // ------------------------------------------------------------------ récapitulatif
  function lignesPanier() {
    const lignes = [];
    for (const [id, quantite] of etat.panier) {
      const produit = etat.produits.get(id);
      if (produit) lignes.push({ produit, quantite, total: Number(produit.price) * quantite });
    }
    return lignes;
  }

  function afficherRecap() {
    if (!etat.panier.size) { message('Votre panier est vide.'); return; }
    message('');
    // Un bouton désactivé sans explication est une impasse : le client croit à une panne.
    const ferme = !etat.donnees.venue.orderingEnabled;
    if (ferme) message('Les commandes en ligne sont fermées pour cet établissement : adressez-vous directement au personnel.', 'info');
    fermerTiroir();
    const lignes = lignesPanier();
    definirTexte('#recap-etab', etat.donnees.venue.name);
    definirTexte('#recap-table', etat.donnees.table ? `${etat.donnees.table.label}` : 'À emporter / comptoir');
    const liste = $('#recap-articles');
    liste.innerHTML = '';
    lignes.forEach(({ produit, quantite, total }) => {
      const li = document.createElement('li');
      li.innerHTML = `<div><div>${produit.name}</div><div class="unite">${fcfa(produit.price)} × ${quantite}</div></div>
        <div class="montant">${fcfa(total)}</div>`;
      liste.appendChild(li);
    });
    definirTexte('#recap-sous-total', fcfa(totalPanier()));
    definirTexte('#recap-total', fcfa(totalPanier()));
    const envoyer = $('#envoyer');
    if (envoyer) {
      envoyer.disabled = ferme;
      envoyer.title = ferme ? 'Les commandes en ligne sont fermées pour cet établissement.' : '';
      envoyer.textContent = ferme ? 'COMMANDES FERMÉES' : 'ENVOYER MA COMMANDE';
    }
    afficher('ecran-recap');
  }

  // ------------------------------------------------------------------ envoi
  function nouvelleCle() {
    // Une clé par panier : réutilisée telle quelle en cas de nouvel essai après coupure.
    return (crypto.randomUUID && crypto.randomUUID())
      || `panier-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function memoriserSuivi(entree) {
    try {
      const brut = JSON.parse(localStorage.getItem(CLE_SUIVI) || '[]');
      const liste = Array.isArray(brut) ? brut.filter((e) => e && e.token) : [];
      liste.unshift(entree);
      localStorage.setItem(CLE_SUIVI, JSON.stringify(liste.slice(0, 12)));
    } catch (_) { /* stockage indisponible : le lien reste affiché à l'écran */ }
  }

  /** Un numéro joignable : au moins 8 chiffres, pas un chiffre répété. Même règle que le serveur. */
  function telephoneValide(valeur) {
    const chiffres = String(valeur || '').replace(/[^0-9]/g, '');
    return chiffres.length >= 8 && chiffres.length <= 15 && new Set(chiffres).size >= 3;
  }

  async function envoyerCommande() {
    if (etat.envoiEnCours) return;           // anti-double-appui
    if (!etat.panier.size) { message('Votre panier est vide.'); return; }

    // TÉLÉPHONE OBLIGATOIRE (point 4) : on le vérifie ICI, avant tout appel réseau, pour que le
    // client reçoive une consigne claire et puisse corriger sans perdre son panier.
    const champTelephone = $('#telephone');
    if (champTelephone && !telephoneValide(champTelephone.value)) {
      const texte = 'Un numéro de téléphone valide est obligatoire (au moins 8 chiffres).';
      definirTexte('#etat-envoi', texte);
      message(texte, 'erreur');
      champTelephone.setAttribute('aria-invalid', 'true');
      champTelephone.focus();
      return;
    }
    if (champTelephone) champTelephone.removeAttribute('aria-invalid');
    if (navigator.onLine === false) {
      definirTexte('#etat-envoi', 'Vous êtes hors ligne : la commande n’a pas été envoyée.');
      return;
    }
    if (!etat.cleEnvoi) etat.cleEnvoi = nouvelleCle();
    const cle = etat.cleEnvoi;
    etat.envoiEnCours = true;
    const bouton = $('#envoyer');
    bouton.disabled = true;
    bouton.textContent = 'ENVOI EN COURS…';
    definirTexte('#etat-envoi', 'Envoi sécurisé, ne fermez pas la page.');
    message('');

    const corps = {
      idempotencyKey: cle,
      items: lignesPanier().map(({ produit, quantite }) => ({ productId: produit.id, quantity: quantite })),
      customerName: ($('#nom') ? $('#nom').value : '').trim() || undefined,
      customerPhone: ($('#telephone') ? $('#telephone').value : '').trim() || undefined,
      customerNote: ($('#note') ? $('#note').value : '').trim() || undefined,
      // AUCUN mode de paiement n'est plus envoyé : le client règle auprès du personnel. Le serveur
      // accepte encore ce champ pour les écrans déjà ouverts, mais il n'est plus demandé.
    };

    try {
      const donnees = await api(`/api/public/qr/${encodeURIComponent(code)}/orders`, { method: 'POST', body: corps });
      // Succès UNIQUEMENT sur réponse du serveur. La commande EXISTE : un défaut d'affichage ne doit
      // jamais faire croire à un échec ni permettre un second envoi (la clé reste posée jusque-là).
      try {
        afficherConfirmation(donnees, corps);
      } catch (erreurAffichage) {
        console.error('[confirmation] affichage incomplet :', erreurAffichage);
        definirTexte('#etat-envoi', `Commande ${donnees.orderNumber} enregistrée. Utilisez le lien de suivi.`);
      }
      etat.panier.clear();
      sauverPanier();
      etat.cleEnvoi = null;
    } catch (erreur) {
      afficherErreurEnvoi(erreur, corps);
    } finally {
      etat.envoiEnCours = false;
      bouton.disabled = false;
      bouton.textContent = 'ENVOYER MA COMMANDE';
    }
  }

  function afficherConfirmation(donnees, corps) {
    // La section visée doit exister : sans elle, l'écran de succès resterait invisible alors que la
    // commande EST enregistrée — c'est le pire des cas. On le dit, sans jamais prétendre au succès.
    if (!$('#ecran-confirmation')) {
      definirTexte('#etat-envoi', `Commande enregistrée (${donnees.orderNumber}) : ouvrez le lien de suivi.`);
      return;
    }
    definirTexte('#confirme-numero', donnees.orderNumber);
    definirTexte('#confirme-table', donnees.table || (etat.donnees.table ? etat.donnees.table.label : '—'));
    definirTexte('#confirme-total', fcfa(donnees.total));
    definirTexte('#confirme-heure', `Envoyée à ${new Date(donnees.createdAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`);
    const lien = donnees.trackingToken ? `/suivi/${donnees.trackingToken}` : '#';
    const lienSuivi = $('#confirme-suivi');
    if (lienSuivi) {
      lienSuivi.setAttribute('href', lien);
      lienSuivi.hidden = !donnees.trackingToken;
    }
    if (donnees.trackingToken) {
      memoriserSuivi({
        token: donnees.trackingToken, numero: donnees.orderNumber, total: donnees.total,
        table: donnees.table || '', etablissement: etat.donnees.venue.name,
        date: donnees.createdAt, statut: donnees.status,
      });
    }
    afficher('ecran-confirmation');
    definirTexte('#confirme-detail', donnees.duplicated
      ? 'Cette commande avait déjà été reçue : elle n’a pas été envoyée deux fois.'
      : 'Le personnel vient de la recevoir.');
  }

  function afficherErreurEnvoi(erreur, corps) {
    const messages = {
      PRODUCT_UNAVAILABLE: 'Un produit de votre panier vient d’être retiré de la carte.',
      INSUFFICIENT_STOCK: 'La quantité demandée n’est plus disponible pour un produit.',
      TABLE_DISABLED: 'Cette table est désactivée : demandez le personnel.',
      TABLE_NOT_FOUND: 'Table inconnue pour ce QR code : scannez à nouveau le QR de votre table.',
      ORDERING_CLOSED: 'Les commandes sont momentanément fermées pour cet établissement.',
      QR_NOT_FOUND: 'Ce QR code n’est plus valable.',
      PRICE_CHANGED: 'Les prix ont changé : vérifiez votre récapitulatif avant de renvoyer.',
      IDEMPOTENCY_KEY_REQUIRED: 'Envoi refusé : rechargez la page puis recommencez.',
      PHONE_REQUIRED: 'Le téléphone est obligatoire : indiquez un numéro joignable, puis renvoyez.',
      NETWORK: 'Connexion perdue pendant l’envoi. Votre commande n’a PAS été confirmée.',
      // Refus serveur qui laissaient le client devant une erreur brute :
      VENUE_UNAVAILABLE: 'Cet établissement n’accepte pas de commandes pour le moment. Adressez-vous au personnel.',
      TABLE_INACTIVE: 'Cette table n’est plus active : demandez le personnel ou scannez le QR d’une autre table.',
      SERVICE_UNAVAILABLE: 'Le service des commandes est momentanément indisponible. Réessayez dans un instant, ou appelez le personnel.',
      DATABASE_NOT_MIGRATED: 'Le service des commandes n’est pas encore ouvert sur ce site. Votre commande n’a PAS été enregistrée : commandez directement auprès du personnel.',
    };
    // Une panne serveur (500, 503, base en retard) ne doit jamais s’afficher comme un texte
    // technique : le client lit ce qu’il peut faire, le détail reste dans la console.
    // Codes techniques (SQLSTATE, INTERNAL…) : jamais affichés au client, quel que soit le statut.
    const technique = /^[0-9]{5}$/.test(erreur.code || '') || ['INTERNAL', 'HTTP_500', 'HTTP_502', 'HTTP_503', 'HTTP_504'].includes(erreur.code);
    const panneServeur = technique || !erreur.code || erreur.statut >= 500;
    if (panneServeur) console.error('[commande] échec serveur :', erreur.statut, erreur.code, erreur.message);
    const texte = messages[erreur.code]
      || (panneServeur ? messages.SERVICE_UNAVAILABLE : erreur.message)
      || 'L’envoi a échoué.';
    const etat = $('#etat-envoi');
    if (etat) etat.textContent = texte;
    message(texte);

    if (erreur.code === 'PRODUCT_UNAVAILABLE' || erreur.code === 'INSUFFICIENT_STOCK' || erreur.code === 'PRICE_CHANGED') {
      // Le serveur fait foi : on recharge le menu puis on réaffiche le récapitulatif à confirmer.
      message(`${texte} Vérifiez le nouveau panier ci-dessous.`, 'info');
      rechargerMenu({ garderPanier: true }).then(() => afficherRecap());
    }
  }

  // ------------------------------------------------------------------ chargement
  async function rechargerMenu({ garderPanier = false } = {}) {
    const donnees = await api(`/api/public/qr/${encodeURIComponent(code)}`);
    etat.donnees = donnees;
    appliquerTheme(donnees);
    afficherAnnonces(donnees.announcements || []);
    connecterFluxAnnonces();
    $('#lieu').textContent = donnees.venue.name;
    $('#statut').textContent = donnees.venue.orderingEnabled
      ? 'Commandez directement depuis votre table.'
      : 'Les commandes sont momentanément fermées.';
    const badge = $('#table');
    if (donnees.table) {
      badge.hidden = false;
      // Le libellé arrive déjà au format demandé (« TABLE 08 »). Le filet de sécurité
      // ci-dessous évite qu'un ancien serveur renvoie un nom sans numéro.
      const numero = donnees.table.number;
      const libelle = donnees.table.label && /[0-9]/.test(donnees.table.label)
        ? donnees.table.label
        : `TABLE ${numero !== undefined && numero !== null ? String(numero).padStart(2, '0') : ''}`.trim();
      badge.textContent = libelle;
      badge.setAttribute('aria-label', `Vous commandez pour la ${libelle}`);
    } else {
      badge.hidden = true;
    }
    if (donnees.venue.logoUrl) {
      const logo = $('#logo');
      logo.src = donnees.venue.logoUrl;
      logo.hidden = false;
    }
    if (donnees.venue.coverUrl) {
      $('#couverture-img').src = donnees.venue.coverUrl;
      definirMasque('#couverture', false);
    }
    definirMasque('#zone-recherche', !donnees.categories.length);
    $('#envoyer').disabled = !donnees.venue.orderingEnabled;

    etat.produits.clear();
    etat.donnees.categories.forEach((categorie) => {
      categorie.products.forEach((produit) => {
        produit.categorieId = categorie.id || 'sans';
        produit.categorieNom = categorie.name;
        etat.produits.set(produit.id, produit);
      });
    });
    if (!garderPanier) etat.panier.clear();
    // Un produit retiré de la carte disparaît aussi du panier, sans jamais bloquer la page.
    for (const id of [...etat.panier.keys()]) {
      const produit = etat.produits.get(id);
      if (!produit || !produit.available) etat.panier.delete(id);
    }
    restaurerPanier();
    // Le stock a pu changer depuis l'ouverture de la page (ou depuis hier, panier mémorisé) :
    // on recale le panier AVANT d'afficher, jamais après le refus du serveur.
    recalerPanierSurStock();
    afficherCategories();
    afficherMenu();
    afficherBarrePanier();
    return donnees;
  }

  async function demarrer() {
    surveillerReseau();
    try {
      const donnees = await rechargerMenu();
      if (!donnees.categories.length) message('La carte de cet établissement est vide pour le moment.', 'info');
    } catch (erreur) {
      const messages = {
        NOT_FOUND: 'Ce QR code n’existe pas ou a été retiré. Demandez le QR de votre table au personnel.',
        VENUE_UNAVAILABLE: 'Cet établissement n’accepte pas de commandes pour le moment.',
        HTTP_404: 'Ce QR code n’existe pas ou a été retiré.',
      };
      $('#statut').textContent = 'Menu indisponible';
      message(messages[erreur.code] || `Impossible de charger le menu (${erreur.message}).`);
      definirMasque('#zone-recherche', true);
    }
  }

  // ------------------------------------------------------------------ événements
  document.addEventListener('DOMContentLoaded', () => {
    $('#recherche').addEventListener('input', (evenement) => {
      etat.recherche = evenement.target.value;
      definirMasque('#effacer-recherche', !etat.recherche);
      afficherMenu();
    });
    $('#effacer-recherche').addEventListener('click', () => {
      etat.recherche = '';
      $('#recherche').value = '';
      definirMasque('#effacer-recherche', true);
      afficherMenu();
    });
    $('#retour-recap').addEventListener('click', () => { afficher('ecran-menu'); afficherBarrePanier(); });
    $('#envoyer').addEventListener('click', envoyerCommande);
    $('#confirme-retour').addEventListener('click', () => {
      afficher('ecran-menu');
      rechargerMenu().catch(() => {});
    });
    window.addEventListener('beforeunload', () => { sauverPanier(); });
    demarrer();
  });
})();
