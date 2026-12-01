'use strict';

/**
 * Apparence de l'application — personnalisation par le PDG (point 3 de l'intervention).
 *
 * DEUX NIVEAUX, une seule règle de lecture :
 *   • le GLOBAL (`apparence_interfaces.interface = 'global'`) sert de valeur par défaut ;
 *   • une INTERFACE peut surcharger une couleur ou une forme. Ce qui n'est pas surchargé hérite.
 *
 * C'est ce qui permet de répondre « oui » à la question restée ouverte (« palette globale ou par
 * interface ? ») sans trancher au détriment de l'autre : le PDG peut imposer une couleur partout,
 * puis l'adapter à un seul écran, et revenir en arrière d'un clic.
 *
 * Rien n'est jamais décrit par une seule couleur : chaque réglage porte un libellé lisible, et les
 * contrastes sont calculés AVANT l'enregistrement (le serveur refuse ce qui serait illisible).
 */

const INTERFACES = [
  { cle: 'connexion', titre: 'Connexion et mot de passe', description: 'Page d’entrée, mot de passe imposé, mot de passe oublié.' },
  { cle: 'client', titre: 'Interface client (QR de table)', description: 'Menu, panier et commande ouverts par le QR code d’une table.' },
  { cle: 'inscription', titre: 'Inscription et suivi de demande', description: 'Formulaire public d’inscription et suivi du dossier.' },
  { cle: 'administration', titre: 'Administration (PDG et gestionnaires)', description: 'Tableau de bord, comptes, QR, paramètres.' },
  { cle: 'marchand', titre: 'Espace marchand', description: 'Carte, produits, tables, commandes, stocks, équipe.' },
  { cle: 'equipe', titre: 'Espace équipe (gérant, serveur)', description: 'Service, commandes, tables, stocks.' },
];

const COULEURS = [
  ['accent_color', 'Boutons et accents', 'brand.accent_color'],
  ['background_color', 'Fond des pages', 'brand.background_color'],
  ['surface_color', 'Cartes et panneaux', 'brand.surface_color'],
  ['text_color', 'Écritures', 'brand.text_color'],
  ['heading_color', 'Titres', 'brand.heading_color'],
  ['notification_color', 'Notifications et badges', 'brand.notification_color'],
  ['price_color', 'Prix', 'brand.price_color'],
];

const FORMES = {
  police: { titre: 'Police d’écriture', valeurs: { systeme: 'Système (la plus neutre)', serif: 'Avec empattements', arrondie: 'Arrondie' }, defaut: 'systeme' },
  taille_texte: { titre: 'Taille du texte', valeurs: { normale: 'Normale', grande: 'Grande (lisibilité)' }, defaut: 'normale' },
  boutons: { titre: 'Boutons', valeurs: { arrondis: 'Arrondis', carres: 'Angles droits' }, defaut: 'arrondis' },
  cartes: { titre: 'Cartes et panneaux', valeurs: { ombrées: 'Avec ombre légère', plates: 'Plates', bordées: 'Bordure seule' }, defaut: 'bordées' },
  bordures: { titre: 'Bordures', valeurs: { fine: 'Fine (1 px)', marquee: 'Marquée (2 px)', aucune: 'Aucune' }, defaut: 'fine' },
  menu: { titre: 'Menu latéral', valeurs: { sombre: 'Fond sombre', clair: 'Fond clair' }, defaut: 'sombre' },
  notifications: { titre: 'Notifications', valeurs: { pastille: 'Pastille discrète', bandeau: 'Bandeau en haut' }, defaut: 'pastille' },
  statuts: { titre: 'Statuts', valeurs: { pastilles: 'Pastilles colorées', etiquettes: 'Étiquettes encadrées' }, defaut: 'etiquettes' },
};

const HEX = /^#[0-9a-fA-F]{6}$/;

/* ------------------------------------------------------------------ contrastes (WCAG 2.1) */
function canaux(hex) { return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); }
function luminance(hex) {
  const canal = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const [r, v, b] = canaux(hex);
  return 0.2126 * canal(r) + 0.7152 * canal(v) + 0.0722 * canal(b);
}
function contraste(a, b) {
  const l1 = luminance(a); const l2 = luminance(b);
  return Number(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2));
}

function createApparenceService({ pool, settings }) {
  /** Valeurs globales de la charte (source : paramètres de la plateforme). */
  async function globales() {
    const { values } = await settings.all();
    const sortie = {};
    for (const [colonne, , cle] of COULEURS) sortie[colonne] = values[cle] || null;
    return sortie;
  }

  async function lignes() {
    const { rows } = await pool.query(
      `SELECT interface, accent_color, background_color, surface_color, text_color,
              heading_color, notification_color, price_color, police, taille_texte, boutons,
              cartes, bordures, menu, notifications, statuts, updated_at
         FROM apparence_interfaces`);
    return rows;
  }

  /**
   * Apparence effective d'une interface : valeurs propres si elles existent, sinon globales.
   * `forcees` liste les réglages qui viennent d'une surcharge — l'interface les applique sans
   * possibilité de les contredire (c'est la réponse à « le marchand n'écrase pas les couleurs »).
   */
  async function effective(interfaceCle = 'global') {
    if (!INTERFACES.some((i) => i.cle === interfaceCle) && interfaceCle !== 'global') interfaceCle = 'global';
    const [glob, tous] = await Promise.all([globales(), lignes()]);
    const propre = tous.find((l) => l.interface === interfaceCle) || {};
    const globalFormes = tous.find((l) => l.interface === 'global') || {};
    const sortie = { interface: interfaceCle, couleurs: {}, formes: {}, forcees: [] };
    for (const [colonne] of COULEURS) {
      const valeur = propre[colonne] || glob[colonne];
      sortie.couleurs[colonne] = valeur;
      if (propre[colonne]) sortie.forcees.push(colonne);
    }
    for (const [cle, meta] of Object.entries(FORMES)) {
      const valeur = propre[cle] || globalFormes[cle] || meta.defaut;
      sortie.formes[cle] = valeur;
      if (propre[cle]) sortie.forcees.push(cle);
    }
    return sortie;
  }

  /** Ce que le navigateur public a besoin de savoir : toutes les interfaces, couleurs + formes. */
  async function publiques() {
    const [glob, tous] = await Promise.all([globales(), lignes()]);
    const globalFormes = tous.find((l) => l.interface === 'global') || {};
    const parInterface = {};
    for (const cle of ['global', ...INTERFACES.map((i) => i.cle)]) {
      const ligne = tous.find((l) => l.interface === cle) || {};
      const couleurs = {};
      for (const [colonne] of COULEURS) couleurs[colonne] = ligne[colonne] || glob[colonne];
      const formes = {};
      for (const [nom, meta] of Object.entries(FORMES)) {
        formes[nom] = ligne[nom] || globalFormes[nom] || meta.defaut;
      }
      // « forcées » = réglages RÉELLEMENT renseignés pour cette interface (une valeur NULL hérite
      // du global : elle ne force rien). C'est cette liste qui empêche un écran de contredire le PDG.
      const forcees = [...COULEURS.map(([c]) => c), ...Object.keys(FORMES)].filter((c) => ligne[c] !== null && ligne[c] !== undefined);
      parInterface[cle] = { couleurs, formes, forcees };
    }
    return parInterface;
  }

  /** Catalogue des réglages : l'interface n'invente aucun libellé. */
  function catalogue() {
    return {
      interfaces: INTERFACES,
      couleurs: COULEURS.map(([cle, titre, parametre]) => ({ cle, titre, parametre })),
      formes: Object.entries(FORMES).map(([cle, meta]) => ({ cle, titre: meta.titre, valeurs: meta.valeurs, defaut: meta.defaut })),
    };
  }

  /**
   * Validation AVANT écriture. Le PDG voit le problème dans la langue de l'écran, pas un code
   * d'erreur : « La couleur des écritures ne se lit pas sur le fond choisi (2,1:1, minimum 4,5:1) ».
   */
  function valider(changements, base) {
    const fusion = { ...base };
    for (const [colonne, valeur] of Object.entries(changements)) {
      if (valeur === null || valeur === '') { fusion[colonne] = null; continue; }
      if (COULEURS.some(([c]) => c === colonne)) {
        if (!HEX.test(String(valeur))) throw Object.assign(new Error(`Couleur invalide pour ${colonne} : format attendu #rrggbb.`), { status: 400, code: 'BAD_COLOR' });
        fusion[colonne] = String(valeur).toLowerCase();
      }
    }
    for (const [cle, valeur] of Object.entries(changements)) {
      if (!FORMES[cle]) continue;
      if (valeur === null || valeur === '') { fusion[cle] = null; continue; }
      if (!(valeur in FORMES[cle].valeurs)) {
        throw Object.assign(new Error(`Valeur inconnue pour « ${FORMES[cle].titre} ».`), { status: 400, code: 'BAD_SHAPE' });
      }
      // La valeur validée doit être REPORTÉE : sans cette ligne, l'ancienne valeur était réécrite
      // et le réglage semblait « ne pas prendre » (défaut vu par le test 25.1).
      fusion[cle] = String(valeur);
    }
    // Contrastes : uniquement si les couleurs concernées sont effectivement présentes.
    const fond = fusion.background_color;
    if (HEX.test(String(fond))) {
      const controles = [
        ['text_color', 'des écritures', 4.5],
        ['heading_color', 'des titres', 3],
        ['notification_color', 'des notifications', 2],
        ['accent_color', 'des boutons', 1.5],
      ];
      for (const [colonne, libelle, minimum] of controles) {
        if (!HEX.test(String(fusion[colonne]))) continue;
        const ratio = contraste(fusion[colonne], fond);
        if (ratio < minimum) {
          throw Object.assign(new Error(`La couleur ${libelle} ne se lit pas sur le fond choisi `
            + `(contraste ${String(ratio).replace('.', ',')}:1, minimum ${String(minimum).replace('.', ',')}:1). `
            + 'Choisissez une teinte plus claire ou plus sombre.'), { status: 400, code: 'LOW_CONTRAST' });
        }
      }
    }
    return fusion;
  }

  /**
   * Enregistre une apparence. `portee = 'interface'` n'écrit que cette interface ;
   * `portee = 'toutes'` écrit l'apparence dans TOUTES les interfaces (le global et les six).
   * Rien n'est appliqué ailleurs tant que cette fonction n'a pas été appelée : c'est l'aperçu.
   */
  async function enregistrer({ interfaceCle, changements, portee, actor }) {
    const cle = portee === 'toutes' ? 'global' : interfaceCle;
    const existantes = await lignes();
    const ligne = existantes.find((l) => l.interface === cle) || {};
    // On part de l'apparence EFFECTIVE (surcharge de l'interface, sinon global) : sans cela, un fond
    // non surchargé serait NULL et le contrôle de contraste ne serait jamais exécuté.
    // `effective()` contient déjà la surcharge éventuelle de cette interface : c'est la seule base
    // correcte. Y mêler la ligne brute remettrait ses NULL par-dessus les valeurs héritées.
    void ligne;
    const effectiveActuelle = await effective(cle);
    const base = { ...effectiveActuelle.couleurs, ...effectiveActuelle.formes };
    const valeurs = valider(changements, base);

    // SEULES les clés réellement envoyées sont écrites. Écrire tout `valeurs` figerait chaque
    // interface entière (elle n'hériterait plus jamais du global) : c'est le défaut que le test
    // 25.1 a mis au jour avant livraison.
    const connues = [...COULEURS.map(([c]) => c), ...Object.keys(FORMES)];
    const colonnes = connues.filter((c) => Object.prototype.hasOwnProperty.call(changements, c));
    if (!colonnes.length) throw Object.assign(new Error('Aucune modification fournie.'), { status: 400, code: 'EMPTY' });

    const cibles = portee === 'toutes' ? ['global', ...INTERFACES.map((i) => i.cle)] : [cle];

    // Les COULEURS globales vivent dans les paramètres de la plateforme (source historique de
    // public/charte.js, qui incrémente aussi la version de charte : indispensable pour que les
    // navigateurs déjà ouverts se rafraîchissent). On les écrit LÀ, pas dans la table des
    // interfaces — sinon le « global » n'aurait aucun effet visible.
    const couleursGlobales = {};
    for (const [colonne, , parametre] of COULEURS) {
      if (Object.prototype.hasOwnProperty.call(changements, colonne) && valeurs[colonne]) {
        couleursGlobales[parametre] = valeurs[colonne];
      }
    }
    if ((cle === 'global' || portee === 'toutes') && Object.keys(couleursGlobales).length) {
      // `access` minimal : cet appel est interne, la route a déjà vérifié que l'appelant est le PDG.
      await settings.update({ changes: couleursGlobales, access: { isPlatformAdmin: true, can: () => true },
        // Le journal d'audit exige un libellé d'acteur : on transmet celui du PDG connecté.
        actor: (actor && actor.displayName) ? actor : { userId: null, displayName: 'Administrateur général', roles: ['platform_admin'] },
        requestId: '' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const cible of cibles) {
        // Pour « toutes », les interfaces ne doivent PAS garder une surcharge sur les réglages
        // appliqués : sinon le PDG croirait avoir tout uniformisé alors qu'un écran resterait
        // différent. On écrit la valeur sur le global, et on EFFACE la même clé ailleurs (NULL =
        // « hérite du global »). Les réglages non concernés par cet envoi sont laissés intacts.
        const surGlobal = portee === 'toutes' && cible === 'global';
        // Les couleurs du global sont déjà écrites dans les paramètres (ci-dessus) : ici, on
        // n'écrit que les FORMES sur le global, et on efface les surcharges ailleurs.
        const colonnesCible = (portee === 'toutes' && !surGlobal) ? colonnes
          : colonnes.filter((c) => (portee === 'toutes' || cible !== 'global') || Object.keys(FORMES).includes(c));
        if (!colonnesCible.length) continue;
        const affectations = colonnesCible.map((c, i) => `${c} = $${i + 2}`).join(', ');
        const parametres = colonnesCible.map((c) => (portee === 'toutes' && !surGlobal ? null : (valeurs[c] ?? null)));
        await client.query(
          `UPDATE apparence_interfaces SET ${affectations}, updated_at = now(), updated_by = $${colonnes.length + 2}
            WHERE interface = $1`, [cible, ...parametres, actor?.userId || null]);
      }
      await client.query(
        `INSERT INTO apparence_historique (interface, portee, valeurs, applique_par) VALUES ($1,$2,$3::jsonb,$4)`,
        [cle, portee === 'toutes' ? 'toutes' : 'interface', JSON.stringify(changements), actor?.userId || null]);
      await client.query('COMMIT');
    } catch (erreur) {
      await client.query('ROLLBACK');
      throw erreur;
    } finally {
      client.release();
    }
    return { portee: portee === 'toutes' ? 'toutes' : 'interface', interface: cle, apparence: await effective(cle) };
  }

  /** Retour aux couleurs de la plateforme : la surcharge de l'interface est effacée, rien d'autre. */
  async function retablir({ interfaceCle, actor }) {
    if (interfaceCle === 'global') {
      throw Object.assign(new Error('La charte globale se modifie depuis les paramètres ; elle ne se « rétablit » pas ici.'), { status: 400, code: 'GLOBAL_NOT_RESTORABLE' });
    }
    const colonnes = [...COULEURS.map(([c]) => c), ...Object.keys(FORMES)];
    await pool.query(
      `UPDATE apparence_interfaces SET ${colonnes.map((c) => `${c} = NULL`).join(', ')},
              updated_at = now(), updated_by = $2 WHERE interface = $1`, [interfaceCle, actor?.userId || null]);
    await pool.query(
      `INSERT INTO apparence_historique (interface, portee, valeurs, applique_par) VALUES ($1,'interface','{}'::jsonb,$2)`,
      [interfaceCle, actor?.userId || null]);
    return effective(interfaceCle);
  }

  return { INTERFACES, FORMES, COULEURS, catalogue, effective, publiques, enregistrer, retablir, contraste };
}

module.exports = { createApparenceService };
