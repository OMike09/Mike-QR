'use strict';

const { query } = require('../db/pool');

async function getAllSettingsMap() {
  const res = await query(`SELECT key, value FROM settings`);
  const map = {};
  for (const row of res.rows) {
    map[row.key] = row.value;
  }
  return map;
}

async function getSetting(key, fallback = null) {
  const res = await query(`SELECT value FROM settings WHERE key = $1 LIMIT 1`, [key]);
  return res.rows.length ? res.rows[0].value : fallback;
}

async function setSetting(key, value, updatedBy = null) {
  await query(
    `INSERT INTO settings (key, value, updated_by, updated_at)
     VALUES ($1, $2::jsonb, $3, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
    [key, JSON.stringify(value), updatedBy]
  );
}

function buildDefaultInterfaceConfig(map) {
  const baseCouleurs = {
    accent_color: map['brand.accent_color'] || '#0F766E',
    background_color: map['brand.background_color'] || '#F5F7F4',
    surface_color: map['brand.surface_color'] || '#FFFFFF',
    text_color: map['brand.text_color'] || '#1F2937',
    heading_color: map['brand.heading_color'] || '#123C32',
    notification_color: map['brand.notification_color'] || '#D6A84F',
    price_color: map['brand.price_color'] || '#eb0f0f',
  };
  const clientFontPx = Number(map['client.font_size_px']) || 20;
  const baseFormes = {
    police: 'sans',
    taille_texte: clientFontPx >= 22 ? 'tres_grande' : (clientFontPx >= 19 ? 'grande' : 'normale'),
    font_size_px: clientFontPx,
    boutons: 'arrondis',
    cartes: 'ombrées',
    bordures: 'fine',
    menu: 'sombre',
    notifications: 'pastille',
    statuts: 'pastilles',
  };
  const stored = map['interfaces.apparence'] || {};
  const keys = ['global', 'connexion', 'client', 'inscription', 'administration', 'marchand', 'equipe', 'fournisseur'];
  const out = {};
  for (const k of keys) {
    const item = stored[k] || {};
    out[k] = {
      couleurs: { ...baseCouleurs, ...(item.couleurs || {}) },
      formes: {
        ...baseFormes,
        ...(item.formes || {}),
        ...(k === 'client' ? { font_size_px: Number(item.formes?.font_size_px || clientFontPx) } : {}),
      },
      forcees: Array.isArray(item.forcees) ? item.forcees : [],
    };
  }
  return out;
}

async function buildPublicSettings() {
  const map = await getAllSettingsMap();
  const interfaces = buildDefaultInterfaceConfig(map);
  const clientFontSizePx = Math.max(16, Math.min(28, Number(map['client.font_size_px']) || 20));
  return {
    name: map['brand.name'] || 'MikeDigital',
    logoUrl: map['brand.logo_url'] || '/icons/icone.svg',
    accentColor: map['brand.accent_color'] || '#0F766E',
    backgroundColor: map['brand.background_color'] || '#F5F7F4',
    priceColor: map['brand.price_color'] || '#eb0f0f',
    surfaceColor: map['brand.surface_color'] || '#FFFFFF',
    textColor: map['brand.text_color'] || '#1F2937',
    headingColor: map['brand.heading_color'] || '#123C32',
    notificationColor: map['brand.notification_color'] || '#D6A84F',
    charteVersion: Number(map['brand.charte_version']) || 9,
    clientFontSizePx,
    defaultClientFontSizePx: 20,
    stockQuantityColor: map['stock.quantity_color'] || '#dc2626',
    stockQuantitySize: map['stock.quantity_size'] || 'large',
    stockQuantityStyle: map['stock.quantity_style'] || 'bold',
    priceStyle: map['commerce.price_style'] || 'rouge_italique',
    currency: map['commerce.currency'] || 'XOF',
    allowPartialConsignment: map['consignments.allow_partial_withdrawal'] !== false,
    contact: {
      email: map['contact.email'] || 'contact@mikedigital.com',
      phone: map['contact.phone'] || '',
      address: map['contact.address'] || '',
    },
    interfaces,
  };
}

module.exports = {
  getAllSettingsMap,
  getSetting,
  setSetting,
  buildPublicSettings,
};
