'use strict';

// Routes de l'espace marchand (phase 3) et de l'inscription autonome.
//
// Règle de sécurité tenue par ce fichier : AUCUNE route ne prend d'identifiant d'établissement
// dans l'URL ou dans le corps. L'établissement est toujours déduit de la session
// (`workspace.etablissementDe(access)`), puis vérifié en base. Il n'existe donc pas d'adresse
// permettant de lire ou de modifier les données d'un autre établissement — même fabriquée à la main.

const { badRequest, forbidden, unauthorized, notFound } = require('../http/http');
const { MAX_BYTES } = require('../modules/media/service');

function registerMerchantRoutes(app, { registration, workspace, media, sessions, audit, config, announcements = null, auth = null }) {
  const imageSortie = (res, image) => {
    res.statusCode = 200;
    res.setHeader('Content-Type', image.mime);
    res.setHeader('Content-Length', String(image.bytes));
    res.setHeader('Cache-Control', image.kind==='hotel_room'||image.variant?'no-store':'public, max-age=86400, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'inline');
    res.end(image.data);
  };

  // ------------------------------------------------------------------ images
  // Accessible sans session quand l'établissement est actif (le menu du client affiche les photos).
  app.get('/api/media/:id', async (context) => {
    const image = await media.lire(context.params.id, context.auth?.access || null);
    if(image.kind==='logo'&&context.query.get('logo')==='transparent'){
      try{const clean=await require('../modules/media/logo-trim').trimLogo({buffer:image.data,mime:image.mime,bytes:image.bytes});
        return imageSortie(context.res,{...image,mime:clean.mime,bytes:clean.bytes,data:clean.buffer,variant:true});
      }catch{return imageSortie(context.res,{...image,variant:true});}
    }
    imageSortie(context.res, image);
  });

  // ------------------------------------------------------------------ inscription publique
  app.get('/api/public/registration/options',async context=>{
    context.res.setHeader('Cache-Control','no-store');
    const pays=require('../modules/countries/service'),requis=pays.modeRecette();
    const venueTypes=await require('../modules/venues/type-registry').listEnabled(app.pool);
    return {data:{types:venueTypes.map(t=>t.code),venueTypes,villes:registration.VILLES,maxImageBytes:MAX_BYTES,passwordMinLength:6,
     countryRequired:requis,countries:requis?await pays.paysActifs(app.pool):[]}};
  });

  app.post('/api/public/registration', async (context) => {
    const resultat = await registration.inscrire({
      donnees: context.body || {}, ip: context.ip, requestId: context.requestId });
    await audit.record({
      actor: { userId: resultat.id, displayName: resultat.venueName, roles: ['merchant'] },
      action: 'merchant.registered', entityType: 'venue', entityId: resultat.venueId, venueId: resultat.venueId,
      summary: `Inscription de « ${resultat.venueName} » : en attente de validation.`,
      ip: context.ip, requestId: context.requestId,
    }).catch(() => {});
    return { data: resultat, status: 201 };
  });

  // État d'une demande (motif de refus lisible), sans ouvrir de session ni énumérer les comptes.
  app.post('/api/public/registration/status', async (context) => {
    const { identifier } = context.body || {};
    return { data: await registration.etatDemande({ identifiant: identifier }) };
  });

  // ------------------------------------------------------------------ espace marchand
  const besoin = (context) => {
    if (!context.auth) throw unauthorized();
    return context.auth.access;
  };

  // État du compte : accessible même en attente ou suspendu (c'est ce qui affiche le motif).
  app.get('/api/merchant/state', async (context) => {
    const access = besoin(context);
    let etablissement = null;
    try { etablissement = await workspace.etablissementDe(access); } catch (_) { etablissement = null; }
    // État d'activation : l'interface doit pouvoir dire « scannez le QR remis par
    // l'administration » au lieu d'afficher des rubriques vides.
    const { rows: activation } = await context.app.pool.query(
      `SELECT c.status, c.public_code, c.expires_at FROM merchant_activation_codes c
        WHERE c.merchant_id = $1 ORDER BY c.created_at DESC LIMIT 1`, [access.userId]);
    const code = activation[0] || null;
    // Décision A : plus de QR d'activation exigé. L'espace s'ouvre dès que l'administration a
    // validé le compte ET l'établissement. Les anciens codes restent lisibles (aucune donnée
    // supprimée) mais ne conditionnent plus l'accès.
    const active = ['active', 'activated'].includes(access.status);
    return {
      data: {
        // `motDePasseProvisoire` : l'écran doit SAVOIR qu'il doit réclamer un nouveau mot de passe
        // avant tout usage. Sans ce drapeau, l'espace s'ouvrait sur les rubriques et l'utilisateur
        // ne comprenait pas pourquoi chaque action était refusée.
        compte: { statut: access.status, motif: access.statusReason || '',
          motDePasseProvisoire: Boolean(access.mustChangePassword),
          nom: access.displayName },
        etablissement: etablissement && {
          id: etablissement.id, name: etablissement.name, status: etablissement.status,
          statusMotif: etablissement.status_reason || '', type: etablissement.venue_type, typeLabel:etablissement.type_label, typeProfile:etablissement.type_profile,typeEnabled:etablissement.type_enabled, isOwner:String(etablissement.owner_id)===String(access.userId),
          ville: etablissement.city, logo: etablissement.logo_url, theme: etablissement.theme,
          slug: etablissement.slug,
        },
        peut: { notifications: access.can('notifications.view') },
        activation: {
          active,
          etat: code ? code.status : 'aucun',
          expiresAt: code?.expires_at || null,
          message: active
            ? 'Compte validé : vous pouvez gérer votre établissement et créer vos QR codes de table.'
            : (code && code.status === 'pending'
              ? 'Votre QR code d’activation a été délivré : scannez-le pour ouvrir votre espace.'
              : code && code.status === 'revoked'
                ? 'Votre QR code d’activation a été révoqué : demandez-en un nouveau à l’administration.'
                : code && code.status === 'suspended'
                  ? 'Votre QR code d’activation est suspendu : contactez l’administration.'
                  : 'Aucun QR code d’activation ne vous a encore été délivré.'),
        },
        acces: active && etablissement?.status === 'active',
      },
    };
  });

  app.get('/api/merchant/dashboard', async (context) => {
    context.res.setHeader('Cache-Control','no-store');
    return {data:await workspace.tableauDeBord(besoin(context))};
  });

  app.get('/api/merchant/cash-visibility',async c=>{c.res.setHeader('Cache-Control','no-store');return {data:await workspace.configurerEncaissements(besoin(c))};});
  app.post('/api/merchant/cash-visibility',async c=>{c.res.setHeader('Cache-Control','no-store');return {data:await workspace.configurerEncaissements(besoin(c),c.body||{})};});
  app.get('/api/merchant/daily-receipts', async context => {
    context.res.setHeader('Cache-Control','no-store');
    return {data:await workspace.encaissementsJournaliers(besoin(context),{day:context.query.get('day')||'',before:context.query.get('before')||'',from:context.query.get('from')||'',to:context.query.get('to')||'',limit:context.query.get('limit')||10})};
  });

  app.get('/api/merchant/venue', async (context) => ({
    data: await workspace.lireEtablissement(besoin(context)),
  }));

  app.patch('/api/merchant/venue', async (context) => {
    const access = besoin(context);
    const avant = await workspace.lireEtablissement(access);
    const donnees = await workspace.modifierEtablissement(access, context.body || {},
      { requestId: context.requestId, ip: context.ip });
    await audit.record({
      actor: { userId: access.userId, displayName: access.displayName, roles: access.roles },
      action: 'venue.updated', entityType: 'venue', entityId: avant.id, venueId: avant.id,
      before: { name: avant.name }, after: donnees,
      summary: `Fiche de « ${donnees.name} » mise à jour par le marchand.`,
      ip: context.ip, requestId: context.requestId,
    });
    return { data: donnees };
  });

  // Catégories -----------------------------------------------------------------
  app.get('/api/merchant/categories', async (context) => ({
    data: await workspace.listerCategories(besoin(context)),
  }));

  app.post('/api/merchant/categories', async (context) => {
    const access = besoin(context);
    return { data: await workspace.creerCategorie(access, context.body || {}), status: 201 };
  });

  app.post('/api/merchant/categories/reorder', async (context) => {
    const access = besoin(context);
    return { data: await workspace.reordonnerCategories(access, (context.body || {}).ordre || []) };
  });

  app.patch('/api/merchant/categories/:id', async (context) => {
    const access = besoin(context);
    return { data: await workspace.modifierCategorie(access, context.params.id, context.body || {}) };
  });

  app.delete('/api/merchant/categories/:id', async (context) => {
    const access = besoin(context);
    return { data: await workspace.archiverCategorie(access, context.params.id) };
  });

  app.post('/api/merchant/kit-stock/reapprovisionnement', async context => ({data:await workspace.approvisionnerKit77(besoin(context),context.body)}));
  app.get('/api/merchant/kit-stock/journal-jour', async context => {context.res.setHeader('Cache-Control','no-store');return {data:await workspace.journalStockKits77(besoin(context))};});
  app.get('/api/merchant/kit-stock', async context => ({ data: await workspace.lireStockKits76(besoin(context)) }));
  app.post('/api/merchant/kit-stock/formule', async context => ({ data: await workspace.lierKit76(besoin(context),context.body) }));
  app.post('/api/merchant/kit-stock', async context => ({ data: await workspace.enregistrerStockKits76(besoin(context),context.body) }));

  // Produits -------------------------------------------------------------------
  app.get('/api/merchant/products', async (context) => ({
    data: await workspace.listerProduits(besoin(context), {
      categorieId: context.query.get('categorie') || '',
      recherche: context.query.get('recherche') || '',
      statut: context.query.get('statut') || 'tous',
    }),
  }));

  app.post('/api/merchant/products', async (context) => {
    const access = besoin(context);
    const corps = context.body || {};
    if (Array.isArray(corps.produits)) {
      return { data: await workspace.creerProduitsEnSerie(access, corps.produits), status: 201 };
    }
    return { data: await workspace.creerProduit(access, corps), status: 201 };
  });

  app.post('/api/merchant/products/reorder', async (context) => {
    const access = besoin(context);
    return { data: await workspace.reordonnerProduits(access, (context.body || {}).ordre || []) };
  });

  app.patch('/api/merchant/products/:id', async (context) => {
    const access = besoin(context);
    return { data: await workspace.modifierProduit(access, context.params.id, context.body || {}) };
  });

  app.delete('/api/merchant/products/:id', async (context) => {
    const access = besoin(context);
    return { data: await workspace.archiverProduit(access, context.params.id) };
  });

  // Thème ----------------------------------------------------------------------
  app.put('/api/merchant/theme', async () => {
    // Les couleurs sont fixées par le PDG. L'ancien choix libre est fermé côté serveur, pas
    // seulement retiré de l'écran : une requête fabriquée à la main reçoit la même réponse.
    throw forbidden('Les couleurs sont définies par l’administration pour toute la plateforme.',
      'THEME_IMPOSE');
  });

  // Mon compte (mot de passe) --------------------------------------------------
  // Le marchand change son propre mot de passe avec la même route que tout le monde :
  // aucune seconde authentification n'est introduite.
  app.get('/api/merchant/me', async (context) => {
    const access = besoin(context);
    const { rows } = await context.app.pool.query(
      `SELECT display_name, phone, email, username, status, status_reason, last_login_at
         FROM users WHERE id = $1`, [access.userId]);
    if (!rows.length) throw notFound('Compte introuvable.');
    return { data: { ...rows[0], permissions: [...access.permissions].sort(),
      isPlatformAdmin: access.isPlatformAdmin } };
  });
}

module.exports = { registerMerchantRoutes };
