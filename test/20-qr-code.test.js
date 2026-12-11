'use strict';

// ============================================================================================
// LE QR CODE AFFICHÉ EST-IL VRAIMENT LISIBLE ?
//
// Un QR décoratif — un carré de pixels au hasard — ressemble à un QR mais ne s'ouvre pas. Un
// téléphone ne le lit pas, le client n'a pas de menu, et personne ne comprend pourquoi.
//
// Ce test dessine le QR produit par `public/qr-code.js`, le transforme en image, puis le fait LIRE
// par un décodeur indépendant (`jsqr`, écrit par un tiers). Ce n'est donc pas le code qui se
// valide lui-même : c'est un lecteur extérieur qui dit si le résultat est correct.
// ============================================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

// Le module est un script de navigateur : il s'attend à `window`.
global.window = global.window || {};
require(path.join(__dirname, '..', 'public', 'qr-code.js'));
const QR = global.window.QR;
const jsQR = require('jsqr');
const { PNG } = require('pngjs');

/** Rend la matrice en image nette, puis la décode. */
function lire(texte, { echelle = 8, marge = 4 } = {}) {
  const qr = QR.construire(texte);
  const cote = (qr.taille + marge * 2) * echelle;
  const png = new PNG({ width: cote, height: cote });
  for (let y = 0; y < cote; y += 1) {
    for (let x = 0; x < cote; x += 1) {
      const mx = Math.floor(x / echelle) - marge;
      const my = Math.floor(y / echelle) - marge;
      const noir = mx >= 0 && my >= 0 && mx < qr.taille && my < qr.taille && qr.modules[my][mx];
      const i = (y * cote + x) * 4;
      const v = noir ? 0 : 255;
      png.data[i] = v; png.data[i + 1] = v; png.data[i + 2] = v; png.data[i + 3] = 255;
    }
  }
  const lu = jsQR(new Uint8ClampedArray(png.data), cote, cote);
  return { version: qr.version, taille: qr.taille, contenu: lu ? lu.data : null };
}

test('20.1 — une URL de QR public se relit à l’identique', () => {
  const url = 'https://mikedigital.onrender.com/q/9b4ap42nns';
  const resultat = lire(url);
  assert.equal(resultat.contenu, url, 'un lecteur indépendant retrouve exactement l’URL');
  assert.ok(resultat.version >= 1 && resultat.taille >= 21);
});

test('20.2 — les adresses réellement utilisées par la plateforme passent toutes', () => {
  const adresses = [
    'http://localhost:4000/q/9b4ap42nns',
    'https://mikedigital.onrender.com/q/wmqhectg4y',
    'https://mikedigital.onrender.com/q/wmqhectg4i',
    'https://exemple.test/q/abc234defg?table=12&x=1',
    'http://127.0.0.1:3000/q/zzzzzzzzzz',
  ];
  for (const adresse of adresses) {
    assert.equal(lire(adresse).contenu, adresse, `relu : ${adresse}`);
  }
});

test('20.3 — toutes les tailles utiles (versions 1 à 10) sont correctes', () => {
  // Chaque longueur franchit un palier de version : si une seule structure de blocs est fausse,
  // un de ces cas échoue.
  for (const longueur of [10, 25, 40, 60, 80, 100, 120, 130, 145, 160, 175, 190, 200]) {
    const texte = 'Q'.repeat(longueur);
    const resultat = lire(texte);
    assert.equal(resultat.contenu, texte, `version ${resultat.version} (${longueur} caractères)`);
  }
});

test('20.4 — un contenu accentué est transmis en UTF-8, sans déformation', () => {
  const texte = 'https://mikedigital.onrender.com/q/menu-été-café';
  assert.equal(lire(texte).contenu, texte);
});

test('20.5 — le dessin SVG est complet et sans dépendance externe', () => {
  const svg = QR.svg('https://mikedigital.onrender.com/q/9b4ap42nns', { taille: 240 });
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/, 'SVG autonome');
  assert.ok(!/https?:\/\/(?!www\.w3\.org)/.test(svg), 'aucune ressource distante');
  assert.match(svg, /<path d="M/);
  assert.ok(svg.length > 500, 'le motif est réellement tracé');
});

test('20.6 — un contenu déraisonnable est refusé explicitement, jamais tronqué en silence', () => {
  assert.throws(() => QR.construire('X'.repeat(300)), /trop long/);
});

test('Logo boutique : décodage des PNG et SVG, désactivation et repli automatique', async () => {
  const sharp=require('sharp'), decode=require('jsqr');
  const {encoder}=require('../src/modules/qr/encodeur');
  const {rendreQr}=require('../src/modules/qr/logo');
  const logo=await sharp({create:{width:128,height:64,channels:3,background:'#097354'}}).png().toBuffer();
  for(const url of ['https://qr.oymiketech.com/q/a815363c0c2a19fd','https://qr.oymiketech.com/q/Table01-ab198a3110a210ad']) {
    const opts={pool:{query:async()=>({rows:[{data:logo,qr_logo_enabled:true}]})},venueId:'test',url,matrice:encoder(url,{niveau:'H'}),taillePixels:720};
    for(const format of ['png','svg']){
      const im=await rendreQr({...opts,format});assert.equal(im.logo,true);
      if(format==='svg')assert.match(im.raw.toString(),/data:image\/png;base64/);
      const {data,info}=await sharp(im.raw).resize(280,280).ensureAlpha().raw().toBuffer({resolveWithObject:true});
      assert.equal(decode(new Uint8ClampedArray(data),info.width,info.height)?.data,url);
    }
    assert.equal((await rendreQr({...opts,mode:'simple'})).logo,false);
    assert.equal((await rendreQr({...opts,pool:{query:async()=>({rows:[{data:Buffer.from('corrompu'),qr_logo_enabled:true}]})}})).logo,false);
  }
});
