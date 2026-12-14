'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),{readFileSync}=require('node:fs'),{parseHTML}=require('linkedom'),vm=require('node:vm');
const read=f=>readFileSync('public/'+f,'utf8');
test('Les actualisations gardent les cartes et leurs photos ; le stock reste à jour',()=>{
 const {window,document}=parseHTML('<div id="menu"></div><p id="aucun-resultat"></p>');const src=read('client.js');const p={id:'a',categorieId:'boissons',categorieNom:'Bières',name:'Racine Forte',price:600,available:true,imageUrl:'/a.png',stock:{mode:'exact',message:'40 disponibles'}};const q={...p,id:'b',imageUrl:'/b.png'};const etat={donnees:{categories:[{products:[p,q]}]},recherche:'',panier:new Map()};const ctx=vm.createContext({window,document,etat,$:s=>document.querySelector(s),fcfa:String,changerQuantite(){}});
 for(const [x,y] of [['function produitsAffiches','function afficherCategories'],['function blocProduit','function signalerMenuVide'],['function afficherMenu','function plafond']])vm.runInContext(src.slice(src.indexOf(x),src.indexOf(y)),ctx);
 const render=()=>vm.runInContext('afficherMenu()',ctx);render();const card=document.querySelector('article'),img=card.querySelector('img');a.equal(img.loading,'eager');p.stock.message='39 disponibles';render();a.equal(document.querySelector('article'),card);a.equal(card.querySelector('img'),img);a.equal(card.querySelector('.stock-restant').textContent,'39 disponibles');
 p.imageUrl='/replacement.png';render();a.notEqual(card.querySelector('img'),img);card.querySelector('img').dispatchEvent(new window.Event('error'));a.equal(card.querySelector('.sans-photo').textContent,'Photo indisponible');
 etat.recherche='inexistant';render();a.equal(document.querySelectorAll('article').length,0);
});
test('Les trois espaces masquent la bande du nom et conservent un bouton de navigation',()=>{
 for(const espace of ['espace','equipe','hotellerie']){const {document}=parseHTML(read(espace+'/index.html'));const label=document.querySelector('#nom-etab-mobile'),menu=document.querySelector('#ouvrir-menu');a.equal(label.hidden,true);a.match(label.getAttribute('style'),/display:none/);a.equal(menu.querySelector('svg'),null);a.equal(menu.querySelector('.ks-menu-open').textContent,'Menu');a.equal(menu.getAttribute('aria-controls'),'barre');}
});
