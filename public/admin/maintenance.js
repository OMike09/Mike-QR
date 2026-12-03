/* Planification ciblée de maintenance. Les fenêtres produisent des avis, jamais un verrouillage. */
window.MaintenanceAdmin = (() => {
  'use strict';
  const { echapper, dateHeure, tableau, confirmer } = UI;
  const zone = () => Admin.zone();
  const TITRES_CIBLES = { all: 'Tout le monde', venue: 'Établissement', role: 'Rôle', function: 'Fonction' };
  const ETATS = { scheduled: ['Programmée', 'pending'], active: ['En cours', 'info'], completed: ['Terminée', 'active'], cancelled: ['Annulée', 'archive'] };
  let options = { venues: [], roles: [], users: [], functions: [] };
  let edition = null;
  let selection = null;
  let flash = null;

  function dateChamp(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const p = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}T${p(date.getHours())}:${p(date.getMinutes())}`;
  }

  function dateIso(value, label) {
    if (!value) throw new Error(`Indiquez la date de ${label}.`);
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) throw new Error(`La date de ${label} est invalide.`);
    return date.toISOString();
  }

  function choixValeurs(type, selected = '') {
    if (type === 'all') return '<option value="*">Tout le monde</option>';
    const source = type === 'venue' ? options.venues
      : type === 'role' ? options.roles : type === 'function' ? options.functions : [];
    const valeur = (item) => type === 'venue' ? item.id : (item.code || item.code);
    const libelle = (item) => type === 'venue' ? `${item.name}${item.slug ? ` · ${item.slug}` : ''}` : item.label;
    return `<option value="">Choisir ${echapper(TITRES_CIBLES[type]?.toLowerCase() || 'une cible')}…</option>${source.map((item) => {
      const value = valeur(item);
      return `<option value="${echapper(value)}" ${String(selected) === String(value) ? 'selected' : ''}>${echapper(libelle(item))}</option>`;
    }).join('')}`;
  }

  function ligneCible(target = { type: 'venue', value: '' }) {
    const type = ['all', 'venue', 'role', 'function'].includes(target.type) ? target.type : 'venue';
    return `<div class="maintenance-cible" data-cible-ligne>
      <label class="champ"><span>Cible</span><select data-cible-type aria-label="Type de cible">
        ${Object.entries(TITRES_CIBLES).map(([code, label]) => `<option value="${code}" ${type === code ? 'selected' : ''}>${label}</option>`).join('')}
      </select></label>
      <label class="champ"><span>Valeur</span><select data-cible-valeur required aria-label="Valeur de la cible">${choixValeurs(type, target.value)}</select></label>
      <button class="secondaire petit" type="button" data-retirer-cible aria-label="Retirer cette cible">Retirer</button>
    </div>`;
  }

  function branchesCibles(conteneur) {
    const listes = conteneur.querySelector('#maintenance-cibles');
    if (!listes) return;
    const actualiserBoutons = () => {
      const lignes = [...listes.querySelectorAll('[data-cible-ligne]')];
      listes.querySelectorAll('[data-retirer-cible]').forEach((button) => { button.disabled = lignes.length <= 1; });
    };
    listes.querySelectorAll('[data-cible-type]').forEach((select) => select.addEventListener('change', () => {
      const valeur = select.closest('[data-cible-ligne]').querySelector('[data-cible-valeur]');
      valeur.innerHTML = choixValeurs(select.value);
    }));
    listes.querySelectorAll('[data-retirer-cible]').forEach((button) => button.addEventListener('click', () => {
      if (listes.querySelectorAll('[data-cible-ligne]').length <= 1) return;
      button.closest('[data-cible-ligne]').remove();
      actualiserBoutons();
    }));
    conteneur.querySelector('#ajouter-cible')?.addEventListener('click', () => {
      listes.insertAdjacentHTML('beforeend', ligneCible({ type: 'venue', value: '' }));
      const ligne = listes.lastElementChild;
      ligne.querySelector('[data-cible-type]').addEventListener('change', (event) => {
        ligne.querySelector('[data-cible-valeur]').innerHTML = choixValeurs(event.currentTarget.value);
      });
      ligne.querySelector('[data-retirer-cible]').addEventListener('click', () => {
        if (listes.querySelectorAll('[data-cible-ligne]').length <= 1) return;
        ligne.remove(); actualiserBoutons();
      });
      actualiserBoutons();
    });
    actualiserBoutons();
  }

  function optionsCibles(targets = []) {
    const lignes = targets.length ? targets : [{ type: 'venue', value: '' }];
    return lignes.map((target) => ligneCible({ type: target.type, value: target.value })).join('');
  }

  function formulaire(item = null) {
    const maintenant = new Date();
    const debutDefaut = new Date(maintenant.getTime() + 30 * 60 * 1000);
    const finDefaut = new Date(maintenant.getTime() + 150 * 60 * 1000);
    const cible = item?.targets || [];
    return `<section class="bloc">
      <div class="bloc-entete"><h2>${item ? 'Modifier la fenêtre planifiée' : 'Planifier une maintenance'}</h2>
        ${item ? '<div class="a-droite"><button type="button" class="secondaire" id="annuler-edition">Annuler la modification</button></div>' : ''}
      </div>
      <p class="aide">Option prudente : cette programmation affiche un avis aux personnes ciblées. Elle ne coupe ni les connexions ni les commandes et encaissements.</p>
      <form class="formulaire" id="form-maintenance">
        <label class="champ"><span>Titre *</span><input name="title" required minlength="3" maxlength="160" value="${echapper(item?.title || '')}" placeholder="Ex. Mise à jour de la plateforme"></label>
        <label class="champ"><span>Message affiché aux personnes concernées *</span><textarea name="message" required minlength="5" maxlength="2000" rows="3" placeholder="Expliquez ce qui change et la durée prévue.">${echapper(item?.message || '')}</textarea></label>
        <div class="duo">
          <label class="champ"><span>Début *</span><input name="startsAt" type="datetime-local" required value="${dateChamp(item?.starts_at || debutDefaut)}"></label>
          <label class="champ"><span>Fin prévue *</span><input name="endsAt" type="datetime-local" required value="${dateChamp(item?.ends_at || finDefaut)}"></label>
        </div>
        <div>
          <div class="bloc-entete"><h3>Cibles *</h3><button type="button" class="secondaire petit" id="ajouter-cible">+ Ajouter une cible</button></div>
          <div id="maintenance-cibles">${optionsCibles(cible)}</div>
          <small class="aide">« Tout le monde » remplace les autres cibles. Les fenêtres sont enregistrées en heure locale du navigateur.</small>
        </div>
        <div class="a-droite"><button type="submit" class="principal">${item ? 'Enregistrer les modifications' : 'Programmer la fenêtre'}</button></div>
      </form>
    </section>`;
  }

  function cibleTexte(target) {
    return `${TITRES_CIBLES[target.type] || target.type} : ${target.label || target.value}`;
  }

  function lignesMaintenance(liste) {
    const colonnes = [
      { titre: 'Maintenance', cle: 'title', rendu: (item) => `<strong>${echapper(item.title)}</strong><br><span class="aide-maintenance">${echapper(item.message)}</span>` },
      { titre: 'Cibles', cle: 'targets', rendu: (item) => item.targets.map((target) => echapper(cibleTexte(target))).join('<br>') },
      { titre: 'Début · fin', cle: 'starts_at', rendu: (item) => `${dateHeure(item.starts_at)}<br>${dateHeure(item.ends_at)}` },
      { titre: 'État', cle: 'effective_status', rendu: (item) => {
        const [label, classe] = ETATS[item.effective_status] || [item.effective_status, 'info'];
        return `<span class="etat ${classe}">${echapper(label)}</span>`;
      } },
      { titre: 'Actions', cle: 'id', classe: 'actions', rendu: (item) => `<div class="actions-maintenance">
        <button type="button" class="petit" data-ouvrir-maintenance="${echapper(item.id)}">Détails</button>
        ${item.effective_status === 'scheduled' ? `<button type="button" class="petit" data-editer-maintenance="${echapper(item.id)}">Modifier</button>` : ''}
        ${['scheduled','active'].includes(item.effective_status) ? `<button type="button" class="petit danger" data-annuler-maintenance="${echapper(item.id)}">Annuler</button>` : ''}
        ${item.effective_status === 'active' ? `<button type="button" class="petit" data-terminer-maintenance="${echapper(item.id)}">Terminer</button>` : ''}
      </div>` },
    ];
    return tableau(colonnes, liste, { messageVide: 'Aucune maintenance planifiée.' });
  }

  function detailHtml(detail) {
    if (!detail) return '';
    const [label, classe] = ETATS[detail.effective_status] || [detail.effective_status, 'info'];
    return `<section class="bloc" aria-labelledby="titre-detail-maintenance">
      <div class="bloc-entete"><h2 id="titre-detail-maintenance">${echapper(detail.title)}</h2>
        <div class="a-droite"><span class="etat ${classe}">${echapper(label)}</span><button type="button" class="secondaire" id="fermer-detail-maintenance">Fermer</button></div>
      </div>
      <p>${echapper(detail.message)}</p>
      <dl class="detail-liste">
        <div><dt>Début</dt><dd>${dateHeure(detail.starts_at)}</dd></div>
        <div><dt>Fin prévue</dt><dd>${dateHeure(detail.ends_at)}</dd></div>
        <div><dt>Créée le</dt><dd>${dateHeure(detail.created_at)}</dd></div>
      </dl>
      <h3>Ciblage</h3><ul>${detail.targets.map((target) => `<li>${echapper(cibleTexte(target))}</li>`).join('')}</ul>
      <h3>Exemptions</h3>
      ${detail.exemptions.length ? `<div class="tableau-enveloppe"><table class="tableau"><thead><tr><th>Compte</th><th>Motif</th><th>Ajoutée le</th><th></th></tr></thead><tbody>
        ${detail.exemptions.map((exemption) => `<tr><td>${echapper(exemption.displayName)} <span class="aide-maintenance">${echapper(exemption.username || '')}</span></td>
          <td>${echapper(exemption.reason || '—')}</td><td>${dateHeure(exemption.createdAt)}</td><td class="actions"><button type="button" class="petit danger" data-retirer-exemption="${echapper(exemption.userId)}">Retirer</button></td></tr>`).join('')}
      </tbody></table></div>` : '<p class="aide">Aucune exemption nominative.</p>'}
      ${!['completed','cancelled'].includes(detail.status) ? `<form class="formulaire maintenance-exemption" id="form-exemption">
        <h3>Ajouter une exemption</h3>
        <label class="champ"><span>Compte autorisé à recevoir les avis *</span><select name="userId" required>
          <option value="">Choisir un compte actif…</option>${options.users.map((user) => `<option value="${echapper(user.id)}">${echapper(user.display_name)}${user.username ? ` · ${echapper(user.username)}` : ''}${user.email ? ` · ${echapper(user.email)}` : ''}</option>`).join('')}
        </select></label>
        <label class="champ"><span>Motif (facultatif)</span><input name="reason" maxlength="500"></label>
        <button type="submit" class="secondaire">Ajouter l’exemption</button>
      </form>` : ''}
    </section>`;
  }

  async function vue() {
    const conteneur = zone();
    conteneur.setAttribute('aria-busy', 'true');
    conteneur.innerHTML = '<p class="chargement" role="status">Chargement des fenêtres de maintenance…</p>';
    let liste; let valeurs;
    try {
      [liste, valeurs] = await Promise.all([
        API.get('/api/admin/maintenance?limit=200'), API.get('/api/admin/maintenance/options'),
      ]);
    } catch (error) {
      conteneur.removeAttribute('aria-busy');
      conteneur.innerHTML = `<div class="bloc"><h2>Chargement impossible</h2><p class="aide">${echapper(error.message)}</p>
        <button type="button" class="principal" id="reessayer-maintenance">Réessayer</button></div>`;
      conteneur.querySelector('#reessayer-maintenance')?.addEventListener('click', () => vue());
      return;
    }
    options = valeurs;
    const itemEdition = edition ? liste.find((item) => item.id === edition) : null;
    const detail = selection ? await API.get(`/api/admin/maintenance/${encodeURIComponent(selection)}`) : null;
    const messageFlash = flash; flash = null;
    conteneur.innerHTML = `
      <div class="bloc">
        <div class="bloc-entete"><h2>Maintenance planifiée</h2></div>
        <p class="aide">Les avis sont ciblés par établissement, rôle ou fonction, avec exemptions nominatives et historique d’audit. Ils n’interrompent pas le service.</p>
        ${messageFlash ? `<div class="message visible ${messageFlash.type}" role="status">${echapper(messageFlash.text)}</div>` : ''}
        ${lignesMaintenance(liste)}
      </div>
      ${formulaire(itemEdition)}
      ${detailHtml(detail)}`;
    conteneur.removeAttribute('aria-busy');

    branchesCibles(conteneur);
    conteneur.querySelector('#annuler-edition')?.addEventListener('click', async () => { edition = null; await vue(); });
    conteneur.querySelector('#form-maintenance')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const bouton = form.querySelector('button[type="submit"]'); bouton.disabled = true;
      try {
        const targets = [...form.querySelectorAll('[data-cible-ligne]')].map((ligne) => ({
          type: ligne.querySelector('[data-cible-type]').value,
          value: ligne.querySelector('[data-cible-valeur]').value,
        }));
        const body = {
          title: form.elements.title.value.trim(), message: form.elements.message.value.trim(),
          startsAt: dateIso(form.elements.startsAt.value, 'début'), endsAt: dateIso(form.elements.endsAt.value, 'fin'), targets,
        };
        const saved = edition
          ? await API.patch(`/api/admin/maintenance/${encodeURIComponent(edition)}`, body)
          : await API.post('/api/admin/maintenance', body);
        selection = saved.id; edition = null;
        flash = { type: 'succes', text: 'Fenêtre de maintenance enregistrée. Les avis ne bloqueront aucune fonction.' };
        await vue();
      } catch (error) {
        flash = { type: 'erreur', text: error.message };
        bouton.disabled = false;
        await vue();
      }
    });

    conteneur.querySelectorAll('[data-ouvrir-maintenance]').forEach((button) => button.addEventListener('click', async () => {
      selection = button.dataset.ouvrirMaintenance; edition = null; await vue();
    }));
    conteneur.querySelectorAll('[data-editer-maintenance]').forEach((button) => button.addEventListener('click', async () => {
      edition = button.dataset.editerMaintenance; selection = null; await vue();
      conteneur.querySelector('#form-maintenance')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }));
    conteneur.querySelectorAll('[data-annuler-maintenance]').forEach((button) => button.addEventListener('click', async () => {
      const oui = await confirmer({ titre: 'Annuler cette maintenance ?', texte: 'L’avis ne sera plus diffusé. Cette action sera inscrite dans le journal d’audit.', libelle: 'Annuler la fenêtre' });
      if (!oui) return;
      try {
        await API.post(`/api/admin/maintenance/${encodeURIComponent(button.dataset.annulerMaintenance)}/cancel`, {});
        flash = { type: 'succes', text: 'Fenêtre annulée.' }; selection = button.dataset.annulerMaintenance; await vue();
      } catch (error) { flash = { type: 'erreur', text: error.message }; await vue(); }
    }));
    conteneur.querySelectorAll('[data-terminer-maintenance]').forEach((button) => button.addEventListener('click', async () => {
      const oui = await confirmer({ titre: 'Terminer cette maintenance ?', texte: 'L’avis cessera immédiatement d’être diffusé.', libelle: 'Terminer', danger: false });
      if (!oui) return;
      try {
        await API.post(`/api/admin/maintenance/${encodeURIComponent(button.dataset.terminerMaintenance)}/complete`, {});
        flash = { type: 'succes', text: 'Fenêtre terminée.' }; selection = button.dataset.terminerMaintenance; await vue();
      } catch (error) { flash = { type: 'erreur', text: error.message }; await vue(); }
    }));
    conteneur.querySelector('#fermer-detail-maintenance')?.addEventListener('click', async () => { selection = null; await vue(); });
    conteneur.querySelector('#form-exemption')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = event.currentTarget; const button = form.querySelector('button[type="submit"]'); button.disabled = true;
      try {
        await API.post(`/api/admin/maintenance/${encodeURIComponent(selection)}/exemptions`, {
          userId: form.elements.userId.value, reason: form.elements.reason.value.trim(),
        });
        flash = { type: 'succes', text: 'Exemption ajoutée.' }; await vue();
      } catch (error) { flash = { type: 'erreur', text: error.message }; button.disabled = false; await vue(); }
    });
    conteneur.querySelectorAll('[data-retirer-exemption]').forEach((button) => button.addEventListener('click', async () => {
      try {
        await API.del(`/api/admin/maintenance/${encodeURIComponent(selection)}/exemptions/${encodeURIComponent(button.dataset.retirerExemption)}`);
        flash = { type: 'succes', text: 'Exemption retirée.' }; await vue();
      } catch (error) { flash = { type: 'erreur', text: error.message }; await vue(); }
    }));
  }

  return { vue };
})();
