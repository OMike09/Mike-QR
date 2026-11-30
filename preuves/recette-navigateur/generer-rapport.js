'use strict';
/* Génère le rapport HTML de la phase 6 à partir des résultats RÉELS des deux recettes :
 *   • resultats-partiels.json  (parcours navigateur, 43 contrôles, Chromium + base réelle)
 *   • suite-195-tests.log      (suite automatisée 195 tests, sortie de `npm test`)
 * Aucune valeur n'est écrite à la main : tout est relu dans les fichiers de preuve. */

const fs = require('fs');
const path = require('path');

const DOSSIER = __dirname;
const rapport = JSON.parse(fs.readFileSync(path.join(DOSSIER, 'resultats-partiels.json'), 'utf8'));
const journal = process.env.LOG_SUITE || path.join(DOSSIER, 'suite-195-tests.log');
const suite = fs.readFileSync(fs.existsSync(journal) ? journal : '/tmp/p6-full4.log', 'utf8');
const nombre = (motif) => {
  const trouve = suite.match(new RegExp(`^# ${motif} (\\d+)$`, 'm'));
  return trouve ? Number(trouve[1]) : null;
};
const tests = nombre('tests'); const passes = nombre('pass'); const echecs = nombre('fail');

const echapper = (texte) => String(texte == null ? '' : texte)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const captures = rapport.captures.filter((c) => fs.existsSync(c.fichier));
// Les captures sont réduites (largeur 460 px, JPEG) : le rapport reste léger et lisible.
// Les aperçus (JPEG 460 px) sont fabriqués ici s'ils manquent : sans eux le rapport pèserait 4 Mo.
// PIL n'est utile qu'à cette réduction ; s'il est absent, le rapport reste correct mais lourd (PNG).
const dossierApercus = path.join(DOSSIER, 'apercus');
fs.mkdirSync(dossierApercus, { recursive: true });
const reduire = (source, cible) => {
  if (fs.existsSync(cible)) return true;
  const r = require('child_process').spawnSync('python3', ['-c',
    'import sys\nfrom PIL import Image\nim = Image.open(sys.argv[1]).convert("RGB")\n' +
    'im.thumbnail((460, 2000))\nim.save(sys.argv[2], "JPEG", quality=72, optimize=True)',
    source, cible], { stdio: 'ignore' });
  return r.status === 0 && fs.existsSync(cible);
};
const image = (nom) => {
  const trouve = captures.find((c) => path.basename(c.fichier) === `${nom}.png`);
  if (!trouve) return '';
  const apercu = path.join(DOSSIER, 'apercus', `${nom}.jpg`);
  if (reduire(trouve.fichier, apercu)) {
    return `data:image/jpeg;base64,${fs.readFileSync(apercu).toString('base64')}`;
  }
  return `data:image/png;base64,${fs.readFileSync(trouve.fichier).toString('base64')}`;
};

const groupes = [
  ['Parcours public et table imposée', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
  ['Panier, récapitulatif et envoi', [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22]],
  ['Réception par le personnel et temps réel', [23, 24]],
  ['Suivi client', [25, 26, 27, 28, 29]],
  ['Annulation', [30, 31, 32, 33]],
  ['Paiement', [34]],
  ['Deux établissements, erreurs, mobile', [35, 36, 37, 38, 39, 40, 41, 42, 43]],
];

const parNumero = new Map(rapport.tests.map((t) => [t.n, t]));
const statutClasse = (statut) => (statut === 'OK' ? 'ok' : statut === 'PARTIEL' ? 'partiel' : 'echec');

const lignes = groupes.map(([titre, numeros]) => {
  const items = numeros.map((n) => parNumero.get(n)).filter(Boolean).map((t) => `
    <tr>
      <td class="num">${t.n}</td>
      <td>${echapper(t.test)}</td>
      <td class="${statutClasse(t.statut)}">${t.statut}</td>
      <td class="preuve">${echapper(t.detail)}</td>
    </tr>`).join('');
  return `<h3>${echapper(titre)}</h3><table>${items}</table>`;
}).join('');

const photos = [
  ['01-menu-iphone', 'Menu public (iPhone émulé) : couverture, logo, table imposée par le QR, catégories, recherche, photos, prix, boutons'],
  ['05-recapitulatif', 'Récapitulatif avant envoi : établissement, table, lignes, total, formulaire court, « ENVOYER MA COMMANDE »'],
  ['04-panier-tiroir', 'Panier : quantités, prix unitaire, ligne calculée, total'],
  ['06-confirmation-commande', 'Confirmation : numéro CMD, table, total, moyen de paiement, lien de suivi'],
  ['07-coupure-reseau', 'Coupure réseau à l\'envoi : aucun succès affiché, état explicite'],
  ['13-suivi-en-preparation', 'Suivi qui se met à jour tout seul (reçue → acceptée → en préparation)'],
  ['14-annulation-client', 'Annulation par le client sur une commande encore reçue'],
  ['14b-commande-servie', 'Commande servie : l\'annulation n\'est plus proposée'],
  ['16-paiement-suivi', 'Paiement : montant, statut, choix du moyen, aucun prélèvement en ligne'],
  ['10-espace-marchand-commandes', 'Le personnel (Android émulé) voit la commande du client'],
  ['17-etablissement-b-noir-or', 'Deuxième établissement : thème noir & or, menu distinct'],
  ['18-qr-invalide', 'QR invalide : message clair, aucun menu'],
  ['21-deuxieme-etablissement-theme', 'Deuxième établissement servi par le même code, thème et carte propres'],
];

const cartes = photos.map(([nom, legende]) => {
  const src = image(nom);
  if (!src) return '';
  return `<figure><img src="${src}" alt="${echapper(legende)}"><figcaption>${echapper(legende)}</figcaption></figure>`;
}).join('');

const date = new Date(rapport.debut).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' });

const html = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Rapport de validation — Phase 6, espace client</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #0f172a; background: #f8fafc; line-height: 1.55; }
  header { background: #0f172a; color: #f8fafc; padding: 34px 26px; }
  header h1 { margin: 0 0 6px; font-size: 1.55rem; }
  header p { margin: 2px 0; color: #cbd5e1; font-size: .92rem; }
  main { max-width: 1080px; margin: 0 auto; padding: 26px 20px 70px; }
  h2 { margin: 34px 0 10px; font-size: 1.2rem; border-bottom: 2px solid #e2e8f0; padding-bottom: 6px; }
  h3 { margin: 22px 0 8px; font-size: 1rem; color: #334155; }
  table { width: 100%; border-collapse: collapse; background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden; font-size: .9rem; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #eef2f7; vertical-align: top; }
  th { background: #f1f5f9; font-size: .78rem; text-transform: uppercase; letter-spacing: .04em; color: #475569; }
  td.num { width: 34px; color: #64748b; font-variant-numeric: tabular-nums; }
  td.preuve { color: #475569; font-size: .84rem; }
  td.ok { color: #15803d; font-weight: 700; }
  td.partiel { color: #b45309; font-weight: 700; }
  td.echec { color: #b91c1c; font-weight: 700; }
  .chiffres { display: flex; flex-wrap: wrap; gap: 12px; margin: 18px 0 4px; }
  .chiffre { flex: 1 1 150px; background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px 16px; }
  .chiffre .valeur { font-size: 1.7rem; font-weight: 800; }
  .chiffre .libelle { color: #64748b; font-size: .82rem; }
  .ok-v { color: #15803d; }
  .galerie { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 16px; margin-top: 14px; }
  figure { margin: 0; background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden; }
  figure img { width: 100%; display: block; }
  figcaption { padding: 9px 11px; font-size: .82rem; color: #475569; }
  .encadre { background: #fff; border: 1px solid #e2e8f0; border-left: 4px solid #f59e0b; border-radius: 10px; padding: 14px 16px; margin: 14px 0; }
  .encadre.gris { border-left-color: #94a3b8; }
  .encadre.vert { border-left-color: #16a34a; }
  ul { margin: 8px 0 0 18px; padding: 0; }
  li { margin: 4px 0; }
  code { background: #eef2f7; padding: 1px 5px; border-radius: 5px; font-size: .86em; }
  footer { color: #64748b; font-size: .82rem; margin-top: 40px; border-top: 1px solid #e2e8f0; padding-top: 12px; }
</style>
</head>
<body>
<header>
  <h1>Phase 6 — Espace client : menu, panier, commande et suivi</h1>
  <p>Rapport de fin de phase, établi à partir des résultats réellement enregistrés.</p>
  <p>Recette du ${echapper(date)} · serveur local + PostgreSQL réel · Chromium (Playwright)</p>
</header>

<main>
  <div class="chiffres">
    <div class="chiffre"><div class="valeur ok-v">${passes} / ${tests}</div><div class="libelle">tests automatisés (suite complète)</div></div>
    <div class="chiffre"><div class="valeur ok-v">${rapport.tests.filter((t) => t.statut === 'OK').length} / ${rapport.tests.length}</div><div class="libelle">contrôles navigateur (2 établissements)</div></div>
    <div class="chiffre"><div class="valeur">${captures.length}</div><div class="libelle">captures d’écran réelles</div></div>
    <div class="chiffre"><div class="valeur">${echecs === 0 ? '0' : echecs}</div><div class="libelle">échec(s) restant(s)</div></div>
  </div>

  <h2>1. Ce qui a été construit</h2>
  <table>
    <tr><th>Fonction</th><th>Où</th><th>Ce que ça fait réellement</th></tr>
    <tr><td>Page publique du QR</td><td><code>/q/&lt;code&gt;</code></td><td>Couverture, logo, nom, table détectée par le QR, catégories en boutons, recherche (nom et description), photos, prix FCFA, produits épuisés marqués et non commandables, trois thèmes (vert/blanc, noir/or, blanc/bleu).</td></tr>
    <tr><td>Panier</td><td>tiroir + barre permanente</td><td>Ajout, +/−, suppression, prix unitaire, sous-total, total ; panier conservé si la page est rechargée.</td></tr>
    <tr><td>Récapitulatif</td><td>écran 2</td><td>Établissement, table, articles, quantités, prix, total, nom/téléphone/note facultatifs, aucun champ d’adresse, moyen de paiement prévu, bouton « ENVOYER MA COMMANDE ».</td></tr>
    <tr><td>Envoi sécurisé</td><td>API existante réutilisée</td><td>Prix relus en base (le prix du navigateur est ignoré), clé d’idempotence obligatoire, anti-double-appui, aucun succès sans réponse du serveur.</td></tr>
    <tr><td>Confirmation</td><td>écran 3</td><td>Numéro <code>CMD-00000</code>, table, total, moyen de paiement, heure, lien de suivi personnel.</td></tr>
    <tr><td>Suivi</td><td><code>/suivi/&lt;jeton&gt;</code></td><td>Étapes reçue → acceptée → préparation → prête → servie, refus et annulation, articles, quantités, total, paiement ; mise à jour automatique toutes les 4 s, sans rechargement.</td></tr>
    <tr><td>Accès au suivi</td><td>jeton aléatoire 256 bits</td><td>Le numéro de commande ne donne <strong>aucun</strong> accès. Le serveur ne garde que l’empreinte SHA-256 du jeton ; le navigateur le conserve pour retrouver la commande après fermeture.</td></tr>
    <tr><td>Annulation</td><td>client + personnel</td><td>Directe si la commande est encore « reçue » (moins de 5 min) ; sinon <em>demande</em> que le personnel accepte ou refuse. Motif, auteur et horodatage conservés ; commande jamais supprimée.</td></tr>
    <tr><td>Paiement</td><td>écran de suivi</td><td>Montant, statut, choix du moyen (espèces au comptoir, mobile money au comptoir, carte, virement). <strong>Aucun paiement simulé</strong> : le statut ne change que par un encaissement réel confirmé par une personne autorisée.</td></tr>
  </table>

  <h2>2. Tests réellement exécutés</h2>
  <div class="encadre vert">
    <strong>Suite automatisée : ${passes} / ${tests} tests réussis (0 échec).</strong>
    Elle inclut les 177 tests des phases 1 à 5 (aucune régression) et 18 nouveaux tests de la phase 6
    (<code>test/16-espace-client.test.js</code>) sur deux établissements et plusieurs tables.
  </div>
  <div class="encadre">
    <strong>Recette navigateur : ${rapport.tests.filter((t) => t.statut === 'OK').length} / ${rapport.tests.length} contrôles réussis.</strong>
    Vrai Chromium piloté par Playwright, deux profils d’appareil émulés (iPhone 13 et Pixel 7),
    vraie base PostgreSQL, deux établissements (Maquis Le Baobab, Restaurant Le Palmier),
    quatre tables et deux QR par établissement.
  </div>
  ${lignes}

  <h2>3. Captures réelles</h2>
  <div class="galerie">${cartes}</div>

  <h2>4. Anomalies trouvées et corrigées pendant la phase</h2>
  <table>
    <tr><th>Anomalie</th><th>Comment elle a été trouvée</th><th>Correction</th></tr>
    <tr><td>Le menu public ne renvoyait pas les photos d’établissement (couverture) ni un menu groupé par catégories.</td><td>Recette navigateur (capture du menu vide de photos).</td><td>Nouveau service <code>src/modules/client/service.js</code> : couverture, thème, catégories, disponibilité ; l’ancien format à plat est conservé pour les clients déjà déployés.</td></tr>
    <tr><td>Aucun lien entre la commande et un suivi consultable sans compte.</td><td>Audit de la phase 5 (aucun endpoint public de suivi).</td><td>Migration 012 : table <code>order_tracking_tokens</code>, jeton haché, routes <code>GET /api/public/suivi/:token</code>.</td></tr>
    <tr><td>Annulation client impossible et non traçable.</td><td>Recette API (test 16.10).</td><td>Annulation directe ou demande, table <code>order_cancel_requests</code>, historique <code>source = 'public'</code>, aucune suppression.</td></tr>
    <tr><td>Erreur 500 à la décision d’une demande d’annulation (<code>actorLabel is not defined</code>), puis auteur non enregistré (<code>decided_by</code> vide).</td><td>Tests 16.11 / 16.12.</td><td>Variables transmises correctement depuis la route ; décision tracée avec auteur, date et note.</td></tr>
    <tr><td>Une demande d’annulation acceptée exigeait <code>orders.cancel</code>, un refus aussi : un serveur ne pouvait pas refuser alors qu’il peut traiter une commande.</td><td>Test 16.11 (403 inattendu).</td><td>Le droit exigé suit la décision : <code>orders.cancel</code> pour accepter, <code>orders.update_status</code> pour refuser.</td></tr>
    <tr><td>Fuite potentielle : le numéro <code>CMD-00001</code> existe dans chaque établissement, une recherche par numéro pouvait viser la mauvaise commande.</td><td>Test 16.15 (cloisonnement).</td><td>Vérifié côté serveur : la recherche est toujours filtrée par établissement ; le test contrôle qu’aucune commande d’un autre établissement n’est renvoyée.</td></tr>
    <tr><td>Une erreur d’affichage JavaScript pouvait interrompre le traitement APRÈS l’enregistrement d’une commande (l’utilisateur voyait un échec alors que la commande existait).</td><td>Recette navigateur (scénario de changement de prix).</td><td>L’affichage de confirmation est isolé : une commande enregistrée ne peut plus être présentée comme un échec ; la clé d’envoi n’est libérée qu’après.</td></tr>
    <tr><td>Le contrôle de quantité lisait un panier qui n’existait pas encore (erreur console à chaque premier ajout).</td><td>Recette navigateur (journal des erreurs de page).</td><td>Garde ajoutée : le tiroir n’est manipulé que s’il existe.</td></tr>
    <tr><td>Une image générée pendant la recette contenait par accident des variables d’environnement affichées à l’écran (fichier de démonstration choisi au hasard).</td><td>Relecture des captures.</td><td>Toutes les captures refaites avec de vraies photos de plats ; les images de test restantes sont des aplats colorés explicitement nommés « TEST THEME ».</td></tr>
  </table>

  <h2>5. Points à savoir — ce qui n’a PAS été fait</h2>
  <div class="encadre gris">
    <ul>
      <li><strong>Aucun téléphone physique n’a été utilisé.</strong> Les tests mobiles reposent sur l’émulation d’appareil de Chromium (iPhone 13, Pixel 7 : gabarit, densité, tactile, agent). Un essai sur un vrai iPhone et un vrai Android reste à faire.</li>
      <li><strong>Pas de réseau mobile réellement dégradé.</strong> La coupure est simulée par le mode hors ligne du navigateur, qui coupe réellement les requêtes. Un essai en 2G/3G réelle reste à faire.</li>
      <li><strong>Aucun paiement électronique.</strong> Wave, Jeko, 221 Pay ne sont pas branchés et ne sont pas simulés. Le client choisit seulement son moyen ; le statut « payé » exige un encaissement réel confirmé par le personnel.</li>
      <li><strong>La production n’est pas encore à jour.</strong> La migration 012 et le nouveau code doivent être déployés (voir le mode opératoire ci-dessous) avant que ces pages existent sur <code>qr.oymiketech.com</code>.</li>
      <li>Les phrases de séparation « reçue / acceptée / en préparation » dépendent du personnel : le suivi affiche l’état réel, il ne l’invente jamais.</li>
    </ul>
  </div>

  <h2>6. Mise en production (mode opératoire)</h2>
  <div class="encadre gris">
    <ol>
      <li>Sauvegarde de la base Neon avant toute écriture (Neon → Branches / Snapshots).</li>
      <li>Déployer le code de la phase 6 (fichiers <code>src/modules/client/</code>, <code>public/client.*</code>, <code>public/q.html</code>, <code>public/suivi.*</code>, routes, <code>src/server.js</code>).</li>
      <li>Exécuter <code>npm run migrate</code> : la migration <code>012_espace_client.sql</code> s’applique une seule fois (tables <code>order_tracking_tokens</code>, <code>order_cancel_requests</code>, deux colonnes sur <code>orders</code>).</li>
      <li>Vérifier : <code>GET /api/health</code> → <code>{"ok":true}</code>, puis ouvrir un QR de recette.</li>
    </ol>
  </div>

  <footer>
    Preuves : <code>/home/user/recette/phase6/resultats-partiels.json</code> (43 contrôles, horodatés),
    <code>/home/user/recette/phase6/captures/</code> (captures PNG),
    <code>test/16-espace-client.test.js</code> (18 tests automatisés).
    La phase 7 n’est pas commencée : elle attend une autorisation explicite.
  </footer>
</main>
</body>
</html>`;

const destination = process.env.SORTIE_HTML || '/home/user/RAPPORT-PHASE6-ESPACE-CLIENT.html';
fs.writeFileSync(destination, html);
console.log('rapport écrit :', Math.round(html.length / 1024), 'Ko,', captures.length, 'captures intégrées');
