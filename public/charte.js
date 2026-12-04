/* Charte de couleurs de la plateforme — appliquée à TOUS les espaces.
   Le PDG choisit trois couleurs (accent, fond, prix) ; ce fichier les transforme en variables CSS
   complètes (surfaces, texte, bordures) pour que chaque écran reste lisible, qu'il soit clair ou
   sombre. Aucun espace ne peut imposer sa propre palette : les valeurs viennent du serveur. */

window.CHARTE = (() => {
  'use strict';

  // PALETTE PAR DÉFAUT : celle validée par le PDG (voir public/palette.css, source unique).
  // Tant qu'aucune personnalisation n'est enregistrée, l'application s'affiche ainsi — claire,
  // professionnelle, contrastée. Un thème sombre reste possible, mais il doit être CHOISI.
  const DEFAUT = {
    accentColor: '#0F766E', backgroundColor: '#F5F7F4', priceColor: '#123C32',
    surfaceColor: '#FFFFFF', textColor: '#1F2937', headingColor: '#123C32', notificationColor: '#D6A84F',
    charteVersion: 4,
  };
  let courante = { ...DEFAUT };
  // INTERFACE COURANTE : chaque page annonce la sienne (`data-interface` sur <html> ou
  // `window.INTERFACE_APPARENCE`). C'est ce qui permet au PDG d'habiller un écran sans toucher
  // aux autres. Par défaut : « global ».
  let interfaceCourante = 'global';
  function declarerInterface(cle) {
    const valides = ['global', 'connexion', 'client', 'inscription', 'administration', 'marchand', 'equipe', 'fournisseur'];
    interfaceCourante = valides.includes(cle) ? cle : 'global';
    return interfaceCourante;
  }
  // ATTENTION : au moment où ce fichier s'exécute, `<html>` peut ne pas encore porter son
  // `data-interface` (l'attribut est lu plus tard, ou la page le pose après). Lire ici et figer
  // « global » ferait retomber TOUTES les pages sur la charte commune : c'est le défaut constaté
  // avant livraison. On relit donc au moment d'appliquer, et on ne fige rien maintenant.
  function interfaceDeclaree() {
    const brut = (typeof document !== 'undefined' && document.documentElement?.dataset?.interface)
      || (typeof window !== 'undefined' && window.INTERFACE_APPARENCE) || 'global';
    const valides = ['global', 'connexion', 'client', 'inscription', 'administration', 'marchand', 'equipe', 'fournisseur'];
    return valides.includes(brut) ? brut : 'global';
  }

  const estHex = (v) => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);

  function canaux(hex) {
    return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
  }
  function versHex([r, g, b]) {
    const c = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
    return `#${c(r)}${c(g)}${c(b)}`;
  }
  /** Mélange : 0 = a, 1 = b. */
  const melange = (a, b, part) => {
    const x = canaux(a); const y = canaux(b);
    return versHex(x.map((v, i) => v + (y[i] - v) * part));
  };
  function luminance(hex) {
    const canal = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    const [r, v, b] = canaux(hex);
    return 0.2126 * canal(r) + 0.7152 * canal(v) + 0.0722 * canal(b);
  }
  const contraste = (a, b) => {
    const l1 = luminance(a); const l2 = luminance(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  /** Couleur de texte lisible sur une couleur de fond (noir franc ou blanc, jamais gris). */
  const texteSur = (hex) => (contraste(hex, '#111827') >= contraste(hex, '#ffffff') ? '#111827' : '#ffffff');
  const rgba = (hex, alpha) => {
    const [r, g, b] = canaux(hex);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  };

  /**
   * Palette complète dérivée des trois couleurs du PDG.
   * Le fond est éclairci ou assombri progressivement pour créer les surfaces (cartes, bandeaux) :
   * aucune couleur n'est inventée, tout découle de la charte.
   */
  /**
   * Teinte secondaire garantie lisible.
   * `cible` est la teinte souhaitée (texte poussé vers le fond ou vers le blanc) ; on la rapproche
   * par petits pas de `secours` (la couleur de texte principale) jusqu'à atteindre `minimum`.
   * Renvoie toujours une couleur dont le contraste est au moins égal au minimum demandé.
   */
  function teinteSure(cible, fond, secours, minimum = 4.5) {
    if (contraste(cible, fond) >= minimum) return cible;
    for (let part = 0.1; part <= 1.0001; part += 0.1) {
      const essai = melange(cible, secours, part);
      if (contraste(essai, fond) >= minimum) return essai;
    }
    return contraste(secours, fond) >= minimum ? secours : (luminance(fond) > 0.5 ? '#111827' : '#ffffff');
  }

  function palette(c) {
    const sombre = luminance(c.backgroundColor) < 0.35;
    const fond = c.backgroundColor;
    // Les écritures et les titres sont désormais CHOISIS par le PDG. On les utilise s'ils restent
    // lisibles sur le fond ; sinon on retombe sur la teinte sûre (le serveur refuse de son côté un
    // contraste insuffisant, ceci n'est qu'une ceinture de sécurité pour les palettes héritées).
    const texteChoisi = estHex(c.textColor) ? c.textColor : (sombre ? '#f8fafc' : '#0f172a');
    const texte = contraste(texteChoisi, fond) >= 3 ? texteChoisi : (sombre ? '#f8fafc' : '#0f172a');
    const prix = contraste(c.priceColor, fond) >= 3
      ? c.priceColor
      : (sombre ? melange(c.priceColor, '#ffffff', 0.45) : melange(c.priceColor, '#000000', 0.25));
    return {
      accent: c.accentColor,
      accentFort: sombre ? melange(c.accentColor, '#ffffff', 0.18) : melange(c.accentColor, '#000000', 0.22),
      accentDoux: rgba(c.accentColor, sombre ? 0.22 : 0.14),
      surAccent: texteSur(c.accentColor),
      fond,
      fond2: sombre ? melange(fond, '#ffffff', 0.06) : melange(fond, '#ffffff', 0.55),
      // `surfaceColor` (cartes, menus) et `notificationColor` (indicateurs) viennent du PDG.
      carte: estHex(c.surfaceColor) ? c.surfaceColor : (sombre ? melange(fond, '#ffffff', 0.1) : '#ffffff'),
      titre: estHex(c.headingColor) && contraste(c.headingColor, fond) >= 2.5
        ? c.headingColor : texte,
      notification: estHex(c.notificationColor) ? c.notificationColor : '#22c55e',
      carte2: sombre ? melange(fond, '#ffffff', 0.14) : melange(fond, '#ffffff', 0.6),
      bord: sombre ? melange(fond, '#ffffff', 0.22) : melange(fond, '#ffffff', 0.72),
      texte,
      // TEXTE SECONDAIRE (étiquettes, aides, légendes).
      // Défaut constaté le 1er décembre : il était calculé en poussant le texte vers le fond de
      // 35 % (mode sombre) ou vers le blanc de 42 % (mode clair), SANS vérifier le résultat.
      // Sur la palette alors enregistrée, cela donnait 3,56:1 — sous le seuil de 4,5:1. C'est ce
      // qui rendait les écritures invisibles, et aucune couleur choisie par le PDG ne pouvait le
      // rattraper : le calcul était en cause, pas la palette.
      // Désormais : on part de la teinte voulue et on la RAPPROCHE de la couleur du texte tant que
      // le contraste minimum n'est pas atteint. La teinte reste donc discrète quand la palette le
      // permet, et redevient lisible quand ce n'est pas le cas.
      // La teinte « douce » se mesure sur les DEUX surfaces réellement présentes : le fond des pages
      // et celui des cartes (qui peut être très différent, ex. carte sombre sur fond clair).
      texteDoux: (() => {
        const carte = estHex(c.surfaceColor) ? c.surfaceColor : (sombre ? melange(fond, '#ffffff', 0.1) : '#ffffff');
        const voulue = sombre ? melange(texte, fond, 0.35) : melange(texte, '#ffffff', 0.42);
        // On exige le minimum sur la surface la PLUS défavorable des deux.
        const laPlusDure = contraste(voulue, fond) <= contraste(voulue, carte) ? fond : carte;
        return teinteSure(voulue, laPlusDure, texte, 4.5);
      })(),
      prix,
      sombre,
    };
  }

  /** Applique la palette sur <html> : une seule écriture, tous les écrans suivent. */
  function appliquer(charte) {
    // L'interface est relue À CHAQUE application : elle est déclarée par la page, jamais devinée.
    declarerInterface(interfaceDeclaree());
    // Point 3 : une interface peut surcharger des couleurs. On prend sa valeur si elle existe,
    // sinon la valeur globale — jamais l'inverse (le PDG ne peut pas être contredit par un écran).
    const surcharge = charte?.interfaces?.[interfaceCourante] || null;
    const source = surcharge?.couleurs ? { ...charte, ...surcharge.couleurs } : charte;
    const couleur = (cle) => (estHex(source?.[cle]) ? source[cle] : courante[cle]);
    const propre = {
      accentColor: couleur('accent_color') || couleur('accentColor'),
      backgroundColor: couleur('background_color') || couleur('backgroundColor'),
      priceColor: couleur('price_color') || couleur('priceColor'),
      surfaceColor: couleur('surface_color') || couleur('surfaceColor'),
      textColor: couleur('text_color') || couleur('textColor'),
      headingColor: couleur('heading_color') || couleur('headingColor'),
      notificationColor: couleur('notification_color') || couleur('notificationColor'),
      charteVersion: Number(charte?.charteVersion || courante.charteVersion || 1),
    };
    courante = propre;
    const p = palette(propre);
    const r = document.documentElement;
    const poser = (nom, valeur) => r.style.setProperty(nom, valeur);
    poser('--accent', p.accent);
    poser('--accent-fort', p.accentFort);
    poser('--accent-doux', p.accentDoux);
    poser('--sur-accent', p.surAccent);
    poser('--charte-fond', p.fond);
    poser('--fond', p.fond);
    poser('--fond-2', p.fond2);
    poser('--carte', p.carte);
    poser('--carte-2', p.carte2);
    poser('--bord', p.bord);
    poser('--texte', p.texte);
    poser('--texte-doux', p.texteDoux);
    poser('--prix', p.prix);
    poser('--charte-prix', p.prix);
    poser('--titre', p.titre);
    poser('--notification', p.notification);
    poser('--sur-notification', texteSur(p.notification));
    r.dataset.charte = p.sombre ? 'sombre' : 'clair';
    r.dataset.interface = interfaceCourante;

    /* ------------------------------------------------------------------ FORMES (point 3)
       Le PDG règle aussi la police, les boutons, les cartes, les bordures, le menu, les
       notifications et les statuts. Ce sont des attributs, pas des styles en dur : les feuilles
       de style décident de l'apparence exacte, et une seule valeur par réglage suffit partout.
       Les valeurs d'une interface priment ; à défaut, celles du global. */
    const formesGlobales = charte?.interfaces?.global?.formes || {};
    const formesInterface = surcharge?.formes || {};
    const formes = { ...formesGlobales, ...formesInterface };
    const FORMES_VALIDES = {
      police: ['systeme', 'serif', 'arrondie'],
      taille_texte: ['normale', 'grande', 'tres_grande'],
      boutons: ['arrondis', 'carres'],
      cartes: ['ombrées', 'plates', 'bordées'],
      bordures: ['fine', 'marquee', 'aucune'],
      menu: ['sombre', 'clair'],
      notifications: ['pastille', 'bandeau'],
      statuts: ['pastilles', 'etiquettes'],
    };
    for (const [reglage, autorisees] of Object.entries(FORMES_VALIDES)) {
      const valeur = formes[reglage];
      if (autorisees.includes(valeur)) r.dataset[reglage.replace('_', '')] = valeur;
      else delete r.dataset[reglage.replace('_', '')];
    }
    r.style.setProperty('--forme-rayon', (formes.boutons === 'carres') ? '2px' : '10px');
    r.style.setProperty('--forme-rayon-carte', (formes.cartes === 'plates' ? '4px' : '14px'));
    r.style.setProperty('--forme-bordure', (formes.bordures === 'aucune' ? '0px'
      : (formes.bordures === 'marquee' ? '2px' : '1px')));
    const PILES = {
      serif: '"Times New Roman", Times, Georgia, "DejaVu Serif", "Noto Serif", "Liberation Serif", serif',
      arrondie: 'ui-rounded, "Trebuchet MS", "Segoe UI", Verdana, "DejaVu Sans", system-ui, sans-serif',
      systeme: 'system-ui, -apple-system, "Segoe UI", Roboto, "DejaVu Sans", Arial, sans-serif',
    };
    r.style.setProperty('--forme-police', PILES[formes.police] || PILES.systeme);
    r.style.setProperty('--forme-taille', formes.taille_texte === 'grande' ? '17px' : '16px');
    if (interfaceCourante === 'client') {
      const pxClient = Number(formes.font_size_px || charte?.clientFontSizePx)
        || (formes.taille_texte === 'tres_grande' ? 23 : (formes.taille_texte === 'normale' ? 18 : 20));
      r.style.setProperty('--taille-interface-client', `${Math.max(16, Math.min(28, pxClient))}px`);
    } else r.style.removeProperty('--taille-interface-client');
    r.style.colorScheme = p.sombre ? 'dark' : 'light';
    // La barre du système (PWA, téléphone) suit la charte.
    let meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', p.fond);
    else {
      meta = document.createElement('meta');
      meta.name = 'theme-color';
      meta.content = p.fond;
      document.head.appendChild(meta);
    }
    return courante;
  }

  /** Lit la charte sur le serveur. En cas de panne réseau, la dernière palette connue reste. */
  async function charger() {
    try {
      const reponse = await fetch('/api/public/settings', { headers: { Accept: 'application/json' }, cache: 'no-store' });
      if (!reponse.ok) return courante;
      const corps = await reponse.json();
      return appliquer(corps.data || {});
    } catch (_) {
      return courante;
    }
  }

  /**
   * Surveillance : la charte peut changer pendant qu'un écran est ouvert. On relit la version
   * toutes les 60 secondes (léger : quelques octets) et on repeint si elle a bougé.
   */
  function surveiller(intervalleMs = 60000) {
    if (typeof window === 'undefined' || !window.fetch) return null;
    return setInterval(async () => {
      const avant = courante.charteVersion;
      const apres = await charger();
      if (apres && apres.charteVersion !== avant) {
        document.dispatchEvent(new CustomEvent('charte-changee', { detail: apres }));
      }
    }, intervalleMs);
  }

  /**
   * Démarrage automatique. Une page qui inclut ce fichier n'a rien d'autre à faire : la charte est
   * lue dès que le DOM est prêt, puis surveillée. C'est ce qui garantit que l'écran client, le
   * suivi de demande ou l'activation obéissent au PDG sans code spécifique.
   */
  if (typeof document !== 'undefined') {
    const demarrer = () => { charger().then(() => surveiller()); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', demarrer, { once: true });
    else demarrer();
  }

  return { DEFAUT, appliquer, charger, surveiller, palette, texteSur, contraste, declarerInterface,
    interface: () => interfaceCourante, courante: () => courante };
})();
