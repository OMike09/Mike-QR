'use strict';
const { badRequest, unauthorized, forbidden } = require('../http/http');
const { smallImage } = require('../modules/media/small-image');
function clean(input={}) {
  const text=(x,n)=>String(x??'').trim().slice(0,n);
  const num=(x,d,min,max)=>Number.isFinite(Number(x))?Math.min(max,Math.max(min,Number(x))):d;
  const color=(x,d)=>/^#[a-f0-9]{6}$/i.test(x||'')?x:d;
  const date=x=>x && Number.isFinite(Date.parse(x))?new Date(x).toISOString():null;
  function url(x, image=false) {
    if (image && /^data:/i.test(x || '')) { const data=smallImage(x); if(!data) throw badRequest('Image invalide (PNG, JPEG ou WebP, 100 ko maximum).'); return data; }
    x=text(x,500);
    if (/^\/(?!\/)[\w./-]+$/.test(x) || (!image && /^#\/[\w/-]+$/.test(x))) return x;
    if (image) return '';
    try { const u=new URL(x); return u.protocol==='https:' && !u.username && !u.password ? u.href : ''; } catch { return ''; }
  }
  const messages=(Array.isArray(input.messages)?input.messages:[]).slice(0,50).map(m=>{
    const start=date(m.start),end=date(m.end);
    if ((m.start&&!start)||(m.end&&!end)||(start&&end&&start>=end)) throw badRequest('Vérifiez les dates du message.');
    return { message:text(m.message,500), category:text(m.category,50), icon:text(m.icon,12), theme:text(m.theme,50), link:url(m.link), image:url(m.image,true), start,end, priority:num(m.priority,0,-100,100), duration:num(m.duration,8,1,120), color:color(m.color,'') };
  }).filter(m=>m.message);
  return { enabled:input.enabled===true, mode:input.mode==='fade'?'fade':'scroll', direction:input.direction==='right'?'right':'left', position:input.position==='top'?'top':'bottom', speed:num(input.speed,120,20,400), interval:num(input.interval,8,1,120), bg:color(input.bg,'#101010'), fg:color(input.fg,'#ffffff'), border:color(input.border,'#101010'), size:num(input.size,20,12,42), weight:num(input.weight,700,400,900), font:['system','serif','mono'].includes(input.font)?input.font:'system', height:num(input.height,38,28,120), gap:num(input.gap,20,0,60), radius:num(input.radius,0,0,40), borderWidth:num(input.borderWidth,0,0,8), pause:input.pause!==false, reduced:input.reduced!==false, messages };
}
function registerTicker(app,pool){
  const admin=c=>{if(!c.auth)throw unauthorized();if(!c.auth.access.can('announcements.manage'))throw forbidden('Permission Annonces requise.');};
  app.get('/api/public/ticker',async c=>{c.res.setHeader('Cache-Control','no-store');const {rows:[r]}=await pool.query('SELECT live FROM ticker_state WHERE id=1');const live=r.live;if(!live?.enabled)return {data:null};const now=new Date().toISOString();return {data:{...live,messages:live.messages.filter(m=>(!m.start||m.start<=now)&&(!m.end||m.end>now)).sort((a,b)=>b.priority-a.priority)}};});
  app.get('/api/admin/ticker',async c=>{admin(c);const {rows:[r]}=await pool.query('SELECT draft,live,history FROM ticker_state WHERE id=1');return {data:{...r,draft:clean(r.draft)}};});
  app.put('/api/admin/ticker',async c=>{admin(c);const action=c.body?.action;
    if(action==='save'||action==='publish'){
      const draft=JSON.stringify(clean(c.body.config));
      await pool.query(action==='save'?'UPDATE ticker_state SET draft=$1 WHERE id=1':`UPDATE ticker_state SET draft=$1,live=$1,history=(jsonb_build_array(jsonb_build_object('at',now(),'config',$1::jsonb))||history)-20 WHERE id=1`,[draft]);
    }else if(action==='pause')await pool.query('UPDATE ticker_state SET live=NULL WHERE id=1');
    else if(action==='restore'&&Number.isInteger(c.body.index)&&c.body.index>=0&&c.body.index<20)await pool.query('UPDATE ticker_state SET draft=history->$1::int->\'config\' WHERE id=1 AND jsonb_array_length(history)>$1',[c.body.index]);
    else throw badRequest('Action inconnue.');
    return {data:{ok:true}};
  });
}
module.exports={registerTicker,clean};
