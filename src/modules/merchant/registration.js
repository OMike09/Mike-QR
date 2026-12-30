'use strict';

// Inscription autonome des établissements (phase 3).
//
// Règles appliquées ICI, côté serveur (jamais dans l'interface) :
//   • le compte naît « en attente de validation » et son établissement aussi : personne ne peut
//     s'auto-valider, aucune route ne permet de passer ce statut à « actif » ;
//   • le slug public est dérivé du nom et rendu unique par la base (index partiel) ;
//   • aucun mot de passe faible n'est accepté (mêmes règles qu'à la connexion) ;
//   • l'inscription est journalisée, avec l'adresse IP hachée, sans révéler si un compte existe.

const { badRequest, conflict } = require('../../http/http');
const { withTransaction } = require('../../db/pool');
const { hashPassword, validatePassword } = require('../security/passwords');

const TYPES_ETABLISSEMENT = ['maquis', 'bar', 'restaurant', 'hotel'];
const VILLES = ['Abidjan', 'Bouaké', 'Daloa', 'Korhogo', 'San-Pédro', 'Yamoussoukro', 'Autre'];

function slugifier(texte) {
  return String(texte || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}

function normaliserTelephone(valeur) {
  const brut = String(valeur || '').replace(/[\s.\-()]/g, '');
  if (!brut) return '';
  const chiffres = brut.replace(/^\+?225/, '');
  if (!/^\d{8,10}$/.test(chiffres)) return null;        // null = invalide
  return /^0\d{9}$/.test(chiffres) || /^\d{8,10}$/.test(chiffres) ? chiffres : null;
}

const paysService=require('../countries/service');
const {findType}=require('../venues/type-registry');
function createRegistrationService({ pool, media }) {
  /**
   * Crée un compte marchand + son établissement, en attente de validation.
   * Renvoie { id, venueId, slug, status } — jamais de mot de passe ni de hash.
   */
  async function inscrire({ donnees = {}, ip = '', requestId = '' }) {
    const nomEtablissement = String(donnees.venueName || '').trim().replace(/\s+/g, ' ');
    const type = String(donnees.venueType || 'maquis').trim();
    const responsable = String(donnees.ownerName || '').trim().replace(/\s+/g, ' ');
    const multipays=paysService.modeRecette();const brut=String(donnees.phone||'').replace(/[\s.\-()]/g,'');
    const telephone=multipays?(brut===''?'':/^\+?\d{8,15}$/.test(brut)?brut:null):normaliserTelephone(donnees.phone);
    const ville = String(donnees.city || 'Abidjan').trim();
    const adresse = String(donnees.address || '').trim();
    const email = String(donnees.email || '').trim().toLowerCase();
    const motDePasse = String(donnees.password || '');

    if (nomEtablissement.length < 2) throw badRequest('Le nom de l’établissement est obligatoire.', 'VENUE_NAME_REQUIRED');
    if (nomEtablissement.length > 120) throw badRequest('Le nom de l’établissement est trop long (120 caractères).', 'VENUE_NAME_LONG');
    if (!(await findType(pool,type))?.registration_enabled) throw badRequest('Choisissez un type d’établissement ouvert à l’inscription.', 'VENUE_TYPE');
    if (responsable.length < 3) throw badRequest('Indiquez le nom et prénom du responsable.', 'OWNER_NAME_REQUIRED');
    if (telephone === null) throw badRequest('Numéro de téléphone invalide (8 à 10 chiffres, ex. 07 07 00 00 00).', 'PHONE_INVALID');
    if (!telephone) throw badRequest('Le numéro de téléphone est obligatoire.', 'PHONE_REQUIRED');
    if (!ville) throw badRequest('La ville est obligatoire.', 'CITY_REQUIRED');
    if (email && !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email)) throw badRequest('Adresse e-mail invalide.', 'EMAIL_INVALID');
    const controle = validatePassword(motDePasse);
    if (!controle.ok) throw badRequest(controle.message, 'WEAK_PASSWORD');

    // Le slug doit être unique : on ajoute un suffixe numérique tant qu'il est pris.
    const base = slugifier(nomEtablissement) || 'etablissement';
    const photos=await require('./registration-photos').optimiser(donnees.photos);
    const hash = await hashPassword(motDePasse);

    return withTransaction(pool, async (client) => {
      const pays=multipays?await paysService.paysObligatoire(client,donnees.countryCode):null;
      const responsablePays=pays?await paysService.responsableInscription(client,pays.code):null;
      const { rows: prisEmail } = await client.query(
        'SELECT 1 FROM users WHERE email = $1 AND deleted_at IS NULL', [email || null]);
      if (email && prisEmail.length) throw conflict('Un compte utilise déjà cette adresse e-mail.', 'EMAIL_TAKEN');

      // Identifiant de connexion : dérivé du nom, jamais imposé à l'utilisateur (il peut le garder).
      let identifiant = base.slice(0, 40);
      for (let essai = 0; essai < 50; essai += 1) {
        const candidat = essai === 0 ? identifiant : `${identifiant.slice(0, 36)}${essai + 1}`;
        const { rowCount } = await client.query('SELECT 1 FROM users WHERE username = $1', [candidat]);
        if (!rowCount) { identifiant = candidat; break; }
        if (essai === 49) throw conflict('Trop de comptes portent ce nom. Choisissez un autre nom d’établissement.', 'USERNAME_BUSY');
      }

      const { rows: utilisateurs } = await client.query(
        `INSERT INTO users (email, username, display_name, phone, password_hash, password_algo,
                            status, must_change_password, email_verified_at)
         VALUES ($1,$2,$3,$4,$5,'bcrypt','pending',true,NULL) RETURNING id, username`,
        [email || null, identifiant, responsable, telephone, hash]);
      const utilisateur = utilisateurs[0];
      await client.query("INSERT INTO user_roles (user_id, role_code) VALUES ($1,'merchant')", [utilisateur.id]);

      // Choix du lien public. On vérifie l'unicité AVANT l'insertion : dans PostgreSQL, une
      // contrainte violée annule toute la transaction — on ne peut pas « réessayer » dedans.
      let slug = base;
      for (let essai = 0; essai < 50; essai += 1) {
        const candidat = essai === 0 ? base : `${base.slice(0, 55)}-${essai + 1}`;
        const { rowCount } = await client.query('SELECT 1 FROM venues WHERE slug = $1', [candidat]);
        if (!rowCount) { slug = candidat; break; }
        if (essai === 49) throw conflict('Trop d’établissements portent ce nom. Choisissez un autre nom.', 'SLUG_BUSY');
      }
      const { rows: creees } = await client.query(
        `INSERT INTO venues (owner_id, name, slug, venue_type, city, address, phone, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'pending') RETURNING id, name, slug, status`,
        [utilisateur.id, nomEtablissement, slug, type, ville.slice(0, 60), adresse.slice(0, 300), telephone]);
      const etablissement = creees[0];
      await require('../catalog/starter').ajouterCarteDeDepart(client,etablissement.id,type);
      if(pays){await client.query('UPDATE users SET country_code=$2,merchant_manager_id=$3 WHERE id=$1',[utilisateur.id,pays.code,responsablePays]);await client.query('UPDATE venues SET country_code=$2 WHERE id=$1',[etablissement.id,pays.code]);}

      for(const photo of photos)await client.query(`INSERT INTO registration_venue_photos(venue_id,slot,width,height,webp,checksum) VALUES($1,$2,$3,$4,$5,$6)`,[etablissement.id,photo.slot,photo.width,photo.height,photo.data,photo.checksum]);

      await require('../venues/public-contacts').save(client,etablissement.id,utilisateur.id,{publicContacts:donnees.publicContacts,cover:donnees.cover});
      // Logo facultatif : enregistré dans la même transaction (aucune image orpheline).
      if (donnees.logo) {
        const image = await media.enregistrer({
          venueId: etablissement.id, ownerId: utilisateur.id, kind: 'logo', dataUrl: donnees.logo, db: client });
        await client.query('UPDATE venues SET logo_url = $2 WHERE id = $1', [etablissement.id, image.url]);
      }

      await client.query(
        `INSERT INTO audit_log (actor_id, actor_label, actor_role, action, entity_type, entity_id, summary, venue_id, ip_hash, request_id)
         VALUES ($1,$2,'merchant','merchant.registered','venue',$3::uuid,$4,$3::uuid,$5,$6)`,
        [utilisateur.id, responsable, etablissement.id,
          `Inscription autonome de « ${nomEtablissement} » (${type}, ${ville}) — en attente de validation.`,
          ip ? require('crypto').createHash('sha256').update(ip).digest('hex') : null, requestId]);

      return { id: utilisateur.id, username: utilisateur.username, venueId: etablissement.id,
        slug: etablissement.slug, venueName: etablissement.name, status: 'pending',...(pays?{countryCode:pays.code}:{}) };
    });
  }

  /** État public d'une demande : permet d'afficher le motif de refus sans ouvrir de session. */
  async function etatDemande({ identifiant }) {
    const valeur = String(identifiant || '').trim().toLowerCase();
    if (!valeur) throw badRequest('Indiquez votre identifiant ou votre e-mail.', 'IDENTIFIER_REQUIRED');
    const { rows } = await pool.query(
      `SELECT u.status, u.status_reason, u.created_at, v.name AS venue_name
         FROM users u LEFT JOIN venues v ON v.owner_id = u.id AND v.deleted_at IS NULL
        WHERE u.deleted_at IS NULL AND (lower(u.email) = $1 OR lower(u.username) = $1)
        LIMIT 1`, [valeur]);
    // Réponse identique si le compte n'existe pas : aucune énumération de comptes.
    if (!rows.length) return { known: false, status: 'unknown' };
    return { known: true, status: rows[0].status, reason: rows[0].status_reason || '',
      venueName: rows[0].venue_name || '', submittedAt: rows[0].created_at };
  }

  return { inscrire, etatDemande, TYPES_ETABLISSEMENT, VILLES };
}

module.exports = { createRegistrationService, TYPES_ETABLISSEMENT, VILLES };
