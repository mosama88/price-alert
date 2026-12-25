(function () {
  "use strict";

  const TZ = "America/New_York";
  const closed = "closed";
  const early = "early";

  // الإجازات الكاملة والإغلاقات المبكرة المعلنة رسميًا لـ NYSE وNasdaq.
  // لا نُعمّم التواريخ على سنوات لم يصدر تقويمها الرسمي بعد.
  const calendar = [
    ["2026-01-01", "رأس السنة الميلادية", "New Year's Day", closed],
    ["2026-01-19", "يوم مارتن لوثر كينغ", "Martin Luther King Jr. Day", closed],
    ["2026-02-16", "يوم الرؤساء", "Presidents Day", closed],
    ["2026-04-03", "الجمعة العظيمة", "Good Friday", closed],
    ["2026-05-25", "يوم الذكرى", "Memorial Day", closed],
    ["2026-06-19", "يوم التحرير Juneteenth", "Juneteenth", closed],
    ["2026-07-03", "إجازة عيد الاستقلال (بدلًا من 4 يوليو)", "Independence Day Observed", closed],
    ["2026-09-07", "عيد العمال", "Labor Day", closed],
    ["2026-11-26", "عيد الشكر", "Thanksgiving Day", closed],
    ["2026-11-27", "إغلاق مبكر بعد عيد الشكر", "Day After Thanksgiving", early],
    ["2026-12-24", "إغلاق مبكر عشية عيد الميلاد", "Christmas Eve", early],
    ["2026-12-25", "عيد الميلاد", "Christmas Day", closed],

    ["2027-01-01", "رأس السنة الميلادية", "New Year's Day", closed],
    ["2027-01-18", "يوم مارتن لوثر كينغ", "Martin Luther King Jr. Day", closed],
    ["2027-02-15", "يوم الرؤساء", "Presidents Day", closed],
    ["2027-03-26", "الجمعة العظيمة", "Good Friday", closed],
    ["2027-05-31", "يوم الذكرى", "Memorial Day", closed],
    ["2027-06-18", "يوم التحرير Juneteenth (الإجازة المُلاحظة)", "Juneteenth Observed", closed],
    ["2027-07-05", "إجازة عيد الاستقلال (بدلًا من 4 يوليو)", "Independence Day Observed", closed],
    ["2027-09-06", "عيد العمال", "Labor Day", closed],
    ["2027-11-25", "عيد الشكر", "Thanksgiving Day", closed],
    ["2027-11-26", "إغلاق مبكر بعد عيد الشكر", "Day After Thanksgiving", early],
    ["2027-12-24", "إجازة عيد الميلاد (اليوم المُلاحظ)", "Christmas Day Observed", closed],
  ].map(([date, name, en, type]) => ({ date, name, en, type }));

  const todayEl = document.getElementById("holidayToday");
  const listEl = document.getElementById("holidayList");
  const nextEl = document.getElementById("holidayNextLabel");
  if (!todayEl || !listEl) return;

  const nyDateFmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const arDateFmt = new Intl.DateTimeFormat("ar-EG", {
    timeZone: "UTC",
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });

  function todayInNewYork() {
    const parts = Object.fromEntries(
      nyDateFmt.formatToParts(new Date()).filter(p => p.type !== "literal").map(p => [p.type, p.value])
    );
    return `${parts.year}-${parts.month}-${parts.day}`;
  }

  function dateObj(iso) {
    return new Date(`${iso}T12:00:00Z`);
  }

  function formatDate(iso) {
    return arDateFmt.format(dateObj(iso));
  }

  function addDays(iso, amount) {
    const d = dateObj(iso);
    d.setUTCDate(d.getUTCDate() + amount);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
  }

  function isWeekend(iso) {
    const day = dateObj(iso).getUTCDay();
    return day === 0 || day === 6;
  }

  function nextTradingDate(afterIso) {
    let d = afterIso;
    for (let i = 0; i < 14; i++) {
      d = addDays(d, 1);
      const event = calendar.find(x => x.date === d && x.type === closed);
      if (!isWeekend(d) && !event) return d;
    }
    return null;
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, ch => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[ch]));
  }

  function renderToday(today) {
    const event = calendar.find(x => x.date === today);
    const weekend = isWeekend(today);
    const dateLabel = formatDate(today);

    if (event && event.type === closed) {
      const resume = nextTradingDate(today);
      todayEl.className = "holiday-today is-closed";
      todayEl.innerHTML = `
        <div class="holiday-status-icon" aria-hidden="true">⛔</div>
        <div class="holiday-status-copy">
          <div class="holiday-status-kicker">${dateLabel}</div>
          <div class="holiday-status-title">البورصة مغلقة اليوم — إجازة رسمية</div>
          <div class="holiday-status-detail">المناسبة: <strong>${escapeHtml(event.name)}</strong> (${escapeHtml(event.en)}). لا توجد جلسة تداول عادية في NYSE وNasdaq اليوم.</div>
          ${resume ? `<div class="holiday-status-date">استئناف الجلسة العادية: ${formatDate(resume)} — 9:30 صباحًا بتوقيت نيويورك (ET).</div>` : ""}
        </div>`;
      return;
    }

    if (event && event.type === early) {
      todayEl.className = "holiday-today is-early";
      todayEl.innerHTML = `
        <div class="holiday-status-icon" aria-hidden="true">⏰</div>
        <div class="holiday-status-copy">
          <div class="holiday-status-kicker">${dateLabel}</div>
          <div class="holiday-status-title">جلسة تداول مختصرة اليوم</div>
          <div class="holiday-status-detail">${escapeHtml(event.name)} (${escapeHtml(event.en)}). الإغلاق المبكر الساعة <strong>1:00 ظهرًا بتوقيت نيويورك (ET)</strong>، وليس إجازة طوال اليوم.</div>
        </div>`;
      return;
    }

    if (weekend) {
      const resume = nextTradingDate(today);
      todayEl.className = "holiday-today is-weekend";
      todayEl.innerHTML = `
        <div class="holiday-status-icon" aria-hidden="true">🗓️</div>
        <div class="holiday-status-copy">
          <div class="holiday-status-kicker">${dateLabel}</div>
          <div class="holiday-status-title">السوق مغلق لعطلة نهاية الأسبوع</div>
          <div class="holiday-status-detail">لا توجد إجازة رسمية مسجلة لهذا اليوم في التقويم؛ الإغلاق بسبب عطلة نهاية الأسبوع.</div>
          ${resume ? `<div class="holiday-status-date">أقرب يوم تداول عادي: ${formatDate(resume)}.</div>` : ""}
        </div>`;
      return;
    }

    todayEl.className = "holiday-today";
    todayEl.innerHTML = `
      <div class="holiday-status-icon" aria-hidden="true">✅</div>
      <div class="holiday-status-copy">
        <div class="holiday-status-kicker">${dateLabel}</div>
        <div class="holiday-status-title">لا توجد إجازة رسمية اليوم</div>
        <div class="holiday-status-detail">اليوم غير مدرج كإجازة أو إغلاق مبكر في التقويم المعلن لـ NYSE وNasdaq.</div>
      </div>`;
  }

  function renderList(today) {
    const upcoming = calendar.filter(x => x.date >= today).sort((a, b) => a.date.localeCompare(b.date));
    const next = upcoming.find(x => x.date > today);
    nextEl.textContent = next
      ? `الموعد القادم: ${formatDate(next.date)}`
      : "لا توجد مواعيد مستقبلية ضمن التقويم المنشور";

    if (!upcoming.length) {
      listEl.innerHTML = '<div class="holiday-empty">انتهت التواريخ المنشورة في هذا التقويم. راجع تقويم NYSE وNasdaq الرسميين لمعرفة تواريخ السنوات التالية بعد إعلانها.</div>';
      return;
    }

    listEl.innerHTML = upcoming.map(item => {
      const isEarly = item.type === early;
      return `
        <article class="holiday-item ${item.date === today ? "is-today" : ""}">
          <div class="holiday-item-main">
            <div class="holiday-item-title">${escapeHtml(item.name)}</div>
            <div class="holiday-item-en">${escapeHtml(item.en)}</div>
            <div class="holiday-item-date">${formatDate(item.date)}</div>
          </div>
          <span class="holiday-kind ${isEarly ? "early" : ""}">${isEarly ? "إغلاق 1:00 م ET" : "إجازة كاملة"}</span>
        </article>`;
    }).join("");
  }

  function update() {
    const today = todayInNewYork();
    renderToday(today);
    renderList(today);
  }

  update();
  // تحديث تلقائي عند منتصف الليل بتوقيت نيويورك، مع فحص دوري خفيف.
  setInterval(update, 60 * 1000);
})();
