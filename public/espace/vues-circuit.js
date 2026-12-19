/* ============================================================================================
   LES TROIS VUES DU SERVICE — Nouvelle / Acceptée / Servie (demande du 1er décembre 2025).
   --------------------------------------------------------------------------------------------
   Avant : six onglets et une fiche d'encaissement à remplir (montant, moyen, référence).
   Après : trois vues, deux gestes. « Accepter » puis « Servie ». Rien n'est ressaisi : le total
   vient du panier, l'auteur et l'heure sont posés par le serveur.

   Ce fichier ne remplace pas l'historique : `historique()` reste la vue de consultation
   complète, avec les paiements détaillés quand il y en a.
   ============================================================================================ */

window.VUES_CIRCUIT = (() => {
  'use strict';

  const { echapper, fcfa, message, chargement, vide } = UI;

  const ETAPES = [
    { cle: 'nouvelle', titre: 'Nouvelles', sousTitre: 'À accepter', couleur: 'nouvelle' },
    { cle: 'acceptee', titre: 'Acceptées', sousTitre: 'En cours de service', couleur: 'acceptee' },
    { cle: 'servie', titre: 'Servi(es)', sousTitre: 'Aujourd’hui · total du jour', couleur: 'servie' },
  ];

  const heure = (valeur) => {
    if (!valeur) return '—';
    const date = new Date(valeur);
    if (Number.isNaN(date.getTime())) return '—';
    const h = date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    return date.toDateString() === new Date().toDateString()
      ? h : `${date.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })} ${h}`;
  };

  const venueId = (etat) => (etat.etablissement && etat.etablissement.id) || null;

  /** « 3 min », « 12 min » : le personnel voit d'un coup d'œil ce qui attend depuis longtemps. */
  function attente(createdAt) {
    const debut = new Date(createdAt).getTime();
    if (!debut) return '';
    const minutes = Math.max(0, Math.round((Date.now() - debut) / 60000));
    if (minutes < 1) return 'à l’instant';
    if (minutes < 60) return `il y a ${minutes} min`;
    const heures = Math.floor(minutes / 60);
    return `il y a ${heures} h ${minutes % 60 ? `${minutes % 60} min` : ''}`.trim();
  }

  const articles = (commande) => {
    const liste = commande.articles || [];
    if (!liste.length) return '<li class="petit-texte">Aucun article enregistré.</li>';
    return liste.map((article) => `<li>
      <span class="quantite">${Number(article.quantite) || 1}×</span>
      <span class="nom">${echapper(article.nom)}</span>
      <span class="prix">${fcfa(article.prix * (Number(article.quantite) || 1))}</span>
    </li>`).join('');
  };

  const numero = (commande) => echapper(
    commande.order_number ? `CMD-${String(commande.order_number).padStart(5, '0')}` : (commande.reference || '—'));

  /**
   * Carte d'une commande. `vue` décide des gestes :
   *   nouvelle  → Accepter (et Annuler pour qui en a le droit)
   *   acceptee  → Servie
   *   servie    → aucune action (elle est terminée)
   */
  function notesCuisine83(note) {
    const texte=String(note||'').trim();
    if(!texte)return '';
    const kits=[], autres=[];
    for(const partie of texte.split(/\s+\|\s+/)){
      if(!partie.startsWith('[KIT]')){autres.push(partie);continue;}
      for(const morceau of partie.replace(/^\[KIT\]\s*/, '').split(/\s*;\s*(?=(?:\[KIT\]\s*)?\d+\s*×\s*Kit\b)/i)){
        const propre=morceau.replace(/^\[KIT\]\s*/,'');
        const m=propre.match(/^(\d+)\s*×\s*Kit (uniforme|mixte)\s*—\s*(?:\d+ boissons au total\s*:\s*)?(.+)$/i);
        if(!m){kits.push(`<li>${echapper(propre)}</li>`);continue;}
        const lignes=m[3].split(/\s+\+\s+(?=\d+\s*×\s*)/).map(l=>l.trim()).filter(Boolean);
        const parts=lignes.map(l=>l.match(/^(\d+)\s*×\s*(.+)$/));
        const taille=parts.every(Boolean)?parts.reduce((n,l)=>n+Number(l[1]),0)/Number(m[1]):0;
        const uniformes=m[2].toLowerCase()==='uniforme'&&taille>0&&Number.isInteger(taille)&&parts.every(l=>l&&Number(l[1])%taille===0);
        kits.push(`<li style="margin:.4em 0"><strong style="color:#a74800">${echapper(m[1]+' × Kit '+m[2])}</strong><ul style="margin:.2em 0 .5em;padding-left:1.3em">${lignes.map((l,i)=>`<li>${echapper(l)}${uniformes?` <span>(${Number(parts[i][1])/taille} kit${Number(parts[i][1])/taille===1?'':'s'})</span>`:''}</li>`).join('')}</ul></li>`);
      }
    }
    const prep=kits.length?`<div class="observation" data-composition-kits style="font-size:1rem;line-height:1.45"><strong>Composition des kits :</strong><ul style="padding-left:1.3em;margin:.3em 0">${kits.join('')}</ul></div>`:'';
    return prep+(autres.length?`<p class="observation"><strong>Note :</strong> ${echapper(autres.join(' | '))}</p>`:'');
  }

  function carte(commande, vue, { peut = {} } = {}) {
    const id = echapper(commande.id);
    const gestes = [];
    if (vue === 'nouvelle') {
      if (peut.accepter) gestes.push(`<button class="bouton" type="button" data-geste="accepter" data-id="${id}">Accepter</button>`);
      if (peut.annuler) gestes.push(`<button class="bouton discret" type="button" data-geste="annuler" data-id="${id}">Annuler</button>`);
    }
    if (vue === 'acceptee' && peut.servir) {
      gestes.push(`<button class="bouton" type="button" data-geste="servir" data-id="${id}">Servir</button>`);
    }
    if (vue === 'acceptee' && peut.annuler) {
      gestes.push(`<button class="bouton discret" type="button" data-geste="annuler" data-id="${id}">Annuler</button>`);
    }

    const faits = vue === 'servie'
      ? `<div class="faits-commande">
           <span>Servie à ${heure(commande.served_at)}</span>
           ${commande.servie_par ? `<span>par ${echapper(commande.servie_par)}</span>` : ''}
         </div>`
      : `<div class="faits-commande">
           <span>Reçue à ${heure(commande.created_at)}</span>
           <span class="attente">${echapper(attente(commande.created_at))}</span>
           ${commande.acceptee_par ? `<span>Acceptée par ${echapper(commande.acceptee_par)}</span>` : ''}
         </div>`;

    return `<article class="carte-commande carte-circuit etape-${vue}" data-commande="${id}">
      <header class="entete-commande">
        <div>
          <div class="numero">${numero(commande)}</div>
          <div class="sous md-commande-focus md-table-reception">${commande.table_label ? echapper(commande.table_label) : 'Sans table'}</div>
        </div>
        <span class="total md-commande-focus">Total : ${fcfa(commande.total_xof)}</span>
      </header>
      <div class="client-ligne">
        <strong>${echapper(commande.customer_name || 'Client')}</strong>
        ${commande.customer_phone
    ? `<a class="petit-texte" href="tel:${echapper(String(commande.customer_phone).replace(/[^0-9+]/g, ''))}">${echapper(commande.customer_phone)}</a>`
    : '<span class="petit-texte">Téléphone non communiqué</span>'}
        ${commande.prise_par?`<span class="md-personnel">(personnel)</span> `:''}
      </div>
      <ul class="articles-commande">${articles(commande)}</ul>
      ${commande.prise_par?`<p class="observation">Prise par : ${echapper(commande.prise_par)}</p>`:''}
      ${notesCuisine83(commande.customer_note)}
      ${faits}
      ${gestes.length ? `<div class="actions-commande">${gestes.join('')}</div>`
    : (vue === 'servie' ? '' : '<div class="actions-commande"><span class="petit-texte">Votre compte peut consulter, pas traiter.</span></div>')}
    </article>`;
  }

  /** Le bandeau d'état du temps réel : le personnel sait toujours s'il est à jour. */
  function bandeauFlux() {
    return `<div id="bandeau-circuit" class="bandeau-flux" hidden></div>`;
  }

  const TEXTES_FLUX = {
    'hors-ligne': 'Hors ligne : les commandes déjà reçues restent affichées. Le suivi reprendra au retour du réseau.',
    reconnexion: 'Suivi interrompu : nouvelle tentative automatique. Le compteur reste vérifié toutes les 20 secondes.',
    secours: 'Le temps réel est indisponible : le compteur est vérifié toutes les 20 secondes. Les commandes ne sont pas perdues.',
    'en-ligne': '',
    inconnu: '',
  };

  function peindreBandeau(conteneur, type) {
    const bandeau = conteneur.querySelector('#bandeau-circuit');
    if (!bandeau) return;
    const texte = TEXTES_FLUX[type] ?? '';
    bandeau.hidden = !texte;
    if (texte) { bandeau.className = `bandeau-flux ${type}`; bandeau.textContent = texte; }
  }

  /**
   * Vue principale du service. Une seule rubrique « Commandes », trois vues en onglets.
   * L’accès normal ouvre les nouvelles commandes ; une notification peut cibler une étape.
   */
  function service() {
    return async (conteneur, etat) => {
      if (!venueId(etat)) {
        conteneur.innerHTML = `<div class="message avertissement">Aucun établissement n’est rattaché à votre compte.</div>`;
        return;
      }
      const peut = (etat.compte && etat.compte.peut) || {};
      if (!peut.commandes) {
        conteneur.innerHTML = `<div class="entete-page"><div><h1>Commandes</h1></div></div>
          <div class="message avertissement">Votre compte n’a pas accès aux commandes de cet établissement.</div>`;
        return;
      }
      const droits = {
        accepter: Boolean(peut.accepter || peut.refuser),
        servir: Boolean(peut.avancer || peut.servir || peut.accepter),
        annuler: Boolean(peut.annuler),
      };

      const demandee = new URLSearchParams(location.hash.split('?')[1] || '').get('etape');
      let vue = demandee || 'nouvelle';
      if (!ETAPES.some((e) => e.cle === vue)) vue = 'nouvelle';

      conteneur.innerHTML = `
        <div class="entete-page">
          <div>
            <div class="fil">${echapper((etat.etablissement && etat.etablissement.name) || '')}</div>
            <h1>Commandes</h1>
            <p class="petit-texte">Le client scanne, choisit, envoie. Vous acceptez, puis sélectionnez <strong>Servir</strong>.
            Aucun montant à ressaisir : tout vient du panier. Mise à jour automatique.</p>
          </div>
        </div>
        ${bandeauFlux()}
        <div class="onglets-etapes" role="tablist" aria-label="Étapes des commandes">
          ${ETAPES.map((e) => `<button type="button" role="tab" class="onglet-etape ${e.couleur}"
            data-etape="${e.cle}" aria-selected="${e.cle === vue}">
            <span class="pastille-etape" data-pastille="${e.cle}">0</span>
            <span class="libelle">${e.titre}</span>
            <span class="sous-titre">${e.sousTitre}</span>
          </button>`).join('')}
        </div>
        <div id="zone-circuit">${chargement('Chargement des commandes…')}</div>`;

      const zone = conteneur.querySelector('#zone-circuit');

      const dessinerPastilles = (compteurs) => {
        if (!compteurs) return;
        const valeurs = { nouvelle: compteurs.nouvelle, acceptee: compteurs.acceptee, servie: compteurs.servie_jour };
        Object.entries(valeurs).forEach(([cle, valeur]) => {
          const pastille = conteneur.querySelector(`[data-pastille="${cle}"]`);
          if (!pastille) return;
          pastille.textContent = String(Number(valeur) || 0);
          pastille.classList.toggle('vide', !Number(valeur));
        });
      };

      let commandes = [];
      let totalEncaisseDuJour = 0;
      let nombreRecusDuJour = 0;

      const dessiner = () => {
        conteneur.querySelectorAll('.onglet-etape').forEach((bouton) => {
          bouton.setAttribute('aria-selected', String(bouton.dataset.etape === vue));
        });
        if (!commandes.length) {
          const textes = {
            nouvelle: ['Aucune nouvelle commande', 'Dès qu’un client envoie une commande depuis un QR code, elle apparaît ici — sans recharger la page.'],
            acceptee: ['Aucune commande acceptée en cours', 'Les commandes que vous acceptez restent ici jusqu’à ce qu’elles soient servies.'],
            servie: ['Aucune commande servie aujourd’hui', 'Les commandes marquées « Servie » s’ajoutent ici, avec l’heure et le nom du serveur.'],
          }[vue];
          zone.innerHTML = vide({ titre: textes[0], texte: textes[1] });
          return;
        }
        const total = vue === 'servie' ? totalEncaisseDuJour : 0;
        const nombreServies = vue === 'servie' ? nombreRecusDuJour : commandes.length;
        zone.innerHTML = `${vue === 'servie' ? `<div class="resume-servies">
            <strong>${nombreServies} commande${nombreServies > 1 ? 's' : ''} servie${nombreServies > 1 ? 's' : ''}</strong>
            <span>Total Encaissé : ${fcfa(total)}</span>
          </div>` : ''}
          <div class="grille-commandes">${commandes.map((c) => carte(c, vue, { peut: droits })).join('')}</div>`;
      };

      let revision=0,snapshot='',enLecture=false;
      const occupe=()=>zone.contains(document.activeElement)||zone.querySelector('button:disabled')||document.querySelector('dialog[open]');
      const charger = async ({ silencieux = false, fond = false } = {}) => {
        if(fond&&(enLecture||occupe()||document.hidden||!navigator.onLine))return;
        const n=++revision,etape=vue;enLecture=true;
        try {
          const donnees = await CIRCUIT.lire(etape);
          if(n!==revision||!zone.isConnected||(fond&&occupe()))return;
          const prochain=JSON.stringify([etape,donnees]);if(fond&&snapshot===prochain)return;snapshot=prochain;
          commandes = donnees.commandes || [];
          if (vue === 'servie') {
            totalEncaisseDuJour = Number(donnees.total) || 0;
            nombreRecusDuJour = Number(donnees.reçus ?? commandes.length) || 0;
          } else {
            totalEncaisseDuJour = 0;
            nombreRecusDuJour = 0;
          }
          dessinerPastilles(donnees.compteurs);
          dessiner();
        } catch (erreur) {
          if (n!==revision||erreur.code === 'SESSION') return;
          if (!silencieux) {
            zone.innerHTML = `<div class="message erreur">${echapper(erreur.message)}</div>
              <button class="bouton secondaire" type="button" id="relancer-circuit">Réessayer</button>`;
            zone.querySelector('#relancer-circuit')?.addEventListener('click', () => charger());
          }
        }finally{if(n===revision)enLecture=false;}
      };

      const changerVue = async (nouvelleVue) => {
        vue = nouvelleVue;
        if(window.scrollY>0)zone.style.minHeight=Math.ceil(zone.getBoundingClientRect().height)+'px';
        else zone.style.minHeight='';
        conteneur.querySelectorAll('.onglet-etape').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.etape===vue)));
        zone.setAttribute('aria-busy','true');
        try{await charger();}finally{zone.removeAttribute('aria-busy');}
      };

      conteneur.querySelectorAll('.onglet-etape').forEach((bouton) => {
        bouton.addEventListener('click', () => changerVue(bouton.dataset.etape));
      });

      // Un seul écouteur pour les gestes : les cartes sont redessinées à chaque changement.
      zone.addEventListener('click', async (evenement) => {
        const bouton = evenement.target.closest('button[data-geste]');
        if (!bouton) return;
        const { geste, id } = bouton.dataset;
        const commande = commandes.find((c) => c.id === id);
        bouton.disabled = true;

        if (geste === 'annuler' && !window.confirm(
          `Annuler la commande ${commande ? numero(commande) : ''} ? Le stock réservé sera rendu.`)) {
          bouton.disabled = false; return;
        }
        try {
          await CIRCUIT.agir(geste, id, geste === 'annuler' ? { motif: 'annulée depuis le poste de service' } : {});
          if (geste === 'accepter') {
            message(`Commande acceptée. Elle est maintenant dans « Acceptées ».`, 'succes');
            // Le geste utile ensuite est de la servir : on emmène le serveur au bon endroit.
            await changerVue('acceptee');
          } else if (geste === 'servir') {
            message('Commande servie. Le règlement est enregistré, l’heure et votre nom aussi.', 'succes');
            await charger({ silencieux: true });
          } else {
            await charger({ silencieux: true });
          }
        } catch (erreur) {
          if (erreur.code !== 'SESSION') {
            message(erreur.code === 'NOT_ACCEPTED'
              ? 'Acceptez la commande avant de la marquer servie.'
              : erreur.message, 'erreur');
            await charger({ silencieux: true });
          }
        } finally {
          bouton.disabled = false;
        }
      });

      // Le flux global prévient : nouvelle commande, compteurs, état. Aucun rechargement manuel.
      const retirer = [
        // L'alerte VISIBLE et sonore est émise par le noyau (CIRCUIT.annoncer) : une seule fois
        // pour toute la page. Ici, on ne fait que rafraîchir la liste affichée.
        CIRCUIT.sur('nouvelles', () => {
          dessinerPastilles(CIRCUIT.etat.compteurs);
          if (vue === 'nouvelle') charger({ silencieux: true });
        }),
        CIRCUIT.sur('compteurs', dessinerPastilles),
        CIRCUIT.sur('etat', (type) => peindreBandeau(conteneur, type)),
        CIRCUIT.sur('action', () => { if (vue !== 'nouvelle') charger({ silencieux: true }); }),
      ];

      peindreBandeau(conteneur, CIRCUIT.etat.etatFlux);
      await charger();

      if (!droits.accepter && !droits.servir) {
        message('Votre compte peut consulter les commandes mais pas les traiter. Les boutons correspondants restent masqués.', 'info');
      }

      const tick=()=>{if(!zone.isConnected){clearInterval(timer);window.removeEventListener('online',tick);return;}void charger({silencieux:true,fond:true});};
      const timer=setInterval(tick,2500);window.addEventListener('online',tick);

      // En quittant la rubrique, on se désabonne : aucun écouteur oublié, aucune double alerte.
      const observateur = new MutationObserver(() => {
        if (!document.body.contains(conteneur)) {
          clearInterval(timer);window.removeEventListener('online',tick);
          retirer.forEach((f) => f());
          observateur.disconnect();
        }
      });
      observateur.observe(document.getElementById('vue') || document.body, { childList: true });
    };
  }

  return { service, carte, ETAPES, attente };
})();
