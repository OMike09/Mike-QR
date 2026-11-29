'use strict';

const test = require('node:test');
const assert = require('node:assert');

test('M15-12. une correction de fiche marchand est visible immédiatement, sans déconnecter le marchand', async () => {
  const source = require('fs').readFileSync(require('path').join(__dirname, '..', 'merchant-routes.js'), 'utf8');
  const commerce = require('fs').readFileSync(require('path').join(__dirname, '..', 'merchant-commerce.js'), 'utf8');

  // 1. La correction d'identité ne doit pas incrémenter le jeton de session (sinon 401 immédiat).
  assert.match(commerce, /token_version = token_version \+ CASE WHEN \$6 IS DISTINCT FROM status THEN 1 ELSE 0 END/,
    'une correction de nom/e-mail/téléphone ne révoque plus la session ; seule une suspension la révoque');

  // 2. Le marchand reçoit un événement temps réel et peut relire sa fiche à jour.
  assert.match(source, /merchantEvent\(merchantId, 'account_updated'/);
  assert.match(source, /app\.get\('\/api\/merchant\/account', requireMerchant/);
  assert.match(source, /app\.put\('\/api\/merchant\/account', requireMerchant, checkSameOrigin/);

  // 3. L'écran marchand écoute cet événement et corrige sa propre fiche.
  const ui = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'merchant.js'), 'utf8');
  assert.match(ui, /if \(data\.type === 'account_updated'\)/, 'le direct met à jour le nom affiché sans actualiser');
  assert.match(ui, /accountIdentityForm/, 'le marchand peut corriger sa fiche depuis « Mon compte »');
});

test('M15-13. les fiches longues défilent dans la modale, jamais la page derrière', async () => {
  const admin = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'admin.css'), 'utf8');
  const manager = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'manager.css'), 'utf8');
  const simplicity = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'theme-simplicity.css'), 'utf8');

  // Le formulaire de la modale devient la zone qui défile (cause du bug « ça ne défile pas »).
  assert.match(admin, /\.modal-card>form\{display:flex;flex:1 1 auto;flex-direction:column;min-height:0;overflow:hidden\}/);
  assert.match(admin, /\.modal-card>form>\.modal-body\{flex:1 1 auto;min-height:0;overflow-y:auto/);
  assert.match(manager, /\.modal-card>form\{display:flex!important;flex:1 1 auto;flex-direction:column;min-height:0;overflow-y:auto/);
  // La page derrière ne bouge plus quand la modale est ouverte.
  assert.match(simplicity, /\.modal-root, \.control-modal \{ overscroll-behavior: contain; \}/);
});
