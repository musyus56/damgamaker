// Ortak yardımcılar: tema, bildirim, biçimlendirme, kart çizimi, konfeti

/* ---------- Tema ---------- */
const THEME_KEY = "sadakat-theme";
export function initTheme() {
  let t = "dark";
  try { t = localStorage.getItem(THEME_KEY) || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"); } catch {}
  document.documentElement.dataset.theme = t;
  document.querySelectorAll("[data-theme-toggle]").forEach((b) =>
    b.addEventListener("click", () => {
      const n = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
      document.documentElement.dataset.theme = n;
      try { localStorage.setItem(THEME_KEY, n); } catch {}
    })
  );
}

/* ---------- DOM ---------- */
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
export function show(el, on = true) { (typeof el === "string" ? $(el) : el).hidden = !on; }

/* ---------- Bildirim ---------- */
export function toast(msg, type = "info", ms = 3200) {
  let wrap = $("#toasts");
  if (!wrap) { wrap = document.createElement("div"); wrap.id = "toasts"; document.body.appendChild(wrap); }
  const t = document.createElement("div");
  t.className = `toast toast-${type}`;
  t.textContent = msg;
  wrap.appendChild(t);
  requestAnimationFrame(() => t.classList.add("in"));
  setTimeout(() => { t.classList.remove("in"); setTimeout(() => t.remove(), 300); }, ms);
}

/* ---------- Onay penceresi ---------- */
export function confirmDialog({ title, message, okText = "Onayla", danger = false }) {
  return new Promise((resolve) => {
    const ov = document.createElement("div");
    ov.className = "modal-overlay open";
    ov.innerHTML = `
      <div class="modal modal-sm" role="dialog" aria-modal="true">
        <h3>${esc(title)}</h3>
        <p class="muted">${esc(message)}</p>
        <div class="modal-actions">
          <button class="btn btn-ghost" data-x="0">Vazgeç</button>
          <button class="btn ${danger ? "btn-danger" : "btn-primary"}" data-x="1">${esc(okText)}</button>
        </div>
      </div>`;
    document.body.appendChild(ov);
    const done = (v) => { ov.remove(); resolve(v); };
    ov.addEventListener("click", (e) => {
      if (e.target === ov) return done(false);
      const b = e.target.closest("[data-x]");
      if (b) done(b.dataset.x === "1");
    });
    ov.querySelector('[data-x="1"]').focus();
  });
}

/* ---------- Telefon ---------- */
// "0532 123 45 67", "+90 532...", "532..." → "5321234567"
export function normalizePhone(v) {
  let d = String(v || "").replace(/\D/g, "");
  if (d.startsWith("90") && d.length === 12) d = d.slice(2);
  if (d.startsWith("0") && d.length === 11) d = d.slice(1);
  return /^5\d{9}$/.test(d) ? d : null;
}
export function formatPhone(p) {
  if (!p || p.length !== 10) return p || "";
  return `0${p.slice(0, 3)} ${p.slice(3, 6)} ${p.slice(6, 8)} ${p.slice(8)}`;
}
export function attachPhoneMask(input) {
  input.addEventListener("input", () => {
    let d = input.value.replace(/\D/g, "").slice(0, 11);
    if (d && d[0] !== "0") d = "0" + d.slice(0, 10);
    const parts = [d.slice(0, 4), d.slice(4, 7), d.slice(7, 9), d.slice(9, 11)].filter(Boolean);
    input.value = parts.join(" ");
  });
}

/* ---------- Tarih ---------- */
const dtf = new Intl.DateTimeFormat("tr-TR", { day: "2-digit", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
const df = new Intl.DateTimeFormat("tr-TR", { day: "2-digit", month: "short", year: "numeric" });
export function toDate(ts) { return ts?.toDate ? ts.toDate() : ts instanceof Date ? ts : null; }
export function fmtDateTime(ts) { const d = toDate(ts); return d ? dtf.format(d) : "—"; }
export function fmtDate(ts) { const d = toDate(ts); return d ? df.format(d) : "—"; }
export function timeAgo(ts) {
  const d = toDate(ts); if (!d) return "şimdi";
  const s = Math.round((Date.now() - d.getTime()) / 1000);
  if (s < 60) return "az önce";
  if (s < 3600) return `${Math.floor(s / 60)} dk önce`;
  if (s < 86400) return `${Math.floor(s / 3600)} sa önce`;
  if (s < 604800) return `${Math.floor(s / 86400)} gün önce`;
  return fmtDate(d);
}

/* ---------- Kod ---------- */
export const shortCode = (uid) => (uid || "").slice(0, 8).toUpperCase();
export const QR_PREFIX = "SADAKAT:";
export const qrPayload = (uid) => QR_PREFIX + uid;
export function parseQr(text) {
  const t = String(text || "").trim();
  if (t.startsWith(QR_PREFIX)) return t.slice(QR_PREFIX.length);
  return null;
}
export function newId() {
  if (crypto.randomUUID) return crypto.randomUUID().replace(/-/g, "");
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
}

/* ---------- Hata çevirisi ---------- */
export function trError(e) {
  const c = e?.code || e?.message || "";
  const map = {
    "auth/invalid-credential": "E-posta veya şifre hatalı.",
    "auth/wrong-password": "Şifre hatalı.",
    "auth/user-not-found": "Bu bilgilerle kayıtlı hesap bulunamadı.",
    "auth/email-already-in-use": "Bu e-posta adresiyle zaten bir hesap var.",
    "auth/weak-password": "Şifre en az 6 karakter olmalı.",
    "auth/too-many-requests": "Çok fazla deneme yapıldı. Lütfen biraz sonra tekrar deneyin.",
    "auth/network-request-failed": "İnternet bağlantısı yok.",
    "auth/invalid-email": "Geçersiz e-posta adresi.",
    "permission-denied": "Bu işlem için yetkiniz yok.",
    "unavailable": "Sunucuya ulaşılamıyor. Bağlantınızı kontrol edin.",
  };
  for (const k in map) if (c.includes(k)) return map[k];
  return e?.userMessage || "Beklenmeyen bir hata oluştu. Lütfen tekrar deneyin.";
}

/* ---------- Dijital kart ---------- */
const STAR = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.8l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 16.8l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/></svg>`;
const GIFT = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 7h-2.2A3 3 0 0 0 12 3.8 3 3 0 0 0 6.2 7H4a1 1 0 0 0-1 1v3a1 1 0 0 0 1 1h1v8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-8h1a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1Zm-6-1.5a1.5 1.5 0 1 1 1.5 1.5H14Zm-5.5 0A1.5 1.5 0 0 1 10 4a1.5 1.5 0 0 1 1 1.5V7H9.5A1.5 1.5 0 0 1 8.5 5.5ZM11 19H7v-7h4Zm0-9H5V9h6Zm6 9h-4v-7h4Zm2-9h-6V9h6Z"/></svg>`;
export { GIFT as GIFT_ICON };

/**
 * Kartın ön yüzünü çizer.
 * @param {HTMLElement} el
 * @param {{storeName,name,code,stamps,required,rewardCount,rewardsAvailable}} d
 * @param {number|null} animateIndex  yeni dolan kutucuğun sırası (animasyon için)
 */
export function renderCardFront(el, d, animateIndex = null) {
  const req = Math.max(1, d.required);
  const stamps = Math.min(d.stamps, req);
  const cols = req <= 5 ? req : req <= 10 ? Math.ceil(req / 2) : 6;
  let slots = "";
  for (let i = 0; i < req; i++) {
    const filled = i < stamps;
    const last = i === req - 1;
    slots += `<div class="stamp ${filled ? "filled" : ""} ${last ? "last" : ""} ${animateIndex === i ? "pop" : ""}" style="--i:${i}">
      <span class="stamp-num">${i + 1}</span>
      <span class="stamp-ico">${last ? GIFT : STAR}</span>
    </div>`;
  }
  const left = req - stamps;
  el.innerHTML = `
    <div class="card-shine"></div>
    <div class="card-top">
      <div>
        <div class="card-brand">${esc(d.storeName || "Sadakat Kartı")}</div>
        <div class="card-sub">${req} alışveriş yap · ${d.rewardCount} hediye kazan</div>
      </div>
      <div class="card-chip"></div>
    </div>
    <div class="stamps ${req > cols ? "multi" : ""}" style="--cols:${cols}">${slots}</div>
    <div class="card-bottom">
      <div>
        <div class="card-label">Kart sahibi</div>
        <div class="card-name">${esc(d.name)}</div>
      </div>
      <div class="card-progress">
        <div class="card-count"><b>${stamps}</b>/${req}</div>
        <div class="card-label">${left === 0 ? "Tamamlandı" : `Hediyeye ${left} alışveriş`}</div>
      </div>
    </div>
    ${d.rewardsAvailable > 0 ? `<div class="card-badge">${GIFT}<span>${d.rewardsAvailable} hediye hakkı</span></div>`
      : d.pendingUntil ? `<div class="card-badge wait"><span>⏳</span><span data-until="${d.pendingUntil.getTime()}">${fmtCountdown(d.pendingUntil - Date.now())}</span></div>` : ""}
    <div class="card-code">${esc(d.code || "")}</div>`;
}

/* ---------- Konfeti + kutlama ---------- */
export function celebrate(text = "1 HEDİYE KAZANILDI!", sub = "Bir sonraki ziyaretinizde kasada kullanabilirsiniz.") {
  const ov = document.createElement("div");
  ov.className = "celebrate";
  ov.innerHTML = `<canvas></canvas>
    <div class="celebrate-box">
      <div class="celebrate-gift">${GIFT}</div>
      <h2>${esc(text)}</h2>
      <p>${esc(sub)}</p>
      <button class="btn btn-primary">Harika!</button>
    </div>`;
  document.body.appendChild(ov);
  const cv = ov.querySelector("canvas");
  const ctx = cv.getContext("2d");
  const dpr = devicePixelRatio || 1;
  const resize = () => { cv.width = innerWidth * dpr; cv.height = innerHeight * dpr; };
  resize();
  const colors = ["#5b3fd0", "#9b85f2", "#ffffff", "#d9d0ff", "#3a3f46"];
  const parts = Array.from({ length: 160 }, () => ({
    x: innerWidth / 2 + (Math.random() - 0.5) * 120, y: innerHeight * 0.45,
    vx: (Math.random() - 0.5) * 14, vy: -Math.random() * 14 - 4,
    r: Math.random() * 6 + 4, c: colors[(Math.random() * colors.length) | 0],
    a: Math.random() * Math.PI, va: (Math.random() - 0.5) * 0.3,
  }));
  let raf, t0 = performance.now();
  const tick = (t) => {
    ctx.clearRect(0, 0, cv.width, cv.height);
    parts.forEach((p) => {
      p.vy += 0.32; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.a += p.va;
      ctx.save(); ctx.translate(p.x * dpr, p.y * dpr); ctx.rotate(p.a);
      ctx.fillStyle = p.c; ctx.fillRect(-p.r * dpr / 2, -p.r * dpr / 4, p.r * dpr, p.r * dpr / 2); ctx.restore();
    });
    if (t - t0 < 4000) raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  if (navigator.vibrate) navigator.vibrate([60, 40, 120]);
  const close = () => { cancelAnimationFrame(raf); ov.classList.add("out"); setTimeout(() => ov.remove(), 300); };
  ov.querySelector("button").addEventListener("click", close);
  ov.addEventListener("click", (e) => { if (e.target === ov) close(); });
}

/* ---------- İşlem türü etiketleri ---------- */
export const TX_LABEL = {
  purchase: "Alışveriş",
  purchase_reverted: "Alışveriş geri alındı",
  reward_redeemed: "Hediye kullanıldı",
  redeem_rejected: "Hediye talebi reddedildi",
};
export function txDescription(t) {
  if (t.type === "purchase") {
    let s = `Damga ${t.stampsAfterDisplay ?? t.stampsAfter}/${t.requiredAtTime}`;
    if (t.rewardsGranted > 0) s += ` · ${t.rewardsGranted} hediye kazanıldı 🎉${t.rewardsActiveAt ? ` (aktif: ${fmtDateTime(t.rewardsActiveAt)})` : ""}`;
    if (t.reverted) s += " · geri alındı";
    return s;
  }
  if (t.type === "purchase_reverted") return "Hatalı alışveriş kaydı iptal edildi";
  if (t.type === "reward_redeemed") return `${t.quantity || 1} hediye teslim edildi`;
  if (t.type === "redeem_rejected") return "Talep yönetici tarafından reddedildi";
  return "";
}


/* ---------- Hediye bekleme süresi ---------- */
/**
 * Müşterinin anlık hediye durumu. Bekleme süresi dolan hediyeler kullanılabilir sayılır.
 * @returns {{available:number, pending:number, pendingUntil:Date|null}}
 */
export function rewardState(c, now = Date.now()) {
  const pend = c?.pendingRewards || 0;
  const until = toDate(c?.pendingUntil);
  const avail = c?.rewardsAvailable || 0;
  if (pend > 0 && until && until.getTime() <= now) return { available: avail + pend, pending: 0, pendingUntil: null };
  return { available: avail, pending: pend > 0 ? pend : 0, pendingUntil: pend > 0 ? until : null };
}
export function fmtCountdown(ms) {
  ms = Math.max(0, ms);
  const t = Math.ceil(ms / 1000), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
  return [h, m, sec].map((v) => String(v).padStart(2, "0")).join(":");
}
const _expire = new Set();
export function onCountdownExpire(fn) { _expire.add(fn); }
setInterval(() => {
  const now = Date.now(); let fired = false;
  document.querySelectorAll("[data-until]").forEach((el) => {
    const left = +el.dataset.until - now;
    el.textContent = fmtCountdown(left);
    if (left <= 0 && !el.dataset.done) { el.dataset.done = "1"; fired = true; }
  });
  if (fired) _expire.forEach((f) => { try { f(); } catch {} });
}, 1000);

/* ---------- Para ---------- */
const tl = new Intl.NumberFormat("tr-TR", { style: "currency", currency: "TRY", maximumFractionDigits: 2 });
export const fmtTL = (n) => tl.format(n || 0);
export function parseTL(v) {
  // "1.250,50" / "1250.5" / "1250" → sayı
  let t = String(v || "").trim().replace(/[^\d.,]/g, "");
  if (!t) return null;
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  else if ((t.match(/\./g) || []).length > 1 || /\.\d{3}$/.test(t)) t = t.replace(/\./g, "");
  const n = Math.round(parseFloat(t) * 100) / 100;
  return Number.isFinite(n) ? n : null;
}
