'use strict';
// Applique des ajouts ciblés au serveur réel, sans écraser des fichiers backend plus récents.
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');const root=path.resolve(process.argv[2]||'.'),mode=process.argv[3];if(mode!=='--appliquer'&&mode!=='--verifier')throw Error('Usage : node appliquer.cjs RACINE --verifier|--appliquer');
const patches={
 'src/routes/operations.routes.js':[
 ["const { libelleTable } = require('../modules/tables/libelle');","const { libelleTable } = require('../modules/tables/libelle');\nconst { auteurCommandePersonnel, registerReperes } = require('./reperes73');"],
 ["  const actor = (context) =>", "  registerReperes(app,venues);\n  const actor = (context) =>"],
 ["    const idempotencyKey = String(context.body?.idempotencyKey || '').trim();", "    const idempotencyKey = String(context.body?.idempotencyKey || '').trim();\n    const auteurPersonnel = await auteurCommandePersonnel(context,scan,venues);"],
 ["customerNote: context.body?.customerNote, createdBy: null, idempotencyKey", "customerNote: context.body?.customerNote, createdBy: auteurPersonnel, idempotencyKey"]],
 'src/modules/orders/circuit.js':[
 ['o.customer_name, o.customer_phone, o.customer_note, o.served_at, o.accepted_at,','o.customer_name, o.customer_phone, o.customer_note, o.served_at, o.accepted_at,\n              (SELECT display_name FROM users WHERE id=o.created_by) AS prise_par,'],
 ['r.received_at, o.customer_name, o.customer_phone, o.customer_note,','r.received_at, o.customer_name, o.customer_phone, o.customer_note,\n                (SELECT display_name FROM users WHERE id=o.created_by) AS prise_par,']],
 'src/modules/orders/service.js':[
 ['o.customer_name, o.customer_phone, o.customer_note, o.created_at, o.updated_at,','o.customer_name, o.customer_phone, o.customer_note, o.created_at, o.updated_at,\n    (SELECT display_name FROM users WHERE id=o.created_by) AS prise_par,'],
 ['servie_par: ligne.served_by ?','prise_par: ligne.prise_par || null,\n        servie_par: ligne.served_by ?']]
};
const pending=[];
for(const [file,pairs] of Object.entries(patches)){const target=path.join(root,file);let s=fs.readFileSync(target,'utf8');for(const [before,after] of pairs){if(s.includes(after))continue;if(s.split(before).length!==2)throw Error('Ancre incompatible : '+file+' : '+before);s=s.replace(before,after);} const check=cp.spawnSync(process.execPath,['--check'],{input:s,encoding:'utf8'});if(check.status!==0)throw Error(check.stderr);pending.push([target,s]);}
const versionDir=path.join(root,'src/db/migrations');if(fs.readdirSync(versionDir).some(n=>/^122_/.test(n)&&n!=='122_reperes_marchands_personnel.sql'))throw Error('Migration 122 déjà utilisée.');
if(mode==='--appliquer'){for(const [target,s] of pending)fs.writeFileSync(target,s);fs.cpSync(path.join(__dirname,'src'),path.join(root,'src'),{recursive:true});fs.cpSync(path.join(__dirname,'public'),path.join(root,'public'),{recursive:true});}
console.log(mode==='--appliquer'?'Colis 73 appliqué aux fichiers ; migration au démarrage contrôlé.':'Ancres et syntaxe backend vérifiées ; aucun fichier modifié.');
