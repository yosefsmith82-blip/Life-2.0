// Comfort Zone Passport — main app.
import {
  LEVELS, STAMPS_PER_LEVEL, MOODS, BLOCKERS,
  dailyChallengeIndex, travelPrompt,
} from './data.js';
import { db, requestPersistence, uid } from './db.js';
import { lineChart, tableHTML } from './charts.js';
import {
  isIOS, isStandalone, pushSupported, permission,
  enablePush, disablePush, syncPush, sendTestPush, getSubscription,
} from './push.js';

const VERSION = '1.0.0';

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (id, cls = '') => `<svg class="${cls}" aria-hidden="true"><use href="#i-${id}"/></svg>`;
const pad2 = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const parseKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const todayKey = () => keyOf(new Date());
const monthKey = (y, m) => `${y}-${pad2(m)}`;
const monthOfKey = (k) => k.slice(0, 7);
const addDays = (k, n) => { const d = parseKey(k); d.setDate(d.getDate() + n); return keyOf(d); };
const fmtDay = (k, opts = { weekday: 'long', month: 'long', day: 'numeric' }) => parseKey(k).toLocaleDateString(undefined, opts);
const monthName = (y, m, opts = { month: 'long', year: 'numeric' }) => new Date(y, m - 1, 1).toLocaleDateString(undefined, opts);
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const round1 = (n) => Math.round(n * 10) / 10;
const fmtNum = (n) => (n == null ? '—' : (Math.round(n * 10) / 10).toLocaleString(undefined, { maximumFractionDigits: 1 }));
const plural = (n, w, p = w + 's') => `${n} ${n === 1 ? w : p}`;

function nerveWord(v) {
  if (v <= 1) return 'Totally calm';
  if (v <= 3) return 'A little jittery';
  if (v <= 5) return 'Nervous';
  if (v <= 7) return 'Very nervous';
  if (v <= 9) return 'Heart pounding';
  return 'Terrified';
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
const now = new Date();
const S = {
  stamps: [],
  checkins: {},     // date -> check-in
  reflections: {},  // 'YYYY-MM' -> reflection
  kv: {},
  view: 'today',
  calY: now.getFullYear(), calM: now.getMonth() + 1, calSel: todayKey(), calSlide: '',
  progY: now.getFullYear(), progM: now.getMonth() + 1,
  journalFilter: 'all',
  openLevels: new Set(),
  updateReady: null,
  subscribed: false,
};

const KV_DEFAULTS = {
  intro: '',
  shuffle: null,
  workerUrl: '',
  token: '',
  notif: {
    challenge: { on: true, time: '12:30' },
    checkin: { on: true, time: '21:00' },
    reflection: { on: true, time: '20:00' },
  },
  lastBackup: null,
  backupSnooze: null,
  installDismissed: false,
  reflectSnooze: null,
  weightUnit: 'lb',
  theme: 'auto',
  syncedLevel: null,
};

async function loadAll() {
  const [stamps, checkins, reflections, kvRows] = await Promise.all([
    db.all('stamps'), db.all('checkins'), db.all('reflections'), db.all('kv'),
  ]);
  S.stamps = stamps.sort((a, b) => a.ts - b.ts);
  S.checkins = Object.fromEntries(checkins.map((c) => [c.date, c]));
  S.reflections = Object.fromEntries(reflections.map((r) => [r.month, r]));
  S.kv = { ...structuredClone(KV_DEFAULTS), ...Object.fromEntries(kvRows.map((r) => [r.key, r.value])) };
}

async function setKV(key, value) {
  S.kv[key] = value;
  await db.setKV(key, value);
}

// ---------------------------------------------------------------------------
// Derived data
// ---------------------------------------------------------------------------
function levelCounts(stamps = S.stamps) {
  const c = Array(LEVELS.length + 1).fill(0);
  stamps.forEach((s) => { if (s.level >= 1 && s.level <= LEVELS.length) c[s.level]++; });
  return c;
}
function levelOf(stamps = S.stamps) {
  const c = levelCounts(stamps);
  let L = 1;
  while (L < LEVELS.length && c[L] >= STAMPS_PER_LEVEL) L++;
  return L;
}
const currentLevel = () => levelOf();

function stampsOn(k) { return S.stamps.filter((s) => s.date === k); }
function stampsInMonth(y, m) { const p = monthKey(y, m); return S.stamps.filter((s) => monthOfKey(s.date) === p); }
function checkinsInMonth(y, m) { const p = monthKey(y, m); return Object.values(S.checkins).filter((c) => monthOfKey(c.date) === p).sort((a, b) => a.date.localeCompare(b.date)); }

function activeDays() {
  const set = new Set(S.stamps.map((s) => s.date));
  Object.keys(S.checkins).forEach((d) => set.add(d));
  return set;
}

// Days in a row with a stamp or check-in. Saturdays (Shabbat) never break a streak.
function streak() {
  const days = activeDays();
  let k = todayKey();
  if (!days.has(k)) k = addDays(k, -1);
  let n = 0;
  for (let i = 0; i < 2000; i++) {
    const isSat = parseKey(k).getDay() === 6;
    if (days.has(k)) n++;
    else if (!isSat) break;
    k = addDays(k, -1);
  }
  return n;
}

function todaysChallenge() {
  const L = currentLevel();
  const k = todayKey();
  const d = parseKey(k);
  const sh = S.kv.shuffle && S.kv.shuffle.date === k ? S.kv.shuffle.n : 0;
  const idx = dailyChallengeIndex(L, d.getFullYear(), d.getMonth() + 1, d.getDate(), sh);
  return { level: L, idx, text: LEVELS[L - 1].challenges[idx] };
}

const norm = (t) => String(t || '').trim().toLowerCase();

// Which challenges got easier, and which are still hard (from your own numbers).
function insights(untilKey = todayKey()) {
  const groups = new Map();
  S.stamps.filter((s) => s.date <= untilKey).forEach((s) => {
    const k = norm(s.text);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(s);
  });
  const easier = [], still = [];
  for (const list of groups.values()) {
    list.sort((a, b) => a.ts - b.ts);
    const first = list[0], last = list.at(-1);
    if (list.length >= 2 && first.actual - last.actual >= 1) easier.push({ text: last.text, from: first.actual, to: last.actual, times: list.length });
    if (last.actual >= 6) still.push({ text: last.text, actual: last.actual, times: list.length });
  }
  easier.sort((a, b) => (b.from - b.to) - (a.from - a.to));
  still.sort((a, b) => b.actual - a.actual);
  return { easier: easier.slice(0, 3), still: still.slice(0, 3) };
}

function blockerTally(stamps) {
  const t = {};
  stamps.forEach((s) => (s.blockers || []).forEach((b) => { t[b] = (t[b] || 0) + 1; }));
  return Object.entries(t).sort((a, b) => b[1] - a[1]);
}

// ---------------------------------------------------------------------------
// Photos (stored as Blobs in IndexedDB)
// ---------------------------------------------------------------------------
const photoURLs = new Map();
async function photoURL(id) {
  if (!id) return null;
  if (photoURLs.has(id)) return photoURLs.get(id);
  const row = await db.get('photos', id);
  if (!row) return null;
  const url = URL.createObjectURL(row.blob);
  photoURLs.set(id, url);
  return url;
}
function hydratePhotos(root = document) {
  $$('img[data-photo]', root).forEach(async (img) => {
    const url = await photoURL(img.dataset.photo);
    if (url) img.src = url; else img.closest('.entry-photo, .tl-thumb-wrap')?.remove();
  });
}

// Resize to about 1280 px wide JPEG.
async function resizePhoto(file, maxW = 1280) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('Could not read that photo.'));
      i.src = url;
    });
    const scale = Math.min(1, maxW / img.naturalWidth);
    const w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(img, 0, 0, w, h);
    return await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.84));
  } finally { URL.revokeObjectURL(url); }
}

function pickPhoto() {
  return new Promise((resolve) => {
    const input = $('#photoInput');
    input.value = '';
    input.onchange = async () => {
      const f = input.files && input.files[0];
      if (!f) return resolve(null);
      try { resolve(await resizePhoto(f)); } catch (e) { toast(e.message); resolve(null); }
    };
    input.click();
  });
}

// ---------------------------------------------------------------------------
// UI primitives: toast, sheet, confirm-by-tapping-twice, celebration
// ---------------------------------------------------------------------------
let toastTimer;
function toast(msg, ms = 2400) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

const sheet = $('#sheet'), backdrop = $('#sheetBackdrop'), sheetBody = $('#sheetBody');
let sheetOnClose = null;
function openSheet(html, { onClose } = {}) {
  sheetBody.innerHTML = html;
  sheetBody.scrollTop = 0;
  sheetOnClose = onClose || null;
  sheet.hidden = false; backdrop.hidden = false;
  document.body.classList.add('sheet-open');
  requestAnimationFrame(() => requestAnimationFrame(() => { sheet.classList.add('show'); backdrop.classList.add('show'); }));
}
function closeSheet() {
  sheet.classList.remove('show'); backdrop.classList.remove('show');
  sheet.style.transform = '';
  document.body.classList.remove('sheet-open');
  setTimeout(() => { if (!sheet.classList.contains('show')) { sheet.hidden = true; backdrop.hidden = true; sheetBody.innerHTML = ''; } }, 420);
  const cb = sheetOnClose; sheetOnClose = null; if (cb) cb();
}
backdrop.addEventListener('click', closeSheet);
// Drag the grip down to dismiss.
(() => {
  const grip = $('#sheetGrip');
  let y0 = null, dy = 0;
  grip.addEventListener('pointerdown', (e) => { y0 = e.clientY; dy = 0; sheet.classList.add('dragging'); grip.setPointerCapture(e.pointerId); });
  grip.addEventListener('pointermove', (e) => { if (y0 == null) return; dy = Math.max(0, e.clientY - y0); sheet.style.transform = `translateY(${dy}px)`; });
  const end = () => { if (y0 == null) return; y0 = null; sheet.classList.remove('dragging'); if (dy > 110) closeSheet(); else sheet.style.transform = ''; };
  grip.addEventListener('pointerup', end); grip.addEventListener('pointercancel', end);
})();
const sheetHead = (title, sub = '') => `<div class="sheet-head"><div><h2>${title}</h2>${sub ? `<div class="tiny">${sub}</div>` : ''}</div><button class="icon-btn" data-s="close" aria-label="Close">${icon('x')}</button></div>`;

// "Tap again to confirm" without browser popups.
function armed(btn, label = 'Tap again to confirm') {
  if (btn.classList.contains('armed')) { btn.classList.remove('armed'); clearTimeout(btn._t); return true; }
  btn._label = btn.innerHTML;
  btn.classList.add('armed');
  btn.innerHTML = `${icon('trash')} ${label}`;
  btn._t = setTimeout(() => { btn.classList.remove('armed'); btn.innerHTML = btn._label; }, 3200);
  return false;
}

function celebrate({ title = 'Approved', line = '', small = '' } = {}) {
  const c = $('#celebrate');
  const colors = ['#ff7a3d', '#ffb08a', '#1a8f8a', '#d9a441', '#0e4a4f'];
  const bits = Array.from({ length: 26 }, () => {
    const a = Math.random() * Math.PI * 2, r = 140 + Math.random() * 160;
    return `<i class="confetti" style="background:${colors[Math.floor(Math.random() * colors.length)]};--dx:${Math.cos(a) * r}px;--dy:${Math.sin(a) * r}px;--r:${Math.random() * 720 - 360}deg;animation-delay:${0.25 + Math.random() * 0.15}s"></i>`;
  }).join('');
  c.innerHTML = `${bits}<div class="big"><div class="inner"><div><div class="t1">${esc(title)}</div><div class="t2">${esc(line)}</div><div class="t3">${esc(small)}</div></div></div></div>`;
  clearTimeout(c._t);
  c._t = setTimeout(() => { c.innerHTML = ''; }, 2300);
}

// ---------------------------------------------------------------------------
// Header: passport grid
// ---------------------------------------------------------------------------
function renderPassport() {
  const el = $('#passport');
  el.classList.toggle('hidden-for-view', S.view === 'settings');
  if (S.view === 'settings') return;
  const L = currentLevel();
  const c = levelCounts();
  const lv = LEVELS[L - 1];
  const left = Math.max(0, STAMPS_PER_LEVEL - c[L]);
  const next = LEVELS[L];
  const sub = L === LEVELS.length && c[L] >= STAMPS_PER_LEVEL
    ? 'Every page stamped. Keep exploring.'
    : next ? `${plural(left, 'stamp')} to unlock ${next.name}` : `${plural(left, 'stamp')} to fill your last page`;
  el.innerHTML = `
    <div class="pp-top">
      <div>
        <div class="pp-eyebrow">Level ${L} of ${LEVELS.length} · ${esc(lv.place)}</div>
        <div class="pp-level">${esc(lv.name)}<small>${esc(sub)}</small></div>
      </div>
      <div class="pp-count">${S.stamps.length}<small>stamps</small></div>
    </div>
    <div class="pp-grid">
      ${LEVELS.map((lvl) => {
        const n = Math.min(STAMPS_PER_LEVEL, c[lvl.n]);
        const cls = lvl.n === L ? 'current' : lvl.n > L ? 'locked' : 'done';
        return `<div class="pp-col ${cls}" title="Level ${lvl.n}: ${esc(lvl.name)}">
          <div class="pp-col-n">${lvl.n > L ? icon('lock').replace('<svg', '<svg style="width:11px;height:11px"') : `<b>${lvl.n}</b>`} ${esc(lvl.name)}</div>
          <div class="pp-dots">${Array.from({ length: STAMPS_PER_LEVEL }, (_, i) => `<div class="pp-dot ${i < n ? 'on' : ''}" style="animation-delay:${i * 0.05}s">${i < n ? icon('stamp') : ''}</div>`).join('')}</div>
        </div>`;
      }).join('')}
    </div>`;
}

// ---------------------------------------------------------------------------
// Banners
// ---------------------------------------------------------------------------
function totalEntries() { return S.stamps.length + Object.keys(S.checkins).length + Object.keys(S.reflections).length; }

function renderBanners() {
  const out = [];
  if (S.updateReady) {
    out.push(`<div class="banner teal"><div class="grow"><b>A new version is ready</b>Refresh to get the latest Passport.</div><button class="btn small teal" data-action="apply-update">Refresh</button></div>`);
  }
  if (S.view !== 'settings') {
    if (isIOS && !isStandalone() && !S.kv.installDismissed) {
      out.push(`<div class="banner teal"><div class="grow"><b>Add Passport to your Home Screen</b>Then it works like an app, offline, with reminders.</div><button class="btn small teal" data-action="install-guide">How</button><button class="x" data-action="dismiss-install" aria-label="Dismiss">${icon('x')}</button></div>`);
    }
    const d = new Date();
    const prevY = d.getMonth() === 0 ? d.getFullYear() - 1 : d.getFullYear();
    const prevM = d.getMonth() === 0 ? 12 : d.getMonth();
    const prevKey = monthKey(prevY, prevM);
    const prevHasData = stampsInMonth(prevY, prevM).length || checkinsInMonth(prevY, prevM).length;
    if (S.view === 'today' && d.getDate() <= 7 && prevHasData && !S.reflections[prevKey] && S.kv.reflectSnooze !== prevKey) {
      out.push(`<div class="banner"><div class="grow"><b>Monthly reflection</b>Where you started in ${monthName(prevY, prevM, { month: 'long' })} vs. where you are now.</div><button class="btn small primary" data-action="reflect" data-month="${prevKey}">Reflect</button><button class="x" data-action="snooze-reflect" data-month="${prevKey}" aria-label="Dismiss">${icon('x')}</button></div>`);
    }
    const last = S.kv.lastBackup ? new Date(S.kv.lastBackup) : null;
    const days = last ? (Date.now() - last.getTime()) / 86400000 : Infinity;
    const thisMonth = monthOfKey(todayKey());
    if (S.view === 'today' && totalEntries() >= 3 && days > 30 && S.kv.backupSnooze !== thisMonth) {
      out.push(`<div class="banner"><div class="grow"><b>Time for your monthly backup</b>${last ? `Last one was ${Math.floor(days)} days ago.` : 'Save a copy of your passport, just in case.'}</div><button class="btn small primary" data-action="export">Back up</button><button class="x" data-action="snooze-backup" aria-label="Dismiss">${icon('x')}</button></div>`);
    }
  }
  $('#banners').innerHTML = out.join('');
}

// ---------------------------------------------------------------------------
// TODAY
// ---------------------------------------------------------------------------
function greeting() {
  const h = new Date().getHours();
  if (h < 5) return 'Still up?';
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

function checkinSummaryHTML(c) {
  const mood = MOODS.find((m) => m.v === c.mood);
  const yn = (v) => (v === true ? 'Yes' : v === false ? 'No' : '—');
  return `<div class="checkin-summary">
    <div class="mini-stat"><b>${mood ? mood.emoji : '—'}</b><span>${mood ? mood.label : 'Mood'}</span></div>
    <div class="mini-stat"><b>${yn(c.protein)}</b><span>Protein</span></div>
    <div class="mini-stat"><b>${yn(c.moved)}</b><span>Moved</span></div>
    <div class="mini-stat"><b>${c.sleep != null ? fmtNum(c.sleep) : '—'}</b><span>Sleep h</span></div>
  </div>`;
}

function viewToday() {
  const k = todayKey();
  const d = parseKey(k);
  const ch = todaysChallenge();
  const lv = LEVELS[ch.level - 1];
  const doneToday = stampsOn(k).some((s) => norm(s.text) === norm(ch.text));
  const ci = S.checkins[k];
  const c = levelCounts();
  const toNext = Math.min(STAMPS_PER_LEVEL, c[ch.level]);
  const st = streak();
  const ins = insights();
  const isShabbatTime = d.getDay() === 6 || (d.getDay() === 5 && new Date().getHours() >= 14);
  const todayStamps = stampsOn(k);

  return `<div class="stack">
    <div class="greet">
      <div><h1>${greeting()}</h1><div class="date">${fmtDay(k)}</div></div>
      ${st ? `<div class="streak" title="Days in a row (Shabbat never breaks it)">${icon('flame')} ${st}</div>` : ''}
    </div>

    ${isShabbatTime ? `<div class="card tight postcard" style="grid-template-columns:1fr"><div class="pc-text">Shabbat shalom. Rest is part of growth. The passport will be here after Shabbat.</div></div>` : ''}

    <div class="card challenge-card">
      <div class="card-row">
        <span class="chip coral">${icon('plane')} Level ${ch.level} · ${esc(lv.name)}</span>
      </div>
      ${doneToday ? `<div class="done-badge" aria-label="Done today">${icon('stamp')}</div>` : ''}
      <div class="eyebrow" style="margin-top:14px">Today's challenge</div>
      <p class="challenge-text" id="challengeText">${esc(ch.text)}</p>
      <div class="challenge-actions">
        <button class="btn primary grow" data-action="log-today">${icon('check')} I did it</button>
        <button class="btn ghost" data-action="shuffle" aria-label="Give me a different one">${icon('shuffle')} Different one</button>
      </div>
    </div>

    <div class="card postcard">
      <div>
        <div class="eyebrow" style="margin-bottom:6px">Travel-you says</div>
        <p class="pc-text">${esc(travelPrompt(d.getFullYear(), d.getMonth() + 1, d.getDate()))}</p>
      </div>
      <div class="pc-stamp">${icon('plane')}</div>
    </div>

    <div class="card">
      <div class="card-row">
        <div class="grow">
          <h3>Daily check-in</h3>
          <p class="tiny">${ci ? 'Done for today. You can edit it anytime.' : 'Mood, protein, movement, sleep and a few honest lines.'}</p>
        </div>
        <button class="btn ${ci ? 'ghost' : 'teal'} small" data-action="checkin" data-date="${k}">${ci ? icon('edit') + ' Edit' : 'Start'}</button>
      </div>
      ${ci ? checkinSummaryHTML(ci) : ''}
      ${ci && ci.liked ? `<p class="quote">“${esc(ci.liked)}”</p>` : ''}
    </div>

    <div class="card">
      <div class="card-row" style="margin-bottom:10px">
        <div class="grow"><h3>Level ${ch.level} progress</h3>
        <p class="tiny">${ch.level < LEVELS.length ? `${toNext} of ${STAMPS_PER_LEVEL} stamps · repeats count` : `${c[ch.level]} stamps on your final level`}</p></div>
        <div class="pp-count" style="color:var(--coral-deep);font-size:24px">${toNext}/${STAMPS_PER_LEVEL}</div>
      </div>
      <div class="bar"><span style="width:${(toNext / STAMPS_PER_LEVEL) * 100}%"></span></div>
      ${todayStamps.length ? `<p class="tiny" style="margin-top:10px">${icon('stamp').replace('<svg', '<svg style="width:14px;height:14px;vertical-align:-2px;color:var(--coral)"')} ${plural(todayStamps.length, 'stamp')} today</p>` : ''}
    </div>

    ${ins.easier.length ? `<div class="card">
      <div class="eyebrow">Getting easier ${icon('sparkle').replace('<svg', '<svg style="width:14px;height:14px;vertical-align:-2px;color:var(--gold)"')}</div>
      <p style="margin-top:6px;font-size:15.5px"><b>${esc(ins.easier[0].text)}</b></p>
      <p class="tiny" style="margin-top:2px">First time it felt like a ${ins.easier[0].from}/10. Last time: ${ins.easier[0].to}/10.</p>
    </div>` : ''}

    <button class="btn outline block" data-action="log-custom">${icon('plus')} Log something else</button>
  </div>`;
}

// ---------------------------------------------------------------------------
// LADDER
// ---------------------------------------------------------------------------
function viewLadder() {
  const L = currentLevel();
  const c = levelCounts();
  if (!S.openLevels.size) S.openLevels.add(L);
  const counts = {};
  S.stamps.forEach((s) => { const k = `${s.level}:${norm(s.text)}`; counts[k] = (counts[k] || 0) + 1; });

  return `<div class="stack">
    <div class="section-title" style="margin-top:4px"><h2>Your ladder</h2><span class="sub">About 5 stamps unlock the next level</span></div>
    ${LEVELS.map((lv) => {
      const state = lv.n < L ? 'done' : lv.n === L ? 'current' : 'locked';
      const open = S.openLevels.has(lv.n);
      const n = Math.min(STAMPS_PER_LEVEL, c[lv.n]);
      return `<div class="card level-card ${state} ${open ? 'open' : ''}">
        <button class="level-head" data-action="toggle-level" data-level="${lv.n}" aria-expanded="${open}">
          <div class="level-badge">${state === 'locked' ? icon('lock') : lv.n}</div>
          <div class="grow">
            <div class="eyebrow">${state === 'done' ? 'Completed' : state === 'current' ? 'You are here' : 'Locked'} · ${esc(lv.place)}</div>
            <h3>${esc(lv.name)}</h3>
            <div class="tl">${esc(lv.tagline)}</div>
          </div>
          ${icon('right', 'chev')}
        </button>
        <div class="level-progress"><div class="bar"><span style="width:${(n / STAMPS_PER_LEVEL) * 100}%"></span></div><span class="tiny">${c[lv.n]} ${c[lv.n] === 1 ? 'stamp' : 'stamps'}</span></div>
        <div class="level-body"><div><div class="level-inner">
          ${state === 'locked' ? `<div class="locked-note">${icon('lock')} Unlocks after ${STAMPS_PER_LEVEL} stamps at level ${lv.n - 1}. Have a look ahead.</div>` : ''}
          ${lv.challenges.map((t, i) => {
            const cnt = counts[`${lv.n}:${norm(t)}`] || 0;
            return `<button class="ch-item ${cnt ? 'did' : ''}" ${state === 'locked' ? 'disabled style="opacity:.6"' : ''} data-action="log-ladder" data-level="${lv.n}" data-idx="${i}">
              <span class="num">${cnt ? icon('check').replace('<svg', '<svg style="width:15px;height:15px"') : i + 1}</span>
              <span class="txt">${esc(t)}</span>
              ${cnt ? `<span class="count">×${cnt}</span>` : ''}
            </button>`;
          }).join('')}
          ${lv.hasIntro ? `
            <div class="intro-box">
              <h4>My 20-second intro</h4>
              <p class="tiny" style="margin-bottom:8px">Name, one thing you do, one thing you love, one question back. Practice it out loud.</p>
              <textarea class="input" id="introText" rows="4" placeholder="Hi, I'm … I work on … Lately I've been really into … What about you, what brings you here?">${esc(S.kv.intro)}</textarea>
              <p class="tiny" id="introSaved" style="margin-top:6px;opacity:0;transition:opacity .3s">Saved</p>
            </div>
            <div class="starters">
              <h4>Conversation starters</h4>
              <p class="tiny" style="margin-bottom:8px">Tap one to copy it.</p>
              <ul>${lv.starters.map((s) => `<li><button data-action="copy" data-text="${esc(s)}">${esc(s)}</button></li>`).join('')}</ul>
            </div>` : ''}
        </div></div></div>
      </div>`;
    }).join('')}
    <button class="btn primary block" data-action="log-custom">${icon('plus')} Log something else</button>
  </div>`;
}

// ---------------------------------------------------------------------------
// LOG A STAMP (sheet)
// ---------------------------------------------------------------------------
function openLogSheet({ text = '', level = currentLevel(), challengeIdx = null, date = todayKey(), edit = null } = {}) {
  const L = currentLevel();
  const f = edit
    ? { ...edit, blockers: [...(edit.blockers || [])], photoBlob: null, removePhoto: false }
    : { text, level, challengeIdx, date, expected: 5, actual: 4, note: '', hard: '', blockers: [], photoId: null, photoBlob: null };
  const isCustom = f.challengeIdx == null;
  let previewURL = null;
  const maxLevel = Math.max(L, f.level);

  const html = () => `
    ${sheetHead(edit ? 'Edit stamp' : 'Log a stamp', date === todayKey() && !edit ? 'Every brave thing counts.' : fmtDay(f.date))}
    <div class="field">
      <label for="f-text">What I did</label>
      <textarea class="input" id="f-text" rows="2" placeholder="e.g. Asked a stranger for a coffee recommendation">${esc(f.text)}</textarea>
    </div>
    <div class="field">
      <div class="label">Level</div>
      <div class="seg coral" id="f-level">${LEVELS.map((lv) => `<button type="button" data-lv="${lv.n}" class="${f.level === lv.n ? 'on' : ''}" ${lv.n > maxLevel ? 'disabled' : ''}>${lv.n}</button>`).join('')}</div>
    </div>
    <div class="field">
      <div class="label">How nervous did I expect to be?</div>
      ${nerveHTML('expected', f.expected)}
    </div>
    <div class="field">
      <div class="label">How nervous was I actually?</div>
      ${nerveHTML('actual', f.actual)}
      <p class="tiny" id="f-gap"></p>
    </div>
    <div class="field">
      <div class="label">What made it hard? <span class="hint">optional</span></div>
      <div class="tags" id="f-blockers">${BLOCKERS.map((b) => `<button type="button" class="${f.blockers.includes(b) ? 'on' : ''}" data-b="${esc(b)}">${esc(b)}</button>`).join('')}</div>
    </div>
    <div class="field">
      <label for="f-note">Note</label>
      <textarea class="input" id="f-note" rows="3" placeholder="How did it go? What surprised you?">${esc(f.note)}</textarea>
    </div>
    <div class="field">
      <div class="label">Photo <span class="hint">optional</span></div>
      <div id="f-photo"></div>
    </div>
    <div class="sheet-actions">
      <button class="btn outline" data-s="close">Cancel</button>
      <button class="btn primary grow" data-s="save">${icon('stamp')} ${edit ? 'Save changes' : 'Stamp it'}</button>
    </div>`;

  openSheet(html(), { onClose: () => { if (previewURL) URL.revokeObjectURL(previewURL); } });
  bindNerve('expected', (v) => { f.expected = v; gap(); });
  bindNerve('actual', (v) => { f.actual = v; gap(); });
  function gap() {
    const g = f.expected - f.actual;
    $('#f-gap').textContent = g > 0 ? `It was ${g} ${g === 1 ? 'point' : 'points'} easier than you feared.` : g < 0 ? `Harder than expected, and you did it anyway.` : 'Right on the money.';
  }
  gap();

  async function drawPhoto() {
    const box = $('#f-photo');
    let src = null;
    if (f.photoBlob) { if (previewURL) URL.revokeObjectURL(previewURL); previewURL = URL.createObjectURL(f.photoBlob); src = previewURL; }
    else if (f.photoId && !f.removePhoto) src = await photoURL(f.photoId);
    box.innerHTML = src
      ? `<div class="photo-preview"><img src="${src}" alt="Stamp photo"><button class="x" data-s="rm-photo" aria-label="Remove photo">${icon('x')}</button></div>`
      : `<button class="btn outline block" data-s="photo">${icon('camera')} Add a photo</button>`;
  }
  drawPhoto();

  sheetBody.onclick = async (e) => {
    const t = e.target.closest('[data-s],[data-lv],[data-b]');
    if (!t) return;
    if (t.dataset.lv) { f.level = +t.dataset.lv; $$('#f-level button').forEach((b) => b.classList.toggle('on', b === t)); return; }
    if (t.dataset.b) { const b = t.dataset.b; f.blockers = f.blockers.includes(b) ? f.blockers.filter((x) => x !== b) : [...f.blockers, b]; t.classList.toggle('on'); return; }
    const a = t.dataset.s;
    if (a === 'close') closeSheet();
    if (a === 'photo') { const blob = await pickPhoto(); if (blob) { f.photoBlob = blob; f.removePhoto = false; drawPhoto(); } }
    if (a === 'rm-photo') { f.photoBlob = null; f.removePhoto = true; drawPhoto(); }
    if (a === 'save') {
      f.text = $('#f-text').value.trim();
      f.note = $('#f-note').value.trim();
      if (!f.text) { $('#f-text').focus(); toast('Write what you did first'); return; }
      t.disabled = true;
      await saveStamp(f, edit, isCustom);
    }
  };
}

function nerveHTML(id, v) {
  return `<div class="nerve">
    <div class="nerve-top"><span class="nerve-face" id="nw-${id}">${nerveWord(v)}</span><span class="nerve-val" id="nv-${id}">${v}</span></div>
    <input type="range" min="0" max="10" step="1" value="${v}" id="nr-${id}" aria-label="${id} nervousness 0 to 10">
    <div class="nerve-scale"><span>0 calm</span><span>5</span><span>10 terrified</span></div>
  </div>`;
}
function bindNerve(id, onChange) {
  const r = $(`#nr-${id}`);
  const paint = () => {
    const v = +r.value;
    $(`#nv-${id}`).textContent = v;
    $(`#nw-${id}`).textContent = nerveWord(v);
    $(`#nv-${id}`).style.color = v >= 7 ? 'var(--coral-deep)' : v >= 4 ? 'var(--gold)' : '#1a8f8a';
  };
  r.addEventListener('input', () => { paint(); onChange(+r.value); });
  paint();
}

async function saveStamp(f, edit, isCustom) {
  const before = currentLevel();
  let photoId = f.photoId || null;
  if (f.removePhoto && photoId) { await db.del('photos', photoId); photoURLs.delete(photoId); photoId = null; }
  if (f.photoBlob) {
    if (photoId) { await db.del('photos', photoId); photoURLs.delete(photoId); }
    photoId = uid();
    await db.put('photos', { id: photoId, blob: f.photoBlob, type: 'image/jpeg', created: Date.now() });
  }
  const isToday = f.date === todayKey();
  const stamp = {
    id: edit ? edit.id : uid(),
    date: f.date,
    ts: edit ? edit.ts : (isToday ? Date.now() : parseKey(f.date).getTime() + 12 * 3600000),
    text: f.text,
    level: f.level,
    challengeIdx: isCustom ? null : f.challengeIdx,
    custom: isCustom,
    expected: f.expected,
    actual: f.actual,
    blockers: f.blockers,
    note: f.note,
    photoId,
  };
  await db.put('stamps', stamp);
  await loadAll();
  closeSheet();
  const after = currentLevel();
  if (!edit) {
    if (after > before) {
      celebrate({ title: 'Level up', line: `Welcome to ${LEVELS[after - 1].name}`, small: `Level ${after} unlocked` });
      S.openLevels = new Set([after]);
    } else {
      celebrate({ title: 'Approved', line: `Level ${stamp.level} · ${LEVELS[stamp.level - 1].name}`, small: fmtDay(stamp.date, { month: 'short', day: 'numeric', year: 'numeric' }).toUpperCase() });
    }
  } else toast('Stamp updated');
  render({ animate: false });
  pushSync();
}

// ---------------------------------------------------------------------------
// DAILY CHECK-IN (sheet)
// ---------------------------------------------------------------------------
function openCheckinSheet(date = todayKey()) {
  const prev = S.checkins[date];
  const lastSleep = Object.values(S.checkins).sort((a, b) => b.date.localeCompare(a.date)).find((c) => c.sleep != null)?.sleep;
  const f = prev ? { ...prev } : { date, mood: null, protein: null, moved: null, sleep: lastSleep ?? 7.5, weight: null, feel: '', liked: '', hard: '', easy: '' };
  const unit = S.kv.weightUnit;

  openSheet(`
    ${sheetHead('Daily check-in', fmtDay(date))}
    <div class="field">
      <div class="label">Mood</div>
      <div class="moods" id="c-mood">${MOODS.map((m) => `<button type="button" data-mood="${m.v}" class="${f.mood === m.v ? 'on' : ''}"><span>${m.emoji}</span><span>${m.label}</span></button>`).join('')}</div>
    </div>
    <div class="row">
      <div class="field"><div class="label">Hit my protein goal?</div>${ynHTML('protein', f.protein)}</div>
      <div class="field"><div class="label">Moved today?</div>${ynHTML('moved', f.moved)}</div>
    </div>
    <div class="row">
      <div class="field"><div class="label">Sleep (hours)</div>
        <div class="stepper"><button type="button" data-step="-0.5" aria-label="Less sleep">−</button><output id="c-sleep">${fmtNum(f.sleep)}</output><button type="button" data-step="0.5" aria-label="More sleep">+</button></div>
      </div>
      <div class="field"><label for="c-weight">Weight (${unit}) <span class="hint">optional</span></label>
        <input class="input" id="c-weight" type="number" inputmode="decimal" step="0.1" min="0" placeholder="—" value="${f.weight ?? ''}">
      </div>
    </div>
    <div class="field"><label for="c-feel">How did I feel today? Am I improving?</label>
      <textarea class="input" id="c-feel" rows="3" placeholder="Be honest and kind with yourself.">${esc(f.feel)}</textarea></div>
    <div class="field"><label for="c-liked">One thing I liked about myself today</label>
      <textarea class="input" id="c-liked" rows="2" placeholder="Big or small, it counts.">${esc(f.liked)}</textarea></div>
    <div class="row">
      <div class="field"><label for="c-hard">What was hard? <span class="hint">optional</span></label>
        <textarea class="input" id="c-hard" rows="2" placeholder="What made today tough">${esc(f.hard)}</textarea></div>
      <div class="field"><label for="c-easy">What felt easier? <span class="hint">optional</span></label>
        <textarea class="input" id="c-easy" rows="2" placeholder="Anything that flowed">${esc(f.easy)}</textarea></div>
    </div>
    <div class="sheet-actions">
      <button class="btn outline" data-s="close">Cancel</button>
      <button class="btn teal grow" data-s="save">${icon('check')} Save check-in</button>
    </div>`);

  sheetBody.onclick = async (e) => {
    const t = e.target.closest('[data-s],[data-mood],[data-yn],[data-step]');
    if (!t) return;
    if (t.dataset.mood) { f.mood = +t.dataset.mood; $$('#c-mood button').forEach((b) => b.classList.toggle('on', b === t)); return; }
    if (t.dataset.yn) {
      const [k, v] = t.dataset.yn.split(':');
      const val = v === 'yes';
      f[k] = f[k] === val ? null : val;
      $$(`[data-yn^="${k}:"]`).forEach((b) => b.classList.toggle('on', f[k] === (b.dataset.yn.endsWith('yes'))));
      return;
    }
    if (t.dataset.step) { f.sleep = Math.min(16, Math.max(0, (f.sleep || 0) + +t.dataset.step)); $('#c-sleep').textContent = fmtNum(f.sleep); return; }
    if (t.dataset.s === 'close') closeSheet();
    if (t.dataset.s === 'save') {
      const w = parseFloat($('#c-weight').value);
      Object.assign(f, {
        weight: Number.isFinite(w) && w > 0 ? round1(w) : null,
        feel: $('#c-feel').value.trim(), liked: $('#c-liked').value.trim(),
        hard: $('#c-hard').value.trim(), easy: $('#c-easy').value.trim(),
        updatedAt: Date.now(),
      });
      await db.put('checkins', f);
      await loadAll();
      closeSheet();
      toast(prev ? 'Check-in updated' : 'Checked in. Proud of you.');
      render({ animate: false });
    }
  };
}
function ynHTML(k, v) {
  return `<div class="yesno"><button type="button" class="yes ${v === true ? 'on' : ''}" data-yn="${k}:yes">Yes</button><button type="button" class="no ${v === false ? 'on' : ''}" data-yn="${k}:no">No</button></div>`;
}

// ---------------------------------------------------------------------------
// MONTHLY REFLECTION (sheet)
// ---------------------------------------------------------------------------
const REFLECT_QS = [
  ['started', 'Where I started this month', 'How did I feel about stepping out at the start of the month?'],
  ['now', 'Where I am now', 'What is different now?'],
  ['proud', 'A moment I\'m proud of', 'The one you will remember.'],
  ['hard', 'What was hard', 'The things that took real effort.'],
  ['easy', 'What was easy', 'What came more naturally than expected?'],
  ['easier', 'What became easier', 'Something that used to scare you more.'],
  ['stillHard', 'What\'s still making it hard', 'Be specific: a situation, a feeling, a thought.'],
  ['holdingBack', 'What\'s holding me back', 'Beliefs, habits, people, energy, time…'],
  ['next', 'What I\'ll try next month', 'One or two concrete things.'],
];

function openReflectionSheet(month) {
  const [y, m] = month.split('-').map(Number);
  const r = S.reflections[month] || { month };
  const end = keyOf(new Date(y, m, 0));
  const ins = insights(end);
  const tally = blockerTally(stampsInMonth(y, m));
  const hint = {
    easier: ins.easier.length ? `Your numbers say: “${ins.easier[0].text}” went from ${ins.easier[0].from} to ${ins.easier[0].to}.` : '',
    stillHard: ins.still.length ? `Still feels high: “${ins.still[0].text}” (${ins.still[0].actual}/10).` : '',
    holdingBack: tally.length ? `Most tagged this month: ${tally.slice(0, 2).map(([b, n]) => `${b} (${n})`).join(', ')}.` : '',
  };
  openSheet(`
    ${sheetHead('Monthly reflection', monthName(y, m))}
    ${REFLECT_QS.map(([k, label, ph]) => `<div class="field"><label for="r-${k}">${label}</label>
      ${hint[k] ? `<span class="hint">${icon('sparkle').replace('<svg', '<svg style="width:12px;height:12px;vertical-align:-1px;color:var(--gold)"')} ${esc(hint[k])}</span>` : ''}
      <textarea class="input" id="r-${k}" rows="3" placeholder="${esc(ph)}">${esc(r[k] || '')}</textarea></div>`).join('')}
    <div class="sheet-actions">
      <button class="btn outline" data-s="close">Cancel</button>
      <button class="btn primary grow" data-s="save">${icon('check')} Save reflection</button>
    </div>`);
  sheetBody.onclick = async (e) => {
    const t = e.target.closest('[data-s]');
    if (!t) return;
    if (t.dataset.s === 'close') closeSheet();
    if (t.dataset.s === 'save') {
      const out = { month, updatedAt: Date.now() };
      REFLECT_QS.forEach(([k]) => { out[k] = $(`#r-${k}`).value.trim(); });
      await db.put('reflections', out);
      await loadAll();
      closeSheet();
      toast('Reflection saved');
      render({ animate: false });
    }
  };
}

// ---------------------------------------------------------------------------
// Entry renderers (shared by Calendar and Journal)
// ---------------------------------------------------------------------------
function eaHTML(s) {
  return `<div class="ea">
    <span>Expected</span><div class="track exp"><span style="width:${s.expected * 10}%"></span></div><b>${s.expected}</b>
    <span>Actually</span><div class="track act"><span style="width:${Math.max(s.actual * 10, 2)}%"></span></div><b>${s.actual}</b>
  </div>`;
}

function stampEntryHTML(s, { actions = true } = {}) {
  const lv = LEVELS[s.level - 1];
  return `<div class="entry">
    <div class="entry-head">
      <span style="color:var(--coral);width:34px;height:34px;flex:none;transform:rotate(-10deg)">${icon('stamp').replace('<svg', '<svg style="width:34px;height:34px"')}</span>
      <div class="grow">
        <div class="entry-title">${esc(s.text)}</div>
        <div class="entry-meta">Level ${s.level} · ${esc(lv ? lv.name : '')}${s.custom ? ' · custom' : ''}</div>
      </div>
    </div>
    ${eaHTML(s)}
    ${(s.blockers || []).length ? `<div class="pill-row">${s.blockers.map((b) => `<span class="pill hard">${esc(b)}</span>`).join('')}</div>` : ''}
    ${s.note ? `<p class="entry-note">${esc(s.note)}</p>` : ''}
    ${s.photoId ? `<div class="entry-photo"><img data-photo="${s.photoId}" alt="Photo for this stamp" loading="lazy"></div>` : ''}
    ${actions ? `<div class="entry-actions">
      <button class="btn ghost small" data-action="edit-stamp" data-id="${s.id}">${icon('edit')} Edit</button>
      <button class="btn danger small" data-action="del-stamp" data-id="${s.id}">${icon('trash')} Remove</button>
    </div>` : ''}
  </div>`;
}

function checkinEntryHTML(c, { actions = true } = {}) {
  const qa = [
    ['How I felt', c.feel], ['I liked about myself', c.liked], ['What was hard', c.hard], ['What felt easier', c.easy],
  ].filter(([, v]) => v);
  return `<div class="entry">
    <div class="entry-head"><div class="grow"><div class="entry-title">Daily check-in</div>
      <div class="entry-meta">${c.weight != null ? `Weight ${fmtNum(c.weight)} ${S.kv.weightUnit}` : 'No weight logged'}</div></div></div>
    ${checkinSummaryHTML(c)}
    ${qa.length ? `<div class="qa">${qa.map(([k, v]) => `<div><b>${k}</b><p>${esc(v)}</p></div>`).join('')}</div>` : ''}
    ${actions ? `<div class="entry-actions">
      <button class="btn ghost small" data-action="checkin" data-date="${c.date}">${icon('edit')} Edit</button>
      <button class="btn danger small" data-action="del-checkin" data-date="${c.date}">${icon('trash')} Remove</button>
    </div>` : ''}
  </div>`;
}

// ---------------------------------------------------------------------------
// CALENDAR
// ---------------------------------------------------------------------------
function viewCalendar() {
  const y = S.calY, m = S.calM;
  const first = new Date(y, m - 1, 1);
  const daysIn = new Date(y, m, 0).getDate();
  const lead = first.getDay();
  const tk = todayKey();
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push('<div class="cal-day out"></div>');
  for (let d = 1; d <= daysIn; d++) {
    const k = `${y}-${pad2(m)}-${pad2(d)}`;
    const hasS = S.stamps.some((s) => s.date === k);
    const ci = S.checkins[k];
    const dots = `${hasS ? '<i class="s"></i>' : ''}${ci ? '<i class="j"></i>' : ''}${ci && ci.weight != null ? '<i class="w"></i>' : ''}`;
    const dow = new Date(y, m - 1, d).getDay();
    cells.push(`<button class="cal-day ${k === tk ? 'today' : ''} ${k === S.calSel ? 'sel' : ''} ${dow === 6 ? 'shabbat' : ''} ${k > tk ? 'future' : ''}" data-action="cal-day" data-date="${k}" aria-label="${fmtDay(k)}">${d}<span class="dots">${dots}</span></button>`);
  }
  const monthStamps = stampsInMonth(y, m).length;
  const monthJ = checkinsInMonth(y, m).length;
  const slide = S.calSlide ? `slide-${S.calSlide}` : '';
  S.calSlide = '';

  return `<div class="stack">
    <div class="month-nav">
      <button class="icon-btn" data-action="cal-prev" aria-label="Previous month">${icon('left')}</button>
      <div style="text-align:center"><h2>${monthName(y, m, { month: 'long' })}</h2><div class="tiny">${y} · ${plural(monthStamps, 'stamp')} · ${monthJ} journaled</div></div>
      <button class="icon-btn" data-action="cal-next" aria-label="Next month">${icon('right')}</button>
    </div>
    <div class="card cal" id="calCard">
      <div class="cal-dow">${['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d) => `<div>${d}</div>`).join('')}</div>
      <div class="cal-grid ${slide}">${cells.join('')}</div>
      <div class="legend"><span><i style="background:var(--dot-stamp)"></i>Stamp</span><span><i style="background:var(--dot-journal)"></i>Journal</span><span><i style="background:var(--dot-weight)"></i>Weight</span></div>
    </div>
    ${dayDetailHTML(S.calSel)}
  </div>`;
}

function dayDetailHTML(k) {
  if (!k) return '';
  const st = stampsOn(k);
  const ci = S.checkins[k];
  const future = k > todayKey();
  return `<div class="card day-detail" id="dayDetail">
    <div class="card-row" style="margin-bottom:6px">
      <div class="grow"><div class="eyebrow">${k === todayKey() ? 'Today' : parseKey(k).getDay() === 6 ? 'Shabbat' : ''}</div><h3>${fmtDay(k)}</h3></div>
    </div>
    ${!st.length && !ci ? `<div class="empty"><div class="big-ic">${icon('stamp')}</div><b>${future ? 'Not here yet' : 'Nothing logged'}</b>${future ? 'This day is still ahead of you.' : 'A blank page. Add a stamp or a check-in for this day.'}</div>` : ''}
    ${st.map((s) => stampEntryHTML(s)).join('')}
    ${ci ? checkinEntryHTML(ci) : ''}
    ${future ? '' : `<div class="row" style="margin-top:12px">
      <button class="btn outline small" data-action="log-on-day" data-date="${k}">${icon('plus')} Stamp</button>
      ${ci ? '' : `<button class="btn outline small" data-action="checkin" data-date="${k}">${icon('plus')} Check-in</button>`}
    </div>`}
  </div>`;
}

// ---------------------------------------------------------------------------
// JOURNAL (timeline of everything)
// ---------------------------------------------------------------------------
const JOURNAL_FILTERS = [
  ['all', 'Everything'], ['stamps', 'Stamps'], ['checkins', 'Check-ins'], ['hard', 'Hard moments'], ['wins', 'Wins'], ['reflections', 'Reflections'],
];

function journalItems() {
  const items = [];
  S.stamps.forEach((s) => items.push({ type: 'stamp', date: s.date, sort: s.ts, s }));
  Object.values(S.checkins).forEach((c) => items.push({ type: 'checkin', date: c.date, sort: parseKey(c.date).getTime() + 22 * 3600000, c }));
  Object.values(S.reflections).forEach((r) => {
    const [y, m] = r.month.split('-').map(Number);
    items.push({ type: 'reflection', date: keyOf(new Date(y, m, 0)), sort: new Date(y, m, 0).getTime() + 23.9 * 3600000, r });
  });
  const f = S.journalFilter;
  return items.filter((it) => {
    if (f === 'stamps') return it.type === 'stamp';
    if (f === 'checkins') return it.type === 'checkin';
    if (f === 'reflections') return it.type === 'reflection';
    if (f === 'hard') return (it.type === 'stamp' && ((it.s.blockers || []).length || it.s.actual >= 7)) || (it.type === 'checkin' && it.c.hard) || (it.type === 'reflection' && (it.r.hard || it.r.stillHard || it.r.holdingBack));
    if (f === 'wins') return (it.type === 'stamp' && it.s.expected - it.s.actual >= 2) || (it.type === 'checkin' && (it.c.liked || it.c.easy)) || (it.type === 'reflection' && (it.r.proud || it.r.easier));
    return true;
  }).sort((a, b) => b.sort - a.sort);
}

function viewJournal() {
  const items = journalItems();
  const groups = [];
  items.forEach((it) => {
    const mk = monthOfKey(it.date);
    if (!groups.length || groups.at(-1).mk !== mk) groups.push({ mk, list: [] });
    groups.at(-1).list.push(it);
  });
  const f = S.journalFilter;
  const tk = todayKey();
  return `<div class="stack">
    <div class="section-title" style="margin-top:4px"><h2>Journal</h2><span class="sub">${plural(items.length, 'entry', 'entries')}</span></div>
    <div class="filter-row">${JOURNAL_FILTERS.map(([k, l]) => `<button class="${f === k ? 'on' : ''}" data-action="jfilter" data-f="${k}">${l}</button>`).join('')}</div>
    ${!S.checkins[tk] ? `<button class="btn teal block" data-action="checkin" data-date="${tk}">${icon('journal')} Write today's check-in</button>` : ''}
    ${!items.length ? `<div class="card empty"><div class="big-ic">${icon('journal')}</div><b>${f === 'all' ? 'Your story starts here' : 'Nothing here yet'}</b>${f === 'all' ? 'Log a stamp or do a check-in and it will show up in your journal.' : 'Try another filter.'}</div>` : ''}
    ${groups.map((g) => {
      const [y, m] = g.mk.split('-').map(Number);
      return `<div><div class="month-label">${monthName(y, m)}</div>
        <div class="timeline">${g.list.map(journalItemHTML).join('')}</div></div>`;
    }).join('')}
  </div>`;
}

function journalItemHTML(it) {
  const date = fmtDay(it.date, { weekday: 'short', month: 'short', day: 'numeric' });
  if (it.type === 'stamp') {
    const s = it.s;
    const gap = s.expected - s.actual;
    return `<div class="tl-item stamp"><button class="card" style="width:100%;text-align:left" data-action="goto-day" data-date="${s.date}">
      <div class="card-row" style="align-items:flex-start">
        <div class="grow">
          <div class="tl-date">${date} · Stamp · L${s.level}</div>
          <div class="entry-title" style="margin-top:4px">${esc(s.text)}</div>
          <div class="pill-row">
            <span class="pill">Expected ${s.expected} → felt ${s.actual}</span>
            ${gap >= 2 ? '<span class="pill easy">Easier than feared</span>' : gap <= -2 ? '<span class="pill hard">Harder than expected</span>' : ''}
            ${(s.blockers || []).map((b) => `<span class="pill hard">${esc(b)}</span>`).join('')}
          </div>
          ${s.note ? `<p class="entry-note">${esc(s.note)}</p>` : ''}
        </div>
        ${s.photoId ? `<span class="tl-thumb-wrap"><img class="tl-thumb" data-photo="${s.photoId}" alt="" loading="lazy"></span>` : ''}
      </div></button></div>`;
  }
  if (it.type === 'checkin') {
    const c = it.c;
    const mood = MOODS.find((x) => x.v === c.mood);
    const pills = [
      c.protein === true ? '<span class="pill easy">Protein ✓</span>' : '',
      c.moved === true ? '<span class="pill easy">Moved ✓</span>' : '',
      c.sleep != null ? `<span class="pill">${fmtNum(c.sleep)}h sleep</span>` : '',
      c.weight != null ? `<span class="pill">${fmtNum(c.weight)} ${S.kv.weightUnit}</span>` : '',
    ].join('');
    return `<div class="tl-item"><button class="card" style="width:100%;text-align:left" data-action="goto-day" data-date="${c.date}">
      <div class="tl-date">${date} · Check-in ${mood ? `· ${mood.emoji} ${mood.label}` : ''}</div>
      ${c.feel ? `<p class="quote">${esc(c.feel)}</p>` : ''}
      ${c.liked ? `<p class="entry-note">💛 ${esc(c.liked)}</p>` : ''}
      ${c.hard ? `<p class="entry-note"><b>Hard:</b> ${esc(c.hard)}</p>` : ''}
      ${c.easy ? `<p class="entry-note"><b>Easier:</b> ${esc(c.easy)}</p>` : ''}
      <div class="pill-row">${pills}</div>
    </button></div>`;
  }
  const r = it.r;
  const [y, m] = r.month.split('-').map(Number);
  const shown = REFLECT_QS.filter(([k]) => r[k]).slice(0, 4);
  return `<div class="tl-item reflection"><button class="card" style="width:100%;text-align:left" data-action="reflect" data-month="${r.month}">
    <div class="tl-date">${monthName(y, m)} · Monthly reflection</div>
    ${shown.map(([k, label]) => `<div class="reflect-q"><b>${label}</b><p>${esc(r[k])}</p></div>`).join('')}
  </button></div>`;
}

// ---------------------------------------------------------------------------
// PROGRESS
// ---------------------------------------------------------------------------
function viewProgress() {
  const y = S.progY, m = S.progM;
  const mk = monthKey(y, m);
  const startKey = `${mk}-01`;
  const endKey = keyOf(new Date(y, m, 0));
  const st = stampsInMonth(y, m);
  const ci = checkinsInMonth(y, m);
  const lvStart = levelOf(S.stamps.filter((s) => s.date < startKey));
  const lvEnd = levelOf(S.stamps.filter((s) => s.date <= endKey));
  const weights = ci.filter((c) => c.weight != null);
  const wDelta = weights.length >= 2 ? weights.at(-1).weight - weights[0].weight : null;
  const unit = S.kv.weightUnit;
  const protein = ci.filter((c) => c.protein === true).length;
  const moved = ci.filter((c) => c.moved === true).length;
  const sleepAvg = avg(ci.filter((c) => c.sleep != null).map((c) => c.sleep));
  const moodAvg = avg(ci.filter((c) => c.mood).map((c) => c.mood));
  const moodE = moodAvg ? MOODS[Math.round(moodAvg) - 1] : null;
  const expAvg = avg(st.map((s) => s.expected));
  const actAvg = avg(st.map((s) => s.actual));
  const isCurrent = mk === monthOfKey(todayKey());
  const daysSoFar = isCurrent ? new Date().getDate() : new Date(y, m, 0).getDate();
  const ins = insights(endKey);
  const tally = blockerTally(st);
  const bestGap = [...st].sort((a, b) => (b.expected - b.actual) - (a.expected - a.actual))[0];
  const refl = S.reflections[mk];
  const canNext = mk < monthOfKey(todayKey());

  const verdict = expAvg == null ? '' : (() => {
    const d = expAvg - actAvg;
    if (d >= 0.3) return `On average it felt <b>${fmtNum(d)} ${round1(d) === 1 ? 'point' : 'points'} easier</b> than you feared. Your brain overestimates the scary part.`;
    if (d <= -0.3) return `It felt <b>${fmtNum(-d)} points harder</b> than expected, and you still showed up. That counts double.`;
    return 'Your predictions were <b>spot on</b> this month. You know yourself well.';
  })();

  return `<div class="stack">
    <div class="month-nav">
      <button class="icon-btn" data-action="prog-prev" aria-label="Previous month">${icon('left')}</button>
      <div style="text-align:center"><h2>${monthName(y, m, { month: 'long' })}</h2><div class="tiny">${y}${isCurrent ? ' · so far' : ''}</div></div>
      <button class="icon-btn" data-action="prog-next" aria-label="Next month" ${canNext ? '' : 'disabled style="opacity:.3"'}>${icon('right')}</button>
    </div>

    <div class="stats">
      <div class="stat hero">
        <div><div class="k">Stamps earned</div><div class="v">${st.length}</div><div class="s">${st.length ? `${plural(new Set(st.map((s) => s.date)).size, 'brave day')}` : 'A fresh month'}</div></div>
        <div class="hero-stamps">${Array.from({ length: Math.min(st.length, 15) }, (_, i) => `<span style="transform:rotate(${(i * 37) % 30 - 15}deg)">${icon('stamp')}</span>`).join('')}${st.length > 15 ? `<span style="font-weight:800;color:#fff;align-self:center">+${st.length - 15}</span>` : ''}</div>
      </div>
      <div class="stat"><div class="k">Ladder level</div><div class="v">${lvStart}<small> → </small>${lvEnd}</div><div class="s">${lvEnd > lvStart ? `${plural(lvEnd - lvStart, 'level')} up` : 'start → end of month'}</div></div>
      <div class="stat"><div class="k">Weight change</div><div class="v">${wDelta == null ? (weights.length ? fmtNum(weights[0].weight) : '—') : `${wDelta > 0 ? '+' : wDelta < 0 ? '−' : ''}${fmtNum(Math.abs(wDelta))}`}<small> ${weights.length ? unit : ''}</small></div><div class="s">${wDelta != null ? `${fmtNum(weights[0].weight)} → ${fmtNum(weights.at(-1).weight)}` : weights.length ? 'Logged once' : 'No weigh-ins'}</div></div>
      <div class="stat"><div class="k">Days journaled</div><div class="v">${ci.length}<small> / ${daysSoFar}</small></div><div class="s">${ci.length ? `${Math.round((ci.length / daysSoFar) * 100)}% of days` : 'Check in tonight'}</div></div>
      <div class="stat"><div class="k">Protein goal hit</div><div class="v">${protein}<small> days</small></div><div class="s">${ci.length ? `of ${ci.length} check-ins` : '—'}</div></div>
      <div class="stat"><div class="k">Moved my body</div><div class="v">${moved}<small> days</small></div><div class="s">${ci.length ? `of ${ci.length} check-ins` : '—'}</div></div>
      <div class="stat"><div class="k">Average sleep</div><div class="v">${fmtNum(sleepAvg)}<small>${sleepAvg != null ? ' h' : ''}</small></div><div class="s">per night</div></div>
      <div class="stat wide"><div class="k">Average mood</div><div class="v">${moodE ? moodE.emoji : '—'}</div><div class="s">${moodE ? `${moodE.label} (${fmtNum(moodAvg)}/5)` : 'No check-ins'}</div></div>
    </div>

    <div class="card">
      <h3>Expected vs. actually felt</h3>
      <p class="tiny">Average nervousness, 0 to 10, across ${plural(st.length, 'stamp')}</p>
      ${expAvg == null ? `<div class="empty"><b>No stamps yet this month</b>Log one and see how your fear compares to reality.</div>` : `
        <div class="compare">
          <div class="compare-row exp"><span>Expected</span><div class="track"><span style="width:${expAvg * 10}%"></span></div><b>${fmtNum(expAvg)}</b></div>
          <div class="compare-row act"><span>Actually</span><div class="track"><span style="width:${Math.max(actAvg * 10, 1.5)}%"></span></div><b>${fmtNum(actAvg)}</b></div>
        </div>
        <div class="verdict">${verdict}</div>`}
    </div>

    <div class="card">
      <h3>What the data says</h3>
      <p class="tiny" style="margin-bottom:8px">Built from your own numbers and tags.</p>
      ${ins.easier.length ? ins.easier.map((e) => `<div class="insight"><div class="ic">📉</div><div><div class="t">Became easier: ${esc(e.text)}</div><div class="d">From ${e.from}/10 the first time to ${e.to}/10 now, after ${plural(e.times, 'try', 'tries')}.</div></div></div>`).join('')
        : `<div class="insight"><div class="ic">🔁</div><div><div class="t">Repeat a challenge to see it get easier</div><div class="d">Repeats count toward your level, and they show your progress best.</div></div></div>`}
      ${ins.still.map((e) => `<div class="insight"><div class="ic">🧗</div><div><div class="t">Still hard: ${esc(e.text)}</div><div class="d">Last time it felt like ${e.actual}/10. Try it again, or a smaller version first.</div></div></div>`).join('')}
      ${tally.length ? `<div class="insight"><div class="ic">🧱</div><div><div class="t">What held you back most</div><div class="d">${tally.slice(0, 3).map(([b, n]) => `${esc(b)} <b>×${n}</b>`).join(' · ')}</div></div></div>` : ''}
      ${bestGap && bestGap.expected - bestGap.actual >= 2 ? `<div class="insight"><div class="ic">✨</div><div><div class="t">Biggest fear-vs-reality gap</div><div class="d">“${esc(bestGap.text)}”: you expected ${bestGap.expected}, it felt like ${bestGap.actual}.</div></div></div>` : ''}
    </div>

    <div class="card">
      <div class="card-row">
        <div class="grow"><h3>Monthly reflection</h3><p class="tiny">${refl ? 'Your words, in your own time.' : 'Where you started vs. where you are now.'}</p></div>
        <button class="btn ${refl ? 'ghost' : 'primary'} small" data-action="reflect" data-month="${mk}">${refl ? icon('edit') + ' Edit' : 'Reflect'}</button>
      </div>
      ${refl ? `<div style="margin-top:8px">${REFLECT_QS.filter(([k]) => refl[k]).map(([k, label]) => `<div class="reflect-q"><b>${label}</b><p>${esc(refl[k])}</p></div>`).join('')}</div>` : ''}
    </div>

    <div class="section-title"><h2>All time</h2><span class="sub">${plural(S.stamps.length, 'stamp')} · ${plural(Object.keys(S.checkins).length, 'check-in')}</span></div>
    <div class="card">
      <h3>Nervousness over time</h3>
      <p class="tiny">Monthly average, expected vs. actually felt (0–10)</p>
      <div id="nerveChart"></div>
      <div id="nerveTable"></div>
    </div>
    <div class="card">
      <h3>Weight trend</h3>
      <p class="tiny">Every weigh-in from your check-ins (${unit})</p>
      <div id="weightChart"></div>
      <div id="weightTable"></div>
    </div>
  </div>`;
}

function drawProgressCharts() {
  // Nervousness: monthly averages (or each stamp if there is only one month).
  const nc = $('#nerveChart');
  if (nc) {
    const byMonth = new Map();
    S.stamps.forEach((s) => { const k = monthOfKey(s.date); if (!byMonth.has(k)) byMonth.set(k, []); byMonth.get(k).push(s); });
    let exp = [], act = [], rows = [];
    let xFmt;
    if (byMonth.size >= 2) {
      [...byMonth.keys()].sort().forEach((k) => {
        const [y, m] = k.split('-').map(Number);
        const x = new Date(y, m - 1, 15).getTime();
        const l = byMonth.get(k);
        const e = round1(avg(l.map((s) => s.expected))), a = round1(avg(l.map((s) => s.actual)));
        exp.push({ x, y: e }); act.push({ x, y: a });
        rows.push([monthName(y, m, { month: 'short', year: 'numeric' }), e, a, l.length]);
      });
      xFmt = (x) => new Date(x).toLocaleDateString(undefined, { month: 'short', year: '2-digit' });
    } else {
      S.stamps.forEach((s) => { exp.push({ x: s.ts, y: s.expected }); act.push({ x: s.ts, y: s.actual }); rows.push([fmtDay(s.date, { month: 'short', day: 'numeric' }), s.expected, s.actual, 1]); });
    }
    if (exp.length) {
      lineChart(nc, {
        series: [
          { name: 'Expected', color: 'var(--series-expected)', points: exp },
          { name: 'Actually', color: 'var(--series-actual)', points: act },
        ],
        yMin: 0, yMax: 10, endLabels: true, xFmt, label: 'Nervousness over time',
        tipFmt: (p) => `${fmtNum(p.y)}/10`,
      });
      $('#nerveTable').innerHTML = tableHTML(['When', 'Expected', 'Actually', 'Stamps'], rows);
    } else nc.innerHTML = `<div class="empty"><b>No stamps yet</b>Your line appears after your first stamp.</div>`;
  }
  const wc = $('#weightChart');
  if (wc) {
    const unit = S.kv.weightUnit;
    const pts = Object.values(S.checkins).filter((c) => c.weight != null).sort((a, b) => a.date.localeCompare(b.date))
      .map((c) => ({ x: parseKey(c.date).getTime(), y: c.weight, date: c.date }));
    if (pts.length) {
      const ys = pts.map((p) => p.y);
      const spread = Math.max(2, (Math.max(...ys) - Math.min(...ys)) * 0.25);
      lineChart(wc, {
        series: [{ name: 'Weight', color: 'var(--series-weight)', points: pts }],
        yMin: Math.floor(Math.min(...ys) - spread), yMax: Math.ceil(Math.max(...ys) + spread),
        area: true, label: 'Weight trend', tipFmt: (p) => `${fmtNum(p.y)} ${unit}`,
      });
      const delta = pts.at(-1).y - pts[0].y;
      wc.insertAdjacentHTML('beforeend', `<p class="tiny" style="margin-top:8px">${pts.length > 1 ? `${delta <= 0 ? 'Down' : 'Up'} <b>${fmtNum(Math.abs(delta))} ${unit}</b> since ${fmtDay(pts[0].date, { month: 'short', day: 'numeric', year: 'numeric' })} · ${plural(pts.length, 'weigh-in')}` : 'One weigh-in so far.'}</p>`);
      $('#weightTable').innerHTML = tableHTML(['Date', `Weight (${unit})`], pts.map((p) => [fmtDay(p.date, { month: 'short', day: 'numeric', year: 'numeric' }), fmtNum(p.y)]));
    } else wc.innerHTML = `<div class="empty"><b>No weigh-ins yet</b>Add your weight in a daily check-in (it's optional).</div>`;
  }
}

// ---------------------------------------------------------------------------
// SETTINGS
// ---------------------------------------------------------------------------
async function viewSettingsAsync() {
  const supported = pushSupported();
  let sub = null;
  try { sub = await getSubscription(); } catch { /* ignore */ }
  S.subscribed = !!sub;
  let persisted = false;
  try { persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false; } catch { /* ignore */ }
  let usage = '';
  try { if (navigator.storage && navigator.storage.estimate) { const e = await navigator.storage.estimate(); usage = `${(e.usage / 1048576).toFixed(1)} MB used`; } } catch { /* ignore */ }

  const n = S.kv.notif;
  const needsInstall = isIOS && !isStandalone();
  const status = !supported
    ? (needsInstall ? ['warn', 'Add to Home Screen first'] : ['', 'Not supported in this browser'])
    : sub ? ['ok', 'On'] : permission() === 'denied' ? ['warn', 'Blocked in iPhone Settings'] : ['', 'Off'];
  const lastB = S.kv.lastBackup ? new Date(S.kv.lastBackup).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' }) : 'Never';
  const timeRow = (k, title, desc, ic) => `<div class="list-item">
      <div class="ic ${ic}">${icon('bell')}</div>
      <div class="grow"><div class="t">${title}</div><div class="d">${desc}</div></div>
      <input type="time" step="900" value="${n[k].time}" data-notif-time="${k}" aria-label="${title} time">
      <label class="switch"><input type="checkbox" data-notif-on="${k}" ${n[k].on ? 'checked' : ''} aria-label="${title} on or off"><span></span></label>
    </div>`;

  return `<div class="stack">
    <div class="section-title" style="margin-top:4px"><h2>Settings</h2><span class="sub">v${VERSION}</span></div>

    <div class="eyebrow" style="margin:6px 4px -4px">Notifications</div>
    <div class="list">
      <div class="list-item">
        <div class="ic coral">${icon('bell')}</div>
        <div class="grow"><div class="t">Reminders</div><div class="d"><span class="status-dot ${status[0]}"></span>${status[1]}</div></div>
        ${needsInstall ? `<button class="btn small teal" data-action="install-guide">How</button>`
          : sub ? `<button class="btn small outline" data-action="push-off">Turn off</button>`
          : `<button class="btn small primary" data-action="push-on" ${supported ? '' : 'disabled'}>Turn on</button>`}
      </div>
      ${timeRow('challenge', "Today's challenge", 'Sunday to Friday', '')}
      ${timeRow('checkin', 'Stamp & check-in', 'Sunday to Thursday', '')}
      ${timeRow('reflection', 'Monthly reflection', 'First Sunday of the month', 'gold')}
      <div class="list-item"><div class="grow"><div class="d">Nothing is sent from Friday 2 pm through Saturday (Shabbat). Times are New York time, in 15-minute steps.</div></div></div>
      ${sub ? `<button class="list-item" data-action="push-test"><div class="ic">${icon('sparkle')}</div><div class="grow"><div class="t">Send a test notification</div><div class="d">Check that everything is connected</div></div>${icon('right')}</button>` : ''}
    </div>

    <div class="card tight">
      <h3 style="font-size:16px">Notification server</h3>
      <p class="tiny">Your free Cloudflare Worker. See README, step 4. These stay on this phone.</p>
      <div class="field"><label for="s-url">Worker URL</label><input class="input" id="s-url" type="url" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://passport-push.yourname.workers.dev" value="${esc(S.kv.workerUrl)}"></div>
      <div class="field"><label for="s-token">Access code</label><input class="input" id="s-token" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="The APP_TOKEN you set in Cloudflare" value="${esc(S.kv.token)}"></div>
      <button class="btn ghost block" style="margin-top:12px" data-action="save-server">Save server settings</button>
    </div>

    <div class="eyebrow" style="margin:10px 4px -4px">Backup</div>
    <div class="list">
      <button class="list-item" data-action="export"><div class="ic">${icon('share')}</div><div class="grow"><div class="t">Export backup</div><div class="d">One file with everything, photos included. Last: ${lastB}</div></div>${icon('right')}</button>
      <button class="list-item" data-action="import"><div class="ic gold">${icon('download')}</div><div class="grow"><div class="t">Import backup</div><div class="d">Adds entries from a backup file (nothing is deleted)</div></div>${icon('right')}</button>
      <div class="list-item"><div class="grow"><div class="t">Storage</div><div class="d"><span class="status-dot ${persisted ? 'ok' : 'warn'}"></span>${persisted ? 'Protected from automatic clean-up' : 'Not protected yet (installing to Home Screen helps)'}${usage ? ` · ${usage}` : ''}</div></div></div>
    </div>

    <div class="eyebrow" style="margin:10px 4px -4px">Look & feel</div>
    <div class="list">
      <div class="list-item"><div class="grow"><div class="t">Appearance</div></div>
        <div class="seg" style="width:200px">${['auto', 'light', 'dark'].map((t) => `<button data-action="theme" data-v="${t}" class="${S.kv.theme === t ? 'on' : ''}">${t[0].toUpperCase() + t.slice(1)}</button>`).join('')}</div></div>
      <div class="list-item"><div class="grow"><div class="t">Weight unit</div></div>
        <div class="seg" style="width:130px">${['lb', 'kg'].map((u) => `<button data-action="unit" data-v="${u}" class="${S.kv.weightUnit === u ? 'on' : ''}">${u}</button>`).join('')}</div></div>
      <button class="list-item" data-action="install-guide"><div class="ic coral">${icon('plus-square')}</div><div class="grow"><div class="t">Add to Home Screen guide</div></div>${icon('right')}</button>
    </div>

    <div class="eyebrow" style="margin:10px 4px -4px">Danger zone</div>
    <div class="card tight">
      <p class="tiny" style="margin-bottom:10px">Erases every stamp, check-in, reflection and photo from this phone. Export a backup first.</p>
      <button class="btn danger block" data-action="erase">${icon('trash')} Erase all data</button>
    </div>

    <p class="tiny" style="text-align:center;margin:8px 0 4px">Comfort Zone Passport ${VERSION} · Your data never leaves your phone,<br>except your reminder settings, which go to your own Worker.</p>
  </div>`;
}

function installGuide() {
  openSheet(`
    ${sheetHead('Add to Home Screen', 'Takes 20 seconds, in Safari')}
    <p class="muted" style="margin-top:6px">Once it's on your Home Screen, Passport opens full-screen like a real app, works offline, and can send you reminders.</p>
    <div class="steps">
      <div class="step"><p>Open this page in <b>Safari</b> (not Chrome or an in-app browser).</p></div>
      <div class="step"><p>Tap the <span class="kbd">${icon('ios-share')} Share</span> button at the bottom of the screen.</p></div>
      <div class="step"><p>Scroll down and tap <span class="kbd">${icon('plus-square')} Add to Home Screen</span>.</p></div>
      <div class="step"><p>Tap <b>Add</b>. Then open <b>Passport</b> from your Home Screen.</p></div>
      <div class="step"><p>In the app, go to <b>Settings</b> ${icon('gear').replace('<svg', '<svg style="width:16px;height:16px;vertical-align:-3px"')} and tap <b>Turn on</b> reminders.</p></div>
    </div>
    <div class="sheet-actions"><button class="btn primary grow" data-s="close">Got it</button></div>`);
  sheetBody.onclick = (e) => { if (e.target.closest('[data-s="close"]')) closeSheet(); };
}

// ---------------------------------------------------------------------------
// Push sync
// ---------------------------------------------------------------------------
const pushCfg = () => ({ workerUrl: S.kv.workerUrl, token: S.kv.token });
const pushPayload = () => ({ prefs: S.kv.notif, level: currentLevel() });
async function pushSync(force = false) {
  const L = currentLevel();
  if (!force && S.kv.syncedLevel === L) return;
  if (await syncPush(pushCfg(), pushPayload())) await setKV('syncedLevel', L);
}

// ---------------------------------------------------------------------------
// Backup: export & import
// ---------------------------------------------------------------------------
const blobToDataURL = (b) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(b); });

async function exportBackup() {
  toast('Packing your passport…');
  const photos = await db.all('photos');
  const kv = { ...S.kv };
  delete kv.token; // keep the access code out of backup files
  const data = {
    app: 'comfort-zone-passport',
    version: 1,
    exportedAt: new Date().toISOString(),
    stamps: S.stamps,
    checkins: Object.values(S.checkins),
    reflections: Object.values(S.reflections),
    settings: kv,
    photos: await Promise.all(photos.map(async (p) => ({ id: p.id, type: p.type || 'image/jpeg', created: p.created, data: await blobToDataURL(p.blob) }))),
  };
  const name = `passport-backup-${todayKey()}.json`;
  const file = new File([JSON.stringify(data)], name, { type: 'application/json' });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: 'Comfort Zone Passport backup' });
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(file);
      a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }
    await setKV('lastBackup', Date.now());
    toast('Backup saved. Keep it somewhere safe (Files, iCloud Drive).', 3500);
    render({ animate: false });
  } catch (e) {
    if (e && e.name === 'AbortError') toast('Backup cancelled');
    else toast('Could not share the backup: ' + (e.message || e));
  }
}

async function importBackup(file) {
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'comfort-zone-passport') throw new Error('This is not a Passport backup file.');
    for (const p of data.photos || []) {
      const blob = await (await fetch(p.data)).blob();
      await db.put('photos', { id: p.id, blob, type: p.type, created: p.created });
    }
    for (const s of data.stamps || []) await db.put('stamps', s);
    for (const c of data.checkins || []) await db.put('checkins', c);
    for (const r of data.reflections || []) await db.put('reflections', r);
    const keep = ['intro', 'notif', 'weightUnit', 'theme', 'workerUrl'];
    for (const k of keep) if (data.settings && data.settings[k] != null && (k !== 'workerUrl' || !S.kv.workerUrl)) await db.setKV(k, data.settings[k]);
    await loadAll();
    applyTheme();
    toast(`Imported ${plural((data.stamps || []).length, 'stamp')}, ${plural((data.checkins || []).length, 'check-in')}, ${plural((data.photos || []).length, 'photo')}`, 3500);
    render();
  } catch (e) {
    toast('Import failed: ' + e.message, 3500);
  }
}

// ---------------------------------------------------------------------------
// Theme
// ---------------------------------------------------------------------------
function applyTheme() {
  const t = S.kv.theme;
  if (t === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
  try { localStorage.setItem('czp-theme', t); } catch { /* private mode */ }
}

// ---------------------------------------------------------------------------
// Rendering & navigation
// ---------------------------------------------------------------------------
const VIEWS = { today: viewToday, ladder: viewLadder, journal: viewJournal, calendar: viewCalendar, progress: viewProgress };
let renderSeq = 0;

async function render({ animate = true } = {}) {
  const seq = ++renderSeq;
  renderPassport();
  renderBanners();
  $$('#tabbar .tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === S.view));
  const inSettings = S.view === 'settings';
  $('#backBtn').hidden = !inSettings;
  $('#gearBtn').hidden = inSettings;
  const html = inSettings ? await viewSettingsAsync() : VIEWS[S.view]();
  if (seq !== renderSeq) return;
  const v = $('#view');
  const y = window.scrollY;
  v.innerHTML = html;
  if (animate) { v.classList.remove('enter'); void v.offsetWidth; v.classList.add('enter'); }
  else window.scrollTo(0, y);
  hydratePhotos(v);
  if (S.view === 'progress') requestAnimationFrame(drawProgressCharts);
  if (S.view === 'ladder') bindIntro();
  if (S.view === 'calendar') bindCalendarSwipe();
}

function go(view) {
  if (S.view === view && view !== 'settings') { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  S.prevView = S.view === 'settings' ? S.prevView : S.view;
  S.view = view;
  window.scrollTo(0, 0);
  render();
}

function bindIntro() {
  const t = $('#introText');
  if (!t) return;
  let timer;
  t.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(async () => { await setKV('intro', t.value); const s = $('#introSaved'); if (s) { s.style.opacity = 1; setTimeout(() => { s.style.opacity = 0; }, 1200); } }, 500);
  });
}

function bindCalendarSwipe() {
  const card = $('#calCard');
  if (!card) return;
  let x0 = null, y0 = null;
  card.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
  card.addEventListener('touchend', (e) => {
    if (x0 == null) return;
    const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
    x0 = null;
    if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4) shiftCal(dx < 0 ? 1 : -1);
  }, { passive: true });
}

function shiftCal(dir) {
  let { calY: y, calM: m } = S;
  m += dir;
  if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; }
  S.calY = y; S.calM = m; S.calSlide = dir > 0 ? 'l' : 'r';
  const tk = todayKey();
  S.calSel = monthOfKey(tk) === monthKey(y, m) ? tk : `${monthKey(y, m)}-01`;
  render({ animate: false });
}

// ---------------------------------------------------------------------------
// Global tap handling
// ---------------------------------------------------------------------------
document.addEventListener('click', async (e) => {
  const tab = e.target.closest('[data-tab]');
  if (tab) { go(tab.dataset.tab); return; }
  const a = e.target.closest('[data-action]');
  if (!a || a.disabled) return;
  const d = a.dataset;
  switch (d.action) {
    case 'open-settings': go('settings'); break;
    case 'go-back': go(S.prevView || 'today'); break;
    case 'log-today': { const ch = todaysChallenge(); openLogSheet({ text: ch.text, level: ch.level, challengeIdx: ch.idx }); break; }
    case 'log-custom': openLogSheet({ text: '', level: currentLevel(), challengeIdx: null }); break;
    case 'log-ladder': { const lv = +d.level, i = +d.idx; openLogSheet({ text: LEVELS[lv - 1].challenges[i], level: lv, challengeIdx: i }); break; }
    case 'log-on-day': openLogSheet({ text: '', level: currentLevel(), challengeIdx: null, date: d.date }); break;
    case 'edit-stamp': { const s = S.stamps.find((x) => x.id === d.id); if (s) openLogSheet({ edit: s, date: s.date }); break; }
    case 'shuffle': {
      const k = todayKey();
      const n = (S.kv.shuffle && S.kv.shuffle.date === k ? S.kv.shuffle.n : 0) + 1;
      await setKV('shuffle', { date: k, n });
      const ch = todaysChallenge();
      const el = $('#challengeText');
      if (el) { el.textContent = ch.text; el.classList.remove('swap'); void el.offsetWidth; el.classList.add('swap'); }
      const card = el && el.closest('.challenge-card');
      const done = stampsOn(k).some((s) => norm(s.text) === norm(ch.text));
      const badge = card && card.querySelector('.done-badge');
      if (badge && !done) badge.remove();
      break;
    }
    case 'checkin': openCheckinSheet(d.date || todayKey()); break;
    case 'reflect': openReflectionSheet(d.month); break;
    case 'toggle-level': {
      const n = +d.level;
      const card = a.closest('.level-card');
      if (S.openLevels.has(n)) S.openLevels.delete(n); else S.openLevels.add(n);
      card.classList.toggle('open', S.openLevels.has(n));
      a.setAttribute('aria-expanded', S.openLevels.has(n));
      break;
    }
    case 'copy': {
      try { await navigator.clipboard.writeText(d.text); toast('Copied. You got this.'); } catch { toast(d.text, 3000); }
      break;
    }
    case 'cal-prev': shiftCal(-1); break;
    case 'cal-next': shiftCal(1); break;
    case 'cal-day': {
      S.calSel = d.date;
      $$('.cal-day.sel').forEach((x) => x.classList.remove('sel'));
      a.classList.add('sel');
      const det = $('#dayDetail');
      if (det) { det.outerHTML = dayDetailHTML(d.date); hydratePhotos($('#dayDetail')); }
      break;
    }
    case 'goto-day': {
      const dt = parseKey(d.date);
      S.calY = dt.getFullYear(); S.calM = dt.getMonth() + 1; S.calSel = d.date;
      go('calendar');
      setTimeout(() => $('#dayDetail')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 120);
      break;
    }
    case 'del-stamp': {
      if (!armed(a, 'Tap again to remove')) return;
      const s = S.stamps.find((x) => x.id === d.id);
      if (s && s.photoId) { await db.del('photos', s.photoId); photoURLs.delete(s.photoId); }
      await db.del('stamps', d.id);
      await loadAll(); toast('Stamp removed'); render({ animate: false }); pushSync();
      break;
    }
    case 'del-checkin': {
      if (!armed(a, 'Tap again to remove')) return;
      await db.del('checkins', d.date);
      await loadAll(); toast('Check-in removed'); render({ animate: false });
      break;
    }
    case 'jfilter': S.journalFilter = d.f; render({ animate: false }); break;
    case 'prog-prev': { let y = S.progY, m = S.progM - 1; if (m < 1) { m = 12; y--; } S.progY = y; S.progM = m; render(); break; }
    case 'prog-next': { let y = S.progY, m = S.progM + 1; if (m > 12) { m = 1; y++; } if (monthKey(y, m) <= monthOfKey(todayKey())) { S.progY = y; S.progM = m; render(); } break; }
    case 'install-guide': installGuide(); break;
    case 'dismiss-install': await setKV('installDismissed', true); renderBanners(); break;
    case 'snooze-backup': await setKV('backupSnooze', monthOfKey(todayKey())); renderBanners(); break;
    case 'snooze-reflect': await setKV('reflectSnooze', d.month); renderBanners(); break;
    case 'export': await exportBackup(); break;
    case 'import': { const inp = $('#importInput'); inp.value = ''; inp.onchange = () => inp.files[0] && importBackup(inp.files[0]); inp.click(); break; }
    case 'theme': await setKV('theme', d.v); applyTheme(); render({ animate: false }); break;
    case 'unit': await setKV('weightUnit', d.v); render({ animate: false }); break;
    case 'save-server': {
      await setKV('workerUrl', $('#s-url').value.trim());
      await setKV('token', $('#s-token').value.trim());
      toast('Server settings saved');
      if (S.subscribed) pushSync(true);
      break;
    }
    case 'push-on': {
      a.disabled = true;
      try {
        if ($('#s-url')) { await setKV('workerUrl', $('#s-url').value.trim()); await setKV('token', $('#s-token').value.trim()); }
        await enablePush(pushCfg(), pushPayload());
        await setKV('syncedLevel', currentLevel());
        toast('Reminders are on 🎉');
      } catch (err) { toast(err.message, 4200); }
      render({ animate: false });
      break;
    }
    case 'push-off': {
      a.disabled = true;
      try { await disablePush(pushCfg()); toast('Reminders are off'); } catch (err) { toast(err.message, 3500); }
      render({ animate: false });
      break;
    }
    case 'push-test': {
      try { await sendTestPush(pushCfg()); toast('Sent. It should arrive in a few seconds.'); } catch (err) { toast(err.message, 4000); }
      break;
    }
    case 'erase': {
      if (!armed(a, 'Tap again to erase everything')) return;
      for (const s of db.stores) if (s !== 'kv') await db.clear(s);
      photoURLs.forEach((u) => URL.revokeObjectURL(u)); photoURLs.clear();
      await loadAll(); toast('All entries erased'); render();
      break;
    }
    case 'apply-update': {
      if (S.updateReady) S.updateReady.postMessage({ type: 'SKIP_WAITING' });
      break;
    }
    default: break;
  }
});

// Notification times & on/off switches in Settings
document.addEventListener('change', async (e) => {
  const t = e.target;
  if (t.dataset.notifTime || t.dataset.notifOn) {
    const k = t.dataset.notifTime || t.dataset.notifOn;
    const n = structuredClone(S.kv.notif);
    if (t.dataset.notifTime) {
      // Snap to 15-minute steps (the Worker checks every 15 minutes).
      const [h, m] = (t.value || '12:00').split(':').map(Number);
      const mm = Math.round(m / 15) * 15;
      const hh = (h + (mm === 60 ? 1 : 0)) % 24;
      n[k].time = `${pad2(hh)}:${pad2(mm % 60)}`;
      t.value = n[k].time;
    } else n[k].on = t.checked;
    await setKV('notif', n);
    if (S.subscribed) { const ok = await syncPush(pushCfg(), pushPayload()); toast(ok ? 'Reminder times updated' : 'Saved here, but the Worker could not be reached'); }
  }
});

// ---------------------------------------------------------------------------
// Service worker (offline + push) and updates
// ---------------------------------------------------------------------------
async function setupSW() {
  if (!('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
    const watch = (w) => {
      if (!w) return;
      w.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) { S.updateReady = w; renderBanners(); }
      });
    };
    if (reg.waiting && navigator.serviceWorker.controller) { S.updateReady = reg.waiting; renderBanners(); }
    reg.addEventListener('updatefound', () => watch(reg.installing));
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloading && S.updateReady) { reloading = true; location.reload(); } });
    navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.type === 'navigate') handleDeepLink(new URL(e.data.url, location.href)); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  } catch (e) { console.warn('Service worker failed', e); }
}

function handleDeepLink(url = new URL(location.href)) {
  const tab = url.searchParams.get('tab');
  const action = url.searchParams.get('action');
  if (tab && (VIEWS[tab] || tab === 'settings')) { S.view = tab; }
  if (action === 'checkin') { S.view = 'today'; setTimeout(() => openCheckinSheet(todayKey()), 350); }
  if (action === 'reflect') {
    const d = new Date();
    const y = d.getMonth() === 0 ? d.getFullYear() - 1 : d.getFullYear();
    const m = d.getMonth() === 0 ? 12 : d.getMonth();
    S.view = 'progress'; S.progY = y; S.progM = m;
    setTimeout(() => openReflectionSheet(monthKey(y, m)), 350);
  }
  if (tab || action) {
    history.replaceState(null, '', location.pathname);
    render();
  }
}

// When the app comes back to the foreground on a new day, refresh "Today".
let lastDay = todayKey();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && todayKey() !== lastDay) {
    lastDay = todayKey();
    S.calSel = lastDay;
    render({ animate: false });
  }
});

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
(async function start() {
  try {
    await loadAll();
  } catch (e) {
    $('#view').innerHTML = `<div class="card empty"><b>Storage is not available</b>${esc(e.message)}. If you are in Private Browsing, switch to a normal tab.</div>`;
    return;
  }
  applyTheme();
  handleDeepLink();
  await render();
  requestPersistence();
  setupSW();
  pushSync();
})();
