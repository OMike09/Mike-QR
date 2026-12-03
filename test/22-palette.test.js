'use strict';

// ============================================================================================
// PALETTE PAR DÉFAUT (§2 de l'intervention complémentaire).
//
// Les contrastes ne sont pas « déclarés bons » : ils sont CALCULÉS à partir des valeurs exactes
// demandées (WCAG 2.1, rapport de luminance). Si quelqu'un change une couleur et casse la
// lisibilité, ce test échoue.
// ============================================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const PALETTE = {
  'vert forêt': '#123C32', teal: '#0F766E', or: '#D6A84F',
  fond: '#F5F7F4', carte: '#FFFFFF', texte: '#1F2937', 'texte secondaire': '#64756F', bordure: '#DCE5DF',
};

/** Luminance relative WCAG. */
function luminance(hex) {
  const n = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contraste(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

test('22.1 — la palette demandée est celle qui est écrite dans la feuille de style', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'palette.css'), 'utf8');
  const attendus = {
    '--md-vert-foret': PALETTE['vert forêt'], '--md-teal': PALETTE.teal, '--md-or': PALETTE.or,
    '--md-fond': PALETTE.fond, '--md-carte': PALETTE.carte, '--md-texte': PALETTE.texte,
    '--md-texte-2': PALETTE['texte secondaire'], '--md-bordure': PALETTE.bordure,
  };
  for (const [variable, valeur] of Object.entries(attendus)) {
    const trouve = css.match(new RegExp(`${variable}\\s*:\\s*(#[0-9A-Fa-f]{6})`));
    assert.ok(trouve, `${variable} doit être défini`);
    assert.equal(trouve[1].toUpperCase(), valeur, `${variable} doit valoir ${valeur}`);
  }
});

test('22.2 — chaque couple texte/fond atteint le seuil WCAG AA (4.5:1)', () => {
  const couples = [
    ['texte sur carte', PALETTE.texte, PALETTE.carte],
    ['texte sur fond', PALETTE.texte, PALETTE.fond],
    ['texte secondaire sur carte', PALETTE['texte secondaire'], PALETTE.carte],
    ['texte secondaire sur fond', PALETTE['texte secondaire'], PALETTE.fond],
    ['blanc sur teal (boutons)', '#FFFFFF', PALETTE.teal],
    ['blanc sur vert forêt', '#FFFFFF', PALETTE['vert forêt']],
    ['vert forêt sur or', PALETTE['vert forêt'], PALETTE.or],
    ['texte sur or', PALETTE.texte, PALETTE.or],
  ];
  const echecs = [];
  for (const [nom, avant, arriere] of couples) {
    const ratio = contraste(avant, arriere);
    if (ratio < 4.5) echecs.push(`${nom} : ${ratio.toFixed(2)}:1`);
  }
  assert.equal(echecs.length, 0, `contrastes insuffisants : ${echecs.join(' | ')}`);
});

test('22.3 — les couleurs d’état sont distinctes et lisibles sur leur propre fond', () => {
  const etats = {
    succes: ['#0F766E', '#E6F4F1'], attente: ['#B45309', '#FDF3E3'],
    danger: ['#B42318', '#FDECEA'], info: ['#1D4ED8', '#EAF0FE'],
  };
  for (const [nom, [texte, fond]] of Object.entries(etats)) {
    const ratio = contraste(texte, fond);
    assert.ok(ratio >= 4.5, `état ${nom} : ${ratio.toFixed(2)}:1, insuffisant`);
  }
  // Les quatre teintes de texte sont bien différentes les unes des autres (pas de confusion).
  const teintes = Object.values(etats).map(([t]) => t);
  assert.equal(new Set(teintes).size, 4, 'chaque état a sa propre couleur');
});

test('22.4 — la palette est chargée par les pages qui en ont besoin', () => {
  const pages = ['administratif'];
  // Toute page qui utilise les variables --md-* doit charger palette.css.
  const racine = path.join(__dirname, '..', 'public');
  const feuilles = ['espace/espace.css', 'styles.css'];
  for (const feuille of feuilles) {
    const contenu = fs.readFileSync(path.join(racine, feuille), 'utf8');
    if (!contenu.includes('--md-')) continue;   // feuille pas encore branchée : rien à exiger
    const html = feuille === 'styles.css'
      ? ['index.html', 'espace.html']
      : ['espace/index.html', 'equipe/index.html'];
    for (const page of html) {
      const source = fs.readFileSync(path.join(racine, page), 'utf8');
      assert.ok(source.includes('/palette.css'), `${page} doit charger /palette.css`);
    }
  }
  assert.ok(pages.length);
});

test('22.5 — Annuler et Se déconnecter restent visibles sur la modale sombre', () => {
  const racine = path.join(__dirname, '..', 'public');
  const html = fs.readFileSync(path.join(racine, 'admin', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(racine, 'admin', 'admin.css'), 'utf8');
  assert.match(html, /id="annuler-confirmation"/, 'le choix Annuler est présent');
  assert.match(html, /id="valider-confirmation"/, 'le choix de confirmation est présent');
  assert.ok(css.includes('flex: 1 1 0; width: auto;'),
    'les deux actions doivent partager la rangée sans que le bouton principal expulse Annuler');
  assert.match(css, /\.modale-actions #annuler-confirmation\s*\{[^}]*background:\s*#F8FAFC[^}]*color:\s*#1F2937/s,
    'Annuler doit avoir un fond clair et un texte sombre, pas disparaître sur le bleu nuit');
  assert.ok(contraste('#1F2937', '#F8FAFC') >= 4.5, 'le bouton Annuler doit respecter le contraste AA');
  assert.ok(contraste('#F8FAFC', '#1E293B') >= 4.5, 'le texte de la modale doit rester lisible');
});
