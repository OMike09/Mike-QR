'use strict';
const {test}=require('node:test');const A=require('node:assert/strict');
const {freshDatabase,startServer,createUser,client}=require('./helpers');
const mode=require('../src/modules/countries/mode'),{initialiser}=require('../src/modules/countries/activation');
test('Activation sur demande et seulement sur le site prévu, après vérification de la base',async()=>{
 const db=await freshDatabase();let server;
 const env={NODE_ENV:'production',KLEAN_COUNTRIES_PRODUCTION:'1',PUBLIC_BASE_URL:'https://qr.oymiketech.com'};
 const log={warn(){},info(){}};
 try{
  const merchant=await createUser(db,{username:'test.bascule',displayName:'Compte de recette',roles:['merchant']});
  A.equal(await initialiser(db,{...env,PUBLIC_BASE_URL:'https://recette.example.com'},log),false);
  A.equal(await initialiser(db,env,log),false);A.equal(mode.modeRecette(env),false);
  A.equal(await initialiser({query:async()=>{throw Error('Base indisponible');}},env,log),false);
  await db.query("UPDATE users SET country_code='TG' WHERE id=$1",[merchant]);
  A.equal(await initialiser(db,env,log),true);A.equal(mode.modeRecette(env),true);
  A.equal(mode.modeRecette({...env,KLEAN_COUNTRIES_PRODUCTION:'0'}),false);
  server=await startServer(db);const c=client(server.base);
  const saved=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  try{Object.assign(process.env,env);const o=await c.get('/api/public/registration/options');A.equal(o.status,200);A.equal(o.body.data.countryRequired,true);A.deepEqual(o.body.data.countries.map(p=>p.code).sort(),['BF','CI','ML','TG']);}
  finally{for(const [k,v] of Object.entries(saved))if(v===undefined)delete process.env[k];else process.env[k]=v;}
 }finally{await server?.close();await db.end();}
});
