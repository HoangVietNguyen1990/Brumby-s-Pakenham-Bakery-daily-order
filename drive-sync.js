/* =========================================================
   Brumby's Bakery — Google Drive Auto-Sync Engine
   - Multi-device upsert/delete sync via Google Apps Script Web App
   - Persistent Offline Queue (auto-flushes when back online)
   - Auto-creates Google Drive database on first launch
========================================================= */

(function () {
  'use strict';

  // Optional: once deployed, paste your Apps Script Web App URL here to pre-configure all new installs
  const DEFAULT_SYNC_URL = 'https://script.google.com/macros/s/AKfycbxP6Y_YtnIFg_COflTYjjrVoJOD6ceq5GZATehmPou438xx0yzxGe7vlRc9sqlERpdC/exec';
  const SYNC_KEY = 'brumbys-pakenham-2026';

  const LS_URL = 'brumbys_drive_sync_url_v1';
  const LS_QUEUE = 'brumbys_drive_queue_v1';
  const LS_LAST_SYNC = 'brumbys_drive_last_sync_v1';
  const LS_SHEET_URL = 'brumbys_drive_sheet_url_v1';

  let isSyncing = false;
  let lastError = '';
  let lastSyncNote = '';
  let debounceTimer = null;
  let pollTimer = null;

  let getLocalOrders = () => [];
  let getLocalProducts = () => [];
  let onRemoteSync = () => {};
  let onStateChange = () => {};

  function getSyncUrl() {
    const saved = (localStorage.getItem(LS_URL) || '').trim();
    return saved || DEFAULT_SYNC_URL;
  }

  function setSyncUrl(url) {
    const clean = String(url || '').trim();
    if (clean) localStorage.setItem(LS_URL, clean);
    else localStorage.removeItem(LS_URL);
    lastError = '';
    onStateChange();
  }

  function isConfigured() {
    return /^https:\/\/script\.google\.com\/macros\/s\//i.test(getSyncUrl());
  }

  function getSheetUrl() {
    return localStorage.getItem(LS_SHEET_URL) || '';
  }

  function getLastSyncIso() {
    return localStorage.getItem(LS_LAST_SYNC) || '';
  }

  function loadQueue() {
    try {
      const q = JSON.parse(localStorage.getItem(LS_QUEUE) || '{}');
      return {
        upserts: q && typeof q.upserts === 'object' && q.upserts ? q.upserts : {},
        deletes: q && typeof q.deletes === 'object' && q.deletes ? q.deletes : {},
      };
    } catch {
      return { upserts: {}, deletes: {} };
    }
  }

  function saveQueue(q) {
    localStorage.setItem(LS_QUEUE, JSON.stringify(q));
    onStateChange();
  }

  function getPendingCount() {
    const q = loadQueue();
    return Object.keys(q.upserts).length + Object.keys(q.deletes).length;
  }

  function getStatus() {
    return {
      configured: isConfigured(),
      syncing: isSyncing,
      pendingCount: getPendingCount(),
      lastSyncIso: getLastSyncIso(),
      sheetUrl: getSheetUrl(),
      lastError,
      lastSyncNote,
      online: navigator.onLine !== false,
    };
  }

  function setLastSyncNote(note) {
    lastSyncNote = String(note || '');
    onStateChange();
  }

  function scheduleSync(delayMs = 1200) {
    if (!isConfigured()) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      syncNow({ silent: true });
    }, delayMs);
  }

  function queueUpsert(order) {
    if (!order || !order.orderNo) return;
    const q = loadQueue();
    delete q.deletes[order.orderNo];
    q.upserts[order.orderNo] = {
      ...order,
      updatedAt: order.updatedAt || new Date().toISOString(),
    };
    saveQueue(q);
    scheduleSync(1000);
  }

  function queueDelete(orderNo, deletedBy = 'Staff') {
    if (!orderNo) return;
    const q = loadQueue();
    delete q.upserts[orderNo];
    q.deletes[orderNo] = {
      orderNo,
      deletedBy,
      deletedAt: new Date().toISOString(),
    };
    saveQueue(q);
    scheduleSync(1000);
  }

  async function syncNow(opts = {}) {
    const url = getSyncUrl();
    if (!isConfigured()) {
      return { ok: false, error: 'Google Drive Sync URL is not configured yet.' };
    }
    if (isSyncing) {
      return { ok: false, busy: true };
    }
    if (navigator.onLine === false) {
      lastError = 'Offline — changes queued locally.';
      onStateChange();
      return { ok: false, offline: true, error: lastError };
    }

    isSyncing = true;
    lastError = '';
    onStateChange();

    const snapshotQueue = loadQueue();
    const sentUpsertIds = Object.keys(snapshotQueue.upserts);
    const sentDeleteIds = Object.keys(snapshotQueue.deletes);

    const upsertsToSend = sentUpsertIds.map(id => snapshotQueue.upserts[id]);
    const deletesToSend = sentDeleteIds.map(id => snapshotQueue.deletes[id]);

    // On initial push (or explicit full push), also include local orders not yet on Drive
    if (opts.pushAllLocal) {
      const localOrders = getLocalOrders() || [];
      for (const o of localOrders) {
        if (o && o.orderNo && !snapshotQueue.upserts[o.orderNo] && !snapshotQueue.deletes[o.orderNo]) {
          upsertsToSend.push(o);
        }
      }
    }

    const payload = {
      key: SYNC_KEY,
      upserts: upsertsToSend,
      deletes: deletesToSend,
    };
    if (opts.includeProducts) {
      payload.products = getLocalProducts() || [];
    }

    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload),
        redirect: 'follow',
      });

      const text = await resp.text();
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        throw new Error('Unexpected response from Google Apps Script. Make sure deployment access is set to "Anyone".');
      }

      if (!data || !data.ok) {
        throw new Error((data && data.error) || 'Google Drive sync returned an error.');
      }

      // Clear only items we actually sent (keep any brand-new edits made during flight)
      const latestQueue = loadQueue();
      for (const id of sentUpsertIds) {
        if (
          latestQueue.upserts[id] &&
          snapshotQueue.upserts[id] &&
          latestQueue.upserts[id].updatedAt === snapshotQueue.upserts[id].updatedAt
        ) {
          delete latestQueue.upserts[id];
        }
      }
      for (const id of sentDeleteIds) {
        delete latestQueue.deletes[id];
      }
      localStorage.setItem(LS_QUEUE, JSON.stringify(latestQueue));

      localStorage.setItem(LS_LAST_SYNC, data.serverTime || new Date().toISOString());
      if (data.spreadsheetUrl) {
        localStorage.setItem(LS_SHEET_URL, data.spreadsheetUrl);
      }

      const mergeReport = onRemoteSync({
        orders: Array.isArray(data.orders) ? data.orders : [],
        deletedOrderNos: Array.isArray(data.deletedOrderNos) ? data.deletedOrderNos : [],
        spreadsheetUrl: data.spreadsheetUrl || '',
        pendingQueue: latestQueue,
        silent: !!opts.silent,
      });

      isSyncing = false;
      lastError = '';
      onStateChange();
      return { ok: true, data, mergeReport };
    } catch (err) {
      isSyncing = false;
      lastError = (err && err.message) ? err.message : String(err || 'Sync failed');
      onStateChange();
      return { ok: false, error: lastError };
    }
  }

  function init(opts = {}) {
    if (typeof opts.getLocalOrders === 'function') getLocalOrders = opts.getLocalOrders;
    if (typeof opts.getLocalProducts === 'function') getLocalProducts = opts.getLocalProducts;
    if (typeof opts.onRemoteSync === 'function') onRemoteSync = opts.onRemoteSync;
    if (typeof opts.onStateChange === 'function') onStateChange = opts.onStateChange;

    window.addEventListener('online', () => {
      onStateChange();
      if (isConfigured()) syncNow({ silent: true });
    });
    window.addEventListener('offline', () => onStateChange());

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && isConfigured()) {
        syncNow({ silent: true });
      }
    });

    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(() => {
      if (document.visibilityState === 'visible' && isConfigured() && navigator.onLine !== false) {
        syncNow({ silent: true });
      }
    }, 45000);

    // Initial startup auto-sync (creates Drive DB on first run & pulls shared shop orders)
    if (isConfigured()) {
      setTimeout(() => {
        const hasLocal = (getLocalOrders() || []).length > 0;
        syncNow({ silent: true, pushAllLocal: !getLastSyncIso() && hasLocal, includeProducts: !getLastSyncIso() });
      }, 800);
    }
    onStateChange();
  }

  window.DriveSync = {
    init,
    getSyncUrl,
    setSyncUrl,
    isConfigured,
    getStatus,
    setLastSyncNote,
    queueUpsert,
    queueDelete,
    syncNow,
  };
})();
