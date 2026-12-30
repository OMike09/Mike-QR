'use strict';

const boissons = [
  ['Eau', ['Eau minérale', 'Eau gazeuse']],
  ['Boissons gazeuses', ['Coca-Cola', 'Fanta Orange', 'Sprite', 'Schweppes Tonic', 'Youki cocktail']],
  ['Jus et boissons locales', ['Jus de bissap', 'Jus de gingembre', 'Jus de tamarin', 'Jus d’ananas']],
  ['Bières', ['Flag', 'Bock', 'Castel Beer', 'Heineken']],
];
const plats = [
  ['Plats', ['Poulet braisé', 'Poisson braisé', 'Poulet kedjenou', 'Sauce graine', 'Sauce arachide', 'Riz au poulet', 'Garba', 'Foutou sauce claire']],
  ['Accompagnements', ['Attiéké', 'Alloco', 'Riz blanc', 'Frites']],
];

// Appelé uniquement dans la transaction de création d'un nouveau compte marchand.
async function ajouterCarteDeDepart(db, venueId, type) {
  if (!['restaurant','bar','maquis'].includes(type)) return;
  const groupes = [...boissons.map(([nom, articles]) => [nom, articles, 'direct']),
    ...(type === 'restaurant' ? plats.map(([nom, articles]) => [nom, articles, 'prepared']) : [])];
  for (const [position, [nom, articles, mode]] of groupes.entries()) {
    const { rows: [categorie] } = await db.query(`INSERT INTO categories (venue_id,name,position,service_mode)
      VALUES ($1,$2,$3,$4) ON CONFLICT (venue_id,lower(name)) WHERE deleted_at IS NULL DO NOTHING RETURNING id`, [venueId,nom,position,mode]);
    // Ne jamais réutiliser, modifier ou remplir une catégorie déjà présente.
    if (!categorie) continue;
    await db.query(`INSERT INTO products (venue_id,category_id,name,price_xof,is_available,position,service_mode)
      SELECT $1,$2,a.name,NULL,true,a.ord::int,$4 FROM unnest($3::text[]) WITH ORDINALITY AS a(name,ord)
      ON CONFLICT (venue_id,lower(name)) WHERE deleted_at IS NULL DO NOTHING`, [venueId,categorie.id,articles,mode]);
  }
}
module.exports = { ajouterCarteDeDepart };
