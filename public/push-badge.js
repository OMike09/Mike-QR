/* ============================================================================================
   NOTIFICATIONS PUSH & BADGE D'ICÔNE (Point 7) — MikeDigital
   --------------------------------------------------------------------------------------------
   Gère proprement et honnêtement :
     1. L'abonnement Web Push VAPID (Notifications en arrière-plan et application fermée) ;
     2. La Badging API du navigateur / PWA (`navigator.setAppBadge` / `navigator.clearAppBadge`) ;
     3. La synchronisation exacte du compteur de commandes non traitées + messages non lus ;
     4. Le nettoyage / révocation automatique lors de la déconnexion ;
     5. La transparence totale sur les limites réelles des plateformes (ex. Safari iOS hors écran d'accueil).
   ============================================================================================ */

window.PUSH_BADGE = (() => {
  'use strict';

  function base64UrlVersUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw = window.atob(base64);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; ++i) out[i] = raw.charCodeAt(i);
    return out;
  }

  function capacites() {
    const sw = 'serviceWorker' in navigator;
    const notif = 'Notification' in window;
    const push = 'PushManager' in window;
    const badge = typeof navigator.setAppBadge === 'function' && typeof navigator.clearAppBadge === 'function';
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent || '');
    const standalone = window.matchMedia?.('(display-mode: standalone)')?.matches || navigator.standalone === true;
    return {
      serviceWorker: sw,
      notification: notif,
      webPush: sw && notif && push,
      appBadge: badge,
      permission: notif ? Notification.permission : 'unsupported',
      iosNonInstalle: ios && !standalone,
    };
  }

  async function appliquerBadgeLocal(total) {
    const n = Math.max(0, Math.floor(Number(total) || 0));
    try {
      if (typeof navigator.setAppBadge === 'function') {
        if (n > 0) await navigator.setAppBadge(n);
        else await navigator.clearAppBadge();
      }
      if (navigator.serviceWorker?.controller) {
        navigator.serviceWorker.controller.postMessage({
          type: n > 0 ? 'SET_BADGE' : 'CLEAR_BADGE',
          count: n,
        });
      }
    } catch (_) {
      // Silencieux si le système d'exploitation refuse le badge d'icône
    }
  }

  async function synchroniserCompteur() {
    try {
      const r = await fetch('/api/push/badge-sync', { credentials: 'same-origin', cache: 'no-store' });
      if (!r.ok) return null;
      const j = await r.json();
      const d = j.data || {};
      await appliquerBadgeLocal(d.badgeTotal || 0);
      return d;
    } catch (_) {
      return null;
    }
  }

  async function abonnerCourant() {
    const cap = capacites();
    if (!cap.webPush) {
      throw new Error(
        cap.iosNonInstalle
          ? 'Sur iPhone / iPad, ajoutez d’abord l’application à l’Écran d’accueil pour activer les notifications en arrière-plan.'
          : 'Ce navigateur ne prend pas en charge les notifications Web Push en arrière-plan.'
      );
    }

    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      throw new Error('Autorisation de notification refusée dans le navigateur.');
    }

    const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    await navigator.serviceWorker.ready;

    const cleRes = await fetch('/api/push/vapid-public-key', { credentials: 'same-origin' });
    const cleJson = await cleRes.json();
    const publicKey = cleJson?.data?.publicKey;
    if (!publicKey) throw new Error('Clé publique VAPID indisponible sur le serveur.');

    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64UrlVersUint8Array(publicKey),
      });
    }

    const saveRes = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({
        subscription: sub.toJSON(),
        deviceLabel: navigator.platform || 'Navigateur Web',
      }),
    });
    if (!saveRes.ok) throw new Error('Échec de l’enregistrement de l’abonnement Push sur le serveur.');

    await synchroniserCompteur();
    return sub;
  }

  async function desabonnerCourant() {
    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration('/');
        const sub = await reg?.pushManager?.getSubscription();
        if (sub) {
          await fetch('/api/push/unsubscribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ endpoint: sub.endpoint }),
          }).catch(() => {});
          await sub.unsubscribe().catch(() => {});
        }
      }
      await appliquerBadgeLocal(0);
    } catch (_) { /* nettoyage au mieux */ }
  }

  async function etatAbonnement() {
    const cap = capacites();
    let abonneLocal = false;
    try {
      if (cap.webPush) {
        const reg = await navigator.serviceWorker.getRegistration('/');
        const sub = await reg?.pushManager?.getSubscription();
        abonneLocal = Boolean(sub);
      }
    } catch (_) { abonneLocal = false; }
    return { ...cap, abonneLocal };
  }

  // Synchronisation automatique au retour réseau ou au retour au premier plan
  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => { synchroniserCompteur(); });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') synchroniserCompteur();
    });
  }

  return {
    capacites,
    appliquerBadgeLocal,
    synchroniserCompteur,
    abonnerCourant,
    desabonnerCourant,
    etatAbonnement,
  };
})();
