'use strict';
const {test}=require('node:test'),A=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
test('Ajout en série : 20 et 0 sont suivis, vide conserve le comportement actuel, refus modifiable',async()=>{
 const s=fs.readFileSync(require('node:path').join(__dirname,'../public/espace/vues.js'),'utf8');
 const a=s.indexOf("    conteneur.querySelector('#ajout-serie')"),b=s.indexOf('    window.SuiviVue',a);let ouvrir,options,envoye;
 const conteneur={querySelector:()=>({addEventListener:(type,fn)=>{ouvrir=fn;}})};
 const modale=o=>{options=o;return {dialogue:{addEventListener(){},querySelector(){return {addEventListener(){}};}}};};
 const rangee=(nom,q,photo)=>{const champs={'[data-nom]':{value:nom},'[data-prix]':{value:'500'},'[data-categorie]':{value:'ct'},'[data-quantite]':{value:q,validity:{badInput:false}},'[data-series-gallery]':{textContent:'Image choisie'}};Object.assign(champs,{'[data-suivi]':{value:'auto'},'[data-description]':{value:'Bien frais'},'[data-mode]':{value:'direct'},'[data-visible-menu]':{checked:true},'[data-stock-visible]':{checked:false},'[data-seuil-faible]':{value:'5',validity:{}},'[data-seuil-critique]':{value:'2',validity:{}},'[data-msg-faible]':{value:'Stock bas'},'[data-msg-critique]':{value:''},'[data-msg-epuise]':{value:'Épuisé'},'[data-details-serie]':{open:true}});return {dataset:{galleryId:photo},querySelector:k=>champs[k],querySelectorAll:()=>Object.values(champs).slice(0,4)};};
 const rows=[rangee('Bissap','20','photo'),rangee('Eau','0'),rangee('Café',''),rangee('Jus','-1','autre')];
 const bilan={innerHTML:''}, API={post:async(url,data)=>{envoye=JSON.parse(JSON.stringify(data));return {crees:[1,2,3],refuses:[{ligne:4,nom:'Jus',message:'Quantité invalide'}]};}};
 vm.runInNewContext(s.slice(a,b),{conteneur,modale,API,categoriesActives:[],echapper:v=>v}); ouvrir();
 A.match(options.corps,/Quantité disponible/);
 await options.actions[1].auClic({dialogue:{querySelectorAll:()=>rows,querySelector:()=>bilan}});
 A.deepEqual(envoye.produits.map(p=>[p.stockQuantity,p.trackStock]),[['20',true],['0',true],[undefined,false],['-1',true]]);
 A.equal(envoye.produits[0].description,'Bien frais'); A.equal(envoye.produits[0].serviceMode,'direct'); A.equal(envoye.produits[0].stockVisible,false); A.equal(envoye.produits[0].seuilFaible,'5'); A.equal(envoye.produits[0].seuilCritique,'2'); A.equal(envoye.produits[0].messageFaible,'Stock bas'); A.equal(envoye.produits[0].messageEpuise,'Épuisé');
 A.equal(envoye.produits[0].galleryEntryId,'photo'); A.equal(rows[0].dataset.galleryId,undefined);
 A.equal(rows[3].querySelector('[data-quantite]').value,'-1'); A.match(bilan.innerHTML,/Ligne 4/);
});
