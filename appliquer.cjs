'use strict';
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const [dossier,mode]=process.argv.slice(2);if(!dossier||!['--verifier','--appliquer-preprod'].includes(mode))throw Error('Usage : node appliquer.cjs DOSSIER --verifier|--appliquer-preprod');
const root=path.resolve(dossier),src=__dirname;
const migrations=path.join(root,'src/db/migrations');const migration='123_stock_partage_kits.sql',sql=fs.readFileSync(path.join(src,'integration/stock-kits.sql'),'utf8');const fichiers=fs.readdirSync(migrations);const maj=fichiers.includes(migration);if(!fs.existsSync(path.join(migrations,'122_reperes_marchands_personnel.sql'))||fichiers.some(x=>/^123_/.test(x)&&x!==migration)||(maj&&fs.readFileSync(path.join(migrations,migration),'utf8')!==sql))throw Error('Migration 122 requise ; version 123 libre ou identique au colis 76.');
const sources=['public/client.js','public/espace/vues.js'];const marques={ 'public/q.html':[/\/client\.js\?v=(?:75-4|76-1)(?![0-9])/g,'/client.js?v=76-2'], 'public/espace/index.html':[/\/espace\/vues\.js\?v=(?:75-4|76-1)(?![0-9])/g,'/espace/vues.js?v=76-2'], 'public/sw.js':[/md-v105\.(?:55|56)(?![0-9])/g,'md-v105.57']};
const edits={};for(const [p,[rg,r]] of Object.entries(marques)){const s=fs.readFileSync(path.join(root,p),'utf8');if((s.match(rg)||[]).length!==1)throw Error('Version 75 v4 ou 76 attendue dans '+p);edits[p]=s.replace(rg,r);}
edits['public/sw.js']=edits['public/sw.js'].replace(/\/espace\/vues\.js\?v=(?:75-4|76-1)(?![0-9])/g,'/espace/vues.js?v=76-2');
for(const p of sources){const s=fs.readFileSync(path.join(root,p),'utf8');const attendu=p.includes('espace')?/function (tarifUniforme|stockKits76)\(/:/const variante=p=>/;if(!attendu.test(s))throw Error('Version 75 v4 ou 76 attendue dans '+p);edits[p]=fs.readFileSync(path.join(src,'interface',p),'utf8');}
edits['src/modules/orders/composition-kits76.cjs']=fs.readFileSync(path.join(src,'integration/composition.cjs'),'utf8');if(!maj)edits['src/db/migrations/'+migration]=sql;
const patches=['test-049.patch','stock-marchand.patch','menu-qr.patch'].map(p=>path.join(src,'integration/serveur',p));const git=(args)=>execFileSync('git',['apply',...args,...patches],{cwd:root,stdio:'inherit'});
git(maj?['--reverse','--check']:['--check']);if(mode==='--verifier'){console.log('Vérification réussie ; aucune écriture.');process.exit(0);}
if(!maj)git([]);for(const [p,s] of Object.entries(edits))fs.writeFileSync(path.join(root,p),s);console.log('Appliqué au dépôt de préproduction, sans exécuter la migration ni déployer.');
