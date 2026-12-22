const $ = (id) => document.getElementById(id);

const fmtPx = (n) => {
  if (!Number.isFinite(n)) return "—";
  const d = Math.abs(n) < 1 ? 4 : 2;
  return (
    "$" +
    n.toLocaleString("en-US", {
      minimumFractionDigits: d,
      maximumFractionDigits: d,
    })
  );
};

const money = (n) =>
  "$" +
  (Number.isFinite(n) ? n : 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const num = (id) => Math.max(0, Number($(id).value) || 0);

function commission(shares, price, plan, tier) {
  if (!shares) return 0;
  let rate, minimum;
  if (plan === "fixed") {
    rate = 0.005;
    minimum = 1.0;
  } else {
    minimum = 0.35;
    const rates = { 1: 0.0035, 2: 0.002, 3: 0.0015, 4: 0.001, 5: 0.0005 };
    rate = rates[tier] || 0.0035;
  }
  return Math.min(shares * price * 0.01, Math.max(minimum, shares * rate));
}

function buyCost(q, p, plan, tier) {
  return q * p + commission(q, p, plan, tier) + q * 0.0002;
}

function estimateShares(cap, p, plan, tier) {
  let lo = 0,
    hi = Math.floor(cap / p);
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (buyCost(mid, p, plan, tier) <= cap) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function sellFees(q, p, plan, tier) {
  return (
    commission(q, p, plan, tier) + q * 0.0002 + q * 0.000003 + p * q * 0.0000206
  );
}

let isCalculating = false;

window.applyEntryToCalc = function applyEntryToCalc(price) {
  const p = Number(price);
  if (!(p > 0)) return;
  $("entry").value = p < 1 ? p.toFixed(4) : p.toFixed(2);
  render();
  $("entry").scrollIntoView({ behavior: "smooth", block: "center" });
};

function render(e) {
  if (isCalculating) return;
  isCalculating = true;

  const entry = num("entry");
  const plan = $("plan").value;
  const tier = $("volumeTier").value;
  $("tierField").style.display = plan === "tiered" ? "block" : "none";

  const isSharesInput = e && e.target && e.target.id === "sharesInput";
  if (isSharesInput) {
    const q = num("sharesInput");
    if (q > 0 && entry > 0) {
      const reservePct = num("reserve") / 100;
      const reqCap = buyCost(q, entry, plan, tier);
      $("capital").value = (
        reservePct < 1 ? reqCap / (1 - reservePct) : reqCap
      ).toFixed(2);
    }
  } else {
    const cap = num("capital") * (1 - num("reserve") / 100);
    if (cap > 0 && entry > 0)
      $("sharesInput").value = estimateShares(cap, entry, plan, tier);
  }

  const cap = num("capital") * (1 - num("reserve") / 100);
  const step = num("step");
  const levels = Math.min(30, Math.max(1, Math.floor(num("levels"))));
  const q = num("sharesInput");

  if (!cap || !entry || !step || !q) {
    $("shares").textContent = "—";
    $("tradeValue").textContent = "—";
    $("buyFee").textContent = "—";
    $("used").textContent = "—";
    $("rows").innerHTML =
      '<tr><td colspan="7" class="empty">أدخل البيانات لعرض النتائج.</td></tr>';
    $("summaryNote").textContent = "تأكد من إدخال بيانات صحيحة.";
    isCalculating = false;
    return;
  }

  const value = q * entry;
  const buyComm = commission(q, entry, plan, tier);
  const used = buyCost(q, entry, plan, tier);

  $("shares").textContent = q.toLocaleString("en-US");
  $("tradeValue").textContent = money(value);
  $("buyFee").textContent = money(buyComm);
  $("used").textContent = money(used);
  $("summaryNote").textContent =
    `متبقي من رأس المال: ${money(Math.max(0, cap - used))} — تم تخصيص ${money(cap)} بعد الاحتياطي.`;

  let html = "";
  for (let i = -levels; i <= levels; i++) {
    if (i === 0) continue;
    const delta = i * step,
      exit = entry + delta;
    if (exit <= 0) continue;

    const gross = delta * q;
    const sell = sellFees(q, exit, plan, tier);
    const net = gross - buyComm - q * 0.0002 - sell;
    const totalValue = exit * q;
    const cls = net >= 0 ? "profit" : "loss";
    const label =
      i > 0 ? `+${i} × ${fmtPx(step)}` : `−${Math.abs(i)} × ${fmtPx(step)}`;

    html += `<tr>
      <td><span class="tag ${cls}">${i > 0 ? "ربح" : "خسارة"} ${label}</span></td>
      <td>${fmtPx(exit)}</td>
      <td>${money(totalValue)}</td>
      <td class="${i > 0 ? "green" : "red"}">${delta > 0 ? "+" : ""}${fmtPx(delta)}</td>
      <td class="${gross >= 0 ? "green" : "red"}">${gross > 0 ? "+" : ""}${money(gross)}</td>
      <td>${money(sell)}</td>
      <td class="${net >= 0 ? "green" : "red"}"><b>${net > 0 ? "+" : ""}${money(net)}</b></td>
    </tr>`;
  }
  $("rows").innerHTML =
    html ||
    '<tr><td colspan="7" class="empty">لا توجد مستويات خروج صالحة.</td></tr>';
  isCalculating = false;
}

document.querySelectorAll(".inputs input, .inputs select").forEach((el) => {
  el.addEventListener("input", (e) => render(e));
});

$("resetEntry").addEventListener("click", () => {
  $("entry").value = "";
  render();
  $("entry").focus();
});

const tbl = $("tbl"),
  bar = $("colbar"),
  hiddenByDefault = [3, 5, 6];
tbl.querySelectorAll("thead th").forEach((th, i) => {
  const col = i + 1;
  const isHidden = hiddenByDefault.includes(col);
  const label = document.createElement("label");
  label.innerHTML = `<input type="checkbox" ${isHidden ? "" : "checked"} data-i="${col}"> ${th.textContent}`;
  bar.appendChild(label);
  if (isHidden) tbl.classList.add("hide-c" + col);
});

bar.addEventListener("change", (e) => {
  if (e.target.dataset.i)
    tbl.classList.toggle("hide-c" + e.target.dataset.i, !e.target.checked);
});

render();
