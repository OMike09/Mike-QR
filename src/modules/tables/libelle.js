'use strict';

/**
 * RÈGLE UNIQUE DU NUMÉRO DE TABLE.
 *
 * Un client qui scanne un QR de table doit lire « Table 08 », jamais « TABLE ».
 * Le numéro ne se devine pas : il vient de la table (service_points.number), jamais du navigateur.
 *
 * Cette règle est appliquée à DEUX endroits et ne doit jamais être dupliquée ailleurs :
 *   • à la création et à la modification d'une table (le nom enregistré porte son numéro) ;
 *   • à l'affichage (si un ancien nom ne le porte pas, on compose « Table N »).
 *
 * Pourquoi les deux : les noms déjà enregistrés peuvent être fautifs (migration 025 les a
 * normalisés, mais un import ou une écriture directe en base pourrait en créer d'autres), et un
 * affichage ne doit jamais dépendre de la propreté d'une donnée.
 */

/** Numéro sur deux chiffres à partir de 1 : 1 → « 01 », 8 → « 08 », 25 → « 25 », 120 → « 120 ». */
function numeroLisible(numero) {
  // Attention : Number(null) vaut 0 et Number('') aussi. Sans ce garde, une table SANS numéro
  // s'affichait « Table 00 » (défaut réellement produit et vu par un test).
  if (numero === null || numero === undefined || numero === '') return null;
  const n = Number(numero);
  if (!Number.isInteger(n) || n < 1) return null;
  return String(n).padStart(2, '0');
}

/** Le nom porte-t-il déjà son numéro ? (« Table 08 », « Terrasse 2 », « 2 » → oui ; « TABLE » → non) */
function contientSONumero(nom, numero) {
  const n = Number(numero);
  if (!Number.isInteger(n)) return false;
  // On accepte les deux écritures : « Table 8 » et « Table 08 » portent bien le numéro 8.
  const formes = [String(n)];
  const deux = String(n).padStart(2, '0');
  if (deux !== String(n)) formes.push(deux);
  return formes.some((f) => new RegExp(`(^|[^0-9])${f}([^0-9]|$)`).test(String(nom || '')));
}

/**
 * Nom affiché garanti. `label` = nom enregistré, `number` = numéro de la table.
 * Si le nom est vide ou ne porte pas son numéro, on renvoie « Table N ».
 */
function libelleTable(label, number) {
  const numero = numeroLisible(number);
  // Sans numéro (ancienne table jamais numérotée), on ne fabrique RIEN : on affiche le nom tel
  // quel, et « Table » seulement s'il n'y a rien. Inutile d'inventer « Table 00 ».
  if (numero === null) return String(label || '').trim() || 'Table';
  const nom = String(label || '').trim();
  if (!nom) return `Table ${numero}`;
  // Convention d'affichage : le numéro de la table s'écrit sur deux chiffres. On ne réécrit que
  // le numéro, le reste du nom est conservé (« Terrasse 8 » → « Terrasse 08 »).
  if (contientSONumero(nom, number)) {
    return nom.replace(new RegExp(`(^|[^0-9])${Number(number)}(?![0-9])`), `$1${numero}`);
  }
  return `Table ${numero}`;
}

/**
 * Nom à ENREGISTRER quand le marchand crée ou renomme une table.
 * Un nom saisi sans numéro est conservé comme préfixe lisible :
 *   (« Terrasse », 3)   → « Terrasse 3 »
 *   (« TABLE », 2)      → « Table 02 »  (le mot « table » seul n'apporte rien)
 *   (« Table 08 », 8)   → « Table 08 »  (inchangé)
 *   («', 12)            → « Table 12 »
 */
function nomEnregistre(label, number) {
  const numero = numeroLisible(number);
  const nom = String(label || '').trim();
  if (numero === null) return nom;
  const brut = String(number);
  if (!nom) return `Table ${numero}`;
  if (contientSONumero(nom, number)) return nom;
  // Un nom qui n'est QUE le mot « table » (quelle que soit la casse) n'apporte aucune information :
  // on écrit « Table 08 ». Un autre nom garde sa forme : « Terrasse » + 3 → « Terrasse 3 ».
  if (/^table$/i.test(nom)) return `Table ${numero}`;
  return `${nom} ${brut}`;
}

module.exports = { numeroLisible, contientSONumero, libelleTable, nomEnregistre };
