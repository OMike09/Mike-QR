/* ============================================================================================
   RÉGLAGES DU SERVICE — écran du marchand (point 5 de la demande du 1er décembre 2026).
   --------------------------------------------------------------------------------------------
   Ce que le marchand règle ici vaut pour SON établissement, et seulement pour lui.
   Ce qu'il ne peut pas faire, et qui est dit à l'écran :
     • rouvrir une fonctionnalité que le PDG a fermée (le serveur applique un ET logique) ;
     • changer le circuit des commandes (décision du PDG) ;
     • masquer un produit : c'est sur la fiche du produit (visible dans « Mes produits »).
   ============================================================================================ */

window.VUES_REGLAGES_SERVICE = (() => {
  'use strict';

  const { echapper, message, chargement } = UI;

  const LIGNES = [
    { cle: 'stockVisible', titre: 'Afficher le stock restant aux clients',
      aide: 'Le client lit « Il en reste 4 » à côté du prix. Le stock continue d’être décompté même si l’affichage est masqué.',
      global: 'features.stock_visible' },
    { cle: 'stockVisibleDefaut', titre: 'Afficher le stock par défaut sur les nouveaux produits',
      aide: 'Chaque produit peut ensuite être masqué individuellement.', global: 'orders.stock_visible_default' },
    { cle: 'phoneRequired', titre: 'Téléphone obligatoire pour commander',
      aide: 'Recommandé : c’est le seul moyen de joindre un client à propos de sa commande.', global: 'orders.phone_required' },
    { cle: 'soundEnabled', titre: 'Alerte sonore sur les postes de service',
      aide: 'Le son prévient immédiatement. Le compteur rouge et le message restent affichés de toute façon.',
      global: 'orders.sound_enabled' },
    { cle: 'realtime', titre: 'Notifications en temps réel',
      aide: 'Les commandes arrivent sans rafraîchir la page. En cas de coupure, le compteur est revérifié toutes les 20 secondes.',
      global: 'features.realtime_orders' },
    { cle: 'allowBerthTable', titre: 'Autoriser le QR général (sans table)',
      aide: 'Le client scanne un QR d’entrée et choisit sa table. À désactiver si vos tables ont toutes leur QR.',
      global: 'orders.allow_berth_table' },
  ];

  function vue() {
    return async (conteneur, etat) => {
      const venueId = etat.etablissement && etat.etablissement.id;
      if (!venueId) {
        conteneur.innerHTML = '<div class="message avertissement">Aucun établissement rattaché.</div>';
        return;
      }
      conteneur.innerHTML = chargement('Chargement de vos réglages…');

      let donnees;
      try {
        donnees = await API.get(`/api/venues/${venueId}/service-settings`);
      } catch (erreur) {
        conteneur.innerHTML = `<div class="message erreur">${echapper(erreur.message)}</div>`;
        return;
      }

      const fermeParPdg = (cle) => {
        const global = LIGNES.find((l) => l.cle === cle)?.global;
        const valeur = donnees.valeursGlobales?.[global];
        return valeur === false || valeur === 'false';
      };

      conteneur.innerHTML = `
        <div class="entete-page">
          <div>
            <div class="fil">Réglages</div>
            <h1>Service des commandes</h1>
            <p class="petit-texte">Ces réglages s’appliquent à <strong>${echapper(etat.etablissement.name || 'votre établissement')}</strong>
            uniquement. Les décisions du PDG restent au-dessus des vôtres.</p>
          </div>
        </div>
        ${donnees.peutRegler ? '' : `<div class="message information">Votre compte peut consulter ces réglages mais pas les modifier.</div>`}
        <div class="carte">
          <div class="liste-reglages">
            ${LIGNES.map((ligne) => {
    const bloque = fermeParPdg(ligne.cle);
    const actif = donnees[ligne.cle] === true;
    return `<div class="ligne-reglage">
                <div class="texte">
                  <strong>${echapper(ligne.titre)}</strong>
                  <p class="petit-texte">${echapper(ligne.aide)}</p>
                  ${bloque ? '<p class="petit-texte avertissement-texte">Désactivé par le PDG pour toute la plateforme : vous ne pouvez pas le réactiver.</p>' : ''}
                </div>
                <label class="interrupteur">
                  <input type="checkbox" data-reglage="${ligne.cle}"
                    ${actif ? 'checked' : ''} ${bloque || !donnees.peutRegler ? 'disabled' : ''}>
                  <span>${actif ? 'Activé' : 'Désactivé'}</span>
                </label>
              </div>`;
  }).join('')}
          </div>
        </div>
        <div class="carte">
          <h2>Par produit</h2>
          <p class="petit-texte">Un produit précis peut masquer son stock même si l’affichage est actif ici ;
          un produit dont le suivi est désactivé n’affiche aucun chiffre. Ces deux choix se font sur la fiche du produit,
          dans <a href="#/produits">Mes produits</a>.</p>
        </div>`;

      if (!donnees.peutRegler) return;

      conteneur.querySelectorAll('input[data-reglage]').forEach((case_) => {
        case_.addEventListener('change', async () => {
          const cle = case_.dataset.reglage;
          case_.disabled = true;
          try {
            const maj = await API.put(`/api/venues/${venueId}/service-settings`, { [cle]: case_.checked });
            donnees = { ...donnees, ...maj };
            const etiquette = case_.closest('.interrupteur')?.querySelector('span');
            if (etiquette) etiquette.textContent = case_.checked ? 'Activé' : 'Désactivé';
            message('Réglage enregistré. Il est actif immédiatement, y compris après reconnexion.', 'succes');
          } catch (erreur) {
            case_.checked = !case_.checked;   // on remet l'affichage sur la valeur réellement enregistrée
            message(erreur.code === 'ADMIN_ONLY_FEATURE'
              ? 'Cette fonctionnalité est pilotée par le PDG.'
              : erreur.message, 'erreur');
          } finally {
            case_.disabled = fermeParPdg(cle);
          }
        });
      });
    };
  }

  return { vue, LIGNES };
})();
