'use strict';

const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const DIGITS = '23456789';
const ALPHANUM = LETTERS + DIGITS;

const PEPPER = process.env.CONSIGNMENT_SECRET || process.env.SESSION_SECRET || 'mikedigital-consignment-pepper-v1';

/**
 * Génère un identifiant unique de commande de 8 caractères alphanumériques (ex. K8P4M2Q7).
 * Garantit systématiquement un mélange de lettres majuscules et de chiffres, sans ambiguïté visuelle.
 */
function generateOrderCode() {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const chars = [];
    for (let i = 0; i < 8; i += 1) {
      chars.push(ALPHANUM[crypto.randomInt(0, ALPHANUM.length)]);
    }
    const candidate = chars.join('');
    const letterCount = (candidate.match(/[A-Z]/g) || []).length;
    const digitCount = (candidate.match(/[0-9]/g) || []).length;
    if (letterCount >= 2 && digitCount >= 2 && candidate.length === 8) {
      return candidate;
    }
  }
  // Repli déterministe mélangeant exactement 4 lettres et 4 chiffres mélangés par Fisher-Yates
  const arr = [
    LETTERS[crypto.randomInt(0, LETTERS.length)],
    DIGITS[crypto.randomInt(0, DIGITS.length)],
    LETTERS[crypto.randomInt(0, LETTERS.length)],
    DIGITS[crypto.randomInt(0, DIGITS.length)],
    LETTERS[crypto.randomInt(0, LETTERS.length)],
    DIGITS[crypto.randomInt(0, DIGITS.length)],
    LETTERS[crypto.randomInt(0, LETTERS.length)],
    DIGITS[crypto.randomInt(0, DIGITS.length)],
  ];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr.join('');
}

/** Normalise un code de retrait de consignation avant hachage ou vérification. */
function normalizeConsignmentCode(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

/**
 * Génère un code de retrait aléatoire à forte entropie (ex. CSG-8K4P-9M2X).
 * Le code en clair n'est transmis qu'au moment de l'opération ; seule son empreinte est stockée.
 */
function generateConsignmentCode() {
  const part = (len) => {
    let out = '';
    for (let i = 0; i < len; i += 1) {
      out += ALPHANUM[crypto.randomInt(0, ALPHANUM.length)];
    }
    return out;
  };
  const formatted = `CSG-${part(4)}-${part(4)}`;
  const normalized = normalizeConsignmentCode(formatted);
  const hash = hashConsignmentCode(normalized);
  const hint = `CSG-••••-••${formatted.slice(-2)}`;
  return { code: formatted, normalized, hash, hint };
}

function hashConsignmentCode(rawCode) {
  const normalized = normalizeConsignmentCode(rawCode);
  if (!normalized) return '';
  return crypto.createHmac('sha256', PEPPER).update(`consignment:${normalized}`).digest('hex');
}

function generatePublicToken(bytes = 18) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function generateTemporaryPassword() {
  const upper = LETTERS[crypto.randomInt(0, LETTERS.length)] + LETTERS[crypto.randomInt(0, LETTERS.length)];
  const lower = 'abcdefghjkmnpqrstuvwxyz';
  const low = Array.from({ length: 5 }, () => lower[crypto.randomInt(0, lower.length)]).join('');
  const num = Array.from({ length: 3 }, () => DIGITS[crypto.randomInt(0, DIGITS.length)]).join('');
  const sym = ['!', '@', '#', '$', '%', '*'][crypto.randomInt(0, 6)];
  return `${upper}${low}-${num}${sym}`;
}

function validatePasswordStrength(password) {
  const val = String(password || '');
  if (val.length < 12) {
    return { ok: false, code: 'WEAK_PASSWORD', error: 'Le mot de passe doit contenir au moins 12 caractères.' };
  }
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) => re.test(val)).length;
  if (classes < 3) {
    return {
      ok: false,
      code: 'WEAK_PASSWORD',
      error: 'Ajoutez majuscules, minuscules, chiffres ou symboles : au moins 3 types de caractères sont requis.',
    };
  }
  return { ok: true };
}

async function hashPassword(plain) {
  return bcrypt.hash(String(plain), 10);
}

/**
 * Vérifie un mot de passe contre tous les formats possibles en production (bcrypt, scrypt, pbkdf2)
 * afin de préserver 100 % des comptes existants sans réinitialisation forcée.
 */
async function verifyPassword(plain, storedHash) {
  if (!plain || !storedHash || typeof storedHash !== 'string') return false;
  const input = String(plain);

  // 1. Format bcrypt ($2a$, $2b$, $2y$)
  if (/^\$2[aby]\$/.test(storedHash)) {
    return bcrypt.compare(input, storedHash);
  }

  // 2. Format scrypt (scrypt:salt:hash ou salt:hash hexadécimal)
  if (storedHash.startsWith('scrypt:')) {
    const parts = storedHash.split(':');
    if (parts.length >= 3) {
      const salt = parts[1];
      const expected = Buffer.from(parts[2], 'hex');
      const derived = crypto.scryptSync(input, salt, expected.length);
      return expected.length === derived.length && crypto.timingSafeEqual(expected, derived);
    }
  }

  if (/^[0-9a-f]{32}:[0-9a-f]{64,128}$/i.test(storedHash)) {
    const [saltHex, keyHex] = storedHash.split(':');
    const expected = Buffer.from(keyHex, 'hex');
    for (const salt of [saltHex, Buffer.from(saltHex, 'hex')]) {
      try {
        const derived = crypto.scryptSync(input, salt, expected.length);
        if (expected.length === derived.length && crypto.timingSafeEqual(expected, derived)) return true;
      } catch (_) { /* continuer */ }
    }
  }

  // 3. Format pbkdf2 (pbkdf2:iterations:salt:hash)
  if (storedHash.startsWith('pbkdf2:')) {
    const [, iterStr, salt, hex] = storedHash.split(':');
    const expected = Buffer.from(hex || '', 'hex');
    const derived = crypto.pbkdf2Sync(input, salt || '', Number(iterStr) || 100000, expected.length || 32, 'sha256');
    return expected.length === derived.length && crypto.timingSafeEqual(expected, derived);
  }

  return false;
}

function hashSessionToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const pair of String(cookieHeader).split(';')) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const k = pair.slice(0, idx).trim();
    const v = pair.slice(idx + 1).trim();
    if (k) {
      try { out[k] = decodeURIComponent(v); } catch (_) { out[k] = v; }
    }
  }
  return out;
}

module.exports = {
  generateOrderCode,
  generateConsignmentCode,
  normalizeConsignmentCode,
  hashConsignmentCode,
  generatePublicToken,
  generateTemporaryPassword,
  validatePasswordStrength,
  hashPassword,
  verifyPassword,
  hashSessionToken,
  parseCookies,
};
