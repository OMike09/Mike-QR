'use strict';

// Configuration unique de la plateforme. Aucune valeur secrète n'est écrite ici : tout vient de
// l'environnement. Une valeur manquante en production fait échouer le démarrage (principe :
// mieux vaut ne pas démarrer que démarrer avec un secret par défaut).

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

if (config.sessionSecret.length < 32 || config.tokenSecret.length < 32) {
  throw new Error('SESSION_SECRET et TOKEN_SECRET doivent faire au moins 32 caractères.');
}
if (config.sessionSecret === config.tokenSecret) {
  throw new Error('SESSION_SECRET et TOKEN_SECRET doivent être différents.');
}

module.exports = config;
