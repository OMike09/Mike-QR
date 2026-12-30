/* Seuls les gestes réels prolongent une session concernée. L'API reste l'autorité. */
(() => {
  'use strict';
  let enabled = false, stopped = false, pending = false, busy = false;
  let timer, batch, deadline = 0;
  function close() {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    clearTimeout(batch);
    location.replace('/?inactivite=1');
  }
  async function sync() {
    if (stopped || busy) return;
    busy = true;
    clearTimeout(timer);
    const touch = enabled && pending;
    pending = false;
    try {
      const response = await fetch('/api/auth/idle', {
        method: touch ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store',
        signal: AbortSignal.timeout(5000),
      });
      if (response.status === 401) { if (enabled) close(); else stopped = true; return; }
      if (!response.ok) throw Error('Session indisponible');
      const { data } = await response.json();
      if (!data.enabled) { stopped = true; return; }
      enabled = true;
      deadline = Date.now() + data.remainingMs;
      timer = setTimeout(sync, Math.max(250, Math.min(data.remainingMs, 60000)));
    } catch (_) {
      if (enabled && Date.now() >= deadline) close();
      else timer = setTimeout(sync, enabled ? Math.max(250, Math.min(5000, deadline - Date.now())) : 5000);
    } finally {
      busy = false;
      if (pending && !stopped) scheduleTouch();
    }
  }
  function scheduleTouch() {
    if (batch) return;
    batch = setTimeout(() => { batch = null; void sync(); }, 750);
  }
  function interact(event) {
    if (!event.isTrusted || event.repeat || !enabled || stopped || document.hidden) return;
    pending = true;
    scheduleTouch();
  }
  for (const type of ['click', 'keydown', 'input']) document.addEventListener(type, interact, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void sync(); });
  window.addEventListener('pageshow', event => { if (event.persisted) void sync(); });
  window.addEventListener('online', sync);
  void sync();
})();
