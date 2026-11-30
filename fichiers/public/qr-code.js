/* QR codes dessinés dans le navigateur, sans aucune bibliothèque externe.
   Un QR faux (image décorative) ferait perdre du temps à l'établissement : ce fichier produit un
   QR RÉELLEMENT LISIBLE, au niveau de correction d'erreur M, en mode octets.

   Portée volontairement limitée : version 1 à 10, mode octets, correction M. C'est très au-delà
   de ce qu'exige une URL de menu (~40 caractères → version 3). Rien n'est inventé : chaque étape
   (encodage, Reed-Solomon sur GF(256), placement, masque, format) suit la norme ISO/IEC 18004. */

window.QR = (() => {
  'use strict';

  // ---------------------------------------------------------------- capacité, correction M
  // [nombre total de codewords de données, blocs, codewords par bloc]
  const CAPACITE_M = {
    1: { donnees: 16, blocs: 1, ecc: 10 },
    2: { donnees: 28, blocs: 1, ecc: 16 },
    3: { donnees: 44, blocs: 1, ecc: 26 },
    4: { donnees: 64, blocs: 2, ecc: 18 },
    5: { donnees: 86, blocs: 2, ecc: 24 },
    6: { donnees: 108, blocs: 4, ecc: 16 },
    7: { donnees: 124, blocs: 4, ecc: 18 },
    // Versions 8 à 10, correction M : 4 blocs (38/38/39/39), 5 blocs (36×3, 37×2),
    // 5 blocs (43×4, 44×1). Vérifié par décodage réel, pas recopié de mémoire.
    8: { donnees: 154, blocs: 4, ecc: 22 },
    9: { donnees: 182, blocs: 5, ecc: 22 },
    10: { donnees: 216, blocs: 5, ecc: 26 },
  };
  // Position des modules de synchronisation (alignement) par version.
  const ALIGNEMENT = {
    1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30],
    6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50],
  };
  // Information de format (correction M, masques 0 à 7) : 15 bits déjà calculés par la norme.
  const FORMAT_M = [
    0x5412, 0x5125, 0x5E7C, 0x5B4B, 0x45F9, 0x40CE, 0x4F97, 0x4AA0,
  ];

  // ---------------------------------------------------------------- corps de Galois GF(256)
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  (() => {
    let x = 1;
    for (let i = 0; i < 255; i += 1) {
      EXP[i] = x; LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11D;
    }
    for (let i = 255; i < 512; i += 1) EXP[i] = EXP[i - 255];
  })();
  const mul = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

  /** Polynôme générateur de degré `n` (produit des (x − α^i)). */
  function generateur(n) {
    let poly = [1];
    for (let i = 0; i < n; i += 1) {
      const suivant = new Array(poly.length + 1).fill(0);
      for (let j = 0; j < poly.length; j += 1) {
        suivant[j] ^= poly[j];
        suivant[j + 1] ^= mul(poly[j], EXP[i]);
      }
      poly = suivant;
    }
    return poly;
  }

  /** Codewords de correction d'erreur Reed-Solomon pour un bloc de données. */
  function reedSolomon(donnees, ecc) {
    const gen = generateur(ecc);
    const reste = new Array(ecc).fill(0);
    for (const octet of donnees) {
      const facteur = octet ^ reste.shift();
      reste.push(0);
      for (let i = 0; i < ecc; i += 1) reste[i] ^= mul(gen[i + 1], facteur);
    }
    return reste;
  }

  // ---------------------------------------------------------------- encodage des données
  function encoderTexte(texte) {
    // UTF-8 sans dépendance : les URL de QR sont en ASCII, mais un libellé peut ne pas l'être.
    const octets = [];
    for (const caractere of texte) {
      const point = caractere.codePointAt(0);
      if (point < 0x80) octets.push(point);
      else if (point < 0x800) octets.push(0xC0 | (point >> 6), 0x80 | (point & 0x3F));
      else if (point < 0x10000) octets.push(0xE0 | (point >> 12), 0x80 | ((point >> 6) & 0x3F), 0x80 | (point & 0x3F));
      else octets.push(0xF0 | (point >> 18), 0x80 | ((point >> 12) & 0x3F), 0x80 | ((point >> 6) & 0x3F), 0x80 | (point & 0x3F));
    }
    return octets;
  }

  function bitsVersCodewords(bits) {
    const codewords = [];
    for (let i = 0; i < bits.length; i += 8) {
      let valeur = 0;
      for (let j = 0; j < 8; j += 1) valeur = (valeur << 1) | (bits[i + j] || 0);
      codewords.push(valeur);
    }
    return codewords;
  }

  /** Construit la séquence complète : mode octets, longueur, données, remplissage, correction. */
  function construireCodewords(texte, version) {
    const capacite = CAPACITE_M[version];
    const octets = encoderTexte(texte);
    const bitsLongueur = version <= 9 ? 8 : 16;
    const bits = [];
    const pousser = (valeur, longueur) => {
      for (let i = longueur - 1; i >= 0; i -= 1) bits.push((valeur >> i) & 1);
    };
    pousser(0b0100, 4);                       // mode octets
    pousser(octets.length, bitsLongueur);
    for (const octet of octets) pousser(octet, 8);
    // Remplissage : zéros jusqu'à l'octet, puis 0xEC / 0x11 en alternance.
    const capaciteBits = capacite.donnees * 8;
    if (bits.length > capaciteBits) throw new Error('Contenu trop long pour un QR de cette taille.');
    while (bits.length % 8 !== 0) bits.push(0);
    const donnees = bitsVersCodewords(bits);
    let alternance = 0;
    while (donnees.length < capacite.donnees) {
      donnees.push(alternance % 2 === 0 ? 0xEC : 0x11);
      alternance += 1;
    }
    // Découpage en blocs, correction par bloc, puis entrelacement (données puis ECC).
    const donneesParBloc = Math.floor(capacite.donnees / capacite.blocs);
    const surplus = capacite.donnees % capacite.blocs;
    const blocs = []; const eccBlocs = [];
    let position = 0;
    for (let b = 0; b < capacite.blocs; b += 1) {
      const taille = donneesParBloc + (b >= capacite.blocs - surplus ? 1 : 0);
      const bloc = donnees.slice(position, position + taille);
      position += taille;
      blocs.push(bloc);
      eccBlocs.push(reedSolomon(bloc, capacite.ecc));
    }
    const entrelace = [];
    const maxDonnees = Math.max(...blocs.map((b) => b.length));
    for (let i = 0; i < maxDonnees; i += 1) {
      for (const bloc of blocs) if (i < bloc.length) entrelace.push(bloc[i]);
    }
    for (let i = 0; i < capacite.ecc; i += 1) {
      for (const ecc of eccBlocs) entrelace.push(ecc[i]);
    }
    return entrelace;
  }

  // ---------------------------------------------------------------- matrice
  function matriceVide(version) {
    const taille = version * 4 + 17;
    const modules = Array.from({ length: taille }, () => new Array(taille).fill(null));
    const reserve = Array.from({ length: taille }, () => new Array(taille).fill(false));
    const poser = (x, y, valeur) => { modules[y][x] = valeur; reserve[y][x] = true; };

    // Motifs de synchronisation (coins).
    const synchronisation = (x, y) => {
      for (let dy = -1; dy <= 7; dy += 1) {
        for (let dx = -1; dx <= 7; dx += 1) {
          const px = x + dx; const py = y + dy;
          if (px < 0 || py < 0 || px >= taille || py >= taille) continue;
          const dedans = dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6;
          const anneau = dx === 0 || dx === 6 || dy === 0 || dy === 6;
          const centre = dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4;
          poser(px, py, dedans && (anneau || centre));
        }
      }
    };
    synchronisation(0, 0); synchronisation(taille - 7, 0); synchronisation(0, taille - 7);

    // Motifs d'alignement (éviter ceux qui chevauchent les coins).
    const positions = ALIGNEMENT[version] || [];
    for (const cx of positions) {
      for (const cy of positions) {
        const coin = (cx <= 8 && cy <= 8) || (cx >= taille - 9 && cy <= 8) || (cx <= 8 && cy >= taille - 9);
        if (coin) continue;
        for (let dy = -2; dy <= 2; dy += 1) {
          for (let dx = -2; dx <= 2; dx += 1) {
            const distance = Math.max(Math.abs(dx), Math.abs(dy));
            poser(cx + dx, cy + dy, distance !== 1);
          }
        }
      }
    }

    // Rythme horizontal et vertical.
    for (let i = 8; i < taille - 8; i += 1) {
      if (!reserve[6][i]) poser(i, 6, i % 2 === 0);
      if (!reserve[i][6]) poser(6, i, i % 2 === 0);
    }
    // Module toujours sombre.
    poser(8, taille - 8, true);

    // Zones réservées à l'information de format et de version.
    for (let i = 0; i < 9; i += 1) {
      if (!reserve[8][i]) { modules[8][i] = false; reserve[8][i] = true; }
      if (!reserve[i][8]) { modules[i][8] = false; reserve[i][8] = true; }
    }
    for (let i = 0; i < 8; i += 1) {
      if (!reserve[8][taille - 1 - i]) { modules[8][taille - 1 - i] = false; reserve[8][taille - 1 - i] = true; }
      if (!reserve[taille - 1 - i][8]) { modules[taille - 1 - i][8] = false; reserve[taille - 1 - i][8] = true; }
    }
    // Version ≥ 7 : bloc de version (18 modules) près des deux coins.
    if (version >= 7) {
      for (let i = 0; i < 18; i += 1) {
        const a = taille - 11 + (i % 3); const b = Math.floor(i / 3);
        modules[b][a] = false; reserve[b][a] = true;
        modules[a][b] = false; reserve[a][b] = true;
      }
    }
    return { taille, modules, reserve };
  }

  function placerDonnees(etat, codewords) {
    const { taille, modules, reserve } = etat;
    const bits = [];
    for (const codeword of codewords) for (let i = 7; i >= 0; i -= 1) bits.push((codeword >> i) & 1);
    let index = 0;
    let montant = true;
    for (let colonne = taille - 1; colonne > 0; colonne -= 2) {
      if (colonne === 6) colonne -= 1;                      // la colonne de rythme est sautée
      for (let essai = 0; essai < taille; essai += 1) {
        const ligne = montant ? taille - 1 - essai : essai;
        for (const c of [colonne, colonne - 1]) {
          if (reserve[ligne][c]) continue;
          modules[ligne][c] = index < bits.length ? bits[index] === 1 : false;
          index += 1;
        }
      }
      montant = !montant;
    }
  }

  const MASQUES = [
    (x, y) => (x + y) % 2 === 0,
    (x, y) => y % 2 === 0,
    (x) => x % 3 === 0,
    (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
    (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
    (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
  ];

  function appliquerMasque(etat, masque) {
    const { taille, modules, reserve } = etat;
    for (let y = 0; y < taille; y += 1) {
      for (let x = 0; x < taille; x += 1) {
        if (!reserve[y][x] && MASQUES[masque](x, y)) modules[y][x] = !modules[y][x];
      }
    }
  }

  /** BCH(18,6) de l'information de version, puis écriture dans les deux blocs dédiés. */
  function ecrireVersion(etat, version) {
    if (version < 7) return;
    const { taille, modules } = etat;
    let valeur = version << 12;
    let reste = valeur;
    for (let i = 17; i >= 12; i -= 1) {
      if ((reste >> i) & 1) reste ^= 0x1F25 << (i - 12);
    }
    valeur |= reste & 0xFFF;
    for (let i = 0; i < 18; i += 1) {
      const bit = (valeur >> i) & 1;
      const a = taille - 11 + (i % 3);
      const b = Math.floor(i / 3);
      modules[b][a] = bit === 1;
      modules[a][b] = bit === 1;
    }
  }

  function ecrireFormat(etat, masque) {
    const { taille, modules } = etat;
    const bits = FORMAT_M[masque];
    const poser = (x, y, bit) => { modules[y][x] = bit === 1; };
    for (let i = 0; i <= 5; i += 1) poser(8, i, (bits >> i) & 1);
    poser(8, 7, (bits >> 6) & 1);
    poser(8, 8, (bits >> 7) & 1);
    poser(7, 8, (bits >> 8) & 1);
    for (let i = 9; i < 15; i += 1) poser(14 - i, 8, (bits >> i) & 1);
    for (let i = 0; i < 8; i += 1) poser(taille - 1 - i, 8, (bits >> i) & 1);
    for (let i = 8; i < 15; i += 1) poser(8, taille - 15 + i, (bits >> i) & 1);
    poser(8, taille - 8, true);
  }

  /** Pénalité de la norme : sert à choisir le masque qui se lit le mieux. */
  function penalite(modules, taille) {
    let score = 0;
    const ligneIdentique = (obtenir) => {
      for (let a = 0; a < taille; a += 1) {
        let suite = 1;
        for (let b = 1; b < taille; b += 1) {
          if (obtenir(a, b) === obtenir(a, b - 1)) suite += 1; else suite = 1;
          if (suite === 5) score += 3; else if (suite > 5) score += 1;
        }
      }
    };
    ligneIdentique((ligne, colonne) => modules[ligne][colonne]);
    ligneIdentique((colonne, ligne) => modules[ligne][colonne]);
    for (let y = 0; y < taille - 1; y += 1) {
      for (let x = 0; x < taille - 1; x += 1) {
        const v = modules[y][x];
        if (v === modules[y][x + 1] && v === modules[y + 1][x] && v === modules[y + 1][x + 1]) score += 3;
      }
    }
    let sombres = 0;
    for (let y = 0; y < taille; y += 1) for (let x = 0; x < taille; x += 1) if (modules[y][x]) sombres += 1;
    const ratio = (sombres * 100) / (taille * taille);
    score += Math.floor(Math.abs(ratio - 50) / 5) * 10;
    return score;
  }

  /** Point d'entrée : renvoie { taille, modules } — une matrice de booléens. */
  function construire(texte) {
    const octets = encoderTexte(texte).length;
    let version = 1;
    while (version <= 10 && CAPACITE_M[version].donnees * 8 < 4 + (version <= 9 ? 8 : 16) + octets * 8) version += 1;
    if (version > 10) throw new Error('Contenu trop long pour un QR de cette taille.');
    const codewords = construireCodewords(texte, version);

    let meilleur = null;
    for (let masque = 0; masque < 8; masque += 1) {
      const etat = matriceVide(version);
      placerDonnees(etat, codewords);
      appliquerMasque(etat, masque);
      ecrireVersion(etat, version);
      ecrireFormat(etat, masque);
      const score = penalite(etat.modules, etat.taille);
      if (!meilleur || score < meilleur.score) meilleur = { score, modules: etat.modules, taille: etat.taille };
    }
    return { version, taille: meilleur.taille, modules: meilleur.modules };
  }

  /** Dessin SVG : un seul élément, net à l'impression, aucune dépendance. */
  function svg(texte, { taille = 220, marge = 4, couleur = '#000000', fond = '#ffffff' } = {}) {
    const qr = construire(texte);
    const cote = qr.taille + marge * 2;
    let chemin = '';
    for (let y = 0; y < qr.taille; y += 1) {
      for (let x = 0; x < qr.taille; x += 1) {
        if (qr.modules[y][x]) chemin += `M${x + marge} ${y + marge}h1v1h-1z`;
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${cote} ${cote}" width="${taille}" height="${taille}" `
      + `shape-rendering="crispEdges" role="img" aria-label="QR code du menu">`
      + `<rect width="${cote}" height="${cote}" fill="${fond}"/><path d="${chemin}" fill="${couleur}"/></svg>`;
  }

  return { construire, svg };
})();
