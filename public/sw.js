/* Service worker Klean Services.
   Règles non négociables :
   1. Une requête /api/ ne passe JAMAIS par le cache : une opération sensible (commande, paiement,
      permission) ne peut pas être « réussie » hors ligne. Sans réseau, on répond une erreur claire.
   2. Les pages et les fichiers statiques sont servis depuis le cache en secours, jamais à la place
      d'une réponse fraîche quand le réseau est disponible (réseau d'abord).
   3. Une nouvelle version attend l'accord de l'utilisateur : pas de rechargement surprise. */

// Version incrémentée à chaque livraison : les anciens caches sont supprimés à l'activation.
// Phase 6.5 : md-v3. Les fichiers de la 6.5 (qr.js, stocks.js, qr-code.js, comptes.js) étaient
// absents du précache et de l'ancien cache : sans changement de version, un navigateur déjà
// muni du service worker pouvait continuer à servir un espace marchand SANS les nouvelles
// rubriques — un déploiement réussi qui ne se voit pas.
// VERSION DU CACHE : à incrémenter à chaque livraison de fichiers statiques. Sans cela, un
// navigateur déjà venu continue de servir les anciens CSS et JS depuis son cache : le correctif
// est en ligne mais invisible. (Constaté lors de la 6.5 : « je ne vois pas de changement ».)
// md-v9 ajoutait le flux temps réel des demandes; md-v10 ajoute les annonces Marchand;
// md-v11 ajoute l'assistance d'installation PWA; md-v12 actualise l’administration des quotas,
// l’attribution des tables et le style global des quantités du menu QR; md-v13 applique les
// réglages de caisse; md-v14 ajoute achats/réserve; md-v15 ajoute l'écran de consignation;
// md-v16 ajoute les codes client et la maintenance ciblée;
// md-v17 améliore le contraste et l'alignement des actions de déconnexion de l'administration;
// md-v18 unifie la confirmation de déconnexion dans les espaces Marchand, Équipe et session.
const VERSION = 'md-v105.100';
const STATIC_CACHE = `${VERSION}-statique`;
const PAGE_CACHE = `${VERSION}-pages`;
const PRECACHE = [
  '/confirmation-action.js?v=1', '/confirmation-action.css?v=1',
  '/', '/emeraude.css?v=119', '/styles.css', '/app.js?v=125', '/navigation-mike.css?v=klean2', '/navigation-palette.js?v=klean2', '/admin/navigation-parametres.js?v=102', '/charte.js', '/logo-officiel.js?v=117', '/espace.js', '/espace.html', '/pwa-install.js', '/offline.html', '/manifest.webmanifest',
  '/icons/qria-192.png?v=117', '/icons/qria-512.png?v=117', '/icons/qria-maskable-512.png?v=117', '/icons/qria-touch-180.png?v=117', '/icons/qria-favicon-32.png?v=117',
  // Phase 5 : l'espace du personnel et ses scripts, mis en cache dès l'installation pour rester
  // utilisable sur un réseau instable (les appels /api/, eux, ne sont jamais servis du cache).
  '/hotellerie/', '/activites/', '/hotellerie/interface-marchand.css?v=33', '/hotellerie/workspace.css?v=2', '/hotel/hotel.css?v=4', '/hotel/arrival.css?v=6', '/hotel/date.js?v=1', '/hotel/admin.js?v=6', '/hotel/merchant.js?v=110', '/hotel/public.js?v=35-captures', '/product-photo.css?v=126', '/product-photo.js?v=125', '/actions.css?v=114', '/equipe/', '/espace/', '/espace/espace.css?v=112', '/espace/theme.js', '/espace/api.js?v=28', '/espace/ui.js?v=129',
  '/espace/notifications.js', '/espace/tables.js?v=108', '/espace/vues.js?v=82-1', '/jeko-setup.js?v=1', '/espace/commandes.js', '/espace/vues-commandes.js?v=73-2',
  '/espace/equipe.js?v=73-1', '/espace/app.js?v=105',
  // Circuit simplifié (0.7.0) : le noyau temps réel et les trois vues. Sans eux dans le précache,
  // un poste déjà ouvert recevrait une page sans rubrique « Commandes » utilisable.
  '/espace/circuit.js?v=77', '/espace/vues-circuit.js?v=98-1',
  // Phase 6.5 : QR public, stocks, et l'encodeur QR (sans dépendance).
  '/qr-code.js', '/espace/qr.js?v=128', '/espace/stocks.js', '/espace/approvisionnement.js?v=96',
  '/espace/consignation.js?v=106', '/espace/credits.js?v=96', '/espace/gallery-picker.js?v=111', '/context-vocabulary.js?v=114', '/admin/qr-gallery.js?v=71-1', '/admin/qr-gallery.css?v=71-1', '/maintenance-notice.js',
  // Administration : le tableau statique reste ouvrable hors ligne, mais ses données restent API-only.
  '/admin/', '/admin/admin.css?v=113', '/admin/api.js?v=1', '/admin/ui.js', '/admin/vues.js?v=137',
  '/navigation-retour.js?v=64', '/messages.js?v=69', '/messages.css?v=69', '/espace/order-push.js?v=98-1', '/supplier-offers.js?v=96', '/ticker.js', '/admin/ticker.js', '/admin/supplier-accounts.js', '/admin/comptes.js?v=124', '/admin/apparence.js?v=65', '/admin/maintenance.js', '/admin/app.js?v=131', '/familles.js', '/palette.css',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(STATIC_CACHE);
    await cache.addAll(PRECACHE);
    await self.skipWaiting();          // prend la main, mais n'active qu'après message du client
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => !name.startsWith(VERSION)).map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // 1. API : réseau uniquement.
  if (url.pathname.startsWith('/api/')) {
    event.respondWith((async () => {
      try {
        return await fetch(request);
      } catch (_) {
        return new Response(JSON.stringify({
          error: 'Vous êtes hors ligne : l’opération n’a pas été enregistrée. Réessayez une fois la connexion revenue.',
          code: 'OFFLINE',
        }), { status: 503, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
      }
    })());
    return;
  }

  if (request.method !== 'GET') return;

  // 2. Navigation : réseau d'abord, cache ensuite, page hors ligne en dernier recours.
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        const cache = await caches.open(PAGE_CACHE);
        cache.put(request, response.clone());
        return response;
      } catch (_) {
        return (await caches.match(request)) || (await caches.match('/')) || (await caches.match('/offline.html'));
      }
    })());
    return;
  }

  // 3. Statique : cache immédiat, rafraîchi en arrière-plan.
  event.respondWith((async () => {
    const cached = await caches.match(request);
    const network = fetch(request).then(async (response) => {
      if (response.ok) {
        const cache = await caches.open(STATIC_CACHE);
        cache.put(request, response.clone());
      }
      return response;
    }).catch(() => null);
    return cached || (await network) || new Response('', { status: 504 });
  })());
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
  if (event.data?.type === 'VERSION') event.source?.postMessage({ type: 'VERSION', version: VERSION });
});

self.addEventListener('push', event => {
  let data;
  try { data=event.data?.json(); } catch (_) { return; }
  if(data?.type==='hotel-reservation'&&/^[a-f0-9-]{36}$/i.test(data.venueId||'')){
    event.waitUntil(self.registration.showNotification(String(data.venueName||'Klean Services').slice(0,100),{body:'Nouvelle demande de réservation · À confirmer.',tag:'klean-reservation:'+data.venueId,icon:'/icons/qria-192.png?v=117',data:{hotelVenueId:data.venueId}}));return;
  }
  if(!Number.isInteger(data?.count)||data.count<0)return;
  event.waitUntil((async()=>{
    try{if(data.count)await self.navigator.setAppBadge?.(data.count);else await self.navigator.clearAppBadge?.();}catch(_){}
    const tag='mikedigital-order-push';
    if(!data.count){for(const n of await self.registration.getNotifications({tag}))n.close();return;}
    const clients=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    if(data.newOrder&&!clients.some(c=>c.visibilityState==='visible'&&/\/(espace|equipe)\//.test(new URL(c.url).pathname))){
      await self.registration.showNotification((typeof data.venueName==='string'&&data.venueName.trim())?data.venueName.slice(0,100):'Klean Services',{body:`${data.count} commande${data.count===1?'':'s'} à prendre en charge.`,tag,icon:`/icons/notifications/commande-${data.count>9?'9plus':data.count}.png`,data:{orderPush:true}});
    }
  })());
});
self.addEventListener('notificationclick',event=>{
  const hotel=event.notification.data?.hotelVenueId;
  if(/^[a-f0-9-]{36}$/i.test(hotel||'')){event.notification.close();event.waitUntil(self.clients.openWindow('/hotellerie/?hotel='+encodeURIComponent(hotel)+'#reservations'));return;}
  if(!event.notification.data?.orderPush)return;
  event.notification.close();
  event.waitUntil((async()=>{
    const clients=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    const work=clients.find(c=>/\/(espace|equipe)\//.test(new URL(c.url).pathname));
    if(work){const u=new URL(work.url);u.hash='/commandes';const next=await work.navigate(u.href);if(next)await next.focus();}
    else await self.clients.openWindow('/');
  })());
});
