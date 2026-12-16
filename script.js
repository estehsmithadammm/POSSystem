/* =========================================================
   POS ES TEH CAK ADAM SMITH v2
   - Multi Outlet + Multi Kasir
   - Role: kasir / gudang / admin / developer
   - Tanpa database (localStorage)
   ========================================================= */

// ===================== KONFIGURASI =====================
const APP_CONFIG = {
  namaAplikasi: "Es Teh Cak Adam Smith",
  logo: "logo.png",
    password: {
    gudang: "gudang123",
    admin: "admin123",
    developer: "developer123",
    kasir: {
      "Outlet 1|Kasir 1": "kasir11",
      "Outlet 1|Kasir 2": "kasir12",
      "Outlet 2|Kasir 1": "kasir21",
      "Outlet 2|Kasir 2": "kasir22",
      "Outlet 3|Kasir 1": "kasir31",
      "Outlet 3|Kasir 2": "kasir32",
      "Outlet 4|Kasir 1": "kasir41",
      "Outlet 4|Kasir 2": "kasir42",
      "Outlet 5|Kasir 1": "kasir51",
      "Outlet 5|Kasir 2": "kasir52",
    },
  },
  harga: {
    esteh: 4000,
    matcha: 10000,
    taro: 10000,
    coklat: 10000,
    esbatu: 2000,
    gelas18: 1000,
    gelas22: 1000,
    sedotan: 500,
    plastik: 500,
  },
   outlets: ["Outlet 1", "Outlet 2", "Outlet 3", "Outlet 4", "Outlet 5"],
  kasirList: ["Kasir 1", "Kasir 2"],
};

// ===================== STORAGE KEYS =====================
const KEY = {
  security: "pos_security",
  session: "pos_session",
  config: "pos_config",
  kasirHarian: "pos_kasir_harian",
  gudangStok: "pos_gudang_stok",
  gudangFoto: "pos_gudang_foto",
  laporanKeuangan: "laporanToko",
  laporanKeuanganHistory: "pos_lk_history",
  absenHarian: "pos_absen_harian",
  gudangList: "pos_gudang_list",   // ← BARU
  gudangPass: "pos_gudang_pass",   // ← BARU
  outletMap:  "pos_outlet_map",    // ← BARU
  penjualanHistory: "pos_penjualan_history", 
};

// ===================== STATE =====================
let session = null;       // { role, nama, outlet, kasir, key }
let currentPage = null;

let loginAttempt = { count: 0, blockedUntil: 0 };
const MAX_ATTEMPT = 5;
const BLOCK_MS = 30 * 1000; // 30 detik
const SESSION_TIMEOUT_MS = 8 * 60 * 60 * 1000; // 8 jam

// ===================== HELPER =====================
const $ = (id) => document.getElementById(id);
const angka = (v) => { const n = parseFloat(v); return isNaN(n) ? 0 : n; };
const rupiah = (n) => "Rp " + Math.round(n).toLocaleString("id-ID");
const todayStr = () => new Date().toISOString().slice(0, 10);
const tanggalIndo = (d = new Date()) =>
  d.toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const timestampIndo = () =>
  new Date().toLocaleString("id-ID", { day: "2-digit", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });

// ===== VERSI FIRESTORE (ASYNC) ====

function simpanJSON(key, val) {
  // 1. Simpan LOKAL dulu (sinkron) — biar semua kode lama tetap jalan
  try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { console.warn("Gagal simpan lokal", e); }

  // 2. Fire-and-forget upload ke Firestore (async di background)
  if (window.FB_READY) {
    const { db, doc, setDoc } = window.FB;
    setDoc(doc(db, "pos", key), { data: val, updatedAt: Date.now() })
      .catch(err => console.error("Gagal upload Firestore:", key, err));
  }
}

function muatJSON(key, def = null) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : def;
  } catch (e) { return def; }
}

// ===== PULL SEMUA DATA DARI FIRESTORE → localStorage =====
async function pullAllFromFirestore() {
  if (!window.FB_READY) {
    console.warn("Firebase belum siap, pakai data lokal saja.");
    return;
  }

  const { db, collection, getDocs } = window.FB;
  try {
    const snap = await getDocs(collection(db, "pos"));
    const keysDariFirestore = new Set();
    let count = 0;

    snap.forEach(docSnap => {
      const key = docSnap.id;
      const data = docSnap.data();
      if (data && data.data !== undefined) {
        keysDariFirestore.add(key);
        try {
          localStorage.setItem(key, JSON.stringify(data.data));
          count++;
        } catch (e) { console.warn("Gagal cache", key, e); }
      }
    });

    // Hapus key lokal yang TIDAK ADA di Firestore (dokumen sudah di-reset/dihapus)
    // TAPI jangan hapus key kasir saat user sedang di halaman Penjualan (tengah input)
    Object.values(KEY).forEach(k => {
      if (keysDariFirestore.has(k)) return;
      if (currentPage === "penjualan" && k === KEY.kasirHarian) return;
      try { localStorage.removeItem(k); } catch (e) {}
    });

    console.log(`✅ Sinkron dari Firestore: ${count} dokumen`);
  } catch (e) {
    console.error("Gagal pull dari Firestore:", e);
  }
}

// ===== PUSH SEMUA localStorage → FIRESTORE (untuk migrasi awal) =====
async function pushAllToFirestore() {
  if (!window.FB_READY) return;
  const { db, doc, setDoc } = window.FB;
  let count = 0;
  for (const k of Object.values(KEY)) {
    const raw = localStorage.getItem(k);
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw);
      await setDoc(doc(db, "pos", k), { data: parsed, updatedAt: Date.now() });
      count++;
    } catch (e) { console.warn("Gagal push", k, e); }
  }
  console.log(`Migrasi: ${count} key diupload ke Firestore`);
  return count;
}

// ===== HAPUS KEY DI FIRESTORE + localStorage =====
async function hapusKeyDiFirestore(key) {
  // 1. Hapus di localStorage
  try {
    localStorage.removeItem(key);
    console.log("localStorage dihapus:", key);
  } catch (e) { console.warn(e); }

  // 2. Hapus di Firestore (biar tidak "balik" saat login ulang / refresh)
  if (window.FB_READY) {
    try {
      const { db, doc, deleteDoc } = window.FB;
      await deleteDoc(doc(db, "pos", key));
      console.log("Firestore dihapus:", key);
    } catch (e) {
      console.warn("Gagal hapus Firestore:", key, e);
      alert(`Gagal hapus ${key} dari Firestore.\nError: ${e.message}`);
    }
  } else {
    console.warn("Firebase belum siap — data mungkin muncul lagi setelah refresh");
  }
}

// ===== SIMPAN SNAPSHOT PENJUALAN KE ARSIP ADMIN (permanen) =====
function simpanSnapshotKeAdmin(data, keySesi, totalPendapatan) {
  try {
    const history = muatJSON(KEY.penjualanHistory, {});
    // Deep copy supaya tidak berbagi referensi dengan data sesi yang akan di-reset
    const snap = JSON.parse(JSON.stringify(data));
    snap.totalPendapatan = totalPendapatan;
    snap.dicetakPada = timestampIndo();
    history[keySesi] = snap;
    simpanJSON(KEY.penjualanHistory, history);
    console.log("Snapshot ke arsip admin:", keySesi, "| Total:", rupiah(totalPendapatan));
  } catch (e) {
    console.warn("Gagal simpan snapshot admin:", e);
  }
}

// ===== MANAGEMENT OUTLET & GUDANG =====
function getOutlets() {
  const cfg = muatJSON(KEY.config, null);
  if (cfg && Array.isArray(cfg.outlets) && cfg.outlets.length) return cfg.outlets;
  return [...APP_CONFIG.outlets];
}
function setOutlets(arr) {
  const cfg = muatJSON(KEY.config, null) || {
    namaAplikasi: APP_CONFIG.namaAplikasi,
    logo: APP_CONFIG.logo,
  };
  cfg.outlets = arr;
  simpanJSON(KEY.config, cfg);
  APP_CONFIG.outlets = arr;
}
function getKasirList() {
  const cfg = muatJSON(KEY.config, null);
  if (cfg && Array.isArray(cfg.kasirList) && cfg.kasirList.length) return cfg.kasirList;
  return [...APP_CONFIG.kasirList];
}
function getGudangList() {
  const list = muatJSON(KEY.gudangList, null);
  if (Array.isArray(list) && list.length) return list;
  return ["Gudang 1"];
}
function setGudangList(arr) { simpanJSON(KEY.gudangList, arr); }
function getGudangPassMap() {
  const m = muatJSON(KEY.gudangPass, null);
  if (m && typeof m === "object") return m;
  return { "Gudang 1": APP_CONFIG.password.gudang };
}
function setGudangPass(gudang, pass) {
  const m = getGudangPassMap();
  m[gudang] = pass;
  simpanJSON(KEY.gudangPass, m);
}
function hapusGudangPass(gudang) {
  const m = getGudangPassMap();
  delete m[gudang];
  simpanJSON(KEY.gudangPass, m);
}
function getOutletMap() {
  const m = muatJSON(KEY.outletMap, null);
  if (m && typeof m === "object") return m;
  return {};
}
function setOutletGudang(outlet, gudang) {
  const m = getOutletMap();
  m[outlet] = gudang;
  simpanJSON(KEY.outletMap, m);
}
function getGudangUntukOutlet(outlet) {
  const m = getOutletMap();
  return m[outlet] || getGudangList()[0] || "Gudang 1";
}

// Key unik per sesi kasir: "outlet|kasir|tanggal"
function buatKeySesi(outlet, kasir, tgl = todayStr()) {
  return `${outlet}|${kasir}|${tgl}`;
}

// ===== SECURITY =====
function hashSederhana(str) {
  // SHA-256 via Web Crypto (async) fallback hash sederhana
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = ((h << 5) - h) + str.charCodeAt(i);
    h |= 0;
  }
  return "h" + Math.abs(h).toString(36);
}

function loadSecurity() {
  return muatJSON(KEY.security, { lastActivity: Date.now(), blockedUntil: 0, count: 0 });
}
function saveSecurity(sec) { simpanJSON(KEY.security, sec); }

function cekLockout() {
  const sec = loadSecurity();
  if (sec.blockedUntil && Date.now() < sec.blockedUntil) {
    return Math.ceil((sec.blockedUntil - Date.now()) / 1000);
  }
  return 0;
}
function tambahGagal() {
  const sec = loadSecurity();
  sec.count = (sec.count || 0) + 1;
  if (sec.count >= MAX_ATTEMPT) {
    sec.blockedUntil = Date.now() + BLOCK_MS;
    sec.count = 0;
  }
  saveSecurity(sec);
  return sec;
}
function resetGagal() {
  const sec = loadSecurity();
  sec.count = 0; sec.blockedUntil = 0;
  saveSecurity(sec);
}
function touchActivity() {
  const sec = loadSecurity();
  sec.lastActivity = Date.now();
  saveSecurity(sec);
}
function cekSessionExpired() {
  const sec = loadSecurity();
  if (!sec.lastActivity) return false;
  return (Date.now() - sec.lastActivity) > SESSION_TIMEOUT_MS;
}

function refreshLoginDropdowns() {
  const selOutlet = $("loginOutlet");
  if (selOutlet) selOutlet.innerHTML = getOutlets().map(o => `<option value="${o}">${o}</option>`).join("");
  const selKasir = $("loginKasir");
  if (selKasir) selKasir.innerHTML = getKasirList().map(k => `<option value="${k}">${k}</option>`).join("");
  const selGudang = $("loginGudang");
  if (selGudang) selGudang.innerHTML = getGudangList().map(g => `<option value="${g}">${g}</option>`).join("");
  // Re-apply nama app + logo
  const cfg = muatJSON(KEY.config, null);
  if (cfg) {
    if (cfg.namaAplikasi) $("loginAppName").textContent = cfg.namaAplikasi;
    if (cfg.logo) $("loginLogo").src = cfg.logo;
  }
}

// ===== PASSWORD KASIR =====
function getPasswordMap() {
  const cfg = muatJSON(KEY.config, null);
  return (cfg && cfg.password) ? cfg.password : APP_CONFIG.password;
}
function setKasirPassword(outlet, kasir, pass) {
  const cfg = muatJSON(KEY.config, null) || {
    namaAplikasi: APP_CONFIG.namaAplikasi,
    logo: APP_CONFIG.logo,
    password: { ...APP_CONFIG.password },
  };
  if (!cfg.password) cfg.password = { ...APP_CONFIG.password };
  if (typeof cfg.password.kasir !== "object" || !cfg.password.kasir) {
    cfg.password.kasir = { ...APP_CONFIG.password.kasir };
  }
  cfg.password.kasir[`${outlet}|${kasir}`] = pass;
  simpanJSON(KEY.config, cfg);
}
function hapusKasirPassword(outlet, kasir) {
  const cfg = muatJSON(KEY.config, null);
  if (!cfg || !cfg.password || !cfg.password.kasir) return;
  delete cfg.password.kasir[`${outlet}|${kasir}`];
  simpanJSON(KEY.config, cfg);
}

// ===== SET PASSWORD ROLE (gudang/admin/developer) =====
function setRolePassword(role, pass) {
  const cfg = muatJSON(KEY.config, null) || {
    namaAplikasi: APP_CONFIG.namaAplikasi,
    logo: APP_CONFIG.logo,
    password: JSON.parse(JSON.stringify(APP_CONFIG.password)),
  };
  if (!cfg.password) cfg.password = JSON.parse(JSON.stringify(APP_CONFIG.password));
  cfg.password[role] = pass;
  simpanJSON(KEY.config, cfg);
}
function hapusRolePassword(role) {
  const cfg = muatJSON(KEY.config, null);
  if (!cfg || !cfg.password) return;
  // Kembalikan ke default (bukan benar-benar kosong agar login tetap jalan)
  const def = APP_CONFIG.password[role];
  if (def) {
    cfg.password[role] = def;
    simpanJSON(KEY.config, cfg);
  }
}

// ===== LUPA PASSWORD =====
function initLupaPassword() {
  const btnLupa = $("btnLupaPass");
  const panel = $("lupaPassPanel");
  if (!btnLupa || !panel) return;

  btnLupa.addEventListener("click", () => {
    panel.style.display = panel.style.display === "block" ? "none" : "block";
    $("lupaPassError").textContent = "";
    $("lupaPassSuccess").textContent = "";
    $("lupaPassLama").value = "";
    $("lupaPassBaru").value = "";
    $("lupaPassKonfirmasi").value = "";
  });

  $("btnBatalLupaPass").addEventListener("click", () => {
    panel.style.display = "none";
  });

  $("btnKirimLupaPass").addEventListener("click", () => {
    const role = $("loginRole").value;
    const lama = $("lupaPassLama").value.trim();
    const baru = $("lupaPassBaru").value.trim();
    const konf = $("lupaPassKonfirmasi").value.trim();
    const err = $("lupaPassError");
    const ok = $("lupaPassSuccess");
    err.textContent = ""; ok.textContent = "";

    if (!role) { err.textContent = "Pilih role di atas terlebih dahulu."; return; }
    if (!lama || !baru || !konf) { err.textContent = "Semua field wajib diisi."; return; }
    if (baru.length < 4) { err.textContent = "Password baru minimal 4 karakter."; return; }
    if (baru !== konf) { err.textContent = "Konfirmasi password tidak cocok."; return; }

    const pm = getPasswordMap();

    if (role === "kasir") {
      const outlet = $("loginOutlet").value;
      const kasir = $("loginKasir").value;
      const key = `${outlet}|${kasir}`;
      const pwdLama = pm.kasir && pm.kasir[key];
      if (!pwdLama) { err.textContent = `Password untuk ${outlet} · ${kasir} belum diatur.`; return; }
      if (lama !== pwdLama) { err.textContent = "Password lama salah."; return; }
      setKasirPassword(outlet, kasir, baru);
      ok.textContent = `✅ Password ${outlet} · ${kasir} berhasil diganti.`;
    } else {
      const pwdLama = pm[role];
      if (!pwdLama) { err.textContent = "Password role belum diatur."; return; }
      if (lama !== pwdLama) { err.textContent = "Password lama salah."; return; }
      setRolePassword(role, baru);
      ok.textContent = `✅ Password ${role} berhasil diganti.`;
    }

    // Bersihkan field
    $("lupaPassLama").value = "";
    $("lupaPassBaru").value = "";
    $("lupaPassKonfirmasi").value = "";
  });
}

// ===== TOGGLE PASSWORD LOGIN =====
function initToggleLoginPass() {
  const btn = $("btnToggleLoginPass");
  const inp = $("loginPassword");
  if (!btn || !inp) return;
  btn.addEventListener("click", () => {
    const isPass = inp.type === "password";
    inp.type = isPass ? "text" : "password";
    btn.classList.toggle("active", isPass);
    btn.textContent = isPass ? "🙈" : "👁️";
  });
}

// ===== LOCALSTORAGE SIZE =====
function getLocalStorageSize() {
  let total = 0;
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    total += (localStorage.getItem(k) || "").length + k.length;
  }
  return total; // bytes (UTF-16 approx 2x)
}
function formatBytes(b) {
  if (b < 1024) return b + " B";
  if (b < 1024 * 1024) return (b / 1024).toFixed(1) + " KB";
  return (b / (1024 * 1024)).toFixed(2) + " MB";
}

// ===================== LOGIN =====================
function initLogin() {
  const cfg = muatJSON(KEY.config, null);
  if (cfg) {
    if (cfg.namaAplikasi) $("loginAppName").textContent = cfg.namaAplikasi;
    if (cfg.logo) $("loginLogo").src = cfg.logo;
  }

  // Tampilkan outlet + kasir jika role = kasir
  $("loginRole").addEventListener("change", (e) => {
    const isKasir = e.target.value === "kasir";
    $("loginOutletWrap").style.display = isKasir ? "block" : "none";
    $("loginKasirWrap").style.display = isKasir ? "block" : "none";
  });

  $("btnLogin").addEventListener("click", cobaLogin);
  $("loginPassword").addEventListener("keydown", (e) => {
    if (e.key === "Enter") cobaLogin();
  });

  // Fitur baru
  initToggleLoginPass();
  initLupaPassword();
  refreshLoginDropdowns();
}

function cobaLogin() {
  const role = $("loginRole").value;
  const pass = $("loginPassword").value.trim();
  const err = $("loginError");
  err.textContent = "";

  // Cek lockout
  const sisaBlok = cekLockout();
  if (sisaBlok > 0) {
    err.textContent = `Terlalu banyak percobaan. Coba lagi dalam ${sisaBlok} detik.`;
    return;
  }

  if (!role) { err.textContent = "Pilih role terlebih dahulu."; return; }

  const passMap = getPasswordMap();
  let valid = false;
  let outlet = null, kasir = null;

  if (role === "kasir") {
    outlet = $("loginOutlet").value;
    kasir = $("loginKasir").value;
    const key = `${outlet}|${kasir}`;
    const pwdKasir = (passMap.kasir && passMap.kasir[key]) ? passMap.kasir[key] : null;
    if (!pwdKasir) {
      err.textContent = `Password untuk ${outlet} · ${kasir} belum diatur. Hubungi Developer.`;
      return;
    }
    valid = pass === pwdKasir;
  } else {
    valid = pass === passMap[role];
  }

  if (!valid) {
    const sec = tambahGagal();
    const sisa = MAX_ATTEMPT - (sec.count || 0);
    if (sisa > 0) {
      err.textContent = `Password salah. Sisa percobaan: ${sisa}`;
    } else {
      err.textContent = `Terblokir ${Math.round(BLOCK_MS / 1000)} detik.`;
    }
    return;
  }

  resetGagal();
  touchActivity();

  if (role === "kasir") {
    session = { role, nama: kasir, outlet, kasir };
  } else {
    session = { role, nama: role.charAt(0).toUpperCase() + role.slice(1) };
  }

  simpanJSON(KEY.session, session);
  bukaApp();
}

function logout() {
  localStorage.removeItem(KEY.session);
  session = null;
  $("appPage").style.display = "none";
  $("loginPage").style.display = "flex";
  $("loginPassword").value = "";
  $("loginError").textContent = "";
  $("loginOutletWrap").style.display = "none";
  $("loginKasirWrap").style.display = "none";
}

// ===================== NAVIGASI =====================
const MENU = {
  kasir: [
    { id: "absen", label: "Absensi" },
    { id: "penjualan", label: "Penjualan" },
    { id: "laporan-kasir", label: "Cetak Laporan" },
  ],
  gudang: [
    { id: "stok-gudang", label: "Stok Gudang" },
    { id: "laporan-keuangan", label: "Laporan Keuangan" },
  ],
  admin: [
    { id: "dashboard-admin", label: "Grafik Penjualan" },
    { id: "dashboard-keuangan", label: "Grafik Keuangan" },
    { id: "history-penjualan", label: "History Penjualan" },
  ],
  developer: [
    { id: "dev-config", label: "⚙️ Kustomisasi Aplikasi" },
    { id: "dev-reset", label: "🗑️ Reset Data" },
  ],
};

function bukaApp() {
  $("loginPage").style.display = "none";
  $("appPage").style.display = "flex";

  const cfg = muatJSON(KEY.config, null);
  const appName = (cfg && cfg.namaAplikasi) || APP_CONFIG.namaAplikasi;
  const logo = (cfg && cfg.logo) || APP_CONFIG.logo;

  $("sidebarAppName").textContent = appName;
  $("sidebarRoleLabel").textContent = session.role + (session.outlet ? ` · ${session.outlet}` : "");
  document.querySelector(".sidebar-logo").src = logo;
  $("headerDate").textContent = tanggalIndo();

  renderSidebar();
  const menus = MENU[session.role];
  if (menus && menus.length) bukaHalaman(menus[0].id);
}

function renderSidebar() {
  const nav = $("sidebarNav");
  nav.innerHTML = "";
  const menus = MENU[session.role] || [];
  menus.forEach((m) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "nav-item" + (currentPage === m.id ? " active" : "");
    btn.textContent = m.label;
    btn.addEventListener("click", () => bukaHalaman(m.id));
    nav.appendChild(btn);
  });
}

function bukaHalaman(id) {
  currentPage = id;
  renderSidebar();
  const content = $("contentArea");
  content.innerHTML = "";
  $("pageTitle").textContent = (MENU[session.role].find(m => m.id === id) || {}).label || "Dashboard";

  const renderer = {
    "absen": renderAbsen,
    "penjualan": renderPenjualan,
    "laporan-kasir": renderLaporanKasir,
    "stok-gudang": renderStokGudang,
    "laporan-keuangan": renderLaporanKeuangan,
    "dashboard-admin": renderDashboardAdmin,
    "dashboard-keuangan": renderDashboardKeuangan,
    "history-penjualan": renderHistoryPenjualan,
    "dev-config": renderDevConfig,
    "dev-reset": renderDevReset,
  }[id];

  if (renderer) renderer(content);
}

// ===================== ABSEN KASIR — KAMERA LANGSUNG (getUserMedia) =====================
let absenStream = null; // global state untuk kamera aktif

function renderAbsen(container) {
  const outlet = session.outlet;
  const kasir = session.kasir;
  const keySesi = buatKeySesi(outlet, kasir);

  container.innerHTML = `
    <div class="session-badge">📌 ${outlet} · ${kasir} · ${tanggalIndo()}</div>
    <div class="card">
      <h2>Absen Masuk Kasir</h2>
      <p style="font-size:0.85rem; color:#64748b; margin-bottom:12px;">
        Kamera belakang aktif secara otomatis. Tekan <b>Ambil Foto</b> untuk mengambil foto absen. 
        Tekan <b> Balik Kamera </b> untuk balik kamera. Timestamp otomatis ada pada foto saat dicetak nanti.
      </p>

      <!-- Video preview (kamera langsung) -->
      <div id="absenCameraWrap" style="position:relative; background:#000; border-radius:12px; overflow:hidden; aspect-ratio:4/3;">
        <video id="absenVideo" autoplay playsinline muted
               style="width:100%; height:100%; object-fit:cover; display:block;"></video>
        <canvas id="absenCanvas" style="display:none;"></canvas>
        <div id="absenCamLoading"
             style="position:absolute; inset:0; display:flex; align-items:center; justify-content:center;
                    color:#fff; font-size:0.9rem; background:rgba(0,0,0,0.7);">
          Menunggu izin kamera...
        </div>
      </div>

      <!-- Tombol aksi kamera -->
      <div id="absenCamActions" style="display:none; gap:8px; margin-top:12px;">
        <button type="button" id="btnJepretAbsen" class="btn-tambah-qris" style="flex:2;">Ambil Foto</button>
        <button type="button" id="btnGantiKamera" class="btn-reset" style="flex:1;">Balik Kamera</button>
      </div>

      <!-- Preview hasil jepretan -->
      <div id="absenPreviewWrap" style="display:none; margin-top:12px; text-align:center;">
        <img id="absenPreviewImg" class="absen-preview" alt="Preview Absen">
        <div id="absenPreviewTime" style="font-size:0.85rem; font-weight:600; color:var(--hijau-tua); margin-top:6px;"></div>
        <div style="display:flex; gap:8px; margin-top:10px;">
          <button type="button" id="btnSimpanAbsen" class="btn-tambah-qris" style="flex:1;">Simpan Absen</button>
          <button type="button" id="btnUlangiAbsen" class="btn-reset" style="flex:1;">Ulangi</button>
        </div>
      </div>

      <!-- Hasil absen tersimpan -->
      <div id="absenResult" class="absen-box" style="margin-top:14px;"></div>
    </div>
  `;

  // Tampilkan hasil absen tersimpan (jika ada)
  const absenData = muatJSON(KEY.absenHarian, {});
  if (absenData[keySesi]) {
    $("absenResult").innerHTML = `
      <img src="${absenData[keySesi].foto}" class="absen-preview" alt="Absen">
      <p class="absen-status ok">Absen tersimpan pada ${absenData[keySesi].waktu}</p>
    `;
  }

  // ===== STATE =====
  let tempFotoOriginal = null;
  let tempWaktu = null;
  let currentFacingMode = "environment"; // belakang dulu

  const video = $("absenVideo");
  const canvas = $("absenCanvas");
  const camLoading = $("absenCamLoading");
  const camActions = $("absenCamActions");
  const previewWrap = $("absenPreviewWrap");

  // ===== 1. Nyalakan kamera =====
  async function nyalakanKamera(facingMode = "environment") {
    try {
      // Matikan kamera lama kalau ada
      if (absenStream) {
        absenStream.getTracks().forEach(t => t.stop());
        absenStream = null;
      }
      camLoading.style.display = "flex";
      camLoading.textContent = "Membuka kamera...";

      // Cek dukungan getUserMedia
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        camLoading.textContent = "Browser tidak mendukung kamera langsung. Gunakan browser modern (Chrome/Safari).";
        return;
      }

      // Request kamera
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: facingMode,
          width: { ideal: 1280 },
          height: { ideal: 960 },
        },
        audio: false,
      });

      absenStream = stream;
      video.srcObject = stream;
      video.setAttribute("playsinline", "true");
      video.muted = true;

      await new Promise((resolve) => {
        video.onloadedmetadata = () => {
          video.play().then(resolve).catch(resolve);
        };
      });

      camLoading.style.display = "none";
      camActions.style.display = "flex";
      currentFacingMode = facingMode;
    } catch (err) {
      console.error("Gagal buka kamera:", err);
      let msg = "❌ Gagal membuka kamera: " + err.message;
      if (err.name === "NotAllowedError") msg = "❌ Izin kamera ditolak. Izinkan di pengaturan browser.";
      else if (err.name === "NotFoundError") msg = "❌ Kamera tidak ditemukan di device ini.";
      else if (err.name === "NotReadableError") msg = "❌ Kamera sedang dipakai aplikasi lain.";
      camLoading.textContent = msg;
      camLoading.style.display = "flex";
    }
  }

  // ===== 2. Ambil gambar dari video =====
  function jepretKamera() {
    if (!video.videoWidth || !video.videoHeight) {
      alert("Kamera belum siap. Tunggu sebentar.");
      return;
    }

    // Ukuran maksimum 800px (agar gambar < 200KB, aman Firestore)
    const MAX_W = 800;
    let w = video.videoWidth;
    let h = video.videoHeight;
    if (w > MAX_W) { h = Math.round(h * MAX_W / w); w = MAX_W; }

    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(video, 0, 0, w, h);

    tempFotoOriginal = canvas.toDataURL("image/jpeg", 0.75); // kualitas 75% → kecil
    tempWaktu = timestampIndo();

    previewWrap.style.display = "block";
    $("absenPreviewImg").src = tempFotoOriginal;
    $("absenPreviewTime").textContent = "🕒 Waktu Jepret: " + tempWaktu;

    // Matikan kamera sementara agar hemat baterai
    if (absenStream) {
      absenStream.getTracks().forEach(t => t.stop());
      absenStream = null;
    }
  }

  // ===== 3. Simpan (burn timestamp + simpan) =====
  function simpanAbsen() {
    if (!tempFotoOriginal) return;

    burnTimestampKeGambar(tempFotoOriginal, tempWaktu, `${outlet} · ${kasir}`)
      .then((finalDataUrl) => {
        // Cek ukuran hasil burn — harus < 900KB agar aman Firestore
        const ukuranByte = Math.round(finalDataUrl.length * 0.75);
        if (ukuranByte > 900 * 1024) {
          console.warn("Gambar terlalu besar:", ukuranByte, "byte. Kompres lagi...");
        }

        const data = muatJSON(KEY.absenHarian, {});
        data[keySesi] = {
          foto: finalDataUrl,
          waktu: tempWaktu,
          outlet,
          kasir,
        };
        simpanJSON(KEY.absenHarian, data);

        $("absenResult").innerHTML = `
          <img src="${finalDataUrl}" class="absen-preview" alt="Absen">
          <p class="absen-status ok">✅ Absen tersimpan pada ${tempWaktu}</p>
        `;

        previewWrap.style.display = "none";
        tempFotoOriginal = null;
        tempWaktu = null;

        alert("✅ Absen berhasil disimpan!");

        // Nyalakan kamera lagi (siap kalau mau foto ulang)
        nyalakanKamera(currentFacingMode);
      })
      .catch((err) => {
        console.error("Gagal burn timestamp:", err);
        alert("Gagal memproses gambar absen. Coba lagi.");
      });
  }

  // ===== 4. Event handlers =====
  $("btnJepretAbsen").addEventListener("click", jepretKamera);
  $("btnSimpanAbsen").addEventListener("click", simpanAbsen);

  $("btnUlangiAbsen").addEventListener("click", () => {
    tempFotoOriginal = null;
    tempWaktu = null;
    previewWrap.style.display = "none";
    nyalakanKamera(currentFacingMode);
  });

  $("btnGantiKamera").addEventListener("click", () => {
    const nextMode = currentFacingMode === "environment" ? "user" : "environment";
    nyalakanKamera(nextMode);
  });

  // ===== 5. Start kamera =====
  nyalakanKamera("environment");
}

// ===== Helper: burn timestamp ke gambar (sudah ada, pertahankan) =====
function burnTimestampKeGambar(dataUrl, timestamp, label) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");

      const MAX_W = 800; // ← KECIL: 800px biar file < 200KB (aman Firestore 1MB)
      let w = img.width, h = img.height;
      if (w > MAX_W) { h = Math.round(h * MAX_W / w); w = MAX_W; }
      canvas.width = w;
      canvas.height = h;
      ctx.drawImage(img, 0, 0, w, h);

      const boxH = Math.max(40, Math.round(h * 0.14));
      ctx.fillStyle = "rgba(0, 0, 0, 0.65)";
      ctx.fillRect(0, h - boxH, w, boxH);
      ctx.fillStyle = "#10b981";
      ctx.fillRect(0, h - boxH, w, 4);

      const pad = Math.round(w * 0.025);
      const fsLabel = Math.max(10, Math.round(w * 0.032));
      const fsTime = Math.max(12, Math.round(w * 0.040));

      ctx.fillStyle = "#ecfdf5";
      ctx.font = `600 ${fsLabel}px system-ui, sans-serif`;
      ctx.textBaseline = "top";
      ctx.fillText(label || "", pad, h - boxH + pad * 0.7);

      ctx.fillStyle = "#ffffff";
      ctx.font = `700 ${fsTime}px system-ui, sans-serif`;
      ctx.fillText(timestamp, pad, h - boxH + pad * 0.7 + fsLabel + 4);

      ctx.fillStyle = "rgba(255,255,255,0.85)";
      ctx.font = `700 ${Math.max(8, Math.round(w * 0.025))}px system-ui, sans-serif`;
      ctx.textAlign = "right";
      ctx.fillText("ABSEN KASIR", w - pad, h - boxH + pad * 0.7);

      try {
        resolve(canvas.toDataURL("image/jpeg", 0.75)); // ← 75% (bukan 82) — file lebih kecil
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = reject;
    img.src = dataUrl;
  });
}

// ===================== PENJUALAN (KASIR) =====================
function getKasirSesi() {
  const all = muatJSON(KEY.kasirHarian, {});
  const keySesi = buatKeySesi(session.outlet, session.kasir);
  if (!all[keySesi]) {
    all[keySesi] = {
      outlet: session.outlet,
      kasir: session.kasir,
      tanggal: todayStr(),
      // Uang Awal (baru)
      uangAwal: 0,
      // Stok Gula (baru)
      stokGula: "",
      satuanGula: "Jerigen",
      sisaGulaAkhir: "",
      // Stok awal (dikembalikan dari kode lama)
      stokGelas18: "", stokGelas22: "",
      stokMatcha: "", stokTaro: "", stokCoklat: "",
      // Penjualan
      qtyEsteh: 0, qtyMatcha: 0, qtyTaro: 0, qtyCoklat: 0,
      // Buang
      buangEsteh: 0, buangMatcha: 0, buangTaro: 0, buangCoklat: 0,
      buangGelas18: 0, buangGelas22: 0,
      // Lain-lain
      riwayatLain: [],
      // QRIS
      qrisData: [], pakaiQris: false,
      // Uang
      uangKertas: 0, uangKoin: 0,
      // Sisa es teh
      stokEstehAkhir: "", satuanEsteh: "Jerigen",
    };
  }
  return { all, data: all[keySesi], keySesi };
}
function saveKasirSesi(all) { simpanJSON(KEY.kasirHarian, all); }

function renderPenjualan(container) {
  const { data } = getKasirSesi();
  const H = APP_CONFIG.harga;

  container.innerHTML = `
    <div class="session-badge">📌 ${session.outlet} · ${session.kasir} · ${tanggalIndo()}</div>

        <!-- UANG AWAL -->
    <div class="card">
      <h2>Uang Kembalian</h2>
      <label>Saldo Sebelum Penjualan</label>
      <input type="number" id="uangAwal" min="0" step="any" value="${data.uangAwal || 0}">
      <p style="font-size:0.78rem; color:#64748b; margin-top:8px;">
        Uang awal akan ditambahkan ke pendapatan hari ini → masuk ke <b>Total Uang</b>.
      </p>
    </div>

    <!-- STOK AWAL (DIKEMBALIKAN) -->
    <div class="card">
      <h2>Stok Awal Outlet</h2>
      <p style="font-size:0.8rem; color:#64748b; margin-bottom:10px;">
        Isi stok bahan awal hari ini di outlet ${session.outlet}.
      </p>
      <div class="stok-awal-grid">
        <div><label>Gelas 18oz Awal</label><input type="number" id="stokGelas18" min="0" value="${data.stokGelas18 || ""}"></div>
        <div><label>Gelas 22oz Awal</label><input type="number" id="stokGelas22" min="0" value="${data.stokGelas22 || ""}"></div>
        <div><label>Serbuk Matcha</label><input type="number" id="stokMatcha" min="0" value="${data.stokMatcha || ""}"></div>
        <div><label>Serbuk Taro</label><input type="number" id="stokTaro" min="0" value="${data.stokTaro || ""}"></div>
        <div><label>Serbuk Coklat</label><input type="number" id="stokCoklat" min="0" value="${data.stokCoklat || ""}"></div>
      </div>
      <hr>
      <label>Stok Gula</label>
      <div class="row">
        <div class="col">
          <select id="satuanGula">
            <option value="Jerigen" ${data.satuanGula === "Jerigen" ? "selected" : ""}>Jerigen</option>
            <option value="Botol" ${data.satuanGula === "Botol" ? "selected" : ""}>Botol</option>
          </select>
        </div>
        <div class="col">
          <input type="number" id="stokGula" min="0" step="any" placeholder="Jumlah" value="${data.stokGula || ""}">
        </div>
      </div>
    </div>

    <!-- PENJUALAN -->
    <div class="card">
      <h2>Penjualan Menu Utama</h2>
      <div class="grid-menu">
        ${menuBox("Es Teh (22oz)", H.esteh, "qtyEsteh", data.qtyEsteh)}
        ${menuBox("Matcha (18oz)", H.matcha, "qtyMatcha", data.qtyMatcha)}
        ${menuBox("Taro (18oz)", H.taro, "qtyTaro", data.qtyTaro)}
        ${menuBox("Coklat (18oz)", H.coklat, "qtyCoklat", data.qtyCoklat)}
      </div>
    </div>

    <!-- LAIN-LAIN -->
    <div class="card">
      <h2>Lain-lain</h2>
      <div class="row" style="margin-bottom:10px;">
        <div class="col"><label>Es Batu (${rupiah(H.esbatu)})</label><input type="number" id="qtyEsbatu" min="0" value="0"></div>
        <div class="col"><label>Gelas 18oz Tambahan (${rupiah(H.gelas18)})</label><input type="number" id="qtyGelas18" min="0" value="0"></div>
        <div class="col"><label>Gelas 22oz Tambahan (${rupiah(H.gelas22)})</label><input type="number" id="qtyGelas22" min="0" value="0"></div>
      </div>
      <button type="button" id="btnTambahLain" class="btn-tambah-qris">+ Tambahkan Lain-lain</button>
      <div id="listRiwayatLain" style="margin-top:10px;"></div>
    </div>

    <!-- BAHAN TERBUANG -->
    <div class="card" style="border:2px solid var(--merah-teks); background:#fef2f2;">
      <h2 style="color:var(--merah-teks);">Bahan Terbuang</h2>
      <div class="row" style="margin-bottom:10px;">
        <div class="col"><label>Es Teh</label><input type="number" id="buangEsteh" min="0" value="${data.buangEsteh || 0}"></div>
        <div class="col"><label>Matcha</label><input type="number" id="buangMatcha" min="0" value="${data.buangMatcha || 0}"></div>
      </div>
      <div class="row" style="margin-bottom:10px;">
        <div class="col"><label>Taro</label><input type="number" id="buangTaro" min="0" value="${data.buangTaro || 0}"></div>
        <div class="col"><label>Coklat</label><input type="number" id="buangCoklat" min="0" value="${data.buangCoklat || 0}"></div>
      </div>
      <div class="row">
        <div class="col"><label>Gelas 18oz Terbuang</label><input type="number" id="buangGelas18" min="0" value="${data.buangGelas18 || 0}"></div>
        <div class="col"><label>Gelas 22oz Terbuang</label><input type="number" id="buangGelas22" min="0" value="${data.buangGelas22 || 0}"></div>
      </div>
    </div>

    <!-- SISA STOK -->
    <div class="card">
      <h2>Subtotal & Sisa Stok</h2>
      <div class="subtotal-grid">
        <div>Es Teh: <strong id="subEsteh">Rp 0</strong></div>
        <div>Matcha: <strong id="subMatcha">Rp 0</strong></div>
        <div>Taro: <strong id="subTaro">Rp 0</strong></div>
        <div>Coklat: <strong id="subCoklat">Rp 0</strong></div>
        <div style="grid-column:span 2; border-top:1px dashed #cbd5e1; padding-top:8px; margin-top:4px;">Lain-lain: <strong id="subLainLain">Rp 0</strong></div>
      </div>
      <hr>
      <div class="subtotal-grid">
        <div>Sisa Gelas 18oz: <strong id="sisaGelas18">0</strong></div>
        <div>Sisa Gelas 22oz: <strong id="sisaGelas22">0</strong></div>
        <div>Sisa Matcha: <strong id="sisaMatcha">0</strong></div>
        <div>Sisa Taro: <strong id="sisaTaro">0</strong></div>
        <div>Sisa Coklat: <strong id="sisaCoklat">0</strong></div>
      </div>
      <hr>
      <label>Sisa Es Teh (Akhir)</label>
      <div class="row">
        <div class="col">
          <select id="satuanEsteh">
            <option value="Jerigen" ${data.satuanEsteh === "Jerigen" ? "selected" : ""}>Jerigen</option>
            <option value="Teko" ${data.satuanEsteh === "Teko" ? "selected" : ""}>Teko</option>
          </select>
        </div>
        <div class="col">
          <input type="text" id="stokEstehAkhir" placeholder="Cth: 1/2 atau 2" value="${data.stokEstehAkhir || ""}">
        </div>
      </div>
            <hr>
      <label>Sisa Gula (Akhir)</label>
      <div class="row">
        <div class="col">
          <select id="satuanGulaAkhir">
            <option value="Jerigen">Jerigen</option>
            <option value="Botol">Botol</option>
          </select>
        </div>
        <div class="col">
          <input type="text" id="sisaGulaAkhir" placeholder="Cth: 1/2 atau 2" value="${data.sisaGulaAkhir || ""}">
        </div>
      </div>
    </div>

    <!-- UANG -->
    <div class="card">
      <h2>Rincian Uang Fisik</h2>
      <div class="row">
        <div class="col"><label>Uang Kertas</label><input type="number" id="uangKertas" min="0" value="${data.uangKertas || 0}"></div>
        <div class="col"><label>Uang Koin</label><input type="number" id="uangKoin" min="0" value="${data.uangKoin || 0}"></div>
      </div>
    </div>

    <!-- TOTAL -->
    <div class="card">
      <h2>Total Pendapatan Hari Ini</h2>
      <div class="omzet-box" style="margin-top:0; flex-direction:column; align-items:flex-start; gap:8px;">
        <div style="display:flex; justify-content:space-between; width:100%;">
          <span>TOTAL UANG :</span>
          <strong id="totalPendapatan">Rp 0</strong>
        </div>
        <div style="font-size:0.9rem; font-weight:normal; color:var(--teks-sekunder); border-top:1px dashed #cbd5e1; padding-top:8px; width:100%; display:flex; justify-content:space-between;">
          <span>Kertas: <b id="txtUangKertas">Rp 0</b></span>
          <span>Koin: <b id="txtUangKoin">Rp 0</b></span>
        </div>
      </div>
    </div>

    <!-- QRIS -->
    <div class="card">
      <h2>Bukti Pembayaran QRIS</h2>
      <label class="opsi-item" style="display:flex; align-items:center; gap:10px; padding:10px; border:2px solid #e2e8f0; border-radius:10px; margin-bottom:12px; cursor:pointer;">
        <input type="checkbox" id="chkPakaiQris" ${data.pakaiQris ? "checked" : ""} style="width:20px;height:20px;">
        <span style="font-weight:600;">Pembayaran via QRIS</span>
      </label>
      <div id="qrisSection" style="display:${data.pakaiQris ? "block" : "none"};">
        <button type="button" class="btn-tambah-qris" id="btnTambahQris">+ Tambah Foto QRIS</button>
        <input type="file" id="qrisFile" accept="image/*" multiple style="display:none;">
        <div id="listQrisContainer" class="grid-menu" style="grid-template-columns:1fr 1fr; margin-top:10px;"></div>
      </div>
    </div>
  `;

  // Event handler menu utama
  ["qtyEsteh", "qtyMatcha", "qtyTaro", "qtyCoklat"].forEach((key) => {
    container.querySelectorAll(`[data-menu="${key}"]`).forEach((btn) => {
      btn.addEventListener("click", () => {
        const { data, all, keySesi } = getKasirSesi();
        let val = data[key] || 0;
        if (btn.classList.contains("btn-plus")) val++;
        else if (val > 0) val--;
        data[key] = val;
        all[keySesi] = data;
        saveKasirSesi(all);
        $(key).value = val;
        updateHitungKasir();
      });
    });
  });

  // Input stok awal + buang + uang + sisa es teh
  ["uangAwal","stokGelas18","stokGelas22","stokMatcha","stokTaro","stokCoklat",
   "stokGula","satuanGula","sisaGulaAkhir",
   "buangEsteh","buangMatcha","buangTaro","buangCoklat","buangGelas18","buangGelas22",
   "uangKertas","uangKoin","stokEstehAkhir","satuanEsteh"].forEach(id => {
    const el = $(id);
    if (!el) return;
    el.addEventListener("input", (e) => {
      const { data, all, keySesi } = getKasirSesi();
      data[id] = e.target.value;
      all[keySesi] = data;
      saveKasirSesi(all);
      updateHitungKasir();
    });
  });

  // Checkbox QRIS
  $("chkPakaiQris").addEventListener("change", (e) => {
    const { data, all, keySesi } = getKasirSesi();
    data.pakaiQris = e.target.checked;
    all[keySesi] = data;
    saveKasirSesi(all);
    $("qrisSection").style.display = e.target.checked ? "block" : "none";
  });

  // Lain-lain
  $("btnTambahLain").addEventListener("click", () => {
    const qEs = angka($("qtyEsbatu").value);
    const qG18 = angka($("qtyGelas18").value);
    const qG22 = angka($("qtyGelas22").value);
    if (qEs === 0 && qG18 === 0 && qG22 === 0) { alert("Isi minimal satu jumlah."); return; }
    const items = []; let total = 0;
    if (qEs > 0) { items.push(`Es Batu ${qEs}x`); total += qEs * H.esbatu; }
    if (qG18 > 0) { items.push(`Gelas 18oz  ${qG18}x`); total += qG18 * H.gelas18; }
    if (qG22 > 0) { items.push(`Gelas 22oz ${qG22}x`); total += qG22 * H.gelas22; }
    const { data, all, keySesi } = getKasirSesi();
    data.riwayatLain.push({ items, total, qEsbatu: qEs, qGelas18: qG18, qGelas22: qG22 });
    all[keySesi] = data;
    saveKasirSesi(all);
    $("qtyEsbatu").value = 0; $("qtyGelas18").value = 0; $("qtyGelas22").value = 0;
    renderRiwayatLain();
    updateHitungKasir();
  });

  // QRIS upload
  $("btnTambahQris").addEventListener("click", () => $("qrisFile").click());
  $("qrisFile").addEventListener("change", (e) => {
    const files = e.target.files;
    if (!files.length) return;
    Array.from(files).forEach((file) => {
      const reader = new FileReader();
      reader.onload = (ev) => {
        const { data, all, keySesi } = getKasirSesi();
        data.qrisData.push({ id: Date.now() + Math.random().toString(36).slice(2, 6), img: ev.target.result, ket: "" });
        all[keySesi] = data;
        saveKasirSesi(all);
        renderQrisList();
      };
      reader.readAsDataURL(file);
    });
    $("qrisFile").value = "";
  });

  renderRiwayatLain();
  renderQrisList();
  updateHitungKasir();

  // ===== FUNGSI INTERNAL =====
  function renderRiwayatLain() {
    const { data, all, keySesi } = getKasirSesi();
    const box = $("listRiwayatLain");
    box.innerHTML = "";
    if (!data.riwayatLain.length) return;
    data.riwayatLain.forEach((item, idx) => {
      const div = document.createElement("div");
      div.style.cssText = "display:flex; justify-content:space-between; align-items:center; padding:8px 12px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; margin-bottom:6px;";
      div.innerHTML = `
        <div>
          <div style="font-weight:600; font-size:0.85rem;">${item.items.join(" + ")}</div>
          <div style="font-size:0.8rem; color:var(--hijau-tua); font-weight:700;">${rupiah(item.total)}</div>
        </div>
        <button type="button" data-hapus="${idx}" style="background:var(--merah-soft); color:var(--merah-teks); border:none; border-radius:50%; width:28px; height:28px; cursor:pointer;">✖</button>
      `;
      box.appendChild(div);
    });
    box.querySelectorAll("[data-hapus]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const i = parseInt(btn.dataset.hapus);
        const { data, all, keySesi } = getKasirSesi();
        data.riwayatLain.splice(i, 1);
        all[keySesi] = data;
        saveKasirSesi(all);
        renderRiwayatLain();
        updateHitungKasir();
      });
    });
  }

  function renderQrisList() {
    const { data, all, keySesi } = getKasirSesi();
    const box = $("listQrisContainer");
    box.innerHTML = "";
    if (!data.qrisData.length) {
      box.innerHTML = `<p style="grid-column:span 2; text-align:center; font-size:0.82rem; color:#94a3b8;">Belum ada foto QRIS.</p>`;
      return;
    }
    data.qrisData.forEach((item, idx) => {
      const div = document.createElement("div");
      div.className = "qris-item-box";
      div.innerHTML = `
        <img src="${item.img}" alt="QRIS" data-review="${idx}">
        <input type="text" placeholder="Keterangan..." value="${item.ket}" data-ket="${idx}" style="margin-top:6px; padding:6px 8px; font-size:0.8rem;">
        <div class="qris-actions">
          <button type="button" class="btn-review-qris" data-review="${idx}">🔍 Lihat</button>
          <button type="button" class="btn-hapus-qris" data-hapus="${idx}">✖ Hapus</button>
        </div>
      `;
      box.appendChild(div);
    });
    box.querySelectorAll("[data-review]").forEach((el) => {
      el.addEventListener("click", () => {
        const { data } = getKasirSesi();
        const item = data.qrisData[parseInt(el.dataset.review)];
        if (!item) return;
        $("imgReview").src = item.img;
        $("captionReview").textContent = item.ket || "(Tanpa Keterangan)";
        $("modalReview").style.display = "flex";
      });
    });
    box.querySelectorAll("[data-ket]").forEach((inp) => {
      inp.addEventListener("input", (e) => {
        const { data, all, keySesi } = getKasirSesi();
        data.qrisData[parseInt(inp.dataset.ket)].ket = e.target.value;
        all[keySesi] = data;
        saveKasirSesi(all);
      });
    });
    box.querySelectorAll("[data-hapus]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!confirm("Hapus foto QRIS ini?")) return;
        const { data, all, keySesi } = getKasirSesi();
        data.qrisData.splice(parseInt(btn.dataset.hapus), 1);
        all[keySesi] = data;
        saveKasirSesi(all);
        renderQrisList();
      });
    });
  }

  function updateHitungKasir() {
  const { data } = getKasirSesi();
  const H = APP_CONFIG.harga;

  const sub = {
    esteh: angka(data.qtyEsteh) * H.esteh,
    matcha: angka(data.qtyMatcha) * H.matcha,
    taro: angka(data.qtyTaro) * H.taro,
    coklat: angka(data.qtyCoklat) * H.coklat,
  };
  const totalLain = (data.riwayatLain || []).reduce((s, x) => s + angka(x.total), 0);
  const totalBuang =
    angka(data.buangEsteh) * H.esteh +
    angka(data.buangMatcha) * H.matcha +
    angka(data.buangTaro) * H.taro +
    angka(data.buangCoklat) * H.coklat;
  const uangAwal = angka(data.uangAwal);
  const totalPendapatan = sub.esteh + sub.matcha + sub.taro + sub.coklat + totalLain - totalBuang + uangAwal;

  $("subEsteh").textContent = rupiah(sub.esteh);
  $("subMatcha").textContent = rupiah(sub.matcha);
  $("subTaro").textContent = rupiah(sub.taro);
  $("subCoklat").textContent = rupiah(sub.coklat);
  $("subLainLain").textContent = rupiah(totalLain);
  $("totalPendapatan").textContent = rupiah(totalPendapatan);
  $("txtUangKertas").textContent = rupiah(angka(data.uangKertas));
  $("txtUangKoin").textContent = rupiah(angka(data.uangKoin));

  // ===== HITUNG SISA GELAS 18oz (HANYA DARI SERBUK + BUANG SERBUK + GELAS TAMBAHAN) =====
  let tambahanGelas18 = 0;
  let tambahanGelas22 = 0;
  (data.riwayatLain || []).forEach(it => {
    tambahanGelas18 += angka(it.qGelas18);
    tambahanGelas22 += angka(it.qGelas22);
  });

  const serbukTerpakai =
    angka(data.qtyMatcha) + angka(data.qtyTaro) + angka(data.qtyCoklat) +
    angka(data.buangMatcha) + angka(data.buangTaro) + angka(data.buangCoklat);
  const gelas18Terpakai = serbukTerpakai + tambahanGelas18 + angka(data.buangGelas18);

  const sisa18 = angka(data.stokGelas18) - gelas18Terpakai;

  // ===== HITUNG SISA GELAS 22oz (HANYA ESTEH + BUANG ESTEH + GELAS TAMBAHAN) =====
  const gelas22Terpakai =
    angka(data.qtyEsteh) + angka(data.buangEsteh) +
    tambahanGelas22 + angka(data.buangGelas22);
  const sisa22 = angka(data.stokGelas22) - gelas22Terpakai;

  // ===== SISA SERBUK =====
  const sisaMatcha = angka(data.stokMatcha) - (angka(data.qtyMatcha) + angka(data.buangMatcha));
  const sisaTaro = angka(data.stokTaro) - (angka(data.qtyTaro) + angka(data.buangTaro));
  const sisaCoklat = angka(data.stokCoklat) - (angka(data.qtyCoklat) + angka(data.buangCoklat));

  $("sisaGelas18").textContent = sisa18;
  $("sisaGelas22").textContent = sisa22;
  $("sisaMatcha").textContent = sisaMatcha;
  $("sisaTaro").textContent = sisaTaro;
  $("sisaCoklat").textContent = sisaCoklat;
}
}

function menuBox(label, harga, key, qty) {
  return `
    <div class="menu-box">
      <h3>${label}</h3>
      <p class="harga">${rupiah(harga)}</p>
      <div class="counter">
        <button type="button" class="btn-min" data-menu="${key}">−</button>
        <input type="number" id="${key}" value="${qty || 0}" readonly>
        <button type="button" class="btn-plus" data-menu="${key}">+</button>
      </div>
    </div>
  `;
}

// ===================== LAPORAN KASIR (CETAK) =====================
function renderLaporanKasir(container) {
  container.innerHTML = `
    <div class="session-badge">📌 ${session.outlet} · ${session.kasir} · ${tanggalIndo()}</div>
    <div class="card">
      <h2>Cetak Laporan Penjualan + Uang Hari Ini</h2>
      <p style="font-size:0.85rem; color:#64748b; margin-bottom:12px;">
        Laporan akan dicetak lengkap dengan data penjualan, stok awal/akhir, barang terbuang, foto QRIS, dan foto absen.
      </p>
      <div class="aksi">
        <button type="button" id="btnCetakKasir" class="btn-cetak">🖨️ Cetak Laporan</button>
      </div>
    </div>
  `;
  $("btnCetakKasir").addEventListener("click", cetakLaporanKasir);
}

function cetakLaporanKasir() {
  const { data, keySesi } = getKasirSesi();
  const H = APP_CONFIG.harga;
  const ts = timestampIndo();
  const outlet = session.outlet;
  const kasir = session.kasir;

  const subEsteh = data.qtyEsteh * H.esteh;
  const subMatcha = data.qtyMatcha * H.matcha;
  const subTaro = data.qtyTaro * H.taro;
  const subCoklat = data.qtyCoklat * H.coklat;
  let totalLain = 0;
  (data.riwayatLain || []).forEach(it => { totalLain += it.total; });
  const nilaiBuang = data.buangEsteh * H.esteh + data.buangMatcha * H.matcha + data.buangTaro * H.taro + data.buangCoklat * H.coklat;
  const uangAwal = angka(data.uangAwal);
  const totalPendapatan = subEsteh + subMatcha + subTaro + subCoklat + totalLain - nilaiBuang + uangAwal;
  simpanSnapshotKeAdmin(data, keySesi, totalPendapatan);

  // Sisa stok
    // Sisa stok
  let tambahanGelas18 = 0, tambahanGelas22 = 0;
  (data.riwayatLain || []).forEach(it => {
    tambahanGelas18 += angka(it.qGelas18);
    tambahanGelas22 += angka(it.qGelas22);
  });
  const serbukTerpakai = angka(data.qtyMatcha) + angka(data.qtyTaro) + angka(data.qtyCoklat)
                       + angka(data.buangMatcha) + angka(data.buangTaro) + angka(data.buangCoklat);
  const gelas18Terpakai = serbukTerpakai + tambahanGelas18 + angka(data.buangGelas18);
  const sisa18 = angka(data.stokGelas18) - gelas18Terpakai;

  const gelas22Terpakai = angka(data.qtyEsteh) + angka(data.buangEsteh)
                        + tambahanGelas22 + angka(data.buangGelas22);
  const sisa22 = angka(data.stokGelas22) - gelas22Terpakai;

  const totalMatchaTerjual = angka(data.qtyMatcha) + angka(data.buangMatcha);
  const totalTaroTerjual = angka(data.qtyTaro) + angka(data.buangTaro);
  const totalCoklatTerjual = angka(data.qtyCoklat) + angka(data.buangCoklat);
  const totalEstehTerjual = angka(data.qtyEsteh) + angka(data.buangEsteh);

  let htmlLain = "";
  if (data.riwayatLain.length) {
    const rows = data.riwayatLain.map(it => `<tr><td>${it.items.join(" + ")}</td><td class="kanan">${rupiah(it.total)}</td></tr>`).join("");
    htmlLain = `<div class="section-title">LAIN-LAIN</div><table>${rows}<tr class="total-row"></tr></table>`;
  }

  let htmlBuang = "";
  if (nilaiBuang > 0) {
    let rows = "";
    if (data.buangEsteh > 0) rows += `<tr><td>Es Teh (${data.buangEsteh}x)</td><td class="kanan">−${rupiah(data.buangEsteh * H.esteh)}</td></tr>`;
    if (data.buangMatcha > 0) rows += `<tr><td>Matcha (${data.buangMatcha}x)</td><td class="kanan">−${rupiah(data.buangMatcha * H.matcha)}</td></tr>`;
    if (data.buangTaro > 0) rows += `<tr><td>Taro (${data.buangTaro}x)</td><td class="kanan">−${rupiah(data.buangTaro * H.taro)}</td></tr>`;
    if (data.buangCoklat > 0) rows += `<tr><td>Coklat (${data.buangCoklat}x)</td><td class="kanan">−${rupiah(data.buangCoklat * H.coklat)}</td></tr>`;
    htmlBuang = `<div class="section-title" style="color:#dc2626;">BAHAN TERBUANG</div><table style="color:#dc2626;">${rows}<tr class="total-row"><td>Total Kerugian</td><td class="kanan">−${rupiah(nilaiBuang)}</td></tr></table>`;
  }

  // QRIS
  let htmlQris = "";
  if (data.pakaiQris && data.qrisData.length) {
    data.qrisData.forEach((item, idx) => {
      htmlQris += `
        <div class="qris-page">
          <div class="cetak-header">
            <img src="${APP_CONFIG.logo}" class="cetak-logo">
            <h2>Bukti Pembayaran QRIS</h2>
            <div class="sub">${outlet} · ${kasir} | ${ts}</div>
          </div>
          <div class="qris-print-box">
            <p><b>Keterangan:</b> ${item.ket || "-"}</p>
            <img src="${item.img}">
          </div>
          <div style="text-align:center; font-size:10pt; margin-top:12px;">Bukti ${idx+1} dari ${data.qrisData.length}</div>
        </div>
      `;
    });
  }

  // Absen
  let htmlAbsen = "";
  const absenData = muatJSON(KEY.absenHarian, {});
  if (absenData[keySesi]) {
    const a = absenData[keySesi];
    htmlAbsen = `
      <div class="foto-page">
        <div class="cetak-header">
          <img src="${APP_CONFIG.logo}" class="cetak-logo">
          <h2>Bukti Absen Kasir</h2>
          <div class="sub">
            ${a.outlet || outlet} · ${a.kasir || kasir}<br>
            <b>Waktu Absen: ${a.waktu}</b>
          </div>
        </div>
        <div class="qris-print-box">
          <img src="${a.foto}" style="max-height:140mm;">
        </div>
      </div>
    `;
  }

  const area = document.createElement("div");
  area.id = "areaCetak";
  area.className = "area-cetak";
  area.innerHTML = `
    <div class="laporan-utama">
      <div class="cetak-header">
        <img src="${APP_CONFIG.logo}" class="cetak-logo">
        <h2>Laporan Penjualan Harian</h2>
        <div class="sub">${ts}</div>
      </div>
      <table>
        <tr><td><b>Outlet</b></td><td class="kanan">${outlet}</td></tr>
        <tr><td><b>Kasir</b></td><td class="kanan">${kasir}</td></tr>
        <tr><td><b>Tanggal</b></td><td class="kanan">${tanggalIndo()}</td></tr>
      </table>

      <div class="section-title">STOK AWAL</div>
      <table>
        <tr><td>Gelas 18oz</td><td class="kanan">${data.stokGelas18 || 0} pcs</td></tr>
        <tr><td>Gelas 22oz</td><td class="kanan">${data.stokGelas22 || 0} pcs</td></tr>
        <tr><td>Serbuk Matcha</td><td class="kanan">${data.stokMatcha || 0} porsi</td></tr>
        <tr><td>Serbuk Taro</td><td class="kanan">${data.stokTaro || 0} porsi</td></tr>
        <tr><td>Serbuk Coklat</td><td class="kanan">${data.stokCoklat || 0} porsi</td></tr>
        <tr><td>Gula</td><td class="kanan">${data.stokGula || 0} ${data.satuanGula || "Jerigen"}</td></tr>
      </table>

      <div class="section-title">PENJUALAN</div>
      <table>
        <tr><td>Es Teh (${data.qtyEsteh}x)</td><td class="kanan">${rupiah(subEsteh)}</td></tr>
        <tr><td>Matcha (${data.qtyMatcha}x)</td><td class="kanan">${rupiah(subMatcha)}</td></tr>
        <tr><td>Taro (${data.qtyTaro}x)</td><td class="kanan">${rupiah(subTaro)}</td></tr>
        <tr><td>Coklat (${data.qtyCoklat}x)</td><td class="kanan">${rupiah(subCoklat)}</td></tr>
      </table>

      ${htmlLain}
      ${htmlBuang}

      <div class="section-title">SISA STOK AKHIR</div>
      <table>
        <tr><td>Sisa Gelas 18oz</td><td class="kanan">${sisa18} pcs</td></tr>
        <tr><td>Sisa Gelas 22oz</td><td class="kanan">${sisa22} pcs</td></tr>
        <tr><td>Sisa Serbuk Matcha</td><td class="kanan">${angka(data.stokMatcha) - totalMatchaTerjual} porsi</td></tr>
        <tr><td>Sisa Serbuk Taro</td><td class="kanan">${angka(data.stokTaro) - totalTaroTerjual} porsi</td></tr>
        <tr><td>Sisa Serbuk Coklat</td><td class="kanan">${angka(data.stokCoklat) - totalCoklatTerjual} porsi</td></tr>
        <tr><td>Sisa Es Teh</td><td class="kanan">${data.stokEstehAkhir || "0"} ${data.satuanEsteh}</td></tr>
        <tr><td>Sisa Gula</td><td class="kanan">${data.sisaGulaAkhir || "0"} ${data.satuanGula || "Jerigen"}</td></tr>
      </table>

      <div class="total-box">
        <span>TOTAL PENDAPATAN</span>
        <strong>${rupiah(totalPendapatan)}</strong>
        <div style="font-size:0.9rem; margin-top:8px; border-top:1px dashed #000; padding-top:8px;">
          <div>Uang Kertas: <b>${rupiah(data.uangKertas)}</b> | Uang Koin: <b>${rupiah(data.uangKoin)}</b></div>
        </div>
      </div>
    </div>
    ${htmlQris}
    ${htmlAbsen}
  `;
  document.body.appendChild(area);

  document.title = `Laporan Kasir ${outlet} ${todayStr()}`;
  setTimeout(() => {
    window.print();
    setTimeout(async () => {
      document.body.removeChild(area);
      document.title = "POS Es Teh Cak Adam Smith";

      // ===== RESET DATA KASIR SETELAH CETAK =====
      const konfirmasi = confirm(
        "Laporan sudah dicetak.\n\n" +
        "Reset semua data kasir SEKARANG?\n" +
        "• Stok (gelas, serbuk, gula)\n" +
        "• Penjualan (es teh, matcha, taro, coklat)\n" +
        "• Stok Buang, QRIS, uang\n" +
        "• Foto absen\n\n" +
        "Setelah reset, siap untuk sesi berikutnya."
      );

      if (konfirmasi) {
        // Hapus hanya sesi aktif (Outlet X · Kasir Y)
        const allKasir = muatJSON(KEY.kasirHarian, {});
        delete allKasir[keySesi];
        simpanJSON(KEY.kasirHarian, allKasir);

        const allAbsen = muatJSON(KEY.absenHarian, {});
        delete allAbsen[keySesi];
        simpanJSON(KEY.absenHarian, allAbsen);

        alert("Data sesi aktif sudah di-reset. Aplikasi akan reload.");
        location.reload();
      }
    }, 500);
  }, 200);
}

// ===================== GUDANG: STOK =====================
const defaultStok = () => ({
  gulaKg: 0, matchaPcs: 0, taroPcs: 0, coklatPcs: 0,
  tehBks: 0, esbatuPcs: 0, gelas18Pcs: 0, gelas22Pcs: 0,
  sedotanPcs: 0, plastikGulung: 0, airGalon: 0,
});

function renderStokGudang(container) {
  const stok = muatJSON(KEY.gudangStok, defaultStok());
  container.innerHTML = `
    <div class="card">
      <h2>Stok Gudang</h2>
      <div class="row" style="flex-wrap:wrap; gap:12px;">
        <div class="col" style="min-width:140px;"><label>Gula (Kg)</label><input type="number" id="g_gulaKg" min="0" value="${stok.gulaKg}"></div>
        <div class="col" style="min-width:140px;"><label>Matcha (pcs)</label><input type="number" id="g_matchaPcs" min="0" value="${stok.matchaPcs}"></div>
        <div class="col" style="min-width:140px;"><label>Taro (pcs)</label><input type="number" id="g_taroPcs" min="0" value="${stok.taroPcs}"></div>
        <div class="col" style="min-width:140px;"><label>Coklat (pcs)</label><input type="number" id="g_coklatPcs" min="0" value="${stok.coklatPcs}"></div>
        <div class="col" style="min-width:140px;"><label>Teh (bks)</label><input type="number" id="g_tehBks" min="0" value="${stok.tehBks}"></div>
        <div class="col" style="min-width:140px;"><label>Es Batu (pcs)</label><input type="number" id="g_esbatuPcs" min="0" value="${stok.esbatuPcs}"></div>
        <div class="col" style="min-width:140px;"><label>Gelas 18oz (pcs)</label><input type="number" id="g_gelas18Pcs" min="0" value="${stok.gelas18Pcs}"></div>
        <div class="col" style="min-width:140px;"><label>Gelas 22oz (pcs)</label><input type="number" id="g_gelas22Pcs" min="0" value="${stok.gelas22Pcs}"></div>
        <div class="col" style="min-width:140px;"><label>Sedotan (pcs)</label><input type="number" id="g_sedotanPcs" min="0" value="${stok.sedotanPcs}"></div>
        <div class="col" style="min-width:140px;"><label>Plastik Sealer (gulung)</label><input type="number" id="g_plastikGulung" min="0" value="${stok.plastikGulung}"></div>
        <div class="col" style="min-width:140px;"><label>Air (galon)</label><input type="number" id="g_airGalon" min="0" value="${stok.airGalon}"></div>
      </div>
      <button type="button" id="btnSimpanStok" class="btn-tambah-qris" style="margin-top:14px;">💾 Simpan Stok</button>
    </div>

    <div class="card">
      <h2>Foto Bukti Stok</h2>
      <input type="file" id="fotoStokFile" accept="image/*" multiple style="margin-bottom:10px;">
      <div id="fotoStokGrid" class="foto-grid"></div>
    </div>

    <!-- CETAK LAPORAN STOK (1 menu) -->
    <div class="aksi">
      <button type="button" id="btnCetakStok" class="btn-cetak">🖨️ Cetak Laporan Stok</button>
    </div>
  `;

  $("btnSimpanStok").addEventListener("click", () => {
    const st = {};
    ["gulaKg","matchaPcs","taroPcs","coklatPcs","tehBks","esbatuPcs","gelas18Pcs","gelas22Pcs","sedotanPcs","plastikGulung","airGalon"].forEach(k => {
      st[k] = angka($("g_" + k).value);
    });
    simpanJSON(KEY.gudangStok, st);
    alert("Stok tersimpan!");
  });

  $("fotoStokFile").addEventListener("change", (e) => {
    const files = e.target.files;
    if (!files.length) return;
    const fotos = muatJSON(KEY.gudangFoto, []);
    Array.from(files).forEach(file => {
      const reader = new FileReader();
      reader.onload = (ev) => {
        fotos.push({ id: Date.now() + Math.random(), img: ev.target.result, waktu: timestampIndo() });
        simpanJSON(KEY.gudangFoto, fotos);
        renderFotoStok();
      };
      reader.readAsDataURL(file);
    });
    $("fotoStokFile").value = "";
  });

  $("btnCetakStok").addEventListener("click", cetakLaporanStokGudang);

  renderFotoStok();
  function renderFotoStok() {
    const fotos = muatJSON(KEY.gudangFoto, []);
    const grid = $("fotoStokGrid");
    grid.innerHTML = "";
    if (!fotos.length) {
      grid.innerHTML = `<p style="grid-column:span 2; font-size:0.82rem; color:#94a3b8; text-align:center;">Belum ada foto bukti stok.</p>`;
      return;
    }
    fotos.forEach((f, idx) => {
      const div = document.createElement("div");
      div.className = "foto-thumb";
      div.innerHTML = `
        <img src="${f.img}" alt="Bukti" data-review="${idx}">
        <button class="btn-hapus-foto" data-hapus="${idx}">✖</button>
      `;
      grid.appendChild(div);
    });
    grid.querySelectorAll("[data-review]").forEach(el => {
      el.addEventListener("click", () => {
        const f = fotos[parseInt(el.dataset.review)];
        $("imgReview").src = f.img;
        $("captionReview").textContent = f.waktu;
        $("modalReview").style.display = "flex";
      });
    });
    grid.querySelectorAll("[data-hapus]").forEach(btn => {
      btn.addEventListener("click", () => {
        if (!confirm("Hapus foto bukti stok ini?")) return;
        const i = parseInt(btn.dataset.hapus);
        const fotos = muatJSON(KEY.gudangFoto, []);
        fotos.splice(i, 1);
        simpanJSON(KEY.gudangFoto, fotos);
        renderFotoStok();
      });
    });
  }
}

function cetakLaporanStokGudang() {
  const stok = muatJSON(KEY.gudangStok, defaultStok());
  const fotos = muatJSON(KEY.gudangFoto, []);
  const ts = timestampIndo();

  const area = document.createElement("div");
  area.id = "areaCetak";
  area.className = "area-cetak";
  area.innerHTML = `
    <div class="laporan-utama">
      <div class="cetak-header">
        <img src="${APP_CONFIG.logo}" class="cetak-logo">
        <h2>Laporan Stok Gudang</h2>
        <div class="sub">${ts}</div>
      </div>
      <div class="section-title">STOK BAHAN</div>
      <table>
        <tr><td>Gula</td><td class="kanan">${stok.gulaKg} Kg</td></tr>
        <tr><td>Matcha</td><td class="kanan">${stok.matchaPcs} pcs</td></tr>
        <tr><td>Taro</td><td class="kanan">${stok.taroPcs} pcs</td></tr>
        <tr><td>Coklat</td><td class="kanan">${stok.coklatPcs} pcs</td></tr>
        <tr><td>Teh</td><td class="kanan">${stok.tehBks} bks</td></tr>
        <tr><td>Es Batu</td><td class="kanan">${stok.esbatuPcs} pcs</td></tr>
        <tr><td>Gelas 18oz</td><td class="kanan">${stok.gelas18Pcs} pcs</td></tr>
        <tr><td>Gelas 22oz</td><td class="kanan">${stok.gelas22Pcs} pcs</td></tr>
        <tr><td>Sedotan</td><td class="kanan">${stok.sedotanPcs} pcs</td></tr>
        <tr><td>Plastik Sealer</td><td class="kanan">${stok.plastikGulung} gulung</td></tr>
        <tr><td>Air</td><td class="kanan">${stok.airGalon} galon</td></tr>
      </table>
    </div>
    ${fotos.length ? `
    <div class="foto-page">
      <div class="cetak-header">
        <img src="${APP_CONFIG.logo}" class="cetak-logo">
        <h2>Bukti Foto Stok</h2>
        <div class="sub">${ts}</div>
      </div>
      <div class="foto-grid-cetak">
        ${fotos.map(f => `<div><img src="${f.img}"><div class="foto-caption">${f.waktu}</div></div>`).join("")}
      </div>
    </div>` : ""}
  `;
  document.body.appendChild(area);
  document.title = `Laporan Stok Gudang ${todayStr()}`;
  setTimeout(() => {
    window.print();
    setTimeout(() => {
      document.body.removeChild(area);
      document.title = "POS Es Teh Cak Adam Smith";
    }, 500);
  }, 200);
}

// ===================== GUDANG: LAPORAN KEUANGAN =====================
function renderLaporanKeuangan(container) {
  const defaultLK = () => ({
    uangTotal: "",
    pengeluaran: [{ nama: "", jumlah: "" }],
    omzet: "",
    kembalianKertas: "",
    kembalianKoin: "",
    tukarKertasKoin: "",
    fotoData: null,
    tanggal: timestampIndo(),
  });
  let lk = muatJSON(KEY.laporanKeuangan, defaultLK());

  container.innerHTML = `
    <div class="card">
      <h2>💰 Uang Total di Kas</h2>
      <label>Total Uang di Kas</label>
      <input type="number" id="uangTotal" min="0" step="any" value="${lk.uangTotal || ""}">
    </div>

    <div class="card">
      <h2> Pengeluaran</h2>
      <div id="listPengeluaran"></div>
      <button type="button" id="btnTambahPengeluaran" class="btn-tambah-qris" style="margin-top:8px;">+ Tambah Pengeluaran</button>
      <p style="margin-top:10px; text-align:right; font-size:0.85rem; color:#475569;">Subtotal Pengeluaran: <strong id="subtotalPengeluaran" style="color:var(--hijau-tua);">Rp 0</strong></p>
    </div>

    <div class="card">
      <h2>Pemasukan</h2>
      <label>Omzet Toko</label>
      <input type="number" id="omzet" min="0" step="any" value="${lk.omzet || ""}">
    </div>

    <div class="card">
      <h2>Kembalian</h2>
      <div class="row">
        <div class="col"><label>KERTAS</label><input type="number" id="kembalianKertas" min="0" step="any" value="${lk.kembalianKertas || ""}"></div>
        <div class="col"><label>KOIN</label><input type="number" id="kembalianKoin" min="0" step="any" value="${lk.kembalianKoin || ""}"></div>
      </div>
      <label style="margin-top:12px;">Tukar Kertas ke Koin</label>
      <input type="number" id="tukarKertasKoin" min="0" step="any" value="${lk.tukarKertasKoin || ""}">
    </div>

    <div class="card">
      <h2>📋 Tahapan Perhitungan Kas</h2>
      <ol style="list-style:none; counter-reset:tahap;">
        ${tahapLi("Uang di Kas", "tahap1", "")}
        ${tahapLi("Semua Pengeluaran", "tahap2minus", "minus")}
        ${tahapLi("Uang Sementara", "tahapSementara", "")}
        ${tahapLi("Omzet Toko", "tahapOmzet", "plus")}
        ${tahapLi("Uang Setelah Omzet", "tahapSetelahOmzet", "")}
        ${tahapLi("Kembalian", "tahapKertas", "minus")}
        ${tahapLi("Tukar Kertas ke Koin", "tahapTukar", "minus")}
        ${tahapLi("Uang di Kas Hari Ini", "tahapFinal", "final")}
      </ol>
    </div>

    <div class="card">
      <h2>📸 Bukti Foto Uang</h2>
      <input type="file" id="inputFoto" accept="image/*" capture="environment" style="margin-bottom:10px;">
      <div id="wrapAksiFoto" style="display:${lk.fotoData ? "flex" : "none"}; gap:8px;">
        <button type="button" id="btnPreview" class="btn-tambah-qris" style="flex:1;">Lihat Foto</button>
        <button type="button" id="btnHapusFoto" class="btn-reset" style="flex:1;">Hapus Foto</button>
      </div>
      <div id="previewFotoLK" style="margin-top:10px;"></div>
    </div>

    <div class="aksi">
      <button type="button" id="btnCetakLK" class="btn-cetak">🖨️ Cetak Laporan Keuangan</button>
      <button type="button" id="btnResetLK" class="btn-reset">Reset Data</button>
    </div>
  `;

  function renderPengeluaran() {
    const wrap = $("listPengeluaran");
    wrap.innerHTML = "";
    lk.pengeluaran.forEach((item, i) => {
      const div = document.createElement("div");
      div.style.cssText = "display:flex; gap:8px; margin-bottom:8px; align-items:center;";
      div.innerHTML = `
        <input type="text" placeholder="Keterangan" value="${item.nama}" data-index="${i}" data-field="nama" style="flex:2;">
        <input type="number" placeholder="Jumlah" value="${item.jumlah}" min="0" step="any" data-index="${i}" data-field="jumlah" style="flex:1.4;">
        ${lk.pengeluaran.length > 1 ? `<button type="button" class="btn-reset" data-hapus="${i}" style="width:38px; height:38px; padding:0; flex-shrink:0;">×</button>` : ""}
      `;
      wrap.appendChild(div);
    });
    wrap.querySelectorAll("input").forEach(inp => {
      inp.addEventListener("input", (e) => {
        const { index, field } = e.target.dataset;
        lk.pengeluaran[index][field] = e.target.value;
        updateHitungLK();
        simpanLK();
      });
    });
    wrap.querySelectorAll("[data-hapus]").forEach(btn => {
      btn.addEventListener("click", () => {
        lk.pengeluaran.splice(parseInt(btn.dataset.hapus), 1);
        renderPengeluaran();
        updateHitungLK();
        simpanLK();
      });
    });
  }

  function simpanLK() { simpanJSON(KEY.laporanKeuangan, lk); }

  function hitungLK() {
    const t1 = angka(lk.uangTotal);
    const totalPengeluaran = lk.pengeluaran.reduce((s, p) => s + angka(p.jumlah), 0);
    const tSementara = t1 - totalPengeluaran;
    const omzet = angka(lk.omzet);
    const tSetelahOmzet = tSementara + omzet;
    const kertas = angka(lk.kembalianKertas);
    const koin = angka(lk.kembalianKoin);
    const tukar = angka(lk.tukarKertasKoin);
    const tFinal = tSetelahOmzet - kertas - tukar;
    return { t1, totalPengeluaran, tSementara, omzet, tSetelahOmzet, kertas, koin, tukar, tFinal };
  }

  function updateHitungLK() {
    const h = hitungLK();
    $("subtotalPengeluaran").textContent = rupiah(h.totalPengeluaran);
    $("tahap1").textContent = rupiah(h.t1);
    $("tahap2minus").textContent = "−" + rupiah(h.totalPengeluaran);
    $("tahapSementara").textContent = rupiah(h.tSementara);
    $("tahapOmzet").textContent = "+" + rupiah(h.omzet);
    $("tahapSetelahOmzet").textContent = rupiah(h.tSetelahOmzet);
    $("tahapKertas").textContent = "−" + rupiah(h.kertas);
    $("tahapTukar").textContent = "−" + rupiah(h.tukar);
    $("tahapFinal").textContent = rupiah(h.tFinal);
  }

  ["uangTotal","omzet","kembalianKertas","kembalianKoin","tukarKertasKoin"].forEach(id => {
    $(id).addEventListener("input", (e) => {
      lk[id] = e.target.value;
      updateHitungLK();
      simpanLK();
    });
  });

  $("btnTambahPengeluaran").addEventListener("click", () => {
    lk.pengeluaran.push({ nama: "", jumlah: "" });
    renderPengeluaran();
    simpanLK();
  });

  function tampilPreviewFoto() {
    const box = $("previewFotoLK");
    box.innerHTML = "";
    if (lk.fotoData) {
      box.innerHTML = `<img src="${lk.fotoData}" style="max-width:100%; max-height:220px; border-radius:10px; margin-top:8px;">`;
    }
  }

  $("inputFoto").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      lk.fotoData = ev.target.result;
      simpanLK();
      $("wrapAksiFoto").style.display = "flex";
      tampilPreviewFoto();
    };
    reader.readAsDataURL(file);
  });

  $("btnPreview").addEventListener("click", () => {
    if (!lk.fotoData) return;
    $("imgReview").src = lk.fotoData;
    $("captionReview").textContent = "Bukti Uang";
    $("modalReview").style.display = "flex";
  });

  $("btnHapusFoto").addEventListener("click", () => {
    if (!confirm("Hapus foto?")) return;
    lk.fotoData = null;
    $("inputFoto").value = "";
    $("wrapAksiFoto").style.display = "none";
    tampilPreviewFoto();
    simpanLK();
  });

  // CETAK + KIRIM KE ADMIN
  $("btnCetakLK").addEventListener("click", () => {
    if (!lk.fotoData) { alert("Upload foto uang terlebih dahulu!"); return; }
    cetakLaporanKeuangan(lk);
    // Kirim data ke history untuk admin
    kirimLaporanKeuanganKeAdmin(lk);
  });

  $("btnResetLK").addEventListener("click", () => {
    if (!confirm("Reset data laporan keuangan?")) return;
    localStorage.removeItem(KEY.laporanKeuangan);
    lk = defaultLK();
    renderLaporanKeuangan(container);
  });

  renderPengeluaran();
  updateHitungLK();
  tampilPreviewFoto();

  function tahapLi(label, id, cls) {
    return `<li style="display:flex; justify-content:space-between; padding:10px 0; border-bottom:1px dashed #e2e8f0;">
      <span style="font-size:0.85rem; color:#475569;">${label}</span>
      <span class="tahap-nilai ${cls}" id="${id}" style="font-weight:700;">Rp 0</span>
    </li>`;
  }
}

function hitungLKDariObjek(lk) {
  const t1 = angka(lk.uangTotal);
  const totalPengeluaran = lk.pengeluaran.reduce((s, p) => s + angka(p.jumlah), 0);
  const tSementara = t1 - totalPengeluaran;
  const omzet = angka(lk.omzet);
  const tSetelahOmzet = tSementara + omzet;
  const kertas = angka(lk.kembalianKertas);
  const koin = angka(lk.kembalianKoin);
  const tukar = angka(lk.tukarKertasKoin);
  const tFinal = tSetelahOmzet - kertas - tukar;
  return { t1, totalPengeluaran, tSementara, omzet, tSetelahOmzet, kertas, koin, tukar, tFinal };
}

function kirimLaporanKeuanganKeAdmin(lk) {
  const h = hitungLKDariObjek(lk);
  const history = muatJSON(KEY.laporanKeuanganHistory, []);
  history.push({
    tanggal: todayStr(),
    timestamp: timestampIndo(),
    ...h,
  });
  simpanJSON(KEY.laporanKeuanganHistory, history);
}

function cetakLaporanKeuangan(lk) {
  const h = hitungLKDariObjek(lk);
  const ts = timestampIndo();
  const listPeng = lk.pengeluaran.filter(p => angka(p.jumlah) > 0 || (p.nama && p.nama.trim()));
  const barisPeng = listPeng.map((p, i) => `<tr class="item-row"><td>${i+1}. ${p.nama || "(tanpa keterangan)"}</td><td class="kanan">−${rupiah(angka(p.jumlah))}</td></tr>`).join("");
  const barisTukar = h.tukar > 0 ? `<tr><td>Tukar Kertas ke Koin</td><td class="kanan">−${rupiah(h.tukar)}</td></tr>` : "";

  const area = document.createElement("div");
  area.id = "areaCetak";
  area.className = "area-cetak";
  area.innerHTML = `
    <div class="halaman-laporan">
      <div class="cetak-header">
        <img src="${APP_CONFIG.logo}" class="cetak-logo">
        <h2>Laporan Keuangan Toko</h2>
        <div class="sub">${ts}</div>
      </div>
      <table>
        <tr><td>Uang Kas</td><td class="kanan">${rupiah(h.t1)}</td></tr>
        <tr class="section-title-row"><td colspan="2"><b>Pengeluaran:</b></td></tr>
        ${barisPeng || `<tr class="item-row"><td colspan="2">(tidak ada pengeluaran)</td></tr>`}
        <tr class="total-row"><td>Total Pengeluaran</td><td class="kanan">−${rupiah(h.totalPengeluaran)}</td></tr>
        <tr class="subtotal-row"><td>Uang Sementara</td><td class="kanan">${rupiah(h.tSementara)}</td></tr>
        <tr><td>Omzet</td><td class="kanan">+${rupiah(h.omzet)}</td></tr>
        <tr class="subtotal-row"><td>Uang Setelah Omzet</td><td class="kanan">${rupiah(h.tSetelahOmzet)}</td></tr>
        <tr><td>Kembalian</td><td class="kanan">−${rupiah(h.kertas)}</td></tr>
        ${barisTukar}
        <tr class="final-row"><td>Uang Hari Ini</td><td class="kanan">${rupiah(h.tFinal)}</td></tr>
      </table>
    </div>
    <div class="halaman-foto" style="page-break-before:always;">
      <div class="cetak-header">
        <img src="${APP_CONFIG.logo}" class="cetak-logo">
        <h2>Bukti Fisik Uang Hari Ini</h2>
        <div class="sub">${ts}</div>
      </div>
      <div style="text-align:center; margin-top:20px;">
        <img src="${lk.fotoData}" style="max-width:100%; max-height:180mm; object-fit:contain;">
      </div>
    </div>
  `;
  document.body.appendChild(area);
  document.title = `Laporan Keuangan ${todayStr()}`;
  setTimeout(() => {
    window.print();
    setTimeout(() => {
      document.body.removeChild(area);
      document.title = "POS Es Teh Cak Adam Smith";
    }, 500);
  }, 200);
}

// ===================== ADMIN: DASHBOARD PER OUTLET =====================
function getAllOutletData() {
  const all = muatJSON(KEY.penjualanHistory, {});   // ← dari ARSIP PERMANEN
  const byOutlet = {};
  getOutlets().forEach(o => byOutlet[o] = {});   // ← pakai getOutlets() agar dinamis (outlet baru muncul)
  Object.keys(all).forEach(k => {
    const [outlet, kasir, tgl] = k.split("|");
    if (!byOutlet[outlet]) byOutlet[outlet] = {};
    byOutlet[outlet][tgl] = byOutlet[outlet][tgl] || [];
    byOutlet[outlet][tgl].push({ kasir, data: all[k] });
  });
  return byOutlet;
}

function totalHariData(data) {
  if (!data) return 0;
  if (typeof data.totalPendapatan === "number") return data.totalPendapatan;
  // Fallback untuk data lama (tanpa snapshot)
  const H = APP_CONFIG.harga;
  let t = (data.qtyEsteh||0) * H.esteh + (data.qtyMatcha||0) * H.matcha + (data.qtyTaro||0) * H.taro + (data.qtyCoklat||0) * H.coklat;
  t += (data.riwayatLain || []).reduce((s, it) => s + it.total, 0);
  t -= (data.buangEsteh||0) * H.esteh + (data.buangMatcha||0) * H.matcha + (data.buangTaro||0) * H.taro + (data.buangCoklat||0) * H.coklat;
  return t;
}

function renderDashboardAdmin(container) {
  let activeOutlet = APP_CONFIG.outlets[0];

  function render() {
    const byOutlet = getAllOutletData();
    const today = todayStr();

    // Hitung total per outlet hari ini
    const outletTotals = {};
    APP_CONFIG.outlets.forEach(o => {
      const hariIni = byOutlet[o][today] || [];
      outletTotals[o] = hariIni.reduce((s, x) => s + totalHariData(x.data), 0);
    });

    // Total semua outlet hari ini
    const grandTotalHariIni = Object.values(outletTotals).reduce((s, v) => s + v, 0);

    // Ambil data outlet aktif untuk 7 hari terakhir
    const last7 = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(); d.setDate(d.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      const dayData = byOutlet[activeOutlet][key] || [];
      const total = dayData.reduce((s, x) => s + totalHariData(x.data), 0);
      last7.push({ label: d.toLocaleDateString("id-ID", { weekday: "short", day: "numeric" }), val: total });
    }
    const maxVal = Math.max(...last7.map(x => x.val), 1);

    container.innerHTML = `
      <div class="stat-cards">
        <div class="stat-card"><div class="stat-label">Total Semua Outlet Hari Ini</div><div class="stat-val">${rupiah(grandTotalHariIni)}</div></div>
        <div class="stat-card"><div class="stat-label">Outlet Aktif</div><div class="stat-val">${activeOutlet}</div></div>
        <div class="stat-card"><div class="stat-label">Pendapatan ${activeOutlet} Hari Ini</div><div class="stat-val">${rupiah(outletTotals[activeOutlet])}</div></div>
      </div>

      <div class="card">
        <h2>Pilih Outlet</h2>
        <div class="outlet-summary-grid">
          ${APP_CONFIG.outlets.map(o => `
            <div class="outlet-summary-card ${o === activeOutlet ? "active" : ""}" data-outlet="${o}">
              <div class="ot-name">${o}</div>
              <div class="ot-val">${rupiah(outletTotals[o])}</div>
              <div class="ot-sub">Hari ini</div>
            </div>
          `).join("")}
        </div>
      </div>

      <div class="card">
        <h2>Grafik Penjualan ${activeOutlet} (7 Hari Terakhir)</h2>
        <div class="chart-box">
          <div class="chart-bars">
            ${last7.map(x => {
              const h = Math.max(2, Math.round((x.val / maxVal) * 140));
              return `<div class="chart-bar-wrap">
                <div class="chart-bar-val">${x.val ? rupiah(x.val).replace("Rp ", "") : "-"}</div>
                <div class="chart-bar" style="height:${h}px;"></div>
                <div class="chart-bar-label">${x.label}</div>
              </div>`;
            }).join("")}
          </div>
        </div>
      </div>

      <div class="card">
        <h2>Rincian Kasir ${activeOutlet} Hari Ini</h2>
        <table class="data-table">
          <thead><tr><th>Kasir</th><th class="kanan">Es Teh</th><th class="kanan">Matcha</th><th class="kanan">Taro</th><th class="kanan">Coklat</th><th class="kanan">Total</th></tr></thead>
          <tbody>
            ${(byOutlet[activeOutlet][today] || []).length ? (byOutlet[activeOutlet][today]).map(x => `
              <tr>
                <td>${x.kasir}</td>
                <td class="kanan">${x.data.qtyEsteh}</td>
                <td class="kanan">${x.data.qtyMatcha}</td>
                <td class="kanan">${x.data.qtyTaro}</td>
                <td class="kanan">${x.data.qtyCoklat}</td>
                <td class="kanan"><b>${rupiah(totalHariData(x.data))}</b></td>
              </tr>
            `).join("") : `<tr><td colspan="6" style="text-align:center; color:#94a3b8;">Belum ada penjualan hari ini</td></tr>`}
          </tbody>
        </table>
      </div>
    `;

    container.querySelectorAll(".outlet-summary-card").forEach(card => {
      card.addEventListener("click", () => {
        activeOutlet = card.dataset.outlet;
        render();
      });
    });
  }
  render();
}

// ===================== ADMIN: GRAFIK KEUANGAN (dari gudang) =====================
function renderDashboardKeuangan(container) {
  const history = muatJSON(KEY.laporanKeuanganHistory, []);

  // Group by tanggal
  const byTanggal = {};
  history.forEach(h => {
    if (!byTanggal[h.tanggal]) byTanggal[h.tanggal] = [];
    byTanggal[h.tanggal].push(h);
  });

  const tanggalList = Object.keys(byTanggal).sort().reverse();

  // Data 7 hari terakhir
  const last7 = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(); d.setDate(d.getDate() - i);
    const key = d.toISOString().slice(0, 10);
    const items = byTanggal[key] || [];
    const total = items.reduce((s, h) => s + h.tFinal, 0);
    last7.push({ label: d.toLocaleDateString("id-ID", { weekday: "short", day: "numeric" }), val: total });
  }
  const maxVal = Math.max(...last7.map(x => x.val), 1);

  const totalSemua = history.reduce((s, h) => s + h.tFinal, 0);

  container.innerHTML = `
    <div class="stat-cards">
      <div class="stat-card"><div class="stat-label">Total Keuangan Tercatat</div><div class="stat-val">${rupiah(totalSemua)}</div></div>
      <div class="stat-card"><div class="stat-label">Jumlah Laporan</div><div class="stat-val">${history.length}</div></div>
      <div class="stat-card"><div class="stat-label">Hari Tercatat</div><div class="stat-val">${tanggalList.length}</div></div>
    </div>

    <div class="card">
      <h2>Grafik Keuangan 7 Hari Terakhir (dari Gudang)</h2>
      <div class="chart-box">
        <div class="chart-bars">
          ${last7.map(x => {
            const h = Math.max(2, Math.round((x.val / maxVal) * 140));
            return `<div class="chart-bar-wrap">
              <div class="chart-bar-val">${x.val ? rupiah(x.val).replace("Rp ", "") : "-"}</div>
              <div class="chart-bar" style="height:${h}px;"></div>
              <div class="chart-bar-label">${x.label}</div>
            </div>`;
          }).join("")}
        </div>
      </div>
    </div>

    <div class="card">
      <h2>History Laporan Keuangan</h2>
      <table class="data-table">
        <thead><tr><th>Tanggal</th><th>Waktu</th><th class="kanan">Uang Kas</th><th class="kanan">Pengeluaran</th><th class="kanan">Omzet</th><th class="kanan">Final</th></tr></thead>
        <tbody>
          ${history.length ? history.slice().reverse().map(h => `
            <tr>
              <td>${h.tanggal}</td>
              <td style="font-size:0.75rem;">${h.timestamp}</td>
              <td class="kanan">${rupiah(h.t1)}</td>
              <td class="kanan">${rupiah(h.totalPengeluaran)}</td>
              <td class="kanan">${rupiah(h.omzet)}</td>
              <td class="kanan"><b>${rupiah(h.tFinal)}</b></td>
            </tr>
          `).join("") : `<tr><td colspan="6" style="text-align:center; color:#94a3b8;">Belum ada laporan keuangan. Minta gudang untuk cetak laporan keuangan.</td></tr>`}
        </tbody>
      </table>
    </div>
  `;
}

// ===================== ADMIN: HISTORY PENJUALAN =====================
function renderHistoryPenjualan(container) {
  const all = muatJSON(KEY.penjualanHistory, {});  
  const keys = Object.keys(all).sort().reverse();
  const H = APP_CONFIG.harga;

  container.innerHTML = `
    <div class="card">
      <h2>History Penjualan Semua Outlet & Kasir</h2>
      <table class="data-table">
        <thead><tr><th>Tanggal</th><th>Outlet</th><th>Kasir</th><th>Menu</th><th class="kanan">Total</th></tr></thead>
        <tbody>
          ${keys.length ? keys.map(k => {
            const x = all[k];
            const total = totalHariData(x);
            const menu = `EsTeh ${x.qtyEsteh}x, Matcha ${x.qtyMatcha}x, Taro ${x.qtyTaro}x, Coklat ${x.qtyCoklat}x`;
            return `<tr>
              <td>${x.tanggal || k.split("|")[2]}</td>
              <td>${x.outlet || k.split("|")[0]}</td>
              <td>${x.kasir || k.split("|")[1]}</td>
              <td style="font-size:0.78rem;">${menu}</td>
              <td class="kanan"><b>${rupiah(total)}</b></td>
            </tr>`;
          }).join("") : `<tr><td colspan="5" style="text-align:center; color:#94a3b8;">Belum ada data</td></tr>`}
        </tbody>
      </table>
    </div>
  `;
}

// ===================== DEVELOPER: KONFIGURASI (hanya Nama & Logo) =====================
function renderDevConfig(container) {
  const cfg = muatJSON(KEY.config, {
    namaAplikasi: APP_CONFIG.namaAplikasi,
    logo: APP_CONFIG.logo,
  });
  container.innerHTML = `
    <div class="card">
      <h2>⚙️ Kustomisasi Aplikasi</h2>
      <p style="font-size:0.82rem; color:#64748b; margin-bottom:12px;">
        Atur identitas aplikasi. Pengaturan password ada di menu <b>Reset Data</b>.
      </p>
      <label>Nama Aplikasi</label>
      <input type="text" id="devNama" value="${cfg.namaAplikasi || APP_CONFIG.namaAplikasi}">
      <label style="margin-top:12px;">Logo (upload)</label>
      <input type="file" id="devLogoFile" accept="image/*" style="margin-bottom:8px;">
      <div id="devLogoPreview" style="margin-top:8px;">
        ${cfg.logo ? `<img src="${cfg.logo}" style="max-height:80px; border-radius:8px;">` : ""}
      </div>
      <button type="button" id="btnSimpanConfig" class="btn-tambah-qris" style="margin-top:14px;">💾 Simpan Pengaturan</button>
    </div>
  `;

  let newLogo = cfg.logo;
  $("devLogoFile").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      newLogo = ev.target.result;
      $("devLogoPreview").innerHTML = `<img src="${newLogo}" style="max-height:80px; border-radius:8px;">`;
    };
    reader.readAsDataURL(file);
  });

  $("btnSimpanConfig").addEventListener("click", () => {
    const cfgNow = muatJSON(KEY.config, null) || {};
    const cfgNew = {
      ...cfgNow,
      namaAplikasi: $("devNama").value || APP_CONFIG.namaAplikasi,
      logo: newLogo || APP_CONFIG.logo,
    };
    simpanJSON(KEY.config, cfgNew);
    alert("Pengaturan tersimpan! Refresh halaman untuk melihat efeknya.");
    $("sidebarAppName").textContent = cfgNew.namaAplikasi;
    document.querySelector(".sidebar-logo").src = cfgNew.logo;
  });
}

// ===================== DEVELOPER: RESET + PASSWORD + TOOLS =====================
function renderDevReset(container) {
  const allKasir = muatJSON(KEY.kasirHarian, {});
  const absen = muatJSON(KEY.absenHarian, {});
  const allGudangStok = muatJSON(KEY.gudangStok, null);
  const allGudangFoto = muatJSON(KEY.gudangFoto, []);
  const allLK = muatJSON(KEY.laporanKeuanganHistory, []);
  const ukuran = formatBytes(getLocalStorageSize() * 2);

  container.innerHTML = `
    <!-- ===== 1. PENGELOLAAN PASSWORD ROLE ===== -->
    <div class="card">
      <h2>🔐 Password Role</h2>
      <p style="font-size:0.82rem; color:#64748b; margin-bottom:10px;">
        Ubah password untuk Gudang, Admin, Developer. Bisa juga dikosongkan/reset ke default.
      </p>
      <div id="rolePassList"></div>
      <button type="button" id="btnResetRolePass" class="btn-reset" style="margin-top:8px; width:100%;">↺ Reset Semua Password Role ke Default</button>
    </div>

    <!-- ===== 2. PENGELOLAAN PASSWORD KASIR ===== -->
    <div class="card">
      <h2>🔐 Password Kasir (Per Outlet & Kasir)</h2>
      <p style="font-size:0.82rem; color:#64748b; margin-bottom:10px;">
        Setiap kombinasi Outlet + Kasir punya password sendiri. Bisa diubah, dihapus, atau ditambah.
      </p>
      <div id="passList"></div>

      <hr>
      <label>Tambah Password Baru</label>
      <div class="row" style="gap:8px; flex-wrap:wrap;">
        <div class="col" style="min-width:110px;">
          <select id="newPassOutlet">
            ${APP_CONFIG.outlets.map(o => `<option value="${o}">${o}</option>`).join("")}
          </select>
        </div>
        <div class="col" style="min-width:110px;">
          <select id="newPassKasir">
            ${APP_CONFIG.kasirList.map(k => `<option value="${k}">${k}</option>`).join("")}
          </select>
        </div>
        <div class="col" style="min-width:130px;">
          <input type="text" id="newPassValue" placeholder="Password baru">
        </div>
      </div>
      <button type="button" id="btnTambahPass" class="btn-tambah-qris" style="margin-top:8px;">+ Simpan Password</button>
    </div>

    <!-- ===== 3. TOOLS PEMELIHARAAN ===== -->
    <div class="card">
      <h2>🛠️ Tools Pemeliharaan</h2>
      <p style="font-size:0.82rem; color:#64748b; margin-bottom:10px;">
        Gunakan bila aplikasi terasa lambat/macet. Tidak menghapus data penting.
      </p>

      <div class="dev-tool-grid">
        <button type="button" class="dev-tool-btn" id="btnRefreshApp">
          <span>🔄 Refresh Aplikasi</span>
          <small>Reload soft tanpa hapus data</small>
        </button>
        <button type="button" class="dev-tool-btn warn" id="btnBersihkanCache">
          <span>🧹 Bersihkan Cache & Optimasi</span>
          <small>Hapus session, reset lockout</small>
        </button>
        <button type="button" class="dev-tool-btn" id="btnCekStorage">
          <span>📊 Cek Ukuran Storage</span>
          <small>${ukuran} terpakai</small>
        </button>
        <button type="button" class="dev-tool-btn" id="btnKompresGambar">
          <span>🗜️ Kompres Gambar</span>
          <small>Perkecil foto di localStorage</small>
        </button>

        <button type="button" class="dev-tool-btn warn" id="btnSyncFirestore">
          <span>Sync dari Firestore</span>
          <small>Tarik data terbaru dari cloud</small>
        </button>
        <button type="button" class="dev-tool-btn danger" id="btnMigrasiFirestore">
          <span>⬆Migrasi ke Firestore</span>
          <small>Upload semua data lokal ke cloud</small>
        </button>
      </div>

      <div class="security-info" style="margin-top:14px;">
        <b>🔒 Info Keamanan:</b><br>
        • Maks. ${MAX_ATTEMPT}× percobaan login, blok ${Math.round(BLOCK_MS / 1000)} detik<br>
        • Session otomatis logout setelah 8 jam<br>
        • Autocomplete password dinonaktifkan<br>
        • Semua data disimpan lokal (localStorage) — tidak ada server
      </div>
    </div>

    <!-- ===== 4. RESET DATA ===== -->
    <div class="card" style="border:2px solid var(--merah-teks); background:#fef2f2;">
      <h2 style="color:var(--merah-teks);">🗑️ Reset Data (Per Bagian)</h2>
      <p style="font-size:0.85rem; color:#64748b; margin-bottom:12px;">
        Tindakan tidak bisa dibatalkan.
      </p>

      <div class="dev-reset-grid">
        <button type="button" class="dev-tool-btn danger" id="btnResetPenjualan">
          <span>🗑️ Reset Penjualan Kasir</span>
          <small>${Object.keys(allKasir).length} sesi penjualan</small>
        </button>
        <button type="button" class="dev-tool-btn danger" id="btnResetAbsen">
          <span>🗑️ Reset Absen Kasir</span>
          <small>${Object.keys(absen).length} absen</small>
        </button>
        <button type="button" class="dev-tool-btn danger" id="btnResetStokGudang">
          <span>🗑️ Reset Stok Gudang</span>
          <small>${allGudangStok ? 11 : 0} field stok</small>
        </button>
        <button type="button" class="dev-tool-btn danger" id="btnResetFotoGudang">
          <span>🗑️ Reset Foto Gudang</span>
          <small>${allGudangFoto.length} foto bukti</small>
        </button>
        <button type="button" class="dev-tool-btn danger" id="btnResetKeuangan">
          <span>🗑️ Reset Laporan Keuangan</span>
          <small>Data LK + ${allLK.length} history</small>
        </button>
        <button type="button" class="dev-tool-btn danger" id="btnResetHistoryPenjualan">
          <span>🗑️ Reset History Penjualan Admin</span>
          <small>${Object.keys(muatJSON(KEY.penjualanHistory, {})).length} sesi (permanen)</small>
        </button>
      </div>
    </div>
  `;

  // ===== RENDER PASSWORD ROLE =====
  function renderRolePassList() {
    const box = $("rolePassList");
    const pm = getPasswordMap();
    const roles = ["gudang", "admin", "developer"];
    box.innerHTML = "";
    roles.forEach(role => {
      const val = pm[role] || "";
      const div = document.createElement("div");
      div.className = "pass-row";
      div.innerHTML = `
        <span class="pass-label">${role.charAt(0).toUpperCase() + role.slice(1)}</span>
        <input type="text" value="${val}" data-role-pass="${role}">
        <button type="button" class="btn-del-pass" data-reset-role="${role}" title="Reset ke default">↺</button>
      `;
      box.appendChild(div);
    });

    box.querySelectorAll("input[data-role-pass]").forEach(inp => {
      inp.addEventListener("change", (e) => {
        const role = e.target.dataset.rolePass;
        setRolePassword(role, e.target.value);
        alert(`Password ${role} tersimpan.`);
      });
    });

    box.querySelectorAll("[data-reset-role]").forEach(btn => {
      btn.addEventListener("click", () => {
        const role = btn.dataset.resetRole;
        if (!confirm(`Reset password ${role} ke default (${APP_CONFIG.password[role]})?`)) return;
        hapusRolePassword(role);
        renderRolePassList();
      });
    });
  }
  renderRolePassList();

  $("btnResetRolePass").addEventListener("click", () => {
    if (!confirm("Reset SEMUA password role (gudang, admin, developer) ke default?")) return;
    ["gudang", "admin", "developer"].forEach(r => hapusRolePassword(r));
    renderRolePassList();
    alert("Password role direset ke default.");
  });

  // ===== RENDER PASSWORD KASIR =====
  function renderPassList() {
    const box = $("passList");
    const pm = getPasswordMap();
    const obj = pm.kasir || {};
    const keys = Object.keys(obj);
    if (!keys.length) {
      box.innerHTML = `<p style="font-size:0.82rem; color:#94a3b8;">Belum ada password kasir terdaftar.</p>`;
      return;
    }
    box.innerHTML = "";
    keys.sort().forEach(k => {
      const [outlet, kasir] = k.split("|");
      const div = document.createElement("div");
      div.className = "pass-row";
      div.innerHTML = `
        <span class="pass-label">${outlet} · ${kasir}</span>
        <input type="text" value="${obj[k]}" data-pass-key="${k}">
        <button type="button" class="btn-del-pass" data-hapus-pass="${k}" title="Hapus">×</button>
      `;
      box.appendChild(div);
    });

    box.querySelectorAll("input[data-pass-key]").forEach(inp => {
      inp.addEventListener("change", (e) => {
        const key = e.target.dataset.passKey;
        const [outlet, kasir] = key.split("|");
        setKasirPassword(outlet, kasir, e.target.value);
        alert("Password kasir tersimpan.");
      });
    });
    box.querySelectorAll("[data-hapus-pass]").forEach(btn => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.hapusPass;
        if (!confirm(`Hapus password untuk ${key.replace("|", " · ")}?`)) return;
        const [outlet, kasir] = key.split("|");
        hapusKasirPassword(outlet, kasir);
        renderPassList();
      });
    });
  }
  renderPassList();

  $("btnTambahPass").addEventListener("click", () => {
    const outlet = $("newPassOutlet").value;
    const kasir = $("newPassKasir").value;
    const pass = $("newPassValue").value.trim();
    if (!pass) { alert("Password tidak boleh kosong."); return; }
    setKasirPassword(outlet, kasir, pass);
    $("newPassValue").value = "";
    renderPassList();
    alert(`Password untuk ${outlet} · ${kasir} disimpan.`);
  });

  // ===== TOOLS =====
  $("btnRefreshApp").addEventListener("click", () => {
    if (!confirm("Refresh aplikasi? Data tidak akan hilang.")) return;
    location.reload();
  });
  $("btnBersihkanCache").addEventListener("click", () => {
    if (!confirm("Bersihkan session + reset lockout? Data lain tetap aman.")) return;
    const sec = loadSecurity();
    sec.count = 0; sec.blockedUntil = 0;
    saveSecurity(sec);
    alert("Cache dibersihkan. Aplikasi akan reload.");
    location.reload();
  });
  $("btnCekStorage").addEventListener("click", () => {
    const size = getLocalStorageSize() * 2;
    const detail = Object.values(KEY).map(k => {
      const v = localStorage.getItem(k);
      return `${k}: ${v ? formatBytes(v.length * 2) : "0 B"}`;
    }).join("\n");
    alert(`Ukuran total localStorage: ${formatBytes(size)}\n\n${detail}`);
  });
  $("btnKompresGambar").addEventListener("click", () => {
    if (!confirm("Kompres semua foto di localStorage (kualitas 70%)? Bisa memakan waktu.")) return;
    kompresSemuaGambar();
  });
  $("btnSyncFirestore").addEventListener("click", async () => {
  if (!confirm("Tarik semua data terbaru dari Firestore ke device ini?")) return;
  await pullAllFromFirestore();
  alert("Sinkron selesai! Aplikasi akan reload.");
  location.reload();
  });

  $("btnMigrasiFirestore").addEventListener("click", async () => {
    if (!confirm("Upload semua data localStorage ke Firestore? Data di cloud akan tertimpa.")) return;
    const count = await pushAllToFirestore();
    alert(`Selesai! ${count} key diupload ke Firestore.`);
  });
   
  // ===== RESET DATA (async — hapus di localStorage + Firestore, tuntas) =====

  // Reset Penjualan = hapus penjualan + absen + QRIS + foto absen (semua data kasir)
  $("btnResetPenjualan").addEventListener("click", async () => {
    if (!confirm("Hapus SEMUA data kasir (penjualan + absen + QRIS + foto absen)? Tidak bisa dibatalkan!")) return;
    await hapusKeyDiFirestore(KEY.kasirHarian);
    await hapusKeyDiFirestore(KEY.absenHarian);
    alert("✅ Data kasir (penjualan + absen + QRIS + foto absen) dihapus tuntas.");
    bukaHalaman("dev-reset");
  });

  // Reset Absen = hanya absen + foto absen
  $("btnResetAbsen").addEventListener("click", async () => {
    if (!confirm("Hapus SEMUA data absen kasir (foto absen)? Tidak bisa dibatalkan!")) return;
    await hapusKeyDiFirestore(KEY.absenHarian);
    alert("✅ Data absen kasir dihapus.");
    bukaHalaman("dev-reset");
  });

  // Reset Stok Gudang = hapus stok + foto gudang (semua data gudang)
  $("btnResetStokGudang").addEventListener("click", async () => {
    if (!confirm("Hapus SEMUA data gudang (stok + foto bukti)? Tidak bisa dibatalkan!")) return;
    await hapusKeyDiFirestore(KEY.gudangStok);
    await hapusKeyDiFirestore(KEY.gudangFoto);
    alert("✅ Data gudang (stok + foto bukti) dihapus tuntas.");
    bukaHalaman("dev-reset");
  });

  // Reset Foto Gudang = hanya foto gudang
  $("btnResetFotoGudang").addEventListener("click", async () => {
    if (!confirm("Hapus SEMUA foto bukti gudang? Tidak bisa dibatalkan!")) return;
    await hapusKeyDiFirestore(KEY.gudangFoto);
    alert("✅ Foto bukti gudang dihapus.");
    bukaHalaman("dev-reset");
  });

  // Reset Laporan Keuangan = hapus LK + history LK
  $("btnResetKeuangan").addEventListener("click", async () => {
    if (!confirm("Hapus SEMUA laporan keuangan + history? Tidak bisa dibatalkan!")) return;
    await hapusKeyDiFirestore(KEY.laporanKeuangan);
    await hapusKeyDiFirestore(KEY.laporanKeuanganHistory);
    alert("✅ Data keuangan (laporan + history) dihapus.");
    bukaHalaman("dev-reset");
  });
 // Reset History Penjualan (data admin) — HAPUS ARSIP PERMANEN
  $("btnResetHistoryPenjualan").addEventListener("click", async () => {
    if (!confirm("Hapus SEMUA history penjualan admin?\n\nData di grafik & history admin akan HILANG TOTAL.\n\nTidak bisa dibatalkan!")) return;
    await hapusKeyDiFirestore(KEY.penjualanHistory);
    alert("✅ History penjualan admin dihapus.");
    bukaHalaman("dev-reset");
  });
}
// ===== Kompres semua gambar di localStorage =====
async function kompresSemuaGambar() {
  const compressDataUrl = (dataUrl, quality = 0.7) => new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      const MAX_W = 900;
      let w = img.width, h = img.height;
      if (w > MAX_W) { h = Math.round(h * MAX_W / w); w = MAX_W; }
      canvas.width = w; canvas.height = h;
      canvas.getContext("2d").drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL("image/jpeg", quality));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });

  let count = 0;

  // 1. Kompres foto absen
  const absen = muatJSON(KEY.absenHarian, {});
  for (const k of Object.keys(absen)) {
    if (absen[k].foto && absen[k].foto.startsWith("data:image")) {
      absen[k].foto = await compressDataUrl(absen[k].foto);
      count++;
    }
  }
  simpanJSON(KEY.absenHarian, absen);

  // 2. Kompres QRIS di kasir harian
  const kasir = muatJSON(KEY.kasirHarian, {});
  for (const k of Object.keys(kasir)) {
    if (Array.isArray(kasir[k].qrisData)) {
      for (const q of kasir[k].qrisData) {
        if (q.img && q.img.startsWith("data:image")) {
          q.img = await compressDataUrl(q.img);
          count++;
        }
      }
    }
  }
  simpanJSON(KEY.kasirHarian, kasir);

  // 3. Kompres foto gudang
  const gudangFoto = muatJSON(KEY.gudangFoto, []);
  for (const f of gudangFoto) {
    if (f.img && f.img.startsWith("data:image")) {
      f.img = await compressDataUrl(f.img);
      count++;
    }
  }
  simpanJSON(KEY.gudangFoto, gudangFoto);

  // 4. Kompres foto LK
  const lk = muatJSON(KEY.laporanKeuangan, null);
  if (lk && lk.fotoData && lk.fotoData.startsWith("data:image")) {
    lk.fotoData = await compressDataUrl(lk.fotoData);
    simpanJSON(KEY.laporanKeuangan, lk);
    count++;
  }

  alert(`Selesai! ${count} gambar dikompres.\nUkuran baru: ${formatBytes(getLocalStorageSize() * 2)}`);
  bukaHalaman("dev-reset");
}

// ===================== MODAL CLOSE & INIT =====================
function initModal() {
  document.querySelector(".modal-close").addEventListener("click", () => $("modalReview").style.display = "none");
  window.addEventListener("click", (e) => { if (e.target.id === "modalReview") $("modalReview").style.display = "none"; });
}

function matikanScrollAngka() {
  // Pakai event delegation — tangkap SEMUA input number,
  // baik yang sudah ada di DOM sekarang maupun yang dibuat nanti
  document.addEventListener("wheel", (e) => {
    const el = e.target;
    if (el && el.tagName === "INPUT" && el.type === "number") {
      e.preventDefault();
      el.blur();  // lepas fokus supaya tidak bisa di-scroll
    }
  }, { passive: false });

  // Cegah ArrowUp / ArrowDown mengubah nilai number
  document.addEventListener("keydown", (e) => {
    const el = e.target;
    if (el && el.tagName === "INPUT" && el.type === "number") {
      if (e.key === "ArrowUp" || e.key === "ArrowDown") e.preventDefault();
    }
  });
}

// ===================== BOOT =====================
(async function boot() {
  // 1. SELALU hapus session lama → paksa login ulang
  localStorage.removeItem(KEY.session);
  session = null;

  // 2. Tampilkan login page DULU (sebelum async apapun)
  $("loginPage").style.display = "flex";
  $("appPage").style.display = "none";

  // 3. Inisialisasi komponen login (harus dipanggil dulu biar tombol jalan)
  initLogin();
  initModal();

  // 4. Tunggu Firebase siap (maks 5 detik)
  await new Promise((resolve) => {
    if (window.FB_READY) return resolve();
    let waited = 0;
    const iv = setInterval(() => {
      waited += 100;
      if (window.FB_READY || waited >= 5000) {
        clearInterval(iv);
        resolve();
      }
    }, 100);
  });

  // 5. Pull data dari Firestore (biar dropdown + password terbaru)
  if (window.FB_READY) {
    console.log("🔄 Menarik data dari Firestore...");
    await pullAllFromFirestore();
    refreshLoginDropdowns();
  } else {
    console.warn("⚠️ Firebase tidak siap, hanya pakai localStorage");
  }

  // 6. Event listener logout
  $("btnLogout").addEventListener("click", () => {
    if (confirm("Logout dari akun ini?")) logout();
  });

  // 7. Touch activity (biar session gak expired saat user aktif)
  ["click", "keydown", "input"].forEach(ev =>
    document.addEventListener(ev, touchActivity, { passive: true })
  );

  // 8. Security atribut
  $("loginPassword").setAttribute("autocomplete", "off");
  $("loginPassword").setAttribute("spellcheck", "false");

  // 9. Matikan scroll angka
  matikanScrollAngka();

  if (window.FB_READY) {
    setInterval(async () => {
      if (document.visibilityState !== "visible") return;
      // ← Jangan sync saat user sedang di halaman Penjualan (tengah input)
      if (currentPage === "penjualan") return;
      await pullAllFromFirestore();
    }, 10000);   // ← 10 detik (lebih longgar)

    document.addEventListener("visibilitychange", async () => {
      if (document.visibilityState === "visible") {
        if (currentPage === "penjualan") return;   // ← skip
        await pullAllFromFirestore();
        if (currentPage && session) bukaHalaman(currentPage);
      }
    });
  }
})();
