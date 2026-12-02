'use strict';

/**
 * RÈGLE UNIQUE DU NUMÉRO DE TABLE.
 *
 * Les libellés génériques sont « TABLE 01 », « TABLE 02 », etc. Le numéro vient toujours de la
 * base et jamais du navigateur. Un nom personnalisé (par exemple « Terrasse 02 ») est conservé.
 * Cette règle s'applique à la création/modification et à tous les affichages publics/privés.
 */

/** Numéro sur deux chiffres à partir de 1 : 1 → « 01 », 8 → « 08 », 25 → « 25 », 120 → « 120 ». */
function numeroLisible(numero) {
  if (numero === null || numero === undefined || numero === '') return null;
  const n = Number(numero);
  if (!Number.isInteger(n) || n < 1) return null;
  return String(n).padStart(2, '0');
}

/** Le nom porte-t-il déjà son numéro ? (« TABLE 08 », « Terrasse 2 », « 2 » → oui. */
function contientSONumero(nom, numero) {
  const n = Number(numero);
  if (!Number.isInteger(n)) return false;
  const formes = [String(n)];
  const deux = String(n).padStart(2, '0');
  if (deux !== String(n)) formes.push(deux);
  return formes.some((f) => new RegExp(`(^|[^0-9])${f}([^0-9]|$)`).test(String(nom || '')));
}

function estLibelleGenerique(nom) {
  return /^table(?:\s+\d+)?$/i.test(String(nom || '').trim());
}

/**
 * Nom affiché garanti. Les tables génériques sont en capitales (« TABLE 01 »). Les noms propres
 * sont respectés tout en gardant le numéro sur deux chiffres quand il est inférieur à 10.
 */
function libelleTable(label, number) {
  const numero = numeroLisible(number);
  if (numero === null) return String(label || '').trim() || 'TABLE';
  const nom = String(label || '').trim();
  if (!nom || estLibelleGenerique(nom)) return `TABLE ${numero}`;
  if (contientSONumero(nom, number)) {
    return nom.replace(new RegExp(`(^|[^0-9])${Number(number)}(?![0-9])`), `$1${numero}`);
  }
  return `TABLE ${numero}`;
}

/**
 * Nom à ENREGISTRER quand le marchand crée ou renomme une table.
 *   (« Terrasse », 3) → « Terrasse 3 »
 *   (« TABLE », 2)    → « TABLE 02 »
 *   (« Table 08 », 8) → « TABLE 08 »
 */
function nomEnregistre(label, number) {
  const numero = numeroLisible(number);
  const nom = String(label || '').trim();
  if (numero === null) return nom;
  if (!nom || estLibelleGenerique(nom)) return `TABLE ${numero}`;
  if (contientSONumero(nom, number)) return nom;
  return `${nom} ${String(number)}`;
}

module.exports = { numeroLisible, contientSONumero, libelleTable, nomEnregistre };
