'use strict';
// Isolation de l'activation : le comportement historique reste actif par défaut.
function preproduction(env){
 if(env.KLEAN_COUNTRIES_PREPROD!=='1')return false;
 if(env.NODE_ENV!=='production'||env.KLEAN_DEPLOYMENT_ENV!=='preproduction')throw Error('Multipays : le mode préproduction nécessite la configuration sécurisée de production et KLEAN_DEPLOYMENT_ENV=preproduction.');
 let publicUrl,db;
 try{publicUrl=new URL(env.PUBLIC_BASE_URL);db=new URL(env.DATABASE_URL);}catch{throw Error('Multipays : URL publique et base dédiées de préproduction requises.');}
 if(publicUrl.protocol!=='https:'||publicUrl.username||publicUrl.password||publicUrl.pathname!=='/'||publicUrl.search||publicUrl.hash||!/^(?:preprod|staging|recette)[.-][a-z0-9.-]+$/.test(publicUrl.hostname))throw Error('Multipays : utilisez un hôte HTTPS de préproduction dédié.');
 if(!['postgres:','postgresql:'].includes(db.protocol)||!/^\/[a-z0-9]+(?:_[a-z0-9]+)*_(?:preprod|staging|recette)$/.test(db.pathname))throw Error('Multipays : utilisez une base dédiée dont le nom finit par _preprod, _staging ou _recette.');
 return true;
}
let productionValidee=false;
function productionDemandee(env=process.env){
 if(env.KLEAN_COUNTRIES_PRODUCTION!=='1')return false;
 if(env.NODE_ENV!=='production'||env.KLEAN_COUNTRIES_PREPROD==='1')return false;
 let u;try{u=new URL(env.PUBLIC_BASE_URL);}catch{return false;}
 return u.href==='https://qr.oymiketech.com/';
}
function validerActivationProduction(env){if(productionDemandee(env))productionValidee=true;}
const modeRecette=(env=process.env)=>(env.NODE_ENV==='test'&&env.KLEAN_COUNTRIES_TEST==='1')||preproduction(env)||(productionDemandee(env)&&productionValidee);
module.exports={modeRecette,preproduction,productionDemandee,validerActivationProduction};
