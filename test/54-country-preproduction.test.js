'use strict';
const {test}=require('node:test');const A=require('node:assert/strict');
const {modeRecette,preproduction}=require('../src/modules/countries/mode');
test('Multipays désactivé par défaut, activation de préproduction refusée sur hôte ou base non dédiés',()=>{
 A.equal(modeRecette({NODE_ENV:'production',KLEAN_COUNTRIES_TEST:'1'}),false);
 A.equal(modeRecette({NODE_ENV:'test',KLEAN_COUNTRIES_TEST:'1'}),true);
 const cfg={NODE_ENV:'production',KLEAN_COUNTRIES_PREPROD:'1',KLEAN_DEPLOYMENT_ENV:'preproduction',PUBLIC_BASE_URL:'https://recette.example.com',DATABASE_URL:'postgres://app@db.invalid/klean_preprod'};
 A.equal(preproduction(cfg),true);
 for(const change of [{NODE_ENV:'test'},{KLEAN_DEPLOYMENT_ENV:'production'},{PUBLIC_BASE_URL:'https://qr.oymiketech.com'},{PUBLIC_BASE_URL:'http://recette.example.com'},{DATABASE_URL:'postgres://app@db.invalid/klean'}])A.throws(()=>preproduction({...cfg,...change}),/Multipays/);
});
