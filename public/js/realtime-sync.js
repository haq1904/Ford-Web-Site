'use strict';

/**
 * Shared Client In-Place Realtime Synchronization Engine (Phú Mỹ Ford).
 *
 * Guarantees:
 * - Never calls window.location.reload() for background notifications/sync events.
 * - Deduplicates event IDs, coalesces bursts per registered zone, enforces single-flight
 *   with at most one queued trailing refresh so stale responses never win.
 * - Preserves page scrollY, scroll anchors (<= 4px drift), inner scroll containers,
 *   open modals, selected files, focus/caret, filters, pagination, and unsaved edits.
 * - Handles multi-instance / SSE fallback polling cleanly (30s visible only), pauses when
 *   hidden, resyncs on reconnect/online/visibilitychange, and tears down cleanly on logout/401.
 */
(function (root) {
  const MAX_SEEN_IDS = 500;
  const COALESCE_MS = 250;
  const FALLBACK_POLL_MS = 30000;

  const seenEventIds = new Set();
  const zones = new Map();
  let sseConnected = false;
  let pollingTimer = null;
  let activeSession = false;
  let userInteractionEpoch = 0;

  function markUserNavigation() {
    userInteractionEpoch += 1;
  }

  function scrollToTopSmooth() {
    markUserNavigation();
    if (typeof window === 'undefined') return;
    const reduced = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const behavior = reduced ? 'auto' : 'smooth';
    try {
      window.scrollTo({ top: 0, left: 0, behavior });
    } catch (_err) {
      window.scrollTo(0, 0);
    }
    if (typeof document !== 'undefined' && typeof document.querySelector === 'function') {
      const main = document.querySelector('main.pmf-main-content');
      if (main && main.scrollTop > 0) {
        if (typeof main.scrollTo === 'function') {
          try { main.scrollTo({ top: 0, left: 0, behavior }); } catch (_e) { main.scrollTop = 0; }
        } else {
          main.scrollTop = 0;
        }
      }
    }
  }

  function topicFromEventType(eventType) {
    const t = String(eventType || '').toLowerCase();
    if (t.startsWith('pricing.')) return 'pricing';
    if (t.startsWith('vehicles.') || t.startsWith('vehicle_batches.') || t.startsWith('dealer_import.') || t.startsWith('vehicle_imports.')) return 'vehicles';
    if (t.startsWith('vehicle_hold.')) return 'holds';
    if (t.startsWith('vehicle_proposal.')) return 'proposals';
    if (t.startsWith('allocation')) return 'proposals';
    if (t.startsWith('ford_procurement.') || t.startsWith('ford_order.')) return 'ford_orders';
    if (t.startsWith('payment.')) return 'payments';
    if (t.startsWith('loan.')) return 'loans';
    if (t.startsWith('invoice.')) return 'invoices';
    if (t.startsWith('refund.')) return 'refunds';
    if (t.startsWith('order_deletion.')) return 'approvals';
    if (t.startsWith('approval.')) return 'approvals';
    if (t.startsWith('registration.')) return 'registration';
    if (t.startsWith('handover.')) return 'handover';
    if (t.startsWith('order.')) return 'orders';
    return 'general';
  }

  function recordSeenId(id) {
    if (!id) return false;
    const key = String(id);
    if (seenEventIds.has(key)) return true;
    if (seenEventIds.size >= MAX_SEEN_IDS) seenEventIds.clear();
    seenEventIds.add(key);
    return false;
  }

  function findScrollAnchor() {
    if (typeof document === 'undefined' || typeof window === 'undefined') return null;
    const candidates = document.querySelectorAll('[data-sync-anchor], main h2, main h3, main tbody tr');
    const vh = window.innerHeight || 800;
    for (const el of candidates) {
      if (!el || !el.isConnected) continue;
      const rect = el.getBoundingClientRect();
      if (rect.height > 0 && rect.bottom > 0 && rect.top >= 0 && rect.top < vh * 0.85) {
        return { el, top: rect.top };
      }
    }
    return null;
  }

  function captureSnapshot(zone) {
    const doc = typeof document !== 'undefined' ? document : null;
    const win = typeof window !== 'undefined' ? window : null;
    if (!doc || !win) return null;

    const active = doc.activeElement;
    let focusState = null;
    if (active && active.id && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT')) {
      focusState = {
        id: active.id,
        start: typeof active.selectionStart === 'number' ? active.selectionStart : null,
        end: typeof active.selectionEnd === 'number' ? active.selectionEnd : null,
      };
    }

    const containers = [];
    if (typeof zone.getScrollContainers === 'function') {
      for (const el of zone.getScrollContainers() || []) {
        if (el && el.isConnected) containers.push({ el, top: el.scrollTop, left: el.scrollLeft });
      }
    }

    return {
      interactionEpoch: userInteractionEpoch,
      scrollY: win.scrollY,
      scrollX: win.scrollX,
      anchor: findScrollAnchor(),
      focusState,
      containers,
    };
  }

  function restoreSnapshot(snap) {
    if (!snap || typeof window === 'undefined' || typeof document === 'undefined') return;
    if (snap.interactionEpoch !== userInteractionEpoch) return;
    if (snap.anchor && snap.anchor.el && snap.anchor.el.isConnected) {
      const nextTop = snap.anchor.el.getBoundingClientRect().top;
      const delta = nextTop - snap.anchor.top;
      if (Math.abs(delta) > 1 && Math.abs(delta) < 600) {
        window.scrollTo({ top: Math.max(0, window.scrollY + delta), left: snap.scrollX, behavior: 'auto' });
      }
    } else if (Math.abs(window.scrollY - snap.scrollY) > 2) {
      window.scrollTo({ top: snap.scrollY, left: snap.scrollX, behavior: 'auto' });
    }

    for (const c of snap.containers || []) {
      if (c.el && c.el.isConnected) {
        c.el.scrollTop = c.top;
        c.el.scrollLeft = c.left;
      }
    }

    if (snap.focusState && snap.focusState.id) {
      const target = document.getElementById(snap.focusState.id);
      if (target && target.isConnected && !target.disabled && document.activeElement !== target) {
        try {
          target.focus({ preventScroll: true });
          if (snap.focusState.start !== null && typeof target.setSelectionRange === 'function') {
            target.setSelectionRange(snap.focusState.start, snap.focusState.end);
          }
        } catch (_err) {
          // ignore unfocusable element errors (e.g. type=file)
        }
      }
    }
  }

  async function executeZoneRefresh(zoneId, reasonEvent) {
    const zone = zones.get(zoneId);
    if (!zone) return;

    if (typeof zone.isDirty === 'function' && zone.isDirty(reasonEvent)) {
      zone.hasDeferredConflict = true;
      if (!reasonEvent?.isResync && !zone.conflictNotified && typeof zone.onConflict === 'function') {
        zone.conflictNotified = true;
        try { zone.onConflict(reasonEvent); } catch (_err) {}
      }
      return;
    }

    if (zone.inFlight) {
      zone.queuedTrailing = true;
      zone.lastEvent = reasonEvent;
      return;
    }

    zone.inFlight = true;
    zone.queuedTrailing = false;
    const seq = ++zone.seq;
    const snap = captureSnapshot(zone);

    try {
      await zone.refresh(reasonEvent, { seq });
      zone.hasDeferredConflict = false;
      zone.conflictNotified = false;
      if (seq === zone.seq && typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => restoreSnapshot(snap));
      } else if (seq === zone.seq) {
        restoreSnapshot(snap);
      }
    } catch (err) {
      if (typeof zone.onError === 'function') {
        try { zone.onError(err, reasonEvent); } catch (_e) {}
      }
    } finally {
      zone.inFlight = false;
      if (zone.queuedTrailing && zones.has(zoneId)) {
        const nextEvt = zone.lastEvent || reasonEvent;
        zone.queuedTrailing = false;
        executeZoneRefresh(zoneId, nextEvt);
      }
    }
  }

  function scheduleZone(zoneId, event) {
    const zone = zones.get(zoneId);
    if (!zone) return;
    zone.lastEvent = event;
    if (zone.timer) clearTimeout(zone.timer);
    zone.timer = setTimeout(() => {
      zone.timer = null;
      executeZoneRefresh(zoneId, zone.lastEvent);
    }, zone.coalesceMs ?? COALESCE_MS);
  }

  function register(zoneId, config) {
    if (!zoneId || !config || typeof config.refresh !== 'function') {
      throw new TypeError('pmfRealtime.register requires zoneId and refresh()');
    }
    const existing = zones.get(zoneId);
    if (existing && existing.timer) clearTimeout(existing.timer);
    zones.set(zoneId, {
      id: zoneId,
      topics: Array.isArray(config.topics) ? config.topics.map(t => String(t).toLowerCase()) : ['*'],
      match: typeof config.match === 'function' ? config.match : null,
      isDirty: typeof config.isDirty === 'function' ? config.isDirty : null,
      refresh: config.refresh,
      onConflict: typeof config.onConflict === 'function' ? config.onConflict : null,
      onError: typeof config.onError === 'function' ? config.onError : null,
      getScrollContainers: typeof config.getScrollContainers === 'function' ? config.getScrollContainers : null,
      coalesceMs: Number.isFinite(config.coalesceMs) ? config.coalesceMs : COALESCE_MS,
      inFlight: false,
      queuedTrailing: false,
      timer: null,
      lastEvent: null,
      seq: 0,
      hasDeferredConflict: false,
      conflictNotified: false,
    });
    startFallbackPollingIfNeeded();
    return () => unregister(zoneId);
  }

  function unregister(zoneId) {
    const z = zones.get(zoneId);
    if (z && z.timer) clearTimeout(z.timer);
    zones.delete(zoneId);
    if (zones.size === 0) stopFallbackPolling();
  }

  function dispatch(rawEvent) {
    if (!rawEvent) return;
    if (rawEvent.id && recordSeenId(rawEvent.id)) return;
    const topic = rawEvent.topic || topicFromEventType(rawEvent.eventType);
    const enriched = { ...rawEvent, topic };

    for (const [zoneId, zone] of zones.entries()) {
      const topicMatch = zone.topics.includes('*') || zone.topics.includes(topic) || zone.topics.includes(String(rawEvent.eventType || '').toLowerCase());
      if (!topicMatch) continue;
      if (zone.match && !zone.match(enriched)) continue;
      scheduleZone(zoneId, enriched);
    }

    try {
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent('pmf:sync', { detail: enriched }));
      }
    } catch (_err) {}
  }

  function resyncAll(reason = 'resync') {
    if (!activeSession || zones.size === 0) return;
    for (const zoneId of zones.keys()) {
      scheduleZone(zoneId, { eventType: reason, topic: '*', isResync: true });
    }
  }

  function stopFallbackPolling() {
    if (pollingTimer) {
      clearInterval(pollingTimer);
      pollingTimer = null;
    }
  }

  function startFallbackPollingIfNeeded() {
    if (typeof document === 'undefined' || !activeSession || zones.size === 0) return;
    if (pollingTimer) return;
    pollingTimer = setInterval(() => {
      if (!activeSession || zones.size === 0) return;
      if (document.visibilityState === 'hidden') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      resyncAll(sseConnected ? 'multi_instance_poll' : 'sse_fallback_poll');
    }, FALLBACK_POLL_MS);
  }

  function setSessionActive(active) {
    activeSession = Boolean(active);
    if (!activeSession) {
      sseConnected = false;
      stopFallbackPolling();
      for (const z of zones.values()) {
        if (z.timer) {
          clearTimeout(z.timer);
          z.timer = null;
        }
        z.queuedTrailing = false;
      }
      seenEventIds.clear();
    } else {
      startFallbackPollingIfNeeded();
    }
  }

  function setSseConnected(connected) {
    const wasDisconnected = !sseConnected && connected;
    sseConnected = Boolean(connected);
    if (wasDisconnected && activeSession) {
      resyncAll('sse_reconnected');
    }
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('wheel', markUserNavigation, { passive: true });
    window.addEventListener('touchmove', markUserNavigation, { passive: true });
    window.addEventListener('pointerdown', markUserNavigation, { passive: true });
    window.addEventListener('keydown', e => {
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(e?.key)) {
        markUserNavigation();
      }
    }, { passive: true });
    window.addEventListener('pmf:session-expired', () => setSessionActive(false));
    window.addEventListener('pmf:session-cleared', () => setSessionActive(false));
    window.addEventListener('pagehide', () => stopFallbackPolling());
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && activeSession) {
          resyncAll('visibility_visible');
        }
      });
    }
  }

  const api = {
    register,
    unregister,
    dispatch,
    resyncAll,
    setSessionActive,
    setSseConnected,
    topicFromEventType,
    scrollToTopSmooth,
    markUserNavigation,
    _zoneCount: () => zones.size,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.pmfRealtime = api;
    root.pmfScrollToTop = scrollToTopSmooth;
  }
})(typeof window !== 'undefined' ? window : globalThis);
