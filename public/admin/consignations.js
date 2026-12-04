/* ============================================================================================
   SUPERVISION GLOBALE DES CONSIGNATIONS (Point 3C) — Administration Générale
   --------------------------------------------------------------------------------------------
   Vue multi-établissements réservée au PDG + réglage global « Autoriser le Retrait Partiel ».
   ============================================================================================ */

window.ConsignationsAdmin = (() => {
  'use strict';

  const { echapper, dateHeure, etat: badge, tableau, message } = UI;
  const zone = () => Admin.zone();

  async function vue() {
    zone().innerHTML = '<div class="bloc"><p class="chargement">Chargement des consignations…</p></div>';
    const [liste, settings] = await Promise.all([
      API.get('/api/admin/consignments'),
      API.get('/api/admin/settings'),
    ]);
    const retraitPartiel = Boolean(settings?.values?.['consignments.allow_partial_withdrawal']);

    zone().innerHTML = `
      <div class="bloc">
        <div class="bloc-entete"><h2>Politique Globale des Consignations</h2></div>
        <label class="interrupteur" style="display:flex;gap:10px;align-items:flex-start">
          <input type="checkbox" id="adm-csg-partiel" ${retraitPartiel ? 'checked' : ''}>
          <span><strong>Autoriser les Retraits Partiels de Consignation</strong><br>
            <small class="aide">Lorsqu’activé, un client peut retirer une partie de sa consignation : l’ancien code est immédiatement invalidé et un nouveau code unique est émis pour le solde restant.</small>
          </span>
        </label>
        <p class="message" id="msg-csg-admin" role="status"></p>
      </div>
      <div class="bloc">
        <div class="bloc-entete"><h2>Consignations Multi-Établissements (${liste.length})</h2></div>
        ${tableau([
          { titre: 'Référence', cle: 'consignment_ref', rendu: (c) => `<span class="mono">${echapper(c.consignment_ref)}</span>` },
          { titre: 'Établissement', cle: 'venue_name', rendu: (c) => `${echapper(c.venue_name)} (${echapper(c.city || '')})` },
          { titre: 'Client', cle: 'customer_name', rendu: (c) => `<strong>${echapper(c.customer_name)}</strong><br><span class="aide">${echapper(c.customer_whatsapp || '—')}</span>` },
          {
            titre: 'Solde Restant',
            cle: 'kind',
            rendu: (c) => c.kind === 'money'
              ? `${Number(c.remaining_amount).toLocaleString('fr-FR')} ${echapper(c.currency || 'XOF')}`
              : `${c.remaining_quantity} ${echapper(c.unit_label || '')} (${echapper(c.product_type || '')})`,
          },
          { titre: 'Statut', cle: 'status', rendu: (c) => badge(c.status) },
          { titre: 'Créée le', cle: 'created_at', rendu: (c) => dateHeure(c.created_at) },
        ], liste, { messageVide: 'Aucune consignation enregistrée sur la plateforme.' })}
      </div>`;

    document.getElementById('adm-csg-partiel').addEventListener('change', async (ev) => {
      try {
        await API.put('/api/admin/settings', { 'consignments.allow_partial_withdrawal': ev.target.checked });
        message(document.getElementById('msg-csg-admin'), 'Politique de retrait partiel enregistrée.', 'succes');
      } catch (e) {
        ev.target.checked = !ev.target.checked;
        message(document.getElementById('msg-csg-admin'), e.message, 'erreur');
      }
    });
  }

  return { vue };
})();
