import {
  auth, db, DEFAULT_CAMPAIGN, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  signOut, deleteUser, updatePassword, EmailAuthProvider, reauthenticateWithCredential, sendPasswordResetEmail,
  doc, getDoc, updateDoc, collection, query, orderBy, limit, onSnapshot, serverTimestamp, writeBatch
} from "./firebase.js";
import {
  initTheme, $, $$, esc, show, toast, normalizePhone, formatPhone, attachPhoneMask, fmtDateTime, fmtDate,
  timeAgo, shortCode, qrPayload, trError, renderCardFront, celebrate, TX_LABEL, txDescription, confirmDialog
} from "./common.js";

initTheme();

const VIEWS = ["#authView", "#completeView", "#adminNotice", "#dashView"];
function view(id) { VIEWS.forEach((v) => show(v, v === id)); show("#logoutBtn", id !== "#authView"); }
const bootDone = () => $("#boot").classList.add("done");

let campaign = { ...DEFAULT_CAMPAIGN };
let customer = null;
let prev = null;            // önceki müşteri durumu (animasyon tespiti için)
let unsubs = [];
let registering = false;
let qrMade = false;

/* ---------------- Sekmeler ---------------- */
$$(".tabs button").forEach((b) => b.addEventListener("click", () => {
  $$(".tabs button").forEach((x) => x.classList.toggle("active", x === b));
  show("#loginForm", b.dataset.tab === "login");
  show("#registerForm", b.dataset.tab === "register");
}));
attachPhoneMask($("#rPhone"));
attachPhoneMask($("#cPhone"));

function heroSteps(req = 5, reward = 1) {
  $("#heroText").textContent = `${req} alışveriş yap, ${reward} ${reward > 1 ? "hediye" : "alışveriş"} bizden!`;
  const n = Math.min(req, 10);
  $("#heroSteps").innerHTML = Array.from({ length: n }, (_, i) => `<span class="${i < Math.ceil(n * 0.6) ? "on" : ""}">${i === n - 1 ? "🎁" : i + 1}</span>`).join("");
}
heroSteps();

/* ---------------- Giriş ---------------- */
$("#loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = e.submitter || $("#loginForm button[type=submit]");
  $("#loginErr").textContent = "";
  const email = $("#lEmail").value.trim(), pass = $("#lPass").value;
  if (!email || !pass) return ($("#loginErr").textContent = "E-posta ve şifre girin.");
  btn.classList.add("loading");
  try { await signInWithEmailAndPassword(auth, email, pass); }
  catch (err) { $("#loginErr").textContent = trError(err); }
  finally { btn.classList.remove("loading"); }
});

$("#forgotLink").addEventListener("click", async (e) => {
  e.preventDefault();
  const email = $("#lEmail").value.trim();
  if (!email) { $("#loginErr").textContent = "Önce e-posta adresinizi yazın."; $("#lEmail").focus(); return; }
  try {
    await sendPasswordResetEmail(auth, email);
    toast("Şifre sıfırlama bağlantısı e-postanıza gönderildi.", "success", 4500);
  } catch (err) { $("#loginErr").textContent = trError(err); }
});

/* ---------------- Kayıt ---------------- */
function customerDoc({ firstName, lastName, phone, email }) {
  return {
    firstName, lastName, phone, email,
    stamps: 0, totalPurchases: 0, rewardsEarned: 0, rewardsAvailable: 0, rewardsUsed: 0,
    createdAt: serverTimestamp(), createdBy: "self", redeemRequestedAt: null, lastPurchaseAt: null,
  };
}
async function writeProfile(uid, data) {
  const b = writeBatch(db);
  b.set(doc(db, "customers", uid), customerDoc(data));
  b.set(doc(db, "phones", data.phone), { uid });
  await b.commit();
}
const cleanName = (s) => s.trim().replace(/\s+/g, " ").slice(0, 50);

$("#registerForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = $("#regErr"); err.textContent = "";
  const firstName = cleanName($("#rFirst").value), lastName = cleanName($("#rLast").value);
  const phone = normalizePhone($("#rPhone").value), email = $("#rEmail").value.trim().toLowerCase();
  const p1 = $("#rPass").value, p2 = $("#rPass2").value;
  if (!firstName || !lastName) return (err.textContent = "Ad ve soyad zorunludur.");
  if (!phone) return (err.textContent = "Geçerli bir cep telefonu girin (05xx xxx xx xx).");
  if (!/^\S+@\S+\.\S+$/.test(email)) return (err.textContent = "Geçerli bir e-posta girin.");
  if (p1.length < 6) return (err.textContent = "Şifre en az 6 karakter olmalı.");
  if (p1 !== p2) return (err.textContent = "Şifreler eşleşmiyor.");
  if (!$("#rKvkk").checked) return (err.textContent = "Devam etmek için onay kutusunu işaretleyin.");

  const btn = $("#registerForm button[type=submit]");
  btn.classList.add("loading");
  registering = true;
  let cred = null;
  try {
    cred = await createUserWithEmailAndPassword(auth, email, p1);
    await writeProfile(cred.user.uid, { firstName, lastName, phone, email });
    registering = false;
    startCustomer(cred.user);
    toast("Kartınız oluşturuldu! İlk alışverişinizde damganızı alın.", "success", 4000);
  } catch (ex) {
    registering = false;
    if (cred && ex.code?.includes("permission-denied")) {
      // Profil yazılamadı (çoğunlukla telefon zaten kayıtlı) → yarım hesabı temizle
      try { await deleteUser(cred.user); } catch { await signOut(auth); }
      err.textContent = "Bu telefon numarası başka bir hesapta kayıtlı.";
    } else {
      err.textContent = trError(ex);
      if (cred) startCustomer(cred.user);
    }
  } finally { btn.classList.remove("loading"); }
});

/* ---------------- Profil tamamlama ---------------- */
$("#completeForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = $("#completeErr"); err.textContent = "";
  const firstName = cleanName($("#cFirst").value), lastName = cleanName($("#cLast").value);
  const phone = normalizePhone($("#cPhone").value);
  if (!firstName || !lastName) return (err.textContent = "Ad ve soyad zorunludur.");
  if (!phone) return (err.textContent = "Geçerli bir cep telefonu girin.");
  const btn = $("#completeForm button"); btn.classList.add("loading");
  try {
    await writeProfile(auth.currentUser.uid, { firstName, lastName, phone, email: auth.currentUser.email || "" });
  } catch (ex) {
    err.textContent = ex.code?.includes("permission-denied")
      ? "Kart oluşturulamadı. Telefon numarası başka hesapta kayıtlı olabilir ya da hesabınız mağaza tarafından kapatılmış olabilir."
      : trError(ex);
  } finally { btn.classList.remove("loading"); }
});

/* ---------------- Oturum ---------------- */
$("#logoutBtn").addEventListener("click", async () => {
  if (await confirmDialog({ title: "Çıkış yapılsın mı?", message: "Kartınıza tekrar giriş yaparak ulaşabilirsiniz.", okText: "Çıkış Yap" })) signOut(auth);
});

function stopAll() { unsubs.forEach((u) => u()); unsubs = []; customer = null; prev = null; qrMade = false; }

onAuthStateChanged(auth, async (user) => {
  stopAll();
  if (!user) { view("#authView"); bootDone(); return; }
  if (registering) return;
  // Yönetici mi?
  try {
    const a = await getDoc(doc(db, "admins", user.uid));
    if (a.exists()) { view("#adminNotice"); bootDone(); return; }
  } catch {}
  startCustomer(user);
});

function startCustomer(user) {
  stopAll();
  unsubs.push(onSnapshot(doc(db, "settings", "campaign"), (s) => {
    campaign = { ...DEFAULT_CAMPAIGN, ...(s.exists() ? s.data() : {}) };
    $("#brandName").textContent = campaign.storeName || "Sadakat Kartı";
    heroSteps(campaign.requiredPurchases, campaign.rewardCount);
    if (customer) renderAll(null);
  }, () => {}));

  unsubs.push(onSnapshot(doc(db, "customers", user.uid), (s) => {
    bootDone();
    if (!s.exists()) {
      customer = null;
      if (registering) return;
      view("#completeView");
      return;
    }
    const data = { id: s.id, ...s.data() };
    const old = customer;
    customer = data;
    view("#dashView");
    if (!qrMade) makeQr(user.uid);
    handleChange(old, data);
  }, (err) => { bootDone(); toast(trError(err), "error"); }));

  unsubs.push(onSnapshot(
    query(collection(db, "customers", user.uid, "transactions"), orderBy("createdAt", "desc"), limit(60)),
    (qs) => renderHistory(qs.docs.map((d) => ({ id: d.id, ...d.data() }))),
    () => {}
  ));
}

/* ---------------- Değişiklik algılama + animasyon ---------------- */
function handleChange(old, cur) {
  if (!old) { renderAll(null, true); return; }
  const earned = cur.rewardsEarned > old.rewardsEarned;
  const stampUp = cur.totalPurchases > old.totalPurchases;
  if (earned) {
    // Önce kartı tamamen dolu göster, son kutucuğu canlandır, sonra kutlama
    const req = campaign.requiredPurchases;
    renderAll({ stamps: req, animate: req - 1 });
    const gained = cur.rewardsEarned - old.rewardsEarned;
    setTimeout(() => celebrate(`${gained} HEDİYE KAZANILDI!`, `${req}/${req} tamamlandı. Hediyenizi kasada kullanabilirsiniz.`), 900);
    setTimeout(() => renderAll(null), 3200);
  } else if (stampUp) {
    renderAll({ animate: cur.stamps - 1 });
    toast(`Damga eklendi! ${cur.stamps}/${campaign.requiredPurchases}`, "orange");
    navigator.vibrate?.(40);
  } else {
    renderAll(null);
    if (old.rewardsUsed < cur.rewardsUsed) toast("Hediyeniz teslim edildi. Afiyet olsun! 🎁", "success", 4000);
    if (old.redeemRequestedAt && !cur.redeemRequestedAt && old.rewardsUsed === cur.rewardsUsed) toast("Hediye talebiniz kapatıldı.", "info");
  }
}

function renderAll(opt, initial = false) {
  const c = customer; if (!c) return;
  const req = campaign.requiredPurchases, rc = campaign.rewardCount;
  const stamps = opt?.stamps ?? Math.min(c.stamps, req);
  const left = Math.max(0, req - Math.min(c.stamps, req));
  const name = `${c.firstName} ${c.lastName}`;

  const h = new Date().getHours();
  $("#greetTime").textContent = h < 6 ? "İyi geceler" : h < 12 ? "Günaydın" : h < 18 ? "İyi günler" : "İyi akşamlar";
  $("#greetName").textContent = `Merhaba, ${c.firstName} 👋`;

  const front = $("#cardFront");
  renderCardFront(front, {
    storeName: campaign.storeName, name, code: shortCode(c.id), stamps, required: req,
    rewardCount: rc, rewardsAvailable: c.rewardsAvailable,
  }, opt?.animate ?? null);
  if (initial) $$(".stamp.filled", front).forEach((s, i) => { s.style.animation = `stampPop .7s var(--ease) ${0.15 + i * 0.12}s both`; });
  if (opt?.animate != null) { const cd = $("#card"); cd.classList.remove("flipped", "bump"); void cd.offsetWidth; cd.classList.add("bump"); }

  $("#cardBackCode").textContent = shortCode(c.id);
  $("#sTotal").textContent = c.totalPurchases;
  $("#sLeft").textContent = left;
  $("#sAvail").textContent = c.rewardsAvailable;
  $("#sUsed").textContent = c.rewardsUsed;
  $("#progressFill").style.width = `${(Math.min(c.stamps, req) / req) * 100}%`;
  $("#leftChip").textContent = left === 0 ? "Tamamlandı" : `${left} alışveriş kaldı`;
  $("#progressText").textContent = left === 0
    ? "Tebrikler! Hediye hakkınız tanımlandı."
    : `${req} alışverişte ${rc} hediye kazanırsınız. Şu an ${Math.min(c.stamps, req)}/${req}.`;

  $("#pName").textContent = name;
  $("#pPhone").textContent = formatPhone(c.phone);
  $("#pEmail").textContent = c.email || auth.currentUser?.email || "—";
  $("#pCode").textContent = shortCode(c.id);
  $("#pSince").textContent = fmtDate(c.createdAt);
  renderReward();
}

function renderReward() {
  const c = customer, el = $("#rewardArea");
  if (!c || c.rewardsAvailable <= 0) { el.innerHTML = ""; return; }
  const gift = `<div class="gift"><svg viewBox="0 0 24 24"><path d="M20 7h-2.2A3 3 0 0 0 12 3.8 3 3 0 0 0 6.2 7H4a1 1 0 0 0-1 1v3a1 1 0 0 0 1 1h1v8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-8h1a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1Z"/></svg></div>`;
  if (c.redeemRequestedAt) {
    el.innerHTML = `<div class="reward-box pending">${gift}
      <div style="flex:1"><b>Talebiniz onay bekliyor</b><div class="small muted">Kasadaki görevli onayladığında hediyeniz teslim edilecek. (${timeAgo(c.redeemRequestedAt)})</div></div>
      <button class="btn btn-ghost" id="cancelReq">İptal</button></div>`;
    $("#cancelReq").onclick = () => setRequest(false);
  } else {
    el.innerHTML = `<div class="reward-box">${gift}
      <div style="flex:1"><b>${c.rewardsAvailable} hediye hakkınız var!</b><div class="small muted">Kasada kullanmak için talep oluşturun.</div></div>
      <button class="btn btn-primary" id="reqBtn">Kullan</button></div>`;
    $("#reqBtn").onclick = () => setRequest(true);
  }
}

async function setRequest(on) {
  try {
    await updateDoc(doc(db, "customers", customer.id), { redeemRequestedAt: on ? serverTimestamp() : null });
    toast(on ? "Talebiniz kasaya iletildi. QR kodunuzu gösterin." : "Talep iptal edildi.", on ? "orange" : "info");
    if (on) openQr();
  } catch (e) { toast(trError(e), "error"); }
}

/* ---------------- Geçmiş ---------------- */
const ICONS = {
  purchase: `<svg viewBox="0 0 24 24"><path d="M7 7V6a5 5 0 0 1 10 0v1h3l1 14H3L4 7h3Zm2 0h6V6a3 3 0 0 0-6 0v1Z"/></svg>`,
  reward_redeemed: `<svg viewBox="0 0 24 24"><path d="M20 7h-2.2A3 3 0 0 0 12 3.8 3 3 0 0 0 6.2 7H4a1 1 0 0 0-1 1v3a1 1 0 0 0 1 1h1v8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-8h1a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1Z"/></svg>`,
  purchase_reverted: `<svg viewBox="0 0 24 24"><path d="M12.5 8A8.5 8.5 0 0 0 4.8 11L2 8v7h7l-2.8-2.8A6.5 6.5 0 0 1 18.4 15l1.9-.6A8.5 8.5 0 0 0 12.5 8Z"/></svg>`,
  redeem_rejected: `<svg viewBox="0 0 24 24"><path d="M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4l5.6 5.6L5 17.6 6.4 19l5.6-5.6 5.6 5.6 1.4-1.4-5.6-5.6z"/></svg>`,
};
function historyHtml(items) {
  if (!items.length) return `<div class="empty">Henüz kayıt yok. İlk alışverişinizde damganız burada görünecek.</div>`;
  return items.map((t) => `
    <div class="list-item ${t.reverted ? "reverted" : ""}">
      <div class="li-ico ${t.type}">${ICONS[t.type] || ICONS.purchase}</div>
      <div class="li-main"><div class="li-title">${esc(TX_LABEL[t.type] || t.type)}${t.rewardsGranted > 0 && !t.reverted ? ' <span class="chip chip-orange">🎁 Hediye</span>' : ""}</div>
        <div class="li-sub">${esc(txDescription(t))}</div></div>
      <div class="li-time">${fmtDateTime(t.createdAt)}</div>
    </div>`).join("");
}
function renderHistory(items) {
  $("#history").innerHTML = historyHtml(items);
  $("#histCount").textContent = `${items.length} kayıt`;
}

/* ---------------- QR ---------------- */
function qrInto(el, text, size) {
  el.innerHTML = "";
  if (!window.QRCode) { el.innerHTML = `<div class="mono small" style="color:#000;word-break:break-all">${esc(text)}</div>`; return; }
  new window.QRCode(el, { text, width: size, height: size, colorDark: "#15171a", colorLight: "#ffffff", correctLevel: window.QRCode.CorrectLevel.M });
}
function makeQr(uid) {
  const go = () => { qrInto($("#cardQr"), qrPayload(uid), 200); qrMade = true; };
  if (window.QRCode) go(); else window.addEventListener("load", go, { once: true });
}
function openQr() {
  qrInto($("#qrBig"), qrPayload(customer.id), 260);
  $("#qrBigCode").textContent = shortCode(customer.id);
  $("#qrModal").classList.add("open");
}
$("#showQrBtn").addEventListener("click", openQr);
$("#card").addEventListener("click", () => $("#card").classList.toggle("flipped"));

/* ---------------- Modallar ---------------- */
$$(".modal-overlay").forEach((m) => m.addEventListener("click", (e) => {
  if (e.target === m || e.target.closest("[data-close]")) m.classList.remove("open");
}));
document.addEventListener("keydown", (e) => { if (e.key === "Escape") $$(".modal-overlay.open").forEach((m) => m.classList.remove("open")); });

$("#pwBtn").addEventListener("click", () => { $("#pwForm").reset(); $("#pwErr").textContent = ""; $("#pwModal").classList.add("open"); });
$("#pwForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const o = $("#pwOld").value, n = $("#pwNew").value, err = $("#pwErr");
  if (n.length < 6) return (err.textContent = "Yeni şifre en az 6 karakter olmalı.");
  const btn = $("#pwForm button[type=submit]"); btn.classList.add("loading");
  try {
    const u = auth.currentUser;
    await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, o));
    await updatePassword(u, n);
    $("#pwModal").classList.remove("open");
    toast("Şifreniz güncellendi.", "success");
  } catch (ex) { err.textContent = trError(ex); }
  finally { btn.classList.remove("loading"); }
});
