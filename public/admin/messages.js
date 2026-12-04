/* ============================================================================================
   MESSAGES INTERNES EN TEMPS RÉEL (Point 1C) — Administration Générale (PDG & Gestionnaire)
   --------------------------------------------------------------------------------------------
   Respecte le périmètre serveur :
     • Le PDG voit tous les établissements, gestionnaires, marchands et fournisseurs ;
     • Le Gestionnaire voit uniquement le périmètre qui lui est attribué ;
     • Badge rouge dynamique mis à jour par SSE (/api/messages/events) sans rafraîchir la page.
   ============================================================================================ */

window.MessagesAdmin = (() => {
  'use strict';

  const { echapper, dateHeure, vide } = UI;
  const zone = () => Admin.zone();
  let flux = null;
  let nonLus = 0;
  const ecouteurs = new Set();

  function majBadge(n) {
    nonLus = Math.max(0, Number(n) || 0);
    const badgeNav = document.getElementById('badge-messages-admin');
    if (badgeNav) {
      badgeNav.textContent = nonLus > 99 ? '99+' : String(nonLus);
      badgeNav.hidden = nonLus === 0;
    }
    const pastilleHaut = document.getElementById('pastille-annonces');
    if (pastilleHaut) {
      pastilleHaut.textContent = nonLus > 99 ? '99+' : String(nonLus);
      pastilleHaut.hidden = nonLus === 0;
    }
    if (window.PUSH_BADGE) window.PUSH_BADGE.appliquerBadgeLocal(nonLus);
  }

  function demarrerFlux() {
    if (flux || !window.EventSource) return;
    try {
      flux = new EventSource('/api/messages/events', { withCredentials: true });
      flux.addEventListener('unread_count', (ev) => {
        try {
          const d = JSON.parse(ev.data || '{}');
          majBadge(d.unreadCount || 0);
          ecouteurs.forEach((fn) => fn());
        } catch (_) {}
      });
      flux.addEventListener('message_new', (ev) => {
        try {
          const d = JSON.parse(ev.data || '{}');
          if (d.unreadCount !== undefined) majBadge(d.unreadCount);
          ecouteurs.forEach((fn) => fn());
        } catch (_) {}
      });
    } catch (_) {}
  }

  async function vue() {
    demarrerFlux();
    const monId = Admin.etat?.moi?.id || '';
    let boite = 'inbox';
    let q = '';
    let filActif = null;
    let contacts = await API.get('/api/messages/contacts').catch(() => []);

    zone().innerHTML = `
      <div class="bloc">
        <div class="bloc-entete">
          <div>
            <h2>Messages Internes en Temps Réel</h2>
            <p class="aide">Échangez directement avec les Gestionnaires, Marchands, Équipes et Fournisseurs selon votre périmètre.</p>
          </div>
          <div class="a-droite">
            <button type="button" class="principal" id="adm-nouveau-msg">+ Nouveau Message</button>
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px">
          <button type="button" class="secondaire petit" data-adm-boite="inbox">Boîte de Réception</button>
          <button type="button" class="petit" data-adm-boite="sent">Messages Envoyés</button>
          <button type="button" class="petit" data-adm-boite="all">Tous les Fils</button>
          <input type="search" id="adm-msg-q" placeholder="Rechercher un message…" style="flex:1;min-width:200px">
        </div>
        <div id="adm-nouveau-panneau" hidden style="padding:14px;border:1px solid var(--bord);border-radius:12px;margin-bottom:14px"></div>
        <div class="duo" style="align-items:start">
          <div id="adm-liste-fils"><p class="chargement">Chargement…</p></div>
          <div id="adm-detail-fil">${vide('Sélectionnez une conversation pour lire et répondre.')}</div>
        </div>
      </div>`;

    const chargerFils = async () => {
      const col = document.getElementById('adm-liste-fils');
      if (!col) return;
      const params = new URLSearchParams({ box: boite });
      if (q) params.set('q', q);
      const res = await API.get(`/api/messages/threads?${params}`);
      majBadge(res.unreadCount || 0);
      const fils = res.threads || [];
      if (!fils.length) {
        col.innerHTML = vide('Aucun message dans cette boîte.');
        return;
      }
      col.innerHTML = fils.map((f) => `
        <article data-adm-fil="${echapper(f.id)}" style="cursor:pointer;padding:12px;border:1px solid ${f.id === filActif ? 'var(--accent)' : 'var(--bord)'};border-radius:10px;margin-bottom:8px">
          <div style="display:flex;justify-content:space-between;gap:8px">
            <strong>${echapper(f.subject)}</strong>
            ${f.unread_count > 0 ? `<span class="badge-demandes">${f.unread_count}</span>` : ''}
          </div>
          <div class="aide">${echapper((f.participants || []).filter((p) => String(p.user_id) !== String(monId)).map((p) => `${p.display_name} (${p.role_label})`).join(', '))}</div>
          <div class="aide" style="margin-top:4px">${echapper(f.last_body || '')} · ${dateHeure(f.last_message_at)}</div>
        </article>`).join('');
      col.querySelectorAll('[data-adm-fil]').forEach((el) => {
        el.addEventListener('click', () => ouvrirFil(el.dataset.admFil));
      });
    };

    const ouvrirFil = async (id) => {
      filActif = id;
      const col = document.getElementById('adm-detail-fil');
      if (!col) return;
      const d = await API.get(`/api/messages/threads/${encodeURIComponent(id)}`);
      majBadge(d.unreadCount || 0);
      chargerFils();
      col.innerHTML = `
        <div style="border:1px solid var(--bord);border-radius:12px;padding:14px">
          <h3 style="margin:0 0 8px">${echapper(d.thread.subject)}</h3>
          <div style="max-height:380px;overflow-y:auto;display:flex;flex-direction:column;gap:8px;margin-bottom:12px">
            ${(d.messages || []).map((m) => `<div style="padding:10px;border-radius:10px;border:1px solid var(--bord)">
              <div style="font-size:.8rem;font-weight:700">${echapper(m.sender_name)} (${echapper(m.sender_role_label)}) · ${dateHeure(m.created_at)}</div>
              <div style="margin-top:4px;white-space:pre-wrap">${echapper(m.body)}</div>
              ${String(m.sender_user_id) === String(monId) ? `<div class="aide" style="text-align:right">${m.delivery_status === 'lu' ? '✓✓ Lu' : '✓ Envoyé'}</div>` : ''}
            </div>`).join('')}
          </div>
          <form class="formulaire" id="adm-form-rep">
            <label class="champ"><span>Répondre</span><textarea id="adm-rep-body" rows="3" required></textarea></label>
            <button type="submit" class="principal">Envoyer la Réponse</button>
          </form>
        </div>`;
      document.getElementById('adm-form-rep').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const body = document.getElementById('adm-rep-body').value.trim();
        if (!body) return;
        await API.post(`/api/messages/threads/${encodeURIComponent(id)}/messages`, { body });
        await ouvrirFil(id);
      });
    };

    document.getElementById('adm-nouveau-msg').addEventListener('click', () => {
      const p = document.getElementById('adm-nouveau-panneau');
      p.hidden = !p.hidden;
      if (p.hidden) return;
      p.innerHTML = `
        <form class="formulaire" id="adm-form-nouveau">
          <label class="champ"><span>Destinataire(s)</span>
            <select id="adm-dest" multiple size="5" required>
              ${contacts.map((c) => `<option value="${echapper(c.id)}">${echapper(c.display_name)} — ${echapper(c.role_label)}${c.company_name ? ` (${echapper(c.company_name)})` : ''}</option>`).join('')}
            </select>
          </label>
          <label class="champ"><span>Objet</span><input id="adm-sujet" required maxlength="160" placeholder="Objet du message"></label>
          <label class="champ"><span>Message</span><textarea id="adm-corps" rows="3" required></textarea></label>
          <div style="display:flex;gap:8px">
            <button type="submit" class="principal">Envoyer</button>
            <button type="button" class="secondaire" id="adm-fermer-nv">Annuler</button>
          </div>
        </form>`;
      document.getElementById('adm-fermer-nv').onclick = () => { p.hidden = true; };
      document.getElementById('adm-form-nouveau').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const recipientIds = [...document.getElementById('adm-dest').selectedOptions].map((o) => o.value);
        const r = await API.post('/api/messages/threads', {
          recipientIds,
          subject: document.getElementById('adm-sujet').value.trim(),
          body: document.getElementById('adm-corps').value.trim(),
        });
        p.hidden = true;
        await chargerFils();
        if (r?.threadId) await ouvrirFil(r.threadId);
      });
    });

    zone().querySelectorAll('[data-adm-boite]').forEach((b) => {
      b.addEventListener('click', () => { boite = b.dataset.admBoite; chargerFils(); });
    });
    document.getElementById('adm-msg-q').addEventListener('input', (e) => { q = e.target.value.trim(); chargerFils(); });

    const majVue = () => {
      if (!document.getElementById('adm-liste-fils')) { ecouteurs.delete(majVue); return; }
      chargerFils();
    };
    ecouteurs.add(majVue);

    await chargerFils();
  }

  return { vue, demarrerFlux, majBadge };
})();
