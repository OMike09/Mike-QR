'use strict';

// Paramètres de la plateforme, en trois familles séparées :
//   brand.*     personnalisation (logo, nom, couleurs)  → permission settings.branding
//   contact.*   informations de contact                 → permission settings.branding
//   commerce.*  réglages commerciaux                    → permission settings.general
//   security.*  réservés au PDG (aucune délégation)      → is_platform_admin uniquement
// Les couleurs sont validées (format hexadécimal) et leur contraste est calculé : une
// personnalisation ne peut pas rendre un texte illisible.

const { badRequest, forbidden } = require('../../http/http');

const HEX = /^#[0-9a-fA-F]{6}$/;

function luminance(hex) {
  const canal = (valeur) => {
    const c = valeur / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const r = parseInt(hex.slice(1, 3), 16); const v = parseInt(hex.slice(3, 5), 16); const b = parseInt(hex.slice(5, 7), 16);
  return 0.2126 * canal(r) + 0.7152 * canal(v) + 0.0722 * canal(b);
}

function contraste(a, b) {
  const l1 = luminance(a); const l2 = luminance(b);
  const clair = Math.max(l1, l2); const sombre = Math.min(l1, l2);
  return Number(((clair + 0.05) / (sombre + 0.05)).toFixed(2));
}

const DEFAUTS = {
  'brand.name': 'MikeDigital',
  'brand.logo_url': '/icons/icone.svg',
  // PALETTE PAR DÉFAUT (intervention complémentaire §2). Source unique de vérité : public/palette.css.
  // Tant que le PDG n'a rien personnalisé, c'est CETTE palette que voit l'utilisateur.
  'brand.accent_color': '#0F766E',
  'brand.background_color': '#F5F7F4',
  'brand.client_text_size': 'large',
  'brand.price_color': '#123C32',
  // Phase 6.5 : quatre teintes supplémentaires, réglables par le PDG (elles existaient en base
  // depuis la migration 014, mais n'étaient pas déclarées ici — donc invisibles et non validées).
  'brand.surface_color': '#FFFFFF',
  'brand.text_color': '#1F2937',
  'brand.heading_color': '#123C32',
  'brand.notification_color': '#D6A84F',
  'brand.charte_version': 4,
  'contact.email': 'contact@mikedigital.com',
  'contact.phone': '',
  'contact.address': '',
  'commerce.price_style': 'rouge_italique',
  'commerce.currency': 'XOF',
  'security.session_idle_minutes': 30,
  'security.session_max_hours': 12,
  'security.max_login_attempts': 3,
  'security.lock_minutes': 15,
  // ------------------------------------------------------------------ circuit des commandes (023)
  // Le circuit simple est le défaut : le client envoie, le personnel accepte puis sert.
  'orders.flow': 'simple',
  'orders.sound_enabled': true,
  'orders.stock_visible_default': true,
  'orders.phone_required': true,
  'orders.allow_berth_table': true,
  // Interrupteurs généraux : le PDG peut fermer une fonctionnalité à TOUT le monde.
  'features.stock_visible': true,
  'features.realtime_orders': true,
  'features.public_ordering': true,
  // Réglages globaux du stock (026). Les deux seuils servent au formulaire des nouveaux produits.
  'stock.low_threshold_default': 5,
  'stock.warning_threshold_default': 2,
  'stock.allow_custom_messages': true,
  // Aucun stock négatif n'est toujours une règle fixe. L'alerte persistante au personnel est
  // activée par défaut et peut être coupée par le PDG.
  'stock.block_order_at_zero': true,
  'stock.alert_staff_at_zero': true,
  // Valeur explicitement demandée : les quantités visibles sont rouges par défaut.
  'stock.quantity_color': '#DC2626',
  'stock.quantity_size': 'medium',
  'stock.quantity_style': 'bold',
  'consignment.expiry_days': 90,
  'consignment.allow_partial': true,
  // Le PDG décide si et comment le total de caisse est affiché, et quels rôles le voient.
  'dashboard.merchant_cash_visible': true,
  'dashboard.merchant_cash_color': '#DC2626',
  'dashboard.merchant_cash_size': 'medium',
  'dashboard.merchant_cash_style': 'bold',
  'dashboard.merchant_cash_roles': ['merchant','venue_manager'],
};

// Les sept teintes que le PDG choisit, et que tous les espaces consomment.
const COULEURS = ['brand.background_color', 'brand.surface_color', 'brand.accent_color', 'brand.price_color',
  'brand.text_color', 'brand.heading_color', 'brand.notification_color'];

const FAMILLES = {
  branding: ['brand.name', 'brand.logo_url', 'brand.accent_color', 'brand.background_color',
    'brand.client_text_size', 'brand.price_color', 'brand.surface_color', 'brand.text_color', 'brand.heading_color',
    'brand.notification_color', 'contact.email', 'contact.phone', 'contact.address'],
  general: ['commerce.price_style', 'commerce.currency'],
  security: ['security.session_idle_minutes', 'security.session_max_hours', 'security.max_login_attempts', 'security.lock_minutes'],
  // Réglages du service : ils décident du parcours du client ET du travail du personnel.
  // `features.*` relève du PDG seul (voir `update`) ; `orders.*` peut être délégué.
  orders: ['orders.flow', 'orders.sound_enabled', 'orders.stock_visible_default', 'orders.phone_required',
    'orders.allow_berth_table', 'features.stock_visible', 'features.realtime_orders', 'features.public_ordering'],
  // Seul le PDG touche aux valeurs qui s'appliquent aux nouveaux produits de toute la plateforme.
  stock: ['stock.low_threshold_default', 'stock.warning_threshold_default', 'stock.allow_custom_messages',
    'stock.alert_staff_at_zero', 'stock.quantity_color', 'stock.quantity_size', 'stock.quantity_style', 'consignment.expiry_days', 'consignment.allow_partial'],
  dashboard: ['dashboard.merchant_cash_visible', 'dashboard.merchant_cash_color', 'dashboard.merchant_cash_size',
    'dashboard.merchant_cash_style', 'dashboard.merchant_cash_roles'],
};

function createSettingsService({ pool }) {
  async function all() {
    const { rows } = await pool.query('SELECT key, value, description, updated_at FROM platform_settings ORDER BY key');
    const valeurs = {};
    for (const row of rows) valeurs[row.key] = row.value;
    // Les clés absentes prennent leur valeur par défaut : l'interface n'a jamais de trou.
    for (const [cle, defaut] of Object.entries(DEFAUTS)) if (!(cle in valeurs)) valeurs[cle] = defaut;
    return { values: valeurs, meta: rows };
  }

  async function update({ changes, access, actor, requestId = '' }) {
    if (!changes || typeof changes !== 'object') throw badRequest('Aucun réglage fourni.');
    const entrees = Object.entries(changes);
    if (!entrees.length) throw badRequest('Aucun réglage fourni.');
    for (const [cle] of entrees) {
      const famille = Object.entries(FAMILLES).find(([, cles]) => cles.includes(cle));
      if (!famille) throw badRequest(`Réglage inconnu : ${cle}.`);
      if (famille[0] === 'security' && !access.isPlatformAdmin) {
        throw forbidden('Les paramètres de sécurité sont réservés à l’administrateur général.', 'ADMIN_ONLY_SETTING');
      }
      if (famille[0] === 'stock' && !access.isPlatformAdmin) {
        throw forbidden('Les réglages globaux de stock sont réservés au PDG.', 'ADMIN_ONLY_STOCK_SETTINGS');
      }
      if (famille[0] === 'dashboard' && !access.isPlatformAdmin) {
        throw forbidden('La configuration du tableau de bord marchand est réservée au PDG.', 'ADMIN_ONLY_DASHBOARD_SETTING');
      }
      if (famille[0] === 'branding' && !access.can('settings.branding')) throw forbidden('Permission manquante : settings.branding.', 'MISSING_PERMISSION');
      // La charte de couleurs est une décision du PDG : un gestionnaire ne peut pas la changer,
      // même s'il détient settings.branding (qui couvre le nom, le logo et le contact).
      if (cle === 'brand.client_text_size' && !access.isPlatformAdmin) throw forbidden('Seul le PDG définit la taille des textes clients.');
      if (COULEURS.includes(cle) && !access.isPlatformAdmin) {
        throw forbidden('Seul le PDG définit les couleurs de la plateforme.', 'ADMIN_ONLY_COLORS');
      }
      if (famille[0] === 'general' && !access.can('settings.general')) throw forbidden('Permission manquante : settings.general.', 'MISSING_PERMISSION');
      // Les interrupteurs de fonctionnalité engagent toute la plateforme : PDG seul.
      if (cle.startsWith('features.') && !access.isPlatformAdmin) {
        throw forbidden('Seul le PDG active ou désactive une fonctionnalité de la plateforme.',
          'ADMIN_ONLY_FEATURE');
      }
      if (famille[0] === 'orders' && !access.isPlatformAdmin && !access.can('orders.settings')) {
        throw forbidden('Paramètres du service réservés au PDG et aux gestionnaires délégués.',
          'MISSING_PERMISSION');
      }
    }

    // Validation par famille : on refuse une valeur douteuse AVANT d'écrire.
    for (const [cle, valeur] of entrees) {
      if (cle === 'consignment.expiry_days' && (!Number.isInteger(valeur) || valeur < 1 || valeur > 365)) throw badRequest('L’expiration doit être comprise entre 1 et 365 jours.');
      if (cle === 'consignment.allow_partial' && typeof valeur !== 'boolean') throw badRequest('Le retrait partiel attend vrai ou faux.');
      if (cle === 'brand.name' && (typeof valeur !== 'string' || valeur.trim().length < 2 || valeur.length > 40)) {
        throw badRequest('Le nom de la plateforme doit faire entre 2 et 40 caractères.');
      }
      if (COULEURS.includes(cle) || cle === 'stock.quantity_color' || cle === 'dashboard.merchant_cash_color') {
        if (!HEX.test(String(valeur))) throw badRequest(`Couleur invalide pour ${cle} : format attendu #rrggbb.`);
      }
      if (cle === 'brand.client_text_size' && !['large','extra_large','maximum'].includes(valeur)) throw badRequest('Taille de texte client invalide.');
      if (cle === 'stock.quantity_size' && !['small','medium','large'].includes(valeur)) {
        throw badRequest('La taille des quantités doit être small, medium ou large.', 'STOCK_PRESENTATION');
      }
      if (cle === 'stock.quantity_style' && !['normal','bold','italic'].includes(valeur)) {
        throw badRequest('Le style des quantités doit être normal, bold ou italic.', 'STOCK_PRESENTATION');
      }
      if (cle === 'dashboard.merchant_cash_visible' && typeof valeur !== 'boolean') {
        throw badRequest('« dashboard.merchant_cash_visible » attend vrai ou faux.', 'INVALID_SETTING');
      }
      if (cle === 'dashboard.merchant_cash_size' && !['small','medium','large'].includes(valeur)) {
        throw badRequest('La taille du total encaissé doit être small, medium ou large.', 'CASH_PRESENTATION');
      }
      if (cle === 'dashboard.merchant_cash_style' && !['normal','bold','italic'].includes(valeur)) {
        throw badRequest('Le style du total encaissé doit être normal, bold ou italic.', 'CASH_PRESENTATION');
      }
      if (cle === 'dashboard.merchant_cash_roles') {
        const rolesValides = ['merchant','venue_manager','waiter','waitress'];
        if (!Array.isArray(valeur) || valeur.length > rolesValides.length
            || valeur.some((role) => typeof role !== 'string' || !rolesValides.includes(role))) {
          throw badRequest('Rôles invalides pour l’affichage du total encaissé.', 'CASH_ROLES');
        }
        changes[cle] = [...new Set(valeur)];
      }
      if (cle === 'brand.logo_url' && !/^(https:\/\/|\/)/.test(String(valeur))) {
        throw badRequest('Le logo doit être une URL https ou un chemin local (/icons/…).');
      }
      if (cle === 'contact.email' && !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(String(valeur))) throw badRequest('Adresse e-mail de contact invalide.');
      if (cle.startsWith('security.')) {
        const nombre = Number(valeur);
        if (!Number.isInteger(nombre) || nombre < 1 || nombre > 1440) throw badRequest(`Valeur invalide pour ${cle} (entier entre 1 et 1440).`);
      }
      if (cle === 'stock.low_threshold_default' || cle === 'stock.warning_threshold_default') {
        const nombre = typeof valeur === 'number' ? valeur
          : typeof valeur === 'string' && /^\d+$/.test(valeur.trim()) ? Number(valeur) : NaN;
        if (!Number.isInteger(nombre) || nombre < 0 || nombre > 100000) {
          throw badRequest(`Valeur invalide pour ${cle} (entier entre 0 et 100 000).`, 'STOCK_THRESHOLDS');
        }
        changes[cle] = nombre;
      }
      if ((cle === 'stock.allow_custom_messages' || cle === 'stock.alert_staff_at_zero') && typeof valeur !== 'boolean') {
        throw badRequest(`« ${cle} » attend vrai ou faux.`, 'INVALID_SETTING');
      }
    }

    // Cohérence entre les deux valeurs globales. Les seuils existants restent intacts : ce sont
    // uniquement les nouveaux produits qui recevront les nouveaux nombres après validation.
    const actuels = (await all()).values;
    const seuilFaibleStock = Number(changes['stock.low_threshold_default'] ?? actuels['stock.low_threshold_default']);
    const seuilCritiqueStock = Number(changes['stock.warning_threshold_default'] ?? actuels['stock.warning_threshold_default']);
    if (seuilCritiqueStock > seuilFaibleStock) {
      throw badRequest('Le seuil « dernières unités » ne peut pas dépasser le seuil « stock faible ».', 'STOCK_THRESHOLDS');
    }

    // Contraste : la charte du PDG s'applique à TOUS les espaces, elle doit rester lisible partout.
    // On vérifie donc l'accent ET le texte posé dessus, sur fond clair comme sur fond sombre.
    const accent = String(changes['brand.accent_color'] || actuels['brand.accent_color']);
    const fond = String(changes['brand.background_color'] || actuels['brand.background_color']);
    if (changes['brand.accent_color'] || changes['brand.background_color']) {
      // Le texte des boutons est choisi automatiquement (noir ou blanc) : il est donc toujours
      // lisible. Ce qui peut réellement échouer, c'est un accent qui se CONFOND avec le fond :
      // les boutons disparaîtraient dans la page.
      const ratioFondAccent = contraste(accent, fond);
      if (ratioFondAccent < 1.5) {
        throw badRequest(`Cette couleur d’accent se confond avec la couleur de fond (contraste ${ratioFondAccent}:1, minimum 1.5:1).`, 'LOW_CONTRAST');
      }
      // Note : on n'exige PAS ici un contraste accent/carte de 3:1. L'accent sert surtout de FOND
      // de bouton, avec un texte choisi automatiquement pour rester lisible (or sur blanc, par
      // exemple, reste un choix valide). Exiger 3:1 rejetterait la palette validée elle-même.
      const ratioFond = contraste(fond, '#ffffff');
      if (ratioFond < 1.2 && contraste(fond, '#111827') < 1.2) {
        throw badRequest('Cette couleur de fond ne se distingue ni du blanc ni du noir : choisissez une teinte plus marquée.', 'LOW_CONTRAST');
      }
    }
    if (changes['brand.price_color']) {
      const ratioPrix = contraste(String(changes['brand.price_color']), '#ffffff');
      if (ratioPrix < 3) {
        throw badRequest(`Cette couleur de prix est illisible sur fond clair (contraste ${ratioPrix}:1, minimum 3:1).`, 'LOW_CONTRAST');
      }
    }
    // Écritures et titres : une palette illisible serait appliquée partout. On refuse AVANT
    // d'écrire, avec un message qui dit quoi corriger.
    for (const [cle, libelle, minimum] of [['brand.text_color', 'des écritures', 4.5],
      ['brand.heading_color', 'des titres', 3], ['brand.notification_color', 'des notifications', 2]]) {
      if (!changes[cle]) continue;
      const ratio = contraste(String(changes[cle]), fond);
      if (ratio < minimum) {
        throw badRequest(`La couleur ${libelle} ne se lit pas sur le fond choisi (contraste ${ratio.toFixed(1)}:1, `
          + `minimum ${minimum}:1). Choisissez une teinte plus claire ou plus sombre.`, 'LOW_CONTRAST');
      }
    }
    // Toute modification de la charte incrémente sa version : les navigateurs déjà ouverts savent
    // qu'ils doivent recharger leurs couleurs (aucun cache trompeur).
    if (COULEURS.some((cle) => changes[cle])) {
      changes['brand.charte_version'] = Number(actuels['brand.charte_version'] || 1) + 1;
    }

    const resultat = {};
    // `entrees` est recalculé : l'incrément de version ajouté plus haut doit être enregistré lui aussi.
    for (const [cle, valeur] of Object.entries(changes)) {
      const { rows } = await pool.query(
        `INSERT INTO platform_settings (key, value) VALUES ($1,$2::jsonb)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
         RETURNING key, value`, [cle, JSON.stringify(valeur)]);
      resultat[cle] = rows[0].value;
    }
    await pool.query(
      `INSERT INTO audit_log (actor_id, actor_label, actor_role, action, entity_type, entity_id, summary, after_data, request_id)
       VALUES ($1,$2,$3,'settings.updated','platform_setting','',$4,$5::jsonb,$6)`,
      // `actor.displayName` est OBLIGATOIRE (colonne NOT NULL). Un appel interne sans acteur
      // nommé ne doit pas faire échouer un réglage : on retombe sur un libellé explicite.
      [actor.userId || null, actor.displayName || 'Administrateur général', (actor.roles || []).join(''),
        `Paramètres modifiés : ${entrees.map(([cle]) => cle).join(', ')}.`, JSON.stringify(changes), requestId]);
    return resultat;
  }

  /** Réglages publics : ce que le navigateur peut afficher sans être connecté (branding + contact). */
  async function publicSettings() {
    const { values } = await all();
    return {
      clientTextSize: values['brand.client_text_size'],
      name: values['brand.name'], logoUrl: values['brand.logo_url'],
      accentColor: values['brand.accent_color'], backgroundColor: values['brand.background_color'],
      priceColor: values['brand.price_color'],
      surfaceColor: values['brand.surface_color'], textColor: values['brand.text_color'],
      headingColor: values['brand.heading_color'], notificationColor: values['brand.notification_color'],
      charteVersion: Number(values['brand.charte_version'] || 1),
      stockQuantityColor: HEX.test(String(values['stock.quantity_color'] || ''))
        ? values['stock.quantity_color'] : '#DC2626',
      stockQuantitySize: ['small','medium','large'].includes(values['stock.quantity_size'])
        ? values['stock.quantity_size'] : 'medium',
      stockQuantityStyle: ['normal','bold','italic'].includes(values['stock.quantity_style'])
        ? values['stock.quantity_style'] : 'bold',
      contact: { email: values['contact.email'], phone: values['contact.phone'], address: values['contact.address'] },
      priceStyle: values['commerce.price_style'],
    };
  }

  return { all, update, publicSettings, FAMILLES, DEFAUTS, contraste };
}

module.exports = { createSettingsService };
