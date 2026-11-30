/* زمان‌بندی مرور — همان منطق SM-2 که انکی (زمان‌بند v3، بدون FSRS) به کار می‌برد.
   همهٔ زمان‌ها میلی‌ثانیه؛ «روز» از ساعت ۴ صبح به وقت گوشی شروع می‌شود (مثل انکی). */
(function (root) {
  'use strict';
  var MIN = 60000, DAY = 86400000;

  var DEFAULTS = {
    learnSteps: [1, 10],      // دقیقه
    relearnSteps: [10],       // دقیقه
    graduatingIvl: 1,         // روز
    easyIvl: 4,               // روز
    startingEase: 2.5,
    easyBonus: 1.3,
    hardMult: 1.2,
    ivlModifier: 1.0,
    lapseMult: 0,             // فاصلهٔ تازه بعد از فراموشی = فاصلهٔ قبلی × این عدد
    minLapseIvl: 1,
    maxIvl: 36500,
    newPerDay: 20,
    reviewsPerDay: 200,
    rolloverHour: 4,
    learnAheadMin: 20,
    leechThreshold: 8
  };

  function cfgOf(c) { var o = {}, k; for (k in DEFAULTS) o[k] = DEFAULTS[k]; if (c) for (k in c) if (c[k] != null) o[k] = c[k]; return o; }

  // شمارهٔ روز با درنظرگرفتن ساعت شروع روز و منطقهٔ زمانی گوشی
  function dayNum(ts, cfg) {
    var d = new Date(ts - (cfg.rolloverHour || 0) * 3600000);
    return Math.floor((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())) / DAY);
  }
  // لحظهٔ شروع یک روز (ساعت ۴ صبح محلی)
  function dayStart(n, cfg) {
    var d = new Date(n * DAY); // نیمه‌شب UTC همان تاریخ
    return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), cfg.rolloverHour || 0).getTime();
  }

  function newCard(fields, now) {
    return Object.assign({
      type: 'new', step: 0, due: 0, dueDay: 0, ivl: 0, ease: 0,
      reps: 0, lapses: 0, suspended: false, added: now || Date.now()
    }, fields);
  }

  // عدد تصادفی ثابت برای هر کارت و هر مرور، تا پیش‌نمایش دکمه با نتیجهٔ واقعی یکی باشد
  function seeded(card) {
    var s = String(card.id || card.word || '') + ':' + (card.reps || 0), h = 2166136261;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return ((h >>> 0) % 100000) / 100000;
  }
  // پراکندگی کوچک فاصله‌ها (مثل انکی) تا کارت‌هایی که با هم اضافه شده‌اند همه یک روز جمع نشوند
  function fuzz(ivl, card, minIvl) {
    if (ivl < 2.5) return Math.max(minIvl || 1, Math.round(ivl));
    var r = 1; // مثل fuzz.rs انکی: ۱ روز + درصدی از فاصله
    r += Math.max(0, Math.min(ivl, 7) - 2.5) * 0.15;
    r += Math.max(0, Math.min(ivl, 20) - 7) * 0.10;
    r += Math.max(0, ivl - 20) * 0.05;
    var lo = Math.round(ivl - r), hi = Math.round(ivl + r);
    lo = Math.max(lo, minIvl || 1); if (hi < lo) hi = lo;
    return Math.floor(lo + seeded(card) * (hi - lo + 1));
  }
  function clampIvl(x, cfg) { return Math.min(cfg.maxIvl, Math.max(1, x)); }

  // نتیجهٔ یک پاسخ (۱=بلد نبودم، ۲=سخت، ۳=خوب، ۴=آسان) — کارت را تغییر نمی‌دهد
  function answer(card, ease, now, cfgIn) {
    var cfg = cfgOf(cfgIn), c = Object.assign({}, card), today = dayNum(now, cfg);
    var res = { card: c, delayMs: 0, days: 0, learning: false };
    function learnStep(steps, isRelearn) {
      steps = steps && steps.length ? steps : [1];
      var step = Math.min(c.step || 0, steps.length - 1), delay;
      if (ease === 1) { c.step = 0; delay = steps[0]; }
      else if (ease === 2) {
        if (step === 0) delay = steps.length > 1 ? (steps[0] + steps[1]) / 2 : Math.min(steps[0] * 1.5, steps[0] + 1440);
        else delay = steps[step];
        c.step = step;
      } else if (ease === 3) {
        if (step + 1 < steps.length) { c.step = step + 1; delay = steps[step + 1]; }
        else return graduate(false, isRelearn);
      } else return graduate(true, isRelearn);
      c.type = isRelearn ? 'relearning' : 'learning';
      c.due = now + delay * MIN; res.delayMs = delay * MIN; res.learning = true;
      // اگر پلهٔ یادگیری از مرز روز گذشت، مثل انکی به روز می‌رود
      if (delay >= 1440) { var dd = Math.round(delay / 1440); c.dueDay = today + dd; c.due = dayStart(c.dueDay, cfg); res.days = dd; } else c.dueDay = 0;
      return res;
    }
    function graduate(easy, isRelearn) {
      var ivl;
      if (isRelearn) ivl = easy ? (c.ivl || 1) + 1 : (c.ivl || 1);
      else ivl = easy ? cfg.easyIvl : cfg.graduatingIvl;
      if (!isRelearn) c.ease = c.ease || cfg.startingEase;
      ivl = clampIvl(ivl, cfg);
      c.type = 'review'; c.step = 0; c.ivl = ivl; c.dueDay = today + ivl; c.due = dayStart(today + ivl, cfg);
      res.days = ivl; return res;
    }

    if (c.type === 'new' || c.type === 'learning') { if (c.type === 'new') c.step = 0; c.ease = c.ease || cfg.startingEase; learnStep(cfg.learnSteps, false); }
    else if (c.type === 'relearning') learnStep(cfg.relearnSteps, true);
    else { // مرور
      var ivl = c.ivl || 1, fac = c.ease || cfg.startingEase, delay = Math.max(0, today - (c.dueDay || today));
      if (ease === 1) {
        c.lapses = (c.lapses || 0) + 1;
        c.ease = Math.max(1.3, fac - 0.2);
        c.ivl = clampIvl(Math.max(cfg.minLapseIvl, Math.round(ivl * cfg.lapseMult)), cfg);
        if (cfg.relearnSteps && cfg.relearnSteps.length) {
          c.type = 'relearning'; c.step = 0; c.dueDay = 0;
          var d0 = cfg.relearnSteps[0]; c.due = now + d0 * MIN; res.delayMs = d0 * MIN; res.learning = true;
        } else { c.dueDay = today + c.ivl; c.due = dayStart(c.dueDay, cfg); res.days = c.ivl; }
        if (cfg.leechThreshold && c.lapses >= cfg.leechThreshold && (c.lapses - cfg.leechThreshold) % Math.ceil(cfg.leechThreshold / 2) === 0) res.leech = true;
      } else {
        var hard = clampIvl(Math.max(ivl * cfg.hardMult * cfg.ivlModifier, ivl + 1), cfg);
        var good = clampIvl(Math.max((ivl + delay / 2) * fac * cfg.ivlModifier, hard + 1), cfg);
        var easy = clampIvl(Math.max((ivl + delay) * fac * cfg.easyBonus * cfg.ivlModifier, good + 1), cfg);
        // پراکندگی، با حفظ ترتیب سخت < خوب < آسان
        hard = fuzz(hard, c, ivl + 1);
        good = fuzz(good, c, hard + 1);
        easy = fuzz(easy, c, good + 1);
        var n = ease === 2 ? hard : ease === 3 ? good : easy;
        if (ease === 2) c.ease = Math.max(1.3, fac - 0.15);
        if (ease === 4) c.ease = fac + 0.15;
        c.ivl = clampIvl(n, cfg); c.dueDay = today + c.ivl; c.due = dayStart(c.dueDay, cfg); res.days = c.ivl;
      }
    }
    c.reps = (c.reps || 0) + 1; c.last = now;
    return res;
  }

  // متن فاصله برای روی دکمه‌ها
  var FA = '۰۱۲۳۴۵۶۷۸۹';
  function fa(n) { return String(n).replace(/\d/g, function (d) { return FA[d]; }).replace('.', '٫'); }
  function round1(x) { var r = Math.round(x * 10) / 10; return r % 1 === 0 ? String(r) : r.toFixed(1); }
  function label(res) {
    if (res.learning && !res.days) {
      var m = res.delayMs / MIN;
      if (m < 1) return 'کمتر از ۱ دقیقه';
      if (m < 60) return fa(Math.round(m)) + ' دقیقه';
      return fa(round1(m / 60)) + ' ساعت';
    }
    var d = res.days;
    if (d <= 1) return 'فردا';
    if (d < 14) return fa(d) + ' روز';
    if (d < 60) return fa(round1(d / 7)) + ' هفته';
    if (d < 365) return fa(round1(d / 30)) + ' ماه';
    return fa(round1(d / 365)) + ' سال';
  }
  function preview(card, now, cfg) {
    return [1, 2, 3, 4].map(function (e) { return label(answer(card, e, now, cfg)); });
  }

  // ساخت صف امروز. stats = {day, newDone, revDone}
  function buildQueue(cards, now, cfgIn, stats) {
    var cfg = cfgOf(cfgIn), today = dayNum(now, cfg);
    var st = stats && stats.day === today ? stats : { day: today, newDone: 0, revDone: 0 };
    var learnNow = [], learnLater = [], interday = [], reviews = [], news = [];
    var endOfDay = dayStart(today + 1, cfg);
    cards.forEach(function (c) {
      if (c.suspended) return;
      if (c.type === 'learning' || c.type === 'relearning') {
        if (c.dueDay && c.due >= endOfDay) { if (c.dueDay <= today) interday.push(c); return; }
        if (c.due <= now) learnNow.push(c); else if (c.due < endOfDay) learnLater.push(c);
      } else if (c.type === 'review') { if ((c.dueDay || 0) <= today) reviews.push(c); }
      else if (c.type === 'new') news.push(c);
    });
    learnNow.sort(function (a, b) { return a.due - b.due; });
    learnLater.sort(function (a, b) { return a.due - b.due; });
    reviews.sort(function (a, b) { return (a.dueDay - b.dueDay) || (seeded(a) - seeded(b)); });
    news.sort(function (a, b) { return (a.added - b.added) || ((a.order || 0) - (b.order || 0)); });
    var revLeft = Math.max(0, cfg.reviewsPerDay - st.revDone);
    var newLeft = Math.max(0, Math.min(cfg.newPerDay - st.newDone, revLeft - Math.min(revLeft, interday.length + reviews.length))); // مثل انکی: سقف مرور روزانه، کارت تازه را هم محدود می‌کند
    reviews = interday.concat(reviews).slice(0, revLeft);
    news = news.slice(0, newLeft);
    // ترکیب تازه‌ها لابه‌لای مرورها (مثل انکی)
    var mixed = [], gap = news.length ? Math.max(1, Math.floor((reviews.length + news.length) / news.length)) : 0, ni = 0;
    for (var i = 0; i < reviews.length; i++) {
      if (gap && (i + 1) % gap === 0 && ni < news.length) mixed.push(news[ni++]);
      mixed.push(reviews[i]);
    }
    while (ni < news.length) mixed.push(news[ni++]);
    var aheadLimit = now + cfg.learnAheadMin * MIN;
    var next = learnNow[0] || mixed[0] || (learnLater[0] && learnLater[0].due <= aheadLimit ? learnLater[0] : null);
    return {
      next: next,
      counts: { learn: learnNow.length + learnLater.length, review: reviews.length, fresh: news.length },
      total: learnNow.length + learnLater.length + reviews.length + news.length,
      nextLearnAt: learnLater.length ? learnLater[0].due : 0,
      day: today
    };
  }

  var api = { DEFAULTS: DEFAULTS, cfgOf: cfgOf, dayNum: dayNum, dayStart: dayStart, newCard: newCard,
    answer: answer, preview: preview, label: label, buildQueue: buildQueue, fa: fa };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Sched = api;
})(this);
