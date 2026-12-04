'use strict';

const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { runMigrations } = require('./db/migrator');
const { attachAuth } = require('./lib/permissions');

const authRoutes = require('./routes/auth');
const pushRoutes = require('./routes/push');
const publicQrRoutes = require('./routes/public-qr');
const ordersCircuitRoutes = require('./routes/orders-circuit');
const messagesRoutes = require('./routes/messages');
const consignmentsRoutes = require('./routes/consignments');
const { router: stocksExpensesRoutes } = require('./routes/stocks-expenses');
const suppliersRoutes = require('./routes/suppliers');
const merchantRoutes = require('./routes/merchant');
const adminRoutes = require('./routes/admin');

function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  // En-têtes de sécurité (compatibles à la fois avec Render/Cloudflare et l'aperçu Arena)
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    const isRenderProd = Boolean(process.env.RENDER);
    const frameAncestors = isRenderProd ? "frame-ancestors 'none';" : '';
    if (isRenderProd) {
      res.setHeader('X-Frame-Options', 'DENY');
    }
    res.setHeader(
      'Content-Security-Policy',
      `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self'; font-src 'self' data:; ${frameAncestors} base-uri 'self'; form-action 'self'`
    );
    next();
  });

  app.use(express.json({ limit: '12mb' }));
  app.use(express.urlencoded({ extended: false, limit: '12mb' }));
  app.use(attachAuth);

  // Montage de tous les routeurs API
  app.use(authRoutes);
  app.use(pushRoutes);
  app.use(publicQrRoutes);
  app.use(ordersCircuitRoutes);
  app.use(messagesRoutes);
  app.use(consignmentsRoutes);
  app.use(stocksExpensesRoutes);
  app.use(suppliersRoutes);
  app.use(merchantRoutes);
  app.use(adminRoutes);

  // Route API inconnue → réponse JSON structurée
  app.use('/api', (req, res) => {
    res.status(404).json({
      error: `Route inconnue : ${req.method} ${req.originalUrl}`,
      code: 'ROUTE_NOT_FOUND',
      requestId: crypto.randomBytes(8).toString('hex'),
    });
  });

  const publicDir = path.join(__dirname, '..', 'public');

  // Pages dynamiques publiques Client (Menu QR & Suivi de Commande)
  app.get('/q/:code', (_req, res) => {
    res.sendFile(path.join(publicDir, 'q.html'));
  });
  app.get('/suivi/:token', (_req, res) => {
    res.sendFile(path.join(publicDir, 'suivi.html'));
  });

  // Fichiers statiques PWA et interfaces (/espace/, /equipe/, /fournisseur/, /admin/, /inscription/)
  app.use(express.static(publicDir, {
    etag: true,
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.html') || filePath.endsWith('sw.js')) {
        res.setHeader('Cache-Control', 'no-cache');
      }
    },
  }));

  app.use((_req, res) => {
    res.status(404).send('Page introuvable');
  });

  return app;
}

async function startServer(port = Number(process.env.PORT || 3000)) {
  const mig = await runMigrations();
  const app = createApp();
  return new Promise((resolve, reject) => {
    const server = app.listen(port, '0.0.0.0', () => {
      console.log(`[mikedigital] Serveur démarré sur http://0.0.0.0:${port} (migration ${mig.dernier})`);
      resolve({ app, server, migration: mig });
    });
    server.on('error', reject);
  });
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error('[mikedigital] Erreur fatale au démarrage :', err);
    process.exit(1);
  });
}

module.exports = { createApp, startServer };
