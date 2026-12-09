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

  function buildOrderDeepLink(orderNo) {
    const base = window.location.origin && window.location.origin !== 'null'
      ? `${window.location.origin}${window.location.pathname}`
      : 'https://hoangvietnguyen1990.github.io/Brumby-s-Pakenham-Bakery-daily-order/';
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
    const sizeKey = opts.size && LABEL_SIZES[opts.size] ? opts.size : '50x50';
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

    // 1. Solid Black Header Bar (Order No + Pickup Time + Date)
    const headerH = sizeKey === '50x30' ? 40 : 48;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, headerH);

    ctx.fillStyle = '#FFFFFF';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = sizeKey === '50x30' ? '900 22px Arial, sans-serif' : '900 25px Arial, sans-serif';
    ctx.fillText(order.orderNo || 'ORD', pad, headerH / 2 + 1);

    ctx.textAlign = 'right';
    ctx.font = sizeKey === '50x30' ? '800 18px Arial, sans-serif' : '800 21px Arial, sans-serif';
    const timeDate = `${formatTimeShort(order.deliveryTime)} · ${formatDateShort(order.deliveryDate)}`;
    ctx.fillText(timeDate, W - pad, headerH / 2 + 1);

    // 2. Customer Info (left) + Payment Badge (right)
    let y = headerH + 10;
    const payBoxW = 114;
    const payBoxH = sizeKey === '50x30' ? 42 : 48;
    const payBoxX = W - pad - payBoxW;

    // Payment Box
    const priceStr = Number(order.orderTotal) > 0 ? `$${Number(order.orderTotal).toFixed(2)}` : '';
    if (order.paid) {
      ctx.fillStyle = '#000000';
      ctx.fillRect(payBoxX, y, payBoxW, payBoxH);
      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'center';
      ctx.font = '900 19px Arial, sans-serif';
      ctx.fillText('PAID', payBoxX + payBoxW / 2, y + (priceStr ? 17 : payBoxH / 2 + 1));
      if (priceStr) {
        ctx.font = '700 13px Arial, sans-serif';
        ctx.fillText(priceStr, payBoxX + payBoxW / 2, y + 36);
      }
    } else {
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 3;
      ctx.strokeRect(payBoxX + 1.5, y + 1.5, payBoxW - 3, payBoxH - 3);
      ctx.fillStyle = '#000000';
      ctx.textAlign = 'center';
      ctx.font = '900 17px Arial, sans-serif';
      ctx.fillText('UNPAID', payBoxX + payBoxW / 2, y + (priceStr ? 16 : payBoxH / 2 + 1));
      if (priceStr) {
        ctx.font = '800 14px Arial, sans-serif';
        ctx.fillText(priceStr, payBoxX + payBoxW / 2, y + 35);
      }
    }

    // Customer Name & Phone on Left
    const custMaxW = payBoxX - pad - 8;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#000000';
    ctx.font = '900 20px Arial, sans-serif';
    const nameLines = wrapLines(ctx, order.customerName || 'Customer', custMaxW, 1);
    ctx.fillText(nameLines[0] || '', pad, y);

    ctx.font = '700 14px Arial, sans-serif';
    const phoneMeta = `${order.phone || ''}${order.takenBy ? ' · ' + order.takenBy : ''}`;
    const phoneLines = wrapLines(ctx, phoneMeta, custMaxW, 1);
    ctx.fillText(phoneLines[0] || '', pad, y + 26);

    y += payBoxH + 8;

    // Divider line
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(pad, y);
    ctx.lineTo(W - pad, y);
    ctx.stroke();

    y += 8;

    // 3. Body Area: Items List (Left) + QR Code (Right)
    const footerH = 26;
    const footerY = H - footerH;
    const qrSize = sizeKey === '50x30' ? 98 : 118;
    const qrX = W - pad - qrSize;
    const qrY = y;

    const qrUrl = buildOrderDeepLink(order.orderNo || '');
    drawQrOnCanvas(ctx, qrUrl, qrX, qrY, qrSize);

    ctx.fillStyle = '#000000';
    ctx.textAlign = 'center';
    ctx.font = '800 11px Arial, sans-serif';
    ctx.fillText('SCAN TO PICK', qrX + qrSize / 2, qrY + qrSize + 4);

    // Items list
    const itemsMaxW = qrX - pad - 8;
    const fullMaxW = W - pad * 2;
    const items = Array.isArray(order.items) ? order.items : [];
    const lineH = sizeKey === '50x30' ? 18 : 21;
    const fontSize = sizeKey === '50x30' ? 14 : 16;
    const itemsBottomLimit = footerY - (order.notes ? 30 : 8);

    ctx.textAlign = 'left';
    ctx.font = `800 ${fontSize}px Arial, sans-serif`;

    let drawnItems = 0;
    for (let i = 0; i < items.length; i++) {
      if (y + lineH > itemsBottomLimit) {
        const remaining = items.length - drawnItems;
        if (remaining > 0) {
          ctx.font = '800 13px Arial, sans-serif';
          ctx.fillText(`+ ${remaining} more item(s) — scan QR`, pad, y);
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

    // Optional Note right above footer
    if (order.notes && y + 18 <= footerY - 4) {
      const noteY = Math.min(footerY - 24, Math.max(y + 4, qrY + qrSize + 20));
      if (noteY + 18 <= footerY) {
        ctx.font = '700 13px Arial, sans-serif';
        const noteLines = wrapLines(ctx, `Note: ${order.notes}`, fullMaxW, 1);
        ctx.fillText(noteLines[0] || '', pad, noteY);
      }
    }

    // 4. Footer Bar
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(pad, footerY);
    ctx.lineTo(W - pad, footerY);
    ctx.stroke();

    ctx.fillStyle = '#000000';
    ctx.textBaseline = 'middle';
    ctx.font = '800 12px Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText("BRUMBY'S PAKENHAM", pad, footerY + footerH / 2);

    ctx.textAlign = 'right';
    const rightFoot = bagTotal > 1
      ? `BAG ${bagIndex} OF ${bagTotal}`
      : `${order.totalQty || 0} ITEMS${order.earlyApproved ? ' · SUP OK' : ''}`;
    ctx.fillText(rightFoot, W - pad, footerY + footerH / 2);

    return { width: W, height: H, qrUrl };
  }

  async function ensureBluetoothConnected(onStatus) {
    if (!navigator.bluetooth) {
      throw new Error('Web Bluetooth is not supported on this browser. Use Android/Desktop Chrome, Bluefy on iPhone, or tap "Save / Share Label PNG" to print via the NIIMBOT app.');
    }
    if (typeof window.niimbluelib === 'undefined') {
      throw new Error('Niimbot Bluetooth library is still loading. Check your internet connection and try again.');
    }

    if (!btClient) {
      btClient = new window.niimbluelib.NiimbotBluetoothClient();
    }

    if (!btClient.isConnected()) {
      if (onStatus) onStatus('Select your Niimbot B1 printer...');
      await btClient.connect();
      if (typeof btClient.fetchPrinterInfo === 'function') {
        await btClient.fetchPrinterInfo();
      }
    }
    return btClient;
  }

  async function printOrderToNiimbotB1(order, opts = {}, onStatus = null) {
    const copies = Math.max(1, Math.min(5, Number(opts.copies) || 1));
    const sizeKey = opts.size || '50x50';
    const client = await ensureBluetoothConnected(onStatus);

    const taskName = (typeof client.getPrintTaskType === 'function' && client.getPrintTaskType()) || 'B1';
    const pageColor = window.niimbluelib.PageColorType ? window.niimbluelib.PageColorType.White : 0;

    for (let i = 1; i <= copies; i++) {
      if (onStatus) onStatus(`Printing label ${i} of ${copies}...`);
      const tempCanvas = document.createElement('canvas');
      renderOrderLabelCanvas(tempCanvas, order, {
        size: sizeKey,
        bagIndex: i,
        bagTotal: copies,
      });

      let encoded;
      try {
        encoded = window.niimbluelib.ImageEncoder.encodeCanvas(tempCanvas, pageColor, 'top');
      } catch {
        encoded = window.niimbluelib.ImageEncoder.encodeCanvas(tempCanvas, 'top');
      }

      const printTask = client.abstraction
        ? client.abstraction.newPrintTask(taskName, { totalPages: 1, density: 3 })
        : client.protocol.newPrintTask(taskName, { totalPages: 1, density: 3, pageColor });

      await printTask.printInit();
      await printTask.printPage(encoded, 1);
      await printTask.waitForPageFinished();
      await printTask.waitForFinished();
    }

    if (onStatus) onStatus(`Printed ${copies} label(s) on Niimbot B1!`);
  }

  async function shareOrDownloadLabelPng(canvas, orderNo, sizeKey = '50x50') {
    const fileName = `Label_${orderNo || 'Order'}_${sizeKey}.png`;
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
    shareOrDownloadLabelPng,
  };
})();
