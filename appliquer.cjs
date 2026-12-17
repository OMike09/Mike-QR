'use strict';
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const [dossier,mode]=process.argv.slice(2);if(!dossier||!['--verifier','--appliquer-preprod'].includes(mode))throw Error('Usage : node appliquer.cjs DOSSIER --verifier|--appliquer-preprod');
const root=path.resolve(dossier),src=__dirname;
const migrations=path.join(root,'src/db/migrations');if(!fs.existsSync(path.join(migrations,'122_reperes_marchands_personnel.sql'))||fs.readdirSync(migrations).some(x=>/^123_/.test(x)))throw Error('Base attendue : migration 122 présente, version 123 libre.');
const sources=['public/client.js','public/espace/vues.js'];const marques={ 'public/q.html':[/\/client\.js\?v=75-4/g,'/client.js?v=76-1'], 'public/espace/index.html':[/\/espace\/vues\.js\?v=75-4/g,'/espace/vues.js?v=76-1'], 'public/sw.js':[/md-v105\.55/g,'md-v105.56']};
const edits={};for(const [p,[rg,r]] of Object.entries(marques)){const s=fs.readFileSync(path.join(root,p),'utf8');if((s.match(rg)||[]).length!==1)throw Error('Version 75 v4 attendue dans '+p);edits[p]=s.replace(rg,r);}
edits['public/sw.js']=edits['public/sw.js'].replace('/espace/vues.js?v=75-4','/espace/vues.js?v=76-1');
for(const p of sources){const s=fs.readFileSync(path.join(root,p),'utf8');const attendu=p.includes('espace')?'function tarifUniforme(':'const variante=p=>';if(!s.includes(attendu))throw Error('Version 75 v4 attendue dans '+p);edits[p]=fs.readFileSync(path.join(src,'interface',p),'utf8');}
edits['src/modules/orders/composition-kits76.cjs']=fs.readFileSync(path.join(src,'integration/composition.cjs'),'utf8');edits['src/db/migrations/123_stock_partage_kits.sql']=fs.readFileSync(path.join(src,'integration/stock-kits.sql'),'utf8');
const patches=['test-049.patch','stock-marchand.patch','menu-qr.patch'].map(p=>path.join(src,'integration/serveur',p));const git=(args)=>execFileSync('git',['apply',...args,...patches],{cwd:root,stdio:'inherit'});
git(['--check']);if(mode==='--verifier'){console.log('Vérification réussie ; aucune écriture.');process.exit(0);}
git([]);for(const [p,s] of Object.entries(edits))fs.writeFileSync(path.join(root,p),s);console.log('Appliqué au dépôt de préproduction, sans exécuter la migration ni déployer.');
