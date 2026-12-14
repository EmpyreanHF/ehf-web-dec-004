/* =====================================================================
   EHF ASSISTANCE MODULE  —  /js/ehf-assistance.js
   Empyrean Humanitarian Foundation

   Powers three places in index.html (all just empty shells in the HTML):
     #ehfa-home-root      Home page  : horizontally scrollable "Votes of Thanks" card
     #ehfa-portal-root    assist-sec : Seek Assistance form + Beneficiary Vote-of-Thanks portal
     #ehfa-admin-root     admin-sec  : Case log, WhatsApp importer, invite links, moderation, CSV

   Firestore collections : ehf_assistance_inquiries, ehf_beneficiaries
   Settings document     : ehf_settings / thanks  { waNumber }   (writes go through server.js)
   Uses the page's existing Firebase (window.db) and Cloudinary (cloudName / uploadPreset).
   ===================================================================== */
(function () {
  'use strict';
  if (window.__ehfaLoaded) return;
  window.__ehfaLoaded = true;

  /* ───────────── CONFIG ───────────── */
  var INQ = 'ehf_assistance_inquiries', BEN = 'ehf_beneficiaries';
  var CFG_COL = 'ehf_settings', CFG_DOC = 'thanks'; /* public read-only; written via the backend */
  // Default Foundation WhatsApp desk (international format, digits only).
  // The admin can change it any time in Admin → Assistance Desk → Settings.
  var DEFAULT_WA = '2347035516509';
  var CATS = ['Medical & Health', 'Skill Acquisition & Empowerment', 'Education & Welfare', 'Emergency Relief'];
  var CATCOL = {
    'Medical & Health': '#0f766e',
    'Skill Acquisition & Empowerment': '#b45309',
    'Education & Welfare': '#1d4ed8',
    'Emergency Relief': '#b91c1c'
  };
  var STATUSES = ['Pending Review', 'Verified & Approved', 'Assisted / Closed'];
  var MAX_IMG = 12 * 1024 * 1024, MAX_VID = 80 * 1024 * 1024;

  var settings = { requireApproval: false, waNumber: DEFAULT_WA };
  var stories = [], inqs = [], bens = [], session = null;

  /* ───────────── HELPERS ───────────── */
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function DB() { return window.db || null; }
  function digits(s) { return String(s || '').replace(/\D/g, ''); }
  function ngPhone(p) {
    var d = digits(p); if (!d) return '';
    if (d.indexOf('234') === 0 && d.length >= 13) return d;
    if (d.charAt(0) === '0') return '234' + d.slice(1);
    if (d.length === 10) return '234' + d;
    return d;
  }
  function last10(p) { return digits(p).slice(-10); }
  function safeUrl(u) { u = String(u || ''); return /^https:\/\//i.test(u) ? u : ''; }
  function cld(u, t) { return u.indexOf('/upload/') > 0 ? u.replace('/upload/', '/upload/' + t + '/') : u; }
  function lagosDate() { return new Date(Date.now() + 3600000).toISOString().slice(0, 10); }
  function rand4() {
    if (window.crypto && crypto.getRandomValues) { var a = new Uint32Array(1); crypto.getRandomValues(a); return String(1000 + a[0] % 9000); }
    return String(1000 + Math.floor(Math.random() * 9000));
  }
  function deviceId() {
    var k = 'ehfa_dev', v = '';
    try { v = localStorage.getItem(k) || ''; } catch (e) { }
    if (!/^[A-Za-z0-9]{16,64}$/.test(v)) {
      var a = new Uint8Array(16);
      if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(a); else for (var i = 0; i < 16; i++) a[i] = Math.floor(Math.random() * 256);
      v = ''; for (var n = 0; n < a.length; n++) v += ('0' + a[n].toString(16)).slice(-2);
      try { localStorage.setItem(k, v); } catch (e) { }
    }
    return v;
  }
  function waLink(num, text) { return 'https://wa.me/' + digits(num) + '?text=' + encodeURIComponent(text); }
  function toast(msg) {
    var t = document.createElement('div'); t.className = 'ehfa-toast'; t.textContent = msg;
    document.body.appendChild(t);
    requestAnimationFrame(function () { t.classList.add('on'); });
    setTimeout(function () { t.classList.remove('on'); setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 300); }, 2600);
  }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) { return navigator.clipboard.writeText(text).then(function () { toast('Link copied'); }, fallback); }
    fallback();
    function fallback() {
      var t = document.createElement('textarea'); t.value = text; t.style.position = 'fixed'; t.style.opacity = '0';
      document.body.appendChild(t); t.select();
      try { document.execCommand('copy'); toast('Link copied'); } catch (e) { toast('Copy failed — long-press the link instead'); }
      document.body.removeChild(t);
    }
  }
  function waitForDb(cb) {
    var n = 0, iv = setInterval(function () {
      n++;
      if (DB() && window.firebase && firebase.firestore) { clearInterval(iv); cb(); }
      else if (n > 120) clearInterval(iv);
    }, 500);
  }

  /* ───────────── BACKEND API (all writes go through server.js) ───────────── */
  function api(path, body, token, method) {
    var h = { 'Content-Type': 'application/json' }; if (token) h.Authorization = 'Bearer ' + token;
    method = method || 'POST';
    return fetch(path, { method: method, headers: h, body: method === 'GET' ? undefined : JSON.stringify(body || {}) })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok || j.ok === false) { var e = new Error(j.error || 'Request failed'); e.status = r.status; throw e; }
          return j;
        });
      });
  }
  function adminTok() { try { return sessionStorage.getItem('ehf_admin_token') || ''; } catch (e) { return ''; } }

  /* ───────────── STYLES (solid colours, theme-aware, no gradients) ───────────── */
  var CSS = [
    '.ehfa-home{margin-top:70px;margin-bottom:50px}',
    '.ehfa-head{display:flex;flex-wrap:wrap;gap:14px;justify-content:space-between;align-items:flex-end;margin-bottom:18px}',
    '.ehfa-eyebrow{font:800 .64rem "Montserrat",sans-serif;letter-spacing:2.5px;text-transform:uppercase;color:#0f766e}',
    '[data-theme="dark"] .ehfa-eyebrow{color:#34d399}',
    '.ehfa-h2{font:900 1.45rem/1.25 "Montserrat",sans-serif;margin:6px 0 6px;color:var(--text-main)}',
    '.ehfa-p{font-size:.86rem;line-height:1.55;opacity:.72;margin:0;color:var(--text-main)}',
    '.ehfa-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center}',
    '.ehfa-btn{appearance:none;-webkit-appearance:none;border:0;border-radius:12px;padding:12px 18px;font:800 .72rem "Montserrat",sans-serif;letter-spacing:.8px;text-transform:uppercase;cursor:pointer;min-height:44px;text-decoration:none;display:inline-flex;align-items:center;justify-content:center;gap:8px;margin:0;width:auto;transition:transform .15s,opacity .15s}',
    '.ehfa-btn:active{transform:scale(.97)}.ehfa-btn[disabled]{opacity:.55;cursor:not-allowed}',
    '.ehfa-btn.pri{background:#3A0764;color:#FFD101}',
    '[data-theme="dark"] .ehfa-btn.pri{background:#FFD101;color:#3A0764}',
    '.ehfa-btn.ghost{background:transparent;border:1.5px solid var(--border);color:var(--text-main)}',
    '.ehfa-btn.wa{background:#25D366;color:#06210f}',
    '.ehfa-btn.block{width:100%}',
    '.ehfa-arrow{appearance:none;-webkit-appearance:none;width:44px;height:44px;border-radius:50%;border:1.5px solid var(--border);background:var(--bg-card);color:var(--text-main);font-size:1.05rem;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;padding:0;margin:0}',
    '.ehfa-track{display:flex;gap:16px;overflow-x:auto;scroll-snap-type:x mandatory;padding:4px 2px 16px;scroll-behavior:smooth;-webkit-overflow-scrolling:touch;scrollbar-width:thin}',
    '.ehfa-card{flex:0 0 min(86%,330px);scroll-snap-align:start;background:var(--bg-card);border:1.5px solid var(--border);border-radius:20px;overflow:hidden;box-shadow:var(--card-shadow);display:flex;flex-direction:column;justify-content:space-between}',
    '.ehfa-media{position:relative;height:210px;background:#000}',
    '.ehfa-media img,.ehfa-media video{width:100%;height:100%;object-fit:cover;display:block}',
    '.ehfa-media.zoom{cursor:zoom-in;-webkit-tap-highlight-color:transparent}',
    '.ehfa-expand{position:absolute;top:10px;right:10px;width:38px;height:38px;border-radius:50%;border:0;background:rgba(0,0,0,.55);color:#fff;display:inline-flex;align-items:center;justify-content:center;padding:0;margin:0;cursor:pointer;z-index:2;-webkit-backdrop-filter:blur(4px);backdrop-filter:blur(4px)}',
    '.ehfa-expand svg{width:18px;height:18px;pointer-events:none}',
    '.ehfa-badge{position:absolute;top:12px;left:12px;color:#fff;font:800 .6rem "Montserrat",sans-serif;letter-spacing:.8px;text-transform:uppercase;padding:6px 10px;border-radius:8px}',
    '.ehfa-body{padding:18px 18px 14px;display:flex;flex-direction:column;gap:12px}',
    '.ehfa-name{font:800 1.02rem "Montserrat",sans-serif;margin:0;color:var(--text-main);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}',
    '.ehfa-meta{font-size:.74rem;opacity:.65;margin:3px 0 0;color:var(--text-main)}',
    '.ehfa-support{font-size:.74rem;font-weight:700;padding:8px 12px;border-radius:10px;background:#fff4c2;color:#6b4e00;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}',
    '[data-theme="dark"] .ehfa-support{background:rgba(255,209,1,.14);color:#FFD101}',
    '.ehfa-quote{margin:0;border-left:3px solid #0f766e;padding:2px 0 2px 12px;font-size:.84rem;line-height:1.6;font-style:italic;color:var(--text-main);display:-webkit-box;-webkit-line-clamp:5;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}',
    '.ehfa-more{display:none;align-self:center;width:40px;height:30px;border-radius:15px;border:1.5px solid var(--border);background:var(--bg-card);color:#0f766e;align-items:center;justify-content:center;padding:0;margin:-4px 0 0;cursor:pointer;-webkit-tap-highlight-color:transparent}',
    '[data-theme="dark"] .ehfa-more{color:#34d399}',
    '.ehfa-card.has-more .ehfa-more{display:inline-flex}',
    '.ehfa-more svg{width:20px;height:20px;pointer-events:none}',
    /* fullscreen viewer + full-story sheet */
    '.ehfa-view{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.94);padding:env(safe-area-inset-top,0) 0 env(safe-area-inset-bottom,0)}',
    '.ehfa-view img,.ehfa-view video{max-width:100%;max-height:100%;width:auto;height:auto;object-fit:contain;display:block}',
    '.ehfa-view-x{position:absolute;top:calc(env(safe-area-inset-top,0px) + 14px);right:14px;width:46px;height:46px;border-radius:50%;border:0;background:rgba(255,255,255,.18);color:#fff;font-size:1.5rem;line-height:1;display:flex;align-items:center;justify-content:center;padding:0;margin:0;cursor:pointer;z-index:2}',
    '.ehfa-sheet{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,.6)}',
    '.ehfa-sheet-in{position:relative;width:100%;max-width:560px;max-height:85vh;overflow-y:auto;-webkit-overflow-scrolling:touch;background:var(--bg-card);color:var(--text-main);border-radius:24px 24px 0 0;padding:26px 22px calc(26px + env(safe-area-inset-bottom,0px));box-shadow:0 -10px 40px rgba(0,0,0,.35)}',
    '.ehfa-sheet-in .ehfa-quote{display:block;-webkit-line-clamp:unset;overflow:visible;font-size:.95rem;margin-top:14px}',
    '.ehfa-sheet-in .ehfa-name,.ehfa-sheet-in .ehfa-support{display:block;-webkit-line-clamp:unset;overflow:visible}',
    '.ehfa-sheet-in .ehfa-support{margin-top:12px}',
    '.ehfa-sheet-x{position:absolute;top:12px;right:12px;width:40px;height:40px;border-radius:50%;border:1.5px solid var(--border);background:transparent;color:var(--text-main);font-size:1.3rem;line-height:1;display:flex;align-items:center;justify-content:center;padding:0;margin:0;cursor:pointer}',
    '.ehfa-sheet-in .ehfa-name{padding-right:44px}',
    '.ehfa-foot{display:flex;justify-content:space-between;align-items:center;padding:12px 18px;border-top:1px solid var(--border);font-size:.7rem;color:var(--text-main)}',
    '.ehfa-share{display:inline-flex;align-items:center;justify-content:center;width:34px;height:34px;border:0;border-radius:50%;background:#3b0867;color:#f7cf18;cursor:pointer;flex:none}.ehfa-share svg{width:16px;height:16px}',
    '.ehfa-foot span:first-child{opacity:.6}.ehfa-foot span:last-child{color:#0f766e;font-weight:800}',
    '[data-theme="dark"] .ehfa-foot span:last-child{color:#34d399}',
    '.ehfa-empty{padding:34px 18px;text-align:center;font-size:.86rem;opacity:.65;color:var(--text-main);background:var(--bg-card);border:1.5px dashed var(--border);border-radius:20px;width:100%}',
    /* portal */
    '.ehfa-wrap{max-width:900px;margin:0 auto;padding:6px 6px 40px;color:var(--text-main)}',
    '.ehfa-tabs{display:flex;gap:6px;background:var(--bg-card);border:1.5px solid var(--border);padding:6px;border-radius:14px;margin:18px 0 22px;overflow-x:auto}',
    '.ehfa-tab{appearance:none;-webkit-appearance:none;flex:1;white-space:nowrap;border:0;background:transparent;color:var(--text-main);font:800 .72rem "Montserrat",sans-serif;letter-spacing:.8px;text-transform:uppercase;padding:12px 14px;border-radius:10px;cursor:pointer;min-height:44px;margin:0;width:auto;opacity:.7}',
    '.ehfa-tab.on{background:#3A0764;color:#FFD101;opacity:1}',
    '[data-theme="dark"] .ehfa-tab.on{background:#FFD101;color:#3A0764}',
    '.ehfa-grid2{display:grid;grid-template-columns:1fr;gap:18px}',
    '@media(min-width:760px){.ehfa-grid2.split{grid-template-columns:2fr 3fr}.ehfa-row2{grid-template-columns:1fr 1fr!important}}',
    '.ehfa-panel{background:var(--bg-card);border:1.5px solid var(--border);border-radius:20px;padding:22px 20px;box-shadow:var(--card-shadow)}',
    '.ehfa-panel h3{font:900 1.05rem "Montserrat",sans-serif;margin:0 0 12px;color:var(--text-main)}',
    '.ehfa-steps{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:12px;font-size:.84rem;line-height:1.55}',
    '.ehfa-steps b.n{display:inline-flex;width:24px;height:24px;border-radius:50%;background:#3A0764;color:#FFD101;align-items:center;justify-content:center;font-size:.72rem;margin-right:10px;flex:none}',
    '[data-theme="dark"] .ehfa-steps b.n{background:#FFD101;color:#3A0764}',
    '.ehfa-steps li{display:flex;align-items:flex-start}',
    '.ehfa-note{margin-top:16px;padding:12px 14px;border-radius:12px;border:1px solid var(--border);font-size:.74rem;line-height:1.5;opacity:.85}',
    '.ehfa-form{display:flex;flex-direction:column;gap:14px}',
    '.ehfa-row2{display:grid;grid-template-columns:1fr;gap:14px}',
    '.ehfa-lb{display:block;font:800 .62rem "Montserrat",sans-serif;letter-spacing:1.6px;text-transform:uppercase;opacity:.7;margin-bottom:6px;color:var(--text-main)}',
    '.ehfa-in{width:100%;padding:14px;border-radius:10px;border:2px solid var(--border);background:var(--input-bg);color:var(--text-main);font:600 .9rem "Inter",sans-serif;outline:none;margin:0;box-sizing:border-box}',
    '.ehfa-in:focus{border-color:#3A0764}[data-theme="dark"] .ehfa-in:focus{border-color:#FFD101}',
    'textarea.ehfa-in{resize:vertical;min-height:96px}',
    '.ehfa-chk{display:flex;align-items:center;gap:10px;font-size:.78rem}',
    '.ehfa-chk input{width:18px;height:18px;accent-color:#3A0764}',
    '.ehfa-err{color:#b91c1c;font-size:.8rem;font-weight:700;margin:0}[data-theme="dark"] .ehfa-err{color:#f87171}',
    '.ehfa-ticket{margin-top:16px;padding:16px;border-radius:14px;border:1.5px solid #0f766e;background:#ecfdf5;color:#064e3b;display:flex;flex-direction:column;gap:10px}',
    '[data-theme="dark"] .ehfa-ticket{background:rgba(15,118,110,.18);color:#d1fae5}',
    '.ehfa-ticket .id{font:800 1rem "Courier New",monospace;word-break:break-all}',
    '.ehfa-ticket small{font-size:.74rem;line-height:1.5;opacity:.9}',
    '.ehfa-prog{height:8px;border-radius:99px;background:var(--border);overflow:hidden;display:none}',
    '.ehfa-prog i{display:block;height:100%;width:0;background:#0f766e;transition:width .2s}',
    '.ehfa-verified{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;padding-bottom:14px;margin-bottom:16px;border-bottom:1px solid var(--border)}',
    '.ehfa-linkbtn{appearance:none;background:none;border:0;color:var(--text-main);opacity:.7;text-decoration:underline;font-size:.76rem;cursor:pointer;padding:6px;margin:0;width:auto}',
    '.ehfa-success{text-align:center;padding:30px 12px}.ehfa-success h3{font:900 1.2rem "Montserrat",sans-serif;margin:0 0 8px}.ehfa-success p{font-size:.88rem;line-height:1.6;opacity:.8;margin:0 0 16px}',
    '.ehfa-toast{position:fixed;left:50%;bottom:90px;transform:translate(-50%,20px);background:#111827;color:#fff;padding:12px 18px;border-radius:12px;font:700 .8rem "Montserrat",sans-serif;opacity:0;transition:all .25s;z-index:200000;pointer-events:none;max-width:90vw;text-align:center}',
    '.ehfa-toast.on{opacity:1;transform:translate(-50%,0)}',
    /* admin */
    '#ehfa-admin-panel{background:rgba(2,6,23,.98);border:2px solid rgba(255,215,0,.3);border-radius:28px;padding:34px 30px;margin-bottom:50px;color:#e6e9f2;font-family:"Montserrat",system-ui,sans-serif;text-align:left}',
    '#ehfa-admin-panel *{box-sizing:border-box}',
    '#ehfa-admin-panel .ad-title{color:var(--gold);font-weight:900;font-size:1.1rem;text-transform:uppercase;letter-spacing:1px;margin:0 0 6px;display:flex;align-items:center;gap:10px}',
    '#ehfa-admin-panel .ad-sub{color:rgba(255,255,255,.5);font-size:.84rem;margin:0 0 20px}',
    '#ehfa-admin-panel .ad-card{background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.09);border-radius:18px;padding:18px;margin-top:14px}',
    '#ehfa-admin-panel .ad-h{font-size:.66rem;font-weight:900;letter-spacing:2px;text-transform:uppercase;color:var(--gold);margin:0 0 12px}',
    '#ehfa-admin-panel .ad-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px}',
    '#ehfa-admin-panel .ad-stat{background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08);border-radius:14px;padding:12px 14px}',
    '#ehfa-admin-panel .ad-stat b{display:block;font-size:1.4rem;font-weight:900;color:#fff}',
    '#ehfa-admin-panel .ad-stat span{font-size:.58rem;font-weight:800;letter-spacing:1.6px;text-transform:uppercase;color:rgba(255,255,255,.5)}',
    '#ehfa-admin-panel .ad-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr));gap:10px}',
    '#ehfa-admin-panel .ad-in{width:100%;padding:12px 14px;border-radius:10px;border:1.5px solid rgba(255,255,255,.18);background:#0b1224;color:#fff;font:600 .82rem "Inter",sans-serif;margin:0;outline:none}',
    '#ehfa-admin-panel .ad-in:focus{border-color:var(--gold)}',
    '#ehfa-admin-panel .ad-btn{appearance:none;-webkit-appearance:none;border:0;border-radius:10px;padding:11px 16px;font:800 .68rem "Montserrat",sans-serif;letter-spacing:.8px;text-transform:uppercase;cursor:pointer;min-height:42px;margin:0;width:auto;text-decoration:none;display:inline-flex;align-items:center;justify-content:center;gap:6px}',
    '#ehfa-admin-panel .ad-btn.gold{background:var(--gold);color:#000}',
    '#ehfa-admin-panel .ad-btn.line{background:transparent;border:1.5px solid rgba(255,255,255,.22);color:#fff}',
    '#ehfa-admin-panel .ad-btn.wa{background:#25D366;color:#06210f}',
    '#ehfa-admin-panel .ad-btn.red{background:#b91c1c;color:#fff}',
    '#ehfa-admin-panel .ad-btn.grn{background:#0f766e;color:#fff}',
    '#ehfa-admin-panel .ad-row{display:flex;flex-wrap:wrap;gap:10px;align-items:center}',
    '#ehfa-admin-panel .ad-chk{display:flex;align-items:center;gap:10px;font-size:.8rem;font-weight:600}',
    '#ehfa-admin-panel .fa-top{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px}',
    '#ehfa-admin-panel .fa-badge{font-size:.66rem;font-weight:900;letter-spacing:1px;text-transform:uppercase;padding:6px 12px;border-radius:999px;background:rgba(255,255,255,.12);color:#fff}',
    '#ehfa-admin-panel .fa-badge.on{background:#0f766e}',
    '#ehfa-admin-panel .fa-badge.sch{background:#b45309}',
    '#ehfa-admin-panel .fa-hint{font-size:.76rem;line-height:1.55;color:rgba(255,255,255,.62);margin:8px 0 0}',
    '#ehfa-admin-panel .fa-lbl{display:block;margin:14px 0 6px;font-size:.7rem;font-weight:800;letter-spacing:.6px;color:rgba(255,255,255,.75)}',
    '#ehfa-admin-panel .fa-lbl small{font-weight:600;color:rgba(255,255,255,.45)}',
    '#ehfa-admin-panel textarea.ad-in{min-height:84px;resize:vertical}',
    '#ehfa-admin-panel .fa-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(104px,1fr));gap:10px;margin-top:10px}',
    '#ehfa-admin-panel .fa-card{border:1px solid rgba(255,255,255,.12);border-radius:12px;overflow:hidden;background:#0b1224}',
    '#ehfa-admin-panel .fa-th{aspect-ratio:3/4;background:#000}',
    '#ehfa-admin-panel .fa-th img,#ehfa-admin-panel .fa-th video{display:block;width:100%;height:100%;object-fit:cover}',
    '#ehfa-admin-panel .fa-ac{display:flex;gap:4px;padding:6px}',
    '#ehfa-admin-panel .fa-ac button{flex:1;min-height:34px;border:0;border-radius:8px;background:rgba(255,255,255,.1);color:#fff;font-size:.8rem;font-weight:800;cursor:pointer}',
    '#ehfa-admin-panel .fa-ac button.x{background:#b91c1c}',
    '#ehfa-admin-panel .fa-bar{position:sticky;bottom:calc(86px + env(safe-area-inset-bottom,0px));z-index:5;margin-top:16px;padding:10px 0;background:#0b1224;border-top:1px solid rgba(255,255,255,.12)}',
    '#ehfa-admin-panel .ad-chk input{width:18px;height:18px;accent-color:var(--gold)}',
    '#ehfa-admin-panel .ad-case{border:1px solid rgba(255,255,255,.09);border-radius:16px;padding:14px;margin-top:10px;background:rgba(255,255,255,.03)}',
    '#ehfa-admin-panel .ad-case .top{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;align-items:flex-start}',
    '#ehfa-admin-panel .ad-case .cid{font:800 .84rem "Courier New",monospace;color:#34d399}',
    '#ehfa-admin-panel .ad-case .pin{font-size:.68rem;color:rgba(255,255,255,.55);margin-top:2px}',
    '#ehfa-admin-panel .ad-inv{margin-top:12px;padding:12px;border-radius:12px;border:1px solid rgba(250,204,21,.45);background:rgba(250,204,21,.08)}',
    '#ehfa-admin-panel .ad-inv.off{border-style:dashed;border-color:rgba(255,255,255,.25);background:none;color:rgba(255,255,255,.6);font-size:.74rem}',
    '#ehfa-admin-panel .ad-inv-h{font-size:.62rem;letter-spacing:2px;text-transform:uppercase;font-weight:800;color:#facc15;margin-bottom:8px}',
    '#ehfa-admin-panel .ad-inv-g{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px}',
    '#ehfa-admin-panel .ad-inv-g span{display:block;font-size:.58rem;letter-spacing:1.4px;text-transform:uppercase;color:rgba(255,255,255,.55)}',
    '#ehfa-admin-panel .ad-inv-g b{font-size:.92rem;letter-spacing:.5px;word-break:break-all}',
    '#ehfa-admin-panel .ad-inv-l{font-size:.64rem;color:rgba(255,255,255,.55);word-break:break-all;margin-bottom:10px;max-height:2.6em;overflow:hidden}',
    '#ehfa-admin-panel .ad-inv-n{font-size:.68rem;color:rgba(255,255,255,.6);margin-top:8px}',
    '#ehfa-admin-panel .ad-case .who{font-weight:800;font-size:.9rem;margin-top:8px}',
    '#ehfa-admin-panel .ad-case .sub{font-size:.74rem;color:rgba(255,255,255,.55);margin-top:2px}',
    '#ehfa-admin-panel .ad-case .det{font-size:.78rem;color:rgba(255,255,255,.78);margin:10px 0;line-height:1.5}',
    '#ehfa-admin-panel .ad-tag{display:inline-block;font-size:.6rem;font-weight:800;letter-spacing:.8px;text-transform:uppercase;padding:4px 9px;border-radius:7px;color:#fff;margin-right:6px}',
    '#ehfa-admin-panel .ad-tag.gr{background:#334155}',
    '#ehfa-admin-panel .ad-empty{padding:22px 10px;text-align:center;color:rgba(255,255,255,.45);font-size:.8rem}',
    '#ehfa-admin-panel .ad-mod{display:flex;gap:12px;align-items:flex-start;border:1px solid rgba(255,255,255,.09);border-radius:14px;padding:12px;margin-top:10px;background:rgba(255,255,255,.03)}',
    '#ehfa-admin-panel .ad-mod .th{width:72px;height:72px;border-radius:10px;background:#000;overflow:hidden;flex:none}',
    '#ehfa-admin-panel .ad-mod .th img,#ehfa-admin-panel .ad-mod .th video{width:100%;height:100%;object-fit:cover}',
    '#ehfa-admin-panel .ad-mod .tx{flex:1;min-width:0}',
    '#ehfa-admin-panel .ad-mod .tx b{font-size:.82rem}',
    '#ehfa-admin-panel .ad-mod .tx p{font-size:.76rem;color:rgba(255,255,255,.7);font-style:italic;margin:4px 0 8px;line-height:1.5}',
    '#admin-sec #ehfa-admin-panel .ad-title{color:var(--gold) !important}',
    '#admin-sec #ehfa-admin-panel .ad-sub{color:rgba(255,255,255,.5) !important}',
    '#admin-sec #ehfa-admin-panel .ad-mod .tx p{color:rgba(255,255,255,.7) !important}',
    '#admin-sec #ehfa-admin-panel .ad-mod .tx .ad-mod-meta{font-size:.66rem;color:rgba(255,255,255,.5)}',
    '@media(max-width:560px){#ehfa-admin-panel{padding:24px 14px;border-radius:22px}}'
  ].join('\n');
  function injectCss() {
    if ($('ehfa-css')) return;
    var s = document.createElement('style'); s.id = 'ehfa-css'; s.textContent = CSS; document.head.appendChild(s);
  }

  /* ───────────── SETTINGS ───────────── */
  function applySettings(d) {
    if (!d) return;
    if (typeof d.requireApproval === 'boolean') settings.requireApproval = d.requireApproval;
    if (d.waNumber && digits(d.waNumber).length >= 10) settings.waNumber = digits(d.waNumber);
  }
  function loadSettings() {
    if (!DB()) return Promise.resolve(settings);
    return DB().collection(CFG_COL).doc(CFG_DOC).get().then(function (s) { if (s.exists) applySettings(s.data()); return settings; }, function () { return settings; });
  }

  /* ═════════════ 1. HOME PAGE — SCROLLABLE VOTES OF THANKS CARD ═════════════ */
  function buildHome() {
    var r = $('ehfa-home-root'); if (!r || r.getAttribute('data-ready')) return;
    r.setAttribute('data-ready', '1'); r.className = 'ehfa-home';
    r.innerHTML =
      '<div class="ehfa-head"><div><span class="ehfa-eyebrow">Verified community impact</span>' +
      '<h2 class="ehfa-h2">Beneficiaries’ Votes of Thanks</h2>' +
      '<p class="ehfa-p">Messages, photos and videos shared directly by people assisted by Empyrean Humanitarian Foundation.</p></div>' +
      '<div class="ehfa-actions"><button type="button" class="ehfa-arrow" id="ehfa-prev" aria-label="Scroll left">&#8592;</button>' +
      '<button type="button" class="ehfa-arrow" id="ehfa-next" aria-label="Scroll right">&#8594;</button>' +
      '<button type="button" class="ehfa-btn ghost" data-go="inq">Seek Assistance</button>' +
      '<button type="button" class="ehfa-btn pri" data-go="ben">Beneficiary Login</button></div></div>' +
      '<div class="ehfa-track" id="ehfa-track"></div>';
    r.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('[data-go]');
      if (b) { openPortal(b.getAttribute('data-go')); return; }
      if (e.target.id === 'ehfa-prev') $('ehfa-track').scrollBy({ left: -350, behavior: 'smooth' });
      if (e.target.id === 'ehfa-next') $('ehfa-track').scrollBy({ left: 350, behavior: 'smooth' });
      var sb = e.target.closest && e.target.closest('[data-share]');   /* v20261214 */
      if (sb) { shareStory(+sb.getAttribute('data-share')); return; }
      var mb = e.target.closest && e.target.closest('[data-more]');
      if (mb) { openStorySheet(+mb.getAttribute('data-more')); return; }
      var zm = e.target.closest && e.target.closest('[data-zoom]');
      if (zm) { e.preventDefault(); openViewer(+zm.getAttribute('data-zoom')); return; }
    });
    $('ehfa-track').addEventListener('play', function (e) {
      [].forEach.call($('ehfa-track').querySelectorAll('video'), function (v) { if (v !== e.target) v.pause(); });
    }, true);
    renderStories();
  }
  function renderStories() {
    var t = $('ehfa-track'); if (!t) return;
    if (!stories.length) { t.innerHTML = '<div class="ehfa-empty">Stories from the people we have supported will appear here.</div>'; return; }
    t.innerHTML = stories.map(function (b, i) {
      var url = safeUrl(b.mediaUrl), cat = CATS.indexOf(b.category) > -1 ? b.category : 'Humanitarian Support';
      var media = !url ? '' : (b.mediaType === 'video'
        ? '<video src="' + esc(url) + '" controls playsinline preload="metadata"></video>' +
          '<button type="button" class="ehfa-expand" data-zoom="' + i + '" aria-label="View full screen">' + ICO_EXPAND + '</button>'
        : '<img src="' + esc(cld(url, 'f_auto,q_auto,w_800,c_fill,h_420')) + '" alt="' + esc(b.name) + '" loading="lazy" onerror="this.style.display=\'none\'">');
      var zoomable = url && b.mediaType !== 'video';
      return '<article class="ehfa-card"><div><div class="ehfa-media' + (zoomable ? ' zoom' : '') + '"' + (zoomable ? ' data-zoom="' + i + '" role="button" aria-label="View photo full screen"' : '') + '>' + media +
        '<span class="ehfa-badge" style="background:' + (CATCOL[cat] || '#334155') + '">' + esc(cat) + '</span></div>' +
        '<div class="ehfa-body"><div><h3 class="ehfa-name">' + esc(b.name) + '</h3><p class="ehfa-meta">' + esc(b.location) + ' • ' + esc(b.date) + '</p></div>' +
        '<div class="ehfa-support">Support: ' + esc(b.supportSummary) + '</div>' +
        '<blockquote class="ehfa-quote">“' + esc(b.voteOfThanks) + '”</blockquote>' +
        '<button type="button" class="ehfa-more" data-more="' + i + '" aria-label="Read full story" title="Read full story">' + ICO_CHEV + '</button></div></div>' +
        '<div class="ehfa-foot"><span>Submitted by beneficiary</span><button type="button" class="ehfa-share" data-share="' + i + '" aria-label="Share this story" title="Share">' + ICO_SHARE + '</button><span>&#10003; Verified Story</span></div></article>';
    }).join('');
    checkClamp();
  }

  /* ───── clamp detection, full-story sheet and fullscreen media viewer ───── */
  var ICO_SHARE = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 10.6l6.8-4M8.6 13.4l6.8 4" stroke="currentColor" stroke-width="1.8" fill="none"/></svg>';
  /* v20261214: share a Vote of Thanks — link /s/v/<id> carries the beneficiary's own photo / video frame */
  function shareStory(i) {
    var b = stories[i]; if (!b || !b.id) return;
    var url = 'https://empyreanhumanitarianfoundation.com/s/v/' + encodeURIComponent(b.id);
    if (window.ehfShare) { window.ehfShare({ dataset: { url: url, title: encodeURIComponent('Vote of Thanks') } }); return; }
    if (navigator.share) { navigator.share({ url: url }).catch(function () {}); return; }
    try { navigator.clipboard.writeText(url); } catch (e) {}
  }
  var _voteDone = '';
  function ehfaDeepVote() {
    var m = /[?&]vote=([A-Za-z0-9-]+)/.exec(location.hash || ''); if (!m || !stories.length || _voteDone === m[1]) return;
    var id = m[1], idx = -1; stories.forEach(function (b, k) { if (b.id === id) idx = k; }); if (idx < 0) return;
    _voteDone = id;
    if (window.showSec) window.showSec('home-sec');
    setTimeout(function () { var t = $('ehfa-track'), c = t && t.children[idx]; if (c) c.scrollIntoView({ block: 'center', inline: 'center' }); openStorySheet(idx); }, 700);
  }
  window.addEventListener('hashchange', ehfaDeepVote);
  var ICO_CHEV = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>';
  var ICO_EXPAND = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>';
  function checkClamp() {
    var t = $('ehfa-track'); if (!t) return;
    [].forEach.call(t.querySelectorAll('.ehfa-card'), function (c) {
      var over = false;
      [].forEach.call(c.querySelectorAll('.ehfa-name,.ehfa-support,.ehfa-quote'), function (el) {
        if (el.scrollHeight > el.clientHeight + 1) over = true;
      });
      c.classList.toggle('has-more', over);
    });
  }
  window.addEventListener('resize', checkClamp);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(checkClamp);
  setTimeout(checkClamp, 600);

  var lockCount = 0, prevOverflow = '';
  function lockScroll(on) {
    if (on) { if (!lockCount++) { prevOverflow = document.body.style.overflow; document.body.style.overflow = 'hidden'; } }
    else if (lockCount > 0 && !--lockCount) document.body.style.overflow = prevOverflow;
  }
  function closeLayer(el, onKey) {
    if (!el.parentNode) return;
    document.removeEventListener('keydown', onKey);
    el.parentNode.removeChild(el); lockScroll(false);
  }
  function openViewer(i) {
    var b = stories[i]; if (!b) return;
    var url = safeUrl(b.mediaUrl); if (!url) return;
    var el = document.createElement('div'); el.className = 'ehfa-view'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true');
    el.innerHTML = (b.mediaType === 'video'
      ? '<video src="' + esc(url) + '" controls autoplay playsinline></video>'
      : '<img src="' + esc(cld(url, 'f_auto,q_auto,w_1600,c_limit')) + '" alt="' + esc(b.name) + '">') +
      '<button type="button" class="ehfa-view-x" aria-label="Close">&times;</button>';
    function onKey(e) { if (e.key === 'Escape') closeLayer(el, onKey); }
    el.addEventListener('click', function (e) {
      if (e.target.tagName === 'VIDEO') return;
      closeLayer(el, onKey);
    });
    document.addEventListener('keydown', onKey);
    lockScroll(true); document.body.appendChild(el);
    [].forEach.call($('ehfa-track').querySelectorAll('video'), function (v) { v.pause(); });
  }
  function openStorySheet(i) {
    var b = stories[i]; if (!b) return;
    var el = document.createElement('div'); el.className = 'ehfa-sheet'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true');
    el.innerHTML = '<div class="ehfa-sheet-in"><button type="button" class="ehfa-sheet-x" aria-label="Close">&times;</button>' +
      '<h3 class="ehfa-name">' + esc(b.name) + '</h3><p class="ehfa-meta">' + esc(b.location) + ' • ' + esc(b.date) + '</p>' +
      '<div class="ehfa-support">Support: ' + esc(b.supportSummary) + '</div>' +
      '<blockquote class="ehfa-quote">“' + esc(b.voteOfThanks) + '”</blockquote></div>';
    function onKey(e) { if (e.key === 'Escape') closeLayer(el, onKey); }
    el.addEventListener('click', function (e) {
      if (e.target === el || e.target.closest('.ehfa-sheet-x')) closeLayer(el, onKey);
    });
    document.addEventListener('keydown', onKey);
    lockScroll(true); document.body.appendChild(el);
  }
  function startPublicListener() {
    try {
      DB().collection(BEN).where('approved', '==', true).limit(40).onSnapshot(function (s) {
        var a = []; s.forEach(function (d) { a.push(d.data()); });
        a.sort(function (x, y) { return (y.createdAtMs || 0) - (x.createdAtMs || 0); });
        stories = a; renderStories(); ehfaDeepVote();
      }, function () { renderStories(); });
    } catch (e) { renderStories(); }
  }

  /* ═════════════ 2. PUBLIC PORTAL — SEEK ASSISTANCE + BENEFICIARY LOGIN ═════════════ */
  function catOptions() { return CATS.map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + '</option>'; }).join(''); }
  function buildPortal() {
    var r = $('ehfa-portal-root'); if (!r || r.getAttribute('data-ready')) return;
    r.setAttribute('data-ready', '1');
    r.innerHTML =
      '<div class="ehfa-wrap">' +
      '<span class="ehfa-eyebrow">Empyrean Humanitarian Foundation</span>' +
      '<h2 class="ehfa-h2">Assistance Desk</h2>' +
      '<p class="ehfa-p">Request support through our WhatsApp desk, or log in as a beneficiary to share your Vote of Thanks.</p>' +
      '<div class="ehfa-tabs"><button type="button" class="ehfa-tab on" data-tab="inq">1. Seek Assistance</button><button type="button" class="ehfa-tab" data-tab="ben">2. Beneficiary Vote of Thanks</button></div>' +

      /* TAB 1 */
      '<div id="ehfa-v-inq" class="ehfa-grid2 split">' +
        '<div class="ehfa-panel"><h3>How it works</h3><ul class="ehfa-steps">' +
          '<li><b class="n">1</b><span>Submit your request to receive a unique <strong>Case ID</strong> reference.</span></li>' +
          '<li><b class="n">2</b><span>Your ticket opens in our official WhatsApp desk, and our admin team reviews and approves it.</span></li>' +
          '<li><b class="n">3</b><span>Once you have been assisted, our team sends you a private invite link to upload your photo or video and Vote of Thanks.</span></li></ul>' +
          '<div class="ehfa-note"><strong>Head Office:</strong> 19th Isolo Way, Off Int’l Airport Road, Ajao Estate, Lagos, Nigeria.</div></div>' +
        '<form class="ehfa-panel ehfa-form" id="ehfa-inq-form" autocomplete="off">' +
          '<div class="ehfa-row2"><div><label class="ehfa-lb">Full name *</label><input class="ehfa-in" id="ehfa-i-name" required maxlength="80" placeholder="e.g. Chinedu Okafor"></div>' +
          '<div><label class="ehfa-lb">WhatsApp phone number *</label><input class="ehfa-in" id="ehfa-i-phone" type="tel" required maxlength="20" placeholder="e.g. 08012345678"></div></div>' +
          '<div class="ehfa-row2"><div><label class="ehfa-lb">State &amp; city / LGA *</label><input class="ehfa-in" id="ehfa-i-loc" required maxlength="80" placeholder="e.g. Ikeja, Lagos"></div>' +
          '<div><label class="ehfa-lb">Assistance category *</label><select class="ehfa-in" id="ehfa-i-cat" required>' + catOptions() + '</select></div></div>' +
          '<div><label class="ehfa-lb">Describe the assistance needed *</label><textarea class="ehfa-in" id="ehfa-i-det" required maxlength="1200" rows="4" placeholder="Briefly explain the support you need…"></textarea></div>' +
          '<label class="ehfa-chk"><input type="checkbox" id="ehfa-i-wa" checked> Open WhatsApp automatically after saving</label>' +
          '<button type="submit" class="ehfa-btn pri block" id="ehfa-i-btn">Submit inquiry &amp; connect to WhatsApp</button>' +
          '<p class="ehfa-err" id="ehfa-i-err" style="display:none"></p>' +
          '<div class="ehfa-ticket" id="ehfa-ticket" style="display:none"><strong style="font-size:.64rem;letter-spacing:2px;text-transform:uppercase">Request received</strong>' +
            '<div class="id" id="ehfa-t-id"></div><small>Keep this reference number. Your request has been sent to our team for review and is not published anywhere. We will contact you on WhatsApp after it has been reviewed.</small>' +
            '<a class="ehfa-btn wa block" id="ehfa-t-wa" href="#" target="_blank" rel="noopener noreferrer">Send ticket to Foundation WhatsApp</a></div>' +
        '</form></div>' +

      /* TAB 2 */
      '<div id="ehfa-v-ben" style="display:none"><div style="max-width:720px;margin:0 auto">' +
        '<div class="ehfa-panel" id="ehfa-auth"><h3>Log in to share your Vote of Thanks</h3>' +
          '<p class="ehfa-p" style="margin-bottom:14px">Enter your <strong>Case ID</strong> and either your registered <strong>WhatsApp number</strong> or your <strong>4-digit PIN</strong>.</p>' +
          '<form class="ehfa-form" id="ehfa-auth-form" autocomplete="off"><div class="ehfa-row2">' +
          '<div><label class="ehfa-lb">Case ID *</label><input class="ehfa-in" id="ehfa-a-id" required style="text-transform:uppercase" placeholder="EHF-261128-1001"></div>' +
          '<div><label class="ehfa-lb">Phone number or PIN *</label><input class="ehfa-in" id="ehfa-a-sec" required placeholder="08031234567 or 4582"></div></div>' +
          '<button type="submit" class="ehfa-btn pri block" id="ehfa-a-btn">Verify &amp; open form</button>' +
          '<p class="ehfa-err" id="ehfa-a-err" style="display:none"></p></form></div>' +

        '<div class="ehfa-panel" id="ehfa-sub" style="display:none">' +
          '<div class="ehfa-verified"><div><span class="ehfa-eyebrow">Verified beneficiary</span><h3 id="ehfa-welcome" style="margin:4px 0 0">Welcome</h3></div>' +
          '<button type="button" class="ehfa-linkbtn" id="ehfa-logout">Log out / switch case</button></div>' +
          '<form class="ehfa-form" id="ehfa-sub-form" autocomplete="off">' +
          '<div class="ehfa-row2"><div><label class="ehfa-lb">Your full name *</label><input class="ehfa-in" id="ehfa-s-name" required maxlength="80"></div>' +
          '<div><label class="ehfa-lb">Your city / state *</label><input class="ehfa-in" id="ehfa-s-loc" required maxlength="80"></div></div>' +
          '<div class="ehfa-row2"><div><label class="ehfa-lb">Assistance received *</label><input class="ehfa-in" id="ehfa-s-sup" required maxlength="120" placeholder="e.g. Medical bill payment"></div>' +
          '<div><label class="ehfa-lb">Your photo or thank-you video *</label><input class="ehfa-in" id="ehfa-s-file" type="file" accept="image/*,video/*" required></div></div>' +
          '<div><label class="ehfa-lb">Your Vote of Thanks message *</label><textarea class="ehfa-in" id="ehfa-s-msg" required maxlength="1500" rows="5" placeholder="Write your message of appreciation to Empyrean Humanitarian Foundation…"></textarea></div>' +
          '<div class="ehfa-prog" id="ehfa-prog"><i></i></div>' +
          '<button type="submit" class="ehfa-btn pri block" id="ehfa-s-btn">Publish my Vote of Thanks</button>' +
          '<p class="ehfa-err" id="ehfa-s-err" style="display:none"></p></form></div>' +

        '<div class="ehfa-panel ehfa-success" id="ehfa-done" style="display:none"><h3 id="ehfa-done-h">Thank you!</h3><p id="ehfa-done-p"></p>' +
          '<button type="button" class="ehfa-btn pri" id="ehfa-done-btn">Back to home page</button></div>' +
      '</div></div></div>';

    r.addEventListener('click', function (e) {
      var t = e.target.closest && e.target.closest('[data-tab]'); if (t) tab(t.getAttribute('data-tab'));
    });
    $('ehfa-inq-form').addEventListener('submit', onInquiry);
    $('ehfa-auth-form').addEventListener('submit', function (e) { e.preventDefault(); verify($('ehfa-a-id').value, $('ehfa-a-sec').value); });
    $('ehfa-sub-form').addEventListener('submit', onThanks);
    $('ehfa-logout').addEventListener('click', logout);
    $('ehfa-done-btn').addEventListener('click', goHomeStories);
  }
  function tab(name) {
    buildPortal();
    $('ehfa-v-inq').style.display = name === 'inq' ? '' : 'none';
    $('ehfa-v-ben').style.display = name === 'ben' ? '' : 'none';
    [].forEach.call(document.querySelectorAll('#ehfa-portal-root .ehfa-tab'), function (b) { b.classList.toggle('on', b.getAttribute('data-tab') === name); });
  }
  function openPortal(name) { if (window.showSec) window.showSec('assist-sec'); tab(name || 'inq'); }
  function showErr(id, msg) { var e = $(id); if (!e) return; e.textContent = msg || ''; e.style.display = msg ? '' : 'none'; }

  /* ----- case creation ----- */
  function genCase() { return { caseId: 'EHF-' + lagosDate().slice(2).replace(/-/g, '') + '-' + rand4(), pin: rand4() }; }
  function createCase(rec) {
    var tries = 0;
    function attempt() {
      var c = genCase();
      return DB().collection(INQ).doc(c.caseId).get().then(function (s) {
        if (s.exists && tries++ < 6) return attempt();
        rec.caseId = c.caseId; rec.pin = c.pin;
        return DB().collection(INQ).doc(c.caseId).set(rec);
      });
    }
    return attempt().then(function () { return rec; });
  }
  function baseRecord(o) {
    return {
      name: o.name, phone: o.phone, location: o.location, category: o.category, details: o.details,
      source: o.source, status: o.status || 'Pending Review',
      createdAt: new Date().toISOString(), createdAtMs: Date.now()
    };
  }
  function inquiryMsg(r) {
    return ['*EMPYREAN HUMANITARIAN FOUNDATION - ASSISTANCE TICKET*', '*Case ID:* ' + r.caseId, '*Name:* ' + r.name,
      '*Phone:* ' + r.phone, '*Location:* ' + r.location, '*Category:* ' + r.category, '*Need:* ' + r.details].join('\n');
  }
  var inqBusy = false;
  function onInquiry(e) {
    e.preventDefault(); if (inqBusy) return;
    var o = {
      name: $('ehfa-i-name').value.trim(), phone: $('ehfa-i-phone').value.trim(), location: $('ehfa-i-loc').value.trim(),
      category: $('ehfa-i-cat').value, details: $('ehfa-i-det').value.trim(), source: 'Web Form + WhatsApp'
    };
    showErr('ehfa-i-err', '');
    if (digits(o.phone).length < 10) { showErr('ehfa-i-err', 'Please enter a valid WhatsApp phone number.'); return; }
    var pre = null;
    if ($('ehfa-i-wa').checked) { try { pre = window.open('', '_blank'); } catch (x) { pre = null; } }
    inqBusy = true; var btn = $('ehfa-i-btn'); btn.disabled = true; btn.textContent = 'Saving your request…';
    loadSettings().then(function () { return api('/ehf/inquiry', o); }).then(function (res) {
      var rec = { caseId: res.caseId, name: o.name, phone: o.phone, location: o.location, category: o.category, details: o.details };
      var url = waLink(settings.waNumber, inquiryMsg(rec));
      $('ehfa-t-id').textContent = rec.caseId;
      $('ehfa-t-wa').href = url; $('ehfa-ticket').style.display = '';
      if (pre) { try { pre.location.href = url; } catch (x) { /* user can tap the button */ } }
      $('ehfa-inq-form').reset(); $('ehfa-i-wa').checked = true;
      $('ehfa-ticket').scrollIntoView({ behavior: 'smooth', block: 'center' });
    }).catch(function (err) {
      if (pre) pre.close();
      console.warn('[EHF assistance]', err);
      showErr('ehfa-i-err', (err && err.status && err.message) || 'We could not save your request. Check your connection and try again.');
    }).then(function () { inqBusy = false; btn.disabled = false; btn.textContent = 'Submit inquiry & connect to WhatsApp'; });
  }

  /* ----- beneficiary verification (always checked against Firestore) ----- */
  function failState() { try { return JSON.parse(sessionStorage.getItem('ehfa_fail') || '{"n":0,"until":0}'); } catch (e) { return { n: 0, until: 0 }; } }
  function setFail(s) { try { sessionStorage.setItem('ehfa_fail', JSON.stringify(s)); } catch (e) { } }
  function verify(caseIdRaw, secretRaw) {
    var id = String(caseIdRaw || '').trim().toUpperCase(), sec = String(secretRaw || '').trim().replace(/\s+/g, '');
    var btn = $('ehfa-a-btn'), fs = failState();
    showErr('ehfa-a-err', '');
    if (Date.now() < fs.until) { showErr('ehfa-a-err', 'Too many attempts. Please wait ' + Math.ceil((fs.until - Date.now()) / 1000) + ' seconds.'); return Promise.resolve(); }
    if (!id || !sec) return Promise.resolve();
    if (!/^[A-Z0-9-]{6,30}$/.test(id)) { showErr('ehfa-a-err', 'Case ID not found. Please check the link or Case ID sent by our team.'); return Promise.resolve(); }
    if (btn) { btn.disabled = true; btn.textContent = 'Verifying…'; }
    return api('/ehf/beneficiary/verify', { caseId: id, secret: sec, deviceId: deviceId() }).then(function (r) {
      unlock({ caseId: id, name: r.name, location: r.location, category: r.category }, r.token);
    }).catch(function (err) {
      showErr('ehfa-a-err', err && err.message && !/permission|network|offline/i.test(err.message) ? err.message : 'We could not verify right now. Check your connection and try again.');
    }).then(function () { if (btn) { btn.disabled = false; btn.textContent = 'Verify & open form'; } });
  }
  function unlock(r, token) {
    session = { caseId: r.caseId, category: r.category, token: token };
    $('ehfa-auth').style.display = 'none'; $('ehfa-done').style.display = 'none'; $('ehfa-sub').style.display = '';
    $('ehfa-welcome').textContent = 'Welcome, ' + (r.name || 'Beneficiary');
    $('ehfa-s-name').value = r.name || ''; $('ehfa-s-loc').value = r.location || '';
  }
  function logout() {
    session = null; $('ehfa-sub').style.display = 'none'; $('ehfa-done').style.display = 'none'; $('ehfa-auth').style.display = '';
    $('ehfa-a-sec').value = ''; showErr('ehfa-a-err', '');
  }

  /* ----- Cloudinary upload with progress ----- */
  function upload(file, onProg) {
    return new Promise(function (res, rej) {
      var cn = (typeof cloudName !== 'undefined' && cloudName) || 'bob30eki';
      var up = (typeof uploadPreset !== 'undefined' && uploadPreset) || 'EHF-WEB';
      var type = file.type.indexOf('video/') === 0 ? 'video' : 'image';
      var fd = new FormData(); fd.append('file', file); fd.append('upload_preset', up);
      var x = new XMLHttpRequest();
      x.open('POST', 'https://api.cloudinary.com/v1_1/' + cn + '/' + type + '/upload');
      if (x.upload) x.upload.onprogress = function (ev) { if (ev.lengthComputable) onProg(Math.round(ev.loaded / ev.total * 100)); };
      x.onload = function () {
        try { var d = JSON.parse(x.responseText); if (d.secure_url) res(d.secure_url); else rej(new Error((d.error && d.error.message) || 'Upload failed')); }
        catch (e) { rej(new Error('Upload failed')); }
      };
      x.onerror = function () { rej(new Error('Network error during upload. Check your connection and try again.')); };
      x.send(fd);
    });
  }
  var subBusy = false;
  function onThanks(e) {
    e.preventDefault(); if (subBusy || !session) return;
    var file = $('ehfa-s-file').files[0]; showErr('ehfa-s-err', '');
    if (!file) { showErr('ehfa-s-err', 'Please choose a photo or video.'); return; }
    var isVid = file.type.indexOf('video/') === 0, isImg = file.type.indexOf('image/') === 0;
    if (!isVid && !isImg) { showErr('ehfa-s-err', 'Only photo or video files are allowed.'); return; }
    if (isImg && file.size > MAX_IMG) { showErr('ehfa-s-err', 'Photo is too large (max 12 MB).'); return; }
    if (isVid && file.size > MAX_VID) { showErr('ehfa-s-err', 'Video is too large (max 80 MB). Please trim or compress it.'); return; }
    subBusy = true; var btn = $('ehfa-s-btn'), prog = $('ehfa-prog'), bar = prog.firstChild;
    btn.disabled = true; btn.textContent = 'Uploading…'; prog.style.display = 'block'; bar.style.width = '0%';
    var needApproval = false; /* assisted beneficiaries publish straight to the home page */
    var tok = session.token;
    upload(file, function (p) { bar.style.width = p + '%'; btn.textContent = 'Uploading… ' + p + '%'; })
      .then(function (url) {
        btn.textContent = 'Publishing…';
        return api('/ehf/beneficiary/post', {
          name: $('ehfa-s-name').value.trim(), location: $('ehfa-s-loc').value.trim(),
          supportSummary: $('ehfa-s-sup').value.trim(), voteOfThanks: $('ehfa-s-msg').value.trim(),
          mediaType: isVid ? 'video' : 'image', mediaUrl: url
        }, tok).then(function (r) { return { approved: r.approved !== false }; });
      })
      .then(function (post) {
        $('ehfa-sub-form').reset(); $('ehfa-sub').style.display = 'none'; $('ehfa-done').style.display = '';
        $('ehfa-done-h').textContent = 'Thank you!';
        $('ehfa-done-p').textContent = post.approved
          ? 'Your Vote of Thanks is now live on our home page.'
          : 'Your Vote of Thanks has been received and will appear on the home page once our team has verified it.';
        session = null;
      })
      .catch(function (err) { showErr('ehfa-s-err', (err && err.message) || 'Submission failed. Please try again.'); })
      .then(function () { subBusy = false; btn.disabled = false; btn.textContent = 'Publish my Vote of Thanks'; prog.style.display = 'none'; });
  }
  function goHomeStories() {
    if (window.showSec) window.showSec('home-sec');
    setTimeout(function () { var h = $('ehfa-home-root'); if (h) h.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 450);
  }

  /* ═════════════ 3. ADMIN CONSOLE (inside the PIN-protected admin panel) ═════════════ */
  var adminOpen = false, adminUnsubs = [], adminFilter = '';
  function magicLink(r) {
    var p = new URLSearchParams({ caseId: r.caseId, pin: r.pin, name: r.name || '', loc: r.location || '', cat: r.category || 'Humanitarian Support' });
    return location.origin + location.pathname + '?' + p.toString() + '#ehf-assistance-portal';
  }
  function inviteMsg(r) {
    var done = r.status === 'Assisted / Closed';
    return 'Hello ' + r.name + ',\n\nYour request to Empyrean Humanitarian Foundation has been approved.\n\n' +
      'Case number: ' + r.caseId + '\nUnique ID (PIN): ' + r.pin + '\n\n' +
      (done
        ? 'Please tap the link below to upload your photo or video and share your Vote of Thanks on our home page. Your Case number and PIN are filled in for you:\n\n'
        : 'Keep this message. Once you have received your assistance, tap the link below and the Vote of Thanks portal will open with your Case number and PIN already filled in:\n\n') +
      magicLink(r);
  }
  function buildAdmin() {
    var r = $('ehfa-admin-root'); if (!r || r.getAttribute('data-ready')) return;
    r.setAttribute('data-ready', '1');
    r.innerHTML =
      '<div class="ad-stats" id="ehfa-ad-stats"></div>' +
      '<div class="ad-card"><div class="ad-h">Settings</div><div class="ad-row" style="gap:14px">' +
        '<span class="ad-chk">Votes of Thanks from assisted beneficiaries go live on the home page automatically. You can still unpublish or delete any story under Moderation.</span></div>' +
        '<div class="ad-row" style="margin-top:12px"><input class="ad-in" id="ehfa-ad-wa" style="max-width:280px" placeholder="Foundation WhatsApp, e.g. 2347035516509">' +
        '<button type="button" class="ad-btn gold" data-act="savewa">Save WhatsApp number</button></div></div>' +
      '<div class="ad-card" id="ehfa-fest-card"><div class="fa-top"><div class="ad-h" style="margin:0">Festive greeting</div><span class="fa-badge" id="ehfa-fest-badge">Loading…</span></div>' +
        '<p class="fa-hint">The pop-up everyone sees when they open the site, once a day. It shows only the pictures and short videos you add below. People swipe through them and close it with the × button. Each picture or video is shown whole, with its own edges.</p>' +
        '<label class="fa-lbl">Pictures and short videos <small>(up to 10)</small></label>' +
        '<div class="ad-row"><label class="ad-btn line" for="ehfa-fest-file" style="display:inline-flex;align-items:center">Choose pictures / videos</label><input type="file" id="ehfa-fest-file" accept="image/*,video/*" multiple style="position:absolute;width:1px;height:1px;opacity:0"><span class="fa-hint" id="ehfa-fest-prog" style="margin:0"></span></div>' +
        '<div class="fa-grid" id="ehfa-fest-cards"></div>' +
        '<p class="fa-hint">Pictures you add here go live only when you tap the gold button below. Any shape works — portrait, square or wide — and nothing is cropped.</p>' +
        '<div class="ad-grid"><div><label class="fa-lbl" for="ehfa-fest-from">Starts <small>(optional)</small></label><input type="date" class="ad-in" id="ehfa-fest-from"></div>' +
        '<div><label class="fa-lbl" for="ehfa-fest-to">Switches off after <small>(optional)</small></label><input type="date" class="ad-in" id="ehfa-fest-to"></div></div>' +
        '<div class="ad-grid"><div><label class="fa-lbl" for="ehfa-fest-title">Title <small>(optional, read out to screen readers)</small></label><input class="ad-in" id="ehfa-fest-title" maxlength="60" placeholder="e.g. Merry Christmas from EHF"></div>' +
        '<div><label class="fa-lbl" for="ehfa-fest-btn">Button words <small>(optional)</small></label><input class="ad-in" id="ehfa-fest-btn" maxlength="24" placeholder="Thank you"></div></div>' +
        '<label class="ad-chk" style="margin-top:12px"><input type="checkbox" id="ehfa-fest-again"> Show again to people who already closed it</label>' +
        '<div class="fa-bar"><div class="ad-row"><button type="button" class="ad-btn gold" id="ehfa-fest-save" data-fa="save">Switch on and push live</button><button type="button" class="ad-btn line" data-fa="preview">Preview</button><button type="button" class="ad-btn red" id="ehfa-fest-off" data-fa="off" style="display:none">Switch off</button></div>' +
        '<div id="ehfa-fest-msg-line" role="alert" style="margin-top:8px;font-size:.8rem;font-weight:700"></div></div></div>' +
      '<div class="ad-card"><div class="ad-h">Log a WhatsApp beneficiary &amp; create invite link</div>' +
        '<div class="ad-grid"><input class="ad-in" id="ehfa-w-name" placeholder="Full name *"><input class="ad-in" id="ehfa-w-phone" placeholder="WhatsApp phone (0803…) *">' +
        '<input class="ad-in" id="ehfa-w-loc" placeholder="Location (e.g. Ikeja, Lagos)"><select class="ad-in" id="ehfa-w-cat">' + catOptions() + '</select></div>' +
        '<div class="ad-row" style="margin-top:10px"><input class="ad-in" id="ehfa-w-txt" style="flex:1;min-width:200px" placeholder="Paste the WhatsApp message or a summary of the assistance given…">' +
        '<button type="button" class="ad-btn gold" data-act="import">Create case &amp; invite link</button></div></div>' +
      '<div class="ad-card"><div class="ad-row" style="justify-content:space-between"><div class="ad-h" style="margin:0">Logged cases (<span id="ehfa-ad-count">0</span>)</div>' +
        '<div class="ad-row"><input class="ad-in" id="ehfa-ad-q" style="width:200px" placeholder="Search name, phone, ID…"><button type="button" class="ad-btn line" data-act="csv">Export CSV</button></div></div>' +
        '<div id="ehfa-ad-list"></div></div>' +
      '<div class="ad-card"><div class="ad-h">Votes of Thanks — moderation</div><div id="ehfa-ad-mod"></div></div>';
    r.addEventListener('click', onAdminClick);
    r.addEventListener('change', function (e) {
      if (e.target.id === 'ehfa-ad-appr') saveSettings({ requireApproval: e.target.checked }, e.target.checked ? 'Approval required' : 'Auto-publish ON');
      var s = e.target.getAttribute && e.target.getAttribute('data-status');
      if (s) updateInq(s, { status: e.target.value });
    });
    $('ehfa-ad-q').addEventListener('input', function () { adminFilter = this.value.trim().toLowerCase(); renderCases(); });
    r.addEventListener('click', onFestClick);
    r.addEventListener('change', function (e) { if (e.target && e.target.id === 'ehfa-fest-file') faUpload(e.target.files); });
  }
  function saveSettings(patch, msg) {
    api('/ehf/admin/settings', patch, adminTok()).then(function () { applySettings(patch); toast(msg || 'Saved'); }, function (e) { toast((e && e.message) || 'Could not save'); });
  }
  function updateInq(id, patch) {
    if (!patch || !patch.status) return;
    api('/ehf/admin/status', { caseId: id, status: patch.status }, adminTok()).then(function () { toast(patch.status === 'Pending Review' ? 'Status updated' : 'Status updated — invite link is ready on this case'); loadAdminData(); }, function () { toast('Update failed'); loadAdminData(); });
  }
  function adminStory(id, action, msg) {
    api('/ehf/admin/story', { id: id, action: action }, adminTok()).then(function () { toast(msg); loadAdminData(); }, function () { toast('Failed'); });
  }
  var adminTimer = null;
  function loadAdminData() {
    return api('/ehf/admin/data', null, adminTok(), 'GET').then(function (d) {
      inqs = d.inquiries || []; bens = d.beneficiaries || []; renderCases(); renderMod(); renderStats();
    }).catch(function () { renderCases(true); });
  }
  function startAdminListeners() { stopAdminListeners(); loadAdminData(); adminTimer = setInterval(loadAdminData, 12000); loadSettings().then(syncSettings); }
  function stopAdminListeners() { if (adminTimer) { clearInterval(adminTimer); adminTimer = null; } }
  function syncSettings() { var a = $('ehfa-ad-appr'), w = $('ehfa-ad-wa'); if (a) a.checked = !!settings.requireApproval; if (w && document.activeElement !== w) w.value = settings.waNumber; }
  function renderStats() {
    var el = $('ehfa-ad-stats'); if (!el) return;
    var pend = inqs.filter(function (i) { return i.status === 'Pending Review'; }).length;
    var live = bens.filter(function (b) { return b.approved === true; }).length;
    var wait = bens.filter(function (b) { return b.approved === false; }).length;
    function st(n, l) { return '<div class="ad-stat"><b>' + n + '</b><span>' + l + '</span></div>'; }
    el.innerHTML = st(inqs.length, 'Total cases') + st(pend, 'Pending review') + st(live, 'Stories live') + st(wait, 'Awaiting approval');
  }
  function inviteBox(r, ph) {
    var ready = r.status === 'Verified & Approved' || r.status === 'Assisted / Closed';
    if (ready && r.thanksSubmitted) return '<div class="ad-inv"><div class="ad-inv-h">Invite used</div>' +
      '<div class="ad-inv-g"><div><span>Case number</span><b>' + esc(r.caseId) + '</b></div><div><span>Unique ID (PIN)</span><b>' + esc(r.pin) + '</b></div></div>' +
      '<div class="ad-inv-n">This beneficiary has submitted their Vote of Thanks, so the link and PIN no longer work.</div>' +
      '<div class="ad-row"><button type="button" class="ad-btn line" data-act="reopen" data-id="' + esc(r.caseId) + '">Re-open invite</button></div></div>';
    if (!ready) return '<div class="ad-inv off">Set the status to <b>Verified &amp; Approved</b> to generate this beneficiary’s invite link.</div>';
    return '<div class="ad-inv"><div class="ad-inv-h">Invite ready</div>' +
      '<div class="ad-inv-g"><div><span>Case number</span><b>' + esc(r.caseId) + '</b></div><div><span>Unique ID (PIN)</span><b>' + esc(r.pin) + '</b></div></div>' +
      '<div class="ad-inv-l">' + esc(magicLink(r)) + '</div>' +
      '<div class="ad-inv-n" style="margin:0 0 8px">' + (r.deviceHash ? 'Locked to the first phone that logged in.' : 'Not opened yet — will lock to the first phone that logs in.') + '</div>' +
      '<div class="ad-row"><button type="button" class="ad-btn line" data-act="copy" data-id="' + esc(r.caseId) + '">Copy link</button>' + (r.deviceHash ? '<button type="button" class="ad-btn line" data-act="resetdev" data-id="' + esc(r.caseId) + '">Reset phone lock</button>' : '') +
      (ph ? '<a class="ad-btn wa" target="_blank" rel="noopener noreferrer" href="' + esc(waLink(ph, inviteMsg(r))) + '">Send invite on WhatsApp</a>' : '') + '</div>' +
      '<div class="ad-inv-n">' + (r.status === 'Assisted / Closed' ? 'Portal is open for this beneficiary.' : 'Single-use: works for one beneficiary and one Vote of Thanks. The portal opens once this case is marked Assisted / Closed.') + '</div></div>';
  }
  function renderCases(err) {
    var el = $('ehfa-ad-list'); if (!el) return;
    if (err) { el.innerHTML = '<div class="ad-empty">Could not load cases. Log in to the admin panel again, and check that <b>FIREBASE_SERVICE_ACCOUNT</b> is set on the server.</div>'; return; }
    var list = inqs.filter(function (i) { if (!adminFilter) return true; return [i.caseId, i.name, i.phone, i.location, i.category].join(' ').toLowerCase().indexOf(adminFilter) > -1; });
    $('ehfa-ad-count').textContent = list.length;
    if (!list.length) { el.innerHTML = '<div class="ad-empty">' + (inqs.length ? 'No matching cases.' : 'No inquiries logged yet.') + '</div>'; return; }
    el.innerHTML = list.map(function (r) {
      var ph = ngPhone(r.phone), col = CATCOL[r.category] || '#334155';
      return '<div class="ad-case"><div class="top"><div><div class="cid">' + esc(r.caseId) + '</div><div class="pin">PIN: ' + esc(r.pin) + ' · ' + esc(r.source || '') + '</div></div>' +
        '<select class="ad-in" style="width:auto" data-status="' + esc(r.caseId) + '">' + STATUSES.map(function (s) { return '<option' + (s === r.status ? ' selected' : '') + '>' + s + '</option>'; }).join('') + '</select></div>' +
        '<div class="who">' + esc(r.name) + '</div><div class="sub">' + esc(r.phone) + ' · ' + esc(r.location) + '</div>' +
        '<div class="det"><span class="ad-tag" style="background:' + col + '">' + esc(r.category) + '</span>' + (r.thanksSubmitted ? '<span class="ad-tag" style="background:#0f766e">Thanks sent</span>' : '') + '<br><span style="display:block;margin-top:8px">' + esc(r.details) + '</span></div>' +
        inviteBox(r, ph) + '</div>';
    }).join('');
  }
  function renderMod() {
    var el = $('ehfa-ad-mod'); if (!el) return;
    if (!bens.length) { el.innerHTML = '<div class="ad-empty">No Votes of Thanks submitted yet.</div>'; return; }
    el.innerHTML = bens.map(function (b) {
      var u = safeUrl(b.mediaUrl), th = !u ? '' : (b.mediaType === 'video' ? '<video src="' + esc(u) + '" preload="metadata" muted playsinline></video>' : '<img src="' + esc(cld(u, 'f_auto,q_auto,w_160,h_160,c_fill')) + '" alt="">');
      var live = b.approved === true;
      return '<div class="ad-mod"><div class="th">' + th + '</div><div class="tx"><b>' + esc(b.name) + '</b> <span class="ad-tag ' + (live ? '' : 'gr') + '" style="' + (live ? 'background:#0f766e' : '') + '">' + (live ? 'Live' : 'Pending') + '</span>' +
        '<div class="ad-mod-meta">' + esc(b.caseId) + ' · ' + esc(b.location) + '</div><p>“' + esc(String(b.voteOfThanks || '').slice(0, 220)) + '”</p>' +
        '<div class="ad-row">' + (live ? '<button type="button" class="ad-btn line" data-act="unpub" data-id="' + esc(b.id) + '">Unpublish</button>' : '<button type="button" class="ad-btn grn" data-act="approve" data-id="' + esc(b.id) + '">Approve &amp; publish</button>') +
        '<button type="button" class="ad-btn red" data-act="reject" data-id="' + esc(b.id) + '">Delete</button></div></div></div>';
    }).join('');
  }
  function onAdminClick(e) {
    var b = e.target.closest && e.target.closest('[data-act]'); if (!b) return;
    var act = b.getAttribute('data-act'), id = b.getAttribute('data-id');
    if (act === 'reopen') {
      if (confirm('Re-open this invite? The same link and PIN will work again for one more Vote of Thanks. Delete the old story first if it was wrong.')) {
        api('/ehf/admin/reopen', { caseId: id }, adminTok()).then(function () { toast('Invite re-opened'); loadAdminData(); }, function () { toast('Could not re-open'); });
      }
    }
    else if (act === 'resetdev') {
      if (confirm('Release the phone lock? The next phone that logs in with this link will become the locked phone.')) {
        api('/ehf/admin/resetdevice', { caseId: id }, adminTok()).then(function () { toast('Phone lock released'); loadAdminData(); }, function () { toast('Could not reset'); });
      }
    }
    else if (act === 'copy') { var r = inqs.filter(function (i) { return i.caseId === id; })[0]; if (r) copyText(magicLink(r)); }
    else if (act === 'savewa') {
      var n = digits($('ehfa-ad-wa').value); if (n.charAt(0) === '0') n = '234' + n.slice(1);
      if (n.length < 10) { toast('Enter a valid WhatsApp number'); return; }
      saveSettings({ waNumber: n }, 'WhatsApp number saved');
    }
    else if (act === 'import') importCase();
    else if (act === 'csv') exportCsv();
    else if (act === 'approve') adminStory(id, 'approve', 'Published to home page');
    else if (act === 'unpub') adminStory(id, 'unpublish', 'Unpublished');
    else if (act === 'reject') { if (confirm('Permanently delete this Vote of Thanks?')) adminStory(id, 'delete', 'Deleted'); }
  }
  function importCase() {
    var name = $('ehfa-w-name').value.trim(), phone = $('ehfa-w-phone').value.trim();
    if (!name || digits(phone).length < 10) { toast('Enter the full name and a valid WhatsApp number'); return; }
    api('/ehf/admin/import', { name: name, phone: phone, location: $('ehfa-w-loc').value.trim() || 'Not specified', category: $('ehfa-w-cat').value, details: $('ehfa-w-txt').value.trim() || 'Logged via WhatsApp desk' }, adminTok()).then(function () {
      ['ehfa-w-name', 'ehfa-w-phone', 'ehfa-w-loc', 'ehfa-w-txt'].forEach(function (i) { $(i).value = ''; });
      toast('Case created — tap “Send invite on WhatsApp” below'); loadAdminData();
    }).catch(function (e) { toast((e && e.message) || 'Could not create case'); });
  }
  function exportCsv() {
    if (!inqs.length) { toast('Nothing to export yet'); return; }
    function cell(v) { v = String(v == null ? '' : v); if (/^[=+\-@]/.test(v)) v = "'" + v; return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
    var rows = [['Case ID', 'PIN', 'Name', 'Phone', 'Location', 'Category', 'Details', 'Status', 'Source', 'Created', 'Invite Link']];
    inqs.forEach(function (i) { rows.push([i.caseId, i.pin, i.name, i.phone, i.location, i.category, i.details, i.status, i.source, i.createdAt, magicLink(i)]); });
    var csv = '\uFEFF' + rows.map(function (r) { return r.map(cell).join(','); }).join('\r\n');
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = 'EHF_Assistance_Cases_' + lagosDate() + '.csv'; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); document.body.removeChild(a); }, 500);
  }
  function openAdmin() { buildAdmin(); if (!$('ehfa-admin-root')) return; adminOpen = true; syncSettings(); startAdminListeners(); faEnsure(); }
  function closeAdmin() { if (!adminOpen) return; adminOpen = false; stopAdminListeners(); }

  /* ───────────── FESTIVE GREETING — admin (pictures / videos, dates, on / off) ─────────────
     Saved to Firestore  config_v28 / festive  (the same place the other admin tools on this page save to).
     Visitors see ONLY the pictures / videos added here. The visitor pop-up is the second block at the bottom of this file. */
  var FEST_COL = 'config_v28', FEST_DOC = 'festive', FEST_MAX_VID = 40 * 1024 * 1024, FEST_MAX_CARDS = 10;
  var fa = { doc: null, loaded: false, loading: false, cards: [], busy: false };
  function faMsg(t, ok) { var m = $('ehfa-fest-msg-line'); if (!m) return; m.textContent = t || ''; m.style.color = ok ? '#34d399' : '#fca5a5'; }
  function faP(n) { return (n < 10 ? '0' : '') + n; }
  function faDateVal(ms) { if (!ms) return ''; var d = new Date(ms); return d.getFullYear() + '-' + faP(d.getMonth() + 1) + '-' + faP(d.getDate()); }
  function faParseDate(v, end) {
    var a = String(v || '').split('-'); if (a.length !== 3) return 0;
    var d = end ? new Date(+a[0], +a[1] - 1, +a[2], 23, 59, 59, 999) : new Date(+a[0], +a[1] - 1, +a[2], 0, 0, 0, 0);
    return isNaN(d.getTime()) ? 0 : d.getTime();
  }
  function faBadge() {
    var b = $('ehfa-fest-badge'), save = $('ehfa-fest-save'), off = $('ehfa-fest-off'), d = fa.doc, now = Date.now(), txt, cls = '';
    if (!d) txt = 'Not set up';
    else if (d.enabled !== true) txt = 'Switched off';
    else if (d.startsAt && now < d.startsAt) { txt = 'Scheduled'; cls = 'sch'; }
    else if (d.endsAt && now > d.endsAt) txt = 'Ended';
    else { txt = 'Live now'; cls = 'on'; }
    if (b) { b.textContent = txt; b.className = 'fa-badge' + (cls ? ' ' + cls : ''); }
    if (save) save.textContent = (d && d.enabled === true) ? 'Save and push live' : 'Switch on and push live';
    if (off) off.style.display = (d && d.enabled === true) ? '' : 'none';
  }
  function faRenderCards() {
    var g = $('ehfa-fest-cards'); if (!g) return;
    g.innerHTML = fa.cards.map(function (c, i) {
      var th = c.type === 'video' ? '<video src="' + esc(c.url) + '" muted playsinline preload="metadata"></video>' : '<img src="' + esc(c.url) + '" alt="" loading="lazy">';
      return '<div class="fa-card"><div class="fa-th">' + th + '</div><div class="fa-ac"><button type="button" data-fa="left" data-i="' + i + '" aria-label="Move earlier"' + (i === 0 ? ' disabled style="opacity:.35"' : '') + '>◀</button>' +
        '<button type="button" data-fa="right" data-i="' + i + '" aria-label="Move later"' + (i === fa.cards.length - 1 ? ' disabled style="opacity:.35"' : '') + '>▶</button>' +
        '<button type="button" class="x" data-fa="del" data-i="' + i + '" aria-label="Remove">✕</button></div></div>';
    }).join('');
  }
  function faFill() {
    var d = fa.doc || {};
    $('ehfa-fest-from').value = faDateVal(d.startsAt); $('ehfa-fest-to').value = faDateVal(d.endsAt);
    $('ehfa-fest-title').value = d.title || ''; $('ehfa-fest-btn').value = d.button || '';
    faRenderCards(); faBadge();
  }
  function faLoad() {
    if (fa.loading || !DB()) return; fa.loading = true;
    DB().collection(FEST_COL).doc(FEST_DOC).get().then(function (s) {
      fa.loading = false; fa.loaded = true; fa.doc = s.exists ? s.data() : null;
      fa.cards = (fa.doc && Array.isArray(fa.doc.cards) ? fa.doc.cards : []).filter(function (c) { return c && c.url; }).map(function (c) { return { url: c.url, type: c.type === 'video' ? 'video' : 'image' }; });
      faFill();
    }, function (e) { fa.loading = false; faMsg('Could not load the saved greeting: ' + ((e && e.message) || 'no access')); faBadge(); });
  }
  function faEnsure() { if (fa.loaded || fa.loading) return; if (DB() && window.firebase && firebase.firestore) faLoad(); else waitForDb(faLoad); }
  function faDraft() { return { title: $('ehfa-fest-title').value.trim(), button: $('ehfa-fest-btn').value.trim(), cards: fa.cards.slice() }; }
  function faUpload(files) {
    files = [].slice.call(files || []); if (!files.length) return;
    var i = 0, skipped = [], added = 0, prog = $('ehfa-fest-prog');
    function done() {
      prog.textContent = ''; var fi = $('ehfa-fest-file'); if (fi) fi.value = '';
      if (skipped.length) faMsg(skipped.join(' '), false);
      else if (added) faMsg('Added ' + added + '. Tap the gold button to publish.', true);
    }
    function next() {
      if (i >= files.length) return done();
      var f = files[i++], isV = f.type.indexOf('video/') === 0, isI = f.type.indexOf('image/') === 0;
      if (fa.cards.length >= FEST_MAX_CARDS) { skipped.push('Only ' + FEST_MAX_CARDS + ' cards are allowed.'); return done(); }
      if (!isV && !isI) { skipped.push('“' + f.name + '” skipped: only pictures and videos.'); return next(); }
      if (isI && f.size > MAX_IMG) { skipped.push('“' + f.name + '” skipped: picture is over 12 MB.'); return next(); }
      if (isV && f.size > FEST_MAX_VID) { skipped.push('“' + f.name + '” skipped: video is over 40 MB. Please trim it.'); return next(); }
      var n = i, t = files.length; prog.textContent = 'Uploading ' + n + ' of ' + t + '… 0%';
      upload(f, function (p) { prog.textContent = 'Uploading ' + n + ' of ' + t + '… ' + p + '%'; }).then(function (url) {
        fa.cards.push({ url: url, type: isV ? 'video' : 'image' }); added++; faRenderCards(); next();
      }, function (e) { skipped.push('Upload failed: ' + ((e && e.message) || 'please try again.')); done(); });
    }
    faMsg('', true); next();
  }
  function faSave() {
    if (fa.busy) return; if (!DB()) { faMsg('The database is not ready yet. Wait a moment and try again.'); return; }
    var dr = faDraft(), from = faParseDate($('ehfa-fest-from').value, false), to = faParseDate($('ehfa-fest-to').value, true);
    if (!dr.cards.length) { faMsg('Add at least one picture or video before switching this on.'); return; }
    if (from && to && to < from) { faMsg('“Switches off after” must not be before the start date.'); return; }
    var prev = fa.doc || {}, again = $('ehfa-fest-again').checked, version = prev.version || 0;
    if (again || prev.enabled !== true || !version) version = Date.now();
    var data = { enabled: true, startsAt: from, endsAt: to, title: dr.title, button: dr.button, cards: dr.cards, version: version, updatedAt: Date.now() };
    fa.busy = true; faMsg('Saving…', true);
    DB().collection(FEST_COL).doc(FEST_DOC).set(data).then(function () {
      fa.busy = false; fa.doc = data; $('ehfa-fest-again').checked = false; faBadge();
      toast('Festive greeting saved');
      faMsg(from && from > Date.now() ? 'Saved. It will start showing on ' + new Date(from).toLocaleDateString() + '.' : 'Saved and live. Visitors see it the next time they open the site.', true);
    }, function (e) { fa.busy = false; faMsg('Could not save: ' + ((e && e.message) || 'permission denied')); });
  }
  function faOff() {
    if (fa.busy || !DB()) return; fa.busy = true; faMsg('Switching off…', true);
    DB().collection(FEST_COL).doc(FEST_DOC).set({ enabled: false, updatedAt: Date.now() }, { merge: true }).then(function () {
      fa.busy = false; fa.doc = Object.assign({}, fa.doc || {}, { enabled: false }); faBadge(); toast('Festive greeting switched off'); faMsg('Switched off. Nobody will see it.', true);
    }, function (e) { fa.busy = false; faMsg('Could not switch off: ' + ((e && e.message) || 'permission denied')); });
  }
  function onFestClick(e) {
    var b = e.target.closest && e.target.closest('[data-fa]'); if (!b) return;
    var act = b.getAttribute('data-fa'), i = parseInt(b.getAttribute('data-i'), 10);
    if (act === 'save') faSave();
    else if (act === 'off') { if (confirm('Switch the festive greeting off? Visitors will stop seeing it.')) faOff(); }
    else if (act === 'preview') {
      if (!fa.cards.length) faMsg('Add at least one picture or video to preview.');
      else if (window.ehfFestive && window.ehfFestive.preview) { faMsg('', true); window.ehfFestive.preview(faDraft()); }
      else faMsg('Preview is not available yet. Reload the page.');
    }
    else if (act === 'del') { fa.cards.splice(i, 1); faRenderCards(); faMsg('Removed. Tap the gold button to publish the change.', true); }
    else if (act === 'left' && i > 0) { var t = fa.cards[i]; fa.cards[i] = fa.cards[i - 1]; fa.cards[i - 1] = t; faRenderCards(); }
    else if (act === 'right' && i < fa.cards.length - 1) { var u = fa.cards[i]; fa.cards[i] = fa.cards[i + 1]; fa.cards[i + 1] = u; faRenderCards(); }
  }

  /* ───────────── MAGIC INVITE LINK (opens the portal automatically) ───────────── */
  function handleMagicLink() {
    var p; try { p = new URLSearchParams(location.search); } catch (e) { return; }
    var id = (p.get('caseId') || '').trim().toUpperCase(); if (!id) return;
    var pin = (p.get('pin') || '').trim();
    try { history.replaceState(null, '', location.pathname + location.hash); } catch (e) { }
    function go() {
      if (session) return;
      openPortal('ben'); $('ehfa-a-id').value = id;
      if (pin) { $('ehfa-a-sec').value = pin; verify(id, pin); }
      var au = $('ehfa-auth'); if (au && au.scrollIntoView) { try { au.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (x) { } }
    }
    setTimeout(go, 900);
    setTimeout(function () { var s = $('assist-sec'); if (!session && s && !s.classList.contains('active')) go(); }, 3500);
  }

  /* ───────────── BOOT ───────────── */
  function boot() {
    injectCss(); buildHome(); buildPortal();
    waitForDb(function () { loadSettings(); startPublicListener(); handleMagicLink(); });
    var prev = window.showSec;
    if (typeof prev === 'function') {
      window.showSec = function (id) {
        var out = prev.apply(this, arguments);
        try { if (id === 'admin-sec') openAdmin(); else closeAdmin(); if (id === 'assist-sec') buildPortal(); } catch (e) { console.warn('[EHF assistance]', e); }
        return out;
      };
    }
    window.ehfAssistance = { openPortal: openPortal, openAdmin: openAdmin };
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();

/* =====================================================================
   EHF FESTIVE GREETING POP-UP  (2026-12-12)
   Shows ONLY the pictures / short videos uploaded in Admin -> Assistance Desk -> "Festive greeting"
   (saved in Firestore  config_v28 / festive). There are no built-in designed cards, and nothing shows until
   the admin has added at least one picture or video and switched it on.

   - Swipeable (horizontally scrollable) cards with dots and a close button.
   - Each picture / video is sized to its own shape, so its edges are fully visible (nothing cropped, no black bars).
   - Optional start / end dates, button words, and "show again" (a new version) are set in the admin card.
   - Once a day per device. Waits for the splash and welcome screens to finish, and is skipped on invite links (?caseId=...).
   ===================================================================== */
(function ehfFestiveGreeting() {
  'use strict';
  if (window.__ehfFestLoaded) return;
  window.__ehfFestLoaded = true;

  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

  var CSS = [
    '.ehf-fest{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:22px 18px;background:rgba(8,3,10,.72);-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);animation:ehfFestBg .3s ease both}',
    '.ehf-fest.out{animation:ehfFestOut .22s ease both}',
    '.ehf-fest-box{--fa:#f3c94a;position:relative;width:100%;max-width:420px;max-height:100%;text-align:center;animation:ehfFestPop .4s cubic-bezier(.2,.9,.25,1.1) both}',
    '.ehf-fest-cm{position:relative}',
    '.ehf-fest-track{display:flex;align-items:center;overflow-x:auto;overflow-y:hidden;scroll-snap-type:x mandatory;scrollbar-width:none;-webkit-overflow-scrolling:touch;overscroll-behavior:contain}',
    '.ehf-fest-track::-webkit-scrollbar{display:none}',
    '.ehf-fest-sl{flex:0 0 100%;box-sizing:border-box;padding:6px 0;min-height:200px;display:flex;align-items:center;justify-content:center;scroll-snap-align:center}',
    '.ehf-fest-fr{display:inline-block;box-sizing:content-box;padding:7px;background:#fff;border-radius:26px;box-shadow:0 18px 44px -14px rgba(0,0,0,.8)}',
    '.ehf-fest-fr>img,.ehf-fest-fr>video{display:block;max-width:100%;max-height:70vh;object-fit:contain;border-radius:19px;background:#2a0f33}',
    '.ehf-fest-x{position:absolute;top:2px;right:2px;z-index:5;width:36px;height:36px;border-radius:50%;border:0;background:#fff;color:#2a0f33;font-size:22px;line-height:1;font-weight:700;display:flex;align-items:center;justify-content:center;cursor:pointer;box-shadow:0 6px 16px -6px rgba(0,0,0,.7)}',
    '.ehf-fest-dots{position:relative;display:flex;justify-content:center;align-items:center;gap:7px;min-height:14px;margin-top:12px}',
    '.ehf-fest-dots.snd{min-height:38px}',
    '.ehf-fest-dots i{width:8px;height:8px;border-radius:50%;background:rgba(255,255,255,.4);transition:transform .2s,background .2s}',
    '.ehf-fest-dots i.on{background:var(--fa);transform:scale(1.3)}',
    '.ehf-fest-snd{position:absolute;right:0;top:50%;transform:translateY(-50%);width:38px;height:38px;border:0;border-radius:50%;background:rgba(255,255,255,.2);color:#fff;font-size:17px;line-height:1;cursor:pointer}',
    '.ehf-fest-snd[hidden]{display:none}',
    '.ehf-fest-btn{display:inline-block;margin-top:12px;min-width:150px;min-height:44px;padding:12px 26px;border:0;border-radius:999px;font-weight:700;font-size:15px;color:#5b1a6e;background:#fff7ea;box-shadow:0 10px 22px -10px rgba(0,0,0,.6);cursor:pointer}',
    '@keyframes ehfFestBg{from{opacity:0}to{opacity:1}}',
    '@keyframes ehfFestOut{to{opacity:0}}',
    '@keyframes ehfFestPop{from{opacity:0;transform:translateY(16px) scale(.95)}to{opacity:1;transform:none}}',
    '@media (prefers-reduced-motion:reduce){.ehf-fest,.ehf-fest-box{animation:none!important}}'
  ].join('\n');

  function mediaSlide(c, label) {
    var u = esc(c.url);
    return '<div class="ehf-fest-fr">' + (c.type === 'video' ? '<video src="' + u + '" muted playsinline preload="auto" aria-label="' + esc(label) + '"></video>' : '<img src="' + u + '" alt="' + esc(label) + '">') + '</div>';
  }

  /* Read the admin's saved greeting: resolves to the saved settings, or null if none / unreadable (then nothing shows).
     Waits for the page's Firebase first, so a "Switched off" setting is honoured. */
  function getDoc() {
    return new Promise(function (resolve) {
      var done = false, fin = function (v) { if (!done) { done = true; resolve(v); } }, n = 0;
      setTimeout(function () { fin(null); }, 12000);
      (function poll() {
        try {
          if (window.db && window.db.collection) {
            window.db.collection('config_v28').doc('festive').get().then(function (s) { fin(s && s.exists ? s.data() : null); }, function () { fin(null); });
            return;
          }
        } catch (e) { return fin(null); }
        if (++n > 40) return fin(null);
        setTimeout(poll, 250);
      })();
    });
  }

  /* Only show when the admin switched it on, we are inside the optional dates, and there is at least one card. */
  function decide(doc) {
    if (!doc || doc.enabled !== true) return null;
    var now = Date.now();
    if (doc.startsAt && now < doc.startsAt) return null;
    if (doc.endsAt && now > doc.endsAt) return null;
    var cards = Array.isArray(doc.cards) ? doc.cards.filter(function (c) { return c && c.url; }) : [];
    return cards.length ? { cfg: doc, ver: 'v' + (doc.version || 0) } : null;
  }

  /* Size one picture / video to its own shape so its edges are visible: as large as fits the card, nothing cropped. */
  function fit(m, track) {
    var nw = m.tagName === 'VIDEO' ? m.videoWidth : m.naturalWidth, nh = m.tagName === 'VIDEO' ? m.videoHeight : m.naturalHeight;
    if (!nw || !nh) return;
    var maxW = Math.max(120, track.clientWidth - 14), maxH = Math.max(160, Math.round(window.innerHeight * 0.72) - 14), s = Math.min(maxW / nw, maxH / nh, 2);
    m.style.width = Math.round(nw * s) + 'px'; m.style.height = Math.round(nh * s) + 'px'; m.style.maxWidth = 'none'; m.style.maxHeight = 'none';
  }

  function render(cfg) {
    var cards = (cfg && Array.isArray(cfg.cards) ? cfg.cards : []).filter(function (c) { return c && c.url; }).slice(0, 10);
    if (!cards.length) return false;
    var old = document.getElementById('ehf-fest'); if (old) old.remove();
    if (!document.getElementById('ehf-fest-css')) { var st = document.createElement('style'); st.id = 'ehf-fest-css'; st.textContent = CSS; document.head.appendChild(st); }
    var label = (cfg && cfg.title) || 'Festive greeting', el = document.createElement('div');
    el.id = 'ehf-fest'; el.className = 'ehf-fest'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', label);
    el.innerHTML = '<div class="ehf-fest-box"><button type="button" class="ehf-fest-x" aria-label="Close">&times;</button><div class="ehf-fest-cm"><div class="ehf-fest-track">'
      + cards.map(function (c) { return '<div class="ehf-fest-sl">' + mediaSlide(c, label) + '</div>'; }).join('') + '</div></div>'
      + '<div class="ehf-fest-dots"></div><button type="button" class="ehf-fest-btn">Thank you</button></div>';
    var track = el.querySelector('.ehf-fest-track'), dotsBox = el.querySelector('.ehf-fest-dots'), btn = el.querySelector('.ehf-fest-btn');
    if (cfg && cfg.button) btn.textContent = cfg.button;

    var slides = [].slice.call(track.children), dots = [];
    function dotsOn(k) { dots.forEach(function (d, j) { d.classList.toggle('on', j === k); }); }
    function buildDots() {
      dotsBox.innerHTML = ''; dots = [];
      if (slides.length < 2) return;
      slides.forEach(function (s, i) { var d = document.createElement('i'); if (!i) d.className = 'on'; dotsBox.appendChild(d); dots.push(d); });
    }
    buildDots();
    var at = function () { return Math.round(track.scrollLeft / Math.max(1, track.clientWidth)); }, stop = false, iv = 0, onKey, onResize;
    track.addEventListener('scroll', function () { dotsOn(at()); }, { passive: true });
    ['pointerdown', 'touchstart', 'wheel', 'keydown'].forEach(function (ev) { track.addEventListener(ev, function () { stop = true; }, { passive: true }); });
    var close = function () {
      clearInterval(iv); window.removeEventListener('resize', onResize); document.removeEventListener('keydown', onKey);
      try { [].forEach.call(el.querySelectorAll('video'), function (v) { v.pause(); }); } catch (e) {}
      el.classList.add('out'); setTimeout(function () { el.remove(); }, 240);
    };
    onKey = function (e) { if (e.key === 'Escape') close(); };
    el.querySelector('.ehf-fest-x').onclick = close; btn.onclick = close;
    el.addEventListener('click', function (e) { if (e.target === el) close(); });
    document.addEventListener('keydown', onKey);

    /* every picture / video fits its own edges; a file that cannot load is dropped instead of leaving an empty card */
    var medias = [].slice.call(track.querySelectorAll('img,video'));
    medias.forEach(function (m) {
      var ready = m.tagName === 'VIDEO' ? function () { return m.readyState >= 1; } : function () { return m.complete && m.naturalWidth; };
      if (ready()) fit(m, track);
      m.addEventListener(m.tagName === 'VIDEO' ? 'loadedmetadata' : 'load', function () { fit(m, track); });
      m.addEventListener('error', function () {
        var sl = m.closest ? m.closest('.ehf-fest-sl') : m.parentNode.parentNode; if (!sl || !sl.parentNode) return;
        sl.parentNode.removeChild(sl); slides = [].slice.call(track.children); buildDots();
        if (!slides.length) close();
      });
    });
    onResize = function () { medias.forEach(function (m) { if (m.parentNode && m.parentNode.parentNode && m.parentNode.parentNode.parentNode) { m.style.width = ''; m.style.height = ''; m.style.maxWidth = ''; m.style.maxHeight = ''; fit(m, track); } }); };
    window.addEventListener('resize', onResize);

    /* uploaded videos: the one on screen plays (muted, so browsers allow it); a speaker button turns sound on; a video moves on when it ends */
    var curVideo = function () { var sl = track.children[at()]; return sl ? sl.querySelector('video') : null; };
    var vids = [].slice.call(el.querySelectorAll('video')), snd = null;
    var playCur = function () {
      var v = curVideo();
      vids.forEach(function (x) { if (x !== v) { try { x.pause(); } catch (e) {} x.muted = true; } });
      if (snd) { snd.hidden = !v; snd.textContent = v && !v.muted ? '\uD83D\uDD0A' : '\uD83D\uDD07'; }
      if (v) { var p; try { p = v.play(); } catch (e) {} if (p && p.catch) p.catch(function () {}); }
    };
    if (vids.length) {
      vids.forEach(function (v) {
        v.loop = slides.length < 2;
        v.addEventListener('ended', function () { if (slides.length > 1) track.scrollTo({ left: ((at() + 1) % slides.length) * track.clientWidth, behavior: 'smooth' }); });
      });
      snd = document.createElement('button'); snd.type = 'button'; snd.className = 'ehf-fest-snd'; snd.setAttribute('aria-label', 'Turn sound on or off');
      snd.onclick = function (e) { e.stopPropagation(); var v = curVideo(); if (v) { v.muted = !v.muted; playCur(); } };
      dotsBox.classList.add('snd'); dotsBox.appendChild(snd);
      var stt = 0; track.addEventListener('scroll', function () { clearTimeout(stt); stt = setTimeout(playCur, 120); }, { passive: true });
    }
    document.body.appendChild(el); playCur();
    if (slides.length > 1 && !(window.matchMedia && matchMedia('(prefers-reduced-motion:reduce)').matches)) {
      iv = setInterval(function () { if (stop || document.hidden || curVideo() || slides.length < 2) return; track.scrollTo({ left: ((at() + 1) % slides.length) * track.clientWidth, behavior: 'smooth' }); }, 4500);
    }
    try { btn.focus({ preventScroll: true }); } catch (e) {}
    return true;
  }

  /* Wait until the splash screen and the welcome screen are gone, so two pop-ups never stack. Gives up after 90 s. */
  function whenClear(cb) {
    var n = 0, t = setInterval(function () {
      n++;
      function shown(id) { var e = document.getElementById(id); if (!e) return false; var cs = window.getComputedStyle(e); return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0'; }
      if (!shown('portal-loader') && !shown('ehf-welcome-overlay')) { clearInterval(t); cb(); }
      else if (n > 180) clearInterval(t);
    }, 500);
  }

  async function show() {
    try {
      if (window.__ehfFestOwner === 'inline' || window._ehfInviteLink || window._ehfDeepLink || /[?&]caseId=/.test(location.search)) return;
      if (document.hidden || document.getElementById('ehf-fest')) return;
      var pick = decide(await getDoc());
      if (!pick) return;
      if (document.hidden || document.getElementById('ehf-fest')) return;
      var today = new Date().toISOString().slice(0, 10), key = 'ehf_fest_seen', o = {};
      try { o = JSON.parse(localStorage.getItem(key) || '{}') || {}; } catch (e) {}
      if (o.t === pick.ver && o.d === today) return;                      /* once a day per device; a new version ("show again") shows again */
      try { localStorage.setItem(key, JSON.stringify({ t: pick.ver, d: today })); } catch (e) {}
      render(pick.cfg);
    } catch (e) { console.warn('[EHF festive]', e); }
  }

  /* Used by the admin "Preview" button: shows exactly what visitors would see, ignoring on/off, dates and once-a-day. */
  window.ehfFestive = { preview: function (draft) { try { render(draft || {}); } catch (e) { console.warn('[EHF festive preview]', e); } } };

  function start() { whenClear(function () { setTimeout(show, 600); }); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();