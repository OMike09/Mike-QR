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
      `SELECT id, name, description, position, is_active FROM categories
        WHERE venue_id = $1 AND deleted_at IS NULL ORDER BY position, name`, [venueId]);
    return rows;
  }

  async function createCategory(venueId, input) {
    const name = normaliseName(input.name);
    if (name.length < 2) throw badRequest('Le nom de la catégorie est trop court.');
    try {
      const { rows } = await pool.query(
        `INSERT INTO categories (venue_id, name, position) VALUES ($1,$2,$3) RETURNING *`,
        [venueId, name, Number(input.position || 0)]);
      return rows[0];
    } catch (error) {
      if (error.code === '23505') throw conflict(`La catégorie « ${name} » existe déjà.`, 'DUPLICATE_CATEGORY');
      throw error;
    }
  }

  async function listProducts(venueId, { categoryId = null, availableOnly = false } = {}) {
    const { rows } = await pool.query(
      `SELECT p.id, p.category_id, p.name, p.description, p.price_xof, p.is_available,
              p.track_stock, p.stock_quantity, p.position, c.name AS category_name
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
        `INSERT INTO products (venue_id, category_id, name, description, price_xof, is_available, position)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [venueId, input.categoryId || null, name, String(input.description || '').slice(0, 1000), price,
          input.isAvailable !== false, Number(input.position || 0)]);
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

  return { listCategories, createCategory, listProducts, createProduct, updateProduct, archiveProduct };
}

module.exports = { createCatalogService };
