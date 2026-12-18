'use strict';
// `formule` vient du catalogue serveur ; une ligne historique non migrée reste inchangée.
function compositionKit(formule, quantite, selection, catalogue) {
  if (!formule) return null;
  const erreur=()=>{throw new RangeError('Composition de kit invalide.');};
  if (!['mixte','uniforme'].includes(formule.type)||!Number.isInteger(formule.taille)||formule.taille<1||formule.taille>24||!Number.isInteger(quantite)||quantite<1||quantite>50||!Array.isArray(selection)||selection.length<1||selection.length>24) erreur();
  const attendu=quantite*formule.taille, quantites=new Map();
  for (const ligne of selection) {
    if (!ligne||typeof ligne.id!=='string'||!catalogue.has(ligne.id)||!Number.isInteger(ligne.nombre)||ligne.nombre<1||ligne.nombre>attendu) erreur();
    quantites.set(ligne.id,(quantites.get(ligne.id)||0)+ligne.nombre);
  }
  if ([...quantites.values()].reduce((a,b)=>a+b,0)!==attendu|| (formule.type==='mixte'?quantites.size<2:[...quantites.values()].some(n=>n%formule.taille!==0))|| (formule.boissonImposee&&(quantites.size!==1||!quantites.has(formule.boissonImposee)))) erreur();
  const preparation=[...quantites].map(([id,nombre])=>`${nombre} × ${catalogue.get(id).nom}`).join(' + ');
  if (preparation.length>200) erreur();
  return {quantites,preparation};
}
function fusionnerCompositions(compositions) {
  const stock=Object.create(null);
  for(const c of compositions.filter(Boolean)) for(const [id,q] of c.quantites) stock[id]=(stock[id]||0)+q;
  return stock;
}
module.exports={compositionKit,fusionnerCompositions};
