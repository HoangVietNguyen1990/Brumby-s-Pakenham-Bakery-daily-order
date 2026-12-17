/* =========================================================
   Brumby's Bakery — Daily Order Alarm Engine (4:10 AM & 7:10 AM)
   - Triggers at 04:10 & 07:10 if there is >= 1 order on that day
   - Loud Web Audio bakery chime + mobile vibration
   - Rings in bursts (~45s), pauses 10 minutes, then rings again
     until explicitly dismissed by staff
   - Full-screen overlay showing all orders for that day
   - Optional Screen Wake Lock + .ics Calendar Alert export
========================================================= */

(function () {
  'use strict';

  const ALARM_SLOTS = [
    { id: '04:10', hour: 4, min: 10, label: '04:10 AM (Bakers)' },
    { id: '07:10', hour: 7, min: 10, label: '07:10 AM (Front Counter)' },
  ];

  const BURST_DURATION_MS = 45 * 1000;      // Ring for 45 seconds per burst
  const SNOOZE_INTERVAL_MS = 10 * 60 * 1000; // Wait 10 minutes before ringing again

  const LS_ENABLED = 'brumbys_alarm_enabled_v1';
  const LS_DISMISSED = 'brumbys_alarm_dismissed_v1'; // { "YYYY-MM-DD_04:10": true }

  let audioCtx = null;
  let wakeLockSentinel = null;
  let checkTimer = null;
  let beepTimer = null;
  let burstStopTimer = null;
  let snoozeTimer = null;
  let countdownTimer = null;

  let activeAlarm = null; // { dateISO, slotId, slotLabel, ringing, snoozeUntil, burstCount, viewMode }
  let getOrdersProvider = () => [];
  let getAllOrderDatesProvider = () => [];
  let onStatusChange = () => {};

  function getNativePlugin() {
    return (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.OrderAlarmNative) || null;
  }

  function isNativeAndroid() {
    return !!getNativePlugin();
  }

  function addDaysISO(dateISO, days) {
    if (!dateISO || !dateISO.includes('-')) return getTodayISO();
    const [y, m, d] = dateISO.split('-').map(Number);
    const dt = new Date(y, m - 1, d + days);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  }

  function buildOrderSummaryLine(orders) {
    if (!orders || orders.length === 0) return '';
    const totalQty = orders.reduce((s, o) => s + (Number(o.totalQty) || 0), 0);
    const preview = orders
      .slice(0, 3)
      .map(o => `${formatTime12h(o.deliveryTime)} ${o.customerName || 'Customer'}`)
      .join(', ');
    const more = orders.length > 3 ? ` +${orders.length - 3} more` : '';
    return `${orders.length} order(s) (${totalQty} items) — ${preview}${more}`;
  }

  function syncNativeAlarms() {
    const plugin = getNativePlugin();
    if (!plugin) return;
    const dates = getAllOrderDatesProvider();
    const summaries = {};
    for (const d of dates) {
      const list = getOrdersProvider(d);
      if (list && list.length > 0) {
        summaries[d] = buildOrderSummaryLine(list);
      }
    }
    plugin.syncOrderDates({ dates, enabled: isEnabled(), summaries }).catch(() => {});
  }

  function getTodayISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function isEnabled() {
    const v = localStorage.getItem(LS_ENABLED);
    return v === null ? true : v === 'true';
  }

  function setEnabled(val) {
    localStorage.setItem(LS_ENABLED, val ? 'true' : 'false');
    if (val) unlockAudio();
    syncNativeAlarms();
    onStatusChange();
  }

  function getDismissedMap() {
    try {
      return JSON.parse(localStorage.getItem(LS_DISMISSED) || '{}');
    } catch {
      return {};
    }
  }

  function markSlotDismissed(dateISO, slotId) {
    const map = getDismissedMap();
    map[`${dateISO}_${slotId}`] = true;
    // Keep only last 14 entries
    const keys = Object.keys(map).sort().slice(-14);
    const trimmed = {};
    keys.forEach(k => { trimmed[k] = map[k]; });
    localStorage.setItem(LS_DISMISSED, JSON.stringify(trimmed));
  }

  function isSlotDismissed(dateISO, slotId) {
    const map = getDismissedMap();
    return !!map[`${dateISO}_${slotId}`];
  }

  function unlockAudio() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
      return true;
    } catch {
      return false;
    }
  }

  function playAlarmChimeOnce() {
    try {
      unlockAudio();
      if (!audioCtx) return;
      const now = audioCtx.currentTime;
      // Distinct 3-tone loud bakery bell pattern
      const notes = [880, 1174.66, 880, 1318.51];
      notes.forEach((freq, idx) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + idx * 0.16);
        gain.gain.setValueAtTime(0.001, now + idx * 0.16);
        gain.gain.exponentialRampToValueAtTime(0.45, now + idx * 0.16 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.16 + 0.15);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now + idx * 0.16);
        osc.stop(now + idx * 0.16 + 0.16);
      });
    } catch {
      // ignore audio errors
    }

    if (navigator.vibrate) {
      try {
        navigator.vibrate([350, 150, 350, 150, 500]);
      } catch {
        // ignore vibration errors
      }
    }
  }

  function clearRingTimers() {
    clearInterval(beepTimer);
    clearTimeout(burstStopTimer);
    clearTimeout(snoozeTimer);
    clearInterval(countdownTimer);
    beepTimer = null;
    burstStopTimer = null;
    snoozeTimer = null;
    countdownTimer = null;
    if (navigator.vibrate) {
      try { navigator.vibrate(0); } catch {}
    }
  }

  function startRingingBurst() {
    if (!activeAlarm) return;
    clearRingTimers();
    activeAlarm.ringing = true;
    activeAlarm.snoozeUntil = null;
    activeAlarm.burstCount = (activeAlarm.burstCount || 0) + 1;

    playAlarmChimeOnce();
    beepTimer = setInterval(playAlarmChimeOnce, 1400);

    // After burst finishes without dismiss -> pause 10 minutes then ring again
    burstStopTimer = setTimeout(() => {
      if (!activeAlarm) return;
      clearInterval(beepTimer);
      beepTimer = null;
      if (navigator.vibrate) {
        try { navigator.vibrate(0); } catch {}
      }
      activeAlarm.ringing = false;
      activeAlarm.snoozeUntil = Date.now() + SNOOZE_INTERVAL_MS;
      renderAlarmOverlay();
      onStatusChange();

      countdownTimer = setInterval(updateSnoozeCountdownText, 1000);
      snoozeTimer = setTimeout(() => {
        if (activeAlarm) startRingingBurst();
      }, SNOOZE_INTERVAL_MS);
    }, BURST_DURATION_MS);

    renderAlarmOverlay();
    onStatusChange();
  }

  function updateSnoozeCountdownText() {
    const el = document.getElementById('alarm-state-banner');
    if (!el || !activeAlarm || activeAlarm.ringing || !activeAlarm.snoozeUntil) return;
    const remSec = Math.max(0, Math.ceil((activeAlarm.snoozeUntil - Date.now()) / 1000));
    const mm = String(Math.floor(remSec / 60)).padStart(2, '0');
    const ss = String(remSec % 60).padStart(2, '0');
    el.textContent = `Paused (Burst #${activeAlarm.burstCount}) — Ringing again in ${mm}:${ss}`;
  }

  function triggerAlarm(dateISO, slotId, slotLabel, isTest = false) {
    const orders = getOrdersProvider(dateISO);
    if (!isTest && orders.length === 0) return;

    activeAlarm = {
      dateISO,
      slotId,
      slotLabel,
      isTest,
      ringing: true,
      snoozeUntil: null,
      burstCount: 0,
      viewMode: 'orders', // 'orders' | 'baker'
    };

    // Optional Web Notification if permission granted
    const tomorrowISO = addDaysISO(dateISO, 1);
    const tomorrowOrders = getOrdersProvider(tomorrowISO);
    if ('Notification' in window && Notification.permission === 'granted') {
      try {
        const nextLine = tomorrowOrders.length > 0
          ? ` | Tomorrow (${tomorrowISO}): ${tomorrowOrders.length} order(s)`
          : '';
        new Notification(`Brumby's Orders Alarm (${slotLabel})`, {
          body: `Today (${dateISO}): ${orders.length} order(s)${nextLine}. Tap to view.`,
          requireInteraction: true,
        });
      } catch {}
    }

    startRingingBurst();
  }

  function dismissActiveAlarm() {
    if (!activeAlarm) return;
    if (!activeAlarm.isTest) {
      markSlotDismissed(activeAlarm.dateISO, activeAlarm.slotId);
    }
    const plugin = getNativePlugin();
    if (plugin) {
      plugin.stopAlarm().catch(() => {});
    }
    clearRingTimers();
    activeAlarm = null;

    const overlay = document.getElementById('alarm-overlay');
    if (overlay) {
      overlay.classList.add('hidden');
      overlay.innerHTML = '';
    }
    onStatusChange();
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatTime12h(hhmm) {
    if (!hhmm || !hhmm.includes(':')) return hhmm || '';
    const [hStr, mStr] = hhmm.split(':');
    let h = parseInt(hStr, 10);
    const ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return `${String(h).padStart(2, '0')}:${mStr} ${ampm}`;
  }

  function formatItemLine(it) {
    const u = it.unit && it.unit !== 'Each' ? ` (${it.unit})` : '';
    const o = it.option ? ` [${it.option}]` : '';
    return `${it.quantity}× ${it.productName}${o}${u}`;
  }

  function renderAlarmOrderCardsHtml(orderList) {
    return orderList.map(o => `
      <div class="alarm-order-card">
        <div class="alarm-order-top">
          <span class="order-id-badge">${escapeHtml(o.orderNo)}</span>
          <span class="order-time-txt">${escapeHtml(formatTime12h(o.deliveryTime))}</span>
          <span class="pay-badge ${o.paid ? 'paid' : 'unpaid'}">${o.paid ? 'Paid' : 'Not Paid'}</span>
        </div>
        <div style="font-weight:700;font-size:14px;margin:4px 0;">${escapeHtml(o.customerName)} · ${escapeHtml(o.phone)}</div>
        <ul class="alarm-items-ul">
          ${(o.items || []).map(it => `<li>${escapeHtml(formatItemLine(it))}</li>`).join('')}
        </ul>
        ${o.notes ? `<div class="order-note-box">Note: ${escapeHtml(o.notes)}</div>` : ''}
      </div>
    `).join('');
  }

  function renderAlarmOverlay() {
    const overlay = document.getElementById('alarm-overlay');
    if (!overlay || !activeAlarm) return;

    const orders = getOrdersProvider(activeAlarm.dateISO);
    const totalQty = orders.reduce((s, o) => s + (Number(o.totalQty) || 0), 0);

    const tomorrowISO = addDaysISO(activeAlarm.dateISO, 1);
    const tomorrowOrders = getOrdersProvider(tomorrowISO);
    const tomorrowQty = tomorrowOrders.reduce((s, o) => s + (Number(o.totalQty) || 0), 0);

    let listHtml = '';
    if (activeAlarm.viewMode === 'tomorrow') {
      if (tomorrowOrders.length === 0) {
        listHtml = `<div class="alarm-empty">No orders scheduled for tomorrow (${escapeHtml(tomorrowISO)}).</div>`;
      } else {
        listHtml = `
          <div class="alarm-day-divider">TOMORROW · ${escapeHtml(tomorrowISO)} (${tomorrowOrders.length} orders · ${tomorrowQty} items)</div>
          ${renderAlarmOrderCardsHtml(tomorrowOrders)}
        `;
      }
    } else if (orders.length === 0 && tomorrowOrders.length === 0) {
      listHtml = `<div class="alarm-empty">Test Alarm — No orders scheduled for ${escapeHtml(activeAlarm.dateISO)} or ${escapeHtml(tomorrowISO)} yet.</div>`;
    } else if (activeAlarm.viewMode === 'baker') {
      const map = new Map();
      for (const o of orders) {
        const before11 = (o.deliveryTime || '23:59') < '11:00';
        for (const it of o.items || []) {
          const u = it.unit && it.unit !== 'Each' ? ` (${it.unit})` : '';
          const op = it.option ? ` [${it.option}]` : '';
          const label = `${it.productName}${op}${u}`;
          const k = label.toLowerCase();
          if (!map.has(k)) map.set(k, { label, before: 0, after: 0, total: 0 });
          const e = map.get(k);
          const q = Number(it.quantity) || 0;
          if (before11) e.before += q;
          else e.after += q;
          e.total += q;
        }
      }
      const rows = Array.from(map.values()).sort((a, b) => b.total - a.total);
      listHtml = rows.length === 0
        ? `<div class="alarm-empty">No items scheduled for today (${escapeHtml(activeAlarm.dateISO)}).</div>`
        : `
        <div class="alarm-baker-table">
          <div class="alarm-baker-head">
            <span>Product</span><span>&lt;11</span><span>&ge;11</span><span>Tot</span>
          </div>
          ${rows.map(r => `
            <div class="alarm-baker-row">
              <span>${escapeHtml(r.label)}</span>
              <span style="color:#C98A1E;font-weight:800;">${r.before || '—'}</span>
              <span style="color:#436026;font-weight:800;">${r.after || '—'}</span>
              <span style="font-weight:800;">${r.total}</span>
            </div>
          `).join('')}
        </div>
      `;
    } else {
      const todayPart = orders.length > 0
        ? `<div class="alarm-day-divider">TODAY · ${escapeHtml(activeAlarm.dateISO)} (${orders.length} orders · ${totalQty} items)</div>${renderAlarmOrderCardsHtml(orders)}`
        : `<div class="alarm-empty" style="margin-bottom:10px;">No orders scheduled for today (${escapeHtml(activeAlarm.dateISO)}).</div>`;
      const tomorrowPart = tomorrowOrders.length > 0
        ? `<div class="alarm-day-divider tomorrow">TOMORROW · ${escapeHtml(tomorrowISO)} (${tomorrowOrders.length} orders · ${tomorrowQty} items)</div>${renderAlarmOrderCardsHtml(tomorrowOrders)}`
        : '';
      listHtml = todayPart + tomorrowPart;
    }

    const stateText = activeAlarm.ringing
      ? `RINGING (Burst #${activeAlarm.burstCount}) — Auto-repeats every 10 min until stopped`
      : `Paused — Ringing again in 10:00`;

    const summaryText = tomorrowOrders.length > 0
      ? `Today: ${orders.length} order(s) (${totalQty} items) · Tomorrow: ${tomorrowOrders.length} order(s) (${tomorrowQty} items)`
      : `Today: ${orders.length} order(s) · ${totalQty} items`;

    overlay.innerHTML = `
      <div class="alarm-screen ${activeAlarm.ringing ? 'is-ringing' : ''}">
        <div class="alarm-top">
          <div class="alarm-bell-pulse">🔔</div>
          <div class="alarm-heading">DAILY ORDERS ALARM</div>
          <div class="alarm-sub">${escapeHtml(activeAlarm.slotLabel)} · ${escapeHtml(activeAlarm.dateISO)}</div>
          <div class="alarm-summary-pill">${escapeHtml(summaryText)}</div>
          <div class="alarm-state-banner" id="alarm-state-banner">${escapeHtml(stateText)}</div>
        </div>

        <div class="segmented-toggle" style="margin:0 14px;">
          <button type="button" class="seg-btn ${activeAlarm.viewMode === 'orders' ? 'active' : ''}" data-alarm-view="orders">Today (${orders.length})</button>
          <button type="button" class="seg-btn ${activeAlarm.viewMode === 'baker' ? 'active' : ''}" data-alarm-view="baker">Baker Totals</button>
          ${tomorrowOrders.length > 0 ? `<button type="button" class="seg-btn ${activeAlarm.viewMode === 'tomorrow' ? 'active' : ''}" data-alarm-view="tomorrow">Tomorrow (${tomorrowOrders.length})</button>` : ''}
        </div>

        <div class="alarm-orders-scroll">${listHtml}</div>

        <div class="alarm-bottom-bar">
          <button type="button" class="btn-stop-alarm" id="btn-stop-alarm">
            STOP ALARM (I'VE SEEN THE ORDERS)
          </button>
        </div>
      </div>
    `;

    overlay.classList.remove('hidden');

    if (!activeAlarm.ringing) updateSnoozeCountdownText();

    overlay.querySelectorAll('[data-alarm-view]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (!activeAlarm) return;
        activeAlarm.viewMode = btn.dataset.alarmView;
        renderAlarmOverlay();
      });
    });

    overlay.querySelector('#btn-stop-alarm').addEventListener('click', dismissActiveAlarm);
  }

  function checkScheduledAlarms() {
    if (!isEnabled() || activeAlarm) return;

    const now = new Date();
    const todayISO = getTodayISO();
    const todayOrders = getOrdersProvider(todayISO);
    if (todayOrders.length === 0) return;

    const nowMins = now.getHours() * 60 + now.getMinutes();

    for (const slot of ALARM_SLOTS) {
      const slotMins = slot.hour * 60 + slot.min;
      // Trigger if current time is within [slotTime, slotTime + 90 min] and not yet dismissed today
      if (nowMins >= slotMins && nowMins <= slotMins + 90 && !isSlotDismissed(todayISO, slot.id)) {
        triggerAlarm(todayISO, slot.id, slot.label, false);
        return;
      }
    }
  }

  async function requestWakeLock() {
    if (!('wakeLock' in navigator)) return false;
    try {
      wakeLockSentinel = await navigator.wakeLock.request('screen');
      wakeLockSentinel.addEventListener('release', () => {
        wakeLockSentinel = null;
        onStatusChange();
      });
      onStatusChange();
      return true;
    } catch {
      return false;
    }
  }

  async function releaseWakeLock() {
    if (wakeLockSentinel) {
      try { await wakeLockSentinel.release(); } catch {}
      wakeLockSentinel = null;
      onStatusChange();
    }
  }

  function isWakeLockActive() {
    return !!wakeLockSentinel;
  }

  function exportCalendarReminderIcs(dateISO) {
    const orders = getOrdersProvider(dateISO);
    const ymd = dateISO.replace(/-/g, '');
    const appUrl = window.location.origin && window.location.origin !== 'null'
      ? `${window.location.origin}${window.location.pathname}`
      : 'https://hoangvietnguyen1990.github.io/Brumby-s-Pakenham-Bakery-daily-order/';

    const summaryList = orders.map(o => `${o.orderNo} (${o.deliveryTime}) ${o.customerName}`).join('\\n');
    const desc = `${orders.length} customer order(s) for ${dateISO}:\\n${summaryList}\\nOpen app: ${appUrl}`;

    const events = ALARM_SLOTS.map(slot => {
      const hh = String(slot.hour).padStart(2, '0');
      const mm = String(slot.min).padStart(2, '0');
      const endMm = String(slot.min + 15).padStart(2, '0');
      return [
        'BEGIN:VEVENT',
        `UID:brumbys-alarm-${ymd}-${hh}${mm}@pakenham`,
        `DTSTART:${ymd}T${hh}${mm}00`,
        `DTEND:${ymd}T${hh}${endMm}00`,
        `SUMMARY:Brumby's Orders Alarm (${slot.label}) - ${orders.length} orders`,
        `DESCRIPTION:${desc}`,
        'BEGIN:VALARM',
        'TRIGGER:PT0M',
        'REPEAT:3',
        'DURATION:PT10M',
        'ACTION:DISPLAY',
        `DESCRIPTION:Check ${orders.length} Brumby's orders for today!`,
        'END:VALARM',
        'END:VEVENT',
      ].join('\r\n');
    }).join('\r\n');

    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Brumbys Pakenham//Order Alarm//EN',
      events,
      'END:VCALENDAR',
    ].join('\r\n');

    const fileName = `Brumbys_Alarms_${dateISO}.ics`;
    const nativeExport =
      window.Capacitor &&
      typeof window.Capacitor.isNativePlatform === 'function' &&
      window.Capacitor.isNativePlatform() &&
      window.Capacitor.Plugins &&
      window.Capacitor.Plugins.NativeFileExport;

    if (nativeExport) {
      const b64 = btoa(unescape(encodeURIComponent(ics)));
      nativeExport.saveAndShareFile({
        fileName,
        mimeType: 'text/calendar',
        base64: b64,
        title: `Brumby's Alarms ${dateISO}`,
        share: true,
      }).catch(() => {});
      return;
    }

    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function checkPendingNativeAlarm() {
    const plugin = getNativePlugin();
    if (!plugin) return;
    plugin.getPendingAlarmTrigger().then((res) => {
      if (res && res.hasPending && !activeAlarm) {
        triggerAlarm(
          res.dateISO || getTodayISO(),
          res.slotId || '04:10',
          res.slotLabel || 'Daily Orders Alarm',
          res.slotId === 'TEST'
        );
      }
    }).catch(() => {});
  }

  function init(opts = {}) {
    if (typeof opts.getOrdersForDate === 'function') getOrdersProvider = opts.getOrdersForDate;
    if (typeof opts.getAllOrderDates === 'function') getAllOrderDatesProvider = opts.getAllOrderDates;
    if (typeof opts.onStatusChange === 'function') onStatusChange = opts.onStatusChange;

    // Unlock audio on first user interaction so scheduled alarms can play sound
    const prime = () => {
      unlockAudio();
      document.removeEventListener('pointerdown', prime);
      document.removeEventListener('keydown', prime);
    };
    document.addEventListener('pointerdown', prime, { once: true });
    document.addEventListener('keydown', prime, { once: true });

    // Re-check alarms & pending native alarm trigger when returning to app
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        checkPendingNativeAlarm();
        checkScheduledAlarms();
        onStatusChange();
      }
    });
    window.addEventListener('focus', () => {
      checkPendingNativeAlarm();
      checkScheduledAlarms();
      onStatusChange();
    });

    const nativePlugin = getNativePlugin();
    if (nativePlugin && typeof nativePlugin.requestNotificationPermission === 'function') {
      nativePlugin.requestNotificationPermission().catch(() => {});
    }

    syncNativeAlarms();
    checkPendingNativeAlarm();

    if (checkTimer) clearInterval(checkTimer);
    checkTimer = setInterval(checkScheduledAlarms, 15000);
    setTimeout(checkScheduledAlarms, 1500);
  }

  window.OrderAlarm = {
    ALARM_SLOTS,
    init,
    isEnabled,
    setEnabled,
    isNativeAndroid,
    syncNativeAlarms,
    unlockAudio,
    isWakeLockActive,
    requestWakeLock,
    releaseWakeLock,
    isActive: () => !!activeAlarm,
    isRinging: () => !!(activeAlarm && activeAlarm.ringing),
    testNow: (dateISO) => {
      const target = dateISO || getTodayISO();
      const plugin = getNativePlugin();
      if (plugin) {
        plugin.testNativeAlarm({ dateISO: target }).catch(() => {});
      }
      triggerAlarm(target, 'TEST', 'Test Alarm (04:10 / 07:10 AM)', true);
    },
    dismiss: dismissActiveAlarm,
    exportCalendarReminderIcs,
  };
})();
