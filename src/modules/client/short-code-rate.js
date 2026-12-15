'use strict';
const { tooMany } = require('../../http/http');
async function guard(pool, ip, token) {
 if (typeof token !== 'string' || !/^[A-Za-z0-9]{6}$/.test(token)) return;
 const bucket=Math.floor(Date.now()/60000);
 const {rows:[r]}=await pool.query(`INSERT INTO short_code_rate(bucket,scope,attempts) VALUES($1,$2,1)
 ON CONFLICT(bucket,scope) DO UPDATE SET attempts=short_code_rate.attempts+1 WHERE short_code_rate.attempts<60 RETURNING attempts`,[bucket,String(ip||'unknown')]);
 if(!r) throw tooMany('Trop de tentatives. Réessayez dans une minute.');
 if(r.attempts===1) await pool.query('DELETE FROM short_code_rate WHERE bucket<$1',[bucket-2]);
}
module.exports={guard};
