'use strict';
const sharp=require('sharp');
const {deflateSync}=require('node:zlib');
const { badRequest, forbidden, notFound }=require('../../http/http');
const { encoder }=require('./encodeur');
const { rendreQr,lireLogo }=require('./logo');
const { habillerQr }=require('./plaquette');
const { planchePdf }=require('./planche');
const { libelleTable }=require('../tables/libelle');
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const formats={png:'image/png',jpeg:'image/jpeg',svg:'image/svg+xml; charset=utf-8'};
const formatPage=[1,2,3,4,5,6,7,8,9];
const marker=id=>Buffer.from(id.replaceAll('-',''),'hex').toString('base64url');
const headers={'Cache-Control':'private, no-store'};
const types={table:'Table ou salon',public:'QR public',room:'Services de chambre',hotel:'Accueil de l’hôtel'};

async function lister(pool,v,base,{standard,hotel}) {
  const lignes=[];
  if(standard){
    const {rows}=await pool.query(`SELECT q.id,q.public_code,q.kind,q.label,q.is_active,q.blocked_at,
      (q.expires_at IS NOT NULL AND q.expires_at<=now()) AS expired, sp.label AS point_label,sp.number,sp.is_active AS point_active
      FROM qr_codes q LEFT JOIN service_points sp ON sp.id=q.service_point_id AND sp.venue_id=q.venue_id
      WHERE q.venue_id=$1 AND q.deleted_at IS NULL AND (q.is_active OR q.blocked_at IS NOT NULL)
       AND (q.kind<>'table' OR (sp.id IS NOT NULL AND sp.deleted_at IS NULL))
      ORDER BY sp.number NULLS LAST,sp.label,q.created_at,q.id`,[v.id]);
    for(const row of rows){
      const kind=row.kind==='table'?'table':'public';
      const state=row.blocked_at?'blocked':row.expired?'expired':row.point_active===false?'disabled':'active';
      lignes.push({id:row.id,kind,state,ordre:row.kind==='venue'?0:kind==='public'?2:3,label:kind==='table'?libelleTable(row.point_label,row.number):(row.label||v.name),url:new URL('/q/'+encodeURIComponent(row.public_code),base).href});
    }
  }
  if(hotel){
    if(hotel.arrival_qr_state!=='deleted'){
      const url=new URL('/hotel/',base);url.searchParams.set('e',v.slug);url.searchParams.set('a',hotel.arrival_qr_token||'1');
      lignes.push({id:'hotel',kind:'hotel',ordre:1,label:v.name,state:hotel.arrival_qr_state==='blocked'?'blocked':hotel.suspended_at?'disabled':'active',url:url.href,source:hotel.qr_image_source});
    }
    const {rows}=await pool.query(`SELECT id,name,service_qr_token,service_qr_state FROM hotel_rooms
      WHERE venue_id=$1 AND archived_at IS NULL AND service_qr_state IN ('active','blocked') ORDER BY name,id`,[v.id]);
    for(const r of rows){
      const url=new URL('/chambre/',base);url.searchParams.set('r',marker(r.service_qr_token||r.id));
      lignes.push({id:r.id,kind:'room',ordre:4,label:r.name,state:r.service_qr_state==='blocked'?'blocked':hotel.suspended_at?'disabled':'active',url:url.href,source:'logo'});
    }
  }
  // Même ordre pour la liste et le PDF : QR public principal, accueil hôtelier, puis QR par point/chambre.
  return lignes.sort((a,b)=>a.ordre-b.ordre||(a.ordre===0?Number(b.state==='active')-Number(a.state==='active'):0)).map(l=>({...l,key:`${l.kind}:${l.id}`,type:types[l.kind]}));
}

async function imageQr(pool,v,item,taillePixels,cache={},uniquementLogo=false){
  let mode=item.source,imageData=null;
  if(mode==='photo'){
    cache.photo??=pool.query(`SELECT m.data FROM hotel_activities h JOIN media m ON m.id=h.photo_1 AND m.venue_id=h.venue_id WHERE h.venue_id=$1`,[v.id]);
    const {rows:[r]}=await cache.photo;
    imageData=r?.data||null;mode=imageData?'logo':'simple';
  }
  let logoRecord;
  if(uniquementLogo&&!imageData){
    if(mode==='simple')return null;
    cache.logo??=lireLogo(pool,v.id).catch(()=>null);
    logoRecord=await cache.logo;
    if(!logoRecord?.data||(mode!=='logo'&&!logoRecord.qr_logo_enabled))return null;
  }
  return rendreQr({pool,venueId:v.id,url:item.url,matrice:encoder(item.url,{niveau:'H'}),taillePixels,format:'png',badgeRond:true,mode,imageData,logoRecord});
}

async function ajouterLogos(pool,v,items){
  const cache={};
  for(const item of items){
    if(item.source==='simple')continue;
    const image=await imageQr(pool,v,item,720,cache,true);
    if(!image?.logo)continue;
    const [rgb,alpha]=await Promise.all([
      sharp(image.tile).toColourspace('srgb').removeAlpha().raw().toBuffer(),
      sharp(image.tile).extractChannel('alpha').raw().toBuffer(),
    ]);
    item.logo={size:image.cover,offset:image.offset,width:image.width,compressed:deflateSync(rgb),alpha:deflateSync(alpha)};
  }
  return items;
}

function registerQrCollection(app,{getVenue,exigerActivation,config}){
  const root='/api/venues/:venueId/qr-collection';
  const pool=app.pool;
  async function autoriser(c){
    if(!uuid.test(c.params.venueId||''))throw notFound();
    const a=c.auth?.access;
    const v=await getVenue(c);
    if(a.mustChangePassword)throw forbidden('Changez d’abord votre mot de passe.');
    await exigerActivation(v,c);
    let standard=false;
    if(a.can('venue.manage_qr')){
      try{await getVenue(c,'venue.manage_qr');standard=true;}catch(err){if(err.status!==403)throw err;}
    }
    const peutHotel=v.status==='active' && v.owner_activated && (v.is_owner||(!a.isPlatformAdmin&& !a.roles?.includes('platform_manager') && v.member_role && v.member_permissions?.['hotel.rooms']===true));
    const hotel=peutHotel?(await pool.query(`SELECT arrival_qr_state,arrival_qr_token,qr_image_source,suspended_at FROM hotel_activities WHERE venue_id=$1`,[v.id])).rows[0]:null;
    if(!standard&&!hotel)throw forbidden('Vous ne disposez pas des droits de consultation de ces QR.');
    return {v,standard,hotel};
  }
  async function collection(c){
    c.res.setHeader('Cache-Control',headers['Cache-Control']);
    const droits=await autoriser(c);
    return {...droits, lignes:await lister(pool,droits.v,config.publicBaseUrl,droits)};
  }
  app.get(root,async c=>{
    const {v,lignes}=await collection(c);
    return {data:{name:v.name, items:lignes.map(({key,kind,label,state,type})=>({key,kind,label,state,type})),perPage:formatPage}};
  });
  app.get(root+'/image',async c=>{
    const format=c.query.get('format')||'png',key=c.query.get('key');
    if(!Object.hasOwn(formats,format))throw badRequest('Format de QR invalide.');
    const {v,lignes}=await collection(c);
    const item=lignes.find(l=>l.key===key&&l.state==='active');
    if(!item)throw notFound('Ce QR n’est pas disponible.');
    const apercu=c.query.get('preview')==='1';
    const image=await imageQr(pool,v,item,apercu?320:900);
    const pngOuSvg=await habillerQr({sharp,raw:image.raw,format:format==='jpeg'?'png':format,label:item.label,kind:item.kind,publicQr:item.kind==='public',ordering:v.ordering_enabled!==false});
    const raw=format==='jpeg'?await sharp(pngOuSvg).flatten({background:'#ffffff'}).jpeg({quality:98,chromaSubsampling:'4:4:4'}).toBuffer():pngOuSvg;
    const slug=String(item.label).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,60)||item.kind;
    return {raw,contentType:formats[format],headers:{...headers,...(!apercu?{'Content-Disposition':`attachment; filename="qr-${slug}.${format==='jpeg'?'jpg':format}"`}:{})}};
  });
  async function exporter(v,items,perPage,disposition='attachment'){
    return {raw:planchePdf(v,await ajouterLogos(pool,v,items),{perPage}),contentType:'application/pdf',headers:{...headers,'Content-Disposition':`${disposition}; filename="codes-qr-etablissement.pdf"`}};
  }
  // Le lien d'impression historique et l'export de la galerie utilisent désormais la même liste.
  app.get('/api/venues/:venueId/qr-planche.pdf',async c=>{
    const {v,lignes}=await collection(c);
    const tablesSeulement=c.query.get('scope')==='tables';
    const items=lignes.filter(l=>l.state==='active'&&(!tablesSeulement||l.kind==='table'));
    if(!items.length)throw notFound('Aucun QR actif à imprimer.', 'NO_QR');
    return exporter(v,items,1,'inline');
  });
  app.post(root+'/pdf',async c=>{
    const {keys,perPage}=c.body||{};
    if(!formatPage.includes(perPage)||!Array.isArray(keys)||keys.length<1||keys.length>1000||keys.some(k=>typeof k!=='string'||k.length>46))throw badRequest('Sélectionnez 1 à 1 000 QR et un nombre de QR par feuille entre 1 et 9.');
    const {v,lignes}=await collection(c);
    const choisis=new Set(keys), items=lignes.filter(l=>choisis.has(l.key)&&l.state==='active');
    if(items.length!==choisis.size)throw badRequest('Un QR de la sélection n’est plus actif. Rouvrez la liste et réessayez.');
    return exporter(v,items,perPage);
  });
}
module.exports={lister,registerQrCollection,ajouterLogos};
