'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{PGlite}=require('@electric-sql/pglite');
const {createFeexpayOrders}=require('../src/modules/payments/feexpay-orders.cjs');
const files=path.join(__dirname,'../src/db/migrations/133_feexpay_order_intents.sql');
test('Fondation SQL : périmètre, montant, comptoir, répétition et absence de double confirmation',async()=>{
 const db=new PGlite();try{
 await db.exec(`CREATE TABLE venues(id uuid PRIMARY KEY DEFAULT gen_random_uuid());
 CREATE TABLE orders(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),venue_id uuid REFERENCES venues,total_xof bigint,status text DEFAULT 'served',payment_status text DEFAULT 'unpaid',updated_at timestamptz);
 CREATE TABLE cash_receipts(order_id uuid REFERENCES orders);
 CREATE TABLE payments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),venue_id uuid REFERENCES venues,order_id uuid REFERENCES orders,amount_xof bigint,method text,status text,reference text,confirmed_at timestamptz);
 CREATE UNIQUE INDEX payments_ref ON payments (venue_id,method,reference) WHERE reference<>'' AND status='confirmed';
 CREATE TABLE test_paid_transitions(order_id uuid);
 CREATE FUNCTION observe_test_transition() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF OLD.payment_status<>'paid' AND NEW.payment_status='paid' THEN INSERT INTO test_paid_transitions VALUES(NEW.id); END IF;RETURN NEW;END $$;
 CREATE TRIGGER observe_paid AFTER UPDATE OF payment_status ON orders FOR EACH ROW EXECUTE FUNCTION observe_test_transition();`);
 await db.exec(fs.readFileSync(files,'utf8'));
 const venue=async()=>(await db.query('INSERT INTO venues DEFAULT VALUES RETURNING id')).rows[0].id;
 const v=await venue(),w=await venue(),order=async(place=v)=>(await db.query('INSERT INTO orders(venue_id,total_xof) VALUES($1,500) RETURNING id',[place])).rows[0].id;
 let proof,reads=0;const provider={environment:'production',readVerified:async()=>{reads++;return proof;}};const options={pool:db,transaction:(p,fn)=>p.transaction(fn),provider,scope:{venueId:v,shop:'shop-fixture'}};
 a.throws(()=>createFeexpayOrders({...options,provider:{...provider,environment:'sandbox'}}),/production/);
 const service=createFeexpayOrders(options),start=async(o,reference)=>{const x=await service.reserve(o);a.equal(x.created,true);a.equal(await service.bind(x.intent.id,reference),true);return {environment:'production',reference,merchantReference:x.intent.merchant_reference,shop:'shop-fixture',amount:'500',currency:'XOF',status:'SUCCESSFUL'};};
 a.equal((await service.reserve(await order(w))).state,'blocked');const counter=await order();await db.query('INSERT INTO cash_receipts VALUES($1)',[counter]);a.equal((await service.reserve(counter)).state,'blocked');
 const main=await order(),first=await service.reserve(main),repeat=await service.reserve(main);a.equal(first.created,true);a.equal(repeat.created,false);a.equal(first.intent.id,repeat.intent.id);a.equal(await service.bind(first.intent.id,'reference-main'),true);
 const valid={environment:'production',reference:'reference-main',merchantReference:first.intent.merchant_reference,shop:'shop-fixture',amount:'500',currency:'XOF',status:'SUCCESSFUL'};
 for(const deviation of [{amount:499},{currency:undefined},{merchantReference:'foo'},{shop:'other-shop'},{environment:'sandbox'}]){proof={...valid,...deviation};a.equal((await service.verify(valid.reference)).state,'unmatched');}
 proof={...valid,status:'PENDING'};a.equal((await service.verify(valid.reference)).state,'pending');proof=valid;
 const results=await Promise.all([service.verify(valid.reference),service.verify(valid.reference)]);a.deepEqual(results.map(r=>r.state),['applied','applied']);
 a.equal((await db.query('SELECT count(*)::int n FROM payments')).rows[0].n,1);a.equal((await db.query('SELECT count(*)::int n FROM test_paid_transitions')).rows[0].n,1);
 const late=await order();proof=await start(late,'reference-late');await db.query('INSERT INTO cash_receipts VALUES($1)',[late]);a.equal((await service.verify(proof.reference)).state,'review');
 const bad=await order();proof={...await start(bad,'reference-failed'),status:'FAILED'};a.equal((await service.verify(proof.reference)).state,'failed');a.equal((await service.reserve(bad)).created,true);
 a.equal((await db.query('SELECT count(*)::int n FROM payments')).rows[0].n,1);a.ok(reads>0);
 }finally{await db.close();}
});
