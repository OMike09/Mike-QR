'use strict';

// Hachage des mots de passe : bcrypt (coût 12).
// L'ancienne application utilisait un scrypt maison aux paramètres non documentés : aucun mot de
// passe n'est repris tel quel, chaque compte migré doit définir un nouveau mot de passe.

const bcrypt = require('bcryptjs');

const ROUNDS = 12;
const MIN_LENGTH = 6;
const MAX_LENGTH = 6;
function validatePassword(password) {
  return typeof password==='string' && /^[0-9]{6}$/.test(password)
    ? {ok:true} : {ok:false,message:'Le mot de passe doit contenir exactement 6 chiffres.'};
}

async function hashPassword(password) { return bcrypt.hash(String(password), ROUNDS); }

async function verifyPassword(password, hash) {
  if (!hash) return false;
  try { return await bcrypt.compare(String(password), hash); } catch (_) { return false; }
}

module.exports = { validatePassword, hashPassword, verifyPassword, MIN_LENGTH, MAX_LENGTH };
