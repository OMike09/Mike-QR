const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{PGlite}=require('@electric-sql/pglite');
const sql=p=>fs.readFileSync(path.join(__dirname,p),'utf8');
test('Migration 126 : jours locaux, rangs et hasard, images gagnantes conservées',async()=>{
const db=new PGlite();try{
await db.exec(`CREATE TABLE users(id uuid PRIMARY KEY);CREATE TABLE venues(id uuid PRIMARY KEY,status text,deleted_at timestamptz,timezone text);CREATE TABLE orders(id uuid PRIMARY KEY);CREATE TABLE hotel_room_schedule(id uuid PRIMARY KEY);CREATE TABLE qr_gallery_entries(id uuid PRIMARY KEY);CREATE SEQUENCE test_codes;CREATE FUNCTION klean_short_code() RETURNS text LANGUAGE sql AS $$ SELECT lpad(nextval('test_codes')::text,6,'0') $$;`);
await db.exec(sql('schema-reference.sql'));
await db.exec(`ALTER TABLE gift_campaigns ADD COLUMN gallery_entry_id uuid REFERENCES qr_gallery_entries;
ALTER TABLE gift_draws ADD COLUMN gallery_entry_id uuid REFERENCES qr_gallery_entries;
CREATE FUNCTION snapshot_gift_image() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.code IS NOT NULL THEN SELECT gallery_entry_id INTO NEW.gallery_entry_id FROM gift_campaigns WHERE id=NEW.campaign_id; END IF;RETURN NEW;END $$;
CREATE TRIGGER gift_draw_image_snapshot BEFORE INSERT ON gift_draws FOR EACH ROW EXECUTE FUNCTION snapshot_gift_image();`);
const ids=Array.from({length:12},(_,n)=>`00000000-0000-4000-8000-${String(n+1).padStart(12,'0')}`),[v,c,legacy,g,o0,o1,o2,o3,o4,o5,stay,g2]=ids;
await db.query(`INSERT INTO venues VALUES($1,'active',NULL,'Africa/Abidjan')`,[v]);await db.query(`INSERT INTO venue_gift_controls VALUES($1,'enabled')`,[v]);await db.query(`INSERT INTO qr_gallery_entries VALUES($1)`,[legacy]);for(const o of [o0,o1,o2,o3,o4,o5])await db.query('INSERT INTO orders VALUES($1)',[o]);
await db.query(`INSERT INTO gift_campaigns(id,venue_id,kind,title,target,strategy,chance,quantity,gallery_entry_id) VALUES($1,$2,'order','Coca','all','rank',100,10,$3)`,[c,v,legacy]);await db.query(`INSERT INTO gift_draws(campaign_id,venue_id,paid_rank,order_id,code) VALUES($1,$2,10,$3,'ABC123')`,[c,v,o0]);
await db.exec(sql('../src/db/migrations/126_gift_campaign_period_gallery.sql'));
const one=async(s,p=[]) => (await db.query(s,p)).rows[0];
a.equal((await one('SELECT gallery_entry_id FROM gift_campaigns')).gallery_entry_id,null);a.equal((await one('SELECT gallery_entry_id FROM gift_draws WHERE order_id=$1',[o0])).gallery_entry_id,legacy);
for(const [instant,phase] of [['2026-10-10T06:59:59Z','scheduled'],['2026-10-10T07:00:00Z','running'],['2026-10-11T06:59:59Z','running'],['2026-10-11T07:00:00Z','ended']])a.equal((await one(`SELECT gift_campaign_phase('2026-10-10','2026-10-10','America/Los_Angeles',$1) AS phase`,[instant])).phase,phase);
for(const [id,name] of [[g,'Une Coca'],[g2,'Une 66']])await db.query(`INSERT INTO gift_gallery_items(id,name,image,mime,checksum) VALUES($1,$2,decode('abcd','hex'),'image/webp',$2)`,[id,name]);
const call=o=>db.query(`SELECT gift_allocate($1,'order',$2,NULL,NULL,'venue',false)`,[v,o]);const set=s=>db.exec(`UPDATE gift_campaigns SET ${s}`);const rank=async()=>Number((await one('SELECT paid_rank FROM gift_campaigns')).paid_rank);
await set("period_start=current_date+1,period_end=current_date+2");await call(o1);a.equal(await rank(),0);
await set("period_start=current_date-2,period_end=current_date-1");await call(o1);a.equal(await rank(),0);
await db.query("UPDATE gift_campaigns SET period_start=current_date,period_end=current_date,ranks='{2}',gift_gallery_id=$1",[g]);await call(o1);await call(o1);a.equal(await rank(),1);await call(o2);a.equal(await rank(),2);a.equal((await one('SELECT code FROM gift_draws WHERE order_id=$1',[o1])).code,null);a.equal((await one('SELECT gift_gallery_id FROM gift_draws WHERE order_id=$1',[o2])).gift_gallery_id,g);
await db.query(`UPDATE gift_campaigns SET strategy='random',chance=100,gift_gallery_id=$1`,[g2]);await db.query('UPDATE gift_gallery_items SET published=false WHERE id=$1',[g]);await call(o3);a.equal((await one('SELECT gift_gallery_id FROM gift_draws WHERE order_id=$1',[o3])).gift_gallery_id,g2);a.equal((await one('SELECT gift_gallery_id FROM gift_draws WHERE order_id=$1',[o2])).gift_gallery_id,g);
await set("period_start=NULL,period_end=NULL,gift_gallery_id=NULL");await call(o4);a.ok((await one('SELECT code FROM gift_draws WHERE order_id=$1',[o4])).code);await db.query('INSERT INTO hotel_room_schedule(id) VALUES($1)',[stay]);await db.query(`INSERT INTO gift_campaigns(venue_id,kind,title,target,strategy,chance,quantity,period_start,period_end) VALUES($1,'hotel','Une nuit','all','random',100,1,current_date,current_date)`,[v]);await db.query(`SELECT gift_allocate($1,'hotel',NULL,$2,NULL,'venue',false)`,[v,stay]);a.ok((await one('SELECT code FROM gift_draws WHERE stay_id=$1',[stay])).code);
}finally{await db.close();}});
