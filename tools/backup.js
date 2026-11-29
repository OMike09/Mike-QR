'use strict';

// Sauvegarde de la base applicative (et non de l'ancienne) :
//   node tools/backup.js            → dump custom + empreinte SHA-256 + manifeste
// Le dump est produit par pg_dump en flux vers un fichier temporaire puis renommé :
// un fichier partiel ne peut jamais être pris pour une sauvegarde valide.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const config = require('../src/config');

const sha256 = (file) => new Promise((resolve, reject) => {
  const hash = crypto.createHash('sha256');
  fs.createReadStream(file).on('data', (chunk) => hash.update(chunk)).on('end', () => resolve(hash.digest('hex'))).on('error', reject);
});

function run(command, args, { stdout }) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', stdout, 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${command} a échoué (${code}) : ${stderr.trim()}`))));
  });
}

async function backup({ directory = path.join(__dirname, '..', 'backups'), label = 'mikedigital', retention = 14 } = {}) {
  fs.mkdirSync(directory, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const target = path.join(directory, `${label}-${stamp}.dump`);
  const partial = `${target}.partiel`;
  await run('pg_dump', ['--format=custom', '--no-owner', '--no-privileges', '--file', partial, config.databaseUrl], { stdout: 'ignore' });
  fs.renameSync(partial, target);
  const size = fs.statSync(target).size;
  if (size < 1024) throw new Error('Sauvegarde suspicieusement petite : vérifiez DATABASE_URL.');
  const digest = await sha256(target);
  // Manifeste : ce qui a été sauvegardé, quand, et avec quelle empreinte.
  const manifest = { file: path.basename(target), bytes: size, sha256: digest, database: config.databaseUrl.replace(/:[^:@]+@/, ':***@'), createdAt: new Date().toISOString(), node: process.version };
  fs.appendFileSync(path.join(directory, 'MANIFESTE.jsonl'), `${JSON.stringify(manifest)}\n`);

  // Rétention : on ne supprime que les dumps portant le même préfixe, et jamais le dernier.
  const dumps = fs.readdirSync(directory).filter((name) => name.startsWith(`${label}-`) && name.endsWith('.dump')).sort();
  const excess = dumps.slice(0, Math.max(0, dumps.length - retention));
  for (const name of excess) { fs.unlinkSync(path.join(directory, name)); fs.appendFileSync(path.join(directory, 'MANIFESTE.jsonl'), `${JSON.stringify({ purged: name, at: new Date().toISOString() })}\n`); }

  return { ...manifest, purged: excess };
}

if (require.main === module) {
  backup().then((result) => console.log(`Sauvegarde : ${result.file} (${result.bytes} octets)\nSHA-256 : ${result.sha256}`))
    .catch((error) => { console.error('Sauvegarde échouée :', error.message); process.exitCode = 1; });
}

module.exports = { backup };
