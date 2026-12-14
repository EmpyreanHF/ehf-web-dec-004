// ──────────────────────────────────────────────────────────────────────────
// EHF EXECUTIVE APPLICATION SYSTEM — server module
//
// Mounted from server.js with two lines (see EXECUTIVE-SETUP.md).
// Everything is written here with the Firebase Admin SDK. The browser never
// reads or writes these collections directly, so keep them LOCKED in Firestore rules:
//     match /ehf_exec_applications/{d} { allow read, write: if false; }
//     match /ehf_exec_meta/{d}         { allow read, write: if false; }
//
//   PUBLIC   GET  /ehf/exec/config       what the pop-up form needs (open/closed, positions, states)
//            POST /ehf/exec/apply        submit an application
//            POST /ehf/exec/status       applicant checks progress  (reference + phone)
//            POST /ehf/exec/card         appointed executive gets card data (reference + phone)
//            GET  /ehf/exec/verify       anyone scans the card QR and confirms it is genuine
//            GET  /ehf/exec/directory    executives the admin has pushed to the website
//   ADMIN    GET  /ehf/exec/admin/data   settings + all applications
//            POST /ehf/exec/admin/settings
//            POST /ehf/exec/admin/action screen, shortlist, appoint, decline, publish, revoke ...
// ──────────────────────────────────────────────────────────────────────────
'use strict';
const crypto = require('crypto');

module.exports = function mountExecutive(app, d) {
  const { requireAdmin, originAllowed, fdb, makeLimiter, clean, digitsOnly, last10, esc, lagosDate } = d;
  const COL = 'ehf_exec_applications', META = 'ehf_exec_meta';

  // ── what can be applied for (edit this list to add or rename positions) ────
  const LEVELS = {
    regional: 'Regional (Zonal)',
    state: 'State',
    local: 'Local Government (LGA)',
  };
  const POSITIONS = [
    { id: 'zonal-coordinator',        level: 'regional', title: 'Zonal Coordinator' },
    { id: 'deputy-zonal-coordinator', level: 'regional', title: 'Deputy Zonal Coordinator' },
    { id: 'zonal-secretary',          level: 'regional', title: 'Zonal Secretary' },
    { id: 'zonal-programmes',         level: 'regional', title: 'Zonal Programmes Officer' },
    { id: 'state-coordinator',        level: 'state',    title: 'State Coordinator' },
    { id: 'deputy-state-coordinator', level: 'state',    title: 'Deputy State Coordinator' },
    { id: 'state-secretary',          level: 'state',    title: 'State Secretary' },
    { id: 'state-financial-sec',      level: 'state',    title: 'State Financial Secretary' },
    { id: 'state-programmes',         level: 'state',    title: 'State Programmes Officer' },
    { id: 'lga-chairperson',          level: 'local',    title: 'LGA Chairperson' },
    { id: 'lga-vice-chairperson',     level: 'local',    title: 'LGA Vice Chairperson' },
    { id: 'lga-secretary',            level: 'local',    title: 'LGA Secretary' },
    { id: 'lga-operations',           level: 'local',    title: 'Operational Unit Lead' },
    { id: 'lga-community-relations',  level: 'local',    title: 'Community Relations Lead' },
    { id: 'lga-resource-mobilisation',level: 'local',    title: 'Resource Mobilisation Lead' },
  ];
  const ZONES = { NC: 'North Central', NE: 'North East', NW: 'North West', SE: 'South East', SS: 'South South', SW: 'South West' };
  const STATES = {
    'Abia': 'AB', 'Adamawa': 'AD', 'Akwa Ibom': 'AK', 'Anambra': 'AN', 'Bauchi': 'BA', 'Bayelsa': 'BY', 'Benue': 'BE',
    'Borno': 'BO', 'Cross River': 'CR', 'Delta': 'DE', 'Ebonyi': 'EB', 'Edo': 'ED', 'Ekiti': 'EK', 'Enugu': 'EN',
    'FCT': 'FC', 'Gombe': 'GO', 'Imo': 'IM', 'Jigawa': 'JI', 'Kaduna': 'KD', 'Kano': 'KN', 'Katsina': 'KT', 'Kebbi': 'KE',
    'Kogi': 'KO', 'Kwara': 'KW', 'Lagos': 'LA', 'Nasarawa': 'NA', 'Niger': 'NI', 'Ogun': 'OG', 'Ondo': 'ON', 'Osun': 'OS',
    'Oyo': 'OY', 'Plateau': 'PL', 'Rivers': 'RI', 'Sokoto': 'SO', 'Taraba': 'TA', 'Yobe': 'YO', 'Zamfara': 'ZA',
  };
  const LV_CODE = { regional: 'RG', state: 'ST', local: 'LG' };
  const HOURS = ['1 - 5 hours', '5 - 10 hours', '10 - 20 hours', '20+ hours'];
  const STAGES = ['New', 'Screening', 'Shortlisted', 'Interview'];
  const CHECK_KEYS = ['identity', 'referees', 'interview', 'standard'];
  const DEFAULT_REQ = [
    'Be at least 18 years old and of good character.',
    'Serve voluntarily and without pay. This is a humanitarian volunteer role.',
    'Provide a valid ID, a clear passport photograph and an up-to-date CV.',
    'Provide two referees who can vouch for your character and service record.',
    'Give the Foundation the weekly volunteer hours you declare.',
    'Agree to the Foundation code of conduct and to background checks.',
  ].join('\n');
  const DEFAULT_SET = {
    open: false, levels: { regional: true, state: true, local: true },
    closedPositions: [], requirements: DEFAULT_REQ, closeNote: '', deadline: '',
  };

  const wrap = fn => (req, res) => Promise.resolve(fn(req, res)).catch(err => {
    console.error('[ehf-exec]', err);
    if (!res.headersSent) res.status(500).json({ ok: false, error: 'Server error.' });
  });
  const db = res => { const x = fdb(); if (!x) res.status(500).json({ ok: false, error: 'Server is not configured.' }); return x; };
  const sha = s => crypto.createHash('sha256').update(String(s)).digest();
  const same = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  // ── settings ───────────────────────────────────────────────────────────────
  async function getSettings(x) {
    const s = await x.collection(META).doc('settings').get();
    const v = s.exists ? s.data() : {};
    return { ...DEFAULT_SET, ...v, levels: { ...DEFAULT_SET.levels, ...(v.levels || {}) }, closedPositions: v.closedPositions || [] };
  }
  const isOpen = s => !!s.open && !(s.deadline && lagosDate() > s.deadline);
  const positionOpen = (s, p) => !!p && s.levels[p.level] !== false && !s.closedPositions.includes(p.id);

  async function nextSeq(x, key) {
    const ref = x.collection(META).doc('counter');
    return x.runTransaction(async t => {
      const snap = await t.get(ref);
      const n = ((snap.exists && snap.data()[key]) || 0) + 1;
      t.set(ref, { [key]: n }, { merge: true });
      return n;
    });
  }

  // ── helpers ────────────────────────────────────────────────────────────────
  const areaLabel = a => a.level === 'regional' ? (ZONES[a.zone] || a.zone) + ' Zone'
    : a.level === 'state' ? (a.state === 'FCT' ? 'FCT' : a.state + ' State')
    : (a.lga + ', ' + a.state);
  const areaCode = a => a.level === 'regional' ? a.zone : (STATES[a.state] || 'XX');
  const cloudUrl = u => { try { const x = new URL(String(u || '')); return x.protocol === 'https:' && x.hostname === 'res.cloudinary.com' ? x.href.slice(0, 600) : ''; } catch { return ''; } };
  const addMonths = (n) => { const t = new Date(lagosDate() + 'T00:00:00Z'); t.setUTCMonth(t.getUTCMonth() + n); return t.toISOString().slice(0, 10); };
  const refOk = v => /^EHF-EX-\d{4,8}$/.test(v);

  function pushHistory(cur, status, note) {
    const h = Array.isArray(cur.history) ? cur.history.slice(-40) : [];
    h.push({ at: Date.now(), status, note: note || '' });
    return h;
  }

  // ── e-mail (best effort: a mail failure never blocks an application) ───────
  async function mail(to, name, subject, bodyHtml) {
    const { BREVO_API_KEY, MAIL_FROM_EMAIL, MAIL_FROM_NAME } = process.env;
    if (!BREVO_API_KEY || !MAIL_FROM_EMAIL || !to || !EMAIL_RE.test(to)) return;
    const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;border:1px solid #e3d9ff;border-radius:14px;overflow:hidden">
      <div style="background:#3A0764;color:#FFD101;padding:18px 22px;font-weight:bold;letter-spacing:1px">EMPYREAN HUMANITARIAN FOUNDATION</div>
      <div style="padding:22px;color:#1b1330;line-height:1.6;font-size:15px">${bodyHtml}</div>
      <div style="padding:14px 22px;background:#faf7ff;color:#6b5f8f;font-size:12px">Executive positions are voluntary and unpaid. Humanitarian service only.</div></div>`;
    try {
      await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          sender: { name: MAIL_FROM_NAME || 'Empyrean Humanitarian Foundation', email: MAIL_FROM_EMAIL },
          to: [{ email: to, name: name || undefined }], subject, htmlContent: html,
        }),
        signal: AbortSignal.timeout(15000),
      });
    } catch (e) { console.error('[ehf-exec] mail failed', e.message); }
  }

  // ── limiters ───────────────────────────────────────────────────────────────
  const applyPerIp = makeLimiter(6, 60 * 60 * 1000);
  const applyPerPhone = makeLimiter(3, 24 * 60 * 60 * 1000);
  const verifyPerIp = makeLimiter(90, 60 * 60 * 1000);
  const fails = new Map(); // brute-force guard for status / card (per reference and per IP)
  const LOCK = 15 * 60 * 1000;
  const lockedSecs = keys => { const n = Date.now(); let w = 0; for (const k of keys) { const e = fails.get(k); if (e && e.until > n) w = Math.max(w, e.until - n); } return Math.ceil(w / 1000); };
  const failed = keys => { for (const k of keys) { const e = fails.get(k) || { n: 0, until: 0, last: 0 }; e.n++; e.last = Date.now(); if (e.n >= (k.startsWith('ip:') ? 20 : 5)) { e.until = Date.now() + LOCK; e.n = 0; } fails.set(k, e); } };
  setInterval(() => { const n = Date.now(); for (const [k, v] of fails) if (v.until < n && n - v.last > LOCK) fails.delete(k); }, 10 * 60 * 1000).unref();

  // Applicant identity = reference number + the phone number used on the form.
  async function applicantFromRequest(req, res) {
    if (!originAllowed(req)) { res.status(403).json({ ok: false, error: 'Forbidden.' }); return null; }
    const x = db(res); if (!x) return null;
    const ref = String((req.body || {}).ref || '').trim().toUpperCase();
    const phone = String((req.body || {}).phone || '');
    if (!refOk(ref) || digitsOnly(phone).length < 10) { res.status(400).json({ ok: false, error: 'Enter your reference number (EHF-EX-0000) and the phone number you applied with.' }); return null; }
    const keys = ['ref:' + ref, 'ip:' + req.ip];
    const w = lockedSecs(keys);
    if (w) { res.status(429).json({ ok: false, error: `Too many attempts. Try again in ${w}s.` }); return null; }
    const snap = await x.collection(COL).doc(ref).get();
    const r = snap.exists ? snap.data() : null;
    if (!r || last10(r.phone) !== last10(phone)) { failed(keys); res.status(401).json({ ok: false, error: 'Reference number or phone number is not correct.' }); return null; }
    fails.delete('ref:' + ref);
    return { x, ref, r };
  }

  const stepOf = s => s === 'New' ? 1 : s === 'Screening' ? 2 : s === 'Shortlisted' ? 2.5 : s === 'Interview' ? 3 : 4;

  // ══ PUBLIC ═════════════════════════════════════════════════════════════════
  app.get('/ehf/exec/config', wrap(async (req, res) => {
    const x = db(res); if (!x) return;
    const s = await getSettings(x);
    res.set('Cache-Control', 'no-store');
    res.json({
      ok: true, open: isOpen(s), closeNote: s.closeNote || '', deadline: s.deadline || '',
      requirements: String(s.requirements || '').split('\n').map(t => t.trim()).filter(Boolean),
      levels: Object.keys(LEVELS).map(k => ({ id: k, label: LEVELS[k], open: s.levels[k] !== false })),
      positions: POSITIONS.map(p => ({ ...p, open: positionOpen(s, p) })),
      zones: ZONES, states: Object.keys(STATES), hours: HOURS,
    });
  }));

  app.post('/ehf/exec/apply', wrap(async (req, res) => {
    if (!originAllowed(req)) return res.status(403).json({ ok: false, error: 'Forbidden.' });
    const x = db(res); if (!x) return;
    const s = await getSettings(x);
    if (!isOpen(s)) return res.status(403).json({ ok: false, error: s.closeNote || 'Executive applications are currently closed.' });
    const b = req.body || {};
    const pos = POSITIONS.find(p => p.id === b.positionId);
    if (!pos || !positionOpen(s, pos)) return res.status(400).json({ ok: false, error: 'That position is not open for applications.' });

    const a = { level: pos.level, zone: '', state: '', lga: '' };
    if (pos.level === 'regional') { a.zone = String(b.zone || ''); if (!ZONES[a.zone]) return res.status(400).json({ ok: false, error: 'Choose the zone you are applying for.' }); }
    else {
      a.state = String(b.state || ''); if (!STATES[a.state]) return res.status(400).json({ ok: false, error: 'Choose the state you are applying for.' });
      if (pos.level === 'local') { a.lga = clean(b.lga, 80); if (!a.lga) return res.status(400).json({ ok: false, error: 'Enter the Local Government Area you are applying for.' }); }
    }

    const name = clean(b.name, 80), phone = clean(b.phone, 20), email = clean(b.email, 120).toLowerCase(),
          memberId = clean(b.memberId, 30).toUpperCase(), occupation = clean(b.occupation, 80),
          qualification = clean(b.qualification, 80), residence = clean(b.residence, 80),
          why = clean(b.why, 500), experience = clean(b.experience, 600), hours = String(b.hours || '');
    if (!name || name.split(/\s+/).length < 2) return res.status(400).json({ ok: false, error: 'Enter your full name (first name and surname).' });
    const pd = digitsOnly(phone).length;
    if (pd < 10 || pd > 15) return res.status(400).json({ ok: false, error: 'Enter a valid WhatsApp phone number.' });
    if (!EMAIL_RE.test(email)) return res.status(400).json({ ok: false, error: 'Enter a valid email address.' });
    if (!occupation || !qualification || !residence) return res.status(400).json({ ok: false, error: 'Please fill in every required field.' });
    if (why.length < 40) return res.status(400).json({ ok: false, error: 'Tell us in your own words why you want to serve (at least 40 characters).' });
    if (!experience) return res.status(400).json({ ok: false, error: 'Describe your leadership or volunteer experience.' });
    if (!HOURS.includes(hours)) return res.status(400).json({ ok: false, error: 'Choose the hours you can give each week.' });

    const refs = (Array.isArray(b.referees) ? b.referees : []).slice(0, 2).map(r => ({ name: clean(r && r.name, 80), phone: clean(r && r.phone, 20) }));
    if (refs.length < 2 || refs.some(r => !r.name || digitsOnly(r.phone).length < 10)) return res.status(400).json({ ok: false, error: 'Give the name and phone number of two referees.' });
    const rp = refs.map(r => last10(r.phone));
    if (rp[0] === rp[1] || rp.includes(last10(phone))) return res.status(400).json({ ok: false, error: 'Your referees must be two different people, and not yourself.' });

    const photoUrl = cloudUrl(b.photoUrl), cvUrl = cloudUrl(b.cvUrl), idUrl = cloudUrl(b.idUrl);
    if (!photoUrl || !cvUrl || !idUrl) return res.status(400).json({ ok: false, error: 'Upload your passport photograph, CV and valid ID, then submit again.' });
    if (!(b.agree && b.agree.voluntary === true && b.agree.truthful === true && b.agree.conduct === true)) return res.status(400).json({ ok: false, error: 'Please tick all three declarations.' });

    if (!applyPerIp(req.ip) || !applyPerPhone(last10(phone))) return res.status(429).json({ ok: false, error: 'Too many applications from this device. Please try again later.' });

    const prior = await x.collection(COL).where('phone10', '==', last10(phone)).get();
    if (prior.docs.some(p => p.data().status !== 'Declined')) {
      return res.status(409).json({ ok: false, error: 'An application with this phone number is already with us. Use "Check my status" with your reference number.' });
    }

    const seq = await nextSeq(x, 'app');
    const ref = 'EHF-EX-' + String(seq).padStart(4, '0');
    const now = Date.now();
    await x.collection(COL).doc(ref).create({
      ref, ...a, positionId: pos.id, position: pos.title, area: areaLabel(a),
      name, phone, phone10: last10(phone), email, memberId, occupation, qualification, residence, why, experience, hours,
      referees: refs, photoUrl, cvUrl, idUrl,
      consent: { voluntary: true, truthful: true, conduct: true },
      status: 'New', checklist: { identity: false, referees: false, interview: false, standard: false },
      notes: '', applicantMessage: '', execId: null, cardActive: false, published: false, cardCount: 0,
      createdAt: new Date(now).toISOString(), createdAtMs: now, updatedAtMs: now,
      history: [{ at: now, status: 'New', note: 'Application received' }],
    });
    mail(email, name, 'We received your Executive application (' + ref + ')',
      `<p>Dear ${esc(name.split(' ')[0])},</p><p>Thank you for offering to serve as <b>${esc(pos.title)}</b> (${esc(areaLabel(a))}).</p>
       <p>Your reference number is <b style="font-size:18px;letter-spacing:1px">${ref}</b>. Keep it safe: with the phone number you applied with, it lets you check your progress at any time.</p>
       <p>Our team will screen and scrutinise every application, contact your referees and invite shortlisted applicants to an interview before any appointment is made.</p>`);
    res.json({ ok: true, ref, position: pos.title, area: areaLabel(a) });
  }));

  app.post('/ehf/exec/status', wrap(async (req, res) => {
    const c = await applicantFromRequest(req, res); if (!c) return;
    const r = c.r;
    res.set('Cache-Control', 'no-store');
    res.json({
      ok: true, ref: c.ref, name: r.name, position: r.position, area: r.area, status: r.status, step: stepOf(r.status),
      message: r.applicantMessage || '', submitted: r.createdAt,
      cardReady: r.status === 'Appointed' && r.cardActive !== false, execId: r.status === 'Appointed' && r.cardActive !== false ? r.execId : null,
      revoked: r.status === 'Appointed' && r.cardActive === false,
    });
  }));

  app.post('/ehf/exec/card', wrap(async (req, res) => {
    const c = await applicantFromRequest(req, res); if (!c) return;
    const r = c.r;
    if (r.status !== 'Appointed' || !r.execId) return res.status(403).json({ ok: false, error: 'Your executive card becomes available once you are appointed.' });
    if (r.cardActive === false) return res.status(403).json({ ok: false, error: 'This executive card is not active. Please contact the Foundation.' });
    const FV = require('firebase-admin').firestore.FieldValue;
    await c.x.collection(COL).doc(c.ref).update({ cardCount: FV.increment(1), lastCardAtMs: Date.now() });
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true, card: { name: r.name, position: r.position, area: r.area, level: r.level, execId: r.execId, photoUrl: r.photoUrl, appointedAt: r.appointedAt || '', validUntil: r.validUntil || '' } });
  }));

  app.get('/ehf/exec/verify', wrap(async (req, res) => {
    if (!verifyPerIp(req.ip)) return res.status(429).json({ ok: false, error: 'Too many checks. Try again later.' });
    const x = db(res); if (!x) return;
    const id = String(req.query.id || '').trim().toUpperCase();
    if (!/^EHF-EXE-[A-Z]{2}-[A-Z]{2}-\d{4,8}$/.test(id)) return res.status(400).json({ ok: false, error: 'That is not a valid executive ID.' });
    const q = await x.collection(COL).where('execId', '==', id).limit(1).get();
    res.set('Cache-Control', 'no-store');
    if (q.empty) return res.json({ ok: true, found: false });
    const r = q.docs[0].data();
    const valid = r.status === 'Appointed' && r.cardActive !== false && (!r.validUntil || r.validUntil >= lagosDate());
    res.json({ ok: true, found: true, valid, name: r.name, position: r.position, area: r.area, execId: r.execId, validUntil: r.validUntil || '' });
  }));

  app.get('/ehf/exec/directory', wrap(async (req, res) => {
    const x = db(res); if (!x) return;
    const q = await x.collection(COL).where('published', '==', true).get();
    const list = q.docs.map(s => s.data())
      .filter(r => r.status === 'Appointed' && r.cardActive !== false)
      .sort((a, b) => (a.appointedAtMs || 0) - (b.appointedAtMs || 0))
      .map(r => ({ name: r.name, position: r.position, area: r.area, level: r.level, photoUrl: r.photoUrl }));
    res.set('Cache-Control', 'public, max-age=60');
    res.json({ ok: true, executives: list });
  }));

  // ══ ADMIN ══════════════════════════════════════════════════════════════════
  app.get('/ehf/exec/admin/data', requireAdmin, wrap(async (req, res) => {
    const x = db(res); if (!x) return;
    const [s, q] = await Promise.all([getSettings(x), x.collection(COL).orderBy('createdAtMs', 'desc').limit(500).get()]);
    res.set('Cache-Control', 'no-store');
    res.json({
      ok: true, settings: { ...s, live: isOpen(s) }, applications: q.docs.map(z => z.data()),
      meta: { levels: LEVELS, positions: POSITIONS },
    });
  }));

  app.post('/ehf/exec/admin/settings', requireAdmin, wrap(async (req, res) => {
    if (!originAllowed(req)) return res.status(403).json({ ok: false, error: 'Forbidden.' });
    const x = db(res); if (!x) return;
    const b = req.body || {}, patch = { updatedAtMs: Date.now() };
    if (typeof b.open === 'boolean') patch.open = b.open;
    if (b.levels && typeof b.levels === 'object') {
      patch.levels = {}; for (const k of Object.keys(LEVELS)) patch.levels[k] = b.levels[k] !== false;
    }
    if (Array.isArray(b.closedPositions)) patch.closedPositions = b.closedPositions.filter(id => POSITIONS.some(p => p.id === id));
    if (typeof b.requirements === 'string') patch.requirements = clean(b.requirements, 2000).replace(/ {2,}/g, ' ') || DEFAULT_REQ;
    if (typeof b.closeNote === 'string') patch.closeNote = clean(b.closeNote, 300);
    if (typeof b.deadline === 'string') { if (b.deadline && !/^\d{4}-\d{2}-\d{2}$/.test(b.deadline)) return res.status(400).json({ ok: false, error: 'Invalid closing date.' }); patch.deadline = b.deadline; }
    await x.collection(META).doc('settings').set(patch, { merge: true });
    const s = await getSettings(x);
    res.json({ ok: true, settings: { ...s, live: isOpen(s) } });
  }));

  app.post('/ehf/exec/admin/action', requireAdmin, wrap(async (req, res) => {
    if (!originAllowed(req)) return res.status(403).json({ ok: false, error: 'Forbidden.' });
    const x = db(res); if (!x) return;
    const b = req.body || {}, ref = String(b.ref || '').toUpperCase(), act = String(b.action || '');
    if (!refOk(ref)) return res.status(400).json({ ok: false, error: 'Invalid application.' });
    const docRef = x.collection(COL).doc(ref), snap = await docRef.get();
    if (!snap.exists) return res.status(404).json({ ok: false, error: 'Application not found.' });
    const cur = snap.data(), now = Date.now(), patch = { updatedAtMs: now };
    const appointed = cur.status === 'Appointed';
    const bad = m => res.status(400).json({ ok: false, error: m });

    if (act === 'delete') { await docRef.delete(); return res.json({ ok: true, deleted: true }); }

    if (act === 'note') { patch.notes = clean(b.text, 2000); }
    else if (act === 'checklist') {
      if (!CHECK_KEYS.includes(b.key)) return bad('Invalid checklist item.');
      patch.checklist = { ...(cur.checklist || {}), [b.key]: b.value === true };
    }
    else if (act === 'status') {
      if (appointed) return bad('This person is already appointed.');
      if (!STAGES.includes(b.status)) return bad('Invalid stage.');
      patch.status = b.status; patch.history = pushHistory(cur, b.status);
      if (cur.status === 'Declined') patch.applicantMessage = '';
    }
    else if (act === 'appoint') {
      if (appointed) return bad('Already appointed.');
      if (cur.status === 'Declined') return bad('Re-open this application before appointing.');
      const ck = cur.checklist || {};
      if (!CHECK_KEYS.every(k => ck[k] === true)) return bad('Complete the whole screening checklist (identity, referees, interview, volunteer standard) before appointing.');
      const term = [12, 24, 36].includes(Number(b.termMonths)) ? Number(b.termMonths) : 24;
      const seq = await nextSeq(x, 'exec');
      const execId = `EHF-EXE-${LV_CODE[cur.level]}-${areaCode(cur)}-${String(seq).padStart(4, '0')}`;
      Object.assign(patch, {
        status: 'Appointed', execId, cardActive: true, termMonths: term, appointedAt: lagosDate(), appointedAtMs: now,
        validUntil: addMonths(term), applicantMessage: clean(b.message, 400), history: pushHistory(cur, 'Appointed', execId),
      });
      mail(cur.email, cur.name, 'Congratulations: you are appointed ' + cur.position,
        `<p>Dear ${esc(cur.name.split(' ')[0])},</p><p>After screening and review, the Foundation is pleased to appoint you <b>${esc(cur.position)}</b> (${esc(cur.area)}) as a volunteer executive.</p>
         <p>Your Executive ID is <b style="font-size:18px;letter-spacing:1px">${execId}</b>.</p>
         <p>To get your executive card, open our website, choose <b>Become an Executive &rarr; Check my status</b>, enter your reference number <b>${esc(ref)}</b> and your phone number, then tap <b>Generate my Executive Card</b>.</p>
         ${patch.applicantMessage ? '<p>' + esc(patch.applicantMessage) + '</p>' : ''}<p>Thank you for choosing to serve.</p>`);
    }
    else if (act === 'decline') {
      if (appointed) return bad('Revoke the card instead of declining an appointed executive.');
      patch.status = 'Declined'; patch.applicantMessage = clean(b.message, 400); patch.history = pushHistory(cur, 'Declined', patch.applicantMessage);
      mail(cur.email, cur.name, 'Update on your Executive application (' + ref + ')',
        `<p>Dear ${esc(cur.name.split(' ')[0])},</p><p>Thank you for offering to serve as <b>${esc(cur.position)}</b>. After careful review we are not able to appoint you to this position at this time.</p>
         ${patch.applicantMessage ? '<p>' + esc(patch.applicantMessage) + '</p>' : ''}<p>You remain welcome as a member and volunteer, and you may apply again when applications reopen.</p>`);
    }
    else if (act === 'reopen') {
      if (cur.status !== 'Declined') return bad('Only declined applications can be re-opened.');
      patch.status = 'Screening'; patch.applicantMessage = ''; patch.history = pushHistory(cur, 'Screening', 'Re-opened');
    }
    else if (act === 'publish' || act === 'unpublish') {
      if (!appointed) return bad('Only appointed executives can be published.');
      if (act === 'publish' && cur.cardActive === false) return bad('Reinstate the card before publishing.');
      patch.published = act === 'publish';
    }
    else if (act === 'revoke' || act === 'reinstate') {
      if (!appointed) return bad('Only appointed executives have a card.');
      patch.cardActive = act === 'reinstate';
      if (act === 'revoke') patch.published = false;
      patch.history = pushHistory(cur, 'Appointed', act === 'revoke' ? 'Card revoked' : 'Card reinstated');
    }
    else return bad('Unknown action.');

    await docRef.update(patch);
    res.json({ ok: true, application: { ...cur, ...patch } });
  }));
};