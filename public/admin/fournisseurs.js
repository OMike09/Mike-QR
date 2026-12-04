/* ============================================================================================
   GESTION DES FOURNISSEURS (Point 5A) — Administration Générale
   --------------------------------------------------------------------------------------------
   CRUD complet relié à /api/admin/suppliers* :
     • Création de compte Fournisseur + profil entreprise (catégories, ville, zone) ;
     • Validation d'inscription, Suspension / Réactivation, Réinitialisation de mot de passe ;
     • Rattachement multi-établissements ;
     • Consultation du journal d'activité du fournisseur.
   ============================================================================================ */

window.FournisseursAdmin = (() => {
  'use strict';

  const { echapper, dateHeure, etat: badge, tableau, message, confirmer } = UI;
  const zone = () => Admin.zone();

  async function vue() {
    zone().innerHTML = '<div class="bloc"><p class="chargement">Chargement des fournisseurs…</p></div>';
    const [fournisseurs, marchands] = await Promise.all([
      API.get('/api/admin/suppliers'),
      API.get('/api/admin/merchants').catch(() => []),
    ]);

    zone().innerHTML = `
      <div class="bloc">
        <div class="bloc-entete">
          <div>
            <h2>Fournisseurs Partenaires</h2>
            <p class="aide">Créez, validez, suspendez et rattachez les fournisseurs à un ou plusieurs établissements.</p>
          </div>
          <div class="a-droite">
            <button type="button" class="principal" id="btn-creer-fournisseur">+ Créer un Fournisseur</button>
          </div>
        </div>
        <div id="panneau-fournisseur" hidden style="margin:14px 0;padding:16px;border:1px solid var(--bord);border-radius:12px"></div>
        ${tableau([
          {
            titre: 'Entreprise & Contact',
            cle: 'company_name',
            rendu: (s) => `<strong>${echapper(s.company_name)}</strong><br><span class="aide">${echapper(s.contact_name || s.display_name)} · <span class="mono">${echapper(s.username || '—')}</span></span>`,
          },
          { titre: 'Ville / Zone', cle: 'city', rendu: (s) => `${echapper(s.city || '—')}${s.zone ? ` · ${echapper(s.zone)}` : ''}` },
          { titre: 'Téléphone', cle: 'phone', rendu: (s) => echapper(s.phone || '—') },
          {
            titre: 'Établissements Rattachés',
            cle: 'venues',
            rendu: (s) => (s.venues || []).length
              ? (s.venues || []).map((v) => `<span class="etat actif" style="margin:2px">${echapper(v.venue_name)}</span>`).join(' ')
              : '<span class="aide">Aucun rattachement</span>',
          },
          { titre: 'Statut', cle: 'status', rendu: (s) => badge(s.status) },
          {
            titre: 'Actions',
            cle: 'id',
            rendu: (s) => `<div style="display:flex;gap:6px;flex-wrap:wrap">
              <button type="button" class="secondaire petit" data-rattacher="${echapper(s.id)}">Établissements</button>
              <button type="button" class="secondaire petit" data-statut-fourn="${echapper(s.id)}" data-actuel="${echapper(s.status)}">${s.status === 'active' ? 'Suspendre' : 'Activer / Valider'}</button>
              <button type="button" class="secondaire petit" data-reset-fourn="${echapper(s.id)}">Réinitialiser Accès</button>
              <button type="button" class="petit" data-activite-fourn="${echapper(s.id)}">Activité</button>
            </div>`,
          },
        ], fournisseurs, { messageVide: 'Aucun fournisseur enregistré pour le moment.' })}
      </div>`;

    document.getElementById('btn-creer-fournisseur').addEventListener('click', () => ouvrirCreation(marchands));

    zone().querySelectorAll('[data-rattacher]').forEach((btn) => {
      const s = fournisseurs.find((x) => String(x.id) === String(btn.dataset.rattacher));
      if (s) btn.addEventListener('click', () => ouvrirRattachement(s, marchands));
    });

    zone().querySelectorAll('[data-statut-fourn]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const actuel = btn.dataset.actuel;
        const cible = actuel === 'active' ? 'suspended' : 'active';
        const accord = await confirmer({
          titre: cible === 'suspended' ? 'Suspendre ce Fournisseur ?' : 'Activer / Valider ce Fournisseur ?',
          texte: cible === 'suspended'
            ? 'Ses sessions ouvertes seront fermées immédiatement.'
            : 'Le fournisseur pourra se connecter à son Espace Fournisseur dédié.',
          libelle: cible === 'suspended' ? 'Suspendre' : 'Valider',
          motif: cible === 'suspended',
          danger: cible === 'suspended',
        });
        if (!accord) return;
        try {
          await API.post(`/api/admin/suppliers/${btn.dataset.statutFourn}/status`, { status: cible, reason: accord.motif || '' });
          await vue();
        } catch (e) { alert(e.message); }
      });
    });

    zone().querySelectorAll('[data-reset-fourn]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const accord = await confirmer({
          titre: 'Réinitialiser le Mot de Passe ?',
          texte: 'Un mot de passe provisoire sera généré et toutes ses sessions actuelles seront révoquées.',
          libelle: 'Réinitialiser',
          danger: true,
        });
        if (!accord) return;
        try {
          const r = await API.post(`/api/admin/suppliers/${btn.dataset.resetFourn}/reset-access`, {});
          alert(`Mot de passe provisoire généré :\n\n${r.temporaryPassword}\n\nTransmettez-le au fournisseur (changement imposé à la connexion).`);
        } catch (e) { alert(e.message); }
      });
    });

    zone().querySelectorAll('[data-activite-fourn]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          const logs = await API.get(`/api/admin/suppliers/${btn.dataset.activiteFourn}/activity`);
          const panneau = document.getElementById('panneau-fournisseur');
          panneau.hidden = false;
          panneau.innerHTML = `
            <div class="bloc-entete"><h3>Historique d’Activité du Fournisseur</h3>
              <button type="button" class="secondaire petit" id="fermer-panneau-f">Fermer</button></div>
            ${tableau([
              { titre: 'Date', cle: 'occurred_at', rendu: (l) => dateHeure(l.occurred_at) },
              { titre: 'Action', cle: 'action' },
              { titre: 'Résumé', cle: 'summary' },
            ], logs, { messageVide: 'Aucune activité enregistrée.' })}`;
          document.getElementById('fermer-panneau-f').onclick = () => { panneau.hidden = true; };
        } catch (e) { alert(e.message); }
      });
    });
  }

  function ouvrirCreation(marchands) {
    const panneau = document.getElementById('panneau-fournisseur');
    panneau.hidden = false;
    panneau.innerHTML = `
      <div class="bloc-entete"><h3>Créer un Compte Fournisseur</h3>
        <button type="button" class="secondaire petit" id="annuler-fourn">Annuler</button></div>
      <form class="formulaire" id="form-creer-fournisseur">
        <div class="duo">
          <label class="champ"><span>Nom de l’Entreprise *</span><input name="companyName" required maxlength="120" placeholder="Ex. Dépôt Boissons Bouaké Distribution"></label>
          <label class="champ"><span>Nom du Responsable *</span><input name="contactName" required maxlength="120" placeholder="Ex. Koné Ibrahim"></label>
        </div>
        <div class="duo">
          <label class="champ"><span>Identifiant de Connexion *</span><input name="username" required maxlength="50" placeholder="fournisseur.nord"></label>
          <label class="champ"><span>Téléphone</span><input name="phone" maxlength="30" placeholder="+225 07 00 00 00 00"></label>
        </div>
        <div class="duo">
          <label class="champ"><span>Ville</span><input name="city" value="Bouaké" maxlength="80"></label>
          <label class="champ"><span>Zone de Livraison</span><input name="zone" value="Vallée du Bandama" maxlength="100"></label>
        </div>
        <label class="champ"><span>Établissements à Rattacher dès la Création</span>
          <select name="venueIds" multiple size="4">
            ${(marchands || []).map((v) => `<option value="${echapper(v.id)}">${echapper(v.name)} (${echapper(v.city || '')})</option>`).join('')}
          </select>
        </label>
        <p class="message" id="msg-creer-fourn" role="alert"></p>
        <div><button type="submit" class="principal">Créer le Fournisseur</button></div>
      </form>`;

    document.getElementById('annuler-fourn').onclick = () => { panneau.hidden = true; };
    document.getElementById('form-creer-fournisseur').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const f = ev.currentTarget;
      const venueIds = [...f.querySelector('[name="venueIds"]').selectedOptions].map((o) => o.value);
      try {
        const res = await API.post('/api/admin/suppliers', {
          companyName: f.companyName.value.trim(),
          contactName: f.contactName.value.trim(),
          username: f.username.value.trim(),
          phone: f.phone.value.trim(),
          city: f.city.value.trim(),
          zone: f.zone.value.trim(),
          categories: ['boissons', 'casiers'],
          venueIds,
        });
        alert(`Fournisseur créé avec succès !\n\nIdentifiant : ${res.username}\nMot de passe initial : ${res.temporaryPassword}`);
        await vue();
      } catch (e) {
        message(document.getElementById('msg-creer-fourn'), e.message, 'erreur');
      }
    });
  }

  function ouvrirRattachement(s, marchands) {
    const panneau = document.getElementById('panneau-fournisseur');
    const actuels = new Set((s.venues || []).map((v) => String(v.venue_id)));
    panneau.hidden = false;
    panneau.innerHTML = `
      <div class="bloc-entete"><h3>Établissements Rattachés — ${echapper(s.company_name)}</h3>
        <button type="button" class="secondaire petit" id="fermer-rat">Annuler</button></div>
      <form class="formulaire" id="form-rattacher-fourn">
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:8px;margin-bottom:12px">
          ${(marchands || []).map((v) => `<label style="display:flex;gap:8px;align-items:center">
            <input type="checkbox" data-v-rat value="${echapper(v.id)}" ${actuels.has(String(v.id)) ? 'checked' : ''}>
            <span>${echapper(v.name)} (${echapper(v.city || '')})</span>
          </label>`).join('')}
        </div>
        <button type="submit" class="principal">Enregistrer les Rattachements</button>
      </form>`;
    document.getElementById('fermer-rat').onclick = () => { panneau.hidden = true; };
    document.getElementById('form-rattacher-fourn').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const venueIds = [...panneau.querySelectorAll('[data-v-rat]:checked')].map((c) => c.value);
      try {
        await API.put(`/api/admin/suppliers/${s.id}/venues`, { venueIds });
        await vue();
      } catch (e) { alert(e.message); }
    });
  }

  return { vue };
})();
