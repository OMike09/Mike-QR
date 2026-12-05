'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const lire=f=>fs.readFileSync(require('node:path').join(__dirname,'../public',f),'utf8');
test('41 — les quatre shells utilisent le même chemin de déconnexion explicite',()=>{
  for(const f of ['admin/app.js','espace/app.js','fournisseur/app.js','espace.js'])assert.match(lire(f),/NavigationRetour\.logout/);
  const nav=lire('navigation-retour.js');
  assert.match(nav,/fetch\('\/api\/auth\/logout'/);
  assert.match(nav,/if\(!response.ok\)throw/);
  assert.match(nav,/location.replace\('\/'\)/);
  assert.match(nav,/!signingOut&&dirty\(\)/);
  assert.doesNotMatch(lire('espace.html'),/id="confirmation-deconnexion"/);
});
