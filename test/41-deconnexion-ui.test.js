'use strict';

// Vérifie que les confirmations de déconnexion ont deux choix visibles dans chaque espace
// authentifié : administration, Marchand/Équipe (interface partagée) et page de session.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const publicDir = path.join(__dirname, '..', 'public');
const lire = (...segments) => fs.readFileSync(path.join(publicDir, ...segments), 'utf8');

test('41.1 — Administration conserve les deux actions et leur largeur corrigée', () => {
  const html = lire('admin', 'index.html');
  const js = lire('admin', 'app.js');
  const css = lire('admin', 'admin.css');
  assert.ok(html.includes('id="annuler-confirmation"'));
  assert.ok(html.includes('id="valider-confirmation"'));
  assert.ok(js.includes('UI.confirmer({'));
  assert.ok(css.includes('flex: 1 1 0; width: auto;'));
  assert.ok(css.includes('.modale-actions #annuler-confirmation'));
});

test('41.2 — Marchand et Équipe demandent confirmation avant la révocation', () => {
  const marchand = lire('espace', 'index.html');
  const equipe = lire('equipe', 'index.html');
  const ui = lire('espace', 'ui.js');
  const app = lire('espace', 'app.js');
  const css = lire('espace', 'espace.css');
  assert.ok(marchand.includes('/espace/app.js'), 'l’espace Marchand charge le noyau partagé');
  assert.ok(equipe.includes('/espace/app.js'), 'l’espace Équipe charge le noyau partagé');
  assert.ok(ui.includes('function confirmer('));
  assert.ok(ui.includes("classe: 'modale-confirmation'"));
  assert.ok(ui.includes("libelle: 'Annuler'"));
  assert.ok(ui.includes('libelle, classe: danger ?'));
  assert.ok(app.includes('const accord = await confirmer({'));
  assert.ok(app.includes("fetch('/api/auth/logout'"));
  assert.ok(app.includes('data-deconnexion'));
  assert.ok(!app.includes('href="/?deconnexion=1"'), 'les écrans d’état ne contournent plus la fermeture de session');
  assert.ok(css.includes('dialog.modale-confirmation .pied'));
  assert.ok(css.includes('grid-template-columns: repeat(2, minmax(0, 1fr))'));
  assert.ok(css.includes('flex-direction: column-reverse'));
});

test('41.3 — la page de session a Annuler et Se déconnecter, avec une mise en page mobile', () => {
  const html = lire('espace.html');
  const js = lire('espace.js');
  const css = lire('styles.css');
  assert.ok(html.includes('id="annuler-deconnexion"'));
  assert.ok(html.includes('id="confirmer-deconnexion"'));
  assert.ok(js.includes("confirmationDeconnexion.showModal()"));
  assert.ok(js.includes("boutonConfirmerDeconnexion.addEventListener('click'"));
  assert.ok(css.includes('.dialogue-deconnexion .dialogue-deconnexion-actions button'));
  assert.ok(css.includes('flex: 1 1 0; width: auto;'));
  assert.ok(css.includes('flex-direction: column-reverse'));
});
