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

  // نفس قائمة التنبيهات تُستخدم في index وnews، مع قائد واحد للمراقبة
  // حتى لا يتكرر طلب الأسعار أو صوت التنبيه عند فتح الصفحتين في تبويبين.
  const MONITOR_LOCK_KEY = "ost_alert_monitor_lock_v1";
  const TAB_ID = (window.crypto && crypto.randomUUID)
    ? crypto.randomUUID()
    : String(Date.now()) + "-" + Math.random().toString(36).slice(2);
  const LOCK_TTL_MS = 20000;
  let isMonitorLeader = false;

  function readAlerts() {
    try {
      const stored = JSON.parse(localStorage.getItem("alerts"));
      return Array.isArray(stored) ? stored : [];
    } catch (e) {
      return [];
    }
  }

  function updateNewsAlertStatus() {
    const state = el("news_alert_text");
    if (!state) return;
    state.textContent = isMonitorLeader
      ? "مراقبة تنبيهات الأسعار نشطة في هذه الصفحة."
      : "مراقبة التنبيهات تعمل في تبويب آخر؛ لن يتكرر التنبيه مرتين.";
  }

  function acquireMonitorLock() {
    const now = Date.now();
    let current = null;
    try { current = JSON.parse(localStorage.getItem(MONITOR_LOCK_KEY) || "null"); } catch (e) {}

    if (!current || !current.owner || Number(current.expires) <= now || current.owner === TAB_ID) {
      try {
        localStorage.setItem(MONITOR_LOCK_KEY, JSON.stringify({ owner: TAB_ID, expires: now + LOCK_TTL_MS }));
        const verify = JSON.parse(localStorage.getItem(MONITOR_LOCK_KEY) || "null");
        isMonitorLeader = !!verify && verify.owner === TAB_ID;
      } catch (e) {
        // عند تعطيل localStorage لا نوقف التنبيهات في الصفحة الحالية.
        isMonitorLeader = true;
      }
    } else {
      isMonitorLeader = false;
    }
    updateNewsAlertStatus();
    return isMonitorLeader;
  }

  function releaseMonitorLock() {
    if (!isMonitorLeader) return;
    try {
      const current = JSON.parse(localStorage.getItem(MONITOR_LOCK_KEY) || "null");
      if (current && current.owner === TAB_ID) localStorage.removeItem(MONITOR_LOCK_KEY);
    } catch (e) {}
    isMonitorLeader = false;
  }

  window.addEventListener("pagehide", releaseMonitorLock);
  window.addEventListener("storage", (event) => {
    if (event.key === "alerts") {
      alerts = readAlerts();
      render();
    }
    if (event.key === MONITOR_LOCK_KEY) updateNewsAlertStatus();
  });

  const save = () => {
    try {
      localStorage.setItem("alerts", JSON.stringify(alerts));
    } catch (e) {}
  };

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

    // فك حظر تشغيل ملف التنبيه داخل الصفحة الحالية بعد ضغطة المستخدم.
    try {
      if (player && player.paused) {
        const oldMuted = player.muted;
        const oldVolume = player.volume;
        player.muted = true;
        const playAttempt = player.play();
        if (playAttempt && typeof playAttempt.then === "function") {
          playAttempt.then(() => {
            player.pause();
            player.currentTime = 0;
            player.muted = oldMuted;
            player.volume = oldVolume;
          }).catch(() => {
            player.muted = oldMuted;
            player.volume = oldVolume;
          });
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

  function beep(syms = []) {
    if (player) {
      if (!player.paused) return; // الصوت لسه شغال
      player.volume = VOLUME;
      player.currentTime = 0;
      player.onended = () => syms.length && speak(syms);
      player.play().catch(() => {});
      return;
    }
    if (audio) {
      TONES.forEach((f, i) => {
        const o = audio.createOscillator(),
          g = audio.createGain(),
          t = audio.currentTime + i * GAP;
        o.type = WAVE;
        o.frequency.value = f;
        g.gain.value = VOLUME;
        o.connect(g);
        g.connect(audio.destination);
        o.start(t);
        o.stop(t + LENGTH);
      });
    }
    // النطق يبدأ بعد ما النغمة تخلص
    if (syms.length)
      setTimeout(() => speak(syms), (TONES.length * GAP + 0.05) * 1000);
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
    if (busy || !alerts.length) return;
    busy = true;
    try {
      const list = [...new Set(alerts.map((a) => a.sym))];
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
      // السبريد بيتحدّث بعد التنبيه عشان مايأخرش الصوت
      await Promise.all(list.map((sym) => loadBook(sym, j.data && j.data[sym])));
      const statusEl = el("al_status");
      if (statusEl) statusEl.textContent =
        "بيراقب، آخر فحص " + new Date().toLocaleTimeString("en-GB");
      save();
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
        el("al_status").textContent = "اكتب رمز السهم بالإنجليزي، مثلاً F";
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
      if (state) state.textContent = "تم تفعيل الصوت لهذه الصفحة. اتركها مفتوحة لتسمع التنبيهات.";
      if (window.Notification && Notification.permission === "default") {
        Notification.requestPermission().catch(() => {});
      }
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
      // اقرأ آخر نسخة محفوظة؛ ممكن تكون اتعدلت من التبويب الآخر.
      alerts = readAlerts();
      render();
      check();
    }
    loadLookup();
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

  render();
  if (acquireMonitorLock()) check();
})();




// https://pixabay.com/sound-effects/search/square-wave/