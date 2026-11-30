/* مرور لغت — همهٔ داده‌ها فقط روی همین گوشی (IndexedDB) */
(function () {
  'use strict';
  var S = window.Sched, fa = S.fa;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };

  /* ---------- پایگاه داده ---------- */
  var db;
  function openDB() {
    return new Promise(function (ok, bad) {
      var r = indexedDB.open('vocab-review', 1);
      r.onupgradeneeded = function () {
        var d = r.result;
        if (!d.objectStoreNames.contains('cards')) d.createObjectStore('cards', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', { keyPath: 'k' });
        if (!d.objectStoreNames.contains('revlog')) d.createObjectStore('revlog', { keyPath: 'id', autoIncrement: true });
      };
      r.onsuccess = function () { db = r.result; ok(db); };
      r.onerror = function () { bad(r.error); };
    });
  }
  function tx(stores, mode, fn) {
    return new Promise(function (ok, bad) {
      var t = db.transaction(stores, mode), out;
      t.oncomplete = function () { ok(out); };
      t.onerror = t.onabort = function () { bad(t.error); };
      out = fn(t);
    });
  }
  function getAll(store) {
    return new Promise(function (ok, bad) {
      var r = db.transaction(store).objectStore(store).getAll();
      r.onsuccess = function () { ok(r.result); }; r.onerror = function () { bad(r.error); };
    });
  }
  function putCards(list) { return tx(['cards'], 'readwrite', function (t) { var s = t.objectStore('cards'); list.forEach(function (c) { s.put(c); }); }); }
  function delCard(id) { return tx(['cards'], 'readwrite', function (t) { t.objectStore('cards').delete(id); }); }
  function setMeta(k, v) { return tx(['meta'], 'readwrite', function (t) { t.objectStore('meta').put({ k: k, v: v }); }); }

  /* ---------- وضعیت ---------- */
  var cards = [], meta = { settings: {}, stats: null, lastBackup: 0, reminderTime: '21:00' };
  var current = null, showingBack = false, undoStack = [], waitTimer = 0, editingNote = false;
  function cfg() { return S.cfgOf(meta.settings); }
  function uid() { return (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)); }
  function keyOf(w) { return normWord(w).toLowerCase(); }
  function normWord(w) { return String(w || '').replace(/\s+/g, ' ').trim(); }
  function normFa(s) { return String(s || '').replace(/ي/g, 'ی').replace(/ك/g, 'ک').trim(); }
  function toLatinDigits(s) { return String(s).replace(/[۰-۹]/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'.indexOf(d); }).replace(/[٠-٩]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'.indexOf(d); }); }

  async function load() {
    await openDB();
    cards = await getAll('cards');
    (await getAll('meta')).forEach(function (m) { meta[m.k] = m.v; });
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
    render();
  }

  /* ---------- صف و نمایش ---------- */
  function queue() { return S.buildQueue(cards, Date.now(), meta.settings, meta.stats); }

  function render() {
    clearTimeout(waitTimer);
    var q = queue(), now = Date.now();
    var countEl = $('count');
    countEl.innerHTML = '<b>' + fa(q.total) + ' کارت برای امروز</b>' +
      (q.total ? '<small>' + [q.counts.fresh ? fa(q.counts.fresh) + ' تازه' : '', q.counts.learn ? fa(q.counts.learn) + ' در حال یادگیری' : '', q.counts.review ? fa(q.counts.review) + ' مرور' : ''].filter(Boolean).join(' · ') + '</small>' : '');
    $('undoBtn').hidden = !undoStack.length;
    setBadge(q.total);

    if (!cards.length) { current = null; return renderEmpty(); }
    if (!q.next) { current = null; return renderDone(q); }
    if (!current || current.id !== q.next.id || !showingBack) { current = q.next; showingBack = false; }
    current = cards.find(function (c) { return c.id === current.id; }) || q.next;
    showingBack ? renderBack() : renderFront();
  }

  function renderEmpty() {
    $('stage').classList.remove('on-back');
    $('stage').innerHTML = '<div class="empty-state"><h2>هنوز لغتی ندارید</h2><p>فایل CSV لغت‌های هر ویدیو را وارد کنید یا یک لغت را دستی بنویسید.</p>' +
      '<button class="btn pri" data-act="import">افزودن فایل</button><button class="btn" data-act="add">افزودن یک لغت</button>' + iosHint() + '</div>';
    $('actions').innerHTML = '';
  }
  function renderDone(q) {
    $('stage').classList.remove('on-back');
    var msg = 'مرور امروز تمام شد.';
    var sub = '';
    if (q.nextLearnAt) {
      var mins = Math.max(1, Math.round((q.nextLearnAt - Date.now()) / 60000));
      sub = 'کارت بعدی تا ' + fa(mins) + ' دقیقهٔ دیگر برمی‌گردد.';
      waitTimer = setTimeout(render, Math.max(1000, q.nextLearnAt - Date.now() - S.cfgOf(meta.settings).learnAheadMin * 60000 + 500));
    } else {
      var tom = S.buildQueue(cards, S.dayStart(q.day + 1, cfg()) + 60000, meta.settings, null);
      var nextDay = cards.filter(function (c) { return !c.suspended && c.type === 'review'; }).reduce(function (m, c) { return Math.min(m, c.dueDay); }, Infinity);
      sub = tom.total ? 'فردا ' + fa(tom.total) + ' کارت منتظر شماست.' : nextDay < Infinity ? 'مرور بعدی ' + S.label({ days: nextDay - q.day }) + ' دیگر.' : '';
    }
    var backupNote = (Date.now() - (meta.lastBackup || 0) > 7 * 864e5) ? '<button class="btn" data-act="backup">پشتیبان‌گیری (هفته‌ای یک بار)</button>' : '';
    $('stage').innerHTML = '<div class="empty-state"><h2>' + msg + '</h2><p>' + sub + '</p>' + backupNote + '</div>';
    $('actions').innerHTML = '';
  }

  function speakBtn() {
    return '<button class="speak" data-act="speak" aria-label="پخش تلفظ"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/></svg></button>';
  }

  function renderFront() {
    var c = current;
    $('stage').classList.remove('on-back');
    $('stage').innerHTML = '<div class="card front" data-act="flip">' +
      '<div class="wordrow"><span class="word en">' + esc(c.word) + '</span></div>' +
      '<div class="wordrow">' + speakBtn() + '</div>' +
      '<div class="hint">' + (c.type === 'new' ? 'لغت تازه' : c.type === 'review' ? '' : 'در حال یادگیری') + '</div></div>';
    $('actions').innerHTML = '<button class="show" data-act="flip">نمایش پاسخ</button>';
    if (meta.settings.autoSpeak) speak(c.word);
  }

  function highlight(example, word) {
    var e = esc(example), w = normWord(word);
    if (!w) return e;
    var stem = w.length > 4 ? w.slice(0, w.length - (w.endsWith('e') ? 1 : 0)) : w;
    try { return e.replace(new RegExp('\\b(' + stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[a-z]*)', 'gi'), '<mark>$1</mark>'); } catch (_) { return e; }
  }

  function renderBack() {
    var c = current, pv = S.preview(c, Date.now(), meta.settings);
    $('stage').classList.add('on-back');
    var info = [];
    if (c.reps) info.push(fa(c.reps) + ' بار مرور');
    if (c.lapses) info.push(fa(c.lapses) + ' بار فراموشی');
    if (c.type === 'review' && c.ivl) info.push('فاصلهٔ فعلی ' + S.label({ days: c.ivl }));
    $('stage').innerHTML = '<div class="card back">' +
      '<div class="wordrow"><span class="word en">' + esc(c.word) + '</span>' + speakBtn() + '</div>' +
      (c.ipa ? '<div class="ipa en">' + esc(c.ipa) + '</div>' : '') +
      '<div class="sep"></div>' +
      '<div class="meaning">' + esc(c.meaning || '—') + '</div>' +
      (c.example ? '<div class="field"><h3>کاربرد در جمله</h3><div class="example en">' + highlight(c.example, c.word) + '</div></div>' : '') +
      '<div class="field"><h3>نکته‌های مهم</h3>' +
        (editingNote ? '<textarea class="noteedit" id="noteEdit" placeholder="نکته‌ای که می‌خواهید یادتان بماند…">' + esc(c.notes || '') + '</textarea><button class="linkbtn" data-act="saveNote">ذخیرهٔ یادداشت</button>'
          : '<div class="notes' + (c.notes ? '' : ' empty') + '">' + esc(c.notes || 'هنوز نکته‌ای ننوشته‌اید.') + '</div><button class="linkbtn" data-act="editNote">' + (c.notes ? 'ویرایش نکته‌ها' : 'افزودن نکته') + '</button>') +
      '</div>' +
      '<div class="chips">' + (c.level ? '<span class="chip lvl">سطح: <bdi>' + esc(c.level) + '</bdi></span>' : '') +
        (c.video ? '<span class="chip" title="' + esc(c.video) + '">ویدیو: <bdi>' + esc(c.video) + '</bdi></span>' : '') + '</div>' +
      (info.length ? '<div class="muted" style="text-align:center">' + info.join(' · ') + ' · <button class="linkbtn" data-act="editCard" style="font-size:13px">ویرایش کارت</button></div>'
        : '<div style="text-align:center"><button class="linkbtn" data-act="editCard" style="font-size:13px">ویرایش کارت</button></div>') +
      '</div>';
    var names = ['بلد نبودم', 'سخت بود', 'خوب بود', 'آسان بود'];
    $('actions').innerHTML = '<div class="answers">' + [1, 2, 3, 4].map(function (e) {
      return '<button class="ans a' + e + '" data-act="ans" data-e="' + e + '"><small>' + pv[e - 1] + '</small><b>' + names[e - 1] + '</b></button>';
    }).join('') + '</div>';
    if (editingNote) { var t = $('noteEdit'); t.focus(); t.setSelectionRange(t.value.length, t.value.length); }
  }

  async function doAnswer(e) {
    if (!current) return;
    if (editingNote) await saveNote();
    var before = Object.assign({}, current), now = Date.now();
    var statsBefore = meta.stats ? Object.assign({}, meta.stats) : null;
    var r = S.answer(current, e, now, meta.settings), c = r.card;
    var today = S.dayNum(now, cfg());
    var st = meta.stats && meta.stats.day === today ? Object.assign({}, meta.stats) : { day: today, newDone: 0, revDone: 0 };
    if (before.type === 'new') st.newDone++; else if (before.type === 'review') st.revDone++;
    meta.stats = st;
    replaceCard(c);
    var logId = await tx(['cards', 'meta', 'revlog'], 'readwrite', function (t) {
      t.objectStore('cards').put(c);
      t.objectStore('meta').put({ k: 'stats', v: st });
      var req = t.objectStore('revlog').add({ cid: c.id, t: now, ease: e, type: before.type, ivl: c.ivl, lastIvl: before.ivl || 0, factor: c.ease });
      var box = {}; req.onsuccess = function () { box.id = req.result; }; return box;
    });
    undoStack.push({ card: before, stats: statsBefore, logId: logId && logId.id });
    if (undoStack.length > 20) undoStack.shift();
    if (r.leech) toast('«' + c.word + '» بارها فراموش شده؛ شاید یک نکته یا مثال تازه کمک کند.');
    showingBack = false; editingNote = false; current = null;
    render();
  }
  async function undo() {
    var u = undoStack.pop(); if (!u) return;
    replaceCard(u.card); meta.stats = u.stats;
    await tx(['cards', 'meta', 'revlog'], 'readwrite', function (t) {
      t.objectStore('cards').put(u.card);
      t.objectStore('meta').put({ k: 'stats', v: u.stats });
      if (u.logId) t.objectStore('revlog').delete(u.logId);
    });
    current = u.card; showingBack = true; editingNote = false;
    render(); toast('پاسخ قبلی برگشت.');
  }
  function replaceCard(c) { var i = cards.findIndex(function (x) { return x.id === c.id; }); if (i >= 0) cards[i] = c; else cards.push(c); }

  async function saveNote() {
    var t = $('noteEdit'); if (!t || !current) return;
    current = Object.assign({}, current, { notes: normFa(t.value) });
    replaceCard(current); await putCards([current]);
    editingNote = false;
  }

  /* ---------- تلفظ ---------- */
  var voice = null;
  function pickVoice() {
    if (!('speechSynthesis' in window)) return;
    var vs = speechSynthesis.getVoices().filter(function (v) { return /^en[-_]US/i.test(v.lang); });
    var pref = ['Samantha', 'Ava', 'Allison', 'Google US English', 'Microsoft Aria', 'Microsoft Jenny', 'Alex'];
    voice = null;
    for (var i = 0; i < pref.length && !voice; i++) voice = vs.find(function (v) { return v.name.indexOf(pref[i]) >= 0; }) || null;
    voice = voice || vs.find(function (v) { return v.localService; }) || vs[0] || null;
  }
  if ('speechSynthesis' in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
  function speak(text) {
    if (!('speechSynthesis' in window)) { toast('این مرورگر پخش صدا ندارد.'); return; }
    speechSynthesis.cancel();
    var u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-US'; if (voice) u.voice = voice; u.rate = 0.9;
    speechSynthesis.speak(u);
  }

  /* ---------- CSV ---------- */
  function parseCSV(text) {
    text = text.replace(/^﻿/, '');
    var rows = [], row = [], f = '', q = false, i = 0, ch;
    var delim = (text.split('\n')[0].split('\t').length > text.split('\n')[0].split(',').length) ? '\t' : ',';
    for (; i < text.length; i++) {
      ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
        else f += ch;
      } else if (ch === '"') q = true;
      else if (ch === delim) { row.push(f); f = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
      else f += ch;
    }
    if (f !== '' || row.length) { row.push(f); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (x) { return x.trim() !== ''; }); });
  }
  var COLS = {
    word: ['word', 'لغت', 'کلمه', 'english'],
    meaning: ['persian_meaning', 'meaning', 'معنی', 'persian', 'translation'],
    example: ['example_sentence', 'example', 'sentence', 'مثال', 'جمله'],
    video: ['video_title', 'video', 'ویدیو', 'source'],
    level: ['level', 'سطح', 'cefr'],
    notes: ['notes', 'note', 'نکته', 'نکات', 'tips'],
    ipa: ['ipa', 'pronunciation', 'phonetic', 'تلفظ']
  };
  async function importCSVFiles(files) {
    var added = 0, dup = 0, bad = 0, existing = new Set(cards.map(function (c) { return keyOf(c.word); }));
    var fresh = [], base = Date.now(), order = 0;
    for (var fi = 0; fi < files.length; fi++) {
      var rows = parseCSV(await files[fi].text());
      if (!rows.length) continue;
      var head = rows[0].map(function (h) { return h.trim().toLowerCase(); }), idx = {};
      Object.keys(COLS).forEach(function (k) { idx[k] = head.findIndex(function (h) { return COLS[k].indexOf(h) >= 0; }); });
      var start = 1;
      if (idx.word < 0) { idx = { word: 0, meaning: 1, example: 2, video: 3, level: 4, notes: 5, ipa: 6 }; start = 0; } // بدون سرستون
      var defVideo = files[fi].name.replace(/\.[^.]+$/, '');
      for (var r = start; r < rows.length; r++) {
        var row = rows[r], g = function (k) { return idx[k] >= 0 && row[idx[k]] != null ? row[idx[k]].trim() : ''; };
        var w = normWord(g('word'));
        if (!w) { bad++; continue; }
        var k = keyOf(w);
        if (existing.has(k)) { dup++; continue; }
        existing.add(k);
        fresh.push(S.newCard({ id: uid(), word: w, meaning: normFa(g('meaning')), example: g('example'), video: g('video') || defVideo,
          level: g('level').toUpperCase(), notes: normFa(g('notes')), ipa: g('ipa'), order: order++ }, base));
        added++;
      }
    }
    if (fresh.length) { await putCards(fresh); cards = cards.concat(fresh); }
    closeSheet(); render();
    toast(fa(added) + ' لغت تازه اضافه شد' + (dup ? '، ' + fa(dup) + ' تکراری نادیده گرفته شد' : '') + (bad ? '، ' + fa(bad) + ' سطر بی‌لغت رد شد' : '') + '.');
  }

  /* ---------- پشتیبان ---------- */
  async function backup() {
    var data = { app: 'vocab-review', version: 1, exportedAt: new Date().toISOString(), cards: await getAll('cards'),
      meta: await getAll('meta'), revlog: await getAll('revlog') };
    var name = 'vocab-backup-' + new Date().toISOString().slice(0, 10) + '.json';
    var blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    var ok = await saveFile(blob, name);
    if (ok) { meta.lastBackup = Date.now(); await setMeta('lastBackup', meta.lastBackup); toast('پشتیبان آماده شد (' + fa(data.cards.length) + ' کارت). آن را در Files یا iCloud نگه دارید.'); render(); }
  }
  async function saveFile(blob, name) {
    try {
      var file = new File([blob], name, { type: blob.type });
      if (navigator.canShare && navigator.canShare({ files: [file] }) && /iPhone|iPad|Android/i.test(navigator.userAgent)) {
        await navigator.share({ files: [file], title: name }); return true;
      }
    } catch (e) { if (e && e.name === 'AbortError') return false; }
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
    return true;
  }
  async function restore(file) {
    var data;
    try { data = JSON.parse(await file.text()); } catch (e) { return toast('این فایل پشتیبانِ این برنامه نیست.'); }
    if (!data || data.app !== 'vocab-review' || !Array.isArray(data.cards)) return toast('این فایل پشتیبانِ این برنامه نیست.');
    if (!confirm('همهٔ کارت‌های فعلی با پشتیبان ' + fa(data.cards.length) + ' کارتی جایگزین شود؟')) return;
    await tx(['cards', 'meta', 'revlog'], 'readwrite', function (t) {
      ['cards', 'meta', 'revlog'].forEach(function (s) { t.objectStore(s).clear(); });
      data.cards.forEach(function (c) { t.objectStore('cards').put(c); });
      (data.meta || []).forEach(function (m) { t.objectStore('meta').put(m); });
      (data.revlog || []).forEach(function (l) { t.objectStore('revlog').put(l); });
    });
    cards = data.cards; meta = { settings: {}, stats: null, lastBackup: 0, reminderTime: '21:00' };
    (data.meta || []).forEach(function (m) { meta[m.k] = m.v; });
    undoStack = []; current = null; closeSheet(); render();
    toast('پشتیبان برگشت: ' + fa(cards.length) + ' کارت.');
  }

  /* ---------- یادآور روزانه ---------- */
  function reminderICS(time) {
    var p = time.split(':'), d = new Date(); d.setHours(+p[0], +p[1], 0, 0);
    if (d < new Date()) d.setDate(d.getDate() + 1);
    var pad = function (n) { return String(n).padStart(2, '0'); };
    var dt = d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + 'T' + pad(d.getHours()) + pad(d.getMinutes()) + '00';
    var url = location.href.split('#')[0];
    return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//vocab-review//FA', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT',
      'UID:vocab-review-daily@local', 'DTSTAMP:' + new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z',
      'DTSTART:' + dt, 'DURATION:PT15M', 'RRULE:FREQ=DAILY', 'SUMMARY:مرور لغت', 'DESCRIPTION:کارت‌های امروز را مرور کنید. ' + url, 'URL:' + url,
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:مرور لغت', 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  }
  function setBadge(n) { try { if (navigator.setAppBadge) n ? navigator.setAppBadge(n) : navigator.clearAppBadge(); } catch (e) {} }

  /* ---------- برگه‌ها ---------- */
  function openSheet(html) { $('panel').innerHTML = '<div class="grab"></div>' + html; $('sheet').hidden = false; }
  function closeSheet() { $('sheet').hidden = true; $('panel').innerHTML = ''; }
  function iosHint() {
    var standalone = window.navigator.standalone || matchMedia('(display-mode: standalone)').matches;
    return (!standalone && /iPhone|iPad/.test(navigator.userAgent)) ? '<div class="ioshint">برای نصب روی آیفون: دکمهٔ <bdi>Share</bdi> در <bdi>Safari</bdi>، بعد «<bdi>Add to Home Screen</bdi>».</div>' : '';
  }
  function menu() {
    var lb = meta.lastBackup ? 'آخرین پشتیبان: ' + new Intl.DateTimeFormat('fa-IR-u-ca-persian', { month: 'long', day: 'numeric' }).format(meta.lastBackup) : 'هنوز پشتیبانی نگرفته‌اید';
    openSheet('<div class="list">' +
      mi('import', 'افزودن فایل CSV', 'تکراری‌ها خودکار نادیده گرفته می‌شوند') +
      mi('add', 'افزودن یک لغت') +
      mi('browse', 'همهٔ لغت‌ها', fa(cards.length) + ' کارت') +
      mi('reminder', 'یادآور روزانه', 'ساعت ' + fa(meta.reminderTime || '21:00')) +
      mi('backup', 'پشتیبان‌گیری', lb) +
      mi('restore', 'بازگرداندن پشتیبان') +
      mi('settings', 'تنظیمات مرور') + '</div>' + iosHint());
  }
  function mi(act, t, sub) { return '<button class="mi" data-act="' + act + '"><span>' + t + (sub ? '<br><small>' + sub + '</small>' : '') + '</span></button>'; }

  function cardForm(c) {
    var isNew = !c; c = c || {};
    openSheet('<h2>' + (isNew ? 'لغت تازه' : 'ویرایش کارت') + '</h2>' +
      '<label class="f">لغت (انگلیسی)<input id="fWord" class="en" autocapitalize="none" autocorrect="off" value="' + esc(c.word) + '"></label>' +
      '<label class="f">معنی فارسی<input id="fMeaning" value="' + esc(c.meaning) + '"></label>' +
      '<label class="f">کاربرد در جمله<textarea id="fExample" class="en">' + esc(c.example) + '</textarea></label>' +
      '<label class="f">نکته‌های مهم<textarea id="fNotes">' + esc(c.notes) + '</textarea></label>' +
      '<div class="row"><label class="f">تلفظ (IPA، اختیاری)<input id="fIpa" class="en" value="' + esc(c.ipa) + '"></label>' +
      '<label class="f">سطح<input id="fLevel" class="en" placeholder="B2" value="' + esc(c.level) + '"></label></div>' +
      '<label class="f">ویدیو<input id="fVideo" value="' + esc(c.video) + '"></label>' +
      (isNew ? '' : '<p class="muted">' + stateText(c) + '</p>') +
      '<div class="row"><button class="btn pri" data-act="saveCard" data-id="' + esc(c.id || '') + '">ذخیره</button><button class="btn" data-act="close">بستن</button></div>' +
      (isNew ? '' : '<div class="row"><button class="btn" data-act="suspend" data-id="' + esc(c.id) + '">' + (c.suspended ? 'برگرداندن به مرور' : 'کنار گذاشتن موقت') + '</button>' +
        '<button class="btn" data-act="reset" data-id="' + esc(c.id) + '">شروع دوباره</button><button class="btn danger" data-act="delete" data-id="' + esc(c.id) + '">حذف</button></div>'));
    if (isNew) setTimeout(function () { $('fWord').focus(); }, 50);
  }
  function stateText(c) {
    if (c.suspended) return 'کنار گذاشته شده';
    if (c.type === 'new') return 'هنوز مرور نشده';
    if (c.type === 'review') return 'مرور بعدی: ' + new Intl.DateTimeFormat('fa-IR-u-ca-persian', { weekday: 'long', month: 'long', day: 'numeric' }).format(S.dayStart(c.dueDay, cfg())) + ' · فاصله ' + S.label({ days: c.ivl }) + ' · ضریب سهولت ' + fa(Math.round((c.ease || 2.5) * 100)) + '٪';
    return 'در حال یادگیری';
  }
  async function saveCardForm(id) {
    var w = normWord($('fWord').value);
    if (!w) return toast('لغت را بنویسید.');
    var k = keyOf(w), clash = cards.find(function (x) { return keyOf(x.word) === k && x.id !== id; });
    if (clash) return toast('این لغت از قبل هست.');
    var f = { word: w, meaning: normFa($('fMeaning').value), example: $('fExample').value.trim(), notes: normFa($('fNotes').value),
      ipa: $('fIpa').value.trim(), level: $('fLevel').value.trim().toUpperCase(), video: normFa($('fVideo').value) };
    var c = id ? Object.assign({}, cards.find(function (x) { return x.id === id; }), f) : S.newCard(Object.assign({ id: uid() }, f), Date.now());
    replaceCard(c); await putCards([c]);
    if (current && current.id === c.id) current = c;
    closeSheet(); render(); toast(id ? 'ذخیره شد.' : 'لغت اضافه شد.');
  }

  function browse(qs) {
    qs = qs || '';
    var nq = qs.trim().toLowerCase(), now = Date.now(), today = S.dayNum(now, cfg());
    var list = cards.filter(function (c) { return !nq || keyOf(c.word).indexOf(nq) >= 0 || (c.meaning || '').indexOf(normFa(qs)) >= 0; })
      .sort(function (a, b) { return keyOf(a.word) < keyOf(b.word) ? -1 : 1; }).slice(0, 300);
    var html = list.map(function (c) {
      var s = c.suspended ? 'کنار گذاشته' : c.type === 'new' ? 'تازه' : c.type === 'review' ? (c.dueDay <= today ? 'امروز' : S.label({ days: c.dueDay - today })) : 'یادگیری';
      return '<button class="li" data-act="open" data-id="' + esc(c.id) + '"><span class="w en">' + esc(c.word) + '</span><span class="m">' + esc(c.meaning) + '</span><span class="s">' + s + '</span></button>';
    }).join('');
    if (!$('bq')) openSheet('<h2>همهٔ لغت‌ها</h2><label class="f"><input id="bq" type="search" placeholder="جست‌وجو…" autocapitalize="none"></label><div class="list" id="blist"></div>');
    $('blist').innerHTML = html || '<p class="muted">چیزی پیدا نشد.</p>';
  }

  function settings() {
    var c = cfg();
    openSheet('<h2>تنظیمات مرور</h2>' +
      '<div class="row"><label class="f">لغت تازه در روز<input id="sNew" inputmode="numeric" value="' + fa(c.newPerDay) + '"></label>' +
      '<label class="f">سقف مرور در روز<input id="sRev" inputmode="numeric" value="' + fa(c.reviewsPerDay) + '"></label></div>' +
      '<div class="row"><label class="f">پله‌های یادگیری (دقیقه)<input id="sSteps" class="en" value="' + c.learnSteps.join(' ') + '"></label>' +
      '<label class="f">پله‌های بازآموزی (دقیقه)<input id="sRelearn" class="en" value="' + c.relearnSteps.join(' ') + '"></label></div>' +
      '<div class="row"><label class="f">فاصلهٔ «خوب» پس از یادگیری (روز)<input id="sGrad" inputmode="numeric" value="' + fa(c.graduatingIvl) + '"></label>' +
      '<label class="f">فاصلهٔ «آسان» (روز)<input id="sEasy" inputmode="numeric" value="' + fa(c.easyIvl) + '"></label></div>' +
      '<label class="mi"><span>پخش خودکار تلفظ روی کارت</span><input type="checkbox" id="sAuto"' + (meta.settings.autoSpeak ? ' checked' : '') + '></label>' +
      '<p class="muted">پیش‌فرض‌ها همان پیش‌فرض‌های انکی است: ۱ و ۱۰ دقیقه، بعد فردا؛ «آسان» ۴ روز؛ ضریب سهولت از ۲۵۰٪ شروع می‌شود و با «بلد نبودم» ۲۰٪، با «سخت» ۱۵٪ کم و با «آسان» ۱۵٪ زیاد می‌شود.</p>' +
      '<div class="row"><button class="btn pri" data-act="saveSettings">ذخیره</button><button class="btn" data-act="resetSettings">پیش‌فرض انکی</button></div>');
  }
  function numList(s) { return toLatinDigits(s).split(/[\s,،]+/).map(Number).filter(function (n) { return n > 0; }); }
  function num(s, d) { var n = Number(toLatinDigits(s).trim()); return n > 0 ? n : d; }
  async function saveSettings() {
    var d = S.DEFAULTS, st = {
      newPerDay: Math.round(num($('sNew').value, d.newPerDay)), reviewsPerDay: Math.round(num($('sRev').value, d.reviewsPerDay)),
      learnSteps: numList($('sSteps').value), relearnSteps: numList($('sRelearn').value),
      graduatingIvl: Math.round(num($('sGrad').value, d.graduatingIvl)), easyIvl: Math.round(num($('sEasy').value, d.easyIvl)),
      autoSpeak: $('sAuto').checked
    };
    if (!st.learnSteps.length) st.learnSteps = d.learnSteps;
    if (st.easyIvl < st.graduatingIvl) st.easyIvl = st.graduatingIvl;
    meta.settings = st; await setMeta('settings', st); closeSheet(); render(); toast('ذخیره شد.');
  }

  function reminder() {
    openSheet('<h2>یادآور روزانه</h2><label class="f">ساعت یادآوری<input id="rTime" type="time" value="' + esc(meta.reminderTime || '21:00') + '"></label>' +
      '<p class="muted">آیفون اجازه نمی‌دهد این برنامه خودش سر ساعت پیام بفرستد؛ برای همین یک رویداد تکرارشونده با هشدار برای تقویم گوشی می‌سازم. فایل را باز کنید و «Add All» را بزنید. تعداد کارت‌های امروز هم روی آیکون برنامه نشان داده می‌شود.</p>' +
      '<div class="row"><button class="btn pri" data-act="saveReminder">افزودن به تقویم</button><button class="btn" data-act="close">بستن</button></div>');
  }

  /* ---------- رویدادها ---------- */
  var toastT;
  function toast(m) { var t = $('toast'); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(function () { t.hidden = true; }, 3800); }

  document.addEventListener('click', async function (ev) {
    var el = ev.target.closest('[data-act]'); if (!el) { if (ev.target === $('sheet')) closeSheet(); return; }
    var a = el.dataset.act, id = el.dataset.id;
    if (a !== 'speak' && el.closest('.card.front') && a !== 'flip') return;
    switch (a) {
      case 'flip': if (ev.target.closest('.speak')) return; showingBack = true; renderBack(); break;
      case 'speak': ev.stopPropagation(); current && speak(current.word); break;
      case 'ans': doAnswer(+el.dataset.e); break;
      case 'editNote': editingNote = true; renderBack(); break;
      case 'saveNote': await saveNote(); renderBack(); toast('یادداشت ذخیره شد.'); break;
      case 'editCard': cardForm(current); break;
      case 'import': $('csvFile').click(); break;
      case 'add': cardForm(null); break;
      case 'browse': closeSheet(); browse(''); break;
      case 'open': cardForm(cards.find(function (c) { return c.id === id; })); break;
      case 'saveCard': saveCardForm(id); break;
      case 'delete': if (confirm('این کارت حذف شود؟')) { cards = cards.filter(function (c) { return c.id !== id; }); await delCard(id); undoStack = undoStack.filter(function (u) { return u.card.id !== id; }); closeSheet(); current = null; showingBack = false; render(); toast('حذف شد.'); } break;
      case 'suspend': { var c = Object.assign({}, cards.find(function (x) { return x.id === id; })); c.suspended = !c.suspended; replaceCard(c); await putCards([c]); closeSheet(); if (current && current.id === id) { current = null; showingBack = false; } render(); toast(c.suspended ? 'تا وقتی برنگردانید نشان داده نمی‌شود.' : 'به مرور برگشت.'); break; }
      case 'reset': if (confirm('این کارت از اول مثل لغت تازه شروع شود؟')) { var o = cards.find(function (x) { return x.id === id; }); var n = S.newCard({ id: o.id, word: o.word, meaning: o.meaning, example: o.example, notes: o.notes, ipa: o.ipa, level: o.level, video: o.video }, Date.now()); replaceCard(n); await putCards([n]); closeSheet(); current = null; showingBack = false; render(); } break;
      case 'backup': closeSheet(); backup(); break;
      case 'restore': $('backupFile').click(); break;
      case 'settings': settings(); break;
      case 'saveSettings': saveSettings(); break;
      case 'resetSettings': meta.settings = { autoSpeak: meta.settings.autoSpeak }; await setMeta('settings', meta.settings); settings(); toast('پیش‌فرض‌های انکی برگشت.'); break;
      case 'reminder': reminder(); break;
      case 'saveReminder': { var tm = $('rTime').value || '21:00'; meta.reminderTime = tm; await setMeta('reminderTime', tm);
        await saveFile(new Blob([reminderICS(tm)], { type: 'text/calendar' }), 'yadavar-morur-loghat.ics'); closeSheet(); break; }
      case 'close': closeSheet(); break;
    }
  });
  $('menuBtn').onclick = menu;
  $('undoBtn').onclick = undo;
  $('csvFile').onchange = function (e) { var f = Array.from(e.target.files || []); e.target.value = ''; if (f.length) importCSVFiles(f).catch(function (er) { console.error(er); toast('خواندن فایل ممکن نشد. مطمئن شوید فایل CSV است.'); }); };
  $('backupFile').onchange = function (e) { var f = e.target.files[0]; e.target.value = ''; if (f) restore(f).catch(function (er) { console.error(er); toast('بازگرداندن ممکن نشد.'); }); };
  document.addEventListener('input', function (e) { if (e.target.id === 'bq') browse(e.target.value); });
  document.addEventListener('keydown', function (e) {
    if (!$('sheet').hidden) { if (e.key === 'Escape') closeSheet(); return; }
    if (e.target.matches('input,textarea')) return;
    if (!current) return;
    if (!showingBack && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); showingBack = true; renderBack(); }
    else if (showingBack && /^[1-4]$/.test(e.key)) doAnswer(+e.key);
    else if (showingBack && e.key === ' ') { e.preventDefault(); doAnswer(3); }
    else if (e.key === 'r' || e.key === 'R') speak(current.word);
    else if ((e.key === 'z' || e.key === 'Z') && undoStack.length) undo();
  });
  document.addEventListener('visibilitychange', function () { if (!document.hidden && !showingBack) render(); });

  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(function () {});
  load().catch(function (e) { console.error(e); $('stage').innerHTML = '<div class="empty-state"><h2>حافظهٔ گوشی در دسترس نیست</h2><p>اگر در حالت Private هستید، برنامه را در حالت عادی باز کنید.</p></div>'; });
  window.__vocab = { parseCSV: parseCSV };
})();
