'use strict';

// Crée le compte administrateur général (PDG) d'une base NEUVE, en production.
// Aucun mot de passe n'est écrit dans le code : il est saisi au clavier (ou fourni par
// ADMIN_PASSWORD pour une installation automatisée), et le changement est imposé à la
// première connexion.
//
//   node tools/creer-proprietaire.js --identifiant admin --nom "Awa Traoré"
//                                    [--email contact@mikedigital.com] [--telephone +225...]
//
// Refuse de s'exécuter s'il existe déjà un administrateur général : le script ne modifie
// jamais un compte existant.

const readline = require('node:readline/promises');
const { stdin, stdout } = require('node:process');
const { createPool } = require('../src/db/pool');
const { hashPassword, validatePassword } = require('../src/modules/security/passwords');

function argument(nom, defaut = null) {
  const position = process.argv.indexOf(`--${nom}`);
  return position > -1 && process.argv[position + 1] ? process.argv[position + 1] : defaut;
}

/** Saisie masquée : le mot de passe ne s'affiche jamais à l'écran. */
async function demanderMasque(question) {
  const rl = readline.createInterface({ input: stdin, output: stdout, terminal: true });
  const reponse = await rl.question(question);
  rl.close();
  stdout.write('\n');
  return reponse;
}

(async () => {
  const identifiant = String(argument('identifiant', '')).trim();
  const nom = String(argument('nom', '')).trim();
  const email = String(argument('email', '')).trim().toLowerCase() || null;
  const telephone = String(argument('telephone', '')).trim();
  if (!identifiant || !nom) {
    console.error('Usage : node tools/creer-proprietaire.js --identifiant <identifiant> --nom "<Nom Prénom>" [--email ...] [--telephone ...]');
    process.exit(2);
  }

  const pool = createPool();
  try {
    const { rows } = await pool.query(
      "SELECT count(*)::int AS n FROM users WHERE is_platform_admin AND deleted_at IS NULL");
    if (rows[0].n > 0) {
      console.error('Un administrateur général existe déjà : ce script ne modifie aucun compte existant.');
      process.exit(1);
    }
    const { rows: pris } = await pool.query('SELECT 1 FROM users WHERE username = $1 OR email = $2', [identifiant, email]);
    if (pris.length) {
      console.error('Cet identifiant ou cet e-mail est déjà utilisé.');
      process.exit(1);
    }

    let motDePasse = process.env.ADMIN_PASSWORD || '';
    if (!motDePasse) motDePasse = await demanderMasque('Mot de passe du compte principal : ');
    const controle = validatePassword(motDePasse);
    if (!controle.ok) {
      console.error(`Mot de passe refusé : ${controle.message}`);
      process.exit(1);
    }

    const hash = await hashPassword(motDePasse);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: cree } = await client.query(
        `INSERT INTO users (email, username, display_name, phone, password_hash, password_algo,
                            status, is_platform_admin, must_change_password, email_verified_at)
         VALUES ($1::text,$2::text,$3::text,$4::text,$5::text,'bcrypt','active',true,true,now()) RETURNING id`,
        [email, identifiant, nom, telephone, hash]);
      const id = cree[0].id;
      await client.query("INSERT INTO user_roles (user_id, role_code) VALUES ($1,'platform_admin')", [id]);
      // Table de protection : ce compte ne pourra plus être suspendu, rétrogradé ni supprimé.
      await client.query('INSERT INTO platform_owners (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [id]);
      await client.query(
        `INSERT INTO audit_log (actor_id, actor_label, actor_role, action, entity_type, entity_id, summary)
         VALUES ($1::uuid,$2::text,'platform_admin','platform_owner.created','user',$1::text,$3::text)`,
        [id, nom, 'Création du compte principal de la plateforme (installation).']);
      await client.query('COMMIT');
    } catch (erreur) {
      await client.query('ROLLBACK');
      throw erreur;
    } finally { client.release(); }

    console.log(`Compte principal créé : ${identifiant} (${nom}).`);
    console.log('Le changement de mot de passe sera imposé à la première connexion.');
    console.log('Connectez-vous sur /admin/ puis supprimez ADMIN_PASSWORD de l’environnement.');
  } catch (erreur) {
    console.error('Échec :', erreur.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
})();
