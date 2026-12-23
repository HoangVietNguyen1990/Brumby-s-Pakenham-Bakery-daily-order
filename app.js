/* =========================================================
   Brumby's Bakery Order Manager — Core Application Logic
========================================================= */

(function () {
  'use strict';

  const STORAGE_KEYS = {
    ORDERS: 'brumbys_orders_v1',
    PRODUCTS: 'brumbys_products_v1',
    CATALOG_VER: 'brumbys_catalog_ver_v1',
    STAFF: 'brumbys_staff_v1',
    UNSAVED: 'brumbys_unsaved_v1',
    NEXT_SEQ: 'brumbys_next_seq_v1',
    CLOSED_DATES: 'brumbys_closed_dates_v1',
  };

  const CURRENT_CATALOG_VERSION = '2026-12-23-pakenham-v11-177';

  const DEFAULT_CLOSED_DATES = [
    { date: '2026-12-25', label: 'Christmas Day (Closed)' },
    { date: '2026-12-26', label: 'Boxing Day (Closed)' },
    { date: '2026-12-28', label: 'Public Holiday (Closed)' },
    { date: '2027-01-01', label: "New Year's Day (Closed)" },
  ];

  const DEFAULT_ROWS = 4;
  const SEED_TOPPINGS = ['Sesame', 'Poppy', 'Mix'];
  const LOAF_SLICES = ['Sandwich', 'Toast'];
  const COFFEE_SIZES = ['Small', 'Medium', 'Large'];
  const DRINK_BOTTLE_SIZES = ['390ml', '600ml'];
  const CAKE_MINI_SIZES = ['Regular', 'Mini'];
  const MULTI_SIZE_DRINKS = new Set(['coke', 'coke zero', 'fanta', 'fanta raspberry', 'sprite lemon']);
  const MULTI_SIZE_CAKES = new Set(['beesting bun', 'cupcake iced']);
  const ROLL_UNITS = ['Each', '6-Pack'];
  const ITEM_UNITS = ['Each', '4-Pack', '6-Pack', 'Dozen', 'Pack'];

  function getSizeOptionsForProduct(productName) {
    const name = String(productName || '').trim();
    if (!name) return [];
    const lower = name.toLowerCase();
    const cat = findProductCategory(name);
    if (cat === 'Coffee & Hot Drinks') return COFFEE_SIZES;
    if (MULTI_SIZE_DRINKS.has(lower)) return DRINK_BOTTLE_SIZES;
    if (MULTI_SIZE_CAKES.has(lower)) return CAKE_MINI_SIZES;
    return [];
  }

  function isBreadRoll(productName) {
    const name = String(productName || '').trim();
    if (!name || /sausage|spinach|feta/i.test(name)) return false;
    return findProductCategory(name) === 'Rolls' || /\broll(s)?\b/i.test(name);
  }

  function isBreadLoaf(productName) {
    const name = String(productName || '').trim();
    if (!name) return false;
    return findProductCategory(name) === 'Bread' || /\b(loaf|loaves|vienna|cob|batard|sourdough)\b/i.test(name);
  }

  function formatItemDisplay(it) {
    const unitPart = it.unit && it.unit !== 'Each' ? ` (${it.unit})` : '';
    const optPart = it.option ? ` [${it.option}]` : '';
    return `${it.productName}${optPart}${unitPart}`;
  }

  // Staff list synced from roster.happyrolly (Brumby's Pakenham employees.csv)
  const ROSTER_STAFF = [
    { name: 'Aimi', team: 'Service Staff' },
    { name: 'Ainsley Mactier', team: 'Service Staff' },
    { name: 'Amy', team: 'Service Staff' },
    { name: 'Anastasia', team: 'Service Staff' },
    { name: 'Elizabeth', team: 'Service Staff' },
    { name: 'Esther Amataiti', team: 'Service Staff' },
    { name: 'Jack', team: 'Service Staff' },
    { name: 'Jude', team: 'Service Staff' },
    { name: 'Olivia', team: 'Service Staff' },
    { name: 'Shaelyn', team: 'Service Staff' },
    { name: 'Stella', team: 'Service Staff' },
    { name: 'Violet', team: 'Service Staff' },
    { name: 'Jane', team: 'Store Owners' },
    { name: 'Viet', team: 'Store Owners' },
    { name: 'Aroha', team: 'Bakery Staff' },
    { name: 'Robert', team: 'Bakery Staff' },
  ];

  // Application State
  const state = {
    activeTab: 'new',
    ordersMode: 'staff',       // 'staff' | 'baker'
    staffSubTab: 'all',        // 'all' | 'picking' | 'ready' | 'done'
    unpaidOnly: false,         // Filter Orders tab to unpaid only
    newOrderPaid: null,        // null = unselected (required), true = Paid, false = Not Paid
    bakerFilter: 'split',      // 'split' | 'before' | 'after'
    printMode: 'staff',        // 'staff' | 'baker'
    selectedDate: getTodayISO(),
    ordersSearch: '',
    productsSearch: '',
    productsCategory: 'All',
    editingProductName: null,
    orders: [],
    products: [],
    staffList: [],
    closedDates: [],
    nextOrderSeq: 1,
    unsavedCount: 0,
    expandedBakerProducts: new Set(),
  };

  function isOrderDone(o) {
    return !!(o && o.delivered);
  }

  function isOrderReady(o) {
    if (isOrderDone(o)) return false;
    const items = o && Array.isArray(o.items) ? o.items : [];
    return items.length > 0 && items.every(i => !!i.picked);
  }

  function isOrderInPicking(o) {
    if (isOrderDone(o) || isOrderReady(o)) return false;
    const items = o && Array.isArray(o.items) ? o.items : [];
    return !!o.inPicking || items.some(i => !!i.picked);
  }

  function getPickedCounts(o) {
    const items = o && Array.isArray(o.items) ? o.items : [];
    const picked = items.filter(i => !!i.picked).length;
    return { picked, total: items.length };
  }

  function formatMoney(val) {
    const n = Number(val);
    if (!Number.isFinite(n) || n <= 0) return '';
    return `$${n.toFixed(2)}`;
  }

  function openModal(html) {
    const backdrop = document.getElementById('modal-backdrop');
    const sheet = document.getElementById('modal-sheet');
    sheet.innerHTML = html;
    backdrop.classList.remove('hidden');
    return sheet;
  }

  function closeModal() {
    const backdrop = document.getElementById('modal-backdrop');
    backdrop.classList.add('hidden');
    document.getElementById('modal-sheet').innerHTML = '';
  }

  function populateTimeSelects(hourSel, minSel, hhmm = '09:00') {
    const parts = String(hhmm || '09:00').split(':');
    let hVal = parseInt(parts[0], 10);
    let mVal = parseInt(parts[1], 10);
    if (Number.isNaN(hVal) || hVal < 6 || hVal > 17) hVal = 9;
    if (Number.isNaN(mVal) || mVal < 0 || mVal > 59) mVal = 0;
    // Snap minute to nearest 5 if needed, or include exact minute if custom
    const mins = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];
    if (!mins.includes(mVal)) {
      mins.push(mVal);
      mins.sort((a, b) => a - b);
    }

    hourSel.innerHTML = '';
    for (let h = 6; h <= 17; h++) {
      const ampm = h >= 12 ? 'PM' : 'AM';
      const h12 = h % 12 || 12;
      const opt = document.createElement('option');
      opt.value = String(h).padStart(2, '0');
      opt.textContent = `${h12} ${ampm}`;
      hourSel.appendChild(opt);
    }
    hourSel.value = String(hVal).padStart(2, '0');

    minSel.innerHTML = '';
    for (const m of mins) {
      const opt = document.createElement('option');
      opt.value = String(m).padStart(2, '0');
      opt.textContent = `:${String(m).padStart(2, '0')}`;
      minSel.appendChild(opt);
    }
    minSel.value = String(mVal).padStart(2, '0');
  }

  function setNewOrderTimeUI(hhmm) {
    const val = hhmm || '09:00';
    const hiddenEl = document.getElementById('delivery-time');
    const hSel = document.getElementById('delivery-hour');
    const mSel = document.getElementById('delivery-min');
    if (hSel && mSel) {
      populateTimeSelects(hSel, mSel, val);
      if (hiddenEl) hiddenEl.value = `${hSel.value}:${mSel.value}`;
    } else if (hiddenEl) {
      hiddenEl.value = val;
    }
  }

  function openTimePickerModal(currentHHMM, onSelect) {
    const parts = String(currentHHMM || '09:00').split(':');
    let selHour = parseInt(parts[0], 10);
    let selMin = parseInt(parts[1], 10);
    if (Number.isNaN(selHour) || selHour < 5 || selHour > 19) selHour = 9;
    if (Number.isNaN(selMin) || selMin < 0 || selMin > 59) selMin = 0;

    const hours = [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
    const quickMins = [0, 15, 30, 45];

    function toHHMM(h, m) {
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }

    function fmtHourBtn(h) {
      const ampm = h >= 12 ? 'PM' : 'AM';
      const h12 = h % 12 || 12;
      return `${h12} ${ampm}`;
    }

    const sheet = openModal(`
      <div class="modal-header">
        <h2 class="modal-title">Select Pickup / Delivery Time</h2>
        <button type="button" class="modal-close" data-close-modal>×</button>
      </div>

      <div class="tp-preview-bar">
        <span class="tp-preview-time" id="tp-preview-val">${formatTime12h(toHHMM(selHour, selMin))}</span>
        <span class="tp-early-tag hidden" id="tp-early-badge">Before 8:30 AM</span>
      </div>

      <div class="field">
        <label>1. Tap Hour</label>
        <div class="tp-grid-hours" id="tp-hours">
          ${hours.map(h => `<button type="button" class="tp-slot-btn ${h === selHour ? 'active' : ''}" data-tp-h="${h}">${fmtHourBtn(h)}</button>`).join('')}
        </div>
      </div>

      <div class="field">
        <label>2. Tap Minutes</label>
        <div class="tp-grid-mins" id="tp-mins">
          ${quickMins.map(m => `<button type="button" class="tp-slot-btn ${m === selMin ? 'active' : ''}" data-tp-m="${m}">:${String(m).padStart(2, '0')}</button>`).join('')}
        </div>
        <div class="tp-fine-row">
          <button type="button" class="tp-fine-btn" id="tp-minus-5">- 5 min</button>
          <button type="button" class="tp-fine-btn" id="tp-plus-5">+ 5 min</button>
        </div>
      </div>

      <div class="modal-btn-row">
        <button type="button" class="btn-outline" data-close-modal>Cancel</button>
        <button type="button" class="btn-primary" id="tp-confirm-btn">Set Time</button>
      </div>
    `);

    function refreshPreview() {
      const hhmm = toHHMM(selHour, selMin);
      sheet.querySelector('#tp-preview-val').textContent = formatTime12h(hhmm);
      sheet.querySelector('#tp-early-badge').classList.toggle('hidden', hhmm >= '08:30');
      sheet.querySelectorAll('[data-tp-h]').forEach(b => b.classList.toggle('active', parseInt(b.dataset.tpH, 10) === selHour));
      sheet.querySelectorAll('[data-tp-m]').forEach(b => b.classList.toggle('active', parseInt(b.dataset.tpM, 10) === selMin));
    }

    refreshPreview();

    sheet.querySelectorAll('[data-close-modal]').forEach(b => b.addEventListener('click', closeModal));
    sheet.querySelectorAll('[data-tp-h]').forEach(btn => {
      btn.addEventListener('click', () => {
        selHour = parseInt(btn.dataset.tpH, 10);
        refreshPreview();
      });
    });
    sheet.querySelectorAll('[data-tp-m]').forEach(btn => {
      btn.addEventListener('click', () => {
        selMin = parseInt(btn.dataset.tpM, 10);
        refreshPreview();
      });
    });
    sheet.querySelector('#tp-minus-5').addEventListener('click', () => {
      let total = selHour * 60 + selMin - 5;
      if (total < 6 * 60) total = 6 * 60;
      selHour = Math.floor(total / 60);
      selMin = total % 60;
      refreshPreview();
    });
    sheet.querySelector('#tp-plus-5').addEventListener('click', () => {
      let total = selHour * 60 + selMin + 5;
      if (total > 17 * 60 + 55) total = 17 * 60 + 55;
      selHour = Math.floor(total / 60);
      selMin = total % 60;
      refreshPreview();
    });
    sheet.querySelector('#tp-confirm-btn').addEventListener('click', () => {
      const chosen = toHHMM(selHour, selMin);
      closeModal();
      if (onSelect) onSelect(chosen);
    });
  }

  // =========================================================
  // Utilities
  // =========================================================
  function getTodayISO(offsetDays = 0) {
    const d = new Date();
    d.setDate(d.getDate() + offsetDays);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function shiftISO(iso, deltaDays) {
    const [y, m, d] = iso.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    dt.setDate(dt.getDate() + deltaDays);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  }

  function formatDisplayDate(iso) {
    if (!iso) return '';
    const [y, m, d] = iso.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    return dt.toLocaleDateString('en-AU', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
  }

  function formatShortDate(iso) {
    if (!iso) return '';
    const [y, m, d] = iso.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    return dt.toLocaleDateString('en-AU', { day: '2-digit', month: 'short' });
  }

  function formatTime12h(hhmm) {
    if (!hhmm || !hhmm.includes(':')) return hhmm || '';
    const [hStr, mStr] = hhmm.split(':');
    let h = parseInt(hStr, 10);
    const ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return `${String(h).padStart(2, '0')}:${mStr} ${ampm}`;
  }

  function getHourBucketLabel(hhmm) {
    if (!hhmm || !hhmm.includes(':')) return 'Unspecified Time';
    const h24 = parseInt(hhmm.split(':')[0], 10);
    const ampm = h24 >= 12 ? 'PM' : 'AM';
    const h12 = h24 % 12 || 12;
    const hStr = String(h12).padStart(2, '0');
    return `${hStr}:00 – ${hStr}:59 ${ampm}`;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // ISO 8601 timestamp in Australia/Melbourne timezone (e.g. 2026-12-23T13:15:00+11:00)
  function nowTimestamp() {
    const d = new Date();
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Australia/Melbourne',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
        timeZoneName: 'shortOffset',
      }).formatToParts(d);
      const get = (t) => (parts.find(p => p.type === t) || {}).value || '';
      const tzRaw = get('timeZoneName'); // e.g. "GMT+11" or "GMT+10"
      const m = /GMT([+-])(\d{1,2})(?::?(\d{2}))?/.exec(tzRaw);
      const offset = m
        ? `${m[1]}${String(m[2]).padStart(2, '0')}:${m[3] || '00'}`
        : '+11:00';
      return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}${offset}`;
    } catch {
      return d.toISOString();
    }
  }

  function getNextOrderNo() {
    let maxNum = Math.max(0, (Number(state.nextOrderSeq) || 1) - 1);
    for (const o of state.orders) {
      const m = String(o.orderNo || '').match(/(\d+)/);
      if (m) {
        const n = parseInt(m[1], 10);
        if (n > maxNum) maxNum = n;
      }
    }
    return `ORD-${String(maxNum + 1).padStart(4, '0')}`;
  }

  function isProductInCatalog(productName) {
    const lower = String(productName || '').trim().toLowerCase();
    if (!lower) return false;
    return state.products.some(p => String(p.name || '').trim().toLowerCase() === lower);
  }

  function isValidAuPhone(raw) {
    const clean = String(raw || '').replace(/[\s\-().]/g, '');
    if (/^0\d{8,9}$/.test(clean)) return true;      // 9-10 digits starting with 0
    if (/^\+61\d{8,9}$/.test(clean)) return true;   // +61 + 8-9 digits
    return false;
  }

  function findNotesOptionKeywords(notes) {
    const s = String(notes || '');
    const matches = s.match(/\b(sesame|poppy|plain|mix|sandwich|toast|sliced?|unsliced)\b/gi);
    return matches ? Array.from(new Set(matches.map(w => w.toLowerCase()))) : [];
  }

  function findDuplicateLineGroups(items) {
    const map = new Map();
    for (const it of items || []) {
      const k = `${String(it.productName || '').trim().toLowerCase()}|${String(it.option || '').trim().toLowerCase()}|${String(it.unit || 'Each').trim().toLowerCase()}`;
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(it);
    }
    return Array.from(map.values()).filter(g => g.length > 1);
  }

  function mergeDuplicateItems(items) {
    const map = new Map();
    const merged = [];
    for (const it of items || []) {
      const k = `${String(it.productName || '').trim().toLowerCase()}|${String(it.option || '').trim().toLowerCase()}|${String(it.unit || 'Each').trim().toLowerCase()}`;
      if (map.has(k)) {
        const target = map.get(k);
        target.quantity = (Number(target.quantity) || 0) + (Number(it.quantity) || 0);
        target.picked = !!(target.picked && it.picked);
      } else {
        const copy = { ...it };
        map.set(k, copy);
        merged.push(copy);
      }
    }
    return merged.map((it, idx) => ({ ...it, lineNo: idx + 1 }));
  }

  function getClosedDateInfo(isoDate) {
    const iso = String(isoDate || '').trim();
    if (!iso) return null;
    return (state.closedDates || []).find(c => c.date === iso) || null;
  }

  function persistClosedDates() {
    localStorage.setItem(STORAGE_KEYS.CLOSED_DATES, JSON.stringify(state.closedDates || []));
  }

  function updateClosedDateInlineWarn() {
    const dateEl = document.getElementById('delivery-date');
    const warnEl = document.getElementById('closed-date-inline-warn');
    if (!dateEl || !warnEl) return;
    const info = getClosedDateInfo(dateEl.value);
    if (info) {
      warnEl.textContent = `⚠ Store is CLOSED on ${formatDisplayDate(info.date)}${info.label ? ' — ' + info.label : ''}. Confirmation required to save.`;
      warnEl.classList.remove('hidden');
    } else {
      warnEl.classList.add('hidden');
      warnEl.textContent = '';
    }
  }

  function findProductCategory(productName) {
    const lower = String(productName || '').trim().toLowerCase();
    const found = state.products.find(p => p.name.toLowerCase() === lower);
    return found ? found.category : 'Custom';
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
  }

  // =========================================================
  // Persistence (localStorage)
  // =========================================================
  function loadState() {
    try {
      const savedOrders = localStorage.getItem(STORAGE_KEYS.ORDERS);
      const parsed = savedOrders ? JSON.parse(savedOrders) : [];
      state.orders = Array.isArray(parsed) ? parsed.map(normalizeRemoteOrder) : [];
    } catch {
      state.orders = [];
    }

    try {
      const savedSeq = parseInt(localStorage.getItem(STORAGE_KEYS.NEXT_SEQ) || '1', 10);
      state.nextOrderSeq = Number.isFinite(savedSeq) && savedSeq > 0 ? savedSeq : 1;
    } catch {
      state.nextOrderSeq = 1;
    }

    try {
      const savedClosed = localStorage.getItem(STORAGE_KEYS.CLOSED_DATES);
      state.closedDates = savedClosed ? JSON.parse(savedClosed) : DEFAULT_CLOSED_DATES.map(c => ({ ...c }));
    } catch {
      state.closedDates = DEFAULT_CLOSED_DATES.map(c => ({ ...c }));
    }

    try {
      const defaults = Array.isArray(window.DEFAULT_BRUMBYS_PRODUCTS)
        ? window.DEFAULT_BRUMBYS_PRODUCTS.map(p => ({ ...p }))
        : [];
      const savedProducts = localStorage.getItem(STORAGE_KEYS.PRODUCTS);
      const savedVer = localStorage.getItem(STORAGE_KEYS.CATALOG_VER);
      if (savedProducts) {
        state.products = JSON.parse(savedProducts);
        // Auto-sync catalog updates (add new base items & strip old size-duplicate entries)
        if (savedVer !== CURRENT_CATALOG_VERSION && defaults.length > 0) {
          const deprecatedSizeDupes = new Set([
            'caffe latte small', 'caffe latte medium', 'caffe latte large',
            'cappuccino small', 'cappuccino medium', 'cappuccino large',
            'flat white small', 'flat white medium', 'flat white large',
            'hot chocolate small', 'hot chocolate medium', 'hot chocolate large',
            'long black small', 'long black medium', 'long black large',
            'mocha small', 'mocha medium', 'mocha large',
            'tea black small', 'tea black medium', 'tea black large',
            'coke 390ml', 'coke 600ml',
            'coke zero 390ml', 'coke zero 600ml',
            'fanta 600ml', 'fanta raspberry 600ml', 'sprite lemon 600ml',
            'beesting bun mini', 'mini cupcake iced',
            'apple glen', 'wildberry & custard glen',
            'cheese & bacon twist', 'classic garlic twist', 'spinach & feta twist',
            'white mini cobb loaf', 'tiger cob', 'red onion cobb', 'sourdough loaf',
          ]);
          state.products = state.products.filter(
            p => !deprecatedSizeDupes.has(String(p.name || '').trim().toLowerCase())
          );
          const seen = new Set(state.products.map(p => String(p.name || '').trim().toLowerCase()));
          for (const d of defaults) {
            const k = String(d.name || '').trim().toLowerCase();
            if (k && !seen.has(k)) {
              seen.add(k);
              state.products.push(d);
            }
          }
          state.products.sort((a, b) => (a.category || '').localeCompare(b.category || '') || a.name.localeCompare(b.name));
          localStorage.setItem(STORAGE_KEYS.PRODUCTS, JSON.stringify(state.products));
          localStorage.setItem(STORAGE_KEYS.CATALOG_VER, CURRENT_CATALOG_VERSION);
        }
      } else {
        state.products = defaults;
        localStorage.setItem(STORAGE_KEYS.CATALOG_VER, CURRENT_CATALOG_VERSION);
      }
    } catch {
      state.products = Array.isArray(window.DEFAULT_BRUMBYS_PRODUCTS)
        ? window.DEFAULT_BRUMBYS_PRODUCTS.map(p => ({ ...p }))
        : [];
    }

    try {
      const savedStaff = localStorage.getItem(STORAGE_KEYS.STAFF);
      state.staffList = savedStaff ? JSON.parse(savedStaff) : ['Emily', 'Liam'];
    } catch {
      state.staffList = ['Emily', 'Liam'];
    }

    state.unsavedCount = parseInt(localStorage.getItem(STORAGE_KEYS.UNSAVED) || '0', 10) || 0;
  }

  function persistOrders(incrementUnsaved = false) {
    localStorage.setItem(STORAGE_KEYS.ORDERS, JSON.stringify(state.orders));
    if (incrementUnsaved) {
      state.unsavedCount += 1;
      localStorage.setItem(STORAGE_KEYS.UNSAVED, String(state.unsavedCount));
    }
    if (window.OrderAlarm && typeof window.OrderAlarm.syncNativeAlarms === 'function') {
      window.OrderAlarm.syncNativeAlarms();
    }
    if (typeof renderHomeOrdersBanner === 'function') {
      renderHomeOrdersBanner();
    }
    updateHeaderAndBadges();
  }

  function persistProducts(incrementUnsaved = false) {
    localStorage.setItem(STORAGE_KEYS.PRODUCTS, JSON.stringify(state.products));
    if (incrementUnsaved) {
      state.unsavedCount += 1;
      localStorage.setItem(STORAGE_KEYS.UNSAVED, String(state.unsavedCount));
    }
    updateHeaderAndBadges();
  }

  function persistStaff() {
    localStorage.setItem(STORAGE_KEYS.STAFF, JSON.stringify(state.staffList));
  }

  function markSynced() {
    state.unsavedCount = 0;
    localStorage.setItem(STORAGE_KEYS.UNSAVED, '0');
    updateHeaderAndBadges();
    renderDbTab();
  }

  // =========================================================
  // Fuzzy / Smart Product Search
  // =========================================================
  function searchProducts(query, emptyLimit = 20) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) {
      return state.products.slice(0, emptyLimit);
    }

    const tokens = q.split(/\s+/).filter(Boolean);
    const scored = [];

    for (const p of state.products) {
      const nameL = p.name.toLowerCase();
      const catL = p.category.toLowerCase();
      let score = 0;

      if (nameL === q) score = 1000;
      else if (nameL.startsWith(q)) score = 800;
      else if (nameL.includes(' ' + q)) score = 700;
      else if (nameL.includes(q)) score = 600;
      else if (tokens.every(t => nameL.includes(t) || catL.includes(t))) {
        score = 500 + tokens.filter(t => nameL.includes(t)).length * 25;
      } else {
        // Lightweight subsequence fuzzy match
        let qi = 0;
        for (let i = 0; i < nameL.length && qi < q.length; i++) {
          if (nameL[i] === q[qi]) qi++;
        }
        if (qi === q.length) score = 200;
      }

      if (score > 0) {
        scored.push({ product: p, score });
      }
    }

    scored.sort((a, b) => b.score - a.score || a.product.name.localeCompare(b.product.name));
    // Return ALL matching products (no 8-item cutoff) so newly added items always appear
    return scored.map(s => s.product);
  }

  // =========================================================
  // Header & Navigation
  // =========================================================
  function switchTab(tabId) {
    state.activeTab = tabId;
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
    document.getElementById(`tab-${tabId}`).classList.add('active');

    document.querySelectorAll('.nav-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === tabId);
    });

    if (tabId === 'orders') renderOrdersTab();
    if (tabId === 'products') renderProductsTab();
    if (tabId === 'db') renderDbTab();

    updateHeaderAndBadges();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function updateHeaderAndBadges() {
    const titleEl = document.getElementById('header-title');
    const badgeEl = document.getElementById('header-badge');
    const nextId = getNextOrderNo();

    badgeEl.classList.remove('amber');

    if (state.activeTab === 'new') {
      titleEl.textContent = 'New Customer Order';
      badgeEl.textContent = nextId;
    } else if (state.activeTab === 'orders') {
      const dayOrders = getFilteredOrdersForDate(state.selectedDate);
      if (state.ordersMode === 'baker') {
        const totalQty = dayOrders.reduce((sum, o) => sum + (Number(o.totalQty) || 0), 0);
        titleEl.textContent = 'Bake Sheet Summary';
        badgeEl.textContent = `${totalQty} items`;
        badgeEl.classList.add('amber');
      } else {
        titleEl.textContent = 'Daily Orders';
        badgeEl.textContent = `${dayOrders.length} ${dayOrders.length === 1 ? 'order' : 'orders'}`;
      }
    } else if (state.activeTab === 'products') {
      titleEl.textContent = 'Manage Products';
      badgeEl.textContent = `${state.products.length} items`;
    } else if (state.activeTab === 'db') {
      titleEl.textContent = 'Excel Database';
      if (state.unsavedCount > 0) {
        badgeEl.textContent = `${state.unsavedCount} unsaved`;
        badgeEl.classList.add('amber');
      } else {
        badgeEl.textContent = 'Synced';
      }
    }

    // Update Save CTA button text
    const saveBtn = document.getElementById('btn-save-order');
    if (saveBtn) saveBtn.textContent = `Save Order (#${nextId})`;

    // Update unsaved dot on Bottom Nav Excel DB tab
    const dot = document.getElementById('nav-unsaved-dot');
    if (dot) dot.classList.toggle('hidden', state.unsavedCount === 0);
  }

  // =========================================================
  // TAB 1: NEW ORDER & STAFF PIN VERIFICATION
  // =========================================================
  const STAFF_PIN_MAP = {
    '2113': 'Aimi',
    '6918': 'Ainsley Mactier',
    '2804': 'Amy',
    '4862': 'Anastasia',
    '9668': 'Aroha',
    '5109': 'Elizabeth',
    '6102': 'Jack',
    '5200': 'Jane',
    '2848': 'Jude',
    '8367': 'Milana',
    '1711': 'Olivia',
    '7772': 'Robert',
    '6085': 'Shaelyn',
    '3523': 'Stella',
    '3595': 'Viet',
    '3266': 'Violet',
  };

  function resolveStaffByPin(rawPin) {
    const clean = String(rawPin || '').replace(/\D/g, '').trim();
    return STAFF_PIN_MAP[clean] || '';
  }

  function updateStaffPinBadge(inputEl, badgeEl) {
    if (!inputEl || !badgeEl) return '';
    const digits = inputEl.value.replace(/\D/g, '').slice(0, 4);
    if (inputEl.value !== digits) inputEl.value = digits;
    inputEl.classList.remove('invalid');

    if (!digits) {
      badgeEl.className = 'staff-pin-status hidden';
      badgeEl.textContent = '';
      return '';
    }
    const staffName = STAFF_PIN_MAP[digits] || '';
    if (staffName) {
      badgeEl.className = 'staff-pin-status valid';
      badgeEl.textContent = `✓ ${staffName}`;
      return staffName;
    }
    if (digits.length === 4) {
      badgeEl.className = 'staff-pin-status invalid';
      badgeEl.textContent = '✗ Invalid PIN';
    } else {
      badgeEl.className = 'staff-pin-status hidden';
      badgeEl.textContent = '';
    }
    return '';
  }

  function initStaffPinInput() {
    const pinInput = document.getElementById('staff-pin');
    const pinStatus = document.getElementById('staff-pin-status');
    if (!pinInput) return;
    pinInput.value = '';
    if (pinStatus) {
      pinStatus.className = 'staff-pin-status hidden';
      pinStatus.textContent = '';
    }
    pinInput.addEventListener('input', () => updateStaffPinBadge(pinInput, pinStatus));
  }

  function createOrderItemRow(qtyVal = '', prodVal = '', unitVal = 'Each', optionVal = '') {
    const wrap = document.createElement('div');
    wrap.className = 'item-row-wrap';

    const row = document.createElement('div');
    row.className = 'item-row';

    const qtyInput = document.createElement('input');
    qtyInput.type = 'number';
    qtyInput.inputMode = 'numeric';
    qtyInput.min = '1';
    qtyInput.placeholder = 'Qty';
    qtyInput.className = 'item-qty';
    qtyInput.value = qtyVal;

    const unitSelect = document.createElement('select');
    unitSelect.className = 'item-unit';
    unitSelect.setAttribute('aria-label', 'Unit');
    ITEM_UNITS.forEach(u => {
      const opt = document.createElement('option');
      opt.value = u;
      opt.textContent = u;
      unitSelect.appendChild(opt);
    });
    unitSelect.value = ITEM_UNITS.includes(unitVal) ? unitVal : 'Each';

    const prodInput = document.createElement('input');
    prodInput.type = 'text';
    prodInput.placeholder = 'Type bakery item...';
    prodInput.autocomplete = 'off';
    prodInput.className = 'item-prod-input';
    prodInput.value = prodVal;

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn-remove-row';
    delBtn.setAttribute('aria-label', 'Remove item row');
    delBtn.textContent = '×';

    // Roll / Loaf / Drink / Coffee Options Bar (Topping, Slice, or Size)
    const optionsBar = document.createElement('div');
    optionsBar.className = 'item-options-bar hidden';
    optionsBar.dataset.selectedTopping = '';
    optionsBar.dataset.selectedSlice = '';
    optionsBar.dataset.selectedSize = '';

    const toppingGroup = document.createElement('div');
    toppingGroup.className = 'hidden';
    toppingGroup.style.display = 'flex';
    toppingGroup.style.flexWrap = 'wrap';
    toppingGroup.style.alignItems = 'center';
    toppingGroup.style.gap = '6px';
    toppingGroup.style.width = '100%';

    const optLbl = document.createElement('span');
    optLbl.className = 'item-options-label';
    optLbl.textContent = 'Topping:';
    toppingGroup.appendChild(optLbl);

    SEED_TOPPINGS.forEach(topping => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'opt-chip';
      btn.textContent = topping;
      btn.addEventListener('click', () => {
        const already = optionsBar.dataset.selectedTopping === topping;
        optionsBar.dataset.selectedTopping = already ? '' : topping;
        toppingGroup.querySelectorAll('.opt-chip').forEach(c => {
          c.classList.toggle('active', c.textContent === optionsBar.dataset.selectedTopping);
        });
      });
      toppingGroup.appendChild(btn);
    });

    const sliceGroup = document.createElement('div');
    sliceGroup.className = 'hidden';
    sliceGroup.style.display = 'flex';
    sliceGroup.style.flexWrap = 'wrap';
    sliceGroup.style.alignItems = 'center';
    sliceGroup.style.gap = '6px';
    sliceGroup.style.width = '100%';

    const sliceLbl = document.createElement('span');
    sliceLbl.className = 'item-options-label';
    sliceLbl.textContent = 'Slice:';
    sliceGroup.appendChild(sliceLbl);

    LOAF_SLICES.forEach(slice => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'opt-chip';
      btn.textContent = slice;
      btn.addEventListener('click', () => {
        const already = optionsBar.dataset.selectedSlice === slice;
        optionsBar.dataset.selectedSlice = already ? '' : slice;
        sliceGroup.querySelectorAll('.opt-chip').forEach(c => {
          c.classList.toggle('active', c.textContent === optionsBar.dataset.selectedSlice);
        });
      });
      sliceGroup.appendChild(btn);
    });

    const sizeGroup = document.createElement('div');
    sizeGroup.className = 'hidden';
    sizeGroup.style.display = 'flex';
    sizeGroup.style.flexWrap = 'wrap';
    sizeGroup.style.alignItems = 'center';
    sizeGroup.style.gap = '6px';
    sizeGroup.style.width = '100%';

    optionsBar.appendChild(toppingGroup);
    optionsBar.appendChild(sliceGroup);
    optionsBar.appendChild(sizeGroup);

    let lastSizeKey = '';
    function renderSizeChips(sizeList) {
      const key = sizeList.join('|');
      if (key === lastSizeKey) return;
      lastSizeKey = key;
      sizeGroup.innerHTML = '';
      if (!sizeList.length) {
        optionsBar.dataset.selectedSize = '';
        return;
      }
      if (!sizeList.includes(optionsBar.dataset.selectedSize)) {
        optionsBar.dataset.selectedSize = '';
      }
      const sLbl = document.createElement('span');
      sLbl.className = 'item-options-label';
      sLbl.textContent = 'Size:';
      sizeGroup.appendChild(sLbl);

      sizeList.forEach(sz => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'opt-chip' + (optionsBar.dataset.selectedSize === sz ? ' active' : '');
        btn.textContent = sz;
        btn.addEventListener('click', () => {
          const already = optionsBar.dataset.selectedSize === sz;
          optionsBar.dataset.selectedSize = already ? '' : sz;
          sizeGroup.querySelectorAll('.opt-chip').forEach(c => {
            c.classList.toggle('active', c.textContent === optionsBar.dataset.selectedSize);
          });
        });
        sizeGroup.appendChild(btn);
      });
    }

    function syncRollOptionsVisibility() {
      const isRoll = isBreadRoll(prodInput.value);
      const isLoaf = isBreadLoaf(prodInput.value);
      const sizeList = getSizeOptionsForProduct(prodInput.value);
      const hasSizes = sizeList.length > 0;
      const showAny = isRoll || isLoaf || hasSizes;

      optionsBar.classList.toggle('hidden', !showAny);
      toppingGroup.classList.toggle('hidden', !(isRoll || isLoaf));
      sliceGroup.classList.toggle('hidden', !isLoaf);
      sizeGroup.classList.toggle('hidden', !hasSizes);
      renderSizeChips(sizeList);

      // Update unit choices: Rolls only allow Each and 6-Pack
      const allowedUnits = isRoll ? ROLL_UNITS : ITEM_UNITS;
      const prevUnit = unitSelect.value;
      unitSelect.innerHTML = '';
      allowedUnits.forEach(u => {
        const opt = document.createElement('option');
        opt.value = u;
        opt.textContent = u;
        unitSelect.appendChild(opt);
      });
      unitSelect.value = allowedUnits.includes(prevUnit) ? prevUnit : 'Each';

      if (!(isRoll || isLoaf)) {
        optionsBar.dataset.selectedTopping = '';
        toppingGroup.querySelectorAll('.opt-chip').forEach(c => c.classList.remove('active'));
      }
      if (!isLoaf) {
        optionsBar.dataset.selectedSlice = '';
        sliceGroup.querySelectorAll('.opt-chip').forEach(c => c.classList.remove('active'));
      }
      if (!hasSizes) {
        optionsBar.dataset.selectedSize = '';
      }
    }

    const menu = document.createElement('div');
    menu.className = 'autocomplete-menu hidden';

    let highlightedIdx = -1;

    function closeMenu() {
      menu.classList.add('hidden');
      highlightedIdx = -1;
    }

    function selectProduct(prod) {
      prodInput.value = prod.name;
      prodInput.classList.remove('invalid');
      if (!qtyInput.value || parseInt(qtyInput.value, 10) < 1) {
        qtyInput.value = '1';
      }
      syncRollOptionsVisibility();
      closeMenu();
      updateOrderTotalPill();
    }

    function openSuggestions() {
      // Close any other open menus
      document.querySelectorAll('.autocomplete-menu').forEach(m => {
        if (m !== menu) m.classList.add('hidden');
      });

      const matches = searchProducts(prodInput.value);
      menu.innerHTML = '';
      highlightedIdx = -1;

      if (matches.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'ac-empty';
        empty.textContent = `No catalog match — will use "${prodInput.value.trim()}" as custom item`;
        menu.appendChild(empty);
      } else {
        matches.forEach((p, idx) => {
          const opt = document.createElement('button');
          opt.type = 'button';
          opt.className = 'ac-option' + (idx === 0 ? ' highlighted' : '');
          opt.innerHTML = `<span class="ac-name">${escapeHtml(p.name)}</span><span class="ac-cat">${escapeHtml(p.category)}</span>`;
          opt.addEventListener('mousedown', (e) => {
            e.preventDefault();
            selectProduct(p);
          });
          opt.addEventListener('click', () => selectProduct(p));
          menu.appendChild(opt);
        });
        highlightedIdx = 0;
      }

      menu.classList.remove('hidden');
    }

    prodInput.addEventListener('focus', openSuggestions);
    prodInput.addEventListener('input', () => {
      prodInput.classList.remove('invalid');
      syncRollOptionsVisibility();
      openSuggestions();
      updateOrderTotalPill();
    });

    prodInput.addEventListener('keydown', (e) => {
      if (menu.classList.contains('hidden')) return;
      const options = menu.querySelectorAll('.ac-option');
      if (!options.length) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        highlightedIdx = (highlightedIdx + 1) % options.length;
        options.forEach((o, i) => o.classList.toggle('highlighted', i === highlightedIdx));
        options[highlightedIdx].scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        highlightedIdx = (highlightedIdx - 1 + options.length) % options.length;
        options.forEach((o, i) => o.classList.toggle('highlighted', i === highlightedIdx));
        options[highlightedIdx].scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter' && highlightedIdx >= 0) {
        e.preventDefault();
        options[highlightedIdx].click();
      } else if (e.key === 'Escape') {
        closeMenu();
      }
    });

    prodInput.addEventListener('blur', () => {
      setTimeout(closeMenu, 180);
    });

    qtyInput.addEventListener('input', () => {
      qtyInput.classList.remove('invalid');
      updateOrderTotalPill();
    });

    delBtn.addEventListener('click', () => {
      const list = document.getElementById('order-items-list');
      if (list.children.length > 1) {
        wrap.remove();
      } else {
        qtyInput.value = '';
        prodInput.value = '';
        unitSelect.value = 'Each';
        syncRollOptionsVisibility();
      }
      updateOrderTotalPill();
    });

    row.appendChild(qtyInput);
    row.appendChild(unitSelect);
    row.appendChild(prodInput);
    row.appendChild(delBtn);
    wrap.appendChild(row);
    wrap.appendChild(optionsBar);
    wrap.appendChild(menu);

    syncRollOptionsVisibility();
    return wrap;
  }

  function resetOrderRows() {
    const list = document.getElementById('order-items-list');
    list.innerHTML = '';
    for (let i = 0; i < DEFAULT_ROWS; i++) {
      list.appendChild(createOrderItemRow());
    }
    updateOrderTotalPill();
  }

  function updateOrderTotalPill() {
    const rows = document.querySelectorAll('#order-items-list .item-row');
    let total = 0;
    rows.forEach(r => {
      const q = parseInt(r.querySelector('.item-qty').value, 10);
      const p = r.querySelector('.item-prod-input').value.trim();
      if (p && q > 0) total += q;
    });
    document.getElementById('order-total-pill').textContent = `${total} ${total === 1 ? 'item' : 'items'}`;
  }

  function handleSaveOrder(e) {
    e.preventDefault();
    const errBox = document.getElementById('form-error');
    errBox.classList.add('hidden');

    const custNameEl = document.getElementById('cust-name');
    const phoneEl = document.getElementById('cust-phone');
    const dateEl = document.getElementById('delivery-date');
    const timeEl = document.getElementById('delivery-time');
    const staffPinEl = document.getElementById('staff-pin');
    const staffPinStatusEl = document.getElementById('staff-pin-status');
    const discountEl = document.getElementById('order-discount');
    const payCycleEl = document.getElementById('btn-pay-status');
    const notesEl = document.getElementById('order-notes');

    [custNameEl, phoneEl, dateEl, timeEl, staffPinEl, payCycleEl].forEach(el => {
      if (el) el.classList.remove('invalid');
    });

    const rawPin = staffPinEl ? staffPinEl.value.replace(/\D/g, '').trim() : '';
    const resolvedStaff = resolveStaffByPin(rawPin);
    const invalidPinEntered = rawPin.length > 0 && !resolvedStaff;
    const orderTotal = 0;
    const rawDisc = discountEl ? parseFloat(discountEl.value) : NaN;
    const discount = Number.isFinite(rawDisc) && rawDisc > 0 ? `${Math.min(100, Math.round(rawDisc))}%` : '';

    const missing = [];
    if (!custNameEl.value.trim()) { custNameEl.classList.add('invalid'); missing.push('Customer Name'); }
    if (!phoneEl.value.trim()) { phoneEl.classList.add('invalid'); missing.push('Phone'); }
    if (!dateEl.value) { dateEl.classList.add('invalid'); missing.push('Delivery Date'); }
    if (!timeEl.value) { timeEl.classList.add('invalid'); missing.push('Delivery Time'); }
    if (!rawPin) {
      if (staffPinEl) staffPinEl.classList.add('invalid');
      missing.push('Staff PIN');
    } else if (invalidPinEntered) {
      if (staffPinEl) staffPinEl.classList.add('invalid');
      if (staffPinStatusEl) {
        staffPinStatusEl.className = 'staff-pin-status invalid';
        staffPinStatusEl.textContent = '✗ Invalid PIN';
      }
    }
    if (state.newOrderPaid === null) {
      if (payCycleEl) payCycleEl.classList.add('invalid');
      missing.push('Payment Status');
    }

    const items = [];
    let itemError = false;
    const wraps = document.querySelectorAll('#order-items-list .item-row-wrap');
    wraps.forEach(w => {
      const qEl = w.querySelector('.item-qty');
      const uEl = w.querySelector('.item-unit');
      const pEl = w.querySelector('.item-prod-input');
      const optBar = w.querySelector('.item-options-bar');
      qEl.classList.remove('invalid');
      pEl.classList.remove('invalid');

      const q = parseInt(qEl.value, 10);
      const u = uEl ? uEl.value : 'Each';
      const p = pEl.value.trim();
      const optParts = [];
      if (optBar && !optBar.classList.contains('hidden')) {
        if (optBar.dataset.selectedSize) optParts.push(optBar.dataset.selectedSize);
        if (optBar.dataset.selectedTopping) optParts.push(optBar.dataset.selectedTopping);
        if (optBar.dataset.selectedSlice) optParts.push(optBar.dataset.selectedSlice);
      }
      const opt = optParts.join(', ');

      if (p && (!q || q < 1)) {
        qEl.classList.add('invalid');
        itemError = true;
      } else if (!p && q > 0) {
        pEl.classList.add('invalid');
        itemError = true;
      } else if (p && q > 0) {
        items.push({
          lineNo: items.length + 1,
          quantity: q,
          unit: u,
          productName: p,
          option: opt,
          category: findProductCategory(p),
          picked: false,
        });
      }
    });

    if (missing.length > 0) {
      errBox.textContent = `Please fill in required fields: ${missing.join(', ')}.`;
      errBox.classList.remove('hidden');
      return;
    }
    if (invalidPinEntered) {
      errBox.textContent = 'Invalid Staff PIN. Please enter your 4-digit staff PIN to save this order.';
      errBox.classList.remove('hidden');
      if (staffPinEl) staffPinEl.focus();
      return;
    }
    if (itemError) {
      errBox.textContent = 'Please check item rows — each item needs both a quantity (≥ 1) and a product name.';
      errBox.classList.remove('hidden');
      return;
    }
    if (items.length === 0) {
      errBox.textContent = 'Please add at least 1 bakery item to the order.';
      errBox.classList.remove('hidden');
      return;
    }

    const draft = {
      deliveryDate: dateEl.value,
      deliveryTime: timeEl.value,
      customerName: custNameEl.value.trim(),
      phone: phoneEl.value.trim(),
      takenBy: resolvedStaff,
      orderTotal,
      discount,
      paid: state.newOrderPaid,
      earlyApproved: false,
      notes: notesEl.value.trim(),
      items,
    };

    checkDraftWarningsAndProceed(draft, (checkedDraft) => {
      enforceOrderRulesAndProceed(checkedDraft, (approvedDraft) => {
        const orderNo = getNextOrderNo();
        const totalQty = approvedDraft.items.reduce((sum, it) => sum + it.quantity, 0);
        const nowIso = nowTimestamp();

        const newOrder = {
          orderNo,
          deliveryDate: approvedDraft.deliveryDate,
          deliveryTime: approvedDraft.deliveryTime,
          customerName: approvedDraft.customerName,
          phone: approvedDraft.phone,
          takenBy: approvedDraft.takenBy,
          orderTotal: approvedDraft.orderTotal,
          discount: approvedDraft.discount || '',
          paid: approvedDraft.paid,
          earlyApproved: approvedDraft.earlyApproved,
          inPicking: false,
          delivered: false,
          notes: approvedDraft.notes,
          totalQty,
          createdAt: nowIso,
          updatedAt: nowIso,
          items: approvedDraft.items,
        };

        state.orders.push(newOrder);
        const numMatch = /^ORD-(\d+)$/i.exec(orderNo);
        if (numMatch) {
          state.nextOrderSeq = Math.max(state.nextOrderSeq || 1, parseInt(numMatch[1], 10) + 1);
          localStorage.setItem(STORAGE_KEYS.NEXT_SEQ, String(state.nextOrderSeq));
        }
        persistOrders(true);
        if (window.DriveSync) window.DriveSync.queueUpsert(newOrder);

        // Reset customer fields, Staff PIN & 4 rows
        custNameEl.value = '';
        phoneEl.value = '';
        if (staffPinEl) staffPinEl.value = '';
        if (staffPinStatusEl) {
          staffPinStatusEl.className = 'staff-pin-status hidden';
          staffPinStatusEl.textContent = '';
        }
        if (discountEl) discountEl.value = '';
        notesEl.value = '';
        setNewOrderPaidUI(null);
        resetOrderRows();
        updateClosedDateInlineWarn();
        updateHeaderAndBadges();

        showToast(`Saved ${orderNo} (${totalQty} items)`);
        openOrderSavedPrompt(orderNo);
      });
    });
  }

  function openOrderSavedPrompt(orderNo) {
    const order = state.orders.find(o => o.orderNo === orderNo);
    if (!order) return;
    const sheet = openModal(`
      <div class="modal-header">
        <h2 class="modal-title">Order ${escapeHtml(orderNo)} Saved!</h2>
        <button type="button" class="modal-close" data-close-modal>×</button>
      </div>
      <div style="font-size:13px;color:var(--text-muted);line-height:1.45;">
        <strong>${escapeHtml(order.customerName)}</strong> · ${escapeHtml(formatTime12h(order.deliveryTime))} (${escapeHtml(formatShortDate(order.deliveryDate))}) · ${order.totalQty} items · <strong>${order.paid ? 'PAID' : 'NOT PAID'}</strong>
      </div>
      <div class="modal-btn-stack">
        <button type="button" class="btn-primary" id="saved-print-label">Print Niimbot Label (50×30 mm)</button>
        <button type="button" class="btn-outline" data-close-modal>Skip — Take Next Order</button>
      </div>
    `);
    sheet.querySelectorAll('[data-close-modal]').forEach(b => b.addEventListener('click', closeModal));
    sheet.querySelector('#saved-print-label').addEventListener('click', () => {
      openLabelPrintModal(orderNo);
    });
  }

  function setNewOrderPaidUI(isPaid) {
    state.newOrderPaid = isPaid === null || isPaid === undefined ? null : !!isPaid;
    const btn = document.getElementById('btn-pay-status');
    if (!btn) return;
    btn.classList.remove('unset', 'paid', 'unpaid', 'invalid');
    if (state.newOrderPaid === null) {
      btn.classList.add('unset');
      btn.textContent = 'Tap: Paid / Not Paid';
    } else if (state.newOrderPaid) {
      btn.classList.add('paid');
      btn.textContent = '✓ Paid';
    } else {
      btn.classList.add('unpaid');
      btn.textContent = 'Not Paid';
    }
  }

  // Unified Pre-Save Quality & Safety Warnings (Req #3, #4, #5, #6, #8)
  // Never hard-blocks: staff can always merge duplicates, go back, or confirm & save anyway.
  function checkDraftWarningsAndProceed(draft, onProceed) {
    const warnings = [];
    const dupGroups = findDuplicateLineGroups(draft.items);
    if (dupGroups.length > 0) {
      const dupText = dupGroups
        .map(g => `${g.length}× "${formatItemDisplay(g[0])}" (${g.map(x => x.quantity).join(' + ')} = ${g.reduce((s, x) => s + x.quantity, 0)})`)
        .join('; ');
      warnings.push({
        type: 'danger',
        title: 'Duplicate Item Lines Detected',
        detail: `${dupText}. You can merge them into one line automatically or keep them separate.`,
      });
    }

    const closedInfo = getClosedDateInfo(draft.deliveryDate);
    if (closedInfo) {
      warnings.push({
        type: 'danger',
        title: `Store Closed on ${formatDisplayDate(closedInfo.date)}`,
        detail: `${closedInfo.label || 'Store Closed'}. Please double-check the pickup date with the customer before saving.`,
      });
    }

    if (!isValidAuPhone(draft.phone)) {
      warnings.push({
        type: 'warn',
        title: 'Phone Number Looks Incomplete',
        detail: `"${draft.phone}" does not match a 9–10 digit Australian number starting with 0 or +61.`,
      });
    }

    const noteKw = findNotesOptionKeywords(draft.notes);
    if (noteKw.length > 0) {
      warnings.push({
        type: 'warn',
        title: 'Options Written in Notes',
        detail: `Notes contains "${noteKw.join(', ')}". Please select Topping/Slice option buttons on each item row (and split rows by topping) so Baker Mode counts accurately.`,
      });
    }

    const offCatalog = Array.from(
      new Set((draft.items || []).filter(it => !isProductInCatalog(it.productName)).map(it => it.productName))
    );
    if (offCatalog.length > 0) {
      warnings.push({
        type: 'warn',
        title: 'Product Not in Catalog',
        detail: `Not found in Products list: ${offCatalog.join(', ')}.`,
      });
    }

    if (warnings.length === 0) {
      onProceed(draft);
      return;
    }

    const warningsHtml = warnings.map(w => `
      <div class="rule-alert-box ${w.type}" style="margin-bottom:8px;">
        <strong>${escapeHtml(w.title)}:</strong> ${escapeHtml(w.detail)}
      </div>
    `).join('');

    const mergeBtnHtml = dupGroups.length > 0
      ? `<button type="button" class="btn-primary" id="warn-merge-save">Merge Duplicate Items &amp; Continue</button>`
      : '';

    const sheet = openModal(`
      <div class="modal-header">
        <h2 class="modal-title">Please Check Before Saving (${warnings.length})</h2>
        <button type="button" class="modal-close" data-close-modal>×</button>
      </div>
      ${warningsHtml}
      <div class="modal-btn-stack">
        ${mergeBtnHtml}
        <button type="button" class="${dupGroups.length > 0 ? 'btn-amber' : 'btn-primary'}" id="warn-confirm-save">${dupGroups.length > 0 ? 'Keep Separate &amp; Save Anyway' : 'Confirm &amp; Save Anyway'}</button>
        <button type="button" class="btn-outline" data-close-modal>Go Back &amp; Edit</button>
      </div>
    `);

    sheet.querySelectorAll('[data-close-modal]').forEach(b => b.addEventListener('click', closeModal));
    const mergeBtn = sheet.querySelector('#warn-merge-save');
    if (mergeBtn) {
      mergeBtn.addEventListener('click', () => {
        draft.items = mergeDuplicateItems(draft.items);
        closeModal();
        onProceed(draft);
      });
    }
    sheet.querySelector('#warn-confirm-save').addEventListener('click', () => {
      closeModal();
      onProceed(draft);
    });
  }

  // Enforces Store Rules:
  // 1. Order > $30 MUST be Paid before saving
  // 2. Order before 08:30 AM requires Supervisor/Team Leader Yes/No responsibility confirmation
  function enforceOrderRulesAndProceed(draft, onApproved) {
    // Rule 1: High value > $30 must be paid
    if (draft.orderTotal > 30 && !draft.paid) {
      const sheet = openModal(`
        <div class="modal-header">
          <h2 class="modal-title">Pre-Payment Required (&gt; $30)</h2>
          <button type="button" class="modal-close" data-close-modal>×</button>
        </div>
        <div class="rule-alert-box danger">
          <strong>Order Total is $${draft.orderTotal.toFixed(2)} (over $30.00).</strong><br/>
          Orders over <strong>$30</strong> must be <strong>PAID</strong> before they can be recorded. Please collect payment from the customer and mark this order as Paid first.
        </div>
        <div class="modal-btn-stack">
          <button type="button" class="btn-primary" id="rule-mark-paid">Customer Paid — Mark as PAID &amp; Continue</button>
          <button type="button" class="btn-outline" data-close-modal>Go Back (Do Not Save)</button>
        </div>
      `);
      sheet.querySelectorAll('[data-close-modal]').forEach(b => b.addEventListener('click', closeModal));
      sheet.querySelector('#rule-mark-paid').addEventListener('click', () => {
        draft.paid = true;
        setNewOrderPaidUI(true);
        closeModal();
        enforceOrderRulesAndProceed(draft, onApproved);
      });
      return;
    }

    // Rule 2: Early order before 08:30 AM requires Supervisor / Team Leader approval & responsibility
    if ((draft.deliveryTime || '23:59') < '08:30' && !draft.earlyApproved) {
      const sheet = openModal(`
        <div class="modal-header">
          <h2 class="modal-title">Early Order Approval (Before 8:30 AM)</h2>
          <button type="button" class="modal-close" data-close-modal>×</button>
        </div>
        <div class="rule-alert-box warn">
          <strong>Pickup/Delivery Time: ${escapeHtml(formatTime12h(draft.deliveryTime))}</strong><br/>
          Orders before <strong>8:30 AM</strong> require approval from a <strong>Supervisor or Team Leader</strong>.<br/><br/>
          Have you confirmed this order with your Supervisor / Team Leader, and do you <strong>take full responsibility</strong> for this order?
        </div>
        <div class="modal-btn-row">
          <button type="button" class="btn-outline" id="rule-early-no">No — Cancel</button>
          <button type="button" class="btn-amber" id="rule-early-yes">Yes — I Confirm</button>
        </div>
      `);
      sheet.querySelectorAll('[data-close-modal], #rule-early-no').forEach(b =>
        b.addEventListener('click', () => {
          closeModal();
          showToast('Order not saved — Supervisor approval required.');
        })
      );
      sheet.querySelector('#rule-early-yes').addEventListener('click', () => {
        draft.earlyApproved = true;
        closeModal();
        onApproved(draft);
      });
      return;
    }

    onApproved(draft);
  }

  // =========================================================
  // TAB 2: VIEW ORDERS (STAFF MODE & BAKER MODE)
  // =========================================================
  function getFilteredOrdersForDate(dateISO, searchQuery = '') {
    const q = String(searchQuery || '').trim().toLowerCase();
    return state.orders
      .filter(o => o.deliveryDate === dateISO)
      .filter(o => {
        if (!q) return true;
        return (
          String(o.orderNo).toLowerCase().includes(q) ||
          String(o.customerName).toLowerCase().includes(q) ||
          String(o.phone).toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (a.deliveryTime || '99:99').localeCompare(b.deliveryTime || '99:99') || a.orderNo.localeCompare(b.orderNo));
  }

  function renderOrdersTab() {
    const picker = document.getElementById('orders-date-picker');
    picker.value = state.selectedDate;

    const today = getTodayISO(0);
    const tomorrow = getTodayISO(1);
    document.getElementById('btn-date-today').classList.toggle('active', state.selectedDate === today);
    document.getElementById('btn-date-tomorrow').classList.toggle('active', state.selectedDate === tomorrow);

    document.getElementById('mode-btn-staff').classList.toggle('active', state.ordersMode === 'staff');
    document.getElementById('mode-btn-baker').classList.toggle('active', state.ordersMode === 'baker');

    const staffView = document.getElementById('staff-mode-view');
    const bakerView = document.getElementById('baker-mode-view');
    const subtabsEl = document.getElementById('staff-subtabs');

    const dayOrders = getFilteredOrdersForDate(state.selectedDate, state.ordersSearch);
    const allForDate = getFilteredOrdersForDate(state.selectedDate);

    // Update inline 1-tap Batch Print Labels button in Tab Orders
    const inlineBatchBtn = document.getElementById('btn-orders-batch-labels');
    const inlineBatchTxt = document.getElementById('btn-orders-batch-text');
    if (inlineBatchBtn && inlineBatchTxt) {
      inlineBatchBtn.disabled = allForDate.length === 0;
      inlineBatchTxt.textContent = `Print All Labels (${allForDate.length}) — 50×30`;
    }

    if (state.ordersMode === 'staff') {
      staffView.classList.remove('hidden');
      subtabsEl.classList.remove('hidden');
      bakerView.classList.add('hidden');
      renderStaffMode(dayOrders);
    } else {
      staffView.classList.add('hidden');
      subtabsEl.classList.add('hidden');
      bakerView.classList.remove('hidden');
      renderBakerMode(dayOrders);
    }

    updateHeaderAndBadges();
  }

  function markOrderDelivered(orderNo, delivered = true) {
    const order = state.orders.find(o => o.orderNo === orderNo);
    if (!order) return;
    order.delivered = !!delivered;
    order.deliveredAt = delivered ? nowTimestamp() : '';
    order.updatedAt = nowTimestamp();
    if (delivered) order.inPicking = false;
    persistOrders(true);
    if (window.DriveSync) window.DriveSync.queueUpsert(order);
    state.staffSubTab = delivered ? 'done' : 'ready';
    renderOrdersTab();
    showToast(delivered ? `${orderNo} delivered — moved to Done!` : `${orderNo} moved back to Ready`);
  }

  function renderStaffMode(allDayOrders) {
    const container = document.getElementById('staff-mode-view');

    const pickingOrders = allDayOrders.filter(isOrderInPicking);
    const readyOrders = allDayOrders.filter(isOrderReady);
    const doneOrders = allDayOrders.filter(isOrderDone);
    const unpaidDayOrders = allDayOrders.filter(o => !o.paid);

    // Update Overview + Unpaid Counter + 3-step workflow counts & active state
    document.getElementById('count-subtab-all').textContent = String(allDayOrders.length);
    document.getElementById('count-subtab-picking').textContent = String(pickingOrders.length);
    document.getElementById('count-subtab-ready').textContent = String(readyOrders.length);
    const doneCountEl = document.getElementById('count-subtab-done');
    if (doneCountEl) doneCountEl.textContent = String(doneOrders.length);

    const unpaidBtn = document.getElementById('btn-filter-unpaid');
    const unpaidCountEl = document.getElementById('count-unpaid-day');
    if (unpaidCountEl) unpaidCountEl.textContent = String(unpaidDayOrders.length);
    if (unpaidBtn) {
      unpaidBtn.classList.toggle('has-unpaid', unpaidDayOrders.length > 0);
      unpaidBtn.classList.toggle('active', !!state.unpaidOnly);
      unpaidBtn.setAttribute('aria-pressed', state.unpaidOnly ? 'true' : 'false');
    }

    document.querySelectorAll('#staff-subtabs [data-subtab]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.subtab === state.staffSubTab);
    });

    let orders = allDayOrders;
    if (state.staffSubTab === 'picking') orders = pickingOrders;
    else if (state.staffSubTab === 'ready') orders = readyOrders;
    else if (state.staffSubTab === 'done') orders = doneOrders;

    if (state.unpaidOnly) {
      orders = orders.filter(o => !o.paid);
    }

    if (orders.length === 0) {
      if (state.unpaidOnly) {
        container.innerHTML = `<div class="empty-state">All orders in this view for <strong>${escapeHtml(formatDisplayDate(state.selectedDate))}</strong> are <strong>Paid</strong>!</div>`;
        return;
      }
      const emptyMsgs = {
        all: `No orders found for <strong>${escapeHtml(formatDisplayDate(state.selectedDate))}</strong>.`,
        picking: `No orders currently in <strong>1. Picking</strong>. Tap any orange order in <strong>All Orders</strong> to start picking.`,
        ready: `No orders waiting in <strong>2. Ready</strong>. Check off all items in <strong>Picking</strong> to move an order here.`,
        done: `No delivered orders yet in <strong>3. Done</strong>. Tap <strong>✓ Deliver</strong> on any Ready order once the customer picks it up.`,
      };
      container.innerHTML = `<div class="empty-state">${emptyMsgs[state.staffSubTab] || emptyMsgs.all}</div>`;
      return;
    }

    // Group orders by hour bucket
    const groups = new Map();
    for (const o of orders) {
      const key = (o.deliveryTime || '99:99').slice(0, 2);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(o);
    }

    let html = '';
    for (const [, list] of groups.entries()) {
      const hourLabel = getHourBucketLabel(list[0].deliveryTime);
      html += `<div class="hour-group">`;
      html += `<div class="hour-header"><span>${escapeHtml(hourLabel)}</span><span>${list.length} ${list.length === 1 ? 'order' : 'orders'}</span></div>`;

      for (const o of list) {
        const done = isOrderDone(o);
        const ready = isOrderReady(o);
        const counts = getPickedCounts(o);
        const statusClass = done ? 'status-done' : (ready ? 'status-green' : 'status-orange');
        const pillClass = done ? 'done' : (ready ? 'green' : 'orange');
        const readinessLabel = done
          ? '✓ Done'
          : (ready ? '✓ Ready' : (counts.picked > 0 ? `${counts.picked}/${counts.total} Picked` : 'Not Picked'));
        const payClass = o.paid ? 'paid' : 'unpaid';
        const payLabel = o.paid ? 'Paid' : 'Not Paid';
        const discStr = o.discount ? ` · Disc: ${o.discount}` : '';
        const cleanTel = String(o.phone || '').replace(/[^+\d]/g, '');

        let itemsSection = '';
        if (state.staffSubTab === 'picking') {
          // Concise view: show ONLY remaining unpicked items on the card!
          const remaining = (o.items || [])
            .map((it, idx) => ({ it, idx }))
            .filter(x => !x.it.picked);

          itemsSection = `<div style="display:flex;flex-direction:column;gap:6px;padding-top:4px;">` +
            remaining.map(({ it, idx }) => `
              <div class="picking-check-item" data-quick-pick="${escapeHtml(o.orderNo)}" data-item-idx="${idx}">
                <span class="pick-checkbox"></span>
                <span><strong>${it.quantity}×</strong> ${escapeHtml(formatItemDisplay(it))}</span>
              </div>
            `).join('') + `</div>`;
        } else {
          const itemsHtml = (o.items || [])
            .map(it => {
              const mark = (it.picked || done) ? '✓ ' : '';
              return `<li style="${(it.picked || done) ? 'color:var(--brand-green);' : ''}"><span class="order-item-qty">${mark}${it.quantity}×</span><span>${escapeHtml(formatItemDisplay(it))}</span></li>`;
            })
            .join('');
          itemsSection = `<ul class="order-items-ul">${itemsHtml}</ul>`;
        }

        const deliverBtnHtml = ready
          ? `<button type="button" class="btn-card-deliver" data-deliver-order="${escapeHtml(o.orderNo)}">✓ Deliver</button>`
          : '';

        html += `
          <article class="order-card clickable ${statusClass}" data-open-order="${escapeHtml(o.orderNo)}">
            <div class="order-card-top">
              <div class="order-id-time">
                <span class="order-id-badge">${escapeHtml(o.orderNo)}</span>
                <span class="order-time-txt">${escapeHtml(formatTime12h(o.deliveryTime))}</span>
                <span class="readiness-pill ${pillClass}">${escapeHtml(readinessLabel)}</span>
              </div>
              <span class="pay-badge ${payClass}">${payLabel}${escapeHtml(discStr)}</span>
            </div>
            <div class="order-meta-row">
              <span class="order-cust-name">${escapeHtml(o.customerName)}</span>
              <a class="phone-pill" href="tel:${escapeHtml(cleanTel)}" data-stop-card>${escapeHtml(o.phone)}</a>
            </div>
            ${itemsSection}
            ${o.notes ? `<div class="order-note-box">Note: ${escapeHtml(o.notes)}</div>` : ''}
            <div class="order-card-actions">
              <span class="order-staff-name">By ${escapeHtml(o.takenBy)}${o.earlyApproved ? ' · Sup. OK' : ''}${done && o.deliveredAt ? ' · Delivered' : ''}</span>
              <div class="card-btn-group">
                ${deliverBtnHtml}
                <button type="button" class="btn-card-label" data-label-order="${escapeHtml(o.orderNo)}">Label</button>
                <button type="button" class="btn-card-edit" data-edit-order="${escapeHtml(o.orderNo)}">Edit</button>
                <button type="button" class="btn-card-trash" data-delete-card-order="${escapeHtml(o.orderNo)}" aria-label="Delete ${escapeHtml(o.orderNo)}">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg>
                </button>
              </div>
            </div>
          </article>
        `;
      }
      html += `</div>`;
    }

    container.innerHTML = html;

    // Prevent phone links from opening card popup
    container.querySelectorAll('[data-stop-card]').forEach(el => {
      el.addEventListener('click', e => e.stopPropagation());
    });

    // Quick-pick single remaining item right from Picking list
    container.querySelectorAll('[data-quick-pick]').forEach(el => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        const orderNo = el.dataset.quickPick;
        const idx = parseInt(el.dataset.itemIdx, 10);
        toggleOrderItemPicked(orderNo, idx, false);
      });
    });

    // 1-tap Deliver button on Ready orders -> moves to Done
    container.querySelectorAll('[data-deliver-order]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        markOrderDelivered(btn.dataset.deliverOrder, true);
      });
    });

    // Edit & Label buttons on every order card
    container.querySelectorAll('[data-label-order]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openLabelPrintModal(btn.dataset.labelOrder);
      });
    });

    container.querySelectorAll('[data-edit-order]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openEditOrderModal(btn.dataset.editOrder);
      });
    });

    container.querySelectorAll('[data-delete-card-order]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openConfirmDeleteOrderModal(btn.dataset.deleteCardOrder);
      });
    });

    // Clicking an Order Card
    container.querySelectorAll('[data-open-order]').forEach(card => {
      card.addEventListener('click', () => {
        const orderNo = card.dataset.openOrder;
        const order = state.orders.find(o => o.orderNo === orderNo);
        if (!order) return;

        // If clicking an Orange (unpicked) order in All Orders -> move to Picking tab & open Picking popup!
        if (state.staffSubTab === 'all' && !isOrderReady(order) && !isOrderDone(order)) {
          if (!order.inPicking) {
            order.inPicking = true;
            order.updatedAt = nowTimestamp();
            persistOrders(true);
            if (window.DriveSync) window.DriveSync.queueUpsert(order);
          }
          state.staffSubTab = 'picking';
          renderOrdersTab();
        }
        openOrderPopup(orderNo);
      });
    });
  }

  function toggleOrderItemPicked(orderNo, itemIdx, refreshPopup = true) {
    const order = state.orders.find(o => o.orderNo === orderNo);
    if (!order || !order.items || !order.items[itemIdx]) return;

    const wasReady = isOrderReady(order);
    order.items[itemIdx].picked = !order.items[itemIdx].picked;

    const nowReady = isOrderReady(order);
    order.updatedAt = nowTimestamp();
    if (nowReady) {
      order.inPicking = false;
      persistOrders(true);
      if (window.DriveSync) window.DriveSync.queueUpsert(order);
      if (!wasReady) {
        state.staffSubTab = 'ready';
        showToast(`${orderNo} is 100% picked & Ready!`);
      }
    } else {
      order.inPicking = true;
      persistOrders(true);
      if (window.DriveSync) window.DriveSync.queueUpsert(order);
      if (wasReady) {
        state.staffSubTab = 'picking';
        showToast(`${orderNo} moved back to Picking`);
      }
    }

    renderOrdersTab();
    if (refreshPopup) openOrderPopup(orderNo);
  }

  function openOrderPopup(orderNo) {
    const order = state.orders.find(o => o.orderNo === orderNo);
    if (!order) return;

    const done = isOrderDone(order);
    const ready = isOrderReady(order);
    const counts = getPickedCounts(order);
    const cleanTel = String(order.phone || '').replace(/[^+\d]/g, '');

    const checklistHtml = (order.items || []).map((it, idx) => `
      <div class="picking-check-item ${it.picked ? 'is-picked' : ''}" data-popup-pick="${idx}">
        <span class="pick-checkbox">${it.picked ? '✓' : ''}</span>
        <div style="flex:1;">
          <div style="font-size:14px;font-weight:700;">${it.quantity}× ${escapeHtml(formatItemDisplay(it))}</div>
          <div style="font-size:11px;color:var(--text-muted);">${escapeHtml(it.category || '')}</div>
        </div>
      </div>
    `).join('');

    const popupPillCls = done ? 'done' : (ready ? 'green' : 'orange');
    const popupPillLbl = done ? '✓ Done (Delivered)' : (ready ? '✓ Ready' : `${counts.picked}/${counts.total} Picked`);
    const popupDeliverBtn = ready
      ? `<button type="button" class="btn-primary" style="background:#2E7D32;" id="popup-btn-deliver">✓ Deliver Order (Customer Picked Up)</button>`
      : (done
        ? `<button type="button" class="btn-outline" id="popup-btn-undo-deliver">Undo Deliver (Move Back to Ready)</button>`
        : '');

    const sheet = openModal(`
      <div class="modal-header">
        <div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span class="order-id-badge">${escapeHtml(order.orderNo)}</span>
            <span class="readiness-pill ${popupPillCls}">${escapeHtml(popupPillLbl)}</span>
            ${order.discount ? `<span class="price-badge">Disc: ${escapeHtml(order.discount)}</span>` : ''}
          </div>
          <h2 class="modal-title" style="margin-top:4px;">${escapeHtml(order.customerName)}</h2>
        </div>
        <button type="button" class="modal-close" data-close-modal>×</button>
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;font-size:12px;color:var(--text-muted);">
        <span><strong>${escapeHtml(formatTime12h(order.deliveryTime))}</strong> · ${escapeHtml(formatShortDate(order.deliveryDate))} · By ${escapeHtml(order.takenBy)}</span>
        <a class="phone-pill" href="tel:${escapeHtml(cleanTel)}">${escapeHtml(order.phone)}</a>
      </div>

      ${order.notes ? `<div class="order-note-box">Note: ${escapeHtml(order.notes)}</div>` : ''}

      <div class="field">
        <label>Payment Status</label>
        <div class="pay-toggle" id="popup-pay-toggle">
          <button type="button" class="pay-btn unpaid ${!order.paid ? 'active' : ''}" data-pop-paid="false">Not Paid</button>
          <button type="button" class="pay-btn paid ${order.paid ? 'active' : ''}" data-pop-paid="true">Paid</button>
        </div>
      </div>

      <div class="field">
        <label>Tap items as you pick them (${counts.picked}/${counts.total})</label>
        <div style="display:flex;flex-direction:column;gap:7px;">${checklistHtml}</div>
      </div>

      ${popupDeliverBtn}
      <div class="modal-btn-row">
        <button type="button" class="btn-outline" id="popup-btn-label">Print Label</button>
        <button type="button" class="btn-outline" id="popup-btn-edit">Edit Order</button>
      </div>
      <button type="button" class="btn-outline" data-close-modal>Close</button>
      <button type="button" class="btn-ghost-link" style="color:var(--danger);padding:4px;" id="popup-btn-delete">Delete Order</button>
    `);

    sheet.querySelectorAll('[data-close-modal]').forEach(b => b.addEventListener('click', closeModal));

    const popDeliver = sheet.querySelector('#popup-btn-deliver');
    if (popDeliver) {
      popDeliver.addEventListener('click', () => {
        closeModal();
        markOrderDelivered(orderNo, true);
      });
    }
    const popUndoDeliver = sheet.querySelector('#popup-btn-undo-deliver');
    if (popUndoDeliver) {
      popUndoDeliver.addEventListener('click', () => {
        closeModal();
        markOrderDelivered(orderNo, false);
      });
    }

    sheet.querySelector('#popup-btn-label').addEventListener('click', () => {
      openLabelPrintModal(orderNo);
    });

    sheet.querySelectorAll('[data-pop-paid]').forEach(btn => {
      btn.addEventListener('click', () => {
        order.paid = btn.dataset.popPaid === 'true';
        order.updatedAt = nowTimestamp();
        persistOrders(true);
        if (window.DriveSync) window.DriveSync.queueUpsert(order);
        renderOrdersTab();
        openOrderPopup(orderNo);
        showToast(`${orderNo} marked ${order.paid ? 'PAID' : 'NOT PAID'}`);
      });
    });

    sheet.querySelectorAll('[data-popup-pick]').forEach(row => {
      row.addEventListener('click', () => {
        const idx = parseInt(row.dataset.popupPick, 10);
        toggleOrderItemPicked(orderNo, idx, true);
      });
    });

    sheet.querySelector('#popup-btn-edit').addEventListener('click', () => {
      openEditOrderModal(orderNo);
    });

    sheet.querySelector('#popup-btn-delete').addEventListener('click', () => {
      openConfirmDeleteOrderModal(orderNo);
    });
  }

  function openConfirmDeleteOrderModal(orderNo) {
    const order = state.orders.find(o => o.orderNo === orderNo);
    if (!order) return;

    const sheet = openModal(`
      <div class="modal-header">
        <h2 class="modal-title">Delete ${escapeHtml(order.orderNo)}?</h2>
        <button type="button" class="modal-close" data-close-modal>×</button>
      </div>
      <div class="rule-alert-box danger">
        Are you sure you want to permanently delete <strong>${escapeHtml(order.orderNo)}</strong> (${escapeHtml(order.customerName)} · ${escapeHtml(formatTime12h(order.deliveryTime))})?<br/>
        This action cannot be undone.
      </div>
      <div class="modal-btn-row">
        <button type="button" class="btn-outline" data-close-modal>Cancel</button>
        <button type="button" class="btn-danger" id="confirm-delete-order-btn">Yes, Delete</button>
      </div>
    `);

    sheet.querySelectorAll('[data-close-modal]').forEach(b => b.addEventListener('click', closeModal));
    sheet.querySelector('#confirm-delete-order-btn').addEventListener('click', () => {
      state.orders = state.orders.filter(o => o.orderNo !== orderNo);
      persistOrders(true);
      if (window.DriveSync) window.DriveSync.queueDelete(orderNo, 'Staff');
      closeModal();
      renderOrdersTab();
      showToast(`Deleted ${orderNo}`);
    });
  }

  function openEditOrderModal(orderNo) {
    const order = state.orders.find(o => o.orderNo === orderNo);
    if (!order) return;

    const sheet = openModal(`
      <div class="modal-header">
        <h2 class="modal-title">Edit ${escapeHtml(order.orderNo)}</h2>
        <button type="button" class="modal-close" data-close-modal>×</button>
      </div>

      <div class="field-grid-2">
        <div class="field">
          <label>Customer Name *</label>
          <input id="edit-cust-name" type="text" value="${escapeHtml(order.customerName)}" />
        </div>
        <div class="field">
          <label>Phone *</label>
          <input id="edit-cust-phone" type="tel" value="${escapeHtml(order.phone)}" />
        </div>
      </div>

      <div class="field-grid-2">
        <div class="field">
          <label>Delivery Date *</label>
          <input id="edit-date" type="date" value="${escapeHtml(order.deliveryDate)}" />
        </div>
        <div class="field">
          <label>Delivery Time *</label>
          <div class="time-split-row">
            <select id="edit-hour" aria-label="Edit Hour"></select>
            <select id="edit-min" aria-label="Edit Minute"></select>
          </div>
        </div>
      </div>

      <div class="field">
        <label>Payment Status</label>
        <div class="pay-toggle" id="edit-pay-toggle">
          <button type="button" class="pay-btn unpaid ${!order.paid ? 'active' : ''}" data-edit-paid="false">Not Paid</button>
          <button type="button" class="pay-btn paid ${order.paid ? 'active' : ''}" data-edit-paid="true">Paid</button>
        </div>
      </div>

      <div class="field">
        <label>Discount (Optional)</label>
        <input id="edit-discount" type="text" value="${escapeHtml(order.discount || '')}" placeholder="e.g. 10%, $5 off, Wholesale..." />
      </div>

      <div class="field">
        <label>Order Taken By: <strong>${escapeHtml(order.takenBy || '—')}</strong> (Enter Staff PIN to change)</label>
        <div class="staff-pin-row">
          <input id="edit-staff-pin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="4" placeholder="Leave blank to keep current staff..." autocomplete="off" />
          <span id="edit-staff-pin-status" class="staff-pin-status hidden"></span>
        </div>
      </div>

      <div class="field">
        <label>Notes</label>
        <textarea id="edit-notes" rows="2">${escapeHtml(order.notes || '')}</textarea>
      </div>

      <div class="field">
        <label>Order Items</label>
        <div id="edit-items-list" class="items-list"></div>
        <button type="button" id="edit-btn-add-item" class="btn-dashed" style="margin-top:6px;">+ Add Item</button>
      </div>

      <div class="modal-btn-row">
        <button type="button" class="btn-outline" data-close-modal>Cancel</button>
        <button type="button" class="btn-primary" id="edit-btn-save">Save Changes</button>
      </div>
    `);

    let editPaid = !!order.paid;
    sheet.querySelectorAll('[data-close-modal]').forEach(b => b.addEventListener('click', closeModal));

    sheet.querySelectorAll('[data-edit-paid]').forEach(btn => {
      btn.addEventListener('click', () => {
        editPaid = btn.dataset.editPaid === 'true';
        sheet.querySelectorAll('[data-edit-paid]').forEach(b =>
          b.classList.toggle('active', (b.dataset.editPaid === 'true') === editPaid)
        );
      });
    });

    const editPinInput = sheet.querySelector('#edit-staff-pin');
    const editPinStatus = sheet.querySelector('#edit-staff-pin-status');
    populateTimeSelects(sheet.querySelector('#edit-hour'), sheet.querySelector('#edit-min'), order.deliveryTime || '09:00');
    if (editPinInput) {
      editPinInput.addEventListener('input', () => updateStaffPinBadge(editPinInput, editPinStatus));
    }

    const editList = sheet.querySelector('#edit-items-list');
    (order.items || []).forEach(it => {
      const rowWrap = createOrderItemRow(String(it.quantity), it.productName, it.unit || 'Each', it.option || '');
      rowWrap.dataset.wasPicked = it.picked ? 'true' : 'false';
      // Pre-select size/topping/slice chips if present
      if (it.option) {
        const optBar = rowWrap.querySelector('.item-options-bar');
        const parts = it.option.split(',').map(s => s.trim());
        parts.forEach(pt => {
          if (COFFEE_SIZES.includes(pt) || DRINK_BOTTLE_SIZES.includes(pt) || CAKE_MINI_SIZES.includes(pt)) {
            optBar.dataset.selectedSize = pt;
          }
          if (SEED_TOPPINGS.includes(pt)) optBar.dataset.selectedTopping = pt;
          if (LOAF_SLICES.includes(pt)) optBar.dataset.selectedSlice = pt;
        });
        optBar.querySelectorAll('.opt-chip').forEach(c => {
          c.classList.toggle('active', parts.includes(c.textContent));
        });
      }
      editList.appendChild(rowWrap);
    });

    sheet.querySelector('#edit-btn-add-item').addEventListener('click', () => {
      const nr = createOrderItemRow();
      editList.appendChild(nr);
      nr.querySelector('.item-prod-input').focus();
    });

    sheet.querySelector('#edit-btn-save').addEventListener('click', () => {
      const newName = sheet.querySelector('#edit-cust-name').value.trim();
      const newPhone = sheet.querySelector('#edit-cust-phone').value.trim();
      const newDate = sheet.querySelector('#edit-date').value;
      const newTime = `${sheet.querySelector('#edit-hour').value}:${sheet.querySelector('#edit-min').value}`;
      const newDiscount = sheet.querySelector('#edit-discount').value.trim();
      const editPinRaw = editPinInput ? editPinInput.value.replace(/\D/g, '').trim() : '';
      let newStaff = order.takenBy || '';
      if (editPinRaw) {
        const matched = resolveStaffByPin(editPinRaw);
        if (!matched) {
          showToast('Invalid Staff PIN. Enter a valid 4-digit PIN or leave blank.');
          if (editPinInput) editPinInput.focus();
          return;
        }
        newStaff = matched;
      }
      const newNotes = sheet.querySelector('#edit-notes').value.trim();

      if (!newName || !newPhone || !newDate || !newTime || !newStaff) {
        showToast('Please fill in all required fields (enter Staff PIN if missing).');
        return;
      }

      const newItems = [];
      editList.querySelectorAll('.item-row-wrap').forEach(w => {
        const q = parseInt(w.querySelector('.item-qty').value, 10);
        const u = w.querySelector('.item-unit').value;
        const p = w.querySelector('.item-prod-input').value.trim();
        const optBar = w.querySelector('.item-options-bar');
        const optParts = [];
        if (optBar && !optBar.classList.contains('hidden')) {
          if (optBar.dataset.selectedSize) optParts.push(optBar.dataset.selectedSize);
          if (optBar.dataset.selectedTopping) optParts.push(optBar.dataset.selectedTopping);
          if (optBar.dataset.selectedSlice) optParts.push(optBar.dataset.selectedSlice);
        }
        if (p && q > 0) {
          newItems.push({
            lineNo: newItems.length + 1,
            quantity: q,
            unit: u,
            productName: p,
            option: optParts.join(', '),
            category: findProductCategory(p),
            picked: w.dataset.wasPicked === 'true',
          });
        }
      });

      if (newItems.length === 0) {
        showToast('Order must have at least 1 item.');
        return;
      }

      const editDraft = {
        deliveryDate: newDate,
        deliveryTime: newTime,
        customerName: newName,
        phone: newPhone,
        takenBy: newStaff,
        notes: newNotes,
        items: newItems,
      };

      checkDraftWarningsAndProceed(editDraft, (checked) => {
        order.customerName = checked.customerName;
        order.phone = checked.phone;
        order.deliveryDate = checked.deliveryDate;
        order.deliveryTime = checked.deliveryTime;
        order.discount = newDiscount;
        order.paid = editPaid;
        order.takenBy = checked.takenBy;
        order.notes = checked.notes;
        order.items = checked.items;
        order.totalQty = checked.items.reduce((s, i) => s + i.quantity, 0);
        order.updatedAt = nowTimestamp();

        persistOrders(true);
        if (window.DriveSync) window.DriveSync.queueUpsert(order);
        closeModal();
        renderOrdersTab();
        showToast(`Updated ${order.orderNo}`);
      });
    });
  }

  // =========================================================
  // NIIMBOT B1 LABEL PRINT MODAL & QR DEEP-LINK HANDLER
  // =========================================================
  function openLabelPrintModal(orderNo) {
    const order = state.orders.find(o => o.orderNo === orderNo);
    if (!order || !window.NiimbotLabel) return;

    let selectedSize = '50x30';
    let copies = 1;

    const sheet = openModal(`
      <div class="modal-header">
        <div>
          <h2 class="modal-title">Print Label — ${escapeHtml(order.orderNo)}</h2>
          <div style="font-size:11px;color:var(--text-muted);">Niimbot B1 (203 DPI · QR Scan to Pick)</div>
        </div>
        <button type="button" class="modal-close" data-close-modal>×</button>
      </div>

      <div class="label-preview-stage">
        <canvas id="niimbot-preview-canvas" class="label-preview-canvas"></canvas>
        <div id="niimbot-bt-status" class="label-status-msg"></div>
      </div>

      <div class="field-grid-2">
        <div class="field">
          <label>Sticker Size</label>
          <div class="filter-pills" id="label-size-pills">
            <button type="button" class="pill-btn active" data-lsize="50x30">50×30</button>
            <button type="button" class="pill-btn" data-lsize="50x50">50×50</button>
            <button type="button" class="pill-btn" data-lsize="50x80">50×80</button>
          </div>
        </div>
        <div class="field">
          <label>Copies (Bags)</label>
          <div class="filter-pills" id="label-copies-pills">
            <button type="button" class="pill-btn active" data-lcopies="1">1</button>
            <button type="button" class="pill-btn" data-lcopies="2">2</button>
            <button type="button" class="pill-btn" data-lcopies="3">3</button>
          </div>
        </div>
      </div>

      <div class="modal-btn-stack">
        <button type="button" class="btn-primary" id="btn-niimbot-bt-print">
          Print via Bluetooth (Niimbot B1)
        </button>
        <button type="button" class="btn-amber" id="btn-niimbot-share-png">
          Save / Share Label PNG (NIIMBOT App)
        </button>
      </div>
    `);

    const canvas = sheet.querySelector('#niimbot-preview-canvas');
    const statusEl = sheet.querySelector('#niimbot-bt-status');

    function redrawPreview() {
      window.NiimbotLabel.renderOrderLabelCanvas(canvas, order, {
        size: selectedSize,
        bagIndex: 1,
        bagTotal: copies,
      });
    }

    redrawPreview();

    sheet.querySelectorAll('[data-close-modal]').forEach(b => b.addEventListener('click', closeModal));

    sheet.querySelectorAll('[data-lsize]').forEach(btn => {
      btn.addEventListener('click', () => {
        selectedSize = btn.dataset.lsize;
        sheet.querySelectorAll('[data-lsize]').forEach(b => b.classList.toggle('active', b === btn));
        redrawPreview();
      });
    });

    sheet.querySelectorAll('[data-lcopies]').forEach(btn => {
      btn.addEventListener('click', () => {
        copies = parseInt(btn.dataset.lcopies, 10) || 1;
        sheet.querySelectorAll('[data-lcopies]').forEach(b => b.classList.toggle('active', b === btn));
        redrawPreview();
      });
    });

    sheet.querySelector('#btn-niimbot-bt-print').addEventListener('click', async () => {
      const btn = sheet.querySelector('#btn-niimbot-bt-print');
      btn.disabled = true;
      statusEl.classList.remove('error');
      statusEl.textContent = 'Connecting to Niimbot B1...';
      try {
        await window.NiimbotLabel.printOrderToNiimbotB1(
          order,
          { size: selectedSize, copies },
          (msg) => { statusEl.textContent = msg; }
        );
        showToast(`Printed ${order.orderNo} (${copies} label${copies > 1 ? 's' : ''})`);
      } catch (err) {
        statusEl.classList.add('error');
        statusEl.textContent = err && err.message ? err.message : 'Bluetooth print failed.';
      } finally {
        btn.disabled = false;
      }
    });

    sheet.querySelector('#btn-niimbot-share-png').addEventListener('click', async () => {
      try {
        const res = await window.NiimbotLabel.shareOrDownloadLabelPng(canvas, order.orderNo, selectedSize);
        if (res === 'shared') showToast(`Shared ${order.orderNo} label image`);
        else if (res === 'downloaded') showToast(`Saved Label_${order.orderNo}_${selectedSize}.png`);
      } catch (err) {
        statusEl.classList.add('error');
        statusEl.textContent = err && err.message ? err.message : 'Could not export PNG.';
      }
    });
  }

  const LS_BATCH_RESUME = 'brumbys_batch_print_resume_v1';

  function loadBatchResume(dateISO) {
    try {
      const saved = JSON.parse(localStorage.getItem(LS_BATCH_RESUME) || 'null');
      if (!saved || saved.date !== dateISO || !Array.isArray(saved.orderNos)) return null;
      if (saved.nextIndex >= saved.orderNos.length) return null;
      return saved;
    } catch {
      return null;
    }
  }

  function saveBatchResume(job) {
    if (!job || !Array.isArray(job.orderNos) || job.nextIndex >= job.orderNos.length) {
      localStorage.removeItem(LS_BATCH_RESUME);
      return;
    }
    localStorage.setItem(LS_BATCH_RESUME, JSON.stringify(job));
  }

  function clearBatchResume() {
    localStorage.removeItem(LS_BATCH_RESUME);
  }

  async function handleBatchPrintLabels(explicitDate) {
    const targetDate = typeof explicitDate === 'string' && explicitDate
      ? explicitDate
      : (document.getElementById('print-date-picker').value || state.selectedDate);
    const dayOrders = getFilteredOrdersForDate(targetDate);
    if (dayOrders.length === 0) {
      showToast(`No orders on ${formatDisplayDate(targetDate)} to print labels.`);
      return;
    }

    // Build hour buckets for "By Hour" mode
    const hourBuckets = new Map();
    for (const o of dayOrders) {
      const hKey = (o.deliveryTime || '99:99').slice(0, 2);
      if (!hourBuckets.has(hKey)) {
        hourBuckets.set(hKey, { key: hKey, label: getHourBucketLabel(o.deliveryTime), orders: [] });
      }
      hourBuckets.get(hKey).orders.push(o);
    }
    const hourList = Array.from(hourBuckets.values());
    const selectedHours = new Set(hourList.length > 0 ? [hourList[0].key] : []);

    let batchMode = 'all'; // 'all' | 'hour' | 'range'
    let fromIdx = 0;
    let toIdx = dayOrders.length - 1;
    let isPrinting = false;
    let stopRequested = false;

    const orderOptionsHtml = dayOrders.map((o, idx) =>
      `<option value="${idx}">#${idx + 1} · ${escapeHtml(o.orderNo)} (${escapeHtml(formatTime12h(o.deliveryTime))} · ${escapeHtml(o.customerName)})</option>`
    ).join('');

    const hourChipsHtml = hourList.map(h =>
      `<button type="button" class="batch-hour-chip ${selectedHours.has(h.key) ? 'active' : ''}" data-batch-hour="${escapeHtml(h.key)}">${escapeHtml(h.label)} (${h.orders.length})</button>`
    ).join('');

    const sheet = openModal(`
      <div class="modal-header">
        <h2 class="modal-title">Batch Print Labels (${dayOrders.length})</h2>
        <button type="button" class="modal-close" data-close-modal>×</button>
      </div>
      <div style="font-size:12.5px;color:var(--text-muted);margin-bottom:8px;">
        <strong>${escapeHtml(formatDisplayDate(targetDate))}</strong> · 50×30 mm · Auto cooldown &amp; resume enabled
      </div>

      <div id="batch-resume-container"></div>

      <div class="segmented-toggle" id="batch-mode-toggle" style="margin-bottom:10px;">
        <button type="button" class="seg-btn active" data-batch-mode="all">All (${dayOrders.length})</button>
        <button type="button" class="seg-btn" data-batch-mode="hour">By Hour</button>
        <button type="button" class="seg-btn" data-batch-mode="range">From → To</button>
      </div>

      <div id="batch-panel-all" style="font-size:12.5px;color:var(--text-muted);margin-bottom:6px;">
        Prints all <strong>${dayOrders.length}</strong> orders in chronological order (#1 → #${dayOrders.length}).
      </div>

      <div id="batch-panel-hour" class="hidden">
        <div style="font-size:12px;font-weight:700;color:var(--text-muted);">Tap 1 or more hours to print:</div>
        <div class="batch-hour-chips" id="batch-hour-chips">${hourChipsHtml}</div>
      </div>

      <div id="batch-panel-range" class="hidden">
        <div class="batch-range-grid">
          <div class="field" style="margin:0;">
            <label for="batch-range-from">From Order Position</label>
            <select id="batch-range-from">${orderOptionsHtml}</select>
          </div>
          <div class="field" style="margin:0;">
            <label for="batch-range-to">To Order Position</label>
            <select id="batch-range-to">${orderOptionsHtml}</select>
          </div>
        </div>
      </div>

      <div id="batch-progress-wrap" class="batch-progress-wrap hidden">
        <div id="batch-progress-bar" class="batch-progress-bar"></div>
      </div>
      <div id="batch-label-status" class="label-status-msg"></div>

      <div class="modal-btn-stack" style="margin-top:8px;">
        <button type="button" class="btn-primary" id="btn-run-batch-bt">Print All ${dayOrders.length} Labels via Bluetooth</button>
        <button type="button" class="btn-amber hidden" id="btn-stop-batch-bt">Pause / Stop Printing</button>
        <button type="button" class="btn-outline" data-close-modal id="btn-close-batch">Close</button>
      </div>
    `);

    const statusEl = sheet.querySelector('#batch-label-status');
    const progWrap = sheet.querySelector('#batch-progress-wrap');
    const progBar = sheet.querySelector('#batch-progress-bar');
    const btnRun = sheet.querySelector('#btn-run-batch-bt');
    const btnStop = sheet.querySelector('#btn-stop-batch-bt');
    const resumeContainer = sheet.querySelector('#batch-resume-container');
    const selFrom = sheet.querySelector('#batch-range-from');
    const selTo = sheet.querySelector('#batch-range-to');
    selFrom.value = '0';
    selTo.value = String(dayOrders.length - 1);

    function getSelectedQueue() {
      if (batchMode === 'all') return dayOrders.slice();
      if (batchMode === 'hour') {
        return dayOrders.filter(o => selectedHours.has((o.deliveryTime || '99:99').slice(0, 2)));
      }
      const s = Math.min(fromIdx, toIdx);
      const e = Math.max(fromIdx, toIdx);
      return dayOrders.slice(s, e + 1);
    }

    function refreshSelectionUI() {
      sheet.querySelectorAll('#batch-mode-toggle .seg-btn').forEach(b =>
        b.classList.toggle('active', b.dataset.batchMode === batchMode)
      );
      sheet.querySelector('#batch-panel-all').classList.toggle('hidden', batchMode !== 'all');
      sheet.querySelector('#batch-panel-hour').classList.toggle('hidden', batchMode !== 'hour');
      sheet.querySelector('#batch-panel-range').classList.toggle('hidden', batchMode !== 'range');

      const q = getSelectedQueue();
      if (!isPrinting) {
        btnRun.disabled = q.length === 0;
        if (batchMode === 'all') {
          btnRun.textContent = `Print All ${q.length} Labels via Bluetooth`;
        } else if (batchMode === 'hour') {
          btnRun.textContent = q.length > 0 ? `Print ${q.length} Selected Hour Label(s)` : 'Select at least 1 hour';
        } else {
          const s = Math.min(fromIdx, toIdx) + 1;
          const e = Math.max(fromIdx, toIdx) + 1;
          btnRun.textContent = `Print #${s} → #${e} (${q.length} Labels)`;
        }
      }
    }

    function renderResumeBanner() {
      const saved = loadBatchResume(targetDate);
      if (!saved || isPrinting) {
        resumeContainer.innerHTML = '';
        return;
      }
      const orderByNo = new Map(dayOrders.map(o => [o.orderNo, o]));
      const validOrders = saved.orderNos.map(id => orderByNo.get(id)).filter(Boolean);
      const nextIdx = Math.min(saved.nextIndex || 0, validOrders.length);
      const remaining = validOrders.length - nextIdx;
      if (remaining <= 0) {
        clearBatchResume();
        resumeContainer.innerHTML = '';
        return;
      }
      const nextOrd = validOrders[nextIdx];
      resumeContainer.innerHTML = `
        <div class="batch-resume-box">
          <div class="batch-resume-title">⏸ Interrupted Print Job (${nextIdx}/${validOrders.length} printed)</div>
          <div class="batch-resume-sub">Next label: <strong>${escapeHtml(nextOrd.orderNo)}</strong> (${escapeHtml(nextOrd.customerName)} · ${escapeHtml(formatTime12h(nextOrd.deliveryTime))}) — <strong>${remaining}</strong> left.</div>
          <div class="modal-btn-row">
            <button type="button" class="btn-primary" id="btn-resume-batch" style="padding:9px 10px;">▶ Resume (${remaining} left)</button>
            <button type="button" class="btn-outline" id="btn-discard-resume" style="padding:9px 10px;">Discard</button>
          </div>
        </div>
      `;
      resumeContainer.querySelector('#btn-resume-batch').addEventListener('click', () => {
        runPrintQueue(validOrders, nextIdx);
      });
      resumeContainer.querySelector('#btn-discard-resume').addEventListener('click', () => {
        clearBatchResume();
        renderResumeBanner();
        showToast('Cleared interrupted print job.');
      });
    }

    async function runPrintQueue(queueOrders, startIndex = 0) {
      if (!queueOrders.length || isPrinting) return;
      isPrinting = true;
      stopRequested = false;
      btnRun.disabled = true;
      btnStop.classList.remove('hidden');
      btnStop.disabled = false;
      btnStop.textContent = 'Pause / Stop Printing';
      progWrap.classList.remove('hidden');
      statusEl.classList.remove('error');
      resumeContainer.innerHTML = '';

      const jobState = {
        date: targetDate,
        orderNos: queueOrders.map(o => o.orderNo),
        nextIndex: startIndex,
      };
      saveBatchResume(jobState);

      const updateBar = (doneCount) => {
        const pct = Math.round((doneCount / queueOrders.length) * 100);
        progBar.style.width = `${pct}%`;
      };
      updateBar(startIndex);

      try {
        const res = await window.NiimbotLabel.printBatchToNiimbotB1(queueOrders, {
          size: '50x30',
          startIndex,
          shouldStop: () => stopRequested,
          onProgress: (info) => {
            if (info && info.message) statusEl.textContent = info.message;
          },
          onItemPrinted: (idx) => {
            jobState.nextIndex = idx + 1;
            saveBatchResume(jobState);
            updateBar(idx + 1);
          },
        });

        if (res && res.completed) {
          clearBatchResume();
          updateBar(queueOrders.length);
          statusEl.textContent = `Done! Printed all ${queueOrders.length} label(s).`;
          showToast(`Printed all ${queueOrders.length} labels!`);
        } else if (res && res.paused) {
          const left = queueOrders.length - jobState.nextIndex;
          statusEl.textContent = `Paused after ${jobState.nextIndex}/${queueOrders.length}. ${left} label(s) remaining — tap Resume anytime.`;
          showToast(`Paused (${left} labels remaining)`);
        }
      } catch (err) {
        statusEl.classList.add('error');
        const left = queueOrders.length - jobState.nextIndex;
        const msg = err && err.message ? err.message : 'Batch Bluetooth print stopped.';
        statusEl.textContent = `${msg} (${jobState.nextIndex}/${queueOrders.length} done, ${left} left — tap Resume below to continue!)`;
      } finally {
        isPrinting = false;
        btnStop.classList.add('hidden');
        refreshSelectionUI();
        renderResumeBanner();
      }
    }

    sheet.querySelectorAll('[data-close-modal]').forEach(b =>
      b.addEventListener('click', () => {
        if (isPrinting) {
          stopRequested = true;
          showToast('Pausing after current label...');
          return;
        }
        closeModal();
      })
    );

    sheet.querySelectorAll('#batch-mode-toggle .seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        if (isPrinting) return;
        batchMode = btn.dataset.batchMode;
        refreshSelectionUI();
      });
    });

    sheet.querySelectorAll('[data-batch-hour]').forEach(chip => {
      chip.addEventListener('click', () => {
        if (isPrinting) return;
        const k = chip.dataset.batchHour;
        if (selectedHours.has(k)) selectedHours.delete(k);
        else selectedHours.add(k);
        chip.classList.toggle('active', selectedHours.has(k));
        refreshSelectionUI();
      });
    });

    selFrom.addEventListener('change', () => {
      fromIdx = parseInt(selFrom.value, 10) || 0;
      if (toIdx < fromIdx) {
        toIdx = fromIdx;
        selTo.value = String(toIdx);
      }
      refreshSelectionUI();
    });

    selTo.addEventListener('change', () => {
      toIdx = parseInt(selTo.value, 10) || 0;
      if (fromIdx > toIdx) {
        fromIdx = toIdx;
        selFrom.value = String(fromIdx);
      }
      refreshSelectionUI();
    });

    btnRun.addEventListener('click', () => {
      const q = getSelectedQueue();
      if (q.length > 0) runPrintQueue(q, 0);
    });

    btnStop.addEventListener('click', () => {
      stopRequested = true;
      btnStop.disabled = true;
      btnStop.textContent = 'Pausing after current label...';
    });

    refreshSelectionUI();
    renderResumeBanner();
  }

  function openDeepLinkedOrder(found) {
    state.selectedDate = found.deliveryDate || state.selectedDate;
    state.ordersMode = 'staff';
    state.unpaidOnly = false;
    if (isOrderDone(found)) {
      state.staffSubTab = 'done';
    } else if (isOrderReady(found)) {
      state.staffSubTab = 'ready';
    } else {
      if (!found.inPicking) {
        found.inPicking = true;
        found.updatedAt = nowTimestamp();
        persistOrders(false);
        if (window.DriveSync) window.DriveSync.queueUpsert(found);
      }
      state.staffSubTab = 'picking';
    }
    switchTab('orders');
    openOrderPopup(found.orderNo);
  }

  async function handleUrlOrderDeepLink() {
    const params = new URLSearchParams(window.location.search);
    const targetOrderNo = (params.get('order') || '').trim();
    if (!targetOrderNo) return;

    const findTarget = () => state.orders.find(
      o => String(o.orderNo || '').toLowerCase() === targetOrderNo.toLowerCase()
    );

    let found = findTarget();
    if (found) {
      openDeepLinkedOrder(found);
      return;
    }

    // Not in local cache yet (e.g. scanned with phone camera into Chrome) -> auto-pull from Google Drive!
    if (window.DriveSync && window.DriveSync.isConfigured()) {
      openModal(`
        <div class="modal-header">
          <h2 class="modal-title">Loading ${escapeHtml(targetOrderNo)}...</h2>
        </div>
        <div class="rule-alert-box" style="background:#F0F7EB;border-color:#436026;color:#163D2B;">
          Fetching latest orders from Google Drive for <strong>${escapeHtml(targetOrderNo)}</strong>...
        </div>
      `);

      try {
        await window.DriveSync.syncNow({ silent: true });
      } catch {
        // handled below
      }
      closeModal();

      found = findTarget();
      if (found) {
        openDeepLinkedOrder(found);
        showToast(`Loaded ${found.orderNo} from Google Drive!`);
        return;
      }
    }

    switchTab('db');
    const sheet = openModal(`
      <div class="modal-header">
        <h2 class="modal-title">Order ${escapeHtml(targetOrderNo)} Not Found</h2>
        <button type="button" class="modal-close" data-close-modal>×</button>
      </div>
      <div class="rule-alert-box warn">
        Scanned QR for <strong>${escapeHtml(targetOrderNo)}</strong>, but this order was not found on this phone or in Google Drive (it may have been deleted).
      </div>
      <div class="modal-btn-stack">
        <button type="button" class="btn-primary" id="qr-retry-sync">Retry Google Drive Sync</button>
        <button type="button" class="btn-outline" data-close-modal>Close</button>
      </div>
    `);
    sheet.querySelectorAll('[data-close-modal]').forEach(b => b.addEventListener('click', closeModal));
    const retryBtn = sheet.querySelector('#qr-retry-sync');
    if (retryBtn) {
      retryBtn.addEventListener('click', async () => {
        closeModal();
        await handleUrlOrderDeepLink();
      });
    }
  }

  const BAKER_CAT_ORDER = ['Rolls', 'Bread', 'Savoury', 'Pies', 'Sweet', 'Cakes', 'Drinks', 'Other'];
  const TOPPING_SORT_ORDER = { plain: 0, sesame: 1, poppy: 2 };

  function splitMixQuantity(n) {
    // Mix rule: 50% Plain, remaining 50% split equally between Sesame & Poppy
    const plain = Math.round(n / 2);
    const rem = n - plain;
    const sesame = Math.ceil(rem / 2);
    const poppy = rem - sesame;
    return { plain, sesame, poppy };
  }

  function resolveBakerCategory(baseName, savedCategory) {
    const catalogCat = findProductCategory(baseName);
    if (catalogCat && catalogCat !== 'Custom' && catalogCat !== 'Other') {
      return catalogCat;
    }
    const n = String(baseName || '');
    if (/\b(pie|pastie|pasty|sausage roll|quiche)\b/i.test(n)) return 'Pies';
    if (/\broll(s)?\b/i.test(n)) return 'Rolls';
    if (/\b(loaf|loaves|sourdough|vienna|cobb?|baguette|pane|bread|high top|farmhouse|batard|bloomer|ciabatta)\b/i.test(n)) return 'Bread';
    if (/\b(donut|doughnut|danish|croissant|scroll|cupcake|bun|tart|brownie|slice|muffin|lamington|eclair|scone|beesting)\b/i.test(n)) return 'Sweet';
    if (/\b(pizza|cheddamite|cheese|bacon|savoury|savory|pull apart|tear and share|focaccia)\b/i.test(n)) return 'Savoury';
    if (/\b(cake|sponge|mudcake|cheesecake)\b/i.test(n)) return 'Cakes';
    if (/\b(coffee|latte|cappuccino|flat white|mocha|chai|tea|coke|fanta|sprite|water|juice|milk|drink|soda)\b/i.test(n)) return 'Drinks';
    if (savedCategory && savedCategory !== 'Custom') return savedCategory;
    return 'Other';
  }

  function parseBakerItemParts(it) {
    const baseName = String(it.productName || '').trim().replace(/\s+/g, ' ');
    const category = resolveBakerCategory(baseName, it.category);
    const rawUnit = String(it.unit || 'Each').trim();
    const isSixPack = /6[\s-]*pack/i.test(rawUnit);
    const isRoll = category === 'Rolls' || (/\broll(s)?\b/i.test(baseName) && !/sausage roll/i.test(baseName));

    const optTokens = String(it.option || '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);

    let topping = '';
    const extraOpts = [];
    for (const tok of optTokens) {
      if (/^(plain|sesame|poppy|mix)$/i.test(tok)) {
        topping = tok.toLowerCase();
      } else {
        extraOpts.push(tok);
      }
    }

    // Default untopped rolls to "plain" so Dinner Roll Plain/Sesame/Poppy align cleanly
    if (!topping && isRoll) {
      topping = 'plain';
    }

    const rawQty = Number(it.quantity) || 0;
    // Convert 6-Pack rolls to individual rolls for accurate baker tray counts
    const bakeQty = (isRoll && isSixPack) ? rawQty * 6 : rawQty;
    const unitTag = (!isRoll && rawUnit && rawUnit !== 'Each') ? ` (${rawUnit})` : '';
    const extraSuffix = extraOpts.length > 0 ? ` [${extraOpts.join(', ')}]` : '';

    return {
      baseName,
      category,
      isRoll,
      isSixPack,
      rawQty,
      bakeQty,
      topping,
      extraSuffix,
      unitTag,
    };
  }

  function computeBakerSummary(orders) {
    let beforeQty = 0, beforeOrders = 0;
    let afterQty = 0, afterOrders = 0;
    const map = new Map();

    const addBucket = ({ familyName, category, toppingKey, toppingLabel, extraSuffix, unitTag, qty, isBefore11, refText, fromMix }) => {
      if (qty <= 0) return;
      const variantDisplay = toppingLabel
        ? `${toppingLabel}${extraSuffix}${unitTag}`
        : `${familyName}${extraSuffix}${unitTag}`;
      const fullName = toppingLabel
        ? `${familyName} — ${toppingLabel}${extraSuffix}${unitTag}`
        : `${familyName}${extraSuffix}${unitTag}`;
      // Never include category in bucket key so identical products can NEVER split across categories
      const key = `${familyName.toLowerCase()}|${(toppingKey || '').toLowerCase()}|${extraSuffix.toLowerCase()}|${unitTag.toLowerCase()}`;

      if (!map.has(key)) {
        map.set(key, {
          key,
          familyName,
          name: fullName,
          variantDisplay,
          toppingKey: toppingKey || '',
          toppingLabel: toppingLabel || '',
          category,
          before: 0,
          after: 0,
          total: 0,
          hasMixSplit: false,
          orderRefs: [],
        });
      }
      const entry = map.get(key);
      if (isBefore11) entry.before += qty;
      else entry.after += qty;
      entry.total += qty;
      if (fromMix) entry.hasMixSplit = true;
      entry.orderRefs.push({ text: refText, isBefore11 });
    };

    for (const o of orders) {
      const isBefore11 = (o.deliveryTime || '23:59') < '11:00';
      if (isBefore11) beforeOrders++;
      else afterOrders++;

      for (const it of o.items || []) {
        const p = parseBakerItemParts(it);
        if (p.bakeQty <= 0) continue;

        if (isBefore11) beforeQty += p.bakeQty;
        else afterQty += p.bakeQty;

        const packNote = (p.isRoll && p.isSixPack) ? ` (${p.rawQty}×6pk=${p.bakeQty})` : ` (${p.bakeQty})`;

        if (p.topping === 'mix') {
          const split = splitMixQuantity(p.bakeQty);
          const mixTag = `${o.orderNo} (from ${p.bakeQty}× Mix)`;
          addBucket({
            familyName: p.baseName, category: p.category, toppingKey: 'plain', toppingLabel: 'Plain',
            extraSuffix: p.extraSuffix, unitTag: p.unitTag, qty: split.plain, isBefore11, refText: `${mixTag} → ${split.plain}`, fromMix: true,
          });
          addBucket({
            familyName: p.baseName, category: p.category, toppingKey: 'sesame', toppingLabel: 'Sesame',
            extraSuffix: p.extraSuffix, unitTag: p.unitTag, qty: split.sesame, isBefore11, refText: `${mixTag} → ${split.sesame}`, fromMix: true,
          });
          addBucket({
            familyName: p.baseName, category: p.category, toppingKey: 'poppy', toppingLabel: 'Poppy',
            extraSuffix: p.extraSuffix, unitTag: p.unitTag, qty: split.poppy, isBefore11, refText: `${mixTag} → ${split.poppy}`, fromMix: true,
          });
        } else {
          const topLabel = p.topping ? (p.topping.charAt(0).toUpperCase() + p.topping.slice(1)) : '';
          addBucket({
            familyName: p.baseName, category: p.category, toppingKey: p.topping, toppingLabel: topLabel,
            extraSuffix: p.extraSuffix, unitTag: p.unitTag, qty: p.bakeQty, isBefore11, refText: `${o.orderNo}${packNote}`, fromMix: false,
          });
        }
      }
    }

    const rows = Array.from(map.values()).sort((a, b) => {
      const ca = BAKER_CAT_ORDER.indexOf(a.category);
      const cb = BAKER_CAT_ORDER.indexOf(b.category);
      const rankA = ca === -1 ? 99 : ca;
      const rankB = cb === -1 ? 99 : cb;
      if (rankA !== rankB) return rankA - rankB;
      const famCmp = a.familyName.localeCompare(b.familyName);
      if (famCmp !== 0) return famCmp;
      const ta = TOPPING_SORT_ORDER[a.toppingKey] ?? 9;
      const tb = TOPPING_SORT_ORDER[b.toppingKey] ?? 9;
      if (ta !== tb) return ta - tb;
      return a.name.localeCompare(b.name);
    });
    return { beforeQty, beforeOrders, afterQty, afterOrders, rows };
  }

  function renderBakerMode(orders) {
    const summary = computeBakerSummary(orders);

    document.getElementById('baker-before-qty').textContent = `${summary.beforeQty} pcs`;
    document.getElementById('baker-before-orders').textContent = `${summary.beforeOrders} ${summary.beforeOrders === 1 ? 'order' : 'orders'}`;
    document.getElementById('baker-after-qty').textContent = `${summary.afterQty} pcs`;
    document.getElementById('baker-after-orders').textContent = `${summary.afterOrders} ${summary.afterOrders === 1 ? 'order' : 'orders'}`;

    const container = document.getElementById('baker-table-container');
    const filteredRows = summary.rows;

    if (filteredRows.length === 0) {
      container.innerHTML = `<div class="empty-state">No bakery items scheduled for <strong>${escapeHtml(formatDisplayDate(state.selectedDate))}</strong>.</div>`;
      return;
    }

    const isSplit = true;
    const getRowVal = (r) => r.total;

    // Group rows by Category -> Family so Dinner Roll Plain/Sesame/Poppy stay tightly grouped
    const catMap = new Map();
    for (const r of filteredRows) {
      if (!catMap.has(r.category)) catMap.set(r.category, new Map());
      const famMap = catMap.get(r.category);
      if (!famMap.has(r.familyName)) famMap.set(r.familyName, []);
      famMap.get(r.familyName).push(r);
    }

    let html = '';
    for (const [catName, famMap] of catMap.entries()) {
      let catTotal = 0;
      for (const famRows of famMap.values()) {
        for (const r of famRows) catTotal += getRowVal(r);
      }

      html += `<div class="baker-cat-block">`;
      html += `<div class="baker-cat-header"><span>${escapeHtml(catName)}</span><span class="baker-cat-total">${catTotal} total</span></div>`;
      html += `<div class="baker-table-card">`;

      if (isSplit) {
        html += `
          <div class="baker-thead">
            <span>PRODUCT</span>
            <span style="color:var(--accent-amber)">&lt; 11 AM</span>
            <span style="color:var(--brand-green)">&ge; 11 AM</span>
            <span>TOTAL</span>
          </div>
        `;
      } else {
        const colLabel = state.bakerFilter === 'before' ? 'BEFORE 11 AM' : 'AFTER 11 AM';
        html += `
          <div class="baker-thead single-col">
            <span>PRODUCT</span>
            <span>${colLabel}</span>
          </div>
        `;
      }

      for (const [familyName, famRows] of famMap.entries()) {
        const showFamilyHeader = famRows.length > 1 || famRows.some(r => !!r.toppingLabel);
        if (showFamilyHeader) {
          const famTotal = famRows.reduce((s, r) => s + getRowVal(r), 0);
          html += `
            <div class="baker-family-header">
              <span>${escapeHtml(familyName)}</span>
              <span class="baker-family-total">Total: ${famTotal}</span>
            </div>
          `;
        }

        for (const r of famRows) {
          const isExpanded = state.expandedBakerProducts.has(r.key);
          const relevantRefs = r.orderRefs;
          const refsText = relevantRefs.map(ref => ref.text).join(' · ');

          const pillCls = ['plain', 'sesame', 'poppy'].includes(r.toppingKey) ? r.toppingKey : 'other';
          const labelHtml = showFamilyHeader && r.toppingLabel
            ? `<span class="baker-topping-pill ${pillCls}">${escapeHtml(r.toppingLabel)}</span><span class="baker-prod-name" style="display:inline;font-weight:700;">${escapeHtml(r.variantDisplay.replace(r.toppingLabel, '').trim() || familyName)}</span>`
            : `<div class="baker-prod-name">${escapeHtml(showFamilyHeader ? r.variantDisplay : r.name)}</div>`;
          const mixNoteHtml = '';

          html += `<div class="baker-row ${showFamilyHeader ? 'is-subrow' : ''} ${isExpanded ? 'expanded' : ''}" data-baker-key="${escapeHtml(r.key)}">`;
          if (isSplit) {
            html += `
              <div class="baker-row-main">
                <div>${labelHtml}${mixNoteHtml}</div>
                <div class="baker-num ${r.before ? 'am' : 'zero'}">${r.before || '—'}</div>
                <div class="baker-num ${r.after ? 'pm' : 'zero'}">${r.after || '—'}</div>
                <div class="baker-num tot">${r.total}</div>
              </div>
            `;
          } else {
            const val = state.bakerFilter === 'before' ? r.before : r.after;
            const cls = state.bakerFilter === 'before' ? 'am' : 'pm';
            html += `
              <div class="baker-row-main single-col">
                <div>${labelHtml}${mixNoteHtml}</div>
                <div class="baker-num ${cls}">${val}</div>
              </div>
            `;
          }

          if (isExpanded) {
            html += `<div class="baker-drilldown">Orders: ${escapeHtml(refsText)}</div>`;
          }
          html += `</div>`;
        }
      }

      html += `</div></div>`;
    }

    container.innerHTML = html;

    container.querySelectorAll('.baker-row').forEach(rowEl => {
      rowEl.addEventListener('click', () => {
        const k = rowEl.dataset.bakerKey;
        if (state.expandedBakerProducts.has(k)) state.expandedBakerProducts.delete(k);
        else state.expandedBakerProducts.add(k);
        renderBakerMode(orders);
      });
    });
  }

  // =========================================================
  // TAB 3: MANAGE PRODUCTS (ADD, SEARCH, DELETE)
  // =========================================================
  function renderProductsTab() {
    // Render Category Filter Pills
    const pillsEl = document.getElementById('product-cat-pills');
    const cats = ['All', ...Array.from(new Set(state.products.map(p => p.category))).sort()];
    if (!cats.includes(state.productsCategory)) state.productsCategory = 'All';

    pillsEl.innerHTML = cats.map(c => `
      <button type="button" class="pill-btn ${state.productsCategory === c ? 'active' : ''}" data-cat="${escapeHtml(c)}">
        ${escapeHtml(c)}
      </button>
    `).join('');

    pillsEl.querySelectorAll('.pill-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        state.productsCategory = btn.dataset.cat;
        renderProductsTab();
      });
    });

    // Filter Products
    const q = state.productsSearch.trim().toLowerCase();
    document.getElementById('btn-clear-prod-search').classList.toggle('hidden', !q);

    const filtered = state.products.filter(p => {
      const catOk = state.productsCategory === 'All' || p.category === state.productsCategory;
      const qOk = !q || p.name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q);
      return catOk && qOk;
    });

    document.getElementById('products-count-label').textContent =
      `CATALOG ITEMS (${filtered.length} OF ${state.products.length})`;

    const listEl = document.getElementById('products-catalog-list');
    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="empty-state">No products match your search. Use "Add New Product" above to create it.</div>`;
      return;
    }

    const allCatOptions = ['Bread', 'Rolls', 'Hot Products', 'Savoury', 'Sweet', 'Drinks', 'Coffee & Hot Drinks', 'Mini', 'Sandwiches', 'Seasonal', 'Vegan', 'Other'];

    listEl.innerHTML = filtered.map(p => {
      if (state.editingProductName === p.name) {
        const optsHtml = allCatOptions.map(c =>
          `<option value="${escapeHtml(c)}" ${p.category === c ? 'selected' : ''}>${escapeHtml(c)}</option>`
        ).join('');
        return `
          <div class="catalog-item">
            <div class="catalog-edit-box">
              <div class="catalog-edit-inputs">
                <input type="text" class="edit-prod-name" value="${escapeHtml(p.name)}" />
                <select class="edit-prod-cat">${optsHtml}</select>
              </div>
              <div class="catalog-edit-btns">
                <button type="button" class="btn-mini-cancel" data-cancel-edit>Cancel</button>
                <button type="button" class="btn-mini-save" data-save-edit="${escapeHtml(p.name)}">Save</button>
              </div>
            </div>
          </div>
        `;
      }
      return `
        <div class="catalog-item">
          <div>
            <div class="catalog-item-name">${escapeHtml(p.name)}</div>
            <div class="catalog-item-cat">${escapeHtml(p.category)}</div>
          </div>
          <div class="catalog-item-actions">
            <button type="button" class="btn-edit" data-edit-prod="${escapeHtml(p.name)}" aria-label="Edit ${escapeHtml(p.name)}">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>
              </svg>
            </button>
            <button type="button" class="btn-trash" data-del-prod="${escapeHtml(p.name)}" aria-label="Delete ${escapeHtml(p.name)}">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>
              </svg>
            </button>
          </div>
        </div>
      `;
    }).join('');

    listEl.querySelectorAll('[data-edit-prod]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.editingProductName = btn.dataset.editProd;
        renderProductsTab();
        const inp = listEl.querySelector('.edit-prod-name');
        if (inp) { inp.focus(); inp.select(); }
      });
    });

    listEl.querySelectorAll('[data-cancel-edit]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.editingProductName = null;
        renderProductsTab();
      });
    });

    listEl.querySelectorAll('[data-save-edit]').forEach(btn => {
      btn.addEventListener('click', () => {
        const oldName = btn.dataset.saveEdit;
        const box = btn.closest('.catalog-edit-box');
        const newName = box.querySelector('.edit-prod-name').value.trim();
        const newCat = box.querySelector('.edit-prod-cat').value;
        if (!newName) {
          box.querySelector('.edit-prod-name').classList.add('invalid');
          return;
        }
        const dup = state.products.some(
          p => p.name !== oldName && p.name.toLowerCase() === newName.toLowerCase()
        );
        if (dup) {
          showToast(`"${newName}" already exists.`);
          return;
        }
        const target = state.products.find(p => p.name === oldName);
        if (target) {
          target.name = newName;
          target.category = newCat;
          state.editingProductName = null;
          persistProducts(true);
          renderProductsTab();
          showToast(`Updated "${newName}"`);
        }
      });
    });

    listEl.querySelectorAll('[data-del-prod]').forEach(btn => {
      btn.addEventListener('click', () => {
        const name = btn.dataset.delProd;
        if (confirm(`Remove "${name}" from the product catalog?`)) {
          state.products = state.products.filter(p => p.name !== name);
          if (state.editingProductName === name) state.editingProductName = null;
          persistProducts(true);
          renderProductsTab();
          showToast(`Removed "${name}"`);
        }
      });
    });
  }

  function handleAddProduct() {
    const nameEl = document.getElementById('new-product-name');
    const catEl = document.getElementById('new-product-category');
    const name = nameEl.value.trim();
    const category = catEl.value;

    if (!name) {
      nameEl.classList.add('invalid');
      nameEl.focus();
      return;
    }
    nameEl.classList.remove('invalid');

    if (state.products.some(p => p.name.toLowerCase() === name.toLowerCase())) {
      showToast(`"${name}" is already in the catalog.`);
      return;
    }

    state.products.unshift({ name, category });
    persistProducts(true);
    nameEl.value = '';
    state.productsCategory = 'All';
    renderProductsTab();
    showToast(`Added "${name}" (${category})`);
  }

  // =========================================================
  // TAB 4: EXCEL DATABASE SYNC & PRINT DAILY SHEET
  // =========================================================
  function renderDbTab() {
    const totalOrders = state.orders.length;
    const totalLines = state.orders.reduce((sum, o) => sum + (o.items ? o.items.length : 0), 0);

    document.getElementById('stat-total-orders').textContent = String(totalOrders);
    document.getElementById('stat-total-items').textContent = String(totalLines);
    document.getElementById('stat-next-id').textContent = getNextOrderNo();

    const banner = document.getElementById('sync-banner');
    const title = document.getElementById('sync-banner-title');
    const desc = document.getElementById('sync-banner-desc');

    if (state.unsavedCount > 0) {
      banner.className = 'sync-banner unsaved';
      title.textContent = 'Sync Reminder';
      desc.textContent = `${state.unsavedCount} new ${state.unsavedCount === 1 ? 'change' : 'changes'} on this phone since last export. Export now to update orders_database.xlsx.`;
    } else {
      banner.className = 'sync-banner synced';
      title.textContent = 'Database Synced';
      desc.textContent = 'All orders and products are up to date.';
    }

    // Print Date & Button Label (if present)
    const printDateEl = document.getElementById('print-date-picker');
    if (printDateEl) {
      if (!printDateEl.value) printDateEl.value = state.selectedDate;
      const pmStaff = document.getElementById('print-mode-staff');
      const pmBaker = document.getElementById('print-mode-baker');
      const pLbl = document.getElementById('btn-print-label');
      if (pmStaff) pmStaff.classList.toggle('active', state.printMode === 'staff');
      if (pmBaker) pmBaker.classList.toggle('active', state.printMode === 'baker');
      if (pLbl) {
        const modeLabel = state.printMode === 'staff' ? 'Staff View' : 'Baker View';
        pLbl.textContent = `Print ${modeLabel} (${formatShortDate(printDateEl.value)})`;
      }
    }
  }

  async function handleExportExcel() {
    if (typeof XLSX === 'undefined') {
      showToast('Excel library not loaded. Check internet connection.');
      return;
    }

    const wb = XLSX.utils.book_new();

    // Sheet 1: Orders
    const ordersRows = state.orders.map(o => ({
      Order_No: o.orderNo,
      Delivery_Date: o.deliveryDate,
      Delivery_Time: o.deliveryTime,
      Customer_Name: o.customerName,
      Phone: String(o.phone || ''),
      Taken_By: o.takenBy,
      Order_Total: Number(o.orderTotal) || 0,
      Discount: o.discount || '',
      Payment_Status: o.paid ? 'Paid' : 'Not Paid',
      Picking_Status: isOrderReady(o) ? 'Ready' : (isOrderInPicking(o) ? 'Picking' : 'Pending'),
      Early_Approved: o.earlyApproved ? 'Yes' : 'No',
      Notes: o.notes || '',
      Total_Qty: Number(o.totalQty) || 0,
      Created_At: o.createdAt || '',
    }));
    const wsOrders = XLSX.utils.json_to_sheet(ordersRows, {
      header: ['Order_No', 'Delivery_Date', 'Delivery_Time', 'Customer_Name', 'Phone', 'Taken_By', 'Order_Total', 'Discount', 'Payment_Status', 'Picking_Status', 'Early_Approved', 'Notes', 'Total_Qty', 'Created_At'],
    });
    wsOrders['!cols'] = [
      { wch: 12 }, { wch: 14 }, { wch: 13 }, { wch: 22 },
      { wch: 16 }, { wch: 14 }, { wch: 11 }, { wch: 12 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 28 }, { wch: 10 }, { wch: 18 },
    ];
    XLSX.utils.book_append_sheet(wb, wsOrders, 'Orders');

    // Sheet 2: Order_Items
    const itemRows = [];
    for (const o of state.orders) {
      (o.items || []).forEach((it, idx) => {
        itemRows.push({
          Order_No: o.orderNo,
          Line_No: it.lineNo || idx + 1,
          Quantity: Number(it.quantity) || 0,
          Unit: it.unit || 'Each',
          Product_Name: it.productName,
          Option: it.option || '',
          Category: it.category || findProductCategory(it.productName),
          Picked: it.picked ? 'Yes' : 'No',
        });
      });
    }
    const wsItems = XLSX.utils.json_to_sheet(itemRows, {
      header: ['Order_No', 'Line_No', 'Quantity', 'Unit', 'Product_Name', 'Option', 'Category', 'Picked'],
    });
    wsItems['!cols'] = [{ wch: 12 }, { wch: 9 }, { wch: 10 }, { wch: 10 }, { wch: 30 }, { wch: 14 }, { wch: 16 }, { wch: 9 }];
    XLSX.utils.book_append_sheet(wb, wsItems, 'Order_Items');

    // Sheet 3: Products
    const prodRows = state.products.map(p => ({
      Product_Name: p.name,
      Category: p.category,
    }));
    const wsProds = XLSX.utils.json_to_sheet(prodRows, { header: ['Product_Name', 'Category'] });
    wsProds['!cols'] = [{ wch: 34 }, { wch: 16 }];
    XLSX.utils.book_append_sheet(wb, wsProds, 'Products');

    const fileName = `orders_database_${getTodayISO(0)}.xlsx`;
    const mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

    // 1. Native Android APK (Capacitor): save directly to Downloads/ + open Android Share Sheet
    const nativeExport =
      window.Capacitor &&
      typeof window.Capacitor.isNativePlatform === 'function' &&
      window.Capacitor.isNativePlatform() &&
      window.Capacitor.Plugins &&
      window.Capacitor.Plugins.NativeFileExport;

    if (nativeExport) {
      try {
        const base64 = XLSX.write(wb, { bookType: 'xlsx', type: 'base64' });
        const res = await nativeExport.saveAndShareFile({
          fileName,
          mimeType,
          base64,
          title: "Brumby's Bakery Orders Database",
          share: true,
        });
        markSynced();
        showToast(`Saved to ${(res && res.savedLocation) || 'Downloads/' + fileName}`);
        return;
      } catch (err) {
        showToast(`Export failed: ${(err && err.message) || err}`);
        return;
      }
    }

    const wbOut = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    const blob = new Blob([wbOut], { type: mimeType });

    // 2. Prefer native Mobile Share Sheet if available (Web browsers)
    if (navigator.canShare) {
      try {
        const file = new File([blob], fileName, { type: blob.type });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({
            files: [file],
            title: "Brumby's Bakery Orders Database",
          });
          markSynced();
          showToast(`Shared ${fileName}`);
          return;
        }
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }

    // 3. Standard browser download fallback
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    markSynced();
    showToast(`Exported ${fileName}`);
  }

  async function handleFullBackupJson() {
    const payload = {
      app: 'brumbys-pakenham-daily-order',
      version: '1.6.1',
      exportedAt: new Date().toISOString(),
      orders: state.orders,
      products: state.products,
      nextOrderSeq: state.nextOrderSeq,
      alarmEnabled: window.OrderAlarm ? window.OrderAlarm.isEnabled() : true,
    };
    const jsonStr = JSON.stringify(payload, null, 2);
    const fileName = `brumbys_full_backup_${getTodayISO(0)}.json`;

    const nativeExport =
      window.Capacitor &&
      typeof window.Capacitor.isNativePlatform === 'function' &&
      window.Capacitor.isNativePlatform() &&
      window.Capacitor.Plugins &&
      window.Capacitor.Plugins.NativeFileExport;

    if (nativeExport) {
      try {
        const base64 = btoa(unescape(encodeURIComponent(jsonStr)));
        const res = await nativeExport.saveAndShareFile({
          fileName,
          mimeType: 'application/json',
          base64,
          title: "Brumby's Orders Full Backup",
          share: true,
        });
        showToast(`Backup saved to ${(res && res.savedLocation) || 'Downloads/' + fileName}`);
        return;
      } catch (err) {
        showToast(`Backup failed: ${(err && err.message) || err}`);
        return;
      }
    }

    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast(`Saved ${fileName}`);
  }

  function handleRestoreBackupJson(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const data = JSON.parse(String(ev.target.result || '{}'));
        if (!Array.isArray(data.orders)) {
          showToast('Invalid backup file (missing orders array).');
          return;
        }
        const ok = window.confirm(
          `Restore full backup (${data.orders.length} orders, ${(data.products || []).length} products)? This will replace current orders on this device.`
        );
        if (!ok) return;

        state.orders = data.orders;
        if (Array.isArray(data.products) && data.products.length > 0) {
          state.products = data.products;
        }
        if (typeof data.nextOrderSeq === 'number' && data.nextOrderSeq > 0) {
          state.nextOrderSeq = data.nextOrderSeq;
        }
        persistOrders(false);
        persistProducts(false);
        if (window.OrderAlarm && typeof data.alarmEnabled === 'boolean') {
          window.OrderAlarm.setEnabled(data.alarmEnabled);
        }
        renderOrdersTab();
        renderProductsTab();
        renderDbTab();
        renderHomeOrdersBanner();
        showToast(`Restored ${state.orders.length} order(s) from backup!`);
      } catch (err) {
        showToast(`Restore failed: ${(err && err.message) || 'Invalid JSON'}`);
      }
    };
    reader.readAsText(file);
  }

  function handleImportExcel(file) {
    if (!file) return;
    if (typeof XLSX === 'undefined') {
      showToast('Excel library not loaded.');
      return;
    }

    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const data = new Uint8Array(ev.target.result);
        const wb = XLSX.read(data, { type: 'array' });

        const ordersSheet = wb.Sheets['Orders'];
        const itemsSheet = wb.Sheets['Order_Items'];
        if (!ordersSheet) {
          showToast('Invalid file: missing "Orders" sheet.');
          return;
        }

        const rawOrders = XLSX.utils.sheet_to_json(ordersSheet, { defval: '' });
        const rawItems = itemsSheet ? XLSX.utils.sheet_to_json(itemsSheet, { defval: '' }) : [];

        const itemsByOrder = new Map();
        for (const r of rawItems) {
          const id = String(r.Order_No || '').trim();
          if (!id) continue;
          if (!itemsByOrder.has(id)) itemsByOrder.set(id, []);
          itemsByOrder.get(id).push({
            lineNo: Number(r.Line_No) || itemsByOrder.get(id).length + 1,
            quantity: Number(r.Quantity) || 0,
            unit: String(r.Unit || 'Each').trim() || 'Each',
            productName: String(r.Product_Name || '').trim(),
            option: String(r.Option || '').trim(),
            category: String(r.Category || '').trim() || 'Other',
            picked: String(r.Picked || '').toLowerCase() === 'yes',
          });
        }

        const importedOrders = rawOrders
          .filter(r => String(r.Order_No || '').trim())
          .map(r => {
            const id = String(r.Order_No).trim();
            const items = itemsByOrder.get(id) || [];
            const calcQty = items.reduce((s, i) => s + i.quantity, 0);
            const pickSt = String(r.Picking_Status || '').toLowerCase();
            return {
              orderNo: id,
              deliveryDate: String(r.Delivery_Date || '').trim(),
              deliveryTime: String(r.Delivery_Time || '').trim(),
              customerName: String(r.Customer_Name || '').trim(),
              phone: String(r.Phone || '').trim(),
              takenBy: String(r.Taken_By || '').trim(),
              orderTotal: Number(r.Order_Total) || 0,
              discount: String(r.Discount || '').trim(),
              paid: String(r.Payment_Status || '').toLowerCase() === 'paid',
              earlyApproved: String(r.Early_Approved || '').toLowerCase() === 'yes',
              inPicking: pickSt === 'picking',
              notes: String(r.Notes || '').trim(),
              totalQty: Number(r.Total_Qty) || calcQty,
              createdAt: String(r.Created_At || '').trim(),
              items,
            };
          });

        state.orders = importedOrders;
        persistOrders(false);

        // Optional Products sheet
        const prodsSheet = wb.Sheets['Products'];
        if (prodsSheet) {
          const rawProds = XLSX.utils.sheet_to_json(prodsSheet, { defval: '' });
          const importedProds = rawProds
            .filter(r => String(r.Product_Name || '').trim())
            .map(r => ({
              name: String(r.Product_Name).trim(),
              category: String(r.Category || 'Other').trim(),
            }));
          if (importedProds.length > 0) {
            state.products = importedProds;
            persistProducts(false);
          }
        }

        markSynced();
        if (importedOrders.length > 0 && importedOrders[0].deliveryDate) {
          state.selectedDate = importedOrders[0].deliveryDate;
          const pEl = document.getElementById('print-date-picker');
          if (pEl) pEl.value = state.selectedDate;
        }
        renderDbTab();
        showToast(`Imported ${importedOrders.length} orders from Excel!`);
      } catch (err) {
        console.error(err);
        showToast('Could not read Excel file.');
      }
    };
    reader.readAsArrayBuffer(file);
  }

  function handlePrintDailySheet() {
    const printDate = document.getElementById('print-date-picker').value || state.selectedDate;
    const dayOrders = getFilteredOrdersForDate(printDate);
    const printArea = document.getElementById('print-sheet-area');

    if (dayOrders.length === 0) {
      showToast(`No orders on ${formatDisplayDate(printDate)} to print.`);
      return;
    }

    const modeTitle = state.printMode === 'staff' ? 'Staff Daily Order Schedule (Hourly)' : 'Baker Daily Production Sheet (Before / After 11:00 AM)';
    let html = `
      <div class="print-header">
        <div>
          <div style="font-size:11px;font-weight:700;color:#436026;letter-spacing:0.06em;">BRUMBY'S BAKERY</div>
          <h1>${escapeHtml(modeTitle)}</h1>
        </div>
        <div class="print-meta">
          <div><strong>Date:</strong> ${escapeHtml(formatDisplayDate(printDate))}</div>
          <div><strong>Orders:</strong> ${dayOrders.length} &nbsp;|&nbsp; <strong>Printed:</strong> ${escapeHtml(nowTimestamp())}</div>
        </div>
      </div>
    `;

    if (state.printMode === 'staff') {
      const groups = new Map();
      for (const o of dayOrders) {
        const key = (o.deliveryTime || '99:99').slice(0, 2);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(o);
      }

      for (const [, list] of groups.entries()) {
        html += `<div class="print-hour-title">${escapeHtml(getHourBucketLabel(list[0].deliveryTime))} (${list.length} ${list.length === 1 ? 'order' : 'orders'})</div>`;
        html += `
          <table class="print-table">
            <thead>
              <tr>
                <th style="width:92px">Order No</th>
                <th style="width:76px">Time</th>
                <th style="width:155px">Customer &amp; Phone</th>
                <th>Items</th>
                <th style="width:85px">Taken By</th>
              </tr>
            </thead>
            <tbody>
        `;
        for (const o of list) {
          const itemStr = (o.items || [])
            .map(i => `<div><strong>${i.quantity}×</strong> ${escapeHtml(formatItemDisplay(i))}</div>`)
            .join('');
          const noteStr = o.notes ? `<div style="margin-top:4px;font-style:italic;color:#555;">Note: ${escapeHtml(o.notes)}</div>` : '';
          html += `
            <tr>
              <td><strong>${escapeHtml(o.orderNo)}</strong></td>
              <td>${escapeHtml(formatTime12h(o.deliveryTime))}</td>
              <td><strong>${escapeHtml(o.customerName)}</strong><br/>${escapeHtml(o.phone)}</td>
              <td>${itemStr}${noteStr}</td>
              <td>${escapeHtml(o.takenBy)}</td>
            </tr>
          `;
        }
        html += `</tbody></table>`;
      }
    } else {
      const summary = computeBakerSummary(dayOrders);
      html += `
        <div style="display:flex;gap:16px;margin-bottom:14px;font-size:13px;">
          <div style="flex:1;border:1.5px solid #C98A1E;padding:8px 12px;border-radius:6px;">
            <strong style="color:#C98A1E;">BEFORE 11:00 AM:</strong> ${summary.beforeQty} items (${summary.beforeOrders} orders)
          </div>
          <div style="flex:1;border:1.5px solid #436026;padding:8px 12px;border-radius:6px;">
            <strong style="color:#436026;">AFTER 11:00 AM:</strong> ${summary.afterQty} items (${summary.afterOrders} orders)
          </div>
        </div>
        <table class="print-table">
          <thead>
            <tr>
              <th>Product Name</th>
              <th style="width:110px">Category</th>
              <th class="num" style="width:90px">Before 11 AM</th>
              <th class="num" style="width:90px">After 11 AM</th>
              <th class="num" style="width:80px">Total</th>
              <th style="width:180px">Order Refs</th>
            </tr>
          </thead>
          <tbody>
      `;
      for (const r of summary.rows) {
        const refs = r.orderRefs.map(ref => `${ref.orderNo} (${ref.qty})`).join(', ');
        html += `
          <tr>
            <td><strong>${escapeHtml(r.name)}</strong></td>
            <td>${escapeHtml(r.category)}</td>
            <td class="num">${r.before || '—'}</td>
            <td class="num">${r.after || '—'}</td>
            <td class="num">${r.total}</td>
            <td style="font-size:11px;">${escapeHtml(refs)}</td>
          </tr>
        `;
      }
      html += `</tbody></table>`;
    }

    printArea.innerHTML = html;
    window.print();
  }

  function loadDemoOrders() {
    const targetDate = getTodayISO(0);
    state.orders = [
      {
        orderNo: 'ORD-0001', deliveryDate: targetDate, deliveryTime: '07:30',
        customerName: 'Sarah Mitchell', phone: '0412 345 678', takenBy: 'Jane',
        orderTotal: 24.50, paid: true, earlyApproved: true, inPicking: false,
        notes: 'Thick sliced loaves please', totalQty: 5, createdAt: nowTimestamp(),
        items: [
          { lineNo: 1, quantity: 2, productName: 'White Sandwich Loaf', category: 'Bread', picked: false },
          { lineNo: 2, quantity: 1, productName: 'Sourdough Loaf', category: 'Bread', picked: false },
          { lineNo: 3, quantity: 2, productName: 'Finger Buns (4 Pack)', category: 'Sweet', picked: false },
        ],
      },
      {
        orderNo: 'ORD-0002', deliveryDate: targetDate, deliveryTime: '08:15',
        customerName: 'David Chen', phone: '0423 987 654', takenBy: 'Elizabeth',
        orderTotal: 42.00, paid: true, earlyApproved: true, inPicking: false,
        notes: 'Warm pies in separate bags', totalQty: 10, createdAt: nowTimestamp(),
        items: [
          { lineNo: 1, quantity: 4, productName: 'Beef Pie', category: 'Hot Products', picked: false },
          { lineNo: 2, quantity: 4, productName: 'Traditional Sausage Roll', category: 'Hot Products', picked: false },
          { lineNo: 3, quantity: 2, productName: 'Cheese & Bacon Roll', category: 'Rolls', picked: false },
        ],
      },
      {
        orderNo: 'ORD-0003', deliveryDate: targetDate, deliveryTime: '09:30',
        customerName: 'Local Cafe (Mark)', phone: '0431 555 210', takenBy: 'Stella',
        orderTotal: 78.00, paid: true, earlyApproved: false, inPicking: false,
        notes: 'Regular morning wholesale order', totalQty: 18, createdAt: nowTimestamp(),
        items: [
          { lineNo: 1, quantity: 6, productName: 'Sourdough Loaf', category: 'Bread', picked: false },
          { lineNo: 2, quantity: 6, productName: 'White Sandwich Loaf', category: 'Bread', picked: false },
          { lineNo: 3, quantity: 6, productName: 'Multigrain Sandwich Loaf', category: 'Bread', picked: false },
        ],
      },
      {
        orderNo: 'ORD-0004', deliveryDate: targetDate, deliveryTime: '11:30',
        customerName: 'Jessica Taylor', phone: '0408 221 900', takenBy: 'Jane',
        orderTotal: 28.50, paid: false, earlyApproved: false, inPicking: false,
        notes: 'Office lunch pickup', totalQty: 14, createdAt: nowTimestamp(),
        items: [
          { lineNo: 1, quantity: 6, productName: 'Beef Pie', category: 'Hot Products', picked: false },
          { lineNo: 2, quantity: 4, productName: 'Spinach & Feta Roll', category: 'Savoury', picked: false },
          { lineNo: 3, quantity: 4, productName: 'Cheese & Bacon Roll', category: 'Rolls', picked: false },
        ],
      },
      {
        orderNo: 'ORD-0005', deliveryDate: targetDate, deliveryTime: '14:00',
        customerName: 'Michael Nguyen', phone: '0419 778 334', takenBy: 'Aimi',
        orderTotal: 36.00, paid: true, earlyApproved: false, inPicking: false,
        notes: 'Birthday afternoon tea', totalQty: 10, createdAt: nowTimestamp(),
        items: [
          { lineNo: 1, quantity: 4, productName: 'Lamingtons (4 Pack)', category: 'Sweet', picked: false },
          { lineNo: 2, quantity: 4, productName: 'Cinnamon Donuts (4 Pack)', category: 'Sweet', picked: false },
          { lineNo: 3, quantity: 2, productName: 'Finger Buns (4 Pack)', category: 'Sweet', picked: false },
        ],
      },
    ];
    state.selectedDate = targetDate;
    const pEl = document.getElementById('print-date-picker');
    if (pEl) pEl.value = targetDate;
    persistOrders(true);
    renderDbTab();
    showToast('Loaded 5 demo orders for Today!');
  }

  // =========================================================
  // Event Wiring & Bootstrap
  // =========================================================
  function init() {
    loadState();

    // Default form values
    document.getElementById('delivery-date').value = getTodayISO(0);
    setNewOrderTimeUI('09:00');
    document.getElementById('orders-date-picker').value = state.selectedDate;
    const printDateInit = document.getElementById('print-date-picker');
    if (printDateInit) printDateInit.value = state.selectedDate;

    initStaffPinInput();
    resetOrderRows();
    updateHeaderAndBadges();

    // Bottom Navigation
    document.querySelectorAll('.nav-btn').forEach(btn => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Tab 1: New Order events
    const deliveryHourSel = document.getElementById('delivery-hour');
    const deliveryMinSel = document.getElementById('delivery-min');
    const syncNewTimeHidden = () => {
      const h = deliveryHourSel ? deliveryHourSel.value : '09';
      const m = deliveryMinSel ? deliveryMinSel.value : '00';
      document.getElementById('delivery-time').value = `${h}:${m}`;
    };
    if (deliveryHourSel) deliveryHourSel.addEventListener('change', syncNewTimeHidden);
    if (deliveryMinSel) deliveryMinSel.addEventListener('change', syncNewTimeHidden);

    const payCycleBtn = document.getElementById('btn-pay-status');
    if (payCycleBtn) {
      payCycleBtn.addEventListener('click', () => {
        // 1st tap -> Paid, 2nd tap -> Not Paid, then cycles Paid <-> Not Paid
        setNewOrderPaidUI(state.newOrderPaid === true ? false : true);
      });
    }

    document.getElementById('modal-backdrop').addEventListener('click', (e) => {
      if (e.target.id === 'modal-backdrop') closeModal();
    });

    document.querySelectorAll('#staff-subtabs [data-subtab]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.staffSubTab = btn.dataset.subtab;
        renderOrdersTab();
      });
    });

    const unpaidFilterBtn = document.getElementById('btn-filter-unpaid');
    if (unpaidFilterBtn) {
      unpaidFilterBtn.addEventListener('click', () => {
        state.unpaidOnly = !state.unpaidOnly;
        renderOrdersTab();
      });
    }

    const delDateInput = document.getElementById('delivery-date');
    if (delDateInput) {
      delDateInput.addEventListener('change', updateClosedDateInlineWarn);
      updateClosedDateInlineWarn();
    }

    initClosedDatesManager();

    document.getElementById('btn-add-item').addEventListener('click', () => {
      const list = document.getElementById('order-items-list');
      const newRow = createOrderItemRow();
      list.appendChild(newRow);
      newRow.querySelector('.item-prod-input').focus();
    });

    document.getElementById('order-form').addEventListener('submit', handleSaveOrder);
    document.getElementById('btn-reset-form').addEventListener('click', () => {
      document.getElementById('cust-name').value = '';
      document.getElementById('cust-phone').value = '';
      const discReset = document.getElementById('order-discount');
      if (discReset) discReset.value = '';
      document.getElementById('order-notes').value = '';
      setNewOrderPaidUI(null);
      document.getElementById('form-error').classList.add('hidden');
      resetOrderRows();
      showToast('Form cleared');
    });

    // Tab 2: View Orders events
    document.getElementById('orders-date-picker').addEventListener('change', (e) => {
      if (e.target.value) {
        state.selectedDate = e.target.value;
        renderOrdersTab();
      }
    });
    document.getElementById('btn-prev-day').addEventListener('click', () => {
      state.selectedDate = shiftISO(state.selectedDate, -1);
      renderOrdersTab();
    });
    document.getElementById('btn-next-day').addEventListener('click', () => {
      state.selectedDate = shiftISO(state.selectedDate, 1);
      renderOrdersTab();
    });
    document.getElementById('btn-date-today').addEventListener('click', () => {
      state.selectedDate = getTodayISO(0);
      renderOrdersTab();
    });
    document.getElementById('btn-date-tomorrow').addEventListener('click', () => {
      state.selectedDate = getTodayISO(1);
      renderOrdersTab();
    });
    document.getElementById('orders-search').addEventListener('input', (e) => {
      state.ordersSearch = e.target.value;
      renderOrdersTab();
    });

    document.querySelectorAll('[data-mode]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.ordersMode = btn.dataset.mode;
        renderOrdersTab();
      });
    });

    document.querySelectorAll('#baker-filter-pills .pill-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        state.bakerFilter = btn.dataset.bakerFilter;
        renderOrdersTab();
      });
    });

    // Tab 3: Products events
    document.getElementById('btn-add-product').addEventListener('click', handleAddProduct);
    document.getElementById('new-product-name').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleAddProduct();
      }
    });
    document.getElementById('products-search').addEventListener('input', (e) => {
      state.productsSearch = e.target.value;
      renderProductsTab();
    });
    document.getElementById('btn-clear-prod-search').addEventListener('click', () => {
      state.productsSearch = '';
      document.getElementById('products-search').value = '';
      renderProductsTab();
    });
    document.getElementById('btn-reset-products').addEventListener('click', () => {
      if (confirm('Restore the default Brumby\'s Bakery product catalog?')) {
        state.products = Array.isArray(window.DEFAULT_BRUMBYS_PRODUCTS)
          ? window.DEFAULT_BRUMBYS_PRODUCTS.map(p => ({ ...p }))
          : [];
        persistProducts(true);
        renderProductsTab();
        showToast(`Restored ${state.products.length} default products`);
      }
    });

    // Tab 4: Excel DB & Print events
    document.getElementById('btn-export-excel').addEventListener('click', handleExportExcel);
    document.getElementById('btn-import-excel').addEventListener('click', () => {
      document.getElementById('excel-file-input').click();
    });
    document.getElementById('excel-file-input').addEventListener('change', (e) => {
      handleImportExcel(e.target.files[0]);
      e.target.value = '';
    });
    const btnBackupJson = document.getElementById('btn-backup-json');
    if (btnBackupJson) btnBackupJson.addEventListener('click', handleFullBackupJson);
    const btnRestoreJson = document.getElementById('btn-restore-json');
    const jsonBackupInput = document.getElementById('json-backup-input');
    if (btnRestoreJson && jsonBackupInput) {
      btnRestoreJson.addEventListener('click', () => jsonBackupInput.click());
      jsonBackupInput.addEventListener('change', (e) => {
        const f = e.target.files && e.target.files[0];
        if (f) handleRestoreBackupJson(f);
        e.target.value = '';
      });
    }
    document.getElementById('btn-load-demo').addEventListener('click', loadDemoOrders);
    document.getElementById('btn-clear-orders').addEventListener('click', () => {
      if (confirm('Clear ALL orders stored on this phone? Make sure you exported Excel first!')) {
        state.orders = [];
        persistOrders(false);
        markSynced();
        showToast('All orders cleared');
      }
    });

    const printDatePicker = document.getElementById('print-date-picker');
    if (printDatePicker) printDatePicker.addEventListener('change', renderDbTab);
    document.querySelectorAll('[data-print-mode]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.printMode = btn.dataset.printMode;
        renderDbTab();
      });
    });
    const btnPrintSheet = document.getElementById('btn-print-sheet');
    if (btnPrintSheet) btnPrintSheet.addEventListener('click', handlePrintDailySheet);
    const btnBatchDb = document.getElementById('btn-batch-labels');
    if (btnBatchDb) btnBatchDb.addEventListener('click', () => handleBatchPrintLabels());
    document.getElementById('btn-orders-batch-labels').addEventListener('click', () => handleBatchPrintLabels(state.selectedDate));

    // (QR deep-link now runs right after initDriveSyncUI so DriveSync is ready)

    // Daily Order Alarm Engine (04:10 AM & 07:10 AM)
    const bellBtn = document.getElementById('btn-alarm-bell');
    if (window.OrderAlarm) {
      window.OrderAlarm.init({
        getOrdersForDate: (iso) => getFilteredOrdersForDate(iso),
        getAllOrderDates: () => Array.from(new Set(state.orders.map(o => o.deliveryDate).filter(Boolean))),
        onStatusChange: () => {
          updateAlarmBellUI();
          renderHomeOrdersBanner();
        },
      });
      updateAlarmBellUI();
      if (bellBtn) bellBtn.addEventListener('click', openAlarmSettingsModal);
    }

    // Google Drive Auto-Sync Engine (must init BEFORE QR deep-link so scanned QR can auto-pull from Drive!)
    initDriveSyncUI();
    renderHomeOrdersBanner();

    // Handle QR Code deep-link (?order=ORD-xxxx) on startup
    handleUrlOrderDeepLink();
  }

  function normalizeRemoteDateISO(val) {
    const s = String(val || '').trim();
    if (!s) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const dt = new Date(s);
    if (!isNaN(dt.getTime())) {
      return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    }
    return s;
  }

  function normalizeRemoteTimeHHMM(val) {
    const s = String(val || '').trim();
    if (!s) return '09:00';
    if (/^\d{1,2}:\d{2}$/.test(s)) {
      const [h, m] = s.split(':');
      return `${String(parseInt(h, 10)).padStart(2, '0')}:${m}`;
    }
    const timeMatch = /\b(\d{1,2}):(\d{2})(?::\d{2})?\b/.exec(s);
    if (timeMatch) {
      return `${String(parseInt(timeMatch[1], 10)).padStart(2, '0')}:${timeMatch[2]}`;
    }
    const dt = new Date(s);
    if (!isNaN(dt.getTime())) {
      return `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
    }
    return s;
  }

  function normalizeRemotePhone(val) {
    const s = String(val || '').trim();
    // Restore leading 0 if Google Sheets stripped it from a 9-digit AU number (e.g. 405040866 -> 0405040866)
    if (/^[23478]\d{8}$/.test(s)) return '0' + s;
    return s;
  }

  function renderClosedDatesManager() {
    const listEl = document.getElementById('closed-dates-list');
    const countEl = document.getElementById('closed-dates-count');
    if (countEl) countEl.textContent = String((state.closedDates || []).length);
    if (!listEl) return;

    const sorted = [...(state.closedDates || [])].sort((a, b) => String(a.date).localeCompare(String(b.date)));
    if (sorted.length === 0) {
      listEl.innerHTML = `<div style="font-size:12px;color:var(--text-muted);">No closed dates configured.</div>`;
      return;
    }
    listEl.innerHTML = sorted.map(c => `
      <div class="closed-date-item">
        <span>${escapeHtml(formatDisplayDate(c.date))} (${escapeHtml(c.date)})${c.label ? ' — ' + escapeHtml(c.label) : ''}</span>
        <button type="button" class="closed-date-del" data-del-closed="${escapeHtml(c.date)}" aria-label="Remove closed date">×</button>
      </div>
    `).join('');

    listEl.querySelectorAll('[data-del-closed]').forEach(btn => {
      btn.addEventListener('click', () => {
        const dt = btn.dataset.delClosed;
        state.closedDates = (state.closedDates || []).filter(c => c.date !== dt);
        persistClosedDates();
        renderClosedDatesManager();
        updateClosedDateInlineWarn();
        showToast(`Removed closed date ${dt}`);
      });
    });
  }

  function initClosedDatesManager() {
    renderClosedDatesManager();
    const addBtn = document.getElementById('btn-add-closed-date');
    const dateIn = document.getElementById('new-closed-date');
    const lblIn = document.getElementById('new-closed-label');
    if (addBtn && dateIn) {
      addBtn.addEventListener('click', () => {
        const d = (dateIn.value || '').trim();
        if (!d) {
          showToast('Please pick a date first.');
          return;
        }
        const label = (lblIn ? lblIn.value.trim() : '') || 'Store Closed';
        if ((state.closedDates || []).some(c => c.date === d)) {
          showToast(`${d} is already in Closed Dates.`);
          return;
        }
        state.closedDates.push({ date: d, label });
        persistClosedDates();
        dateIn.value = '';
        if (lblIn) lblIn.value = '';
        renderClosedDatesManager();
        updateClosedDateInlineWarn();
        showToast(`Added closed date ${d}`);
      });
    }
  }

  function parseTimestampMs(val) {
    if (!val) return 0;
    const s = String(val).trim();
    const t = Date.parse(s);
    return isNaN(t) ? 0 : t;
  }

  function normalizeRemoteTimestamp(val) {
    const s = String(val || '').trim();
    if (!s) return '';
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return s;
    const t = Date.parse(s);
    if (!isNaN(t)) return new Date(t).toISOString();
    return s;
  }

  function normalizeRemoteOrder(ro) {
    if (!ro || typeof ro !== 'object') return ro;
    return {
      ...ro,
      deliveryDate: normalizeRemoteDateISO(ro.deliveryDate),
      deliveryTime: normalizeRemoteTimeHHMM(ro.deliveryTime),
      phone: normalizeRemotePhone(ro.phone),
      createdAt: normalizeRemoteTimestamp(ro.createdAt),
      updatedAt: normalizeRemoteTimestamp(ro.updatedAt),
    };
  }

  function mergeRemoteDriveOrders({ orders: remoteOrders, deletedOrderNos, pendingQueue, silent }) {
    const deletedSet = new Set(deletedOrderNos || []);
    const pendingDeletes = (pendingQueue && pendingQueue.deletes) || {};
    const pendingUpserts = (pendingQueue && pendingQueue.upserts) || {};

    const localByNo = new Map((state.orders || []).map(o => [o.orderNo, o]));
    const remoteByNo = new Map();
    for (const rawOrder of remoteOrders || []) {
      const ro = normalizeRemoteOrder(rawOrder);
      if (!ro || !ro.orderNo) continue;
      remoteByNo.set(ro.orderNo, ro);
    }

    const mergedMap = new Map();
    const addedFromSheet = [];
    const updatedFromSheet = [];
    const conflicts = [];

    // 1. Pull ALL active orders from Google Sheet (even if historical Deleted_Orders had that ID!)
    for (const [orderNo, ro] of remoteByNo.entries()) {
      if (pendingDeletes[orderNo]) continue;

      const localPrev = localByNo.get(orderNo);
      const pendingLocal = pendingUpserts[orderNo];

      // Preserve local delivered state if remote Apps Script hasn't added Delivered column yet
      if (ro.delivered === undefined && localPrev && localPrev.delivered) {
        ro.delivered = true;
        ro.deliveredAt = localPrev.deliveredAt || '';
      }

      if (!localPrev) {
        mergedMap.set(orderNo, ro);
        addedFromSheet.push(orderNo);
      } else if (pendingLocal) {
        const localTs = parseTimestampMs(pendingLocal.updatedAt);
        const remoteTs = parseTimestampMs(ro.updatedAt);
        const differs = JSON.stringify(pendingLocal.items || []) !== JSON.stringify(ro.items || []) ||
          pendingLocal.deliveryDate !== ro.deliveryDate ||
          pendingLocal.deliveryTime !== ro.deliveryTime ||
          pendingLocal.paid !== ro.paid;
        if (differs) conflicts.push(orderNo);
        mergedMap.set(orderNo, remoteTs > localTs ? ro : pendingLocal);
      } else {
        const localTs = parseTimestampMs(localPrev.updatedAt);
        const remoteTs = parseTimestampMs(ro.updatedAt);
        // STRICT Updated_At rule: NEVER overwrite a newer local edit with an older Sheet version!
        if (remoteTs > localTs) {
          mergedMap.set(orderNo, ro);
          updatedFromSheet.push(orderNo);
        } else if (localTs > remoteTs) {
          // Local version is strictly newer than Sheet -> keep local!
          mergedMap.set(orderNo, localPrev);
        } else {
          // Same timestamp (e.g. edited directly on Sheet without changing Updated_At) -> take Sheet
          const differs = JSON.stringify(localPrev.items || []) !== JSON.stringify(ro.items || []) ||
            localPrev.deliveryDate !== ro.deliveryDate ||
            localPrev.deliveryTime !== ro.deliveryTime ||
            localPrev.paid !== ro.paid ||
            localPrev.notes !== ro.notes;
          mergedMap.set(orderNo, differs ? ro : localPrev);
          if (differs) updatedFromSheet.push(orderNo);
        }
      }
    }

    // 2. Keep local-only orders that were NOT deleted on the Sheet (never lose local orders!)
    for (const [orderNo, lo] of localByNo.entries()) {
      if (mergedMap.has(orderNo) || pendingDeletes[orderNo]) continue;
      if (deletedSet.has(orderNo) && !pendingUpserts[orderNo]) continue;
      mergedMap.set(orderNo, lo);
    }

    // 3. Apply any newly queued local upserts not yet on Sheet
    for (const id of Object.keys(pendingUpserts)) {
      if (!mergedMap.has(id) && !pendingDeletes[id]) {
        mergedMap.set(id, pendingUpserts[id]);
      }
    }

    state.orders = Array.from(mergedMap.values());

    // 4. Advance Next Order ID from the maximum Order_No across BOTH sides + Deleted_Orders
    let maxSeq = Math.max(0, (Number(state.nextOrderSeq) || 1) - 1);
    const scanIds = [...mergedMap.keys(), ...remoteByNo.keys(), ...deletedSet];
    for (const id of scanIds) {
      const m = /^ORD-(\d+)$/i.exec(String(id || ''));
      if (m) maxSeq = Math.max(maxSeq, parseInt(m[1], 10));
    }
    state.nextOrderSeq = maxSeq + 1;
    localStorage.setItem(STORAGE_KEYS.NEXT_SEQ, String(state.nextOrderSeq));

    persistOrders(false);
    markSynced();
    updateHeaderAndBadges();
    renderOrdersTab();
    renderDbTab();
    renderHomeOrdersBanner();

    const notes = [];
    if (addedFromSheet.length > 0) notes.push(`+${addedFromSheet.length} from Sheet (${addedFromSheet.slice(0, 3).join(', ')})`);
    if (updatedFromSheet.length > 0) notes.push(`${updatedFromSheet.length} updated from Sheet`);
    if (conflicts.length > 0) notes.push(`⚠ ${conflicts.length} conflict(s) resolved by latest Updated_At (${conflicts.join(', ')})`);
    const summaryNote = notes.join(' · ');

    if (window.DriveSync && typeof window.DriveSync.setLastSyncNote === 'function') {
      window.DriveSync.setLastSyncNote(summaryNote);
    }
    if (summaryNote && !silent) {
      showToast(summaryNote);
    } else if (addedFromSheet.length > 0 || conflicts.length > 0) {
      showToast(summaryNote);
    }

    return { addedFromSheet, updatedFromSheet, conflicts };
  }

  function renderDriveSyncUI() {
    if (!window.DriveSync) return;
    const st = window.DriveSync.getStatus();
    const badge = document.getElementById('drive-sync-badge');
    const meta = document.getElementById('drive-sync-meta');
    const btnSync = document.getElementById('btn-drive-sync-now');
    const sheetLink = document.getElementById('btn-open-drive-sheet');

    if (sheetLink) {
      if (st.sheetUrl) {
        sheetLink.href = st.sheetUrl;
        sheetLink.classList.remove('hidden');
      } else {
        sheetLink.classList.add('hidden');
      }
    }
    if (btnSync) {
      btnSync.disabled = st.syncing;
      const span = btnSync.querySelector('span');
      if (span) span.textContent = st.syncing ? 'Syncing with Google Drive...' : 'Sync with Google Drive Now';
    }
    if (!badge || !meta) return;

    if (!st.configured) {
      badge.className = 'drive-sync-badge setup';
      badge.textContent = 'Not Connected';
      meta.textContent = 'Tap "Configure Sync URL" to link your Google Drive once';
    } else if (st.syncing) {
      badge.className = 'drive-sync-badge pending';
      badge.textContent = 'Syncing...';
      meta.textContent = st.pendingCount > 0 ? `Uploading ${st.pendingCount} change(s)...` : 'Checking Google Drive...';
    } else if (st.lastError) {
      badge.className = 'drive-sync-badge error';
      badge.textContent = st.online ? 'Sync Error' : 'Offline';
      meta.textContent = st.pendingCount > 0 ? `${st.pendingCount} queued · ${st.lastError}` : st.lastError;
    } else if (st.pendingCount > 0) {
      badge.className = 'drive-sync-badge pending';
      badge.textContent = `Queued (${st.pendingCount})`;
      meta.textContent = 'Waiting to upload to Google Drive...';
    } else {
      badge.className = 'drive-sync-badge synced';
      badge.textContent = 'Auto-Synced';
      if (st.lastSyncIso) {
        const dt = new Date(st.lastSyncIso);
        const hhmm = isNaN(dt.getTime()) ? '' : dt.toLocaleTimeString('en-AU', { hour: '2-digit', minute: '2-digit' });
        const base = hhmm ? `Last synced at ${hhmm}` : 'Up to date with Google Drive';
        meta.textContent = st.lastSyncNote ? `${base} · ${st.lastSyncNote}` : base;
      } else {
        meta.textContent = 'Connected — tap Sync Now to initialize Drive database';
      }
    }
  }

  function initDriveSyncUI() {
    if (!window.DriveSync) return;
    window.DriveSync.init({
      getLocalOrders: () => state.orders,
      getLocalProducts: () => state.products,
      onRemoteSync: mergeRemoteDriveOrders,
      onStateChange: renderDriveSyncUI,
    });

    const btnSync = document.getElementById('btn-drive-sync-now');
    const btnToggleCfg = document.getElementById('btn-toggle-drive-config');
    const cfgBox = document.getElementById('drive-config-box');
    const urlInput = document.getElementById('drive-sync-url-input');
    const btnSaveUrl = document.getElementById('btn-save-drive-url');
    const btnCancelUrl = document.getElementById('btn-cancel-drive-url');

    if (btnSync) {
      btnSync.addEventListener('click', async () => {
        if (!window.DriveSync.isConfigured()) {
          if (cfgBox) cfgBox.classList.remove('hidden');
          if (urlInput) {
            urlInput.value = window.DriveSync.getSyncUrl();
            urlInput.focus();
          }
          showToast('Paste your Google Apps Script Web App URL first.');
          return;
        }
        const res = await window.DriveSync.syncNow({
          pushAllLocal: !window.DriveSync.getStatus().lastSyncIso && state.orders.length > 0,
          includeProducts: true,
        });
        if (res && res.ok) {
          showToast(`Synced ${state.orders.length} order(s) with Google Drive!`);
        } else if (res && res.error) {
          showToast(res.error);
        }
      });
    }

    if (btnToggleCfg && cfgBox) {
      btnToggleCfg.addEventListener('click', () => {
        const willShow = cfgBox.classList.contains('hidden');
        cfgBox.classList.toggle('hidden');
        if (willShow && urlInput) {
          urlInput.value = window.DriveSync.getSyncUrl();
          urlInput.focus();
        }
      });
    }

    if (btnCancelUrl && cfgBox) {
      btnCancelUrl.addEventListener('click', () => cfgBox.classList.add('hidden'));
    }

    if (btnSaveUrl && urlInput) {
      btnSaveUrl.addEventListener('click', async () => {
        const val = urlInput.value.trim();
        if (val && !/^https:\/\/script\.google\.com\/macros\/s\//i.test(val)) {
          showToast('URL must start with https://script.google.com/macros/s/...');
          return;
        }
        window.DriveSync.setSyncUrl(val);
        if (cfgBox) cfgBox.classList.add('hidden');
        if (val) {
          showToast('Saved URL — connecting to Google Drive...');
          const res = await window.DriveSync.syncNow({
            pushAllLocal: state.orders.length > 0,
            includeProducts: true,
          });
          if (res && res.ok) {
            showToast('Connected! Google Drive database is ready.');
          } else if (res && res.error) {
            showToast(res.error);
          }
        } else {
          showToast('Google Drive Sync disconnected.');
        }
      });
    }
  }

  function renderHomeOrdersBanner() {
    const banner = document.getElementById('home-orders-banner');
    if (!banner) return;

    const todayISO = getTodayISO(0);
    const tomorrowISO = getTodayISO(1);
    const todayOrders = getFilteredOrdersForDate(todayISO);
    const tomorrowOrders = getFilteredOrdersForDate(tomorrowISO);

    if (todayOrders.length === 0 && tomorrowOrders.length === 0) {
      banner.classList.add('hidden');
      banner.innerHTML = '';
      return;
    }

    const fmtShortDate = (iso) => {
      if (!iso || !iso.includes('-')) return iso || '';
      const [y, m, d] = iso.split('-').map(Number);
      return new Date(y, m - 1, d).toLocaleDateString('en-AU', { day: '2-digit', month: 'short' });
    };

    const fmtPreview = (list) => {
      if (!list.length) return '';
      const txt = list
        .slice(0, 3)
        .map(o => `${formatTime12h(o.deliveryTime)} ${o.customerName}`)
        .join(' · ');
      return list.length > 3 ? `${txt} +${list.length - 3} more` : txt;
    };

    const todayQty = todayOrders.reduce((s, o) => s + (Number(o.totalQty) || 0), 0);
    const tomorrowQty = tomorrowOrders.reduce((s, o) => s + (Number(o.totalQty) || 0), 0);
    const todayUnpaid = todayOrders.filter(o => !o.paid).length;
    const tomorrowUnpaid = tomorrowOrders.filter(o => !o.paid).length;
    const isRinging = !!(window.OrderAlarm && window.OrderAlarm.isRinging && window.OrderAlarm.isRinging());

    let rowsHtml = '';
    if (todayOrders.length > 0) {
      const unpaidTag = todayUnpaid > 0 ? `<span class="home-unpaid-tag">${todayUnpaid} Unpaid</span>` : '';
      rowsHtml += `
        <div class="home-banner-row">
          <div class="home-banner-row-info">
            <div class="home-banner-day">TODAY (${escapeHtml(fmtShortDate(todayISO))}) — ${todayOrders.length} order(s) · ${todayQty} items${unpaidTag}</div>
            <div class="home-banner-preview">${escapeHtml(fmtPreview(todayOrders))}</div>
          </div>
          <button type="button" class="home-banner-btn" data-jump-date="${escapeHtml(todayISO)}">View →</button>
        </div>
      `;
    }
    if (tomorrowOrders.length > 0) {
      const unpaidTag = tomorrowUnpaid > 0 ? `<span class="home-unpaid-tag">${tomorrowUnpaid} Unpaid</span>` : '';
      rowsHtml += `
        <div class="home-banner-row tomorrow">
          <div class="home-banner-row-info">
            <div class="home-banner-day">TOMORROW (${escapeHtml(fmtShortDate(tomorrowISO))}) — ${tomorrowOrders.length} order(s) · ${tomorrowQty} items${unpaidTag}</div>
            <div class="home-banner-preview">${escapeHtml(fmtPreview(tomorrowOrders))}</div>
          </div>
          <button type="button" class="home-banner-btn" data-jump-date="${escapeHtml(tomorrowISO)}">View →</button>
        </div>
      `;
    }

    banner.className = `home-orders-banner${isRinging ? ' alarm-highlight' : ''}`;
    banner.innerHTML = `
      <div class="home-banner-head">
        <div class="home-banner-title">
          <span>🔔</span>
          <span>${isRinging ? 'ALARM ACTIVE — UPCOMING BAKERY ORDERS' : 'UPCOMING BAKERY ORDERS'}</span>
        </div>
      </div>
      <div class="home-banner-rows">${rowsHtml}</div>
    `;

    banner.querySelectorAll('[data-jump-date]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.selectedDate = btn.dataset.jumpDate;
        const dateInput = document.getElementById('orders-date-picker');
        if (dateInput) dateInput.value = state.selectedDate;
        switchTab('orders');
      });
    });
  }

  function updateAlarmBellUI() {
    const bellBtn = document.getElementById('btn-alarm-bell');
    if (!bellBtn || !window.OrderAlarm) return;
    bellBtn.classList.toggle('off', !window.OrderAlarm.isEnabled());
    bellBtn.classList.toggle('ringing', window.OrderAlarm.isRinging());
  }

  function openAlarmSettingsModal() {
    if (!window.OrderAlarm) return;
    const enabled = window.OrderAlarm.isEnabled();
    const wakeActive = window.OrderAlarm.isWakeLockActive();
    const todayISO = getTodayISO(0);
    const tomorrowISO = getTodayISO(1);
    const todayCount = getFilteredOrdersForDate(todayISO).length;
    const tomorrowCount = getFilteredOrdersForDate(tomorrowISO).length;
    const icsTargetDate = tomorrowCount > 0 ? tomorrowISO : todayISO;

    const sheet = openModal(`
      <div class="modal-header">
        <div>
          <h2 class="modal-title">Daily Order Alarms</h2>
          <div style="font-size:11px;color:var(--text-muted);">Auto-rings at 4:10 AM &amp; 7:10 AM on order days</div>
        </div>
        <button type="button" class="modal-close" data-close-modal>×</button>
      </div>

      <div class="alarm-toggle-row">
        <div>
          <div style="font-size:14px;font-weight:700;">4:10 AM &amp; 7:10 AM Alarms</div>
          <div style="font-size:11px;color:var(--text-muted);">Repeats every 10 min until stopped</div>
        </div>
        <button type="button" id="alarm-toggle-enabled" class="pill-btn ${enabled ? 'active' : ''}">${enabled ? 'ON' : 'OFF'}</button>
      </div>

      <div class="alarm-toggle-row">
        <div>
          <div style="font-size:14px;font-weight:700;">Keep Screen Awake (Standby)</div>
          <div style="font-size:11px;color:var(--text-muted);">For shop phone/tablet plugged in overnight</div>
        </div>
        <button type="button" id="alarm-toggle-wakelock" class="pill-btn ${wakeActive ? 'active' : ''}">${wakeActive ? 'ON' : 'OFF'}</button>
      </div>

      <div style="font-size:12px;background:var(--brand-green-soft);color:var(--brand-green);padding:10px 12px;border-radius:10px;font-weight:600;line-height:1.45;">
        Today (${escapeHtml(formatShortDate(todayISO))}): <strong>${todayCount} order(s)</strong><br/>
        Tomorrow (${escapeHtml(formatShortDate(tomorrowISO))}): <strong>${tomorrowCount} order(s)</strong> ${tomorrowCount > 0 ? '— 4:10 AM & 7:10 AM armed!' : '— No alarm needed yet'}
      </div>

      <div class="modal-btn-stack">
        <button type="button" class="btn-amber" id="btn-test-alarm-now">Test Alarm Now (Ring + Show Orders)</button>
        <button type="button" class="btn-outline" id="btn-export-ics-alarm">Add Phone Calendar Alert (.ics) — ${escapeHtml(formatShortDate(icsTargetDate))}</button>
      </div>

      <div style="font-size:11px;color:var(--text-muted);line-height:1.45;">
        <strong>Tip:</strong> For automatic ringing at 4:10 AM inside the browser, keep the shop phone plugged in with <strong>Standby</strong> ON. If the phone will be locked/closed, tap <strong>Add Phone Calendar Alert (.ics)</strong> so your phone's native alarm alerts you at 4:10 &amp; 7:10 AM.
      </div>
    `);

    sheet.querySelectorAll('[data-close-modal]').forEach(b => b.addEventListener('click', closeModal));

    sheet.querySelector('#alarm-toggle-enabled').addEventListener('click', () => {
      const next = !window.OrderAlarm.isEnabled();
      window.OrderAlarm.setEnabled(next);
      if (next && 'Notification' in window && Notification.permission === 'default') {
        Notification.requestPermission().catch(() => {});
      }
      openAlarmSettingsModal();
      showToast(next ? 'Daily 4:10 AM & 7:10 AM alarms ON' : 'Daily alarms OFF');
    });

    sheet.querySelector('#alarm-toggle-wakelock').addEventListener('click', async () => {
      if (window.OrderAlarm.isWakeLockActive()) {
        await window.OrderAlarm.releaseWakeLock();
        showToast('Screen Wake Lock OFF');
      } else {
        const ok = await window.OrderAlarm.requestWakeLock();
        showToast(ok ? 'Screen Wake Lock ON (Standby active)' : 'Wake Lock not supported on this browser');
      }
      openAlarmSettingsModal();
    });

    sheet.querySelector('#btn-test-alarm-now').addEventListener('click', () => {
      window.OrderAlarm.unlockAudio();
      closeModal();
      const target = todayCount > 0 ? todayISO : (tomorrowCount > 0 ? tomorrowISO : state.selectedDate);
      window.OrderAlarm.testNow(target);
    });

    sheet.querySelector('#btn-export-ics-alarm').addEventListener('click', () => {
      window.OrderAlarm.exportCalendarReminderIcs(icsTargetDate);
      showToast(`Downloaded 4:10 & 7:10 AM calendar alerts for ${formatShortDate(icsTargetDate)}`);
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
