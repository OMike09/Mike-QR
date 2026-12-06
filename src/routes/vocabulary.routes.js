'use strict';
const {unauthorized,forbidden,badRequest}=require('../http/http');
function registerVocabulary(app,{pool,workspace}){
 const clean=(x,max)=>typeof x==='string'&&x.trim().length<=max?x.trim():null;
 app.get('/api/ogevent/context-vocabulary',async c=>{const a=c.auth?.access;if(!a)throw unauthorized();if(a.mustChangePassword)throw forbidden();const {rows}=await pool.query(`SELECT activity,category,task,singular,plural FROM context_vocabulary WHERE scope='platform' AND activity IN ('','ogevent') AND category IN ('meal','drink') ORDER BY (activity='ogevent') DESC,(task<>'') DESC`);return {data:rows};});
 for(const [path,admin] of [['/api/admin/context-vocabulary',true],['/api/merchant/context-vocabulary',false]]){
  async function scope(c,write){const a=c.auth?.access;if(!a)throw unauthorized();if(a.mustChangePassword)throw forbidden();if(admin){if(!a.isPlatformAdmin)throw forbidden();return 'platform';}const v=await workspace.etablissementActif(a);if(write&&v.owner_id!==a.userId&&!a.isPlatformAdmin)throw forbidden();return v.id;}
  app.get(path,async c=>{const id=await scope(c,false);return {data:(await pool.query('SELECT activity,category,task,singular,plural,scope FROM context_vocabulary WHERE scope IN ($1,\'platform\') ORDER BY scope,activity,category,task',[id])).rows};});
  app.post(path,async c=>{const id=await scope(c,true),b=c.body||{};const keys=['activity','category','task'].map(k=>clean(b[k]??'',100)?.toLowerCase());const forms=['singular','plural'].map(k=>clean(b[k],60));if(keys.some(x=>x===undefined)||b.remove!==true&&forms.some(x=>!x))throw badRequest('Vocabulaire invalide.');if(b.remove===true)await pool.query('DELETE FROM context_vocabulary WHERE scope=$1 AND activity=$2 AND category=$3 AND task=$4',[id,...keys]);else await pool.query(`INSERT INTO context_vocabulary VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(scope,activity,category,task) DO UPDATE SET singular=excluded.singular,plural=excluded.plural`,[id,...keys,...forms]);return {data:{ok:true}};});
 }
}
module.exports={registerVocabulary};
