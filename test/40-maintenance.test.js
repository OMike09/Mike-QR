'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { freshDatabase, startServer, client, createUser, TEST_PASSWORD } = require('./helpers');
const { createMaintenanceService } = require('../src/modules/admin/maintenance');

let pool; let server; let base; let admin; let manager; let marchand; let adminId; let managerId; let marchandId; let venueId;

async function connecter(username) {
  const api = client(base);
  const response = await api.post('/api/auth/login', { identifier: username, password: TEST_PASSWORD });
  assert.equal(response.status, 200, `connexion ${username}: ${JSON.stringify(response.body)}`);
  return api;
}

function plage(decalageDebut, duree = 60) {
  const start = new Date(Date.now() + decalageDebut * 60_000);
  const end = new Date(start.getTime() + duree * 60_000);
  return { startsAt: start.toISOString(), endsAt: end.toISOString() };
}

async function creerMaintenance(input = {}) {
  const window = await admin.post('/api/admin/maintenance', {
    title: 'Maintenance ciblée', message: 'Information de maintenance pour les utilisateurs.',
    ...plage(-2), targets: [{ type: 'role', value: 'merchant' }], ...input,
  });
  assert.equal(window.status, 201, JSON.stringify(window.body));
  return window.body.data;
}

test.before(async () => {
  pool = await freshDatabase();
  server = await startServer(pool);
  base = server.base;
  adminId = await createUser(pool, { username: 'admin.maintenance', displayName: 'Admin Maintenance', admin: true });
  managerId = await createUser(pool, { username: 'manager.maintenance', displayName: 'Gestionnaire Maintenance', roles: ['platform_manager'] });
  marchandId = await createUser(pool, { username: 'marchand.maintenance', displayName: 'Marchand Maintenance', roles: ['merchant'] });
  const venue = await pool.query(
    `INSERT INTO venues (owner_id,name,slug,venue_type,city,status)
     VALUES ($1,'Établissement Maintenance','maintenance-test','restaurant','Abidjan','active') RETURNING id`, [marchandId]);
  venueId = venue.rows[0].id;
  admin = await connecter('admin.maintenance');
  manager = await connecter('manager.maintenance');
  marchand = await connecter('marchand.maintenance');
});

test('40.1 — administration protégée, options réelles et routes statiques non confondues avec un ID', async () => {
  assert.equal((await client(base).get('/api/admin/maintenance')).status, 401);
  const interdit = await manager.get('/api/admin/maintenance');
  assert.equal(interdit.status, 403);
  assert.equal(interdit.body.code, 'MISSING_PERMISSION');

  const liste = await admin.get('/api/admin/maintenance?limit=50');
  assert.equal(liste.status, 200, JSON.stringify(liste.body));
  assert.ok(Array.isArray(liste.body.data));
  const options = await admin.get('/api/admin/maintenance/options');
  assert.equal(options.status, 200, JSON.stringify(options.body));
  assert.ok(options.body.data.venues.some((venue) => venue.id === venueId));
  assert.ok(options.body.data.roles.some((role) => role.code === 'merchant'));
  assert.ok(options.body.data.users.some((user) => user.id === marchandId));
  assert.ok(options.body.data.functions.some((item) => item.code === 'payments'));

  const page = await fetch(`${base}/admin/`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /data-vue="maintenance"/);
  assert.match(html, /maintenance\.js/);
  const js = await fetch(`${base}/admin/maintenance.js`);
  assert.equal(js.status, 200);
  assert.match(await js.text(), /MaintenanceAdmin/);
});

test('40.2 — une fenêtre active publie un avis ciblé, sans bloquer les autres comptes', async () => {
  const notice = await creerMaintenance();
  assert.equal(notice.status, 'scheduled');
  assert.equal(notice.effective_status, 'active');
  assert.equal(notice.targets[0].type, 'role');
  assert.equal(notice.targets[0].value, 'merchant');

  const visible = await marchand.get('/api/maintenance/current');
  assert.equal(visible.status, 200, JSON.stringify(visible.body));
  assert.equal(visible.body.data.id, notice.id);
  assert.equal(visible.body.data.title, notice.title);
  assert.equal((await manager.get('/api/maintenance/current')).body.data, null,
    'un compte hors cible ne reçoit pas l’avis');

  // L’avis ne déclenche aucune mesure de blocage : une requête métier reste disponible.
  const me = await marchand.get('/api/auth/me');
  assert.equal(me.status, 200);

  const ajout = await admin.post(`/api/admin/maintenance/${notice.id}/exemptions`, {
    userId: marchandId, reason: 'Compte d’astreinte',
  });
  assert.equal(ajout.status, 200, JSON.stringify(ajout.body));
  assert.equal(ajout.body.data.exemptions.length, 1);
  assert.equal((await marchand.get('/api/maintenance/current')).body.data, null,
    'l’exemption masque l’avis pour le compte choisi');

  const retrait = await admin.del(`/api/admin/maintenance/${notice.id}/exemptions/${marchandId}`);
  assert.equal(retrait.status, 200, JSON.stringify(retrait.body));
  assert.equal((await marchand.get('/api/maintenance/current')).body.data.id, notice.id);

  const fin = await admin.post(`/api/admin/maintenance/${notice.id}/complete`, {});
  assert.equal(fin.status, 200);
  assert.equal(fin.body.data.status, 'completed');
  assert.equal((await marchand.get('/api/maintenance/current')).body.data, null);
});

test('40.3 — les fenêtres futures se modifient, les cibles établissement/fonction et les dates sont validées', async () => {
  const upcoming = await creerMaintenance({
    title: 'Maintenance future', ...plage(120, 90), targets: [{ type: 'venue', value: venueId }],
  });
  assert.equal(upcoming.effective_status, 'scheduled');
  const detail = await admin.get(`/api/admin/maintenance/${upcoming.id}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.data.targets[0].label, 'Établissement Maintenance');

  const miseAJour = await admin.patch(`/api/admin/maintenance/${upcoming.id}`, {
    title: 'Fenêtre mise à jour', targets: [{ type: 'function', value: 'payments' }],
  });
  assert.equal(miseAJour.status, 200, JSON.stringify(miseAJour.body));
  assert.equal(miseAJour.body.data.title, 'Fenêtre mise à jour');
  assert.equal(miseAJour.body.data.targets[0].label, 'Paiements');
  assert.equal((await marchand.get('/api/maintenance/current')).body.data, null,
    'une maintenance future n’est pas prématurément diffusée');

  const dateInvalide = await admin.post('/api/admin/maintenance', {
    title: 'Dates incorrectes', message: 'Une plage invalide.',
    startsAt: new Date(Date.now() + 60_000).toISOString(),
    endsAt: new Date(Date.now() - 60_000).toISOString(),
    targets: [{ type: 'all', value: '*' }],
  });
  assert.equal(dateInvalide.status, 400);
  assert.equal(dateInvalide.body.code, 'MAINTENANCE_RANGE');

  const cibleInconnue = await admin.post('/api/admin/maintenance', {
    title: 'Cible inconnue', message: 'Une cible invalide.', ...plage(120),
    targets: [{ type: 'function', value: 'unknown' }],
  });
  assert.equal(cibleInconnue.status, 400);
  assert.equal(cibleInconnue.body.code, 'MAINTENANCE_TARGET_FUNCTION');

  const annulee = await admin.post(`/api/admin/maintenance/${upcoming.id}/cancel`, {});
  assert.equal(annulee.status, 200);
  assert.equal(annulee.body.data.effective_status, 'cancelled');
  const refusModification = await admin.patch(`/api/admin/maintenance/${upcoming.id}`, { title: 'Ne pas modifier' });
  assert.equal(refusModification.status, 409);
  assert.equal(refusModification.body.code, 'MAINTENANCE_NOT_EDITABLE');
});

test('40.4 — le ciblage par établissement et la trace d’audit sont appliqués côté service et base', async () => {
  const window = await creerMaintenance({
    title: 'Maintenance établissement', ...plage(-1), targets: [{ type: 'venue', value: venueId }],
  });
  const service = createMaintenanceService({ pool });
  const matching = await service.pourRequete({ userId: marchandId, roles: ['merchant'], venueId });
  assert.equal(matching.id, window.id);
  const otherVenue = await pool.query(
    `INSERT INTO venues (owner_id,name,slug,venue_type,city,status)
     VALUES ($1,'Autre établissement','maintenance-other','restaurant','Abidjan','active') RETURNING id`, [marchandId]);
  assert.equal(await service.pourRequete({ userId: marchandId, roles: ['merchant'], venueId: otherVenue.rows[0].id }), null);

  const audit = await pool.query(
    `SELECT action,actor_id,entity_type FROM audit_log WHERE entity_type='maintenance' AND entity_id=$1 ORDER BY id`, [window.id]);
  assert.ok(audit.rows.some((row) => row.action === 'maintenance.scheduled' && row.actor_id === adminId));
  assert.ok(audit.rows.every((row) => row.entity_type === 'maintenance'));
});

test('40.5 — une cible fonctionnelle n’est annoncée qu’à la fonction demandée', async () => {
  const functionWindow = await creerMaintenance({
    title: 'Maintenance paiements active', ...plage(-1), targets: [{ type: 'function', value: 'payments' }],
  });
  const horsCible = await manager.get('/api/maintenance/current?function=orders');
  assert.equal(horsCible.status, 200);
  assert.equal(horsCible.body.data, null);
  const cible = await manager.get('/api/maintenance/current?function=payments');
  assert.equal(cible.status, 200, JSON.stringify(cible.body));
  assert.equal(cible.body.data.id, functionWindow.id);
  const invalide = await manager.get('/api/maintenance/current?function=admin%20OR%201%3D1');
  assert.equal(invalide.status, 400);
  assert.equal(invalide.body.code, 'MAINTENANCE_FUNCTION');
});

test.after(async () => {
  try { await server?.close(); } catch (_) { /* déjà fermé */ }
  try { await pool?.end(); } catch (_) { /* déjà fermé */ }
});

test('40.6 — le blocage refuse les API et la fermeture restaure une session existante', async () => {
  const window = await creerMaintenance({ title: 'Blocage de test', ...plage(-1),
    blocking: true, targets: [{ type: 'all' }] });
  const notice = await manager.get('/api/maintenance/current');
  assert.equal(notice.body.data.blocking, true);
  const refused = await manager.get('/api/admin/maintenance');
  assert.equal(refused.status, 503);
  assert.equal(refused.body.code, 'MAINTENANCE_ACTIVE');
  assert.equal((await admin.get('/api/admin/maintenance')).status, 200);
  assert.equal((await admin.post(`/api/admin/maintenance/${window.id}/complete`, {})).status, 200);
  assert.equal((await manager.get('/api/admin/maintenance')).status, 403);
});

test('40.7 — bande publique : brouillon privé, planification, publication, suspension, restauration', async () => {
  const pub = client(base);
  assert.equal((await pub.get('/api/admin/ticker')).status, 401);
  const config = { enabled: true, messages: [{ message: 'Visible', priority: 3 }, { message: 'Futur', start: '2099-01-01' }] };
  async function change(action, index) {
    const r = await fetch(`${base}/api/admin/ticker`, {method:'PUT', headers:{'Content-Type':'application/json',Cookie:admin.cookie}, body:JSON.stringify({ action,index,config })});
    assert.equal(r.status,200,await r.text());
  }
  await change('save');
  assert.equal((await pub.get('/api/public/ticker')).body.data,null);
  await change('publish');
  assert.deepEqual((await pub.get('/api/public/ticker')).body.data.messages.map(m=>m.message),['Visible']);
  await change('pause');
  assert.equal((await pub.get('/api/public/ticker')).body.data,null);
  await change('restore',0);
  assert.equal((await admin.get('/api/admin/ticker')).body.data.draft.messages.length,2);
});

test('messagerie : échange, déduplication, lecture et isolation', async () => {
  const { randomUUID } = require('node:crypto');
  const payload={venueId,recipientId:marchandId,key:randomUUID(),body:'Message privé de la direction'};
  const first=await admin.post('/api/messages',payload);
  assert.equal(first.status,200,JSON.stringify(first.body));
  assert.equal((await admin.post('/api/messages',payload)).body.data.id,first.body.data.id);
  assert.equal((await manager.get('/api/messages')).body.data.length,0);
  assert.equal((await manager.post('/api/messages',{...payload,key:randomUUID()})).status,404);
  assert.equal((await manager.post(`/api/messages/${first.body.data.id}/read`)).status,404);
  assert.equal((await marchand.get('/api/messages/unread')).body.data.count,1);
  assert.equal((await marchand.get('/api/messages?box=inbox')).body.data[0].recu,true);
  assert.equal((await marchand.post(`/api/messages/${first.body.data.id}/read`)).status,200);
  assert.equal((await marchand.get('/api/messages/unread')).body.data.count,0);
  assert.equal((await marchand.post('/api/messages',{venueId,recipientId:adminId,key:randomUUID(),body:'Réponse reçue'})).status,200);
  assert.equal((await admin.get('/api/messages/unread')).body.data.count,1);
  const threads=await admin.get('/api/messages/conversations');
  assert.equal(threads.status,200,JSON.stringify(threads.body));
  assert.equal(threads.body.data.length,1);
  assert.equal(threads.body.data[0].peer_id,marchandId);
  assert.equal(threads.body.data[0].unread,1);
  assert.deepEqual((await manager.get('/api/messages/conversations')).body.data,[]);
  assert.equal((await manager.post('/api/messages/conversations/read',{peerId:marchandId,venueId})).body.data.updated,0);
  assert.equal((await admin.get(`/api/messages?peer=${marchandId}&venue=${venueId}&limit=1`)).body.data.length,1);
  assert.equal((await admin.post('/api/messages/conversations/read',{peerId:marchandId,venueId})).body.data.updated,1);
  assert.equal((await admin.get('/api/messages/unread')).body.data.count,0);

});

test('messagerie : le flux authentifié fournit le compteur durable à la reconnexion', async () => {
  const noSession=await fetch(`${base}/api/messages/events`);
  assert.equal(noSession.status,401);
  assert.equal((await marchand.post('/api/messages',{venueId,recipientId:adminId,key:require('node:crypto').randomUUID(),body:'Message pour la reconnexion'})).status,200);
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),5000);
  try {
    const res=await fetch(`${base}/api/messages/events`,{headers:{cookie:admin.cookie},signal:controller.signal});
    assert.match(res.headers.get('content-type'),/text\/event-stream/);
    const reader=res.body.getReader(); let text='';
    while(!text.includes('"count":1')){const chunk=await reader.read();assert.equal(chunk.done,false);text+=new TextDecoder().decode(chunk.value);}
    assert.match(text,/event: change/);
  }finally{clearTimeout(timer);controller.abort();}
});

test('les images des messages ne sont servies qu’aux participants autorisés', async () => {
  const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==';
  const {randomUUID}=require('node:crypto');
  const {status,body}=await admin.post('/api/messages',{venueId,recipientId:marchandId,key:randomUUID(),image});
  assert.equal(status,200,JSON.stringify(body));
  const path=`${base}/api/messages/${body.data.id}/image`;
  assert.equal((await fetch(path,{headers:{cookie:manager.cookie}})).status,404);
  const seen=await fetch(path,{headers:{cookie:marchand.cookie}});
  assert.equal(seen.status,200);assert.equal(seen.headers.get('content-type'),'image/png');
  assert.equal(Buffer.from(await seen.arrayBuffer()).toString('base64'),image.split(',')[1]);
});

test('messagerie : gérant et serveur du même établissement échangent sans exposer le fil aux tiers',async()=>{
 const g=await createUser(pool,{username:'gerant.messages',displayName:'Gérant test',roles:['venue_manager']});
 const w=await createUser(pool,{username:'serveuse.messages',displayName:'Serveuse test',roles:['waitress']});
 await pool.query(`INSERT INTO venue_members(venue_id,user_id,role_code,status) VALUES($1,$2,'venue_manager','active'),($1,$3,'waitress','active')`,[venueId,g,w]);
 const managerLocal=await connecter('gerant.messages'),waitress=await connecter('serveuse.messages');
 const key=()=>require('node:crypto').randomUUID();
 const send=await managerLocal.post('/api/messages',{venueId,recipientId:w,key:key(),body:'Préparation du service'});
 assert.equal(send.status,200,JSON.stringify(send.body));
 assert.equal((await waitress.post('/api/messages',{venueId,recipientId:g,key:key(),body:'Bien reçu'})).status,200);
 assert.equal((await waitress.get('/api/messages/conversations')).body.data[0].peer_id,g);
 assert.equal((await waitress.get('/api/messages/unread')).body.data.count,1);
 assert.equal((await marchand.get(`/api/messages?peer=${w}&venue=${venueId}`)).body.data.length,0);
 assert.equal((await manager.get(`/api/messages?peer=${w}&venue=${venueId}`)).body.data.length,0);
});
