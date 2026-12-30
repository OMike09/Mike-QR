'use strict';

// Espace client public (phase 6) : suivi de commande, annulation demandée par le client,
// préparation du paiement.
//
// Règles tenues ici :
//  • le NUMÉRO lisible (CMD-00012) sert à discuter avec le personnel, jamais à ouvrir le suivi.
//    Le suivi exige un JETON aléatoire de 256 bits, remis UNE fois à la création de la commande
//    et stocké seulement sous forme hachée. Deux clients de la même table ne peuvent donc pas
//    consulter la commande l'un de l'autre, même en devinant les numéros ;
//  • une annulation client est une DEMANDE : elle n'écrit jamais le statut. Le personnel tranche.
//    Une commande servie, payée ou terminée refuse la demande. Le motif et l'horodatage restent
//    dans l'historique (aucune suppression, jamais) ;
//  • aucun paiement n'est simulé : le client peut seulement PRÉVOIR son moyen de paiement, le
//    statut de paiement ne change que par la caisse (paiement réel enregistré par le personnel).

const crypto = require('crypto');
const { sha256 } = require('../auth/sessions');
const { notFound, conflict, badRequest, forbidden } = require('../../http/http');
const { libelleTable } = require('../tables/libelle');
const { niveauStock } = require('../catalog/stock-niveaux');

const METHODES = {
  cash: 'Espèces au comptoir',
  mobile_money: 'Mobile money (au comptoir)',
  card: 'Carte bancaire',
  transfer: 'Virement',
};

// Ce que le client peut annuler lui-même, et pendant combien de temps.
// Au-delà : le personnel décide (la cuisine a pu démarrer).
const ANNULATION = {
  selfService: ['pending'],
  fenetreMinutes: 5,
};

function createClientService({ pool, orders, qr }) {
  // ---------------------------------------------------------------- parcours public
  /**
   * Tout ce qu'affiche la page publique : établissement, table imposée par le QR, menu.
   * La table n'est JAMAIS lue depuis l'URL ou le corps de la requête : elle vient du QR.
   */
  /**
   * Charte publique : les sept couleurs imposées par le PDG, relues à CHAQUE appel.
   * Aucune valeur n'est mise en cache longue durée : un changement de charte se voit au
   * rechargement de la page, sur tous les appareils, sans redéploiement.
   */
  async function charte() {
    const { rows } = await pool.query(
      `SELECT key, value FROM platform_settings
        WHERE key IN ('brand.accent_color','brand.background_color','brand.price_color',
                      'brand.surface_color','brand.text_color','brand.heading_color',
                      'brand.notification_color','brand.charte_version','stock.quantity_color',
                      'stock.quantity_size','stock.quantity_style','brand.client_text_size')`);
    const valeurs = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    const hex = (v, d) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : d);
    return {
      accentColor: hex(valeurs['brand.accent_color'], '#f59e0b'),
      backgroundColor: hex(valeurs['brand.background_color'], '#0f172a'),
      clientTextSize: ['large','extra_large','maximum'].includes(valeurs['brand.client_text_size']) ? valeurs['brand.client_text_size'] : 'large',
      priceColor: hex(valeurs['brand.price_color'], '#dc2626'),
      // Phase 6.5 : le menu ouvert par le QR doit porter la même palette que l'administration.
      surfaceColor: hex(valeurs['brand.surface_color'], '#16223a'),
      textColor: hex(valeurs['brand.text_color'], '#f8fafc'),
      headingColor: hex(valeurs['brand.heading_color'], '#ffffff'),
      notificationColor: hex(valeurs['brand.notification_color'], '#22c55e'),
      quantityColor: hex(valeurs['stock.quantity_color'], '#DC2626'),
      quantitySize: ['small','medium','large'].includes(valeurs['stock.quantity_size']) ? valeurs['stock.quantity_size'] : 'medium',
      quantityStyle: ['normal','bold','italic'].includes(valeurs['stock.quantity_style']) ? valeurs['stock.quantity_style'] : 'bold',
      version: Number(valeurs['brand.charte_version'] || 1),
    };
  }

  /** Lisibilité : le texte posé sur l'accent sera noir ou blanc selon la luminance réelle. */
  function texteSur(hex) {
    const canal = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    const l = 0.2126 * canal(parseInt(hex.slice(1, 3), 16)) + 0.7152 * canal(parseInt(hex.slice(3, 5), 16))
      + 0.0722 * canal(parseInt(hex.slice(5, 7), 16));
    return l > 0.42 ? '#111827' : '#ffffff';
  }

  async function parcours(code, visitorKey) {
    return cataloguePour(await qr.resolve(code, visitorKey));
  }

  async function cataloguePour(scan) {
    const charteDuJour = await charte();
    if (!['active', 'pending'].includes(scan.venue_status || 'active') || scan.venue_deleted_at) {
      throw forbidden('Cet établissement n’accepte pas de commandes pour le moment.', 'VENUE_UNAVAILABLE');
    }
    const { rows: produits } = await pool.query(
        `SELECT p.id, p.name, p.description, p.price_xof, p.image_url,p.image_focus_x,p.image_focus_y,p.image_fit, p.is_available,
                p.track_stock, p.stock_quantity, p.stock_visible, p.category_id, p.service_mode,
                p.stock_low_threshold, p.stock_warning_threshold,
                p.stock_low_message, p.stock_warning_message, p.stock_out_message,
                c.id AS cat_id, c.name AS category, c.image_url AS category_image, c.position AS cat_position,
                c.service_mode AS category_service_mode, v.stock_display, v.settings
           FROM products p
           JOIN venues v ON v.id = p.venue_id
           LEFT JOIN categories c ON c.id = p.category_id AND c.is_active AND c.deleted_at IS NULL
          WHERE p.venue_id = $1 AND p.deleted_at IS NULL AND p.is_available
            AND (p.category_id IS NULL OR c.id IS NOT NULL)
          ORDER BY c.position NULLS LAST, c.name NULLS LAST, p.position, p.name`, [scan.venue_id]);
    // Réglages qui décident de l'affichage du stock (points 3 et 5) :
    //   • `features.stock_visible` (PDG) ferme l'affichage pour TOUTE la plateforme ;
    //   • `venues.settings.stockVisible` (marchand) ferme l'affichage pour SON établissement ;
    //   • `products.stock_visible` masque UN produit ;
    //   • `venues.stock_display` = 'disponible' ne montre jamais de chiffre.
    // Le stock continue d'être décompté dans tous les cas : seule sa mise à l'écran change.
    let globalStock = true;
    // Déclarés AVANT le try : les valeurs par défaut doivent rester visibles après le bloc.
    // (Défaut réellement introduit puis corrigé : « nombre is not defined » → 500 sur le menu.)
    const nombre = (valeur, defaut) => {
      const n = Number(valeur);
      return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : defaut;
    };
    let seuilFaibleDefaut = 5;
    let seuilCritiqueDefaut = 2;
    let messagesAutorises = true;
    try {
      const { rows } = await pool.query(
        `SELECT key, value FROM platform_settings
          WHERE key IN ('features.stock_visible', 'stock.low_threshold_default',
                        'stock.warning_threshold_default', 'stock.allow_custom_messages')`);
      const reglagesStock = Object.fromEntries(rows.map((r) => [r.key, r.value]));
      seuilFaibleDefaut = nombre(reglagesStock['stock.low_threshold_default'], 5);
      seuilCritiqueDefaut = nombre(reglagesStock['stock.warning_threshold_default'], 2);
      messagesAutorises = String(reglagesStock['stock.allow_custom_messages']) !== 'false';
      // Lu par clé : l'ordre des lignes renvoyées n'est pas garanti (défaut vu par les tests).
      const brutGlobal = reglagesStock['features.stock_visible'];
      if (brutGlobal !== undefined) globalStock = !(brutGlobal === false || brutGlobal === 'false');
    } catch (_) { globalStock = true; }

    const categories = [];
    const index = new Map();
    const plat = [];   // liste à plat, au format historique (compatibilité des clients déjà déployés)
    for (const p of produits) {
      // Deux verrous, dans cet ordre :
      //   1. l'établissement (`venues.stock_display`) : s'il a choisi « disponible », AUCUN chiffre
      //      n'est jamais montré, quel que soit le réglage du produit — c'est son intention ;
      //   2. le produit (`products.stock_visible`) : le marchand peut masquer un produit précis.
      const etablissementVisible = p.settings?.stockVisible !== false;
      const visible = globalStock && etablissementVisible && p.track_stock
        && p.stock_visible !== false && p.stock_display === 'exact';
      const cle = p.cat_id || 'sans-categorie';
      if (!index.has(cle)) {
        const cat = {
          id: p.cat_id || null,
          name: p.category || 'Autres',
          imageUrl: p.category_image || '',
          products: [],
        };
        index.set(cle, cat);
        categories.push(cat);
      }
      const produit = {
        id: p.id,
        name: p.name,
        description: p.description || '',
        price: p.price_xof == null ? null : Number(p.price_xof),
        imageUrl: p.image_url || '',imageFraming:{x:p.image_focus_x,y:p.image_focus_y,fit:p.image_fit},
        // Deux notions distinctes, comme dans le reste de l'application :
        //   • masqué/archivé par le marchand (is_available = false) → ABSENT du menu (filtré en SQL) ;
        //   • épuisé (suivi de stock à zéro) → PRÉSENT, marqué « Épuisé », non commandable.
        // Le stock exact n'est jamais exposé : seul le manque est signalé.
        available: p.price_xof != null && !(p.track_stock && Number(p.stock_quantity) <= 0),
        soldOut: Boolean(p.track_stock) && Number(p.stock_quantity) <= 0,
        // Rupture de stock : jamais commandable, quel que soit le mode d'affichage.
        rupture: Boolean(p.track_stock) && Number(p.stock_quantity) <= 0,
        // Visibilité du stock, RÉGLÉE PAR PRODUIT (demande du 1er décembre, point 3).
        //   • stock non suivi            → rien n'est montré (aucun chiffre inventé) ;
        //   • `stock_visible = false`    → rien n'est montré, mais le stock est décompté ;
        //   • `stock_visible = true`     → le client lit la quantité restante.
        // `v.stock_display` reste lu en repli pour les produits créés avant la migration 023 :
        // son réglage d'établissement 'disponible' ne montrait pas le chiffre, on le respecte.
        // Les QUATRE NIVEAUX (normal / faible / critique / épuisé) sont calculés par le serveur,
        // à partir des seuils du produit et des messages qu'il a éventuellement écrits.
        // Si le chiffre est masqué, le niveau reste calculé mais aucun nombre n'est transmis.
        stock: !p.track_stock ? null
          : (visible
            ? { mode: 'exact', ...niveauStock({
                stock: p.stock_quantity,
                seuilFaible: nombre(p.stock_low_threshold, seuilFaibleDefaut),
                seuilCritique: nombre(p.stock_warning_threshold, seuilCritiqueDefaut),
                messageFaible: p.stock_low_message,
                messageCritique: p.stock_warning_message,
                messageEpuise: p.stock_out_message,
                messagesAutorises,
              }) }
            : { mode: 'disponible', disponible: Number(p.stock_quantity) > 0 }),
        // Quantité restante brute : sert au client pour borner son panier SANS attendre un refus.
        // Elle n'est transmise que si l'établissement et le produit acceptent de la montrer :
        // un chiffre masqué ne doit pas fuiter par un autre champ.
        restant: visible ? Math.max(0, Number(p.stock_quantity)) : null,
        stockVisible: visible,
        stockSuivi: Boolean(p.track_stock),
        // Parcours de service : `direct` (boisson) ou `prepared` (plat). Le produit prime sur la
        // catégorie, qui prime sur le défaut de la plateforme.
        serviceMode: p.service_mode && p.service_mode !== '' ? p.service_mode
          : (p.category_service_mode && p.category_service_mode !== '' ? p.category_service_mode : 'prepared'),
        categoryId: p.cat_id || null,
        categoryName: p.category || 'Autres',
      };
      index.get(cle).products.push(produit);
      // Format historique : un tableau plat, avec les noms de colonnes d'origine.
      plat.push({ id: p.id, name: p.name, description: p.description || '', price_xof: produit.price,
        image_url: p.image_url || '', category: p.category, category_image: p.category_image,
        is_available: produit.available, category_id: p.cat_id });
    }
    const {rows:vocabulary}=await pool.query(`SELECT category,singular,plural FROM context_vocabulary WHERE scope IN ('platform',$1) AND activity IN ('',lower($2)) AND task IN ('','menu') ORDER BY (scope=$1) DESC,(activity<>'') DESC,(task<>'') DESC`,[scan.venue_id,scan.venue_type||'']);
    for(const c of categories){const row=vocabulary.find(x=>x.category===c.name.toLowerCase())||vocabulary.find(x=>x.category==='');if(row)c.vocabulary={singular:row.singular,plural:row.plural};}
    const {rows:[ranking]}=await pool.query('SELECT mode,period,top_count,product_ids FROM venue_menu_popularity WHERE venue_id=$1',[scan.venue_id]);
    if(ranking){let rank;
      if(ranking.mode==='manual')rank=new Map(ranking.product_ids.map((id,i)=>[id,i]));
      else {const {rows}=await pool.query(`SELECT i.product_id,sum(i.quantity)::bigint AS quantity FROM cash_receipts r JOIN orders o ON o.id=r.order_id AND o.venue_id=r.venue_id JOIN order_items i ON i.order_id=o.id WHERE r.venue_id=$1 AND o.status IN ('served','completed') AND i.product_id IS NOT NULL AND ($2=0 OR r.received_at>=now()-make_interval(days=>$2)) GROUP BY i.product_id ORDER BY quantity DESC,i.product_id`,[scan.venue_id,ranking.period]);rank=new Map(rows.map((x,i)=>[x.product_id,i]));}
      for(const c of categories){const featured=c.products.filter(p=>p.available&&rank.has(p.id)).sort((a,b)=>rank.get(a.id)-rank.get(b.id)).slice(0,ranking.top_count);const ids=new Set(featured.map(p=>p.id));c.products=[...featured.map(p=>({...p,popular:true})),...c.products.filter(p=>!ids.has(p.id))];}
    }
    return {
      venue: {
        name: scan.venue_name,
        slug: scan.slug,
        logoUrl: scan.logo_url || '',
        coverUrl: scan.cover_url || '',coverSignature:scan.cover_signature||'',
        // `theme` reste exposé (compatibilité : des clients déjà installés le lisent), mais les
        // couleurs affichées sont désormais celles de la charte du PDG.
        theme: scan.theme || 'vert_blanc',
        charte: { ...charteDuJour, texteSur: texteSur(charteDuJour.accentColor) },
        orderingEnabled: Boolean(scan.ordering_enabled),
        currency: 'FCFA',
        // Point 2 du cahier : plus de liste de moyens de paiement. Le client commande, le serveur
        // accepte, il paie au comptoir. La colonne client_payment_method reste en base (historique),
        // elle n'est simplement plus proposée à la commande.
      },
      // Le libellé est COMPOSÉ, jamais repris tel quel : une table nommée « TABLE » s'affiche
      // « Table 02 » sur le téléphone du client, et le numéro vient toujours de la base.
      table: scan.service_point_id
        ? { id: scan.service_point_id, label: libelleTable(scan.table_label, scan.table_number),
            number: scan.table_number, locked: true }
        : null,
      // `categories` : la forme groupée utilisée par l'interface (onglets + sections).
      categories,
      // `menu` : la forme à plat, conservée pour les clients de la phase 5 déjà en circulation.
      menu: plat,
      serverTime: new Date().toISOString(),
    };
  }

  // ---------------------------------------------------------------- jetons de suivi
  /**
   * Jeton de suivi d'une commande.
   *  • première création : jeton neuf, remis une seule fois ;
   *  • rejeu (le client réessaie après une coupure réseau) : un jeton neuf n'est délivré que si la
   *    commande a moins de 30 minutes — c'est la fenêtre où le client a réellement pu perdre la
   *    réponse. Au-delà, le jeton existant n'est pas remplacé : un ancien numéro ne rouvre rien.
   */
  async function creerJeton(client, orderId) {
    const {rows:[o]}=await client.query('SELECT reference,qr_code_id FROM orders WHERE id=$1',[orderId]);
    const unified=Boolean(o?.qr_code_id&&/^(?:[A-Z0-9]{6}|[A-F0-9]{20})$/.test(o.reference));
    const jeton=unified?o.reference:crypto.randomBytes(32).toString('base64url');
    const { rows } = await client.query(
      `INSERT INTO order_tracking_tokens (order_id, token_hash) VALUES ($1,$2)
       ON CONFLICT (order_id) DO NOTHING RETURNING order_id`, [orderId, sha256(jeton)]);
    if (rows.length) return jeton;
    if(unified){const {rows:[existing]}=await client.query(`SELECT 1 FROM order_tracking_tokens t JOIN orders o ON o.id=t.order_id WHERE t.order_id=$1 AND t.token_hash=$2 AND t.revoked_at IS NULL AND o.created_at>now()-interval '30 minutes'`,[orderId,sha256(jeton)]);return existing?jeton:null;}
    const { rows: recentes } = await client.query(
      `INSERT INTO order_tracking_replay_tokens (order_id,token_hash)
       SELECT t.order_id,$2 FROM order_tracking_tokens t JOIN orders o ON o.id=t.order_id
       WHERE t.order_id=$1 AND t.revoked_at IS NULL AND o.created_at>now()-interval '30 minutes'
       AND (SELECT count(*) FROM order_tracking_replay_tokens a WHERE a.order_id=t.order_id)<16
       RETURNING order_id`,[orderId,sha256(jeton)]);
    return recentes.length ? jeton : null;
  }

  async function lienDepuisJeton(jeton, ip) {
    await require('./short-code-rate').guard(pool, ip, jeton);
    const { rows } = await pool.query(
      `SELECT t.order_id, o.venue_id, o.reference, o.created_at, o.status, t.browser_hash
         FROM order_tracking_tokens t JOIN orders o ON o.id = t.order_id
        WHERE t.revoked_at IS NULL AND (t.token_hash=$1 OR t.order_id=(SELECT order_id FROM order_tracking_replay_tokens WHERE token_hash=$1))`, [sha256(String(jeton || ''))]);
    return rows[0] || null;
  }

  async function marquerVu(orderId) {
    await pool.query('UPDATE order_tracking_tokens SET last_seen_at = now() WHERE order_id = $1', [orderId])
      .catch(() => {});
  }

  // ---------------------------------------------------------------- vue de suivi
  async function suivi(jeton, ip, proof) {
    const suiviCourt = /^[A-Z0-9]{6}$/.test(String(jeton || ''));
    const lien = await lienDepuisJeton(jeton, ip);
    if (!lien) throw notFound('Ce lien de suivi n’est plus valable.', 'TRACKING_NOT_FOUND');
    if (suiviCourt && (!proof || lien.browser_hash !== proof)) return { limited:true, order:{status:lien.status} };
    const { rows } = await pool.query(
      `SELECT o.id, o.reference, o.order_number, o.status, o.payment_status, o.client_payment_method,
              o.subtotal_xof, o.total_xof, o.customer_name, o.customer_phone, o.customer_note,
              o.created_at, o.accepted_at, o.served_at, o.refused_at, o.refusal_reason,
              o.cancelled_at, o.cancel_reason, o.updated_at,
              sp.label AS table_label, sp.number AS table_number,
              COALESCE(o.table_number, sp.number) AS table_effective_number,
              COALESCE(o.table_label, sp.label) AS table_effective_label,
              v.name AS venue_name, v.slug AS venue_slug, v.logo_url, v.theme
         FROM orders o
         JOIN venues v ON v.id = o.venue_id
         LEFT JOIN service_points sp ON sp.id = o.service_point_id
        WHERE o.id = $1`, [lien.order_id]);
    if (!rows.length) throw notFound('Commande introuvable.', 'TRACKING_NOT_FOUND');
    const commande = rows[0];

    const [{ rows: articles }, { rows: historique }, { rows: demandes }, { rows: paiements }] = await Promise.all([
      pool.query(
        `SELECT oi.id, oi.product_name AS nom, oi.unit_price_xof AS prix_unitaire, oi.quantity AS quantite,
                oi.line_total_xof AS total, oi.note, oi.unavailable_reported_at IS NOT NULL AS indisponible,
                p.image_url
           FROM order_items oi LEFT JOIN products p ON p.id = oi.product_id
          WHERE oi.order_id = $1 ORDER BY oi.id`, [commande.id]),
      pool.query(
        `SELECT status, from_status, created_at, reason FROM order_status_history
          WHERE order_id = $1 ORDER BY created_at ASC, id ASC`, [commande.id]),
      pool.query(
        `SELECT id, reason, requested_at, decision, decided_at, decision_note
           FROM order_cancel_requests WHERE order_id = $1 ORDER BY requested_at DESC LIMIT 5`, [commande.id]),
      pool.query(
        `SELECT method, amount_xof, status, confirmed_at FROM payments
          WHERE order_id = $1 ORDER BY created_at ASC`, [commande.id]),
    ]);

    await marquerVu(commande.id);
    const montantPaye = paiements.filter((p) => p.status === 'confirmed')
      .reduce((somme, p) => somme + Number(p.amount_xof), 0);
    const demandeEnAttente = demandes.find((d) => d.decision === 'pending') || null;

    return {
      order: {
        number: commande.order_number !== null && commande.order_number !== undefined
          ? `CMD-${String(commande.order_number).padStart(5, '0')}` : commande.reference,
        reference: commande.reference,
        status: commande.status,
        paymentStatus: commande.payment_status,
        clientPaymentMethod: commande.client_payment_method || '',
        clientPaymentMethodLabel: METHODES[commande.client_payment_method] || '',
        subtotal: Number(commande.subtotal_xof),
        total: Number(commande.total_xof),
        createdAt: commande.created_at,
        acceptedAt: commande.accepted_at,
        servedAt: commande.served_at,
        refusedAt: commande.refused_at,
        refusalReason: suiviCourt ? '' : (commande.refusal_reason || ''),
        cancelledAt: commande.cancelled_at,
        cancelReason: suiviCourt ? '' : (commande.cancel_reason || ''),
        amountPaid: montantPaye,
        amountDue: Math.max(0, Number(commande.total_xof) - montantPaye),
        customerName: suiviCourt ? '' : (commande.customer_name || ''),
        customerNote: suiviCourt ? '' : (commande.customer_note || ''),
      },
      venue: {
        name: commande.venue_name, slug: commande.venue_slug,
        logoUrl: commande.logo_url || '', theme: commande.theme || 'vert_blanc',
        clientTextSize: (await charte()).clientTextSize,
      },
      // table_number/table_label sont GRAVÉS sur la commande (migration 025) : l'historique reste
      // juste même si la table est renommée ensuite. Les commandes antérieures retombent sur la
      // table encore rattachée, d'où le COALESCE côté SQL.
      table: commande.table_effective_number
        ? { label: libelleTable(commande.table_effective_label, commande.table_effective_number),
            number: commande.table_effective_number } : null,
      items: articles.map((a) => ({
        id: a.id, name: a.nom, unitPrice: Number(a.prix_unitaire), quantity: a.quantite, total: Number(a.total),
        note: a.note || '', imageUrl: a.image_url || '', unavailable: a.indisponible,
      })),
      history: historique.map((h) => ({
        status: h.status, fromStatus: h.from_status, at: h.created_at, reason: h.reason || '',
      })),
      payments: paiements.map((p) => ({
        method: p.method, methodLabel: METHODES[p.method] || p.method,
        amount: Number(p.amount_xof), status: p.status, confirmedAt: p.confirmed_at,
      })),
      cancelRequest: demandeEnAttente
        ? { id: demandeEnAttente.id, reason: demandeEnAttente.reason, requestedAt: demandeEnAttente.requested_at }
        : null,
      cancelPolicy: politiqueAnnulation(commande),
      serverTime: new Date().toISOString(),
    };
  }

  /** Ce que le client a le droit de faire MAINTENANT, calculé côté serveur. */
  function politiqueAnnulation(commande) {
    if (['cancelled', 'refused', 'completed'].includes(commande.status)) {
      return { allowed: false, mode: 'none', message: 'Cette commande est terminée : elle ne peut plus être annulée.' };
    }
    if (commande.status === 'served') {
      return { allowed: false, mode: 'none', message: 'Commande déjà servie : l’annulation doit passer par le personnel.' };
    }
    if (commande.payment_status === 'paid') {
      return { allowed: false, mode: 'none', message: 'Commande payée : adressez-vous au personnel pour un remboursement.' };
    }
    const ageMinutes = (Date.now() - new Date(commande.created_at).getTime()) / 60000;
    if (ANNULATION.selfService.includes(commande.status) && ageMinutes <= ANNULATION.fenetreMinutes) {
      return { allowed: true, mode: 'direct', message: 'Vous pouvez encore annuler cette commande.' };
    }
    return {
      allowed: true,
      mode: 'request',
      message: 'La commande est déjà prise en charge : votre demande d’annulation sera soumise au personnel.',
    };
  }

  /** Annulation immédiate (commande encore « reçue » et dans la fenêtre) : tracée, jamais effacée. */
  async function annulerDirect(commande, { motif }) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `SELECT id, venue_id, status, payment_status, created_at FROM orders WHERE id = $1 FOR UPDATE`, [commande.id]);
      // (venue_id est relu sous verrou : il est indispensable à la ligne d'historique)
      const courante = rows[0];
      if (!courante) throw notFound('Commande introuvable.', 'ORDER_NOT_FOUND');
      if (!politiqueAnnulation(courante).allowed || politiqueAnnulation(courante).mode !== 'direct') {
        throw conflict('Trop tard pour annuler directement : envoyez une demande au personnel.', 'CANCEL_NOT_ALLOWED');
      }
      await client.query(
        `UPDATE orders SET status = 'cancelled', cancelled_at = now(), cancel_reason = $2, updated_at = now()
          WHERE id = $1`, [courante.id, motif.slice(0, 300)]);
      // Historique : la source est « customer » et l'auteur reste NULL (aucun compte).
      await client.query(
        `INSERT INTO order_status_history (venue_id, order_id, status, from_status, actor_id, actor_label, reason, source)
         VALUES ($1, $2, 'cancelled', $3, NULL, 'Client (sans compte)', $4, 'public')`,
        [courante.venue_id, courante.id, courante.status, motif.slice(0, 300)]);
      await client.query('COMMIT');
      return { cancelled: true, mode: 'direct' };
    } catch (erreur) {
      await client.query('ROLLBACK').catch(() => {});
      throw erreur;
    } finally {
      client.release();
    }
  }

  async function demanderAnnulation(commande, { motif }) {
    const texte = String(motif || '').trim();
    if (texte.length < 3) throw badRequest('Indiquez le motif de l’annulation (3 caractères minimum).', 'CANCEL_REASON');
    const { rows } = await pool.query(
      `INSERT INTO order_cancel_requests (venue_id, order_id, reason)
       SELECT venue_id, id, $2 FROM orders WHERE id = $1
       ON CONFLICT (order_id) WHERE decision = 'pending' DO NOTHING
       RETURNING id, requested_at`, [commande.id, texte.slice(0, 300)]);
    if (!rows.length) {
      throw conflict('Une demande d’annulation est déjà en attente pour cette commande.', 'CANCEL_ALREADY_REQUESTED');
    }
    return { cancelled: false, mode: 'request', request: rows[0] };
  }

  async function annuler(jeton, { motif, mode = '', ip, proof } = {}) {
    const lien = await lienDepuisJeton(jeton, ip);
    if (!lien) throw notFound('Ce lien de suivi n’est plus valable.', 'TRACKING_NOT_FOUND');
    if (/^[A-Z0-9]{6}$/.test(jeton) && (!proof || lien.browser_hash !== proof)) throw require('../../http/http').forbidden('Action réservée au navigateur de la commande.');
    const { rows } = await pool.query(
      `SELECT id, status, payment_status, created_at FROM orders WHERE id = $1`, [lien.order_id]);
    if (!rows.length) throw notFound('Commande introuvable.', 'ORDER_NOT_FOUND');
    const commande = rows[0];
    const politique = politiqueAnnulation(commande);
    if (!politique.allowed) throw conflict(politique.message, 'CANCEL_NOT_ALLOWED');
    if (politique.mode === 'direct') {
      return annulerDirect(commande, { motif: String(motif || 'Annulée par le client').trim() });
    }
    return demanderAnnulation(commande, { motif });
  }

  // ---------------------------------------------------------------- paiement (préparation)
  async function choisirPaiement(jeton, methode, ip, proof) {
    if (!Object.prototype.hasOwnProperty.call(METHODES, String(methode || ''))) {
      throw badRequest('Moyen de paiement inconnu.', 'PAYMENT_METHOD_INVALID');
    }
    const lien = await lienDepuisJeton(jeton, ip);
    if (!lien) throw notFound('Ce lien de suivi n’est plus valable.', 'TRACKING_NOT_FOUND');
    if (/^[A-Z0-9]{6}$/.test(jeton) && (!proof || lien.browser_hash !== proof)) throw require('../../http/http').forbidden('Action réservée au navigateur de la commande.');
    const { rows } = await pool.query(
      `UPDATE orders SET client_payment_method = $2, updated_at = now()
        WHERE id = $1 AND payment_status IN ('unpaid','partial') AND status NOT IN ('cancelled','refused','completed')
        RETURNING id`, [lien.order_id, methode]);
    if (!rows.length) throw forbidden('Le moyen de paiement ne peut plus être modifié.', 'PAYMENT_LOCKED');
    return { method: methode, label: METHODES[methode], confirmed: false };
  }

  // ---------------------------------------------------------------- côté personnel
  /** Demandes d'annulation en attente : listées dans l'espace commandes. */
  async function demandesEnAttente(venueId) {
    const { rows } = await pool.query(
      `SELECT r.id, r.order_id, r.reason, r.requested_at, o.reference, o.order_number, o.status,
              o.total_xof, sp.label AS table_label, sp.number AS table_number,
              COALESCE(o.table_number, sp.number) AS table_effective_number,
              COALESCE(o.table_label, sp.label) AS table_effective_label
         FROM order_cancel_requests r
         JOIN orders o ON o.id = r.order_id
         LEFT JOIN service_points sp ON sp.id = o.service_point_id
        WHERE r.venue_id = $1 AND r.decision = 'pending'
        ORDER BY r.requested_at ASC LIMIT 50`, [venueId]);
    return rows.map((r) => ({
      id: r.id, orderId: r.order_id, reason: r.reason, requestedAt: r.requested_at,
      number: r.order_number !== null ? `CMD-${String(r.order_number).padStart(5, '0')}` : r.reference,
      status: r.status, total: Number(r.total_xof),
      table: libelleTable(r.table_effective_label ?? r.table_label, r.table_effective_number ?? r.table_number),
      tableNumber: r.table_effective_number ?? r.table_number ?? null,
    }));
  }

  /**
   * Décision du personnel sur une demande.
   *  • accepter ⇒ la commande est annulée par le service des commandes (règles habituelles),
   *    la demande garde qui a décidé, quand, et pourquoi ;
   *  • refuser  ⇒ la demande est close, la commande continue sa vie.
   */
  async function deciderDemande(venueId, demandeId, { decision, acteurId, acteurLabel = '', note = '' }) {
    if (!['accepted', 'refused'].includes(decision)) {
      throw badRequest('Décision attendue : accepted ou refused.', 'DECISION_INVALID');
    }
    const { rows } = await pool.query(
      `SELECT r.*, o.status FROM order_cancel_requests r JOIN orders o ON o.id = r.order_id
        WHERE r.venue_id = $1 AND r.id = $2`, [venueId, demandeId]);
    if (!rows.length) throw notFound('Demande introuvable.', 'CANCEL_REQUEST_NOT_FOUND');
    const demande = rows[0];
    if (demande.decision !== 'pending') throw conflict('Cette demande a déjà été traitée.', 'CANCEL_REQUEST_CLOSED');

    if (decision === 'accepted' && !['cancelled', 'refused', 'completed'].includes(demande.status)) {
      await orders.annuler(venueId, demande.order_id, {
        actorId: acteurId, actorLabel: acteurLabel,
        reason: `Annulation demandée par le client : ${demande.reason}`,
      });
    }
    const { rows: finales } = await pool.query(
      `UPDATE order_cancel_requests SET decision = $3, decided_at = now(), decided_by = $4, decision_note = $5
        WHERE id = $1 AND venue_id = $2 AND decision = 'pending'
        RETURNING id, decision, decided_at`, [demandeId, venueId, decision, acteurId, String(note || '').slice(0, 300)]);
    // Le journal d'audit est en ajout seul : on y consigne QUI a tranché, quoi et pourquoi.
    await pool.query(
      `INSERT INTO audit_log (venue_id, actor_id, actor_label, action, entity_type, entity_id, summary)
       VALUES ($1,$2,$3,$4,'order_cancel_request',$5,$6)`,
      [venueId, acteurId, String(acteurLabel || '').slice(0, 120),
        `order.cancel_request_${decision}`, demandeId,
        `Demande d'annulation ${decision === 'accepted' ? 'acceptée' : 'refusée'} pour ${demande.reference}`
        + (note ? ` — ${String(note).slice(0, 200)}` : '')]).catch(() => {});
    return finales[0];
  }

  return {
    parcours, cataloguePour, suivi, annuler, choisirPaiement, politiqueAnnulation,
    creerJeton, demandesEnAttente, deciderDemande, METHODES, ANNULATION,
  };
}

module.exports = { createClientService, METHODES, ANNULATION };
