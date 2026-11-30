/* Charte de couleurs de la plateforme — appliquée à TOUS les espaces.
   Le PDG choisit trois couleurs (accent, fond, prix) ; ce fichier les transforme en variables CSS
   complètes (surfaces, texte, bordures) pour que chaque écran reste lisible, qu'il soit clair ou
   sombre. Aucun espace ne peut imposer sa propre palette : les valeurs viennent du serveur. */

window.CHARTE = (() => {
  'use strict';

  const DEFAUT = {
    accentColor: '#f59e0b', backgroundColor: '#0f172a', priceColor: '#dc2626',
    surfaceColor: '#16223a', textColor: '#f8fafc', headingColor: '#ffffff', notificationColor: '#22c55e',
    charteVersion: 1,
  };
  let courante = { ...DEFAUT };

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
      texteDoux: sombre ? melange(texte, fond, 0.35) : melange(texte, '#ffffff', 0.42),
      prix,
      sombre,
    };
  }

  /** Applique la palette sur <html> : une seule écriture, tous les écrans suivent. */
  function appliquer(charte) {
    const propre = {
      accentColor: estHex(charte?.accentColor) ? charte.accentColor : courante.accentColor,
      backgroundColor: estHex(charte?.backgroundColor) ? charte.backgroundColor : courante.backgroundColor,
      priceColor: estHex(charte?.priceColor) ? charte.priceColor : courante.priceColor,
      surfaceColor: estHex(charte?.surfaceColor) ? charte.surfaceColor : courante.surfaceColor,
      textColor: estHex(charte?.textColor) ? charte.textColor : courante.textColor,
      headingColor: estHex(charte?.headingColor) ? charte.headingColor : courante.headingColor,
      notificationColor: estHex(charte?.notificationColor) ? charte.notificationColor : courante.notificationColor,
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

  return { DEFAUT, appliquer, charger, surveiller, palette, texteSur, contraste, courante: () => courante };
})();
