import {
  auth, db, secondaryAuth, DEFAULT_CAMPAIGN, onAuthStateChanged, signInWithEmailAndPassword,
  createUserWithEmailAndPassword, signOut, deleteUser, sendPasswordResetEmail,
  doc, getDoc, setDoc, updateDoc, deleteDoc, collection, collectionGroup, query, orderBy, limit, where, getDocs,
  onSnapshot, runTransaction, serverTimestamp, writeBatch, Timestamp, increment
} from "./firebase.js?v=20261129-4";
import {
  initTheme, $, $$, esc, show, toast, confirmDialog, normalizePhone, formatPhone, attachPhoneMask,
  fmtDateTime, fmtDate, timeAgo, toDate, shortCode, parseQr, newId, trError, renderCardFront, TX_LABEL, txDescription,
  rewardState, fmtCountdown, onCountdownExpire, fmtTL, parseTL
} from "./common.js?v=20261129-4";

initTheme();
const bootDone = () => $("#boot").classList.add("done");

/* ============ Durum ============ */
let admin = null;
let campaign = { ...DEFAULT_CAMPAIGN };
let customers = [];               // tüm müşteriler (canlı)
let byId = new Map();
let feed = [];
let todayTx = [];
let unsubs = [];
let drawerUnsubs = [];
let openId = null;
let busy = false;
let pendingPurchaseId = null;     // idempotency anahtarı: ağ hatasında aynı ID ile tekrar denenir
let pendingFor = null;
let spendMap = new Map();         // müşteri → { total, count }  (yalnızca yönetici)
let amountMap = new Map();        // işlem ID → tutar
let drawerAmounts = new Map();

class UserError extends Error { constructor(m, code) { super(m); this.userMessage = m; this.code = code || "user"; } }
const errMsg = (e) => (e instanceof UserError ? e.userMessage : trError(e));
const fullName = (c) => `${c.firstName} ${c.lastName}`;
const initials = (c) => ((c.firstName?.[0] || "") + (c.lastName?.[0] || "")).toLocaleUpperCase("tr-TR");

/* ============ Navigasyon ============ */
const NAV = [
  { id: "dashboard", label: "Genel Bakış", icon: "M3 13h8V3H3v10Zm0 8h8v-6H3v6Zm10 0h8V11h-8v10Zm0-18v6h8V3h-8Z" },
  { id: "customers", label: "Müşteriler", icon: "M16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm-8 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm0 2c-2.3 0-7 1.2-7 3.5V19h14v-2.5C15 14.2 10.3 13 8 13Zm8 0c-.3 0-.6 0-1 .1 1.2.8 2 2 2 3.4V19h6v-2.5c0-2.3-4.7-3.5-7-3.5Z" },
  { id: "scan", label: "QR Okut", icon: "M4 4h5V2H2v7h2V4Zm0 11H2v7h7v-2H4v-5Zm16 5h-5v2h7v-7h-2v5ZM15 2v2h5v5h2V2h-7ZM5 11h14v2H5z" },
  { id: "rewards", label: "Hediyeler", icon: "M20 7h-2.2A3 3 0 0 0 12 3.8 3 3 0 0 0 6.2 7H4a1 1 0 0 0-1 1v3a1 1 0 0 0 1 1h1v8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-8h1a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1Z" },
  { id: "settings", label: "Kampanya", icon: "M19.4 13a7.6 7.6 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7 7 0 0 0-1.7-1L15 3h-4l-.4 2.7a7 7 0 0 0-1.7 1l-2.5-1-2 3.5L6.6 11a7.6 7.6 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1a7 7 0 0 0 1.7 1L11 21h4l.4-2.7a7 7 0 0 0 1.7-1l2.5 1 2-3.5-2.2-1.8ZM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7Z" },
];
function buildNav() {
  const html = NAV.map((n) => `<button class="nav-btn" data-go="${n.id}"><svg viewBox="0 0 24 24"><path d="${n.icon}"/></svg><span>${n.label}</span>${n.id === "rewards" ? '<span class="nav-badge js-req-badge" hidden>0</span>' : ""}</button>`).join("");
  $("#sideNav").innerHTML = html;
  $("#bottomNav").innerHTML = html;
}
buildNav();
let currentPage = "dashboard";
function go(page) {
  currentPage = page;
  $$(".page").forEach((p) => p.classList.toggle("active", p.dataset.page === page));
  $$(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.go === page));
  $("#pageTitle").textContent = NAV.find((n) => n.id === page)?.label || "";
  if (page !== "scan") stopCamera();
  if (page === "settings") fillSettings();
  if (page === "scan") setTimeout(() => $("#manualInput").focus(), 50);
  window.scrollTo({ top: 0 });
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-go]");
  if (b) { e.preventDefault(); go(b.dataset.go); }
});

/* ============ Oturum ============ */
$("#loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#loginForm button[type=submit]"); $("#aErr").textContent = "";
  btn.classList.add("loading");
  try { await signInWithEmailAndPassword(auth, $("#aEmail").value.trim(), $("#aPass").value); }
  catch (err) { $("#aErr").textContent = trError(err); }
  finally { btn.classList.remove("loading"); }
});
$("#logoutBtn").addEventListener("click", async () => {
  if (await confirmDialog({ title: "Çıkış yapılsın mı?", message: "Yönetici oturumunuz kapatılacak.", okText: "Çıkış Yap" })) signOut(auth);
});

onAuthStateChanged(auth, async (user) => {
  unsubs.forEach((u) => u()); unsubs = []; closeDrawer();
  if (!user) { admin = null; show("#loginView", true); show("#appView", false); bootDone(); return; }
  try {
    const a = await getDoc(doc(db, "admins", user.uid));
    if (!a.exists()) {
      await signOut(auth);
      $("#aErr").textContent = "Bu hesabın yönetici yetkisi yok.";
      bootDone(); return;
    }
  } catch (err) {
    await signOut(auth); $("#aErr").textContent = trError(err); bootDone(); return;
  }
  admin = user;
  $$(".js-admin-email").forEach((el) => (el.textContent = user.email));
  show("#loginView", false); show("#appView", true);
  start();
  bootDone();
});

/* ============ Canlı veri ============ */
function start() {
  unsubs.push(onSnapshot(doc(db, "settings", "campaign"), (s) => {
    if (!s.exists()) {
      // İlk kurulum: varsayılan kampanyayı oluştur
      setDoc(doc(db, "settings", "campaign"), { ...DEFAULT_CAMPAIGN, updatedAt: serverTimestamp(), updatedBy: admin.uid }).catch(() => {});
      campaign = { ...DEFAULT_CAMPAIGN };
    } else campaign = { ...DEFAULT_CAMPAIGN, ...s.data() };
    $$(".js-store").forEach((el) => (el.textContent = campaign.storeName));
    $$(".js-campaign-line").forEach((el) => (el.textContent = `${campaign.requiredPurchases} alışveriş → ${campaign.rewardCount} hediye${campaign.rewardDelayHours > 0 ? ` · ${campaign.rewardDelayHours} sa sonra aktif` : ""}`));
    renderEverything();
    if (currentPage === "settings" && !$("#campaignForm").contains(document.activeElement)) fillSettings();
  }, (e) => toast(trError(e), "error")));

  unsubs.push(onSnapshot(query(collection(db, "customers"), orderBy("createdAt", "desc")), (qs) => {
    customers = qs.docs.map((d) => ({ id: d.id, ...d.data() }));
    byId = new Map(customers.map((c) => [c.id, c]));
    renderEverything();
  }, (e) => toast(trError(e), "error")));

  unsubs.push(onSnapshot(query(collectionGroup(db, "transactions"), orderBy("createdAt", "desc"), limit(25)), (qs) => {
    feed = qs.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderFeed();
  }, (e) => { $("#feed").innerHTML = `<div class="empty">Akış yüklenemedi: ${esc(trError(e))}<br><span class="small">İndeksleri dağıttığınızdan emin olun (README).</span></div>`; }));

  // ---- Tutarlar (yalnızca yönetici okuyabilir) ----
  unsubs.push(onSnapshot(collection(db, "customerSpend"), (qs) => {
    spendMap = new Map(qs.docs.map((d) => [d.id, d.data()]));
    renderCustomers(); renderTop(); if (openId) renderDrawer();
  }, () => {}));
  unsubs.push(onSnapshot(query(collection(db, "amounts"), orderBy("createdAt", "desc"), limit(200)), (qs) => {
    amountMap = new Map(qs.docs.map((d) => [d.id, d.data()]));
    renderFeed(); if (openId) renderDrawerHistory();
  }, () => {}));

  const start0 = new Date(); start0.setHours(0, 0, 0, 0);
  unsubs.push(onSnapshot(query(collectionGroup(db, "transactions"), where("createdAt", ">=", Timestamp.fromDate(start0))), (qs) => {
    todayTx = qs.docs.map((d) => d.data());
    renderStats();
  }, () => {}));
}

function renderEverything() { renderStats(); renderCustomers(); renderRewards(); renderTop(); if (openId) renderDrawer(); }

/* ============ İstatistik ============ */
const ICON = {
  users: NAV[1].icon,
  bag: "M7 7V6a5 5 0 0 1 10 0v1h3l1 14H3L4 7h3Zm2 0h6V6a3 3 0 0 0-6 0v1Z",
  gift: NAV[3].icon,
  clock: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm1 10.4 3.3 3.3-1.4 1.4L11 13.2V6h2v6.4Z",
  today: "M19 4h-1V2h-2v2H8V2H6v2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2Zm0 16H5V9h14v11ZM7 11h5v5H7z",
  check: "M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4L9 16.2Z",
};
function renderStats() {
  const sum = (k) => customers.reduce((a, c) => a + (c[k] || 0), 0);
  const todayPurch = todayTx.filter((t) => t.type === "purchase" && !t.reverted).length;
  const todayGifts = todayTx.filter((t) => t.type === "reward_redeemed").reduce((a, t) => a + (t.quantity || 1), 0);
  const pending = customers.filter((c) => c.redeemRequestedAt).length;
  const rs = customers.map((c) => rewardState(c));
  const availNow = rs.reduce((a, r) => a + r.available, 0);
  const waiting = rs.reduce((a, r) => a + r.pending, 0);
  const tiles = [
    ["Bugünkü alışveriş", todayPurch, ICON.today, true],
    ["Toplam alışveriş", sum("totalPurchases"), ICON.bag],
    ["Müşteri sayısı", customers.length, ICON.users],
    ["Bugün verilen hediye", todayGifts, ICON.gift],
    ["Dağıtılan hediye", sum("rewardsUsed"), ICON.check],
    ["Kazanılan toplam hediye", sum("rewardsEarned"), ICON.gift],
    ["Kullanılabilir hediye", availNow + (waiting ? ` <small class="muted" style="font-size:13px">+${waiting} ⏳</small>` : ""), ICON.gift],
    ["Onay bekleyen talep", pending, ICON.clock],
  ];
  $("#statsGrid").innerHTML = tiles.map(([l, v, i, acc]) => `
    <div class="stat ${acc ? "accent" : ""}"><div class="stat-ico"><svg viewBox="0 0 24 24"><path d="${i}"/></svg></div>
    <div class="stat-label">${l}</div><div class="stat-value">${typeof v === "number" ? v.toLocaleString("tr-TR") : v}</div></div>`).join("");
  $$(".js-req-badge").forEach((b) => { b.textContent = pending; b.hidden = pending === 0; });
}

/* ============ Son işlemler ============ */
const TX_ICON = {
  purchase: ICON.bag, reward_redeemed: ICON.gift,
  purchase_reverted: "M12.5 8A8.5 8.5 0 0 0 4.8 11L2 8v7h7l-2.8-2.8A6.5 6.5 0 0 1 18.4 15l1.9-.6A8.5 8.5 0 0 0 12.5 8Z",
  redeem_rejected: "M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4l5.6 5.6L5 17.6 6.4 19l5.6-5.6 5.6 5.6 1.4-1.4-5.6-5.6z",
};
function txRow(t, { showName = false, undoable = false } = {}) {
  const who = showName ? `<b>${esc(t.customerName || "Müşteri")}</b> · ` : "";
  const am = t.type === "purchase" ? (drawerAmounts.get(t.id) || amountMap.get(t.id)) : null;
  const money = am ? ` <span class="chip chip-money">${fmtTL(am.amount)}</span>` : "";
  return `<div class="list-item ${t.reverted ? "reverted" : ""}" ${showName ? `data-open="${t.customerUid}" style="cursor:pointer"` : ""}>
    <div class="li-ico ${t.type}"><svg viewBox="0 0 24 24"><path d="${TX_ICON[t.type] || ICON.bag}"/></svg></div>
    <div class="li-main"><div class="li-title">${who}${esc(TX_LABEL[t.type] || t.type)}${money}${t.rewardsGranted > 0 && !t.reverted ? ' <span class="chip chip-orange">🎁 +' + t.rewardsGranted + "</span>" : ""}</div>
      <div class="li-sub">${esc(txDescription(t))} · ${esc(t.adminEmail || "")}</div></div>
    <div class="li-time">${showName ? timeAgo(t.createdAt) : fmtDateTime(t.createdAt)}${undoable ? '<br><button class="btn btn-ghost small" data-undo style="padding:4px 8px;margin-top:4px">Geri al</button>' : ""}</div>
  </div>`;
}
function renderFeed() {
  $("#feed").innerHTML = feed.length ? feed.map((t) => txRow(t, { showName: true })).join("") : `<div class="empty">Henüz işlem yok.</div>`;
}
document.addEventListener("click", (e) => {
  const r = e.target.closest("[data-open]");
  if (r && !e.target.closest("button")) openDrawer(r.dataset.open);
});

/* ============ Müşteri listesi ============ */
function matches(c, q) {
  if (!q) return true;
  const s = q.toLocaleLowerCase("tr-TR").trim();
  const digits = s.replace(/\D/g, "");
  return fullName(c).toLocaleLowerCase("tr-TR").includes(s)
    || (c.email || "").toLowerCase().includes(s)
    || c.id.toLowerCase().startsWith(s)
    || (digits.length >= 3 && (c.phone.includes(digits) || ("0" + c.phone).includes(digits)));
}
function dots(c) {
  const req = campaign.requiredPurchases, n = Math.min(c.stamps, req);
  if (req > 12) return `<span class="mono small">${n}/${req}</span>`;
  return `<div class="mini-dots">${Array.from({ length: req }, (_, i) => `<i class="${i < n ? "on" : ""}"></i>`).join("")}</div>`;
}
function renderCustomers() {
  const q = $("#custSearch").value, f = $("#custFilter").value, req = campaign.requiredPurchases;
  const list = customers.filter((c) => matches(c, q) && (
    f === "all" || (f === "reward" && (rewardState(c).available > 0 || rewardState(c).pending > 0)) || (f === "pending" && c.redeemRequestedAt) || (f === "close" && req - Math.min(c.stamps, req) === 1)
  ));
  $("#custBody").innerHTML = list.length ? list.map((c) => `
    <tr data-open="${c.id}">
      <td><div class="who"><div class="avatar">${esc(initials(c))}</div><div><div style="font-weight:700">${esc(fullName(c))}</div><div class="small muted mono">${shortCode(c.id)}</div></div></div></td>
      <td class="hide-sm">${formatPhone(c.phone)}</td>
      <td>${dots(c)}</td>
      <td><b>${c.totalPurchases}</b></td>
      <td class="hide-sm mono small">${spendMap.get(c.id)?.total ? fmtTL(spendMap.get(c.id).total) : '<span class="muted">—</span>'}</td>
      <td class="hide-sm">${rewardChip(c)} ${c.redeemRequestedAt ? '<span class="chip chip-red">talep</span>' : ""}</td>
      <td class="hide-sm small muted">${c.lastPurchaseAt ? timeAgo(c.lastPurchaseAt) : "—"}</td>
    </tr>`).join("") : `<tr><td colspan="7"><div class="empty">${customers.length ? "Aramanızla eşleşen müşteri yok." : "Henüz müşteri yok. “Müşteri Ekle” ile başlayın ya da müşterileriniz kendileri üye olsun."}</div></td></tr>`;
  $("#custCount").textContent = `${list.length} / ${customers.length} müşteri gösteriliyor`;
}
$("#custSearch").addEventListener("input", renderCustomers);
$("#custFilter").addEventListener("change", renderCustomers);

function rewardChip(c) {
  const r = rewardState(c);
  if (r.available > 0) return `<span class="chip chip-orange">${r.available} hak</span>`;
  if (r.pending > 0) return `<span class="chip">⏳ <span data-until="${r.pendingUntil.getTime()}">${fmtCountdown(r.pendingUntil - Date.now())}</span></span>`;
  return '<span class="muted">—</span>';
}
function renderTop() {
  const top = [...customers].sort((a, b) => b.totalPurchases - a.totalPurchases).slice(0, 5).filter((c) => c.totalPurchases > 0);
  $("#topList").innerHTML = top.length ? top.map((c, i) => `
    <div class="list-item" data-open="${c.id}" style="cursor:pointer">
      <div class="avatar">${i + 1}</div>
      <div class="li-main"><div class="li-title">${esc(fullName(c))}</div><div class="li-sub">${c.rewardsEarned} hediye kazandı${spendMap.get(c.id)?.total ? " · " + fmtTL(spendMap.get(c.id).total) : ""}</div></div>
      <div class="li-time"><b style="color:var(--text);font-size:15px">${c.totalPurchases}</b><br>alışveriş</div>
    </div>`).join("") : `<div class="empty">Henüz alışveriş yok.</div>`;
}

/* ============ Hediyeler ============ */
function reqRow(c) {
  const r = rewardState(c);
  const action = r.available > 0
    ? `<button class="btn btn-success" data-redeem="${c.id}">Onayla</button>`
    : `<span class="chip">⏳ <span data-until="${r.pendingUntil?.getTime() || 0}">${fmtCountdown((r.pendingUntil || 0) - Date.now())}</span></span>`;
  const info = r.available > 0 ? `${r.available} hak` : `${r.pending} hediye aktifleşecek`;
  return `<div class="list-item" data-open="${c.id}" style="cursor:pointer">
    <div class="avatar">${esc(initials(c))}</div>
    <div class="li-main"><div class="li-title">${esc(fullName(c))}</div><div class="li-sub">${info} · ${c.redeemRequestedAt ? "talep " + timeAgo(c.redeemRequestedAt) : formatPhone(c.phone)}</div></div>
    <div style="display:flex;gap:6px;align-items:center">
      ${c.redeemRequestedAt ? `<button class="btn btn-ghost btn-icon" data-reject="${c.id}" title="Reddet">✕</button>` : ""}
      ${action}
    </div></div>`;
}
function renderRewards() {
  const pending = customers.filter((c) => c.redeemRequestedAt).sort((a, b) => toDate(a.redeemRequestedAt) - toDate(b.redeemRequestedAt));
  const avail = customers.filter((c) => !c.redeemRequestedAt && (rewardState(c).available > 0 || rewardState(c).pending > 0))
    .sort((a, b) => rewardState(b).available - rewardState(a).available);
  $("#reqList").innerHTML = pending.length ? pending.map(reqRow).join("") : `<div class="empty">Bekleyen talep yok.</div>`;
  $("#availList").innerHTML = avail.length ? avail.map(reqRow).join("") : `<div class="empty">Hediye hakkı bekleyen müşteri yok.</div>`;
  $("#reqMini").innerHTML = pending.length ? pending.slice(0, 4).map(reqRow).join("") : `<div class="empty">Bekleyen talep yok.</div>`;
  $("#reqCount").textContent = pending.length;
  $("#availCount").textContent = avail.length;

}
document.addEventListener("click", (e) => {
  const r = e.target.closest("[data-redeem]"); if (r) { e.stopPropagation(); redeem(r.dataset.redeem, r); }
  const j = e.target.closest("[data-reject]"); if (j) { e.stopPropagation(); rejectRequest(j.dataset.reject, j); }
});

/* ============ İŞLEMLER (transaction) ============ */
const custRef = (id) => doc(db, "customers", id);
const txRef = (id, tx) => doc(db, "customers", id, "transactions", tx);
const settingsRef = () => doc(db, "settings", "campaign");
const baseTx = (c) => ({ customerUid: c.id, customerName: fullName(c), adminUid: admin.uid, adminEmail: admin.email, createdAt: serverTimestamp() });

async function withBusy(btn, fn) {
  if (busy) return;
  busy = true; btn?.classList.add("loading");
  try { return await fn(); }
  finally { busy = false; btn?.classList.remove("loading"); }
}

const amountRef = (tx) => doc(db, "amounts", tx);
const spendRef = (id) => doc(db, "customerSpend", id);

/** "Yetkiniz yok" hatasının gerçek nedenini bul */
async function explainError(e) {
  if (!String(e?.code || "").includes("permission-denied")) return errMsg(e);
  try {
    const a = await getDoc(doc(db, "admins", admin.uid));
    if (!a.exists()) return "Hesabınız yönetici listesinde değil. Firestore'da admins koleksiyonuna UID'nizi ekleyin.";
  } catch {}
  try { await getDoc(doc(db, "amounts", "_kural_kontrol")); }
  catch (x) {
    if (String(x?.code || "").includes("permission-denied"))
      return "Firestore kuralları güncel değil. Zip'teki firestore.rules dosyasının TAMAMINI Firebase → Firestore → Rules'a yapıştırıp Publish'e basın.";
  }
  return "Bu işlem için yetkiniz yok. Kampanya sayfasındaki “Sistem kontrolü” ile nedenini görebilirsiniz.";
}

/** Süresi dolan bekleyen hediyeleri kullanılabilire aktar (işlem içinde kullanılır) */
function normalizeRewards(d, nowMs) {
  let avail = d.rewardsAvailable || 0, pend = d.pendingRewards || 0;
  let until = d.pendingUntil?.toMillis ? d.pendingUntil.toMillis() : null;
  if (pend > 0 && until != null && until <= nowMs) { avail += pend; pend = 0; }
  if (pend <= 0) { pend = 0; until = null; }
  return { avail, pend, until };
}
const rewardFields = (n) => ({ rewardsAvailable: n.avail, pendingRewards: n.pend, pendingUntil: n.until ? Timestamp.fromMillis(n.until) : null });

/* ---- Tutar penceresi ---- */
let amtResolve = null;
function askAmount(c) {
  return new Promise((resolve) => {
    amtResolve = resolve;
    const req = campaign.requiredPurchases;
    $("#amtWho").textContent = `${fullName(c)} · kart ${Math.min(c.stamps, req)}/${req} → ${Math.min(c.stamps, req) + 1 >= req ? "🎁 HEDİYE!" : Math.min(c.stamps, req) + 1 + "/" + req}`;
    $("#amtInput").value = ""; $("#amtErr").textContent = "";
    $("#amountModal").classList.add("open");
    setTimeout(() => $("#amtInput").focus(), 60);
  });
}
function closeAmount(val) {
  $("#amountModal").classList.remove("open");
  if (amtResolve) { const r = amtResolve; amtResolve = null; r(val); }
}
$("#amountForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const n = parseTL($("#amtInput").value);
  if (n == null || n <= 0) { $("#amtErr").textContent = "Geçerli bir tutar girin."; $("#amtInput").focus(); return; }
  if (n > 10000000) { $("#amtErr").textContent = "Tutar çok yüksek."; return; }
  closeAmount(n);
});
$$("[data-amt]").forEach((b) => b.addEventListener("click", () => { $("#amtInput").value = b.dataset.amt; $("#amountForm").requestSubmit(); }));
$("[data-amt-cancel]").addEventListener("click", () => closeAmount(null));
$("#amountModal").addEventListener("click", (e) => { if (e.target.id === "amountModal") closeAmount(null); });

/** Alışveriş ekle — benzersiz işlem ID'si ile, çift kayıt engelli */
async function addPurchase(id, btn, { skipGuard = false } = {}) {
  const c = byId.get(id); if (!c) return toast("Müşteri bulunamadı.", "error");
  if (!skipGuard && c.lastPurchaseAt) {
    const secs = (Date.now() - toDate(c.lastPurchaseAt).getTime()) / 1000;
    if (secs < 60) {
      const ok = await confirmDialog({
        title: "Az önce alışveriş eklendi",
        message: `${fullName(c)} için ${Math.max(1, Math.round(secs))} saniye önce alışveriş kaydedildi. Bu yeni ve ayrı bir alışveriş mi?`,
        okText: "Evet, yeni alışveriş",
      });
      if (!ok) return;
    }
  }
  const amount = await askAmount(c);
  if (amount == null) return;
  if (pendingFor !== id) { pendingPurchaseId = null; pendingFor = id; }
  const txId = pendingPurchaseId || (pendingPurchaseId = newId());

  return withBusy(btn, async () => {
    try {
      const res = await runTransaction(db, async (t) => {
        const [cs, ts, ss] = [await t.get(custRef(id)), await t.get(txRef(id, txId)), await t.get(settingsRef())];
        if (!cs.exists()) throw new UserError("Müşteri bulunamadı.");
        if (ts.exists()) throw new UserError("Bu alışveriş zaten kaydedildi.", "dup");
        const d = cs.data();
        const camp = { ...DEFAULT_CAMPAIGN, ...(ss.exists() ? ss.data() : {}) };
        const req = camp.requiredPurchases, rc = camp.rewardCount;
        const delayMs = Math.max(0, Number(camp.rewardDelayHours) || 0) * 3600000;
        const now = Date.now();
        const n = normalizeRewards(d, now);
        const before = d.stamps;
        let after = before + 1, granted = 0;
        if (after >= req) { granted = rc * Math.floor(after / req); after = after % req; }
        let activeAt = null;
        if (granted > 0) {
          if (delayMs > 0) { n.pend += granted; n.until = now + delayMs; activeAt = Timestamp.fromMillis(n.until); }
          else n.avail += granted;
        }
        t.set(txRef(id, txId), {
          ...baseTx({ id, ...d }), type: "purchase",
          stampsBefore: before, stampsAfter: after, stampsAfterDisplay: granted > 0 ? req : after,
          requiredAtTime: req, rewardCountAtTime: rc, rewardsGranted: granted, rewardsActiveAt: activeAt, reverted: false,
        });
        t.update(custRef(id), {
          stamps: after, totalPurchases: d.totalPurchases + 1,
          rewardsEarned: d.rewardsEarned + granted, ...rewardFields(n),
          lastPurchaseAt: serverTimestamp(),
        });
        // Tutar: müşterinin okuyamadığı ayrı koleksiyonlara yazılır
        t.set(amountRef(txId), { amount, customerUid: id, customerName: fullName({ ...d }), adminUid: admin.uid, createdAt: serverTimestamp(), reverted: false });
        t.set(spendRef(id), { total: increment(amount), count: increment(1), updatedAt: serverTimestamp() }, { merge: true });
        return { granted, display: granted > 0 ? req : after, req, activeAt };
      });
      pendingPurchaseId = null;
      if (res.granted > 0) {
        toast(`🎉 ${fullName(c)} ${res.granted} hediye kazandı! ${res.activeAt ? `${fmtDateTime(res.activeAt)} itibarıyla aktif.` : ""}`, "orange", 5500);
        if (openId === id) celebrateCard();
      } else toast(`Damga eklendi · ${res.display}/${res.req} · ${fmtTL(amount)}`, "success");
      navigator.vibrate?.(30);
    } catch (e) {
      if (e.code === "dup") { pendingPurchaseId = null; toast(e.userMessage, "info"); return; }
      // Ağ hatasında ID korunur → tekrar denemede aynı işlem iki kez yazılmaz
      if (!/unavailable|network|deadline/i.test(e.code || e.message)) pendingPurchaseId = null;
      toast(await explainError(e), "error", 7000);
    }
  });
}

/** Son alışverişi geri al */
async function undoLast(id, btn) {
  const c = byId.get(id); if (!c) return;
  const qs = await getDocs(query(collection(db, "customers", id, "transactions"), orderBy("createdAt", "desc"), limit(40)));
  const last = qs.docs.find((d) => d.data().type === "purchase" && !d.data().reverted);
  if (!last) return toast("Geri alınacak alışveriş yok.", "info");
  const ld = last.data();
  const ok = await confirmDialog({
    title: "Son alışveriş geri alınsın mı?",
    message: `${fmtDateTime(ld.createdAt)} tarihli alışveriş iptal edilecek.${ld.rewardsGranted > 0 ? ` Bu alışverişle kazanılan ${ld.rewardsGranted} hediye hakkı da geri alınacak.` : ""} İşlem kayıt altına alınır.`,
    okText: "Geri Al", danger: true,
  });
  if (!ok) return;
  const revId = newId();
  return withBusy(btn, async () => {
    try {
      await runTransaction(db, async (t) => {
        const [cs, ts, as] = [await t.get(custRef(id)), await t.get(txRef(id, last.id)), await t.get(amountRef(last.id))];
        if (!cs.exists() || !ts.exists()) throw new UserError("Kayıt bulunamadı.");
        const d = cs.data(), tx = ts.data();
        if (tx.reverted) throw new UserError("Bu alışveriş zaten geri alınmış.");
        if (d.stamps !== tx.stampsAfter) throw new UserError("Bu alışverişten sonra kart değişmiş; geri alınamıyor. Lütfen sayfayı yenileyin.");
        const n = normalizeRewards(d, Date.now());
        const g = tx.rewardsGranted || 0;
        const fromPend = Math.min(n.pend, g), rest = g - fromPend;
        if (rest > n.avail) throw new UserError("Bu alışverişle kazanılan hediye kullanılmış. Alışveriş geri alınamaz.");
        n.pend -= fromPend; n.avail -= rest; if (n.pend === 0) n.until = null;
        t.update(custRef(id), {
          stamps: tx.stampsBefore, totalPurchases: Math.max(0, d.totalPurchases - 1),
          rewardsEarned: Math.max(0, d.rewardsEarned - g), ...rewardFields(n),
          ...(n.avail === 0 && d.redeemRequestedAt ? { redeemRequestedAt: null } : {}),
        });
        if (as.exists() && !as.data().reverted) {
          const amt = as.data().amount || 0;
          t.update(amountRef(last.id), { reverted: true, revertedAt: serverTimestamp() });
          t.set(spendRef(id), { total: increment(-amt), count: increment(-1), updatedAt: serverTimestamp() }, { merge: true });
        }
        t.update(txRef(id, last.id), { reverted: true, revertedAt: serverTimestamp(), revertedBy: admin.uid });
        t.set(txRef(id, revId), { ...baseTx({ id, ...d }), type: "purchase_reverted", refTxId: last.id, stampsBefore: d.stamps, stampsAfter: tx.stampsBefore });
      });
      toast("Alışveriş geri alındı.", "success");
    } catch (e) { toast(await explainError(e), "error", 7000); }
  });
}

/** Hediye kullanımını onayla */
async function redeem(id, btn) {
  const c = byId.get(id); if (!c) return;
  const rsNow = rewardState(c);
  if (rsNow.available < 1) return toast(rsNow.pending > 0 ? `Hediye henüz aktif değil. Kalan süre: ${fmtCountdown(rsNow.pendingUntil - Date.now())}` : "Kullanılabilir hediye hakkı yok.", "error");
  const ok = await confirmDialog({
    title: "Hediye teslim edilsin mi?",
    message: `${fullName(c)} için 1 hediye kullanımı onaylanacak. Kalan hak: ${rsNow.available - 1}.`,
    okText: "Teslim Et ve Onayla",
  });
  if (!ok) return;
  const rid = newId();
  return withBusy(btn, async () => {
    try {
      await runTransaction(db, async (t) => {
        const [cs, ts] = [await t.get(custRef(id)), await t.get(txRef(id, rid))];
        if (!cs.exists()) throw new UserError("Müşteri bulunamadı.");
        if (ts.exists()) throw new UserError("Bu işlem zaten kaydedildi.");
        const d = cs.data();
        const n = normalizeRewards(d, Date.now());
        if (n.avail < 1) throw new UserError(n.pend > 0 ? "Hediye henüz aktif değil." : "Kullanılabilir hediye hakkı kalmamış.");
        n.avail -= 1;
        t.update(custRef(id), { ...rewardFields(n), rewardsUsed: d.rewardsUsed + 1, redeemRequestedAt: null });
        t.set(txRef(id, rid), { ...baseTx({ id, ...d }), type: "reward_redeemed", quantity: 1, viaRequest: !!d.redeemRequestedAt, rewardsAvailableAfter: n.avail });
      });
      toast("Hediye teslim edildi ve kaydedildi. 🎁", "success");
    } catch (e) { toast(await explainError(e), "error", 7000); }
  });
}

async function rejectRequest(id, btn) {
  const c = byId.get(id); if (!c?.redeemRequestedAt) return;
  const ok = await confirmDialog({ title: "Talep reddedilsin mi?", message: "Müşterinin hediye hakkı korunur, sadece bu talep kapatılır.", okText: "Reddet", danger: true });
  if (!ok) return;
  return withBusy(btn, async () => {
    try {
      const b = writeBatch(db);
      b.update(custRef(id), { redeemRequestedAt: null });
      b.set(txRef(id, newId()), { ...baseTx(c), type: "redeem_rejected" });
      await b.commit();
      toast("Talep reddedildi.", "info");
    } catch (e) { toast(await explainError(e), "error", 7000); }
  });
}

/* ============ Müşteri ekleme ============ */
attachPhoneMask($("#nPhone"));
$("#addCustBtn").addEventListener("click", () => { $("#addForm").reset(); $("#nErr").textContent = ""; $("#addModal").classList.add("open"); setTimeout(() => $("#nFirst").focus(), 50); });
$("#addForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = $("#nErr"); err.textContent = "";
  const firstName = $("#nFirst").value.trim().replace(/\s+/g, " "), lastName = $("#nLast").value.trim().replace(/\s+/g, " ");
  const phone = normalizePhone($("#nPhone").value), email = $("#nEmail").value.trim().toLowerCase();
  const pass = $("#nPass").value.trim();
  if (!firstName || !lastName) return (err.textContent = "Ad ve soyad zorunludur.");
  if (!phone) return (err.textContent = "Geçerli bir cep telefonu girin.");
  if (!/^\S+@\S+\.\S+$/.test(email)) return (err.textContent = "Geçerli bir e-posta girin.");
  if (pass && pass.length < 6) return (err.textContent = "Şifre en az 6 karakter olmalı.");
  const btn = $("#addForm button[type=submit]");
  btn.classList.add("loading");
  const sec = secondaryAuth();
  try {
    const ph = await getDoc(doc(db, "phones", phone));
    if (ph.exists()) throw new UserError("Bu telefon numarası başka bir müşteride kayıtlı.");
    const pw = pass || newId().slice(0, 16) + "Aa1!";
    const cred = await createUserWithEmailAndPassword(sec, email, pw);
    try {
      const b = writeBatch(db);
      b.set(custRef(cred.user.uid), {
        firstName, lastName, phone, email, stamps: 0, totalPurchases: 0, rewardsEarned: 0, rewardsAvailable: 0, rewardsUsed: 0,
        createdAt: serverTimestamp(), createdBy: "admin", redeemRequestedAt: null, lastPurchaseAt: null,
      });
      b.set(doc(db, "phones", phone), { uid: cred.user.uid });
      await b.commit();
    } catch (ex) { await deleteUser(cred.user).catch(() => {}); throw ex; }
    await signOut(sec).catch(() => {});
    if (!pass) await sendPasswordResetEmail(auth, email).catch(() => {});
    $("#addModal").classList.remove("open");
    toast(pass ? "Müşteri eklendi. Geçici şifreyi müşteriye iletin." : "Müşteri eklendi. Şifre belirleme e-postası gönderildi.", "success", 4500);
    openDrawer(cred.user.uid);
  } catch (ex) {
    await signOut(sec).catch(() => {});
    err.textContent = ex.code === "auth/email-already-in-use"
      ? "Bu e-posta ile bir hesap zaten var. (Silinmiş bir müşteriyse Firebase Console › Authentication'dan hesabı kaldırın.)"
      : errMsg(ex);
  } finally { btn.classList.remove("loading"); }
});

/* ============ Profil çekmecesi ============ */
let drawerTx = [];
function openDrawer(id) {
  if (!byId.has(id)) { toast("Müşteri bulunamadı.", "error"); return; }
  drawerUnsubs.forEach((u) => u()); drawerUnsubs = [];
  openId = id; drawerTx = []; drawerAmounts = new Map();
  $("#drawer").classList.add("open"); $("#drawerOv").classList.add("open");
  $("#drawer").setAttribute("aria-hidden", "false");
  $("#drawer").scrollTop = 0;
  renderDrawer();
  drawerUnsubs.push(onSnapshot(query(collection(db, "customers", id, "transactions"), orderBy("createdAt", "desc"), limit(100)), (qs) => {
    drawerTx = qs.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderDrawerHistory();
  }, (e) => toast(trError(e), "error")));
  drawerUnsubs.push(onSnapshot(query(collection(db, "amounts"), where("customerUid", "==", id)), (qs) => {
    drawerAmounts = new Map(qs.docs.map((d) => [d.id, d.data()]));
    renderDrawerHistory();
  }, () => {}));
}
function closeDrawer() {
  drawerUnsubs.forEach((u) => u()); drawerUnsubs = [];
  openId = null;
  $("#drawer").classList.remove("open"); $("#drawerOv").classList.remove("open");
  $("#drawer").setAttribute("aria-hidden", "true");
}
$("#drawerClose").addEventListener("click", closeDrawer);
$("#drawerOv").addEventListener("click", closeDrawer);

let lastDrawerStamps = null;
function renderDrawer() {
  const c = byId.get(openId);
  if (!c) { closeDrawer(); return; }
  const req = campaign.requiredPurchases;
  $("#dAvatar").textContent = initials(c);
  $("#dName").textContent = fullName(c);
  $("#dMeta").textContent = `${shortCode(c.id)} · ${formatPhone(c.phone)}`;
  const stamps = Math.min(c.stamps, req);
  const anim = lastDrawerStamps != null && lastDrawerStamps.id === c.id && stamps > lastDrawerStamps.v ? stamps - 1 : null;
  lastDrawerStamps = { id: c.id, v: stamps };
  const rs = rewardState(c);
  if (!celebrating) renderCardFront($("#dCard"), { storeName: campaign.storeName, name: fullName(c), code: shortCode(c.id), stamps, required: req, rewardCount: campaign.rewardCount, rewardsAvailable: rs.available, pendingUntil: rs.pendingUntil }, anim);
  $("#kTotal").textContent = c.totalPurchases; $("#kEarned").textContent = c.rewardsEarned;
  $("#kAvail").textContent = rs.available + (rs.pending ? ` +${rs.pending}⏳` : ""); $("#kUsed").textContent = c.rewardsUsed;
  const sp = spendMap.get(c.id);
  $("#kSpent").textContent = sp?.total ? fmtTL(sp.total) : "—";
  $("#kAvg").textContent = sp?.total && sp?.count ? fmtTL(sp.total / sp.count) : "—";
  $("#dRedeem").disabled = rs.available < 1;
  $("#dRedeem").innerHTML = rs.available > 0 ? `Hediye Kullandır (${rs.available})`
    : rs.pending > 0 ? `⏳ <span data-until="${rs.pendingUntil.getTime()}">${fmtCountdown(rs.pendingUntil - Date.now())}</span>` : "Hediye hakkı yok";
  $("#dUndo").disabled = c.totalPurchases < 1;
  $("#dPhone").textContent = formatPhone(c.phone);
  $("#dCall").href = `tel:+90${c.phone}`;
  $("#dEmail").textContent = c.email || "—";
  $("#dCode").textContent = shortCode(c.id);
  $("#dSince").textContent = `${fmtDate(c.createdAt)} · ${c.createdBy === "admin" ? "yönetici ekledi" : "kendisi üye oldu"}`;
  const waitBox = rs.pending > 0 ? `
    <div class="countdown-box"><div class="gift">⏳</div>
      <div style="flex:1"><div class="small muted" style="font-weight:700">${rs.pending} hediye aktifleşmeyi bekliyor</div>
      <div class="countdown-time" data-until="${rs.pendingUntil.getTime()}">${fmtCountdown(rs.pendingUntil - Date.now())}</div>
      <div class="small muted">Aktif: ${fmtDateTime(rs.pendingUntil)}</div></div></div>` : "";
  $("#dRequest").innerHTML = waitBox + (c.redeemRequestedAt ? `
    <div class="alert alert-orange"><span style="font-size:22px">🎁</span>
      <div style="flex:1"><b>Hediye kullanım talebi</b><div class="small muted">${timeAgo(c.redeemRequestedAt)} oluşturuldu</div></div>
      <button class="btn btn-ghost btn-icon" data-reject="${c.id}" title="Reddet">✕</button>
      <button class="btn btn-success" data-redeem="${c.id}">Onayla</button></div>` : "");
}
let celebrating = false;
function celebrateCard() {
  const c = byId.get(openId); if (!c) return;
  const req = campaign.requiredPurchases;
  celebrating = true;
  renderCardFront($("#dCard"), { storeName: campaign.storeName, name: fullName(c), code: shortCode(c.id), stamps: req, required: req, rewardCount: campaign.rewardCount, rewardsAvailable: 0 }, req - 1);
  const cd = $("#dCard3d"); cd.classList.remove("bump"); void cd.offsetWidth; cd.classList.add("bump");
  setTimeout(() => { celebrating = false; lastDrawerStamps = null; renderDrawer(); }, 2200);
}
function renderDrawerHistory() {
  const c = byId.get(openId); if (!c) return;
  const lastActive = drawerTx.find((t) => t.type === "purchase" && !t.reverted);
  $("#dHistory").innerHTML = drawerTx.length ? drawerTx.map((t) => txRow(t, { undoable: lastActive && t.id === lastActive.id })).join("") : `<div class="empty">Henüz işlem yok.</div>`;
  $("#dTxCount").textContent = drawerTx.length;
}
$("#dHistory").addEventListener("click", (e) => { const b = e.target.closest("[data-undo]"); if (b) undoLast(openId, b); });
$("#dAdd").addEventListener("click", (e) => addPurchase(openId, e.currentTarget));
$("#dUndo").addEventListener("click", (e) => undoLast(openId, e.currentTarget));
$("#dRedeem").addEventListener("click", (e) => redeem(openId, e.currentTarget));
$("#dReset").addEventListener("click", async (e) => {
  const c = byId.get(openId); if (!c?.email) return;
  const btn = e.currentTarget;
  if (!(await confirmDialog({ title: "Şifre bağlantısı gönderilsin mi?", message: `${c.email} adresine şifre belirleme bağlantısı gönderilecek.`, okText: "Gönder" }))) return;
  btn.classList.add("loading");
  try { await sendPasswordResetEmail(auth, c.email); toast("Bağlantı gönderildi.", "success"); }
  catch (ex) { toast(trError(ex), "error"); } finally { btn.classList.remove("loading"); }
});

/* Düzenle */
$("#dEdit").addEventListener("click", () => {
  const c = byId.get(openId); if (!c) return;
  $("#eFirst").value = c.firstName; $("#eLast").value = c.lastName; $("#eErr").textContent = "";
  $("#editModal").classList.add("open");
});
$("#editForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = $("#eFirst").value.trim().replace(/\s+/g, " "), l = $("#eLast").value.trim().replace(/\s+/g, " ");
  if (!f || !l) return ($("#eErr").textContent = "Ad ve soyad zorunludur.");
  try { await updateDoc(custRef(openId), { firstName: f.slice(0, 50), lastName: l.slice(0, 50) }); $("#editModal").classList.remove("open"); toast("Bilgiler güncellendi.", "success"); }
  catch (ex) { $("#eErr").textContent = trError(ex); }
});

/* Sil */
$("#dDelete").addEventListener("click", async (e) => {
  const c = byId.get(openId); if (!c) return;
  const ok = await confirmDialog({
    title: `${fullName(c)} silinsin mi?`,
    message: `Kart, ${c.totalPurchases} alışveriş ve tüm işlem geçmişi kalıcı olarak silinecek. Bu işlem geri alınamaz.`,
    okText: "Kalıcı Olarak Sil", danger: true,
  });
  if (!ok) return;
  const id = c.id;
  await withBusy(e.currentTarget, async () => {
    try {
      const all = await getDocs(collection(db, "customers", id, "transactions"));
      for (let i = 0; i < all.docs.length; i += 400) {
        const b = writeBatch(db);
        all.docs.slice(i, i + 400).forEach((d) => b.delete(d.ref));
        await b.commit();
      }
      const ams = await getDocs(query(collection(db, "amounts"), where("customerUid", "==", id)));
      for (let i = 0; i < ams.docs.length; i += 400) {
        const b = writeBatch(db);
        ams.docs.slice(i, i + 400).forEach((d) => b.delete(d.ref));
        await b.commit();
      }
      const b = writeBatch(db);
      b.delete(spendRef(id));
      b.set(doc(db, "deletedCustomers", id), { name: fullName(c), phone: c.phone, email: c.email || "", deletedAt: serverTimestamp(), deletedBy: admin.uid });
      b.delete(doc(db, "phones", c.phone));
      b.delete(custRef(id));
      await b.commit();
      closeDrawer();
      toast("Müşteri silindi.", "success");
    } catch (ex) { toast(errMsg(ex), "error"); }
  });
});

/* ============ QR okuma ============ */
let scanner = null, cams = [], camIdx = 0, scanLock = false;
async function startCamera() {
  if (!window.Html5Qrcode) return toast("QR kütüphanesi yüklenemedi. İnternet bağlantınızı kontrol edin.", "error");
  if (!isSecureContext) return toast("Kamera yalnızca HTTPS üzerinden çalışır.", "error");
  try {
    if (!cams.length) cams = await window.Html5Qrcode.getCameras();
    scanner = scanner || new window.Html5Qrcode("qr-reader", { verbose: false });
    const back = cams.findIndex((c) => /back|rear|arka|environment/i.test(c.label));
    if (camIdx === 0 && back > 0) camIdx = back;
    const source = cams.length ? cams[camIdx % cams.length].id : { facingMode: "environment" };
    await scanner.start(source, { fps: 12, qrbox: (w, h) => { const s = Math.floor(Math.min(w, h) * 0.7); return { width: s, height: s }; } }, onScan, () => {});
    $("#camState").textContent = "taranıyor"; $("#camState").className = "chip chip-green";
    show("#camStart", false); show("#camStop", true); show("#camFlip", cams.length > 1);
  } catch (e) {
    toast("Kamera açılamadı: " + (e?.message || e), "error");
  }
}
async function stopCamera() {
  if (scanner?.isScanning) { try { await scanner.stop(); } catch {} }
  $("#camState").textContent = "kapalı"; $("#camState").className = "chip";
  show("#camStart", true); show("#camStop", false); show("#camFlip", false);
}
$("#camStart").addEventListener("click", startCamera);
$("#camStop").addEventListener("click", stopCamera);
$("#camFlip").addEventListener("click", async () => { camIdx++; await stopCamera(); startCamera(); });

async function onScan(text) {
  if (scanLock) return;
  scanLock = true; setTimeout(() => (scanLock = false), 2500);
  const uid = parseQr(text);
  if (!uid || !byId.has(uid)) { toast("Geçersiz veya tanınmayan QR kod.", "error"); return; }
  navigator.vibrate?.(60);
  await stopCamera();
  openDrawer(uid);
  if ($("#quickMode").checked) addPurchase(uid, $("#dAdd"));
}

$("#manualForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const v = $("#manualInput").value.trim();
  if (!v) return;
  let found = null;
  const uid = parseQr(v);
  if (uid) found = byId.get(uid);
  if (!found) { const p = normalizePhone(v); if (p) found = customers.find((c) => c.phone === p); }
  if (!found && /^[a-z0-9]{6,}$/i.test(v)) {
    const m = customers.filter((c) => c.id.toLowerCase().startsWith(v.toLowerCase()));
    if (m.length === 1) found = m[0];
  }
  if (!found) {
    const m = customers.filter((c) => matches(c, v));
    if (m.length === 1) found = m[0];
    else if (m.length > 1) { go("customers"); $("#custSearch").value = v; renderCustomers(); return; }
  }
  if (!found) return toast("Müşteri bulunamadı.", "error");
  $("#manualInput").value = "";
  openDrawer(found.id);
  if (uid && $("#quickMode").checked) addPurchase(found.id, $("#dAdd"));
});

/* ============ Kampanya ayarları ============ */
function fillSettings() {
  $("#setStore").value = campaign.storeName || "";
  $("#setReq").value = campaign.requiredPurchases;
  $("#setRew").value = campaign.rewardCount;
  $("#setDelay").value = campaign.rewardDelayHours ?? 3;
  $(".js-updated").textContent = campaign.updatedAt ? `Son güncelleme: ${fmtDateTime(campaign.updatedAt)}` : "";
  previewSettings();
}
function previewSettings() {
  const req = Math.min(50, Math.max(1, parseInt($("#setReq").value, 10) || 1));
  const rew = Math.min(20, Math.max(1, parseInt($("#setRew").value, 10) || 1));
  const store = $("#setStore").value.trim() || "Sadakat Kartı";
  const dl = Math.min(168, Math.max(0, parseFloat($("#setDelay").value) || 0));
  const dlTxt = dl > 0 ? ` Hediye, son alışverişten <b>${dl} saat</b> sonra kullanılabilir olur; müşteri geri sayımı görür.` : " Hediye hemen kullanılabilir.";
  $("#setSummary").innerHTML = `<span style="font-size:20px">🎯</span><span>Müşteri <b>${req}</b> ayrı alışveriş yaptığında <b>${rew}</b> hediye kazanır.${dlTxt}</span>`;
  renderCardFront($("#previewCard"), { storeName: store, name: "Örnek Müşteri", code: "ÖNİZLEME", stamps: Math.max(0, req - 2), required: req, rewardCount: rew, rewardsAvailable: 0 });
}
["#setReq", "#setRew", "#setStore", "#setDelay"].forEach((s) => $(s).addEventListener("input", previewSettings));
$$("[data-preset]").forEach((b) => b.addEventListener("click", () => {
  const [r, g] = b.dataset.preset.split(","); $("#setReq").value = r; $("#setRew").value = g; previewSettings();
}));
$("#campaignForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = $("#setErr"); err.textContent = "";
  const req = parseInt($("#setReq").value, 10), rew = parseInt($("#setRew").value, 10);
  const store = $("#setStore").value.trim().slice(0, 40) || "Sadakat Kartı";
  const delay = parseFloat($("#setDelay").value);
  if (!(delay >= 0 && delay <= 168)) return (err.textContent = "Bekleme süresi 0–168 saat arasında olmalı.");
  if (!(req >= 1 && req <= 50)) return (err.textContent = "Alışveriş sayısı 1–50 arasında olmalı.");
  if (!(rew >= 1 && rew <= 20)) return (err.textContent = "Hediye adedi 1–20 arasında olmalı.");
  const over = customers.filter((c) => c.stamps >= req).length;
  const ok = await confirmDialog({
    title: "Kampanya güncellensin mi?",
    message: `Yeni kural: ${req} alışveriş → ${rew} hediye, ${delay > 0 ? delay + " saat sonra aktif" : "hemen aktif"}.${over ? ` ${over} müşterinin damgası yeni sınırı aşıyor; bir sonraki alışverişlerinde hediye kazanacaklar.` : ""}`,
    okText: "Kaydet",
  });
  if (!ok) return;
  const btn = $("#campaignForm button[type=submit]"); btn.classList.add("loading");
  try {
    await setDoc(settingsRef(), { requiredPurchases: req, rewardCount: rew, storeName: store, rewardDelayHours: Math.round(delay * 2) / 2, updatedAt: serverTimestamp(), updatedBy: admin.uid });
    toast("Kampanya ayarları kaydedildi.", "success");
  } catch (ex) { err.textContent = trError(ex); }
  finally { btn.classList.remove("loading"); }
});

/* ============ Sistem kontrolü ============ */
export const APP_VERSION = "2026.11.29-4";
$("#appVersion").textContent = APP_VERSION;
$("#diagBtn").addEventListener("click", async (e) => {
  const btn = e.currentTarget, list = $("#diagList");
  const rows = [];
  const draw = () => (list.innerHTML = rows.map((r) => `
    <div class="list-item"><div class="li-ico ${r.ok === true ? "reward_redeemed" : r.ok === false ? "redeem_rejected" : ""}">
      <span style="font-size:16px">${r.ok === true ? "✓" : r.ok === false ? "✕" : "…"}</span></div>
      <div class="li-main"><div class="li-title">${esc(r.name)}</div><div class="li-sub" style="white-space:normal">${esc(r.msg || "")}</div></div></div>`).join(""));
  const step = async (name, fn, fixMsg) => {
    const r = { name, ok: null }; rows.push(r); draw();
    try { const m = await fn(); r.ok = true; r.msg = m || "Tamam"; }
    catch (x) { r.ok = false; r.msg = (x?.code ? x.code + " · " : "") + (fixMsg || x?.message || ""); }
    draw(); return r.ok;
  };
  btn.classList.add("loading");
  try {
    await step("Yönetici kaydı (admins)", async () => {
      const a = await getDoc(doc(db, "admins", admin.uid));
      if (!a.exists()) throw new Error(`admins koleksiyonunda ${admin.uid} kimlikli belge yok.`);
      return `UID: ${admin.uid}`;
    });
    await step("Firestore kuralları güncel mi?", async () => { await getDoc(doc(db, "amounts", "_kural_kontrol")); return "Güncel kurallar yayında."; },
      "Kurallar eski. firestore.rules dosyasının tamamını Rules sekmesine yapıştırıp Publish'e basın.");
    await step("Tutar kaydı yazma izni", async () => {
      const r = doc(db, "amounts", "_test_" + admin.uid);
      await setDoc(r, { amount: 0, customerUid: "_test", customerName: "test", adminUid: admin.uid, createdAt: serverTimestamp(), reverted: false });
      await deleteDoc(r);
    }, "Tutar kaydı yazılamıyor — kurallar eski.");
    await step("Müşteri harcaması yazma izni", async () => {
      const r = doc(db, "customerSpend", "_test_" + admin.uid);
      await setDoc(r, { total: 0, count: 0 }); await deleteDoc(r);
    }, "customerSpend yazılamıyor — kurallar eski.");
    for (const c of customers) {
      await step(`Müşteri verisi: ${fullName(c)}`, async () => {
        // Değer değiştirmeden güncelleme: kuralların bu müşteri verisini kabul edip etmediğini test eder
        await updateDoc(custRef(c.id), { stamps: c.stamps });
        return `${c.stamps} damga · veri uygun`;
      }, "Bu müşterinin kaydında eksik/hatalı alan var (stamps, totalPurchases, rewardsEarned, rewardsAvailable, rewardsUsed sayı olmalı; firstName/lastName dolu olmalı).");
    }
  } finally { btn.classList.remove("loading"); }
});

/* ============ Modallar ============ */
$$(".modal-overlay").forEach((m) => m.addEventListener("click", (e) => {
  if (e.target === m || e.target.closest("[data-close]")) m.classList.remove("open");
}));
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if ($("#amountModal").classList.contains("open")) return closeAmount(null);
  const open = $$(".modal-overlay.open");
  if (open.length) open.forEach((m) => m.classList.remove("open"));
  else if (openId) closeDrawer();
});

/* Geri sayım bittiğinde listeleri ve profili yenile */
onCountdownExpire(() => renderEverything());
