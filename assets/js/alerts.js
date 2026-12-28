(function () {
  const API = "https://falling-wildflower-192ebid-ask.osamaanit.workers.dev";
  const el = (id) => document.getElementById(id);

  const isNum = (v) =>
    v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v));

  const fmt = (v, d = 2) => {
    if (!isNum(v)) return "—";
    const num = Number(v);
    const dec = Math.abs(num) < 1 ? 4 : d;
    return num.toLocaleString("en-US", {
      minimumFractionDigits: dec,
      maximumFractionDigits: dec,
    });
  };

  const fmtBig = (v) => {
    if (!isNum(v)) return "—";
    const num = Number(v);
    const abs = Math.abs(num);
    if (abs >= 1e9) return (num / 1e9).toFixed(2) + "B";
    if (abs >= 1e6) return (num / 1e6).toFixed(2) + "M";
    if (abs >= 1e3) return (num / 1e3).toFixed(1) + "K";
    return num.toLocaleString("en-US");
  };

  const pickNum = (obj, keys) => {
    if (!obj) return null;
    for (const k of keys) {
      if (isNum(obj[k])) return Number(obj[k]);
    }
    return null;
  };

  const n = (v) => '<span class="al-n">' + v + "</span>";
  const baseTitle = document.title;

  let alerts = [],
    audio,
    busy = false,
    blink = false;
  try {
    alerts = JSON.parse(localStorage.getItem("alerts")) || [];
  } catch (e) {}
  const save = () => {
    try {
      localStorage.setItem("alerts", JSON.stringify(alerts));
    } catch (e) {}
  };


  // ====== Shared monitor + Momentum Radar ======
  // One tab owns price polling and momentum analysis. This prevents duplicate
  // API requests and duplicate sounds when index.html and news.html are open.
  const MONITOR_LOCK_KEY = "ost_alert_monitor_lock_v2";
  const MOMENTUM_KEY = "ost_momentum_watchlist_v1";
  const MOMENTUM_SETTINGS_KEY = "ost_momentum_settings_v1";
  const MOMENTUM_COOLDOWN_KEY = "ost_momentum_cooldowns_v1";
  const MOMENTUM_SNAPSHOT_KEY = "ost_momentum_snapshot_v1";
  const MOMENTUM_BAR_CACHE_PREFIX = "ost_intraday_bars_v1_";
  const TAB_ID = (window.crypto && crypto.randomUUID)
    ? crypto.randomUUID()
    : String(Date.now()) + "-" + Math.random().toString(36).slice(2);
  const LOCK_TTL_MS = 20000;
  const MOMENTUM_MAX = 15;
  const MOMENTUM_REFRESH_MS = 60000;
  let isMonitorLeader = false;
  let momentumBusy = false;
  let nextMomentumRefresh = 0;
  let momentumMetrics = {};
  let momentumQuotes = {};
  let lastSpreadBySymbol = {};

  function readJson(key, fallback) {
    try {
      const value = localStorage.getItem(key);
      return value ? JSON.parse(value) : fallback;
    } catch (e) { return fallback; }
  }
  function writeJson(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
  }
  function validSymbol(value) {
    const sym = String(value || "").trim().toUpperCase();
    return /^[A-Z][A-Z0-9.\-]{0,9}$/.test(sym) ? sym : "";
  }
  function cleanMomentumSymbols(items) {
    const out = [];
    (Array.isArray(items) ? items : []).forEach((value) => {
      const sym = validSymbol(value);
      if (sym && !out.includes(sym) && out.length < MOMENTUM_MAX) out.push(sym);
    });
    return out;
  }
  let momentumSymbols = cleanMomentumSymbols(readJson(MOMENTUM_KEY, []));
  let momentumSettings = Object.assign({
    velocity: false, volume: false, breakout: false, vwap: false, spread: false, setup: false,
    velocityThreshold: 0.50, volumeThreshold: 3, spreadThreshold: 0.50
  }, readJson(MOMENTUM_SETTINGS_KEY, {}));

  function readAlerts() {
    const stored = readJson("alerts", []);
    return Array.isArray(stored) ? stored : [];
  }
  function acquireMonitorLock() {
    const now = Date.now();
    const current = readJson(MONITOR_LOCK_KEY, null);
    const pageVisible = document.visibilityState !== "hidden";
    const canTake = !current || !current.owner || Number(current.expires) <= now ||
      current.owner === TAB_ID || (pageVisible && current.visible === false);
    if (canTake && pageVisible) {
      writeJson(MONITOR_LOCK_KEY, { owner: TAB_ID, expires: now + LOCK_TTL_MS, visible: true });
      const verify = readJson(MONITOR_LOCK_KEY, null);
      isMonitorLeader = !!verify && verify.owner === TAB_ID;
    } else if (!pageVisible) {
      if (current && current.owner === TAB_ID) {
        writeJson(MONITOR_LOCK_KEY, { owner: TAB_ID, expires: now + 7000, visible: false });
      }
      isMonitorLeader = false;
    } else {
      isMonitorLeader = false;
    }
    updateNewsMonitorStatus();
    return isMonitorLeader;
  }
  function releaseMonitorLock() {
    const current = readJson(MONITOR_LOCK_KEY, null);
    if (current && current.owner === TAB_ID) {
      try { localStorage.removeItem(MONITOR_LOCK_KEY); } catch (e) {}
    }
    isMonitorLeader = false;
  }
  function updateNewsMonitorStatus() {
    const status = el("news_alert_text");
    if (!status) return;
    status.textContent = isMonitorLeader
      ? "مراقبة الأسعار والزخم نشطة من هذه الصفحة. اترك المتصفح مفتوحًا."
      : "المراقبة تعمل من تبويب آخر؛ التنبيه لن يتكرر مرتين.";
  }
  function saveMomentumSymbols() {
    writeJson(MOMENTUM_KEY, momentumSymbols);
    const count = el("mom_count");
    if (count) count.textContent = momentumSymbols.length + " / " + MOMENTUM_MAX;
  }
  function saveMomentumSettings() {
    writeJson(MOMENTUM_SETTINGS_KEY, momentumSettings);
  }
  function persistMomentumSnapshot() {
    const data = {};
    momentumSymbols.forEach((sym) => { if (momentumMetrics[sym]) data[sym] = momentumMetrics[sym]; });
    writeJson(MOMENTUM_SNAPSHOT_KEY, { at: Date.now(), symbols: momentumSymbols, data });
  }
  function loadMomentumSnapshot() {
    const snapshot = readJson(MOMENTUM_SNAPSHOT_KEY, null);
    if (snapshot && snapshot.data && typeof snapshot.data === "object") {
      momentumMetrics = snapshot.data;
      // القائمة المحفوظة هي المصدر الوحيد؛ اللقطة القديمة ماترجّعش سهم محذوف
      momentumSymbols = cleanMomentumSymbols(readJson(MOMENTUM_KEY, momentumSymbols));
      renderMomentum();
    }
  }
  window.addEventListener("pagehide", releaseMonitorLock);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      const current = readJson(MONITOR_LOCK_KEY, null);
      if (current && current.owner === TAB_ID) {
        writeJson(MONITOR_LOCK_KEY, { owner: TAB_ID, expires: Date.now() + 7000, visible: false });
      }
      isMonitorLeader = false;
      updateNewsMonitorStatus();
      return;
    }
    if (acquireMonitorLock()) {
      alerts = readAlerts();
      render();
      check();
      nextMomentumRefresh = 0;
      refreshMomentumBars(true);
    }
  });
  window.addEventListener("storage", (event) => {
    if (event.key === "alerts") { alerts = readAlerts(); render(); }
    if (event.key === MOMENTUM_KEY) {
      momentumSymbols = cleanMomentumSymbols(readJson(MOMENTUM_KEY, []));
      renderMomentum();
      nextMomentumRefresh = 0;
    }
    if (event.key === MOMENTUM_SETTINGS_KEY) {
      momentumSettings = Object.assign({}, momentumSettings, readJson(MOMENTUM_SETTINGS_KEY, {}));
      syncMomentumControls();
    }
    if (event.key === MOMENTUM_SNAPSHOT_KEY) loadMomentumSnapshot();
    if (event.key === MONITOR_LOCK_KEY) updateNewsMonitorStatus();
  });

  const momentumNyPartsFmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  });
  function nyParts(date) {
    const parts = {};
    momentumNyPartsFmt.formatToParts(date instanceof Date ? date : new Date(date)).forEach((p) => {
      if (p.type !== "literal") parts[p.type] = p.value;
    });
    return parts;
  }
  function nyDateKey(t) {
    const p = nyParts(t);
    return p.year + "-" + p.month + "-" + p.day;
  }
  function nyMinuteOfDay(t) {
    const p = nyParts(t);
    return Number(p.hour) * 60 + Number(p.minute);
  }
  function pctChange(current, previous) {
    return Number.isFinite(current) && Number.isFinite(previous) && previous > 0
      ? (current / previous - 1) * 100 : null;
  }
  // Alpaca Basic may expose only a rolling historical window. Persist bars observed
  // by this browser during the session so we never mistake the last 15 minutes
  // for a complete trading day. Keep only the current NY session day to protect
  // the browser's small localStorage quota.
  let lastMomentumCachePrune = "";
  function pruneOldMomentumBarCache() {
    const todayKey = nyDateKey(Date.now());
    if (lastMomentumCachePrune === todayKey) return;
    lastMomentumCachePrune = todayKey;
    const keepPrefix = MOMENTUM_BAR_CACHE_PREFIX + todayKey + "_";
    try {
      const remove = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith(MOMENTUM_BAR_CACHE_PREFIX) && !key.startsWith(keepPrefix)) remove.push(key);
      }
      remove.forEach((key) => localStorage.removeItem(key));
    } catch (e) {}
  }
  function mergeAndCacheMomentumBars(sym, freshBars) {
    pruneOldMomentumBarCache();
    const key = MOMENTUM_BAR_CACHE_PREFIX + nyDateKey(Date.now()) + "_" + sym;
    const cached = readJson(key, []);
    const byTime = new Map();
    (Array.isArray(cached) ? cached : []).forEach((bar) => {
      const t = bar && bar.t ? Date.parse(bar.t) : NaN;
      if (Number.isFinite(t)) byTime.set(t, bar);
    });
    (Array.isArray(freshBars) ? freshBars : []).forEach((bar) => {
      const t = bar && bar.t ? Date.parse(bar.t) : NaN;
      if (Number.isFinite(t)) byTime.set(t, bar);
    });
    const merged = Array.from(byTime.entries()).sort((a, b) => a[0] - b[0]).map((x) => x[1]).slice(-700);
    writeJson(key, merged);
    return merged;
  }
  function momentumDataConfidence(quote, barMeta, ageMin, sessionCoverageFull, barsCount) {
    const q = quote && quote.dataQuality ? quote.dataQuality : {};
    let score = 0;
    if (quote && Number(quote.price) > 0) score += 15;
    const tradeAge = q.tradeAgeSec == null ? NaN : Number(q.tradeAgeSec);
    if (Number.isFinite(tradeAge)) score += tradeAge <= 60 ? 25 : tradeAge <= 180 ? 15 : tradeAge <= 600 ? 5 : 0;
    const quoteAge = q.quoteAgeSec == null ? NaN : Number(q.quoteAgeSec);
    if (Number.isFinite(quoteAge)) score += quoteAge <= 60 ? 12 : quoteAge <= 180 ? 6 : 0;
    if (q.validBook) score += 8;
    if (q.hasDayBar || (quote && Number(quote.dayHigh) > 0 && Number(quote.dayLow) > 0)) score += 5;
    if (Number.isFinite(ageMin)) score += ageMin <= 2 ? 15 : ageMin <= 5 ? 8 : 0;
    if (barsCount >= 20) score += sessionCoverageFull ? 10 : 3;
    const ceiling = Number(q.maxConfidence) || 75;
    return Math.max(0, Math.min(ceiling, Math.round(score)));
  }

  function activityScoreFor(m) {
    const speedPts = Math.min(15, Math.abs(m.velocity1m || 0) / 0.50 * 15);
    const accelerationPts = Math.min(10, Math.abs(m.acceleration || 0) / 0.25 * 10);
    const momentum5Pts = Math.min(15, Math.abs(m.momentum5m || 0) / 1.25 * 15);
    const momentum15Pts = Math.min(10, Math.abs(m.momentum15m || 0) / 2.5 * 10);
    const volumePts = m.volumeRatio == null ? 0 : Math.min(15, m.volumeRatio / 3 * 15);
    const breakoutPts = (m.breakHod || m.breakLod) ? 15 : 0;
    const vwapDistancePct = m.vwap && m.vwap > 0 && m.price > 0 ? Math.abs((m.price / m.vwap - 1) * 100) : 0;
    const vwapPts = Math.min(10, vwapDistancePct / 0.30 * 10);
    const spreadPts = m.spreadPct == null ? 0 : m.spreadPct <= 0.15 ? 10 : m.spreadPct <= 0.35 ? 7 : m.spreadPct <= 0.75 ? 3 : 0;
    return Math.max(0, Math.min(100, Math.round(speedPts + accelerationPts + momentum5Pts + momentum15Pts + volumePts + breakoutPts + vwapPts + spreadPts)));
  }

  function calculateMomentum(sym, bars, quote, barMeta) {
    const validBars = (Array.isArray(bars) ? bars : []).filter((b) =>
      b && Number.isFinite(Number(b.c)) && Number(b.c) > 0 && Number.isFinite(Date.parse(b.t))
    ).sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
    if (validBars.length < 3) return { sym, error: "بيانات شموع غير كافية" };
    const latestTime = Date.parse(validBars[validBars.length - 1].t);
    const key = nyDateKey(latestTime);
    const today = validBars.filter((b) => nyDateKey(Date.parse(b.t)) === key);
    if (today.length < 3) return { sym, error: "بانتظار 3 شموع دقيقة على الأقل" };

    const last = today[today.length - 1];
    const prev = today[today.length - 2];
    const prev2 = today[today.length - 3];
    const prev3 = today[today.length - 4];
    const quoteTime = quote && quote.t ? Date.parse(quote.t) : NaN;
    const quoteFresh = Number.isFinite(quoteTime) && Date.now() - quoteTime <= 120000 &&
      (!quote.dataQuality || quote.dataQuality.freshness === "fresh");
    const quotePrice = quoteFresh && Number(quote.price) > 0 ? Number(quote.price) : null;
    const price = quotePrice || Number(last.c);
    const velocity1m = pctChange(price, Number(prev.c));
    const previousMinuteMove = prev2 ? pctChange(Number(prev.c), Number(prev2.c)) : null;
    const lastCompletedMove = pctChange(Number(last.c), Number(prev.c));
    const acceleration = lastCompletedMove !== null && previousMinuteMove !== null
      ? lastCompletedMove - previousMinuteMove : null;
    const momentum5m = today.length >= 6 ? pctChange(price, Number(today[today.length - 6].c)) : null;
    const momentum15m = today.length >= 16 ? pctChange(price, Number(today[today.length - 16].c)) : null;

    // Use the latest completed 1-minute bar for volume comparisons. The newest
    // Alpaca bar may still be forming, so do not compare a partial minute to 20 full bars.
    const lastBarAgeMs = Date.now() - Date.parse(last.t);
    const volumeBarIndex = lastBarAgeMs >= 60000 ? today.length - 1 : today.length - 2;
    const volumeBar = volumeBarIndex >= 0 ? today[volumeBarIndex] : null;
    const prior20 = volumeBarIndex >= 20
      ? today.slice(volumeBarIndex - 20, volumeBarIndex).map((b) => Number(b.v) || 0)
      : [];
    const avgVol20 = prior20.length === 20 ? prior20.reduce((a, b) => a + b, 0) / 20 : null;
    const currentVol = volumeBar ? Number(volumeBar.v) || 0 : null;
    const volumeRatio = avgVol20 > 0 && currentVol !== null ? currentVol / avgVol20 : null;

    const regularBars = today.filter((b) => {
      const minute = nyMinuteOfDay(Date.parse(b.t));
      return minute >= 570 && minute < 960;
    });
    const firstRegularMinute = regularBars.length ? nyMinuteOfDay(Date.parse(regularBars[0].t)) : null;
    // Complete-session VWAP/HOD/LOD is only valid when tracking included the open.
    const sessionCoverageFull = firstRegularMinute !== null && firstRegularMinute <= 571;
    const vwapBars = regularBars;
    const latestIsRegularBar = regularBars.length && Date.parse(regularBars[regularBars.length - 1].t) === latestTime;
    const priorRegularBars = latestIsRegularBar ? regularBars.slice(0, -1) : regularBars;
    const isRegularSession = nyMinuteOfDay(latestTime) >= 570 && nyMinuteOfDay(latestTime) < 960;
    const vwapCalc = (arr) => {
      let pv = 0, vol = 0;
      arr.forEach((b) => {
        const typical = (Number(b.h || b.c) + Number(b.l || b.c) + Number(b.c)) / 3;
        const v = Number(b.v) || 0;
        pv += typical * v; vol += v;
      });
      return vol > 0 ? pv / vol : null;
    };
    const vwap = vwapCalc(vwapBars);
    const latestIsVwapBar = vwapBars.length && Date.parse(vwapBars[vwapBars.length - 1].t) === latestTime;
    const priorVwap = vwapCalc(latestIsVwapBar ? vwapBars.slice(0, -1) : vwapBars);
    const previousClose = Number(prev.c);
    const aboveVwap = vwap !== null ? price >= vwap : null;
    const reclaimedVwap = vwap !== null && priorVwap !== null && previousClose < priorVwap && price >= vwap;
    const lostVwap = vwap !== null && priorVwap !== null && previousClose > priorVwap && price <= vwap;

    const priorHigh = sessionCoverageFull && priorRegularBars.length ? Math.max.apply(null, priorRegularBars.map((b) => Number(b.h || b.c))) : null;
    const priorLow = sessionCoverageFull && priorRegularBars.length ? Math.min.apply(null, priorRegularBars.map((b) => Number(b.l || b.c))) : null;
    const breakHod = isRegularSession && priorHigh !== null && price > priorHigh;
    const breakLod = isRegularSession && priorLow !== null && price < priorLow;
    const nearHod = isRegularSession && priorHigh !== null && !breakHod && price >= priorHigh * 0.998;
    const nearLod = isRegularSession && priorLow !== null && !breakLod && price <= priorLow * 1.002;

    const bid = quote && Number(quote.bid) > 0 ? Number(quote.bid) : null;
    const ask = quote && Number(quote.ask) >= (bid || 0) && Number(quote.ask) > 0 ? Number(quote.ask) : null;
    const mid = bid && ask ? (bid + ask) / 2 : null;
    const spread = bid !== null && ask !== null ? ask - bid : null;
    const spreadPct = spread !== null && mid > 0 ? spread / mid * 100 : null;
    const ageMin = Math.max(0, (Date.now() - latestTime) / 60000);

    const momentum = {
      sym, price, velocity1m, acceleration, momentum5m, momentum15m,
      velocityReferenceClose: Number(prev.c), previousMinuteMove,
      momentum5ReferenceClose: today.length >= 6 ? Number(today[today.length - 6].c) : null,
      momentum15ReferenceClose: today.length >= 16 ? Number(today[today.length - 16].c) : null,
      currentVol, volumeRatio, vwap, aboveVwap, reclaimedVwap, lostVwap,
      breakHod, breakLod, nearHod, nearLod, priorHigh, priorLow,
      bid, ask, spread, spreadPct, direction: "مختلط", ageMin,
      dayHigh: quote && Number(quote.dayHigh) > 0 ? Number(quote.dayHigh) : null,
      dayLow: quote && Number(quote.dayLow) > 0 ? Number(quote.dayLow) : null,
      dayVolume: quote && Number(quote.dayVolume) >= 0 ? Number(quote.dayVolume) : null,
      sessionCoverageFull, vwapCoverageFull: sessionCoverageFull, barsObserved: today.length,
      source: (quote && quote.source) || (barMeta && barMeta.source) || "Alpaca",
      feed: (quote && quote.feed) || (barMeta && barMeta.feed) || "iex",
      coverageLabel: (quote && quote.dataQuality && quote.dataQuality.coverageLabel) || (barMeta && barMeta.coverageLabel) || "IEX فقط — تغطية جزئية",
      dataConfidence: momentumDataConfidence(quote, barMeta, ageMin, sessionCoverageFull, today.length),
      dataQuality: quote && quote.dataQuality ? quote.dataQuality : {}, barMeta: barMeta || {},
      barTime: last.t, stale: ageMin > 4, dayKey: key
    };
    momentum.direction = (momentum5m !== null && momentum5m > 0.15 && aboveVwap) ? "صاعد" :
      (momentum5m !== null && momentum5m < -0.15 && aboveVwap === false) ? "هابط" : "مختلط";
    momentum.activityScore = activityScoreFor(momentum);
    momentum.setup = deriveTradeSetup(momentum);
    return momentum;
  }
  function signedPct(value, digits = 2) {
    if (!Number.isFinite(value)) return "—";
    return (value > 0 ? "+" : "") + value.toFixed(digits) + "%";
  }
  function cell(text, cls, dir) {
    const td = document.createElement("td");
    if (cls) td.className = cls;
    if (dir) td.dir = dir;
    td.textContent = text;
    return td;
  }

  // كاشف الإعدادات: يصف توافق المؤشرات ولا يحوّل النقاط إلى احتمال نجاح.
  function deriveTradeSetup(m) {
    if (!m || m.error || (m.loading && !m.price)) return {
      key: "waiting", title: "بانتظار بيانات كافية", tone: "neutral",
      summary: (m && m.error) || "أضف السهم وانتظر وصول الشموع وعرض سعر حديث.",
      checks: [], passed: 0, known: 0, total: 8, priority: 0
    };
    if (m.stale) return {
      key: "stale", title: "البيانات قديمة", tone: "neutral",
      summary: "آخر شمعة أقدم من حداثة البيانات المطلوبة؛ لا تعتمد على الإعداد قبل التحديث.",
      checks: [], passed: 0, known: 0, total: 8, priority: 0
    };

    const finite = (v) => v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v));
    const bull = [
      ["سرعة الحركة موجبة", finite(m.velocity1m) ? m.velocity1m > 0.10 : null],
      ["التسارع يدعم الصعود", finite(m.acceleration) ? m.acceleration > 0 : null],
      ["زخم 5 دقائق صاعد", finite(m.momentum5m) ? m.momentum5m >= 0.20 : null],
      ["زخم 15 دقيقة صاعد", finite(m.momentum15m) ? m.momentum15m >= 0.15 : null],
      ["السعر أعلى VWAP", m.vwapCoverageFull && finite(m.vwap) && typeof m.aboveVwap === "boolean" ? m.aboveVwap : null],
      ["الحجم أعلى من المتوسط 1.5×", finite(m.volumeRatio) ? m.volumeRatio >= 1.5 : null],
      ["اختراق / اقتراب من قمة اليوم", m.sessionCoverageFull && finite(m.priorHigh) ? (!!m.breakHod || !!m.nearHod) : null],
      ["السبريد متاح ومقبول ≤ 0.50%", finite(m.spreadPct) ? m.spreadPct <= 0.50 : null]
    ];
    const bear = [
      ["سرعة الحركة سالبة", finite(m.velocity1m) ? m.velocity1m < -0.10 : null],
      ["التسارع يدعم الهبوط", finite(m.acceleration) ? m.acceleration < 0 : null],
      ["زخم 5 دقائق هابط", finite(m.momentum5m) ? m.momentum5m <= -0.20 : null],
      ["زخم 15 دقيقة هابط", finite(m.momentum15m) ? m.momentum15m <= -0.15 : null],
      ["السعر أسفل VWAP", m.vwapCoverageFull && finite(m.vwap) && typeof m.aboveVwap === "boolean" ? !m.aboveVwap : null],
      ["الحجم أعلى من المتوسط 1.5×", finite(m.volumeRatio) ? m.volumeRatio >= 1.5 : null],
      ["كسر / اقتراب من قاع اليوم", m.sessionCoverageFull && finite(m.priorLow) ? (!!m.breakLod || !!m.nearLod) : null],
      ["السبريد متاح ومقبول ≤ 0.50%", finite(m.spreadPct) ? m.spreadPct <= 0.50 : null]
    ];

    const count = (items) => items.filter((x) => x[1] === true).length;
    const bullCount = count(bull), bearCount = count(bear);
    const hasClearSide = !!m.breakHod || !!m.breakLod || bullCount !== bearCount || m.direction === "صاعد" || m.direction === "هابط";
    if (!hasClearSide) return {
      key: "unclear", title: "الزخم مختلط — انتظر اتجاهًا أوضح", tone: "neutral",
      summary: "إشارات الصعود والهبوط متقاربة؛ لا يوجد اتجاه فني واضح حتى الآن.",
      checks: [], passed: 0, known: 0, total: 8, priority: 0
    };
    const bullishSide = m.breakHod ? true : m.breakLod ? false :
      bullCount === bearCount ? m.direction === "صاعد" : bullCount > bearCount;
    const checks = (bullishSide ? bull : bear).map(([label, ok]) => ({ label, ok }));
    const passed = checks.filter((x) => x.ok === true).length;
    const known = checks.filter((x) => x.ok !== null).length;
    const spreadOk = finite(m.spreadPct) && m.spreadPct >= 0 && m.spreadPct <= 0.50;
    const volumeOk = finite(m.volumeRatio) && m.volumeRatio >= 1.5;
    const momentumOk = bullishSide
      ? finite(m.momentum5m) && m.momentum5m >= 0.20
      : finite(m.momentum5m) && m.momentum5m <= -0.20;
    const momentum15Ok = bullishSide
      ? finite(m.momentum15m) && m.momentum15m >= 0.15
      : finite(m.momentum15m) && m.momentum15m <= -0.15;
    const speedOk = bullishSide
      ? finite(m.velocity1m) && m.velocity1m > 0.10
      : finite(m.velocity1m) && m.velocity1m < -0.10;
    const vwapOk = finite(m.vwap) && (bullishSide ? m.aboveVwap === true : m.aboveVwap === false);
    const breakout = bullishSide ? (finite(m.priorHigh) && !!m.breakHod) : (finite(m.priorLow) && !!m.breakLod);
    const accelerationOk = bullishSide
      ? finite(m.acceleration) && m.acceleration > 0
      : finite(m.acceleration) && m.acceleration < 0;
    const confirmed = breakout && momentumOk && momentum15Ok && speedOk && vwapOk && volumeOk && spreadOk && accelerationOk;

    let key = "unclear", title = "لا يوجد إعداد واضح", tone = "neutral", priority = 0, summary = "المؤشرات متضاربة أو لم تجتمع بعد؛ تابع التحديثات بدل مطاردة الحركة.";
    if (confirmed) {
      key = bullishSide ? "bull-confirmed" : "bear-confirmed";
      title = bullishSide ? "اختراق صاعد مكتمل الشروط" : "كسر هابط مكتمل الشروط";
      tone = bullishSide ? "bull" : "bear"; priority = 4;
      summary = bullishSide
        ? "السرعة والزخم والفوليوم وVWAP والاختراق والسبريد متوافقة حاليًا. راقب إعادة الاختبار ومكان وقف الخسارة قبل أي قرار."
        : "الضغط الهابط والزخم والحجم وكسر القاع وVWAP والسبريد متوافقة حاليًا. تجنب البيع المتأخر وراقب الارتداد ومخاطر التنفيذ.";
    } else if (breakout) {
      key = bullishSide ? "bull-breakout-watch" : "bear-breakdown-watch";
      title = bullishSide ? "اختراق القمة يحتاج تأكيد" : "كسر القاع يحتاج تأكيد";
      tone = "watch"; priority = 3;
      const missing = checks.filter((x) => x.ok !== true).map((x) => x.label);
      summary = missing.length ? "لم تكتمل الشروط: " + missing.join("، ") + "." : "الاختراق ظاهر، لكن يلزم ثبات السعر وتأكيد الإغلاق.";
    } else if (bullishSide && bullCount >= 4 && speedOk && momentumOk) {
      key = "bull-building"; title = "زخم صاعد يتكوّن"; tone = "bull"; priority = 2;
      summary = m.nearHod ? "الزخم يتحسن والسهم يقترب من قمة اليوم؛ انتظر الاختراق وتأكيد الحجم." : "بعض مؤشرات الشراء متوافقة، لكن لا يوجد اختراق مؤكد حتى الآن.";
    } else if (!bullishSide && bearCount >= 4 && speedOk && momentumOk) {
      key = "bear-building"; title = "ضغط هبوطي يتكوّن"; tone = "bear"; priority = 2;
      summary = m.nearLod ? "الضغط الهابط يتزايد والسهم يقترب من قاع اليوم؛ راقب الكسر وتأكيد الحجم." : "بعض مؤشرات البيع متوافقة، لكن لا يوجد كسر مؤكد حتى الآن.";
    } else if (bullishSide && m.nearHod) {
      key = "bull-near"; title = "اقتراب من اختراق القمة"; tone = "watch"; priority = 1;
      summary = "السعر قريب من قمة اليوم، لكن يلزم زخم وحجم وثبات أفضل لتأكيد الحركة.";
    } else if (!bullishSide && m.nearLod) {
      key = "bear-near"; title = "اقتراب من كسر القاع"; tone = "watch"; priority = 1;
      summary = "السعر قريب من قاع اليوم، لكن يلزم تأكيد ضغط البيع والحجم قبل اعتبار الكسر حقيقيًا.";
    } else if (m.direction === "صاعد") {
      key = "bull-lean"; title = "ميل صاعد دون إعداد مكتمل"; tone = "watch"; priority = 1;
      summary = "الاتجاه يميل للصعود، لكن شروط الدخول الفنية لم تجتمع بعد.";
    } else if (m.direction === "هابط") {
      key = "bear-lean"; title = "ميل هابط دون إعداد مكتمل"; tone = "watch"; priority = 1;
      summary = "الاتجاه يميل للهبوط، لكن شروط الكسر الفنية لم تجتمع بعد.";
    }
    return { key, title, tone, priority, summary, checks, passed, known, total: checks.length, side: bullishSide ? "صاعد" : "هابط" };
  }

  function renderTradeSetups() {
    const host = el("mom_setup_cards");
    const summary = el("mom_setup_summary");
    if (!host) return;
    host.textContent = "";
    const items = momentumSymbols.map((sym) => {
      const m = momentumMetrics[sym] || { sym, loading: true };
      if (!m.setup) m.setup = deriveTradeSetup(m);
      return { sym, m, setup: m.setup };
    }).sort((a, b) => (b.setup.priority || 0) - (a.setup.priority || 0) ||
      (b.setup.passed || 0) - (a.setup.passed || 0) ||
      (Number(b.m.activityScore) || 0) - (Number(a.m.activityScore) || 0));
    if (!items.length) {
      const empty = document.createElement("div");
      empty.className = "momentum-setup-empty";
      empty.textContent = "أضف أسهمًا للرادار وانتظر وصول بيانات حديثة لعرض تحليل الإعدادات.";
      host.appendChild(empty);
      if (summary) summary.textContent = "بانتظار بيانات الرادار";
      return;
    }
    const confirmedCount = items.filter((x) => x.setup.key === "bull-confirmed" || x.setup.key === "bear-confirmed").length;
    const buildingCount = items.filter((x) => x.setup.key === "bull-building" || x.setup.key === "bear-building").length;
    if (summary) summary.textContent = confirmedCount + " مكتمل · " + buildingCount + " قيد التكوّن · " + items.length + " سهم";

    items.forEach(({ sym, m, setup }) => {
      const card = document.createElement("article");
      card.className = "momentum-setup-card setup-" + setup.tone;
      const head = document.createElement("div"); head.className = "momentum-setup-card-head";
      const symbol = document.createElement("strong"); symbol.className = "momentum-setup-symbol"; symbol.textContent = sym; symbol.dir = "ltr";
      const badge = document.createElement("span"); badge.className = "momentum-setup-badge"; badge.textContent = setup.title;
      head.append(symbol, badge); card.appendChild(head);
      const stats = document.createElement("div"); stats.className = "momentum-setup-stats";
      const coverage = document.createElement("span"); coverage.textContent = "تحقق " + setup.passed + " من " + setup.total + " شروط";
      const activity = document.createElement("span"); activity.textContent = m.activityScore == null ? "النشاط —" : "النشاط " + m.activityScore + "/100";
      const confidence = document.createElement("span"); confidence.textContent = m.dataConfidence == null ? "ثقة البيانات —" : "ثقة البيانات " + m.dataConfidence + "/100";
      stats.append(coverage, activity, confidence); card.appendChild(stats);
      const explanation = document.createElement("p"); explanation.className = "momentum-setup-explanation"; explanation.textContent = setup.summary; card.appendChild(explanation);
      if (setup.checks && setup.checks.length) {
        const list = document.createElement("ul"); list.className = "momentum-setup-checks";
        setup.checks.forEach((check) => {
          const li = document.createElement("li");
          const mark = document.createElement("span");
          mark.className = check.ok === true ? "setup-check-ok" : check.ok === false ? "setup-check-no" : "setup-check-unknown";
          mark.textContent = check.ok === true ? "✓" : check.ok === false ? "×" : "؟";
          const label = document.createElement("span"); label.textContent = check.label;
          li.append(mark, label); list.appendChild(li);
        });
        card.appendChild(list);
        const unknownCount = setup.checks.filter((x) => x.ok === null).length;
        if (unknownCount) {
          const foot = document.createElement("div"); foot.className = "momentum-setup-foot";
          foot.textContent = unknownCount + " شرط غير متاح بسبب نقص بيانات السعر أو السبريد.";
          card.appendChild(foot);
        }
      }
      host.appendChild(card);
    });
  }

  function renderMomentum() {
    const body = el("mom_rows");
    const count = el("mom_count");
    if (count) count.textContent = momentumSymbols.length + " / " + MOMENTUM_MAX;
    if (!body) return;
    body.textContent = "";
    if (!momentumSymbols.length) {
      const tr = document.createElement("tr");
      tr.appendChild(cell("لسه مفيش أسهم. اكتب رمز واضغط إضافة للسكانر.", "momentum-empty"));
      tr.firstChild.colSpan = 13;
      body.appendChild(tr);
      renderTradeSetups();
      return;
    }
    momentumSymbols.forEach((sym) => {
      const m = momentumMetrics[sym] || { sym, loading: true };
      const tr = document.createElement("tr");
      const trendClass = m.direction === "صاعد" ? "mom-green" : m.direction === "هابط" ? "mom-red" : "mom-muted";
      tr.appendChild(cell(sym, "momentum-symbol", "ltr"));
      tr.appendChild(cell(m.price ? "$" + fmt(m.price) : "—", "mom-price", "ltr"));
      tr.appendChild(cell(signedPct(m.velocity1m), Number(m.velocity1m) > 0 ? "mom-green" : Number(m.velocity1m) < 0 ? "mom-red" : "mom-muted", "ltr"));
      tr.appendChild(cell(signedPct(m.acceleration), Number(m.acceleration) > 0 ? "mom-green" : Number(m.acceleration) < 0 ? "mom-red" : "mom-muted", "ltr"));
      tr.appendChild(cell(signedPct(m.momentum5m), Number(m.momentum5m) > 0 ? "mom-green" : Number(m.momentum5m) < 0 ? "mom-red" : "mom-muted", "ltr"));
      tr.appendChild(cell(signedPct(m.momentum15m), Number(m.momentum15m) > 0 ? "mom-green" : Number(m.momentum15m) < 0 ? "mom-red" : "mom-muted", "ltr"));
      tr.appendChild(cell(m.volumeRatio == null ? "—" : m.volumeRatio.toFixed(1) + "×", m.volumeRatio >= 3 ? "mom-green" : "", "ltr"));
      const vwapText = m.vwap ? (m.aboveVwap ? "فوق " : "تحت ") + "$" + fmt(m.vwap) + (m.vwapCoverageFull ? "" : " · جزئي") : "—";
      tr.appendChild(cell(vwapText, m.aboveVwap ? "mom-green" : m.aboveVwap === false ? "mom-red" : "mom-muted", "ltr"));
      const breakout = m.sessionCoverageFull === false ? "بيانات جلسة جزئية" : m.breakHod ? "اختراق HOD" : m.breakLod ? "كسر LOD" : m.nearHod ? "قرب HOD" : m.nearLod ? "قرب LOD" : m.error || "داخل النطاق";
      tr.appendChild(cell(breakout, m.breakHod ? "mom-green" : m.breakLod ? "mom-red" : "mom-muted"));
      tr.appendChild(cell(m.spreadPct == null ? "—" : m.spreadPct.toFixed(3) + "%", m.spreadPct != null && m.spreadPct >= 0.50 ? "mom-red" : "", "ltr"));
      tr.appendChild(cell(m.activityScore == null ? (m.error || "بانتظار البيانات") : m.activityScore + "/100 · " + (m.stale ? "قديم" : m.direction), trendClass));
      const confidenceLabel = m.dataConfidence == null ? "—" : m.dataConfidence + "/100 · " + (m.dataConfidence >= 65 ? "جيدة" : m.dataConfidence >= 45 ? "متوسطة" : "ضعيفة");
      const confidenceCell = cell(confidenceLabel, m.dataConfidence >= 65 ? "mom-green" : m.dataConfidence >= 45 ? "mom-muted" : "mom-red");
      confidenceCell.title = (m.coverageLabel || "بيانات غير محددة") + (m.sessionCoverageFull ? " · تمت مراقبة الجلسة من الافتتاح" : " · الشموع المرصودة لا تغطي الجلسة كاملة");
      tr.appendChild(confidenceCell);
      const action = document.createElement("td");
      const remove = document.createElement("button");
      remove.type = "button"; remove.className = "mom-remove"; remove.textContent = "حذف";
      remove.dataset.removeMomentum = sym; action.appendChild(remove); tr.appendChild(action);
      if (m.stale) tr.classList.add("mom-row-stale");
      body.appendChild(tr);
    });
    renderTradeSetups();
  }
  function syncMomentumControls() {
    const map = {
      mom_alert_velocity: "velocity", mom_alert_volume: "volume", mom_alert_breakout: "breakout",
      mom_alert_vwap: "vwap", mom_alert_spread: "spread", mom_alert_setup: "setup"
    };
    Object.keys(map).forEach((id) => { const input = el(id); if (input) input.checked = !!momentumSettings[map[id]]; });
    const velocity = el("mom_velocity_threshold"); if (velocity) velocity.value = momentumSettings.velocityThreshold;
    const volume = el("mom_volume_threshold"); if (volume) volume.value = momentumSettings.volumeThreshold;
    const spread = el("mom_spread_threshold"); if (spread) spread.value = momentumSettings.spreadThreshold;
    const status = el("mom_alert_status");
    if (status) {
      const active = ["velocity", "volume", "breakout", "vwap", "spread", "setup"].filter((k) => momentumSettings[k]).length;
      status.textContent = active ? "تم تفعيل " + active + " نوع من تنبيهات الزخم." : "التنبيهات الذكية متوقفة حتى تفعّل الشروط المطلوبة.";
    }
  }
  function cooldownAllows(key, ms) {
    const bag = readJson(MOMENTUM_COOLDOWN_KEY, {});
    const now = Date.now();
    if (Number(bag[key] || 0) + ms > now) return false;
    bag[key] = now;
    Object.keys(bag).forEach((k) => { if (now - Number(bag[k]) > 3 * 86400000) delete bag[k]; });
    writeJson(MOMENTUM_COOLDOWN_KEY, bag);
    return true;
  }
  function sendMomentumAlert(sym, type, message, cooldownMs, uniqueSuffix) {
    if (!momentumSymbols.includes(sym)) return; // اتحذف أثناء التحديث
    const key = [sym, type, uniqueSuffix || ""].join(":");
    if (!cooldownAllows(key, cooldownMs)) return;
    beep([sym]);
    const title = "OSTrading · " + sym;
    if (window.Notification && Notification.permission === "granted") {
      try { new Notification(title, { body: message, tag: "ost-momentum-" + key }); } catch (e) {}
    }
    const status = el("mom_alert_status");
    if (status) status.textContent = sym + " — " + message;
  }
  function evaluateMomentumAlerts(m) {
    if (!isMonitorLeader || !m || m.stale || m.error) return;
    const day = m.dayKey || nyDateKey(Date.now());
    const velocityLimit = Math.max(0.1, Number(momentumSettings.velocityThreshold) || 0.5);
    const volumeLimit = Math.max(1.2, Number(momentumSettings.volumeThreshold) || 3);
    const spreadLimit = Math.max(0.05, Number(momentumSettings.spreadThreshold) || 0.5);
    if (momentumSettings.velocity && Number.isFinite(m.velocity1m) && Math.abs(m.velocity1m) >= velocityLimit) {
      sendMomentumAlert(m.sym, "velocity", "سرعة " + signedPct(m.velocity1m) + " خلال دقيقة واحدة.", 10 * 60000, "");
    }
    if (momentumSettings.volume && Number.isFinite(m.volumeRatio) && m.volumeRatio >= volumeLimit && Math.abs(m.velocity1m || 0) >= 0.10) {
      sendMomentumAlert(m.sym, "volume", "حجم الدقيقة " + m.volumeRatio.toFixed(1) + "× متوسط آخر 20 دقيقة.", 10 * 60000, "");
    }
    if (momentumSettings.breakout && m.breakHod) {
      sendMomentumAlert(m.sym, "hod", "السهم يتداول أعلى قمة اليوم السابقة.", 8 * 3600000, day);
    }
    if (momentumSettings.breakout && m.breakLod) {
      sendMomentumAlert(m.sym, "lod", "السهم يتداول أسفل قاع اليوم السابق.", 8 * 3600000, day);
    }
    if (momentumSettings.vwap && m.reclaimedVwap) {
      sendMomentumAlert(m.sym, "vwap-up", "السهم استعاد VWAP من أسفل إلى أعلى.", 45 * 60000, "");
    }
    if (momentumSettings.vwap && m.lostVwap) {
      sendMomentumAlert(m.sym, "vwap-down", "السهم فقد VWAP من أعلى إلى أسفل.", 45 * 60000, "");
    }
    if (momentumSettings.setup && m.setup && (m.setup.key === "bull-confirmed" || m.setup.key === "bear-confirmed")) {
      const bullish = m.setup.key === "bull-confirmed";
      sendMomentumAlert(m.sym, bullish ? "setup-bull" : "setup-bear",
        bullish ? "اكتملت شروط الإعداد الصاعد: زخم وفوليوم واختراق وVWAP وسبريد مقبول." : "اكتملت شروط الإعداد الهابط: زخم وحجم وكسر وVWAP وسبريد مقبول.",
        30 * 60000, day);
    }
  }
  function updateMomentumQuotes(data) {
    if (!data) return;
    momentumSymbols.forEach((sym) => {
      const q = data[sym];
      if (!q) return;
      momentumQuotes[sym] = q;
      const m = momentumMetrics[sym];
      if (m) {
        const quoteTime = q.t ? Date.parse(q.t) : NaN;
        const quoteFresh = Number.isFinite(quoteTime) && Date.now() - quoteTime <= 120000 &&
          (!q.dataQuality || q.dataQuality.freshness === "fresh");
        if (quoteFresh && Number(q.price) > 0) {
          m.price = Number(q.price);
          if (m.velocityReferenceClose > 0) m.velocity1m = pctChange(m.price, m.velocityReferenceClose);
          if (m.previousMinuteMove !== null && m.previousMinuteMove !== undefined && m.velocity1m !== null) {
            m.acceleration = m.velocity1m - m.previousMinuteMove;
          }
          if (m.momentum5ReferenceClose > 0) m.momentum5m = pctChange(m.price, m.momentum5ReferenceClose);
          if (m.momentum15ReferenceClose > 0) m.momentum15m = pctChange(m.price, m.momentum15ReferenceClose);
          m.breakHod = !!m.sessionCoverageFull && m.priorHigh !== null && m.priorHigh !== undefined && m.price > m.priorHigh;
          m.breakLod = !!m.sessionCoverageFull && m.priorLow !== null && m.priorLow !== undefined && m.price < m.priorLow;
          m.nearHod = !!m.sessionCoverageFull && m.priorHigh !== null && m.priorHigh !== undefined && !m.breakHod && m.price >= m.priorHigh * 0.998;
          m.nearLod = !!m.sessionCoverageFull && m.priorLow !== null && m.priorLow !== undefined && !m.breakLod && m.price <= m.priorLow * 1.002;
          m.aboveVwap = m.vwap !== null ? m.price >= m.vwap : null;
          m.direction = (m.momentum5m !== null && m.momentum5m > 0.15 && m.aboveVwap) ? "صاعد" :
            (m.momentum5m !== null && m.momentum5m < -0.15 && m.aboveVwap === false) ? "هابط" : "مختلط";
        }
        const bid = Number(q.bid), ask = Number(q.ask);
        if (bid > 0 && ask >= bid) {
          m.bid = bid; m.ask = ask; m.spread = ask - bid;
          m.spreadPct = ((ask - bid) / ((ask + bid) / 2)) * 100;
          if (momentumSettings.spread && m.spreadPct >= Math.max(0.05, Number(momentumSettings.spreadThreshold) || 0.5)) {
            sendMomentumAlert(sym, "spread", "تحذير: السبريد اتسع إلى " + m.spreadPct.toFixed(3) + "%.", 10 * 60000, "");
          }
        }
        m.dataQuality = q.dataQuality || m.dataQuality || {};
        m.coverageLabel = (q.dataQuality && q.dataQuality.coverageLabel) || m.coverageLabel || "IEX فقط — تغطية جزئية";
        m.dataConfidence = momentumDataConfidence(q, m.barMeta, m.ageMin, !!m.sessionCoverageFull, m.barsObserved || 0);
        m.activityScore = activityScoreFor(m);
        m.setup = deriveTradeSetup(m);
        evaluateMomentumAlerts(m);
      }
    });
    renderMomentum();
    if (momentumSymbols.length) persistMomentumSnapshot();
  }
  async function fetchMomentumBars(sym) {
    const url = API + "/bars?symbol=" + encodeURIComponent(sym) + "&days=1&limit=500";
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(15000) });
    const payload = await response.json();
    if (!response.ok || payload.error) throw new Error(payload.error || "تعذر جلب الشموع");
    return { bars: mergeAndCacheMomentumBars(sym, payload.bars || []), meta: payload.meta || {} };
  }
  async function refreshMomentumBars(force) {
    if (!isMonitorLeader || momentumBusy || !momentumSymbols.length) return;
    if (!force && Date.now() < nextMomentumRefresh) return;
    momentumBusy = true;
    nextMomentumRefresh = Date.now() + MOMENTUM_REFRESH_MS;
    const symbols = momentumSymbols.slice();
    let cursor = 0;
    const workers = Array.from({ length: Math.min(4, symbols.length) }, async () => {
      while (cursor < symbols.length) {
        const sym = symbols[cursor++];
        try {
          const barPayload = await fetchMomentumBars(sym);
          const m = calculateMomentum(sym, barPayload.bars, momentumQuotes[sym], barPayload.meta);
          momentumMetrics[sym] = m;
          evaluateMomentumAlerts(m);
        } catch (error) {
          momentumMetrics[sym] = { sym, error: error.message || "تعذر جلب البيانات" };
        }
      }
    });
    await Promise.all(workers);
    momentumBusy = false;
    renderMomentum();
    persistMomentumSnapshot();
    const status = el("mom_status");
    if (status) status.textContent = "آخر تحديث فني " + new Date().toLocaleTimeString("ar-EG") + " · كل دقيقة تقريبًا";
  }
  async function runMomentumDiscovery() {
    const button = el("mom_discover_btn");
    const status = el("mom_discover_status");
    const host = el("mom_discover_rows");
    if (!button || !host) return;
    button.disabled = true;
    if (status) status.textContent = "بجلب مرشحي النشاط من بيانات نهاية اليوم...";
    host.textContent = "";
    try {
      const response = await fetch(API + "/api/discover?minPrice=0.25&maxPrice=20&minVolume=50000&minDollarVolume=100000&minMovePct=3&limit=40", { cache: "no-store", signal: AbortSignal.timeout(25000) });
      const payload = await response.json();
      if (!response.ok || !payload.ok) throw new Error(payload.error || "تعذر جلب المرشحين");
      if (!payload.candidates || !payload.candidates.length) {
        if (status) status.textContent = "لم تظهر أسهم تطابق الفلاتر في جلسة " + (payload.date || "المصدر") + ".";
        return;
      }
      payload.candidates.forEach((item) => {
        const row = document.createElement("div"); row.className = "mom-discovery-row";
        const main = document.createElement("div"); main.className = "mom-discovery-main";
        const sym = document.createElement("strong"); sym.textContent = item.symbol; sym.dir = "ltr";
        const meta = document.createElement("small"); meta.textContent = "إغلاق $" + fmt(item.close) + " · حجم " + fmtBig(item.volume) + " · قيمة تداول $" + fmtBig(item.dollarVolume);
        main.append(sym, meta);
        const change = document.createElement("span"); change.className = item.changePct >= 0 ? "mom-green" : "mom-red"; change.textContent = (item.changePct > 0 ? "+" : "") + item.changePct.toFixed(2) + "%";
        const note = document.createElement("small"); note.className = "mom-discovery-float"; note.textContent = "نشاط سعري مرشح · Float غير مؤكد";
        const add = document.createElement("button"); add.type = "button"; add.className = "mom-discovery-add"; add.textContent = "＋ أضف للرادار"; add.dataset.addMomentum = item.symbol;
        row.append(main, change, note, add); host.appendChild(row);
      });
      if (status) status.textContent = "بيانات نهاية يوم " + payload.date + " · " + payload.count + " مرشحًا. القائمة لا تؤكد الـ Low Float.";
    } catch (error) {
      if (status) status.textContent = error.message + (String(error.message).includes("MASSIVE_API_KEY") ? " — أضف المفتاح المجاني إلى Cloudflare Secret." : "");
    } finally {
      button.disabled = false;
    }
  }

  function addMomentumSymbol() {
    const input = el("mom_symbol");
    if (!input) return;
    const sym = validSymbol(input.value);
    const status = el("mom_status");
    if (!sym) { if (status) status.textContent = "اكتب رمزًا صحيحًا بالإنجليزية، مثل NVDA."; input.focus(); return; }
    if (momentumSymbols.includes(sym)) { if (status) status.textContent = sym + " موجود بالفعل في الرادار."; input.select(); return; }
    if (momentumSymbols.length >= MOMENTUM_MAX) { if (status) status.textContent = "وصلت للحد الأقصى: " + MOMENTUM_MAX + " سهم."; return; }
    momentumSymbols.push(sym);
    saveMomentumSymbols();
    renderMomentum();
    input.value = ""; input.focus();
    if (status) status.textContent = "تمت إضافة " + sym + " — جاري التحليل.";
    nextMomentumRefresh = 0;
    if (isMonitorLeader) refreshMomentumBars(true);
  }
  function bindMomentumUI() {
    const discoverBtn = el("mom_discover_btn");
    if (discoverBtn) discoverBtn.addEventListener("click", runMomentumDiscovery);
    const discoverRows = el("mom_discover_rows");
    if (discoverRows) discoverRows.addEventListener("click", (event) => {
      const button = event.target.closest("[data-add-momentum]");
      if (!button) return;
      const input = el("mom_symbol");
      if (input) input.value = button.dataset.addMomentum;
      addMomentumSymbol();
    });
    const form = el("mom_add_form");
    if (form) form.addEventListener("submit", (event) => { event.preventDefault(); addMomentumSymbol(); });
    const refresh = el("mom_refresh");
    if (refresh) refresh.addEventListener("click", () => { nextMomentumRefresh = 0; if (isMonitorLeader) refreshMomentumBars(true); else { const s = el("mom_status"); if (s) s.textContent = "التحديث سيبدأ من التبويب المسؤول عن المراقبة."; } });
    const body = el("mom_rows");
    if (body) body.addEventListener("click", (event) => {
      const button = event.target.closest("[data-remove-momentum]");
      if (!button) return;
      const sym = button.dataset.removeMomentum;
      momentumSymbols = momentumSymbols.filter((item) => item !== sym);
      delete momentumMetrics[sym]; delete momentumQuotes[sym];
      saveMomentumSymbols(); renderMomentum(); persistMomentumSnapshot();
    });
    const controls = ["mom_alert_velocity", "mom_alert_volume", "mom_alert_breakout", "mom_alert_vwap", "mom_alert_spread", "mom_alert_setup",
      "mom_velocity_threshold", "mom_volume_threshold", "mom_spread_threshold"];
    controls.forEach((id) => {
      const input = el(id); if (!input) return;
      input.addEventListener("change", () => {
        momentumSettings.velocity = !!el("mom_alert_velocity")?.checked;
        momentumSettings.volume = !!el("mom_alert_volume")?.checked;
        momentumSettings.breakout = !!el("mom_alert_breakout")?.checked;
        momentumSettings.vwap = !!el("mom_alert_vwap")?.checked;
        momentumSettings.spread = !!el("mom_alert_spread")?.checked;
        momentumSettings.setup = !!el("mom_alert_setup")?.checked;
        momentumSettings.velocityThreshold = Math.max(0.1, Number(el("mom_velocity_threshold")?.value) || 0.5);
        momentumSettings.volumeThreshold = Math.max(1.2, Number(el("mom_volume_threshold")?.value) || 3);
        momentumSettings.spreadThreshold = Math.max(0.05, Number(el("mom_spread_threshold")?.value) || 0.5);
        saveMomentumSettings(); syncMomentumControls();
        if (window.Notification && Notification.permission === "default" &&
          (momentumSettings.velocity || momentumSettings.volume || momentumSettings.breakout || momentumSettings.vwap || momentumSettings.spread || momentumSettings.setup)) {
          Notification.requestPermission().catch(() => {});
        }
      });
    });
  }

  // IBKR مش بيتعرف من الوركر، فالعلامة دي يدوية ومحفوظة لكل سهم
  let restricted = {};
  try {
    restricted = JSON.parse(localStorage.getItem("restricted")) || {};
  } catch (e) {}

  // Bid/Ask لكل رمز
  const books = {};

  const toBook = (d) => ({
    bid: pickNum(d, ["bid", "bp"]),
    ask: pickNum(d, ["ask", "ap"]),
  });
  const validBook = (b) => b && b.bid > 0 && b.ask >= b.bid;

  async function loadBook(sym, d) {
    let book = toBook(d);
    if (!validBook(book)) {
      try {
        const r = await fetch(API + "/quote?symbol=" + encodeURIComponent(sym), {
          cache: "no-store",
          signal: AbortSignal.timeout(8000),
        });
        const j = await r.json();
        if (j?.ok && j.data) book = toBook(j.data);
      } catch (e) {}
    }
    books[sym] = validBook(book) ? book : null;
  }

  function spreadHtml(sym) {
    const b = books[sym];
    if (!b) return "السبريد: —";
    const sp = b.ask - b.bid;
    const pct = (sp / ((b.ask + b.bid) / 2)) * 100;
    const wide = sp > 0.05;
    return (
      '<span style="background:#0b1220;color:' +
      (wide ? "#ff6b6b" : "#4ade80") +
      ';padding:2px 8px;border-radius:6px">السبريد: ' +
      n("$" + fmt(sp, 4) + " (" + pct.toFixed(2) + "%)") +
      (wide ? " واسع" : "") +
      "</span> Bid " + n(fmt(b.bid)) + " / Ask " + n(fmt(b.ask))
    );
  }

  function unlock() {
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (AudioContextClass) {
        audio = audio || new AudioContextClass();
        if (audio.state === "suspended") audio.resume();
      }
    } catch (e) {}
    // فك حظر ملف الصوت اختياريًا بتشغيل صامت قصير بعد تفاعل المستخدم.
    try {
      if (player && player.paused) {
        const oldMuted = player.muted;
        const oldVolume = player.volume;
        player.muted = true;
        const attempt = player.play();
        if (attempt && typeof attempt.then === "function") {
          attempt.then(() => {
            player.pause(); player.currentTime = 0;
            player.muted = oldMuted; player.volume = oldVolume;
          }).catch(() => { player.muted = oldMuted; player.volume = oldVolume; });
        } else {
          player.pause(); player.currentTime = 0;
          player.muted = oldMuted; player.volume = oldVolume;
        }
      }
    } catch (e) {}
  }

  // ====== إعدادات الصوت (غيّر هنا) ======
  const TONES = [1047, 1319, 1568, 2093]; // النغمات: رقم أكبر = صوت أرفع
  const WAVE = "triangle"; // square أو sine أو triangle أو sawtooth
  const VOLUME = 0.5; // من 0 لـ 1
  const GAP = 0.1; // المسافة بين النغمات بالثواني
  const LENGTH = 0.09; // طول النغمة بالثواني
  const SPEECH_RATE = 1.5; // سرعة النطق

  // ملف صوت من اختيارك، مثلاً "assets/sounds/alert.mp3" (سيبه فاضي للنغمة العادية)
  const SOUND_FILE = "assets/sounds/alert.mp3";
  const player = SOUND_FILE ? new Audio(SOUND_FILE) : null;

  // بينطق اسم السهم حرف حرف
  function speak(syms) {
    const tts = window.speechSynthesis;
    if (!tts || tts.speaking || tts.pending) return;
    const text = syms.map((s) => s.split("").join(" ")).join(". ");
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "en-US";
    u.rate = SPEECH_RATE;
    tts.speak(u);
  }

  function playToneAlert(syms = []) {
    if (audio) {
      TONES.forEach((f, i) => {
        const o = audio.createOscillator(), g = audio.createGain();
        const t = audio.currentTime + i * GAP;
        o.type = WAVE; o.frequency.value = f; g.gain.value = VOLUME;
        o.connect(g); g.connect(audio.destination); o.start(t); o.stop(t + LENGTH);
      });
    }
    if (syms.length) setTimeout(() => speak(syms), (TONES.length * GAP + 0.05) * 1000);
  }

  function beep(syms = []) {
    if (player && !player.error) {
      if (!player.paused) return;
      player.volume = VOLUME;
      player.currentTime = 0;
      player.onended = () => syms.length && speak(syms);
      const attempt = player.play();
      if (attempt && typeof attempt.catch === "function") {
        attempt.catch(() => playToneAlert(syms));
      }
      return;
    }
    playToneAlert(syms);
  }

  function near(a) {
    if (!a.price || a.hit) return false;
    return (
      Math.min(Math.abs(a.price - a.lo), Math.abs(a.price - a.hi)) / a.price <=
      0.01
    );
  }

  function render() {
    const listEl = el("al_list");
    if (!listEl) return;

    const sorted = [...alerts].sort(
      (a, b) => b.hit - a.hit || near(b) - near(a),
    );
    listEl.innerHTML = sorted
      .map((a) => {
        const targetPx = a.hitPrice || a.price || a.lo;
        return `
        <div class="al-row ${a.hit ? "hit" : near(a) ? "near" : ""}">
          <div>
            <b>${n(a.sym)}</b> ${n(a.lo === a.hi ? fmt(a.lo) : fmt(a.lo) + " – " + fmt(a.hi))}
            <small>${
              a.hit
                ? "✅ وصل للسعر عند " + n(fmt(a.hitPrice))
                : a.error
                  ? a.error
                  : a.price
                    ? (near(a) ? "قرّب جداً، " : "") +
                      "الآن " +
                      n(fmt(a.price)) +
                      (a.time ? " (آخر صفقة " + n(a.time) + ")" : "")
                    : "بجيب السعر…"
            }</small>
            <small>${spreadHtml(a.sym)}</small>
            ${restricted[a.sym] ? '<small><span style="background:#b91c1c;color:#fff;padding:2px 8px;border-radius:6px">⛔ مقيّد في IBKR (علامة منك)</span></small>' : ""}
          </div>
          <div class="al-actions">
            <button type="button" data-apply="${targetPx}">← دخول</button>
            ${a.hit && !a.silent ? `<button type="button" data-stop="${a.id}">وقّف الصوت</button>` : ""}
            ${a.hit ? `<button type="button" data-rearm="${a.id}">↻ إعادة تفعيل</button>` : ""}
            <button type="button" data-restrict="${a.sym}">${restricted[a.sym] ? "شيل القيد" : "علّم مقيّد"}</button>
            <button type="button" data-del="${a.id}">حذف</button>
          </div>
        </div>`;
      })
      .join("");
  }

  function evaluate(a, d) {
    if (!alerts.some((x) => x.id === a.id)) return; // التنبيه اتحذف أثناء الفحص
    if (!d || !d.price) {
      a.error = "مفيش سعر للرمز ده، اتأكد منه";
      return;
    }
    a.error = "";
    a.price = Number(d.price);
    a.time = d.t ? new Date(d.t).toLocaleTimeString("en-GB") : "";
    if (d.t && Date.now() - Date.parse(d.t) > 15 * 60000) a.time += " ⚠️ قديم";
    if (d.delayed) a.time += " TradingView ممكن متأخر";
    if (a.side === 0) a.side = a.price < a.lo ? -1 : a.price > a.hi ? 1 : 2;
    if (
      a.side === 2 ||
      (a.side === -1 && a.price >= a.lo) ||
      (a.side === 1 && a.price <= a.hi)
    ) {
      a.hit = true;
      a.hitPrice = a.price;
      a.silent = false;
      beep([a.sym]);
      if (window.Notification && Notification.permission === "granted") {
        new Notification(a.sym + " وصل للسعر", {
          body: "السعر الآن " + fmt(a.price),
        });
      }
    }
  }

  async function check() {
    if (!isMonitorLeader) return;
    const waiting = alerts.filter((a) => !a.hit);
    if (busy || (!alerts.length && !momentumSymbols.length)) return;
    busy = true;
    try {
      const alertSymbols = alerts.map((a) => a.sym);
      const list = [...new Set(alertSymbols.concat(momentumSymbols))];
      const symbols = list.join(",");
      const r = await fetch(
        API + "/quotes?symbols=" + encodeURIComponent(symbols),
        {
          cache: "no-store",
          signal: AbortSignal.timeout(8000),
        },
      );
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || "error");
      waiting.forEach((a) => evaluate(a, j.data && j.data[a.sym]));
      updateMomentumQuotes(j.data || {});
      // السبريد الإضافي يظل للأسهم التي عليها تنبيه سعر فقط لتقليل الطلبات.
      await Promise.all([...new Set(alertSymbols)].map((sym) => loadBook(sym, j.data && j.data[sym])));
      const statusEl = el("al_status");
      if (statusEl) statusEl.textContent =
        "بيراقب، آخر فحص " + new Date().toLocaleTimeString("en-GB");
      if (alerts.length) save();
    } catch (e) {
      // منعرضش سبريد قديم لو المراقبة وقفت
      Object.keys(books).forEach((k) => delete books[k]);
      const statusEl = el("al_status");
      if (statusEl) statusEl.textContent =
        "⚠️ المراقبة واقفة، مش قادر أوصل للوركر: " + e.message;
    }
    busy = false;
    render();
  }

  // ============== فاحص السهم (#lk_f) ==============
  const lkForm = el("lk_f");
  let lkSym = "", // السهم اللي بيتحدّث تلقائي
    lkSeq = 0, // عشان رد قديم مايغطّيش على سهم جديد
    lkBusy = false;

  async function getJson(path) {
    try {
      const r = await fetch(API + path, {
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
      return await r.json();
    } catch (e) {
      return null;
    }
  }

  async function loadLookup() {
    const sym = lkSym,
      seq = lkSeq;
    if (!sym || lkBusy) return;
    lkBusy = true;

    const s = encodeURIComponent(sym);
    const [many, one] = await Promise.all([
      getJson("/quotes?symbols=" + s), // نفس مصدر المنبّه
      getJson("/quote?symbol=" + s), // لباقي البيانات
    ]);
    if (seq !== lkSeq) return;
    lkBusy = false;

    const q = (many?.ok && many.data?.[sym]) || null;
    const d = (one?.ok && one.data) || null;
    const first = (keys) => pickNum(q, keys) ?? pickNum(d, keys);

    const price = first(["price", "close", "last"]);
    if (price == null) {
      el("lk_msg").textContent = el("lk_out").innerHTML
        ? "⚠️ التحديث واقف، الأرقام اللي تحت قديمة"
        : "لم يتم العثور على بيانات لـ " + sym;
      return;
    }

    // Bid و Ask لازم يبقوا من نفس المصدر
    let book = toBook(q);
    if (!validBook(book)) book = toBook(d);
    const hasSpread = validBook(book);
    const bid = hasSpread ? book.bid : null;
    const ask = hasSpread ? book.ask : null;

    const prevKeys = ["previousClose", "prevClose", "prev_close_price"];
    const prevClose = pickNum(d, prevKeys) ?? pickNum(q, prevKeys);
    const volume = first(["volume", "vol"]);
    const freeFloat = first([
      "floatShares",
      "float_shares_outstanding",
      "float_shares_outstanding_current",
      "float_shares_actual",
      "freeFloat",
    ]);

    const fromQuotes = pickNum(q, ["price", "close", "last"]) != null;
    const source = (fromQuotes ? many.feed : one?.source) || "Worker";
    const priceTime = fromQuotes ? q.t : d?.priceTime;
    const sessionName =
      { pre: "Pre-Market", post: "After Hours", regular: "Official" }[
        d?.session
      ] || "";

    const spreadPx = hasSpread ? ask - bid : null;
    const spreadPct = hasSpread ? (spreadPx / price) * 100 : null;
    const isDangerSpread = hasSpread && spreadPx > 0.05;
    const spreadClass = !hasSpread ? "" : isDangerSpread ? "red danger" : "green";
    const spreadSub = hasSpread
      ? `${spreadPct.toFixed(2)}% — ${isDangerSpread ? "واسع (> $0.05)" : "ممتاز (≤ $0.05)"}`
      : "غير متوفر";

    const stale = priceTime && Date.now() - Date.parse(priceTime) > 15 * 60000;
    el("lk_msg").textContent =
      (stale ? "⚠️ سعر قديم — " : "") +
      ((fromQuotes ? q : d)?.delayed ? "TradingView (ممكن متأخر) — " : "") +
      "المصدر: " +
      source +
      (sessionName ? " — " + sessionName : "") +
      (priceTime
        ? " (آخر صفقة " + new Date(priceTime).toLocaleTimeString("en-GB") + ")"
        : "") +
      " — آخر تحديث " +
      new Date().toLocaleTimeString("en-GB");
    el("lk_out").innerHTML = `
        <div class="m"><div class="k">السعر</div><div class="v green">$${fmt(price)}</div></div>
        <div class="m"><div class="k">Bid</div><div class="v">$${fmt(bid)}</div></div>
        <div class="m"><div class="k">Ask</div><div class="v">$${fmt(ask)}</div></div>
        <div class="m ${isDangerSpread ? "danger" : ""}">
          <div class="k">السبريد (Spread)</div>
          <div class="v ${spreadClass}">${hasSpread ? "$" + fmt(spreadPx, 4) : "—"}</div>
          <div class="sub">${spreadSub}</div>
        </div>
        <div class="m"><div class="k">الفوليوم (Volume)</div><div class="v blue">${fmtBig(volume)}</div></div>
        <div class="m"><div class="k">الفري فلوت (Float)</div><div class="v">${fmtBig(freeFloat)}</div></div>
        <div class="m"><div class="k">الإغلاق السابق</div><div class="v blue">$${fmt(prevClose)}</div></div>
      `;
  }

  function setLookup(sym) {
    lkSym = sym;
    lkSeq++;
    lkBusy = false;
    el("lk_msg").textContent = sym ? "جاري جلب بيانات " + sym + "..." : "";
    el("lk_out").innerHTML = "";
    loadLookup();
  }

  if (lkForm) {
    lkForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const sym = el("lk_sym").value.trim().toUpperCase();
      if (!sym) return;
      const alSym = el("al_sym");
      if (alSym) alSym.value = sym;
      setLookup(sym);
    });
  }

  // ============== أحداث المنبّه ==============
  const alForm = el("al_f");
  if (alForm) {
    alForm.addEventListener("submit", (e) => {
      e.preventDefault();
      unlock();
      const sym = el("al_sym").value.trim().toUpperCase();
      if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(sym)) {
        const statusEl = el("al_status");
        if (statusEl) statusEl.textContent = "اكتب رمز السهم بالإنجليزي، مثلاً F";
        return;
      }
      const x = Number(el("al_p1").value);
      const y = Number(el("al_p2").value) || x;
      alerts.push({
        id: Date.now(),
        created: Date.now(),
        sym,
        lo: Math.min(x, y),
        hi: Math.max(x, y),
        side: 0,
        hit: false,
        silent: false,
      });
      if (window.Notification && Notification.permission === "default")
        Notification.requestPermission();
      e.target.reset();
      save();
      render();
      check();
    });
  }

  const alList = el("al_list");
  if (alList) {
    alList.addEventListener("click", (e) => {
      const { del, stop, apply, restrict, rearm } = e.target.dataset;
      if (restrict) {
        if (restricted[restrict]) delete restricted[restrict];
        else restricted[restrict] = true;
        try {
          localStorage.setItem("restricted", JSON.stringify(restricted));
        } catch (err) {}
        render();
      }
      if (apply && window.applyEntryToCalc) window.applyEntryToCalc(apply);
      if (del) alerts = alerts.filter((a) => a.id != del);
      if (stop) {
        const item = alerts.find((a) => a.id == stop);
        if (item) item.silent = true;
        window.speechSynthesis?.cancel();
      player?.pause();
      }
      if (rearm) {
        const item = alerts.find((a) => a.id == rearm);
        if (item) {
          // side = 0 يخلّي الاتجاه يتحدد من جديد حسب السعر الحالي
          Object.assign(item, { hit: false, silent: false, side: 0, price: null });
          delete item.hitPrice;
          save();
          render();
          check();
        }
      }
      if (del || stop) {
        save();
        render();
      }
    });
  }

  const muteAllBtn = el("al_mute_all");
  if (muteAllBtn) {
    muteAllBtn.addEventListener("click", () => {
      window.speechSynthesis?.cancel();
      player?.pause();
      alerts.forEach((a) => {
        if (a.hit) a.silent = true;
      });
      save();
      render();
    });
  }

  // زرار مسح الكاش: التنبيهات وقايمة الرادار والإعدادات بتفضل زي ما هي
  if (muteAllBtn) {
    const cacheBtn = document.createElement("button");
    cacheBtn.type = "button";
    cacheBtn.className = muteAllBtn.className;
    cacheBtn.textContent = "مسح الكاش";
    cacheBtn.addEventListener("click", () => {
      try {
        Object.keys(localStorage)
          .filter((k) => k.startsWith(MOMENTUM_BAR_CACHE_PREFIX) ||
            [MOMENTUM_SNAPSHOT_KEY, MOMENTUM_COOLDOWN_KEY, MONITOR_LOCK_KEY].includes(k))
          .forEach((k) => localStorage.removeItem(k));
      } catch (e) {}
      location.reload();
    });
    muteAllBtn.after(cacheBtn);
  }

  const testBtn = el("al_test");
  if (testBtn) {
    testBtn.addEventListener("click", () => {
      unlock();
      beep([alerts[0]?.sym || "AAPL"]);
    });
  }

  document.addEventListener("click", unlock, { once: true });
  const newsAudioBtn = el("al_sound_unlock");
  if (newsAudioBtn) {
    newsAudioBtn.addEventListener("click", () => {
      unlock();
      newsAudioBtn.classList.add("is-ready");
      newsAudioBtn.textContent = "✓ صوت التنبيهات جاهز";
      const state = el("news_alert_text");
      if (state) state.textContent = "تم تفعيل الصوت. ستسمع تنبيهات الأسعار والزخم ما دامت الصفحة مفتوحة.";
      if (window.Notification && Notification.permission === "default") Notification.requestPermission().catch(() => {});
    });
  }

  setInterval(() => {
    const ringing = alerts.filter((a) => a.hit && !a.silent);
    if (isMonitorLeader && ringing.length) beep(ringing.map((a) => a.sym));
    if (isMonitorLeader) {
      blink = !blink;
      document.title = ringing.length && blink ? "🟢 " + ringing[0].sym + " وصل!" : baseTitle;
    }
  }, 1500);

  const timer = new Worker(
    URL.createObjectURL(new Blob(["setInterval(()=>postMessage(0),5000)"])),
  );
  timer.onmessage = () => {
    if (acquireMonitorLock()) {
      alerts = readAlerts();
      render();
      check();
      refreshMomentumBars(false);
      loadLookup();
    } else {
      updateNewsMonitorStatus();
      loadMomentumSnapshot();
    }
  };

  // ============== عدّاد جلسات السوق الأمريكي ==============
  const mktClock = el("mkt_clock");
  const nyPartsFmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });

  function getNyClockParts(date = new Date()) {
    const map = {};
    for (const p of nyPartsFmt.formatToParts(date)) {
      if (p.type !== "literal") map[p.type] = p.value;
    }
    return map;
  }

  function nyLocalToUtcMs(year, month, day, hour, minute, second = 0) {
    const guess = Date.UTC(year, month - 1, day, hour, minute, second);
    const p = getNyClockParts(new Date(guess));
    const actualAsUtc = Date.UTC(
      Number(p.year),
      Number(p.month) - 1,
      Number(p.day),
      Number(p.hour) % 24,
      Number(p.minute),
      Number(p.second),
    );
    return guess + (guess - actualAsUtc);
  }

  function formatDuration(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  function updateMarketClock() {
    if (!mktClock) return;
    const now = new Date();
    const p = getNyClockParts(now);
    const y = Number(p.year),
      mo = Number(p.month),
      d = Number(p.day);
    const secOfDay =
      (Number(p.hour) % 24) * 3600 + Number(p.minute) * 60 + Number(p.second);
    const wd = p.weekday;

    const addDays = (days) => {
      const dt = new Date(Date.UTC(y, mo - 1, d + days));
      return [dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate()];
    };

    let session = "Closed";
    let targetLabel = "Official";
    let targetMs = 0;
    let cls = "";

    const isWeekend = wd === "Sat" || wd === "Sun";
    if (!isWeekend) {
      if (secOfDay < 4 * 3600) {
        session = "Closed";
        targetLabel = "Pre-Market";
        targetMs = nyLocalToUtcMs(y, mo, d, 4, 0, 0);
      } else if (secOfDay < 9.5 * 3600) {
        session = "Pre-Market";
        targetLabel = "Official";
        targetMs = nyLocalToUtcMs(y, mo, d, 9, 30, 0);
        cls = "is-ext";
      } else if (secOfDay < 16 * 3600) {
        session = "Official";
        targetLabel = "After Hours";
        targetMs = nyLocalToUtcMs(y, mo, d, 16, 0, 0);
        cls = "is-official";
      } else if (secOfDay < 20 * 3600) {
        session = "After Hours";
        targetLabel = "Closed";
        targetMs = nyLocalToUtcMs(y, mo, d, 20, 0, 0);
        cls = "is-ext";
      } else {
        const [ny, nm, nd] = addDays(wd === "Fri" ? 3 : 1);
        session = "Closed";
        targetLabel = "Pre-Market";
        targetMs = nyLocalToUtcMs(ny, nm, nd, 4, 0, 0);
      }
    } else {
      const [ny, nm, nd] = addDays(wd === "Sat" ? 2 : 1);
      session = "Closed";
      targetLabel = "Pre-Market";
      targetMs = nyLocalToUtcMs(ny, nm, nd, 4, 0, 0);
    }

    mktClock.className = `mkt-clock ${cls}`.trim();
    mktClock.textContent = `${session} — باقي على ${targetLabel}: ${formatDuration(targetMs - now.getTime())}`;
  }

  const clearBtn = el("lk_clear");
  if (clearBtn) {
    clearBtn.addEventListener("click", () => {
      const symInput = el("lk_sym");
      if (symInput) {
        symInput.value = "";
        symInput.focus();
      }
      setLookup("");
    });
  }

  updateMarketClock();
  setInterval(updateMarketClock, 1000);

  bindMomentumUI();
  syncMomentumControls();
  renderMomentum();
  loadMomentumSnapshot();
  render();
  acquireMonitorLock();
  check();
  refreshMomentumBars(true);
})();




// https://pixabay.com/sound-effects/search/square-wave/