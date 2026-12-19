const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{PGlite}=require('@electric-sql/pglite');
const sql=p=>fs.readFileSync(path.join(__dirname,p),'utf8');
test('Lot exact : 10/90 au hasard, rangs choisis, doublons, capacité et 0 vide',async()=>{
const db=new PGlite();try{
await db.exec(`CREATE TABLE users(id uuid PRIMARY KEY);CREATE TABLE venues(id uuid PRIMARY KEY,status text,deleted_at timestamptz,timezone text,venue_type text DEFAULT 'maquis');CREATE TABLE orders(id uuid PRIMARY KEY);CREATE TABLE hotel_room_schedule(id uuid PRIMARY KEY);CREATE TABLE qr_gallery_entries(id uuid PRIMARY KEY);CREATE SEQUENCE test_codes;CREATE FUNCTION klean_short_code() RETURNS text LANGUAGE sql AS $$ SELECT lpad(nextval('test_codes')::text,6,'0') $$;`);
await db.exec(sql('schema-reference.sql'));
await db.exec(`ALTER TABLE gift_campaigns ADD COLUMN gallery_entry_id uuid REFERENCES qr_gallery_entries;
ALTER TABLE gift_draws ADD COLUMN gallery_entry_id uuid REFERENCES qr_gallery_entries;
CREATE FUNCTION snapshot_gift_image() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.code IS NOT NULL THEN SELECT gallery_entry_id INTO NEW.gallery_entry_id FROM gift_campaigns WHERE id=NEW.campaign_id; END IF;RETURN NEW;END $$;
CREATE TRIGGER gift_draw_image_snapshot BEFORE INSERT ON gift_draws FOR EACH ROW EXECUTE FUNCTION snapshot_gift_image();`);

const v='00000000-0000-4000-8000-000000000001';
await db.query("INSERT INTO venues VALUES($1,'active',NULL,'Africa/Abidjan')",[v]);await db.query("INSERT INTO venue_gift_controls VALUES($1,'enabled')",[v]);
await db.exec(sql('migration126-reference.sql'));await db.exec(sql('migration127-reference.sql'));await db.exec(sql('migration128-reference.sql'));await db.exec(sql('../src/db/migrations/134_multi_gift_campaign.sql'));
await db.exec('INSERT INTO orders SELECT gen_random_uuid() FROM generate_series(1,220)');const orders=(await db.query('SELECT id FROM orders ORDER BY id')).rows.map(o=>o.id);
const make=async(mode,n,empty,ranks=[])=>{await db.exec('UPDATE gift_campaigns SET active=false');return (await db.query(`INSERT INTO gift_campaigns(venue_id,kind,title,target,strategy,chance,quantity,empty_cards,ranks) VALUES($1,'order','Coca','all',$2,100,$3,$4,$5) RETURNING id`,[v,mode,n,empty,ranks])).rows[0].id;};
const run=o=>db.query("SELECT gift_allocate($1,'order',$2,NULL,NULL,'venue',false)",[v,o]);const results=async(id)=>(await db.query('SELECT paid_rank,code,prize_units,prize_label FROM gift_draws WHERE campaign_id=$1 ORDER BY paid_rank',[id])).rows;
const id=await make('random',10,90);await run(orders[0]);await run(orders[0]);for(const o of orders.slice(1,101))await run(o);let rows=await results(id);a.equal(rows.length,100);a.equal(rows.filter(r=>r.code).length,10);a.deepEqual(rows.map(r=>r.paid_rank),Array.from({length:100},(_,i)=>i+1));
const ranks=[1,2];const chosen=await make('rank',2,3,ranks);for(const o of orders.slice(101,107))await run(o);rows=await results(chosen);a.equal(rows.length,5);a.deepEqual(rows.filter(r=>r.code).map(r=>r.paid_rank),ranks);
const noEmpty=await make('random',2,0);for(const o of orders.slice(107,111))await run(o);rows=await results(noEmpty);a.equal(rows.length,2);a.ok(rows.every(r=>r.code));
const add=async(mode,ranks,units)=>{await db.exec('UPDATE gift_campaigns SET active=false');return (await db.query(`INSERT INTO gift_campaigns(venue_id,kind,title,target,strategy,chance,quantity,empty_cards,ranks,prize_stock,prize_units) VALUES($1,'order','Budweiser','all',$2,100,3,2,$3,5,$4) RETURNING id`,[v,mode,ranks,units])).rows[0].id;};
const variable=await add('rank',[1,3,5],[2,1,2]);for(const o of orders.slice(111,117))await run(o);rows=await results(variable);a.deepEqual(rows.map(x=>x.prize_units),[2,null,1,null,2]);
const shuffled=await add('random',[],[3,1,1]);for(const o of orders.slice(117,123))await run(o);rows=await results(shuffled);a.equal(rows.length,5);a.deepEqual(rows.filter(x=>x.code).map(x=>x.prize_units),[3,1,1]);a.equal(rows.reduce((n,x)=>n+(x.prize_units||0),0),5);
const multi=await add('rank',[1,3,5],[2,1,2]);await db.query(`UPDATE gift_campaigns SET prize_labels=ARRAY['2 Budweiser','1 66','1 Budweiser + 1 66'] WHERE id=$1`,[multi]);for(const o of orders.slice(123,129))await run(o);rows=await results(multi);a.deepEqual(rows.map(x=>x.prize_label),['2 Budweiser',null,'1 66',null,'1 Budweiser + 1 66']);
}finally{await db.close();}});
