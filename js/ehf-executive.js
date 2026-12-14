/* =====================================================================
   EHF EXECUTIVE APPLICATION SYSTEM  —  /js/ehf-executive.js
   Empyrean Humanitarian Foundation

   Mounts into three empty shells in index.html:
     #ehfx-apply-root      home page : "Become an Executive" call-to-action card (hidden when switched off)
     #ehfx-directory-root  home page : volunteer executives the admin pushed to the website
     #ehfx-admin-root      admin-sec : applications, screening, appointment, cards, publish on/off

   Also opens from anywhere:  ehfExecApply.open()   ehfExecApply.status()
   QR codes on cards open  /?verifyexec=EHF-EXE-...  which shows a genuine / not-genuine check.

   All reads and writes go through /ehf/exec/* on server.js (see server/ehf-executive-routes.js).
   Uploads use the page's existing Cloudinary account (cloudName / uploadPreset).
   ===================================================================== */
(function () {
  'use strict';
  if (window.__ehfxLoaded) return;
  window.__ehfxLoaded = true;

  var API = '/ehf/exec';
  var cfg = null;
  var PHOTO_MAX = 5 * 1024 * 1024, DOC_MAX = 5 * 1024 * 1024;

  /* ───────────── helpers ───────────── */
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function digits(s) { return String(s || '').replace(/\D/g, ''); }
  function ngPhone(p) { var d = digits(p); if (!d) return ''; if (d.indexOf('234') === 0 && d.length >= 13) return d; if (d.charAt(0) === '0') return '234' + d.slice(1); if (d.length === 10) return '234' + d; return d; }
  function cld(u, t) { u = String(u || ''); return u.indexOf('/upload/') > 0 ? u.replace('/upload/', '/upload/' + t + '/') : u; }
  function safeUrl(u) { u = String(u || ''); return /^https:\/\//i.test(u) ? u : ''; }
  function initials(n) { return String(n || '?').trim().split(/\s+/).slice(0, 2).map(function (w) { return w.charAt(0).toUpperCase(); }).join(''); }
  function fmtDate(s) { if (!s) return '—'; var d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? s + 'T00:00:00' : s); return isNaN(d) ? s : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); }
  function toast(msg) {
    var t = document.createElement('div'); t.className = 'ehfx-toast'; t.textContent = msg; document.body.appendChild(t);
    requestAnimationFrame(function () { t.classList.add('on'); });
    setTimeout(function () { t.classList.remove('on'); setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 300); }, 2800);
  }
  function api(path, body, token, method) {
    var h = { 'Content-Type': 'application/json' }; if (token) h.Authorization = 'Bearer ' + token;
    method = method || 'POST';
    return fetch(API + path, { method: method, headers: h, body: method === 'GET' ? undefined : JSON.stringify(body || {}) }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok || j.ok === false) { var e = new Error(j.error || 'Request failed'); e.status = r.status; throw e; }
        return j;
      });
    });
  }
  function adminTok() { try { return sessionStorage.getItem('ehf_admin_token') || ''; } catch (e) { return ''; } }
  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k) || ''; localStorage.setItem(k, v); } catch (e) { } return ''; }
  function loadConfig(force) {
    if (cfg && !force) return Promise.resolve(cfg);
    return api('/config', null, null, 'GET').then(function (c) { cfg = c; return c; });
  }

  /* ───────────── styles ───────────── */
  var CSS = [
    '.ehfx-cta{margin-top:50px;margin-bottom:40px;background:#3A0764;color:#fff;border-radius:22px;padding:26px 22px;border:1.5px solid #FFD101;display:flex;flex-wrap:wrap;gap:16px;align-items:center;justify-content:space-between}',
    '.ehfx-cta .k{font:800 .64rem "Montserrat",sans-serif;letter-spacing:2.5px;text-transform:uppercase;color:#FFD101}',
    '.ehfx-cta .h{font:900 1.35rem/1.25 "Montserrat",sans-serif;margin:6px 0;color:#fff}',
    '.ehfx-cta .p{font-size:.86rem;line-height:1.55;margin:0;color:rgba(255,255,255,.82);max-width:560px}',
    '.ehfx-btn{appearance:none;-webkit-appearance:none;border:0;border-radius:12px;padding:13px 20px;font:800 .72rem "Montserrat",sans-serif;letter-spacing:.8px;text-transform:uppercase;cursor:pointer;min-height:46px;text-decoration:none;display:inline-flex;align-items:center;justify-content:center;gap:8px;margin:0;width:auto;transition:transform .15s,opacity .15s}',
    '.ehfx-btn:active{transform:scale(.97)}.ehfx-btn[disabled]{opacity:.5;cursor:not-allowed}',
    '.ehfx-btn.gold{background:#FFD101;color:#3A0764}.ehfx-btn.pri{background:#3A0764;color:#FFD101}',
    '.ehfx-btn.line{background:transparent;border:1.5px solid #3A0764;color:#3A0764}.ehfx-btn.ghostw{background:transparent;border:1.5px solid rgba(255,255,255,.5);color:#fff}',
    '.ehfx-btn.red{background:#fff;border:1.5px solid #b91c1c;color:#b91c1c}.ehfx-btn.green{background:#15803d;color:#fff}.ehfx-btn.block{width:100%}',
    '.ehfx-btn.sm{padding:9px 12px;min-height:38px;font-size:.62rem;border-radius:10px}',
    /* directory */
    '.ehfx-dir{margin:10px 0 50px}.ehfx-dir .h{font:900 1.3rem "Montserrat",sans-serif;color:var(--text-main);margin:0 0 4px}.ehfx-dir .p{font-size:.84rem;opacity:.7;margin:0 0 14px;color:var(--text-main)}',
    '.ehfx-dtrack{display:flex;gap:14px;overflow-x:auto;scroll-snap-type:x mandatory;padding:4px 2px 14px;-webkit-overflow-scrolling:touch}',
    '.ehfx-dcard{flex:0 0 190px;scroll-snap-align:start;background:var(--bg-card);border:1.5px solid var(--border);border-radius:18px;overflow:hidden;box-shadow:var(--card-shadow)}',
    '.ehfx-dcard img{width:100%;height:210px;object-fit:cover;display:block;background:#efe6ff}',
    '.ehfx-dcard div{padding:12px 12px 14px}.ehfx-dcard b{display:block;font:800 .88rem "Montserrat",sans-serif;color:var(--text-main);overflow-wrap:anywhere}',
    '.ehfx-dcard i{display:block;font-style:normal;font-size:.74rem;margin-top:4px;color:#800080;font-weight:700}.ehfx-dcard span{display:block;font-size:.7rem;opacity:.65;margin-top:2px;color:var(--text-main)}',
    /* modal */
    '.ehfx-ov{position:fixed;inset:0;z-index:2147483000;background:rgba(10,4,20,.72);display:flex;align-items:flex-end;justify-content:center;-webkit-backdrop-filter:blur(4px);backdrop-filter:blur(4px)}',
    '@media(min-width:700px){.ehfx-ov{align-items:center;padding:20px}}',
    '.ehfx-sheet{position:relative;width:100%;max-width:560px;max-height:94vh;max-height:94dvh;overflow-y:auto;-webkit-overflow-scrolling:touch;background:#fff;color:#1b1330;border-radius:24px 24px 0 0;padding:22px 20px calc(24px + env(safe-area-inset-bottom,0px));box-shadow:0 -10px 40px rgba(0,0,0,.4);font-family:"Montserrat",Arial,sans-serif;animation:ehfxUp .28s ease both;text-align:left}',
    '@media(min-width:700px){.ehfx-sheet{border-radius:24px}}',
    '@keyframes ehfxUp{from{opacity:0;transform:translateY(24px)}to{opacity:1;transform:none}}',
    '.ehfx-sheet *{box-sizing:border-box}',
    '.ehfx-x{position:absolute;top:12px;right:12px;width:38px;height:38px;border-radius:50%;border:1.5px solid #d9ccff;background:#fff;color:#3A0764;font-size:1.25rem;line-height:1;display:flex;align-items:center;justify-content:center;padding:0;margin:0;cursor:pointer;z-index:3}',
    '.ehfx-bar{display:flex;gap:6px;margin:0 46px 16px 0}.ehfx-bar i{flex:1;height:5px;border-radius:3px;background:#e6dcff}.ehfx-bar i.on{background:#FFD101}',
    '.ehfx-eye{font:800 .62rem "Montserrat",sans-serif;letter-spacing:2px;text-transform:uppercase;color:#7a5a00}',
    '.ehfx-sheet h3{font:900 1.3rem/1.25 "Montserrat",sans-serif;margin:4px 0 12px;color:#3A0764;padding-right:40px}',
    '.ehfx-note{background:#fff8dc;border:1.5px solid #f0d46a;color:#5b4300;border-radius:12px;padding:11px 13px;font-size:.78rem;line-height:1.5;margin:0 0 14px}',
    '.ehfx-lbl{display:block;font:800 .6rem "Montserrat",sans-serif;letter-spacing:1px;text-transform:uppercase;color:#3A0764;margin:13px 0 5px}',
    '.ehfx-sheet .ehfx-in{display:block;width:100%;max-width:100%;margin:0;padding:12px 13px;border:1.5px solid #cdbdf7;border-radius:11px;background:#fff;color:#1b1330;font:600 .88rem "Montserrat",Arial,sans-serif;min-height:46px;outline:none;box-shadow:none;-webkit-appearance:none;appearance:none}',
    '.ehfx-sheet textarea.ehfx-in{min-height:96px;resize:vertical;line-height:1.5}.ehfx-sheet .ehfx-in:focus{border-color:#3A0764}',
    '.ehfx-sheet select.ehfx-in{background-image:linear-gradient(45deg,transparent 50%,#3A0764 50%),linear-gradient(135deg,#3A0764 50%,transparent 50%);background-position:calc(100% - 18px) 50%,calc(100% - 13px) 50%;background-size:5px 5px;background-repeat:no-repeat;padding-right:34px}',
    '.ehfx-row{display:grid;grid-template-columns:1fr;gap:0 10px}@media(min-width:520px){.ehfx-row{grid-template-columns:1fr 1fr}}',
    '.ehfx-cnt{font-size:.66rem;text-align:right;color:#6b5f8f;margin-top:3px}',
    '.ehfx-lv{display:grid;gap:9px;margin:4px 0 6px}',
    '.ehfx-opt{appearance:none;-webkit-appearance:none;text-align:left;width:100%;margin:0;border:1.5px solid #d9ccff;background:#fff;color:#1b1330;border-radius:14px;padding:13px 14px;cursor:pointer;display:block;font-family:"Montserrat",Arial,sans-serif}',
    '.ehfx-opt b{display:block;font-size:.88rem;color:#3A0764}.ehfx-opt span{display:block;font-size:.72rem;opacity:.72;margin-top:3px;font-weight:600}',
    '.ehfx-opt.on{border-color:#3A0764;background:#f3edff;box-shadow:inset 0 0 0 1.5px #3A0764}.ehfx-opt[disabled]{opacity:.45;cursor:not-allowed}',
    '.ehfx-req{margin:12px 0 0;border:1.5px solid #e3d9ff;border-radius:12px;padding:10px 13px;background:#faf7ff}.ehfx-req summary{font:800 .7rem "Montserrat",sans-serif;color:#3A0764;cursor:pointer;letter-spacing:.5px}',
    '.ehfx-req ul{margin:8px 0 0;padding-left:18px;font-size:.78rem;line-height:1.55;color:#33295a}',
    '.ehfx-up{display:flex;align-items:center;gap:12px;border:2px dashed #b9a4ee;border-radius:13px;padding:12px;background:#faf7ff;cursor:pointer;min-height:64px;margin:0}',
    '.ehfx-up.ok{border-style:solid;border-color:#15803d;background:#f0fdf4}.ehfx-up.err{border-color:#b91c1c}',
    '.ehfx-up .th{width:44px;height:52px;border-radius:8px;background:#efe6ff;flex:none;overflow:hidden;display:flex;align-items:center;justify-content:center;font-size:1.2rem;color:#3A0764}.ehfx-up .th img{width:100%;height:100%;object-fit:cover}',
    '.ehfx-up .tx{font-size:.76rem;line-height:1.4;color:#33295a;font-weight:700;min-width:0;overflow-wrap:anywhere}.ehfx-up .tx small{display:block;font-weight:600;opacity:.7;font-size:.68rem}',
    '.ehfx-up input[type=file]{position:absolute;width:1px;height:1px;opacity:0;pointer-events:none}',
    '.ehfx-ck{display:flex;gap:11px;align-items:flex-start;margin:11px 0;font-size:.78rem;line-height:1.5;color:#33295a;cursor:pointer;font-weight:600}',
    '.ehfx-ck input{appearance:auto;-webkit-appearance:checkbox;width:22px;height:22px;min-width:22px;margin:1px 0 0;accent-color:#3A0764;padding:0}',
    '.ehfx-err{background:#fef2f2;border:1.5px solid #fca5a5;color:#991b1b;border-radius:11px;padding:10px 12px;font-size:.78rem;margin:12px 0 0;font-weight:700}',
    '.ehfx-foot{display:flex;gap:10px;margin-top:18px}.ehfx-foot .ehfx-btn{flex:1}',
    '.ehfx-ref{background:#f3edff;border-radius:14px;text-align:center;padding:14px;margin:6px 0 16px}.ehfx-ref small{display:block;font:800 .58rem "Montserrat",sans-serif;letter-spacing:2px;color:#6b5f8f}.ehfx-ref b{display:block;font:900 1.7rem "Montserrat",monospace;color:#3A0764;letter-spacing:2px;margin-top:4px}.ehfx-ref span{font-size:.72rem;color:#6b5f8f}',
    '.ehfx-tl{list-style:none;margin:0 0 6px;padding:0}.ehfx-tl li{display:flex;gap:12px;padding:0 0 16px;position:relative}',
    '.ehfx-tl li:not(:last-child):before{content:"";position:absolute;left:11px;top:24px;bottom:0;width:2px;background:#e6dcff}',
    '.ehfx-tl .dot{width:24px;height:24px;border-radius:50%;background:#e6dcff;flex:none;display:flex;align-items:center;justify-content:center;font-size:.7rem;color:#fff;font-weight:900}',
    '.ehfx-tl .done .dot{background:#3A0764}.ehfx-tl .now .dot{background:#FFD101;color:#3A0764;box-shadow:0 0 0 4px #fff3b0}.ehfx-tl .bad .dot{background:#b91c1c}',
    '.ehfx-tl b{display:block;font-size:.84rem;color:#1b1330}.ehfx-tl span{display:block;font-size:.74rem;color:#6b5f8f;line-height:1.45;margin-top:2px}',
    '.ehfx-cardbox{display:grid;gap:12px;margin:8px 0}.ehfx-cardbox canvas{width:100%;height:auto;border-radius:14px;box-shadow:0 8px 24px rgba(58,7,100,.28);display:block;background:#eee}',
    '.ehfx-vr{text-align:center;padding:8px 0}.ehfx-vr .big{width:72px;height:72px;border-radius:50%;margin:6px auto 12px;display:flex;align-items:center;justify-content:center;font-size:2rem;color:#fff}',
    '.ehfx-toast{position:fixed;left:50%;bottom:calc(90px + env(safe-area-inset-bottom,0px));transform:translate(-50%,20px);background:#3A0764;color:#FFD101;padding:12px 18px;border-radius:12px;font:700 .8rem "Montserrat",sans-serif;opacity:0;transition:all .25s;z-index:2147483600;max-width:88vw;text-align:center}.ehfx-toast.on{opacity:1;transform:translate(-50%,0)}',
    /* admin (all light, no <p>/<label>/<h4> so the admin-panel colour overrides do not touch it) */
    '#ehfx-admin-panel{margin:0 0 40px;padding:18px 14px;border:1.5px solid #d9ccff;border-radius:20px;background:#fff}',
    '#ehfx-admin-panel .ad-t{font:900 1.05rem "Montserrat",sans-serif;color:#3B0867;display:block}#ehfx-admin-panel .ad-s{font-size:.8rem;color:#5b4f8a;display:block;margin:4px 0 14px;line-height:1.5}',
    '.ehfx-a{font-family:"Montserrat",Arial,sans-serif;color:#1b1540}.ehfx-a *{box-sizing:border-box}',
    '.ehfx-live{display:flex;align-items:center;justify-content:space-between;gap:12px;background:#3A0764;color:#fff;border-radius:16px;padding:14px 16px;margin-bottom:12px}',
    '.ehfx-live .t{font:900 .78rem "Montserrat",sans-serif;letter-spacing:.5px;color:#fff;display:block}.ehfx-live .s{font-size:.68rem;color:#d8c8ff;display:block;margin-top:3px}',
    '.ehfx-sw{appearance:none;-webkit-appearance:none;width:56px;height:32px;border-radius:16px;border:0;background:#8a7bb0;position:relative;cursor:pointer;padding:0;margin:0;flex:none;transition:background .2s}',
    '.ehfx-sw:after{content:"";position:absolute;top:3px;left:3px;width:26px;height:26px;border-radius:50%;background:#fff;transition:left .2s}',
    '.ehfx-sw[aria-pressed=true]{background:#16a34a}.ehfx-sw[aria-pressed=true]:after{left:27px}',
    '.ehfx-pills{display:flex;gap:7px;overflow-x:auto;padding:2px 0 10px;-webkit-overflow-scrolling:touch}',
    '.ehfx-pill{appearance:none;-webkit-appearance:none;flex:none;margin:0;border:1.5px solid #cdbdf7;background:#fff;color:#3B0867;border-radius:999px;padding:8px 13px;font:800 .66rem "Montserrat",sans-serif;cursor:pointer;white-space:nowrap}',
    '.ehfx-pill.on{background:#3A0764;color:#FFD101;border-color:#3A0764}.ehfx-pill em{font-style:normal;opacity:.8;margin-left:4px}',
    '.ehfx-tools{display:flex;gap:8px;margin:0 0 10px;flex-wrap:wrap}.ehfx-tools>*{flex:1 1 140px}',
    '.ehfx-it{border:1.5px solid #e3d9ff;border-radius:14px;margin:0 0 9px;background:#fff;overflow:hidden}.ehfx-it.open{border-color:#3A0764}',
    '.ehfx-hd{appearance:none;-webkit-appearance:none;width:100%;margin:0;display:flex;gap:11px;align-items:center;text-align:left;padding:11px 12px;background:transparent;border:0;cursor:pointer;color:#1b1540;font-family:"Montserrat",Arial,sans-serif}',
    '.ehfx-av{width:42px;height:42px;border-radius:50%;background:#efe6ff;color:#3A0764;flex:none;overflow:hidden;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:.8rem}.ehfx-av img{width:100%;height:100%;object-fit:cover}',
    '.ehfx-hd .n{font-weight:800;font-size:.84rem;display:block;color:#1b1540;overflow-wrap:anywhere}.ehfx-hd .m{font-size:.68rem;color:#5b4f8a;display:block;margin-top:2px;overflow-wrap:anywhere}',
    '.ehfx-bd{font:800 .54rem "Montserrat",sans-serif;letter-spacing:.8px;text-transform:uppercase;padding:4px 8px;border-radius:7px;flex:none;margin-left:auto}',
    '.b-New{background:#ffe9c2;color:#8a4b00}.b-Screening{background:#fff3b0;color:#6b5400}.b-Shortlisted{background:#d4f5de;color:#14632f}.b-Interview{background:#dbeafe;color:#1e40af}.b-Appointed{background:#3A0764;color:#FFD101}.b-Declined{background:#fee2e2;color:#991b1b}',
    '.ehfx-dt{padding:4px 13px 15px;border-top:1px solid #efe8ff}',
    '.ehfx-kv{display:grid;grid-template-columns:1fr;gap:9px;margin:12px 0}@media(min-width:560px){.ehfx-kv{grid-template-columns:1fr 1fr}}',
    '.ehfx-kv div{font-size:.78rem;line-height:1.45;color:#1b1540;overflow-wrap:anywhere}.ehfx-kv small{display:block;font:800 .54rem "Montserrat",sans-serif;letter-spacing:1px;color:#6b5f8f;text-transform:uppercase;margin-bottom:2px}',
    '.ehfx-box{background:#faf7ff;border:1.5px solid #e3d9ff;border-radius:12px;padding:11px 12px;margin:10px 0;font-size:.78rem;line-height:1.55;color:#33295a;overflow-wrap:anywhere;white-space:pre-wrap}',
    '.ehfx-docs{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0}',
    '.ehfx-sec{font:800 .58rem "Montserrat",sans-serif;letter-spacing:1.5px;text-transform:uppercase;color:#6b5f8f;margin:14px 0 6px;display:block}',
    '.ehfx-chk{appearance:none;-webkit-appearance:none;width:100%;margin:0 0 6px;display:flex;align-items:center;gap:10px;text-align:left;padding:10px 12px;border:1.5px solid #e3d9ff;border-radius:11px;background:#fff;cursor:pointer;font:700 .76rem "Montserrat",Arial,sans-serif;color:#1b1540}',
    '.ehfx-chk i{width:22px;height:22px;border-radius:6px;border:2px solid #b9a4ee;flex:none;display:flex;align-items:center;justify-content:center;color:#fff;font-style:normal;font-size:.8rem}.ehfx-chk.on i{background:#3A0764;border-color:#3A0764}',
    '.ehfx-acts{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:12px}.ehfx-acts .full{grid-column:1/-1}',
    '.ehfx-set{border:1.5px solid #e3d9ff;border-radius:14px;padding:12px;margin:0 0 12px;background:#faf7ff}',
    '.ehfx-sr{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 0;border-bottom:1px solid #ece6ff;font-size:.78rem;font-weight:700;color:#1b1540}.ehfx-sr:last-child{border-bottom:0}',
    '.ehfx-chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}.ehfx-chip{appearance:none;-webkit-appearance:none;margin:0;border:1.5px solid #3A0764;background:#3A0764;color:#FFD101;border-radius:999px;padding:7px 11px;font:700 .64rem "Montserrat",sans-serif;cursor:pointer}.ehfx-chip.off{background:#fff;color:#8a7bb0;border-color:#cdbdf7;text-decoration:line-through}',
    '.ehfx-msg{padding:24px 12px;text-align:center;font-size:.84rem;color:#5b4f8a}'
  ].join('\n');
  function injectCss() { if ($('ehfx-css')) return; var s = document.createElement('style'); s.id = 'ehfx-css'; s.textContent = CSS; document.head.appendChild(s); }

  /* =====================================================================
     PUBLIC: call-to-action + directory
     ===================================================================== */
  function buildCta() {
    var r = $('ehfx-apply-root'); if (!r) return;
    var saved = store('ehfx_ref');
    loadConfig(true).then(function (c) {
      var html = '';
      if (c.open) {
        html = '<div class="ehfx-cta"><div><div class="k">Volunteer leadership</div><div class="h">Serve as an EHF Executive</div>' +
          '<p class="p">Apply to lead as a Regional, State or Local Government executive. Every position is voluntary and humanitarian. Applications are screened and scrutinised before any appointment.</p></div>' +
          '<div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="ehfx-btn gold" data-ehfx="apply">Apply now</button>' +
          (saved ? '<button type="button" class="ehfx-btn ghostw" data-ehfx="status">Check my status</button>' : '') + '</div></div>';
      } else if (saved) {
        html = '<div class="ehfx-cta"><div><div class="k">Executive application</div><div class="h">Check your application</div><p class="p">See where your application stands, or get your executive card if you have been appointed.</p></div>' +
          '<button type="button" class="ehfx-btn gold" data-ehfx="status">Check my status</button></div>';
      }
      r.innerHTML = html;
    }).catch(function () { r.innerHTML = ''; });
    if (!r.__bound) { r.__bound = 1; r.addEventListener('click', function (e) { var b = e.target.closest ? e.target.closest('[data-ehfx]') : null; if (!b) return; if (b.getAttribute('data-ehfx') === 'apply') openApply(); else openStatus(); }); }
  }
  function buildDirectory() {
    var r = $('ehfx-directory-root'); if (!r) return;
    api('/directory', null, null, 'GET').then(function (d) {
      var l = d.executives || []; if (!l.length) { r.innerHTML = ''; return; }
      r.innerHTML = '<div class="ehfx-dir"><div class="h">Our Volunteer Executives</div><div class="p">Appointed to serve, without pay, for humanitarian impact.</div><div class="ehfx-dtrack">' +
        l.map(function (x) {
          return '<div class="ehfx-dcard"><img loading="lazy" alt="' + esc(x.name) + '" src="' + esc(safeUrl(cld(x.photoUrl, 'c_fill,g_face,w_380,h_420,q_auto,f_auto'))) + '"><div><b>' + esc(x.name) + '</b><i>' + esc(x.position) + '</i><span>' + esc(x.area) + '</span></div></div>';
        }).join('') + '</div></div>';
    }).catch(function () { });
  }

  /* =====================================================================
     PUBLIC: modal shell
     ===================================================================== */
  var ov = null;
  function openModal(html) {
    closeModal(true);
    ov = document.createElement('div'); ov.className = 'ehfx-ov'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true');
    ov.innerHTML = '<div class="ehfx-sheet" id="ehfx-sheet"><button type="button" class="ehfx-x" aria-label="Close" data-x="1">×</button><div id="ehfx-body"></div></div>';
    document.body.appendChild(ov); document.documentElement.style.overflow = 'hidden';
    ov.addEventListener('mousedown', function (e) { if (e.target === ov) closeModal(); });
    ov.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('[data-x]')) closeModal(); });
    document.addEventListener('keydown', onKey);
    setBody(html);
  }
  function setBody(html) { var b = $('ehfx-body'); if (!b) return; b.innerHTML = html; var s = $('ehfx-sheet'); if (s) s.scrollTop = 0; }
  function onKey(e) { if (e.key === 'Escape') closeModal(); }
  function closeModal(keepScroll) {
    if (ov && ov.parentNode) ov.parentNode.removeChild(ov);
    ov = null; document.removeEventListener('keydown', onKey);
    if (!keepScroll) document.documentElement.style.overflow = '';
  }
  function bar(n) { return '<div class="ehfx-bar"><i class="' + (n >= 1 ? 'on' : '') + '"></i><i class="' + (n >= 2 ? 'on' : '') + '"></i><i class="' + (n >= 3 ? 'on' : '') + '"></i></div>'; }

  /* =====================================================================
     PUBLIC: apply (step 1 position → step 2 details → step 3 received)
     ===================================================================== */
  var S = { level: '', pos: '', zone: '', state: '', lga: '', f: {}, files: {}, agree: {} };

  function openApply() {
    openModal('<div class="ehfx-msg">Loading…</div>');
    loadConfig(true).then(function (c) {
      if (!c.open) { setBody(closedView(c)); return; }
      viewPosition();
    }).catch(function () { setBody('<div class="ehfx-msg">Could not load. Check your connection and try again.</div>'); });
  }
  function closedView(c) {
    var saved = store('ehfx_ref');
    return '<div class="ehfx-eye">Executive applications</div><h3>Applications are closed</h3><div class="ehfx-note">' +
      esc(c && c.closeNote ? c.closeNote : 'We are not taking executive applications right now. Please check back soon.') + '</div>' +
      '<div class="ehfx-foot"><button type="button" class="ehfx-btn line" data-x="1">Close</button><button type="button" class="ehfx-btn pri" data-go="status">' + (saved ? 'Check my status' : 'I already applied') + '</button></div>' + bindLater();
  }
  function bindLater() { setTimeout(bindBody, 0); return ''; }

  function posOpen(p) { return p.open !== false; }
  function viewPosition() {
    var c = cfg, lv = S.level, h = bar(1) + '<div class="ehfx-eye">Step 1 of 3</div><h3>Choose your position</h3>' +
      '<div class="ehfx-note"><b>Volunteer service only.</b> Executive positions are unpaid and humanitarian. Every application is screened and scrutinised before appointment.</div><span class="ehfx-lbl" style="margin-top:0">Level</span><div class="ehfx-lv">';
    var sub = { regional: 'Lead a geopolitical zone', state: 'Lead the Foundation in a state', local: 'Serve in a local government area' };
    c.levels.forEach(function (l) {
      h += '<button type="button" class="ehfx-opt' + (lv === l.id ? ' on' : '') + '" data-lv="' + l.id + '"' + (l.open ? '' : ' disabled') + '><b>' + esc(l.label) + (l.open ? '' : ' · closed') + '</b><span>' + esc(sub[l.id] || '') + '</span></button>';
    });
    h += '</div>';
    if (lv) {
      h += '<span class="ehfx-lbl">Position</span><div class="ehfx-lv">';
      c.positions.filter(function (p) { return p.level === lv; }).forEach(function (p) {
        h += '<button type="button" class="ehfx-opt' + (S.pos === p.id ? ' on' : '') + '" data-pos="' + p.id + '"' + (posOpen(p) ? '' : ' disabled') + '><b>' + esc(p.title) + (posOpen(p) ? '' : ' · filled / closed') + '</b></button>';
      });
      h += '</div>';
      if (lv === 'regional') {
        h += '<span class="ehfx-lbl">Zone</span><select class="ehfx-in" data-a="zone"><option value="">Select zone</option>' + Object.keys(c.zones).map(function (k) { return '<option value="' + k + '"' + (S.zone === k ? ' selected' : '') + '>' + esc(c.zones[k]) + '</option>'; }).join('') + '</select>';
      } else {
        h += '<span class="ehfx-lbl">State</span><select class="ehfx-in" data-a="state"><option value="">Select state</option>' + c.states.map(function (s) { return '<option' + (S.state === s ? ' selected' : '') + '>' + esc(s) + '</option>'; }).join('') + '</select>';
        if (lv === 'local') h += '<span class="ehfx-lbl">Local Government Area</span><input class="ehfx-in" data-a="lga" value="' + esc(S.lga) + '" placeholder="e.g. Ilorin West" autocomplete="off">';
      }
    }
    if (c.requirements && c.requirements.length) h += '<details class="ehfx-req"><summary>Requirements and standard</summary><ul>' + c.requirements.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul></details>';
    h += '<div class="ehfx-foot"><button type="button" class="ehfx-btn line" data-go="status">Check status</button><button type="button" class="ehfx-btn pri" id="ehfx-next1" data-go="details" disabled>Continue</button></div>';
    setBody(h); bindBody(); refreshNext1();
  }
  function valid1() {
    if (!S.level || !S.pos) return false;
    if (S.level === 'regional') return !!S.zone;
    if (!S.state) return false;
    return S.level !== 'local' || S.lga.trim().length > 1;
  }
  function refreshNext1() { var b = $('ehfx-next1'); if (b) b.disabled = !valid1(); }

  var HOURS_DEFAULT = ['1 - 5 hours', '5 - 10 hours', '10 - 20 hours', '20+ hours'];
  function fld(k, label, ph, extra) {
    extra = extra || {};
    return '<span class="ehfx-lbl">' + label + '</span><input class="ehfx-in" data-f="' + k + '" value="' + esc(S.f[k] || '') + '" placeholder="' + esc(ph || '') + '"' + (extra.type ? ' type="' + extra.type + '"' : '') + (extra.mode ? ' inputmode="' + extra.mode + '"' : '') + ' autocomplete="' + (extra.ac || 'off') + '">';
  }
  function upBox(k, label, accept, hint, isPhoto) {
    var f = S.files[k] || {};
    var th = f.url ? (isPhoto ? '<img alt="" src="' + esc(cld(f.url, 'c_fill,g_face,w_120,h_140')) + '">' : '📄') : (isPhoto ? '📷' : '📎');
    var tx = f.busy ? 'Uploading… ' + (f.pct || 0) + '%' : f.url ? esc(f.name || 'Uploaded') + '<small>Uploaded ✓ · tap to replace</small>' : 'Tap to upload<small>' + hint + '</small>';
    return '<span class="ehfx-lbl">' + label + '</span><label class="ehfx-up' + (f.url ? ' ok' : f.err ? ' err' : '') + '" style="position:relative"><span class="th">' + th + '</span><span class="tx">' + tx + (f.err ? '<small style="color:#b91c1c">' + esc(f.err) + '</small>' : '') + '</span><input type="file" data-up="' + k + '" accept="' + accept + '"' + (isPhoto ? '' : '') + '></label>';
  }
  function viewDetails() {
    var hours = (cfg && cfg.hours) || HOURS_DEFAULT;
    var h = bar(2) + '<div class="ehfx-eye">Step 2 of 3</div><h3>Your details and vetting</h3>' +
      fld('name', 'Full name *', 'As on your ID', { ac: 'name' }) +
      '<div class="ehfx-row"><div>' + fld('phone', 'Phone / WhatsApp *', '0803…', { type: 'tel', mode: 'tel', ac: 'tel' }) + '</div><div>' + fld('email', 'Email *', 'you@email.com', { type: 'email', ac: 'email' }) + '</div></div>' +
      fld('memberId', 'Member ID (if you are a member)', 'EHF-…') +
      fld('occupation', 'Occupation *', 'Teacher, nurse, engineer…') + fld('qualification', 'Highest qualification *', 'B.Sc., HND, SSCE…') +
      fld('residence', 'Local government of residence *', 'Ilorin West') +
      '<span class="ehfx-lbl">Why do you want to serve? *</span><textarea class="ehfx-in" data-f="why" maxlength="500" placeholder="Tell us in your own words (max 500 characters)">' + esc(S.f.why || '') + '</textarea><div class="ehfx-cnt"><span id="ehfx-whyc">' + (S.f.why || '').length + '</span>/500</div>' +
      '<span class="ehfx-lbl">Leadership or volunteer experience *</span><textarea class="ehfx-in" data-f="experience" maxlength="600" placeholder="Groups, NGOs, community work, years served">' + esc(S.f.experience || '') + '</textarea>' +
      '<span class="ehfx-lbl">Hours you can give each week *</span><select class="ehfx-in" data-f="hours"><option value="">Select</option>' + hours.map(function (x) { return '<option' + (S.f.hours === x ? ' selected' : '') + '>' + esc(x) + '</option>'; }).join('') + '</select>' +
      '<span class="ehfx-lbl">Referee 1 *</span><div class="ehfx-row"><div><input class="ehfx-in" data-f="r1n" value="' + esc(S.f.r1n || '') + '" placeholder="Name" autocomplete="off"></div><div><input class="ehfx-in" data-f="r1p" type="tel" inputmode="tel" value="' + esc(S.f.r1p || '') + '" placeholder="Phone number" autocomplete="off"></div></div>' +
      '<span class="ehfx-lbl">Referee 2 *</span><div class="ehfx-row"><div><input class="ehfx-in" data-f="r2n" value="' + esc(S.f.r2n || '') + '" placeholder="Name" autocomplete="off"></div><div><input class="ehfx-in" data-f="r2p" type="tel" inputmode="tel" value="' + esc(S.f.r2p || '') + '" placeholder="Phone number" autocomplete="off"></div></div>' +
      '<div id="ehfx-uploads">' + uploadsHtml() + '</div>' +
      '<label class="ehfx-ck"><input type="checkbox" data-ag="voluntary"' + (S.agree.voluntary ? ' checked' : '') + '><span>I understand this is an unpaid, voluntary, humanitarian role.</span></label>' +
      '<label class="ehfx-ck"><input type="checkbox" data-ag="truthful"' + (S.agree.truthful ? ' checked' : '') + '><span>All the information I gave is true, and I agree to reference and background checks.</span></label>' +
      '<label class="ehfx-ck"><input type="checkbox" data-ag="conduct"' + (S.agree.conduct ? ' checked' : '') + '><span>I agree to follow the Foundation code of conduct if appointed.</span></label>' +
      '<div id="ehfx-err"></div><div class="ehfx-foot"><button type="button" class="ehfx-btn line" data-go="position">Back</button><button type="button" class="ehfx-btn pri" id="ehfx-submit" data-go="submit">Submit application</button></div>';
    setBody(h); bindBody();
  }
  function uploadsHtml() {
    return upBox('photo', 'Passport photograph *', 'image/jpeg,image/png,image/webp', 'A clear photo of your face · JPG or PNG, up to 5 MB', true) +
      upBox('cv', 'CV / Resume *', '.pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'PDF or Word · up to 5 MB') +
      upBox('id', 'Valid ID * (NIN slip, voter card, driver licence or passport)', '.pdf,image/jpeg,image/png,application/pdf', 'PDF, JPG or PNG · up to 5 MB');
  }
  function showErr(m) { var e = $('ehfx-err'); if (e) e.innerHTML = m ? '<div class="ehfx-err">' + esc(m) + '</div>' : ''; if (m && e && e.scrollIntoView) e.scrollIntoView({ block: 'center', behavior: 'smooth' }); }

  function uploadFile(k, file) {
    var f = S.files[k] = { busy: true, pct: 0, name: file.name };
    var limit = k === 'photo' ? PHOTO_MAX : DOC_MAX;
    var ext = (file.name.split('.').pop() || '').toLowerCase();
    var okExt = k === 'photo' ? ['jpg', 'jpeg', 'png', 'webp'] : k === 'cv' ? ['pdf', 'doc', 'docx'] : ['pdf', 'jpg', 'jpeg', 'png'];
    if (okExt.indexOf(ext) < 0) { S.files[k] = { err: 'Wrong file type. Use: ' + okExt.join(', ').toUpperCase() }; return refreshUploads(); }
    if (file.size > limit) { S.files[k] = { err: 'File is too large (max 5 MB).' }; return refreshUploads(); }
    var cn = (typeof cloudName !== 'undefined' && cloudName) || 'bob30eki', up = (typeof uploadPreset !== 'undefined' && uploadPreset) || 'EHF-WEB';
    var fd = new FormData(); fd.append('file', file); fd.append('upload_preset', window.EHF_EXEC_PRESET || up); fd.append('folder', 'ehf-executive');
    var x = new XMLHttpRequest(); x.open('POST', 'https://api.cloudinary.com/v1_1/' + cn + '/auto/upload');
    x.upload.onprogress = function (e) { if (e.lengthComputable) { f.pct = Math.round(e.loaded / e.total * 100); var t = document.querySelector('[data-up="' + k + '"]'); if (t && t.parentNode) { var tx = t.parentNode.querySelector('.tx'); if (tx) tx.textContent = 'Uploading… ' + f.pct + '%'; } } };
    x.onload = function () {
      var j = {}; try { j = JSON.parse(x.responseText); } catch (e) { }
      if (x.status >= 200 && x.status < 300 && j.secure_url) S.files[k] = { url: j.secure_url, name: file.name };
      else S.files[k] = { err: (j.error && j.error.message) || 'Upload failed. Please try again.' };
      refreshUploads();
    };
    x.onerror = function () { S.files[k] = { err: 'Upload failed. Check your connection.' }; refreshUploads(); };
    refreshUploads(); x.send(fd);
  }
  function refreshUploads() { var u = $('ehfx-uploads'); if (u) { u.innerHTML = uploadsHtml(); showErr(''); } }

  function submitApply() {
    showErr('');
    var f = S.f, need = { name: 'your full name', phone: 'your phone number', email: 'your email', occupation: 'your occupation', qualification: 'your highest qualification', residence: 'your local government of residence', why: 'why you want to serve', experience: 'your experience', hours: 'the hours you can give', r1n: 'Referee 1 name', r1p: 'Referee 1 phone', r2n: 'Referee 2 name', r2p: 'Referee 2 phone' };
    for (var k in need) if (!String(f[k] || '').trim()) return showErr('Please enter ' + need[k] + '.');
    if (String(f.name).trim().split(/\s+/).length < 2) return showErr('Enter your full name (first name and surname).');
    if (digits(f.phone).length < 10) return showErr('Enter a valid phone number.');
    if (String(f.why).trim().length < 40) return showErr('Tell us a little more about why you want to serve (at least 40 characters).');
    var busy = ['photo', 'cv', 'id'].some(function (k) { return S.files[k] && S.files[k].busy; });
    if (busy) return showErr('Please wait for your uploads to finish.');
    if (!(S.files.photo && S.files.photo.url)) return showErr('Upload your passport photograph.');
    if (!(S.files.cv && S.files.cv.url)) return showErr('Upload your CV.');
    if (!(S.files.id && S.files.id.url)) return showErr('Upload a valid ID.');
    if (!(S.agree.voluntary && S.agree.truthful && S.agree.conduct)) return showErr('Please tick all three declarations.');
    var b = $('ehfx-submit'); if (b) { b.disabled = true; b.textContent = 'Submitting…'; }
    api('/apply', {
      positionId: S.pos, zone: S.zone, state: S.state, lga: S.lga,
      name: f.name, phone: f.phone, email: f.email, memberId: f.memberId || '', occupation: f.occupation, qualification: f.qualification,
      residence: f.residence, why: f.why, experience: f.experience, hours: f.hours,
      referees: [{ name: f.r1n, phone: f.r1p }, { name: f.r2n, phone: f.r2p }],
      photoUrl: S.files.photo.url, cvUrl: S.files.cv.url, idUrl: S.files.id.url, agree: S.agree
    }).then(function (j) {
      store('ehfx_ref', j.ref); S = { level: '', pos: '', zone: '', state: '', lga: '', f: {}, files: {}, agree: {} };
      viewDone(j); buildCta();
    }).catch(function (e) { showErr(e.message || 'Could not submit. Please try again.'); if (b) { b.disabled = false; b.textContent = 'Submit application'; } });
  }
  function timeline(step, status, msg) {
    var items = [
      { t: 'Received', d: 'We have your application and sent a copy to your email.' },
      { t: 'Screening', d: 'Our team checks your details, documents and referees.' },
      { t: 'Interview', d: 'Shortlisted applicants are invited to an interview.' },
      { t: 'Decision', d: 'You are told the outcome, whether or not you are appointed.' }
    ];
    var cur = Math.min(4, Math.floor(step)), out = '<ul class="ehfx-tl">';
    items.forEach(function (it, i) {
      var n = i + 1, cls = n < cur ? 'done' : n === cur ? 'now' : '', d = it.d, t = it.t;
      if (n === 4 && status === 'Appointed') { cls = 'done'; t = 'Appointed'; d = msg || 'Congratulations. You have been appointed. Generate your executive card below.'; }
      else if (n === 4 && status === 'Declined') { cls = 'bad'; t = 'Not appointed'; d = msg || 'We are not able to appoint you at this time. Thank you for offering to serve.'; }
      else if (n === cur && status === 'Shortlisted') d = 'You are shortlisted. Watch your phone and email for your interview invitation.';
      out += '<li class="' + cls + '"><span class="dot">' + (cls === 'done' ? '✓' : cls === 'bad' ? '×' : n) + '</span><div><b>' + t + '</b><span>' + esc(d) + '</span></div></li>';
    });
    return out + '</ul>';
  }
  function viewDone(j) {
    setBody(bar(3) + '<div class="ehfx-eye">Step 3 of 3</div><h3>Application received</h3><div class="ehfx-ref"><small>YOUR REFERENCE NUMBER</small><b>' + esc(j.ref) + '</b><span>' + esc(j.position) + ' · ' + esc(j.area) + '</span></div>' +
      timeline(1, 'New') + '<div class="ehfx-note">Keep your reference number. You can check progress any time with it and your phone number.</div>' +
      '<div class="ehfx-foot"><button type="button" class="ehfx-btn gold" data-go="status">Check my status</button><button type="button" class="ehfx-btn line" data-x="1">Close</button></div>');
    bindBody();
  }

  /* =====================================================================
     PUBLIC: status + executive card
     ===================================================================== */
  function openStatus() { openModal(''); viewStatus(); }
  function viewStatus(prefill) {
    setBody('<div class="ehfx-eye">Executive application</div><h3>Check my status</h3>' +
      '<span class="ehfx-lbl" style="margin-top:0">Reference number</span><input class="ehfx-in" id="ehfx-sr" value="' + esc(prefill || store('ehfx_ref')) + '" placeholder="EHF-EX-0000" autocapitalize="characters" autocomplete="off">' +
      '<span class="ehfx-lbl">Phone number you applied with</span><input class="ehfx-in" id="ehfx-sp" type="tel" inputmode="tel" placeholder="0803…" autocomplete="tel"><div id="ehfx-err"></div>' +
      '<div class="ehfx-foot"><button type="button" class="ehfx-btn line" data-x="1">Close</button><button type="button" class="ehfx-btn pri" id="ehfx-sgo" data-go="statusgo">Check</button></div>');
    bindBody();
  }
  var lastCred = null;
  function doStatus() {
    var ref = ($('ehfx-sr').value || '').trim().toUpperCase(), ph = ($('ehfx-sp').value || '').trim();
    if (!/^EHF-EX-\d{4,8}$/.test(ref) || digits(ph).length < 10) return showErr('Enter your reference number (EHF-EX-0000) and your phone number.');
    var b = $('ehfx-sgo'); b.disabled = true; b.textContent = 'Checking…'; showErr('');
    api('/status', { ref: ref, phone: ph }).then(function (r) {
      lastCred = { ref: ref, phone: ph }; store('ehfx_ref', ref);
      var h = '<div class="ehfx-eye">Application ' + esc(r.ref) + '</div><h3>' + esc(r.name) + '</h3><div class="ehfx-ref" style="margin-top:0"><small>APPLIED FOR</small><span style="font-size:.9rem;color:#3A0764;font-weight:800">' + esc(r.position) + '</span><br><span>' + esc(r.area) + ' · ' + fmtDate(r.submitted) + '</span></div>' + timeline(r.step, r.status, r.message);
      if (r.revoked) h += '<div class="ehfx-err">This executive card is not active. Please contact the Foundation.</div>';
      if (r.cardReady) h += '<div class="ehfx-ref"><small>EXECUTIVE ID</small><b style="font-size:1.1rem">' + esc(r.execId) + '</b></div><button type="button" class="ehfx-btn gold block" data-go="card">Generate my Executive Card</button><div style="height:8px"></div>';
      h += '<div class="ehfx-foot"><button type="button" class="ehfx-btn line" data-go="status">Back</button><button type="button" class="ehfx-btn pri" data-x="1">Close</button></div>';
      setBody(h); bindBody();
    }).catch(function (e) { showErr(e.message || 'Could not check.'); b.disabled = false; b.textContent = 'Check'; });
  }
  function doCard() {
    if (!lastCred) return viewStatus();
    setBody('<div class="ehfx-msg">Preparing your executive card…</div>');
    api('/card', lastCred).then(function (r) { showCard(r.card, true); }).catch(function (e) { setBody('<div class="ehfx-err">' + esc(e.message) + '</div><div class="ehfx-foot"><button type="button" class="ehfx-btn line" data-go="status">Back</button></div>'); bindBody(); });
  }
  var cardCanvases = null, cardData = null;
  function showCard(card, fromStatus) {
    cardData = card;
    var shell = '<div class="ehfx-eye">Executive card</div><h3>' + esc(card.name) + '</h3><div class="ehfx-cardbox" id="ehfx-cards"><div class="ehfx-msg">Drawing card…</div></div><div id="ehfx-cact"></div>';
    if (!ov) openModal(shell); else setBody(shell);
    bindBody();
    drawCard(card, 'front').then(function (f) {
      return drawCard(card, 'back').then(function (b) {
        cardCanvases = { front: f, back: b }; var box = $('ehfx-cards'); if (!box) return;
        box.innerHTML = ''; box.appendChild(f); box.appendChild(b);
        $('ehfx-cact').innerHTML = '<div class="ehfx-acts"><button type="button" class="ehfx-btn pri" data-go="dlfront">Download front</button><button type="button" class="ehfx-btn pri" data-go="dlback">Download back</button><button type="button" class="ehfx-btn gold full" data-go="print">Print card</button></div>' +
          '<div class="ehfx-foot">' + (fromStatus ? '<button type="button" class="ehfx-btn line" data-go="status">Back</button>' : '') + '<button type="button" class="ehfx-btn line" data-x="1">Close</button></div>';
        bindBody();
      });
    });
  }
  function download(name, canvas) {
    canvas.toBlob(function (bl) {
      if (!bl) return toast('Could not save the image');
      var a = document.createElement('a'), u = URL.createObjectURL(bl); a.href = u; a.download = name; document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(u); if (a.parentNode) a.parentNode.removeChild(a); }, 1500);
    }, 'image/png');
  }
  function printCard() {
    if (!cardCanvases) return;
    var fr = document.createElement('iframe'); fr.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
    document.body.appendChild(fr);
    var d = fr.contentWindow.document;
    d.open(); d.write('<!doctype html><title>EHF Executive Card</title><style>@page{size:A4;margin:12mm}body{margin:0;text-align:center}img{width:85.6mm;height:54mm;margin:6mm auto;display:block;border:.2mm solid #ccc;border-radius:3mm}</style><img src="' + cardCanvases.front.toDataURL('image/png') + '"><img src="' + cardCanvases.back.toDataURL('image/png') + '">'); d.close();
    setTimeout(function () { try { fr.contentWindow.focus(); fr.contentWindow.print(); } catch (e) { toast('Use Download, then print the image'); } setTimeout(function () { if (fr.parentNode) fr.parentNode.removeChild(fr); }, 60000); }, 500);
  }

  /* ───────────── card drawing (canvas, credit-card size 1011 × 638) ───────────── */
  var PUR = '#3A0764', GOLD = '#FFD101', FONT = '"Montserrat",Arial,sans-serif';
  function rr(x, a, b, w, h, r) { x.beginPath(); x.moveTo(a + r, b); x.arcTo(a + w, b, a + w, b + h, r); x.arcTo(a + w, b + h, a, b + h, r); x.arcTo(a, b + h, a, b, r); x.arcTo(a, b, a + w, b, r); x.closePath(); }
  function fit(x, text, maxW, size, weight, min) { var s = size; do { x.font = weight + ' ' + s + 'px ' + FONT; s -= 2; } while (x.measureText(text).width > maxW && s > (min || 16)); return s; }
  function wrapText(x, text, a, b, maxW, lh) { var words = String(text).split(/\s+/), line = '', y = b; words.forEach(function (w) { var t = line ? line + ' ' + w : w; if (x.measureText(t).width > maxW && line) { x.fillText(line, a, y); line = w; y += lh; } else line = t; }); if (line) x.fillText(line, a, y); return y; }
  function loadImg(src, cors) { return new Promise(function (res) { if (!src) return res(null); var i = new Image(); if (cors) i.crossOrigin = 'anonymous'; i.onload = function () { res(i); }; i.onerror = function () { res(null); }; i.src = src; }); }
  function qrCanvas(text, size) {
    return new Promise(function (res) {
      try {
        if (typeof QRCode === 'undefined') return res(null);
        var w = document.createElement('div'); w.style.cssText = 'position:fixed;left:-20000px;top:0'; document.body.appendChild(w);
        new QRCode(w, { text: text, width: size, height: size, correctLevel: QRCode.CorrectLevel.M });
        setTimeout(function () { var c = w.querySelector('canvas'), im = w.querySelector('img'), out = c || im; if (c) { var cp = document.createElement('canvas'); cp.width = c.width; cp.height = c.height; cp.getContext('2d').drawImage(c, 0, 0); out = cp; } res(out || null); setTimeout(function () { if (w.parentNode) w.parentNode.removeChild(w); }, 50); }, 60);
      } catch (e) { res(null); }
    });
  }
  function siteLogo() { var el = document.querySelector('img.live-logo') || $('nav-logo-img'); return el && el.src ? el.src : ''; }
  function verifyUrl(id) { return location.origin + '/?verifyexec=' + encodeURIComponent(id); }
  function drawCard(c, side) {
    var W = 1011, H = 638, cv = document.createElement('canvas'); cv.width = W; cv.height = H; var x = cv.getContext('2d');
    var tasks = [loadImg(siteLogo(), false), qrCanvas(verifyUrl(c.execId), side === 'front' ? 220 : 260), side === 'front' ? loadImg(cld(c.photoUrl, 'c_fill,g_face,w_540,h_660,q_auto,f_jpg'), true) : Promise.resolve(null)];
    return (document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()).then(function () { return Promise.all(tasks); }).then(function (r) {
      var logo = r[0], qr = r[1], photo = r[2];
      x.textBaseline = 'alphabetic';
      if (side === 'front') {
        x.fillStyle = '#fbf8ff'; x.fillRect(0, 0, W, H);
        x.fillStyle = PUR; x.fillRect(0, 0, W, 128); x.fillStyle = GOLD; x.fillRect(0, 128, W, 10);
        x.fillStyle = '#fff'; x.beginPath(); x.arc(78, 64, 46, 0, 7); x.fill();
        if (logo) { x.save(); x.beginPath(); x.arc(78, 64, 42, 0, 7); x.clip(); x.drawImage(logo, 36, 22, 84, 84); x.restore(); }
        x.fillStyle = GOLD; x.font = '900 32px ' + FONT; x.fillText('EMPYREAN HUMANITARIAN', 148, 58); x.fillText('FOUNDATION', 148, 96);
        x.fillStyle = '#fff'; x.font = '800 20px ' + FONT; var t1 = 'EXECUTIVE CARD'; x.textAlign = 'right'; x.fillText(t1.split('').join(' '), W - 40, 110); x.textAlign = 'left';
        // photo
        x.save(); rr(x, 48, 168, 270, 330, 20); x.clip();
        if (photo) { var s = Math.max(270 / photo.width, 330 / photo.height), pw = photo.width * s, ph = photo.height * s; x.drawImage(photo, 48 + (270 - pw) / 2, 168 + (330 - ph) / 2, pw, ph); }
        else { x.fillStyle = '#efe6ff'; x.fillRect(48, 168, 270, 330); x.fillStyle = PUR; x.font = '900 96px ' + FONT; x.textAlign = 'center'; x.fillText(initials(c.name), 183, 360); x.textAlign = 'left'; }
        x.restore(); x.lineWidth = 6; x.strokeStyle = PUR; rr(x, 48, 168, 270, 330, 20); x.stroke();
        var L = 352, MW = W - L - 48;
        function lab(t, y) { x.fillStyle = '#6b5f8f'; x.font = '800 17px ' + FONT; x.fillText(t.split('').join(' '), L, y); }
        lab('NAME', 188); x.fillStyle = '#1b1330'; x.font = '900 ' + fit(x, String(c.name).toUpperCase(), MW, 38, '900', 22) + 'px ' + FONT; x.fillText(String(c.name).toUpperCase(), L, 228);
        lab('POSITION', 268); x.fillStyle = PUR; fit(x, c.position, MW, 34, '900', 20); x.fillText(c.position, L, 306);
        lab('AREA', 346); x.fillStyle = '#1b1330'; fit(x, c.area, 420, 30, '800', 18); x.fillText(c.area, L, 382);
        lab('EXECUTIVE ID', 428); x.fillStyle = PUR; rr(x, L, 442, 430, 62, 14); x.fill(); x.fillStyle = GOLD; fit(x, c.execId, 400, 30, '900', 16); x.fillText(c.execId, L + 18, 484);
        lab('VALID UNTIL', 536); x.fillStyle = '#1b1330'; x.font = '800 26px ' + FONT; x.fillText(fmtDate(c.validUntil), L, 566);
        if (qr) { x.fillStyle = '#fff'; rr(x, 806, 372, 160, 160, 12); x.fill(); x.strokeStyle = '#e3d9ff'; x.lineWidth = 2; x.stroke(); x.drawImage(qr, 816, 382, 140, 140); x.fillStyle = '#6b5f8f'; x.font = '800 13px ' + FONT; x.textAlign = 'center'; x.fillText('SCAN TO VERIFY', 886, 556); x.textAlign = 'left'; }
        x.fillStyle = PUR; x.fillRect(0, 590, W, 48); x.fillStyle = GOLD; x.fillRect(0, 590, W, 5);
        x.fillStyle = '#fff'; x.font = '800 17px ' + FONT; x.textAlign = 'center'; x.fillText('VOLUNTEER EXECUTIVE  •  HUMANITARIAN SERVICE  •  UNPAID', W / 2, 622); x.textAlign = 'left';
      } else {
        x.fillStyle = PUR; x.fillRect(0, 0, W, H); x.fillStyle = GOLD; x.fillRect(0, 0, W, 10); x.fillRect(0, H - 10, W, 10);
        x.fillStyle = GOLD; x.font = '900 30px ' + FONT; x.fillText('EMPYREAN HUMANITARIAN FOUNDATION', 48, 76);
        x.fillStyle = 'rgba(255,209,1,.5)'; x.fillRect(48, 96, W - 96, 2);
        if (qr) { x.fillStyle = '#fff'; rr(x, 48, 134, 250, 250, 16); x.fill(); x.drawImage(qr, 58, 144, 230, 230); }
        x.fillStyle = '#fff'; x.font = 'italic 600 23px ' + FONT; var yy = wrapText(x, 'This card identifies the holder as a volunteer executive of the Empyrean Humanitarian Foundation. The holder serves without pay, for humanitarian purposes only.', 332, 164, 630, 34);
        x.fillStyle = GOLD; x.font = '900 20px ' + FONT; x.fillText('CORE VALUES: COMPASSION • JUSTICE • INTEGRITY', 332, yy + 52);
        x.fillStyle = '#fff'; x.font = '700 19px ' + FONT; wrapText(x, 'Scan the QR code, or visit ' + location.host + ' and open the link, to confirm this card is genuine and active.', 332, yy + 92, 630, 28);
        x.fillStyle = GOLD; x.font = '900 24px ' + FONT; x.fillText(c.execId, 48, 440);
        x.fillStyle = '#d8c8ff'; x.font = '700 17px ' + FONT; x.fillText('Appointed: ' + fmtDate(c.appointedAt) + '   ·   Valid until: ' + fmtDate(c.validUntil), 48, 472);
        x.fillStyle = 'rgba(255,255,255,.35)'; x.fillRect(48, 508, W - 96, 1.5);
        x.fillStyle = GOLD; x.font = '800 17px ' + FONT; x.fillText("19th Isolo Way, Off Int'l Airport Road, Ajao Estate, Lagos", 48, 548);
        x.fillStyle = '#fff'; x.font = '700 16px ' + FONT; x.fillText('Property of EHF. If found, please return to the address above.', 48, 580); x.textAlign = 'right'; x.fillStyle = GOLD; x.font = '900 17px ' + FONT; x.fillText('CAC REG NO: 7666250', W - 48, 580); x.textAlign = 'left';
      }
      return cv;
    });
  }

  /* ───────────── verify (QR landing) ───────────── */
  function handleVerify() {
    var m = /[?&]verifyexec=([A-Za-z0-9-]{8,40})/.exec(location.search); if (!m) return;
    var id = m[1].toUpperCase(); openModal('<div class="ehfx-msg">Checking card…</div>');
    api('/verify?id=' + encodeURIComponent(id), null, null, 'GET').then(function (r) {
      var ok = r.found && r.valid, col = ok ? '#15803d' : '#b91c1c';
      var h = '<div class="ehfx-vr"><div class="big" style="background:' + col + '">' + (ok ? '✓' : '×') + '</div><div class="ehfx-eye">Executive card check</div><h3 style="padding:0">' + (ok ? 'Genuine and active' : r.found ? 'Not active or expired' : 'Not found') + '</h3>';
      if (r.found) h += '<div class="ehfx-box" style="text-align:left;white-space:normal"><b>' + esc(r.name) + '</b><br>' + esc(r.position) + '<br>' + esc(r.area) + '<br>ID: ' + esc(r.execId) + '<br>Valid until: ' + fmtDate(r.validUntil) + '</div>';
      else h += '<div class="ehfx-note">No executive card with ID <b>' + esc(id) + '</b> exists. Do not trust this card.</div>';
      setBody(h + '<div class="ehfx-foot"><button type="button" class="ehfx-btn pri" data-x="1">Close</button></div></div>');
      try { history.replaceState(null, '', location.pathname); } catch (e) { }
    }).catch(function (e) { setBody('<div class="ehfx-err">' + esc(e.message) + '</div>'); });
  }

  /* modal event wiring (re-run after each setBody) */
  function bindBody() {
    var body = $('ehfx-body'); if (!body) return;
    body.onclick = function (e) {
      var t = e.target.closest ? e.target.closest('[data-lv],[data-pos],[data-go]') : null; if (!t) return;
      if (t.hasAttribute('data-lv')) { S.level = t.getAttribute('data-lv'); S.pos = ''; S.zone = ''; S.state = ''; S.lga = ''; return viewPosition(); }
      if (t.hasAttribute('data-pos')) { S.pos = t.getAttribute('data-pos'); return viewPosition(); }
      var g = t.getAttribute('data-go');
      if (g === 'details') { if (valid1()) viewDetails(); }
      else if (g === 'position') viewPosition();
      else if (g === 'submit') submitApply();
      else if (g === 'status') viewStatus();
      else if (g === 'statusgo') doStatus();
      else if (g === 'card') doCard();
      else if (g === 'dlfront') download('EHF-Executive-Card-' + cardData.execId + '-front.png', cardCanvases.front);
      else if (g === 'dlback') download('EHF-Executive-Card-' + cardData.execId + '-back.png', cardCanvases.back);
      else if (g === 'print') printCard();
    };
    body.oninput = function (e) {
      var t = e.target, k = t.getAttribute && t.getAttribute('data-f'), a = t.getAttribute && t.getAttribute('data-a');
      if (k) { S.f[k] = t.value; if (k === 'why') { var c = $('ehfx-whyc'); if (c) c.textContent = t.value.length; } }
      else if (a === 'lga') { S.lga = t.value; refreshNext1(); }
    };
    body.onchange = function (e) {
      var t = e.target;
      if (t.getAttribute('data-a') === 'zone') { S.zone = t.value; refreshNext1(); }
      else if (t.getAttribute('data-a') === 'state') { S.state = t.value; refreshNext1(); }
      else if (t.getAttribute('data-f')) S.f[t.getAttribute('data-f')] = t.value;
      else if (t.getAttribute('data-ag')) S.agree[t.getAttribute('data-ag')] = t.checked;
      else if (t.getAttribute('data-up') && t.files && t.files[0]) uploadFile(t.getAttribute('data-up'), t.files[0]);
    };
  }

  /* =====================================================================
     ADMIN PANEL
     ===================================================================== */
  var A = { data: null, tab: 'New', q: '', lv: '', open: '', err: '', busy: false, setOpen: false, draft: null };
  var TABS = ['New', 'Screening', 'Shortlisted', 'Interview', 'Appointed', 'Declined', 'All'];
  var CHECKS = [['identity', 'Identity and photo checked'], ['referees', 'Two referees contacted'], ['interview', 'Interview held'], ['standard', 'Meets the volunteer standard']];

  function buildAdmin() {
    var r = $('ehfx-admin-root'); if (!r || r.getAttribute('data-ready')) return; r.setAttribute('data-ready', '1');
    r.addEventListener('click', onAdminClick);
    r.addEventListener('input', function (e) { var t = e.target; if (t.id === 'ehfx-q') { A.q = t.value; renderList(); } if (t.getAttribute('data-dr')) { A.draft[t.getAttribute('data-dr')] = t.value; } });
    r.addEventListener('change', function (e) { var t = e.target; if (t.id === 'ehfx-lv') { A.lv = t.value; renderList(); } else if (t.getAttribute('data-dr')) A.draft[t.getAttribute('data-dr')] = t.value; });
  }
  function openAdmin() { injectCss(); buildAdmin(); if (!$('ehfx-admin-root')) return; loadAdmin(); }
  function loadAdmin() {
    if (!adminTok()) { $('ehfx-admin-root').innerHTML = '<div class="ehfx-msg">Unlock the admin panel to manage executive applications.</div>'; return Promise.resolve(); }
    return api('/admin/data', null, adminTok(), 'GET').then(function (d) { A.data = d; A.err = ''; if (!A.draft) A.draft = null; renderAdmin(); }).catch(function (e) {
      A.err = e.status === 401 ? 'Your admin session expired. Lock and unlock the admin panel again.' : (e.message || 'Could not load.'); renderAdmin();
    });
  }
  function apps() { return (A.data && A.data.applications) || []; }
  function counts() { var c = { All: 0 }; apps().forEach(function (a) { c[a.status] = (c[a.status] || 0) + 1; c.All++; }); return c; }

  function renderAdmin() {
    var r = $('ehfx-admin-root'); if (!r) return;
    if (!A.data) { r.innerHTML = '<div class="ehfx-a"><div class="ehfx-msg">' + esc(A.err || 'Loading…') + '</div></div>'; return; }
    var s = A.data.settings, c = counts();
    var h = '<div class="ehfx-a">' + (A.err ? '<div class="ehfx-box" style="color:#991b1b;border-color:#fca5a5">' + esc(A.err) + '</div>' : '') +
      '<div class="ehfx-live"><div><span class="t">' + (s.live ? 'Applications are LIVE on the website' : s.open ? 'Switched on, but past the closing date' : 'Applications are OFF') + '</span><span class="s">' + (s.live ? 'Visitors can see the Apply button and submit.' : 'The Apply button is hidden. Applicants can still check their status.') + '</span></div>' +
      '<button type="button" class="ehfx-sw" data-ad="master" aria-pressed="' + (s.open ? 'true' : 'false') + '" aria-label="Publish or switch off applications"></button></div>' +
      '<div style="display:flex;gap:8px;margin-bottom:10px"><button type="button" class="ehfx-btn line sm" data-ad="settings" style="flex:1">' + (A.setOpen ? 'Hide settings' : 'Settings') + '</button><button type="button" class="ehfx-btn line sm" data-ad="csv" style="flex:1">Export CSV</button><button type="button" class="ehfx-btn line sm" data-ad="refresh" style="flex:1">Refresh</button></div>';
    if (A.setOpen) h += settingsHtml(s);
    h += '<div class="ehfx-pills">' + TABS.map(function (t) { return '<button type="button" class="ehfx-pill' + (A.tab === t ? ' on' : '') + '" data-ad="tab" data-v="' + t + '">' + t + '<em>' + (c[t] || 0) + '</em></button>'; }).join('') + '</div>' +
      '<div class="ehfx-tools"><input id="ehfx-q" class="p-input" placeholder="Search name, phone, reference, ID" value="' + esc(A.q) + '"><select id="ehfx-lv" class="p-input"><option value="">All levels</option>' + Object.keys(A.data.meta.levels).map(function (k) { return '<option value="' + k + '"' + (A.lv === k ? ' selected' : '') + '>' + esc(A.data.meta.levels[k]) + '</option>'; }).join('') + '</select></div>' +
      '<div id="ehfx-list"></div></div>';
    var q = $('ehfx-q'), had = q && document.activeElement === q;
    r.innerHTML = h; renderList(); if (had) { var q2 = $('ehfx-q'); q2.focus(); try { q2.setSelectionRange(q2.value.length, q2.value.length); } catch (e) { } }
  }
  function settingsHtml(s) {
    var d = A.draft || (A.draft = { requirements: s.requirements || '', closeNote: s.closeNote || '', deadline: s.deadline || '', levels: JSON.parse(JSON.stringify(s.levels)), closed: (s.closedPositions || []).slice() });
    var lv = A.data.meta.levels, pos = A.data.meta.positions;
    var h = '<div class="ehfx-set"><span class="ehfx-sec" style="margin-top:0">Levels accepting applications</span>';
    Object.keys(lv).forEach(function (k) { h += '<div class="ehfx-sr"><span>' + esc(lv[k]) + '</span><button type="button" class="ehfx-sw" data-ad="dlevel" data-v="' + k + '" aria-pressed="' + (d.levels[k] !== false ? 'true' : 'false') + '"></button></div>'; });
    h += '<span class="ehfx-sec">Positions (tap to close a filled position)</span><div class="ehfx-chips">' + pos.map(function (p) { return '<button type="button" class="ehfx-chip' + (d.closed.indexOf(p.id) >= 0 ? ' off' : '') + '" data-ad="dpos" data-v="' + p.id + '">' + esc(p.title) + '</button>'; }).join('') + '</div>' +
      '<span class="ehfx-sec">Requirements shown to applicants (one per line)</span><textarea class="p-input" rows="6" data-dr="requirements">' + esc(d.requirements) + '</textarea>' +
      '<span class="ehfx-sec">Automatic closing date (optional)</span><input class="p-input" type="date" data-dr="deadline" value="' + esc(d.deadline) + '">' +
      '<span class="ehfx-sec">Message shown when applications are closed</span><textarea class="p-input" rows="2" data-dr="closeNote" placeholder="e.g. Applications reopen in March.">' + esc(d.closeNote) + '</textarea>' +
      '<div style="margin-top:12px"><button type="button" class="ehfx-btn pri block" data-ad="savesettings">Save settings</button></div></div>';
    return h;
  }
  function filtered() {
    var q = A.q.trim().toLowerCase();
    return apps().filter(function (a) {
      if (A.tab !== 'All' && a.status !== A.tab) return false;
      if (A.lv && a.level !== A.lv) return false;
      if (q && (a.name + ' ' + a.phone + ' ' + a.ref + ' ' + (a.execId || '') + ' ' + a.position + ' ' + a.area + ' ' + a.email).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }
  function renderList() {
    var l = $('ehfx-list'); if (!l) return; var arr = filtered();
    if (!arr.length) { l.innerHTML = '<div class="ehfx-msg">No applications here.</div>'; return; }
    l.innerHTML = arr.map(function (a) { return itemHtml(a); }).join('');
  }
  function itemHtml(a) {
    var open = A.open === a.ref;
    var h = '<div class="ehfx-it' + (open ? ' open' : '') + '"><button type="button" class="ehfx-hd" data-ad="toggle" data-v="' + a.ref + '"><span class="ehfx-av">' + (a.photoUrl ? '<img loading="lazy" alt="" src="' + esc(safeUrl(cld(a.photoUrl, 'c_fill,g_face,w_90,h_90'))) + '">' : esc(initials(a.name))) + '</span><span style="min-width:0"><span class="n">' + esc(a.name) + '</span><span class="m">' + esc(a.position) + ' · ' + esc(a.area) + '</span></span><span class="ehfx-bd b-' + esc(a.status) + '">' + esc(a.status) + '</span></button>';
    if (open) h += detailHtml(a);
    return h + '</div>';
  }
  function detailHtml(a) {
    var ck = a.checklist || {}, wa = ngPhone(a.phone), done = CHECKS.every(function (c) { return ck[c[0]]; }), appt = a.status === 'Appointed', decl = a.status === 'Declined';
    function kv(k, v) { return '<div><small>' + k + '</small>' + esc(v || '—') + '</div>'; }
    var h = '<div class="ehfx-dt"><div class="ehfx-kv">' + kv('Reference', a.ref) + kv('Applied', fmtDate(a.createdAt)) + kv('Phone / WhatsApp', a.phone) + kv('Email', a.email) + kv('Member ID', a.memberId) + kv('Occupation', a.occupation) + kv('Qualification', a.qualification) + kv('Residence LGA', a.residence) + kv('Weekly hours', a.hours) + kv('Applying for', a.position + ' · ' + a.area) +
      '<div><small>Referee 1</small>' + esc((a.referees[0] || {}).name) + ' · <a href="tel:' + esc(digits((a.referees[0] || {}).phone)) + '">' + esc((a.referees[0] || {}).phone) + '</a></div><div><small>Referee 2</small>' + esc((a.referees[1] || {}).name) + ' · <a href="tel:' + esc(digits((a.referees[1] || {}).phone)) + '">' + esc((a.referees[1] || {}).phone) + '</a></div></div>' +
      '<span class="ehfx-sec">Why they want to serve</span><div class="ehfx-box">' + esc(a.why) + '</div><span class="ehfx-sec">Experience</span><div class="ehfx-box">' + esc(a.experience) + '</div>' +
      '<div class="ehfx-docs"><a class="ehfx-btn line sm" target="_blank" rel="noopener" href="' + esc(safeUrl(a.photoUrl)) + '">Photo</a><a class="ehfx-btn line sm" target="_blank" rel="noopener" href="' + esc(safeUrl(a.cvUrl)) + '">View CV</a><a class="ehfx-btn line sm" target="_blank" rel="noopener" href="' + esc(safeUrl(a.idUrl)) + '">View ID</a>' +
      '<a class="ehfx-btn green sm" target="_blank" rel="noopener" href="https://wa.me/' + wa + '?text=' + encodeURIComponent('Hello ' + a.name.split(' ')[0] + ', this is the Empyrean Humanitarian Foundation regarding your application ' + a.ref + ' for ' + a.position + '.') + '">WhatsApp</a></div>';
    if (!appt) {
      h += '<span class="ehfx-sec">Screening checklist</span>' + CHECKS.map(function (c) { return '<button type="button" class="ehfx-chk' + (ck[c[0]] ? ' on' : '') + '" data-ad="check" data-v="' + a.ref + '" data-k="' + c[0] + '"><i>' + (ck[c[0]] ? '✓' : '') + '</i>' + c[1] + '</button>'; }).join('');
    }
    h += '<span class="ehfx-sec">Private notes (only admins see this)</span><textarea class="p-input" rows="3" id="ehfx-note-' + esc(a.ref) + '" placeholder="Only admins see this.">' + esc(a.notes) + '</textarea><button type="button" class="ehfx-btn line sm" style="margin-top:6px" data-ad="note" data-v="' + a.ref + '">Save note</button>';
    if (appt) {
      h += '<div class="ehfx-ref" style="margin-top:14px"><small>EXECUTIVE ID</small><b style="font-size:1.05rem">' + esc(a.execId) + '</b><span>Valid until ' + fmtDate(a.validUntil) + ' · card opened ' + (a.cardCount || 0) + '×' + (a.cardActive === false ? ' · CARD REVOKED' : '') + '</span></div>' +
        '<div class="ehfx-acts"><button type="button" class="ehfx-btn pri" data-ad="preview" data-v="' + a.ref + '">Preview card</button>' +
        (a.published ? '<button type="button" class="ehfx-btn line" data-ad="unpublish" data-v="' + a.ref + '">Take off website</button>' : '<button type="button" class="ehfx-btn gold" data-ad="publish" data-v="' + a.ref + '"' + (a.cardActive === false ? ' disabled' : '') + '>Publish to website</button>') +
        (a.cardActive === false ? '<button type="button" class="ehfx-btn green full" data-ad="reinstate" data-v="' + a.ref + '">Reinstate card</button>' : '<button type="button" class="ehfx-btn red full" data-ad="revoke" data-v="' + a.ref + '">Revoke card</button>') + '</div>';
    } else if (decl) {
      h += '<div class="ehfx-acts"><button type="button" class="ehfx-btn pri" data-ad="reopen" data-v="' + a.ref + '">Re-open application</button></div>';
    } else {
      h += '<div class="ehfx-acts"><button type="button" class="ehfx-btn line" data-ad="stage" data-v="' + a.ref + '" data-s="Screening">Screening</button><button type="button" class="ehfx-btn line" data-ad="stage" data-v="' + a.ref + '" data-s="Shortlisted">Shortlist</button>' +
        '<button type="button" class="ehfx-btn line" data-ad="stage" data-v="' + a.ref + '" data-s="Interview">Invite to interview</button><select class="p-input" id="ehfx-term-' + esc(a.ref) + '"><option value="12">Term: 12 months</option><option value="24" selected>Term: 24 months</option><option value="36">Term: 36 months</option></select>' +
        '<button type="button" class="ehfx-btn pri" data-ad="appoint" data-v="' + a.ref + '"' + (done ? '' : ' title="Complete the checklist first"') + '>Appoint</button><button type="button" class="ehfx-btn red" data-ad="decline" data-v="' + a.ref + '">Decline</button></div>' +
        (done ? '' : '<div class="ehfx-sec" style="text-transform:none;letter-spacing:0;font-size:.68rem">Tick all four checklist items before you can appoint.</div>') +
        '<div class="ehfx-sec" style="text-transform:none;letter-spacing:0;font-size:.68rem">Appointment sends the applicant an email and unlocks their executive card. Decline also sends an email.</div>';
    }
    h += '<div style="margin-top:12px"><button type="button" class="ehfx-btn red sm" data-ad="delete" data-v="' + a.ref + '">Delete application</button></div></div>';
    return h;
  }

  function post(path, body) { return api(path, body, adminTok()); }
  function act(ref, action, extra, okMsg) {
    var body = { ref: ref, action: action }; for (var k in (extra || {})) body[k] = extra[k];
    return post('/admin/action', body).then(function (j) {
      if (okMsg) toast(okMsg);
      if (j.application && A.data) { var i = A.data.applications.findIndex(function (x) { return x.ref === ref; }); if (i >= 0) A.data.applications[i] = j.application; else if (j.deleted) { } }
      if (j.deleted) A.data.applications = A.data.applications.filter(function (x) { return x.ref !== ref; });
      renderAdmin(); return j;
    }).catch(function (e) { toast(e.message || 'Action failed'); });
  }
  function find(ref) { return apps().filter(function (a) { return a.ref === ref; })[0]; }

  function onAdminClick(e) {
    var t = e.target.closest ? e.target.closest('[data-ad]') : null; if (!t || t.disabled) return;
    var a = t.getAttribute('data-ad'), v = t.getAttribute('data-v');
    if (a === 'tab') { A.tab = v; A.open = ''; return renderAdmin(); }
    if (a === 'toggle') { A.open = A.open === v ? '' : v; return renderList(); }
    if (a === 'refresh') return loadAdmin().then(function () { toast('Refreshed'); });
    if (a === 'settings') { A.setOpen = !A.setOpen; if (!A.setOpen) A.draft = null; return renderAdmin(); }
    if (a === 'master') {
      var turnOn = !A.data.settings.open;
      return post('/admin/settings', { open: turnOn }).then(function (j) { A.data.settings = j.settings; renderAdmin(); toast(turnOn ? 'Applications published: now live' : 'Applications switched off'); buildCta(); }).catch(function (er) { toast(er.message || 'Failed'); });
    }
    if (a === 'dlevel') { A.draft.levels[v] = A.draft.levels[v] === false; return renderAdmin(); }
    if (a === 'dpos') { var i = A.draft.closed.indexOf(v); if (i >= 0) A.draft.closed.splice(i, 1); else A.draft.closed.push(v); return renderAdmin(); }
    if (a === 'savesettings') {
      var d = A.draft; return post('/admin/settings', { levels: d.levels, closedPositions: d.closed, requirements: d.requirements, closeNote: d.closeNote, deadline: d.deadline })
        .then(function (j) { A.data.settings = j.settings; A.draft = null; A.setOpen = false; renderAdmin(); toast('Settings saved'); buildCta(); }).catch(function (er) { toast(er.message || 'Failed'); });
    }
    if (a === 'csv') return exportCsv();
    var rec = v ? find(v) : null;
    if (a === 'check') return act(v, 'checklist', { key: t.getAttribute('data-k'), value: !((rec.checklist || {})[t.getAttribute('data-k')]) });
    if (a === 'note') return act(v, 'note', { text: ($('ehfx-note-' + v) || {}).value || '' }, 'Note saved');
    if (a === 'stage') return act(v, 'status', { status: t.getAttribute('data-s') }, 'Moved to ' + t.getAttribute('data-s'));
    if (a === 'appoint') {
      if (!confirm('Appoint ' + rec.name + ' as ' + rec.position + ' (' + rec.area + ')?\nThey will be emailed and can generate their executive card.')) return;
      var msg = prompt('Optional welcome message to include for the applicant (leave blank for none):', '') || '';
      return act(v, 'appoint', { termMonths: Number(($('ehfx-term-' + v) || {}).value || 24), message: msg }, 'Appointed. Executive ID created');
    }
    if (a === 'decline') {
      var m = prompt('Optional message to the applicant (shown on their status page and emailed). Leave blank for the standard note:', ''); if (m === null) return;
      return act(v, 'decline', { message: m }, 'Application declined');
    }
    if (a === 'reopen') return act(v, 'reopen', {}, 'Re-opened');
    if (a === 'publish') return act(v, 'publish', {}, 'Published on the website');
    if (a === 'unpublish') return act(v, 'unpublish', {}, 'Taken off the website');
    if (a === 'revoke') { if (!confirm('Revoke this executive card? It will stop verifying and be removed from the website.')) return; return act(v, 'revoke', {}, 'Card revoked'); }
    if (a === 'reinstate') return act(v, 'reinstate', {}, 'Card reinstated');
    if (a === 'delete') { if (!confirm('Permanently delete the application of ' + rec.name + '? This cannot be undone.')) return; return act(v, 'delete', {}, 'Deleted'); }
    if (a === 'preview') return showCard({ name: rec.name, position: rec.position, area: rec.area, level: rec.level, execId: rec.execId, photoUrl: rec.photoUrl, appointedAt: rec.appointedAt, validUntil: rec.validUntil }, false);
  }
  function exportCsv() {
    var cols = ['ref', 'status', 'name', 'phone', 'email', 'position', 'area', 'execId', 'memberId', 'occupation', 'qualification', 'residence', 'hours', 'createdAt', 'validUntil'];
    var rows = [cols.join(',')].concat(apps().map(function (a) { return cols.map(function (c) { return '"' + String(a[c] == null ? '' : a[c]).replace(/"/g, '""') + '"'; }).join(','); }));
    var b = new Blob([rows.join('\n')], { type: 'text/csv' }), u = URL.createObjectURL(b), l = document.createElement('a'); l.href = u; l.download = 'ehf-executive-applications.csv'; document.body.appendChild(l); l.click(); setTimeout(function () { URL.revokeObjectURL(u); l.remove(); }, 1000);
  }

  /* =====================================================================
     BOOT
     ===================================================================== */
  function boot() {
    injectCss(); buildCta(); buildDirectory(); handleVerify();
    var prev = window.showSec;
    if (typeof prev === 'function') {
      window.showSec = function (id) {
        var out = prev.apply(this, arguments);
        try { if (id === 'admin-sec') openAdmin(); } catch (e) { console.warn('[EHF executive]', e); }
        return out;
      };
    }
    window.ehfExecApply = { open: openApply, status: openStatus };
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();