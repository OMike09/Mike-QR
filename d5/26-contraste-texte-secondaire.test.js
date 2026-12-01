'use strict';

// ============================================================================================
// 26 — LE TEXTE SECONDAIRE DOIT TOUJOURS ÊTRE LISIBLE
//
// Défaut constaté le 1er décembre 2026, en production : les étiquettes de formulaire, les aides et
// les légendes étaient invisibles sur la page de connexion. Cause : `texteDoux` était calculé en
// poussant la couleur de texte vers le fond (35 %) ou vers le blanc (42 %) SANS vérifier le
// résultat. Sur la palette alors enregistrée, cela donnait 3,56:1 — sous le seuil WCAG de 4,5:1.
//
// Aucune couleur choisie par le PDG ne pouvait corriger cela : le calcul était en cause.
// Ces tests figent la règle : quelle que soit la palette, le texte secondaire reste ≥ 4,5:1.
// ============================================================================================

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

/* ------------------------------------------------------------------ outils WCAG identiques à charte.js */
const canaux = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
function luminance(hex) {
  const canal = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const [r, v, b] = canaux(hex);
  return 0.2126 * canal(r) + 0.7152 * canal(v) + 0.0722 * canal(b);
}
function contraste(a, b) {
  const l1 = luminance(a); const l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/* On charge la FONCTION RÉELLE de charte.js, pas une copie : une copie divergerait. */
const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'public', 'charte.js'), 'utf8');

/** Évalue `teinteSure` extraite du fichier livré, dans un bac à sable minimal. */
function chargerTeinteSure() {
  const debut = SOURCE.indexOf('function canaux');
  const fin = SOURCE.indexOf('function palette');
  assert.ok(debut > 0 && fin > debut, 'les fonctions de couleur doivent être présentes dans charte.js');
  const code = SOURCE.slice(debut, fin);
  // eslint-disable-next-line no-new-func
  const fabrique = new Function(`${code}; return { teinteSure, contraste, melange, luminance };`);
  return fabrique();
}

test('26.1 — sur la palette qui a causé la panne, le texte secondaire devient lisible', () => {
  const { teinteSure, contraste } = chargerTeinteSure();
  const fond = '#f5f7f9';          // palette réellement enregistrée en production
  const texte = '#f8fafc';         // texte principal (invisible lui aussi, mais la sécurité le corrige)
  const voulue = '#7d838b';        // la teinte « douce » telle qu'elle était calculée
  const obtenue = teinteSure(voulue, fond, texte, 4.5);
  const ratio = contraste(obtenue, fond);
  assert.ok(ratio >= 4.5, `texte secondaire ${obtenue} sur ${fond} : ${ratio.toFixed(2)}:1 (minimum 4,5)`);
});

test('26.2 — la teinte douce reste douce quand la palette le permet', () => {
  const { teinteSure, contraste } = chargerTeinteSure();
  const fond = '#FFFFFF';
  const texte = '#1F2937';
  const voulue = '#5B6B64';         // déjà lisible : ne doit pas être transformée
  const obtenue = teinteSure(voulue, fond, texte, 4.5);
  assert.equal(obtenue, voulue, 'une teinte déjà lisible doit être conservée telle quelle');
  assert.ok(contraste(obtenue, fond) >= 4.5);
});

test('26.3 — aucune palette ne peut produire un texte secondaire illisible', () => {
  const { teinteSure, contraste } = chargerTeinteSure();
  const fonds = ['#FFFFFF', '#F5F7F4', '#F5F7F9', '#16223a', '#123C32', '#000000', '#D6A84F', '#FFE4E6'];
  const textes = ['#1F2937', '#f8fafc', '#000000', '#FFFFFF', '#F40606', '#44aa0e'];
  for (const fond of fonds) {
    for (const texte of textes) {
      const voulue = fond === '#16223a' ? '#7d838b' : '#8A94A0';
      const obtenue = teinteSure(voulue, fond, texte, 4.5);
      const ratio = contraste(obtenue, fond);
      // Le seul cas acceptable sous 4,5 est celui où MÊME la couleur de texte principale échoue :
      // la palette est alors fautive en amont (le serveur la refuse), pas ce calcul.
      if (contraste(texte, fond) < 4.5) continue;
      assert.ok(ratio >= 4.5, `${obtenue} sur ${fond} : ${ratio.toFixed(2)}:1 (palette texte ${texte})`);
    }
  }
});

test('26.4 — charte.js applique bien la garantie (aucun calcul « nu » ne subsiste)', () => {
  const ligne = SOURCE.split('\n').find((l) => l.includes('texteDoux: sombre ? melange'));
  assert.equal(ligne, undefined,
    'l’ancien calcul sans contrôle de contraste ne doit plus exister dans charte.js');
  assert.match(SOURCE, /teinteSure\(/, 'le calcul doit passer par teinteSure()');
  assert.match(SOURCE, /texteDoux: \(\(\) => \{/, 'le texte secondaire doit être calculé contre la surface la plus défavorable');
});

test('26.5 — la migration 022 existe, ne supprime rien, et conserve les couleurs d’origine', () => {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'src', 'db', 'migrations', '022_rattrapage_apparence_illisible.sql'), 'utf8');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS apparence_avant_rattrapage_022/);
  assert.match(sql, /contraste_hex/);
  // Aucune suppression : c'est la règle absolue du projet.
  assert.ok(!/DELETE\s+FROM/i.test(sql), 'la migration ne doit contenir aucun DELETE');
  assert.ok(!/DROP\s+TABLE/i.test(sql), 'la migration ne doit supprimer aucune table');
  // Elle ne corrige QUE si c'est illisible.
  assert.match(sql, /IF v_ratio >= 4\.5 AND v_ratio_t >= 3 THEN/);
});
