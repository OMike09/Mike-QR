'use strict';
const test=require('node:test');const A=require('node:assert/strict');
const sharp=require('sharp');const jsqr=require('jsqr');
const { registerQrCollection }=require('../src/modules/qr/collection');
const venueId='00000000-0000-4000-8000-000000000001';
const tableId='00000000-0000-4000-8000-000000000002';
const roomId='00000000-0000-4000-8000-000000000003';
const codeRoom='00000000-0000-4000-8000-000000000004';
const qrPublic='00000000-0000-4000-8000-000000000005';
const blocked='00000000-0000-4000-8000-000000000006';
const routes=new Map(),path='/api/venues/:venueId/qr-collection';
const app={get:(p,f)=>routes.set('GET '+p,f),post:(p,f)=>routes.set('POST '+p,f),pool:{query:async(sql,args)=>{
 A.equal(args[0],venueId,'toute lecture doit rester dans le même établissement');
 if(sql.includes('FROM venues v LEFT JOIN media'))return {rows:[]};
 if(sql.includes('FROM hotel_activities'))return {rows:[{arrival_qr_state:'active',arrival_qr_token:'1234567',qr_image_source:'simple'}]};
 if(sql.includes('FROM hotel_rooms'))return {rows:[{id:roomId,service_qr_token:codeRoom,service_qr_state:'active',name:'101'}]};
 if(sql.includes('FROM qr_codes'))return {rows:[{id:tableId,kind:'table',point_label:'Terrasse 3',number:3,is_active:true,point_active:true,public_code:'table111'},{id:qrPublic,kind:'venue',label:'QR PUBLIC RECETTE',is_active:true,public_code:'venue111'},{id:blocked,kind:'table',point_label:'Table 9',number:9,blocked_at:true,public_code:'table999'}]};
 throw Error(sql);
}}};
registerQrCollection(app,{config:{publicBaseUrl:'https://example.test'},getVenue:async(c,p)=>{
 if(!c.auth?.access)throw Object.assign(Error('Connexion requise'),{status:401});
 if(c.params.venueId!==venueId)throw Object.assign(Error('Introuvable'),{status:404});
 if(p&&!c.auth.access.can(p))throw Object.assign(Error('Interdit'),{status:403});
 return {id:venueId,name:'Hôtel recette',slug:'hotel-recette',status:'active',owner_activated:true,is_owner:!!c.owner,member_role:c.owner?null:'hotel_employee',member_permissions:{'hotel.rooms':!!c.rooms}};
},exigerActivation:async()=>{}});
const ctx=(q={},opts={})=>({owner:true,params:{venueId},auth:{access:{can:()=>true,roles:['merchant']}},res:{setHeader(){}},query:new URLSearchParams(q),...opts});
const call=(method,suffix='',c=ctx())=>routes.get(method+' '+path+suffix)(c);

test('collection : QR courants, états et droits propres à chaque périmètre',async()=>{
 const {data}=await call('GET');A.equal(data.items.length,5);A.deepEqual(data.items.map(x=>x.kind),['public','hotel','table','table','room']);
 A.equal(data.items[3].state,'blocked');A.ok(!('url' in data.items[4]));
 const hotelSeul=ctx({},{owner:false,rooms:true,auth:{access:{can:()=>false,roles:['hotel_employee']}}});
 A.deepEqual((await call('GET','',hotelSeul)).data.items.map(x=>x.kind),['hotel','room']);
 await A.rejects(call('GET','',ctx({},{params:{venueId:roomId}})),{status:404});
 await A.rejects(call('GET','',ctx({},{auth:null})),{status:401});
 await A.rejects(call('GET','/image',ctx({key:`table:${blocked}`})),{status:404});
});

test('les images PNG, JPEG et SVG gardent le même lien ; accueil et chambre restent distincts',async()=>{
 const targets=[['table:'+tableId,'https://example.test/q/table111'],['hotel:hotel','https://example.test/hotel/?e=hotel-recette&a=1234567'],['room:'+roomId,'https://example.test/chambre/?r='+Buffer.from(codeRoom.replaceAll('-',''),'hex').toString('base64url')]];
 for(const [key,url] of targets){
  for(const format of ['png','jpeg','svg']){
   const result=await call('GET','/image',ctx({key,format}));
   A.match(result.headers['Content-Disposition'],/attachment/);
   A.match(result.contentType,new RegExp(format));
   // Le SVG autonome transporte le même QR en PNG embarqué, avec texte en SVG.
   const raw=format==='svg'?Buffer.from(result.raw.toString().match(/base64,([A-Za-z0-9+/=]+)/)[1],'base64'):result.raw;
   const {data,info}=await sharp(raw).ensureAlpha().raw().toBuffer({resolveWithObject:true});
   A.equal(jsqr(new Uint8ClampedArray(data),info.width,info.height)?.data,url);
  }
 }
});

test('PDF : nombre de QR par feuille, sélection respectée et refus des QR bloqués',async()=>{
 const keys=['table:'+tableId,'hotel:hotel','room:'+roomId];
 for(const [perPage,pages] of [[1,3],[2,2],[3,1],[9,1]]){
  const pdf=await call('POST','/pdf',ctx({},{body:{keys,perPage}}));
  A.match(pdf.raw.toString('latin1'),new RegExp(`/Type /Pages /Count ${pages} `));
  A.match(pdf.raw.toString('latin1'),/TERRASSE 03/);
  A.match(pdf.raw.toString('latin1'),/\(101\)/);
  A.doesNotMatch(pdf.raw.toString('latin1'),/venue111/);
 }
 const tous=await call('POST','/pdf',ctx({},{body:{keys:[`room:${roomId}`,`table:${tableId}`,'hotel:hotel',`public:${qrPublic}`],perPage:4}}));
 const texte=tous.raw.toString('latin1');
 const positions=['(QR PUBLIC RECETTE)','(H\\324TEL RECETTE)','(TERRASSE 03)','(101)'].map(label=>texte.indexOf(label));
 A.ok(positions.every((p,i)=>p>=0&&(!i||p>positions[i-1])),JSON.stringify(positions));
 await A.rejects(call('POST','/pdf',ctx({},{body:{keys:[`table:${blocked}`],perPage:4}})),{status:400});
});

test('le lien Imprimer tous les QR met le QR public en tête ; le lien « tables uniquement » reste distinct',async()=>{
 const imprimer=routes.get('GET /api/venues/:venueId/qr-planche.pdf');
 const tous=await imprimer(ctx()), masque=await imprimer(ctx({scope:'tables'}));
 const t=tous.raw.toString('latin1'), m=masque.raw.toString('latin1');
 A.match(tous.headers['Content-Disposition'],/^inline/);
 A.match(t,/\/Type \/Pages \/Count 4 /);
 A.ok(t.indexOf('(QR PUBLIC RECETTE)')>=0 && t.indexOf('(QR PUBLIC RECETTE)')<t.indexOf('(TERRASSE 03)'));
 A.match(m,/\/Type \/Pages \/Count 1 /);A.match(m,/TERRASSE 03/);A.doesNotMatch(m,/QR PUBLIC RECETTE/);
 const sansTable=ctx({},{owner:false,rooms:true,auth:{access:{can:()=>false,roles:['hotel_employee']}}});
 A.match((await imprimer(sansTable)).raw.toString('latin1'),/\/Type \/Pages \/Count 2 /);
});
