'use strict';

// Générateur de QR codes — implémentation complète, sans dépendance externe.
//
// Pourquoi ne pas ajouter de bibliothèque : l'application ne dépend que de `pg` et `bcryptjs`.
// Ce module produit exactement ce qu'il faut pour imprimer des QR de table :
//   • encodage octet (UTF-8), niveaux de correction L/M/Q/H ;
//   • versions 1 à 10 (jusqu'à 271 octets en niveau H), largement au-delà d'une URL de 40 caractères ;
//   • masquage choisi par les quatre pénalités standard, donc un QR propre et lisible à l'impression.
// Il renvoie une matrice de modules (true = noir). Le rendu (SVG, PNG) est fait ailleurs.

// Structure des blocs (ECC par version et niveau) : [nb blocs, codets données par bloc] × 2 groupes.
const BLOCS = {
  1: { L: [[1, 19]], M: [[1, 16]], Q: [[1, 13]], H: [[1, 9]] },
  2: { L: [[1, 34]], M: [[1, 28]], Q: [[1, 22]], H: [[1, 16]] },
  3: { L: [[1, 55]], M: [[1, 44]], Q: [[2, 17]], H: [[2, 13]] },
  4: { L: [[1, 80]], M: [[2, 32]], Q: [[2, 24]], H: [[4, 9]] },
  5: { L: [[1, 108]], M: [[2, 43]], Q: [[2, 15], [2, 16]], H: [[2, 11], [2, 12]] },
  6: { L: [[2, 68]], M: [[4, 27]], Q: [[4, 19]], H: [[4, 15]] },
  7: { L: [[2, 78]], M: [[4, 31]], Q: [[2, 14], [4, 15]], H: [[4, 13], [1, 14]] },
  8: { L: [[2, 97]], M: [[2, 38], [2, 39]], Q: [[4, 18], [2, 19]], H: [[4, 14], [2, 15]] },
  9: { L: [[2, 116]], M: [[3, 36], [2, 37]], Q: [[4, 16], [4, 17]], H: [[4, 12], [4, 13]] },
  10: { L: [[2, 68], [2, 69]], M: [[4, 43], [1, 44]], Q: [[6, 19], [2, 20]], H: [[6, 15], [2, 16]] },
};

const ECC_PAR_BLOC = { 1: { L: 7, M: 10, Q: 13, H: 17 }, 2: { L: 10, M: 16, Q: 22, H: 28 }, 3: { L: 15, M: 26, Q: 18, H: 22 },
  4: { L: 20, M: 18, Q: 26, H: 16 }, 5: { L: 26, M: 24, Q: 18, H: 22 }, 6: { L: 18, M: 16, Q: 24, H: 28 },
  7: { L: 20, M: 18, Q: 18, H: 26 }, 8: { L: 24, M: 22, Q: 22, H: 26 }, 9: { L: 30, M: 22, Q: 20, H: 24 },
  10: { L: 18, M: 26, Q: 24, H: 28 } };

const POSITIONS_ALIGNEMENT = {
  1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34],
  7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50],
};

const NIVEAUX = ['L', 'M', 'Q', 'H'];
const BITS_NIVEAU = { L: 1, M: 0, Q: 3, H: 2 };

// ---------------------------------------------------------------- Galois (correction d'erreurs)
function gfMul(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i -= 1) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z & 0xff;
}

function gfDiviseur(degre) {
  const resultat = new Array(degre).fill(0);
  resultat[degre - 1] = 1;
  let racine = 1;
  for (let i = 0; i < degre; i += 1) {
    for (let j = 0; j < resultat.length; j += 1) {
      resultat[j] = gfMul(resultat[j], racine);
      if (j + 1 < resultat.length) resultat[j] ^= resultat[j + 1];
    }
    racine = gfMul(racine, 0x02);
  }
  return resultat;
}

function gfReste(donnees, diviseur) {
  const reste = new Array(diviseur.length).fill(0);
  for (const octet of donnees) {
    const facteur = octet ^ reste.shift();
    reste.push(0);
    diviseur.forEach((coef, i) => { reste[i] ^= gfMul(coef, facteur); });
  }
  return reste;
}

// ---------------------------------------------------------------- bitstream
class Flux {
  constructor() { this.bits = []; }
  ajouter(valeur, longueur) {
    for (let i = longueur - 1; i >= 0; i -= 1) this.bits.push((valeur >>> i) & 1);
  }
}

/** Codets totaux (données + correction) : ce que la zone de données doit contenir au bit près. */
function codetsTotaux(version, niveau) {
  const groupes = BLOCS[version][niveau];
  const blocs = groupes.reduce((somme, [nombre]) => somme + nombre, 0);
  return codetsDonnees(version, niveau) + blocs * ECC_PAR_BLOC[version][niveau];
}

/** Nombre de codets de données (octets) disponibles pour la version et le niveau. */
function codetsDonnees(version, niveau) {
  return BLOCS[version][niveau].reduce((somme, [nombre, taille]) => somme + nombre * taille, 0);
}

/** Capacité utile en octets de contenu : les codets moins l'en-tête (mode 4 bits + compteur). */
function capaciteUtile(version, niveau) {
  const bitsEnTete = 4 + (version <= 9 ? 8 : 16);
  return Math.max(0, Math.floor((codetsDonnees(version, niveau) * 8 - bitsEnTete) / 8));
}

/** Bits de bourrage en fin de zone de données (versions 2 à 6 uniquement). */
const BOURRAGE = { 2: 7, 3: 7, 4: 7, 5: 7, 6: 7 };

function choisirVersion(taille, niveau) {
  for (let v = 1; v <= 10; v += 1) {
    if (capaciteUtile(v, niveau) >= taille && modulesDonnees(v) >= codetsDonnees(v, niveau) * 8 + (BOURRAGE[v] || 0)) return v;
  }
  throw new Error('URL trop longue pour un QR de version 10 (maximum 122 octets en niveau H).');
}

function donneesCodees(octets, version, niveau) {
  const flux = new Flux();
  flux.ajouter(0b0100, 4); // mode octet
  flux.ajouter(octets.length, version <= 9 ? 8 : 16);
  for (const octet of octets) flux.ajouter(octet, 8);
  const capacite = codetsDonnees(version, niveau) * 8;
  flux.ajouter(0, Math.min(4, capacite - flux.bits.length)); // terminateur
  while (flux.bits.length % 8 !== 0) flux.bits.push(0);
  const remplissage = [0xec, 0x11];
  for (let i = 0; flux.bits.length < capacite; i += 1) flux.ajouter(remplissage[i % 2], 8);
  const sortie = [];
  for (let i = 0; i < flux.bits.length; i += 8) {
    let octet = 0;
    for (let j = 0; j < 8; j += 1) octet = (octet << 1) | flux.bits[i + j];
    sortie.push(octet);
  }
  return sortie;
}

/** Découpe en blocs, calcule la correction d'erreurs et entrelace (ordre imposé par la norme). */
function avecCorrection(donnees, version, niveau) {
  const groupes = BLOCS[version][niveau];
  const ecc = ECC_PAR_BLOC[version][niveau];
  const diviseur = gfDiviseur(ecc);
  const blocs = [];
  let position = 0;
  for (const [nombre, taille] of groupes) {
    for (let i = 0; i < nombre; i += 1) {
      const morceau = donnees.slice(position, position + taille);
      position += taille;
      blocs.push({ donnees: morceau, ecc: gfReste(morceau, diviseur) });
    }
  }
  const resultat = [];
  const maximum = Math.max(...blocs.map((b) => b.donnees.length));
  for (let i = 0; i < maximum; i += 1) for (const bloc of blocs) if (i < bloc.donnees.length) resultat.push(bloc.donnees[i]);
  for (let i = 0; i < ecc; i += 1) for (const bloc of blocs) resultat.push(bloc.ecc[i]);
  return resultat;
}

// ---------------------------------------------------------------- matrice
function tailleModules(version) { return version * 4 + 17; }

function positionnement(taille, version) {
  const m = Array.from({ length: taille }, () => new Array(taille).fill(null));
  const poser = (x, y, sombre) => { if (x >= 0 && y >= 0 && x < taille && y < taille) m[y][x] = sombre; };

  // Motifs de repérage (coins) + séparateurs.
  for (const [cx, cy] of [[3, 3], [taille - 4, 3], [3, taille - 4]]) {
    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        const distance = Math.max(Math.abs(dx), Math.abs(dy));
        poser(cx + dx, cy + dy, distance !== 2 && distance !== 4);
      }
    }
  }
  // Motifs d'alignement.
  const positions = POSITIONS_ALIGNEMENT[version];
  for (const y of positions) {
    for (const x of positions) {
      if ((x === 6 && y === 6) || (x === 6 && y === taille - 7) || (x === taille - 7 && y === 6)) continue;
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) poser(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }
  }
  // Synchronisation (ligne et colonne de modules alternés).
  for (let i = 8; i < taille - 8; i += 1) {
    m[6][i] = i % 2 === 0; m[i][6] = i % 2 === 0;
  }
  return m;
}

/**
 * Zones NON porteuses de données : tout ce qui a déjà été dessiné (repères, séparateurs,
 * synchronisation, alignement) + les zones de format et de version. Oublier la synchronisation
 * décale tous les bits suivants : c'est le défaut classique à ne pas reproduire.
 */
function reservés(matrice, version) {
  const taille = matrice.length;
  const r = matrice.map((ligne) => ligne.map((cellule) => cellule !== null));
  const reserver = (x, y) => { if (x >= 0 && y >= 0 && x < taille && y < taille) r[y][x] = true; };
  for (let i = 0; i <= 8; i += 1) { reserver(8, i); reserver(i, 8); }
  for (let i = 0; i < 8; i += 1) { reserver(taille - 1 - i, 8); reserver(8, taille - 1 - i); }
  if (version >= 7) {
    for (let i = 0; i < 6; i += 1) {
      for (let j = 0; j < 3; j += 1) { reserver(taille - 11 + j, i); reserver(i, taille - 11 + j); }
    }
  }
  return r;
}

/**
 * Informations de version (versions 7+), écrites dans les deux blocs de 3×6, hors du chemin
 * des données : il faut les poser AVANT de remplir la matrice.
 */
function poserVersion(matrice, version) {
  const taille = matrice.length;
  const bits = bitsVersion(version);
  for (let i = 0; i < 18; i += 1) {
    const sombre = ((bits >>> i) & 1) === 1;
    const a = taille - 11 + (i % 3);
    const b = Math.floor(i / 3);
    matrice[b][a] = sombre; matrice[a][b] = sombre;
  }
}

const MASQUES = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x, y) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function bitsFormat(niveau, masque) {
  const donnees = (BITS_NIVEAU[niveau] << 3) | masque; // 5 bits : niveau + masque
  return ((donnees << 10) | bch(donnees, 5, 0x537)) ^ 0x5412; // masque 0x5412 imposé
}

function bitsVersion(version) {
  return (version << 12) | bch(version, 6, 0x1f25);
}

/**
 * Nombre de modules disponibles pour les données (hors repères, format, version, alignement,
 * synchronisation). Sert à vérifier la cohérence avant de dessiner : une zone de données de
 * taille inattendue produirait un QR illisible.
 */
function modulesDonnees(version) {
  const taille = tailleModules(version);
  const m = positionnement(taille, version);
  if (version >= 7) poserVersion(m, version);
  return reservés(m, version).flat().filter((v) => !v).length;
}

/**
 * Reste de la division polynomiale (codes BCH 15,5 et 18,6), calculé bit à bit.
 * `largeur` = nombre de bits de données, `polynome` = générateur (0x537 ou 0x1f25).
 */
function bch(donnees, largeur, polynome) {
  const degre = 10; // 10 bits de contrôle pour le format (15,5) comme pour la version (18,6)
  let reste = donnees << degre;
  for (let i = largeur - 1; i >= 0; i -= 1) {
    if ((reste >>> (degre + i)) & 1) reste ^= polynome << i;
  }
  return reste & ((1 << degre) - 1);
}

function dessiner(donnees, version, niveau, indexMasque) {
  const masque = MASQUES[indexMasque];
  const taille = tailleModules(version);
  const m = positionnement(taille, version);
  if (version >= 7) poserVersion(m, version);
  const reserve = reservés(m, version);
  // Les versions 2 à 6 comportent 7 bits de bourrage en fin de zone de données : on les tolère.
  const libres = reserve.flat().filter((v) => !v).length;
  const reste = BOURRAGE[version] || 0;
  const attendu = codetsTotaux(version, niveau) * 8 + reste;
  if (libres !== attendu) {
    throw new Error(`QR incohérent : ${libres} modules de données pour ${attendu} attendus (version ${version}, niveau ${niveau}).`);
  }

  // Données en zigzag depuis le coin bas-droit.
  let i = 0;
  for (let droite = taille - 1; droite >= 1; droite -= 2) {
    if (droite === 6) droite = 5; // la colonne de synchronisation est sautée
    for (let vert = 0; vert < taille; vert += 1) {
      for (let j = 0; j < 2; j += 1) {
        const x = droite - j;
        const y = ((droite + 1) & 2) === 0 ? taille - 1 - vert : vert;
        if (reserve[y][x]) continue;
        const bit = i < donnees.length * 8 ? (donnees[i >>> 3] >>> (7 - (i & 7))) & 1 : 0;
        i += 1;
        m[y][x] = bit === 1;
        if (masque(x, y)) m[y][x] = !m[y][x];
      }
    }
  }

  // Informations de format (niveau + masque), 15 bits copiés aux DEUX endroits imposés :
  // bits 0-5 sous le repère haut-gauche, 6-7 de part et d'autre, 8-14 longeant les bords.
  const format = bitsFormat(niveau, indexMasque);
  const bitFormat = (i) => ((format >>> i) & 1) === 1;
  for (let i = 0; i < 6; i += 1) m[i][8] = bitFormat(i);
  m[7][8] = bitFormat(6);
  m[8][8] = bitFormat(7);
  m[8][7] = bitFormat(8);
  for (let i = 9; i < 15; i += 1) m[8][14 - i] = bitFormat(i);
  for (let i = 0; i < 8; i += 1) m[8][taille - 1 - i] = bitFormat(i);
  for (let i = 8; i < 15; i += 1) m[taille - 15 + i][8] = bitFormat(i);
  m[taille - 8][8] = true; // module noir imposé par la norme

  return m;
}

function penalites(m) {
  const taille = m.length;
  let score = 0;
  const lignes = [...m, ...m[0].map((_, x) => m.map((ligne) => ligne[x]))];
  for (const ligne of lignes) {
    let serie = 1;
    for (let i = 1; i <= taille; i += 1) {
      if (i < taille && ligne[i] === ligne[i - 1]) serie += 1;
      else { if (serie >= 5) score += 3 + (serie - 5); serie = 1; }
    }
    for (let i = 0; i + 10 < taille; i += 1) {
      const motif = ligne.slice(i, i + 11).map((v) => (v ? 1 : 0)).join('');
      if (motif === '10111010000' || motif === '00001011101') score += 40;
    }
  }
  for (let y = 0; y < taille - 1; y += 1) {
    for (let x = 0; x < taille - 1; x += 1) {
      const v = m[y][x];
      if (v === m[y][x + 1] && v === m[y + 1][x] && v === m[y + 1][x + 1]) score += 3;
    }
  }
  const sombres = m.flat().filter(Boolean).length;
  const proportion = (sombres * 100) / (taille * taille);
  score += Math.floor(Math.abs(proportion - 50) / 5) * 10;
  return score;
}

/** Encode un texte et renvoie { version, taille, modules } — modules[y][x] true = noir. */
function encoder(texte, { niveau = 'H' } = {}) {
  if (!NIVEAUX.includes(niveau)) throw new Error(`Niveau de correction inconnu : ${niveau}.`);
  const octets = [...Buffer.from(String(texte), 'utf8')];
  const version = choisirVersion(octets.length, niveau);
  const donnees = avecCorrection(donneesCodees(octets, version, niveau), version, niveau);
  let meilleur = null;
  for (let masque = 0; masque < 8; masque += 1) {
    const modules = dessiner(donnees, version, niveau, masque);
    const score = penalites(modules);
    if (!meilleur || score < meilleur.score) meilleur = { modules, score, masque };
  }
  return { version, taille: tailleModules(version), modules: meilleur.modules, masque: meilleur.masque, niveau };
}

module.exports = { encoder, capaciteUtile, codetsDonnees, modulesDonnees,
  _interne: { positionnement, reservés, MASQUES, bitsFormat, bch, dessiner, donneesCodees, avecCorrection, bitsVersion, tailleModules } };
