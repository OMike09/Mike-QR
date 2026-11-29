'use strict';

// Configuration unique de la plateforme. Aucune valeur secrète n'est écrite ici : tout vient de
// l'environnement (ou du fichier `.env`, lu ci-dessous quand les variables ne sont pas déjà
// définies par le système). Une valeur manquante en production fait échouer le démarrage
// (principe : mieux vaut ne pas démarrer que démarrer avec un secret par défaut).

const fs = require('node:fs');
const path = require('node:path');

/** Lecture minimale d'un fichier `.env` (KEY=valeur), sans dépendance supplémentaire.
 *  Les variables déjà présentes dans l'environnement gardent la priorité : systemd, Docker ou
 *  un export manuel ne sont jamais écrasés par le fichier. */
function chargerFichierEnv() {
  const chemin = path.join(__dirname, '..', '.env');
  if (!fs.existsSync(chemin)) return;
  for (const ligne of fs.readFileSync(chemin, 'utf8').split(/\r?\n/)) {
    const texte = ligne.trim();
    if (!texte || texte.startsWith('#')) continue;
    const egal = texte.indexOf('=');
    if (egal < 1) continue;
    const cle = texte.slice(0, egal).trim();
    if (cle in process.env) continue;
    let valeur = texte.slice(egal + 1).trim();
    if ((valeur.startsWith('"') && valeur.endsWith('"')) || (valeur.startsWith("'") && valeur.endsWith("'"))) {
      valeur = valeur.slice(1, -1);
    }
    process.env[cle] = valeur;
  }
}

chargerFichierEnv();

const env = process.env;
const NODE_ENV = env.NODE_ENV || 'development';
const PRODUCTION = NODE_ENV === 'production';

function required(name, fallbackDev) {
  const value = env[name];
  if (value && String(value).trim()) return String(value).trim();
  if (PRODUCTION) throw new Error(`Variable d'environnement obligatoire manquante : ${name}`);
  return fallbackDev;
}

const config = {
  env: NODE_ENV,
  production: PRODUCTION,
  port: Number(env.PORT || 4000),
  databaseUrl: required('DATABASE_URL', 'postgres://postgres:postgres@127.0.0.1:5432/mikedigital'),
  // Deux secrets distincts : l'un signe les sessions, l'autre les jetons à usage unique.
  sessionSecret: required('SESSION_SECRET', 'dev-secret-session-32-caracteres-minimum-0000'),
  tokenSecret: required('TOKEN_SECRET', 'dev-secret-jeton-32-caracteres-minimum-000000'),
  publicBaseUrl: (env.PUBLIC_BASE_URL || 'http://127.0.0.1:4000').replace(/\/+$/, ''),
  // Cookies : en production, tout est en HTTPS et les cookies ne quittent jamais le domaine.
  cookieSecure: PRODUCTION || env.COOKIE_SECURE === 'true',
  cookieDomain: env.COOKIE_DOMAIN || '',
  sessionTtlMinutes: Number(env.SESSION_TTL_MINUTES || 720),        // 12 h
  sessionIdleMinutes: Number(env.SESSION_IDLE_MINUTES || 30),       // inactivité
  sessionMaxHours: Number(env.SESSION_MAX_HOURS || 12),             // durée absolue
  loginWindowMinutes: Number(env.LOGIN_WINDOW_MINUTES || 15),
  loginMaxAttempts: Number(env.LOGIN_MAX_ATTEMPTS || 8),
  accountLockMinutes: Number(env.ACCOUNT_LOCK_MINUTES || 15),
  trustProxy: env.TRUST_PROXY === 'true' || PRODUCTION,
  backupDir: env.BACKUP_DIR || 'backups',
  logLevel: env.LOG_LEVEL || (PRODUCTION ? 'info' : 'debug'),
};

// Contrôles de sécurité au démarrage : un secret court ou partagé annulerait la protection.
if (PRODUCTION) {
  for (const [nom, valeur] of [['SESSION_SECRET', config.sessionSecret], ['TOKEN_SECRET', config.tokenSecret]]) {
    if (String(valeur).length < 32) {
      throw new Error(`${nom} doit faire au moins 32 caractères (openssl rand -hex 32).`);
    }
  }
  // Deux secrets identiques annuleraient la séparation session / jeton.
  if (config.sessionSecret === config.tokenSecret) {
    throw new Error('SESSION_SECRET et TOKEN_SECRET doivent être différents.');
  }
}

module.exports = config;
