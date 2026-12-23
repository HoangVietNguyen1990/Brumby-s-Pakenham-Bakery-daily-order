/**
 * Brumby's Pakenham — Customer Orders Google Drive Auto-Sync Backend
 * Deploy as: Web App -> Execute as: Me -> Who has access: Anyone
 *
 * Features:
 * - Auto-creates folder "Brumbys_Bakery_Apps" & Spreadsheet "Brumbys_Pakenham_Orders_DB" on first run
 * - Maintains 4 sheets: Orders, Order_Items, Deleted_Orders (audit/recovery), Products
 * - Uses LockService so multiple shop phones never overwrite each other
 * - Merges by Order_No (upsert) and safely propagates deletes across all phones
 */

const FOLDER_NAME = 'Brumbys_Bakery_Apps';
const SPREADSHEET_NAME = 'Brumbys_Pakenham_Orders_DB';
const SYNC_KEY = 'brumbys-pakenham-2026';

const ORDERS_HEADERS = [
  'Order_No', 'Delivery_Date', 'Delivery_Time', 'Customer_Name', 'Phone',
  'Taken_By', 'Discount', 'Paid', 'Early_Approved', 'In_Picking',
  'Total_Qty', 'Notes', 'Created_At', 'Updated_At', 'Items_JSON', 'Delivered'
];

const ITEMS_HEADERS = [
  'Order_No', 'Delivery_Date', 'Delivery_Time', 'Customer_Name',
  'Line_No', 'Quantity', 'Unit', 'Product_Name', 'Option', 'Category', 'Picked'
];

const DELETED_HEADERS = [
  'Order_No', 'Delivery_Date', 'Delivery_Time', 'Customer_Name', 'Phone',
  'Taken_By', 'Total_Qty', 'Deleted_At', 'Deleted_By', 'Snapshot_JSON'
];

const PRODUCTS_HEADERS = ['Product_Name', 'Category'];

function nowMelbourneISO() {
  return Utilities.formatDate(new Date(), 'Australia/Melbourne', "yyyy-MM-dd'T'HH:mm:ssXXX");
}

function parseTimestampMs(val) {
  if (!val) return 0;
  const t = Date.parse(String(val));
  return isNaN(t) ? 0 : t;
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function getOrCreateFolder() {
  const it = DriveApp.getFoldersByName(FOLDER_NAME);
  if (it.hasNext()) return it.next();
  return DriveApp.createFolder(FOLDER_NAME);
}

function styleHeaderRow(sheet, headers) {
  sheet.clear();
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  const headerRange = sheet.getRange(1, 1, 1, headers.length);
  headerRange.setBackground('#436026');
  headerRange.setFontColor('#FFFFFF');
  headerRange.setFontWeight('bold');
  sheet.setFrozenRows(1);
}

function ensureSheet(ss, name, headers) {
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    styleHeaderRow(sh, headers);
  } else if (sh.getLastRow() === 0) {
    styleHeaderRow(sh, headers);
  }
  return sh;
}

function getOrCreateDatabase() {
  const props = PropertiesService.getScriptProperties();
  let ss = null;
  const savedId = props.getProperty('SPREADSHEET_ID');
  if (savedId) {
    try {
      ss = SpreadsheetApp.openById(savedId);
    } catch (e) {
      ss = null;
    }
  }

  if (!ss) {
    const folder = getOrCreateFolder();
    const files = folder.getFilesByName(SPREADSHEET_NAME);
    if (files.hasNext()) {
      ss = SpreadsheetApp.openById(files.next().getId());
    } else {
      ss = SpreadsheetApp.create(SPREADSHEET_NAME);
      const file = DriveApp.getFileById(ss.getId());
      file.moveTo(folder);

      // Rename default Sheet1 to Orders
      const first = ss.getSheets()[0];
      first.setName('Orders');
      styleHeaderRow(first, ORDERS_HEADERS);
    }
    props.setProperty('SPREADSHEET_ID', ss.getId());
  }

  ensureSheet(ss, 'Orders', ORDERS_HEADERS);
  ensureSheet(ss, 'Order_Items', ITEMS_HEADERS);
  ensureSheet(ss, 'Deleted_Orders', DELETED_HEADERS);
  ensureSheet(ss, 'Products', PRODUCTS_HEADERS);
  return ss;
}

function readAllOrders(ss) {
  const sh = ss.getSheetByName('Orders');
  if (!sh || sh.getLastRow() < 2) return [];
  // Use getDisplayValues() so YYYY-MM-DD, HH:MM, and leading-zero phones stay exact strings
  const rows = sh.getRange(2, 1, sh.getLastRow() - 1, ORDERS_HEADERS.length).getDisplayValues();
  const orders = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const orderNo = String(r[0] || '').trim();
    if (!orderNo) continue;
    let items = [];
    try {
      items = JSON.parse(String(r[14] || '[]'));
    } catch (e) {
      items = [];
    }
    orders.push({
      orderNo: orderNo,
      deliveryDate: String(r[1] || '').trim(),
      deliveryTime: String(r[2] || '').trim(),
      customerName: String(r[3] || '').trim(),
      phone: String(r[4] || '').trim(),
      takenBy: String(r[5] || '').trim(),
      discount: String(r[6] || '').trim(),
      paid: String(r[7]).toUpperCase() === 'YES' || r[7] === true,
      earlyApproved: String(r[8]).toUpperCase() === 'YES' || r[8] === true,
      inPicking: String(r[9]).toUpperCase() === 'YES' || r[9] === true,
      totalQty: Number(r[10]) || items.reduce(function (s, it) { return s + (Number(it.quantity) || 0); }, 0),
      notes: String(r[11] || '').trim(),
      createdAt: String(r[12] || ''),
      updatedAt: String(r[13] || ''),
      items: Array.isArray(items) ? items : [],
      delivered: String(r[15] || '').toUpperCase() === 'YES'
    });
  }
  return orders;
}

function readDeletedOrderNos(ss) {
  const sh = ss.getSheetByName('Deleted_Orders');
  if (!sh || sh.getLastRow() < 2) return [];
  const vals = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
  const list = [];
  for (let i = 0; i < vals.length; i++) {
    const id = String(vals[i][0] || '').trim();
    if (id) list.push(id);
  }
  return list;
}

function writeOrdersAndItems(ss, ordersMap) {
  const orderList = Object.keys(ordersMap)
    .map(function (k) { return ordersMap[k]; })
    .sort(function (a, b) {
      const da = (a.deliveryDate || '') + ' ' + (a.deliveryTime || '');
      const db = (b.deliveryDate || '') + ' ' + (b.deliveryTime || '');
      return da.localeCompare(db);
    });

  const ordersSh = ss.getSheetByName('Orders');
  const itemsSh = ss.getSheetByName('Order_Items');

  if (ordersSh.getLastRow() > 1) {
    ordersSh.getRange(2, 1, ordersSh.getLastRow() - 1, ORDERS_HEADERS.length).clearContent();
  }
  if (itemsSh.getLastRow() > 1) {
    itemsSh.getRange(2, 1, itemsSh.getLastRow() - 1, ITEMS_HEADERS.length).clearContent();
  }

  const orderRows = [];
  const itemRows = [];
  for (let i = 0; i < orderList.length; i++) {
    const o = orderList[i];
    const items = Array.isArray(o.items) ? o.items : [];
    const totalQty = Number(o.totalQty) || items.reduce(function (s, it) { return s + (Number(it.quantity) || 0); }, 0);
    orderRows.push([
      o.orderNo || '',
      o.deliveryDate || '',
      o.deliveryTime || '',
      o.customerName || '',
      o.phone || '',
      o.takenBy || '',
      o.discount || '',
      o.paid ? 'YES' : 'NO',
      o.earlyApproved ? 'YES' : 'NO',
      o.inPicking ? 'YES' : 'NO',
      totalQty,
      o.notes || '',
      o.createdAt || nowMelbourneISO(),
      o.updatedAt || nowMelbourneISO(),
      JSON.stringify(items),
      o.delivered ? 'YES' : 'NO'
    ]);

    for (let j = 0; j < items.length; j++) {
      const it = items[j];
      itemRows.push([
        o.orderNo || '',
        o.deliveryDate || '',
        o.deliveryTime || '',
        o.customerName || '',
        it.lineNo || (j + 1),
        Number(it.quantity) || 0,
        it.unit || 'Each',
        it.productName || '',
        it.option || '',
        it.category || '',
        it.picked ? 'YES' : 'NO'
      ]);
    }
  }

  if (orderRows.length > 0) {
    const range = ordersSh.getRange(2, 1, orderRows.length, ORDERS_HEADERS.length);
    range.setNumberFormat('@');
    range.setValues(orderRows);
  }
  if (itemRows.length > 0) {
    const iRange = itemsSh.getRange(2, 1, itemRows.length, ITEMS_HEADERS.length);
    iRange.setNumberFormat('@');
    iRange.setValues(itemRows);
  }
}

function writeProductsIfProvided(ss, products) {
  if (!Array.isArray(products) || products.length === 0) return;
  const sh = ss.getSheetByName('Products');
  if (sh.getLastRow() > 1) {
    sh.getRange(2, 1, sh.getLastRow() - 1, PRODUCTS_HEADERS.length).clearContent();
  }
  const rows = products.map(function (p) {
    return [String(p.name || ''), String(p.category || '')];
  });
  if (rows.length > 0) {
    sh.getRange(2, 1, rows.length, PRODUCTS_HEADERS.length).setValues(rows);
  }
}

function doGet(e) {
  try {
    const key = e && e.parameter ? e.parameter.key : '';
    if (SYNC_KEY && key !== SYNC_KEY) {
      return jsonResponse({ ok: false, error: 'Unauthorized sync key.' });
    }
    const ss = getOrCreateDatabase();
    return jsonResponse({
      ok: true,
      spreadsheetUrl: ss.getUrl(),
      spreadsheetName: ss.getName(),
      orders: readAllOrders(ss),
      deletedOrderNos: readDeletedOrderNos(ss),
      serverTime: new Date().toISOString()
    });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
    const body = JSON.parse((e && e.postData && e.postData.contents) ? e.postData.contents : '{}');
    if (SYNC_KEY && body.key !== SYNC_KEY) {
      return jsonResponse({ ok: false, error: 'Unauthorized sync key.' });
    }

    const ss = getOrCreateDatabase();
    const existingOrders = readAllOrders(ss);
    const ordersMap = {};
    for (let i = 0; i < existingOrders.length; i++) {
      ordersMap[existingOrders[i].orderNo] = existingOrders[i];
    }

    const deletedSet = {};
    const existingDeleted = readDeletedOrderNos(ss);
    for (let i = 0; i < existingDeleted.length; i++) {
      deletedSet[existingDeleted[i]] = true;
    }

    let changed = false;

    // 1. Process deletes first (archive into Deleted_Orders sheet)
    const deletes = Array.isArray(body.deletes) ? body.deletes : [];
    const deletedSh = ss.getSheetByName('Deleted_Orders');
    for (let i = 0; i < deletes.length; i++) {
      const del = deletes[i];
      const orderNo = String(del.orderNo || '').trim();
      if (!orderNo) continue;
      if (!deletedSet[orderNo]) {
        const prev = ordersMap[orderNo] || {};
        deletedSh.appendRow([
          orderNo,
          prev.deliveryDate || '',
          prev.deliveryTime || '',
          prev.customerName || '',
          prev.phone || '',
          prev.takenBy || '',
          prev.totalQty || 0,
          del.deletedAt || new Date().toISOString(),
          del.deletedBy || 'Staff',
          JSON.stringify(prev)
        ]);
        deletedSet[orderNo] = true;
      }
      if (ordersMap[orderNo]) {
        delete ordersMap[orderNo];
        changed = true;
      }
    }

    // 2. Process upserts (merge by Updated_At; if order already exists in live Orders, allow updates even if historical Deleted_Orders had that ID)
    const upserts = Array.isArray(body.upserts) ? body.upserts : [];
    for (let i = 0; i < upserts.length; i++) {
      const o = upserts[i];
      const orderNo = String(o && o.orderNo ? o.orderNo : '').trim();
      if (!orderNo) continue;
      const existing = ordersMap[orderNo];
      if (!existing && deletedSet[orderNo]) continue;
      const incomingTs = parseTimestampMs(o.updatedAt);
      const existingTs = existing ? parseTimestampMs(existing.updatedAt) : 0;
      if (existing && existingTs > 0 && incomingTs > 0 && existingTs > incomingTs) {
        continue; // Keep newer Sheet version
      }
      o.updatedAt = o.updatedAt || nowMelbourneISO();
      ordersMap[orderNo] = o;
      changed = true;
    }

    if (changed) {
      writeOrdersAndItems(ss, ordersMap);
    }

    if (Array.isArray(body.products) && body.products.length > 0) {
      writeProductsIfProvided(ss, body.products);
    }

    return jsonResponse({
      ok: true,
      spreadsheetUrl: ss.getUrl(),
      spreadsheetName: ss.getName(),
      orders: readAllOrders(ss),
      deletedOrderNos: Object.keys(deletedSet),
      serverTime: new Date().toISOString()
    });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (e) {}
  }
}
