/**
 * 25 — Personnalisation par le PDG (points 3 et 4 de l'intervention complémentaire).
 * ---------------------------------------------------------------------------------------------
 * On vérifie des RÈGLES, pas des apparences :
 *   25.1  le PDG peut surcharger une seule interface : elle change, les autres non ;
 *   25.2  l'aperçu n'écrit RIEN : lire l'apparence ne modifie jamais la base ;
 *   25.3  une couleur illisible est refusée, avec un message compréhensible ;
 *   25.4  une valeur de forme inconnue est refusée (pas de réglage inventé) ;
 *   25.5  « appliquer à toute l'application » écrit partout ET efface les surcharges ;
 *   25.6  « rétablir » fait revenir une interface à la charte commune, sans toucher aux autres ;
 *   25.7  un marchand ne peut pas écraser une couleur imposée par le PDG ;
 *   25.8  les formes choisies sont exposées aux écrans (police, cartes, bordures, statuts) ;
 *   25.9  un gestionnaire sans droit de personnalisation est refusé ;
 *   25.10 l'apparence est réversible et rien n'est perdu (retour à l'état initial).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { freshDatabase, startServer, client, createUser, TEST_PASSWORD } = require('./helpers');

let pool; let serveur; let base; let pdg;
const etat = {};

async function connexion(identifiant, motDePasse = TEST_PASSWORD) {
  const c = client(base);
  const r = await c.post('/api/auth/login', { identifier: identifiant, password: motDePasse });
  assert.equal(r.status, 200, `connexion ${identifiant} : ${JSON.stringify(r.body)}`);
  return c;
}

test.before(async () => {
  pool = await freshDatabase();
  serveur = await startServer(pool);
  base = serveur.base;

  await createUser(pool, { email: 'pdg@apparence.ci', username: 'pdg25', displayName: 'PDG Apparence', admin: true, password: TEST_PASSWORD });
  pdg = await connexion('pdg25');
  // L'interface de test démarre propre : la base de test peut porter une migration antérieure.
  await pool.query("UPDATE apparence_interfaces SET accent_color = NULL, cartes = NULL, boutons = NULL, police = NULL, menu = NULL");
});

test.after(async () => { if (serveur) await serveur.close(); await pool.end(); });

test('25.1 — une surcharge ne touche QUE l’interface visée', async () => {
  const r = await pdg.put('/api/admin/apparence/marchand', {
    changements: { accent_color: '#B45309', cartes: 'plates' },
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const pub = await client(base).get('/api/public/settings');
  assert.equal(pub.body.data.interfaces.marchand.couleurs.accent_color.toUpperCase(), '#B45309');
  assert.equal(pub.body.data.interfaces.marchand.formes.cartes, 'plates');
  // Les autres interfaces gardent la charte commune.
  for (const cle of ['administration', 'equipe', 'client', 'connexion', 'inscription']) {
    assert.notEqual(pub.body.data.interfaces[cle].couleurs.accent_color.toUpperCase(), '#B45309', `${cle} ne doit pas changer`);
    assert.notEqual(pub.body.data.interfaces[cle].formes.cartes, 'plates', `${cle} ne doit pas changer de formes`);
  }
  etat.accentMarchand = pub.body.data.interfaces.marchand.couleurs.accent_color;
});

test('25.2 — consulter l’apparence n’écrit rien (l’aperçu ne peut pas appliquer)', async () => {
  const avant = await pool.query(
    "SELECT interface, accent_color, cartes, updated_at FROM apparence_interfaces ORDER BY interface");
  for (let i = 0; i < 3; i += 1) await pdg.get('/api/admin/apparence');
  const apres = await pool.query(
    "SELECT interface, accent_color, cartes, updated_at FROM apparence_interfaces ORDER BY interface");
  assert.deepEqual(apres.rows, avant.rows, 'aucune ligne ne doit avoir changé');
});

test('25.3 — une couleur illisible est refusée AVANT d’être enregistrée', async () => {
  const avant = (await pdg.get('/api/admin/apparence')).body.data.interfaces.administration.couleurs.accent_color;
  const refus = await pdg.put('/api/admin/apparence/administration', {
    changements: { accent_color: '#F6F8F5' },   // presque la couleur du fond
  });
  assert.equal(refus.status, 400, JSON.stringify(refus.body));
  assert.equal(refus.body.code, 'LOW_CONTRAST');
  assert.match(refus.body.error, /ne se lit pas sur le fond/);
  assert.match(refus.body.error, /minimum/);
  const apres = (await pdg.get('/api/admin/apparence')).body.data.interfaces.administration.couleurs.accent_color;
  assert.equal(apres, avant, 'le refus ne doit rien avoir écrit');
});

test('25.4 — une valeur de forme inconnue est refusée', async () => {
  const refus = await pdg.put('/api/admin/apparence/administration', { changements: { cartes: 'liquide' } });
  assert.equal(refus.status, 400);
  assert.equal(refus.body.code, 'BAD_SHAPE');
  assert.match(refus.body.error, /Cartes et panneaux/);
});

test('25.5 — « toute l’application » écrit partout et efface les surcharges', async () => {
  const r = await pdg.put('/api/admin/apparence/global', {
    portee: 'toutes', changements: { accent_color: '#0B5B55', boutons: 'carres' },
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const pub = (await client(base).get('/api/public/settings')).body.data.interfaces;
  for (const cle of ['global', 'connexion', 'client', 'inscription', 'administration', 'marchand', 'equipe']) {
    assert.equal(pub[cle].couleurs.accent_color.toUpperCase(), '#0B5B55', `${cle} doit suivre`);
    assert.equal(pub[cle].formes.boutons, 'carres', `${cle} doit suivre`);
  }
  // La surcharge précédente du marchand a bien été remplacée (elle n'« écrase » plus le global).
  assert.ok(!pub.marchand.forcees.includes('accent_color'), 'plus aucune surcharge après application globale');
});

test('25.6 — « rétablir » ramène une interface à la charte commune', async () => {
  await pdg.put('/api/admin/apparence/equipe', { changements: { accent_color: '#1D4ED8' } });
  let pub = (await client(base).get('/api/public/settings')).body.data.interfaces;
  assert.equal(pub.equipe.couleurs.accent_color.toUpperCase(), '#1D4ED8');
  const avantAdmin = pub.administration.couleurs.accent_color;

  const r = await pdg.delete('/api/admin/apparence/equipe');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  pub = (await client(base).get('/api/public/settings')).body.data.interfaces;
  assert.equal(pub.equipe.couleurs.accent_color, avantAdmin, 'l’équipe reprend la valeur commune');
  assert.deepEqual(pub.equipe.forcees, [], 'aucune surcharge ne subsiste');
});

test('25.7 — un marchand ne peut pas écraser les couleurs du PDG', async () => {
  const marchandId = await createUser(pool, {
    email: 'marchand@apparence.ci', username: 'marchand.apparence', displayName: 'Marchand Apparence',
    roles: ['merchant'], status: 'active',
  });
  const { rows } = await pool.query(
    `INSERT INTO venues (name, slug, venue_type, owner_id, city, status, phone)
     VALUES ('Chez Apparence', 'chez-apparence', 'maquis', $1, 'Abidjan', 'active', '0709000099') RETURNING id`,
    [marchandId]);
  await pool.query("INSERT INTO venue_members (venue_id, user_id, role_code) VALUES ($1,$2,'merchant')", [rows[0].id, marchandId]);
  const c = await connexion('marchand.apparence');

  for (const corps of [{ couleurs: { accent: '#FF0000' } }, { colors: { accent: '#FF0000' } }, { theme: 'noir_or' }]) {
    const refus = await c.patch(`/api/venues/${rows[0].id}`, corps);
    assert.equal(refus.status, 403, JSON.stringify(corps));
    assert.equal(refus.body.code, 'ADMIN_ONLY_COLORS');
  }
  // Et la couleur du PDG n'a pas bougé.
  const pub = (await client(base).get('/api/public/settings')).body.data.interfaces;
  assert.equal(pub.marchand.couleurs.accent_color.toUpperCase(), '#0B5B55');
});

test('25.8 — les formes choisies parviennent aux écrans', async () => {
  const r = await pdg.put('/api/admin/apparence/administration', {
    changements: { police: 'serif', taille_texte: 'grande', cartes: 'ombrées', bordures: 'marquee',
      menu: 'clair', notifications: 'bandeau', statuts: 'pastilles' },
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const pub = (await client(base).get('/api/public/settings')).body.data.interfaces.administration;
  assert.equal(pub.formes.police, 'serif');
  assert.equal(pub.formes.taille_texte, 'grande');
  assert.equal(pub.formes.cartes, 'ombrées');
  assert.equal(pub.formes.bordures, 'marquee');
  assert.equal(pub.formes.menu, 'clair');
  assert.equal(pub.formes.notifications, 'bandeau');
  assert.equal(pub.formes.statuts, 'pastilles');
  // Les autres interfaces n'ont pas hérité de ces formes.
  const client6 = (await client(base).get('/api/public/settings')).body.data.interfaces.client;
  assert.equal(client6.formes.police, 'systeme', 'la police du global reste la valeur par défaut');
});

test('25.9 — un gestionnaire sans droit de personnalisation est refusé', async () => {
  await createUser(pool, {
    email: 'gest@apparence.ci', username: 'gest.apparence', displayName: 'Gestionnaire Apparence',
    roles: ['platform_manager'], status: 'active',
  });
  const c = await connexion('gest.apparence');
  const lecture = await c.get('/api/admin/apparence');
  assert.equal(lecture.status, 403, JSON.stringify(lecture.body));
  const ecriture = await c.put('/api/admin/apparence/marchand', { changements: { accent_color: '#000000' } });
  assert.equal(ecriture.status, 403);
});

test('25.10 — l’apparence est réversible : retour à la charte commune, rien de perdu', async () => {
  const r = await pdg.put('/api/admin/apparence/global', {
    portee: 'toutes',
    changements: { accent_color: '#0F766E', cartes: 'bordées', boutons: 'arrondis', police: 'systeme',
      taille_texte: 'normale', bordures: 'fine', menu: 'sombre', notifications: 'pastille', statuts: 'etiquettes' },
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const pub = (await client(base).get('/api/public/settings')).body.data;
  assert.equal(pub.accentColor.toUpperCase(), '#0F766E');
  assert.equal(pub.interfaces.administration.formes.cartes, 'bordées');
  assert.equal(pub.interfaces.marchand.formes.menu, 'sombre');
  // L'historique des applications garde la trace de chaque geste.
  const { rows } = await pool.query('SELECT interface, portee FROM apparence_historique ORDER BY id');
  assert.ok(rows.length >= 5, `historique conservé (${rows.length} lignes)`);
  assert.ok(rows.some((l) => l.portee === 'toutes'));
});
