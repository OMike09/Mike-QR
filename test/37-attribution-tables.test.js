'use strict';

// Module 9 : affectation protégée table/serveur, lecture « mes tables » et journal conservé.
const test = require('node:test');
const assert = require('node:assert/strict');
const { freshDatabase, startServer, client, createUser, TEST_PASSWORD } = require('./helpers');
let pool; let server; let base; let marchand; let serveurA; let serveurB; let venueId; let tableId;
async function connecter(login) {
  const c=client(base); const r=await c.post('/api/auth/login',{identifier:login,password:TEST_PASSWORD});
  assert.equal(r.status,200,JSON.stringify(r.body)); return c;
}
test.before(async()=>{
  pool=await freshDatabase(); server=await startServer(pool); base=server.base;
  const owner=await createUser(pool,{username:'owner.table37',displayName:'Marchand Table 37',roles:['merchant']});
  const waiterA=await createUser(pool,{username:'serveur.a37',displayName:'Serveur Alpha',roles:['waiter']});
  const waiterB=await createUser(pool,{username:'serveur.b37',displayName:'Serveur Bêta',roles:['waitress']});
  venueId=(await pool.query(`INSERT INTO venues(owner_id,name,slug,status) VALUES($1,'Salle 37','salle-37','active') RETURNING id`,[owner])).rows[0].id;
  await pool.query(`INSERT INTO venue_members(venue_id,user_id,role_code,status) VALUES($1,$2,'waiter','active'),($1,$3,'waitress','active')`,[venueId,waiterA,waiterB]);
  tableId=(await pool.query(`INSERT INTO service_points(venue_id,kind,label,number) VALUES($1,'table','Table 05',5) RETURNING id`,[venueId])).rows[0].id;
  marchand=await connecter('owner.table37'); serveurA=await connecter('serveur.a37'); serveurB=await connecter('serveur.b37');
  serveurA.userId=waiterA; serveurB.userId=waiterB;
});
test.after(async()=>{await server.close();await pool.end();});

test('37.1 — seul un responsable autorisé peut attribuer; un serveur ne peut pas forger le destinataire',async()=>{
  const interdit=await serveurA.put(`/api/venues/${venueId}/tables/${tableId}/assignment`,{userId:serveurB.userId});
  assert.equal(interdit.status,403);
  const invalide=await marchand.put(`/api/venues/${venueId}/tables/${tableId}/assignment`,{userId:'00000000-0000-0000-0000-000000000000'});
  assert.equal(invalide.status,404);
  const attribution=await marchand.put(`/api/venues/${venueId}/tables/${tableId}/assignment`,{userId:serveurA.userId,note:'Service du soir'});
  assert.equal(attribution.status,200,JSON.stringify(attribution.body));
  const tables=await serveurA.get(`/api/venues/${venueId}/tables?mine=1`);
  assert.equal(tables.status,200); assert.equal(tables.body.data.length,1);
  assert.equal(tables.body.data[0].assigned_user_id,serveurA.userId);
  assert.equal((await serveurB.get(`/api/venues/${venueId}/tables?mine=1`)).body.data.length,0);
  assert.equal((await serveurA.get(`/api/venues/${venueId}/tables`)).body.data.length,1,'la vue générale reste consultable');
});

test('37.2 — réattribution clôture l’ancienne ligne, et l’historique reste consultable',async()=>{
  const changement=await marchand.put(`/api/venues/${venueId}/tables/${tableId}/assignment`,{userId:serveurB.userId});
  assert.equal(changement.status,200,JSON.stringify(changement.body));
  const history=await marchand.get(`/api/venues/${venueId}/tables/${tableId}/assignment-history`);
  assert.equal(history.status,200);
  assert.equal(history.body.data.length,2);
  assert.ok(history.body.data[0].ended_at===null,'la nouvelle affectation est active');
  assert.ok(history.body.data[1].ended_at,'l’ancienne affectation est clôturée, pas effacée');
  const compte=await pool.query(`SELECT count(*)::int AS n FROM table_assignments WHERE venue_id=$1 AND service_point_id=$2 AND ended_at IS NULL`,[venueId,tableId]);
  assert.equal(compte.rows[0].n,1,'l’index unique empêche deux affectations actives');
  assert.equal((await serveurB.get(`/api/venues/${venueId}/tables?mine=1`)).body.data[0].assigned_user_name,'Serveur Bêta');
});

test('37.3 — retirer une attribution ferme le lien sans supprimer son historique',async()=>{
  const retire=await marchand.del(`/api/venues/${venueId}/tables/${tableId}/assignment`,{note:'Fin du service'});
  assert.equal(retire.status,200,JSON.stringify(retire.body));
  const tables=await marchand.get(`/api/venues/${venueId}/tables`);
  assert.equal(tables.body.data[0].assigned_user_id,null);
  const history=await marchand.get(`/api/venues/${venueId}/tables/${tableId}/assignment-history`);
  assert.equal(history.body.data.length,2);
  assert.ok(history.body.data[0].ended_at);
});

test('37.4 — deux attributions concurrentes laissent une seule affectation active',async()=>{
  const [a,b]=await Promise.all([
    marchand.put(`/api/venues/${venueId}/tables/${tableId}/assignment`,{userId:serveurA.userId}),
    marchand.put(`/api/venues/${venueId}/tables/${tableId}/assignment`,{userId:serveurB.userId}),
  ]);
  assert.deepEqual([a.status,b.status],[200,200]);
  const actifs=await pool.query(`SELECT user_id FROM table_assignments WHERE venue_id=$1 AND service_point_id=$2 AND ended_at IS NULL`,[venueId,tableId]);
  assert.equal(actifs.rows.length,1);
  assert.ok([serveurA.userId,serveurB.userId].includes(actifs.rows[0].user_id));
});

test('une table partagée apparaît une seule fois et dans Mes Tables des deux serveurs',async()=>{
  const route=`/api/venues/${venueId}/tables`;
  assert.equal((await marchand.put(`${route}/${tableId}/assignment`,{userId:serveurA.userId})).status,200);
  assert.equal((await marchand.put(`${route}/${tableId}/assignment`,{userId:serveurB.userId,shared:true})).status,200);
  const active=await pool.query('SELECT user_id FROM table_assignments WHERE service_point_id=$1 AND ended_at IS NULL',[tableId]);
  assert.equal(active.rows.length,2);
  const {createTableService}=require('../src/modules/tables/service');
  const svc=createTableService({pool});
  assert.equal((await svc.list(venueId)).filter(t=>t.id===tableId).length,1);
  for(const user of [serveurA,serveurB])assert.ok((await svc.list(venueId,{userId:user.userId})).some(t=>t.id===tableId));
  assert.equal((await marchand.put(`${route}/${tableId}/assignment`,{userId:serveurA.userId})).status,200);
  assert.equal((await svc.list(venueId,{userId:serveurB.userId})).some(t=>t.id===tableId),false);
});

test('37.5 — suspendre un serveur clôt automatiquement son affectation active',async()=>{
  const actifs=await pool.query(`SELECT user_id FROM table_assignments WHERE venue_id=$1 AND service_point_id=$2 AND ended_at IS NULL`,[venueId,tableId]);
  assert.equal(actifs.rows.length,1);
  const member=(await pool.query(`SELECT id FROM venue_members WHERE venue_id=$1 AND user_id=$2`,[venueId,actifs.rows[0].user_id])).rows[0];
  const suspension=await marchand.post(`/api/venues/${venueId}/staff/${member.id}/statut`,{statut:'suspended',motif:'Fin de contrat'});
  assert.equal(suspension.status,200,JSON.stringify(suspension.body));
  const apres=await pool.query(`SELECT count(*)::int AS n FROM table_assignments WHERE venue_id=$1 AND service_point_id=$2 AND ended_at IS NULL`,[venueId,tableId]);
  assert.equal(apres.rows[0].n,0);
  const history=await marchand.get(`/api/venues/${venueId}/tables/${tableId}/assignment-history`);
  assert.ok(history.body.data[0].ended_at,'l’affectation active a été clôturée et conservée');
});

test('37.6 — archiver une table clôture son affectation sans supprimer l’historique',async()=>{
  const serveurActif=(await pool.query(`SELECT vm.user_id FROM venue_members vm JOIN users u ON u.id=vm.user_id
    WHERE vm.venue_id=$1 AND vm.status='active' AND u.status='active' AND vm.role_code IN ('waiter','waitress') LIMIT 1`,[venueId])).rows[0];
  assert.ok(serveurActif);
  const autreTable=(await pool.query(`INSERT INTO service_points(venue_id,kind,label,number) VALUES($1,'table','Table 06',6) RETURNING id`,[venueId])).rows[0].id;
  const affecter=await marchand.put(`/api/venues/${venueId}/tables/${autreTable}/assignment`,{userId:serveurActif.user_id});
  assert.equal(affecter.status,200,JSON.stringify(affecter.body));
  const archiver=await marchand.del(`/api/venues/${venueId}/tables/${autreTable}`,{motif:'Fin d’aménagement'});
  assert.equal(archiver.status,200,JSON.stringify(archiver.body));
  const ligne=await pool.query(`SELECT ended_at FROM table_assignments WHERE venue_id=$1 AND service_point_id=$2`,[venueId,autreTable]);
  assert.ok(ligne.rows[0].ended_at);
});

