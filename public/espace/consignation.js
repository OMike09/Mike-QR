/* ============================================================================================
   CONSIGNATIONS PAR CODE UNIQUE (Point 3 — Reconstruction Complète)
   --------------------------------------------------------------------------------------------
   Deux modes sécurisés :
     1. Consignation de Produits / Boissons (nom client, WhatsApp, produit, quantité, unité, note) ;
     2. Consignation d'Argent (nom client, WhatsApp, montant, devise, note).
   Fonctionnalités :
     • Code de retrait unique haché côté serveur (affiché une seule fois à la création ou au renouvellement) ;
     • Copie en un clic, QR Code local, lien officiel WhatsApp prérempli, partage système, impression de reçu ;
     • Section « Retirer une Consignation » : vérification du code → retrait total (invalidation définitive)
       ou retrait partiel (si autorisé par le PDG, émettant immédiatement un nouveau code unique).
   ============================================================================================ */

window.CONSIGNATION = (() => {
  'use strict';

  const { echapper, fcfa, dateHeure, message, chargement, vide, modale, demanderMotif } = UI;

  const STATUTS = {
    active: { libelle: 'Active', classe: 'actif' },
    partial: { libelle: 'Retrait Partiel', classe: 'attente' },
    redeemed: { libelle: 'Retirée / Clôturée', classe: '' },
    expired: { libelle: 'Expirée', classe: 'inactif' },
    cancelled: { libelle: 'Annulée', classe: 'inactif' },
  };

  function afficherModaleCodeUnique({ titre = 'Code Unique de Consignation', consignment, withdrawalCode, whatsappUrl, shareText, nomEtab }) {
    const resume = consignment.kind === 'money'
      ? `${Number(consignment.remaining_amount).toLocaleString('fr-FR')} ${consignment.currency || 'XOF'}`
      : `${consignment.remaining_quantity} ${consignment.unit_label || 'bouteille(s)'} — ${consignment.product_type || ''}`;

    const { dialogue } = modale({
      titre,
      taille: '540px',
      corps: `
        <div class="message avertissement" style="margin-bottom:12px">
          <strong>Important :</strong> remettez ce code unique au client maintenant. Pour sa sécurité, le code n’est stocké que sous forme chiffrée et ne pourra plus être relu en clair.
        </div>
        <div style="text-align:center;padding:16px;border:2px dashed var(--accent);border-radius:14px;background:var(--carte-2);margin-bottom:14px">
          <div class="petit-texte">Référence dossier : <strong>${echapper(consignment.consignment_ref)}</strong></div>
          <div class="mono" id="code-unique-valeur" style="font-size:1.75rem;font-weight:800;letter-spacing:.08em;color:var(--accent);margin:8px 0">${echapper(withdrawalCode)}</div>
          <div style="font-weight:600">${echapper(consignment.customer_name)} · ${echapper(resume)}</div>
          <div id="qr-consignation" style="margin:12px auto 4px;display:inline-block;padding:10px;background:#fff;border-radius:10px"></div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center">
          <button class="bouton" type="button" id="copier-code-csg">📋 Copier le Code</button>
          ${whatsappUrl ? `<a class="bouton secondaire" href="${echapper(whatsappUrl)}" target="_blank" rel="noopener">💬 Ouvrir WhatsApp (Prérempli)</a>` : ''}
          <button class="bouton secondaire" type="button" id="partager-code-csg">📤 Partager</button>
          <button class="bouton discret" type="button" id="imprimer-recu-csg">🖨 Imprimer le Reçu</button>
        </div>`,
      actions: [{ cle: 'fermer', libelle: 'J’ai transmis le code au client', classe: 'secondaire', auClic: ({ fermer }) => fermer() }],
    });

    // Génération locale du QR Code si l'encodeur embarqué est présent
    try {
      const conteneurQr = dialogue.querySelector('#qr-consignation');
      if (conteneurQr && window.QRCode && typeof window.QRCode.svg === 'function') {
        conteneurQr.innerHTML = window.QRCode.svg(withdrawalCode, { module: 4, marge: 2 });
      } else if (conteneurQr) {
        conteneurQr.hidden = true;
      }
    } catch (_) {
      const c = dialogue.querySelector('#qr-consignation');
      if (c) c.hidden = true;
    }

    dialogue.querySelector('#copier-code-csg')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(withdrawalCode);
        message('Code unique copié dans le presse-papiers.', 'succes');
      } catch (_) {
        message(`Code : ${withdrawalCode}`, 'info');
      }
    });

    dialogue.querySelector('#partager-code-csg')?.addEventListener('click', async () => {
      const texte = shareText || `${nomEtab || 'MikeDigital'} — Consignation ${consignment.consignment_ref}\nSolde : ${resume}\nCode de retrait : ${withdrawalCode}`;
      if (navigator.share) {
        try { await navigator.share({ title: `Consignation ${consignment.consignment_ref}`, text: texte }); return; } catch (_) {}
      }
      try {
        await navigator.clipboard.writeText(texte);
        message('Récapitulatif complet copié pour envoi au client.', 'succes');
      } catch (_) {}
    });

    dialogue.querySelector('#imprimer-recu-csg')?.addEventListener('click', () => {
      const w = window.open('', '_blank', 'width=420,height=600');
      if (!w) return;
      w.document.write(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Reçu ${echapper(consignment.consignment_ref)}</title>
        <style>body{font-family:system-ui,sans-serif;padding:20px;max-width:360px;margin:auto}h1{font-size:18px;margin:0 0 4px}.code{font-family:monospace;font-size:24px;font-weight:800;padding:12px;border:2px dashed #111;text-align:center;margin:14px 0}</style></head>
        <body><h1>${echapper(nomEtab || 'Établissement')}</h1><div>Reçu de Consignation · ${echapper(consignment.consignment_ref)}</div><hr>
        <p><strong>Client :</strong> ${echapper(consignment.customer_name)}<br>
        <strong>WhatsApp :</strong> ${echapper(consignment.customer_whatsapp || '—')}<br>
        <strong>Objet consigné :</strong> ${echapper(resume)}<br>
        <strong>Date :</strong> ${dateHeure(consignment.created_at || new Date().toISOString())}</p>
        <div class="code">${echapper(withdrawalCode)}</div>
        <p style="font-size:12px">Présentez ce code unique lors du retrait. Ne le communiquez à personne d’autre.</p>
        <script>window.print();<\/script></body></html>`);
      w.document.close();
    });
  }

  async function vue(conteneur, etat) {
    const venueId = etat.etablissement?.id;
    if (!venueId) {
      conteneur.innerHTML = '<div class="message avertissement">Aucun établissement rattaché.</div>';
      return;
    }

    let onglet = 'actives';
    let donnees = null;

    const charger = async () => {
      conteneur.innerHTML = chargement('Chargement des consignations…');
      try {
        donnees = await API.get(`/api/venues/${venueId}/consignments`);
        dessiner();
      } catch (err) {
        conteneur.innerHTML = `<div class="message erreur">${echapper(err.message)}</div>`;
      }
    };

    const dessiner = () => {
      const kpi = donnees.kpis || {};
      const liste = donnees.consignments || [];
      const retraits = donnees.withdrawals || [];
      const retraitPartielAutorise = Boolean(donnees.allowPartialWithdrawal);

      conteneur.innerHTML = `
        <div class="entete-page">
          <div>
            <div class="fil">${echapper(etat.etablissement?.name || '')}</div>
            <h1>Consignations par Code Unique</h1>
            <p class="petit-texte">Enregistrez des boissons/produits ou un dépôt d’argent avec remise immédiate d’un code unique sécurisé.</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="bouton" type="button" id="btn-nouvelle-csg">+ Nouvelle Consignation</button>
            <button class="bouton secondaire" type="button" id="btn-retirer-csg">🔑 Retirer une Consignation</button>
          </div>
        </div>

        <div class="indicatifs">
          <div class="indicatif"><div class="valeur">${kpi.open_count || 0}</div><div class="libelle">Dossiers Actifs</div></div>
          <div class="indicatif"><div class="valeur">${kpi.remaining_units || 0}</div><div class="libelle">Unités Consignées Restantes</div></div>
          <div class="indicatif"><div class="valeur">${fcfa(kpi.remaining_xof || 0)}</div><div class="libelle">Montants Consignés (FCFA)</div></div>
          <div class="indicatif"><div class="valeur">${kpi.redeemed_count || 0}</div><div class="libelle">Consignations Retirées</div></div>
        </div>

        <div class="carte" style="margin-bottom:14px">
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="bouton ${onglet === 'actives' ? 'secondaire' : 'discret'} petit" type="button" data-onglet="actives">Dossiers en Cours &amp; Historique</button>
            <button class="bouton ${onglet === 'retraits' ? 'secondaire' : 'discret'} petit" type="button" data-onglet="retraits">Journal des Retraits (${retraits.length})</button>
          </div>
        </div>

        <div class="carte" id="zone-csg">
          ${onglet === 'actives' ? renduListe(liste) : renduRetraits(retraits)}
        </div>`;

      conteneur.querySelectorAll('[data-onglet]').forEach((b) => {
        b.addEventListener('click', () => { onglet = b.dataset.onglet; dessiner(); });
      });

      conteneur.querySelector('#btn-nouvelle-csg').addEventListener('click', () => ouvrirCreation());
      conteneur.querySelector('#btn-retirer-csg').addEventListener('click', () => ouvrirRetrait(retraitPartielAutorise));

      conteneur.querySelectorAll('[data-annuler-csg]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const motif = await demanderMotif({
            titre: 'Annuler cette Consignation ?',
            texte: 'Le code de retrait sera définitivement invalidé et le motif restera inscrit au journal d’audit.',
            libelleConfirmation: 'Confirmer l’Annulation',
          });
          if (!motif) return;
          try {
            await API.post(`/api/venues/${venueId}/consignments/${btn.dataset.annulerCsg}/cancel`, { reason: motif });
            message('Consignation annulée et tracée.', 'succes');
            await charger();
          } catch (err) {
            message(err.message, 'erreur');
          }
        });
      });
    };

    const renduListe = (liste) => {
      if (!liste.length) {
        return vide({
          titre: 'Aucune Consignation Enregistrée',
          texte: 'Cliquez sur « + Nouvelle Consignation » pour consigner des boissons ou un montant pour un client.',
        });
      }
      return `<div class="tableau-defilant"><table class="tableau">
        <thead><tr><th>Réf.</th><th>Type</th><th>Client &amp; WhatsApp</th><th>Initial</th><th>Solde Restant</th><th>Statut</th><th>Créée par</th><th></th></tr></thead>
        <tbody>${liste.map((c) => {
          const st = STATUTS[c.status] || { libelle: c.status, classe: '' };
          const estArgent = c.kind === 'money';
          const initial = estArgent
            ? `${Number(c.initial_amount).toLocaleString('fr-FR')} ${echapper(c.currency || 'XOF')}`
            : `${c.initial_quantity} ${echapper(c.unit_label || 'unité(s)')} · ${echapper(c.product_type || '')}`;
          const restant = estArgent
            ? `${Number(c.remaining_amount).toLocaleString('fr-FR')} ${echapper(c.currency || 'XOF')}`
            : `${c.remaining_quantity} ${echapper(c.unit_label || 'unité(s)')}`;
          return `<tr>
            <td class="mono"><strong>${echapper(c.consignment_ref)}</strong><br><span class="petit-texte">${dateHeure(c.created_at)}</span></td>
            <td>${estArgent ? '💵 Argent' : '🍾 Produits'}</td>
            <td><strong>${echapper(c.customer_name)}</strong><br><span class="petit-texte">${echapper(c.customer_whatsapp || '—')}</span></td>
            <td>${initial}${c.note ? `<br><span class="petit-texte">« ${echapper(c.note)} »</span>` : ''}</td>
            <td><strong>${restant}</strong></td>
            <td><span class="etiquette ${st.classe}">${echapper(st.libelle)}</span></td>
            <td class="petit-texte">${echapper(c.created_by_name || '—')}</td>
            <td>${['active', 'partial'].includes(c.status) && etat.compte?.peut?.equipe
              ? `<button class="bouton discret petit" type="button" data-annuler-csg="${echapper(c.id)}">Annuler</button>` : ''}</td>
          </tr>`;
        }).join('')}</tbody>
      </table></div>`;
    };

    const renduRetraits = (retraits) => {
      if (!retraits.length) {
        return vide({ titre: 'Aucun Retrait Effectué', texte: 'Les retraits validés par code unique apparaissent ici avec le nom de l’agent et l’horodatage.' });
      }
      return `<div class="tableau-defilant"><table class="tableau">
        <thead><tr><th>Date</th><th>Dossier</th><th>Client</th><th>Retiré</th><th>Reste Après</th><th>Validé par</th></tr></thead>
        <tbody>${retraits.map((w) => {
          const estArgent = w.kind === 'money';
          return `<tr>
            <td>${dateHeure(w.created_at)}</td>
            <td class="mono">${echapper(w.consignment_ref)}</td>
            <td>${echapper(w.customer_name)}</td>
            <td><strong>${estArgent ? `${Number(w.withdrawn_amount).toLocaleString('fr-FR')} ${echapper(w.currency || 'XOF')}` : `${w.withdrawn_quantity} ${echapper(w.unit_label || '')}`}</strong></td>
            <td>${estArgent ? `${Number(w.remaining_amount_after).toLocaleString('fr-FR')} ${echapper(w.currency || 'XOF')}` : `${w.remaining_quantity_after} ${echapper(w.unit_label || '')}`}</td>
            <td>${echapper(w.processed_by_name || '—')}</td>
          </tr>`;
        }).join('')}</tbody>
      </table></div>`;
    };

    const ouvrirCreation = () => {
      const { dialogue } = modale({
        titre: 'Enregistrer une Nouvelle Consignation',
        taille: '580px',
        corps: `
          <div class="champ">
            <label for="csg-kind">Catégorie de Consignation</label>
            <select id="csg-kind">
              <option value="products">🍾 Consignation de Produits / Boissons</option>
              <option value="money">💵 Consignation d’Argent</option>
            </select>
          </div>
          <div class="grille-deux">
            <div class="champ"><label for="csg-nom">Nom du Client *</label><input type="text" id="csg-nom" required maxlength="120" placeholder="Ex. Kouassi Marc"></div>
            <div class="champ"><label for="csg-wa">Numéro WhatsApp du Client</label><input type="tel" id="csg-wa" maxlength="30" placeholder="Ex. +225 07 00 00 00 00"></div>
          </div>
          <div id="bloc-csg-produits">
            <div class="grille-deux">
              <div class="champ"><label for="csg-prod">Type de Boisson / Produit *</label><input type="text" id="csg-prod" maxlength="120" placeholder="Ex. Casier Beaufort, Whisky Chivas…"></div>
              <div class="champ"><label for="csg-qte">Quantité Consignée *</label><input type="number" id="csg-qte" min="1" step="1" value="1"></div>
            </div>
            <div class="grille-deux">
              <div class="champ"><label for="csg-unite">Unité</label><input type="text" id="csg-unite" value="bouteille(s)" maxlength="40"></div>
              <div class="champ"><label for="csg-desc">Description précise</label><input type="text" id="csg-desc" maxlength="200" placeholder="Bouteille entamée aux 2/3, casier complet…"></div>
            </div>
          </div>
          <div id="bloc-csg-argent" hidden>
            <div class="grille-deux">
              <div class="champ"><label for="csg-montant">Montant Consigné *</label><input type="number" id="csg-montant" min="100" step="50" placeholder="10000"></div>
              <div class="champ"><label for="csg-devise">Devise</label>
                <select id="csg-devise"><option value="XOF">FCFA (XOF)</option><option value="EUR">Euro (EUR)</option><option value="USD">Dollar (USD)</option></select></div>
            </div>
          </div>
          <div class="grille-deux">
            <div class="champ"><label for="csg-exp">Date d’Expiration (facultative)</label><input type="date" id="csg-exp"></div>
            <div class="champ"><label for="csg-note">Observation / Note</label><input type="text" id="csg-note" maxlength="300" placeholder="Table, repère…"></div>
          </div>
          <div class="message erreur" id="csg-err" hidden></div>`,
        actions: [
          { cle: 'annuler', libelle: 'Annuler', classe: 'secondaire', auClic: ({ fermer }) => fermer() },
          {
            cle: 'creer',
            libelle: 'Générer le Code Unique',
            auClic: async ({ dialogue: d, fermer }) => {
              const err = d.querySelector('#csg-err');
              err.hidden = true;
              const kind = d.querySelector('#csg-kind').value;
              const corps = {
                kind,
                customerName: d.querySelector('#csg-nom').value.trim(),
                customerWhatsapp: d.querySelector('#csg-wa').value.trim(),
                expiresAt: d.querySelector('#csg-exp').value || null,
                note: d.querySelector('#csg-note').value.trim(),
              };
              if (kind === 'products') {
                corps.productType = d.querySelector('#csg-prod').value.trim();
                corps.quantity = Number(d.querySelector('#csg-qte').value);
                corps.unitLabel = d.querySelector('#csg-unite').value.trim() || 'bouteille(s)';
                corps.description = d.querySelector('#csg-desc').value.trim();
              } else {
                corps.amount = Number(d.querySelector('#csg-montant').value);
                corps.currency = d.querySelector('#csg-devise').value;
              }
              try {
                const res = await API.post(`/api/venues/${venueId}/consignments`, corps);
                fermer();
                await charger();
                afficherModaleCodeUnique({
                  consignment: res.consignment,
                  withdrawalCode: res.withdrawalCode,
                  whatsappUrl: res.whatsappUrl,
                  shareText: res.shareText,
                  nomEtab: etat.etablissement?.name,
                });
              } catch (e) {
                err.textContent = e.message; err.hidden = false;
              }
            },
          },
        ],
      });

      const selKind = dialogue.querySelector('#csg-kind');
      selKind.addEventListener('change', () => {
        const argent = selKind.value === 'money';
        dialogue.querySelector('#bloc-csg-produits').hidden = argent;
        dialogue.querySelector('#bloc-csg-argent').hidden = !argent;
      });
    };

    const ouvrirRetrait = (retraitPartielAutorise) => {
      let verifie = null;
      const { dialogue } = modale({
        titre: 'Retirer une Consignation par Code Unique',
        taille: '560px',
        corps: `
          <div class="champ">
            <label for="ret-code">Saisir ou Coller le Code Unique du Client</label>
            <div style="display:flex;gap:8px">
              <input type="text" id="ret-code" class="mono" placeholder="CSG-XXXX-XXXX" style="flex:1;text-transform:uppercase;font-size:1.1rem">
              <button class="bouton secondaire" type="button" id="btn-verifier-code">Vérifier</button>
            </div>
          </div>
          <div id="ret-resultat"></div>
          <div class="message erreur" id="ret-err" hidden></div>`,
        actions: [
          { cle: 'fermer', libelle: 'Fermer', classe: 'secondaire', auClic: ({ fermer }) => fermer() },
          {
            cle: 'confirmer',
            libelle: 'Confirmer le Retrait',
            auClic: async ({ dialogue: d, fermer }) => {
              const err = d.querySelector('#ret-err');
              err.hidden = true;
              const code = d.querySelector('#ret-code').value.trim();
              if (!verifie || !code) {
                err.textContent = 'Vérifiez d’abord le code unique avant de confirmer le retrait.';
                err.hidden = false;
                return;
              }
              const corps = { code };
              const qteChamp = d.querySelector('#ret-qte-partielle');
              const mntChamp = d.querySelector('#ret-mnt-partiel');
              if (qteChamp) corps.withdrawQuantity = Number(qteChamp.value);
              if (mntChamp) corps.withdrawAmount = Number(mntChamp.value);
              const noteChamp = d.querySelector('#ret-note');
              if (noteChamp) corps.note = noteChamp.value.trim();

              try {
                const res = await API.post(`/api/venues/${venueId}/consignments/redeem`, corps);
                fermer();
                await charger();
                if (res.isPartial && res.newWithdrawalCode) {
                  message('Retrait partiel validé. Un NOUVEAU code unique a été émis pour le solde restant.', 'succes');
                  afficherModaleCodeUnique({
                    titre: 'Nouveau Code Unique (Solde Restant)',
                    consignment: res.consignment,
                    withdrawalCode: res.newWithdrawalCode,
                    whatsappUrl: res.whatsappUrl,
                    shareText: res.shareText,
                    nomEtab: etat.etablissement?.name,
                  });
                } else {
                  message('Retrait total confirmé ! Le code unique est désormais définitivement invalidé.', 'succes');
                }
              } catch (e) {
                err.textContent = e.message; err.hidden = false;
              }
            },
          },
        ],
      });

      dialogue.querySelector('#btn-verifier-code').addEventListener('click', async () => {
        const err = dialogue.querySelector('#ret-err');
        const zoneRes = dialogue.querySelector('#ret-resultat');
        err.hidden = true;
        zoneRes.innerHTML = '';
        const code = dialogue.querySelector('#ret-code').value.trim();
        if (!code) { err.textContent = 'Saisissez un code de retrait.'; err.hidden = false; return; }
        try {
          const d = await API.post(`/api/venues/${venueId}/consignments/verify-code`, { code });
          verifie = d.consignment;
          const estArgent = verifie.kind === 'money';
          zoneRes.innerHTML = `
            <div style="padding:12px;border:1px solid var(--accent);border-radius:12px;background:var(--accent-doux);margin-top:10px">
              <div><strong>✅ Code Valide — ${echapper(verifie.consignment_ref)}</strong></div>
              <div style="margin-top:4px">Client : <strong>${echapper(verifie.customer_name)}</strong> (${echapper(verifie.customer_whatsapp || 'sans WhatsApp')})</div>
              <div>Solde disponible : <strong>${estArgent
                ? `${Number(verifie.remaining_amount).toLocaleString('fr-FR')} ${echapper(verifie.currency || 'XOF')}`
                : `${verifie.remaining_quantity} ${echapper(verifie.unit_label || 'unité(s)')} — ${echapper(verifie.product_type || '')}`}</strong></div>
              ${retraitPartielAutorise ? `
                <div class="champ" style="margin-top:10px">
                  <label>${estArgent ? 'Montant à retirer maintenant' : 'Quantité à retirer maintenant'}</label>
                  ${estArgent
                    ? `<input type="number" id="ret-mnt-partiel" min="1" max="${verifie.remaining_amount}" value="${verifie.remaining_amount}">`
                    : `<input type="number" id="ret-qte-partielle" min="1" max="${verifie.remaining_quantity}" step="1" value="${verifie.remaining_quantity}">`}
                  <span class="aide">Si inférieur au total, l’ancien code sera invalidé et un nouveau code sera généré pour le reste.</span>
                </div>` : '<p class="petit-texte" style="margin:8px 0 0">Retrait intégral en une fois (politique de la plateforme).</p>'}
              <div class="champ" style="margin-top:8px">
                <label for="ret-note">Note de remise (facultative)</label>
                <input type="text" id="ret-note" maxlength="200" placeholder="Ex. Remis en main propre à Table 3">
              </div>
            </div>`;
        } catch (e) {
          verifie = null;
          err.textContent = e.message; err.hidden = false;
        }
      });
    };

    await charger();
  }

  return { vue };
})();
