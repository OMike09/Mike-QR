'use strict';
const {createHash}=require('node:crypto');
const {conflict}=require('../../http/http');
const WAIT='Patientez : quelqu’un effectue une commande depuis cette table. Réessayez dans un instant.';
const EXPIRED='Votre accès à la table est terminé. Scannez à nouveau le QR pour commander.';
const key=value=>typeof value==='string'&&/^[a-f0-9]{32}$/.test(value)?createHash('sha256').update(value).digest('hex'):null;
const table=scan=>scan.kind==='table'&&scan.service_point_id?scan.service_point_id:null;
async function lock(db,id){await db.query('SELECT id FROM service_points WHERE id=$1 FOR UPDATE',[id]);}
async function current(db,id,hash){return (await db.query(`SELECT (expires_at>clock_timestamp()) AS live,released_order_key,(replay_until>clock_timestamp()) AS can_replay FROM qr_table_leases WHERE service_point_id=$1 AND visitor_hash=$2`,[id,hash])).rows[0];}
async function acquire(db,id,token,fresh){const hash=key(token);if(!hash)throw conflict(EXPIRED,'TABLE_SESSION_EXPIRED');await lock(db,id);
 const mine=await current(db,id,hash);if(mine?.live)return;
 if(!fresh)throw conflict(EXPIRED,'TABLE_SESSION_EXPIRED');
 await db.query('DELETE FROM qr_table_leases WHERE service_point_id=$1 AND expires_at<=clock_timestamp() AND (replay_until IS NULL OR replay_until<=clock_timestamp())',[id]);
 const {rows:[r]}=await db.query(`SELECT connection_limit,(SELECT count(*) FROM qr_table_leases WHERE service_point_id=$1 AND expires_at>clock_timestamp())::int AS occupied FROM qr_table_policy WHERE singleton`,[id]);
 if(r.occupied>=r.connection_limit)throw conflict(WAIT,'TABLE_SESSION_BUSY');
 await db.query(`INSERT INTO qr_table_leases(service_point_id,visitor_hash,expires_at) VALUES($1,$2,clock_timestamp()+interval '60 seconds') ON CONFLICT(service_point_id,visitor_hash) DO UPDATE SET expires_at=excluded.expires_at`,[id,hash]);
}
async function touch(db,id,token){const hash=key(token);if(!hash)throw conflict(EXPIRED,'TABLE_SESSION_EXPIRED');await lock(db,id);const {rowCount}=await db.query(`UPDATE qr_table_leases SET expires_at=clock_timestamp()+interval '60 seconds' WHERE service_point_id=$1 AND visitor_hash=$2 AND expires_at>clock_timestamp()`,[id,hash]);if(!rowCount)throw conflict(EXPIRED,'TABLE_SESSION_EXPIRED');}
async function beforeOrder(db,id,token,idempotency){const hash=key(token);if(!hash)throw conflict(EXPIRED,'TABLE_SESSION_EXPIRED');await lock(db,id);const p=await current(db,id,hash);if(!p?.live&&!(p?.can_replay&&p.released_order_key===idempotency))throw conflict(EXPIRED,'TABLE_SESSION_EXPIRED');return {hash,replay:!!(p?.can_replay&&p.released_order_key===idempotency)};}
async function afterOrder(db,id,hash,idempotency){await db.query(`UPDATE qr_table_leases SET expires_at=clock_timestamp(),released_order_key=$3,replay_until=clock_timestamp()+interval '1 hour' WHERE service_point_id=$1 AND visitor_hash=$2`,[id,hash,idempotency]);}
async function requireLive(db,id,token){const hash=key(token);if(!hash||!(await current(db,id,hash))?.live)throw conflict(EXPIRED,'TABLE_SESSION_EXPIRED');}
module.exports={table,acquire,touch,beforeOrder,afterOrder,requireLive};
