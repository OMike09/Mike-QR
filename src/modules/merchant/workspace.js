'use strict';

// Espace marchand (phase 3) : tableau de bord, fiche d'établissement, catégories, produits, thème.
//
// Principe d'isolation : ce service ne prend JAMAIS un venue_id venant du client sans l'avoir
// confronté à la base. `etablissementDe(access)` renvoie l'établissement de l'utilisateur
// connecté — et rien d'autre. Deux établissements ne peuvent donc pas se mélanger, même si
// quelqu'un fabrique une requête à la main.

const { badRequest, conflict, forbidden, notFound } = require('../../http/http');
const { withTransaction } = require('../../db/pool');
const { seuilValide, texteCourt, reglagesStock, seuilsStockParDefaut } = require('../catalog/service');

const THEMES = ['vert_blanc', 'noir_or', 'blanc_bleu'];
const TYPES = ['maquis', 'bar', 'restaurant', 'hotel'];
const MAX_PRODUITS = 500;
const MAX_CATEGORIES = 60;

function createMerchantWorkspace({ pool, media, stock: stockFourni = null }) {
  // `stock` : service de stock (mouvements tracés). Créé sur place si l'appelant ne le fournit pas,
  // pour que les corrections d'inventaire de la fiche produit passent TOUJOURS par un mouvement.
  const stock = stockFourni || require('../catalog/stock').createStockService({ pool, audit: null });
  /** L'établissement du marchand connecté. Aucun paramètre d'URL n'entre ici. */
  async function etablissementDe(access) {
    if (!access) throw notFound('Aucun établissement.');
    const { rows } = await pool.query(
      `SELECT v.id, v.owner_id, v.name, v.slug, v.venue_type, vt.label AS type_label, vt.profile AS type_profile,vt.registration_enabled AS type_enabled, v.description, v.city, v.address, v.phone, v.public_contacts, v.cover_signature, CASE WHEN EXISTS(SELECT 1 FROM pg_timezone_names tz WHERE tz.name=v.timezone) THEN v.timezone ELSE 'Africa/Abidjan' END AS timezone,
              v.status, v.status_reason, v.theme, v.logo_url, v.cover_url, v.ordering_enabled, v.hotel_directory_only, v.qr_logo_enabled,
              v.created_at, v.updated_at,
              EXISTS (SELECT 1 FROM venue_merchant_accounts vma WHERE vma.venue_id=v.id AND vma.user_id=$1 AND vma.status='active') AS is_merchant_member,
              u.display_name AS owner_name, u.phone AS owner_phone, u.email AS owner_email
         FROM venues v JOIN venue_types vt ON vt.code=v.venue_type JOIN users u ON u.id = v.owner_id
        WHERE v.deleted_at IS NULL
          AND ($3::uuid IS NULL OR v.id=$3)
          AND (v.owner_id = $1 OR ($2::boolean AND true)
               OR EXISTS (SELECT 1 FROM venue_merchant_accounts vma
                           WHERE vma.venue_id=v.id AND vma.user_id=$1 AND vma.status='active'))
        ORDER BY (v.owner_id = $1) DESC, v.created_at
        LIMIT 1`, [access.userId, access.isPlatformAdmin, access.workspaceHotelId||null]);
    // Un membre du personnel (venue_members) voit aussi l'établissement, sans en être propriétaire.
    if (!rows.length) {
      if(access.workspaceHotelId)throw notFound('Hôtel introuvable.');
      const { rows: membre } = await pool.query(
        `SELECT v.id, v.owner_id, v.name, v.slug, v.venue_type, vt.label AS type_label, vt.profile AS type_profile,vt.registration_enabled AS type_enabled, v.description, v.city, v.address, v.phone, v.public_contacts, v.cover_signature, CASE WHEN EXISTS(SELECT 1 FROM pg_timezone_names tz WHERE tz.name=v.timezone) THEN v.timezone ELSE 'Africa/Abidjan' END AS timezone,
                v.status, v.status_reason, v.theme, v.logo_url, v.cover_url, v.ordering_enabled, v.hotel_directory_only, v.qr_logo_enabled,
                v.created_at, v.updated_at,
                u.display_name AS owner_name, u.phone AS owner_phone, u.email AS owner_email
           FROM venues v
           JOIN venue_types vt ON vt.code=v.venue_type
           JOIN venue_members vm ON vm.venue_id = v.id AND vm.user_id = $1 AND vm.status = 'active'
           JOIN users u ON u.id = v.owner_id
          WHERE v.deleted_at IS NULL ORDER BY v.created_at LIMIT 1`, [access.userId]);
      if (!membre.length) throw notFound('Aucun établissement rattaché à ce compte.');
      return membre[0];
    }
    return rows[0];
  }

  /**
   * Accès « actif » : l'espace marchand n'ouvre ses rubriques que si le compte ET l'établissement
   * sont validés. Un compte en attente ou refusé n'obtient rien d'autre que son état.
   *
   * RÈGLE FONDAMENTALE (correction du 30/11/2026) : le PROPRIÉTAIRE d'un établissement doit en
   * plus avoir activé son espace avec le QR d'activation délivré par l'administration. Sans cela,
   * il n'obtient rien — y compris les QR de table. Les membres du personnel (gérant, serveur,
   * serveuse) ne sont pas concernés : c'est le marchand qui les invite.
   */
  async function etablissementActif(access) {
    const venue = await etablissementDe(access);
    if(venue.hotel_directory_only&&!access.isPlatformAdmin)throw forbidden('Cet établissement est réservé au service Hôtels et Résidences.', 'HOTEL_DIRECTORY_ONLY');
    const estProprietaire = String(venue.owner_id || '') === String(access.userId || '')
      || venue.owner_id === access.userId;
    if (venue.is_merchant_member) {
      if (!['active','activated'].includes(access.status) || venue.status !== 'active') {
        throw forbidden('Votre compte et l’établissement doivent être actifs.', 'VENUE_NOT_ACTIVE');
      }
      return venue;
    }
    if (!estProprietaire) {
      // Personnel invité : la validation du compte et de l'établissement suffit.
      if (access.status !== 'active' || venue.status !== 'active') {
        throw forbidden('Votre compte doit être validé avant d’accéder à cette rubrique.', 'VENUE_NOT_ACTIVE');
      }
      return venue;
    }
    if (access.status !== 'active' && access.status !== 'activated') {
      throw forbidden('Votre compte doit être validé avant d’accéder à cette rubrique.', 'VENUE_NOT_ACTIVE');
    }
    // Décision A (point 6-A) : aucun QR d'activation n'est plus délivré. Le propriétaire dont le
    // compte est validé gère son établissement ; il n'y a plus de second verrou à franchir.
    if (venue.status !== 'active') {
      throw forbidden('Votre établissement doit être validé avant d’accéder à cette rubrique.', 'VENUE_NOT_ACTIVE');
    }
    return venue;
  }

  /** Vrai si ce marchand a un espace utilisable (compte et établissement validés). */
  async function estActive(access) {
    const venue = await etablissementDe(access);
    const compteValide = ['active', 'activated'].includes(access.status);
    return { active: compteValide && venue?.status === 'active', venue, compte: access.status };
  }

  // ------------------------------------------------------------------ tableau de bord
  async function cashRights(access,v){
    if(v.owner_id===access.userId||access.isPlatformAdmin)return {daily:true,total:true};
    const {rows:[r]}=await pool.query(`SELECT p.daily_visible,p.total_visible,g.daily_allowed,g.total_allowed,
      COALESCE((SELECT value FROM platform_settings WHERE key='dashboard.merchant_cash_roles'),'["merchant","venue_manager"]'::jsonb) AS roles,
      COALESCE((SELECT value FROM platform_settings WHERE key='dashboard.merchant_cash_visible'),'true'::jsonb) AS visible
      FROM (SELECT 1) s LEFT JOIN venue_cash_visibility p ON p.venue_id=$1 LEFT JOIN venue_cash_grants g ON g.venue_id=$1 AND g.user_id=$2`,[v.id,access.userId]);
    const legacy=Boolean(r.visible&&Array.isArray(r.roles)&&r.roles.some(role=>access.roles?.includes(role)));
    return {daily:r.daily_visible===null?(r.daily_allowed??legacy):r.daily_visible&&r.daily_allowed===true,total:r.total_visible===null?(r.total_allowed??legacy):r.total_visible&&r.total_allowed===true};
  }
  async function configurerEncaissements(access,input){
    const v=await etablissementActif(access),http=require('../../http/http');if(v.owner_id!==access.userId&&!access.isPlatformAdmin)throw http.forbidden('Réglages réservés au propriétaire.');
    if(input!==undefined){const {daily,total,grants}=input||{};if(typeof daily!=='boolean'||typeof total!=='boolean'||!Array.isArray(grants)||grants.length>500||grants.some(x=>!x||typeof x.id!=='string'||! /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(x.id)||typeof x.daily!=='boolean'||typeof x.total!=='boolean'))throw http.badRequest('Réglages invalides.');
      await require('../../db/pool').withTransaction(pool,async db=>{await db.query('SELECT id FROM venues WHERE id=$1 FOR UPDATE',[v.id]);await db.query(`INSERT INTO venue_cash_visibility VALUES($1,$2,$3) ON CONFLICT(venue_id) DO UPDATE SET daily_visible=excluded.daily_visible,total_visible=excluded.total_visible`,[v.id,daily,total]);await db.query('DELETE FROM venue_cash_grants WHERE venue_id=$1',[v.id]);for(const g of grants){const r=await db.query(`INSERT INTO venue_cash_grants SELECT $1,$2,$3,$4 WHERE EXISTS(SELECT 1 FROM venue_members vm JOIN users u ON u.id=vm.user_id WHERE vm.venue_id=$1 AND vm.user_id=$2 AND vm.status='active' AND u.deleted_at IS NULL)`,[v.id,g.id,g.daily,g.total]);if(!r.rowCount)throw http.badRequest('Membre actif introuvable dans cet établissement.');}await db.query(`INSERT INTO audit_log(actor_id,venue_id,action,entity_type,entity_id,summary) VALUES($1,$2,'venue.cash_permissions_changed','venue',$3,'Autorisations de consultation des encaissements mises à jour.')`,[access.userId,v.id,v.id]);});
    }
    const {rows:[flags]}=await pool.query('SELECT daily_visible AS daily,total_visible AS total FROM venue_cash_visibility WHERE venue_id=$1',[v.id]);const {rows:members}=await pool.query(`SELECT u.id,u.display_name,COALESCE(bool_or(g.daily_allowed),false) AS daily,COALESCE(bool_or(g.total_allowed),false) AS total FROM venue_members vm JOIN users u ON u.id=vm.user_id LEFT JOIN venue_cash_grants g ON g.venue_id=vm.venue_id AND g.user_id=u.id WHERE vm.venue_id=$1 AND vm.status='active' AND u.deleted_at IS NULL AND u.id<>$2 GROUP BY u.id ORDER BY u.display_name`,[v.id,v.owner_id]);return {...(flags||{daily:true,total:true}),members};
  }
  async function encaissementsJournaliers(access,{day='',before='',from='',to='',limit=10}={}) {
    const v=await etablissementActif(access);
    if(!(await cashRights(access,v)).daily)throw require('../../http/http').forbidden('Accès aux encaissements refusé.');
    function valid(d){if(!d)return true;if(!/^\d{4}-\d{2}-\d{2}$/.test(d))return false;const t=new Date(d+'T00:00:00Z');return Number.isFinite(+t)&&t.toISOString().slice(0,10)===d&&d>='1900-01-01';}
    if(!valid(day)||!valid(before)||!valid(from)||!valid(to)||(from&&to&&from>to))throw require('../../http/http').badRequest('Date invalide.');
    const params=[v.id,v.timezone||'Africa/Abidjan'];
    const receipts=`SELECT r.order_id,r.amount_xof,(r.received_at AT TIME ZONE $2)::date AS day FROM cash_receipts r JOIN orders o ON o.id=r.order_id AND o.venue_id=r.venue_id WHERE r.venue_id=$1 AND o.status IN ('served','completed')`;
    if(day){const {rows:[totals]}=await pool.query(`WITH r AS (${receipts}) SELECT count(*)::int AS served,(COALESCE(sum(amount_xof),0)+(SELECT COALESCE(sum(amount_xof),0) FROM (SELECT (received_at AT TIME ZONE $2)::date AS day,amount_xof FROM venue_credit_payments WHERE venue_id=$1) p WHERE p.day=$3::date))::bigint AS total,(SELECT COALESCE(sum(amount_xof),0)::bigint FROM (SELECT (received_at AT TIME ZONE $2)::date AS day,amount_xof FROM venue_credit_payments WHERE venue_id=$1) p WHERE p.day=$3::date) AS credit_payments FROM r WHERE day=$3::date`,[...params,day]);const {rows:items}=await pool.query(`WITH r AS (${receipts}) SELECT i.product_name,i.unit_price_xof,c.name AS category,sum(i.quantity)::int AS quantity,sum(i.line_total_xof)::bigint AS total FROM r JOIN order_items i ON i.order_id=r.order_id LEFT JOIN products p ON p.id=i.product_id AND p.venue_id=$1 LEFT JOIN categories c ON c.id=p.category_id AND c.venue_id=$1 WHERE r.day=$3::date GROUP BY i.product_name,i.unit_price_xof,c.name ORDER BY i.product_name`,[...params,day]);return {day,...totals,items};}
    const n=Math.max(1,Math.min(90,Math.trunc(Number(limit)||10)));
    const {rows}=await pool.query(`WITH r AS (${receipts}), sources AS (SELECT day,amount_xof,1 AS served FROM r UNION ALL SELECT day,amount_xof,0 AS served FROM (SELECT (received_at AT TIME ZONE $2)::date AS day,amount_xof FROM venue_credit_payments WHERE venue_id=$1) p), daily AS (SELECT day,sum(served)::int AS served,sum(amount_xof)::bigint AS total FROM sources WHERE ($3::date IS NULL OR day<$3::date) AND ($5::date IS NULL OR day >= $5) AND ($6::date IS NULL OR day <= $6) GROUP BY day ORDER BY day DESC LIMIT $4), quantities AS (SELECT r.day,sum(i.quantity)::bigint AS quantity FROM r JOIN daily d ON d.day=r.day JOIN order_items i ON i.order_id=r.order_id GROUP BY r.day) SELECT d.day::text,d.served,d.total,COALESCE(q.quantity,0) AS quantity FROM daily d LEFT JOIN quantities q ON q.day=d.day ORDER BY d.day DESC`,[...params,before||null,n,from||null,to||null]);return {days:rows};
  }

  async function tableauDeBord(access) {
    const venue = await etablissementActif(access);
    const responsable = String(venue.owner_id) === String(access.userId) || venue.is_merchant_member;
    const catalogue = responsable || access.can('catalog.view');
    const tables = responsable || access.can('tables.view');
    const commandes = responsable || access.can('orders.view');
    const { rows } = await pool.query(
      `SELECT
         (SELECT count(*)::int FROM products WHERE venue_id = $1 AND deleted_at IS NULL) AS produits,
         (SELECT count(*)::int FROM products WHERE venue_id = $1 AND deleted_at IS NULL AND is_available) AS produits_disponibles,
         (SELECT count(*)::int FROM categories WHERE venue_id = $1 AND deleted_at IS NULL) AS categories,
         (SELECT count(*)::int FROM service_points WHERE venue_id = $1 AND deleted_at IS NULL) AS tables,
         (SELECT count(*)::int FROM service_points sp WHERE sp.venue_id = $1 AND sp.deleted_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM table_occupations o WHERE o.service_point_id = sp.id AND o.closed_at IS NULL)) AS tables_libres,
         (SELECT count(DISTINCT o.service_point_id)::int FROM table_occupations o
            WHERE o.venue_id = $1 AND o.closed_at IS NULL) AS tables_occupees,
         (SELECT count(*)::int FROM orders WHERE venue_id = $1 AND status = 'pending') AS commandes_nouvelles,
         (SELECT count(*)::int FROM orders WHERE venue_id = $1 AND status IN ('confirmed','preparing','ready')) AS commandes_confirmees,
         (SELECT count(*)::int FROM orders WHERE venue_id = $1 AND status NOT IN ('completed','cancelled')) AS commandes_en_cours,
         (SELECT count(*)::int FROM orders WHERE venue_id=$1 AND status IN ('served','completed')) AS commandes_payees,
         (SELECT COALESCE(sum(r.amount_xof),0)::bigint FROM cash_receipts r JOIN orders o ON o.id=r.order_id WHERE r.venue_id=$1 AND o.status IN ('served','completed') AND (r.received_at AT TIME ZONE $2)::date=(now() AT TIME ZONE $2)::date) + (SELECT COALESCE(sum(amount_xof),0)::bigint FROM venue_credit_payments WHERE venue_id=$1 AND (received_at AT TIME ZONE $2)::date=(now() AT TIME ZONE $2)::date) AS encaisse_jour,
         (SELECT COALESCE(sum(r.amount_xof),0)::bigint FROM cash_receipts r JOIN orders o ON o.id=r.order_id AND o.venue_id=r.venue_id WHERE r.venue_id=$1 AND o.status IN ('served','completed')) + (SELECT COALESCE(sum(amount_xof),0)::bigint FROM venue_credit_payments WHERE venue_id=$1) AS encaisse,
         COALESCE((SELECT value = 'true'::jsonb FROM platform_settings WHERE key = 'dashboard.merchant_cash_visible'), true) AS cash_visible,
         COALESCE((SELECT value FROM platform_settings WHERE key = 'dashboard.merchant_cash_color'), '"#DC2626"'::jsonb) AS cash_color,
         COALESCE((SELECT value FROM platform_settings WHERE key = 'dashboard.merchant_cash_size'), '"medium"'::jsonb) AS cash_size,
         COALESCE((SELECT value FROM platform_settings WHERE key = 'dashboard.merchant_cash_style'), '"bold"'::jsonb) AS cash_style,
         COALESCE((SELECT value FROM platform_settings WHERE key = 'dashboard.merchant_cash_roles'), '["merchant","venue_manager"]'::jsonb) AS cash_roles`,
      [venue.id,venue.timezone||'Africa/Abidjan']);
    const compteurs = rows[0];
    const rights=await cashRights(access,venue);
    const cashColor = /^#[0-9a-fA-F]{6}$/.test(String(compteurs.cash_color || '')) ? compteurs.cash_color : '#DC2626';
    const cashSize = ['small','medium','large'].includes(compteurs.cash_size) ? compteurs.cash_size : 'medium';
    const cashStyle = ['normal','bold','italic'].includes(compteurs.cash_style) ? compteurs.cash_style : 'bold';
    // Activité récente de CET établissement uniquement.
    const { rows: activite } = await pool.query(
      `SELECT occurred_at, action, summary, actor_label FROM audit_log
        WHERE venue_id = $1 ORDER BY occurred_at DESC LIMIT 8`, [venue.id]);
    const { rows: dernieres } = await pool.query(
      `SELECT o.id, o.reference, o.status, o.total_xof, o.created_at
         FROM orders o WHERE o.venue_id = $1 ORDER BY o.created_at DESC LIMIT 5`, [venue.id]);
    return {
      etablissement: {
        id: venue.id, name: venue.name, slug: venue.slug, venue_type: venue.venue_type, type_label:venue.type_label, type_profile:venue.type_profile, type_enabled:venue.type_enabled,
        status: venue.status, qr_logo_enabled: venue.qr_logo_enabled, logo_url: venue.logo_url, cover_url: venue.venue_type==='hotel'?null:venue.cover_url,
        city: venue.city, theme: venue.theme, phone: venue.phone, address: venue.address,
        description: venue.description,
      },
      produits: catalogue ? compteurs.produits : null, produitsDisponibles: catalogue ? compteurs.produits_disponibles : null,
      categories: catalogue ? compteurs.categories : null, tables: tables ? compteurs.tables : null,
      tablesLibres: tables ? compteurs.tables_libres : null, tablesOccupees: tables ? compteurs.tables_occupees : null,
      commandesNouvelles: commandes ? compteurs.commandes_nouvelles : null, commandesConfirmees: commandes ? compteurs.commandes_confirmees : null, commandesEnCours: commandes ? compteurs.commandes_en_cours : null,
      commandesPayees: commandes ? compteurs.commandes_payees : null, encaisse: rights.total ? compteurs.encaisse : null,
      cashVisible: rights.total,
      encaisseJour: rights.daily ? compteurs.encaisse_jour : null,
      cashColor, cashSize, cashStyle,
      activite: responsable ? activite : [], dernieresCommandes: commandes ? dernieres.map(({total_xof, ...commande}) => rights.total || responsable ? {...commande, total_xof} : commande) : [],
      genereLe: new Date().toISOString(),
    };
  }

  // ------------------------------------------------------------------ établissement
  async function lireEtablissement(access) {
    const venue = await etablissementActif(access);
    return { ...venue, compte: { statut: access.status, motif: access.statusReason || '' } };
  }

  async function modifierEtablissement(access, donnees = {}, { requestId = '', ip = '' } = {}) {
    const venue = await etablissementActif(access);
    if (!access.can('venue.update')) throw forbidden('Permission manquante : venue.update.', 'MISSING_PERMISSION');
    const champs = []; const valeurs = [venue.id]; let index = 2;
    const ajouter = (colonne, valeur) => { champs.push(`${colonne} = $${index}`); valeurs.push(valeur); index += 1; };

    const coords=require('../venues/public-contacts').parse(donnees.publicContacts);
    if(coords){champs.push(`public_contacts = public_contacts || $${index}::jsonb`);valeurs.push(coords);index++;}
    if (donnees.name !== undefined) {
      const nom = String(donnees.name).trim().replace(/\s+/g, ' ');
      if (nom.length < 2 || nom.length > 120) throw badRequest('Le nom doit faire entre 2 et 120 caractères.', 'VENUE_NAME');
      ajouter('name', nom);
    }
    if (donnees.phone !== undefined) {
      const tel = String(donnees.phone).replace(/[\s.\-()]/g, '').replace(/^\+?225/, '');
      if (tel && !/^\d{8,10}$/.test(tel)) throw badRequest('Numéro de téléphone invalide.', 'PHONE_INVALID');
      ajouter('phone', tel);
    }
    if (donnees.address !== undefined) {
      const adresse = String(donnees.address).trim();
      if (adresse.length > 300) throw badRequest('L’adresse est trop longue (300 caractères).', 'ADDRESS_LONG');
      ajouter('address', adresse);
    }
    if (donnees.city !== undefined) {
      const ville = String(donnees.city).trim();
      if (!ville || ville.length > 60) throw badRequest('Ville invalide.', 'CITY_INVALID');
      ajouter('city', ville);
    }
    if (donnees.venueType !== undefined) {
      if (String(donnees.venueType) !== venue.venue_type && !TYPES.includes(String(donnees.venueType))) throw badRequest('Type d’établissement invalide.', 'VENUE_TYPE');
      if (String(donnees.venueType) !== venue.venue_type && (String(donnees.venueType) === 'hotel' || venue.venue_type === 'hotel')) {
        throw badRequest('L’activité Hôtellerie est gérée séparément après validation.', 'HOTEL_ACTIVITY_REQUIRED');
      }
      ajouter('venue_type', String(donnees.venueType));
    }
    if(donnees.coverSignature!==undefined){if(typeof donnees.coverSignature!=='string'||donnees.coverSignature.trim().length>120)throw badRequest('Signature : 120 caractères maximum.');ajouter('cover_signature',donnees.coverSignature.trim());}
    if (donnees.description !== undefined) {
      const texte = String(donnees.description).trim();
      if (texte.length > 1500) throw badRequest('La présentation est trop longue (1500 caractères).', 'DESCRIPTION_LONG');
      ajouter('description', texte);
    }
    if (donnees.qrLogoEnabled !== undefined) {
      if(typeof donnees.qrLogoEnabled !== 'boolean') throw badRequest('Choix de logo invalide.');
      ajouter('qr_logo_enabled', donnees.qrLogoEnabled);
    }
    if (donnees.orderingEnabled !== undefined) ajouter('ordering_enabled', Boolean(donnees.orderingEnabled));
    // Phase 6.5 : le marchand choisit ce que le CLIENT voit du stock. Jamais la palette du PDG.
    if (donnees.stockDisplay !== undefined || donnees.stock_display !== undefined) {
      const mode = String(donnees.stockDisplay ?? donnees.stock_display);
      if (!['disponible', 'exact'].includes(mode)) {
        throw badRequest('Affichage du stock invalide : indiquez « disponible » ou « exact ».', 'STOCK_DISPLAY');
      }
      ajouter('stock_display', mode);
    }
    // Les couleurs générales appartiennent au PDG : on refuse explicitement au lieu d'ignorer.
    if (donnees.colors !== undefined || donnees.couleurs !== undefined || donnees.theme !== undefined) {
      throw forbidden('Les couleurs de la plateforme sont définies par l’administrateur général. '
        + 'Vous gardez votre logo, vos photos et les informations de votre établissement.', 'ADMIN_ONLY_COLORS');
    }

    if(venue.venue_type==='hotel'&&(donnees.cover!==undefined||donnees.supprimerCouverture))throw badRequest('Modifiez la couverture dans Hôtellerie → Mon Hôtel.', 'HOTEL_COVER_IN_PROFILE');
    // Images : enregistrées d'abord (elles ont leur propre table), puis référencées.
    for (const [cle, colonne, genre] of [['logo', 'logo_url', 'logo'], ['cover', 'cover_url', 'cover']]) {
      if (donnees[cle]) {
        const image = await media.enregistrer({ venueId: venue.id, ownerId: access.userId, kind: genre, dataUrl: donnees[cle] });
        ajouter(colonne, image.url);
      } else if (donnees[`supprimer${cle === 'logo' ? 'Logo' : 'Couverture'}`]) {
        ajouter(colonne, '');
      }
    }
    if (!champs.length) throw badRequest('Aucune modification fournie.', 'NOTHING_TO_UPDATE');

    const { rows } = await pool.query(
      `UPDATE venues SET ${champs.join(', ')}, updated_at = now()
        WHERE id = $1 AND deleted_at IS NULL
        RETURNING id, name, slug, venue_type, description, city, address, phone, public_contacts, cover_signature, status,
                  theme, logo_url, cover_url, ordering_enabled, stock_display, qr_logo_enabled, updated_at`, valeurs);
    if (!rows.length) throw notFound('Établissement introuvable.');
    await pool.query(
      `INSERT INTO audit_log (actor_id, actor_label, actor_role, action, entity_type, entity_id, summary, venue_id, ip_hash, request_id)
       VALUES ($1,$2,'merchant','venue.updated','venue',$3::uuid,$4,$3::uuid,NULLIF($5,''),$6)`,
      [access.userId, access.displayName, venue.id,
        `Fiche de « ${rows[0].name} » mise à jour (${Object.keys(donnees).filter((k) => k !== 'logo' && k !== 'cover').join(', ') || 'images'}).`,
        ip ? require('crypto').createHash('sha256').update(ip).digest('hex') : '', requestId]);
    return rows[0];
  }

  // ------------------------------------------------------------------ catégories
  async function listerCategories(access) {
    const venue = await etablissementActif(access);   // un compte non activé n'a aucune rubrique
    const { rows } = await pool.query(
      `SELECT c.id, c.name, c.description, c.position, c.is_active, c.image_url, c.created_at, c.service_mode,
              (SELECT count(*)::int FROM products p WHERE p.category_id = c.id AND p.deleted_at IS NULL) AS produits
         FROM categories c
        WHERE c.venue_id = $1 AND c.deleted_at IS NULL
        ORDER BY c.position, lower(c.name)`, [venue.id]);
    return { categories: rows, max: MAX_CATEGORIES };
  }

  /** Mode de service d'une catégorie : '' (non défini), « direct » ou « prepared ». */
  function modeCategorie(donnees) {
    const mode = String(donnees.serviceMode ?? donnees.service_mode ?? '').trim().toLowerCase();
    if (!['', 'direct', 'prepared'].includes(mode)) {
      throw badRequest('Mode de service invalide : « direct » (boissons) ou « prepared » (plats).', 'SERVICE_MODE');
    }
    return mode;
  }

  async function creerCategorie(access, donnees = {}) {
    const venue = await etablissementActif(access);
    const nom = String(donnees.name || '').trim().replace(/\s+/g, ' ');
    if (nom.length < 2 || nom.length > 60) throw badRequest('Le nom de la catégorie doit faire entre 2 et 60 caractères.', 'CATEGORY_NAME');
    const { rows: compte } = await pool.query(
      'SELECT count(*)::int AS n FROM categories WHERE venue_id = $1 AND deleted_at IS NULL', [venue.id]);
    if (compte[0].n >= MAX_CATEGORIES) throw conflict(`Limite de ${MAX_CATEGORIES} catégories atteinte.`, 'CATEGORY_LIMIT');
    const image = donnees.image
      ? await media.enregistrer({ venueId: venue.id, ownerId: access.userId, kind: 'category', dataUrl: donnees.image })
      : null;
    const { rows: position } = await pool.query(
      'SELECT COALESCE(max(position), 0) + 10 AS suivante FROM categories WHERE venue_id = $1 AND deleted_at IS NULL', [venue.id]);
    try {
      const { rows } = await pool.query(
        `INSERT INTO categories (venue_id, name, description, position, image_url, service_mode)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, name, description, position, is_active, image_url, service_mode`,
        [venue.id, nom, String(donnees.description || '').slice(0, 300), Number(position[0].suivante),
          image ? image.url : '', modeCategorie(donnees)]);
      return rows[0];
    } catch (erreur) {
      if (erreur.code === '23505') throw conflict(`La catégorie « ${nom} » existe déjà.`, 'DUPLICATE_CATEGORY');
      throw erreur;
    }
  }

  async function modifierCategorie(access, categorieId, donnees = {}) {
    const venue = await etablissementActif(access);
    const champs = []; const valeurs = [venue.id, categorieId]; let index = 3;
    const ajouter = (colonne, valeur) => { champs.push(`${colonne} = $${index}`); valeurs.push(valeur); index += 1; };
    if (donnees.name !== undefined) {
      const nom = String(donnees.name).trim().replace(/\s+/g, ' ');
      if (nom.length < 2 || nom.length > 60) throw badRequest('Le nom de la catégorie doit faire entre 2 et 60 caractères.', 'CATEGORY_NAME');
      ajouter('name', nom);
    }
    if (donnees.description !== undefined) ajouter('description', String(donnees.description).slice(0, 300));
    if (donnees.isActive !== undefined) ajouter('is_active', Boolean(donnees.isActive));
    if (donnees.serviceMode !== undefined || donnees.service_mode !== undefined) {
      ajouter('service_mode', modeCategorie(donnees));
    }
    if (donnees.position !== undefined) {
      const position = Number(donnees.position);
      if (!Number.isFinite(position)) throw badRequest('Ordre d’affichage invalide.', 'POSITION');
      ajouter('position', Math.round(position));
    }
    if (donnees.image) {
      const image = await media.enregistrer({ venueId: venue.id, ownerId: access.userId, kind: 'category', dataUrl: donnees.image });
      ajouter('image_url', image.url);
    } else if (donnees.supprimerImage) ajouter('image_url', '');
    if (!champs.length) throw badRequest('Aucune modification fournie.', 'NOTHING_TO_UPDATE');
    try {
      const { rows } = await pool.query(
        `UPDATE categories SET ${champs.join(', ')}, updated_at = now()
          WHERE venue_id = $1 AND id = $2 AND deleted_at IS NULL
          RETURNING id, name, description, position, is_active, image_url`, valeurs);
      if (!rows.length) throw notFound('Catégorie introuvable.');
      return rows[0];
    } catch (erreur) {
      if (erreur.code === '23505') throw conflict('Une catégorie porte déjà ce nom.', 'DUPLICATE_CATEGORY');
      throw erreur;
    }
  }

  /**
   * Archivage d'une catégorie. Refusé s'il reste des produits ACTIFS dedans : archiver une
   * catégorie ne doit pas faire disparaître des produits du menu sans que le marchand l'ait voulu.
   */
  async function archiverCategorie(access, categorieId) {
    const venue = await etablissementActif(access);
    const { rows: produits } = await pool.query(
      `SELECT count(*)::int AS n FROM products WHERE venue_id = $1 AND category_id = $2 AND deleted_at IS NULL`,
      [venue.id, categorieId]);
    if (produits[0].n > 0) {
      throw conflict(`Cette catégorie contient encore ${produits[0].n} produit(s). Déplacez-les ou archivez-les d’abord.`, 'CATEGORY_NOT_EMPTY');
    }
    const { rows } = await pool.query(
      `UPDATE categories SET deleted_at = now(), is_active = false
        WHERE venue_id = $1 AND id = $2 AND deleted_at IS NULL RETURNING id, name`, [venue.id, categorieId]);
    if (!rows.length) throw notFound('Catégorie introuvable.');
    return rows[0];
  }

  async function reordonnerCategories(access, ordre = []) {
    const venue = await etablissementActif(access);
    if (!Array.isArray(ordre) || !ordre.length) throw badRequest('Aucun ordre fourni.', 'ORDER_REQUIRED');
    return withTransaction(pool, async (client) => {
      for (let i = 0; i < ordre.length; i += 1) {
        await client.query('UPDATE categories SET position = $3 WHERE venue_id = $1 AND id = $2 AND deleted_at IS NULL',
          [venue.id, String(ordre[i]), (i + 1) * 10]);
      }
      const { rows } = await client.query(
        `SELECT id, name, position FROM categories WHERE venue_id = $1 AND deleted_at IS NULL ORDER BY position`, [venue.id]);
      return rows;
    });
  }

  // ------------------------------------------------------------------ produits
  async function listerProduits(access, { categorieId = '', recherche = '', statut = 'actifs' } = {}) {
    const venue = await etablissementActif(access);
    const { rows } = await pool.query(
      `SELECT p.id, p.name, p.description, p.price_xof, p.is_available, p.position, p.image_url,p.image_focus_x,p.image_focus_y,p.image_fit,
              p.category_id, c.name AS category_name, p.created_at, p.updated_at,
              p.service_mode, p.track_stock, p.stock_quantity, p.stock_visible,
              p.stock_low_threshold, p.stock_warning_threshold,
              p.stock_low_message, p.stock_warning_message, p.stock_out_message,
              c.service_mode AS category_service_mode,
              CASE WHEN p.service_mode = '' THEN COALESCE(NULLIF(c.service_mode, ''), 'prepared')
                   ELSE p.service_mode END AS service_mode_effectif
         FROM products p LEFT JOIN categories c ON c.id = p.category_id AND c.deleted_at IS NULL
        WHERE p.venue_id = $1 AND p.deleted_at IS NULL
          AND ($2::uuid IS NULL OR p.category_id = $2)
          AND ($3 = '' OR p.name ILIKE '%' || $3 || '%')
          AND ($4 = 'tous' OR ($4 = 'actifs' AND p.is_available) OR ($4 = 'indisponibles' AND NOT p.is_available))
        ORDER BY c.position NULLS LAST, p.position, lower(p.name)`, [venue.id, categorieId || null, String(recherche).trim(), statut]);
    const { rows: compteurs } = await pool.query(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE is_available)::int AS disponibles,
              count(*) FILTER (WHERE NOT is_available)::int AS indisponibles,
              count(*) FILTER (WHERE image_url = '')::int AS sans_photo
         FROM products WHERE venue_id = $1 AND deleted_at IS NULL`, [venue.id]);
    return { produits: rows, compteurs: compteurs[0], max: MAX_PRODUITS };
  }

  /** Valide un produit reçu du client ; renvoie les colonnes normalisées. */
  function imageFraming(value){
    if(value===undefined)return {x:50,y:45,fit:'auto'};
    const {x,y,fit}=value||{};
    if(![x,y].every(n=>Number.isInteger(n)&&n>=0&&n<=100)||!['auto','cover','contain'].includes(fit))throw badRequest('Cadrage invalide.');
    return {x,y,fit};
  }
  async function officialImage(entryId,venueId,access){if(typeof entryId!=='string'||! /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(entryId))throw badRequest('Image QR Gallerie invalide.');if(require('../countries/service').modeRecette()){
   const {rows:[r]}=await pool.query(`SELECT e.blob_id FROM qr_gallery_entries e JOIN qr_gallery_blobs b ON b.id=e.blob_id JOIN venues v ON v.id=$2 AND v.country_code=e.country_code AND v.deleted_at IS NULL JOIN users u ON u.id=v.owner_id AND u.country_code=e.country_code AND u.deleted_at IS NULL JOIN platform_countries p ON p.code=e.country_code AND p.is_active WHERE e.id=$1 AND e.state='published'`,[entryId,venueId]);
   if(!r)throw badRequest('Cette image n’est pas disponible pour cet établissement.','GALLERY_OUT_OF_SCOPE');
   return '/api/qr-gallery/image/'+r.blob_id;
 }const {rows:[r]}=await pool.query(`SELECT blob_id FROM qr_gallery_entries WHERE id=$1 AND state='published'`,[entryId]);if(!r)throw badRequest('Cette image n’est plus disponible.');return '/api/qr-gallery/image/'+r.blob_id;}

  async function preparerProduit(access, venueId, donnees) {
    const nom = String(donnees.name || '').trim().replace(/\s+/g, ' ');
    if (nom.length < 2 || nom.length > 100) throw badRequest('Le nom du produit doit faire entre 2 et 100 caractères.', 'PRODUCT_NAME');
    const prix = Number(donnees.price);
    if (!Number.isInteger(prix) || prix < 0 || prix > 10_000_000) {
      throw badRequest('Le prix doit être un nombre entier de francs CFA (0 à 10 000 000).', 'PRODUCT_PRICE');
    }
    let categorieId = donnees.categoryId || null;
    if (categorieId) {
      const { rowCount } = await pool.query(
        'SELECT 1 FROM categories WHERE id = $1 AND venue_id = $2 AND deleted_at IS NULL', [categorieId, venueId]);
      if (!rowCount) throw badRequest('La catégorie indiquée n’appartient pas à cet établissement.', 'CATEGORY_FOREIGN');
    } else categorieId = null;
    let imageUrl = null;
    if(donnees.galleryEntryId) imageUrl=await officialImage(donnees.galleryEntryId,venueId,access);
    else if (donnees.image) {
      const image = await media.enregistrer({ venueId, ownerId: access.userId, kind: 'product', dataUrl: donnees.image });
      imageUrl = image.url;
    }
    // Mode de service : '' = suivre la catégorie, direct = servi tout de suite, prepared = cuisine.
    const mode = String(donnees.serviceMode ?? donnees.service_mode ?? '').trim().toLowerCase();
    if (!['', 'direct', 'prepared'].includes(mode)) {
      throw badRequest('Mode de service invalide : « direct » (boisson) ou « prepared » (à préparer).', 'SERVICE_MODE');
    }
    const suiviStock = Boolean(donnees.trackStock ?? donnees.track_stock);
    const brutQuantite = donnees.stockQuantity ?? donnees.stock_quantity ?? 0;
    const quantite = Number(brutQuantite);
    if (!Number.isInteger(quantite) || quantite < 0 || quantite > 1000000) {
      throw badRequest('La quantité initiale doit être un entier entre 0 et 1 000 000.', 'STOCK_QUANTITY');
    }
    const reglages = reglagesStock(donnees, await seuilsStockParDefaut(pool));
    return { nom, prix, categorieId, imageUrl, framing:donnees.galleryEntryId?{x:50,y:50,fit:'contain'}:imageFraming(donnees.imageFraming),
      description: String(donnees.description || '').trim().slice(0, 600),
      disponible: donnees.isAvailable !== false,
      mode, suiviStock, quantite, reglages };
  }

  async function lireStockKits76(access) {
    const venue = await etablissementActif(access);
    const { rows } = await pool.query('SELECT id,nom,stock,activer FROM kit76_boissons WHERE venue_id=$1 ORDER BY lower(nom),id', [venue.id]);
    const { rows: formules } = await pool.query(`SELECT p.id,p.name,p.description,f.produit_id AS lie,f.boisson_imposee FROM products p JOIN categories c ON c.id=p.category_id AND c.venue_id=p.venue_id AND c.deleted_at IS NULL LEFT JOIN kit76_formules f ON f.produit_id=p.id AND f.venue_id=p.venue_id WHERE p.venue_id=$1 AND c.name ~* '^kit(s|[(]s[)])?$' AND p.deleted_at IS NULL ORDER BY p.name`,[venue.id]);
    return { boissons: rows, formules };
  }

  async function lierKit76(access, data) {
    const venue = await etablissementActif(access);
    if (!access.isPlatformAdmin && String(venue.owner_id)!==String(access.userId)) throw forbidden('Seul le marchand peut lier une formule.', 'KIT_STOCK_ACCESS');
    const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(x);
    if(!uuid(data?.produitId)||!(data.boissonId==null||uuid(data.boissonId)))throw badRequest('Formule ou boisson invalide.', 'KIT_STOCK_LINK');
    await withTransaction(pool,async db=>{
      const {rows:[p]}=await db.query(`SELECT p.name,p.description FROM products p JOIN categories c ON c.id=p.category_id AND c.venue_id=p.venue_id AND c.deleted_at IS NULL WHERE p.venue_id=$1 AND p.id=$2 AND p.deleted_at IS NULL AND c.name ~* '^kit(s|[(]s[)])?$' FOR NO KEY UPDATE OF p`,[venue.id,data.produitId]);
      if(!p)throw notFound('Formule introuvable.', 'KIT_STOCK_LINK');
      if(data.actif===false){await db.query('DELETE FROM kit76_formules WHERE venue_id=$1 AND produit_id=$2',[venue.id,data.produitId]);return;}
      const type=/kit\s+mixte/i.test(p.name+' '+(p.description||''))?'mixte':'uniforme';
      const taille=Number((p.description||'').match(/(\d+) boissons? par kit/i)?.[1]||3);
      if(!Number.isInteger(taille)||taille>24||taille<(type==='mixte'?2:1))throw badRequest('Nombre de bouteilles invalide.', 'KIT_STOCK_LINK');
      const imposee=type==='uniforme'?(data.boissonId||null):null;
      const fixe=(p.description||'').split(' · ')[2]?.match(/^\d+ × (.+)$/)?.[1]||p.name.match(/^Kit uniforme — (.+)$/i)?.[1];
      if(type==='uniforme'&&fixe&&!imposee)throw badRequest('Sélectionnez la boisson de cette formule uniforme.', 'KIT_STOCK_LINK');
      if(imposee){const b=await db.query('SELECT nom FROM kit76_boissons WHERE venue_id=$1 AND id=$2 AND activer',[venue.id,imposee]);if(!b.rows.length||(fixe&&b.rows[0].nom.toLowerCase()!==fixe.toLowerCase()))throw badRequest('La boisson doit correspondre à la formule existante.', 'KIT_STOCK_LINK');}
      await db.query(`INSERT INTO kit76_formules(venue_id,produit_id,type,taille,boisson_imposee) VALUES($1,$2,$3,$4,$5) ON CONFLICT(produit_id) DO UPDATE SET type=excluded.type,taille=excluded.taille,boisson_imposee=excluded.boisson_imposee WHERE kit76_formules.venue_id=excluded.venue_id`,[venue.id,data.produitId,type,taille,imposee]);
    });
    return lireStockKits76(access);
  }

  async function inscrireMouvementKit77(db,venue,access,b,avant,apres,nature,requete=null) {
    if(avant===apres)return;
    await db.query(`INSERT INTO kit77_mouvements(venue_id,boisson_id,boisson_nom,acteur_id,acteur_nom,nature,avant,apres,requete_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[venue.id,b.id,b.nom,access.userId,String(access.displayName||'Marchand').slice(0,120),nature,avant,apres,requete]);
  }

  async function approvisionnerKit77(access,donnees){
    const venue=await etablissementActif(access);
    if(!access.isPlatformAdmin&&String(venue.owner_id)!==String(access.userId))throw forbidden('Seul le marchand peut modifier le stock des kits.','KIT_STOCK_ACCESS');
    const {boissonId,quantite,requeteId}=donnees||{};
    const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(x);
    if(!uuid(boissonId)||!uuid(requeteId)||!Number.isInteger(quantite)||quantite<1||quantite>1000000)throw badRequest('Choisissez une boisson et un nombre entier de bouteilles à ajouter.','KIT_REAPPRO_VALUE');
    return withTransaction(pool,async db=>{
      await db.query('SELECT id FROM venues WHERE id=$1 FOR NO KEY UPDATE',[venue.id]);
      const {rows:[deja]}=await db.query('SELECT boisson_id,acteur_id,apres,avant FROM kit77_mouvements WHERE venue_id=$1 AND requete_id=$2',[venue.id,requeteId]);
      if(deja&&(deja.boisson_id!==boissonId.toLowerCase()||deja.acteur_id!==access.userId||deja.apres-deja.avant!==quantite))throw conflict('Cette demande correspond à un autre ajout.','KIT_REAPPRO_REPLAY');
      const {rows:[b]}=await db.query('SELECT id,nom,stock,activer FROM kit76_boissons WHERE venue_id=$1 AND id=$2 FOR UPDATE',[venue.id,boissonId]);
      if(!b||(!deja&&!b.activer))throw notFound('Boisson introuvable.','KIT_REAPPRO_NOT_FOUND');
      if(deja)return {boisson:b,rejoue:true};
      const apres=b.stock+quantite;
      if(apres>1000000)throw badRequest('Le stock ne peut pas dépasser 1 000 000 de bouteilles.','KIT_REAPPRO_LIMIT');
      await db.query('UPDATE kit76_boissons SET stock=$3 WHERE venue_id=$1 AND id=$2',[venue.id,b.id,apres]);
      await inscrireMouvementKit77(db,venue,access,b,b.stock,apres,'reapprovisionnement',requeteId);
      return {boisson:{...b,stock:apres},rejoue:false};
    });
  }

  async function journalStockKits77(access){
    const venue=await etablissementActif(access);
    if(!access.isPlatformAdmin&&String(venue.owner_id)!==String(access.userId))throw forbidden('Journal réservé au marchand.','KIT_STOCK_ACCESS');
    const fuseau=venue.timezone||'Africa/Abidjan';
    const {rows:[jour]}=await pool.query(`SELECT to_char(now() AT TIME ZONE $1,'YYYY-MM-DD') AS date`,[fuseau]);
    const {rows}=await pool.query(`SELECT boisson_nom,acteur_nom,nature,avant,apres,apres-avant AS variation,to_char(date_mouvement AT TIME ZONE $2,'HH24:MI') AS heure
      FROM kit77_mouvements WHERE venue_id=$1 AND date_mouvement>=($3::date::timestamp AT TIME ZONE $2)
      AND date_mouvement<(($3::date+1)::timestamp AT TIME ZONE $2) ORDER BY date_mouvement DESC,id DESC LIMIT 201`,[venue.id,fuseau,jour.date]);
    return {jour:jour.date,mouvements:rows.slice(0,200),limite:rows.length>200};
  }

  async function enregistrerStockKits76(access, donnees) {
    const venue = await etablissementActif(access);
    if (!access.isPlatformAdmin && String(venue.owner_id) !== String(access.userId)) throw forbidden('Seul le marchand peut modifier le stock des kits.', 'KIT_STOCK_ACCESS');
    const liste = donnees?.boissons;
    if (!Array.isArray(liste)|| !liste.length || liste.length>100) throw badRequest('Liste de boissons invalide.', 'KIT_STOCK_LIST');
    const uniques = new Set();
    const lignes = liste.map(x=>{
      const nom = typeof x?.nom==='string' ? x.nom.trim().replace(/\s+/g,' ') : '';
      const estId = x?.id != null;
      const cle = estId ? String(x.id).toLowerCase() : nom.toLowerCase();
      if (!nom || nom.length>80 || !Number.isInteger(x?.stock) || x.stock<0 || x.stock>1000000 || uniques.has(cle) || (estId && (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(cle)||!Number.isInteger(x.attendu)||x.attendu<0))) throw badRequest('Nom, quantité ou stock de référence invalide.', 'KIT_STOCK_VALUE');
      uniques.add(cle);
      return {id:estId?cle:null,nom,stock:x.stock,attendu:x.attendu};
    });
    try {
      await withTransaction(pool, async client=>{
        await client.query('SELECT id FROM venues WHERE id=$1 FOR NO KEY UPDATE',[venue.id]);
        // Même ordre de verrouillage que la réservation ; ne pas écraser une vente arrivée entre lecture et sauvegarde.
        for (const x of lignes.sort((a,b)=>(a.id||'').localeCompare(b.id||''))) {
          if(x.id){
            const r=await client.query('UPDATE kit76_boissons SET nom=$3,stock=$4 WHERE venue_id=$1 AND id=$2 AND stock=$5 RETURNING id',[venue.id,x.id,x.nom,x.stock,x.attendu]);
            if(!r.rows.length) throw conflict('Le stock a changé. Rechargez la liste avant de réessayer.', 'KIT_STOCK_CHANGED');
            await inscrireMouvementKit77(client,venue,access,x,x.attendu,x.stock,'ajustement');
          }else{
            const b={id:require('node:crypto').randomUUID(),nom:x.nom};
            await client.query('INSERT INTO kit76_boissons(id,venue_id,nom,stock) VALUES($1,$2,$3,$4)',[b.id,venue.id,b.nom,x.stock]);
            await inscrireMouvementKit77(client,venue,access,b,0,x.stock,'initialisation');
          }
        }
      });
    }catch(e){if(e.code==='23505')throw conflict('Ce nom est déjà enregistré.', 'KIT_STOCK_DUPLICATE');throw e;}
    return lireStockKits76(access);
  }

  async function creerProduit(access, donnees = {}) {
    const venue = await etablissementActif(access);
    const { rows: compte } = await pool.query(
      'SELECT count(*)::int AS n FROM products WHERE venue_id = $1 AND deleted_at IS NULL', [venue.id]);
    if (compte[0].n >= MAX_PRODUITS) throw conflict(`Limite de ${MAX_PRODUITS} produits atteinte.`, 'PRODUCT_LIMIT');
    const produit = await preparerProduit(access, venue.id, donnees);
    const { rows: position } = await pool.query(
      'SELECT COALESCE(max(position), 0) + 10 AS suivante FROM products WHERE venue_id = $1 AND deleted_at IS NULL', [venue.id]);
    try {
      const { rows } = await pool.query(
        `INSERT INTO products (venue_id, category_id, name, description, price_xof, is_available, image_url, position,
                               service_mode, track_stock, stock_quantity, stock_visible,
                               stock_low_threshold, stock_warning_threshold,
                               stock_low_message, stock_warning_message, stock_out_message,image_focus_x,image_focus_y,image_fit)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
         RETURNING id, name, description, price_xof, is_available, image_url, category_id, position,
                   service_mode, track_stock, stock_quantity, stock_visible,
                   stock_low_threshold, stock_warning_threshold,
                   stock_low_message, stock_warning_message, stock_out_message`,
        [venue.id, produit.categorieId, produit.nom, produit.description, produit.prix,
          produit.disponible, produit.imageUrl || '', Number(position[0].suivante),
          produit.mode, produit.suiviStock, produit.quantite,
          produit.reglages.visible, produit.reglages.seuilFaible, produit.reglages.seuilCritique,
          produit.reglages.messageFaible, produit.reglages.messageCritique, produit.reglages.messageEpuise,produit.framing.x,produit.framing.y,produit.framing.fit]);
      await journaliser(access, venue.id, 'product.created', `Produit « ${produit.nom} » créé.`);
      return rows[0];
    } catch (erreur) {
      if (erreur.code === '23505') throw conflict(`Le produit « ${produit.nom} » existe déjà.`, 'DUPLICATE_PRODUCT');
      throw erreur;
    }
  }

  /** Ajout en série : une seule requête, un bilan ligne par ligne (aucun échec silencieux). */
  async function creerProduitsEnSerie(access, liste = []) {
    const venue = await etablissementActif(access);
    if (!Array.isArray(liste) || !liste.length) throw badRequest('Aucun produit fourni.', 'PRODUCTS_REQUIRED');
    if (liste.length > 50) throw badRequest('50 produits au maximum par envoi.', 'TOO_MANY_PRODUCTS');
    const crees = []; const refuses = [];
    for (let i = 0; i < liste.length; i += 1) {
      try {
        crees.push(await creerProduit(access, liste[i]));
      } catch (erreur) {
        refuses.push({ ligne: i + 1, nom: String(liste[i]?.name || ''), message: erreur.message });
      }
    }
    return { crees, refuses, total: liste.length };
  }

  async function modifierProduit(access, produitId, donnees = {}) {
    const venue = await etablissementActif(access);
    const champs = []; const valeurs = [venue.id, produitId]; let index = 3;
    const ajouter = (colonne, valeur) => { champs.push(`${colonne} = $${index}`); valeurs.push(valeur); index += 1; };
    if (donnees.name !== undefined) {
      const nom = String(donnees.name).trim().replace(/\s+/g, ' ');
      if (nom.length < 2 || nom.length > 100) throw badRequest('Le nom du produit doit faire entre 2 et 100 caractères.', 'PRODUCT_NAME');
      ajouter('name', nom);
    }
    if (donnees.price !== undefined) {
      const prix = Number(donnees.price);
      if (!Number.isInteger(prix) || prix < 0 || prix > 10_000_000) throw badRequest('Prix invalide.', 'PRODUCT_PRICE');
      ajouter('price_xof', prix);
    }
    if (donnees.description !== undefined) ajouter('description', String(donnees.description).trim().slice(0, 600));
    if (donnees.isAvailable !== undefined) ajouter('is_available', Boolean(donnees.isAvailable));
    if (donnees.position !== undefined) {
      const position = Number(donnees.position);
      if (!Number.isFinite(position)) throw badRequest('Ordre d’affichage invalide.', 'POSITION');
      ajouter('position', Math.round(position));
    }
    if (donnees.categoryId !== undefined) {
      if (donnees.categoryId) {
        const { rowCount } = await pool.query(
          'SELECT 1 FROM categories WHERE id = $1 AND venue_id = $2 AND deleted_at IS NULL', [donnees.categoryId, venue.id]);
        if (!rowCount) throw badRequest('La catégorie indiquée n’appartient pas à cet établissement.', 'CATEGORY_FOREIGN');
      }
      ajouter('category_id', donnees.categoryId || null);
    }
    if (donnees.serviceMode !== undefined || donnees.service_mode !== undefined) {
      const mode = String(donnees.serviceMode ?? donnees.service_mode).trim().toLowerCase();
      if (!['', 'direct', 'prepared'].includes(mode)) {
        throw badRequest('Mode de service invalide : « direct » ou « prepared ».', 'SERVICE_MODE');
      }
      ajouter('service_mode', mode);
    }
    if (donnees.trackStock !== undefined || donnees.track_stock !== undefined) {
      ajouter('track_stock', Boolean(donnees.trackStock ?? donnees.track_stock));
    }
    if (donnees.stockVisible !== undefined || donnees.stock_visible !== undefined) {
      ajouter('stock_visible', Boolean(donnees.stockVisible ?? donnees.stock_visible));
    }
    for (const [cle, colonne] of [['seuilFaible', 'stock_low_threshold'], ['seuilCritique', 'stock_warning_threshold']]) {
      const brut = donnees[cle] !== undefined ? donnees[cle] : donnees[colonne];
      if (brut !== undefined) ajouter(colonne, seuilValide(brut));
    }
    for (const [cle, colonne] of [['messageFaible', 'stock_low_message'], ['messageCritique', 'stock_warning_message'],
      ['messageEpuise', 'stock_out_message']]) {
      if (donnees[cle] !== undefined) ajouter(colonne, texteCourt(donnees[cle]));
    }
    // Une quantité en PATCH sans correction explicite est refusée, jamais appliquée silencieusement.
    if (donnees.stockQuantity !== undefined || donnees.stock_quantity !== undefined) {
      throw badRequest('La quantité se modifie depuis la rubrique Stocks (réapprovisionnement ou correction motivée).',
        'STOCK_VIA_STOCK_MODULE');
    }
    const corrigeQuantite = donnees.correctionQuantite !== undefined && donnees.correctionQuantite !== null;
    const visee = corrigeQuantite ? Number(donnees.correctionQuantite) : null;
    if (corrigeQuantite && (!Number.isInteger(visee) || visee < 0 || visee > 1000000)) {
      throw badRequest('La quantité corrigée doit être un entier entre 0 et 1 000 000.', 'STOCK_CORRECTION');
    }
    if(donnees.galleryEntryId||donnees.imageFraming!==undefined){const {x,y,fit}=donnees.galleryEntryId?{x:50,y:50,fit:'contain'}:imageFraming(donnees.imageFraming);ajouter('image_focus_x',x);ajouter('image_focus_y',y);ajouter('image_fit',fit);}
    if(donnees.galleryEntryId) ajouter('image_url',await officialImage(donnees.galleryEntryId,venue.id,access));
    else if (donnees.image) {
      const image = await media.enregistrer({ venueId: venue.id, ownerId: access.userId, kind: 'product', dataUrl: donnees.image });
      ajouter('image_url', image.url);
    } else if (donnees.supprimerImage) ajouter('image_url', '');
    if (!champs.length && !corrigeQuantite) throw badRequest('Aucune modification fournie.', 'NOTHING_TO_UPDATE');

    try {
      const produit = await withTransaction(pool, async (client) => {
        // Le verrou évite qu'une vente concurrente fausse le calcul de la correction d'inventaire.
        const { rows: courant } = await client.query(
          `SELECT * FROM products WHERE venue_id = $1 AND id = $2 AND deleted_at IS NULL FOR UPDATE`,
          [venue.id, produitId]);
        if (!courant.length) throw notFound('Produit introuvable dans cet établissement.');
        const low = donnees.seuilFaible !== undefined || donnees.stock_low_threshold !== undefined
          ? seuilValide(donnees.seuilFaible ?? donnees.stock_low_threshold)
          : Number(courant[0].stock_low_threshold);
        const warning = donnees.seuilCritique !== undefined || donnees.stock_warning_threshold !== undefined
          ? seuilValide(donnees.seuilCritique ?? donnees.stock_warning_threshold)
          : Number(courant[0].stock_warning_threshold);
        if (warning > low) {
          throw badRequest('Le seuil « dernières unités » ne peut pas dépasser le seuil « stock faible ».', 'STOCK_THRESHOLDS');
        }

        let resultat = courant[0];
        if (champs.length) {
          const { rows } = await client.query(
            `UPDATE products SET ${champs.join(', ')}, updated_at = now()
              WHERE venue_id = $1 AND id = $2 AND deleted_at IS NULL RETURNING *`, valeurs);
          if (!rows.length) throw notFound('Produit introuvable dans cet établissement.');
          resultat = rows[0];
        }
        if (corrigeQuantite) {
          const suiviEffectif = donnees.trackStock !== undefined || donnees.track_stock !== undefined
            ? Boolean(donnees.trackStock ?? donnees.track_stock) : Boolean(resultat.track_stock);
          if (visee !== Number(resultat.stock_quantity)) {
            if (!suiviEffectif) {
              throw badRequest('Activez le suivi du stock avant de corriger la quantité.', 'STOCK_NOT_TRACKED');
            }
            const ecart = visee - Number(resultat.stock_quantity);
            await stock.ajuster({
              client, venueId: venue.id, productId: produitId, delta: ecart,
              motif: 'Correction depuis la fiche produit',
              acteur: { userId: access.userId, displayName: access.displayName },
            });
            resultat.stock_quantity = visee;
          }
        }
        return resultat;
      });
      if (champs.length || corrigeQuantite) {
        await journaliser(access, venue.id, 'product.updated', `Produit « ${produit.name} » modifié.`);
      }
      return produit;
    } catch (erreur) {
      if (erreur.code === '23505') throw conflict('Un produit porte déjà ce nom.', 'DUPLICATE_PRODUCT');
      throw erreur;
    }
  }

  /** Archiver = supprimer logiquement : la ligne reste, l'historique des commandes aussi. */
  async function archiverProduit(access, produitId) {
    const venue = await etablissementActif(access);
    const { rows } = await pool.query(
      `UPDATE products SET deleted_at = now(), is_available = false
        WHERE venue_id = $1 AND id = $2 AND deleted_at IS NULL RETURNING id, name`, [venue.id, produitId]);
    if (!rows.length) throw notFound('Produit introuvable dans cet établissement.');
    await journaliser(access, venue.id, 'product.archived', `Produit « ${rows[0].name} » archivé.`);
    return rows[0];
  }

  async function reordonnerProduits(access, ordre = []) {
    const venue = await etablissementActif(access);
    if (!Array.isArray(ordre) || !ordre.length) throw badRequest('Aucun ordre fourni.', 'ORDER_REQUIRED');
    return withTransaction(pool, async (client) => {
      for (let i = 0; i < ordre.length; i += 1) {
        await client.query('UPDATE products SET position = $3 WHERE venue_id = $1 AND id = $2 AND deleted_at IS NULL',
          [venue.id, String(ordre[i]), (i + 1) * 10]);
      }
      return { ok: true };
    });
  }

  // ------------------------------------------------------------------ thème
  /**
   * Choisir son thème n'est plus possible : la charte du PDG s'applique à tous les espaces
   * (demande explicite du 30/11/2026). La colonne venues.theme est conservée — elle sert au
   * menu public historique — mais elle n'est plus modifiable par le marchand.
   */
  async function choisirTheme() {
    throw forbidden('Les couleurs sont définies par l’administration pour toute la plateforme.', 'THEME_IMPOSE');
  }

  async function journaliser(access, venueId, action, summary) {
    await pool.query(
      `INSERT INTO audit_log (actor_id, actor_label, actor_role, action, entity_type, entity_id, summary, venue_id)
       VALUES ($1,$2,'merchant',$3,'venue',$4::uuid,$5,$4::uuid)`,
      [access.userId, access.displayName, action, venueId, summary]);
  }

  return {
    etablissementDe, etablissementActif, estActive, cashRights, tableauDeBord, encaissementsJournaliers, configurerEncaissements, lireEtablissement, modifierEtablissement,
    listerCategories, creerCategorie, modifierCategorie, archiverCategorie, reordonnerCategories,
    lireStockKits76, enregistrerStockKits76, lierKit76, approvisionnerKit77, journalStockKits77,
    listerProduits, creerProduit, creerProduitsEnSerie, modifierProduit, archiverProduit, reordonnerProduits,
    choisirTheme, THEMES, TYPES, MAX_PRODUITS, MAX_CATEGORIES,
  };
}

module.exports = { createMerchantWorkspace, THEMES };
