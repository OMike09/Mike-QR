'use strict';
const common = Object.freeze(['profile','public_page','public_qr','team','sessions','activity_history']);
const features = Object.freeze({food_service:Object.freeze(['catalog','tables','orders']),hotel:Object.freeze(['rooms','reservations','reception'])});
function capabilities(profile){return [...common,...(Object.hasOwn(features,profile)?features[profile]:[])];}
async function findType(pool,code){
 if(typeof code!=='string'||!(/^[a-z][a-z0-9_]{0,39}$/).test(code))return null;
 const {rows:[row]}=await pool.query('SELECT code,label,profile,registration_enabled FROM venue_types WHERE code=$1',[code]);
 return row?{...row,capabilities:capabilities(row.profile)}:null;
}
async function listEnabled(pool){
 const {rows}=await pool.query(`SELECT code,label FROM venue_types WHERE registration_enabled ORDER BY array_position(ARRAY['maquis','bar','restaurant','hotel'],code::text) NULLS LAST,label,code`);
 return rows;
}
module.exports={capabilities,findType,listEnabled};
