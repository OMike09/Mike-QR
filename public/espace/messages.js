/* ============================================================================================
   MESSAGES INTERNES EN TEMPS RÉEL (Point 1C) — Espace Marchand & Personnel
   --------------------------------------------------------------------------------------------
   Remplace « Annonces et messages » par « Messages » :
     • Flux SSE temps réel (/api/messages/events) actif dès l'ouverture de la session ;
     • Badge rouge dynamique sans rafraîchissement sur le lien « Messages » du menu ;
     • Boîte de réception, Messages envoyés, Fils de discussion, Recherche, Filtre de contact ;
     • Envoi de pièces jointes (images compressées ou documents) ;
     • Statuts réels : Envoyé, Reçu, Lu + horodatage exact ;
     • Alerte visuelle et sonore configurable.
   ============================================================================================ */

window.MESSAGES_ESPACE = (() => {
  'use strict';

  const { echapper, dateHeure, message, chargement, vide, modale } = UI;

  const CLE_SON = 'md-messages-son';
  let sourceSse = null;
  let compteurNonLus = 0;
  let dejaAnnonces = new Set();
  const ecouteurs = new Set();
  let contactPreselectionne = null;

  const sonActif = () => localStorage.getItem(CLE_SON) !== 'non';
  const reglerSon = (actif) => localStorage.setItem(CLE_SON, actif ? 'oui' : 'non');

  function bipMessage() {
    if (!sonActif()) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = window.__mdAudio || (window.__mdAudio = new AudioCtx());
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(660, ctx.currentTime);
      osc.frequency.setValueAtTime(880, ctx.currentTime + 0.12);
      gain.gain.setValueAtTime(0.001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.11, ctx.currentTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.28);
      osc.connect(gain).connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.3);
    } catch (_) { /* silencieux */ }
  }

  function dessinerBadgeMenu(n) {
    compteurNonLus = Math.max(0, Number(n) || 0);
    document.querySelectorAll('#menu a[data-cle="messages"]').forEach((lien) => {
      let puce = lien.querySelector('.puce-nombre, .badge-annonces');
      if (compteurNonLus <= 0) {
        if (puce) puce.hidden = true;
        return;
      }
      if (!puce) {
        puce = document.createElement('span');
        puce.className = 'puce-nombre';
        lien.appendChild(puce);
      }
      puce.hidden = false;
      puce.textContent = compteurNonLus > 99 ? '99+' : String(compteurNonLus);
      puce.setAttribute('aria-label', `${compteurNonLus} message(s) non lu(s)`);
    });
    if (window.PUSH_BADGE) {
      const cmdNonTraitees = (Number(window.CIRCUIT?.etat?.compteurs?.nouvelle) || 0)
        + (Number(window.CIRCUIT?.etat?.compteurs?.acceptee) || 0);
      window.PUSH_BADGE.appliquerBadgeLocal(cmdNonTraitees + compteurNonLus);
    }
  }

  function demarrerFlux() {
    if (sourceSse || !window.EventSource) return;
    try {
      sourceSse = new EventSource('/api/messages/events', { withCredentials: true });
      sourceSse.addEventListener('unread_count', (ev) => {
        try {
          const d = JSON.parse(ev.data || '{}');
          dessinerBadgeMenu(d.unreadCount || 0);
          ecouteurs.forEach((fn) => fn({ type: 'unread', count: d.unreadCount || 0 }));
        } catch (_) {}
      });
      sourceSse.addEventListener('message_new', (ev) => {
        try {
          const d = JSON.parse(ev.data || '{}');
          if (d.unreadCount !== undefined) dessinerBadgeMenu(d.unreadCount);
          const msgId = d.message?.id;
          if (msgId && !dejaAnnonces.has(msgId)) {
            dejaAnnonces.add(msgId);
            bipMessage();
            message(`Nouveau message de ${d.message.sender_name || 'un contact'} : « ${d.subject || 'Discussion'} »`, 'info');
          }
          ecouteurs.forEach((fn) => fn({ type: 'new', payload: d }));
        } catch (_) {}
      });
      sourceSse.addEventListener('thread_read', (ev) => {
        try {
          const d = JSON.parse(ev.data || '{}');
          ecouteurs.forEach((fn) => fn({ type: 'read', payload: d }));
        } catch (_) {}
      });
      sourceSse.onerror = () => {
        // EventSource gère la reconnexion automatique ; on resynchronise le compteur au retour
        setTimeout(async () => {
          try {
            const d = await API.get('/api/messages/unread-count', { silencieux: true });
            dessinerBadgeMenu(d.unreadCount || 0);
          } catch (_) {}
        }, 4000);
      };
    } catch (_) { /* secours par chargement */ }
  }

  function lirePieceJointe(fichier) {
    return new Promise((resolve, reject) => {
      if (!fichier) return resolve(null);
      if (fichier.size > 4 * 1024 * 1024) {
        return reject(new Error('La pièce jointe dépasse 4 Mo. Choisissez un fichier plus léger.'));
      }
      if (/^image\/(png|jpeg|webp)$/.test(fichier.type) && API.compresser) {
        return API.compresser(fichier, { maxCote: 1280, qualite: 0.8 })
          .then((dataUrl) => resolve({ name: fichier.name, type: 'image/jpeg', size: dataUrl.length, dataUrl }))
          .catch(reject);
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Impossible de lire le fichier joint.'));
      reader.onload = () => resolve({
        name: fichier.name,
        type: fichier.type || 'application/octet-stream',
        size: fichier.size,
        dataUrl: String(reader.result),
      });
      reader.readAsDataURL(fichier);
    });
  }

  function statutMessage(m, monId) {
    if (String(m.sender_user_id) !== String(monId)) return '';
    if (m.delivery_status === 'lu') return '<span style="color:var(--accent);font-weight:700">✓✓ Lu</span>';
    if (m.delivery_status === 'recu') return '<span>✓✓ Reçu</span>';
    return '<span>✓ Envoyé</span>';
  }

  function ouvrirConversationAvec(userId) {
    contactPreselectionne = userId;
    window.location.hash = '#/messages';
  }

  async function vue(conteneur, etat) {
    demarrerFlux();
    const monId = etat.compte?.id || '';
    let boite = 'inbox';
    let recherche = '';
    let filtreContact = '';
    let filActifId = null;
    let contacts = [];
    let fils = [];

    conteneur.innerHTML = `
      <div class="entete-page">
        <div>
          <div class="fil">Communication Temps Réel</div>
          <h1>Messages</h1>
          <p class="petit-texte">Échangez instantanément avec l’Administration (PDG / Gestionnaire), votre Équipe et vos Fournisseurs rattachés.</p>
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
          <label class="interrupteur"><input type="checkbox" id="msg-son" ${sonActif() ? 'checked' : ''}><span>Alerte Sonore</span></label>
          <button class="bouton" type="button" id="nouveau-message">+ Nouveau Message</button>
        </div>
      </div>

      <div class="carte" style="margin-bottom:14px">
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:end">
          <div style="display:flex;gap:6px">
            <button class="bouton secondaire petit" type="button" data-boite="inbox" aria-pressed="true">Boîte de Réception</button>
            <button class="bouton discret petit" type="button" data-boite="sent">Messages Envoyés</button>
            <button class="bouton discret petit" type="button" data-boite="all">Tous les Fils</button>
          </div>
          <div class="champ" style="margin:0;flex:1;min-width:190px">
            <label for="msg-q" class="petit-texte">Rechercher</label>
            <input type="search" id="msg-q" placeholder="Objet, contenu, expéditeur…">
          </div>
          <div class="champ" style="margin:0;min-width:190px">
            <label for="msg-contact" class="petit-texte">Filtrer par Contact</label>
            <select id="msg-contact"><option value="">Tous les contacts</option></select>
          </div>
        </div>
      </div>

      <div class="deux-colonnes" style="align-items:start">
        <section class="carte" id="col-fils">${chargement('Chargement des conversations…')}</section>
        <section class="carte" id="col-detail">
          ${vide({ titre: 'Sélectionnez une Conversation', texte: 'Cliquez sur un fil à gauche pour lire les échanges et répondre en direct, ou créez un nouveau message.' })}
        </section>
      </div>`;

    conteneur.querySelector('#msg-son').addEventListener('change', (e) => {
      reglerSon(e.target.checked);
      message(e.target.checked ? 'Alerte sonore des messages activée.' : 'Alerte sonore désactivée.', 'info');
    });

    const chargerContacts = async () => {
      try {
        contacts = await API.get('/api/messages/contacts');
        const sel = conteneur.querySelector('#msg-contact');
        if (sel) {
          sel.innerHTML = '<option value="">Tous les contacts</option>' + contacts.map((c) =>
            `<option value="${echapper(c.id)}">${echapper(c.display_name)} (${echapper(c.role_label)}${c.company_name ? ` · ${echapper(c.company_name)}` : ''})</option>`
          ).join('');
        }
      } catch (_) {}
    };

    const chargerFils = async () => {
      const col = conteneur.querySelector('#col-fils');
      if (!col) return;
      try {
        const params = new URLSearchParams({ box: boite });
        if (recherche) params.set('q', recherche);
        if (filtreContact) params.set('contactId', filtreContact);
        const res = await API.get(`/api/messages/threads?${params}`);
        fils = res.threads || [];
        dessinerBadgeMenu(res.unreadCount || 0);

        if (!fils.length) {
          col.innerHTML = vide({
            titre: 'Aucun Message',
            texte: 'Aucune conversation ne correspond aux critères actuels.',
          });
          return;
        }

        col.innerHTML = `<div class="liste">${fils.map((f) => {
          const autres = (f.participants || []).filter((p) => String(p.user_id) !== String(monId));
          const noms = autres.map((p) => `${p.display_name} (${p.role_label})`).join(', ') || 'Moi-même';
          const actif = f.id === filActifId;
          return `<article class="ligne" data-fil="${echapper(f.id)}" style="cursor:pointer;padding:12px;border-radius:10px;border:1px solid ${actif ? 'var(--accent)' : 'var(--bord)'};background:${f.unread_count > 0 ? 'var(--accent-doux)' : 'transparent'};margin-bottom:8px">
            <div style="flex:1;min-width:0">
              <div style="display:flex;justify-content:space-between;gap:8px;align-items:center">
                <strong style="overflow-wrap:anywhere">${echapper(f.subject || 'Discussion')}</strong>
                ${f.unread_count > 0 ? `<span class="puce-nombre">${f.unread_count}</span>` : ''}
              </div>
              <div class="petit-texte" style="margin:3px 0">${echapper(noms)}</div>
              <div class="petit-texte" style="opacity:.85;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                ${f.last_sender_name ? `<strong>${echapper(f.last_sender_name)} :</strong> ` : ''}${echapper(f.last_body || '')}
              </div>
              <div class="petit-texte" style="margin-top:4px;font-size:.76rem">${dateHeure(f.last_message_at)}</div>
            </div>
          </article>`;
        }).join('')}</div>`;

        col.querySelectorAll('[data-fil]').forEach((el) => {
          el.addEventListener('click', () => ouvrirFil(el.dataset.fil));
        });
      } catch (err) {
        col.innerHTML = `<div class="message erreur">${echapper(err.message)}</div>`;
      }
    };

    const ouvrirFil = async (threadId) => {
      filActifId = threadId;
      const col = conteneur.querySelector('#col-detail');
      if (!col) return;
      col.innerHTML = chargement('Ouverture de la conversation…');
      try {
        const d = await API.get(`/api/messages/threads/${encodeURIComponent(threadId)}`);
        dessinerBadgeMenu(d.unreadCount || 0);
        chargerFils();

        const autres = (d.participants || []).filter((p) => String(p.user_id) !== String(monId));
        col.innerHTML = `
          <div style="border-bottom:1px solid var(--bord);padding-bottom:10px;margin-bottom:12px">
            <h2 style="margin:0 0 4px">${echapper(d.thread.subject)}</h2>
            <div class="petit-texte">Participants : ${echapper(autres.map((p) => `${p.display_name} (${p.role_label})`).join(', ') || 'Vous')}</div>
          </div>
          <div id="flux-messages" style="max-height:420px;overflow-y:auto;display:flex;flex-direction:column;gap:10px;padding-right:4px;margin-bottom:14px">
            ${(d.messages || []).map((m) => {
              const moi = String(m.sender_user_id) === String(monId);
              const pj = Array.isArray(m.attachments) ? m.attachments : [];
              return `<div style="align-self:${moi ? 'flex-end' : 'flex-start'};max-width:86%;padding:10px 13px;border-radius:12px;border:1px solid var(--bord);background:${moi ? 'var(--accent-doux)' : 'var(--carte-2)'}">
                <div class="petit-texte" style="font-weight:700;margin-bottom:4px">${echapper(m.sender_name)} · <span style="font-weight:400">${echapper(m.sender_role_label)}</span></div>
                <div style="white-space:pre-wrap;overflow-wrap:anywhere">${echapper(m.body)}</div>
                ${pj.map((a) => (String(a.type || '').startsWith('image/')
                  ? `<div style="margin-top:8px"><img src="${echapper(a.dataUrl)}" alt="${echapper(a.name)}" style="max-width:220px;border-radius:8px;border:1px solid var(--bord)"></div>`
                  : `<div style="margin-top:6px"><a href="${echapper(a.dataUrl)}" download="${echapper(a.name)}" class="bouton secondaire petit">📎 ${echapper(a.name)}</a></div>`)).join('')}
                <div class="petit-texte" style="margin-top:6px;font-size:.75rem;display:flex;gap:10px;justify-content:flex-end">
                  <span>${dateHeure(m.created_at)}</span>
                  ${statutMessage(m, monId)}
                </div>
              </div>`;
            }).join('')}
          </div>
          <form id="form-reponse">
            <div class="champ">
              <label for="rep-texte">Votre Réponse</label>
              <textarea id="rep-texte" rows="3" maxlength="4000" placeholder="Écrivez votre réponse…"></textarea>
            </div>
            <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
              <input type="file" id="rep-fichier" accept="image/png,image/jpeg,image/webp,.pdf,.txt,.csv" style="max-width:240px">
              <button class="bouton" type="submit" id="btn-repondre">Envoyer la Réponse</button>
            </div>
          </form>`;

        const zoneScroll = col.querySelector('#flux-messages');
        if (zoneScroll) zoneScroll.scrollTop = zoneScroll.scrollHeight;

        col.querySelector('#form-reponse').addEventListener('submit', async (ev) => {
          ev.preventDefault();
          const texte = col.querySelector('#rep-texte').value.trim();
          const fichier = col.querySelector('#rep-fichier').files?.[0] || null;
          if (!texte && !fichier) {
            message('Saisissez un message ou choisissez une pièce jointe.', 'erreur');
            return;
          }
          const btn = col.querySelector('#btn-repondre');
          btn.disabled = true;
          try {
            const pj = fichier ? await lirePieceJointe(fichier) : null;
            await API.post(`/api/messages/threads/${encodeURIComponent(threadId)}/messages`, {
              body: texte,
              attachments: pj ? [pj] : [],
            });
            await ouvrirFil(threadId);
          } catch (err) {
            message(err.message, 'erreur');
            btn.disabled = false;
          }
        });
      } catch (err) {
        col.innerHTML = `<div class="message erreur">${echapper(err.message)}</div>`;
      }
    };

    const modaleNouveauMessage = (preselectId = '') => {
      const { dialogue } = modale({
        titre: 'Nouveau Message',
        taille: '580px',
        corps: `
          <div class="champ">
            <label for="nm-dest">Destinataire(s) Autorisé(s)</label>
            <select id="nm-dest" multiple size="5" style="min-height:120px">
              ${contacts.map((c) => `<option value="${echapper(c.id)}" ${String(c.id) === String(preselectId) ? 'selected' : ''}>${echapper(c.display_name)} — ${echapper(c.role_label)}${c.company_name ? ` (${echapper(c.company_name)})` : ''}</option>`).join('')}
            </select>
            <span class="aide">Maintenez Ctrl (ou Cmd) pour sélectionner plusieurs destinataires.</span>
          </div>
          <div class="champ">
            <label for="nm-sujet">Objet</label>
            <input type="text" id="nm-sujet" maxlength="160" placeholder="Ex. Commande de réapprovisionnement, Consigne de service…">
          </div>
          <div class="champ">
            <label for="nm-corps">Message</label>
            <textarea id="nm-corps" rows="4" maxlength="4000" placeholder="Votre message…"></textarea>
          </div>
          <div class="champ">
            <label for="nm-pj">Pièce Jointe (Image ou Document, facultatif)</label>
            <input type="file" id="nm-pj" accept="image/png,image/jpeg,image/webp,.pdf,.txt,.csv">
          </div>
          <div class="message erreur" id="nm-err" hidden></div>`,
        actions: [
          { cle: 'annuler', libelle: 'Annuler', classe: 'secondaire', auClic: ({ fermer }) => fermer() },
          {
            cle: 'envoyer',
            libelle: 'Envoyer le Message',
            auClic: async ({ dialogue: d, fermer }) => {
              const err = d.querySelector('#nm-err');
              err.hidden = true;
              const recipientIds = [...d.querySelector('#nm-dest').selectedOptions].map((o) => o.value);
              const subject = d.querySelector('#nm-sujet').value.trim() || 'Nouveau Message';
              const body = d.querySelector('#nm-corps').value.trim();
              const fichier = d.querySelector('#nm-pj').files?.[0] || null;
              if (!recipientIds.length) {
                err.textContent = 'Choisissez au moins un destinataire.'; err.hidden = false; return;
              }
              if (!body && !fichier) {
                err.textContent = 'Écrivez un message ou joignez un fichier.'; err.hidden = false; return;
              }
              try {
                const pj = fichier ? await lirePieceJointe(fichier) : null;
                const cree = await API.post('/api/messages/threads', {
                  recipientIds,
                  subject,
                  body,
                  attachments: pj ? [pj] : [],
                });
                fermer();
                message('Message envoyé avec succès.', 'succes');
                await chargerFils();
                if (cree?.threadId) await ouvrirFil(cree.threadId);
              } catch (e) {
                err.textContent = e.message; err.hidden = false;
              }
            },
          },
        ],
      });
      return dialogue;
    };

    conteneur.querySelectorAll('[data-boite]').forEach((btn) => {
      btn.addEventListener('click', () => {
        boite = btn.dataset.boite;
        conteneur.querySelectorAll('[data-boite]').forEach((b) => {
          const actif = b.dataset.boite === boite;
          b.className = `bouton ${actif ? 'secondaire' : 'discret'} petit`;
          b.setAttribute('aria-pressed', String(actif));
        });
        chargerFils();
      });
    });

    conteneur.querySelector('#msg-q').addEventListener('input', (e) => {
      recherche = e.target.value.trim();
      chargerFils();
    });
    conteneur.querySelector('#msg-contact').addEventListener('change', (e) => {
      filtreContact = e.target.value;
      chargerFils();
    });
    conteneur.querySelector('#nouveau-message').addEventListener('click', () => modaleNouveauMessage());

    const EcouteurTempsReel = (ev) => {
      if (!document.body.contains(conteneur)) {
        ecouteurs.delete(EcouteurTempsReel);
        return;
      }
      chargerFils();
      if (filActifId && (ev.type === 'new' || ev.type === 'read')) {
        if (!ev.payload?.threadId || ev.payload.threadId === filActifId) {
          ouvrirFil(filActifId);
        }
      }
    };
    ecouteurs.add(EcouteurTempsReel);

    await chargerContacts();
    await chargerFils();

    if (contactPreselectionne) {
      const id = contactPreselectionne;
      contactPreselectionne = null;
      modaleNouveauMessage(id);
    }
  }

  return {
    vue,
    demarrerFlux,
    dessinerBadgeMenu,
    ouvrirConversationAvec,
    nonLus: () => compteurNonLus,
  };
})();
