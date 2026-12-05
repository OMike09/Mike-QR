/**
 * Écran « Apparence » — personnalisation par le PDG (points 3 et 4 de l'intervention).
 * ---------------------------------------------------------------------------------------------
 * PRINCIPE CENTRAL : rien n'est enregistré tant que le PDG n'a pas confirmé.
 *   • Il choisit une interface (ou « Toute l'application ») ;
 *   • il règle couleurs et formes ; l'aperçu à droite change EN DIRECT, mais seulement dans l'aperçu ;
 *   • trois issues seulement : « Annuler » (retour exact), « Appliquer à cette interface »,
 *     « Appliquer à toute l'application ».
 *
 * Ce que l'écran ne fait jamais :
 *   • appliquer une couleur avant l'accord du serveur ;
 *   • afficher un réglage qui n'existe pas sur le serveur (le catalogue vient de l'API) ;
 *   • mentir sur le résultat : après enregistrement, on relit ce que le serveur a réellement gardé.
 */

window.VueApparence = (() => {
  'use strict';

  const estHex = (v) => /^#[0-9a-fA-F]{6}$/.test(String(v));
  const melange = (a, b, part) => {
    const c = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const x = c(a); const y = c(b);
    return `#${x.map((v, i) => Math.max(0, Math.min(255, Math.round(v + (y[i] - v) * part)))
      .toString(16).padStart(2, '0')).join('')}`;
  };
  const luminance = (hex) => {
    const canal = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    const [r, v, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    return 0.2126 * canal(r) + 0.7152 * canal(v) + 0.0722 * canal(b);
  };
  const contraste = (a, b) => {
    const l1 = luminance(a); const l2 = luminance(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  const texteSur = (hex) => (contraste(hex, '#111827') >= contraste(hex, '#ffffff') ? '#111827' : '#ffffff');

  /** État local : ce que le PDG est en train de régler, jamais ce qui est enregistré. */
  let donnees = null;
  let choix = 'global';          // interface affichée : 'global' = toute l'application
  let brouillon = { couleurs: {}, formes: {} };
  let modifie = false;

  const LIBELLES_FORMES = {
    police: 'Police d’écriture', taille_texte: 'Taille du texte', boutons: 'Boutons',
    cartes: 'Cartes et panneaux', bordures: 'Bordures', menu: 'Menu latéral',
    notifications: 'Notifications', statuts: 'Statuts',
  };

  /** Palette dérivée, identique à public/charte.js : l'aperçu ne peut pas mentir. */
  function paletteDe(c, f) {
    const sombre = luminance(c.background_color) < 0.35;
    const fond = c.background_color;
    return {
      fond,
      carte: c.surface_color,
      accent: c.accent_color,
      surAccent: texteSur(c.accent_color),
      texte: contraste(c.text_color, fond) >= 3 ? c.text_color : (sombre ? '#f8fafc' : '#0f172a'),
      titre: contraste(c.heading_color, fond) >= 2.5 ? c.heading_color : c.text_color,
      doux: sombre ? melange(c.text_color, fond, 0.35) : melange(c.text_color, '#ffffff', 0.42),
      bord: sombre ? melange(fond, '#ffffff', 0.22) : melange(fond, '#ffffff', 0.72),
      prix: c.price_color,
      notification: c.notification_color,
      surNotification: texteSur(c.notification_color),
      sombre,
      rayon: f.boutons === 'carres' ? '2px' : '10px',
      rayonCarte: f.cartes === 'plates' ? '4px' : '14px',
      epaisseur: f.bordures === 'aucune' ? '0' : (f.bordures === 'marquee' ? '2px' : '1px'),
      police: f.police === 'serif' ? 'Georgia, serif' : (f.police === 'arrondie' ? 'ui-rounded, system-ui' : 'system-ui, sans-serif'),
      taille: f.taille_texte === 'grande' ? '15px' : '13px',
      ombre: f.cartes === 'ombrées' ? '0 8px 24px rgba(18,60,50,.10)' : 'none',
    };
  }

  /** Fusionne « ce qui est enregistré pour cette interface » et « ce que le PDG vient de régler ». */
  function valeursCourantes() {
    const base = donnees.interfaces[choix] || donnees.interfaces.global;
    return {
      couleurs: { ...base.couleurs, ...brouillon.couleurs },
      formes: { ...base.formes, ...brouillon.formes },
    };
  }

  function message(texte, type) {
    const zone = document.getElementById('message-apparence');
    if (!zone) return;
    zone.textContent = texte;
    zone.className = `message visible ${type}`;
  }

  /* ------------------------------------------------------------------ rendu d'un aperçu réel */
  function apercuHtml() {
    const { couleurs, formes } = valeursCourantes();
    const p = paletteDe(couleurs, formes);
    if (choix === 'client') {
      const taille = formes.taille_texte === 'grande' ? 20 : 18;
      return `<article style="max-width:440px;background:${p.carte};color:${p.texte};border:${p.epaisseur} solid ${p.bord};border-radius:${p.rayonCarte};padding:16px;font-family:${p.police};font-size:${taille}px;overflow-wrap:anywhere">
        <strong style="font-size:1.3em;color:${p.titre}">Menu de Démonstration</strong><p style="margin-bottom:4px"><strong>Poulet Braisé Maison</strong></p>
        <p style="font-size:.9em;margin-top:0">Accompagnement au choix et sauce maison.</p><p style="color:${p.prix};font-weight:700">2 500 FCFA</p>
        <span style="display:inline-block;padding:8px 12px;border-radius:${p.rayon};background:${p.accent};color:${p.surAccent}">Ajouter au panier</span></article>`;
    }
    const carteFond = `${p.carte}; border:${p.epaisseur} solid ${p.bord}; border-radius:${p.rayonCarte}; box-shadow:${p.ombre}`;
    const bouton = `background:${p.accent}; color:${p.surAccent}; border-radius:${p.rayon}; padding:6px 12px; font-weight:650; font-size:12px; display:inline-block`;
    const secondaire = `background:transparent; color:${p.texte}; border:1px solid ${p.bord}; border-radius:${p.rayon}; padding:6px 12px; font-size:12px; display:inline-block`;
    const menuFond = formes.menu === 'clair' ? p.carte : (p.sombre ? '#123C32' : '#123C32');
    const menuTexte = formes.menu === 'clair' ? p.texte : '#FFFFFF';
    const statut = formes.statuts === 'etiquettes'
      ? `background:transparent; border:1px solid ${p.accent}; color:${p.accent}`
      : `background:${p.accent}; color:${p.surAccent}`;
    return `
      <div class="apercu-reel" style="background:${p.fond}; color:${p.texte}; font-family:${p.police}; font-size:${p.taille};
           border:1px solid ${p.bord}; border-radius:12px; overflow:hidden">
        <div style="display:flex; min-height:250px">
          <div style="width:34%; background:${menuFond}; color:${menuTexte}; padding:10px 8px; font-size:12px">
            <div style="font-weight:700; margin-bottom:10px; font-size:12px">${window.ECHAPPER_MARQUE || 'MikeDigital'}</div>
            <div style="font-size:9px; letter-spacing:.08em; text-transform:uppercase; opacity:.6; margin-bottom:6px">Vue générale</div>
            <div style="background:${p.accent}; color:${p.surAccent}; border-radius:${p.rayon}; padding:5px 7px; margin-bottom:4px">▦ Tableau de bord</div>
            <div style="opacity:.85; padding:5px 7px">🏪 Marchands</div>
            <div style="opacity:.85; padding:5px 7px">📥 Demandes</div>
            <div style="font-size:9px; letter-spacing:.08em; text-transform:uppercase; opacity:.6; margin:10px 0 6px">Communication</div>
            <div style="opacity:.85; padding:5px 7px">📣 Annonces</div>
          </div>
          <div style="flex:1; padding:12px">
            <div style="color:${p.titre}; font-weight:700; font-size:15px; margin-bottom:2px">Tableau de Bord</div>
            <div style="color:${p.doux}; font-size:10px; margin-bottom:10px">Chiffres calculés à l’instant depuis la base.</div>
            <div style="display:flex; gap:8px; margin-bottom:10px">
              <div style="${carteFond}; padding:8px; flex:1">
                <div style="font-size:18px; font-weight:700; color:${p.titre}">128</div>
                <div style="color:${p.doux}; font-size:10px">Commandes du jour</div>
              </div>
              <div style="${carteFond}; padding:8px; flex:1">
                <div style="font-size:18px; font-weight:700; color:${p.titre}">3</div>
                <div style="color:${p.doux}; font-size:10px">Marchands en attente</div>
              </div>
            </div>
            <div style="${carteFond}; padding:9px; margin-bottom:10px">
              <div style="display:flex; justify-content:space-between; font-size:11px; padding:4px 0; border-bottom:${p.epaisseur} solid ${p.bord}">
                <span>Poulet braisé</span><strong style="color:${p.prix}">5 000 F CFA</strong></div>
              <div style="display:flex; justify-content:space-between; font-size:11px; padding:4px 0">
                <span>Bissap</span><strong style="color:${p.prix}">500 F CFA</strong></div>
            </div>
            <div style="display:flex; gap:6px; align-items:center; margin-bottom:8px; flex-wrap:wrap">
              <span style="${bouton}">Enregistrer</span>
              <span style="${secondaire}">Filtrer</span>
              <span style="${statut}; border-radius:999px; padding:2px 8px; font-size:10px; font-weight:700">● Disponible</span>
            </div>
            <div style="background:${p.notification}; color:${p.surNotification}; border-radius:${p.rayon};
                 padding:6px 9px; font-size:10px; font-weight:650; display:inline-block">
              3 nouvelles commandes</div>
          </div>
        </div>
      </div>`;
  }

  /** Diagnostic : ce que le serveur refusera, annoncé AVANT l'envoi. */
  function diagnostic() {
    const { couleurs } = valeursCourantes();
    const fond = couleurs.background_color;
    const soucis = [];
    const controles = [
      ['text_color', 'Les écritures', 4.5], ['heading_color', 'Les titres', 3],
      ['notification_color', 'Les notifications', 2], ['accent_color', 'Les boutons', 1.5],
    ];
    for (const [cle, libelle, minimum] of controles) {
      const ratio = contraste(couleurs[cle], fond);
      if (ratio < minimum) {
        soucis.push(`${libelle} se lisent mal sur ce fond (${ratio.toFixed(1).replace('.', ',')}:1, minimum ${minimum})`);
      }
    }
    return soucis;
  }

  function pastille(nom, valeur) {
    return `<div style="display:flex;gap:6px;align-items:center">
      <input type="color" value="${valeur}" data-couleur="${nom}" aria-label="Choisir ${nom}" style="width:42px;height:36px;padding:2px">
      <input type="text" value="${valeur}" data-hex="${nom}" maxlength="7" class="mono" style="flex:1;min-width:80px" aria-label="Code ${nom}">
    </div>`;
  }

  function formulaire() {
    const { couleurs, formes } = valeursCourantes();
    const base = donnees.interfaces[choix] || donnees.interfaces.global;
    const forcees = (base.forcees || []);
    const estGlobal = choix === 'global';
    const champCouleur = (cle, titre, aide) => `
      <label class="champ"><span>${titre}</span>${pastille(cle, couleurs[cle])}
        ${aide ? `<span class="aide" style="margin:4px 0 0">${aide}</span>` : ''}</label>`;
    const champForme = (cle) => {
      const meta = donnees.catalogue.formes.find((f) => f.cle === cle);
      if (!meta) return '';
      return `<label class="champ"><span>${meta.titre}</span>
        <select data-forme="${cle}">
          ${Object.entries(meta.valeurs).map(([valeur, libelle]) =>
    `<option value="${valeur}" ${formes[cle] === valeur ? 'selected' : ''}>${libelle}</option>`).join('')}
        </select></label>`;
    };
    return `
      <div class="duo">
        ${champCouleur('accent_color', 'Boutons et accents')}
        ${champCouleur('background_color', 'Fond des pages')}
      </div>
      <div class="duo">
        ${champCouleur('surface_color', 'Cartes et panneaux')}
        ${champCouleur('text_color', 'Écritures')}
      </div>
      <div class="duo">
        ${champCouleur('heading_color', 'Titres')}
        ${champCouleur('notification_color', 'Notifications et badges')}
      </div>
      ${champCouleur('price_color', 'Prix')}

      <h3 style="margin:20px 0 8px">Formes</h3>
      <div class="duo">
        ${champForme('police')}
        ${champForme('taille_texte')}
      </div>
      <div class="duo">
        ${champForme('boutons')}
        ${champForme('bordures')}
      </div>
      <div class="duo">
        ${champForme('cartes')}
        ${champForme('menu')}
      </div>
      <div class="duo">
        ${champForme('notifications')}
        ${champForme('statuts')}
      </div>
      ${forcees.length ? `<p class="aide" style="margin:10px 0 0">
        Cette interface impose déjà ${forcees.length} réglage(s) : ${forcees.slice(0, 8).join(', ')}.
        Les autres écrans ne sont pas touchés.</p>` : ''}
      ${estGlobal ? '<p class="aide" style="margin:10px 0 0">Ces valeurs servent de modèle à toutes les interfaces qui n’ont pas la leur.</p>' : ''}`;
  }

  function rendre() {
    const options = [{ cle: 'global', titre: 'Toute l’application' }, ...donnees.catalogue.interfaces];
    const actuelle = options.find((o) => o.cle === choix) || options[0];
    document.getElementById('zone-apparence').innerHTML = `
      <div class="duo" style="align-items:start">
        <div class="bloc" style="margin:0">
          <div class="bloc-entete"><h2>1. Ce que vous personnalisez</h2></div>
          <label class="champ"><span>Interface</span>
            <select id="choix-interface">
              ${options.map((o) => `<option value="${o.cle}" ${o.cle === choix ? 'selected' : ''}>${o.titre}</option>`).join('')}
            </select>
            <span class="aide" style="margin-top:6px">${actuelle.description || 'La charte commune, reprise par toute interface qui n’a pas la sienne.'}</span>
          </label>
          <div class="separation"></div>
          ${formulaire()}
          <p class="message" id="message-apparence" role="status"></p>
          <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px">
            <button type="button" class="principal" id="appliquer-interface"
              ${choix === 'global' ? 'hidden' : ''}>Appliquer à cette interface</button>
            <button type="button" class="principal" id="appliquer-toutes">Appliquer à toute l’application</button>
            <button type="button" class="secondaire" id="annuler-apparence">Annuler</button>
          </div>
          <p class="aide" style="margin:10px 0 0">
            <strong>Rien n’est enregistré avant votre confirmation.</strong> « Annuler » rétablit exactement
            l’apparence en service. ${choix !== 'global' ? '« Appliquer à cette interface » ne change qu’elle.' : ''}
          </p>
          ${choix !== 'global' ? `<p style="margin:14px 0 0"><button type="button" class="secondaire" id="retablir-interface">
            Revenir à l’apparence commune pour cette interface</button></p>` : ''}
        </div>
        <div class="bloc" style="margin:0">
          <div class="bloc-entete"><h2>2. Aperçu (avant validation)</h2>
            <div class="a-droite"><button type="button" class="secondaire petit" id="fermer-apercu">Fermer l’aperçu</button></div>
          </div>
          <p class="aide" style="margin-top:0">Cet aperçu utilise <strong>vos valeurs en cours de saisie</strong>, pas
            celles qui sont en service. Votre application reste inchangée tant que vous n’avez pas appliqué.</p>
          <div id="apercu-apparence" aria-live="polite">${apercuHtml()}</div>
          <p id="diagnostic-apparence" class="aide" style="margin:10px 0 0"></p>
        </div>
      </div>`;

    document.getElementById('choix-interface').addEventListener('change', (e) => {
      if (modifie && !window.confirm('Des réglages ne sont pas appliqués. Les abandonner ?')) {
        e.target.value = choix; return;
      }
      choix = e.target.value;
      brouillon = { couleurs: {}, formes: {} };
      modifie = false;
      rendre();
    });

    // Couleurs : la pastille et le code hexadécimal se suivent, l'aperçu suit les deux.
    document.querySelectorAll('[data-couleur]').forEach((champ) => {
      champ.addEventListener('input', () => {
        const nom = champ.dataset.couleur;
        const code = document.querySelector(`[data-hex="${nom}"]`);
        if (code) code.value = champ.value;
        brouillon.couleurs[nom] = champ.value;
        modifie = true;
        rafraichirApercu();
      });
    });
    document.querySelectorAll('[data-hex]').forEach((champ) => {
      champ.addEventListener('input', () => {
        const nom = champ.dataset.hex;
        if (!estHex(champ.value)) return;   // on attend un code complet : on ne colore pas au hasard
        const past = document.querySelector(`[data-couleur="${nom}"]`);
        if (past) past.value = champ.value;
        brouillon.couleurs[nom] = champ.value;
        modifie = true;
        rafraichirApercu();
      });
    });
    document.querySelectorAll('[data-forme]').forEach((champ) => {
      champ.addEventListener('change', () => {
        brouillon.formes[champ.dataset.forme] = champ.value;
        modifie = true;
        rafraichirApercu();
      });
    });

    document.getElementById('fermer-apercu')?.addEventListener('click', () => {
      const zone = document.getElementById('apercu-apparence');
      if (!zone) return;
      zone.hidden = !zone.hidden;
      document.getElementById('fermer-apercu').textContent = zone.hidden ? 'Rouvrir l’aperçu' : 'Fermer l’aperçu';
    });

    document.getElementById('annuler-apparence').addEventListener('click', () => {
      brouillon = { couleurs: {}, formes: {} };
      modifie = false;
      rendre();
      message('Aperçu annulé : rien n’a été enregistré, l’apparence en service est rétablie.', 'succes');
    });

    document.getElementById('appliquer-interface')?.addEventListener('click', () => appliquer('interface'));
    document.getElementById('appliquer-toutes').addEventListener('click', () => appliquer('toutes'));

    document.getElementById('retablir-interface')?.addEventListener('click', async () => {
      const confirm = await UI.confirmer({
        titre: 'Revenir à l’apparence commune ?',
        texte: `Les réglages propres à « ${actuelle.titre} » seront retirés : cette interface reprendra les `
          + 'couleurs et les formes communes. Les autres interfaces ne changent pas.',
        libelle: 'Rétablir', danger: false,
      });
      if (!confirm) return;
      try {
        await API.delete(`/api/admin/apparence/${choix}`);
        if (window.CHARTE) await window.CHARTE.charger();
        await recharger();
        message('Cette interface reprend l’apparence commune.', 'succes');
      } catch (erreur) {
        message(erreur.message, 'erreur');
      }
    });

    rafraichirApercu();
  }

  function rafraichirApercu() {
    const zone = document.getElementById('apercu-apparence');
    if (zone) zone.innerHTML = apercuHtml();
    const diag = document.getElementById('diagnostic-apparence');
    if (!diag) return;
    const soucis = diagnostic();
    diag.innerHTML = soucis.length
      ? `<strong style="color:var(--md-attente,#B45309)">Le serveur refusera :</strong> ${soucis.join(' · ')}.`
      : '<strong style="color:var(--md-succes,#0F766E)">Lisible.</strong> Les contrastes sont vérifiés avant l’envoi.';
  }

  /** Application réelle. Confirmation explicite : le PDG sait toujours ce qu'il déclenche. */
  async function appliquer(portee) {
    const restant = Object.keys(brouillon.couleurs).length + Object.keys(brouillon.formes).length;
    if (!restant) { message('Aucune modification à appliquer : changez d’abord un réglage.', 'info'); return; }
    const titre = portee === 'toutes'
      ? 'Appliquer à toute l’application ?'
      : `Appliquer à l’interface « ${choix} » ?`;
    const texte = portee === 'toutes'
      ? 'Les couleurs et formes choisies deviendront celles de TOUTES les interfaces (connexion, client, '
        + 'inscription, administration, marchand, équipe). Les réglages propres à une interface sont remplacés.'
      : 'Seule cette interface change. Les autres gardent leur apparence actuelle.';
    const confirme = await UI.confirmer({ titre, texte, libelle: 'Appliquer', danger: false });
    if (!confirme) return;

    const bouton = document.getElementById(portee === 'toutes' ? 'appliquer-toutes' : 'appliquer-interface');
    if (bouton) bouton.disabled = true;
    try {
      const resultat = await API.put(`/api/admin/apparence/${choix}`, {
        portee, changements: { ...brouillon.couleurs, ...brouillon.formes },
      });
      brouillon = { couleurs: {}, formes: {} };
      modifie = false;
      // La charte en service est relue TOUT DE SUITE : sans cela, le PDG appliquait un réglage et
      // ne voyait rien changer avant d'avoir rechargé la page — trompeur pour un écran de réglage.
      if (window.CHARTE) await window.CHARTE.charger();
      await recharger();
      // On ne dit pas « c'est fait » : on relit ce que le serveur a réellement gardé.
      const garde = resultat?.apparence?.couleurs?.accent_color;
      message(portee === 'toutes'
        ? `Appliqué à toute l’application. Le serveur a enregistré un accent ${garde}.`
        : `Appliqué à l’interface « ${choix} ». Le serveur a enregistré un accent ${garde}.`, 'succes');
    } catch (erreur) {
      message(erreur.message, 'erreur');
    } finally {
      if (bouton) bouton.disabled = false;
    }
  }

  async function recharger() {
    donnees = await API.get('/api/admin/apparence');
    rendre();
  }

  async function monterTailleClient() {
    const host = document.getElementById('taille-client');
    if (!host) return;
    try {
      const {values} = await API.get('/api/admin/settings');
      if (!host.isConnected) return;
      host.innerHTML = `<h2>Lisibilité de l’Interface Client</h2><form><label class="champ">Taille du texte
        <select name="taille"><option value="large">Grande (par défaut)</option><option value="extra_large">Très grande</option><option value="maximum">Maximale</option></select></label>
        <button type="submit" class="bouton principal">Enregistrer la taille</button><p role="status"></p></form>`;
      const form = host.querySelector('form'), status = form.querySelector('[role=status]');
      form.elements.taille.value = values['brand.client_text_size'] || 'large';
      form.onsubmit = async e => {
        e.preventDefault(); const button = form.querySelector('button'); button.disabled = true;
        try { await API.put('/api/admin/settings', {'brand.client_text_size':form.elements.taille.value});
          status.textContent='Taille enregistrée. Elle s’applique à la prochaine ouverture ou actualisation de la page client.'; }
        catch (error) { status.textContent=error.message; }
        finally { button.disabled=false; }
      };
    } catch (error) { host.textContent = error.message; }
  }

  async function vue(interfaceInitiale) {
    choix = interfaceInitiale === 'client' ? 'client' : 'global';
    brouillon = { couleurs: {}, formes: {} };
    modifie = false;
    document.getElementById('zone').innerHTML = `
      <div class="bloc">
        <div class="bloc-entete"><h2>Apparence de l’application</h2></div>
        <p class="aide" style="margin-top:0">Vous décidez des couleurs et des formes, interface par interface
          ou pour toute l’application. Un marchand ne peut pas remplacer ce que vous imposez : ses écrans
          reprennent vos valeurs. Rien n’est appliqué avant votre confirmation.</p>
      </div>
      ${choix === 'client' && window.Admin?.estAdministrateur() ? '<section class="bloc" id="taille-client"></section>' : ''}
      <div id="zone-apparence"></div>`;
    void monterTailleClient();
    try {
      await recharger();
    } catch (erreur) {
      document.getElementById('zone-apparence').innerHTML =
        `<div class="bloc"><div class="message visible erreur">${erreur.message}</div></div>`;
    }
  }

  return { vue };
})();
