'use strict';

// Planche imprimable : QR vectoriels sur A4, avec libellé et consigne.
// Le PDF est écrit à la main (pas de bibliothèque) : chaque rectangle du QR est un opérateur
// `re f`, donc le tracé reste net à n'importe quel zoom ou à l'impression.
//
// Aucune donnée personnelle : nom de l'établissement, numéro de table, URL publique.

const {consignes}=require('./plaquette');
const { encoder } = require('./encodeur');
const { libelleTable } = require('../tables/libelle');

const A4 = { largeur: 595.28, hauteur: 841.89 }; // points (72 par pouce)

/** Échappe une chaîne pour une chaîne littérale PDF, avec les accents en Latin-1 (WinAnsi). */
function textePdf(valeur) {
  return String(valeur)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/[^\x20-\x7e]/g, (caractere) => {
      const code = caracLatin(caractere);
      return code ? `\\${code.toString(8).padStart(3, '0')}` : '?';
    });
}

function caracLatin(caractere) {
  const table = { 'à': 0xe0, 'â': 0xe2, 'ä': 0xe4, 'ç': 0xe7, 'é': 0xe9, 'è': 0xe8, 'ê': 0xea, 'ë': 0xeb,
    'î': 0xee, 'ï': 0xef, 'ô': 0xf4, 'ö': 0xf6, 'ù': 0xf9, 'û': 0xfb, 'ü': 0xfc, 'ÿ': 0xff,
    'À': 0xc0, 'Â': 0xc2, 'Ç': 0xc7, 'É': 0xc9, 'È': 0xc8, 'Ê': 0xca, 'Ë': 0xcb, 'Î': 0xce, 'Ï': 0xcf,
    'Ô': 0xd4, 'Ö': 0xd6, 'Ù': 0xd9, 'Û': 0xdb, 'Ü': 0xdc, '’': 0x92, '‘': 0x91, '“': 0x93, '”': 0x94,
    '–': 0x96, '—': 0x97, '…': 0x85, '€': 0x80, '°': 0xb0, '·': 0xb7 };
  return table[caractere] || 0;
}

// Géométrie du modèle 03. Dans le PDF, le QR reste vectoriel et seule son image
// de marque, si elle est prévue et lisible, est un objet image transparent.
const CARTE={largeur:340,hauteur:404,bas:81,zoneQr:273};
const origin={x:(A4.largeur-CARTE.largeur)/2,y:198};
const chiffres='0123456789';
const majuscules='ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const minuscules='abcdefghijklmnopqrstuvwxyz';
const largeurs=[{lettres:chiffres,unites:Array(10).fill(556)},
  {lettres:majuscules,unites:[722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611]},
  {lettres:minuscules,unites:[556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500]}];
const coefficients=Object.assign({' ':278,'’':278,"'":238,'-':333,'/':278,'.':278,',':278,':':333,'&':722},
  ...largeurs.map(({lettres,unites})=>Object.fromEntries([...lettres].map((l,i)=>[l,unites[i]]))));
const largeurTexte=t=>[...t.normalize('NFD').replace(/[\u0300-\u036f]/g,'')].reduce((n,c)=>n+(coefficients[c]??556),0)/1000;

function pageTable(venue,ligne,numero,{plaquetteSeule=false,nomLogo='Logo'}={}){
  const {x,y}=origin, {largeur:w,hauteur:h,bas,zoneQr:cote}=CARTE;
  const xQr=x+(w-cote)/2,yQr=y+bas,centre=x+w/2;
  const texteCentre=(texte,ligneY,max)=>{
    const unite=Math.max(.001,largeurTexte(texte)), taille=Math.min(max,(w-32)/unite);
    return `BT /F2 ${taille.toFixed(3)} Tf 1 1 1 rg ${(centre-unite*taille/2).toFixed(3)} ${ligneY} Td (${textePdf(texte)}) Tj ET`;
  };
  const libelle=libelleTable(ligne.label,ligne.number);
  const [a,b]=consignes(libelle,ligne.kind==='public',venue.ordering_enabled!==false,ligne.roomService?'room':ligne.kind);
  const contenu=['0 0 0 rg',`${x} ${y} ${w} ${h} re f`,
    '1 1 1 rg',`${x+9} ${yQr} ${w-18} ${cote} re f`,
    texteCentre(libelle.toLocaleUpperCase('fr'),y+h-33,28),
    texteCentre(a,y+52,26),texteCentre(b,y+22,26)];
  const {modules,taille}=encoder(ligne.url,{niveau:'H'});
  const pas=cote/(taille+8);
  contenu.push('0 0 0 rg');
  for(let j=0;j<taille;j++){
    let debut=-1;
    for(let i=0;i<=taille;i++){
      if(i<taille&&modules[j][i]){if(debut<0)debut=i;}
      else if(debut>=0){
        const px=xQr+(4+debut)*pas,py=yQr+cote-(5+j)*pas;
        contenu.push(`${px.toFixed(4)} ${py.toFixed(4)} ${((i-debut)*pas+.014).toFixed(4)} ${(pas+.014).toFixed(4)} re`);
        debut=-1;
      }
    }
  }
  contenu.push('f');
  if(ligne.logo){
    const {size,offset,width}=ligne.logo,side=cote*size/width;
    contenu.push(`q ${side} 0 0 ${side} ${xQr+cote*offset/width} ${yQr+cote-cote*offset/width-side} cm /${nomLogo} Do Q`);
  }
  if(!plaquetteSeule){
    contenu.push(`BT /F2 18 Tf 0.06 0.09 0.16 rg 56 765 Td (${textePdf(venue.name)}) Tj ET`,
      `BT /F1 10 Tf 0.42 0.45 0.52 rg 56 158 Td (${textePdf(ligne.url)}) Tj ET`,
      `BT /F1 9 Tf 0.55 0.58 0.64 rg 56 44 Td (${textePdf(`Document généré par Klean Services — ${venue.name} — page ${numero}`)}) Tj ET`);
  }
  return contenu.join('\n');
}

function pageMultiple(venue,lignes,numero,perPage){
  const colonnes=perPage<=2?1:perPage<=6?2:3;
  const rangs=Math.ceil(perPage/colonnes),marge=26,gap=12;
  const largeur=(A4.largeur-marge*2-gap*(colonnes-1))/colonnes;
  const hauteur=(A4.hauteur-marge*2-gap*(rangs-1))/rangs;
  const echelle=Math.min(largeur/CARTE.largeur,hauteur/CARTE.hauteur);
  return lignes.map((ligne,i)=>{
    const x=marge+(i%colonnes)*(largeur+gap)+(largeur-CARTE.largeur*echelle)/2;
    const y=A4.hauteur-marge-(Math.floor(i/colonnes)+1)*hauteur-Math.floor(i/colonnes)*gap+(hauteur-CARTE.hauteur*echelle)/2;
    const contenu=pageTable(venue,ligne,numero,{plaquetteSeule:true,nomLogo:`Logo${i}`});
    return `q ${echelle} 0 0 ${echelle} ${x-origin.x*echelle} ${y-origin.y*echelle} cm\n${contenu}\nQ`;
  }).join('\n');
}

function planchePdf(venue, lignes, {perPage=1}={}) {
  if(!Number.isInteger(perPage)||perPage<1||perPage>9)throw RangeError('Nombre de QR par feuille invalide.');
  const objets = [];
  const ajouter = (contenu) => { objets.push(contenu); return objets.length; };

  const catalogue = ajouter(null); // 1
  const pages = ajouter(null); // 2
  const police1 = ajouter('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const police2 = ajouter('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const idsPages = [];
  const groupes=[], images=new Map();
  function ajouterLogo(image){
    const key=`${image.size}:${image.compressed.toString('base64')}:${image.alpha?.toString('base64')||''}`;
    if(images.has(key))return images.get(key);
    const masque=image.alpha?ajouter(`<< /Type /XObject /Subtype /Image /Width ${image.size} /Height ${image.size} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${image.alpha.length} >>\nstream\n${image.alpha.toString('latin1')}\nendstream`):null;
    const id=ajouter(`<< /Type /XObject /Subtype /Image /Width ${image.size} /Height ${image.size} /ColorSpace /DeviceRGB /BitsPerComponent 8 ${masque?`/SMask ${masque} 0 R`:''} /Filter /FlateDecode /Length ${image.compressed.length} >>\nstream\n${image.compressed.toString('latin1')}\nendstream`);
    images.set(key,id);return id;
  }
  for(let i=0;i<lignes.length;i+=perPage)groupes.push(lignes.slice(i,i+perPage));
  groupes.forEach((groupe,index)=>{
    const contenu=perPage===1?pageTable(venue,groupe[0],index+1):pageMultiple(venue,groupe,index+1,perPage);
    const idContenu=ajouter(`<< /Length ${Buffer.byteLength(contenu,'latin1')} >>\nstream\n${contenu}\nendstream`);
    const refs=groupe.flatMap((ligne,i)=>ligne.logo?[`/${perPage===1?'Logo':`Logo${i}`} ${ajouterLogo(ligne.logo)} 0 R`]:[]);
    const idPage = ajouter(`<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 ${A4.largeur} ${A4.hauteur}] `
      + `/Resources << /Font << /F1 ${police1} 0 R /F2 ${police2} 0 R >> ${refs.length?`/XObject << ${refs.join(' ')} >>`:''} >> /Contents ${idContenu} 0 R >>`);
    idsPages.push(idPage);
  });
  objets[catalogue - 1] = `<< /Type /Catalog /Pages ${pages} 0 R >>`;
  objets[pages - 1] = `<< /Type /Pages /Count ${idsPages.length} /Kids [${idsPages.map((id) => `${id} 0 R`).join(' ')}] >>`;

  let pdf = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const decalages = [];
  objets.forEach((objet, index) => {
    decalages.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${index + 1} 0 obj\n${objet}\nendobj\n`;
  });
  const debutTable = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objets.length + 1}\n0000000000 65535 f \n`;
  decalages.forEach((decalage) => { pdf += `${String(decalage).padStart(10, '0')} 00000 n \n`; });
  pdf += `trailer\n<< /Size ${objets.length + 1} /Root ${catalogue} 0 R >>\nstartxref\n${debutTable}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

module.exports = { planchePdf, A4 };
