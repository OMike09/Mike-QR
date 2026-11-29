'use strict';

// Rendu d'une matrice QR : SVG (impression nette, redimensionnable sans perte) et PNG
// (téléchargement). Le PNG est écrit à la main avec `zlib` : pas de dépendance d'image.

const zlib = require('zlib');

/** SVG carré, sans texte, fond blanc plein (le scan est fiable même sur papier teinté). */
function versSvg(qr, { taillePixels = 512, marge = 4, titre = null } = {}) {
  const modules = qr.taille + marge * 2;
  const echelle = taillePixels / modules;
  const rects = [];
  qr.modules.forEach((ligne, y) => {
    ligne.forEach((sombre, x) => {
      if (sombre) rects.push(`<rect x="${(x + marge) * echelle}" y="${(y + marge) * echelle}" width="${echelle}" height="${echelle}"/>`);
    });
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${taillePixels}" height="${taillePixels}"
  viewBox="0 0 ${taillePixels} ${taillePixels}" shape-rendering="crispEdges" role="img" aria-label="${titre ? String(titre).replace(/[<>&"]/g, '') : 'QR code'}">
  <rect width="${taillePixels}" height="${taillePixels}" fill="#ffffff"/>
  <g fill="#000000">${rects.join('')}</g>
</svg>`;
}

/** PNG noir et blanc, 8 bits par pixel (niveaux de gris), marge silencieuse incluse. */
function versPng(qr, { taillePixels = 1024, marge = 4 } = {}) {
  const modules = qr.taille + marge * 2;
  const echelle = Math.floor(taillePixels / modules);
  const cote = modules * echelle;
  const brut = Buffer.alloc((cote + 1) * cote, 255);

  for (let y = 0; y < cote; y += 1) {
    brut[y * (cote + 1)] = 0; // filtre « aucun »
    const moduleY = Math.floor(y / echelle) - marge;
    for (let x = 0; x < cote; x += 1) {
      const moduleX = Math.floor(x / echelle) - marge;
      const sombre = moduleY >= 0 && moduleY < qr.taille && moduleX >= 0 && moduleX < qr.taille
        && qr.modules[moduleY][moduleX];
      if (sombre) brut[y * (cote + 1) + 1 + x] = 0;
    }
  }
  const entete = Buffer.alloc(13);
  entete.writeUInt32BE(cote, 0);
  entete.writeUInt32BE(cote, 4);
  entete[8] = 8; // profondeur
  entete[9] = 0; // niveaux de gris
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    bloc('IHDR', entete),
    bloc('IDAT', zlib.deflateSync(brut, { level: 9 })),
    bloc('IEND', Buffer.alloc(0)),
  ]);
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const octet of buffer) {
    crc ^= octet;
    for (let i = 0; i < 8; i += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function bloc(type, donnees) {
  const longueur = Buffer.alloc(4);
  longueur.writeUInt32BE(donnees.length, 0);
  const corps = Buffer.concat([Buffer.from(type, 'ascii'), donnees]);
  const controle = Buffer.alloc(4);
  controle.writeUInt32BE(crc32(corps), 0);
  return Buffer.concat([longueur, corps, controle]);
}

/**
 * Reconstruit la grille de modules d'un PNG déjà rendu (une grenaille par module).
 * Sert aux outils de vérification : on relit l'image comme le ferait un lecteur.
 */
function lireGrille(buf, tailleModules) {
  const morceaux = [];
  let position = 8; let largeur = 0;
  while (position < buf.length) {
    const longueur = buf.readUInt32BE(position);
    const type = buf.toString('ascii', position + 4, position + 8);
    const donnees = buf.subarray(position + 8, position + 8 + longueur);
    if (type === 'IHDR') largeur = donnees.readUInt32BE(0);
    if (type === 'IDAT') morceaux.push(donnees);
    position += 12 + longueur;
  }
  const brut = zlib.inflateSync(Buffer.concat(morceaux));
  const module = Math.floor(largeur / (tailleModules + 8));
  const grille = [];
  for (let y = 0; y < tailleModules; y += 1) {
    const ligne = [];
    for (let x = 0; x < tailleModules; x += 1) {
      const px = (4 * module + y * module + Math.floor(module / 2)) * (largeur + 1) + 4 * module + x * module + Math.floor(module / 2) + 1;
      ligne.push(brut[px] < 128);
    }
    grille.push(ligne);
  }
  return grille;
}

module.exports = { versSvg, versPng, crc32, lireGrille };
