'use strict';
// L’occupation physique démarre au service ; verrou commun aux actions Table.
async function occuperAuService(client, commande, actorId) {
  if (!commande.service_point_id) return;
  const {rowCount}=await client.query(`SELECT id FROM service_points WHERE id=$1 AND venue_id=$2
    AND is_active AND deleted_at IS NULL FOR UPDATE`,[commande.service_point_id,commande.venue_id]);
  if(!rowCount)return;
  await client.query(`INSERT INTO table_occupations(venue_id,service_point_id,opened_by,order_id)
    VALUES ($1,$2,$3,$4)
    ON CONFLICT (service_point_id) WHERE closed_at IS NULL DO NOTHING`,[commande.venue_id,commande.service_point_id,actorId,commande.id]);
}
module.exports={occuperAuService};
