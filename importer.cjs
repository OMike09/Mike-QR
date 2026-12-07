'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
async function main(){
 const project=path.resolve(process.argv[2]||'.'),username=process.argv[3],apply=process.argv.includes('--publier');
 if(!process.env.DATABASE_URL||!username)throw Error('Indiquez DATABASE_URL et l’identifiant du PDG.');
 const {Pool}=require(path.join(project,'node_modules/pg')),sharp=require(path.join(project,'node_modules/sharp'));
 const manifest=JSON.parse(fs.readFileSync(path.join(__dirname,'inventaire.json'),'utf8'));
 const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
 const images=await Promise.all(manifest.map(async x=>{const input=fs.readFileSync(path.join(__dirname,'images',x.file));if(hash(input)!==x.sha256)throw Error('Fichier altéré : '+x.file);const image=await sharp(input,{limitInputPixels:24000000}).rotate().resize({width:1000,height:1000,fit:'inside',withoutEnlargement:true}).webp({quality:82}).toBuffer();return {...x,image,fingerprint:hash(image)};}));
 const pool=new Pool({connectionString:process.env.DATABASE_URL});let db;try{db=await pool.connect();await db.query('BEGIN');await db.query('LOCK TABLE qr_gallery_entries IN SHARE ROW EXCLUSIVE MODE');
 const {rows:[admin]}=await db.query('SELECT id FROM users WHERE lower(username)=lower($1) AND is_platform_admin=true AND deleted_at IS NULL',[username]);if(!admin)throw Error('Compte PDG introuvable.');
 let added=0,skipped=0;for(const x of images){const existing=await db.query(`SELECT e.name,e.state FROM qr_gallery_entries e LEFT JOIN qr_gallery_blobs b ON b.id=e.blob_id WHERE lower(trim(e.name))=lower(trim($1)) OR b.fingerprint=$2 LIMIT 1`,[x.name,x.fingerprint]);if(existing.rowCount){console.log('Ignorée : '+x.name+' ('+existing.rows[0].state+')');skipped++;continue;}
 if(apply){await db.query('INSERT INTO qr_gallery_blobs(fingerprint,image,published_at) VALUES($1,$2,now()) ON CONFLICT(fingerprint) DO UPDATE SET published_at=COALESCE(qr_gallery_blobs.published_at,now())',[x.fingerprint,x.image]);await db.query(`INSERT INTO qr_gallery_entries(actor_id,name,category,blob_id,state,reviewed_by,reviewed_at) SELECT $1,$2,$3,id,'published',$1,now() FROM qr_gallery_blobs WHERE fingerprint=$4`,[admin.id,x.name,x.category,x.fingerprint]);}console.log((apply?'Ajoutée : ':'À ajouter : ')+x.name);added++;}
 await db.query(apply?'COMMIT':'ROLLBACK');console.log(`${apply?'Publication':'Simulation'} : ${added} image(s), ${skipped} ignorée(s).`);
 }catch(e){if(db)await db.query('ROLLBACK').catch(()=>{});throw e;}finally{db?.release();await pool.end();}
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
