/* Rubrique « Mon équipe » : les comptes des membres, leurs droits, leur activité.
   Cette rubrique est réservée aux personnes qui possèdent la permission `venue.manage_staff`.
   Les droits proposés sont calculés par le serveur (`accordables`) ; un droit décoché est
   enregistré comme un retrait explicite, qui prime sur le rôle. Le serveur revérifie tout. */

window.VUES_EQUIPE = (() => {
  'use strict';

  const { echapper, fcfa, dateHeure, message, chargement, vide, modale } = UI;

  const LIBELLES_DROITS = {
    'venue.view': 'Consulter l’établissement',
    'venue.view_stats': 'Voir les statistiques',
    'catalog.view': 'Consulter le menu',
    'tables.view': 'Voir les tables',
    'tables.occupy': 'Occuper une table',
    'tables.release': 'Libérer une table',
    'orders.view': 'Consulter les commandes',
    'orders.create': 'Créer une commande',
    'orders.update_status': 'Faire avancer une commande',
    'orders.cancel': 'Annuler une commande',
    'orders.accept': 'Accepter une commande',
    'orders.refuse': 'Refuser une commande',
    'payments.view': 'Consulter les paiements',
    'payments.record': 'Encaisser (enregistrer un paiement)',
    'tables.assign': 'Attribuer des tables à un membre',
    'stock.purchase': 'Enregistrer un achat de stock',
    'stock.transfer': 'Transférer du stock',
    'consignment.view': 'Consulter les consignations',
    'consignment.create': 'Enregistrer une consignation',
    'hotel.rooms': 'Gérer les chambres',
    'hotel.reservations': 'Gérer les réservations hôtelières',
    'notifications.view': 'Recevoir les notifications',
  };
  const libelleDroit = (code) => LIBELLES_DROITS[code] || code;

  const STATUT_MEMBRE = {
    active: { libelle: 'Actif', classe: 'succes' },
    suspended: { libelle: 'Suspendu', classe: 'erreur' },
    invited: { libelle: 'Invité', classe: 'info' },
  };

  function motDePasseAleatoire() {
    // Trois mots simples + deux chiffres : facile à dicter au téléphone, robuste.
    const mots = ['baobab', 'palmier', 'calebasse', 'lagune', 'coco', 'manguier', 'sable', 'marché', 'charbon', 'harmattan'];
    const tirer = () => mots[Math.floor(Math.random() * mots.length)];
    const chiffres = String(Math.floor(10 + Math.random() * 89));
    const choix = [tirer(), tirer()].map((mot) => mot.charAt(0).toUpperCase() + mot.slice(1));
    return `${choix[0]}-${choix[1]}-${chiffres}9!`;
  }

  async function vue(conteneur, etat) {
    const permis = await VUES_COMMANDES.chargerEtat(etat);
    const venue = etat.etablissement && etat.etablissement.id;
    if (!permis.peut.equipe) {
      conteneur.innerHTML = `
        <div class="entete-page"><div><h1>Mon Équipe</h1></div></div>
        <div class="message avertissement">Cette rubrique est réservée aux personnes qui gèrent le personnel.
          Si vous devez disposer de ces droits, adressez-vous au responsable de l’établissement.
          Votre compte ne permet aucune modification : rien n’est masqué par erreur, le serveur refuserait l’accès.</div>`;
      return;
    }
    if (!venue) {
      conteneur.innerHTML = `<div class="entete-page"><div><h1>Mon Équipe</h1></div></div>
        <div class="message avertissement">Aucun établissement n’est rattaché à votre compte.</div>`;
      return;
    }

    conteneur.innerHTML = `
      <div class="entete-page">
        <div>
          <div class="fil">${echapper((etat.etablissement && etat.etablissement.name) || '')}</div>
          <h1>Mon Équipe</h1>
          <p class="petit-texte">Chaque membre a son propre compte : aucun identifiant partagé. Les droits sont vérifiés par le serveur à chaque action.</p>
        </div>
        <button class="bouton" type="button" id="ajouter-membre">Ajouter un membre</button>
      </div>
      <div id="liste-equipe">${chargement('Chargement de l’équipe…')}</div>`;

    const zone = conteneur.querySelector('#liste-equipe');
    let donnees = null;

    const pastille = (statut) => {
      const info = STATUT_MEMBRE[statut] || { libelle: statut, classe: 'info' };
      return `<span class="etiquette ${info.classe}">${echapper(info.libelle)}</span>`;
    };

    const dessiner = () => {
      const membres = donnees.membres || [];
      if (!membres.length) {
        zone.innerHTML = vide({ titre: 'Aucun membre pour le moment',
          texte: 'Ajoutez un serveur ou un gérant : il recevra un identifiant et un mot de passe initial à changer dès la première connexion.' });
        return;
      }
      zone.innerHTML = `
        <div class="grille-equipe">${membres.map((membre) => {
    const droits = (membre.permissions || []);
    const apercu = droits.slice(0, 5).map((code) => `<span class="jeton">${echapper(libelleDroit(code))}</span>`).join('');
    const reste = droits.length - 5;
    return `<article class="carte-membre" data-membre="${echapper(membre.id)}">
            <header>
              <div class="avatar" aria-hidden="true">${echapper((membre.display_name || '?').slice(0, 1).toUpperCase())}</div>
              <div style="min-width:0">
                <div class="nom">${echapper(membre.display_name)}</div>
                <div class="petit-texte">${echapper(membre.role_libelle)} · identifiant ${echapper(membre.username)}</div>
              </div>
              ${pastille(membre.status)}
            </header>
            ${['waiter','waitress'].includes(membre.role_code)?`<div class="ligne-detail"><span>Numéro de service</span><strong>${echapper(membre.employee_code||'À attribuer')}</strong> <button class="bouton secondaire petit" type="button" data-action="numero">Attribuer / modifier</button></div>`:''}
            <div class="ligne-detail"><span>Téléphone</span><strong>${echapper(membre.phone || '—')}</strong></div>
            <div class="ligne-detail"><span>Dernière connexion</span><strong>${membre.last_login_at ? dateHeure(membre.last_login_at) : 'Jamais'}</strong></div>
            <div class="ligne-detail"><span>Activité (24 h)</span><strong>${membre.actions_24h || 0} action(s)</strong></div>
            <div class="droits-membre">${apercu}${reste > 0 ? `<span class="jeton plus">+${reste}</span>` : ''}
              ${droits.length === 0 ? '<span class="petit-texte">Aucun droit accordé.</span>' : ''}</div>
            <div class="actions-membre">
              <button class="bouton secondaire petit" type="button" data-action="permissions">Modifier les droits</button>
              <button class="bouton secondaire petit" type="button" data-action="activite">Activité</button>
              <button class="bouton danger petit" type="button" data-action="reinitialiser">Réinitialiser l’accès</button>
              ${membre.status === 'active'
    ? '<button class="bouton danger petit" type="button" data-action="suspendre">Suspendre</button>'
    : '<button class="bouton secondaire petit" type="button" data-action="reactiver">Réactiver</button>'}
            </div>
          </article>`;
  }).join('')}</div>`;
    };

    const charger = async () => {
      try {
        donnees = await API.get(`/api/venues/${venue}/staff`);
        dessiner();
      } catch (erreur) {
        if (erreur.code === 'SESSION') return;
        zone.innerHTML = `<div class="message erreur">${echapper(erreur.message)}</div>`;
      }
    };

    // ------------------------------------------------------------ ajouter un membre
    conteneur.querySelector('#ajouter-membre').addEventListener('click', () => {
      const proposition = motDePasseAleatoire();
      let termine = false;
      modale({
        titre: 'Ajouter un membre à l’équipe',
        taille: '620px',
        corps: `
          <div class="champ"><label for="m-nom">Nom et prénom</label><input id="m-nom" maxlength="120" autocomplete="off"></div>
          <div class="champ"><label for="m-tel">Téléphone</label><input id="m-tel" inputmode="tel" placeholder="0700000000"></div>
          <div class="champ"><label for="m-identifiant">Identifiant de connexion</label>
            <input id="m-identifiant" maxlength="40" autocomplete="off" placeholder="ex. equipe du soir">
            <span class="petit-texte">Les majuscules et les espaces sont acceptés. L’identifiant doit être unique sur la plateforme, sans distinction de casse. L’arobase est réservée aux adresses e-mail.</span></div>
          <div class="champ"><label for="m-role">Rôle</label>
            <select id="m-role">${(donnees.roles || []).map((role) => `<option value="${echapper(role.code)}">${echapper(role.libelle)}</option>`).join('')}</select></div>
          <div class="champ"><label for="m-numero">Numéro de service (obligatoire pour serveur ou serveuse)</label><input id="m-numero" inputmode="numeric" maxlength="6"></div>
          <div class="champ"><label for="m-mdp">Mot de passe initial</label>
            <input id="m-mdp" value="${echapper(proposition)}">
            <span class="petit-texte">Changement imposé à la première connexion. Notez-le : il ne sera plus affiché.</span></div>
          <div class="champ"><label>Droits accordés en plus du rôle</label>
            <div class="grille-droits" id="m-droits">${(donnees.accordables || []).map((code) => `
              <label class="ligne-droit"><input type="checkbox" value="${echapper(code)}"> ${echapper(libelleDroit(code))}</label>`).join('')}</div>
            <span class="petit-texte">Un serveur n’obtient pas tout par défaut : cochez ce qui est nécessaire.</span></div>
          <div class="message erreur" id="m-erreur" hidden></div>`,
        actions: [
          { cle: 'annuler', libelle: 'Annuler', classe: 'secondaire', auClic: ({ fermer }) => { termine = true; fermer(); } },
          { cle: 'valider', libelle: 'Créer le compte', auClic: async ({ dialogue, fermer }) => {
            const erreur = dialogue.querySelector('#m-erreur');
            const corps = {
              displayName: dialogue.querySelector('#m-nom').value.trim(),
              phone: dialogue.querySelector('#m-tel').value.trim(),
              username: dialogue.querySelector('#m-identifiant').value.trim(),
              role: dialogue.querySelector('#m-role').value,
              employeeCode: dialogue.querySelector('#m-numero').value.trim(),
              password: dialogue.querySelector('#m-mdp').value,
              permissions: [...dialogue.querySelectorAll('#m-droits input:checked')].map((c) => c.value),
            };
            try {
              if(['waiter','waitress'].includes(corps.role)&&! /^(?!0+$)[0-9]{1,6}$/.test(corps.employeeCode))throw Error('Attribuez un numéro positif au serveur (1 à 6 chiffres).');
              const resultat = await API.post(`/api/venues/${venue}/staff`, corps);
              termine = true; fermer();
              afficherIdentifiants(resultat);
              await charger();
            } catch (erreurApi) { erreur.textContent = erreurApi.message; erreur.hidden = false; }
          } },
        ],
        auFermer: () => { if (!termine) termine = true; },
      });
    });

    /** Les identifiants ne sont affichés qu'UNE fois : ni relisibles, ni renvoyés par l'API. */
    function afficherIdentifiants(resultat, apresReinitialisation = false) {
      modale({
        titre: apresReinitialisation ? 'Nouveau mot de passe temporaire' : 'Compte créé',
        corps: `<p>${apresReinitialisation
    ? `L’accès de <strong>${echapper(resultat.display_name || 'ce membre')}</strong> a été réinitialisé. Toutes ses sessions ont été fermées.`
    : `Le compte de <strong>${echapper(resultat.display_name)}</strong> est créé.`}</p>
          <div class="identifiants">
            <div class="ligne-detail"><span>Identifiant</span><strong>${echapper(resultat.username || resultat.identifiant || '')}</strong></div>
            <div class="ligne-detail"><span>Mot de passe</span><strong>${echapper(resultat.mot_de_passe_initial)}</strong></div>
          </div>
          <div class="message avertissement">Communiquez ces informations à la personne concernée : le mot de passe n’est plus affiché ensuite.
          Un changement lui sera demandé dès sa première connexion.</div>`,
        actions: [
          { cle: 'copier', libelle: 'Copier', classe: 'secondaire', auClic: async ({ dialogue }) => {
            const texte = `Identifiant : ${resultat.username || resultat.identifiant}\nMot de passe : ${resultat.mot_de_passe_initial}`;
            try { await navigator.clipboard.writeText(texte); message('Copié.', 'succes'); } catch (_) {
              message('Copie impossible sur cet appareil : notez-les à la main.', 'avertissement');
            }
          } },
          { cle: 'fermer', libelle: 'J’ai noté', auClic: ({ fermer }) => fermer() },
        ],
      });
    }

    // ------------------------------------------------------------ actions sur un membre
    zone.addEventListener('click', async (evenement) => {
      const bouton = evenement.target.closest('button[data-action]');
      if (!bouton) return;
      const carte = bouton.closest('[data-membre]');
      const memberId = carte.dataset.membre;
      const membre = (donnees.membres || []).find((m) => m.id === memberId);
      if (!membre) return;
      bouton.disabled = true;
      try {
        if(bouton.dataset.action==='numero'){
          modale({titre:'Numéro de service',corps:`<label>Numéro <input id="numero-service" inputmode="numeric" maxlength="6" value="${echapper(membre.employee_code||'')}"></label><p role="alert"></p>`,actions:[{cle:'valider',libelle:'Enregistrer',attendre:true,auClic:async({dialogue,fermer})=>{const n=dialogue.querySelector('input').value.trim();try{if(!/^(?!0+$)[0-9]{1,6}$/.test(n))throw Error('Saisissez un numéro positif (1 à 6 chiffres).');await API.patch(`/api/venues/${venue}/staff/${memberId}`,{employeeCode:n});fermer();await charger();}catch(e){dialogue.querySelector('[role=alert]').textContent=e.message;}}}]});return;
        }
        if (bouton.dataset.action === 'permissions') { ouvrirDroits(membre); return; }
        if (bouton.dataset.action === 'activite') { await ouvrirActivite(membre); return; }
        if (bouton.dataset.action === 'reinitialiser') { await reinitialiser(membre); return; }
        if (bouton.dataset.action === 'suspendre') {
          const raison = await UI.demanderMotif({
            titre: `Suspendre ${membre.display_name} ?`,
            texte: 'Son accès est coupé immédiatement : toutes ses sessions ouvertes sont fermées. Son compte et son historique sont conservés.',
            libelleConfirmation: 'Suspendre',
          });
          if (!raison) return;
          await API.post(`/api/venues/${venue}/staff/${memberId}/statut`, { statut: 'suspended', motif: raison });
          message('Accès suspendu. Les sessions ouvertes ont été fermées.', 'succes');
        }
        if (bouton.dataset.action === 'reactiver') {
          await API.post(`/api/venues/${venue}/staff/${memberId}/statut`, { statut: 'active' });
          message('Accès réactivé.', 'succes');
        }
        await charger();
      } catch (erreur) {
        if (erreur.code !== 'SESSION') message(erreur.message, 'erreur');
      } finally { bouton.disabled = false; }
    });

    async function ouvrirActivite(membre) {
      let activite;
      try {
        activite = await API.get(`/api/venues/${venue}/staff/${membre.id}/activite`);
      } catch (erreur) { message(erreur.message, 'erreur'); return; }
      modale({
        titre: `Activité de ${membre.display_name}`,
        taille: '680px',
        corps: `
          <h3>Dernières actions</h3>
          ${(activite.actions || []).length ? `<ul class="journal-commande">${activite.actions.map((ligne) => `
            <li><span>${dateHeure(ligne.occurred_at)}</span><span>${echapper(ligne.summary || ligne.action)}</span></li>`).join('')}</ul>`
    : '<p class="petit-texte">Aucune action enregistrée.</p>'}
          <h3>Commandes prises en compte</h3>
          ${(activite.commandes || []).length ? `<ul class="journal-commande">${activite.commandes.map((commande) => `
            <li><span>${echapper(commande.reference)}</span><span>${dateHeure(commande.created_at)}</span>
              <span>${fcfa(commande.total_xof)}</span></li>`).join('')}</ul>`
    : '<p class="petit-texte">Aucune commande traitée par ce compte.</p>'}`,
        actions: [{ cle: 'fermer', libelle: 'Fermer', classe: 'secondaire' }],
      });
    }

    function ouvrirDroits(membre) {
      const accordables = donnees.accordables || [];
      const siens = new Set(membre.permissions || []);
      modale({
        titre: `Droits de ${membre.display_name}`,
        taille: '620px',
        corps: `<p class="petit-texte">Décocher un droit l’enregistre comme un retrait explicite : il s’applique même si le rôle le prévoit.
            Vous ne pouvez accorder que des droits que vous possédez vous-même.</p>
          <div class="grille-droits" id="droits-membre">${accordables.map((code) => `
            <label class="ligne-droit"><input type="checkbox" value="${echapper(code)}" ${siens.has(code) ? 'checked' : ''}>
              ${echapper(libelleDroit(code))}</label>`).join('')}</div>
          <div class="message erreur" id="droits-erreur" hidden></div>`,
        actions: [
          { cle: 'annuler', libelle: 'Annuler', classe: 'secondaire', auClic: ({ fermer }) => fermer() },
          { cle: 'valider', libelle: 'Enregistrer', auClic: async ({ dialogue, fermer }) => {
            const erreur = dialogue.querySelector('#droits-erreur');
            const coches = new Set([...dialogue.querySelectorAll('#droits-membre input:checked')].map((c) => c.value));
            const ajouter = [...coches].filter((code) => !siens.has(code));
            const retirer = [...siens].filter((code) => accordables.includes(code) && !coches.has(code));
            if (!ajouter.length && !retirer.length) { fermer(); message('Aucun changement : les droits sont identiques.', 'info'); return; }
            try {
              await API.put(`/api/venues/${venue}/staff/${membre.id}/permissions`, { permissions: ajouter, retirer });
              fermer();
              message(`Droits mis à jour (+${ajouter.length}, −${retirer.length}). Effet immédiat.`, 'succes');
              await charger();
            } catch (erreurApi) { erreur.textContent = erreurApi.message; erreur.hidden = false; }
          } },
        ],
      });
    }

    async function reinitialiser(membre) {
      modale({titre:`Réinitialiser l’accès de ${membre.display_name}`,
        corps:'<p>Un code à usage unique valable 30 minutes sera créé. Les anciennes sessions seront fermées.</p><p role="status"></p>',
        actions:[{cle:'annuler',libelle:'Annuler',classe:'secondaire',auClic:({fermer})=>fermer()},
          {cle:'valider',libelle:'Générer le code',classe:'danger',auClic:async({dialogue,fermer})=>{
            try {
              const {code}=await API.post(`/api/venues/${venue}/staff/${membre.id}/code-acces`,{});
              fermer();
              modale({titre:'Code temporaire',corps:`<p><code style="overflow-wrap:anywhere">${echapper(code)}</code></p><p>À saisir sur <a href="/reinitialiser/">la page de réinitialisation</a>.</p>`,actions:[{cle:'fermer',libelle:'Fermer',auClic:({fermer:f})=>f()}]});
            }catch(e){dialogue.querySelector('[role=status]').textContent=e.message;}
          }}]});
    }

    await charger();
    window.SuiviVue?.lancer({anchor:zone,root:conteneur,lire:()=>API.get(`/api/venues/${venue}/staff`),initial:donnees,afficher:next=>{donnees=next;dessiner();}});
  }

  return { vue, LIBELLES_DROITS, libelleDroit };
})();
