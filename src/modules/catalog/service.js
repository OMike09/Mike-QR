'use strict';

// Catalogue (catégories + produits). Chaque fonction reçoit l'identifiant d'établissement DÉJÀ
// validé par venueAccess() : aucun SQL de ce module ne s'écrit sans `venue_id = $`.
// Les doublons sont refusés par la base (index unique partiel sur lower(name)), pas par le code :
// deux requêtes simultanées ne peuvent pas créer deux fois le même produit.

const { badRequest, conflict, notFound } = require('../../http/http');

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

  async function listProducts(venueId, { categoryId = null, availableOnly = false } = {}) {
    const { rows } = await pool.query(
      `SELECT p.id, p.category_id, p.name, p.description, p.price_xof, p.is_available,
              p.track_stock, p.stock_quantity, p.position, c.name AS category_name,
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
      const { rows } = await pool.query(
        `INSERT INTO products (venue_id, category_id, name, description, price_xof, is_available, position,
                               service_mode, track_stock, stock_quantity)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [venueId, input.categoryId || null, name, String(input.description || '').slice(0, 1000), price,
          input.isAvailable !== false, Number(input.position || 0),
          modeService(input.serviceMode, ''),
          Boolean(input.trackStock ?? input.track_stock),
          Math.max(0, Number(input.stockQuantity ?? input.stock_quantity ?? 0) || 0)]);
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

module.exports = { createCatalogService };
