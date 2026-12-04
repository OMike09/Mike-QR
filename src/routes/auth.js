'use strict';

const express = require('express');
const crypto = require('crypto');
const { query, withTransaction } = require('../db/pool');
const { EXPECTED_MIGRATION_VERSION } = require('../db/migrator');
const {
  hashPassword,
  verifyPassword,
  validatePasswordStrength,
  hashSessionToken,
} = require('../lib/crypto-auth');
const { buildPublicSettings, getAllSettingsMap } = require('../lib/settings');
const { requireAuth } = require('../lib/permissions');
const { logAudit } = require('../lib/audit');
const { broadcastAdminInscriptions } = require('../lib/realtime');

const router = express.Router();
const STARTED_AT = new Date().toISOString();

function redirectForRole(user) {
  if (user.is_platform_admin || user.role === 'admin' || user.role === 'manager') return '/admin/';
  if (user.role === 'supplier') return '/fournisseur/';
  if (user.role === 'merchant') return '/espace/';
  return '/equipe/';
}

router.get('/api/health', async (_req, res) => {
  try {
    const migRes = await query(`SELECT COALESCE(MAX(version), 36)::int AS dernier FROM schema_migrations`);
    const dernier = migRes.rows[0]?.dernier || EXPECTED_MIGRATION_VERSION;
    res.json({
      data: {
        ok: true,
        service: 'mikedigital-qr',
        version: '0.8.0',
        env: process.env.NODE_ENV || 'PRODUCTION',
        schema: {
          ok: dernier >= EXPECTED_MIGRATION_VERSION,
          migration: dernier >= EXPECTED_MIGRATION_VERSION ? 'à jour' : 'en retard',
          dernier,
          versionAttendue: EXPECTED_MIGRATION_VERSION,
        },
        phase: '8.0',
        correction: '2026-12-03-refonte-fullstack-complete',
        cacheStatique: 'md-v21',
        versionAttendue: EXPECTED_MIGRATION_VERSION,
        derniereMigration: dernier,
        migrationEnRetard: dernier < EXPECTED_MIGRATION_VERSION,
        demarreLe: STARTED_AT,
      },
      version: '0.8.0',
    });
  } catch (err) {
    res.status(500).json({ error: err.message, code: 'DB_ERROR' });
  }
});

router.get('/api/public/settings', async (_req, res) => {
  try {
    const data = await buildPublicSettings();
    res.json({ data });
  } catch (err) {
    res.status(500).json({ error: err.message, code: 'SETTINGS_ERROR' });
  }
});

router.get('/api/public/ticker', async (_req, res) => {
  try {
    const row = await query(`SELECT value FROM settings WHERE key = 'public.ticker' LIMIT 1`);
    res.json({ data: row.rows[0]?.value || null });
  } catch (_) {
    res.json({ data: null });
  }
});

router.get('/api/maintenance/current', async (req, res) => {
  try {
    const fn = String(req.query.function || 'all');
    const winRes = await query(
      `SELECT * FROM maintenance_windows
       WHERE status = 'active'
         AND starts_at <= NOW()
         AND (ends_at IS NULL OR ends_at > NOW())
       ORDER BY blocking DESC, starts_at DESC
       LIMIT 5`
    );
    for (const w of winRes.rows) {
      const funcs = Array.isArray(w.target_functions) ? w.target_functions : ['all'];
      if (!funcs.includes('all') && !funcs.includes(fn)) continue;
      if (req.user) {
        const ex = await query(
          `SELECT 1 FROM maintenance_exemptions WHERE maintenance_id = $1 AND user_id = $2 LIMIT 1`,
          [w.id, String(req.user.id)]
        );
        if (ex.rows.length) continue;
      }
      return res.json({ data: w });
    }
    return res.json({ data: null });
  } catch (_) {
    return res.json({ data: null });
  }
});

router.post('/api/auth/login', async (req, res) => {
  try {
    const identifier = String(req.body?.identifier || '').trim();
    const password = String(req.body?.password || '');
    if (!identifier || !password) {
      return res.status(400).json({ error: 'Renseignez votre identifiant et votre mot de passe.', code: 'CREDENTIALS_REQUIRED' });
    }

    const settings = await getAllSettingsMap();
    const maxAttempts = Math.max(3, Number(settings['security.max_login_attempts']) || 5);
    const lockMinutes = Math.max(1, Number(settings['security.lock_minutes']) || 15);
    const maxHours = Math.max(1, Number(settings['security.session_max_hours']) || 72);

    const userRes = await query(
      `SELECT * FROM users
       WHERE LOWER(COALESCE(username, '')) = LOWER($1)
          OR LOWER(COALESCE(email, '')) = LOWER($1)
       LIMIT 1`,
      [identifier]
    );
    const user = userRes.rows[0];
    if (!user) {
      return res.status(401).json({ error: 'Identifiant ou mot de passe incorrect.', code: 'INVALID_CREDENTIALS' });
    }

    if (user.locked_until && new Date(user.locked_until) > new Date()) {
      return res.status(423).json({
        error: 'Compte temporairement verrouillé après plusieurs tentatives infructueuses. Réessayez dans quelques minutes.',
        code: 'ACCOUNT_LOCKED',
      });
    }

    const ok = await verifyPassword(password, user.password_hash);
    if (!ok) {
      const nextFails = Number(user.failed_login_attempts || 0) + 1;
      const shouldLock = nextFails >= maxAttempts;
      await query(
        `UPDATE users
         SET failed_login_attempts = $1,
             locked_until = CASE WHEN $2 THEN NOW() + ($3 || ' minutes')::interval ELSE NULL END,
             updated_at = NOW()
         WHERE id = $4`,
        [shouldLock ? 0 : nextFails, shouldLock, String(lockMinutes), user.id]
      );
      return res.status(401).json({
        error: 'Identifiant ou mot de passe incorrect.',
        code: 'INVALID_CREDENTIALS',
        details: { essais_restants: Math.max(0, maxAttempts - nextFails) },
      });
    }

    if (user.status === 'suspended' || user.status === 'disabled') {
      return res.status(403).json({
        error: 'Ce compte est actuellement suspendu.',
        code: 'ACCOUNT_SUSPENDED',
        details: { motif: user.status_reason || 'Contactez l’administration.' },
      });
    }

    if (user.role === 'supplier' && user.status === 'pending') {
      return res.status(403).json({
        error: 'Votre demande de compte Fournisseur est en attente de validation par le PDG.',
        code: 'SUPPLIER_PENDING',
      });
    }

    const rawToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = hashSessionToken(rawToken);
    const sessionId = `ses-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;

    await query(
      `INSERT INTO sessions (id, user_id, token_hash, ip_address, user_agent, expires_at)
       VALUES ($1, $2, $3, $4, $5, NOW() + ($6 || ' hours')::interval)`,
      [
        sessionId,
        String(user.id),
        tokenHash,
        req.ip || null,
        String(req.headers['user-agent'] || '').slice(0, 300),
        String(maxHours),
      ]
    );

    await query(
      `UPDATE users SET failed_login_attempts = 0, locked_until = NULL, last_login_at = NOW(), updated_at = NOW() WHERE id = $1`,
      [user.id]
    );

    const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.cookie('md_session', rawToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: Boolean(isSecure),
      path: '/',
      maxAge: maxHours * 3600 * 1000,
    });

    await logAudit({
      venueId: user.venue_id || null,
      actor: user,
      action: 'auth.login',
      entityType: 'user',
      entityId: user.id,
      summary: `Connexion réussie de ${user.display_name}`,
    });

    return res.json({
      data: {
        user: {
          id: user.id,
          username: user.username,
          email: user.email,
          displayName: user.display_name,
          role: user.role,
          isPlatformAdmin: Boolean(user.is_platform_admin),
          mustChangePassword: Boolean(user.must_change_password),
        },
        redirectTo: redirectForRole(user),
      },
    });
  } catch (err) {
    return res.status(500).json({ error: err.message, code: 'LOGIN_ERROR' });
  }
});

router.post('/api/auth/logout', async (req, res) => {
  try {
    if (req.session?.id) {
      await query(`UPDATE sessions SET revoked_at = NOW() WHERE id = $1`, [req.session.id]);
      // Point 7 : révoquer immédiatement les abonnements Web Push rattachés à la session fermée
      await query(
        `UPDATE push_subscriptions SET is_active = FALSE, revoked_at = NOW() WHERE session_id = $1`,
        [req.session.id]
      );
    }
    res.clearCookie('md_session', { path: '/' });
    res.json({ data: { ok: true } });
  } catch (err) {
    res.clearCookie('md_session', { path: '/' });
    res.json({ data: { ok: true } });
  }
});

router.get('/api/auth/me', requireAuth, async (req, res) => {
  res.json({
    data: {
      user: {
        id: req.user.id,
        username: req.user.username,
        email: req.user.email,
        phone: req.user.phone,
        displayName: req.user.display_name,
        display_name: req.user.display_name,
        role: req.user.role,
        isPlatformAdmin: req.user.is_platform_admin,
        mustChangePassword: req.user.must_change_password,
        venueId: req.user.venue_id,
      },
      permissions: [...req.permissions],
      peut: req.peut,
    },
  });
});

router.post('/api/auth/change-password', requireAuth, async (req, res) => {
  try {
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');
    const uRes = await query(`SELECT * FROM users WHERE id = $1 LIMIT 1`, [req.user.id]);
    const user = uRes.rows[0];
    if (!user) return res.status(404).json({ error: 'Compte introuvable.', code: 'NOT_FOUND' });

    if (!user.must_change_password) {
      const validCurrent = await verifyPassword(currentPassword, user.password_hash);
      if (!validCurrent) {
        return res.status(400).json({ error: 'Le mot de passe actuel est incorrect.', code: 'INVALID_CURRENT_PASSWORD' });
      }
    }

    const check = validatePasswordStrength(newPassword);
    if (!check.ok) {
      return res.status(400).json({ error: check.error, code: check.code });
    }

    const newHash = await hashPassword(newPassword);
    await query(
      `UPDATE users SET password_hash = $1, must_change_password = FALSE, updated_at = NOW() WHERE id = $2`,
      [newHash, user.id]
    );
    // Fermer les autres sessions de cet utilisateur
    if (req.session?.id) {
      await query(
        `UPDATE sessions SET revoked_at = NOW() WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL`,
        [user.id, req.session.id]
      );
    }

    await logAudit({
      venueId: user.venue_id || null,
      actor: user,
      action: 'auth.change_password',
      entityType: 'user',
      entityId: user.id,
      summary: `Changement de mot de passe par ${user.display_name}`,
    });

    return res.json({ data: { ok: true } });
  } catch (err) {
    return res.status(500).json({ error: err.message, code: 'PASSWORD_CHANGE_ERROR' });
  }
});

// Inscription publique d'un établissement (ou d'un fournisseur) + consultation de statut
router.post('/api/public/registration', async (req, res) => {
  try {
    const accountType = req.body?.accountType === 'supplier' ? 'supplier' : 'merchant';
    const venueName = String(req.body?.venueName || req.body?.companyName || '').trim();
    const venueType = String(req.body?.venueType || 'restaurant').trim();
    const city = String(req.body?.city || '').trim();
    const address = String(req.body?.address || '').trim();
    const ownerName = String(req.body?.ownerName || req.body?.contactName || '').trim();
    const phone = String(req.body?.phone || '').trim();
    const whatsapp = String(req.body?.whatsapp || phone).trim();
    const email = String(req.body?.email || '').trim() || null;
    const password = String(req.body?.password || '');
    const logo = req.body?.logo ? String(req.body.logo) : null;

    if (venueName.length < 2) return res.status(400).json({ error: 'Indiquez le nom de l’établissement ou de l’entreprise.', code: 'VENUE_NAME_REQUIRED' });
    if (!city) return res.status(400).json({ error: 'Indiquez votre ville.', code: 'CITY_REQUIRED' });
    if (ownerName.length < 3) return res.status(400).json({ error: 'Indiquez le nom du responsable.', code: 'OWNER_NAME_REQUIRED' });
    if (phone.replace(/[^0-9]/g, '').length < 8) return res.status(400).json({ error: 'Numéro de téléphone invalide.', code: 'PHONE_INVALID' });

    const strength = validatePasswordStrength(password);
    if (!strength.ok) return res.status(400).json({ error: strength.error, code: strength.code });

    if (email) {
      const taken = await query(`SELECT 1 FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1`, [email]);
      if (taken.rows.length) {
        return res.status(409).json({ error: 'Cette adresse e-mail est déjà utilisée.', code: 'EMAIL_TAKEN' });
      }
    }

    const baseSlug = venueName.toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '').slice(0, 18) || 'compte';
    const username = `${baseSlug}.${crypto.randomInt(100, 999)}`;
    const passHash = await hashPassword(password);

    const created = await withTransaction(async (client) => {
      const userId = `usr-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
      if (accountType === 'supplier') {
        const supId = `sup-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
        await client.query(
          `INSERT INTO users (id, username, email, phone, whatsapp, display_name, password_hash, role, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'supplier', 'pending')`,
          [userId, username, email, phone, whatsapp, ownerName, passHash]
        );
        await client.query(
          `INSERT INTO supplier_profiles (id, user_id, company_name, contact_name, phone, whatsapp, email, address, city, product_categories, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, 'pending')`,
          [supId, userId, venueName, ownerName, phone, whatsapp, email, address, city, JSON.stringify(req.body?.categories || ['Boissons'])]
        );
        return { username, venueName, status: 'pending', accountType: 'supplier' };
      }

      const venueId = `ven-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
      const regId = `reg-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
      await client.query(
        `INSERT INTO users (id, username, email, phone, whatsapp, display_name, password_hash, role, status, venue_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'merchant', 'pending', $8)`,
        [userId, username, email, phone, whatsapp, ownerName, passHash, venueId]
      );
      await client.query(
        `INSERT INTO venues (id, slug, name, venue_type, city, address, phone, email, logo_url, owner_user_id, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'pending')`,
        [venueId, `${baseSlug}-${crypto.randomInt(1000, 9999)}`, venueName, venueType, city, address, phone, email, logo, userId]
      );
      await client.query(
        `INSERT INTO registration_requests (id, venue_id, user_id, username, venue_name, venue_type, city, address, owner_name, phone, email, logo_url, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'pending')`,
        [regId, venueId, userId, username, venueName, venueType, city, address, ownerName, phone, email, logo]
      );
      return { username, venueName, status: 'pending', accountType: 'merchant' };
    });

    const pendingCountRes = await query(`SELECT COUNT(*)::int AS cnt FROM registration_requests WHERE status = 'pending'`);
    broadcastAdminInscriptions({ pending: pendingCountRes.rows[0]?.cnt || 0 });

    return res.status(201).json({ data: created });
  } catch (err) {
    return res.status(500).json({ error: err.message, code: 'REGISTRATION_ERROR' });
  }
});

router.post('/api/public/registration/status', async (req, res) => {
  const identifier = String(req.body?.identifier || req.query?.identifier || '').trim();
  if (!identifier) return res.json({ data: { known: false } });
  const r = await query(
    `SELECT username, venue_name, status, status_reason, created_at
     FROM registration_requests
     WHERE LOWER(username) = LOWER($1) OR LOWER(COALESCE(email, '')) = LOWER($1)
     ORDER BY created_at DESC LIMIT 1`,
    [identifier]
  );
  if (!r.rows.length) return res.json({ data: { known: false } });
  const row = r.rows[0];
  return res.json({
    data: {
      known: true,
      username: row.username,
      venueName: row.venue_name,
      status: row.status,
      reason: row.status_reason,
      createdAt: row.created_at,
    },
  });
});

module.exports = router;
