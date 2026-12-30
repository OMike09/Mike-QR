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

/** Contenu d'une page : nom de l'établissement, numéro, QR, consigne, URL lisible. */
function pageTable(venue, ligne, numero, {plaquetteSeule=false}={}) {
  const operateurs = [];
  const marge = 56;
  const centre = A4.largeur / 2;

  // Bandeau d'en-tête.
  if(!plaquetteSeule){
    operateurs.push('0.06 0.09 0.16 rg', `${marge} ${A4.hauteur - 96} ${A4.largeur - marge * 2} 3 re f`, '0 0 0 rg');
    operateurs.push('BT /F2 20 Tf 0.06 0.09 0.16 rg', `${marge} ${A4.hauteur - 76} Td (${textePdf(venue.name)}) Tj ET`);
    operateurs.push('BT /F1 11 Tf 0.42 0.45 0.52 rg', `${marge} ${A4.hauteur - 116} Td (${textePdf(ligne.roomService||ligne.kind==='room'?'Demandes pendant le séjour':ligne.kind==='hotel'?'Accueil de l’hôtel':ligne.kind==='public'?'QR public de l’établissement':'Menu et commande à table')}) Tj ET`);
  }

  const libelle = libelleTable(ligne.label, ligne.number);
  const centreTexte=(texte,y,max)=>{
    const taille=Math.min(max,320/(Math.max(1,[...texte].length)*.70));
    const largeur=[...texte].reduce((n,x)=>n+(x===' '?.28:/[iIl]/.test(x)?.29:/[MW]/.test(x)?.83:.59),0)*taille;
    return `BT /F2 ${taille} Tf 1 1 1 rg ${centre-largeur/2} ${y} Td (${textePdf(texte)}) Tj ET`;
  };
  operateurs.push('0 0 0 rg',`${centre-170} 183 340 462 re f`,centreTexte(libelle.toLocaleUpperCase('fr'),616,28));

  // QR : côté 340 points, centré, avec marge silencieuse intégrée (4 modules).
  const cote = 320;
  const origineX = centre - cote / 2;
  const origineY = A4.hauteur - 250 - cote;
  const { modules, taille } = encoder(ligne.url, { niveau: 'H' });
  const margeModules = 4;
  const total = taille + margeModules * 2;
  const module = cote / total;
  const rects = [];
  for (let y = 0; y < taille; y += 1) {
    let debut = null;
    for (let x = 0; x <= taille; x += 1) {
      const sombre = x < taille && modules[y][x];
      if (sombre && debut === null) debut = x;
      if (!sombre && debut !== null) {
        // Un seul rectangle par suite horizontale : fichier léger et tracé plus rapide.
        // Rectangles volontairement soudés : un module noir ne doit jamais laisser de filet
        // blanc entre lui et son voisin, sinon les repères du QR deviennent illisibles.
        const px = origineX + (margeModules + debut) * module;
        const py = origineY + cote - (margeModules + y + 1) * module;
        rects.push(`${px.toFixed(3)} ${py.toFixed(3)} ${(Math.ceil(((x - debut) * module) * 10) / 10).toFixed(1)} `
          + `${(Math.ceil(module * 10) / 10).toFixed(1)} re`);
        debut = null;
      }
    }
  }
  operateurs.push('1 1 1 rg', `${origineX} ${origineY} ${cote} ${cote} re f`); // fond blanc du QR
  // UN SEUL chemin rempli pour tout le QR : des remplissages séparés laisseraient des filets
  // blancs entre modules à l'impression, ce qui rend les repères illisibles.
  operateurs.push('0 0 0 rg', ...rects, 'f');
  // Les trois repères de coin sont redessinés d'un seul tenant : c'est ce que le lecteur
  // reconnaît en premier, il ne doit jamais dépendre de la jointure de petits rectangles.
  const coins = [];
  for (const [cx, cy] of [[0, 0], [taille - 7, 0], [0, taille - 7]]) {
    const px = origineX + (margeModules + cx) * module;
    const py = origineY + cote - (margeModules + cy + 7) * module;
    // Carré plein 7×7...
    coins.push(`${px.toFixed(3)} ${py.toFixed(3)} ${(module * 7).toFixed(3)} ${(module * 7).toFixed(3)} re`);
  }
  operateurs.push('0 0 0 rg', ...coins, 'f');
  const anneaux = [];
  for (const [cx, cy] of [[0, 0], [taille - 7, 0], [0, taille - 7]]) {
    const px = origineX + (margeModules + cx) * module;
    const py = origineY + cote - (margeModules + cy + 7) * module;
    // ... évité au centre (5×5) puis noyau noir 3×3 : le repère devient un anneau net.
    anneaux.push(`${(px + module).toFixed(3)} ${(py + module).toFixed(3)} ${(module * 5).toFixed(3)} ${(module * 5).toFixed(3)} re`);
  }
  operateurs.push('1 1 1 rg', ...anneaux, 'f');
  operateurs.push('0 0 0 rg', ...anneaux.map((_, index) => {
    const [cx, cy] = [[0, 0], [taille - 7, 0], [0, taille - 7]][index];
    const px = origineX + (margeModules + cx) * module;
    const py = origineY + cote - (margeModules + cy + 7) * module;
    return `${(px + module * 2).toFixed(3)} ${(py + module * 2).toFixed(3)} ${(module * 3).toFixed(3)} ${(module * 3).toFixed(3)} re`;
  }), 'f');

  // Consigne + URL (utile si l'appareil photo ne fonctionne pas).
  const [consigne1,consigne2]=consignes(libelle,ligne.kind==='public',venue.ordering_enabled!==false,ligne.roomService?'room':ligne.kind);
  operateurs.push(centreTexte(consigne1,226,23),centreTexte(consigne2,198,23));
  if(ligne.logo){
    const {size,offset,width}=ligne.logo, side=cote*size/width;
    operateurs.push(`q ${side} 0 0 ${side} ${origineX+cote*offset/width} ${origineY+cote-(cote*offset/width)-side} cm /Logo Do Q`);
  }
  if(!plaquetteSeule){
    operateurs.push('BT /F1 10 Tf 0.42 0.45 0.52 rg', `${marge} ${158} Td (${textePdf(ligne.url)}) Tj ET`);
    operateurs.push('BT /F1 9 Tf 0.55 0.58 0.64 rg',
      `${marge} ${marge - 12} Td (${textePdf(`Document généré par Klean Services — ${venue.name} — page ${numero}`)}) Tj ET`);
  }

  return operateurs.join('\n');
}

function pageMultiple(venue, lignes, numero, perPage) {
  // Chaque case reprend la plaquette vectorielle. On centre le motif sans écraser
  // ni la matrice ni sa marge silencieuse, y compris quand la dernière feuille est partielle.
  const colonnes=perPage<=2?1:perPage<=6?2:3;
  const rangs=Math.ceil(perPage/colonnes),marge=26,gap=12;
  const largeur=(A4.largeur-marge*2-gap*(colonnes-1))/colonnes;
  const hauteur=(A4.hauteur-marge*2-gap*(rangs-1))/rangs;
  const echelle=Math.min(largeur/340,hauteur/462);
  return lignes.map((ligne,i)=>{
    const x=marge+(i%colonnes)*(largeur+gap)+(largeur-340*echelle)/2;
    const y=A4.hauteur-marge-(Math.floor(i/colonnes)+1)*hauteur-Math.floor(i/colonnes)*gap+(hauteur-462*echelle)/2;
    const contenu=pageTable(venue,{...ligne,logo:null},numero,{plaquetteSeule:true});
    return `q ${echelle} 0 0 ${echelle} ${x-(A4.largeur/2-170)*echelle} ${y-183*echelle} cm\n${contenu}\nQ`;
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
  const groupes=[];
  for(let i=0;i<lignes.length;i+=perPage)groupes.push(lignes.slice(i,i+perPage));
  groupes.forEach((groupe, index) => {
    const ligne=groupe[0];
    const contenu=perPage===1?pageTable(venue,ligne,index+1):pageMultiple(venue,groupe,index+1,perPage);
    const idContenu = ajouter(`<< /Length ${Buffer.byteLength(contenu, 'latin1')} >>\nstream\n${contenu}\nendstream`);
    const image=perPage===1?ligne.logo:null;
    const masqueId=image?.alpha?ajouter(`<< /Type /XObject /Subtype /Image /Width ${image.size} /Height ${image.size} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${image.alpha.length} >>\nstream\n${image.alpha.toString('latin1')}\nendstream`):null;
    const imageId=image?ajouter(`<< /Type /XObject /Subtype /Image /Width ${image.size} /Height ${image.size} /ColorSpace /DeviceRGB /BitsPerComponent 8 ${masqueId?`/SMask ${masqueId} 0 R`:''} /Filter /FlateDecode /Length ${image.compressed.length} >>\nstream\n${image.compressed.toString('latin1')}\nendstream`):null;
    const idPage = ajouter(`<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 ${A4.largeur} ${A4.hauteur}] `
      + `/Resources << /Font << /F1 ${police1} 0 R /F2 ${police2} 0 R >> ${imageId ? `/XObject << /Logo ${imageId} 0 R >>` : ''} >> /Contents ${idContenu} 0 R >>`);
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
