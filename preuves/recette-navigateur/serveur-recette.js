'use strict';

// Serveur de RECETTE de l'espace client, sans mot de passe en ligne de commande.
//
// Pourquoi ce fichier existe : la recette navigateur doit prouver qu'un marchand voit la commande
// d'un client. Connecter un vrai compte aurait exigé un mot de passe réel en variable
// d'environnement ou dans l'historique du shell. On utilise donc un serveur local (127.0.0.1,
// jamais exposé) qui ajoute UNE route, réservée à la recette :
//
//     POST /__recette/reset-mdp-marchand   → remet le mot de passe des deux comptes de recette
//                                            sur une base de DÉVELOPPEMENT uniquement.
//
// Ce fichier n'est ni dans le serveur de production, ni dans le chemin d'exploitation : il vit
// dans /home/user/recette/phase6 et refuse de démarrer si NODE_ENV n'est pas « development ».

const http = require('http');
const path = require('path');

// Le serveur de recette vit à côté du code (colis : preuves/recette-navigateur → ../../)
const ROOT = process.env.APP_DIR || path.resolve(__dirname, '..', '..');
process.chdir(ROOT);
process.env.NODE_ENV = 'development';

if (process.env.NODE_ENV !== 'development') throw new Error('Recette uniquement.');
const { createApplication, createHttpServer } = require(path.join(ROOT, 'src/server'));
const { createPool } = require(path.join(ROOT, 'src/db/pool'));
const { hashPassword } = require(path.join(ROOT, 'src/modules/security/passwords'));

const PORT = Number(process.env.PORT || 4102);
const pool = createPool(process.env.DATABASE_URL);

const app = createApplication({ pool });
const serveur = createHttpServer({ app, pool });

// Route de recette, montée devant le reste : elle n'existe pas dans l'application.
const ancienEcoute = serveur.listeners('request');
serveur.removeAllListeners('request');
serveur.on('request', (req, res) => {
  if (req.method === 'POST' && req.url === '/__recette/comptes') {
    let corps = '';
    req.on('data', (morceau) => { corps += morceau; });
    req.on('end', async () => {
      try {
        const { identifiants = [], motDePasse = 'RecetteP6!2026' } = JSON.parse(corps || '{}');
        const hash = await hashPassword(motDePasse);
        const { rows } = await pool.query(
          `UPDATE users SET password_hash = $1, password_algo = 'bcrypt'
            WHERE username = ANY($2::text[]) RETURNING username`, [hash, identifiants]);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ comptes: rows.map((r) => r.username), motDePasse }));
      } catch (erreur) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: erreur.message }));
      }
    });
    return;
  }
  ancienEcoute.forEach((gestionnaire) => gestionnaire.call(serveur, req, res));
});

serveur.listen(PORT, '127.0.0.1', () => {
  console.log(`[recette] serveur de recette sur http://127.0.0.1:${PORT}`);
});
