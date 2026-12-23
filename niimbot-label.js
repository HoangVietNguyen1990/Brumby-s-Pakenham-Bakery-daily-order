/* =========================================================
   Niimbot B1 Thermal Label Engine (203 DPI — 384px width)
   Default size: 50x50 mm (384x400 px) with QR Deep-Link
========================================================= */

(function () {
  'use strict';

  const LABEL_SIZES = {
    '50x50': { label: '50×50 mm', width: 384, height: 400 },
    '50x30': { label: '50×30 mm', width: 384, height: 240 },
    '50x80': { label: '50×80 mm', width: 384, height: 640 },
  };

  let btClient = null;

  const LIVE_WEB_URL = 'https://hoangvietnguyen1990.github.io/Brumby-s-Pakenham-Bakery-daily-order/';

  function buildOrderDeepLink(orderNo) {
    const origin = window.location.origin || '';
    const isLocalOrNative =
      !origin ||
      origin === 'null' ||
      /^(capacitor|file):/i.test(origin) ||
      /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
    const base = isLocalOrNative ? LIVE_WEB_URL : `${origin}${window.location.pathname}`;
    return `${base}?order=${encodeURIComponent(orderNo)}`;
  }

  function formatTimeShort(hhmm) {
    if (!hhmm || !hhmm.includes(':')) return hhmm || '';
    const [hStr, mStr] = hhmm.split(':');
    let h = parseInt(hStr, 10);
    const ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return `${h}:${mStr} ${ampm}`;
  }

  function formatDateShort(iso) {
    if (!iso || !iso.includes('-')) return iso || '';
    const [y, m, d] = iso.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    return dt.toLocaleDateString('en-AU', { day: '2-digit', month: 'short' });
  }

  function wrapLines(ctx, text, maxWidth, maxLines) {
    const words = String(text || '').split(/\s+/).filter(Boolean);
    const lines = [];
    let current = '';

    for (const word of words) {
      const test = current ? `${current} ${word}` : word;
      if (ctx.measureText(test).width <= maxWidth) {
        current = test;
      } else {
        if (current) lines.push(current);
        current = word;
        if (lines.length >= maxLines) break;
      }
    }
    if (current && lines.length < maxLines) lines.push(current);

    if (lines.length === maxLines && words.length > 0) {
      let last = lines[maxLines - 1];
      while (ctx.measureText(last + '…').width > maxWidth && last.length > 3) {
        last = last.slice(0, -1);
      }
      if (ctx.measureText(lines.join(' ')).width < ctx.measureText(text).width) {
        lines[maxLines - 1] = last.endsWith('…') ? last : last + '…';
      }
    }
    return lines;
  }

  function drawQrOnCanvas(ctx, url, x, y, boxSize) {
    if (typeof window.qrcode !== 'function') {
      // Fallback placeholder box if QR library failed to load offline
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 2;
      ctx.strokeRect(x, y, boxSize, boxSize);
      ctx.fillStyle = '#000000';
      ctx.font = 'bold 14px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('QR', x + boxSize / 2, y + boxSize / 2 + 5);
      ctx.textAlign = 'left';
      return;
    }

    const qr = window.qrcode(0, 'M');
    qr.addData(url);
    qr.make();

    const count = qr.getModuleCount();
    const quiet = 2;
    const totalModules = count + quiet * 2;
    const cell = Math.max(2, Math.floor(boxSize / totalModules));
    const actualSize = cell * totalModules;
    const ox = x + Math.floor((boxSize - actualSize) / 2);
    const oy = y + Math.floor((boxSize - actualSize) / 2);

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(x, y, boxSize, boxSize);

    ctx.fillStyle = '#000000';
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) {
          ctx.fillRect(ox + (c + quiet) * cell, oy + (r + quiet) * cell, cell, cell);
        }
      }
    }
  }

  function formatLabelItem(it) {
    const unitPart = it.unit && it.unit !== 'Each' ? ` (${it.unit})` : '';
    const optPart = it.option ? ` [${it.option}]` : '';
    return `${it.quantity}x ${it.productName}${optPart}${unitPart}`;
  }

  function renderOrderLabelCanvas(canvas, order, opts = {}) {
    const sizeKey = opts.size && LABEL_SIZES[opts.size] ? opts.size : '50x30';
    const dim = LABEL_SIZES[sizeKey];
    const bagIndex = opts.bagIndex || 1;
    const bagTotal = opts.bagTotal || 1;

    canvas.width = dim.width;
    canvas.height = dim.height;

    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;

    // Pure white thermal canvas
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, dim.width, dim.height);

    const pad = 10;
    const W = dim.width;
    const H = dim.height;
    const isCompact = sizeKey === '50x30';
    const FONT_FAM = '"Segoe UI", Arial, Helvetica, sans-serif';

    // 1. Crisp Header Bar (Order No + Pickup Time + Date)
    const headerH = isCompact ? 34 : 44;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, headerH);

    ctx.fillStyle = '#FFFFFF';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = isCompact ? `700 19px ${FONT_FAM}` : `700 23px ${FONT_FAM}`;
    ctx.fillText(order.orderNo || 'ORD', pad, headerH / 2 + 1);

    ctx.textAlign = 'right';
    ctx.font = isCompact ? `600 16px ${FONT_FAM}` : `600 19px ${FONT_FAM}`;
    const timeDate = `${formatTimeShort(order.deliveryTime)} · ${formatDateShort(order.deliveryDate)}`;
    ctx.fillText(timeDate, W - pad, headerH / 2 + 1);

    // 2. Customer Info (left) + Payment Status Box (right — no price)
    let y = headerH + (isCompact ? 6 : 10);
    const payBoxW = 104;
    const payBoxH = isCompact ? 34 : 40;
    const payBoxX = W - pad - payBoxW;

    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    if (order.paid) {
      ctx.fillStyle = '#000000';
      ctx.fillRect(payBoxX, y, payBoxW, payBoxH);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `700 ${isCompact ? 17 : 19}px ${FONT_FAM}`;
      ctx.fillText('PAID', payBoxX + payBoxW / 2, y + payBoxH / 2 + 1);
    } else {
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 2;
      ctx.strokeRect(payBoxX + 1, y + 1, payBoxW - 2, payBoxH - 2);
      ctx.fillStyle = '#000000';
      ctx.font = `700 ${isCompact ? 16 : 18}px ${FONT_FAM}`;
      ctx.fillText('UNPAID', payBoxX + payBoxW / 2, y + payBoxH / 2 + 1);
    }

    // Customer Name & Phone on Left (clean, thinner readable strokes)
    const custMaxW = payBoxX - pad - 8;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#000000';
    ctx.font = isCompact ? `600 18px ${FONT_FAM}` : `600 20px ${FONT_FAM}`;
    const nameLines = wrapLines(ctx, order.customerName || 'Customer', custMaxW, 1);
    ctx.fillText(nameLines[0] || '', pad, y);

    ctx.font = `400 14px ${FONT_FAM}`;
    const phoneMeta = `${order.phone || ''}${order.takenBy ? ' · ' + order.takenBy : ''}`;
    const phoneLines = wrapLines(ctx, phoneMeta, custMaxW, 1);
    ctx.fillText(phoneLines[0] || '', pad, y + (isCompact ? 21 : 24));

    y += payBoxH + (isCompact ? 6 : 8);

    // Thin crisp divider line (1px)
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad, y + 0.5);
    ctx.lineTo(W - pad, y + 0.5);
    ctx.stroke();

    y += 6;

    // 3. Body Area: Items List (Left) + QR Code (Right)
    const footerH = isCompact ? 24 : 26;
    const footerY = H - footerH;
    const qrSize = isCompact ? 90 : 118;
    const qrX = W - pad - qrSize;
    const qrY = y;

    const qrUrl = buildOrderDeepLink(order.orderNo || '');
    drawQrOnCanvas(ctx, qrUrl, qrX, qrY, qrSize);

    // SCAN TO PICK positioned safely above footerY (14px clearance on 50x30)
    ctx.fillStyle = '#000000';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.font = `600 11px ${FONT_FAM}`;
    ctx.fillText('SCAN TO PICK', qrX + qrSize / 2, qrY + qrSize + 4);

    // Items list (crisp 500/400 weight + generous line height so characters never stick)
    const itemsMaxW = qrX - pad - 10;
    const fullMaxW = W - pad * 2;
    const items = Array.isArray(order.items) ? order.items : [];
    const lineH = isCompact ? 21 : 24;
    const fontSize = isCompact ? 16 : 17;
    const itemsBottomLimit = footerY - (order.notes && !isCompact ? 28 : 6);

    ctx.textAlign = 'left';
    ctx.font = `400 ${fontSize}px ${FONT_FAM}`;

    let drawnItems = 0;
    for (let i = 0; i < items.length; i++) {
      if (y + lineH > itemsBottomLimit) {
        const remaining = items.length - drawnItems;
        if (remaining > 0) {
          ctx.font = `600 13px ${FONT_FAM}`;
          ctx.fillText(`+ ${remaining} more — scan QR`, pad, y);
        }
        break;
      }

      const availW = y < (qrY + qrSize + 18) ? itemsMaxW : fullMaxW;
      const wrapped = wrapLines(ctx, formatLabelItem(items[i]), availW, 2);
      for (const ln of wrapped) {
        if (y + lineH > itemsBottomLimit) break;
        ctx.fillText(ln, pad, y);
        y += lineH;
      }
      drawnItems++;
    }

    // Optional Note right above footer (if space permits)
    if (order.notes && y + 18 <= footerY - 4) {
      const noteY = Math.min(footerY - 22, Math.max(y + 4, qrY + qrSize + 20));
      if (noteY + 16 <= footerY - 2) {
        ctx.font = `400 13px ${FONT_FAM}`;
        const noteLines = wrapLines(ctx, `Note: ${order.notes}`, fullMaxW, 1);
        ctx.fillText(noteLines[0] || '', pad, noteY);
      }
    }

    // 4. Footer Bar (thin 1px divider, clean spacing)
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad, footerY + 0.5);
    ctx.lineTo(W - pad, footerY + 0.5);
    ctx.stroke();

    ctx.fillStyle = '#000000';
    ctx.textBaseline = 'middle';
    ctx.font = `600 12px ${FONT_FAM}`;
    ctx.textAlign = 'left';
    ctx.fillText("BRUMBY'S PAKENHAM", pad, footerY + footerH / 2 + 1);

    ctx.textAlign = 'right';
    const rightFoot = bagTotal > 1
      ? `BAG ${bagIndex} OF ${bagTotal}`
      : `${order.totalQty || 0} ITEMS${order.discount ? ' · DISC ' + order.discount : ''}${order.earlyApproved ? ' · SUP OK' : ''}`;
    ctx.fillText(rightFoot, W - pad, footerY + footerH / 2 + 1);

    return { width: W, height: H, qrUrl };
  }

  function detectUnsupportedBrowser() {
    const ua = navigator.userAgent || '';
    if (/Zalo|FBAN|FBAV|Messenger|Instagram|Line\/|MicroMessenger/i.test(ua)) {
      return 'In-app browser detected (Zalo/Messenger/etc.). Tap ⋮ (top right) → "Open in Chrome" to use Bluetooth printing.';
    }
    if (/SamsungBrowser/i.test(ua)) {
      return 'Samsung Internet does not support Web Bluetooth. Please open this link in Google Chrome.';
    }
    return '';
  }

  function resetBluetoothClient() {
    try {
      if (btClient && typeof btClient.disconnect === 'function') {
        btClient.disconnect();
      }
    } catch {
      // ignore disconnect errors
    }
    btClient = null;
  }

  function getNativeBlePlugin() {
    try {
      if (
        window.Capacitor &&
        typeof window.Capacitor.isNativePlatform === 'function' &&
        window.Capacitor.isNativePlatform() &&
        window.Capacitor.Plugins &&
        window.Capacitor.Plugins.NiimbotBle
      ) {
        return window.Capacitor.Plugins.NiimbotBle;
      }
    } catch {
      // ignore
    }
    return null;
  }

  function uint8ToBase64(u8) {
    let bin = '';
    for (let i = 0; i < u8.length; i++) {
      bin += String.fromCharCode(u8[i]);
    }
    return btoa(bin);
  }

  function base64ToUint8(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }

  function createCapacitorNiimbotClient(nativeBle) {
    const BaseClient = window.niimbluelib.NiimbotAbstractClient;
    class CapacitorNiimbotClient extends BaseClient {
      constructor() {
        super();
        this._connected = false;
        this._dataHandle = null;
        this._discHandle = null;
      }

      getType() {
        return 'bluetooth';
      }

      isConnected() {
        return this._connected;
      }

      async _removeListeners() {
        try {
          if (this._dataHandle && typeof this._dataHandle.remove === 'function') {
            await this._dataHandle.remove();
          }
        } catch {
          // ignore
        }
        try {
          if (this._discHandle && typeof this._discHandle.remove === 'function') {
            await this._discHandle.remove();
          }
        } catch {
          // ignore
        }
        this._dataHandle = null;
        this._discHandle = null;
      }

      async connect() {
        await this.disconnect();

        this._dataHandle = await nativeBle.addListener('bleData', (ev) => {
          if (ev && ev.base64) {
            this.processRawPacket(base64ToUint8(ev.base64));
          }
        });

        this._discHandle = await nativeBle.addListener('bleDisconnect', () => {
          this._connected = false;
          this._removeListeners();
          if (window.niimbluelib.DisconnectEvent) {
            this.emit('disconnect', new window.niimbluelib.DisconnectEvent());
          }
        });

        let res;
        try {
          res = await nativeBle.connect();
        } catch (err) {
          await this._removeListeners();
          throw err;
        }

        this._connected = true;
        await this.negotiateAndGetPrinterInfo(() => this.disconnect());

        const info = {
          deviceName: (res && res.deviceName) || 'Niimbot B1',
          result: (this.printerInfo && this.printerInfo.connectResult) || 90,
        };
        if (window.niimbluelib.ConnectEvent) {
          this.emit('connect', new window.niimbluelib.ConnectEvent(info));
        }
        return info;
      }

      async disconnect() {
        try {
          if (typeof this.stopHeartbeat === 'function') this.stopHeartbeat();
          if (typeof this.waitPacketExchangesFinish === 'function') {
            await this.waitPacketExchangesFinish();
          }
        } catch {
          // ignore
        }
        this._connected = false;
        await this._removeListeners();
        try {
          await nativeBle.disconnect();
        } catch {
          // ignore
        }
      }

      async sendRaw(data, force) {
        const run = async () => {
          if (!this._connected) throw new Error('Channel is closed');
          if (this.packetIntervalMs > 0) {
            await new Promise((r) => setTimeout(r, this.packetIntervalMs));
          }
          const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
          await nativeBle.writeNoResponse({ base64: uint8ToBase64(u8) });
          if (window.niimbluelib.RawPacketSentEvent) {
            this.emit('rawpacketsent', new window.niimbluelib.RawPacketSentEvent(u8));
          }
        };
        return force ? run() : this.mutex.runExclusive(run);
      }
    }
    return new CapacitorNiimbotClient();
  }

  async function ensureBluetoothConnected(onStatus) {
    if (typeof window.niimbluelib === 'undefined') {
      throw new Error('Niimbot Bluetooth library is still loading. Check your internet connection and try again.');
    }

    const nativeBle = getNativeBlePlugin();
    if (nativeBle) {
      if (!btClient || btClient._isNative !== true) {
        btClient = createCapacitorNiimbotClient(nativeBle);
        btClient._isNative = true;
      }

      if (!btClient.isConnected()) {
        if (onStatus) onStatus('Select your Niimbot B1 printer...');
        try {
          await btClient.connect();
          if (typeof btClient.fetchPrinterInfo === 'function') {
            await btClient.fetchPrinterInfo();
          }
        } catch (err) {
          resetBluetoothClient();
          const msg = err && err.message ? err.message : String(err || '');
          if (/cancel/i.test(msg)) {
            throw new Error('Bluetooth selection cancelled.');
          }
          throw new Error(`Android Bluetooth error: ${msg || 'Could not connect to Niimbot B1'}`);
        }
      }
      return btClient;
    }

    const browserWarn = detectUnsupportedBrowser();
    if (browserWarn) {
      throw new Error(browserWarn);
    }
    if (!navigator.bluetooth) {
      throw new Error('Web Bluetooth is not supported on this browser. Open in Google Chrome (Android/PC), Bluefy (iPhone), or tap "Save / Share Label PNG" to print via the NIIMBOT app.');
    }

    if (!btClient) {
      btClient = new window.niimbluelib.NiimbotBluetoothClient();
    }

    if (!btClient.isConnected()) {
      if (onStatus) onStatus('Select your Niimbot B1 printer...');
      try {
        await btClient.connect();
        if (typeof btClient.fetchPrinterInfo === 'function') {
          await btClient.fetchPrinterInfo();
        }
      } catch (err) {
        resetBluetoothClient();
        const msg = err && err.message ? err.message : String(err || '');
        if (/cancel/i.test(msg)) {
          throw new Error('Bluetooth selection cancelled.');
        }
        throw new Error(`Bluetooth connect failed (${msg || 'no picker'}). Make sure you opened this page in Google Chrome, Bluetooth + Location are ON, Chrome has "Nearby devices" permission, and the B1 is disconnected from other phones.`);
      }
    }
    return btClient;
  }

  function sleepMs(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  async function printSingleCanvasOnClient(client, order, sizeKey, bagIndex, bagTotal) {
    const taskName = (typeof client.getPrintTaskType === 'function' && client.getPrintTaskType()) || 'B1';
    const pageColor = 0; // 0 = Monochrome (required by Niimbot B1 printTask.isSupportColor(0))
    const tempCanvas = document.createElement('canvas');
    renderOrderLabelCanvas(tempCanvas, order, { size: sizeKey, bagIndex, bagTotal });
    const encoded = window.niimbluelib.ImageEncoder.encodeCanvas(tempCanvas, pageColor, 'top');

    const taskOpts = { totalPages: 1, density: 2, pageColor };
    const printTask = client.abstraction
      ? client.abstraction.newPrintTask(taskName, taskOpts)
      : client.protocol.newPrintTask(taskName, taskOpts);

    await printTask.printInit();
    await printTask.printPage(encoded, 1);
    await printTask.waitForPageFinished();
    await printTask.waitForFinished();
    if (typeof printTask.printEnd === 'function') {
      try { await printTask.printEnd(); } catch {}
    }
  }

  async function printOrderToNiimbotB1(order, opts = {}, onStatus = null) {
    const copies = Math.max(1, Math.min(5, Number(opts.copies) || 1));
    const sizeKey = opts.size || '50x30';
    const client = await ensureBluetoothConnected(onStatus);

    try {
      for (let i = 1; i <= copies; i++) {
        if (onStatus) onStatus(`Printing label ${i} of ${copies}...`);
        await printSingleCanvasOnClient(client, order, sizeKey, i, copies);
        if (i < copies) await sleepMs(650);
      }
    } catch (err) {
      resetBluetoothClient();
      throw err;
    }

    if (onStatus) onStatus(`Printed ${copies} label(s) on Niimbot B1!`);
  }

  // Stable batch printer for Niimbot B1:
  // - Pauses heartbeat during batch to avoid BLE packet collisions
  // - 700ms inter-label breathing gap + 2.5s thermal cooldown every 10 labels
  // - 1 automatic retry if a transient packet/buffer error occurs
  // - Supports pause/cancel and exact per-item progress callbacks for Resume
  async function printBatchToNiimbotB1(orders, opts = {}) {
    const sizeKey = opts.size || '50x30';
    const startIndex = Math.max(0, Number(opts.startIndex) || 0);
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : () => {};
    const onItemPrinted = typeof opts.onItemPrinted === 'function' ? opts.onItemPrinted : () => {};
    const shouldStop = typeof opts.shouldStop === 'function' ? opts.shouldStop : () => false;

    let client = await ensureBluetoothConnected((msg) => onProgress({ phase: 'connect', message: msg, index: startIndex, total: orders.length }));
    if (typeof client.stopHeartbeat === 'function') {
      try { client.stopHeartbeat(); } catch {}
    }

    let printedInRun = 0;
    let currentIndex = startIndex;

    try {
      for (let i = startIndex; i < orders.length; i++) {
        currentIndex = i;
        if (shouldStop()) {
          return { completed: false, paused: true, nextIndex: i, printedInRun };
        }

        const order = orders[i];
        onProgress({
          phase: 'printing',
          index: i,
          total: orders.length,
          order,
          message: `Printing ${i + 1}/${orders.length}: ${order.orderNo} (${order.customerName})...`,
        });

        let attempt = 0;
        let success = false;
        let lastErr = null;

        while (attempt < 2 && !success) {
          attempt++;
          try {
            if (!client || !client.isConnected()) {
              client = await ensureBluetoothConnected((msg) => onProgress({ phase: 'connect', message: msg, index: i, total: orders.length }));
              if (typeof client.stopHeartbeat === 'function') {
                try { client.stopHeartbeat(); } catch {}
              }
            }
            await printSingleCanvasOnClient(client, order, sizeKey, 1, 1);
            success = true;
          } catch (err) {
            lastErr = err;
            if (attempt < 2 && !shouldStop()) {
              onProgress({
                phase: 'retry',
                index: i,
                total: orders.length,
                order,
                message: `Printer busy on ${order.orderNo} — pausing 2s and retrying...`,
              });
              await sleepMs(2000);
              // If GATT dropped, reset so next attempt reconnects cleanly
              if (!client || !client.isConnected()) {
                resetBluetoothClient();
                client = null;
              }
            }
          }
        }

        if (!success) {
          resetBluetoothClient();
          const errMsg = (lastErr && lastErr.message) ? lastErr.message : String(lastErr || 'Printer communication error');
          const wrapped = new Error(`Stopped at #${i + 1} (${order.orderNo}): ${errMsg}`);
          wrapped.nextIndex = i;
          wrapped.printedInRun = printedInRun;
          throw wrapped;
        }

        printedInRun++;
        onItemPrinted(i, order);

        if (i + 1 < orders.length && !shouldStop()) {
          // Give Niimbot B1 thermal head & BLE buffer breathing room
          if (printedInRun % 10 === 0) {
            onProgress({
              phase: 'cooldown',
              index: i + 1,
              total: orders.length,
              message: `Printed ${i + 1}/${orders.length} — cooling printer 2.5s before continuing...`,
            });
            await sleepMs(2500);
          } else {
            await sleepMs(700);
          }
        }
      }
      return { completed: true, paused: false, nextIndex: orders.length, printedInRun };
    } finally {
      if (client && client.isConnected() && typeof client.startHeartbeat === 'function') {
        try { client.startHeartbeat(); } catch {}
      }
    }
  }

  async function shareOrDownloadLabelPng(canvas, orderNo, sizeKey = '50x30') {
    const fileName = `Label_${orderNo || 'Order'}_${sizeKey}.png`;

    const nativeExport =
      window.Capacitor &&
      typeof window.Capacitor.isNativePlatform === 'function' &&
      window.Capacitor.isNativePlatform() &&
      window.Capacitor.Plugins &&
      window.Capacitor.Plugins.NativeFileExport;

    if (nativeExport) {
      const dataUrl = canvas.toDataURL('image/png');
      const base64 = dataUrl.split(',')[1] || '';
      await nativeExport.saveAndShareFile({
        fileName,
        mimeType: 'image/png',
        base64,
        title: `Brumby's Label ${orderNo}`,
        share: true,
      });
      return 'shared';
    }

    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('Could not generate PNG image.');

    if (navigator.canShare) {
      try {
        const file = new File([blob], fileName, { type: 'image/png' });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({
            files: [file],
            title: `Brumby's Label ${orderNo}`,
          });
          return 'shared';
        }
      } catch (err) {
        if (err && err.name === 'AbortError') return 'cancelled';
      }
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    return 'downloaded';
  }

  window.NiimbotLabel = {
    LABEL_SIZES,
    buildOrderDeepLink,
    renderOrderLabelCanvas,
    printOrderToNiimbotB1,
    printBatchToNiimbotB1,
    shareOrDownloadLabelPng,
  };
})();
