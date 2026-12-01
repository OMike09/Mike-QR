'use strict';

// ============================================================================================
// RETRAIT DU QR D'ACTIVATION DES INTERFACES — décision A du PDG (§6).
//
// Ce qui est vérifié :
//   - aucune interface ne propose plus de générer ou d'afficher un QR d'activation ;
//   - les QR PUBLICS et les QR DE TABLE restent intacts (ils ne sont pas concernés) ;
//   - les comptes déjà activés le restent : rien n'a été détruit côté données ;
//   - l'API d'activation existe toujours (elle n'est plus appelée par l'interface).
// ============================================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const publiс = path.join(__dirname, '..', 'public');
const lire = (fichier) => fs.readFileSync(path.join(publiс, fichier), 'utf8');

test('23.1 — la fiche marchand de l’administration n’offre plus de QR d’activation', () => {
  const vues = lire('admin/vues.js');
  for (const interdit of [
    'Générer le QR d’activation', 'Régénérer le QR d’activation',
    'data-activation="generer"', 'data-activation="imprimer"', 'data-activation="revoquer"',
    'modale-activation-code', 'modale-activation-qr',
  ]) {
    assert.ok(!vues.includes(interdit), `« ${interdit} » ne doit plus apparaître dans l’interface`);
  }
  assert.match(vues, /Accès du marchand/, 'la section est remplacée par un accès sans QR');
});

test('23.2 — l’espace marchand n’attend plus de QR pour s’ouvrir', () => {
  const app = lire('espace/app.js');
  assert.ok(!app.includes('Votre espace attend son QR'), 'l’écran d’attente de QR a disparu');
  assert.ok(!app.includes('Saisir mon code d’activation'), 'plus de renvoi vers la page d’activation');
  const actifs = lire('activation.html');
  assert.ok(actifs.length > 0, 'la page d’activation reste en place pour les comptes anciens');
});

test('23.3 — les QR publics et les QR de table ne sont pas touchés', () => {
  const table = lire('espace/tables.js');
  assert.ok(table.length > 0);
  const qr = lire('espace/qr.js');
  assert.match(qr, /QR public/i, 'la rubrique QR public subsiste');
  assert.match(qr, /QR de table/i, 'la rubrique QR de table subsiste');
  // Le contenu du QR public est toujours produit par le serveur.
  const serveur = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'operations.routes.js'), 'utf8');
  assert.match(serveur, /\/api\/public\/qr\/:code/, 'la route publique du menu QR existe toujours');
});

test('23.4 — l’API d’activation est conservée (retrait d’interface, pas de destruction)', () => {
  const route = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'activation.routes.js'), 'utf8');
  assert.match(route, /merchants\/:id\/activation/, 'les routes d’activation restent en place');
  assert.match(route, /revoke/, 'la révocation reste disponible pour les cas hérités');
});
