/* ============================================================
   Satu Hari — satu foto, satu kalimat
   ============================================================ */
(() => {
  'use strict';

  /* ------------------------------ util ------------------------------ */

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const pad2 = (n) => String(n).padStart(2, '0');
  const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  const WEEKDAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  const WEEKDAYS_SHORT = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

  const dateKey = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const getTodayKey = () => dateKey(new Date());

  function parseKey(key) {
    const [y, m, d] = String(key).split('-').map(Number);
    return new Date(y, (m || 1) - 1, d || 1);
  }

  function isValidDateKey(key) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(key))) return false;
    const [y, m, d] = key.split('-').map(Number);
    const date = new Date(y, m - 1, d);
    return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d;
  }

  function addDays(date, delta) {
    const d = new Date(date);
    d.setDate(d.getDate() + delta);
    return d;
  }

  function startOfDay(date) {
    const d = new Date(date);
    d.setHours(0, 0, 0, 0);
    return d;
  }

  function longDate(key) {
    const d = parseKey(key);
    return `${WEEKDAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  }

  function mediumDate(key) {
    const d = parseKey(key);
    return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  }

  function dayOfYear(key) {
    const d = parseKey(key);
    const start = new Date(d.getFullYear(), 0, 1);
    return Math.round((d - start) / 86400000) + 1;
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(1).replace('.', ',')} GB`;
  }

  function autosize(el) {
    if (!el) return;
    el.style.height = 'auto';
    const max = Math.min(200, Math.round(window.innerHeight * 0.28));
    el.style.height = `${Math.min(el.scrollHeight + 2, max)}px`;
  }

  function toBlob(canvas, type, quality) {
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Gagal mengompres foto'))), type, quality);
    });
  }

  function loadImageElement(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Gagal memuat gambar'));
      img.src = src;
    });
  }

  /* ------------------------------ penyimpanan ------------------------------ */

  const DB_NAME = 'satu-hari';
  const DB_VERSION = 2;
  const STORE_ENTRIES = 'entries';
  const STORE_PHOTOS = 'photos';
  const STORE_THUMBS = 'thumbs';
  let dbPromise = null;
  let entries = new Map();
  const thumbs = new Map();
  const thumbLoads = new Map();

  /* state aplikasi */
  let activeDate = null;
  let currentView = 'today';
  let viewMonth = new Date();
  viewMonth.setDate(1);
  viewMonth.setHours(0, 0, 0, 0);
  let mainDate = getTodayKey();
  let mainTimer = null;
  let detailTimer = null;
  let detailPhotoUrl = null;
  let detailPhotoToken = 0;
  let photoTarget = null;
  let installEvent = null;
  let lastTodayKey = getTodayKey();
  let dataVersion = 0;
  let statsCache = null;
  let statsCacheVersion = -1;
  let todayRenderToken = 0;
  let weekRenderToken = 0;
  let calendarRenderToken = 0;
  let archiveRenderToken = 0;
  let archiveObserver = null;
  let searchTimer = null;
  const APP_VERSION = '1.1.0';
  const isAndroidApp = Boolean(window.SatuHariAndroid);

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) {
        reject(new Error('Browser tidak mendukung penyimpanan lokal'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (event) => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_ENTRIES)) {
          db.createObjectStore(STORE_ENTRIES, { keyPath: 'date' });
        }
        if (!db.objectStoreNames.contains(STORE_PHOTOS)) {
          db.createObjectStore(STORE_PHOTOS, { keyPath: 'date' });
        }
        if (!db.objectStoreNames.contains(STORE_THUMBS)) {
          db.createObjectStore(STORE_THUMBS, { keyPath: 'date' });
          // Versi lama menyimpan thumbnail di dalam record entries.
          if (event.oldVersion > 0 && db.objectStoreNames.contains(STORE_ENTRIES)) {
            const tx = req.transaction;
            const oldEntries = tx.objectStore(STORE_ENTRIES);
            const thumbStore = tx.objectStore(STORE_THUMBS);
            oldEntries.openCursor().onsuccess = (cursorEvent) => {
              const cursor = cursorEvent.target.result;
              if (!cursor) return;
              const record = cursor.value;
              if (record && record.date && record.thumb) {
                thumbStore.put({ date: record.date, thumb: record.thumb });
                const clean = { ...record };
                delete clean.thumb;
                cursor.update(clean);
              }
              cursor.continue();
            };
          }
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => reject(req.error || new Error('Gagal membuka penyimpanan'));
      req.onblocked = () => reject(new Error('Penyimpanan sedang dipakai tab lain'));
    });
    return dbPromise;
  }

  function requestResult(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function dbGetAll(store) {
    const db = await openDB();
    return requestResult(db.transaction(store, 'readonly').objectStore(store).getAll());
  }

  async function dbGet(store, key) {
    const db = await openDB();
    return requestResult(db.transaction(store, 'readonly').objectStore(store).get(key));
  }

  async function dbPut(store, value) {
    const db = await openDB();
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(value);
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  async function dbDelete(store, key) {
    const db = await openDB();
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).delete(key);
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  async function dbClear(store) {
    const db = await openDB();
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).clear();
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  async function dbGetAllKeys(store) {
    const db = await openDB();
    return requestResult(db.transaction(store, 'readonly').objectStore(store).getAllKeys());
  }

  // Satu transaksi untuk entries + photos + thumbs supaya impor tidak setengah jalan.
  async function dbApply({ putEntries = [], putPhotos = [], deletePhotos = [], putThumbs = [], deleteThumbs = [] }) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_ENTRIES, STORE_PHOTOS, STORE_THUMBS], 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Transaksi penyimpanan dibatalkan'));
      const entryStore = tx.objectStore(STORE_ENTRIES);
      const photoStore = tx.objectStore(STORE_PHOTOS);
      const thumbStore = tx.objectStore(STORE_THUMBS);
      for (const entry of putEntries) entryStore.put(entry);
      for (const item of putPhotos) photoStore.put(item);
      for (const date of deletePhotos) photoStore.delete(date);
      for (const item of putThumbs) thumbStore.put(item);
      for (const date of deleteThumbs) thumbStore.delete(date);
    });
  }

  function cachedThumb(date) {
    return thumbs.get(date) || null;
  }

  async function getThumb(date) {
    if (!date) return null;
    if (thumbs.has(date)) return thumbs.get(date);
    if (thumbLoads.has(date)) return thumbLoads.get(date);
    const loading = dbGet(STORE_THUMBS, date)
      .then((record) => {
        let value = record && typeof record.thumb === 'string' ? record.thumb : null;
        const entry = entries.get(date);
        if (value && (!entry || !entry.hasPhoto)) value = null;
        if (value) thumbs.set(date, value);
        else thumbs.delete(date);
        return value;
      })
      .catch(() => null)
      .then((value) => {
        thumbLoads.delete(date);
        return value;
      });
    thumbLoads.set(date, loading);
    return loading;
  }

  async function saveThumb(date, thumb) {
    thumbs.set(date, thumb);
    await dbPut(STORE_THUMBS, { date, thumb });
  }

  function forgetThumb(date) {
    thumbs.delete(date);
    thumbLoads.delete(date);
  }

  async function cleanupOrphans() {
    try {
      const [entryList, photoKeys, thumbKeys] = await Promise.all([
        dbGetAll(STORE_ENTRIES),
        dbGetAllKeys(STORE_PHOTOS),
        dbGetAllKeys(STORE_THUMBS)
      ]);
      const keep = new Set(
        entryList.filter((entry) => entry && entry.date && entry.hasPhoto).map((entry) => entry.date)
      );
      const deletePhotos = photoKeys.filter((key) => !keep.has(key));
      const deleteThumbs = thumbKeys.filter((key) => !keep.has(key));
      if (!deletePhotos.length && !deleteThumbs.length) return;
      await dbApply({ deletePhotos, deleteThumbs });
      deleteThumbs.forEach(forgetThumb);
    } catch (err) {
      console.warn('Pembersihan data yatim dilewati', err);
    }
  }

  async function loadEntries() {
    const list = await dbGetAll(STORE_ENTRIES);
    entries = new Map(list.filter((e) => e && e.date).map((e) => [e.date, e]));
  }

  let persistAsked = false;
  function requestPersist() {
    if (persistAsked) return;
    persistAsked = true;
    try {
      if (navigator.storage && typeof navigator.storage.persist === 'function') {
        navigator.storage.persist().catch(() => {});
      }
    } catch (_) { /* diamkan */ }
  }

  /* ------------------------------ gambar ------------------------------ */

  async function decodeImage(file) {
    if ('createImageBitmap' in window) {
      try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (_) {}
      try { return await createImageBitmap(file); } catch (_) {}
    }
    const url = URL.createObjectURL(file);
    try {
      return await loadImageElement(url);
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    }
  }

  async function processImage(file) {
    if (!file || !String(file.type || '').startsWith('image/')) {
      throw new Error('File bukan gambar');
    }
    if (file.size > 40 * 1024 * 1024) {
      throw new Error('Foto terlalu besar (maks 40 MB)');
    }

    const bitmap = await decodeImage(file);
    const sw = bitmap.width || bitmap.naturalWidth;
    const sh = bitmap.height || bitmap.naturalHeight;
    if (!sw || !sh) throw new Error('Foto tidak bisa dibaca');

    const qualityPref = readPhotoQualityPref();
    const isHigh = qualityPref === 'high';
    const maxDimension = isHigh ? 2400 : 1280;
    const jpegQuality = isHigh ? 0.92 : 0.82;

    const scale = Math.min(1, maxDimension / Math.max(sw, sh));
    const fw = Math.max(1, Math.round(sw * scale));
    const fh = Math.max(1, Math.round(sh * scale));

    const full = document.createElement('canvas');
    full.width = fw;
    full.height = fh;
    const fctx = full.getContext('2d');
    fctx.fillStyle = '#f6f0e4';
    fctx.fillRect(0, 0, fw, fh);
    fctx.imageSmoothingEnabled = true;
    fctx.imageSmoothingQuality = 'high';
    fctx.drawImage(bitmap, 0, 0, fw, fh);

    const side = Math.min(sw, sh);
    const sx = (sw - side) / 2;
    const sy = (sh - side) / 2;
    const thumbSize = 640;
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = thumbSize;
    thumbCanvas.height = thumbSize;
    const tctx = thumbCanvas.getContext('2d');
    tctx.fillStyle = '#f6f0e4';
    tctx.fillRect(0, 0, thumbSize, thumbSize);
    tctx.imageSmoothingEnabled = true;
    tctx.imageSmoothingQuality = 'high';
    tctx.drawImage(bitmap, sx, sy, side, side, 0, 0, thumbSize, thumbSize);

    const blob = await toBlob(full, 'image/jpeg', jpegQuality);
    const thumb = thumbCanvas.toDataURL('image/jpeg', 0.76);

    if (typeof bitmap.close === 'function') {
      try { bitmap.close(); } catch (_) {}
    }

    full.width = full.height = 0;
    thumbCanvas.width = thumbCanvas.height = 0;

    return { blob, thumb };
  }

  /* ------------------------------ tema ------------------------------ */

  const THEME_KEY = 'satu-hari-theme';

  function readThemePref() {
    try {
      const v = localStorage.getItem(THEME_KEY);
      return ['system', 'light', 'dark'].includes(v) ? v : 'system';
    } catch (_) {
      return 'system';
    }
  }

  function applyTheme() {
    const pref = readThemePref();
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const dark = pref === 'dark' || (pref === 'system' && prefersDark);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    const meta = $('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#141110' : '#F5F0E6');
    $$('[data-theme-pref]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.themePref === pref));
    });
  }

  function setThemePref(pref) {
    try { localStorage.setItem(THEME_KEY, pref); } catch (_) {}
    applyTheme();
  }

  /* ------------------------------ kualitas foto ------------------------------ */

  const PHOTO_QUALITY_KEY = 'satu-hari-photo-quality';

  function readPhotoQualityPref() {
    try {
      const v = localStorage.getItem(PHOTO_QUALITY_KEY);
      return v === 'high' ? 'high' : 'standard';
    } catch (_) {
      return 'standard';
    }
  }

  function applyPhotoQualityUI() {
    const pref = readPhotoQualityPref();
    $$('[data-quality-pref]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.qualityPref === pref));
    });
  }

  function setPhotoQualityPref(pref) {
    try {
      localStorage.setItem(PHOTO_QUALITY_KEY, pref === 'high' ? 'high' : 'standard');
    } catch (_) { /* diabaikan */ }
    applyPhotoQualityUI();
  }

  /* ------------------------------ status & toast ------------------------------ */

  const statusTimers = new WeakMap();

  function setStatus(el, state) {
    if (!el) return;
    const existing = statusTimers.get(el);
    if (existing) clearTimeout(existing);
    if (state === 'saving') {
      el.textContent = 'Menyimpan…';
      el.classList.add('active');
      return;
    }
    if (state === 'saved') {
      el.textContent = 'Tersimpan';
      el.classList.add('active');
      const t = setTimeout(() => el.classList.remove('active'), 2200);
      statusTimers.set(el, t);
      return;
    }
    el.classList.remove('active');
  }

  let toastTimer = null;
  function toast(message, ms = 2400) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = message;
    el.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms);
  }

  /* ------------------------------ data ------------------------------ */

  async function patchEntry(date, patch) {
    const now = Date.now();
    const cur = entries.get(date) || {
      date,
      sentence: '',
      hasPhoto: false,
      createdAt: now,
      updatedAt: now
    };
    const next = { ...cur, ...patch, date, updatedAt: now };
    next.sentence = String(next.sentence || '').slice(0, 160);
    next.hasPhoto = Boolean(next.hasPhoto);
    delete next.thumb;

    const isEmpty = !next.hasPhoto && !next.sentence.trim();
    if (isEmpty) {
      entries.delete(date);
      forgetThumb(date);
      clearDraftForDate(date);
      await Promise.all([
        dbDelete(STORE_ENTRIES, date),
        dbDelete(STORE_PHOTOS, date),
        dbDelete(STORE_THUMBS, date)
      ]);
    } else {
      entries.set(date, next);
      await dbPut(STORE_ENTRIES, next);
      if (!next.hasPhoto) {
        forgetThumb(date);
        await Promise.all([dbDelete(STORE_PHOTOS, date), dbDelete(STORE_THUMBS, date)]);
      }
    }
    dataVersion += 1;
    requestPersist();
    refreshAfterSave();
  }

  async function setPhotoForDate(date, file, { focusSentence = false } = {}) {
    const { blob, thumb } = await processImage(file);
    await dbPut(STORE_PHOTOS, { date, blob });
    await saveThumb(date, thumb);
    await patchEntry(date, { hasPhoto: true });
    if (activeDate === date && !$('#detailSheet').hidden) {
      await renderDetailPhoto();
    }
    toast('Foto tersimpan');
    if (focusSentence) {
      const mainInput = $('#sentenceInput');
      if (date === getTodayKey() && currentView === 'today' && mainInput) {
        try { mainInput.focus({ preventScroll: false }); } catch (_) { mainInput.focus(); }
      }
    }
  }

  async function deleteEntry(date) {
    const clearedMain = date === mainDate;
    if (clearedMain) {
      if (mainTimer) { clearTimeout(mainTimer); mainTimer = null; }
      const mainInput = $('#sentenceInput');
      if (mainInput) {
        mainInput.value = '';
        autosize(mainInput);
        updateMainCount();
      }
      setStatus($('#saveStatus'), 'idle');
    }
    if (activeDate === date) {
      if (detailTimer) { clearTimeout(detailTimer); detailTimer = null; }
      activeDate = null;
      closeSheet($('#detailSheet'));
    }
    entries.delete(date);
    forgetThumb(date);
    clearDraftForDate(date);
    await Promise.all([
      dbDelete(STORE_ENTRIES, date),
      dbDelete(STORE_PHOTOS, date),
      dbDelete(STORE_THUMBS, date)
    ]);
    dataVersion += 1;
    refreshAfterSave();
  }

  async function removePhoto(date) {
    const entry = entries.get(date);
    if (!entry || !entry.hasPhoto) return;
    forgetThumb(date);
    await Promise.all([dbDelete(STORE_PHOTOS, date), dbDelete(STORE_THUMBS, date)]);
    await patchEntry(date, { hasPhoto: false });
    if (activeDate === date && !$('#detailSheet').hidden) await renderDetailPhoto();
    toast('Foto dihapus');
  }

  /* ------------------------------ hitungan ------------------------------ */

  function streakStats() {
    if (statsCache && statsCacheVersion === dataVersion) return statsCache;
    const keys = Array.from(entries.keys()).sort();
    let longest = 0;
    let run = 0;
    let prev = null;
    for (const key of keys) {
      if (prev) {
        const diff = Math.round((parseKey(key) - parseKey(prev)) / 86400000);
        run = diff === 1 ? run + 1 : 1;
      } else {
        run = 1;
      }
      if (run > longest) longest = run;
      prev = key;
    }

    let current = 0;
    let cursor = startOfDay(new Date());
    if (!entries.has(dateKey(cursor))) cursor = addDays(cursor, -1);
    while (entries.has(dateKey(cursor))) {
      current += 1;
      cursor = addDays(cursor, -1);
    }
    statsCache = { current, longest };
    statsCacheVersion = dataVersion;
    return statsCache;
  }

  /* ------------------------------ render: hari ini ------------------------------ */

  async function renderToday() {
    const token = ++todayRenderToken;
    const key = getTodayKey();
    const d = parseKey(key);
    const dateEl = $('#todayDate');
    const doyEl = $('#dayOfYear');
    if (dateEl) dateEl.textContent = `${WEEKDAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
    if (doyEl) doyEl.textContent = `hari ke-${dayOfYear(key)}`;

    const entry = entries.get(key);
    const hasPhoto = Boolean(entry && entry.hasPhoto);
    let thumb = hasPhoto ? cachedThumb(key) : null;
    if (hasPhoto && !thumb) thumb = await getThumb(key);
    if (token !== todayRenderToken) return;

    const current = entries.get(key);
    const showPhoto = Boolean(current && current.hasPhoto && thumb);
    const img = $('#photoImg');
    const empty = $('#photoEmpty');
    const tools = $('#photoTools');

    if (img && empty && tools) {
      if (showPhoto) {
        if (img.getAttribute('src') !== thumb) img.src = thumb;
        img.hidden = false;
        empty.hidden = true;
        tools.hidden = false;
      } else {
        img.hidden = true;
        img.removeAttribute('src');
        empty.hidden = false;
        tools.hidden = true;
      }
    }

    const input = $('#sentenceInput');
    if (input && document.activeElement !== input) {
      mainDate = key;
      const val = current ? current.sentence || '' : '';
      if (input.value !== val) {
        input.value = val;
        autosize(input);
      }
    }
    updateMainCount();
    setStatus($('#saveStatus'), 'idle');
  }

  function updateMainCount() {
    const input = $('#sentenceInput');
    const count = $('#charCount');
    if (input && count) count.textContent = `${input.value.length}/160`;
  }

  async function renderWeek() {
    const grid = $('#weekGrid');
    if (!grid) return;
    const token = ++weekRenderToken;
    const today = startOfDay(new Date());
    const days = [];
    for (let i = 6; i >= 0; i -= 1) {
      const d = addDays(today, -i);
      days.push({ d, key: dateKey(d) });
    }
    const loaded = await Promise.all(days.map((day) => {
      const entry = entries.get(day.key);
      if (!entry || !entry.hasPhoto) return null;
      return cachedThumb(day.key) || getThumb(day.key);
    }));
    if (token !== weekRenderToken) return;

    grid.innerHTML = '';
    days.forEach((day, index) => {
      const d = day.d;
      const key = day.key;
      const entry = entries.get(key);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mini-day';
      btn.dataset.date = key;
      btn.setAttribute('aria-label', `${WEEKDAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}${entry ? ', ada catatan' : ', belum ada catatan'}`);
      if (key === getTodayKey()) btn.classList.add('today');

      const thumb = document.createElement('span');
      thumb.className = 'mini-thumb';
      const image = loaded[index] || (entry && entry.hasPhoto ? cachedThumb(key) : null);
      if (image) {
        const im = document.createElement('img');
        im.src = image;
        im.alt = '';
        thumb.append(im);
      } else {
        thumb.classList.add('blank');
        const dot = document.createElement('span');
        dot.className = 'dot';
        thumb.append(dot);
      }

      const label = document.createElement('span');
      label.className = 'mini-label';
      label.textContent = WEEKDAYS_SHORT[d.getDay()];

      btn.append(thumb, label);
      btn.addEventListener('click', () => openDetail(key));
      grid.append(btn);
    });
  }

  function renderStreak() {
    const stats = streakStats();
    const text = $('#streakPillText');
    const pill = $('#streakBtn');
    if (text) text.textContent = stats.current > 0 ? `${stats.current} hari` : 'Mulai';
    if (pill) {
      pill.classList.toggle('active', stats.current > 0);
      pill.setAttribute('aria-label', stats.current > 0 ? `Rangkaian ${stats.current} hari. Lihat kalender` : 'Lihat kalender dan mulai rangkaian');
    }
    const statStreak = $('#statStreak');
    if (statStreak) statStreak.textContent = String(stats.current);
    return stats;
  }

  /* ------------------------------ render: kalender ------------------------------ */

  async function renderCalendar() {
    const title = $('#calTitle');
    const grid = $('#calGrid');
    if (!title || !grid) return;

    const year = viewMonth.getFullYear();
    const month = viewMonth.getMonth();
    title.textContent = `${MONTHS[month]} ${year}`;

    const today = new Date();
    const nextBtn = $('#calNext');
    if (nextBtn) {
      const atLimit = year > today.getFullYear() || (year === today.getFullYear() && month >= today.getMonth());
      nextBtn.disabled = atLimit;
    }

    const prefix = `${year}-${pad2(month + 1)}`;
    let monthCount = 0;
    entries.forEach((value, key) => {
      if (key.startsWith(prefix)) monthCount += 1;
    });
    if ($('#statMonth')) $('#statMonth').textContent = String(monthCount);
    if ($('#statTotal')) $('#statTotal').textContent = String(entries.size);
    const monthLabel = $('#statMonthLabel');
    if (monthLabel) {
      monthLabel.textContent = (year === today.getFullYear() && month === today.getMonth())
        ? 'Bulan ini'
        : MONTHS[month];
    }
    const hint = $('#calHint');
    if (hint) {
      hint.textContent = entries.size
        ? `Ketuk tanggal untuk melihat atau mengubah catatan. Rangkaian terpanjang ${streakStats().longest} hari.`
        : 'Belum ada catatan. Ketuk tanggal hari ini untuk memulai.';
    }

    const token = ++calendarRenderToken;
    grid.innerHTML = '';
    const pendingThumbs = [];
    const first = new Date(year, month, 1);
    const offset = (first.getDay() + 6) % 7;
    for (let i = 0; i < offset; i += 1) {
      const blank = document.createElement('div');
      blank.className = 'cal-day blank';
      blank.setAttribute('aria-hidden', 'true');
      grid.append(blank);
    }

    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const todayKey = getTodayKey();

    for (let day = 1; day <= daysInMonth; day += 1) {
      const key = `${prefix}-${pad2(day)}`;
      const entry = entries.get(key);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cal-day';
      btn.dataset.date = key;

      const num = document.createElement('span');
      num.className = 'num';
      num.textContent = String(day);
      btn.append(num);

      if (key === todayKey) btn.classList.add('today');
      if (key > todayKey) {
        btn.disabled = true;
        btn.classList.add('future');
      }
      if (entry) {
        btn.classList.add('has-entry');
        if (entry.hasPhoto) {
          const thumb = cachedThumb(key);
          if (thumb) {
            btn.classList.add('thumb');
            btn.style.backgroundImage = `url("${thumb}")`;
          } else {
            pendingThumbs.push({ btn, key });
          }
        }
      }

      const labelParts = [`${day} ${MONTHS[month]} ${year}`];
      if (key === todayKey) labelParts.push('hari ini');
      labelParts.push(entry ? 'ada catatan' : 'belum ada catatan');
      btn.setAttribute('aria-label', labelParts.join(', '));
      btn.addEventListener('click', () => openDetail(key));
      grid.append(btn);
    }

    pendingThumbs.forEach(({ btn, key }) => {
      getThumb(key).then((thumb) => {
        if (!thumb || token !== calendarRenderToken || !btn.isConnected) return;
        btn.classList.add('thumb');
        btn.style.backgroundImage = `url("${thumb}")`;
      });
    });
  }

  /* ------------------------------ render: arsip ------------------------------ */

  function applyArchiveThumb(row, date, thumb) {
    if (!thumb || !row.isConnected || row.dataset.thumbDate !== date) return;
    const old = row.querySelector('.entry-thumb');
    const img = document.createElement('img');
    img.className = 'entry-thumb';
    img.src = thumb;
    img.alt = '';
    if (old) old.replaceWith(img);
    else row.prepend(img);
  }

  function ensureArchiveObserver() {
    if (archiveObserver) return archiveObserver;
    if (!('IntersectionObserver' in window)) return null;
    archiveObserver = new IntersectionObserver((items) => {
      for (const item of items) {
        if (!item.isIntersecting) continue;
        const row = item.target;
        archiveObserver.unobserve(row);
        if (typeof row._thumbLoader === 'function') row._thumbLoader();
      }
    }, { rootMargin: '320px 0px' });
    return archiveObserver;
  }

  function attachArchiveThumb(row, date, token) {
    row.dataset.thumbDate = date;
    const cached = cachedThumb(date);
    if (cached) {
      applyArchiveThumb(row, date, cached);
      return;
    }
    const loader = () => {
      getThumb(date).then((thumb) => {
        if (token !== archiveRenderToken) return;
        applyArchiveThumb(row, date, thumb);
      });
    };
    row._thumbLoader = loader;
    const observer = ensureArchiveObserver();
    if (observer) observer.observe(row);
    else loader();
  }

  function renderArchive() {
    const wrap = $('#archiveList');
    if (!wrap) return;
    const token = ++archiveRenderToken;
    if (archiveObserver) {
      archiveObserver.disconnect();
      archiveObserver = null;
    }
    const query = ($('#searchInput')?.value || '').trim().toLowerCase();
    const list = Array.from(entries.values())
      .filter((e) => !query || String(e.sentence || '').toLowerCase().includes(query))
      .sort((a, b) => b.date.localeCompare(a.date));

    const countEl = $('#archiveCount');
    if (countEl) countEl.textContent = query ? `${list.length} hasil` : `${entries.size} catatan`;

    wrap.innerHTML = '';

    if (!list.length) {
      const box = document.createElement('div');
      box.className = 'empty-archive';
      const p = document.createElement('p');
      p.textContent = query ? 'Tidak ada kalimat yang cocok.' : 'Belum ada catatan. Mulai dari satu foto hari ini.';
      box.append(p);
      if (!query && !entries.size) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-primary';
        btn.textContent = 'Mulai hari ini';
        btn.addEventListener('click', () => switchView('today'));
        box.append(btn);
      }
      wrap.append(box);
      return;
    }

    let currentMonth = '';
    for (const entry of list) {
      const monthKey = entry.date.slice(0, 7);
      if (monthKey !== currentMonth) {
        currentMonth = monthKey;
        const d = parseKey(entry.date);
        const label = document.createElement('p');
        label.className = 'month-label';
        label.textContent = `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
        wrap.append(label);
      }

      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'entry-row';
      row.dataset.date = entry.date;

      if (entry.hasPhoto) {
        const ph = document.createElement('span');
        ph.className = 'entry-thumb';
        ph.setAttribute('aria-hidden', 'true');
        row.append(ph);
        attachArchiveThumb(row, entry.date, token);
      } else {
        const ph = document.createElement('span');
        ph.className = 'entry-thumb';
        ph.setAttribute('aria-hidden', 'true');
        ph.textContent = '“';
        row.append(ph);
      }

      const body = document.createElement('span');
      body.className = 'entry-body';

      const d = parseKey(entry.date);
      const date = document.createElement('span');
      date.className = 'entry-date';
      date.textContent = `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]} ${d.getFullYear()} · ${WEEKDAYS[d.getDay()]}`;

      const text = document.createElement('span');
      text.className = 'entry-text';
      if (entry.sentence) {
        text.textContent = entry.sentence;
      } else {
        text.textContent = 'Tanpa kalimat';
        text.classList.add('is-empty');
      }

      body.append(date, text);
      row.append(body);
      row.addEventListener('click', () => openDetail(entry.date));
      wrap.append(row);
    }
  }

  /* ------------------------------ render: semua ------------------------------ */

  function renderAll() {
    renderToday();
    renderWeek();
    renderStreak();
    if (currentView === 'calendar') renderCalendar();
    if (currentView === 'archive') renderArchive();
    if (activeDate && !$('#detailSheet').hidden) renderDetailMeta();
  }

  // Perubahan kecil (mengetik/foto) tidak perlu membangun ulang semua view.
  function refreshAfterSave() {
    renderToday();
    renderWeek();
    renderStreak();
    const detailOpen = Boolean(activeDate && !$('#detailSheet').hidden);
    if (currentView === 'calendar' && !detailOpen) renderCalendar();
    if (currentView === 'archive' && !detailOpen) renderArchive();
    if (detailOpen) renderDetailMeta();
  }

  /* ------------------------------ sheet & detail ------------------------------ */

  function openSheet(sheet) {
    if (!sheet) return;
    sheet.hidden = false;
    document.body.classList.add('sheet-open');
    requestAnimationFrame(() => requestAnimationFrame(() => sheet.classList.add('show')));
  }

  function closeSheet(sheet) {
    if (!sheet || sheet.hidden) return;
    sheet.classList.remove('show');
    setTimeout(() => {
      if (sheet.classList.contains('show')) return;
      sheet.hidden = true;
      if (!document.querySelector('.sheet:not([hidden])')) {
        document.body.classList.remove('sheet-open');
      }
      if (sheet.id === 'detailSheet') cleanupDetail();
    }, 300);
  }

  function closeDetail() {
    flushDetailSave().then(() => {
      if (currentView === 'calendar') renderCalendar();
      else if (currentView === 'archive') renderArchive();
    });
    closeSheet($('#detailSheet'));
  }

  function cleanupDetail() {
    activeDate = null;
    detailPhotoToken += 1;
    if (detailPhotoUrl) {
      URL.revokeObjectURL(detailPhotoUrl);
      detailPhotoUrl = null;
    }
    const img = $('#detailPhoto');
    if (img) img.removeAttribute('src');
  }

  async function openDetail(key) {
    if (!key || key > getTodayKey()) return;
    if (activeDate && activeDate !== key) await flushDetailSave();
    await flushMainSave();
    activeDate = key;
    const sheet = $('#detailSheet');
    if (!sheet) return;
    if (sheet.hidden) openSheet(sheet);
    setStatus($('#detailStatus'), 'idle');
    renderDetailMeta();
    await renderDetailPhoto();
  }

  function renderDetailMeta() {
    if (!activeDate) return;
    const entry = entries.get(activeDate);
    const dateEl = $('#detailDate');
    if (dateEl) dateEl.textContent = longDate(activeDate);
    const sub = $('#detailSub');
    if (sub) {
      sub.textContent = activeDate === getTodayKey()
        ? 'Hari ini'
        : `Hari ke-${dayOfYear(activeDate)}`;
    }

    const ta = $('#detailSentence');
    if (ta && document.activeElement !== ta) {
      const value = entry ? entry.sentence || '' : '';
      if (ta.value !== value) {
        ta.value = value;
        autosize(ta);
      }
    }
    const count = $('#detailCount');
    if (count && ta) count.textContent = `${ta.value.length}/160`;

    const delBtn = $('#detailDeleteBtn');
    if (delBtn) delBtn.hidden = !entry;
    const removeBtn = $('#detailRemovePhotoBtn');
    if (removeBtn) removeBtn.hidden = !(entry && entry.hasPhoto);
    const shareBtn = $('#detailShareBtn');
    if (shareBtn) shareBtn.disabled = !entry;
    const photoLabel = $('#detailPhotoBtn span');
    if (photoLabel) photoLabel.textContent = entry && entry.hasPhoto ? 'Ganti foto' : 'Tambah foto';
  }

  async function renderDetailPhoto() {
    if (!activeDate) return;
    const date = activeDate;
    const token = ++detailPhotoToken;
    const entry = entries.get(date);
    const img = $('#detailPhoto');
    const empty = $('#detailPhotoEmpty');

    if (detailPhotoUrl) {
      URL.revokeObjectURL(detailPhotoUrl);
      detailPhotoUrl = null;
    }

    if (entry && entry.hasPhoto) {
      const thumb = cachedThumb(date) || await getThumb(date);
      if (token !== detailPhotoToken || activeDate !== date) return;
      if (empty) empty.hidden = Boolean(thumb);
      if (img) {
        if (thumb) {
          img.hidden = false;
          if (img.getAttribute('src') !== thumb) img.src = thumb;
        } else {
          img.hidden = true;
          img.removeAttribute('src');
        }
      }
      try {
        const rec = await dbGet(STORE_PHOTOS, date);
        if (token !== detailPhotoToken || activeDate !== date) return;
        if (rec && rec.blob) {
          detailPhotoUrl = URL.createObjectURL(rec.blob);
          if (empty) empty.hidden = true;
          if (img) img.src = detailPhotoUrl;
        }
      } catch (_) { /* pakai thumbnail */ }
    } else {
      if (img) {
        img.hidden = true;
        img.removeAttribute('src');
      }
      if (empty) empty.hidden = false;
    }
  }

  function choosePhoto(date, mode) {
    photoTarget = date;
    const input = mode === 'gallery' ? $('#galleryInput') : $('#cameraInput');
    if (!input) return;
    input.value = '';
    input.click();
  }

  async function handlePhotoInput(event) {
    const input = event.currentTarget;
    const file = input && input.files && input.files[0];
    const date = photoTarget || getTodayKey();
    photoTarget = null;
    if (input) input.value = '';
    if (!file) return;

    toast('Memproses foto…', 6000);
    try {
      const focusSentence = date === getTodayKey() && currentView === 'today';
      await setPhotoForDate(date, file, { focusSentence });
    } catch (err) {
      console.error(err);
      toast(err && err.message ? err.message : 'Gagal memproses foto', 3200);
    }
  }

  /* ------------------------------ bagikan ------------------------------ */

  function drawCover(ctx, img, x, y, w, h) {
    const iw = img.width || img.naturalWidth || 1;
    const ih = img.height || img.naturalHeight || 1;
    const scale = Math.max(w / iw, h / ih);
    const dw = iw * scale;
    const dh = ih * scale;
    ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  }

  function wrapLines(ctx, text, maxWidth, maxLines) {
    const words = String(text || '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const lines = [];
    let cur = '';
    for (let i = 0; i < words.length; i += 1) {
      const test = cur ? `${cur} ${words[i]}` : words[i];
      if (!cur || ctx.measureText(test).width <= maxWidth) {
        cur = test;
      } else {
        lines.push(cur);
        cur = words[i];
        if (lines.length === maxLines - 1) {
          let rest = cur;
          for (let j = i + 1; j < words.length; j += 1) rest += ` ${words[j]}`;
          let trimmed = rest;
          while (trimmed && ctx.measureText(`${trimmed} …`).width > maxWidth) {
            trimmed = trimmed.slice(0, -1).replace(/\s+$/, '');
          }
          cur = trimmed ? `${trimmed} …` : '…';
          break;
        }
      }
    }
    if (cur) lines.push(cur);
    return lines.slice(0, maxLines);
  }

  async function composeShareCard(date, entry) {
    const W = 1080;
    const H = 1350;
    const PAD = 72;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    const paper = '#f6f0e4';
    const ink = '#221e18';
    const accent = '#b94b2c';
    const muted = '#8c8274';
    const sentence = String(entry && entry.sentence ? entry.sentence : '').trim();

    let img = null;
    try {
      if (entry && entry.hasPhoto) {
        const rec = await dbGet(STORE_PHOTOS, date);
        if (rec && rec.blob) {
          const url = URL.createObjectURL(rec.blob);
          try { img = await loadImageElement(url); } finally { setTimeout(() => URL.revokeObjectURL(url), 1500); }
        }
      }
      if (!img && entry && entry.hasPhoto) {
        const thumb = cachedThumb(date) || await getThumb(date);
        if (thumb) img = await loadImageElement(thumb);
      }
    } catch (_) { img = null; }

    if (img) {
      ctx.fillStyle = '#1a1512';
      ctx.fillRect(0, 0, W, H);
      drawCover(ctx, img, 0, 0, W, H);

      const grad = ctx.createLinearGradient(0, H * 0.38, 0, H);
      grad.addColorStop(0, 'rgba(12,10,9,0)');
      grad.addColorStop(0.6, 'rgba(12,10,9,0.5)');
      grad.addColorStop(1, 'rgba(12,10,9,0.92)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);

      ctx.textAlign = 'left';
      const lines = sentence ? wrapLines(ctx, sentence, W - PAD * 2, 3) : [];
      const lh = 74;
      const bottom = H - 160;
      const top = bottom - Math.max(0, lines.length - 1) * lh;
      const dateY = top - 56;

      ctx.fillStyle = 'rgba(255,248,238,0.74)';
      ctx.font = '600 24px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
      if ('letterSpacing' in ctx) ctx.letterSpacing = '3px';
      ctx.fillText(longDate(date).toUpperCase(), PAD, dateY);
      if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';

      if (lines.length) {
        ctx.fillStyle = '#fff8ee';
        ctx.font = '600 58px Georgia, "Times New Roman", serif';
        lines.forEach((line, i) => ctx.fillText(line, PAD, top + i * lh));
      }

      ctx.fillStyle = 'rgba(255,248,238,0.62)';
      ctx.font = '700 20px system-ui, sans-serif';
      if ('letterSpacing' in ctx) ctx.letterSpacing = '4px';
      ctx.fillText('SATU HARI', PAD, H - 64);
      if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    } else {
      ctx.fillStyle = paper;
      ctx.fillRect(0, 0, W, H);

      ctx.strokeStyle = accent;
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(W / 2, 190, 44, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(W / 2, 190, 13, 0, Math.PI * 2);
      ctx.fill();

      ctx.textAlign = 'center';
      ctx.fillStyle = accent;
      ctx.font = 'italic 600 96px Georgia, serif';
      ctx.fillText('“', W / 2, 370);

      ctx.fillStyle = ink;
      ctx.font = 'italic 600 58px Georgia, "Times New Roman", serif';
      const lines = wrapLines(ctx, sentence || 'Satu hari, satu kalimat.', W - PAD * 2, 6);
      const lh = 80;
      const start = 480;
      lines.forEach((line, i) => ctx.fillText(line, W / 2, start + i * lh));

      ctx.fillStyle = muted;
      ctx.font = '600 25px system-ui, sans-serif';
      if ('letterSpacing' in ctx) ctx.letterSpacing = '2px';
      ctx.fillText(longDate(date).toUpperCase(), W / 2, H - 190);
      if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';

      ctx.fillStyle = ink;
      ctx.font = '700 20px system-ui, sans-serif';
      if ('letterSpacing' in ctx) ctx.letterSpacing = '4px';
      ctx.fillText('SATU HARI', W / 2, H - 90);
      if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    }

    const blob = await toBlob(canvas, 'image/jpeg', 0.9);
    canvas.width = 0;
    canvas.height = 0;
    return blob;
  }

  function downloadBlob(blob, filename) {
    const bridge = window.SatuHariAndroid;
    if (bridge && typeof bridge.saveFile === 'function') {
      const reader = new FileReader();
      reader.onload = () => {
        const base64 = String(reader.result || '').split(',')[1] || '';
        try {
          bridge.saveFile(filename, blob.type || 'application/octet-stream', base64);
        } catch (_) {
          toast('Gagal menyimpan berkas');
        }
      };
      reader.onerror = () => toast('Gagal menyiapkan berkas');
      reader.readAsDataURL(blob);
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  async function shareDay(date) {
    await flushMainSave();
    await flushDetailSave();
    const entry = entries.get(date);
    if (!entry) {
      toast('Belum ada yang bisa dibagikan');
      return;
    }
    toast('Menyiapkan kartu…', 6000);
    try {
      const blob = await composeShareCard(date, entry);
      const file = new File([blob], `satu-hari-${date}.jpg`, { type: 'image/jpeg' });
      if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: 'Satu Hari', text: entry.sentence || '' });
          return;
        } catch (err) {
          if (err && err.name === 'AbortError') return;
        }
      }
      downloadBlob(blob, `satu-hari-${date}.jpg`);
      toast('Kartu diunduh');
    } catch (err) {
      console.error(err);
      const text = `${entry.sentence || ''}\n\n— Satu Hari, ${mediumDate(date)}`.trim();
      if (navigator.share) {
        try { await navigator.share({ text }); return; } catch (_) {}
      }
      toast('Gagal membuat kartu');
    }
  }

  /* ------------------------------ cadangan ------------------------------ */

  function blobToDataURL(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  async function exportData() {
    const btn = $('#exportRow');
    if (btn) btn.disabled = true;
    toast('Menyiapkan cadangan…', 6000);
    try {
      const list = Array.from(entries.values()).sort((a, b) => a.date.localeCompare(b.date));
      const photos = {};
      const exported = [];
      for (const entry of list) {
        const copy = { ...entry };
        if (entry.hasPhoto) {
          const thumb = cachedThumb(entry.date) || await getThumb(entry.date);
          if (thumb) copy.thumb = thumb;
          try {
            const rec = await dbGet(STORE_PHOTOS, entry.date);
            if (rec && rec.blob) photos[entry.date] = await blobToDataURL(rec.blob);
          } catch (_) { /* lewati foto yang rusak */ }
          copy.hasPhoto = Boolean(copy.thumb || photos[entry.date]);
        }
        exported.push(copy);
      }
      const payload = {
        app: 'satu-hari',
        version: 1,
        exportedAt: new Date().toISOString(),
        entries: exported,
        photos
      };
      const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
      downloadBlob(blob, `satu-hari-${getTodayKey()}.json`);
      toast('Cadangan diunduh');
    } catch (err) {
      console.error(err);
      toast('Gagal mengekspor data');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function importData(file) {
    toast('Membaca cadangan…', 8000);
    try {
      const data = JSON.parse(await file.text());
      if (!data || !Array.isArray(data.entries)) throw new Error('Format tidak dikenal');
      if (data.app && data.app !== 'satu-hari') throw new Error('Bukan cadangan Satu Hari');

      const todayKey = getTodayKey();
      const seen = new Set();
      const items = [];
      let skipped = 0;

      for (const raw of data.entries) {
        if (!raw || typeof raw.date !== 'string' || !isValidDateKey(raw.date) || raw.date > todayKey) {
          skipped += 1;
          continue;
        }
        if (seen.has(raw.date)) {
          skipped += 1;
          continue;
        }
        seen.add(raw.date);

        const sentence = String(raw.sentence || '').slice(0, 160);
        let thumb = typeof raw.thumb === 'string' && raw.thumb.startsWith('data:image/') ? raw.thumb : null;
        const extraThumb = data.thumbs && data.thumbs[raw.date];
        if (!thumb && typeof extraThumb === 'string' && extraThumb.startsWith('data:image/')) thumb = extraThumb;

        const photoData = data.photos && data.photos[raw.date];
        let blob = null;
        if (typeof photoData === 'string' && photoData.startsWith('data:image/')) {
          try { blob = await (await fetch(photoData)).blob(); } catch (_) { blob = null; }
          if (blob && !thumb) {
            try {
              const processed = await processImage(blob);
              thumb = processed.thumb;
              blob = processed.blob;
            } catch (_) { /* simpan blob asli tanpa thumbnail */ }
          }
        }

        const hasPhoto = Boolean(blob || thumb);
        if (!hasPhoto && !sentence.trim()) {
          skipped += 1;
          continue;
        }
        items.push({
          entry: {
            date: raw.date,
            sentence,
            hasPhoto,
            createdAt: Number(raw.createdAt) || Date.now(),
            updatedAt: Number(raw.updatedAt) || Date.now()
          },
          blob,
          thumb: hasPhoto ? thumb : null
        });
      }

      if (!items.length) {
        toast('Tidak ada catatan valid di cadangan', 3200);
        return;
      }

      const overwrite = items.filter((item) => entries.has(item.entry.date)).length;
      const message = `Impor ${items.length} catatan${overwrite ? `, ${overwrite} tanggal ditimpa` : ''}?`;
      if (!confirm(message)) {
        toast('Impor dibatalkan');
        return;
      }

      await dbApply({
        putEntries: items.map((item) => item.entry),
        putPhotos: items.filter((item) => item.blob).map((item) => ({ date: item.entry.date, blob: item.blob })),
        deletePhotos: items.filter((item) => !item.blob).map((item) => item.entry.date),
        putThumbs: items.filter((item) => item.thumb).map((item) => ({ date: item.entry.date, thumb: item.thumb })),
        deleteThumbs: items.filter((item) => !item.thumb).map((item) => item.entry.date)
      });

      for (const item of items) {
        if (item.thumb) thumbs.set(item.entry.date, item.thumb);
        else forgetThumb(item.entry.date);
      }
      await loadEntries();
      dataVersion += 1;
      await cleanupOrphans();
      renderAll();
      toast(`${items.length} catatan diimpor${skipped ? `, ${skipped} dilewati` : ''}`, 3200);
    } catch (err) {
      console.error(err);
      toast(err && err.message ? err.message : 'File cadangan tidak valid', 3200);
    }
  }

  async function deleteAllData() {
    if (!entries.size) {
      toast('Belum ada data untuk dihapus');
      return;
    }
    if (!confirm('Hapus semua catatan dan foto? Tindakan ini tidak bisa dibatalkan.')) return;
    try {
      if (mainTimer) { clearTimeout(mainTimer); mainTimer = null; }
      if (detailTimer) { clearTimeout(detailTimer); detailTimer = null; }
      await Promise.all([dbClear(STORE_ENTRIES), dbClear(STORE_PHOTOS), dbClear(STORE_THUMBS)]);
      entries.clear();
      thumbs.clear();
      thumbLoads.clear();
      dataVersion += 1;
      try { localStorage.removeItem(DRAFT_KEY); } catch (_) {}
      const input = $('#sentenceInput');
      if (input) {
        input.value = '';
        autosize(input);
        updateMainCount();
      }
      if (activeDate) {
        activeDate = null;
        closeSheet($('#detailSheet'));
      }
      renderAll();
      updateStorageInfo();
      toast('Semua data dihapus');
    } catch (err) {
      console.error(err);
      toast('Gagal menghapus data');
    }
  }

  /* ------------------------------ simpan otomatis ------------------------------ */

  const DRAFT_KEY = 'satu-hari-draft';

  function readDraft() {
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (!raw) return null;
      const draft = JSON.parse(raw);
      if (!draft || typeof draft.date !== 'string' || !isValidDateKey(draft.date)) return null;
      return {
        date: draft.date,
        sentence: String(draft.sentence || '').slice(0, 160),
        updatedAt: Number(draft.updatedAt) || 0
      };
    } catch (_) {
      return null;
    }
  }

  function saveDraft(date, sentence) {
    if (!date) return;
    const value = String(sentence || '').replace(/[ \t]+$/, '').slice(0, 160);
    const existing = readDraft();
    const cur = entries.get(date);
    if (cur && (cur.sentence || '') === value) {
      if (!existing || existing.date === date) {
        try { localStorage.removeItem(DRAFT_KEY); } catch (_) {}
      }
      return;
    }
    if (existing && existing.date === date && existing.sentence === value) return;
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ date, sentence: value, updatedAt: Date.now() }));
    } catch (_) { /* localStorage tidak tersedia */ }
  }

  function clearDraft(date, sentence) {
    const draft = readDraft();
    if (!draft) return;
    if (draft.date === date && draft.sentence === String(sentence || '').replace(/[ \t]+$/, '').slice(0, 160)) {
      try { localStorage.removeItem(DRAFT_KEY); } catch (_) {}
    }
  }

  function clearDraftForDate(date) {
    const draft = readDraft();
    if (draft && draft.date === date) {
      try { localStorage.removeItem(DRAFT_KEY); } catch (_) {}
    }
  }

  function captureDraftFromInputs() {
    const input = $('#sentenceInput');
    if (input) saveDraft(mainDate, input.value);
    const detailSheet = $('#detailSheet');
    if (activeDate && detailSheet && !detailSheet.hidden) {
      const ta = $('#detailSentence');
      if (ta) saveDraft(activeDate, ta.value);
    }
  }

  async function restoreDraft() {
    const draft = readDraft();
    if (!draft) return;
    if (draft.date > getTodayKey()) {
      try { localStorage.removeItem(DRAFT_KEY); } catch (_) {}
      return;
    }
    const cur = entries.get(draft.date);
    const curSentence = cur ? cur.sentence || '' : '';
    const curUpdated = cur ? Number(cur.updatedAt) || 0 : 0;
    if (draft.sentence === curSentence || (cur && curUpdated > draft.updatedAt)) {
      try { localStorage.removeItem(DRAFT_KEY); } catch (_) {}
      return;
    }
    await patchEntry(draft.date, { sentence: draft.sentence });
    if (draft.date === mainDate) {
      const input = $('#sentenceInput');
      if (input && document.activeElement !== input) {
        input.value = draft.sentence;
        autosize(input);
        updateMainCount();
      }
    }
    try { localStorage.removeItem(DRAFT_KEY); } catch (_) {}
    toast('Draft yang belum tersimpan dipulihkan', 3200);
  }

  function scheduleMainSave() {
    if (mainTimer) clearTimeout(mainTimer);
    const input = $('#sentenceInput');
    if (input) saveDraft(mainDate, input.value);
    setStatus($('#saveStatus'), 'saving');
    mainTimer = setTimeout(() => { flushMainSave(mainDate); }, 450);
  }

  async function flushMainSave(date = mainDate) {
    if (mainTimer) {
      clearTimeout(mainTimer);
      mainTimer = null;
    }
    const input = $('#sentenceInput');
    if (!input) return;
    const targetDate = date || mainDate;
    const value = input.value.replace(/[ \t]+$/, '').slice(0, 160);
    const cur = entries.get(targetDate);
    if ((cur ? cur.sentence || '' : '') === value) {
      clearDraft(targetDate, value);
      if (value && targetDate === mainDate) setStatus($('#saveStatus'), 'saved');
      return;
    }
    try {
      await patchEntry(targetDate, { sentence: value });
      clearDraft(targetDate, value);
      if (targetDate === mainDate) setStatus($('#saveStatus'), 'saved');
    } catch (err) {
      console.error(err);
      toast('Gagal menyimpan kalimat');
      if (targetDate === mainDate) setStatus($('#saveStatus'), 'idle');
    }
  }

  function scheduleDetailSave() {
    if (detailTimer) clearTimeout(detailTimer);
    const ta = $('#detailSentence');
    if (activeDate && ta) saveDraft(activeDate, ta.value);
    setStatus($('#detailStatus'), 'saving');
    detailTimer = setTimeout(() => { flushDetailSave(); }, 450);
  }

  async function flushDetailSave() {
    if (detailTimer) {
      clearTimeout(detailTimer);
      detailTimer = null;
    }
    if (!activeDate) return;
    const ta = $('#detailSentence');
    if (!ta) return;
    const date = activeDate;
    const value = ta.value.replace(/[ \t]+$/, '').slice(0, 160);
    const cur = entries.get(date);
    if ((cur ? cur.sentence || '' : '') === value) {
      clearDraft(date, value);
      if (value && activeDate === date) setStatus($('#detailStatus'), 'saved');
      return;
    }
    try {
      await patchEntry(date, { sentence: value });
      clearDraft(date, value);
      if (activeDate === date) setStatus($('#detailStatus'), 'saved');
    } catch (err) {
      console.error(err);
      toast('Gagal menyimpan kalimat');
    }
  }

  /* ------------------------------ pengaturan ------------------------------ */

  function applyVersionLabel() {
    const el = $('#aboutVersion');
    if (!el) return;
    let version = APP_VERSION;
    const bridge = window.SatuHariAndroid;
    if (bridge && typeof bridge.version === 'function') {
      try { version = bridge.version() || version; } catch (_) { /* pakai versi web */ }
    }
    el.textContent = `Satu Hari · v${version}`;
  }

  async function updateStorageInfo() {
    const el = $('#storageInfo');
    if (!el) return;
    let usage = 0;
    try {
      if (navigator.storage && typeof navigator.storage.estimate === 'function') {
        const est = await navigator.storage.estimate();
        usage = est.usage || 0;
      }
    } catch (_) { usage = 0; }
    const parts = [`${entries.size} catatan`];
    if (usage > 0) parts.push(`${formatBytes(usage)} terpakai`);
    el.textContent = parts.join(' · ');
  }

  function detectInstallRow() {
    const row = $('#installRow');
    if (!row) return;
    const standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone;
    if (standalone) {
      row.hidden = true;
      return;
    }
    if (installEvent) {
      row.hidden = false;
      row.dataset.ios = '';
      return;
    }
    const iOS = /iP(hone|ad|od)/.test(navigator.userAgent);
    row.hidden = !iOS;
    row.dataset.ios = iOS ? '1' : '';
  }

  async function openSettings() {
    applyTheme();
    applyPhotoQualityUI();
    openSheet($('#settingsSheet'));
    updateStorageInfo();
    detectInstallRow();
  }

  async function handleInstallRow() {
    if (installEvent) {
      try {
        installEvent.prompt();
        await installEvent.userChoice;
      } catch (_) { /* diabaikan */ }
      installEvent = null;
      const row = $('#installRow');
      if (row) row.hidden = true;
      return;
    }
    toast('Buka menu browser, lalu pilih “Tambahkan ke Layar Utama”.', 5500);
  }

  /* ------------------------------ navigasi ------------------------------ */

  function switchView(name, { push = true } = {}) {
    const next = ['today', 'calendar', 'archive'].includes(name) ? name : 'today';
    const changed = next !== currentView;
    currentView = next;
    $$('.view').forEach((view) => {
      view.hidden = view.id !== `view-${currentView}`;
    });
    $$('.tab').forEach((tab) => {
      tab.setAttribute('aria-selected', String(tab.dataset.view === currentView));
    });
    if (changed && push && !isAndroidApp) {
      try { history.pushState({ view: currentView }, ''); } catch (_) {}
    }
    if (currentView === 'calendar') renderCalendar();
    if (currentView === 'archive') renderArchive();
    window.scrollTo(0, 0);
  }

  function checkDayRollover() {
    const key = getTodayKey();
    if (key === lastTodayKey) return;
    const oldDate = mainDate;
    const input = $('#sentenceInput');
    const oldValue = input ? input.value : null;
    lastTodayKey = key;

    if (oldValue !== null) saveDraft(oldDate, oldValue);
    if (currentView === 'today' && activeDate === null) {
      if (input) flushMainSave(oldDate);
      mainDate = key;
      if (input) {
        input.value = entries.get(key) ? entries.get(key).sentence || '' : '';
        autosize(input);
        updateMainCount();
      }
    } else {
      mainDate = key;
    }
    renderAll();
  }

  function installGlobalHandlers() {
    window.SatuHariBack = () => {
      const detail = $('#detailSheet');
      if (detail && !detail.hidden) {
        closeDetail();
        return '1';
      }
      const settings = $('#settingsSheet');
      if (settings && !settings.hidden) {
        closeSheet(settings);
        return '1';
      }
      if (currentView !== 'today') {
        switchView('today', { push: false });
        return '1';
      }
      return '0';
    };
    window.SatuHariFlush = () => {
      captureDraftFromInputs();
      flushMainSave();
      flushDetailSave();
      return '1';
    };
  }

  function registerSW() {
    if (window.SatuHariAndroid) return;
    if (!('serviceWorker' in navigator)) return;
    if (!/^https?:$/.test(location.protocol)) return;
    const register = () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    };
    if (document.readyState === 'complete') register();
    else window.addEventListener('load', register, { once: true });
  }

  /* ------------------------------ event ------------------------------ */

  function bindEvents() {
    $('#brandBtn')?.addEventListener('click', () => switchView('today'));
    $('#streakBtn')?.addEventListener('click', () => switchView('calendar'));
    $('#settingsBtn')?.addEventListener('click', openSettings);
    $$('.tab').forEach((tab) => tab.addEventListener('click', () => switchView(tab.dataset.view)));

    $('#cameraBtn')?.addEventListener('click', () => choosePhoto(getTodayKey(), 'camera'));
    $('#galleryBtn')?.addEventListener('click', () => choosePhoto(getTodayKey(), 'gallery'));
    $('#changePhotoBtn')?.addEventListener('click', () => choosePhoto(getTodayKey(), 'camera'));
    $('#removePhotoBtn')?.addEventListener('click', async () => {
      if (!confirm('Hapus foto hari ini? Kalimat tetap disimpan.')) return;
      try {
        await removePhoto(getTodayKey());
      } catch (err) {
        console.error(err);
        toast('Gagal menghapus foto');
      }
    });
    $('#shareTodayBtn')?.addEventListener('click', () => shareDay(getTodayKey()));
    $('#photoImg')?.addEventListener('click', () => openDetail(getTodayKey()));
    $('#weekCalendarBtn')?.addEventListener('click', () => switchView('calendar'));

    $('#cameraInput')?.addEventListener('change', handlePhotoInput);
    $('#galleryInput')?.addEventListener('change', handlePhotoInput);
    $('#importInput')?.addEventListener('change', (event) => {
      const input = event.currentTarget;
      const file = input.files && input.files[0];
      input.value = '';
      if (file) importData(file);
    });

    const input = $('#sentenceInput');
    if (input) {
      input.addEventListener('input', () => {
        updateMainCount();
        autosize(input);
        scheduleMainSave();
      });
      input.addEventListener('blur', () => { flushMainSave(); });
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault();
          input.blur();
          flushMainSave();
        }
      });
    }

    const detailSentence = $('#detailSentence');
    if (detailSentence) {
      detailSentence.addEventListener('input', () => {
        const count = $('#detailCount');
        if (count) count.textContent = `${detailSentence.value.length}/160`;
        autosize(detailSentence);
        scheduleDetailSave();
      });
      detailSentence.addEventListener('blur', () => { flushDetailSave(); });
      detailSentence.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault();
          detailSentence.blur();
          flushDetailSave();
        }
      });
    }

    $('#detailSheet')?.addEventListener('click', (event) => {
      if (event.target.closest('[data-close="detail"]')) closeDetail();
    });
    $('#settingsSheet')?.addEventListener('click', (event) => {
      if (event.target.closest('[data-close="settings"]')) closeSheet($('#settingsSheet'));
    });

    $('#detailPhotoBtn')?.addEventListener('click', () => { if (activeDate) choosePhoto(activeDate, 'camera'); });
    $('#detailGalleryBtn')?.addEventListener('click', () => { if (activeDate) choosePhoto(activeDate, 'gallery'); });
    $('#detailAddPhoto')?.addEventListener('click', () => { if (activeDate) choosePhoto(activeDate, 'camera'); });
    $('#detailShareBtn')?.addEventListener('click', () => { if (activeDate) shareDay(activeDate); });
    $('#detailRemovePhotoBtn')?.addEventListener('click', async () => {
      if (!activeDate) return;
      const date = activeDate;
      if (!confirm(`Hapus foto ${mediumDate(date)}? Kalimat tetap disimpan.`)) return;
      try {
        await removePhoto(date);
      } catch (err) {
        console.error(err);
        toast('Gagal menghapus foto');
      }
    });
    $('#detailDeleteBtn')?.addEventListener('click', async () => {
      if (!activeDate) return;
      const date = activeDate;
      if (!confirm(`Hapus catatan ${mediumDate(date)}?`)) return;
      try {
        await deleteEntry(date);
        toast('Catatan dihapus');
      } catch (err) {
        console.error(err);
        toast('Gagal menghapus catatan');
      }
    });

    $('#calPrev')?.addEventListener('click', () => {
      viewMonth = new Date(viewMonth.getFullYear(), viewMonth.getMonth() - 1, 1);
      renderCalendar();
    });
    $('#calNext')?.addEventListener('click', () => {
      const next = new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 1);
      const now = new Date();
      if (next.getFullYear() > now.getFullYear() || (next.getFullYear() === now.getFullYear() && next.getMonth() > now.getMonth())) return;
      viewMonth = next;
      renderCalendar();
    });

    $('#searchInput')?.addEventListener('input', () => {
      if (searchTimer) clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        searchTimer = null;
        renderArchive();
      }, 120);
    });

    $$('[data-theme-pref]').forEach((btn) => {
      btn.addEventListener('click', () => setThemePref(btn.dataset.themePref));
    });

    $$('[data-quality-pref]').forEach((btn) => {
      btn.addEventListener('click', () => setPhotoQualityPref(btn.dataset.qualityPref));
    });

    $('#exportRow')?.addEventListener('click', exportData);
    $('#importRow')?.addEventListener('click', () => $('#importInput')?.click());
    $('#deleteAllRow')?.addEventListener('click', deleteAllData);
    $('#installRow')?.addEventListener('click', handleInstallRow);

    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      if (!$('#detailSheet').hidden) closeDetail();
      else if (!$('#settingsSheet').hidden) closeSheet($('#settingsSheet'));
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        captureDraftFromInputs();
        flushMainSave();
        flushDetailSave();
      } else {
        checkDayRollover();
      }
    });

    window.addEventListener('pagehide', () => {
      captureDraftFromInputs();
      flushMainSave();
      flushDetailSave();
    });

    window.addEventListener('popstate', (event) => {
      if (isAndroidApp) return;
      const view = event.state && event.state.view ? event.state.view : 'today';
      switchView(view, { push: false });
    });

    if (window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      if (typeof mq.addEventListener === 'function') {
        mq.addEventListener('change', () => {
          if (readThemePref() === 'system') applyTheme();
        });
      }
    }

    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      installEvent = event;
      detectInstallRow();
    });

    window.addEventListener('appinstalled', () => {
      installEvent = null;
      const row = $('#installRow');
      if (row) row.hidden = true;
    });
  }

  /* ------------------------------ init ------------------------------ */

  async function init() {
    applyTheme();
    applyPhotoQualityUI();
    applyVersionLabel();
    installGlobalHandlers();
    bindEvents();
    mainDate = getTodayKey();
    try {
      await loadEntries();
    } catch (err) {
      console.error(err);
      toast('Penyimpanan lokal tidak tersedia. Aplikasi tetap bisa dibuka.', 6000);
    }
    try {
      await restoreDraft();
    } catch (err) {
      console.warn('Draft tidak bisa dipulihkan', err);
    }
    await cleanupOrphans();
    renderAll();
    lastTodayKey = getTodayKey();
    if (!isAndroidApp) {
      try { history.replaceState({ view: currentView }, ''); } catch (_) {}
    }
    setInterval(checkDayRollover, 30000);
    registerSW();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
