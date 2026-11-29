/* Thèmes de l'espace marchand.
   Trois choix seulement, définis une fois pour toutes : le marchand change d'ambiance,
   pas la lisibilité. Les couleurs sont posées en variables CSS sur <html>, ce qui permet
   d'appliquer le thème immédiatement, y compris pour un aperçu avant enregistrement. */

window.THEMES = (() => {
  'use strict';

  const DEFINITIONS = {
    vert_blanc: {
      libelle: 'Vert et blanc',
      description: 'Fond clair, vert profond : lisible en plein jour, sur un téléphone comme sur un ordinateur.',
      couleurs: {
        '--fond': '#ffffff', '--fond-2': '#f1f7f3', '--carte': '#ffffff', '--bord': '#d7e5db',
        '--texte': '#10261a', '--texte-doux': '#4b6355', '--accent': '#12805c', '--accent-fort': '#0b6045',
        '--sur-accent': '#ffffff', '--danger': '#b3261e', '--avertissement': '#8a5a00',
      },
      apercu: { fond: '#ffffff', accent: '#12805c', texte: '#10261a', bord: '#d7e5db' },
    },
    noir_or: {
      libelle: 'Noir et or',
      description: 'Fond sombre et accents dorés : une ambiance de soirée, avec un contraste vérifié.',
      couleurs: {
        '--fond': '#0e0e10', '--fond-2': '#17171a', '--carte': '#1b1b1f', '--bord': '#33333a',
        '--texte': '#f7f1e3', '--texte-doux': '#c2b89f', '--accent': '#d4a537', '--accent-fort': '#b98a1f',
        '--sur-accent': '#161204', '--danger': '#ff8a80', '--avertissement': '#f0c66b',
      },
      apercu: { fond: '#0e0e10', accent: '#d4a537', texte: '#f7f1e3', bord: '#33333a' },
    },
    blanc_bleu: {
      libelle: 'Blanc et bleu',
      description: 'Fond blanc, bleu franc : net, sobre, adapté aux restaurants et aux bars.',
      couleurs: {
        '--fond': '#ffffff', '--fond-2': '#f2f6fc', '--carte': '#ffffff', '--bord': '#d3e0f0',
        '--texte': '#0d1b2a', '--texte-doux': '#48607a', '--accent': '#1a63c8', '--accent-fort': '#134a96',
        '--sur-accent': '#ffffff', '--danger': '#b3261e', '--avertissement': '#8a5a00',
      },
      apercu: { fond: '#ffffff', accent: '#1a63c8', texte: '#0d1b2a', bord: '#d3e0f0' },
    },
  };

  function appliquer(cle) {
    const theme = DEFINITIONS[cle] || DEFINITIONS.vert_blanc;
    const racine = document.documentElement;
    for (const [variable, valeur] of Object.entries(theme.couleurs)) racine.style.setProperty(variable, valeur);
    racine.dataset.theme = DEFINITIONS[cle] ? cle : 'vert_blanc';
    // La barre du navigateur suit l'ambiance (utile en PWA sur téléphone).
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme.couleurs['--fond']);
  }

  return { DEFINITIONS, appliquer };
})();
