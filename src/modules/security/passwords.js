'use strict';

// Hachage des mots de passe : bcrypt (coût 12).
// L'ancienne application utilisait un scrypt maison aux paramètres non documentés : aucun mot de
// passe n'est repris tel quel, chaque compte migré doit définir un nouveau mot de passe.

const bcrypt = require('bcryptjs');

const ROUNDS = 12;
const MIN_LENGTH = 12;
const MAX_LENGTH = 128;
const FAIBLES = new Set(['123456789012', 'password0000', 'motdepasse12', 'azertyuiop12', '012345678912', '111111111111']);

function validatePassword(password, options = {}) {
  const value = String(password ?? '');
  const min = options.minLength || MIN_LENGTH;
  if (value.length < min) return { ok: false, message: `Le mot de passe doit contenir au moins ${min} caractères.` };
  if (value.length > MAX_LENGTH) return { ok: false, message: `Le mot de passe ne doit pas dépasser ${MAX_LENGTH} caractères.` };
  if (options.pin && !/^\d{6}$/.test(value)) return { ok: false, message: 'Le code doit comporter exactement 6 chiffres.' };
  if (FAIBLES.has(value.toLowerCase())) return { ok: false, message: 'Ce mot de passe est trop courant.' };
  if (!options.pin) {
    const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) => re.test(value)).length;
    if (value.length < 16 && classes < 3) {
      return { ok: false, message: 'Mélangez au moins trois types de caractères (minuscules, majuscules, chiffres, symboles).' };
    }
  }
  return { ok: true };
}

async function hashPassword(password) { return bcrypt.hash(String(password), ROUNDS); }

async function verifyPassword(password, hash) {
  if (!hash) return false;
  try { return await bcrypt.compare(String(password), hash); } catch (_) { return false; }
}

module.exports = { validatePassword, hashPassword, verifyPassword, MIN_LENGTH, MAX_LENGTH };
