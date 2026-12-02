'use strict';

// Catalogue (catégories + produits). Chaque fonction reçoit l'identifiant d'établissement DÉJÀ
// validé par venueAccess() : aucun SQL de ce module ne s'écrit sans `venue_id = $`.
// Les doublons sont refusés par la base (index unique partiel sur lower(name)), pas par le code :
// deux requêtes simultanées ne peuvent pas créer deux fois le même produit.

const { badRequest, conflict, notFound } = require('../../http/http');


/** Seuil entier, borné : 0 = niveau désactivé, plafond 100 000 (aucun établissement n'a plus). */
function seuilValide(valeur) {
  const n = Number(valeur);
  if (!Number.isInteger(n) || n < 0 || n > 100000) {
    throw badRequest('Un seuil de stock doit être un entier entre 0 et 100 000.', 'STOCK_THRESHOLDS');
  }
  return n;
}

/** Message libre du marchand : court, sans balise, vide = message par défaut du serveur. */
function texteCourt(valeur) {
  const propre = String(valeur === null || valeur === undefined ? '' : valeur).trim().slice(0, 160);
  return propre === '' ? null : propre;
}

/** Réglages de stock reçus à la création, avec les valeurs par défaut. */
function reglagesStock(input, defaults = {}) {
  const seuilFaible = seuilValide(input.seuilFaible ?? input.stock_low_threshold ?? defaults.seuilFaible ?? 5);
  const seuilCritique = seuilValide(input.seuilCritique ?? input.stock_warning_threshold ?? defaults.seuilCritique ?? 2);
  if (seuilCritique > seuilFaible) {
    throw badRequest('Le seuil « dernières unités » ne peut pas dépasser le seuil « stock faible ».', 'STOCK_THRESHOLDS');
  }
  const visible = input.stockVisible !== undefined ? Boolean(input.stockVisible)
    : input.stock_visible !== undefined ? Boolean(input.stock_visible) : true;
  return {
    visible, seuilFaible, seuilCritique,
    messageFaible: texteCourt(input.messageFaible ?? input.stock_low_message),
    messageCritique: texteCourt(input.messageCritique ?? input.stock_warning_message),
    messageEpuise: texteCourt(input.messageEpuise ?? input.stock_out_message),
  };
}

/** Valeurs globales utilisées UNIQUEMENT comme seuils initiaux des nouveaux produits. */
async function seuilsStockParDefaut(pool) {
  const { rows } = await pool.query(
    `SELECT key, value FROM platform_settings
      WHERE key IN ('stock.low_threshold_default', 'stock.warning_threshold_default')`);
  const valeurs = Object.fromEntries(rows.map((ligne) => [ligne.key, ligne.value]));
  const entier = (valeur, repli) => {
    const n = Number(valeur);
    return Number.isInteger(n) && n >= 0 && n <= 100000 ? n : repli;
  };
  const seuilFaible = entier(valeurs['stock.low_threshold_default'], 5);
  const seuilCritique = entier(valeurs['stock.warning_threshold_default'], 2);
  // Défense en profondeur : si une ancienne base contient des valeurs incompatibles, on garde
  // les valeurs historiques sûres plutôt que de créer un produit impossible à lire.
  return seuilCritique <= seuilFaible
    ? { seuilFaible, seuilCritique }
    : { seuilFaible: 5, seuilCritique: 2 };
}

function createCatalogService({ pool }) { 
  const normaliseName = (value) => String(value || '').trim().replace(/\s+/g, ' ');

  async function listCategories(venueId) {
    const { rows } = await pool.query(
      `SELECT id, name, description, position, is_active, service_mode FROM categories
        WHERE venue_id = $1 AND deleted_at IS NULL ORDER BY position, name`, [venueId]);
    return rows;
  }

  // Mode de service : `direct` = servi tout de suite (boisson), `prepared` = à préparer (plat).
  // Chaîne vide = « suivre le réglage de la catégorie » (produit) ou « non défini » (catégorie).
  // Produit : '', 'direct', 'prepared'. Catégorie : '', 'direct', 'prepared'.
  const MODES = new Set(['', 'direct', 'prepared']);
  function modeService(valeur, defaut = '') {
    const texte = String(valeur ?? defaut).trim().toLowerCase();
    if (!MODES.has(texte)) throw badRequest('Mode de service inconnu : indiquez « direct » ou « prepared ».', 'SERVICE_MODE');
    return texte;
  }

  async function createCategory(venueId, input) {
    const name = normaliseName(input.name);
    if (name.length < 2) throw badRequest('Le nom de la catégorie est trop court.');
    try {
      const { rows } = await pool.query(
        `INSERT INTO categories (venue_id, name, position, service_mode) VALUES ($1,$2,$3,$4) RETURNING *`,
        [venueId, name, Number(input.position || 0), modeService(input.serviceMode)]);
      return rows[0];
    } catch (error) {
      if (error.code === '23505') throw conflict(`La catégorie « ${name} » existe déjà.`, 'DUPLICATE_CATEGORY');
      throw error;
    }
  }

  async function updateCategory(venueId, categoryId, input) {
    const sets = []; const values = [venueId, categoryId]; let index = 3;
    const push = (column, value) => { sets.push(`${column} = $${index}`); values.push(value); index += 1; };
    if (input.name !== undefined) push('name', normaliseName(input.name));
    if (input.serviceMode !== undefined) push('service_mode', modeService(input.serviceMode));
    if (input.isActive !== undefined) push('is_active', Boolean(input.isActive));
    if (!sets.length) throw badRequest('Aucune modification fournie.');
    sets.push('updated_at = now()');
    try {
      const { rows } = await pool.query(
        `UPDATE categories SET ${sets.join(', ')} WHERE venue_id = $1 AND id = $2 AND deleted_at IS NULL RETURNING *`, values);
      if (!rows.length) throw notFound('Catégorie introuvable dans cet établissement.');
      return rows[0];
    } catch (error) {
      if (error.code === '23505') throw conflict('Une catégorie portant ce nom existe déjà.', 'DUPLICATE_CATEGORY');
      throw error;
    }
  }


  /** Seuils effectifs après la modification demandée : sert à refuser « critique > faible ». */
  async function seuilsActuels(venueId, productId, input) {
    const { rows } = await pool.query(
      'SELECT stock_low_threshold, stock_warning_threshold FROM products WHERE id = $1 AND venue_id = $2',
      [productId, venueId]);
    if (!rows.length) throw notFound('Produit introuvable dans cet établissement.', 'PRODUCT_NOT_FOUND');
    const lire = (cle, colonne, defaut) => {
      const brut = input[cle] !== undefined ? input[cle] : input[colonne];
      return brut === undefined ? Number(rows[0][colonne]) : seuilValide(brut);
    };
    return {
      faible: lire('seuilFaible', 'stock_low_threshold', 5),
      critique: lire('seuilCritique', 'stock_warning_threshold', 2),
    };
  }

  async function listProducts(venueId, { categoryId = null, availableOnly = false } = {}) {
    const { rows } = await pool.query(
      `SELECT p.id, p.category_id, p.name, p.description, p.price_xof, p.is_available,
              p.track_stock, p.stock_quantity, p.stock_visible, p.position, c.name AS category_name,
              p.stock_low_threshold, p.stock_warning_threshold,
              p.stock_low_message, p.stock_warning_message, p.stock_out_message,
              p.service_mode, c.service_mode AS category_service_mode,
              CASE WHEN p.service_mode = '' THEN COALESCE(NULLIF(c.service_mode, ''), 'prepared')
                   ELSE p.service_mode END AS service_mode_effectif
         FROM products p LEFT JOIN categories c ON c.id = p.category_id
        WHERE p.venue_id = $1 AND p.deleted_at IS NULL
          AND ($2::uuid IS NULL OR p.category_id = $2)
          AND ($3::boolean IS NOT TRUE OR p.is_available)
        ORDER BY c.position NULLS LAST, p.position, p.name`, [venueId, categoryId, availableOnly]);
    return rows;
  }

  async function createProduct(venueId, input) {
    const name = normaliseName(input.name);
    if (name.length < 2) throw badRequest('Le nom du produit est trop court.');
    const price = Number(input.price);
    if (!Number.isInteger(price) || price < 0) throw badRequest('Le prix doit être un entier de francs CFA positif.');
    if (input.categoryId) {
      const { rowCount } = await pool.query(
        'SELECT 1 FROM categories WHERE id = $1 AND venue_id = $2 AND deleted_at IS NULL', [input.categoryId, venueId]);
      if (!rowCount) throw badRequest('La catégorie indiquée n’appartient pas à cet établissement.');
    }
    try {
      const stock = reglagesStock(input, await seuilsStockParDefaut(pool));
      const stockInitial = Number(input.stockQuantity ?? input.stock_quantity ?? 0);
      if (!Number.isInteger(stockInitial) || stockInitial < 0 || stockInitial > 1000000) {
        throw badRequest('La quantité initiale doit être un entier entre 0 et 1 000 000.', 'STOCK_QUANTITY');
      }
      const { rows } = await pool.query(
        `INSERT INTO products (venue_id, category_id, name, description, price_xof, is_available, position,
                               service_mode, track_stock, stock_quantity, stock_visible,
                               stock_low_threshold, stock_warning_threshold,
                               stock_low_message, stock_warning_message, stock_out_message)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
        [venueId, input.categoryId || null, name, String(input.description || '').slice(0, 1000), price,
          input.isAvailable !== false, Number(input.position || 0),
          modeService(input.serviceMode, ''),
          Boolean(input.trackStock ?? input.track_stock),
          stockInitial, stock.visible, stock.seuilFaible, stock.seuilCritique,
          stock.messageFaible, stock.messageCritique, stock.messageEpuise]);
      return rows[0];
    } catch (error) {
      if (error.code === '23505') throw conflict(`Le produit « ${name} » existe déjà dans cet établissement.`, 'DUPLICATE_PRODUCT');
      throw error;
    }
  }

  async function updateProduct(venueId, productId, input) {
    const sets = []; const values = [venueId, productId]; let index = 3;
    const push = (column, value) => { sets.push(`${column} = $${index}`); values.push(value); index += 1; };
    if (input.name !== undefined) push('name', normaliseName(input.name));
    if (input.description !== undefined) push('description', String(input.description).slice(0, 1000));
    if (input.price !== undefined) {
      const price = Number(input.price);
      if (!Number.isInteger(price) || price < 0) throw badRequest('Le prix doit être un entier de francs CFA positif.');
      push('price_xof', price);
    }
    if (input.categoryId !== undefined) push('category_id', input.categoryId || null);
    if (input.isAvailable !== undefined) push('is_available', Boolean(input.isAvailable));
    if (input.serviceMode !== undefined) push('service_mode', modeService(input.serviceMode));
    if (input.trackStock !== undefined || input.track_stock !== undefined) {
      push('track_stock', Boolean(input.trackStock ?? input.track_stock));
    }
    // Réglages d'affichage et de niveaux : modifiables à tout moment, sans toucher à la quantité.
    if (input.stockVisible !== undefined || input.stock_visible !== undefined) {
      push('stock_visible', Boolean(input.stockVisible ?? input.stock_visible));
    }
    for (const [cle, colonne] of [['seuilFaible', 'stock_low_threshold'], ['seuilCritique', 'stock_warning_threshold']]) {
      const brut = input[cle] !== undefined ? input[cle]
        : input[colonne] !== undefined ? input[colonne] : undefined;
      if (brut !== undefined) push(colonne, seuilValide(brut));
    }
    if (input.messageFaible !== undefined) push('stock_low_message', texteCourt(input.messageFaible));
    if (input.messageCritique !== undefined) push('stock_warning_message', texteCourt(input.messageCritique));
    if (input.messageEpuise !== undefined) push('stock_out_message', texteCourt(input.messageEpuise));
    if (input.seuilFaible !== undefined || input.seuilCritique !== undefined) {
      // warning ≤ low : la base le vérifie aussi, on échoue ici avec un message lisible.
      const seuils = await seuilsActuels(venueId, productId, input);
      if (seuils.critique > seuils.faible) {
        throw badRequest('Le seuil « dernières unités » ne peut pas dépasser le seuil « stock faible ».', 'STOCK_THRESHOLDS');
      }
    }
    // Quantité initiale acceptée UNIQUEMENT à la création. Ensuite, toute variation passe par le
    // module de stock, qui écrit un mouvement traçable : sinon l'historique mentirait sur l'origine
    // du chiffre. Un appel qui tente de la modifier ici est ignoré, jamais appliqué en silence.
    if (input.stockQuantity !== undefined || input.stock_quantity !== undefined) {
      throw badRequest('La quantité se modifie depuis la rubrique Stocks (réapprovisionnement ou correction motivée).',
        'STOCK_VIA_STOCK_MODULE');
    }
    if (!sets.length) throw badRequest('Aucune modification fournie.');
    sets.push('updated_at = now()');
    try {
      const { rows } = await pool.query(
        `UPDATE products SET ${sets.join(', ')} WHERE venue_id = $1 AND id = $2 AND deleted_at IS NULL
         RETURNING *`, values);
      if (!rows.length) throw notFound('Produit introuvable dans cet établissement.');
      return rows[0];
    } catch (error) {
      if (error.code === '23505') throw conflict('Un produit portant ce nom existe déjà dans cet établissement.', 'DUPLICATE_PRODUCT');
      throw error;
    }
  }

  async function archiveProduct(venueId, productId) {
    const { rows } = await pool.query(
      `UPDATE products SET deleted_at = now(), is_available = false
        WHERE venue_id = $1 AND id = $2 AND deleted_at IS NULL RETURNING id`, [venueId, productId]);
    if (!rows.length) throw notFound('Produit introuvable dans cet établissement.');
    return rows[0];
  }

  return { listCategories, createCategory, updateCategory, listProducts, createProduct, updateProduct, archiveProduct };
}

module.exports = { createCatalogService, seuilValide, texteCourt, reglagesStock, seuilsStockParDefaut };
