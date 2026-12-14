// ──────────────────────────────────────────────────────────────────────────
// EHF — site + backend in one service
// Serves index.html and exposes:
//   GET  /health
//   POST /admin/verify
//   POST /send-email
//   /ehf/*   Assistance Desk (inquiries, beneficiary login + Vote of Thanks, admin console)
//
// Required environment variables (set these on Render, under Environment):
//   ADMIN_PIN        the admin PIN
//   BREVO_API_KEY    API key from Brevo (SMTP & API > API Keys)
//   MAIL_FROM_EMAIL  a sender verified in Brevo, e.g. info@empyreanhumanitarianfoundation.com
//   MAIL_FROM_NAME   e.g. Empyrean Humanitarian Foundation
//   FIREBASE_SERVICE_ACCOUNT  the whole service-account JSON of the ehf-web-001 Firebase project
//                    (Firebase console > Project settings > Service accounts > Generate new private key)
// Optional:
//   ALLOWED_ORIGINS  comma-separated hostnames allowed to call the POST endpoints
//                    (default: empyreanhumanitarianfoundation.com + www)
// ──────────────────────────────────────────────────────────────────────────

require('dotenv').config();

const path = require('path');
const crypto = require('crypto');
const express = require('express');

const app = express();
app.set('trust proxy', 1); // Render sits behind one proxy: makes req.ip the real client IP
app.disable('x-powered-by');
app.use(express.json({ limit: '12mb' }));

// ---- basic security headers (no CSP, so Cloudinary/Firebase keep working) --
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// ---- never serve server code, config, secrets or dotfiles ------------------
const BLOCKED_PATHS = /^\/(server\.js|server\/|package(-lock)?\.json|render\.yaml|node_modules|\.git|\.env)/i;
app.use((req, res, next) => {
  let p;
  try { p = decodeURIComponent(req.path); } catch { return res.status(400).end(); }
  const hasDotSegment = p.split('/').some(seg => seg.startsWith('.') && seg !== '.well-known' && seg !== '');
  if (BLOCKED_PATHS.test(p) || hasDotSegment) {
    return res.status(404).type('text/plain').send('Not found');
  }
  next();
});

// ---- share links with the name inside the thumbnail ------------------------
// Share URL:  /s/<postId>.  Chat apps (WhatsApp, Telegram, Facebook...) fetch this page to build the preview card.
// og:image is the post's own photo (Cloudinary) cropped to 1200x630 with the NAME written on it, so the name is part
// of the picture and not text in the message. People who open the link are forwarded to  /#<gallery>-full-sec?post=<id>.
const SITE = 'https://empyreanhumanitarianfoundation.com';

// v20261214: every post link carries THAT post's own picture (plain, no text burned in) — the name goes in og:title.
// Only the root URL carries the (circular) logo.
const SHARE_LOGO = SITE + '/share-thumb.png?v=20261214b';
const CLD_FRAME = 'c_fill,g_auto,w_1200,h_630,q_auto,f_jpg';
function ehfShareImage(d) {
  const u = String((d && d.url) || '');
  let m;
  // Cloudinary image (photos, and PDFs stored as images -> first page)
  if ((m = /^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(.+)$/.exec(u))) {
    const pg = /\.pdf(\?|#|$)/i.test(u) ? ',pg_1' : '';
    return m[1] + CLD_FRAME + pg + '/' + m[2].replace(/\.(pdf|png|webp|gif|avif|jpe?g)(\?.*)?$/i, '.jpg');
  }
  // Cloudinary video -> a frame from the video
  if ((m = /^(https:\/\/res\.cloudinary\.com\/[^/]+\/video\/upload\/)(.+?)(\.[a-z0-9]+)?(\?.*)?$/i.exec(u))) {
    return m[1] + 'so_1,' + CLD_FRAME + '/' + m[2] + '.jpg';
  }
  // YouTube
  if ((m = /(?:youtu\.be\/|[?&]v=|\/embed\/|\/shorts\/)([A-Za-z0-9_-]{11})/.exec(u))) return 'https://img.youtube.com/vi/' + m[1] + '/hqdefault.jpg';
  // any other direct https picture
  if (/^https:\/\/.+\.(png|jpe?g|webp|gif)(\?|#|$)/i.test(u)) return u;
  return SHARE_LOGO;
}
// /* v20261212 (superseded): name was burned into the picture
// function ehfShareImage(d) { ... l_text:Arial_62_bold ... } */

function ehfShareText(d) {
  const clean = v => String(v || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const a = clean(d.authorName), t = clean(d.title);
  const title = (a && t && a.toLowerCase() !== t.toLowerCase()) ? a + ' \u2014 ' + t : (t || a || 'Empyrean Humanitarian Foundation');
  let desc = clean(d.desc) || clean(d.post) || clean(d.position) || 'Empyrean Humanitarian Foundation \u2014 Raising Champions & Changing Lives';
  if (desc.length > 170) desc = desc.slice(0, 167).replace(/\s+\S*$/, '') + '\u2026';
  return { title: title.slice(0, 90), desc };
}

// v20261214: one place that writes the preview page (used by /s/<id>, /s/o/<id>, /s/v/<id>)
function sharePage(res, ogPath, img, tx, target, big) {
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.type('html').send('<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">' +
    '<title>' + esc(tx.title) + '</title>' +
    '<meta property="og:type" content="website">' +
    '<meta property="og:site_name" content="Empyrean Humanitarian Foundation">' +
    '<meta property="og:title" content="' + esc(tx.title) + '">' +
    '<meta property="og:description" content="' + esc(tx.desc) + '">' +
    '<meta name="twitter:title" content="' + esc(tx.title) + '">' +
    '<meta name="twitter:description" content="' + esc(tx.desc) + '">' +
    '<meta property="og:url" content="' + esc(SITE + ogPath) + '">' +
    '<meta property="og:image" content="' + esc(img) + '">' +
    (big ? '<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">' : '<meta property="og:image:width" content="256"><meta property="og:image:height" content="256">') +
    '<meta name="twitter:card" content="' + (big ? 'summary_large_image' : 'summary') + '">' +
    '<meta name="twitter:image" content="' + esc(img) + '">' +
    '<meta name="robots" content="noindex">' +
    '<meta http-equiv="refresh" content="0;url=' + esc(target) + '">' +
    '<script>location.replace(' + JSON.stringify(target).replace(/</g, '\\u003c') + ');</script>' +
    '</head><body></body></html>');
}
const shareClean = v => String(v || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const shareCut = (v, n) => { v = shareClean(v); return v.length > n ? v.slice(0, n - 1).replace(/\s+\S*$/, '') + '\u2026' : v; };

// v20261214: section links  /s/news  /s/exec  /s/partner  carry the picture / video frame of that section's latest post.
const SHARE_SECTIONS = {
  news:    { gallery: 'news',    name: 'News & Media',         line: 'Updates, events and announcements' },
  exec:    { gallery: 'exec',    name: 'Executive Leadership', line: 'The leaders driving our humanitarian mission' },
  partner: { gallery: 'partner', name: 'Partners & Donors',    line: 'Those championing our humanitarian impact' }
};
SHARE_SECTIONS.leadership = SHARE_SECTIONS.exec; SHARE_SECTIONS.partners = SHARE_SECTIONS.partner;
const tsMs = v => (v && typeof v.toMillis === 'function') ? v.toMillis() : (typeof v === 'number' ? v : (Date.parse(v) || 0));

app.get('/s/:id', async (req, res) => {
  const id = String(req.params.id || '');
  const goHome = () => res.redirect(302, '/');
  const sec = SHARE_SECTIONS[id.toLowerCase()] || null;
  if (!sec && !/^[A-Za-z0-9_-]{6,40}$/.test(id)) return goHome();
  let d = null, img = SHARE_LOGO, tx, target;
  try {
    const db = fdb();
    if (sec && db) {
      const snap = await db.collection('broadcasts_v22').where('gallery', '==', sec.gallery).limit(80).get();
      const posts = snap.docs.map(x => x.data()).sort((p, q) => tsMs(q.timestamp) - tsMs(p.timestamp));
      const withPic = posts.find(p => ehfShareImage(p) !== SHARE_LOGO);   // latest post that has a picture / video frame
      if (withPic) img = ehfShareImage(withPic);
    } else if (!sec && db) {
      const snap = await db.collection('broadcasts_v22').doc(id).get(); if (snap.exists) d = snap.data();
    }
  } catch (e) { console.error('[share] lookup failed', e.message); }
  if (sec) {
    tx = { title: sec.name + ' | Empyrean Humanitarian Foundation', desc: sec.line };
    target = SITE + '/#' + sec.gallery + '-full-sec';
  } else {
    const gallery = d && /^(news|exec|partner)$/.test(d.gallery) ? d.gallery : 'exec';
    target = SITE + '/#' + gallery + '-full-sec?post=' + id;
    if (d) img = ehfShareImage(d);   // v20261212: SITE + '/share-thumb.png?v=20261212'
    tx = d ? ehfShareText(d) : { title: 'Empyrean Humanitarian Foundation', desc: 'Raising Champions & Changing Lives' };
  }
  const big = img !== SHARE_LOGO;   // v20261212: /res\.cloudinary\.com/.test(img)
  return sharePage(res, '/s/' + id, img, tx, target, big);
});

// v20261214: Empowerment Opportunity link  /s/o/<id>  (no picture is stored for opportunities, so the circular logo is used)
app.get('/s/o/:id', async (req, res) => {
  const id = String(req.params.id || '');
  let d = null;
  if (/^[A-Za-z0-9_-]{6,40}$/.test(id)) {
    try { const db = fdb(); if (db) { const snap = await db.collection('emp_portal_v1').doc(id).get(); if (snap.exists && snap.data().active !== false) d = snap.data(); } }
    catch (e) { console.error('[share] opportunity lookup failed', e.message); }
  }
  if (!d) return sharePage(res, '/s/o/' + id, SHARE_LOGO, { title: 'Empowerment Opportunities | Empyrean Humanitarian Foundation', desc: 'Programmes, grants and empowerment opportunities.' }, SITE + '/#emp-portal-sec', false);
  const dl = d.deadline ? new Date(d.deadline) : null;
  const dlTxt = dl && !isNaN(dl) ? 'Deadline: ' + dl.toLocaleDateString('en-NG', { day: 'numeric', month: 'long', year: 'numeric' }) + '. ' : '';
  const tx = { title: shareCut(d.title, 90) || 'Empowerment Opportunity', desc: shareCut((d.type ? d.type + '. ' : '') + dlTxt + shareClean(d.desc), 170) };
  return sharePage(res, '/s/o/' + id, SHARE_LOGO, tx, SITE + '/#emp-portal-sec?opp=' + id, false);
});

// v20261214: Vote of Thanks link  /s/v/<BEN-id>  carries the beneficiary's own photo / video frame
app.get('/s/v/:id', async (req, res) => {
  const id = String(req.params.id || '');
  let d = null;
  if (/^BEN-[0-9A-Za-z-]{4,40}$/.test(id)) {
    try { const db = fdb(); if (db) { const snap = await db.collection('ehf_beneficiaries').doc(id).get(); if (snap.exists && snap.data().approved === true) d = snap.data(); } }
    catch (e) { console.error('[share] vote lookup failed', e.message); }
  }
  if (!d) return sharePage(res, '/s/v/' + id, SHARE_LOGO, { title: 'Votes of Thanks | Empyrean Humanitarian Foundation', desc: 'Messages from people assisted by Empyrean Humanitarian Foundation.' }, SITE + '/#home-sec', false);
  const img = ehfShareImage({ url: d.mediaUrl });
  const tx = { title: shareCut((d.name || 'A beneficiary') + ' \u2014 Vote of Thanks', 90), desc: '\u201c' + shareCut(d.voteOfThanks, 160) + '\u201d' };
  return sharePage(res, '/s/v/' + id, img, tx, SITE + '/#home-sec?vote=' + id, img !== SHARE_LOGO);
});

// Serve index.html and the other static files placed next to it.
// sw.js and HTML are never cached hard, so a new deploy is picked up immediately.
app.use(express.static(__dirname, {
  dotfiles: 'ignore',
  setHeaders(res, filePath) {
    if (/(^|[\\/])sw\.js$/i.test(filePath) || /\.html?$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'no-cache');
    }
  },
}));

// ---- helpers ---------------------------------------------------------------
const ALLOWED_HOSTS = (process.env.ALLOWED_ORIGINS ||
  'empyreanhumanitarianfoundation.com,www.empyreanhumanitarianfoundation.com')
  .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);

// Browsers always send Origin on POST fetches. Must be this site (or an allowed host).
function originAllowed(req) {
  const origin = req.get('origin');
  if (!origin) return false;
  try {
    const host = new URL(origin).host.toLowerCase();
    return host === (req.get('host') || '').toLowerCase() || ALLOWED_HOSTS.includes(host);
  } catch { return false; }
}

function makeLimiter(max, windowMs) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.resetAt < now) hits.delete(k);
  }, windowMs).unref();
  return key => {
    const now = Date.now();
    let e = hits.get(key);
    if (!e || e.resetAt < now) { e = { count: 0, resetAt: now + windowMs }; hits.set(key, e); }
    e.count += 1;
    return e.count <= max;
  };
}

const esc = s => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const sha = s => crypto.createHash('sha256').update(String(s)).digest();

// ---- admin PIN check + real session tokens ----------------------------------
const failedAttempts = {}; // { ip: { count, lockedUntil, last } }
const MAX_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;

const adminTokens = new Map(); // token -> expiresAt
const TOKEN_TTL_MS = 8 * 60 * 60 * 1000;

setInterval(() => {
  const now = Date.now();
  for (const [t, exp] of adminTokens) if (exp < now) adminTokens.delete(t);
  for (const ip of Object.keys(failedAttempts)) {
    const r = failedAttempts[ip];
    if (r.lockedUntil < now && now - (r.last || 0) > LOCKOUT_MS) delete failedAttempts[ip];
  }
}, 10 * 60 * 1000).unref();

// For future admin-only endpoints:  app.post('/admin/something', requireAdmin, handler)
function requireAdmin(req, res, next) {
  const token = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const exp = adminTokens.get(token);
  if (!token || !exp || exp < Date.now()) {
    return res.status(401).json({ ok: false, error: 'Admin login required.' });
  }
  next();
}

app.get('/health', (req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

app.post('/admin/verify', (req, res) => {
  if (!originAllowed(req)) {
    return res.status(403).json({ ok: false, success: false, error: 'Forbidden.' });
  }

  const ip = req.ip;
  const record = failedAttempts[ip] || { count: 0, lockedUntil: 0 };

  if (record.lockedUntil > Date.now()) {
    const secondsLeft = Math.ceil((record.lockedUntil - Date.now()) / 1000);
    return res.status(429).json({ ok: false, success: false, error: `Too many attempts. Try again in ${secondsLeft}s.` });
  }

  const { pin } = req.body || {};
  const correctPin = process.env.ADMIN_PIN;

  if (!correctPin) {
    console.error('[admin/verify] ADMIN_PIN is not set in the environment.');
    return res.status(500).json({ ok: false, success: false, error: 'Server is not configured.' });
  }
  if (!pin) {
    return res.status(400).json({ ok: false, success: false, error: 'PIN is required.' });
  }

  if (crypto.timingSafeEqual(sha(pin), sha(correctPin))) {
    delete failedAttempts[ip];
    const token = crypto.randomBytes(32).toString('hex');
    adminTokens.set(token, Date.now() + TOKEN_TTL_MS);
    return res.json({ ok: true, success: true, token });
  }

  record.count += 1;
  record.last = Date.now();
  if (record.count >= MAX_ATTEMPTS) {
    record.lockedUntil = Date.now() + LOCKOUT_MS;
    record.count = 0;
  }
  failedAttempts[ip] = record;

  return res.status(401).json({ ok: false, success: false, error: 'Incorrect PIN.' });
});

// ---- welcome email (sent over HTTPS via Brevo, because Render's free plan
//      blocks SMTP ports) ----------------------------------------------------
const emailPerIp = makeLimiter(10, 60 * 60 * 1000);        // 10 emails / hour / IP
const emailPerRecipient = makeLimiter(3, 60 * 60 * 1000);  // 3 emails / hour / recipient
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

app.post('/send-email', async (req, res) => {
  if (!originAllowed(req)) {
    return res.status(403).json({ ok: false, error: 'Forbidden.' });
  }

  const data = req.body || {};
  const email = String(data.email || '').trim();
  if (!email) {
    return res.status(400).json({ ok: false, error: 'Recipient email is required.' });
  }
  if (email.length > 254 || !EMAIL_RE.test(email)) {
    return res.status(400).json({ ok: false, error: 'Recipient email is invalid.' });
  }
  if (data.htmlBody && String(data.htmlBody).length > 3000000) {
    return res.status(413).json({ ok: false, error: 'Email body is too large.' });
  }
  if (!emailPerIp(req.ip) || !emailPerRecipient(email.toLowerCase())) {
    return res.status(429).json({ ok: false, error: 'Too many emails requested. Please try again later.' });
  }

  const { BREVO_API_KEY, MAIL_FROM_EMAIL, MAIL_FROM_NAME } = process.env;
  if (!BREVO_API_KEY || !MAIL_FROM_EMAIL) {
    console.error('[send-email] BREVO_API_KEY / MAIL_FROM_EMAIL are not set.');
    return res.status(500).json({ ok: false, error: 'Email service is not configured.' });
  }

  const fullName = String(data.fullName || '').slice(0, 100);
  const subject = String(data.subject || 'Welcome to Empyrean Humanitarian Foundation')
    .replace(/[\r\n]+/g, ' ').slice(0, 150);

  const html = data.htmlBody || `
    <div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:24px;">
      <h2>Welcome to Empyrean Humanitarian Foundation</h2>
      <p>Dear ${esc(fullName) || 'Member'},</p>
      <p>Your membership ID is <strong>${esc(String(data.memberId || '').slice(0, 60))}</strong>.</p>
      ${data.welcomeMessage ? `<p>${esc(String(data.welcomeMessage).slice(0, 2000))}</p>` : ''}
    </div>`;

  try {
    const r = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': BREVO_API_KEY,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { name: MAIL_FROM_NAME || 'Empyrean Humanitarian Foundation', email: MAIL_FROM_EMAIL },
        to: [{ email, name: fullName || undefined }],
        subject,
        htmlContent: html,
      }),
      signal: AbortSignal.timeout(20000),
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) {
      console.error('[send-email] Brevo error', r.status, body);
      return res.status(502).json({ ok: false, error: 'Failed to send email.' });
    }
    res.json({ ok: true, messageId: body.messageId });
  } catch (err) {
    console.error('[send-email] error', err);
    res.status(500).json({ ok: false, error: 'Failed to send email.' });
  }
});

// ---- EHF Assistance Desk ----------------------------------------------------
// Every write to the assistance collections happens HERE, with the Firebase Admin SDK.
// firebase.rules blocks browser writes to them, so the checks below cannot be bypassed.
const EHF_INQ = 'ehf_assistance_inquiries', EHF_BEN = 'ehf_beneficiaries',
      EHF_PUB = 'ehf_public_requests', EHF_SET = 'ehf_settings';
const EHF_CATS = ['Medical & Health', 'Skill Acquisition & Empowerment', 'Education & Welfare', 'Emergency Relief'];
const EHF_STATUSES = ['Pending Review', 'Verified & Approved', 'Assisted / Closed'];
const EHF_MAX_STORIES_PER_CASE = 1; // single-use: one beneficiary, one Vote of Thanks per case

let _fdb = null;
function fdb() {
  if (_fdb) return _fdb;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) return null;
  try {
    const admin = require('firebase-admin');
    if (!admin.apps.length) admin.initializeApp({ credential: admin.credential.cert(JSON.parse(raw)) });
    _fdb = admin.firestore();
    return _fdb;
  } catch (e) { console.error('[ehf] Firebase Admin init failed:', e.message); return null; }
}
function ehfDb(res) {
  const db = fdb();
  if (!db) res.status(500).json({ ok: false, error: 'Server is not configured.' });
  return db;
}
const ehfAsync = fn => (req, res) => Promise.resolve(fn(req, res)).catch(err => {
  console.error('[ehf]', err);
  if (!res.headersSent) res.status(500).json({ ok: false, error: 'Server error.' });
});

const clean = (v, n) => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').trim().slice(0, n);
const digitsOnly = v => String(v || '').replace(/\D/g, '');
const last10 = v => digitsOnly(v).slice(-10);
const sameStr = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));
const lagosDate = () => new Date(Date.now() + 3600000).toISOString().slice(0, 10);
const rand4 = () => String(1000 + crypto.randomInt(9000));

async function ehfCreateCase(db, rec) {
  for (let i = 0; i < 8; i++) {
    const caseId = 'EHF-' + lagosDate().slice(2).replace(/-/g, '') + '-' + rand4();
    const pin = rand4();
    try {
      await db.collection(EHF_INQ).doc(caseId).create({ ...rec, caseId, pin });
      return { caseId, pin };
    } catch (e) { if (e.code === 6 || /already exists/i.test(e.message || '')) continue; throw e; }
  }
  throw new Error('Could not allocate a case id');
}

// Sanitised public copy of an approved request (read by the Empyrean app): no phone, PIN or surname.
async function ehfSyncPublic(db, id, status, r) {
  const ref = db.collection(EHF_PUB).doc(id);
  if (!r || (status !== 'Verified & Approved' && status !== 'Assisted / Closed')) return ref.delete();
  return ref.set({
    caseId: id, firstName: String(r.name || '').trim().split(/\s+/)[0] || 'Community member',
    location: r.location || '', category: r.category || '', need: String(r.details || '').slice(0, 280),
    status, approvedAtMs: Date.now(),
  }, { merge: true });
}

// brute-force protection for beneficiary login (per case and per IP) + short-lived login sessions
const ehfFails = new Map();           // 'case:<id>' | 'ip:<ip>' -> { n, until, last }
const EHF_LOCK_MS = 15 * 60 * 1000;
const benSessions = new Map();        // token -> { caseId, exp }
const BEN_TTL_MS = 45 * 60 * 1000;
const benPosting = new Set();          // caseIds with a submission in progress
const ehfLockedSecs = keys => {
  const now = Date.now(); let wait = 0;
  for (const k of keys) { const e = ehfFails.get(k); if (e && e.until > now) wait = Math.max(wait, e.until - now); }
  return Math.ceil(wait / 1000);
};
const ehfFail = keys => {
  for (const k of keys) {
    const e = ehfFails.get(k) || { n: 0, until: 0, last: 0 };
    e.n += 1; e.last = Date.now();
    if (e.n >= (k.startsWith('ip:') ? 15 : 5)) { e.until = Date.now() + EHF_LOCK_MS; e.n = 0; }
    ehfFails.set(k, e);
  }
};
setInterval(() => {
  const now = Date.now();
  for (const [t, v] of benSessions) if (v.exp < now) benSessions.delete(t);
  for (const [k, v] of ehfFails) if (v.until < now && now - v.last > EHF_LOCK_MS) ehfFails.delete(k);
}, 10 * 60 * 1000).unref();

const ehfInqPerIp = makeLimiter(5, 60 * 60 * 1000);          // 5 requests / hour / IP
const ehfInqPerPhone = makeLimiter(2, 24 * 60 * 60 * 1000);  // 2 requests / day / phone number
const ehfPostPerIp = makeLimiter(10, 60 * 60 * 1000);        // 10 stories / hour / IP

// PUBLIC: someone asks for help. Case ID is returned; the PIN is NOT.
app.post('/ehf/inquiry', ehfAsync(async (req, res) => {
  if (!originAllowed(req)) return res.status(403).json({ ok: false, error: 'Forbidden.' });
  const db = ehfDb(res); if (!db) return;
  const b = req.body || {};
  const name = clean(b.name, 80), phone = clean(b.phone, 20), location = clean(b.location, 80),
        details = clean(b.details, 1200), category = String(b.category || '');
  if (!name || !location || !details) return res.status(400).json({ ok: false, error: 'Please fill in every required field.' });
  const pd = digitsOnly(phone).length;
  if (pd < 10 || pd > 15) return res.status(400).json({ ok: false, error: 'Please enter a valid WhatsApp phone number.' });
  if (!EHF_CATS.includes(category)) return res.status(400).json({ ok: false, error: 'Please choose an assistance category.' });
  if (!ehfInqPerIp(req.ip) || !ehfInqPerPhone(last10(phone))) {
    return res.status(429).json({ ok: false, error: 'Too many requests. Please try again later or contact us on WhatsApp.' });
  }
  const c = await ehfCreateCase(db, {
    name, phone, location, category, details, source: 'Web Form + WhatsApp',
    status: 'Pending Review', createdAt: new Date().toISOString(), createdAtMs: Date.now(),
  });
  res.json({ ok: true, caseId: c.caseId });
}));

// PUBLIC: beneficiary login. Only works once the admin has marked the case Assisted / Closed.
app.post('/ehf/beneficiary/verify', ehfAsync(async (req, res) => {
  if (!originAllowed(req)) return res.status(403).json({ ok: false, error: 'Forbidden.' });
  const db = ehfDb(res); if (!db) return;
  const id = String((req.body || {}).caseId || '').trim().toUpperCase();
  const sec = String((req.body || {}).secret || '').trim().replace(/\s+/g, '');
  const devRaw = String((req.body || {}).deviceId || '').trim();
  if (!/^[A-Za-z0-9]{16,64}$/.test(devRaw)) {
    return res.status(400).json({ ok: false, error: 'Please open your invite link in your phone browser and try again.' });
  }
  const devHash = crypto.createHash('sha256').update(devRaw).digest('hex');
  if (!/^[A-Z0-9-]{6,30}$/.test(id) || !sec || sec.length > 30) {
    return res.status(400).json({ ok: false, error: 'Enter your Case ID and your phone number or PIN.' });
  }
  const keys = ['case:' + id, 'ip:' + req.ip];
  const wait = ehfLockedSecs(keys);
  if (wait) return res.status(429).json({ ok: false, error: `Too many attempts. Try again in ${wait}s.` });

  const doc = await db.collection(EHF_INQ).doc(id).get();
  const r = doc.exists ? doc.data() : null;
  const ok = r && ((r.pin && sameStr(r.pin, sec)) || (digitsOnly(sec).length >= 10 && last10(r.phone) === last10(sec)));
  if (!ok) {
    ehfFail(keys);
    return res.status(401).json({ ok: false, error: 'Case ID not found, or the phone number / PIN is incorrect.' });
  }
  ehfFails.delete('case:' + id);
  if (r.status !== 'Assisted / Closed') {
    // Case ID + PIN are correct, but the portal only opens once the case is marked Assisted / Closed.
    const msg = r.status === 'Verified & Approved'
      ? 'Your request has been approved. The Vote of Thanks portal opens as soon as you have received your assistance. Please tap your invite link again then.'
      : 'Your request is still being reviewed by our team. You can share your Vote of Thanks once you have been assisted.';
    return res.status(403).json({ ok: false, error: msg });
  }
  if (r.thanksSubmitted) {
    return res.status(403).json({ ok: false, error: 'This invite has already been used. Each case can submit only one Vote of Thanks. Please contact our team if you need help.' });
  }
  // One device per invite: the first phone that logs in is remembered; any other device is refused.
  if (r.deviceHash && r.deviceHash !== devHash) {
    return res.status(403).json({ ok: false, error: 'This invite is already linked to another phone. Please contact our team on WhatsApp if you changed phones.' });
  }
  if (!r.deviceHash) await db.collection(EHF_INQ).doc(id).update({ deviceHash: devHash, deviceAtMs: Date.now() });
  // Only one active login per case: signing in again ends any earlier session for this case.
  for (const [t, v] of benSessions) if (v.caseId === id) benSessions.delete(t);
  const token = crypto.randomBytes(32).toString('hex');
  benSessions.set(token, { caseId: id, exp: Date.now() + BEN_TTL_MS });
  res.json({ ok: true, token, name: r.name, location: r.location, category: r.category });
}));

// PUBLIC (needs a beneficiary session): publish a Vote of Thanks straight to the home page.
app.post('/ehf/beneficiary/post', ehfAsync(async (req, res) => {
  if (!originAllowed(req)) return res.status(403).json({ ok: false, error: 'Forbidden.' });
  const db = ehfDb(res); if (!db) return;
  const token = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const sess = benSessions.get(token);
  if (!token || !sess || sess.exp < Date.now()) {
    return res.status(401).json({ ok: false, error: 'Your session has expired. Please log in again.' });
  }
  if (!ehfPostPerIp(req.ip)) return res.status(429).json({ ok: false, error: 'Too many submissions. Please try again later.' });

  const doc = await db.collection(EHF_INQ).doc(sess.caseId).get();
  const r = doc.exists ? doc.data() : null;
  if (!r || r.status !== 'Assisted / Closed') {
    return res.status(403).json({ ok: false, error: 'This case has not been marked as assisted yet.' });
  }
  if (r.thanksSubmitted) {
    return res.status(403).json({ ok: false, error: 'This invite has already been used. Each case can submit only one Vote of Thanks.' });
  }
  if (benPosting.has(sess.caseId)) return res.status(429).json({ ok: false, error: 'Your submission is already being processed.' });
  const b = req.body || {};
  const name = clean(b.name, 80), location = clean(b.location, 80), supportSummary = clean(b.supportSummary, 120),
        voteOfThanks = clean(b.voteOfThanks, 1500), mediaType = b.mediaType === 'video' ? 'video' : 'image',
        mediaUrl = String(b.mediaUrl || '').slice(0, 600);
  if (!name || !location || !supportSummary || !voteOfThanks) {
    return res.status(400).json({ ok: false, error: 'Please fill in every field.' });
  }
  let host = '';
  try { const u = new URL(mediaUrl); host = u.protocol === 'https:' ? u.hostname.toLowerCase() : ''; } catch { /* invalid */ }
  if (host !== 'res.cloudinary.com') return res.status(400).json({ ok: false, error: 'Your photo or video did not upload correctly. Please try again.' });

  const existing = await db.collection(EHF_BEN).where('caseId', '==', sess.caseId).get();
  if (existing.size >= EHF_MAX_STORIES_PER_CASE) {
    return res.status(429).json({ ok: false, error: 'This case has reached the limit of Votes of Thanks.' });
  }
  const id = 'BEN-' + Date.now() + '-' + rand4();
  benPosting.add(sess.caseId);
  try {
    await db.collection(EHF_BEN).doc(id).set({
      id, caseId: sess.caseId, name, location, category: r.category || 'Humanitarian Support',
      mediaType, mediaUrl, supportSummary, voteOfThanks,
      approved: true, date: lagosDate(), createdAtMs: Date.now(),
    });
    await db.collection(EHF_INQ).doc(sess.caseId).update({ thanksSubmitted: true, thanksAtMs: Date.now() });
  } finally { benPosting.delete(sess.caseId); }
  // The invite is now used up: close every session for this case.
  for (const [t, v] of benSessions) if (v.caseId === sess.caseId) benSessions.delete(t);
  res.json({ ok: true, approved: true });
}));

// ADMIN (Bearer token from /admin/verify): everything the control panel needs.
app.get('/ehf/admin/data', requireAdmin, ehfAsync(async (req, res) => {
  const db = ehfDb(res); if (!db) return;
  const [i, b] = await Promise.all([
    db.collection(EHF_INQ).orderBy('createdAtMs', 'desc').limit(300).get(),
    db.collection(EHF_BEN).orderBy('createdAtMs', 'desc').limit(150).get(),
  ]);
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, inquiries: i.docs.map(d => d.data()), beneficiaries: b.docs.map(d => d.data()) });
}));

app.post('/ehf/admin/status', requireAdmin, ehfAsync(async (req, res) => {
  if (!originAllowed(req)) return res.status(403).json({ ok: false, error: 'Forbidden.' });
  const db = ehfDb(res); if (!db) return;
  const id = String((req.body || {}).caseId || '').trim().toUpperCase(), status = String((req.body || {}).status || '');
  if (!/^[A-Z0-9-]{6,30}$/.test(id) || !EHF_STATUSES.includes(status)) return res.status(400).json({ ok: false, error: 'Invalid case or status.' });
  const ref = db.collection(EHF_INQ).doc(id), doc = await ref.get();
  if (!doc.exists) return res.status(404).json({ ok: false, error: 'Case not found.' });
  await ref.update({ status });
  await ehfSyncPublic(db, id, status, doc.data());
  res.json({ ok: true });
}));

// ADMIN: re-enable a used invite (for example after deleting a wrong Vote of Thanks).
app.post('/ehf/admin/reopen', requireAdmin, ehfAsync(async (req, res) => {
  if (!originAllowed(req)) return res.status(403).json({ ok: false, error: 'Forbidden.' });
  const db = ehfDb(res); if (!db) return;
  const id = String((req.body || {}).caseId || '').trim().toUpperCase();
  if (!/^[A-Z0-9-]{6,30}$/.test(id)) return res.status(400).json({ ok: false, error: 'Invalid case.' });
  const ref = db.collection(EHF_INQ).doc(id), doc = await ref.get();
  if (!doc.exists) return res.status(404).json({ ok: false, error: 'Case not found.' });
  await ref.update({ thanksSubmitted: false });
  res.json({ ok: true });
}));

// ADMIN: release the device lock (for example when the beneficiary changed phones).
app.post('/ehf/admin/resetdevice', requireAdmin, ehfAsync(async (req, res) => {
  if (!originAllowed(req)) return res.status(403).json({ ok: false, error: 'Forbidden.' });
  const db = ehfDb(res); if (!db) return;
  const id = String((req.body || {}).caseId || '').trim().toUpperCase();
  if (!/^[A-Z0-9-]{6,30}$/.test(id)) return res.status(400).json({ ok: false, error: 'Invalid case.' });
  const ref = db.collection(EHF_INQ).doc(id), doc = await ref.get();
  if (!doc.exists) return res.status(404).json({ ok: false, error: 'Case not found.' });
  await ref.update({ deviceHash: null, deviceAtMs: null });
  for (const [t, v] of benSessions) if (v.caseId === id) benSessions.delete(t);
  res.json({ ok: true });
}));

app.post('/ehf/admin/import', requireAdmin, ehfAsync(async (req, res) => {
  if (!originAllowed(req)) return res.status(403).json({ ok: false, error: 'Forbidden.' });
  const db = ehfDb(res); if (!db) return;
  const b = req.body || {};
  const name = clean(b.name, 80), phone = clean(b.phone, 20);
  const category = EHF_CATS.includes(b.category) ? b.category : EHF_CATS[0];
  if (!name || digitsOnly(phone).length < 10) return res.status(400).json({ ok: false, error: 'Enter the full name and a valid WhatsApp number.' });
  const c = await ehfCreateCase(db, {
    name, phone, category, location: clean(b.location, 80) || 'Not specified',
    details: clean(b.details, 1200) || 'Logged via WhatsApp desk', source: 'WhatsApp Direct Import',
    status: 'Pending Review', createdAt: new Date().toISOString(), createdAtMs: Date.now(),
  });
  res.json({ ok: true, caseId: c.caseId });
}));

app.post('/ehf/admin/story', requireAdmin, ehfAsync(async (req, res) => {
  if (!originAllowed(req)) return res.status(403).json({ ok: false, error: 'Forbidden.' });
  const db = ehfDb(res); if (!db) return;
  const id = String((req.body || {}).id || ''), action = String((req.body || {}).action || '');
  if (!/^BEN-[0-9A-Za-z-]{4,40}$/.test(id)) return res.status(400).json({ ok: false, error: 'Invalid story.' });
  const ref = db.collection(EHF_BEN).doc(id);
  if (action === 'approve') await ref.update({ approved: true, approvedAtMs: Date.now() });
  else if (action === 'unpublish') await ref.update({ approved: false });
  else if (action === 'delete') await ref.delete();
  else return res.status(400).json({ ok: false, error: 'Invalid action.' });
  res.json({ ok: true });
}));

app.post('/ehf/admin/settings', requireAdmin, ehfAsync(async (req, res) => {
  if (!originAllowed(req)) return res.status(403).json({ ok: false, error: 'Forbidden.' });
  const db = ehfDb(res); if (!db) return;
  const wa = digitsOnly((req.body || {}).waNumber);
  if (wa.length < 10 || wa.length > 15) return res.status(400).json({ ok: false, error: 'Enter a valid WhatsApp number.' });
  await db.collection(EHF_SET).doc('thanks').set({ waNumber: wa, updatedAtMs: Date.now() }, { merge: true });
  res.json({ ok: true });
}));

// ---- EHF Executive Application System (separate module: server/ehf-executive-routes.js) ----
require('./server/ehf-executive-routes')(app, {
  requireAdmin, originAllowed, fdb, makeLimiter, clean, digitsOnly, last10, esc, lagosDate,
});

// Page routes fall back to index.html (so refreshing on a deep link still works).
// Anything that looks like a file (has an extension) but wasn't found is a real 404,
// instead of silently returning the homepage HTML in place of an image/video/sw.js.
app.get('*', (req, res) => {
  if (path.extname(req.path)) {
    return res.status(404).type('text/plain').send('Not found');
  }
  res.sendFile(path.join(__dirname, 'index.html'));
});

// Tidy JSON errors (oversized or malformed request bodies)
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ ok: false, error: 'Request is too large.' });
  }
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ ok: false, error: 'Invalid JSON.' });
  }
  console.error('[server] unhandled error', err);
  res.status(500).json({ ok: false, error: 'Server error.' });
});

const PORT = process.env.PORT || 10000;
app.listen(PORT, () => console.log(`EHF site+backend listening on port ${PORT}`));