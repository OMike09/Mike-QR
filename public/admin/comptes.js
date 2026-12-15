/* CONTRÔLE DES COMPTES (phase 6.5, point 1) — interface du PDG et des gestionnaires autorisés.
   Tout ce que l'écran permet existe côté serveur, et rien de plus : chaque bouton correspond à une
   permission réelle, revérifiée par le serveur. Aucun mot de passe n'est jamais affiché, sauf le
   mot de passe PROVISOIRE que le serveur vient de générer — une seule fois. */

window.Comptes = (() => {
  'use strict';

  const { echapper, dateHeure, etat: badge, tableau, message, effacerMessage, confirmer } = UI;
  const zone = () => document.getElementById('zone');
  /** Le PDG détient tout ; un gestionnaire seulement ce qui lui a été accordé. */
  const estAdministrateur = () => Boolean(window.Admin && Admin.estAdministrateur && Admin.estAdministrateur());

  const LIBELLES_ROLE = {
    ogevent: 'OrgEvent',
    ogevent_agent: 'Agent OrgEvent',
    supplier: 'Fournisseur',
    waitress: 'Serveuse',
    platform_manager: 'Gestionnaire',
    merchant: 'Marchand',
    venue_manager: 'Gérant',
    waiter: 'Serveur / serveuse',
    platform_admin: 'Administrateur général',
  };
  const LIBELLES_STATUT = {
    active: 'Actif', activated: 'Activé', pending: 'En attente', suspended: 'Suspendu',
    blocked: 'Bloqué', archived: 'Archivé',
  };

  const filtres = { recherche: '', role: '', statut: '' };

  function rolesDe(ligne) {
    return (ligne.roles || []).map((code) => LIBELLES_ROLE[code] || code).join(', ') || '—';
  }

  const filtresOgEvent = { recherche: '', statut: '', role: 'ogevent' };
  async function vue(ogOnly = location.hash === '#/ogevent') {
    if (ogOnly === true && !estAdministrateur()) return;
    const organ = ogOnly === true;
    const selection = organ ? filtresOgEvent : filtres;
    const relire = () => vue(organ);
    const conteneur = zone();
    conteneur.innerHTML = '<div class="bloc"><p class="vide">Chargement des comptes…</p></div>';
    let donnees;
    try {
      const requete = new URLSearchParams();
      if (selection.recherche) requete.set('recherche', selection.recherche);
      if (selection.role) requete.set('role', selection.role);
      if (selection.statut) requete.set('statut', selection.statut);
      donnees = await API.get(`/api/admin/accounts?${requete.toString()}`);
    } catch (erreur) {
      conteneur.innerHTML = `<div class="bloc"><h2>Comptes</h2>
        <p class="message visible erreur">${echapper(erreur.message)}</p></div>`;
      return;
    }
    const comptes = donnees.comptes || [];

    conteneur.innerHTML = `
      <div class="bloc">
        <div class="entete-bloc">
          <div><h2>${organ ? 'Comptes OrgEvent' : 'Tous les Comptes'}</h2>
            <p class="aide">${organ ? 'Comptes organisateurs uniquement. Les comptes agents ne figurent pas dans cette liste.' : 'Chaque action est enregistrée dans l’historique.'}</p></div>
        </div>
        ${estAdministrateur()?`<details data-org-module ${location.hash.includes("creation=1")?"open":""}><summary>Créer un compte OrgEvent</summary><form id="create-ogevent" class="grille-deux" novalidate><label class="champ">Nom<input name="name" maxlength="120" required></label><label class="champ">Identifiant<input name="username" maxlength="40" autocapitalize="none" autocomplete="off" required></label><label class="champ">Rôle<select name="role"><option value="ogevent">OrgEvent</option><option value="ogevent_agent">Agent OrgEvent</option></select></label><fieldset id="og-direct"><legend>Structure événementielle déjà validée par le PDG</legend><label>Nom de la structure<input name="orgName" maxlength="160"></label><label>Téléphone<input name="orgPhone" type="tel" maxlength="30"></label><label>Localisation<input name="orgLocation" maxlength="240"></label><label>Activité<input name="orgActivity" maxlength="240"></label></fieldset><button type="submit">Créer et générer le code initial</button><div role="status" aria-live="polite"></div></form><p><a href="/ogevent/">Consulter les événements OrgEvent</a></p></details>`:''}
        <div class="barre-filtres">
          <input type="search" id="compte-recherche" placeholder="Nom, identifiant, e-mail ou téléphone…"
                 value="${echapper(selection.recherche)}" aria-label="Rechercher un compte">
          <select id="compte-role" aria-label="Filtrer par rôle" ${organ ? 'hidden disabled' : ''}>
            <option value="">Tous les rôles</option>
            ${Object.entries(LIBELLES_ROLE).map(([code, libelle]) =>
              `<option value="${code}" ${selection.role === code ? 'selected' : ''}>${echapper(libelle)}</option>`).join('')}
          </select>
          <select id="compte-statut" aria-label="Filtrer par statut">
            <option value="">Tous les statuts</option>
            ${Object.entries(LIBELLES_STATUT).map(([code, libelle]) =>
              `<option value="${code}" ${selection.statut === code ? 'selected' : ''}>${echapper(libelle)}</option>`).join('')}
          </select>
        </div>
        ${tableau([
          { titre: 'Compte', cle: 'display_name', rendu: (l) => `<strong>${echapper(l.display_name)}</strong>`
            + `${l.protege ? ' <span class="etat actif">Compte principal</span>' : ''}<br>`
            + `<span class="mono" style="color:#94a3b8">${echapper(l.username || '—')}</span>` },
          { titre: 'Rôle', cle: 'roles', rendu: (l) => echapper(rolesDe(l)) },
          { titre: 'Établissement(s)', cle: 'etablissements', rendu: (l) => (l.etablissements || []).length
            ? echapper(l.etablissements.join(', ')) : '<span style="color:#94a3b8">—</span>' },
          { titre: 'Statut', cle: 'status', rendu: (l) => badge(l.status) },
          { titre: 'Dernière connexion', cle: 'last_login_at', rendu: (l) => echapper(dateHeure(l.last_login_at)) },
          { titre: '', cle: 'id', classe: 'actions', rendu: (l) => `<button type="button" class="petit secondaire" data-compte="${l.id}">Gérer</button>` },
        ], comptes, { messageVide: 'Aucun compte ne correspond à cette recherche.' })}
      </div>`;

    const roleCreate=conteneur.querySelector('#create-ogevent [name=role]');if(roleCreate)roleCreate.onchange=()=>{conteneur.querySelector('#og-direct').hidden=roleCreate.value!=='ogevent';};
    conteneur.querySelector('#create-ogevent')?.addEventListener('submit',async e=>{
      e.preventDefault();const form=e.currentTarget,b=form.querySelector('button'),status=form.querySelector('[role=status]');b.disabled=true;
      try{const data=Object.fromEntries(new FormData(form));data.username=data.username.trim().toLowerCase();data.name=data.name.trim();status.textContent='Création du compte en cours…';
        if(data.name.length<2)throw Error('Saisissez un nom d’au moins deux caractères.');
        if(!/^[a-z0-9][a-z0-9._-]{2,39}$/.test(data.username))throw Error('Identifiant : 3 à 40 caractères, lettres, chiffres, points, tirets ou tirets bas.');
        if(data.role==='ogevent'){const organization={name:data.orgName.trim(),phone:data.orgPhone.trim(),location:data.orgLocation.trim(),activity:data.orgActivity.trim()};if(Object.values(organization).some(v=>!v))throw Error('Complétez la structure pour ouvrir un compte directement opérationnel.');data.organization=organization;}
        const {code}=await API.post('/api/admin/ogevent/accounts',data);if(!code||(data.role==='ogevent'&&!/^[0-9]{6}$/.test(code)))throw Error('Aucun code reçu. Vérifiez le compte dans la liste avant de réessayer.');
        const label=document.createElement('label');label.textContent='Code initial (valable 30 minutes)';const input=document.createElement('input');input.readOnly=true;input.value=code;input.setAttribute('aria-label','Code initial');input.onclick=()=>input.select();label.append(input);
        const reset=document.createElement('a');reset.href=data.role==='ogevent'?'/?ogevent=initial':'/reinitialiser/';reset.textContent=data.role==='ogevent'?'Ouvrir Première connexion OrgEvent':'Ouvrir la page de réinitialisation';status.replaceChildren(label,reset);form.reset();input.value=code;input.focus();input.select();}
      catch(error){status.textContent=error.message;}finally{b.disabled=false;}
    });
    conteneur.querySelector('#compte-recherche').addEventListener('change', (evenement) => {
      selection.recherche = evenement.target.value.trim(); relire();
    });
    conteneur.querySelector('#compte-role').addEventListener('change', (evenement) => {
      selection.role = evenement.target.value; relire();
    });
    conteneur.querySelector('#compte-statut').addEventListener('change', (evenement) => {
      selection.statut = evenement.target.value; relire();
    });
    conteneur.querySelectorAll('[data-compte]').forEach((bouton) => bouton.addEventListener('click', () => {
      fiche(bouton.dataset.compte);
    }));
  }

  /** Fiche d'un compte : informations, accès, statut, historique. */
  async function fiche(id) {
    const conteneur = zone();
    conteneur.innerHTML = '<div class="bloc"><p class="vide">Chargement de la fiche…</p></div>';
    let compte; let historique;
    try {
      [compte, historique] = await Promise.all([
        API.get(`/api/admin/accounts/${id}`),
        API.get(`/api/admin/accounts/${id}/historique`).catch(() => []),
      ]);
    } catch (erreur) {
      conteneur.innerHTML = `<div class="bloc"><p class="message visible erreur">${echapper(erreur.message)}</p>
        <button type="button" class="secondaire" data-retour>Retour à la liste</button></div>`;
      conteneur.querySelector('[data-retour]').addEventListener('click', () => vue());
      return;
    }
    const protege = Boolean(compte.is_platform_admin);
    let org=null;
    if(estAdministrateur()&&compte.roles?.includes('ogevent')){
      try{org=(await API.get(`/api/admin/ogevent/organizations/${id}`)).organization;}catch(_){}
    }
    conteneur.innerHTML = `
      <div class="bloc">
        <div class="entete-bloc">
          <div><h2>${echapper(compte.display_name)}</h2>
            <p class="aide">${echapper((compte.roles || []).map((r) => LIBELLES_ROLE[r] || r).join(', ') || '—')}
              · ${echapper(compte.username || '—')}</p></div>
          <button type="button" class="secondaire" data-retour>← Retour</button>
        </div>
        ${estAdministrateur()&&compte.roles?.includes('ogevent')?`<section class="bloc" data-org-module><h3>Agents OrgEvent</h3><form id="og-quota"><label class="champ">Plafond autorisé<input name="maximum" type="number" min="0" max="10000" required disabled></label><button disabled>Enregistrer le plafond</button><p role="status"></p></form><button type="button" id="og-renew">Renouveler le code initial</button><p id="og-renew-status" role="status"></p></section>`:''}
        ${org?`<section class="bloc" data-org-module><h3>Structure OrgEvent : ${echapper(org.name)}</h3><p>${echapper(org.manager)} · ${echapper(org.phone)} · ${echapper(org.location)}</p><p>${echapper(org.activity)}</p><p>Validation : ${org.status==='approved'?'Validée':org.status==='refused'?'Refusée':'En attente'}</p>${org.status==='pending'?'<button type="button" id="approve-ogorg">Valider la Structure OrgEvent</button> <button type="button" id="refuse-ogorg">Refuser</button><p role="status" id="ogorg-result"></p>':''}</section>`:''}
        ${protege ? '<p class="etat actif">Compte principal protégé : il ne peut être ni suspendu, ni privé de ses droits, ni réinitialisé par un tiers.</p>' : ''}
        <div class="grille-deux">
          <label class="champ"><span>Nom affiché</span>
            <input id="c-nom" type="text" maxlength="120" value="${echapper(compte.display_name)}"></label>
          <label class="champ"><span>Identifiant de connexion</span>
            <input id="c-identifiant" type="text" maxlength="40" value="${echapper(compte.username || '')}"
              ${estAdministrateur() ? '' : 'disabled'} placeholder="non défini">
            <small>${estAdministrateur() ? 'Modifiable. Changer l’identifiant ferme les sessions ouvertes.'
              : 'Seul l’administrateur général peut modifier un identifiant.'}</small></label>
          <label class="champ"><span>E-mail</span>
            <input id="c-email" type="email" maxlength="160" value="${echapper(compte.email || '')}"></label>
          <label class="champ"><span>Téléphone</span>
            <input id="c-telephone" type="tel" maxlength="20" value="${echapper(compte.phone || '')}"></label>
        </div>
        <div id="message-compte" class="message" role="status"></div>
        <div class="actions-bloc">
          <button type="button" class="principal" id="enregistrer-compte">Enregistrer les informations</button>
        </div>
      </div>

      <div class="bloc">
        <h2>Accès et sécurité</h2>
        <p class="aide">Le mot de passe n’est jamais visible : le serveur en génère un provisoire,
          affiché une seule fois, et impose son changement à la prochaine connexion.</p>
        <div class="actions-bloc">
          ${compte.roles?.includes('platform_manager') ? (estAdministrateur() && !protege ? `<a class="bouton secondaire" href="#/gestionnaires/${encodeURIComponent(id)}">Modifier les informations</a>` : '') : `<button type="button" class="secondaire" id="reinitialiser" ${protege ? 'disabled' : ''}>Réinitialiser l’accès (mot de passe provisoire)</button>`}
          <button type="button" class="secondaire" id="fermer-sessions">Fermer les sessions ouvertes</button>
        </div>
        <div id="resultat-reinitialisation" hidden></div>
      </div>

      <div class="bloc">
        <h2>Statut du compte</h2>
        <p class="aide">Statut actuel : ${badge(compte.status)}${compte.status_reason ? ` — ${echapper(compte.status_reason)}` : ''}</p>
        <div class="actions-bloc">
          ${['active', 'activated', 'suspended', 'blocked'].map((statut) =>
            `<button type="button" class="${compte.status === statut ? 'principal' : 'secondaire'} petit"
               data-statut="${statut}" ${protege && statut !== 'active' && statut !== 'activated' ? 'disabled' : ''}>
               ${echapper(LIBELLES_STATUT[statut] || statut)}</button>`).join('')}
          ${estAdministrateur()&&!protege?'<button type="button" class="danger petit" id="supprimer-compte">Supprimer définitivement</button>':''}
        </div>
      </div>

      <div class="bloc">
        <h2>Établissements et permissions</h2>
        ${(compte.etablissements || []).length
          ? tableau([
            { titre: 'Établissement', cle: 'name', rendu: (l) => `<strong>${echapper(l.name)}</strong>` },
            { titre: 'Rôle', cle: 'role_code', rendu: (l) => echapper(LIBELLES_ROLE[l.role_code] || l.role_code) },
            { titre: 'État', cle: 'status', rendu: (l) => badge(l.status) },
          ], compte.etablissements)
          : '<p class="vide">Ce compte n’est rattaché à aucun établissement.</p>'}
        ${(compte.permissions || []).length
          ? `<p class="aide" style="margin-top:12px">Droits accordés nommément : ${compte.permissions.map((p) => `<span class="mono">${echapper(p.permission_code)}</span>`).join(', ')}</p>`
          : '<p class="aide" style="margin-top:12px">Aucun droit accordé en plus de ceux de son rôle.</p>'}
      </div>

      <div class="bloc">
        <h2>Historique des interventions</h2>
        ${tableau([
          { titre: 'Date', cle: 'occurred_at', rendu: (l) => echapper(dateHeure(l.occurred_at)) },
          { titre: 'Action', cle: 'action', rendu: (l) => `<span class="mono">${echapper(l.action)}</span>` },
          { titre: 'Par', cle: 'actor_label', rendu: (l) => echapper(l.actor_label || '—') },
          { titre: 'Détail', cle: 'summary', rendu: (l) => echapper(l.summary) },
        ], historique || [], { messageVide: 'Aucune intervention enregistrée sur ce compte.' })}
      </div>`;

    conteneur.querySelector('[data-retour]').addEventListener('click', () => vue());
    const zoneMessage = conteneur.querySelector('#message-compte');

    conteneur.querySelector('#enregistrer-compte').addEventListener('click', async (evenement) => {
      effacerMessage(zoneMessage);
      const bouton = evenement.currentTarget;
      bouton.disabled = true;
      const corps = {
        displayName: conteneur.querySelector('#c-nom').value.trim(),
        email: conteneur.querySelector('#c-email').value.trim(),
        phone: conteneur.querySelector('#c-telephone').value.trim(),
      };
      const identifiant = conteneur.querySelector('#c-identifiant');
      if (!identifiant.disabled && identifiant.value.trim() !== (compte.username || '')) {
        corps.username = identifiant.value.trim();
      }
      try {
        await API.patch(`/api/admin/accounts/${id}`, corps);
        message(document.getElementById('message-global'), 'Compte mis à jour.', 'succes');
        await fiche(id);
      } catch (erreur) {
        message(zoneMessage, erreur.message, 'erreur');
        bouton.disabled = false;
      }
    });

    const quotaForm=conteneur.querySelector('#og-quota');
    if(quotaForm){const limit=`/api/admin/ogevent/accounts/${id}/agent-limit`,field=quotaForm.elements.maximum,button=quotaForm.querySelector('button'),status=quotaForm.querySelector('[role=status]');
      const show=q=>{field.value=q.maximum;status.textContent=`${q.used} agent(s) affecté(s) sur ${q.maximum}.`;};
      API.get(limit).then(q=>{show(q);field.disabled=false;button.disabled=false;}).catch(e=>{status.textContent=e.message;});
      quotaForm.onsubmit=async e=>{e.preventDefault();button.disabled=true;try{show(await API.post(limit,{maximum:Number(field.value)}));}catch(error){status.textContent=error.message;}finally{button.disabled=false;}};
      conteneur.querySelector('#og-renew').onclick=async e=>{const b=e.currentTarget,out=conteneur.querySelector('#og-renew-status');if(!confirm('Renouveler le code initial et fermer les sessions actuelles ?'))return;b.disabled=true;try{const x=await API.post(`/api/admin/ogevent/accounts/${id}/initial-code`,{});out.textContent=`Code initial (30 minutes) : ${x.code}`;}catch(error){out.textContent=error.message;}finally{b.disabled=false;}};
    }
    conteneur.querySelector('#approve-ogorg')?.addEventListener('click',async e=>{const b=e.currentTarget;b.disabled=true;try{const result=await API.post(`/api/admin/ogevent/organizations/${id}/approve`,{});if(result.code){conteneur.querySelector('#ogorg-result').textContent=`Code initial (30 minutes) : ${result.code}`;conteneur.querySelector('#refuse-ogorg').disabled=true;}else await fiche(id);}catch(error){conteneur.querySelector('#ogorg-result').textContent=error.message;b.disabled=false;}});
    conteneur.querySelector('#refuse-ogorg')?.addEventListener('click',async()=>{const reason=prompt('Motif du refus (5 caractères minimum)');if(!reason)return;try{await API.post(`/api/admin/ogevent/organizations/${id}/refuse`,{reason});await fiche(id);}catch(error){conteneur.querySelector('#ogorg-result').textContent=error.message;}});
    conteneur.querySelector('#reinitialiser')?.addEventListener('click', async () => {
      const decision = await confirmer({
        titre: 'Réinitialiser l’accès',
        texte: 'Un code valable 30 minutes et utilisable une fois sera généré. La personne '
          + 'le saisira sur la page de réinitialisation pour choisir son mot de passe. Ses anciennes sessions seront fermées.',
        libelle: 'Générer un code temporaire', motif: true,
      });
      if (!decision) return;
      try {
        const resultat = await API.post(`/api/admin/accounts/${id}/code-acces`, { motif: decision.motif });
        const zoneResultat = conteneur.querySelector('#resultat-reinitialisation');
        zoneResultat.hidden = false;
        zoneResultat.innerHTML = `
          <div class="bloc" style="margin-top:12px;border:1px solid var(--bord)">
            <h3>Code à usage unique — valable 30 minutes</h3>
            <p class="mono" style="font-size:20px;letter-spacing:1px;user-select:all">${echapper(resultat.code)}</p>
            <p class="aide">Demandez au titulaire d’ouvrir <a href="/reinitialiser/">la page de réinitialisation</a> et de saisir le code.</p>
            <button type="button" class="secondaire petit" id="copier-provisoire">Copier</button>
          </div>`;
        zoneResultat.querySelector('#copier-provisoire').addEventListener('click', async () => {
          try { await navigator.clipboard.writeText(resultat.code); } catch (_) { /* l'utilisateur peut sélectionner */ }
        });
      } catch (erreur) { message(zoneMessage, erreur.message, 'erreur'); }
    });

    conteneur.querySelector('#fermer-sessions')?.addEventListener('click', async () => {
      const decision = await confirmer({ titre: 'Fermer les sessions',
        texte: 'Toutes les sessions ouvertes de ce compte seront fermées immédiatement. Le mot de passe reste le même.',
        libelle: 'Fermer les sessions', danger: false });
      if (!decision) return;
      try {
        const r = await API.post(`/api/admin/accounts/${id}/sessions/revoquer`, { motif: decision.motif || '' });
        message(zoneMessage, `${r.sessionsFermees} ${Number(r.sessionsFermees)===1?'session fermée':'sessions fermées'}.`, 'succes');
      } catch (erreur) { message(zoneMessage, erreur.message, 'erreur'); }
    });

    conteneur.querySelector('#supprimer-compte')?.addEventListener('click', async e=>{
      const button=e.currentTarget;
      const identifiant=compte.username||compte.email||compte.display_name;
      const decision=await confirmer({titre:`Supprimer définitivement ${compte.display_name} ?`,texte:`Compte : ${identifiant}. Les accès seront supprimés et le profil anonymisé. Les historiques nécessaires sont conservés.`,libelle:'Continuer',motif:true,danger:true});
      if(!decision)return;
      const confirmation=window.prompt(`Action irréversible. Pour confirmer, saisissez exactement : ${identifiant}`);
      if(confirmation!==identifiant)return;
      button.disabled=true;
      try{await API.post(`/api/admin/accounts/${id}/supprimer`,{motif:decision.motif,confirmation});await vue();message(document.getElementById('message-global'),'Compte supprimé. Historique conservé.','succes');}
      catch(err){message(zoneMessage,err.message,'erreur');button.disabled=false;}
    });
    conteneur.querySelectorAll('[data-statut]').forEach((bouton) => bouton.addEventListener('click', async () => {
      const statut = bouton.dataset.statut;
      if (statut === compte.status) return;
      const decision = await confirmer({
        titre: statut === 'suspended' || statut === 'blocked' ? 'Suspendre ce compte' : 'Changer le statut',
        texte: statut === 'suspended' || statut === 'blocked'
          ? 'Le compte ne pourra plus se connecter et ses sessions seront fermées. Aucune donnée n’est supprimée.'
          : 'Le compte pourra de nouveau se connecter.',
        libelle: LIBELLES_STATUT[statut] || statut, motif: statut === 'suspended' || statut === 'blocked',
        danger: statut === 'suspended' || statut === 'blocked',
      });
      if (!decision) return;
      try {
        await API.post(`/api/admin/accounts/${id}/statut`, { statut, motif: decision.motif || '' });
        message(document.getElementById('message-global'), `Statut du compte : ${LIBELLES_STATUT[statut] || statut}.`, 'succes');
        await fiche(id);
      } catch (erreur) { message(zoneMessage, erreur.message, 'erreur'); }
    }));
  }

  /** Vue d'administration du QR public : CONSULTER et RÉVOQUER. La génération est au marchand. */
  async function qrPublics() {
    const conteneur = zone();
    conteneur.innerHTML = '<div class="bloc"><p class="vide">Chargement des QR publics…</p></div>';
    let lignes;
    try { lignes = await API.get('/api/admin/qr-publics'); } catch (erreur) {
      conteneur.innerHTML = `<div class="bloc"><h2>QR publics</h2>
        <p class="message visible erreur">${echapper(erreur.message)}</p></div>`;
      return;
    }
    conteneur.innerHTML = `
      <div class="bloc">
        <div class="entete-bloc">
          <div><h2>QR codes publics des établissements</h2>
            <p class="aide">Ces QR ouvrent le menu au client. Ils sont générés par le <strong>marchand</strong> :
              l’administration les consulte, les contrôle et peut les révoquer, mais ne les génère pas.</p></div>
        </div>
        ${tableau([
          { titre: 'Établissement', cle: 'venue_name', rendu: (l) => `<strong>${echapper(l.venue_name)}</strong><br>`
            + `<span class="mono" style="color:#94a3b8">${echapper(l.city || '')}</span>` },
          { titre: 'Marchand', cle: 'marchand', rendu: (l) => echapper(l.marchand) },
          { titre: 'Code', cle: 'public_code', rendu: (l) => `<span class="mono">${echapper(l.public_code)}</span>` },
          { titre: 'Scans', cle: 'scans', classe: 'nombre', rendu: (l) => String(Number(l.scans) || 0) },
          { titre: 'État', cle: 'is_active', rendu: (l) => (l.is_active ? badge('active', 'Actif') : badge('revoked', 'Révoqué')) },
          { titre: 'Créé le', cle: 'created_at', rendu: (l) => echapper(dateHeure(l.created_at)) },
          { titre: '', cle: 'id', classe: 'actions', rendu: (l) => (l.is_active
            ? `<button type="button" class="petit danger" data-revoquer-qr="${l.id}" data-nom="${echapper(l.venue_name)}">Révoquer</button>`
            : '<span class="aide">—</span>') },
        ], lignes, { messageVide: 'Aucun QR public généré pour le moment.' })}
      </div>`;
    conteneur.querySelectorAll('[data-revoquer-qr]').forEach((bouton) => bouton.addEventListener('click', async () => {
      const decision = await confirmer({
        titre: `Révoquer le QR de ${bouton.dataset.nom}`,
        texte: 'Les affiches déjà imprimées ne fonctionneront plus. Le marchand pourra en générer un nouveau.',
        libelle: 'Révoquer', motif: true,
      });
      if (!decision) return;
      try {
        await API.post(`/api/admin/qr-publics/${bouton.dataset.revoquerQr}/revoquer`, { motif: decision.motif });
        message(document.getElementById('message-global'), 'QR public révoqué.', 'succes');
        await qrPublics();
      } catch (erreur) { message(document.getElementById('message-global'), erreur.message, 'erreur'); }
    }));
  }

  /** Quotas séparés : les comptes Marchand sont indépendants des gérants et des serveurs. */
  async function quotas() {
    const conteneur = zone();
    conteneur.innerHTML = '<div class="bloc"><p class="vide">Chargement…</p></div>';
    let etablissements = []; let marchands = [];
    try {
      const [donnees, listeMarchands] = await Promise.all([
        API.get('/api/admin/merchants?limit=200'),
        API.get('/api/admin/merchants?status=active&limit=200'),
      ]);
      etablissements = (donnees.filters?.venues || []).map((v) => ({ id: v.id, name: v.name }));
      marchands = (listeMarchands.data || []).filter((m) => ['active','activated'].includes(m.status));
    } catch (erreur) {
      conteneur.innerHTML = `<div class="bloc"><p class="message visible erreur">${echapper(erreur.message)}</p></div>`;
      return;
    }
    conteneur.innerHTML = `
      <div class="bloc">
        <h2>Quotas par établissement</h2>
        <p class="aide">Comptes Marchand, gérants et serveurs ont des plafonds indépendants. Un compte suspendu occupe toujours une place;
          un compte retiré ou archivé n’en occupe plus. La règle est vérifiée côté serveur sous verrou, y compris en cas de créations simultanées.
          Laissez vide pour « aucune limite ».</p>
        <label class="champ"><span>Établissement</span>
          <select id="quota-venue"><option value="">Choisir un établissement…</option>
            ${etablissements.map((v) => `<option value="${v.id}">${echapper(v.name)}</option>`).join('')}
          </select></label>
        <div id="quota-detail"></div>
      </div>`;
    const selectVenue = conteneur.querySelector('#quota-venue');
    selectVenue.addEventListener('change', async () => {
      const id = selectVenue.value; const detail = conteneur.querySelector('#quota-detail');
      if (!id) { detail.replaceChildren(); return; }
      detail.innerHTML = '<p class="vide">Chargement…</p>';
      try {
        const [q, comptes] = await Promise.all([
          API.get(`/api/admin/venues/${id}/quotas`),
          API.get(`/api/admin/venues/${id}/merchant-accounts`),
        ]);
        const dejaLies = new Set(comptes.map((c) => c.id));
        const candidats = marchands.filter((m) => !dejaLies.has(m.id));
        detail.innerHTML = `
          <div class="grille-deux" style="margin-top:12px">
            <label class="champ"><span>Comptes Marchand autorisés (propriétaire inclus)</span>
              <input id="quota-merchants" type="number" min="0" max="500" step="1" value="${q.merchants.maximum === null ? '' : q.merchants.maximum}" placeholder="aucune limite">
              <small>${echapper(q.merchants.texte)}${q.merchants.restants === null ? '' : ` · ${q.merchants.restants} place(s) libre(s)`}</small></label>
            <label class="champ"><span>Gérants autorisés</span>
              <input id="quota-managers" type="number" min="0" max="500" step="1" value="${q.managers.maximum === null ? '' : q.managers.maximum}" placeholder="aucune limite">
              <small>${echapper(q.managers.texte)}${q.managers.restants === null ? '' : ` · ${q.managers.restants} place(s) libre(s)`}</small></label>
            <label class="champ"><span>Serveurs autorisés</span>
              <input id="quota-servers" type="number" min="0" max="500" step="1" value="${q.servers.maximum === null ? '' : q.servers.maximum}" placeholder="aucune limite">
              <small>${echapper(q.servers.texte)}${q.servers.restants === null ? '' : ` · ${q.servers.restants} place(s) libre(s)`}</small></label>
            <label class="champ"><span>Personnel hôtelier autorisé</span><input id="quota-hotel-staff" type="number" min="0" max="500" step="1" value="${q.hotelStaff.maximum ?? ''}" placeholder="aucune limite"><small>${echapper(q.hotelStaff.texte)}</small></label>
          </div>
          <div id="message-quota" class="message" role="status"></div>
          <button type="button" class="principal" id="enregistrer-quota">Enregistrer les limites</button>
          <div class="separation"></div>
          <h3>Comptes Marchand rattachés</h3>
          <p class="aide">Le propriétaire est compté automatiquement. Suspendre un lien ne supprime ni le compte ni son historique; retirer libère une place sans effacer les données.</p>
          <div class="barre-filtres"><select id="quota-marchand-a-ajouter" aria-label="Choisir un compte Marchand">
            <option value="">Choisir un compte Marchand actif…</option>
            ${candidats.map((m) => `<option value="${m.id}">${echapper(m.display_name)} — ${echapper(m.username || m.email || m.id)}</option>`).join('')}
          </select><button type="button" class="secondaire" id="ajouter-marchand" ${candidats.length ? '' : 'disabled'}>Rattacher</button></div>
          <div id="liste-comptes-marchand">${comptes.length ? `<div class="tableau-defilant"><table class="tableau"><thead><tr><th>Compte</th><th>État du lien</th><th>État du compte</th><th>Action</th></tr></thead><tbody>
            ${comptes.map((c) => `<tr><td>${echapper(c.display_name)}${c.is_owner ? ' (propriétaire)' : ''}<br><span class="aide">${echapper(c.username || c.email || '')}</span></td>
              <td>${echapper(c.account_status)}</td><td>${echapper(c.user_status)}</td><td>${c.is_owner ? '—' : `<button type="button" class="petit" data-statut-marchand="${c.id}" data-statut="${c.account_status === 'suspended' ? 'active' : 'suspended'}">${c.account_status === 'suspended' ? 'Réactiver' : 'Suspendre'}</button> <button type="button" class="petit danger" data-statut-marchand="${c.id}" data-statut="removed">Retirer</button>`}</td></tr>`).join('')}
            </tbody></table></div>` : '<p class="aide">Aucun compte associé.</p>'}</div>`;
        VenueFeatures.panel(detail,id,'admin').catch(()=>{});
        detail.querySelector('#enregistrer-quota').addEventListener('click', async () => {
          const lire = (champ) => champ.value.trim() === '' ? null : Number(champ.value);
          const maxMerchants = lire(detail.querySelector('#quota-merchants'));
          const maxManagers = lire(detail.querySelector('#quota-managers'));
          const maxServers = lire(detail.querySelector('#quota-servers'));
          const maxHotelStaff=lire(detail.querySelector('#quota-hotel-staff'));
          const zoneMessage = detail.querySelector('#message-quota');
          if ([maxMerchants,maxManagers,maxServers,maxHotelStaff].some((v) => v !== null && (!Number.isInteger(v) || v < 0 || v > 500))) {
            message(zoneMessage, 'Indiquez un entier entre 0 et 500, ou laissez vide pour aucune limite.', 'erreur'); return;
          }
          try {
            const r = await API.put(`/api/admin/venues/${id}/quotas`, { maxMerchants,maxManagers,maxServers,maxHotelStaff });
            for (const [identifiant, quota] of [['#quota-merchants',r.merchants],['#quota-managers',r.managers],['#quota-servers',r.servers],['#quota-hotel-staff',r.hotelStaff]]) {
              const champ = detail.querySelector(identifiant);
              champ.value = quota.maximum === null ? '' : quota.maximum;
              const resumeQuota = champ.parentElement.querySelector('small');
              if (resumeQuota) resumeQuota.textContent = `${quota.texte}${quota.restants === null ? '' : ` · ${quota.restants} place(s) libre(s)`}`;
            }
            message(zoneMessage, `Limites enregistrées : ${r.merchants.texte}, ${r.managers.texte}, ${r.servers.texte}.`, 'succes');
          } catch (erreur) { message(zoneMessage, erreur.message, 'erreur'); }
        });
        detail.querySelector('#ajouter-marchand').addEventListener('click', async () => {
          const userId = detail.querySelector('#quota-marchand-a-ajouter').value;
          if (!userId) return;
          try { await API.post(`/api/admin/venues/${id}/merchant-accounts`, { userId }); selectVenue.dispatchEvent(new Event('change')); }
          catch (erreur) { message(detail.querySelector('#message-quota'), erreur.message, 'erreur'); }
        });
        detail.querySelectorAll('[data-statut-marchand]').forEach((bouton) => bouton.addEventListener('click', async () => {
          const statut = bouton.dataset.statut;
          if (statut === 'removed' && !await confirmer({ titre: 'Retirer ce compte Marchand ?',
            texte: 'Le lien avec cet établissement sera clôturé et une place sera libérée. Le compte et ses données ne seront pas supprimés.',
            libelle: 'Retirer le lien', danger: true })) return;
          try { await API.post(`/api/admin/venues/${id}/merchant-accounts/${bouton.dataset.statutMarchand}/status`, { status: statut }); selectVenue.dispatchEvent(new Event('change')); }
          catch (erreur) { message(detail.querySelector('#message-quota'), erreur.message, 'erreur'); }
        }));
      } catch (erreur) { detail.innerHTML = `<p class="message visible erreur">${echapper(erreur.message)}</p>`; }
    });
  }

  return { vue, ogevent: () => vue(true), fiche, qrPublics, quotas };
})();
