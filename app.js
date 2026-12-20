'use strict';
// Autopilot dashboard. Vanilla JS, no build step. Talks only to the local service.

const startupParams = new URLSearchParams(location.hash.slice(1));
const tradovateSignInResult = startupParams.get('tradovate');
const tokenFromHash = startupParams.get('t')
  || new URLSearchParams(location.search).get('t');
if (tokenFromHash) {
  try {
    sessionStorage.setItem('vp-token', tokenFromHash);
    if (startupParams.get('t') && startupParams.get('pair') === '1') sessionStorage.setItem('vp-auto-pair', '1');
  } catch {}
}
if (tokenFromHash || tradovateSignInResult) history.replaceState(null, '', location.pathname);
let TOKEN = tokenFromHash; try { TOKEN = TOKEN || sessionStorage.getItem('vp-token'); } catch {}
// Phone view: a published, read-only copy (tools/publish_view.py). Data comes from saved JSON files next to the
// page, every change is refused before any request is made, and there is no token or way back to the PC.
const VIEW_MODE = !!window.AUTOPILOT_VIEW;
if (VIEW_MODE) { TOKEN = 'view'; document.documentElement.classList.add('view-mode'); }
function viewPath(path) {
  const [base, query] = path.replace(/^\/api\//, '').split('?');
  if (base === 'trades' && /view=ledger/.test(query || '')) return 'data/trades.json';
  return `data/${base.replace(/[^A-Za-z0-9_\-/]/g, '_')}.json`;
}

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => (v === null || v === undefined || v === '' ? null : Number(v));
const money = (v, dp = 2) => { const n = num(v); return n === null || isNaN(n) ? '—' : (n < 0 ? '−' : '') + '$' + Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: dp, maximumFractionDigits: dp }); };
const fmt = (v, dp = 2) => { const n = num(v); return n === null || isNaN(n) ? '—' : n.toLocaleString(undefined, { minimumFractionDigits: dp, maximumFractionDigits: dp }); };
const signCls = v => (num(v) > 0 ? 'pos-v' : num(v) < 0 ? 'neg-v' : '');
const ago = iso => { if (!iso) return '—'; const s = (Date.now() - Date.parse(iso)) / 1000; return s < 60 ? `${Math.round(s)}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`; };
const when = iso => iso ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—';

const REASONS = {
  SHARED_POOL_BUSY: 'Account already in use or reserved for an entry',
  BELOW_MIN_TRADE_RISK: 'Too little room left for the smallest trade', ACCEPT: 'Accepted', NO_HEADROOM: 'No risk room left', BELOW_MINIMUM: 'Too small to trade', INVALID_STOP: 'Stop on the wrong side', ENTRY_WINDOW: 'Outside entry window',
  NO_STOP: 'No stop given', REWARD_RISK: 'Target too close for minimum reward:risk', ONE_POSITION_POLICY: 'Account already has a position, or one is on its way', LIVE_BLOCKED: 'Live order blocked',
  OPPOSITE_EXPOSURE: 'Would hedge another account', INSTRUMENT_OWNED: 'Another strategy owns this market', STACKING_DISABLED: 'Already in this market',
  POSITION_CAP: 'Too many open positions', SESSION_ENTRY_CAP: 'Daily entry limit reached', ACCOUNT_FAILED: 'Account failed',
  HARD_FLOOR_BREACHED: 'Below the account floor', AT_SAFETY_FLOOR: 'At your safety floor', UNPROTECTED_POSITION: 'An open position has no stop',
  RESET_UNCONFIRMED: "Today's reset balance is not available yet", DLL_RULE_UNKNOWN: 'Daily loss rule unknown',     NO_ACCOUNT_VALUE: 'Waiting for the automatic account read', ACCOUNT_VALUE_STALE: 'Account value is too old to size safely', UNKNOWN_EXPOSURE: 'A resting order needs review before sizing',
  PRICE_STALE: 'No fresh Vest price', ORDER_MISMATCH: 'Order did not match its signal', TLL_WINDOW: 'Vest news or weekend pause', NO_ELIGIBLE_ACCOUNT: 'No account switched on', ADVISORY: 'Advisory',   FLOOR_INVALID: 'Floor settings invalid', UNSUPPORTED_POSITION_SYMBOL: 'Unsupported Vest position symbol',
};
const reason = r => REASONS[r] || (r && r.startsWith('NOT_SELECTED') ? 'Not used for this trade' : r || '—');

// The phone page: the whole snapshot is a file on the site, refreshed every ten minutes or so. The numbers that move come
// from one small file that is replaced about once a minute, laid over it. GitHub allows 60 of those reads an hour.
let viewNow = null, viewAt = 0, viewBase = null;
async function readViewNow() {
  const owner = location.hostname.split('.github.io')[0], repo = location.pathname.split('/')[1];
  if (!location.hostname.endsWith('.github.io') || !repo || Date.now() - viewAt < 45000) return;
  viewAt = Date.now();
  try {
    const r = await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/now.json?ref=live`, { headers: { Accept: 'application/vnd.github.raw' }, cache: 'no-cache' });
    if (r.ok) { const got = await r.json(); if (!viewNow || got.publishedAt >= viewNow.publishedAt) viewNow = got; }
  } catch {}
}
async function viewWorkspace(signal) {
  const now = readViewNow();
  if (!viewBase || Date.now() - viewBase.at > 600000) {
    const r = await fetch(viewPath('/api/workspace'), { signal, cache: 'no-cache' });
    if (!r.ok) throw new Error('Not included in the phone view.');
    viewBase = { at: Date.now(), ws: await r.json() };
  }
  await now;
  const base = viewBase.ws, w = viewNow?.publishedAt > base.publishedAt ? viewNow.workspace : null;
  if (!w) return { ...base };
  const seen = new Set((w.entries || []).map(e => e.id));
  return { ...base, ...w, publishedAt: viewNow.publishedAt, entries: [...(w.entries || []), ...(base.entries || []).filter(e => !seen.has(e.id))] };
}
async function api(path, opts = {}) {
  if (VIEW_MODE && path === '/api/workspace' && !opts.body) return viewWorkspace(opts.signal);
  if (VIEW_MODE && path === '/api/manager' && !opts.body && viewNow?.manager && viewNow.publishedAt > (viewBase?.ws.publishedAt || '')) return structuredClone(viewNow.manager);
  if (VIEW_MODE) {
    if ((opts.method && opts.method !== 'GET') || opts.body) throw new Error('Read-only phone view: make changes in Autopilot on your PC.');
    const r = await fetch(viewPath(path), { signal: opts.signal, cache: 'no-cache' });
    if (!r.ok) throw new Error('Not included in the phone view.');
    return r.json();
  }
  const res = await fetch(path, { method: opts.method || (opts.body ? 'POST' : 'GET'),
    headers: { 'X-Autopilot-Token': TOKEN || '', 'Content-Type': 'application/json' },
    signal: opts.signal,
    body: opts.body ? JSON.stringify(opts.body) : undefined });
  const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.field = data.field;  // the setting the server refused, so the form can mark it
    throw err;
  }
  return data;
}
// One short message at a time, bottom right: a headline and, if there is more, a second line.
function toast(msg, err = false) {
  document.querySelectorAll('.toast').forEach(x => x.remove());
  const text = String(msg || '').replace(/^error:\s*/i, '');
  const cut = text.search(/[.:]\s/);
  const head = cut > 0 && cut < 70 ? text.slice(0, cut + 1).replace(/:$/, '') : text;
  const rest = cut > 0 && cut < 70 ? text.slice(cut + 1).trim() : '';
  const t = document.createElement('div');
  t.className = 'toast ' + (err ? 'err' : 'ok');
  t.setAttribute('role', err ? 'alert' : 'status');
  t.innerHTML = `<span class="toast-ico" aria-hidden="true"></span><div class="toast-text"><b></b>${rest ? '<span></span>' : ''}</div><button type="button" class="toast-x" aria-label="Dismiss">×</button>`;
  t.querySelector('b').textContent = err && !rest ? 'That did not work' : head;
  if (rest) t.querySelector('.toast-text span').textContent = rest;
  else if (err) { const s = document.createElement('span'); s.textContent = head; t.querySelector('.toast-text').append(s); }
  t.querySelector('.toast-x').onclick = () => t.remove();
  document.body.append(t);
  requestAnimationFrame(() => t.classList.add('in'));
  setTimeout(() => { t.classList.remove('in'); setTimeout(() => t.remove(), 200); }, err ? 8000 : 4000);
}

// An in-app question instead of the browser's grey confirm box. Resolves true or false.
// The first paragraph is the question; the rest explains it.
function ask(message, opts = {}) {
  return new Promise(resolve => {
    const [title, ...more] = String(message).split('\n\n');
    const danger = opts.danger ?? /^(Delete|Make a new secret|Start this practice account again)/.test(title);
    const ok = opts.ok || (/^Delete/.test(title) ? 'Delete' : /unsaved|Leave/i.test(title) ? 'Leave without saving' : /^Turn this account/.test(title) ? 'Make it practice' : /^Start this practice/.test(title) ? 'Start again' : /^Switch on/.test(title) ? 'Switch on' : /pauses it/.test(title) ? 'Save and pause' : 'Yes, go ahead');
    const back = document.createElement('div'), from = document.activeElement;
    back.className = 'modal-back ask-back';
    back.innerHTML = `<div class="modal ask" role="dialog" aria-modal="true" aria-labelledby="ask-title"><h3 id="ask-title"></h3>${more.length ? '<p class="muted"></p>' : ''}
      <div class="row ask-actions"><button type="button" class="btn" data-no>${esc(opts.cancel || 'Cancel')}</button><button type="button" class="btn ${danger ? 'danger' : 'primary'}" data-yes>${esc(ok)}</button></div></div>`;
    back.querySelector('h3').textContent = title.replace(/\?$/, '?');
    if (more.length) back.querySelector('p').textContent = more.join(' ');
    const done = v => { back.remove(); document.removeEventListener('keydown', key); if (from?.isConnected) from.focus({ preventScroll: true }); resolve(v); };
    const key = e => { if (e.key === 'Escape') done(false); };
    back.querySelector('[data-no]').onclick = () => done(false);
    back.querySelector('[data-yes]').onclick = () => done(true);
    back.onclick = e => { if (e.target === back) done(false); };
    document.addEventListener('keydown', key);
    document.body.append(back);
    back.querySelector('[data-yes]').focus();
  });
}
const run = fn => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, true); } };

// ------------------------------------------------------------------------------------------
let view = 'connect';
let OV = null;
let HL = null;
let PLANS = [];
let workspaceRevision = '';
let lastRefreshAt = null;
let refreshInFlight = false;
let rendering = false;
let renderRequest;
const MARK = { ok: '✓', info: '–', warn: '!', bad: '✕' };
const LEVEL = { ok: 'Pass', warn: 'Warning', bad: 'Fail', info: 'Info' };
const RESULT = { pass: 'Pass', fail: 'Fail', warning: 'Warning', unknown: 'Unknown', na: 'N/A', off: 'Off', info: 'Info' };
const checkOk = c => c.result ? c.result === 'pass' : c.level === 'ok';
const checksHtml = list => { const rank = { bad: 0, warn: 1 };      // what needs a look comes first, the rest keeps its order
  return `<ul class="checks">${[...list].sort((x, y) => (rank[x.level] ?? 2) - (rank[y.level] ?? 2)).map(c => { const word = RESULT[c.result] || LEVEL[c.level], loud = c.level === 'bad' || c.level === 'warn';
    const spent = c.label === 'Daily loss limit' && /^\$0 of/.test(c.detail || '');      // passing, but nothing left to use today
    return `<li class="${spent && !loud ? 'warn' : checkOk(c) ? 'ok' : loud ? c.level : ''}"><i></i><span class="lbl">${esc(c.label)}<span class="mark${loud ? ` ${c.level}` : ' sr-only'}">${esc(word)}</span></span><span class="det">${esc(c.detail)}</span></li>`; }).join('')}</ul>`; };
let viewState = {};
// Five sections in the side rail. Less-used pages open from inside a section and keep
// that section highlighted, so there is always one obvious place to go back to.
const SECTION = { connect: 'accounts', backtests: 'strategies', health: 'settings', data: 'settings' };
const parentSection = (page, state = viewState) => state.fromSettings ? 'settings' : SECTION[page];
const PAGE_TITLE = { home: 'Overview', manager: 'Account manager', accounts: 'Accounts', strategies: 'Strategies', signals: 'Signals', settings: 'Settings' };
try { view = localStorage.getItem('vp-view') || 'home'; } catch {}
$$('.rail button').forEach(b => { b.innerHTML = V.icon(b.dataset.icon) + `<span>${b.innerHTML}</span>`; });
$('#st-kill').insertAdjacentHTML('afterbegin', V.icon('stop'));
$('.rail [data-view="home"]').insertAdjacentHTML('beforeend', '<span class="rail-n" id="rail-attn" aria-hidden="true" hidden></span>');   // read aloud by #st-health instead
// The shape of a page while it loads. It fades in after a moment, so a quick page never flashes it.
const LOADING = `<div class="skel" role="status"><span class="sr-only">Loading page</span>${'<i></i>'.repeat(7)}</div>`;
let SIGS = [];

function nav(v, nextState = {}) {
  if (VIEW_MODE && v === 'settings') v = 'home';
  view = v; viewState = nextState;
  $('#main').innerHTML = LOADING;
  $('#main').scrollTop = 0;
  try { localStorage.setItem('vp-view', v); } catch {}
  const section = parentSection(v) || v;
  $$('.rail button').forEach(b => { if (b.dataset.view !== section) b.removeAttribute('aria-current'); else b.setAttribute('aria-current', 'page'); });
  render();
}
// "← Accounts" style link shown at the top of a secondary page.
function crumbHtml() {
  const parent = parentSection(view);
  return parent ? `<div class="crumb"><button class="btn small ghost" data-crumb="${parent}">← ${esc(PAGE_TITLE[parent])}</button></div>` : '';
}
function wireCrumb() { $$('[data-crumb]').forEach(b => b.onclick = () => nav(b.dataset.crumb)); }
$$('.rail button').forEach(b => b.addEventListener('click', () => nav(b.dataset.view)));

// One global rule for the whole site: data refreshes in the background, but the page
// is never rebuilt while the user is doing something. We only re-render a page when
// the user has been idle for a moment and isn't scrolling, hovering a card, typing in
// a form, or has a panel open. This is what lets you scroll and read in peace.
let lastInteraction = 0;
let velaEventSeq = null;
const markInteraction = () => { lastInteraction = Date.now(); };
['wheel', 'touchmove', 'pointerdown', 'mousemove', 'keydown'].forEach(evt =>
  window.addEventListener(evt, markInteraction, { passive: true }));
function userBusy() {
  if (document.activeElement?.closest('form, input, select, textarea')) return true;
  if (Date.now() - lastInteraction < 1200) return true;           // actively interacting
  const m = $('#main');
  if (m && m.querySelector('details[open]') && m.matches(':hover')) return true;  // reading an open panel
  return false;
}

async function poll({ force = false } = {}) {
  if (refreshInFlight) return;
  if (document.visibilityState === 'hidden' && !force) return;
  refreshInFlight = true;
  try {
    const ws = await api('/api/workspace');
    void refreshVelaReceipts();
    const first = !OV;
    const changed = force || unreachable || view === 'home' || view === 'signals' || ws.revision !== workspaceRevision;
    if (VIEW_MODE) ws.readOnly = true;
    OV = ws; HL = ws.health; PLANS = ws.plans || [];
    unreachable = false;
    lastRefreshAt = VIEW_MODE && ws.publishedAt ? Date.parse(ws.publishedAt) : Date.now();
    status();
    SIGS = ws.entries || [];
    const editing = (view === 'strategies' && viewState.sid !== undefined) ||
      (view === 'manager' && viewState.editing);
    const poolBoard = view === 'strategies' && !editing && $('[data-pool-layout]');
    const poolAccountsChanged = poolBoard && poolBoard.dataset.poolLayout !== poolLayoutKey(ws.accounts);
    if (first || ((changed || poolAccountsChanged) && !userBusy() && !rendering && !editing && view !== 'settings')) { workspaceRevision = ws.revision; await render(); }   // otherwise it is tried again next time
    else if (view === 'accounts' && !userBusy()) refreshAccountControls();
    if (view === 'strategies' && !editing) $$('[data-pool-form]').forEach(form => form.dispatchEvent(new Event('allocation-refresh')));
    if (view === 'strategies' && viewState.sid) {      // the open strategy's status follows the service
      const chip = $('#strat-chip'), now = ws.strategies.find(s => s.id === viewState.sid);
      if (chip && now) chip.innerHTML = stateChip(now, now.warming);
    }
    refreshPerf();
    V.wireCharts();
  } catch (e) {
    unreachable = true;  // stops tickAges overwriting this with the last good "live"
    $('#st-feed').innerHTML = `<span class="dot bad"></span><b>Service unreachable</b>`;
    $('#st-updated').textContent = 'Refresh failed';
    if (!OV) showPageError($('#main'), 'Autopilot could not be reached.', () => poll({ force: true }));
  } finally {
    refreshInFlight = false;
    if (TOKEN) scheduleRefresh();
  }
}

let checkingReceipts = false;
async function refreshVelaReceipts() {
  if (VIEW_MODE) return;
  if (checkingReceipts) return;
  checkingReceipts = true;
  try {
    const vela = await api('/api/vela').catch(() => null);
    if (vela) {
      const newestVela = vela.events[0];
      if (newestVela && velaEventSeq !== null && newestVela.seq > velaEventSeq) {
        toast(newestVela.payload.message, newestVela.kind === 'VelaWebhookRejected');
      }
      velaEventSeq = newestVela?.seq || 0;
      if ($('#vela-receipt')) $('#vela-receipt').innerHTML = vela.events.map(e =>
        `<p class="${e.kind === 'VelaTestReceived' ? 'pos-v' : 'neg-v'}">${esc(e.payload.message)}, ${when(e.at)}${e.payload.captures?.length ? `<br><span class="mono">Captured values: ${esc(JSON.stringify(e.payload.captures))}</span>` : ''}</p>`).join('') || '<p class="muted">Waiting for a Vela test.</p>';
    }
  } finally {
    checkingReceipts = false;
  }
}

let refreshTimer = null;
function scheduleRefresh() {
  if (refreshTimer) clearTimeout(refreshTimer);
  if (document.visibilityState === 'hidden') return;
  const delay = VIEW_MODE ? 65000 : 4200 + Math.floor(Math.random() * 5200);
  refreshTimer = setTimeout(() => poll(), delay);
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { poll({ force: true }); lookForAccounts(); }
  else if (refreshTimer) clearTimeout(refreshTimer);
});

// The two ages in the status bar count up every second between refreshes. If they were only
// computed at refresh time they would always read 0 s, even if refreshing had stopped.
const STALE_AFTER_S = 30;
let unreachable = false;
function tickAges() {
  if (!OV || unreachable) return;
  const f = OV.feed || {};
  // measured when this page last refreshed; a page that stops refreshing says so on the right
  const age = f.lastMessage ? Math.max(0, Math.round(((lastRefreshAt || Date.now()) - f.lastMessage) / 1000)) : null;
  const fs = f.state !== 'live' ? (f.state === 'off' ? '' : 'warn') : age !== null && age > 10 ? 'warn' : 'ok';
  $('#st-feed').innerHTML = `<span class="dot ${fs}"></span>Prices ${f.state !== 'live' ? esc(f.state || 'off') : fs === 'ok' ? 'live' : 'delayed'}`;
  $('#st-feed').title = age !== null ? `Last Vest price ${age}s ago` : 'Waiting for Vest prices';
  $('#st-feed').title = f.detail || 'Time since the last price message from Vest';
  const up = $('#st-updated');
  if (!lastRefreshAt) { up.textContent = 'Waiting for first refresh'; return; }
  const since = Math.max(0, Math.round((Date.now() - lastRefreshAt) / 1000));
  // The phone's numbers are sent about once a minute, every five while nothing moves.
  const stale = since > (VIEW_MODE ? 1500 : STALE_AFTER_S);
  const said = since < 120 ? `${since}s` : since < 7200 ? `${Math.round(since / 60)} min` : `${Math.round(since / 3600)} hours`;
  up.textContent = VIEW_MODE ? `${said} ago` : stale ? `Not updated for ${said}` : `Updated ${said} ago`;
  up.classList.toggle('neg-v', stale);
  if (VIEW_MODE) staleViewBanner(stale ? said : '');
  up.title = 'Time since this page last got fresh numbers from Autopilot (every 4–9 s while the tab is open)';
}
// Old numbers on the phone page must never pass for current ones.
function staleViewBanner(said) {
  let b = $('#view-stale');
  if (!said) { b?.remove(); return; }
  if (!b) { b = document.createElement('div'); b.id = 'view-stale'; b.className = 'banner warn'; b.setAttribute('role', 'status'); $('#main').prepend(b); }   // a redraw drops it; the next second puts it back
  const text = `These numbers are ${said} old. Your trading PC may be off or offline.`;
  if (b.textContent !== text) b.textContent = text;
}
if (VIEW_MODE) $('.acct-pill').append($('#st-updated'));      // the phone has no status bar: how old the numbers are goes up top
setInterval(tickAges, 1000);


// ------------------------------------------------------------------------------------------
// One answer to "does anything need me?", used by the header, the Overview banner and the
// Needs you list, so they can never disagree. Three levels only:
//   act   (red)   something is at risk right now and only you can fix it
//   check (amber) worth a look today, nothing is at risk
//   earlier       old alerts, kept out of the way until you clear them
// Accounts that are not armed never go red: nothing can trade on them.
// ------------------------------------------------------------------------------------------
const tidyTitle = t => plainNames(t);
function attention() {
  const act = [], check = [], earlier = [];
  if (!OV) return { act, check, earlier };
  const active = OV.accounts.filter(a => !isFinished(a));
  for (const a of active) {
    if (!isReal(a)) continue;
    const st = a.accountStatus;
    if (!st || !(st.tone === 'bad' || st.tone === 'warn')) continue;
    if (st.label === 'Live, paused') continue;   // the global pause is already shown at the top
    if (st.label === 'Armed, waiting' && /closed (for|until|on)/i.test(st.reason)) continue;   // a shut market is nothing to do
    const item = { name: shortLabel(a), label: st.label, title: `${shortLabel(a)}: ${st.label}`, text: st.reason + (st.nextAction ? ` ${st.nextAction}.` : ''),
      ...(st.label === 'Not linked' ? { go: `data-topractice="${esc(a.id)}"`, act: 'Make it practice' } : { go: `data-goacct="${esc(a.id)}"`, act: 'Open account' }) };
    const hasPositions = (a.snapshot?.positions || []).length > 0;
    (st.tone === 'bad' && (a.live || hasPositions) ? act : check).push(item);
  }
  // the same problem on several accounts is one thing to fix, not a list of them
  for (const list of [act, check]) {
    const same = new Map();
    for (const x of list.splice(0)) { const k = x.label + x.text; same.has(k) ? same.get(k).push(x) : same.set(k, [x]); }
    for (const g of same.values()) list.push(g.length === 1 ? g[0]
      : { title: `${g.length} accounts: ${g[0].label}`, text: `${g[0].text} ${g.map(x => x.name).join(', ')}.`, go: 'data-go="accounts"', act: 'Open accounts' });
  }
  const waiting = [];
  for (const s of OV.strategies.filter(x => x.state === 'live')) {
    const usable = active.filter(a => tradesOn(s, a) && a.enabled !== false && linked(a));
    if (!usable.length) check.push({ title: `${s.name} is on but has no account`, text: 'Tick an account for it, or switch it off.', go: `data-gostrat="${esc(s.id)}"`, act: 'Open strategy' });
    else if (s.language !== 'tradingview' && !s.running && !s.warming) waiting.push(s.name);
  }
  const feedDown = OV.feed && OV.feed.state !== 'live';
  if (waiting.length && !feedDown) check.push({ title: waiting.length === 1 ? `${waiting[0]} is waiting for prices` : `${waiting.length} strategies are waiting for prices`,
    text: 'They start by themselves once prices arrive. ' + (waiting.length > 1 ? waiting.slice(0, 3).join(', ') + (waiting.length > 3 ? ` and ${waiting.length - 3} more.` : '.') : ''), go: 'data-go="strategies"', act: 'Open strategies' });
  for (const c of (OV.tradovate?.connections || []).filter(x => x.needsLogin))
    act.push({ title: `Tradovate ${c.label}: log in again`, text: c.error || 'Tradovate needs you to sign in again.', go: 'data-go="accounts"', act: 'Open Accounts' });
  for (const c of (OV.tradovate?.connections || []).filter(x => !x.needsLogin && (x.linkProblems || []).length))
    act.push({ title: 'CrossTrade lost a Tradovate login', text: `${c.linkProblems.join('; ')}. Re-link it in CrossTrade; its accounts then carry on by themselves.`, go: 'data-go="accounts"', act: 'Open Accounts' });
  for (const c of (OV.mfp?.connections || []).filter(x => x.needsKey))
    act.push({ title: `MyFundedPerps key ${c.label || ''} refused`, text: 'Add a new API key on the Accounts page.', go: 'data-go="accounts"', act: 'Open Accounts' });
  const plans = (OV.openPlans || []).length;
  if (plans) check.push({ title: `${plans} plan${plans > 1 ? 's' : ''} to place in Vest`, text: 'Signals for accounts that are not armed. Place them in Vest, then mark them done.', go: 'data-go="signals"', act: 'Open plans' });
  for (const i of OV.incidents || []) {
    const item = { title: tidyTitle(i.title), text: `Raised ${when(i.at)}.`, dismiss: i.id, go: 'data-go="health"', act: 'Details' };
    if (!i.recent || i.severity === 'info') earlier.push(item);
    else (i.severity === 'critical' ? act : check).push(item);
  }
  if (HL) for (const c of HL.checks || []) {
    if (c.level !== 'bad' && c.level !== 'warn') continue;
    // Expected states already shown elsewhere (the pause button, the weekend lock) are not things to check.
    if (/Weekend and news close|Weekend market lock|Global entry pause|TLL safeguard/.test(c.label)) continue;
    (c.level === 'bad' ? act : check).push({ title: c.label, text: c.detail, go: 'data-go="health"', act: 'Open health' });
  }
  return { act, check, earlier };
}

function status() {
  tickAges();
  const l = OV.latency || {};
  $('#st-lat').innerHTML = l.n ? `Reaction <b>${fmt(l.p50, 1)} ms</b>` : 'Reaction —';
  $('#st-lat').hidden = !l.n;
  $('#st-lat').title = l.n ? `Median ${fmt(l.p50, 1)} ms, 95% under ${fmt(l.p95, 1)} ms over ${l.n} signals: bar close or alert → every account sized and filled or planned` : 'No signals yet';
  const pb = $('#st-pause');
  const pl = OV.readOnly ? ['Read only', 'Read-only'] : OV.entriesPaused ? ['Resume entries', 'Resume'] : ['Pause entries', 'Pause'];
  pb.innerHTML = `${V.icon(OV.readOnly ? 'lock' : OV.entriesPaused ? 'play' : 'pause')}<span class="lbl-long">${pl[0]}</span><span class="lbl-short">${pl[1]}</span>`;
  pb.disabled = !!OV.readOnly;
  pb.className = 'btn small ' + (OV.entriesPaused ? 'warn' : '');
  pb.title = OV.readOnly ? 'All Vest order and stop writes are prohibited during verification.' : OV.entriesPaused ? 'New entries are blocked. Stops, targets and management keep running.' : 'Block new entries. Open positions stay protected.';
  $('#st-inc').hidden = true;
  $('#clock').textContent = new Date().toLocaleTimeString();
  const att = attention();
  const hc = $('#st-health');
  const tone = att.act.length ? 'bad' : att.check.length ? 'warn' : 'ok';
  hc.className = 'chip health ' + tone;
  hc.textContent = (att.act.length ? `${att.act.length} need${att.act.length === 1 ? 's' : ''} you`
    : att.check.length ? `${att.check.length} to check` : 'All good');
  hc.title = [...att.act, ...att.check].map(x => x.title).join('\n') || 'Nothing needs you';
  hc.onclick = () => nav('home');
  const n = $('#rail-attn'), count = att.act.length + att.check.length;
  n.hidden = !count; n.textContent = count; n.className = 'rail-n ' + tone;
  if (view === 'settings') settingsLive();
  if (HL) {
    const today = todayReal();
    $('#st-today').innerHTML = `<span class="muted">Today</span> <span class="today-note">${todayMissing().length ? `${todayMissing().length} not counted` : 'Real accounts'}</span> <b class="num ${signCls(today)}">${money(today)}</b>`;
    $('#st-today').hidden = today === null;
  }
}
$('#st-kill').addEventListener('click', () => killDialog());

// Today's result on every real account, finished ones included when they traded this session.
function todayReal() {
  const ny = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date()).split(':').map(Number);
  const sessionStart = Date.now() - (((ny[0] + 7) % 24) * 60 + ny[1] + 1) * 6e4;      // the futures day starts at 17:00 New York
  const fut = OV.accounts.filter(a => isTdv(a) && Date.parse(a.snapshot?.at) >= sessionStart);
  const mfp = OV.accounts.filter(a => isMfp(a) && a.snapshot?.at && a.mfpDayStart?.equity && (!isFinished(a) || Date.parse(a.snapshot.at) >= sessionStart));
  const t = HL?.today || {};
  if (!t.vestValued && !fut.length && !mfp.length) return null;
  return (t.vestValued ? num(t.vestNet) || 0 : 0)
    + fut.reduce((n, a) => n + (num(a.snapshot.realizedPnL) || 0) + (num(a.snapshot.openPnL) || 0), 0)
    + mfp.reduce((n, a) => n + num(a.snapshot.equity) - num(a.mfpDayStart.equity), 0);
}

// Real accounts whose day has no known start, so the total above leaves them out. It must say so.
const todayMissing = () => OV.accounts.filter(a => a.environment === 'vest' && !isFinished(a) && num(a.snapshot?.equity) !== null && acctToday(a) === null);

function killDialog() {
  const vestPos = (OV?.accounts || []).filter(a => a.environment === 'vest').flatMap(a => (a.snapshot?.positions || []).map(p => `${acctName(a)}: ${esc(p.symbol)} ${esc(p.qty)}`));
  const paperPos = (OV?.accounts || []).filter(a => a.environment === 'paper').reduce((n, a) => n + (a.book?.positions?.length || 0), 0);
  const futPos = (OV?.accounts || []).filter(a => isTdv(a) && a.live).flatMap(a => (a.snapshot?.positions || []).filter(p => num(p.qty)).map(p => `${acctName(a)}: ${esc(p.label || p.symbol)}`));
  const back = document.createElement('div'), from = document.activeElement;
  back.className = 'modal-back';
  back.innerHTML = `<div class="modal kill-modal" role="dialog" aria-modal="true" aria-labelledby="kt"><h2 id="kt">${V.icon('stop')} Flatten all &amp; stop</h2>
    <ol><li>Pause all new entries</li><li>Switch every strategy off</li><li>Close all ${paperPos} practice position${paperPos === 1 ? '' : 's'} at the current Vest price</li>
    <li>Withdraw plans you have not placed yet</li>
    ${(OV?.accounts || []).some(isTdv) ? `<li>Close every Tradovate position on armed accounts, your own included${futPos.length ? `: <b>${futPos.join(', ')}</b>` : ' (none open now)'}</li>` : ''}
    ${(OV?.accounts || []).some(isMfp) ? '<li>Close every MyFundedPerps position on armed accounts</li>' : ''}
    <li>${vestPos.length ? `List what to close in Vest yourself: <b>${vestPos.join(', ')}</b>` : 'No Vest positions entered: nothing to close in Vest'}</li></ol>
    <div class="banner warn">Autopilot cannot close real Vest positions for you. Close them in Vest, then update each Account Value.</div>
    <label class="toggle"><input type="checkbox" id="kdis"> Also disconnect the Vest price feed</label>
    <div class="row"><button class="btn" id="kno">Cancel</button><button class="btn kill" id="kgo">Flatten all &amp; stop</button></div></div>`;
  document.body.append(back);
  const close = () => { back.remove(); if (from?.isConnected) from.focus({ preventScroll: true }); };
  $('#kno', back).onclick = close;
  back.onclick = e => { if (e.target === back) close(); };
  back.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  $('#kno', back).focus();
  $('#kgo', back).onclick = run(async () => {
    const r = await api('/api/kill', { body: { disconnect: $('#kdis', back).checked } });
    close();
    toast(`Stopped. ${r.closed.length} practice position${r.closed.length === 1 ? '' : 's'} closed${r.vestToClose.length ? `; close ${r.vestToClose.length} in Vest (see Signals)` : ''}.`);
    await poll();
    if (r.vestToClose.length) nav('signals');
  });
}

function renderHealth() {
  const m = $('#main');
  if (!HL) { m.innerHTML = LOADING; return; }
  const f = HL.feed || {};
  const shown = HL.accounts.filter(a => {
    const full = OV?.accounts.find(x => x.id === a.id);
    return !a.finished && !(full && (isFinished(full) || inactiveFuturesAccount(full)));
  });
  const problems = [...(HL.checks || []), ...(HL.accounts || []).filter(a => !a.finished).flatMap(a => a.checks || [])].filter(c => c.level === 'bad' || c.level === 'warn');
  const failing = problems.filter(c => c.level === 'bad').length;
  const headline = failing ? `${failing} check${failing > 1 ? 's' : ''} failing` : problems.length ? `${problems.length} warning${problems.length > 1 ? 's' : ''}` : 'Everything is working';
  const every = [...(HL.checks || []).map(c => ({ c, on: '' })), ...shown.flatMap(a => (a.checks || []).map(c => ({ c, on: acctName(a) })))];
  const passed = every.filter(({ c }) => checkOk(c)).length, counted = passed + every.filter(({ c }) => !checkOk(c) && (c.level === 'bad' || c.level === 'warn')).length;
  const cells = every.map(({ c, on }) => ({ tone: checkOk(c) ? 'ok' : c.level === 'bad' || c.level === 'warn' ? c.level : 'on', title: `${on ? `${on}, ` : ''}${c.label}: ${c.detail}` }));
  const checks = a => panel({ title: `${brokerBadge(brokerOf(a))}<span>${acctName(a)}</span>`, cls: 'w6', body: checksHtml(a.checks) });
  m.innerHTML = `${crumbHtml()}${pageHead({ title: 'Health', state: headline, tone: failing ? 'bad' : problems.length ? 'warn' : '' })}
  <div class="pg-grid">
    ${panel({ cls: 'health-top', body: `${figure({ label: 'Checks passing', value: `${passed} <small>of ${counted}</small>`, hero: true,
      caption: `${HL.entriesPaused ? 'New entries are paused.' : 'Entries are not paused.'}${HL.openPlans ? ` ${HL.openPlans} plan${HL.openPlans > 1 ? 's' : ''} waiting in Vest.` : ''}` })}${V.strip(cells, `${passed} of ${counted} checks pass`)}` })}
    ${(OV?.incidents || []).length ? panel({ title: 'Open incidents', icon: 'warn', link: '<button class="pn-link" id="resolve">Mark all as dealt with</button>',
      body: logDays([...OV.incidents].sort((x, y) => Date.parse(y.at) - Date.parse(x.at)), i => i.at, i => logRow({ at: i.at, tone: i.severity === 'critical' ? 'bad' : i.severity === 'info' ? '' : 'warn', title: esc(i.title), end: esc(i.severity) })) }) : ''}
    ${panel({ title: 'Service, feed and timing', icon: 'settings', cls: `w6${shown.length > 1 ? ' health-service' : ''}`, body: checksHtml(HL.checks),
      foot: `<details class="set-more"><summary>About the price feed</summary><p>Feed reconnects: ${f.reconnects ?? 0}. Autopilot keeps trying to reconnect automatically if the feed drops. Each market needs a fresh price before Autopilot can open an entry.</p></details>` })}
    ${shown.map(checks).join('')}
  </div>`;
  $('#resolve')?.addEventListener('click', run(async () => { await api('/api/incidents/resolve', { body: {} }); poll(); }));
  wireCrumb();
}
$('#st-pause').addEventListener('click', run(async () => {
  const r = await api('/api/pause', { body: { paused: !OV.entriesPaused } });
  toast(r.entriesPaused ? 'Entries paused. Open positions are still managed.' : 'Entries resumed.');
  poll();
}));

function showPageError(host, message, retry) {
  host.innerHTML = `<div class="page-error" role="alert"><h2 class="pn-title">${V.icon('warn')}This page did not load</h2><p>${esc(message)}</p><button type="button" class="btn small">Retry</button></div>`;
  $('button', host).onclick = retry;
}

async function render() {
  renderRequest?.abort();
  clearInterval(liveTimer);
  if (!OV) return;
  const request = renderRequest = new AbortController();
  const { signal } = request;
  rendering = true;
  setTimeout(() => V.wireCharts(), 0);
  const m = $('#main');
  try {
    const fn = ({ connect: renderConnection, home: renderHome, manager: renderManager, accounts: renderAccounts, health: renderHealth, strategies: renderStrategies, signals: renderSignals, backtests: renderBacktests,
       data: renderData, settings: renderSettings })[view] || renderHome;
    await fn(m, signal);
    if (signal.aborted) return;
    if (view === 'settings') settingsTabs(m);
    if (parentSection(view) && !(view === 'backtests' && viewState.run && !viewState.fromSettings) && !$('[data-crumb]', m)) {
      m.insertAdjacentHTML('afterbegin', crumbHtml());
      wireCrumb();
    }
  } catch (e) {
    if (!signal.aborted) showPageError(m, e.message, render);
  } finally {
    if (renderRequest === request) rendering = false;
  }
}

// Amounts and prices you have typed but not sent survive the page refreshing itself.
const TYPED_FORMS = '#mg-pay, [data-protect-position]';
const typedKey = el => { const f = el.closest(TYPED_FORMS); return f && el.name ? `${f.id || f.dataset.protectPosition}|${el.name}` : null; };
document.addEventListener('input', e => { const k = typedKey(e.target); if (k) (viewState.typed ||= {})[k] = e.target.value; });
document.addEventListener('submit', e => { if (viewState.typed && e.target.matches(TYPED_FORMS)) for (const el of e.target.elements) delete viewState.typed[typedKey(el)]; }, true);
function restoreTyped(root) {
  if (viewState.typed) $$(TYPED_FORMS, root).forEach(f => { for (const el of f.elements) { const v = viewState.typed[typedKey(el)]; if (v !== undefined) el.value = v; } });
}

// Settings uses one content pane, with a stable key for each group.
const SETTINGS_GROUPS = [
  ['connect', 'Connections', 'Connect Vest, check the app is healthy, and manage saved prices and tests.', 'Connect'],
  ['tradovate', 'Tradovate', 'Your Tradovate logins and when futures trades are closed each day.', 'Connect'],
  ['vela', 'Vela alerts', 'The address and messages Vela sends trades to.', 'Signals'],
  ['tradingview', 'TradingView alerts', 'The address and messages TradingView sends trades to.', 'Signals'],
  ['manager', 'Account manager', 'Which accounts take each trade and how much it risks, for every account.', 'Trading'],
  ['rules', 'Trading rules', 'Limits that apply across all your accounts.', 'Trading'],
  ['alerts', 'Phone alerts', 'What Autopilot tells your phone, and a test.', 'Trading'],
  ['running', 'Keeping it running', 'Starting with Windows and recovering by itself.', 'App'],
  ['display', 'Display', 'How large the dashboard text is.', 'App'],
  ['log', 'Activity log', 'Everything Autopilot recorded, for checking.', 'App'],
];
const SETTINGS_ICONS = { connect: 'link', tradovate: 'candles', vela: 'signals', tradingview: 'strategies', manager: 'manager', rules: 'shield', alerts: 'phone', running: 'power', display: 'text', log: 'list' };
const SCALES = [['auto', 'Automatic'], ['0.9', 'Smaller'], ['1', 'Normal'], ['1.15', 'Larger'], ['1.3', 'Much larger'], ['1.5', 'Largest']];
const settingsScale = () => { try { return localStorage.getItem('vp-scale') || 'auto'; } catch { return 'auto'; } };
// The one line each section opens with: how it is right now. Built only from what is already loaded.
function settingsState(key) {
  const { online, alerts, manager, rules } = viewState.settingsFacts || {}, n = (k, word) => `${k} ${word}${k === 1 ? '' : 's'}`;
  if (key === 'connect') {
    const bad = settingsLinks().filter(([, , t]) => t === 'bad' || t === 'warn');
    return bad.length ? [bad.some(([, , t]) => t === 'bad') ? 'bad' : 'warn', `${bad.length} to check`] : ['ok', 'Everything is connected'];
  }
  if (key === 'tradovate') {
    const conns = OV.tradovate?.connections || [], k = conns.reduce((t, c) => t + (c.accounts || 0), 0);
    return !conns.length ? ['off', 'Not connected yet'] : conns.some(c => c.needsLogin) ? ['bad', 'A login needs you'] : conns.some(c => (c.linkProblems || []).length) ? ['warn', 'CrossTrade lost a login']
      : conns.some(c => c.state !== 'connected') ? ['warn', 'Reconnecting'] : ['ok', `Connected, ${n(k, 'account')}`];
  }
  if (key === 'vela' || key === 'tradingview') return online ? ['ok', 'Online'] : ['bad', 'Offline, alerts cannot arrive'];
  if (key === 'manager') return manager ? ['ok', 'On'] : ['off', 'Off, strategies use their own accounts'];
  if (key === 'rules') { const on = ['onePositionPerAccount', 'noOpposite', 'oneOwner'].filter(k => rules?.[k]).length; return [on ? 'ok' : 'off', `${on} of 3 position guards on`]; }
  if (key === 'alerts') return !alerts ? ['warn', 'Could not be read'] : !alerts.enabled ? ['off', 'Off, your phone hears nothing'] : alerts.lastError ? ['warn', 'On, the last alert failed'] : ['ok', 'On'];
  if (key === 'running') return ['ok', 'Running'];
  if (key === 'display') return ['off', `${(SCALES.find(([v]) => v === settingsScale()) || SCALES[0])[1]} text size`];
  return ['off', 'Saved on this PC'];
}
// Everything Autopilot depends on, one row each: name, what it is, tone, state, where to change it.
function settingsLinks() {
  const vest = OV.accounts.filter(a => a.environment === 'vest' && a.vestAccountId && !isFinished(a)), look = vest.filter(a => ['bad', 'warn'].includes(a.accountStatus?.tone)).length, live = OV.feed?.state === 'live',
    session = OV.vest?.state || '';
  const login = !vest.length || ['ok', 'expiring', ''].includes(session) ? session === 'expiring' && vest.length ? ['warn', 'Sign-in ending soon'] : null : [OV.vest?.armed ? 'bad' : 'warn', 'Signed out'];
  const row = key => settingsState(key), alerts = row('alerts');
  return [['Vest prices', 'What strategies react to', live ? 'ok' : 'warn', live ? 'Live' : esc(OV.feed?.state || 'off'), ''],
    ['Vest accounts', `${vest.length} linked`, ...(login || [!vest.length ? 'off' : look ? 'warn' : 'ok', !vest.length ? 'None yet' : look ? `${look} to check` : 'Connected']), 'data-hub="connect"'],
    ['Tradovate', 'Futures accounts', ...row('tradovate'), 'data-sgo="tradovate"'],
    ['Alert address', 'For Vela and TradingView', ...row('vela'), 'data-sgo="vela"'],
    ['Phone alerts', 'Messages to your phone', ...alerts, 'data-sgo="alerts"']];
}
// Keeps the states true while Settings stays open, without redrawing a form.
function settingsLive() {
  const m = $('#main'), tags = $$('.set-links .tag.status', m);
  if (!tags.length) return;
  settingsLinks().forEach(([, , tone, text], i) => { if (tags[i] && tags[i].textContent !== text) { tags[i].className = `tag status ${tone}`; tags[i].textContent = text; } });
  for (const [key] of SETTINGS_GROUPS) settingsShowState(m, key);
}
function settingsShowState(m, key) {
  const [tone, text] = settingsState(key), line = $(`[data-settings-status="${key}"]`, m), dot = $(`[data-sgroup="${key}"] .set-dot`, m);
  if (line && line.textContent !== text) { line.className = `pg-state ${tone}`; line.textContent = text; }
  if (dot) { dot.className = `set-dot ${tone}`; dot.hidden = key === 'display' || key === 'log'; dot.title = text; }
}
function settingsTabs(m) {
  const display = document.createElement('div');
  display.dataset.settingsCard = 'display';
  const cur = settingsScale();
  display.innerHTML = sGroup('Text', sRow('Text size', 'Automatic grows on a full wide screen',
    `<select id="ui-scale" aria-label="Text size">${SCALES.map(([v, t]) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${t}</option>`).join('')}</select>`), { icon: 'text' });
  const cards = [...$$('[data-settings-card]', m), display];
  const body = document.createElement('div'); body.className = 'settings-body';
  const nav = document.createElement('nav'); nav.className = 'settings-nav'; nav.setAttribute('aria-label', 'Settings sections');
  const jump = document.createElement('select'); jump.className = 'settings-jump'; jump.setAttribute('aria-label', 'Settings section');      // the phone's version of the list
  const layout = document.createElement('div'); layout.className = 'settings-layout';
  const tdvCard = document.createElement('div');
  tdvCard.dataset.settingsCard = 'tradovate';
  tdvCard.innerHTML = panel({ title: 'Logins', icon: 'link', cls: 'set-group', body: tradovateLoginsHtml(),
    link: `<div class="row"><button class="pn-link" type="button" data-ct-add>Connect CrossTrade</button>${OV.tradovate?.oauthAvailable ? '<button class="pn-link" type="button" data-tdv-add>Sign in to Tradovate</button>' : ''}</div>` });
  cards.push(tdvCard);
  let lastCat = null;
  for (const [key, label, description, cat] of SETTINGS_GROUPS) {
    if (cat !== lastCat) {
      const h = document.createElement('div'); h.className = 'settings-cat'; h.textContent = cat; nav.append(h); lastCat = cat;
    }
    const group = document.createElement('section');
    group.dataset.group = key;
    group.id = `settings-${key}`;
    group.setAttribute('aria-labelledby', `settings-title-${key}`);
    group.innerHTML = pageHead({ title: `<span id="settings-title-${key}" title="${description}">${label}</span>`, state: ' ' }).replace('class="pg-state "', `$& data-settings-status="${key}"`);
    const mine = cards.filter(card => card.dataset.settingsCard === key);
    group.append(...mine);
    body.append(group);
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.sgroup = key;
    button.innerHTML = `${V.icon(SETTINGS_ICONS[key])}<span>${label}</span><i class="set-dot"></i>`;
    button.setAttribute('aria-controls', group.id);
    nav.append(button);
    jump.add(new Option(label, key));
  }
  layout.append(nav, jump, body);
  m.append(layout);
  cards.forEach(card => card.classList.add('pg-grid'));
  for (const [key] of SETTINGS_GROUPS) settingsShowState(m, key);
  jump.onchange = () => select(jump.value);
  $$('[data-sgo]', body).forEach(b => { b.onclick = () => select(b.dataset.sgo); });
  const select = key => {
    viewState.settingsTab = jump.value = key;
    $$('[data-group]', body).forEach(group => { group.hidden = group.dataset.group !== key; });
    $$('[data-sgroup]', nav).forEach(button => {
      if (button.dataset.sgroup === key) { button.setAttribute('aria-current', 'true'); button.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
      else button.removeAttribute('aria-current');
    });
    m.scrollTop = 0;
  };
  $$('[data-sgroup]', nav).forEach(button => { button.onclick = () => select(button.dataset.sgroup); });
  select(SETTINGS_GROUPS.some(([key]) => key === viewState.settingsTab) ? viewState.settingsTab : 'connect');
  $('#ui-scale').onchange = e => { applyScale(e.target.value); try { localStorage.setItem('vp-scale', e.target.value); } catch { /* private window */ } settingsShowState(m, 'display'); };
  wireTradovateConnect(m);
  wireCrossTrade(m, render);
  $$('[data-tdv-remove]', m).forEach(b => b.onclick = run(async () => { if (!(await ask('Remove this Tradovate connection? Its accounts stop trading and saved access is deleted.'))) return; await api(`/api/tradovate/connections/${b.dataset.tdvRemove}/remove`, { body: {} }); await poll(); render(); }));
  loadTradovateSession();
}
function applyScale(v) {
  if (!v || v === 'auto') delete document.documentElement.dataset.scale; else document.documentElement.dataset.scale = v;
}
try { applyScale(localStorage.getItem('vp-scale')); } catch { /* private window */ }

// ------------------------------------------------------------------------------------------
// Accounts
// Discovered Vest accounts are labelled "$5,000 account <uuid>"; show the first block of the id only.
// A value to paste somewhere else, shown in full with its own Copy button.
function copyBox(value, { multiline = false, label = 'Copy' } = {}) {
  return `<div class="copybox${multiline ? ' multi' : ''}"><code>${esc(value)}</code><button type="button" class="btn small" data-copy="${esc(value)}">${esc(label)}</button></div>`;
}
function velaEntryMessages(data) {
  if (!data.exitMessages.buy || !data.exitMessages.sell) return '';
  return `<ol class="how-steps"><li>In Vela, open the alert’s <b>Send to</b> section and expand the trading webhook’s <b>Message</b>.</li><li>Replace the entire message with the matching JSON below.</li></ol>
    <p class="kind">The saved strategy ID and secret are already included. Vela fills in the placeholders when the alert fires.</p>
    <div class="alert-messages">
      <div><b>Long alert, buy with stop and target</b>${copyBox(data.exitMessages.buy, { multiline: true, label: 'Copy Long JSON' })}</div>
      <div><b>Short alert, sell with stop and target</b>${copyBox(data.exitMessages.sell, { multiline: true, label: 'Copy Short JSON' })}</div>
    </div>
    <details><summary>Close or entry messages using Autopilot risk settings</summary>
      ${[['close', 'Close owned position'], ['buy', 'Buy without script levels'], ['sell', 'Sell without script levels']].map(([action, title]) =>
        `<p><b>${title}</b></p>${copyBox(data.messages[action], { multiline: true })}`).join('')}
    </details>`;
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-copy]');
  if (!b) return;
  const done = () => { const was = b.textContent; b.textContent = 'Copied ✓'; setTimeout(() => { b.textContent = was; }, 1500); };
  // The async clipboard API can be refused (permissions, embedded browsers); fall back to the
  // selection copy, which works from any click.
  const fallback = () => {
    const t = document.createElement('textarea');
    t.value = b.dataset.copy; t.style.cssText = 'position:fixed;opacity:0;top:0;left:0';
    document.body.append(t); t.select();
    const ok = document.execCommand('copy'); t.remove();
    ok ? done() : toast('Copy failed: select the text and press Ctrl+C');
  };
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(b.dataset.copy).then(done, fallback);
  else fallback();
});
// Broker names as a person says them: FTDFYGG50225712129 is "Gauntlet 50K funded 2129". The last four digits still
// match what Tradovate and CrossTrade show. Mirrors futures_lifecycle.plain_names.
const plainNames = t => String(t || '')
  .replace(/\b(F?)TDFY(MIAS?|GG)(\d{2})\d+(\d{4})\b/g, (all, funded, product, size, end) => (product === 'GG' ? ['50'] : ['10', '25', '50']).includes(size)
    ? `${product === 'GG' ? 'Gauntlet' : 'Miami'} ${size}K ${funded ? 'funded' : 'eval'} ${end}` : all)
  .replace(/\bLF([EF])(025|050|100|150)\d+(\d{4})\b/g, (all, stage, size, end) => `Lucid Flex ${Number(size)}K ${stage === 'F' ? 'funded' : 'eval'} ${end}`)
  .replace(/\b([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '$1');
const shortLabel = a => plainNames(a.label);
const acctName = a => esc(shortLabel(a));
// Finished accounts are ineligible for new entries.
const isFinished = a => !!a.finished || ['failed', 'passed'].includes(a.lifecycle?.phase) || [3, 4, 5, 6, 7].includes(Number(a.vestStatus));
// Whether this strategy's signals are offered to this account: the manager's pick, or its tick.
const tradesOn = (s, a) => Array.isArray(s.tradesOn) ? s.tradesOn.includes(a.id) : !!s.assignments?.[a.id];
function level(free, total) {
  if (free === null || total === null || !(total > 0)) return '';
  const r = free / total;
  return r < 0.2 ? 'bad' : r < 0.5 ? 'warn' : 'ok';
}
function accountNumbers(a) {
  const w = a.waterfall || {};
  const paper = a.environment === 'paper';
  const resetBal = num(paper ? a.book?.resetBalance : a.snapshot?.resetBalance);
  return {
    w, paper,
    value: num(paper ? a.book?.equity : w.equity),
    mllLeft: num(w.mllRemaining), mllTotal: isMfp(a) && num(a.snapshot?.lossAllowance) ? num(a.snapshot.lossAllowance) : num(a.original) - num(a.mll_floor),
    dllLeft: a.dll_mode === 'rate' && !w.dllUnconfirmed ? num(w.dllRemaining) : null,
    dllTotal: a.dll_mode === 'rate' && resetBal ? resetBal * num(a.dll_rate) : null,
    atRisk: num(w.openLoss) || 0, free: num(w.free),
    drawdown: num(w.drawdown), maxDD: num(w.maxDrawdown),
    failed: a.book?.status === 'failed' || (w.reasons || []).includes('HARD_FLOOR_BREACHED'),
    unprotected: (w.reasons || []).includes('UNPROTECTED_POSITION'),
    unsupportedSymbols: w.unsupportedSymbols || [],
  };
}

const hasDll = a => a.dll_mode === 'rate';

// The limits an account can fail on, the one that matters first. Every card shows the first as squares; the rest sit under Details.
function meters(a, k) {
  if (isMfp(a)) return mfpMeters(a);
  // Vest dropped the daily loss limit (Nov 2026): accounts without one show only the max-loss meter.
  const waiting = a.environment === 'vest';
  const daily = !hasDll(a) ? null
    : { title: 'Daily loss limit', helpKey: 'daily', left: k.dllLeft, total: k.dllTotal, atRisk: k.atRisk,
        emptyText: waiting ? (a.snapshot?.resetEstimated ? 'Reset balance unverified, entries blocked' : 'Waiting for the automatic Vest reset read') : 'Waiting for the first price' };
  const tighter = a.waterfall?.bindingFloor === 'DLL';
  const max = { title: 'Max loss', helpKey: 'maxloss', left: k.mllLeft, total: k.mllTotal, atRisk: k.atRisk,
    note: num(a.mll_floor) > 0 ? `Fails below ${money(a.mll_floor, num(a.mll_floor) % 1 ? 2 : 0)}` : '',
    emptyText: waiting ? 'Waiting for the automatic Vest account read' : 'Enter the Account Value to see this' };
  const rules = isTdv(a) ? a.connection?.rules : null;
  const today = rules?.dailyLoss ? { title: 'Daily loss limit', left: num(rules.dailyLoss.left), total: num(rules.dailyLoss.limit), atRisk: 0 } : null;
  if (daily && (tighter || (k.dllLeft !== null && k.mllLeft !== null && k.dllLeft < k.mllLeft))) return [{ ...daily, note: 'The daily limit is tighter now' }, max];
  return [max, daily || today].filter(Boolean);
}

function textHelp(reason) {
  return `<button type="button" class="help" data-tip="${esc(reason)}" aria-label="${esc(reason)}">?</button>`;
}

function priceLevels(a, p) {
  const at = BROKERS[brokerOf(a)][1];
  const levels = (a.positionLevels || []).find(x => x.positionId === p.positionId) || {};
  const fresh = a.connection?.state === 'live';
  const level = (title, value, reason, state) => `<div><dt>${esc(title)} ${textHelp(!fresh ? 'Account data is stale; waiting for a fresh read.' : reason)}</dt><dd>${state === 'na' ? 'None' : state === 'none' && fresh ? 'None' : value != null && fresh ? `${state === 'native' ? '' : '≈ '}${fmt(num(value))}` : `<span title="${esc(!fresh ? 'Account data is stale; waiting for a fresh read.' : reason)}">—</span>`}</dd></div>`;
  return `<dl class="fx price-levels">
    ${level('Stop order', p.stop, p.stop == null ? `${at} reports no stop for the full position. Autopilot has not placed one.` : `The working stop for the full position, reported by ${at}.`, p.stop == null ? 'none' : 'native')}
    ${level('Target order', p.target, p.target == null ? `${at} reports no take-profit target.` : `The take-profit target reported by ${at}.`, p.target == null ? 'none' : 'native')}
    ${level('Account fails at', levels.failPrice, `Estimate, not an order. ${levels.failReason || 'Waiting for the account loss floor and valuation.'}`, levels.failState)}
    ${level('Account passes at', levels.passPrice, `Estimate, not an order. ${levels.passReason || 'Vest has not provided an evaluation target.'}`, levels.passState)}
    </dl><p class="muted small">Fail and pass prices are estimates, not orders. ${textHelp(levels.assumption || 'Assumes current size and other prices unchanged, before future fees, funding and slippage.')}</p>`;
}

function stopRiskDetails(a, p) {
  const guard = a.floorProtection;
  const cost = guard?.stopPrices?.[p.positionId];
  if (a.connection?.state !== 'live' || !cost || p.stop == null || num(cost.trigger) !== num(p.stop)) return '';
  return `<details class="stop-risk" data-stop-risk="${esc(p.positionId)}"><summary>Why this stop? ${money(num(cost.stressLoss))} modeled from current equity</summary>
    <dl class="fx">
      ${ruleRow('Gross P&amp;L at the trigger', money(num(cost.entryToTriggerPnl)), 'from entry')}
      ${ruleRow('Estimated slippage', money(num(cost.slippage)), `${fmt(num(cost.slippageBps), 2)} bps`)}
      ${ruleRow('Exit fee', money(num(cost.exitFee)))}
      ${ruleRow('Funding reserve', money(num(cost.funding)))}
      ${guard.dailyRemaining == null ? '' : ruleRow('Daily loss room now', money(num(guard.dailyRemaining)))}
      ${ruleRow('Account stop budget', money(num(guard.stopBudget)), `${num(guard.buffer) > 0 ? `after ${money(num(guard.buffer))} cushion, ` : ''}shared by all open positions`)}
    </dl>
    <p class="muted small">The model starts from today’s equity, which already reflects recorded fees and funding. Actual fills may differ. Existing stops are kept if they already fit.</p>
    </details>`;
}

function reconciliationBanner(r) {
  // Plain-language account reconciliation. The ledger ties your real Vest balance,
  // including every fee and funding charge, to the imported transaction history.
  const diff = r.balanceDifference != null ? Math.abs(num(r.balanceDifference)) : null;
  if (r.status === 'verified') {
    const parts = [];
    if (r.fees != null) parts.push(`fees ${money(num(r.fees))}`);
    if (r.funding != null) parts.push(`funding ${money(num(r.funding))}`);
    if (r.realizedPnl != null) parts.push(`realised P&L ${money(num(r.realizedPnl))}`);
    return `<div class="banner ok"><b>Balance reconciled ${V.help('floorguard')}</b><br>Your Vest balance matches your trade history to the cent, including every fee and funding charge.${parts.length ? ` <span class="muted small">${parts.join(', ')}.</span>` : ''}</div>`;
  }
  if (r.status === 'mismatch') {
    return `<div class="banner warn"><b>Checking your balance</b><br>Your trade history does not line up with your Vest balance yet${diff != null ? ` (off by ${money(diff)})` : ''}. New live entries stay blocked until it matches. Retrying automatically.${r.error ? `<br><span class="muted small">${esc(r.error)}</span>` : ''}</div>`;
  }
  return `<div class="banner info"><b>Importing your trades</b><br>Reading your Vest history so your balance can be reconciled after fees and funding. New live entries stay blocked until this finishes.${r.error ? `<br><span class="muted small">${esc(r.error)}</span>` : ''}</div>`;
}

function protectionHtml(a) {
  const p = a.protection;
  if (!p || p.state === 'verified') return '';      // the status already says it is live and protected
  return p.state === 'off' ? acctNote('off', 'Protection is off until you arm this account below.') : acctNote('warn', esc(p.reason || 'Setting up protection…'));
}

// Finished accounts: one row each. A Vest account with live risk left keeps its warning in view.
function finishedCard(a) {
  const lc = a.lifecycle || {};
  const passed = lc.phase === 'passed' || a.status === 'passed' || a.mfpStatus === 'passed';
  const ended = lc.phase === 'ended';
  const kindLabel = { evaluation: 'Evaluation', instant: 'Instant', funded: 'Funded' }[a.kind] || a.kind;
  const value = a.snapshot?.equity ?? a.book?.equity;
  return `<div class="rw fin-row" title="${esc(a.label || '')}">
    <span class="tag status ${passed ? 'ok' : ended ? 'off' : 'bad'}">${passed ? 'Passed' : ended ? 'Ended' : 'Failed'}</span>
    <div class="rw-name"><b>${brokerBadge(brokerOf(a))}${acctName(a)}</b></div>
    <div class="rw-name why"><span>${esc(kindLabel)}${isTdv(a) ? '' : a.environment === 'vest' ? ', monitoring outstanding risk' : ', practice'}. ${esc(lc.reason || (passed ? 'This account passed its evaluation.' : 'This account is finished.'))}</span></div>
    <span class="rw-n" title="${isTdv(a) ? 'Last reported value' : 'Final value'}">${value != null ? money(num(value)) : '—'}</span></div>${a.environment === 'vest' ? protectionHtml(a) : ''}`;
}

// One coherent status per account. Exactly one primary state wins, chosen in strict
// priority order, so contradictory tags (e.g. "Found automatically" on a failed
// account) can never appear together. Returns { tone, label, detail }.
// A live Vest account sits out new entries when a trade could not risk its minimum ($50 by
// default) after the cash reserve and buffer. Mirrors the server's BELOW_MIN_TRADE_RISK check.
function noRoom(a) {
  if (a.environment !== 'vest' || !a.live) return null;
  // Under the $50 minimum the account still trades ALL its room down to the floor, so it
  // only sits out when nothing is left above the floor.
  const w = a.waterfall || {};
  const eq = num(w.equity), soft = num(w.soft);
  if (eq === null || soft === null) return null;
  const room = eq - soft - (num(w.openLoss) || 0);
  if (room > 0) return null;
  return { tone: 'info', label: `No room, back ${nextResetLocal()}`,
    detail: `No room left above the daily limit. Nothing to switch off: entries come back on their own at the 8pm New York reset. Open positions stay protected.` };
}

// The next 8pm New York reset in this PC's local time, e.g. "11:00 am".
function nextResetLocal(hour = 20) {
  const now = new Date();
  const ny = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' })
    .formatToParts(now).reduce((m, p) => ({ ...m, [p.type]: Number(p.value) }), {});
  let secs = (hour - ny.hour) * 3600 - ny.minute * 60 - ny.second;
  if (secs <= 0) secs += 86400;
  return new Date(now.getTime() + secs * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function accountStatus(a, k) {
  // The server works the status out once (vestpilot/status.py); every view shows that.
  const st = a.accountStatus;
  const room = st && st.tone === 'ok' ? noRoom(a) : null;
  if (room) return { ...room, nextAction: null, asOf: st.asOf };
  if (st) return { tone: st.tone, label: st.label, detail: st.reason, nextAction: st.nextAction, asOf: st.asOf };
  const c = a.connection || {};
  const tone = { bad: 'bad', warn: 'warn', ok: 'ok', info: 'info', off: 'off' };
  if (k.paper) return { tone: tone.info, label: 'Practice', detail: 'Pretend money at real Vest prices. Nothing is sent to Vest.' };
  const lifecycle = a.lifecycle || {};
  if (lifecycle.terminal || lifecycle.archived || a.status === 'failed' || a.status === 'passed') {
    const passed = lifecycle.phase === 'passed' || a.status === 'passed' || a.mfpStatus === 'passed';
    return { tone: passed ? tone.ok : tone.bad, label: passed ? 'Passed / closed' : 'Closed by Vest',
      detail: lifecycle.reason || 'Vest has ended this account. New orders and pending entry plans are disabled.' };
  }
  if (k.failed) return { tone: tone.bad, label: 'Needs attention', detail: 'This account has hit its loss floor. Review before trading.' };
  if (k.unsupportedSymbols.length) return { tone: tone.bad, label: 'Needs attention', detail: 'An open position uses a market Autopilot cannot verify yet.' };
  if (a.economicDepletion) return { tone: tone.warn, label: 'Economically depleted', detail: 'New entries disabled at $941. Vest may still count this account.' };
  if (a.enabled === false) return { tone: tone.off, label: 'Switched off', detail: 'This account is inactive. Turn it on to use it.' };
  // Added by hand and never matched to an account on the Vest login: nothing can sync to it.
  if (a.environment === 'vest' && !a.vestAccountId && !a.snapshot?.at) return { tone: tone.warn, label: 'Not linked to Vest',
    detail: 'This was added by hand and is not one of the accounts on your Vest login, so nothing can sync to it. Real Vest accounts appear here on their own once you are signed in. To practise without Vest, make it a practice account.' };
  if (!a.snapshot?.at && (c.state === 'waiting' || a.discovered)) return { tone: tone.info, label: 'Connecting', detail: 'Found on Vest. Waiting for the first account read.' };
  if (c.error || c.state === 'stale') return { tone: tone.warn, label: 'Reconnecting', detail: c.error || 'The Vest read is stale. Retrying automatically.' };
  if (a.status === 'needs_setup') return { tone: tone.warn, label: 'Finish setup', detail: 'Waiting for this account’s Vest loss rules.' };
  const recon = a.snapshot?.reconciliation;
  if (recon && recon.status !== 'verified') return { tone: tone.warn, label: 'Checking balance', detail: 'Reconciling your trade history, including fees and funding.' };
  if (a.live) return { tone: tone.ok, label: 'Live', detail: 'Connected and armed for live orders. Every per-order check still applies.' };
  return { tone: tone.ok, label: 'Connected', detail: 'Synced with Vest. Plans only until you arm live trading.' };
}

// One clear line stating whether the account can place live orders, and if not, the
// single reason why (straight from the server's ready() check). This is the answer to
// "why isn't it live?" shown plainly instead of buried across tags and panels.
function liveStatusLine(a) {
  if (!a.live) return '';  // the Arm button below already says it's off; no extra line
  if (a.economicDepletion && !a.finished) return 'Economically depleted. New entries off at $941. Check Vest retirement rules, slot availability and budget before replacing.';
  if (a.liveBlocked) return a.liveBlocked;
  return OV.entriesPaused ? 'Entries are paused.' : '';
}

// Whether a detected position is managed by Autopilot (it placed and owns it) or is a
// manual position it only monitors. A manual position is never adopted or auto-closed;
// its stop is only tightened when the account is live and permitted.
function positionOwnership(a, p) {
  const at = BROKERS[brokerOf(a)][1];
  // The snapshot sets a strategy name on positions Autopilot owns; manual Vest
  // positions have none.
  if (p.strategy && p.stop) return `<span class="tag ok">Stop set in ${at}</span>${textHelp(isTdv(a) ? 'The working stop order at Tradovate. Autopilot placed it for this trade and moves it when the strategy does.' : `This is the stop ${at} has on the position.`)}`;
  if (p.strategy) return `<span class="tag ok">Managed by Autopilot</span>${textHelp(`Autopilot opened this trade. No stop shows at ${at} right now.`)}`;
  return `<span class="tag">Manual, monitored</span>${textHelp(`You opened this in ${at}. Autopilot watches it and does not place or move its stop.`)}`;
}

// ---- the account card on Accounts: one shape for every place ----
// name and status, money left to lose as squares, three figures, anything wrong or open, then Details and the buttons.
const acctNote = (tone, text, more = '') => `<div class="ac-note ${tone}"><i></i><p>${text}</p>${more}</div>`;
const acctPlace = a => BROKERS[brokerOf(a)][1];
const acctKind = (a, extra = '') => [acctPlace(a), a.environment === 'paper' ? '' : { evaluation: 'evaluation', instant: 'instant', funded: 'funded' }[a.kind] || esc(a.kind || ''),
  a.kind !== 'funded' && Number(a.vestStepsTotal) > 1 && a.vestStep && Number(a.vestStep) <= Number(a.vestStepsTotal) ? `step ${esc(a.vestStep)} of ${esc(a.vestStepsTotal)}` : '', extra].filter(Boolean).join(', ');
const acctStatusTag = (tone, label, title = '') => `<span class="tag status ${{ bad: 'bad', warn: 'warn', ok: 'ok' }[tone] || 'off'}" ${title ? `title="${esc(title)}"` : ''}>${esc(label)}</span>`;
function acctShell({ a, st, limit, value, valueNote = '', toPass = null, figs = '', risk, why = '', notes = '', open = '', foot, cls = '' }) {
  const day = acctToday(a);
  return panel({ cls: `acct ${cls}`, attrs: `aria-label="${acctName(a)}"`, body: `<header class="pn-head"><div class="rw-name" title="${esc(a.label || '')}"><b>${brokerBadge(brokerOf(a))}${acctName(a)}</b><span>${acctKind(a)}</span></div>
      ${acctStatusTag(st.tone, st.label, st.detail)}</header>
    ${V.meter({ ...limit, track: accountTrack(homeAccountLine(a)) })}
    <div class="ac-figs">${figure({ label: 'Account value', value: value == null ? '—' : money(value), title: valueNote })}${figure({ label: 'Today', value: day == null ? '<span class="unread">Not read yet</span>' : day ? signed(day) : money(0), tone: Math.abs(num(day) || 0) < .005 ? '' : signCls(day), title: day == null ? 'No confirmed start-of-day balance yet' : '' })}${toPass != null ? figure({ label: 'To pass', value: toPass ? money(toPass) : 'Reached' }) : figure({ label: 'Next trade risks', value: money(risk), title: why })}${figs}</div>
    ${notes}${open}`, foot });
}
// Card widths so every row is full: threes, with the last four or two shared evenly.
function acctWidths(n) { const last = n < 3 ? n : n % 3 === 1 ? 4 : n % 3 === 2 ? 2 : 0; return Array.from({ length: n }, (_, i) => n === 1 ? '' : i >= n - last ? 'w6' : 'w4'); }
// An opened card takes a whole row; the closed ones share the rest so no hole is left.
function acctReflow() {
  const cards = $$('.pg-grid > .acct'), shut = cards.filter(c => !$('details[data-acct][open]', c)), w = acctWidths(shut.length);
  cards.forEach(c => { c.classList.remove('w4', 'w6'); const at = shut.indexOf(c); if (at >= 0 && w[at]) c.classList.add(w[at]); });
}
// The published phone view shows state only: everything that would change something is left out.
function acctViewOnly(m) {
  if (!VIEW_MODE) return;
  $$('#mg-pay, [data-led-del], [data-preflight], [data-edit], [data-reset], [data-close], [data-topractice], [data-mfp-resolve], [data-plan-form], [data-payout], [data-connect-vest], .pl-links, .mfp-connect, #add-paper, [data-mgr-edit], [data-profit-review], [data-protect-position], #mg-toggle, #mg-settings, [data-log-rest="vest-options"], [data-log-rest="tdv-session"]', m).forEach(el => el.remove());
}
const acctGrp = (title, body) => body ? `<section class="ac-grp"><h4>${title}</h4>${body}</section>` : '';
// What today has made or lost so far, only where the start of the day is really known.
// What a Vest account was worth as the day began: Vest's own record, or the value read at the reset when Vest sends none.
const vestDayStart = s => num(s.resetEstimated ? s.dayStartEquity : s.resetBalance);
function acctToday(a) {
  const s = a.snapshot || {};
  if (isTdv(a)) return a.connection?.state === 'live' && s.realizedPnL != null && s.openPnL != null ? num(s.realizedPnL) + num(s.openPnL) : num(a.connection?.rules?.dayPnl);
  if (isMfp(a)) return s.equity != null && a.mfpDayStart?.equity ? num(s.equity) - num(a.mfpDayStart.equity) : null;
  if (a.environment === 'paper') return a.book?.resetBalance ? num(a.book.equity) - num(a.book.resetBalance) : null;
  return s.equity != null && vestDayStart(s) !== null && Date.now() - Date.parse(s.resetCycle) < 864e5 ? num(s.equity) - vestDayStart(s) : null;
}
// Money still needed to pass, or null when there is no target to reach.
function acctToTarget(a, value, target = null) {
  if (a.kind === 'funded' || a.environment === 'paper') return null;
  const t = a.connection?.rules?.target, goal = num(target ?? a.vestTargetBalance);
  return t ? Math.max(0, num(t.left)) : goal > 0 && value != null ? Math.max(0, goal - value) : null;
}
// Everything that needs a look, each reason said once.
function acctNotes(a, st) {
  const clean = s => { const t = String(s || '').replace(/^Done for today:\s*/i, '').trim().replace(/\.$/, ''); return t.charAt(0).toUpperCase() + t.slice(1); };
  const seen = new Map(), add = (tone, text) => { const t = clean(text); if (t && !seen.has(t)) seen.set(t, tone); };
  const lock = a.connection?.rules?.dayLock, paper = a.environment === 'paper';
  if (st.tone !== 'ok' && (!paper || ['bad', 'warn'].includes(st.tone))) add(st.tone, st.detail);
  if (!paper) add('warn', liveStatusLine(a));
  if (lock) add(lock.kind === 'consistency' ? 'ok' : 'warn', `${lock.kind === 'consistency' ? 'Profit locked in for today: ' : ''}${lock.reason}`);
  if (isMfp(a) && a.connection?.guard?.locked) add('warn', a.connection.guard.locked);
  if (a.environment === 'vest' && (a.snapshot?.missingPrices?.length || a.snapshot?.missingCollateral?.length)) add('warn', 'Waiting for a fresh Vest read. Retrying automatically');
  return [...seen].map(([text, tone]) => acctNote(tone, esc(text))).join('')
    + (a.environment === 'vest' && a.snapshot?.reconciliation?.status === 'mismatch' ? reconciliationBanner(a.snapshot.reconciliation) : '')
    + (isMfp(a) && a.frozenReason ? acctNote('warn', esc(a.frozenReason), `<button class="btn small" type="button" data-mfp-resolve="${esc(a.id)}">I have checked MyFundedPerps</button>`) : '')
    + (paper ? '' : protectionHtml(a));
}

function accountCard(a, cls = '') {
  const k = accountNumbers(a), st = accountStatus(a, k), limits = meters(a, k), r = tradeRisk(a);
  const positions = a.snapshot?.positions || [], connection = a.connection || {}, from = acctPlace(a), s = a.snapshot;
  const sizedBy = !r ? '' : r.by === 'manager' ? r.why : r.by === 'share' ? `${r.n === 1 ? 'full' : '1/' + r.n + ' of the'} ${money(r.usable)} usable allowance${r.reserve + r.buffer > 0 ? ` after ${money(r.reserve + r.buffer)} in reserves` : ''}`
    : r.by === 'room now' ? 'limited by current room' : 'set in account settings';
  const blocked = positions.length && !(num(k.free) > 0) ? 'No new trade while this one is open' : r?.risk === 0 ? 'No room for a new entry right now' : '';
  const name = p => p.label ? esc(p.label) : `${num(p.qty) > 0 ? 'Long' : 'Short'} ${num(fmt(Math.abs(num(p.qty)), 4).replace(/,/g, ""))} ${esc(marketName(p.symbol))}`;
  const open = positions.map(p => openTradeHtml(a, p)).join('');
  const openMore = positions.map(p => `<div class="pos">
      <div class="pos-head"><b>${name(p)}</b>${positionOwnership(a, p)}</div>
      ${priceLevels(a, p) + stopRiskDetails(a, p)}
      ${p.events?.length > 1 ? `<p class="muted small">Latest: ${esc(p.events[p.events.length - 1].what)}</p>` : ''}</div>`).join('');
  if (isMfp(a)) return acctShell({ a, st, cls, limit: limits[0], value: k.value, valueNote: s?.at ? `${from}, ${ago(s.at)}` : `Waiting for ${from}`, risk: r?.risk, toPass: acctToTarget(a, k.value), figs: mfpFigs(a, r),
    notes: st.label === 'No stop' ? '' : acctNotes(a, st), open: mfpOpenHtml(a),      // the trade's own line already says it
    foot: `<div class="ac-foot"><details data-acct="${esc(a.id)}"><summary>Details</summary><div class="ac-more ac-plain">${mfpDetailsHtml(a)}</div></details><div class="golive-slot" data-preflight="${esc(a.id)}" id="golive-${esc(a.id)}"></div>
      <div class="ac-acts"><button class="pn-link" data-edit="${esc(a.id)}">Settings</button></div></div>` });
  const trail = a.environment !== 'vest' || !a.vestAccountId ? '' : a.profitTrailEffectiveThreshold
    ? ruleRow('Profit trail', `Starts at +${money(a.profitTrailEffectiveThreshold)}`, esc({ armed: 'not reached yet', paused: 'paused', warming: 'triggered, waiting for market data', trailing: 'trailing open positions' }[a.profitTrailState] || ''))
    : ruleRow('Profit trail', a.profitTrailThreshold === null ? 'Off' : a.kind === 'evaluation' ? 'Off, it runs to the pass' : 'Waiting for account size');
  const rules = connection.rules, unsure = isTdv(a) && rules && (!rules.plan || rules.planSource === 'guessed'), recon = s?.reconciliation, left = acctToTarget(a, k.value);
  const trades = isTdv(a) ? (a.tradovateTrades || []).slice().reverse() : [];
  const work = `${acctGrp('Right now', `<dl class="fx">${isTdv(a) && s ? ruleRow('Open profit or loss', money(num(s.openPnL))) + ruleRow('Closed today', money(num(s.realizedPnL))) : ''}
        ${r ? ruleRow('Next trade risks', money(r.risk), esc(sizedBy)) : ''}${ruleRow('Room for new trades', money(k.free), blocked)}
        ${isTdv(a) && s ? `${num(a.mll_floor) > 0 ? ruleRow('Fails below', money(a.mll_floor)) : ''}${a.dailyFloor ? ruleRow('Today’s limit', money(a.dailyFloor)) : ''}` : ''}
        ${ruleRow('Account value read', esc(s?.at ? ago(s.at) : `Waiting for ${from}`), s?.at ? from : '')}${st.tone === 'ok' ? ruleRow('Status', esc(st.label), esc(st.detail)) : ''}</dl>`)}
      ${isTdv(a) && rules ? acctGrp('Firm plan', `${limitSourcesHtml(a)}${rules.plan && rules.planSource !== 'guessed' ? planPicker(a, rules) : ''}`) : ''}
      ${acctGrp('How the room is worked out', `<dl class="fx">${(k.w.steps || []).map(x => ruleRow(esc(x.label), money(x.value), esc(x.kind))).join('') || ruleRow('No figures yet', '')}
        ${ruleRow('Current drawdown', money(k.drawdown))}${ruleRow('Deepest observed drawdown', money(k.maxDD))}${ruleRow('Peak value', money(num(k.w.peakEquity)))}</dl>`)}
      ${!isTdv(a) && !isMfp(a) && s ? acctGrp('How the account value is worked out', `<dl class="fx">${ruleRow('Available balance', money(num(s.availableBalance)))}${ruleRow('Reserved collateral', money(num(s.reservedCollateral)))}
        ${ruleRow('Midpoint P&amp;L', 'Added', 'fees and funding are already in the balance')}</dl>`) : ''}
      ${recon ? acctGrp('Imported history', `<dl class="fx">${ruleRow('Cash transactions', recon.transactions || 0)}${ruleRow('Historical positions', recon.closedPositions || 0)}
        ${ruleRow('Fee cash flow', money(num(recon.fees), 4))}${ruleRow('Funding cash flow', money(num(recon.funding), 4))}</dl>`) : ''}`;
  const details = `<details data-acct="${esc(a.id)}"><summary>Details</summary><div class="ac-more">
      ${acctGrp(positions.length ? 'Open trades' : 'Next', `${openMore}${limits.slice(1).map(m => V.meter(m)).join('')}<dl class="fx">${positions.length ? '' : ruleRow('Open trades', 'None')}${left == null ? '' : ruleRow('To target', left ? money(left) : 'Reached')}${trail}
        ${k.w.failPrice ? ruleRow('Hits its floor if', `${esc(positions[0]?.symbol || 'the market')} reaches ${fmt(k.w.failPrice)}`, 'estimate, nothing else changing') : ''}</dl>`)}
      ${isTdv(a) ? acctGrp('Firm rules', firmRulesHtml(a)) : ''}
      ${trades.length ? acctGrp('Trades', `<dl class="fx">${trades.map(t => ruleRow(`${t.direction > 0 ? 'Long' : 'Short'} ${esc(t.qty)} ${esc(futuresName(t.contract))}`, t.net != null ? money(t.net) : '',
          `${esc({ open: 'open', closed: 'closed', skipped: 'not sent', rejected: 'refused by Tradovate', unknown: 'check Tradovate', queued: 'sending', filling: 'filling', cancelled: 'cancelled', resolved: 'checked' }[t.state] || t.state)}${t.reason && t.state !== 'open' ? ', ' + esc(t.reason) : ''}`)).join('')}</dl>`) : ''}
    </div><details class="ac-work" data-acct-work="${esc(a.id)}"><summary>${isTdv(a) ? 'Plan and workings' : 'Workings'}</summary><div class="ac-more">${work}</div></details></details>`;
  return acctShell({ a, st, cls, limit: limits[0], value: k.value, valueNote: s?.at ? `${from}, ${ago(s.at)}` : `Waiting for ${from}`, risk: r?.risk, why: [sizedBy, blocked].filter(Boolean).join('. '),
    notes: acctNotes(a, st) + (unsure ? planPicker(a, rules) : ''), open,
    foot: `<div class="ac-foot">${details}<div class="golive-slot" data-preflight="${esc(a.id)}" id="golive-${esc(a.id)}"></div>
      <div class="ac-acts">${!isMfp(a) && !isTdv(a) && !a.vestAccountId && !a.live ? `<button class="btn small" data-topractice="${esc(a.id)}">Make it a practice account</button>` : ''}
      <button class="pn-link" data-edit="${esc(a.id)}">Settings</button></div></div>` });
}

// ---------------------------------------------------------------------------------------------
// Firm rules on a Tradovate account: which plan it trades by, and where it stands today.
// ---------------------------------------------------------------------------------------------
const ruleShare = v => num(v) === null ? '—' : `${Math.round(num(v) * 100)}%`;
function planOptions(a, current, choose = false) {
  const plans = (OV.tradovate?.plans || []).filter(p => p.stages?.[a.kind === 'funded' ? 'funded' : 'evaluation']);
  const size = num(a.original) || 0;
  const near = p => Math.abs(p.size - size) <= p.size * 0.1;
  const opt = p => `<option value="${esc(p.name)}" ${p.name === current ? 'selected' : ''}>${esc(p.name)}</option>`;
  const fits = plans.filter(near), rest = plans.filter(p => !near(p));
  const firms = [...new Set(rest.map(p => p.firm))];
  return `${choose ? '<option value="" disabled selected>Choose the plan…</option>' : ''}<option value="" ${!choose && !current ? 'selected' : ''}>No firm plan (Tradovate's limits only)</option>
    ${fits.length ? `<optgroup label="${esc(money(size, 0))} accounts">${fits.map(opt).join('')}</optgroup>` : ''}
    ${firms.map(f => `<optgroup label="${esc(f)}">${rest.filter(p => p.firm === f).map(opt).join('')}</optgroup>`).join('')}`;
}

// The likeliest exact plan behind a guessed match: the first same-firm plan of this size.
function guessedPick(a, r) {
  const firm = (OV.tradovate?.plans || []).find(p => r.plan.startsWith(p.firm))?.firm;
  const size = num(a.original) || 0;
  const p = (OV.tradovate?.plans || []).find(x => x.firm === firm && Math.abs(x.size - size) <= x.size * 0.1
    && (a.kind === 'funded' || x.stages.evaluation));
  return p ? p.name : '';
}

function planPicker(a, r) {
  const guessed = r.planSource === 'guessed';
  const known = r.plan && !guessed;
  const msg = guessed ? `<b>Check the plan.</b> Matched to ${esc(r.plan)} from the account name and size. <small>The strictest rules that could apply are used until you pick the exact one.</small>`
    : `<b>Which plan is this?</b> <small>Until you choose, Autopilot only protects the limits Tradovate reports. No consistency or payout tracking.</small>`;
  return `<form class="plan-pick ${known ? 'known' : guessed ? 'guessed' : 'unknown'}" data-plan-form="${esc(a.id)}">
    ${known ? '' : `<p class="small">${msg}</p>`}
    <div class="plan-row">
      <select name="plan" aria-label="Firm plan" ${known ? "" : "required"}>${planOptions(a, known ? r.plan : guessed ? guessedPick(a, r) : '', !known && !guessed)}</select>
      <select name="kind" aria-label="Stage"><option value="evaluation" ${a.kind !== 'funded' ? 'selected' : ''}>Evaluation</option><option value="funded" ${a.kind === 'funded' ? 'selected' : ''}>Funded</option></select>
      <button class="btn small">${known ? 'Save plan' : guessed ? 'Use this plan' : 'Save plan'}</button>
    </div></form>`;
}

// The one label and value line used inside every account card. Goes in a <dl class="fx">, like facts().
function ruleRow(label, value, note = '', tone = '') {
  return `<div class="${tone}"><dt>${label}</dt><dd>${value}${note ? ` <small>${note}</small>` : ''}</dd></div>`;
}

// A contract limit in words. Ten micros count as one mini, and some plans allow no minis.
const contractWords = (micros, microsOnly) => `${fmt(micros, 0)} micros${microsOnly ? ', no minis' : micros >= 10 ? ` or ${fmt(Math.floor(micros / 10), 0)} mini${micros >= 20 ? 's' : ''}` : ''}`;

function limitSourcesHtml(account) {
  const names = { drawdown: 'Maximum loss', dailyLoss: 'Daily loss', trailing: 'Drawdown mode',
    lockAt: 'Trailing lock', profitTarget: 'Evaluation target', profitBuffer: 'Profit cushion',
    consistency: 'Consistency', winDays: 'Winning days', winThreshold: 'Winning-day profit',
    payoutGoal: 'Payout-cycle profit', payoutMin: 'Minimum payout', payoutCap: 'Payout cap',
    buffer: 'Payout buffer', maxMicros: 'Contract limit', brokerFloor: 'Liquidation floor', brokerDailyFloor: 'Daily floor' };
  const rows = Object.entries(account.connection?.limitSources || {}).filter(([key]) => names[key]);
  if (!rows.length) return '';
  const format = (key, value) => value == null ? '—' : key === 'trailing' ? esc(value)
    : key === 'consistency' ? ruleShare(value) : key === 'maxMicros' ? contractWords(value, /^(Tradeify Miami|Alpha Static)/.test(account.firmPlan || '')) : key === 'winDays' ? esc(value) : money(value);
  return `<details class="section-options"><summary>Limit sources</summary>
    <dl class="fx">${rows.map(([key, r]) => ruleRow(names[key], format(key, r.value),
      esc(r.source) + (r.broker != null && String(r.broker) !== String(r.value)
        ? ', broker reports ' + format(key, r.broker) : ''))).join('')}</dl></details>`;
}

// The same lines for every futures account: how profit, daily loss, max loss and open trades are protected.
function protectionLinesHtml(a, skip = []) {
  const rows = (a.connection?.protection || []).filter(r => !skip.includes(r.key));
  if (!rows.length) return '';
  return `<dl class="fx" aria-label="Protection">${rows.map(r => { const [first, ...rest] = String(r.text || '').split(', ');
    return ruleRow(esc(r.label), esc(first), esc(rest.join(', ')), { wait: 'quiet', warn: 'warn', off: 'quiet' }[r.state] || ''); }).join('')}</dl>`;
}

function firmRulesHtml(a) {
  const r = a.connection?.rules;
  if (!r) return '';
  const rows = [];
  if (r.dailyLoss?.hard) {      // the soft limit is the bar beside this
    const stopped = ['dailyLoss', 'hardDailyLoss'].includes(r.dayLock?.kind) || num(r.dailyLoss.left) <= 0;
    rows.push(ruleRow('Daily loss', stopped ? 'Entries blocked' : money(r.dailyLoss.left) + ' left',
      r.dailyLoss.hard ? `closes at ${money(r.dailyLoss.closesAt)}, limit ${money(r.dailyLoss.limit)} fails the account` : `limit ${money(r.dailyLoss.limit)}`, stopped ? 'warn' : ''));
  }
  if (r.target) rows.push(ruleRow('Profit target', num(r.target.left) > 0 ? `${money(r.target.left)} to go` : 'Reached', `made ${money(r.target.made)} of ${money(r.target.adjustedGoal ?? r.target.goal)}${num(r.target.adjustedGoal) > num(r.target.goal) ? ', raised by consistency from ' + money(r.target.goal) : ''}`));
  if (r.consistency) {
    const c = r.consistency;
    rows.push(ruleRow('Consistency', c.share !== null && c.share !== undefined ? `Best day ${ruleShare(c.share)}` : 'No profit yet',
      `limit ${ruleShare(c.limit)}${c.todayCap ? `, today can make up to ${money(c.todayCap)}` : ''}`, c.ok ? '' : 'warn'));
  }
  if (r.winDays) rows.push(ruleRow('Winning days', `${r.winDays.have} of ${r.winDays.need}`, `days of ${money(r.winDays.threshold, 0)}+ this cycle`));
  for (const [key, title] of [['dailyProfit', 'Daily profit stop'], ['weeklyProfit', 'Weekly profit stop']]) {
    if (r[key]) rows.push(ruleRow(title, money(r[key].goal, 2), money(r[key].left, 2) + ' remaining'));
  }
  if (r.winDays?.suggestedDailyProfit != null) rows.push(ruleRow('Daily profit pace',
    money(r.winDays.suggestedDailyProfit, 2), 'Winning-day minimum plus $10, within the consistency cap'));
  if (r.payout) rows.push(ruleRow('Payout', r.payout.ready ? `Ready: about ${money(r.payout.amount)}` : 'Not yet',
    r.payout.ready ? '' : (r.payout.waitingFor || []).map(esc).join(', '), r.payout.ready ? 'good' : ''));
  if (r.dayLock) rows.push(ruleRow('Entries', r.dayLock.kind === 'weeklyProfit' ? 'Blocked this trading week' : r.dayLock.kind === 'maxLoss' ? 'Blocked while the account is too close to its floor' : 'The daily lock resets at 18:00 New York', '', 'warn'));
  return `<div class="firm-rules">
    ${protectionLinesHtml(a, ['daily', 'floor'])}
    ${rows.length ? `<dl class="fx">${rows.join('')}</dl>` : ''}
    ${r.daysTracked ? '' : '<p class="muted small">Day results are recorded from today. Earlier days at the firm are not known to Autopilot.</p>'}
    ${r.payout?.ready ? `<div class="row"><button class="btn small" type="button" data-payout="${esc(a.id)}">Record approved payout</button></div>` : ''}
  </div>`;
}

function wireFirmRules(host, refresh = renderAccounts) {
  $$('[data-plan-form]', host).forEach(form => {
    form.kind.onchange = () => {
      const account = OV.accounts.find(a => a.id === form.dataset.planForm);
      if (!account) return;
      const selected = form.plan.value;
      const available = (OV.tradovate?.plans || []).some(p => p.name === selected && p.stages?.[form.kind.value]);
      form.plan.innerHTML = planOptions({ ...account, kind: form.kind.value }, available ? selected : '', !available);
    };
    form.onsubmit = run(async event => {
      event.preventDefault();
      if (VIEW_MODE || OV.readOnly) return;
      await api(`/api/tradovate/accounts/${form.dataset.planForm}/rules`, {
        body: { firmPlan: form.plan.value, kind: form.kind.value }
      });
      toast(form.plan.value ? `Using ${form.plan.value} rules.` : 'Using Tradovate’s limits only.');
      await poll({ force: true }); refresh();
    });
  });
  $$('[data-payout]', host).forEach(b => b.onclick = run(async () => {
    if (!(await ask('Record this payout after the firm approves it. The next session starts a new payout cycle.'))) return;
    await api(`/api/tradovate/accounts/${b.dataset.payout}/payout`, { body: {} });
    toast('New payout cycle started.'); await poll({ force: true }); renderAccounts();
  }));
}

// One open trade in its broker's own prices, so every screen shows the same figures. Vest prices stay for Vest and practice.
function brokerTrade(a, p) {
  if (isMfp(a) && p.mfpMark) {
    const x = mfpPrices(a), tp = num(p.mfpTarget), side = Math.sign(num(p.qty)), pass = x?.pass && (!tp || (tp - x.pass) * side >= 0);
    return { ...p, mark: p.mfpMark ?? p.mark, stop: p.mfpStop, target: pass ? x.pass : p.mfpTarget, targetName: pass ? 'Passes at' : 'Target', own: true };
  }
  if (isTdv(a) && p.futuresMark) {
    const alone = (a.snapshot?.positions || []).length === 1;
    return { ...p, mark: p.futuresMark, stop: p.futuresStop, target: p.futuresTarget, pnl: alone ? a.snapshot.openPnL : null, own: true };
  }
  return p;
}
// One open trade, drawn the same on Overview, Accounts and the account manager.
function openTradeHtml(a, p, sub = '', review = null, act = '') {
  const live = a.environment === 'paper' || (a.connection?.state === 'live' && !a.connection.error), t = brokerTrade(a, p), size = num(fmt(Math.abs(num(p.qty)), 4).replace(/,/g, ''));
  const own = isMfp(a) ? mfpPrices(a) : isTdv(a) ? futuresPositionLevels(a, p, review) : (a.positionLevels || []).find(x => x.positionId === p.positionId);
  return V.tradeLine({ ...t, yours: a.environment !== 'vest' && a.environment !== 'paper' && !p.strategy, priceStatus: live ? t.priceStatus : 'unavailable', pnl: live ? t.pnl : null,
    fails: own?.fail ?? (own?.failure ? (a.tradovateRules?.dailyLossHard ? own.accountStopPrice : own.failure.floorPrice) : own?.failPrice), goal: own?.pass ?? own?.goalPrice ?? own?.passPrice }, {
    name: p.label ? esc(p.label) : `${num(p.qty) > 0 ? 'Long' : 'Short'} ${size} ${esc(marketName(p.symbol))}`,
    sub: sub || esc(p.strategy ? OV.strategies.find(s => s.id === p.strategy)?.name || 'Strategy trade' : 'Your own trade'), act, mark: t.own ? null : OV.quotes?.[p.symbol]?.last ?? OV.quotes?.[p.symbol]?.mark });
}
// Prices on MyFundedPerps where one open trade ends the account, passes it, or is closed first. Exact but for fees.
function mfpPrices(a) {
  const s = a.snapshot || {}, p = (s.positions || [])[0], bal = num(s.balance), entry = num(p?.entry), qty = num(p?.qty);
  if ((s.positions || []).length !== 1 || !p.mfpMark || !qty || !entry || bal === null) return null;
  const at = level => num(level) > 0 ? entry + (num(level) - bal) / qty : null, g = a.connection?.guard || {};
  const lines = [g.letRun ? null : g.emergencyLevel, g.ownTrade ? null : g.staticEmergency].map(num).filter(v => v !== null);
  return { target: num(p.mfpTarget), now: num(p.mfpMark), pnl: num(s.equity) - bal, fail: at(a.mll_floor), pass: at(a.vestTargetBalance), close: lines.length ? at(Math.max(...lines)) : null };
}
const MFP_ENDS = { take_profit: 'take-profit', day_stop: 'the daily limit stop', stop_loss: 'stop', user: 'you', liquidation: 'liquidation', reversal: 'a reversal', system: 'MyFundedPerps' };
function mfpOpenHtml(a) {
  const last = (a.mfpHistory || []).slice(-1)[0];
  if (!(a.snapshot?.positions || []).length) return last && Date.now() - Date.parse(last.at) < 864e5 ? `<div class="ac-pos"><b>Last trade</b><span><b class="${signCls(last.net)}">${last.net == null ? '—' : signed(num(last.net))}</b>, closed by ${esc(last.trail ? 'the profit trail' : MFP_ENDS[last.reason] || last.reason)}${last.exit ? ` at ${fmt(num(last.exit))}` : ''}, ${ago(last.at)}</span></div>` : '';
  return (a.snapshot?.positions || []).map(p => openTradeHtml(a, p)).join('');
}
// The second line of figures beside the bar: the open trade's three prices, or what the next trade does.
function mfpFigs(a, r) {
  const x = mfpPrices(a), px = v => v == null ? '—' : fmt(v, v < 100 ? 3 : 0), s = a.snapshot || {};
  const t = a.connection?.trail;
  if (x && t) return figure({ label: t.on ? 'Trail keeps' : 'Trail starts at', value: money(t.on ? t.keeps : t.start), title: `Follows the best profit of this trade and gives back at most about ${money(t.give)}` })
    + figure(x.close === null ? { label: 'Gives back', value: money(t.give) } : { label: 'Auto-closes at', value: px(x.close), title: 'Everything is closed here, just before today’s limit' }) + figure({ label: 'Fails at', value: px(x.fail) });
  return x ? figure({ label: 'Passes at', value: px(x.pass) }) + (x.close === null ? figure(x.target && x.pass && (x.pass - x.target) * Math.sign(num(s.positions[0].qty)) > 0 ? { label: 'Take profit', value: px(x.target), title: 'A real order at MyFundedPerps' } : { label: 'Price now', value: px(x.now) }) : figure({ label: 'Auto-closes at', value: px(x.close), title: 'Everything is closed here, just before today’s limit' })) + figure({ label: 'Fails at', value: px(x.fail) })
    : !num(s.dailyLimit) && num(s.staticFloor) ? figure({ label: 'Fails below', value: money(s.staticFloor, 0) }) + figure({ label: 'Left to lose', value: money(Math.max(0, num(s.equity) - num(s.staticFloor)), 0) }) + figure({ label: 'Daily limit', value: 'None' })
    : figure({ label: 'Strategies stop at', value: num(s.usableFloor) ? money(s.usableFloor, 0) : '—', title: 'At this account value no new strategy trade opens until the reset. The rest is kept for slippage.' }) + figure({ label: 'Daily limit', value: num(s.dailyLimit) ? money(s.dailyLimit, 0) : '—' }) + figure({ label: 'Resets at', value: nextResetLocal(24) });
}
function mfpDetailsHtml(a) {
  const s = a.snapshot || {}, t = a.mfpTrades || [], x = mfpPrices(a), r = tradeRisk(a), prize = num(a.original) <= 2500 && (/select/i.test(a.label || '') || a.kind === 'funded' && num(a.original) === 2500 && num(s.dailyLimit) > 0);
  const earned = (num(s.balance) - num(a.original)) * .9, news = a.connection?.news;
  const words = { queued: 'waiting', sending: 'sending', filling: 'filling', open: 'open', closed: 'closed', rejected: 'refused by MyFundedPerps', unknown: 'check MyFundedPerps', skipped: 'not sent' };
  const cells = [num(s.dailyFloor) && { label: 'Today’s floor', value: money(s.dailyFloor, 0), caption: `${money(s.dailyLimit, 0)} a day, resets ${nextResetLocal(24)}` },
    num(s.staticFloor) && { label: 'Drawdown floor', value: money(s.staticFloor, 0), caption: 'maximum loss' },
    num(a.vestTargetBalance) && { label: 'Pass', value: money(a.vestTargetBalance, 0), caption: 'a touch is enough' },
    a.connection?.trail && { label: 'Profit trail', value: money(a.connection.trail.start), caption: `starts there, gives back ${money(a.connection.trail.give)}` },
    r && { label: 'Next trade risks', value: money(r.risk), caption: esc(r.why || '') },
    x?.target && { label: 'Take-profit order', value: fmt(x.target), caption: x.pass ? 'books the pass after the fee, never lower' : 'resting at MyFundedPerps' },
    { label: 'Last trade', value: a.mfpLastTradeAt ? ago(a.mfpLastTradeAt) : 'None yet', caption: `${a.kind === 'funded' ? 7 : 30} idle days fails it` },
    prize && a.kind !== 'funded' && { label: 'Once funded', value: 'Store credit', caption: 'prize account size' },
    prize && a.kind === 'funded' && num(s.staticFloor) < num(a.original) && { label: 'Payout ready', value: money(Math.max(0, earned)), caption: earned >= 50 ? 'your 90%, as store credit' : 'your 90%, store credit, from $50' },
    prize && a.kind === 'funded' && num(s.staticFloor) < num(a.original) && { label: 'After a payout', value: money(a.original, 0), caption: 'the drawdown floor moves up to here' },
    news && { label: 'News pause', value: news.title ? new Date(news.from).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : 'None soon', caption: news.title ? `${esc(news.title)}, no strategy entries for 12 min` : 'no restricted release listed' }].filter(Boolean);
  return `<div class="ac-cells">${cells.map(figure).join('')}</div>${(a.mfpHistory || []).some(r => !r.byStrategy) ? acctGrp('Your trades', `<dl class="fx">${a.mfpHistory.filter(r => !r.byStrategy).slice(-8).reverse().map(r => ruleRow(`${r.side === 'long' ? 'Long' : 'Short'} ${esc(r.size)} ${esc(r.market)}`, r.net == null ? '—' : signed(num(r.net)), `${fmt(num(r.entry))} to ${r.exit ? fmt(num(r.exit)) : '—'}, closed by ${esc(r.trail ? 'the profit trail' : MFP_ENDS[r.reason] || r.reason)}, ${ago(r.at)}`)).join('')}</dl>`) : ''}${t.length ? acctGrp('Strategy trades', `<dl class="fx">${t.slice().reverse().map(r => ruleRow(`${r.direction > 0 ? 'Long' : 'Short'} ${esc(r.qty)} ${esc(String(r.marketId || '').split('|').pop())}`, r.net != null ? money(r.net) : '',
      `${esc(words[r.state] || r.state)}${r.reason && r.state !== 'open' ? ', ' + esc(r.reason) : ''}${r.mfpStop ? `, stop ${esc(r.mfpStop)}` : ''}`)).join('')}</dl>`) : ''}`;
}

function preflightHtml(pf, a) {
  const armed = pf.armed;
  // One simple control. The full checklist only appears, collapsed, when something
  // actually needs attention before arming.
  const notReady = pf.checks.filter(c => c.blocking && !c.ok);
  const why = !armed && notReady.length ? `<details class="golive-why"><summary>Why not yet? (${notReady.length})</summary>
    <ul class="checks golive-checks">${notReady.map(c => `<li><span class="mark bad">${MARK.bad}</span>
      <span class="lbl">${esc(c.label)}</span><span class="det">${esc(c.fix || c.detail)}</span></li>`).join('')}</ul></details>` : '';
  const btn = armed
    ? `<button class="btn small danger pf-arm">Turn off live</button>`
    : `<button class="btn small primary pf-arm" ${!pf.armable ? 'disabled' : ''}>Arm live trading</button>`;
  return `<div class="golive-box">${btn}
    ${armed ? '' : `<span class="golive-say">${pf.armable ? 'One tap: records consent and turns this account on.' : 'Almost ready, see below.'}</span>`}${why}</div>`;
}

// Refresh only the small live-control boxes on the accounts page, never the whole
// page — so the page never jumps or scrolls while you are reading it.
// The whole page is rebuilt every ACCOUNTS_REFRESH_MS, but only when you are not
// scrolling, typing or hovering an open panel (poll() checks userBusy first), and the
// rebuild keeps your scroll position and open sections.
const ACCOUNTS_REFRESH_MS = 10000;
let accountsRenderedAt = 0;
// What the account cards show; the page is only rebuilt when this changes, so cards do not
// re-lay themselves out every 10 s while nothing is happening.
let accountsShown = '';
const accountsSignature = () => JSON.stringify((OV?.accounts || []).map(a => [a.id, a.label, a.finished, a.live, a.enabled,
  a.snapshot?.equity, a.snapshot?.positions?.length, a.waterfall?.free, a.waterfall?.mllRemaining, a.waterfall?.dllRemaining,
  a.accountStatus?.label, a.vestStep, a.book?.equity, a.book?.trades, a.book?.positions?.length, a.floorProtection?.loss,
  a.profitTrailThreshold, a.profitTrailEffectiveThreshold, a.profitTrailState,
  a.snapshot?.positions?.map(p => [p.positionId, p.stop, p.target, p.vestStopControl])])
  .concat([OV?.entriesPaused, OV?.autoAdvanceVestSteps, OV?.autoArmVestAccounts, OV?.autoActivateVestFunded, (OV?.openPlans || []).length]));
function refreshAccountControls() {
  if (!viewState.editing && Date.now() - accountsRenderedAt >= ACCOUNTS_REFRESH_MS && accountsSignature() !== accountsShown) { renderAccounts(); return; }
  $$('[data-preflight]').forEach(d => loadPreflight(d.dataset.preflight));
  const note = $('#accounts-updated');
  if (note) note.textContent = 'Numbers update on their own when they change.';
}

async function loadPreflight(aid) {
  const box = document.getElementById('golive-' + aid);
  if (!box) return;
  try {
    const pf = await api('/api/accounts/' + aid + '/preflight');
    if (!box.isConnected) return;
    // Unchanged: leave it alone, so an open "Why not yet?" stays open and nothing reflows.
    const sig = JSON.stringify(pf);
    if (box.dataset.sig === sig) return;
    box.dataset.sig = sig;
    box.innerHTML = preflightHtml(pf, aid);
    box.querySelector('.pf-arm').onclick = run(async () => {
      await api('/api/accounts/' + aid + '/live', { body: { live: !pf.armed } });
      toast(pf.armed ? 'Live turned off.' : 'Live on. Autopilot will protect this account automatically.');
      await poll();
      loadPreflight(aid);
    });
  } catch (e) {
    if (box.isConnected) box.innerHTML = `<p class="neg-v small">${esc(e.message)}</p>`;
  }
}

function openStrategy(sid, tab) {
  nav('strategies');
  if (!sid) return;
  // Older callers pass the step number of the former tabbed editor.
  viewState = { sid, section: { 0: 'script', 1: 'settings', 2: 'settings', 3: 'test' }[tab] || tab };
  render();
}

function setupSteps() {
  const ss = OV.strategies, accts = OV.accounts;
  return [
    { title: 'Add an account', text: 'Connect Vest to discover your accounts, or add a practice account to try a strategy with pretend money.', done: accts.length > 0, action: 'Connect Vest', go: () => nav('connect') },
    { title: 'Add a strategy', text: 'Paste Pine Script or NinjaScript, or connect a TradingView alert.', done: ss.length > 0, action: 'Add strategy', go: () => nav('strategies') },
    { title: 'Choose which accounts trade it', text: 'Tick accounts and set how much each trade may risk.', done: ss.some(s => (s.autoAssign || []).length || Object.values(s.assignments || {}).some(Boolean)), action: 'Open strategy', go: () => openStrategy(ss[0]?.id, 1) },
    { title: 'Test it on past prices', text: 'Optional. The Strategy tester shows how it would have traded, like TradingView’s.', done: (OV.counts?.runs || 0) > 0, optional: true, action: 'Open tester', go: () => openStrategy(ss[0]?.id, 3) },
    { title: 'Switch the strategy on', text: 'It starts watching live Vest prices.', done: ss.some(s => s.state === 'live'), action: 'Switch on', go: () => openStrategy(ss[0]?.id, 0) },
    { title: 'Resume entries', text: 'Entries are paused until you resume them. Your choice is remembered next time.', done: !OV.entriesPaused, action: 'Resume', go: () => $('#st-pause').click() },
  ];
}

// One real account's part of todayReal(), by the same rules. null: it is not counted there yet.
function homeToday(a) {
  const s = a.snapshot || {}, at = Date.parse(s.at);
  if (a.environment === 'vest') {      // the server counts a Vest account once this day's starting value is known
    const equity = num(s.equity ?? s.balance), reset = vestDayStart(s), age = Date.now() - Date.parse(s.resetCycle);
    return isFinished(a) || equity === null || reset === null || !(age >= 0 && age < 864e5) ? null : equity - reset;
  }
  const ny = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date()).split(':').map(Number);
  const inSession = at >= Date.now() - (((ny[0] + 7) % 24) * 60 + ny[1] + 1) * 6e4;
  if (isTdv(a)) return inSession ? (num(s.realizedPnL) || 0) + (num(s.openPnL) || 0) : null;
  return isMfp(a) && s.at && a.mfpDayStart?.equity && (!isFinished(a) || inSession) ? num(s.equity) - num(a.mfpDayStart.equity) : null;
}

function renderHome() {
  const m = $('#main');
  if (!OV || !HL) { m.innerHTML = '<p>Loading…</p>'; return; }
  const scroll = m.scrollTop;
  const live = OV.strategies.filter(s => s.state === 'live');
  const active = OV.accounts.filter(a => !isFinished(a));
  const real = active.filter(a => a.environment === 'vest');
  const tdvAccts = active.filter(isTdv);
  const mfpAccts = active.filter(isMfp);
  const trading = real.concat(tdvAccts, mfpAccts);
  const practice = active.filter(a => a.environment === 'paper');
  const activeIds = new Set(trading.map(a => a.id));
  const att = attention();
  const stepsList = setupSteps();
  const setupDone = stepsList.filter(s => !s.optional).every(s => s.done);
  // Vest login: ok/expiring = signed in; expired = was signed in, session ended; none = never.
  const vest = OV.vest?.state || 'none';
  const signedIn = vest === 'ok' || vest === 'expiring';
  const activeVest = active.some(a => a.environment === 'vest');
  const armed = trading.filter(a => a.live).length;
  const tdvLogin = (OV.tradovate?.connections || []).find(c => c.needsLogin);
  let tone = 'ok', head = 'Autopilot is running', sub = '';
  let action = OV.entriesPaused && active.length ? '<button class="btn warn" id="h-resume">Resume entries</button>' : '';
  const openVest = '<button class="btn primary" id="h-vest">Open Vest</button>';
  if (!OV.accounts.length && !signedIn) { tone = 'info'; head = 'Welcome. Let’s set up'; sub = 'Six short steps. Nothing trades until the last one.'; }
  else if (!OV.accounts.length) { tone = 'info'; head = 'Vest is connected'; sub = 'Waiting for your Vest accounts to appear. They are picked up automatically within a minute.'; }
  else if (!signedIn && activeVest) {
    tone = OV.vest?.armed ? 'bad' : 'warn'; head = 'Vest is signed out';
    sub = 'Sign in to Vest in Chrome. Until then Autopilot cannot read your accounts or place protective stops.'; action = openVest;
  }
  else if (!active.length) {
    tone = 'info'; head = 'No active accounts';
    sub = signedIn ? 'Vest is connected. New accounts appear here automatically.' : 'Sign in to Vest so new accounts are picked up.';
    action = signedIn ? '' : openVest;
  }
  else if (att.act.length) { tone = 'bad'; head = att.act.length === 1 ? 'One thing needs you now' : `${att.act.length} things need you now`; }
  else if (!trading.length) { tone = 'info'; head = 'No accounts to trade right now'; sub = 'Your strategies are ready and waiting for the next account.'; }
  else if (vest === 'expiring' && activeVest) { tone = 'warn'; head = 'Vest session ending soon'; sub = OV.vest.message; action = openVest; }
  else if (OV.entriesPaused) { tone = 'warn'; head = 'Paused. Nothing new will open'; sub = 'Open trades keep their stops and targets. Resume when you are ready.'; }
  else if (!live.length) { tone = 'warn'; head = 'Nothing is switched on'; sub = 'Switch a strategy on to start watching for trades.'; }
  const t = HL.today;
  const positions = OV.accounts.filter(isReal)
    .flatMap(a => (a.snapshot?.positions || []).map(p => ({ a, p })));
  const todayNet = todayReal(), todayKnown = todayNet !== null;
  const tunnel = OV.webhookTunnel || {};
  const external = live.some(s => s.language === 'tradingview');
  const lastVela = (SIGS || []).find(s => s.source === 'vela');
  const alertsDown = typeof tunnel.online === 'boolean' && !tunnel.online && !tunnel.needsUpdate;
  const recent = (SIGS || []).slice(0, 5);
  const chartBox = $('#home-chart');
  const dd = OV.portfolioDrawdown;
  // Everything that wants a person is one list of rows: the state of the page first, then what needs you, then what to know.
  const told = [], bare = positions.filter(x => !x.p.stop && (x.a.environment === 'vest' || x.p.strategy)), noStop = bare.length;      // your own trade without a stop is your call
  if (noStop) {
    told.push({ tone: 'bad', title: `${noStop} open trade${noStop === 1 ? ' has' : 's have'} no stop`, text: bare.map(({ a, p }) => `${p.label || p.symbol} on ${shortLabel(a)}`).join(', '), go: 'data-go="accounts"', act: 'Open accounts' });
    if (tone === 'ok') { tone = 'bad'; head = 'Open trade without a stop'; }
  }
  if (sub) told.push({ tone, title: head, text: sub, button: action });
  if (tunnel.needsUpdate) told.push({ tone: 'warn', title: 'Your webhook address changed', text: 'Alerts using the previous address need updating.', button: '<button type="button" class="btn small" id="h-webhook">Get the new address</button>' });
  if (alertsDown && external) told.push({ tone: 'bad', title: 'Alerts are offline', text: tunnel.error || 'Check Tailscale on this PC' });
  if (dd?.active) told.push({ tone: num(dd.riskScale) < 1 ? 'warn' : 'off', title: `Vest lineup entry risk ${fmt(100 * num(dd.riskScale), 0)}%`, text: dd.reason || `Reference drawdown ${fmt(num(dd.drawdownR), 2)}R.` });
  for (const a of trading) for (const r of a.connection?.protection || []) if (r.state === 'warn') told.push({ tone: 'warn', title: `${shortLabel(a)}: ${r.label}`, text: r.text });
  if (noStop) att.act = att.act.filter(x => !/: No stop$/.test(x.title));      // the row above already names these trades
  const needs = needsYouHtml(att, told), urgent = att.act.length || told.some(x => x.tone === 'bad');
  // The only thing left to set up is resuming, and that button is already on the page.
  const onlyResume = stepsList.filter(s => !s.optional && !s.done).length === 1 && action.includes('h-resume');
  const off = OV.strategies.length - live.length;
  const keep = new Set($$('details[data-keep][open]', m).map(d => d.dataset.keep));      // panels you opened stay open when the page refreshes
  m.innerHTML = `${pageHead({ title: 'Overview', state: esc(head), tone: { ok: '', info: 'off' }[tone] ?? tone, actions: sub ? '' : action })}
    <div class="pg-grid">
    ${urgent || tone === 'info' ? needs : ''}
    ${setupDone || onlyResume ? '' : setupHtml(stepsList)}
${OV.accounts.length ? homeSkyHtml({ trading, positions, noStop, armed, live, known: todayKnown, net: todayNet, next: homeNextHtml(live, trading, practice, t.paperNet, setupDone) }) : ''}
    ${urgent || tone === 'info' ? '' : needs}
    ${positions.length ? panel({ title: 'Open trades', icon: 'strategies', body: `<div class="ov-open">${positions.map(({ a, p }) => openTradeHtml(a, p, `${brokerBadge(brokerOf(a))}${acctName(a)}`)).join('')}</div>` }) : ''}
    ${homeResultsHtml(5)}
    ${recentTradesHtml()}
    ${att.earlier.length ? homeEarlierHtml(att.earlier) : ''}
    </div>`;
  $$('details[data-keep]', m).forEach(d => { if (keep.has(d.dataset.keep)) d.open = true; });
  const slot = $('#home-chart');      // the same drawing goes back in, so it does not flicker on every refresh
  if (chartBox && slot && chartBox.dataset.key === slot.dataset.key) slot.replaceWith(chartBox);
  m.scrollTop = scroll;
  refreshPerf();
  $('#h-resume')?.addEventListener('click', () => $('#st-pause').click());
  $('#h-practice')?.addEventListener('click', () => nav('accounts', { accountFilter: 'paper' }));
  $('#h-webhook')?.addEventListener('click', () => nav('settings', { settingsTab: lastVela ? 'vela' : recent.some(s => s.source === 'tradingview') ? 'tradingview' : 'vela' }));
  $('#h-vest')?.addEventListener('click', () => window.open('https://next.vestmarkets.com/', '_blank'));
  $('#open-accounts')?.addEventListener('click', () => nav('accounts'));
  $('#h-plans')?.addEventListener('click', e => { e.preventDefault(); nav('signals'); });
  $$('[data-step]').forEach(b => b.onclick = () => stepsList[Number(b.dataset.step)].go());
  $$('[data-goacct]').forEach(c => c.onclick = () => nav('accounts'));
  $$('[data-gostrat]').forEach(c => c.onclick = () => openStrategy(c.dataset.gostrat, 'live'));
  $$('[data-go]').forEach(b => b.onclick = () => nav(b.dataset.go));
  $$('[data-topractice]').forEach(b => b.onclick = run(() => toPractice(b.dataset.topractice)));
  wireDismiss(m);
}

// A practice account's own record: what it took, from which strategy, and how it ended.
function practiceTradesHtml(a, cap = 5) {
  const b = a.book || {};
  const rows = b.recent || [];
  const strat = id => OV.strategies.find(s => s.id === id)?.name || (id ? 'removed strategy' : 'entered by hand');
  const ticked = OV.strategies.filter(s => tradesOn(s, a));
  const on = ticked.filter(s => s.state === 'live'), off = ticked.filter(s => s.state !== 'live');
  const takes = ticked.length ? `<section class="ac-grp"><h4>Takes signals from</h4><div class="takes-list">${on.map(s => `<a href="#" class="tag" data-gostrat="${esc(s.id)}">${esc(s.name)}</a>`).join('')}
      ${off.length ? `<span class="muted small" title="${esc(off.map(s => s.name).join('\n'))}">${off.length} switched off</span>` : ''}</div></section>`
    : '<section class="ac-grp"><p class="muted small">No strategy is ticked for this account yet. Open a strategy, go to Settings and tick this account.</p></section>';
  if (!rows.length) return `<section class="practice ac-grp"><h4>Practice record</h4><p class="muted small">No trades yet. When a ticked strategy that is switched on signals, its trade shows here.</p></section>${takes}`;
  const why = r => ({ stop: 'Stop loss', target: 'Take profit', 'signal close': 'Strategy exit', 'max hold': 'Time limit',
    'daily flat': 'Scheduled close', 'kill switch': 'Flatten all', reversed: 'Reversal', 'manual close': 'You closed it' })[String(r || '').toLowerCase().replaceAll('_', ' ')] || (r ? String(r) : 'Exit');
  const list = part => logDays(part, t => t.exitAt, t => logRow({ at: t.exitAt, tone: num(t.net) > 0 ? 'ok' : num(t.net) < 0 ? 'bad' : '',
    title: `<span title="${esc(`${t.qty} units`)}">${num(t.direction) > 0 ? 'Long' : 'Short'} ${esc(marketName(t.symbol))} <small>${fmt(num(t.entry))} to ${fmt(num(t.exit))}</small></span>`,
    sub: esc(strat(t.strategy)), end: `<span class="${signCls(t.net)}">${signed(t.net)}</span>`, endSub: `${esc(why(t.reason))}${t.r ? `, ${esc(t.r)}R` : ''}` }));
  return `<section class="practice ac-grp ac-rec"><h4>Practice record</h4>
    ${rows.length > 1 ? V.strip(rows.slice().reverse().map(t => ({ tone: num(t.net) > 0 ? 'ok' : num(t.net) < 0 ? 'bad' : 'on', title: `${signed(t.net)}, ${when(t.exitAt)}` })), `Last ${rows.length} trades, won and lost`) : ''}
    ${list(rows.slice(0, cap))}
    ${rows.length > cap ? `<details class="section-options" data-log-rest="${esc(a.id)}"><summary>Show ${rows.length - cap} more</summary>${list(rows.slice(cap))}</details>` : ''}
    ${b.trades > rows.length ? `<p class="muted small">Latest ${rows.length} kept here. Every trade is under Signals.</p>` : ''}</section>${takes}`;
}

function practiceCard(a, cls = '') {
  const k = accountNumbers(a), book = a.book || {}, positions = book.positions || [], st = accountStatus(a, k), limits = meters(a, k), r = tradeRisk(a);
  return acctShell({ a, cls, limit: limits[0], value: k.value, valueNote: 'Simulated equity', risk: r?.risk, why: r?.why,
    st: { ...st, detail: ['bad', 'warn'].includes(st.tone) ? st.detail : 'Pretend money. Paper fills using Vest prices.' }, notes: acctNotes(a, st),
    open: positions.map(p => openTradeHtml(a, p, `${esc(OV.strategies.find(s => s.id === p.strategy)?.name || 'Simulated')}`, null, `<button class="pn-link" data-close="${esc(a.id)}|${esc(p.id || p.symbol)}">Close</button>`)).join(''),
    foot: `<div class="ac-foot"><details data-acct="${esc(a.id)}"><summary>Details</summary><div class="ac-more ac-two"><div>
        ${acctGrp('Position', `<dl class="fx">${positions.length ? '' : ruleRow('Open trades', 'None')}${ruleRow('Simulated risk room', money(k.free))}${ruleRow('Prices', 'Paper fills using Vest prices')}</dl>${limits.slice(1).map(m => V.meter(m)).join('')}`)}
        ${acctGrp('Results', `<dl class="fx">${ruleRow('Closed trades', `${book.trades || 0}`, `${book.wins || 0} won`)}${ruleRow('Net result', `<span class="${signCls(book.net)}">${signed(book.net)}</span>`)}
          ${ruleRow('Fees paid', money(book.fees))}${ruleRow('Funding', money(book.funding, 4))}${ruleRow('Deepest drop', money(book.maxDD))}</dl>`)}
        </div>${practiceTradesHtml(a)}</div></details>
      <div class="ac-acts practice-actions"><button class="pn-link" data-reset="${esc(a.id)}">Reset</button><button class="pn-link" data-edit="${esc(a.id)}">Settings</button></div></div>` });
}

async function toPractice(id) {
  if (!(await ask('Turn this account into a practice account?\n\nIt keeps its name, size and strategy ticks. From now on it takes live signals with pretend money at real Vest prices. Nothing is sent to Vest.'))) return;
  await api(`/api/accounts/${id}/practice`, { body: {} });
  toast('Now a practice account. It takes live signals with pretend money.');
  await poll();
  render();
}

// Overview: the things that need a person, most serious first, each with where to fix it. Nothing to do draws nothing.
// told: rows about the page itself, { tone, title, text, button }, shown first.
function needsYouHtml({ act, check }, told = []) {
  const rows = [...told.map(x => homeNeedRow(x, x.tone)), ...act.map(x => homeNeedRow(x, 'bad')), ...check.map(x => homeNeedRow(x, 'warn'))];
  const cap = Math.max(4, told.length + act.length), rest = rows.slice(cap);
  return rows.length ? panel({ cls: 'ov-needs', attrs: 'aria-label="Needs you"', body: `<div>${rows.slice(0, cap).join('')}${rest.length ? `<details data-keep="needs"><summary>${rest.length} more to check</summary>${rest.join('')}</details>` : ''}</div>` }) : '';
}
function homeNeedRow(x, tone) {
  let text = String(x.text || '');
  if (x.label && text.toLowerCase().startsWith(x.label.toLowerCase() + ': ')) text = text.slice(x.label.length + 2);      // the title already says it
  text = text.charAt(0).toUpperCase() + text.slice(1);
  return `<div class="rw ov-need ${tone}"><i class="ov-sq ${tone}"></i><div class="rw-name"><b>${esc(x.title)}</b><span>${esc(text)}</span></div>
    <div class="ov-acts">${x.button || ''}${x.dismiss ? `<button type="button" class="btn small ghost" data-dismiss="${esc(x.dismiss)}" title="Mark as dealt with">Dismiss</button>` : ''}${x.go ? `<button type="button" class="btn small" ${x.go}>${esc(x.act)}</button>` : ''}</div></div>`;
}
function homeEarlierHtml(earlier) {
  return panel({ body: `<details data-keep="earlier"><summary>Earlier alerts (${earlier.length})</summary>${earlier.map(x => homeNeedRow(x, 'off')).join('')}
    <button type="button" class="btn small" data-dismiss-all>Clear all earlier alerts</button></details>` });
}
function wireDismiss(root = document) {
  $$('[data-dismiss]', root).forEach(b => b.onclick = run(async e => { e.stopPropagation(); await api(`/api/incidents/${b.dataset.dismiss}/resolve`, { body: {} }); await poll({ force: true }); }));
  $$('[data-dismiss-all]', root).forEach(b => b.onclick = run(async () => {
    for (const x of attention().earlier) await api(`/api/incidents/${x.dismiss}/resolve`, { body: {} });
    await poll({ force: true });
  }));
}

// Setup progress: only what is left, with the next step as one button.
function setupHtml(steps) {
  const req = steps.filter(x => !x.optional), done = req.filter(x => x.done).length;
  const next = steps.findIndex(x => !x.done && !x.optional), step = steps[next];
  return panel({ title: 'Finish setting up', link: `<span class="fg-c">${done} of ${req.length} done</span>`, cls: 'ov-setup',
    body: `${V.strip(req.map(x => ({ tone: x.done ? 'ok' : '', title: `${x.title}: ${x.done ? 'done' : 'to do'}` })), `${done} of ${req.length} steps done`)}
      ${step ? `<div class="rw ov-need"><i class="ov-sq"></i><div class="rw-name"><b>${esc(step.title)}</b><span>${esc(step.text || '')}</span></div><div class="ov-acts"><button type="button" class="btn primary small" data-step="${next}">${esc(step.action || 'Do this next')}</button></div></div>` : ''}` });
}

// Where a real account stands between the line where it fails and the line it is working towards.
// Everything here is already in the overview: the limit left, the target, the start of the day, and CrossTrade's goal and trail.
function homeAccountLine(a) {
  const k = accountNumbers(a), value = num(k.value), st = accountStatus(a, k);
  const daily = hasDll(a) && num(k.dllLeft) !== null && num(k.dllLeft) < (num(k.mllLeft) ?? Infinity), room = daily ? num(k.dllLeft) : num(k.mllLeft);
  if (value === null || room === null) return { a, st, value, room };
  const base = num(a.original) || value, rules = a.tradovateRules || {}, floor = value - room, today = homeToday(a), start = today === null ? null : value - today;
  const mon = isTdv(a) && a.crossTradeMonitorObserved?.state === 'active' ? a.crossTradeMonitorObserved : null, goal = mon && start !== null ? num(mon.target) : null;
  const trail = mon?.trailing?.enabled && start !== null ? mon.trailing : null, peak = a.sessionPeak?.day === mon?.day ? num(a.sessionPeak?.pnl) : null;
  const pay = num(a.firmRules?.payoutBalanceProfit);
  let top = num(a.vestTargetBalance) || (num(rules.target) ? base + num(rules.target) : null), aim = 'Pass';
  if (!top && pay) { top = base + pay; aim = 'Payout'; }
  if (!top && goal) { top = start + goal; aim = 'Goal'; }
  if (!top || top <= value) { top = Math.max(base, value) + Math.max(room, 1); aim = ''; }
  const marks = [];
  if (goal && aim !== 'Goal') marks.push({ at: start + goal, text: `Goal +${money(goal, 0)}`, cls: 'goal', tip: `CrossTrade closes the day at +${money(goal, 0)}` });
  if (trail) { const on = peak !== null && peak >= num(trail.trigger);
    marks.push({ at: start + (on ? peak - num(trail.amount) : num(trail.trigger)), text: on ? `Trail +${money(peak - num(trail.amount), 0)}` : `Trail from +${money(trail.trigger, 0)}`, cls: 'trail', tip: on ? 'CrossTrade closes everything if the day falls back to here' : `The trail starts here and gives back ${money(trail.amount, 0)}` }); }
  const total = num(daily ? k.dllTotal : k.mllTotal), share = total > 0 ? Math.max(0, Math.min(1, room / total)) : null;
  return { a, st, value, room, share, base, floor, top, aim, start, today, marks: marks.filter(m => m.at > floor && m.at < top) };
}
// One bar per account: fails on the left, passes on the right, with where it started and where it is now. The colour is its health.
// An account as one bar: fails on the left, passes on the right, where it started and where it is now.
function accountTrack(x, now = true) {
  if (x.floor === undefined || x.value === null) return '';
  const pct = v => Math.max(0, Math.min(100, 100 * (v - x.floor) / (x.top - x.floor))), at = pct(x.value), start = pct(x.base), showStart = x.base > x.floor && x.base < x.top;
  // the start label slides just clear of the two at the ends
  const fails = `Fails ${money(x.floor, 0)}`, begin = `Start ${money(x.base, 0)}`, aims = x.aim ? `${x.aim} ${money(x.top, 0)}` : '', ch = (end, mid) => `${((end.length + mid.length / 2) * .8 + .6).toFixed(1)}ch`;
  // a label that would sit on another one is left to its tooltip; its line on the bar always shows
  const marks = x.marks.map(m => { const p = pct(m.at), room = p > at + 24 && p < 86; return `<i class="ab-tick ${m.cls}" style="left:${p.toFixed(1)}%" title="${esc(m.tip)}"></i>${room ? `<span class="ab-top ${m.cls}" style="left:${p.toFixed(1)}%" title="${esc(m.tip)}">${m.text}</span>` : ''}`; }).join('');
  return `<div class="ab-track ${x.share == null ? '' : V.health(x.share).tone}" role="img" aria-label="${esc(`${shortLabel(x.a)}: now ${money(x.value)}, fails at ${money(x.floor)}, started at ${money(x.base)}${x.aim ? `, ${x.aim.toLowerCase()} at ${money(x.top)}` : ''}`)}">
        ${now ? `<span class="ab-top now" style="left:${at.toFixed(1)}%"><b>${money(x.value, 0)}</b> now</span>` : ''}
        <div class="ab-rail"><i class="ab-fill" style="width:${at.toFixed(1)}%"></i>${showStart ? `<i class="ab-tick start" style="left:${start.toFixed(1)}%"></i>` : ''}${marks}<i class="ab-now" style="left:${at.toFixed(1)}%"></i></div>
        <span class="ab-low">Fails ${money(x.floor, 0)}</span>${showStart ? `<span class="ab-low mid" style="left:clamp(${ch(fails, begin)}, ${start.toFixed(1)}%, calc(100% - ${ch(aims, begin)}))">${begin}</span>` : ''}${x.aim ? `<span class="ab-low end">${x.aim} ${money(x.top, 0)}</span>` : ''}</div>`;
}
function homeBarsHtml(trading) {
  if (!trading.length) return '';
  const urgent = a => ['bad', 'warn'].includes(accountStatus(a, accountNumbers(a)).tone) ? 0 : 1;
  const shown = trading.length > 6 ? [...trading].sort((a, b) => urgent(a) - urgent(b)).slice(0, 6) : trading;
  const row = x => { const st = x.st, tone = ['warn', 'bad'].includes(st.tone) ? st.tone : 'ok', risk = num(tradeRisk(x.a)?.risk);
    const name = `<div class="ab-name">${brokerBadge(brokerOf(x.a))}<div><b>${acctName(x.a)}</b><span class="${tone}">${esc(st.label || (x.a.live ? 'Live' : 'Off'))}</span></div></div>`;
    if (x.floor === undefined) return `<div class="ab click" data-goacct="${esc(x.a.id)}">${name}<span class="fg-c">Waiting for its balance</span></div>`;
    const h = x.share === null ? { tone: '', word: '' } : V.health(x.share);
    return `<div class="ab click ${h.tone}" data-goacct="${esc(x.a.id)}">${name}
      ${accountTrack(x)}
      <div class="ab-n room"><span>Left to lose</span><b>${money(x.room)}</b><small>${h.word}${x.share === null ? '' : `, ${Math.round(x.share * 100)}%`}</small></div>
      <div class="ab-n"><span>Today</span><b class="${signCls(x.today)}">${x.today === null ? '<span class="unread" title="No confirmed start-of-day balance yet">Not read yet</span>' : signed(x.today)}</b></div>
      <div class="ab-n"><span>Next trade risks</span><b>${risk === null ? '<span class="unread">Not worked out yet</span>' : money(risk)}</b></div></div>`; };
  return `<div class="ov-bars">${shown.map(homeAccountLine).map(row).join('')}</div>`;
}

// The sky: each real account as a ship between the line where it fails and the line it is flying to, with where it started marked.
// The bar and the ship take the colour of its health. A phone is too narrow for it and gets one plain bar per account.
function homeSkyHtml({ trading, positions, noStop, armed, live, known, net, next }) {
  const urgent = a => ['bad', 'warn'].includes(accountStatus(a, accountNumbers(a)).tone) ? 0 : 1, page = ($('main')?.clientWidth || innerWidth) - 48, n = Math.min(trading.length, 6);
  // each ship needs 246px for its words: with less, the figures move above them, and with less still each account is a bar
  const wide = innerWidth > 720 && page >= n * 246, stack = innerWidth > 1100 && page - 340 < n * 246;
  const shown = trading.length > 6 ? [...trading].sort((a, b) => urgent(a) - urgent(b)).slice(0, 6) : trading, more = trading.length - shown.length;
  const col = x => { const tone = ['warn', 'bad'].includes(x.st.tone) ? x.st.tone : '', risk = num(tradeRisk(x.a)?.risk);
    const name = `<div class="sky-name"><b title="${esc(shortLabel(x.a))}">${acctName(x.a)}</b><span class="${tone}"><i class="ov-sq ${tone || (x.a.live ? 'ok' : '')}"></i>${esc(x.st.label || (x.a.live ? 'Live' : 'Off'))}</span></div>`;
    if (x.floor === undefined) return `<div class="sky-col click" data-goacct="${esc(x.a.id)}"><div class="sky-air"><span class="sky-wait">Waiting for its balance</span></div>${name}</div>`;
    const pct = v => Math.max(0, Math.min(100, 100 * (v - x.floor) / (x.top - x.floor))), now = pct(x.value), start = pct(x.base), h = x.share === null ? { tone: '', word: '' } : V.health(x.share);
    const showStart = x.base > x.floor && x.base < x.top, gap = x.value - x.base, dir = gap < 0 ? 'dn' : 'up';
    // everything written left of the line, top to bottom, never closer than one line of text
    const words = [...x.marks.map(m => ({ ...m, y: pct(m.at) })), ...(showStart ? [{ y: start, text: `Start ${money(x.base, 0)}`, cls: 'start', tip: 'Where this account began' },
      ...(Math.abs(gap) >= 1 ? [{ y: (start + now) / 2, text: `${gap < 0 ? '−' : '+'}${money(Math.abs(gap), 0)} from start`, cls: `gap ${dir}`, tip: `Now ${money(x.value)}`, line: false }] : [])] : [])].sort((p, q) => q.y - p.y);
    const losses = risk > 0 ? Math.floor(x.room / risk + .01) : null;
    let last = 200;
    const marks = words.map(m => { last = Math.max(1, Math.min(m.y, last - 7.5)); return `${m.line === false ? '' : `<i class="sky-tick ${m.cls}" style="bottom:${m.y.toFixed(1)}%"></i>`}<span class="sky-mark ${m.cls}" style="bottom:${last.toFixed(1)}%" title="${esc(m.tip)}">${m.text}</span>`; }).join('');
    return `<div class="sky-col click ${h.tone}" data-goacct="${esc(x.a.id)}">
      <div class="sky-air" title="${esc(`Now ${money(x.value)}, fails at ${money(x.floor)}`)}">${x.aim ? `<span class="sky-aim">${x.aim} <b>${money(x.top, 0)}</b></span>` : ''}<div class="sky-run"><i class="sky-line"></i>${showStart ? `<i class="sky-gap ${dir}" style="bottom:${Math.min(now, start).toFixed(1)}%;height:${Math.abs(now - start).toFixed(1)}%"></i>` : ''}${marks}
        <div class="sky-craft" style="bottom:${now.toFixed(1)}%"><svg viewBox="-10 -11 20 22" aria-hidden="true"><path d="M0-10 9 9 0 4.500-9 9z"/></svg><span><b>${money(x.room)}</b><small>left to lose</small></span></div></div>
        <span class="sky-fail">Fails ${money(x.floor, 0)}</span></div>
      ${name}<div class="sky-hp"><i class="sky-bar"><i style="width:${Math.round((x.share || 0) * 100)}%"></i></i><div><b>${h.word}</b><span>${x.share === null ? '' : `${Math.round(x.share * 100)}% of its limit left`}</span></div></div>
      <div class="sky-facts"><div><span>Today</span><b class="${signCls(x.today)}">${x.today === null ? '<span class="unread" title="No confirmed start-of-day balance yet">Not read yet</span>' : signed(x.today)}</b></div><div><span>Next trade risks</span><b>${risk === null ? '<span class="unread">Not worked out yet</span>' : money(risk)}</b></div><div title="How many losing trades of that size fit before the account fails"><span>Losing trades left</span><b class="${losses === 1 ? 'warn-v' : ''}">${losses === null ? `<span class="unread">${risk === 0 ? 'None today' : 'Not worked out yet'}</span>` : losses}</b></div></div></div>`; };
  const small = (label, value, sub, go, tone = '') => `<button type="button" class="sky-fig" data-go="${go}"><span>${label}</span><b class="${tone}">${value}</b>${sub ? `<small>${sub}</small>` : ''}</button>`;
  const today = known ? money(net) : '—';
  return `<section class="pn sky ${wide ? '' : 'narrow'} ${stack ? 'stack' : ''}" aria-label="Your accounts">
    <div class="sky-side"><div class="sky-today"><span>Today</span><b class="${known ? signCls(net) : ''}" style="--len:${Math.max(7, today.length)}">${today}</b><small>${!known ? 'Waiting for the first balance read' : todayMissing().length ? `Not counting ${esc(todayMissing().map(shortLabel).join(', '))} until the next reset` : 'Real accounts, each since its own daily reset'}</small></div>
      <div class="sky-figs">${small('Open trades', positions.length, noStop ? `${noStop} without a stop` : positions.length ? positions.every(x => x.p.stop) ? 'All have a stop' : 'Yours, no stop' : '', 'accounts', noStop ? 'neg-v' : '')}
        ${small('Accounts on', `${armed}<i> of ${trading.length}</i>`, more > 0 ? `${more} more not drawn` : '', 'accounts')}
        ${small('Strategies on', `${live.length}<i> of ${OV.strategies.length}</i>`, '', 'strategies')}</div>${next}</div>
    ${!shown.length ? '<p class="sky-none">Your real accounts appear here once one is connected.</p>' : wide ? `<div class="sky-view" style="--n:${shown.length}">${shown.map(homeAccountLine).map(col).join('')}</div>` : homeBarsHtml(trading)}</section>`;
}

// What happens next, in your own time: resets, futures hours, and when each market's strategies usually finish trades (their 30-day test).
function homeNextHtml(live, trading, practice, paperNet, setupDone) {
  const now = Date.now(), H = 36e5, rows = [], add = (at, title, text) => { if (at > now) rows.push({ at, title, text }); };
  if (trading.some(a => a.environment === 'vest')) {      // Vest starts a new day at 20:00 New York
    const ny = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now).split(':').map(Number);
    const wait = ((20 * 60 - ny[0] * 60 - ny[1]) + 1440) % 1440 || 1440;
    add(Math.floor(now / 6e4) * 6e4 + wait * 6e4, 'Vest starts a new day', 'Daily results go back to zero');
  }
  const t = OV.tradovate?.session?.times || {};
  if (trading.some(isTdv) && t.flattenAt) {
    if (now < Date.parse(t.opensAt)) add(Date.parse(t.opensAt), 'Futures open', t.holiday ? `Early close for ${t.holiday}` : 'Closed until then');
    else { add(Date.parse(t.entriesUntil), 'Last new futures trades', t.holiday ? `Early close for ${t.holiday}` : ''); add(Date.parse(t.flattenAt), 'Futures positions close', 'Everything is flat by then'); }
  }
  const hours = new Map();
  for (const s of live) for (const p of PERF.data?.[s.id]?.test30?.points || []) { const h = new Date(p.at).getHours(); if (!hours.has(s.symbol)) hours.set(s.symbol, Array(24).fill(0)); hours.get(s.symbol)[h]++; }
  for (const [sym, h] of hours) { const top = h.indexOf(Math.max(...h)), at = new Date(now); at.setHours(top, 0, 0, 0); if (+at <= now) at.setDate(at.getDate() + 1);
    if (h[top] > 2) add(+at, `${esc(marketName(sym))} is busiest`, `${h[top]} trades closed around then in 30 days`); }
  const away = at => { const m = Math.round((at - now) / 6e4); return m < 60 ? `in ${m} min` : m < 1440 ? `in ${Math.round(m / 60)} h` : `in ${Math.round(m / 1440)} day${Math.round(m / 1440) === 1 ? '' : 's'}`; };
  const clock = at => new Date(at).toLocaleString(undefined, { ...(at - now > 20 * H ? { weekday: 'short' } : {}), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const line = (text, end) => `<div class="ov-line"><span>${text}</span>${end}</div>`;
  return `<div class="ov-next"><h3>Coming up<span>Your time</span></h3>${rows.length ? `<ol class="next">${rows.sort((a, b) => a.at - b.at).slice(0, 4).map(r => `<li title="${esc(r.text)}"><time>${clock(r.at)}</time><b>${r.title}</b><em>${away(r.at)}</em></li>`).join('')}</ol>` : '<p class="fg-c">Nothing scheduled.</p>'}</div>
    <div class="ov-side-foot">${practice.length ? line(`Practice today <b class="${signCls(paperNet)}">${signed(paperNet)}</b>`, '<button type="button" class="pn-link" id="h-practice" aria-label="View practice accounts">View</button>') : ''}${setupDone && !VIEW_MODE ? nextAccountHtml() : ''}</div>`;
}

// You are looking: the service checks for a new account if it has not just done so.
const lookForAccounts = () => { if (!VIEW_MODE) api('/api/tradovate/opened', { body: {} }).catch(() => {}); };
addEventListener('load', () => setTimeout(lookForAccounts, 3000));
// Asks CrossTrade to read the account list again. One a minute is CrossTrade's limit.
const FIND_ACCOUNTS = '<button class="pn-link" type="button" data-find-accounts>Find new accounts</button>';
document.addEventListener('click', run(async ev => {
  const b = ev.target.closest?.('[data-find-accounts]');
  if (!b || b.disabled) return;
  b.disabled = true; b.textContent = 'Looking';
  try {
    const { found } = await api('/api/tradovate/refresh-accounts', { body: {} });
    toast(found.length ? `Found ${found.join(', ')}. Setting it up now.` : 'No new accounts yet. A new one can take a while to reach Tradovate.');
  } finally { b.disabled = false; b.textContent = 'Find new accounts'; }
}));
// What happens when you buy another account: said once, where you look for it.
function nextAccountHtml() {
  const futures = (OV.tradovate?.connections || []).some(c => c.route === 'crosstrade');
  const rows = [OV.autoArmVestAccounts ? '<b>Vest:</b> nothing to do. It shows up here and starts trading within about a minute.' : '<b>Vest:</b> it shows up here switched off. Turn on “Trade new Vest accounts automatically” under Accounts to skip that.',
    futures ? `<b>Futures:</b> nothing to do. Autopilot looks when you open this page and every hour while futures are open. ${OV.tradovate?.autoArm ? 'It then starts trading by itself.' : 'It then shows up here switched off.'}` : ''].filter(Boolean);
  return `<details class="section-options next-account" data-keep="next" ${OV.accounts.some(a => isReal(a) && !isFinished(a)) ? '' : 'open'}><summary>Buying another account?</summary>${rows.map(r => `<p class="small">${r}</p>`).join('')}
    <p class="small muted">Its rules, trade size, trail and strategies are set for you, and your phone gets a message once it is trading.</p></details>`;
}
// The futures hours that matter now, on this computer's clock, with an early close called out.
function futuresHoursHtml() {
  const t = OV.tradovate?.session?.times || {};
  if (!t.flattenAt) return '';
  const at = iso => new Date(iso).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }), now = Date.now();
  if (now < Date.parse(t.opensAt)) return `Futures closed, reopen <b>${at(t.opensAt)}</b> your time.${t.holiday ? ` That session closes early for ${esc(t.holiday)}.` : ''}`;
  return `${t.holiday ? `<b>Futures close early for ${esc(t.holiday)}.</b> ` : ''}${now < Date.parse(t.entriesUntil) ? `New futures trades until <b>${at(t.entriesUntil)}</b>, all closed by` : 'No new futures trades now, all closed by'} <b>${at(t.flattenAt)}</b> your time.`;
}

// Lists of things that happened, one look everywhere. A row is a time, a square for how it went, what happened and a figure.
// title, sub, end, endSub and more are HTML: escape anything that came from outside. A warning goes in sub, in amber: it wraps instead of being cut.
const logRow = ({ at, tone = '', title, sub = '', end = '', endSub = '', more = '', attrs = '' }) => { const d = at ? new Date(at) : null;
  return `<li class="log-row ${tone}" ${attrs}><time class="log-t"${d ? ` datetime="${esc(at)}" title="${esc(d.toLocaleString())}">${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}` : ' title="Time unavailable">'}</time><i class="log-m"></i>
    <div class="log-main"><span class="log-title">${title}</span>${sub ? `<span class="log-sub">${sub}</span>` : ''}</div>
    <div class="log-end">${end ? `<b>${end}</b>` : ''}${endSub ? `<span>${endSub}</span>` : ''}</div>${more ? `<div class="log-more">${more}</div>` : ''}</li>`; };
// Newest first, under a heading per day on this computer's clock. summary(items) fills the right side of a heading.
function logDays(items, at, row, summary = () => '') {
  const days = new Map(), now = new Date(), yesterday = new Date(now); yesterday.setDate(now.getDate() - 1);
  for (const x of items) { const d = at(x) ? new Date(at(x)) : null, k = logDayKey(d); if (!days.has(k)) days.set(k, { d, list: [] }); days.get(k).list.push(x); }
  const name = d => !d ? 'Time not recorded' : logDayKey(d) === logDayKey(now) ? 'Today' : logDayKey(d) === logDayKey(yesterday) ? 'Yesterday' : `${d.toLocaleDateString(undefined, { weekday: 'long' })} ${d.getDate()} ${d.toLocaleDateString(undefined, { month: 'short' })}`;
  return `<ol class="log">${[...days.values()].map(({ d, list }) => `<li class="log-day"><b>${name(d)}</b><span>${summary(list)}</span></li>${list.map(row).join('')}`).join('')}</ol>`;
}
const logDayKey = d => d ? new Date(d).toDateString() : '';
// Details that open in place when a row is pressed. The body is only drawn once it is opened, and a panel you opened stays
// open when the page redraws: call logRestore(root) after replacing the HTML.
const LOG_BODIES = new Map();
function logFold(key, name, body) {
  LOG_BODIES.set(key, body);
  return `<details class="log-fold" data-log-key="${esc(key)}"><summary aria-label="Details for ${name}"></summary></details>`;
}
function logFill(d) { const body = LOG_BODIES.get(d.dataset.logKey); if (body && d.children.length === 1) d.insertAdjacentHTML('beforeend', `<div class="log-body">${body()}</div>`); }
document.addEventListener('toggle', e => {
  const d = e.target, key = d.dataset?.logKey;
  if (!key || !d.isConnected) return;
  const open = viewState.openLogs ||= new Set();
  if (d.open) { open.add(key); logFill(d); } else open.delete(key);
}, true);
const logRestore = root => $$('[data-log-key]', root).forEach(d => { if (viewState.openLogs?.has(d.dataset.logKey)) { logFill(d); d.open = true; } });
// One line inside an opened row: a time, or a label, and what happened.
const logStep = (label, html) => `<div class="log-step"><span>${label}</span><div>${html}</div></div>`;
const logClock = at => at ? new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }) : '';
// One number per day for the last n days, oldest first, for the small charts above a list.
function logPerDay(items, at, value, n) {
  const sums = new Map(), d = new Date(), days = [];
  for (const x of items) { const k = logDayKey(at(x)); sums.set(k, (sums.get(k) || 0) + (value(x) || 0)); }
  d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - n + 1);
  for (let i = 0; i < n; i++) { days.push({ net: sums.get(logDayKey(d)) || 0, name: d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) }); d.setDate(d.getDate() + 1); }
  return days;
}
// The days as one running line, the same drawing as a strategy's 30 days.
function logTrend(days, label) {
  const day = 864e5, pts = days.map((d, i) => ({ at: new Date((i + 1) * day).toISOString(), net: num(d.net) || 0 }));
  return `<div class="log-trend" role="img" aria-label="${esc(label)}" title="${esc(days.filter(d => d.net).map(d => `${d.name}: ${signed(d.net)}`).join(', ') || 'No trades closed')}">${sparkline(pts, 0, days.length * day)}</div>`;
}
const logDots = (days, label) => logTrend(days, label);
// The strip above a list: two to four figures, then one column of squares per day.
const logStrip = ({ title, icon = 'strategies', figures, days, label, cls = '' }) => panel({ title, icon, cls, body: `<div class="log-strip">${figures.map(figure).join('')}<div class="log-dots">${days ? logDots(days, label) : ''}</div></div>` });
const logWon = list => [{ label: 'Won', value: list.filter(t => num(t.pnl) > 0).length }, { label: 'Lost', value: list.filter(t => num(t.pnl) < 0).length }];
const logEmpty = text => `<p class="log-empty">${text}</p>`;
const logFilter = (label, attr, current, options) => `<div class="seg" role="tablist" aria-label="${label}">${options.map(([k, l, n]) => `<button type="button" role="tab" aria-selected="${current === k}" ${attr}="${k}">${l}<span class="seg-n">${n}</span></button>`).join('')}</div>`;
const logFoot = (attr, text, shown, all) => `<div class="log-foot"><button type="button" class="pn-link" ${attr}>${text}</button><span>${shown} of ${all}</span></div>`;

// One line for what the accounts did with a signal.
function signalOutcome(sg) {
  if (sg.status !== 'routed') return { taken: false, text: statusWords(sg) };
  const plans = (sg.plans || []).filter(p => p.result !== 'ignored');
  const did = plans.filter(p => p.reason === 'ACCEPT' || (sg.action !== 'enter' && p.result && !p.reason));
  if (did.length) return { taken: true, text: `${sg.action === 'enter' ? 'taken on' : 'done on'} ${did.length} account${did.length === 1 ? '' : 's'}` };
  const why = [...new Set(plans.map(p => p.reason).filter(Boolean))];
  return { taken: false, text: !plans.length ? 'nothing to do' : why.length === 1 ? `not taken: ${reason(why[0])}` : `not taken by ${plans.length} account${plans.length === 1 ? '' : 's'}` };
}

// The page kit: every screen is one pageHead, then a grid of panels holding figures, facts and rows. All text arguments are HTML.
const pageHead = ({ title, state = '', tone = '', actions = '' }) => `<header class="pg-head"><div class="pg-title"><h1>${title}</h1>${state ? `<span class="pg-state ${tone}" role="status">${state}</span>` : ''}</div>${actions ? `<div class="pg-actions">${actions}</div>` : ''}</header>`;
const panel = ({ title = '', icon = '', link = '', body = '', foot = '', cls = '', attrs = '' }) => `<section class="pn ${cls}" ${attrs}>${title || link ? `<div class="pn-head"><h2 class="pn-title">${icon ? V.icon(icon) : ''}${title}</h2>${link}</div>` : ''}${body}${foot ? `<div class="pn-foot">${foot}</div>` : ''}</section>`;
const figure = ({ label, value, caption = '', tone = '', hero = false, title = '' }) => `<div class="fg ${hero ? 'hero' : ''}"${title ? ` title="${esc(title)}"` : ''}><span class="fg-l">${label}</span><span class="fg-v ${tone}">${value}</span>${caption ? `<span class="fg-c">${caption}</span>` : ''}</div>`;
const facts = rows => `<dl class="fx">${rows.filter(Boolean).map(([label, value, tone = '', title = '']) => `<div${title ? ` title="${esc(title)}"` : ''}><dt>${label}</dt><dd class="${tone}">${value}</dd></div>`).join('')}</dl>`;

// Every closed strategy trade on any account in the last 30 days, oldest first, with what it really made.
function closedTrades() {
  return Object.entries(PERF.data || {}).flatMap(([sid, p]) => { const { real, practice } = accountResults(p);
    return [...(real?.pts || []), ...(practice?.pts || [])].map(x => ({ ...x, sid })); }).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

function homeResultsHtml(rowsBeside = 0) {
  const all = closedTrades(), real = all.filter(t => t.broker !== 'paper'), practice = all.filter(t => t.broker === 'paper');
  const shown = real.length ? real : practice;
  if (!shown.length) return '';
  const now = Date.now(), total = list => list.reduce((a, t) => a + t.net, 0), won = shown.filter(t => t.net > 0).length;
  let cum = 0;
  const points = [[now - 30 * 864e5, 0], ...shown.flatMap(t => [[Date.parse(t.at), cum], [Date.parse(t.at), cum += t.net]]), [now, cum]];      // a step at each trade
  const height = innerWidth > 1100 ? Math.min(330, Math.max(160, 48 * Math.min(7, rowsBeside))) : 180;      // the chart ends level with the accounts beside it
  const key = `${shown.length}:${cum.toFixed(2)}:${new Date().getHours()}:${height}`;
  const trades = n => `${n} trade${n === 1 ? '' : 's'}`;
  return panel({ title: 'Strategy trades, 30 days', icon: 'strategies', cls: 'w6 home-results', link: '<button type="button" class="pn-link" data-go="strategies">All strategies</button>',
    body: `<div class="ov-two">${figure({ label: real.length ? 'Real accounts after fees' : 'Practice after fees', value: signed(cum), tone: signCls(cum), caption: `${trades(shown.length)}, ${Math.round(100 * won / shown.length)}% won` })}
        ${real.length && practice.length ? figure({ label: 'Practice', value: signed(total(practice)), tone: signCls(total(practice)), caption: trades(practice.length) }) : ''}</div>
      <div id="home-chart" data-key="${key}">${V.equityChart('home-results', [{ name: real.length ? 'Real accounts' : 'Practice', points }], [], { height, startMark: true, label: 'Strategy profit over the last 30 days' })}</div>` });
}

// The short part of a strategy's name: no settings in brackets, nothing before an emoji. Two that would then read the same keep the full name.
const phoneName = n => innerWidth <= 720 ? homeStrategyName(n) : n;      // one line on a phone; the full name is in the opened row
function homeStrategyName(full) {
  const cut = n => (n || '').replace(/\s*\([^()]*\)\s*$/, '').replace(/^.*\p{Extended_Pictographic}\uFE0F?\s*(?=\S)/u, '') || n;
  return OV.strategies.some(s => s.name !== full && cut(s.name) === cut(full)) ? full : cut(full);
}

function recentTradesHtml() {
  const rows = closedTrades().reverse().slice(0, 5);
  if (!rows.length) return '';
  const full = sid => OV.strategies.find(s => s.id === sid)?.name || 'Removed strategy';
  return panel({ title: 'Last strategy trades', icon: 'signals', cls: 'ov-last w6', link: '<button type="button" class="pn-link" data-go="signals">All activity</button>',
    body: logDays(rows, t => t.at, t => logRow({ at: t.at, tone: t.net > 0 ? 'ok' : t.net < 0 ? 'bad' : '', end: `<span class="${signCls(t.net)}">${signed(t.net)}</span>`, endSub: t.broker === 'paper' ? 'Practice' : 'Real',
      title: `<span title="${esc(`${full(t.sid)}, ${shortLabel({ label: t.account })}`)}">${num(t.direction) > 0 ? 'Long' : 'Short'} ${esc(marketName(t.symbol))}</span>`,
      sub: `${esc(exitWords(t.closedEarly ? 'manual close' : t.reason, t.net))}, ${esc(homeStrategyName(full(t.sid)))}` })) });
}

function statusWords(sg) {
  return { routed: 'acted on', paused: 'ignored: entries paused', expired: 'ignored: too old', duplicate: 'duplicate',
           'strategy not live': 'ignored: strategy off', PRICE_STALE: 'ignored: no fresh Vest price',
           'no eligible account': 'ignored: no account ticked' }[sg.status] || sg.status;
}

function inactiveFuturesAccount(a) {
  return a.environment === 'tradovate' && !(a.snapshot?.positions || []).some(p => num(p.qty))
    && (a.brokerMissing || a.accountStatus?.label === 'Below floor');
}

function renderAccounts() {
  const m = $('#main');
  if (!OV) { m.innerHTML = '<p>Loading…</p>'; return; }
  if (viewState.editing) return;
  const filter = viewState.accountFilter || 'all';
  const inFilter = a => filter === 'all' || brokerOf(a) === filter;
  const accts = OV.accounts.filter(a => inFilter(a) && !isFinished(a) && !inactiveFuturesAccount(a));
  const inactive = OV.accounts.filter(a => inFilter(a) && !isFinished(a) && inactiveFuturesAccount(a));
  const real = accts.filter(a => a.environment === 'vest');
  const practice = accts.filter(a => a.environment === 'paper');
  const tdv = accts.filter(isTdv);
  const mfpRows = accts.filter(isMfp);
  const finished = OV.accounts.filter(a => inFilter(a) && isFinished(a));
  const open = OV.openPlans || [];
  const expanded = new Set($$('details[data-acct][open]').map(d => d.dataset.acct)), working = new Set($$('details[data-acct-work][open]').map(d => d.dataset.acctWork));
  const expandedStops = new Set($$('details[data-stop-risk][open]').map(d => d.dataset.stopRisk));
  const expandedLogs = new Set($$('details[data-log-rest][open]').map(d => d.dataset.logRest));
  const scroll = m.scrollTop;
  const show = k => filter === 'all' || filter === k;
  const count = k => OV.accounts.filter(a => !isFinished(a) && !inactiveFuturesAccount(a) && (k === 'all' || brokerOf(a) === k)).length;
  const conns = OV.tradovate?.connections || [], mfpConns = OV.mfp?.connections || [], live = [...real, ...tdv, ...mfpRows];
  // One card for every place, in one grid: Vest, futures, MyFundedPerps, then practice, funded accounts first in each.
  const funded = rows => [...rows.filter(a => a.kind === 'funded'), ...rows.filter(a => a.kind !== 'funded')];
  const shown = [...funded(real), ...funded(tdv), ...funded(mfpRows), ...practice], widths = acctWidths(shown.length);
  const cards = shown.map((a, i) => (a.environment === 'paper' ? practiceCard : accountCard)(a, widths[i])).join('');
  const signIn = show('tradovate') && TDV_SIGN_IN_RESULTS.get(viewState.tradovateSignIn);
  const trouble = show('tradovate') && conns.some(c => c.needsLogin || c.error || (c.linkProblems || []).length) || show('mfp') && mfpConns.some(c => c.needsKey || c.error);
  const connections = filter === 'paper' ? '' : panel({ title: 'Connections', icon: 'bolt', cls: 'ac-places', body: `<div>
      ${show('vest') ? placeRow({ kind: 'vest', name: 'Vest', title: 'Accounts from your Vest login. They appear by themselves while Vest is open in Chrome.', tone: real.some(a => a.connection?.state === 'live') ? 'ok' : real.length ? 'warn' : '',
        state: real.length ? `${real.length} account${real.length === 1 ? '' : 's'}, ${real.filter(a => a.live).length} armed` : 'Open Vest in Chrome and sign in', links: '<button class="pn-link" data-connect-vest>Connect Vest</button>' }) : ''}
      ${show('tradovate') ? tradovateLoginsHtml() : ''}${show('mfp') ? mfpKeysHtml() : ''}</div>`,
    foot: `${show('vest') ? `<details data-log-rest="vest-options"><summary>Vest options</summary>
        <label class="toggle"><input type="checkbox" id="auto-arm-vest" ${OV.autoArmVestAccounts ? 'checked' : ''} ${OV.readOnly ? 'disabled' : ''}> Trade new Vest accounts automatically</label>
        <label class="toggle"><input type="checkbox" id="auto-advance-vest" ${OV.autoAdvanceVestSteps ? 'checked' : ''} ${OV.readOnly ? 'disabled' : ''}> Move to the next evaluation step by itself</label>
        <label class="toggle"><input type="checkbox" id="auto-activate-funded" ${OV.autoActivateVestFunded ? 'checked' : ''} ${OV.readOnly ? 'disabled' : ''}> Open the funded account after a confirmed pass</label></details>` : ''}
      ${show('tradovate') && conns.length ? '<details data-log-rest="tdv-session"><summary>Daily close and automatic trading</summary><div data-tdv-session class="small muted">Loading…</div></details>' : ''}
      ${inactive.length ? `<details data-log-rest="inactive"><summary>Unavailable futures accounts (${inactive.length})</summary>
        <dl class="fx">${inactive.map(a => ruleRow(acctName(a), money(a.snapshot?.equity), `${a.brokerMissing ? 'Missing from broker' : 'Below loss floor'}, last reported equity`)).join('')}</dl></details>` : ''}` });
  const forms = (show('tradovate') ? crossTradeFormHtml(conns) : '') + (show('mfp') ? mfpFormHtml() : '');
  m.innerHTML = `${pageHead({ title: 'Accounts', state: live.length ? `${live.filter(a => a.live).length} of ${live.length} trading` : 'No real accounts yet', tone: live.some(a => a.live) ? '' : 'off',
      actions: show('paper') ? '<button class="btn small" id="add-paper">Add practice account</button>' : '' })}
    <div class="seg" role="tablist" aria-label="Show accounts">${[['all', 'All'], ['vest', 'Vest'], ['mfp', 'MyFundedPerps'], ['tradovate', 'Tradovate'], ['paper', 'Practice']].map(([k, l]) =>
      `<button type="button" role="tab" aria-selected="${filter === k}" data-filter="${k}">${k === 'all' ? '' : brokerBadge(k, false)}${l}<span class="seg-n">${count(k)}</span></button>`).join('')}</div>
    ${OV.readOnly && !VIEW_MODE ? '<div class="banner info"><b>Read-only copy.</b> Accounts sync, but no orders or stops can be changed here.</div>' : OV.entriesPaused ? '<div class="banner warn"><b>New trades are paused.</b> Open trades keep their stops and targets. Press <b>Resume entries</b> at the top when you are ready.</div>' : ''}
    ${open.length && show('vest') ? `<div class="banner info"><b>${open.length} trade${open.length > 1 ? 's' : ''} waiting for you to place in Vest.</b> <button class="btn small" data-go="signals">Show them</button></div>` : ''}
    ${signIn ? `<div class="banner ${signIn[0]}" role="status">${esc(signIn[1])}</div>` : ''}
    <div class="pg-grid">${trouble ? connections : ''}${forms}
      ${cards || emptyNote(filter === 'paper' ? 'No practice accounts.' : 'No accounts yet. Connect one below and it appears here.')}
      ${trouble ? '' : connections}
      ${finished.length ? `<details class="pn finished-accounts" ${viewState.showFinished ?? !accts.length ? 'open' : ''}><summary>Finished accounts (${finished.length})</summary>
        <div class="fin-list">${finished.map(finishedCard).join('')}</div></details>` : ''}</div>`;
  accountsRenderedAt = Date.now();
  accountsShown = accountsSignature();
  const fin = $('.finished-accounts'); if (fin) fin.ontoggle = () => { viewState.showFinished = fin.open; };
  $$('details[data-acct]').forEach(d => { if (expanded.has(d.dataset.acct)) d.open = true; });
  $$('details[data-acct-work]').forEach(d => { if (working.has(d.dataset.acctWork)) d.open = true; });
  $$('details[data-stop-risk]').forEach(d => { if (expandedStops.has(d.dataset.stopRisk)) d.open = true; });
  acctReflow();
  $$('.acct details[data-acct]').forEach(d => { d.ontoggle = acctReflow; });
  acctViewOnly(m);
  $$('details[data-log-rest]').forEach(d => { if (expandedLogs.has(d.dataset.logRest)) d.open = true; });
  // Load the simple Arm control for each Vest account.
  $$('[data-preflight]').forEach(d => loadPreflight(d.dataset.preflight));
  m.scrollTop = scroll;
  $$('[data-filter]').forEach(b => b.onclick = () => { viewState.accountFilter = b.dataset.filter; renderAccounts(); });
  $('#auto-advance-vest')?.addEventListener('change', run(async e => {
    await api('/api/settings', { body: { autoAdvanceVestSteps: e.target.checked } });
    await poll();
  }));
  $('#auto-activate-funded')?.addEventListener('change', run(async e => {
    await api('/api/settings', { body: { autoActivateVestFunded: e.target.checked } });
    await poll();
  }));
  $('#auto-arm-vest')?.addEventListener('change', run(async e => {
    await api('/api/settings', { body: { autoArmVestAccounts: e.target.checked } });
    await poll();
  }));
  $('#add-paper')?.addEventListener('click', () => accountForm({ environment: 'paper' }));
  wireTradovateConnect(m);
  wireCrossTrade(m, renderAccounts);
  wireFirmRules(m);
  $$('[data-tdv-remove]').forEach(b => b.onclick = run(async () => { if (!(await ask('Remove this Tradovate connection? Its accounts stop trading and saved access is deleted.'))) return; await api(`/api/tradovate/connections/${b.dataset.tdvRemove}/remove`, { body: {} }); await poll(); renderAccounts(); }));
  loadTradovateSession();
  // Manual Vest accounts cannot sync; Vest accounts are discovered from the login.
  $$('[data-edit]').forEach(b => b.onclick = () => { const a = accts.find(x => x.id === b.dataset.edit); (isTdv(a) ? tradovateForm : isMfp(a) ? mfpForm : accountForm)(a); });
  wireMfp(m);
  $$('[data-connect-vest]').forEach(b => b.onclick = () => nav('connect'));
  $$('[data-snap]').forEach(b => b.onclick = () => snapshotForm(accts.find(a => a.id === b.dataset.snap)));
  $$('[data-reset]').forEach(b => b.onclick = run(async () => { if (!(await ask('Start this practice account again from its starting balance? Its trade history is cleared.'))) return; await api(`/api/accounts/${b.dataset.reset}/reset`, { body: {} }); poll(); }));
  $$('[data-close]').forEach(b => b.onclick = run(async () => { const [account, symbol] = b.dataset.close.split('|'); const t = await api('/api/positions/close', { body: { account, symbol } }); toast(`Closed at ${t.exit}: ${money(t.net)}`); poll(); }));
  $$('[data-go]').forEach(b => b.onclick = () => nav(b.dataset.go));
  $$('[data-topractice]').forEach(b => b.onclick = run(() => toPractice(b.dataset.topractice)));
  $$('[data-gostrat]').forEach(c => c.onclick = e => { e.preventDefault(); openStrategy(c.dataset.gostrat, 'live'); });
}

// ---------------------------------------------------------------------------------------------
// Where an account lives: one badge and one section per place, so nothing is mixed up.
// ---------------------------------------------------------------------------------------------
const BROKERS = { vest: ['V', 'Vest'], tradovate: ['T', 'Tradovate'], mfp: ['M', 'MyFundedPerps'], paper: ['P', 'Practice'] };
const brokerOf = a => ['tradovate', 'paper', 'mfp'].includes(a?.environment) ? a.environment : 'vest';
const isMfp = a => !!a && a.environment === 'mfp';
const isReal = a => !!a && a.environment !== 'paper';
const linked = a => a.environment === 'paper' || a.vestAccountId || a.tradovateAccountId || a.mfpAccountId;
const BROKER_LOGO = { vest: 'brand/vest-mark.svg', mfp: 'brand/mfp-mark.svg', tradovate: 'brand/tradovate-mark.svg', paper: 'brand/practice-mark.svg' };
const brokerBadge = (kind, title = true) => `<span class="bb bb-${kind}${BROKER_LOGO[kind] ? ' logo' : ''}" ${title ? `title="${BROKERS[kind][1]}"` : 'aria-hidden="true"'}>${BROKER_LOGO[kind] ? `<img src="${BROKER_LOGO[kind]}" alt="${title ? BROKERS[kind][1] : ''}">` : BROKERS[kind][0]}</span>`;
// One row per connection in the Connections panel: state square, name, what it is doing, its links.
const placeRow = ({ tone = '', kind, name, title = '', state, stateTone = '', links = '', more = '' }) => `<div class="rw pl-row"><i class="sq ${tone}"></i><div class="rw-name" title="${esc(title)}"><b>${brokerBadge(kind, false)}${name}</b></div>
  <span class="pl-state ${stateTone}">${state}</span><div class="pl-links">${links}</div></div>${more}`;
const emptyNote = text => `<div class="empty-note">${text}</div>`;

// ---------------------------------------------------------------------------------------------
// Tradovate: logins, daily close and per-account rules. Separate from Vest, same strategies.
// ---------------------------------------------------------------------------------------------
const isTdv = a => !!a && a.environment === 'tradovate';
const FUTURES_NAMES = { MNQ: 'Micro Nasdaq', NQ: 'Nasdaq', MES: 'Micro S&P 500', ES: 'S&P 500', MGC: 'Micro Gold', GC: 'Gold' };
const futuresName = c => { const root = String(c || '').replace(/[FGHJKMNQUVXZ]\d{1,2}$/, ''); return FUTURES_NAMES[root] || c || ''; };
const TDV_SIGN_IN_RESULTS = new Map([
  ['connected', ['ok', 'Tradovate connected. Your accounts are listed below.']],
  ['no-accounts', ['info', 'Signed in to Tradovate. This login returned zero accounts.']],
  ['syncing', ['info', 'Tradovate sign-in completed. Check the connection below for account sync status.']],
  ['cancelled', ['info', 'Tradovate sign-in was cancelled.']],
  ['expired', ['warn', 'This Tradovate sign-in expired. Choose Connect Tradovate to try again.']],
  ['wrong-account', ['warn', 'Sign in to the same Tradovate user to reconnect this account.']],
  ['failed', ['bad', 'Tradovate couldn’t finish signing in. Try again.']],
]);

function crossTradeFormHtml(conns) {
  const t = OV.tradovate || {};
  const has = conns.some(c => c.route === 'crosstrade');
  return `<form class="pn mfp-connect" id="ct-connect" ${!viewState.ctAdding ? 'hidden' : ''}>
    <h2 class="pn-title">${V.icon('bolt')}Connect through CrossTrade</h2>
    <p class="muted small">Link your prop firm logins in CrossTrade once, under Tradovate Account Manager. Then paste one API token here.</p>
    <p class="muted small">Autopilot then sees every linked account, at every firm, and trades them with the same strategies, sizing and stops. CrossTrade is an approved Tradovate partner.</p>
    <div class="form">
      <label class="f">CrossTrade API token<input type="password" name="token" autocomplete="off" required placeholder="From CrossTrade → My Account">
        <span class="h">Needs the Pro plan. Stored encrypted on this PC only, never shown again.</span></label>
      <label class="f">Name (optional)<input type="text" name="label" maxlength="60" placeholder="e.g. CrossTrade"></label>
    </div>
    <label class="toggle"><input type="checkbox" name="autoArm" ${!has || t.autoArm ? 'checked' : ''}><span>Start trading new accounts automatically
      <span class="muted small">Every account you buy later is set up and traded by the strategies that are on. Off: each one waits until you switch it on.</span></span></label>
    <div class="row"><button class="btn primary">Connect</button><button type="button" class="btn" data-ct-cancel>Cancel</button></div></form>`;
}

// The futures rows of the Connections panel: market hours, then each login.
function tradovateLoginsHtml() {
  const t = OV.tradovate || {}, conns = t.connections || [], st = t.session || {}, viaCt = conns.some(c => c.route === 'crosstrade');
  const sess = st.entriesAllowed ? `Open. New trades until <b>${esc(st.entryCutoff || '')}</b>, all closed by <b>${esc(st.flattenAt || '16:45')}</b> New York`
    : `Closed for new trades. ${esc(st.reason || '')}`;
  const add = `<button class="pn-link" type="button" data-ct-add>${viaCt ? 'Add CrossTrade token' : 'Connect CrossTrade'}</button>${t.oauthAvailable ? '<button class="pn-link" type="button" data-tdv-add>Sign in to Tradovate</button>' : ''}`;
  const why = 'Prop firm futures accounts. Every trade is closed before 17:00 New York.';
  if (!conns.length) return placeRow({ kind: 'tradovate', name: 'Tradovate', title: why, state: 'Not connected', links: add });
  return conns.map((c, i) => placeRow({ kind: 'tradovate', title: why, tone: c.needsLogin ? 'bad' : c.state === 'connected' && !(c.linkProblems || []).length ? 'ok' : 'warn', stateTone: c.needsLogin ? 'bad' : '',
    name: `${esc(c.label)}${c.route === 'crosstrade' ? c.label === 'CrossTrade' ? '' : ' via CrossTrade' : ' direct'}`,
    state: `${c.needsLogin ? (c.route === 'crosstrade' ? 'Token refused' : 'Needs you to log in again') : c.state === 'connected' ? 'Connected' : 'Reconnecting'}, ${c.accounts} account${c.accounts === 1 ? '' : 's'}, ${c.armed} armed`,
    links: `${i ? '' : add}${c.route === 'crosstrade' ? `<button class="${c.needsLogin ? 'btn small' : 'pn-link'}" type="button" data-ct-add="${esc(c.id)}">New token</button>${i || VIEW_MODE || c.needsLogin ? '' : FIND_ACCOUNTS}`
      : `<button class="${c.needsLogin ? 'btn small' : 'pn-link'}" type="button" data-tdv-relogin="${esc(c.id)}" ${t.oauthAvailable ? '' : 'disabled'}>Reconnect</button>`}<button class="pn-link" type="button" data-tdv-remove="${esc(c.id)}">Remove</button>`,
    more: (c.error ? acctNote('bad', esc(c.error)) : '') + (c.linkProblems || []).map(p => acctNote('warn', `CrossTrade lost a Tradovate link: ${esc(p)}. Re-link it in CrossTrade.`)).join('') })).join('')
    + placeRow({ kind: 'tradovate', name: 'Futures market', tone: st.entriesAllowed ? 'ok' : '', state: futuresHoursHtml() || sess });
}

function wireCrossTrade(host, rerender) {
  const f = $('#ct-connect', host);
  $$('[data-ct-add]', host).forEach(b => b.onclick = () => {
    viewState.ctAdding = true; viewState.ctReplace = b.dataset.ctAdd || null;
    const form = $('#ct-connect', host);
    if (form) { form.hidden = false; form.scrollIntoView({ block: 'nearest' }); form.token.focus(); }
  });
  $$('[data-ct-cancel]', host).forEach(b => b.onclick = () => { viewState.ctAdding = false; f.hidden = true; });
  if (f) f.onsubmit = run(async e => {
    e.preventDefault();
    const autoArm = f.autoArm.checked;
    if (autoArm && !(await ask('New accounts found through CrossTrade will start trading straight away with every strategy that is on. Accounts you already have are not changed. Connect?'))) return;
    const btn = f.querySelector('.btn.primary'); btn.disabled = true; btn.textContent = 'Checking token…';
    try {
      const r = await api('/api/tradovate/crosstrade', { body: { token: f.token.value.trim(), label: f.label.value.trim() || undefined,
        autoArm, id: viewState.ctReplace || undefined } });
      f.token.value = '';
      viewState.ctAdding = false; viewState.ctReplace = null;
      const c = (r.connections || []).find(x => x.id === r.connectionId) || {};
      toast(`CrossTrade connected: ${c.accounts ?? 0} Tradovate account${c.accounts === 1 ? '' : 's'} found.`);
      await poll({ force: true }); rerender();
    } finally { btn.disabled = false; btn.textContent = 'Connect'; }
  });
}

async function loadTradovateSession() {
  const box = $('[data-tdv-session]');
  if (!box) return;
  try {
    const t = await api('/api/tradovate');
    box.innerHTML = `<form class="form tdv-session-form" id="tdv-session-form">
        <label class="f"><span class="checkline"><input type="checkbox" name="autoArm" ${t.autoArm ? 'checked' : ''}> Trade new Tradovate accounts automatically</span><span class="h">New accounts start trading straight away with every strategy that is on. An account you switch off stays off.</span></label>
        <label class="f">Close everything by (New York time)<input type="time" name="flattenAt" value="${esc(t.flattenAt)}" min="09:30" max="16:59"><span class="h">Futures close at 17:00, so every Tradovate trade is closed before then each day. On holiday half-days it closes earlier by itself.</span></label>
        <label class="f">Stop new trades this many minutes before<input type="number" name="entryCutoffMinutes" min="0" max="240" value="${esc(t.entryCutoffMinutes)}"></label>
        <label class="f"><span class="checkline"><input type="checkbox" name="flattenAllAccounts" ${t.flattenAllAccounts ? 'checked' : ''}> Also close trades on futures accounts that are switched off</span><span class="h">On accounts that are trading, everything is closed by then, your own trades included.</span></label>
        <div class="tdv-session-actions"><button class="btn small primary">Save</button></div></form>
      <p class="muted small tdv-session-note">Direct Tradovate logins trade the expiry with the most volume this session. CrossTrade has no market data, so its accounts use the exchange roll calendar: index futures move to the next quarter 8 days before expiry, gold to the next even month before delivery.</p>
      ${(t.contracts || []).length ? `<div class="small"><b>Contracts in use</b>${t.contracts.map(c => `<div>${esc(c.name)} · ${c.volume != null ? `${fmt(c.volume, 0)} contracts traded` : 'roll calendar'} · ${when(c.checkedAt)}</div>`).join('')}</div>` : ''}
      ${Object.keys(t.frozen || {}).length ? `<div class="banner warn">${Object.entries(t.frozen).map(([aid, why]) => `<div><b>${esc((OV.accounts.find(a => a.id === aid) || {}).label || aid)}:</b> ${esc(why)} <button class="btn small" type="button" data-tdv-resolve="${esc(aid)}">I have checked Tradovate</button></div>`).join('')}</div>` : ''}`;
    $('#tdv-session-form').onsubmit = run(async e => {
      e.preventDefault();
      const f = e.target;
      await api('/api/tradovate/settings', { body: { autoArm: f.autoArm.checked, flattenAt: f.flattenAt.value, entryCutoffMinutes: Number(f.entryCutoffMinutes.value), flattenAllAccounts: f.flattenAllAccounts.checked } });
      toast('Saved.');
    });
    $$('[data-tdv-resolve]').forEach(b => b.onclick = run(async () => { await api(`/api/tradovate/accounts/${b.dataset.tdvResolve}/resolve`, { body: {} }); toast('Unblocked.'); await poll(); renderAccounts(); }));
  } catch (err) { box.textContent = err.message || String(err); }
}

function wireTradovateConnect(host) {
  $$('[data-tdv-add], [data-tdv-relogin]', host).forEach(button => {
    button.onclick = run(async () => {
      const label = button.textContent;
      button.disabled = true;
      button.textContent = 'Opening Tradovate…';
      try {
        const { url } = await api('/api/tradovate/oauth/start', { body: { id: button.dataset.tdvRelogin } });
        location.assign(url);
      } catch (error) {
        button.disabled = false;
        button.textContent = label;
        throw error;
      }
    });
  });
}


// ---------------------------------------------------------------------------------------------
// MyFundedPerps: API keys, the daily loss guard and per-account settings.
// ---------------------------------------------------------------------------------------------
function mfpFormHtml() {
  const conns = OV.mfp?.connections || [];
  return `<form class="pn mfp-connect" id="mfp-connect" ${!viewState.mfpAdding ? 'hidden' : ''}>
    <h2 class="pn-title">${V.icon('bolt')}Connect MyFundedPerps</h2>
    <div class="form">
      <label class="f">API key<input type="password" name="key" autocomplete="off" placeholder="fp_test_… or fp_live_…" required>
        <span class="h">MyFundedPerps → Settings → API keys. A sandbox key starts with fp_test_. The key is stored encrypted on this PC only.</span></label>
      <label class="f">Name (optional)<input type="text" name="label" maxlength="60" placeholder="e.g. Elite keys"></label>
    </div>
    <label class="toggle"><input type="checkbox" name="autoArm"><span>Arm new accounts from this key automatically
      <span class="muted small">Accounts you buy later trade the strategies marked for them, with the daily-loss guard on. Off: they stay switched off until you press Arm.</span></span></label>
    <div class="row"><button class="btn primary">Connect</button><button type="button" class="btn" data-mfp-cancel>Cancel</button></div></form>`;
}
function mfpKeysHtml() {
  const conns = OV.mfp?.connections || [], why = 'Perpetuals prop accounts through the MyFundedPerps API. Every order goes out with its stop and target attached, at maximum leverage.';
  const add = `<button class="pn-link" type="button" data-mfp-add>${conns.length ? 'Add another key' : 'Connect MyFundedPerps'}</button>`;
  if (!conns.length) return placeRow({ kind: 'mfp', name: 'MyFundedPerps', title: why, state: 'Not connected', links: add });
  return conns.map((c, i) => placeRow({ kind: 'mfp', title: why, name: `MyFundedPerps${c.label && c.label !== 'API key' ? ` ${esc(c.label)}` : ''}`, tone: c.needsKey ? 'bad' : c.streamLive ? 'ok' : 'warn', stateTone: c.needsKey ? 'bad' : '',
    state: `<span title="${c.keyHint ? `Key ${esc(c.keyHint)}` : ''}">${c.needsKey ? 'Key refused' : c.streamLive ? 'Connected' : 'Reconnecting'}, ${c.accounts} account${c.accounts === 1 ? '' : 's'}, ${c.armed} armed, ${c.env === 'live' ? 'live' : 'sandbox'} key</span>`,
    links: `<label class="toggle small" title="Accounts found later on this key start armed"><input type="checkbox" data-mfp-autoarm="${esc(c.id)}" ${c.autoArm ? 'checked' : ''}> Arm new accounts</label>${i ? '' : add}<button class="pn-link" type="button" data-mfp-remove="${esc(c.id)}">Remove</button>`,
    more: c.error ? acctNote('bad', esc(c.error)) : '' })).join('');
}

function wireMfp(host) {
  $$('[data-mfp-add]', host).forEach(b => b.onclick = () => { viewState.mfpAdding = true; const f = $('#mfp-connect'); if (f) { f.hidden = false; f.key.focus(); } });
  $$('[data-mfp-cancel]', host).forEach(b => b.onclick = () => { viewState.mfpAdding = false; $('#mfp-connect').hidden = true; });
  const f = $('#mfp-connect', host);
  if (f) f.onsubmit = run(async e => {
    e.preventDefault();
    const key = f.key.value.trim();
    const env = key.startsWith('fp_live_') ? 'live' : 'sandbox';
    const autoArm = f.autoArm.checked;
    if (env === 'live' && !(await ask(autoArm ? 'This is a live key, and new accounts on it will start armed and trade by themselves. Connect it?' : 'This is a live key. Its accounts start switched off, and you arm each one yourself. Connect it?'))) return;
    const btn = f.querySelector('.btn.primary'); btn.disabled = true; btn.textContent = 'Connecting…';
    try {
      await api('/api/mfp/connections', { body: { env, key, autoArm, label: f.label.value.trim() || undefined } });
      viewState.mfpAdding = false;
      toast(autoArm ? 'Connected. New accounts on this key will arm themselves.' : 'Connected. Your MyFundedPerps accounts are listed below, switched off.');
      await poll({ force: true }); renderAccounts();
    } finally { btn.disabled = false; btn.textContent = 'Connect'; }
  });
  $$('[data-mfp-remove]', host).forEach(b => b.onclick = run(async () => {
    if (!(await ask('Remove this MyFundedPerps key? Its accounts stop trading and the saved key is deleted. Open positions keep their stops on MyFundedPerps.'))) return;
    await api(`/api/mfp/connections/${b.dataset.mfpRemove}/remove`, { body: {} }); await poll({ force: true }); renderAccounts();
  }));
  $$('[data-mfp-autoarm]', host).forEach(c => c.onchange = run(async () => {
    if (c.checked && !(await ask('New accounts on this key will start armed and trade the strategies marked for them. Accounts you already have are not changed. Turn it on?'))) { c.checked = false; return; }
    await api(`/api/mfp/connections/${c.dataset.mfpAutoarm}`, { body: { autoArm: c.checked } });
    toast(c.checked ? 'New accounts on this key will arm themselves.' : 'New accounts will start switched off.');
  }));
  $$('[data-mfp-resolve]', host).forEach(b => b.onclick = run(async () => { await api(`/api/mfp/accounts/${b.dataset.mfpResolve}/resolve`, { body: {} }); toast('Unblocked.'); await poll({ force: true }); }));
}

// The two limits MyFundedPerps fails an account on, as Autopilot uses them.
function mfpMeters(a) {
  const s = a.snapshot || {}, eq = num(s.equity), floor = num(a.mll_floor), total = num(s.lossAllowance);
  return [{ title: 'Left to lose', helpKey: 'maxloss', note: floor ? `Touching ${money(floor, 0)} fails the account, open losses included` : '',
    left: eq != null && floor ? Math.max(0, eq - floor) : null, total, atRisk: 0, emptyText: 'Waiting for the limits from MyFundedPerps' }];
}

// ---- the edit forms: one head with Save, then a panel per group with three even columns ----
const acctFormHead = (form, title, raw, back = 'Back to accounts') => `<button type="button" class="pn-link ac-back" id="cancel">${back}</button>
  ${pageHead({ title, state: raw, tone: 'raw', actions: `<button class="btn small primary" form="${form}">Save</button>` })}`;
// tip goes behind the question mark; help is the one quiet line under a field.
const acctField = (label, control, { tip = '', help = '', attrs = '' } = {}) => `<label class="f" ${attrs}><span class="f-l">${label}${tip ? ' ' + textHelp(tip) : ''}</span>${control}${help ? `<span class="h">${help}</span>` : ''}</label>`;
// While the account manager sizes the trades, an account's own share does nothing: say what is used instead of offering a choice.
const acctRiskField = (a, control, more) => a.nextRisk ? `<div class="f"><span class="f-l">Next trade risks ${textHelp(`Set by the account manager: ${a.nextRisk.why || ''}`)}</span><input type="hidden" name="risk_trades" value="${esc(a.policy?.risk_trades ?? '3')}"><span class="f-v">${money(a.nextRisk.risk)}</span></div>`
  : acctField('Each trade can lose', control, more);
const acctCheck = (label, control, tip = '') => `<label class="f f-check"><span class="f-l">&nbsp;</span><span class="checkline">${control} ${label}${tip ? ' ' + textHelp(tip) : ''}</span></label>`;
const acctGroup = (title, fields, more = '') => panel({ title, body: `${fields ? `<div class="ac-form">${fields}</div>` : ''}${more}` });
// A second Save under the form, only when the first has scrolled away by then.
function acctFormFoot() { const foot = $('.ac-form-foot'), m = $('#main'); if (foot) { foot.hidden = false; foot.hidden = m.scrollHeight <= Math.max(m.clientHeight, innerHeight - 120); } }
const ACCT_FORM_FOOT = '<div class="ac-form-foot" hidden><button class="btn">Save</button></div>';

function mfpForm(a) {
  viewState.editing = true;
  const pol = a.policy || {};
  const m = $('#main');
  m.innerHTML = `${acctFormHead('mfpa', acctName(a), `MyFundedPerps, ${a.kind === 'funded' ? 'funded' : 'evaluation'}`)}
  <form class="pg-grid ac-edit" id="mfpa">
    ${acctGroup('Daily loss guard', acctField('Share of the daily loss limit to use', `<select name="dllShare">${[['0.5', 'Half'], ['0.6', '60%'], ['0.75', '75% (recommended)'], ['0.9', '90%']].map(([v, t]) => `<option value="${v}" ${String(num(a.mfpDllShare) ?? 0.75) === String(Number(v)) ? 'selected' : ''}>${t}</option>`).join('')}</select>`, { tip: 'Limits come from MyFundedPerps; this decides how much of them Autopilot uses at most. Open risk counts. When it is used up, new entries stop until midnight New York.' })
      + acctField('Close everything this close to the real limit', `<select name="emergency">${[['0.05', '5% of the daily limit'], ['0.1', '10% (recommended)'], ['0.2', '20%']].map(([v, t]) => `<option value="${v}" ${String(num(a.mfpEmergency) ?? 0.1) === String(Number(v)) ? 'selected' : ''}>${t}</option>`).join('')}</select>`))}
    ${acctGroup('Trade size', acctRiskField(a, `<select name="risk_trades">${RISK_SHARES.map(([v, t]) => `<option value="${v}" ${String(pol.risk_trades ?? '3') === v ? 'selected' : ''}>${t} of the usable daily loss</option>`).join('')}</select>`)
      + acctField('Most units per order', `<input type="number" min="0" step="any" name="maxUnits" value="${esc(a.maxUnits ?? '')}" placeholder="No limit">`)
      + `<div class="f"><span class="f-l">Leverage ${textHelp('The market’s maximum, isolated margin. It only steps down if liquidation would sit inside 1.5 stop distances.')}</span><span class="f-v">The market’s maximum</span></div>`)}
    ${acctGroup('Account', `<label class="toggle"><input type="checkbox" name="enabled" ${a.enabled !== false ? 'checked' : ''}> Account switched on</label>
      ${a.mfpDayLock ? '<label class="toggle"><input type="checkbox" name="clearDayLock"> Clear today\'s lock</label>' : ''}`)}
    ${ACCT_FORM_FOOT}</form>`;
  const back = () => { viewState.editing = false; renderAccounts(); };
  $('#cancel').onclick = back;
  acctFormFoot();
  $('#mfpa').onsubmit = run(async e => {
    e.preventDefault();
    const f = e.target, d = Object.fromEntries(new FormData(f));
    await api(`/api/mfp/accounts/${a.id}/rules`, { body: { dllShare: d.dllShare, emergency: d.emergency, maxUnits: d.maxUnits || null,
      enabled: f.enabled.checked, clearDayLock: !!f.clearDayLock?.checked, policy: { risk_trades: d.risk_trades } } });
    toast('Saved.'); await poll(); back();
  });
}

// Settings for one Tradovate account: loss rules, size and profit target, in plain words.
function tradovateForm(a, onBack = renderAccounts) {
  viewState.editing = true;
  const r = a.tradovateRules || {};
  const pol = a.policy || {};
  const m = $('#main');
  const src = a.rulesSource === 'tradovate' ? acctNote('off', 'These limits were read from Tradovate. Check they match your prop firm.')
    : a.rulesSource === 'manual' ? '' : acctNote('warn', 'Tradovate gave no limits, so each signal trades 1 contract. Enter your firm’s rules to size by risk.');
  m.innerHTML = `${acctFormHead('tdva', acctName(a), esc(a.label), onBack === renderAccounts ? 'Back to accounts' : 'Back to manager')}
  <form class="pg-grid ac-edit" id="tdva">
    ${acctGroup('Prop firm rules', acctField('Account size ($)', `<input type="number" step="1" name="original" value="${esc(a.original || '')}">`)
      + acctField('Maximum loss ($)', `<input type="number" step="1" min="0" name="drawdown" value="${esc(r.drawdown || '')}" placeholder="e.g. 2500">`, { tip: 'How far the account can fall before it fails.' })
      + acctField('The maximum loss is measured from', `<select name="trailing">${[['none', 'the starting balance (static)'], ['intraday', 'the highest balance, live (trailing)'], ['eod', 'the highest end-of-day balance (trailing)']].map(([v, t]) => `<option value="${v}" ${(r.trailing || 'none') === v ? 'selected' : ''}>${t}</option>`).join('')}</select>`)
      + acctField('Daily loss limit ($)', `<input type="number" step="1" min="0" name="dailyLoss" value="${esc(r.dailyLoss || '')}" placeholder="None">`)
      + acctCheck('Reaching it fails the account', `<input type="checkbox" name="dailyLossHard" ${r.dailyLossHard ? 'checked' : ''}>`, 'Reaching the daily limit fails the account. Rare. Autopilot then closes everything at 90% of the limit. Leave it off when the firm only pauses you for the day.')
      + acctField('Profit target ($)', `<input type="number" step="1" min="0" name="profitTarget" value="${esc(r.profitTarget || '')}" placeholder="None">`, { tip: 'When it is reached, Autopilot closes the trades and stops trading this account.' })
      + acctField('Daily profit stop ($)', `<input type="number" step="0.01" min="0" name="dailyProfit" value="${esc(r.dailyProfit || '')}" placeholder="Off">`)
      + acctField('Weekly profit stop ($)', `<input type="number" step="0.01" min="0" name="weeklyProfit" value="${esc(r.weeklyProfit || '')}" placeholder="Off">`)
      + (a.targetReached ? acctCheck('Target reached. Tick to trade this account again.', '<input type="checkbox" name="resetTarget">') : ''), src + limitSourcesHtml(a))}
    ${acctGroup('Consistency and payouts', [['consistency', 'Consistency limit (%)'], ['payoutGoal', 'Profit required per payout cycle ($)'],
        ['payoutMin', 'Minimum payout ($)'], ['winDays', 'Required winning days'],
        ['winThreshold', 'Minimum profit per winning day ($)']].map(([key, label]) => {
        const value = a.firmRules?.[key];
        return acctField(label, `<input type="number" min="0" step="${key === 'winDays' ? '1' : 'any'}"
          name="${key}" value="${esc(value == null ? '' : key === 'consistency' ? num(value) * 100 : value)}" placeholder="None">`);
      }).join(''))}
    ${acctGroup('Trade size', acctRiskField(a, `<select name="risk_trades">${[['1', 'all of the room left'], ['2', 'half'], ['3', 'a third (normal)'], ['4', 'a quarter'], ['5', 'a fifth']].map(([v, t]) => `<option value="${v}" ${String(pol.risk_trades ?? '3') === v ? 'selected' : ''}>${t}</option>`).join('')}</select>`, { tip: 'Autopilot works out how many contracts fit that amount for each trade’s stop. If it can’t work it out, it trades 1 contract.' })
      + (/^(Tradeify Miami|Alpha Static)/.test(a.firmPlan || '') ? acctField('Contracts', '<select name="futuresSize"><option value="micro" selected>Micro (this plan allows no minis)</option></select>')
        : acctField('Contracts', `<select name="futuresSize"><option value="micro" ${a.futuresSize !== 'mini' ? 'selected' : ''}>Micro (smaller, recommended)</option><option value="mini" ${a.futuresSize === 'mini' ? 'selected' : ''}>Mini (10 times bigger)</option></select>`))
      + acctField('Most contracts at once', `<input type="number" min="0" step="1" name="maxContracts" value="${esc(a.maxContracts ?? '')}" placeholder="No limit">`, { tip: 'Your prop firm’s contract limit, counted in the size chosen here. 10 micros count as 1 mini.' }),
      `<details class="advanced-settings"><summary>More</summary><div class="ac-form">
      ${acctField('Trailing stops once the floor reaches ($)', `<input type="number" step="1" name="lockAt" value="${esc(r.lockAt || '')}" placeholder="Never">`)}
      ${acctField('Extra above the profit target ($)', `<input type="number" step="1" min="0" name="profitBuffer" value="${esc(r.profitBuffer || '')}" placeholder="0">`, { tip: 'So fees on the last trade don’t drop you back under the target.' })}
      ${acctField('Most a trade can lose ($)', `<input type="number" min="0" step="1" name="trade_risk" value="${esc(pol.trade_risk ?? '')}" placeholder="No limit">`)}
      ${acctField('Fees per contract each way ($)', `<input type="number" min="0" step="0.01" name="feePerSide" value="${esc(a.feePerSide ?? '')}" placeholder="Automatic">`)}
    </div></details>`)}
    ${acctGroup('Account', `<label class="toggle"><input type="checkbox" name="enabled" ${a.enabled !== false ? 'checked' : ''}> Account switched on</label>`)}
    ${ACCT_FORM_FOOT}</form>`;
  const back = () => { viewState.editing = false; onBack(); };
  $('#cancel').onclick = back;
  acctFormFoot();
  $('#tdva').onsubmit = run(async e => {
    e.preventDefault();
    const f = e.target;
    const d = Object.fromEntries(new FormData(f));
    const policy = { sizing_mode: 'drawdown_trades', loss_pool: 'auto', risk_trades: d.risk_trades, trade_risk: d.trade_risk || null };
    await api(`/api/tradovate/accounts/${a.id}/rules`, { body: {
      original: d.original, drawdown: d.drawdown, trailing: d.trailing, lockAt: d.lockAt, dailyLoss: d.dailyLoss, dailyLossHard: f.dailyLossHard.checked,
      dailyProfit: d.dailyProfit, weeklyProfit: d.weeklyProfit,
      profitTarget: d.profitTarget, profitBuffer: d.profitBuffer, resetTarget: !!f.resetTarget?.checked,
      futuresSize: d.futuresSize, maxContracts: d.maxContracts, feePerSide: d.feePerSide,
      consistency: d.consistency, payoutGoal: d.payoutGoal, payoutMin: d.payoutMin,
      winDays: d.winDays, winThreshold: d.winThreshold, enabled: f.enabled.checked, policy } });
    toast('Saved.'); await poll(); back();
  });
}

function accountForm(a) {
  viewState.editing = true;
  const isNew = !a.id;
  const pol = a.policy || {};
  const m = $('#main');
  const isVest = a.environment === 'vest';
  const syncedPlan = isVest && Boolean(a.vestAccountId);
  const original = a.original ?? '5000';
  const trailMode = a.profitTrailThreshold === undefined ? 'default' : a.profitTrailThreshold === null ? 'off' : 'custom';
  const customTrail = trailMode === 'custom', evaluation = a.kind === 'evaluation' && !(num(a.vestStage) >= 2);
  const floor = a.mll_floor ?? '4700';
  const rates = [...new Set([Number(a.dll_rate || '0.04'), 0.03, 0.04])];
  const presets = [[5000,4700],[10000,9400],[25000,23500],[50000,47000],[100000,94000]];
  const matchedPreset = presets.some(([cap, flr]) => cap === Number(original) && flr === Number(floor));
  const plan = a.vestPlanName || (a.vestStep ? `Step ${a.vestStep}` : '');
  m.innerHTML = `${acctFormHead('af', isNew ? `New ${isVest ? 'Vest' : 'practice'} account` : acctName(a), isNew ? '' : `${isVest ? 'Vest' : 'Practice'} account`)}
  <form class="pg-grid ac-edit" id="af">
    ${acctGroup('Plan', acctField('Name', `<input type="text" name="label" required value="${esc(a.label || '')}" placeholder="My account">`)
      + (syncedPlan ? `<div class="f"><span class="f-l">Account size, from Vest</span><span class="f-v">${num(a.original) > 0 ? money(a.original, 0) : 'Waiting for Vest'}${plan ? ` <small>${esc(plan)}</small>` : ''}</span></div>
        <div class="f"><span class="f-l">Max-loss floor${a.dll_mode === 'none' ? '' : ', daily loss limit'}</span><span class="f-v">${num(a.mll_floor) > 0 ? money(a.mll_floor) : 'Waiting for Vest'}${a.dll_mode === 'none' ? '' : `, ${a.dll_mode === 'rate' && num(a.dll_rate) > 0 ? fmt(num(a.dll_rate) * 100, 2) + '%' : 'waiting for Vest'}`}</span></div>`
        : acctField('Account size', `<select name="preset" id="acct-preset">${presets.map(([cap, flr]) => `<option value="${cap}:${flr}" ${matchedPreset && Number(original) === cap ? 'selected' : ''}>${money(cap, 0)}</option>`).join('')}<option value="custom" ${matchedPreset ? '' : 'selected'}>Custom…</option></select>`)),
      `<p class="muted small">${isVest ? 'Vest fills in balance and loss rules by itself.' : 'Pretend money at real Vest prices, fees and slippage. Nothing is sent to Vest.'}</p>
      ${syncedPlan ? '' : `<details class="advanced-settings" id="plan-advanced" ${matchedPreset ? '' : 'open'}><summary>Exact plan numbers (only if yours differ)</summary>
      <div class="ac-form">
        ${acctField('Starting balance', `<input type="number" step="0.01" name="original" required value="${esc(original)}">`)}
        ${acctField('Max-loss floor', `<input type="number" step="0.01" name="mll_floor" required value="${esc(floor)}">`, { tip: 'The account fails below this.' })}
        ${hasDll(a) ? acctField('Daily loss limit', `<select name="dll_mode"><option value="rate" selected>Yes</option><option value="none">None</option></select>`) + acctField('Daily limit rate', `<select name="dll_rate">${rates.map(r => `<option value="${r}" ${Number(a.dll_rate || '0.04') === r ? 'selected' : ''}>${fmt(r * 100, 2)}%</option>`).join('')}</select>`)
        : '<input type="hidden" name="dll_mode" value="none">'}
      </div></details>`}`)}
    ${acctGroup('Trade size', acctRiskField(a, `<select name="risk_trades">${[['1', 'Full usable loss allowance'], ['2', 'Half the allowance (bold)'], ['3', 'A third of the allowance (normal)'], ['4', 'A quarter of the allowance'], ['5', 'A fifth of the allowance (careful)']].map(([v, t]) => `<option value="${v}" ${String(pol.risk_trades ?? '3') === v ? 'selected' : ''}>${t}</option>`).concat(['1', '2', '3', '4', '5'].includes(String(pol.risk_trades ?? '3')) ? [] : [`<option value="${esc(pol.risk_trades)}" selected>1/${esc(pol.risk_trades)} of the allowance</option>`]).join('')}</select>`, {
        tip: 'A share of the loss allowance: starting balance minus the max-loss floor. With a third, the third full loss lands on the floor. The order still has to fit the room left and any account caps.',
        help: num(pol.cash_reserve) > 0 || num(pol.floor_buffer) > 0 ? `Keeps ${money((num(pol.cash_reserve) || 0) + (num(pol.floor_buffer) || 0))} of reserves aside first.` : '' })
      + acctField('Leverage', `<select name="leverage">${[['', 'Vest maximum for each market'], ['5', 'Up to 5x'], ['10', 'Up to 10x'], ['15', 'Up to 15x'], ['25', 'Up to 25x']].map(([v, t]) => `<option value="${v}" ${String(pol.leverage ?? '') === v ? 'selected' : ''}>${t}</option>`).concat(['', '5', '10', '15', '25'].includes(String(pol.leverage ?? '')) ? [] : [`<option value="${esc(pol.leverage)}" selected>Up to ${esc(pol.leverage)}x</option>`]).join('')}</select>`, { tip: 'Leverage does not change how much a trade can lose: the stop and the share beside this do. It sets how much collateral a position ties up, so higher leverage lets a tight-stop trade reach its full risk. Vest maximums: GC 25x, NQ 50x, silver 15x.' })
      + `<input type="hidden" name="sizing_mode" value="drawdown_trades"><input type="hidden" name="loss_pool" value="auto"><input type="hidden" name="cash_reserve" value="${esc(pol.cash_reserve ?? '0')}">`,
      `<details class="advanced-settings"><summary>Advanced (optional)</summary><div class="ac-form">
        ${acctField('Hard cap per trade ($)', `<input type="number" min="0" step="1" name="trade_risk" value="${esc(pol.trade_risk ?? '')}" placeholder="No cap">`, { tip: 'Leave blank to let the account plan govern.' })}
        ${acctField('Stop slippage allowance (basis points)', `<input type="number" step="0.1" min="0" name="stop_slip_bps" value="${esc(pol.stop_slip_bps ?? '')}" placeholder="auto: measured, else 3 crypto / 2 others">`, { tip: 'Basis points of price: 1 bp = 0.01%. On BTC at 77,000, 3 bp is about $23 per BTC. Leave blank to use the average of your last 10 real stop fills on that market. A number here is used as a minimum.' })}
        ${acctField('Minimum stop slippage (ticks)', `<input type="number" step="1" min="0" name="stop_slip_ticks" value="${esc(pol.stop_slip_ticks ?? '2')}">`)}
        ${isVest ? acctCheck('Cancel resting entry orders before a new live entry', `<input type="checkbox" name="cancel_resting_orders" value="true" ${pol.cancel_resting_orders ? 'checked' : ''}>`, 'Cancels non-reduce-only resting orders. Reduce-only exits are never cancelled. This applies only when the account is flat: Autopilot cancels every existing entry order, re-reads Vest, and only then decides whether the new entry still fits. Any open position still blocks the new entry without touching its orders. A failed or unverified cancellation blocks the new entry.') : ''}
      </div></details>`)}
    ${acctGroup('Protection', `${syncedPlan ? acctField('Profit trail', `<select name="profitTrailMode" ${OV.readOnly ? 'disabled' : ''}>
        <option value="default" ${trailMode === 'default' ? 'selected' : ''}>${evaluation ? 'Default, off until it is funded' : `Default, 10% of starting balance${num(original) > 0 ? ` (${money(num(original) / 10)})` : ''}`}</option>
        <option value="custom" ${customTrail ? 'selected' : ''}>Custom amount</option>
        <option value="off" ${trailMode === 'off' ? 'selected' : ''}>Off</option>
      </select>`, { tip: 'When combined unrealised profit reaches the trigger, Autopilot starts tightening stops on open positions, including manual trades. The trail uses each market’s 15-minute volatility and gives positions more room as profits grow. Later edits are at least three minutes apart per position.' })
      + acctField('Trigger amount ($)', `<input type="number" min="0.01" step="any" name="profitTrailThreshold" value="${esc(a.profitTrailThreshold ?? '')}" required ${customTrail && !OV.readOnly ? '' : 'disabled'}>`, { attrs: `id="profit-trail-custom" ${customTrail ? '' : 'hidden'}` }) : ''}
      <input type="hidden" name="floor_buffer" value="${esc(pol.floor_buffer ?? '0')}">
      <label class="toggle"><input type="checkbox" name="enabled" ${a.enabled !== false ? 'checked' : ''}> Account switched on</label>`,
      `${isVest ? '' : '<p class="muted small">If the account breaches its max-loss floor, Autopilot closes its practice positions.</p>'}
      ${(a.slippage || []).length ? `<div><h4>Slippage each stop assumes now</h4><dl class="fx">${a.slippage.map(s => ruleRow(esc(s.symbol), `about ${money(s.dollars)} on this position`, `${esc(s.bps)} bp (${esc(s.source)}), ${money(s.perUnit)} per unit`)).join('')}</dl></div>` : ''}
      ${isNew ? '' : '<div class="pn-foot"><button type="button" class="pn-link ac-delete" id="del">Delete account</button></div>'}`)}
    ${ACCT_FORM_FOOT}</form>`;
  const f = $('#af');
  const back = () => { viewState.editing = false; renderAccounts(); };
  $('#cancel').onclick = back;
  acctFormFoot();
  if (!isNew) $('#del').onclick = run(async () => { if (!(await ask('Delete this account?'))) return; await api(`/api/accounts/${a.id}`, { method: 'DELETE' }); await poll(); back(); });
  // The size preset fills the exact plan numbers; "Custom…" reveals them for editing.
  const preset = $('#acct-preset');
  const planAdvanced = $('#plan-advanced');
  if (preset) preset.onchange = () => {
    if (preset.value === 'custom') { planAdvanced.open = true; return; }
    const [cap, flr] = preset.value.split(':');
    f.original.value = cap; f.mll_floor.value = flr;
  };
  const trailSelect = f.elements.namedItem('profitTrailMode');
  if (trailSelect) trailSelect.onchange = () => {
    const showCustom = trailSelect.value === 'custom';
    $('#profit-trail-custom').hidden = !showCustom;
    f.elements.namedItem('profitTrailThreshold').disabled = !showCustom;
  };
  f.onsubmit = run(async e => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(f));
    const policy = {};
    for (const k of ['sizing_mode', 'risk_trades', 'loss_pool', 'trade_risk', 'cash_reserve', 'stop_slip_ticks', 'stop_slip_bps', 'floor_buffer', 'cancel_resting_orders', 'leverage']) {
      policy[k] = d[k] === '' || d[k] === undefined ? null : d[k]; delete d[k];
    }
    if (d.profitTrailMode === 'default') d.profitTrailThreshold = 'default';
    if (d.profitTrailMode === 'off') d.profitTrailThreshold = null;
    delete d.profitTrailMode;
    delete d.preset;
    await api('/api/accounts', { body: { ...d, id: a.id, environment: a.environment, enabled: f.enabled.checked, policy } });
    toast('Account saved.'); await poll(); back();
  });
}

function snapshotForm(a) {
  viewState.editing = true;
  const s = a.snapshot || {};
  $('#main').innerHTML = `${acctFormHead('sf', acctName(a), 'Set the account value by hand')}
  <form class="pg-grid ac-edit" id="sf">
    ${acctGroup('Account value', acctField('Account value now', `<input type="number" step="0.01" name="equity" required value="${esc(s.equity || '')}">`, { tip: 'Only for exceptions. Autopilot normally reads the live balance and positions automatically and creates a daily baseline by itself.' })
      + (hasDll(a) ? acctField('Today’s reset balance', `<input type="number" step="0.01" name="resetBalance" value="${esc(s.resetBalance || '')}" required>`) : '')
      + acctField('Transfers since reset', `<input type="number" step="0.01" name="transfers" value="${esc(s.transfers || '0')}">`))}
    ${acctGroup('Open positions', '', acctNote('warn', 'Enter every open position with its stop, or new plans are blocked.')
      + acctField('One line each: symbol, signed units, current price, stop', `<textarea name="positions" rows="3" placeholder="NQ, 2.5, 21250, 21200">${esc((s.positions || []).map(p => [p.symbol, p.qty, p.mark, p.stop].join(', ')).join('\n'))}</textarea>`))}
    ${ACCT_FORM_FOOT}</form>`;
  const back = () => { viewState.editing = false; renderAccounts(); };
  $('#cancel').onclick = back;
  acctFormFoot();
  $('#sf').onsubmit = run(async e => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    const positions = (d.positions || '').split('\n').map(l => l.split(',').map(x => x.trim())).filter(p => p.length >= 3 && p[0])
      .map(([symbol, qty, mark, stop]) => ({ symbol, qty, mark, stop: stop || null }));
    await api(`/api/accounts/${a.id}/snapshot`, { body: { equity: d.equity, resetBalance: d.resetBalance, transfers: d.transfers, positions } });
    toast('Account Value saved'); await poll(); back();
  });
}

// ------------------------------------------------------------------------------------------
// Strategies
// Running strategies first; switched-off ones fold away like finished accounts.
// Closed-trade results per strategy (local practice accounts), drawn under each strategy card.
const PERF = { data: null, loaded: false };
// Results are read again when a trade opens or closes, and every 10 minutes for new tests.
function refreshPerf() {
  if (!['home', 'strategies'].includes(view) || PERF.loading) return;
  if (PERF.loaded && PERF.rev === OV.tradesRevision && Date.now() - PERF.at < 6e5) return;
  PERF.loading = true; PERF.rev = OV.tradesRevision; PERF.at = Date.now();
  api('/api/performance').then(d => {
    PERF.data = d; PERF.loaded = true;
    if (view === 'home') { if (!userBusy()) renderHome(); } else fillPerf(document);
  }).catch(() => {}).finally(() => { PERF.loading = false; });
}
// The Strategies page always shows the last 30 days: the strategy tested on saved prices, and
// from the day it started trading, its real trades instead, in one line.
function perfBlock(sid, p, loaded, width) {
  if (!loaded) return '<div class="perf-empty muted small">Loading results…</div>';
  const strat = (OV?.strategies || []).find(x => x.id === sid) || {};
  const t = p?.test30;
  if (t && !t.error) return testBlock(sid, t, p, width);
  if (strat.language === 'tradingview' && !t) return liveBlock(sid, p, width) + testScriptHtml(sid);
  if (!t) return `<div class="perf-empty"><b>Testing the last 30 days…</b><span class="muted small">The result shows here in a minute or two.</span></div>`;
  return liveBlock(sid, p, width) + `<p class="muted small">The 30-day test could not run: ${esc(t.error)}</p>`;
}

function testScriptHtml(sid) {
  return `<details class="advanced-settings"><summary>See its last 30 days</summary>
    <p class="muted small">Paste the strategy's script from TradingView and Autopilot tests it on its saved prices.</p>
    <textarea rows="5" data-test-script="${esc(sid)}"  placeholder="//@version=5\nstrategy(...)"></textarea>
    <div><button class="btn small primary" type="button" data-test-script-save="${esc(sid)}">Test it</button></div></details>`;
}

// What the strategy itself did after a trade was closed early.
function strategyResultText(s) {
  if (s.open) return 'The strategy is still in this trade';
  const usd = s.usd == null ? '' : `, about ${s.usd < 0 ? '−' : '+'}${money(Math.abs(s.usd))}`;
  return `Left alone: ${s.why} at ${fmt(num(s.exit), 2)}, ${s.r < 0 ? '−' : '+'}${Math.abs(s.r).toFixed(2)}R${usd}`;
}
const earlyNote = p => p?.closedEarly ? ` ${p.closedEarly} trade${p.closedEarly === 1 ? '' : 's'} closed early count${p.closedEarly === 1 ? 's' : ''} at the strategy's own exit.` : '';

// Why a trade ended, in plain words.
function exitWords(reason, net) {
  const key = String(reason || '').trim().toLowerCase().replaceAll('_', ' ');
  if ((key === 'stop' || key === 'stop loss') && num(net) > 0) return 'Stop, in profit';
  return ({ stop: 'Stop loss', 'stop loss': 'Stop loss', target: 'Take profit', 'take profit': 'Take profit',
    'max hold': 'Time limit', 'daily flat': 'Scheduled close', 'signal close': 'Strategy exit',
    'kill switch': 'Flatten all', reversed: 'Reversal', 'user requested': 'You closed it',
    'manual close': 'You closed it', 'position closed in tradovate': 'Closed at the broker',
    'crosstrade trail': "CrossTrade's trail closed it", 'crosstrade goal': 'Profit goal reached' })[key] || (key ? key[0].toUpperCase() + key.slice(1) : 'Exit');
}
const signed = (v, dp = 2) => num(v) !== null && Math.abs(num(v)) < .5 / 10 ** dp ? money(0, dp) : `${num(v) > 0 ? '+' : ''}${money(v, dp)}`;      // a fraction of a cent is nothing

// What the accounts really made from one strategy in the last 30 days: real money, and practice apart.
function accountResults(p) {
  const d30 = Date.now() - 30 * 864e5, pts = (p?.points || [])
    .concat(p?.pendingPoints || []).map(x => ({ ...x, at: x.actualAt || x.at, net: x.actual ?? x.net })).filter(x => Date.parse(x.at) >= d30);
  const total = list => list.length ? { n: list.length, net: list.reduce((a, x) => a + x.net, 0), pts: list } : null;
  return { real: total(pts.filter(x => x.broker !== 'paper')), practice: total(pts.filter(x => x.broker === 'paper')) };
}

// How the strategy itself did in the last 30 days: its test on saved prices, or its real trades when it
// cannot be tested here. The two are never mixed, so a trade is never counted twice.
function thirtyDays(p) {
  const now = Date.now(), d30 = now - 30 * 864e5;
  const t = p?.test30 && !p.test30.error ? p.test30 : null;
  if (!t && !p?.trades) return null;
  const pts = ((t || p).points || []).filter(x => Date.parse(x.at) >= d30).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const n = pts.length;
  const net = pts.reduce((a, x) => a + x.net, 0);
  const wins = pts.filter(x => x.net > 0).length;
  const won = pts.filter(x => x.net > 0).reduce((a, x) => a + x.net, 0);
  const lost = -pts.filter(x => x.net < 0).reduce((a, x) => a + x.net, 0);
  const pf = n && lost >= 1 ? (won / lost).toFixed(2) : n && won > 0 ? 'No losses' : '—';
  return { pts, n, net, wins, pf, tested: !!t, d30, now };
}

// The running total over the window, filled either side of zero.
function sparkline(pts, from, to) {
  const W = 104, H = 30;
  let cum = 0;
  const xy = [[from, 0], ...pts.map(x => [Date.parse(x.at), cum += x.net]), [to, cum]];
  const lo = Math.min(0, ...xy.map(q => q[1])), hi = Math.max(0, ...xy.map(q => q[1]));
  const sx = x => (1 + (x - from) / (to - from || 1) * (W - 6)).toFixed(1), sy = y => (H - 4 - (y - lo) / (hi - lo || 1) * (H - 8)).toFixed(1);
  const line = xy.map(q => `${sx(q[0])},${sy(q[1])}`).join(' ');
  return `<svg class="spark ${!pts.length ? 'none' : cum < 0 ? 'down' : 'up'}" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true">
    <polygon points="${sx(from)},${sy(0)} ${line} ${sx(to)},${sy(0)}"/>
    <line x1="0" x2="${W}" y1="${sy(0)}" y2="${sy(0)}" class="spark-zero"/>
    <polyline points="${line}"/><circle cx="${sx(to)}" cy="${sy(cum)}" r="2.4"/></svg>`;
}

// The numbers in a strategy's table row.
function perfRowHtml(sid, p, loaded) {
  const blank = '<span class="rw-n st-wide"></span>'.repeat(3);
  if (!loaded) return `<span class="st-spark fg-l">Loading</span><span class="rw-n st-net"></span>${blank}`;
  const d = thirtyDays(p), { real, practice } = accountResults(p), mine = real || practice;
  if (!d) return `<span class="st-spark fg-l">${p?.test30?.error ? 'No price history' : 'Testing'}</span><span class="rw-n st-net"></span>${blank}`;
  return `<span class="st-spark">${sparkline(d.pts, d.d30, d.now)}</span>
    <span class="rw-n st-net ${d.n ? signCls(d.net) : ''}">${d.n ? signed(d.net) : '<span class="fg-l">No trades</span>'}</span>
    ${`<span class="rw-n st-wide">${d.n || 0}</span>
    <span class="rw-n st-wide" title="Profit factor ${esc(d.pf)}: won divided by lost">${d.n ? Math.round(100 * d.wins / d.n) + '%' : ''}</span>
    <span class="rw-n st-wide"${mine ? ` title="${mine.n} trade${mine.n === 1 ? '' : 's'} on ${real ? 'your accounts' : 'practice accounts'} in 30 days"` : ''}>${mine ? `${real ? `<span class="${signCls(mine.net)}">${signed(mine.net)}</span>` : `<span class="fg-l">practice</span> <span class="${signCls(mine.net)}">${signed(mine.net)}</span>`}` : '<span class="fg-l">None</span>'}</span>`}`;
}

// One line above the list: what the running strategies made, the best and the worst.
function stratSummaryHtml(ss) {
  const rows = PERF.loaded ? ss.filter(isRunningStrategy).map(s => ({ s, d: thirtyDays(PERF.data?.[s.id]) })).filter(x => x.d) : [];
  const traded = rows.filter(x => x.d.n).sort((a, b) => b.d.net - a.d.net), net = rows.reduce((a, x) => a + x.d.net, 0);
  const item = (label, value, title = '') => `<span title="${esc(title)}"><span class="fg-l">${label}</span> <b>${value}</b></span>`;
  const real = rows.filter(x => !x.d.tested).length, name = x => esc(x.s.name.replace(/\s*\(.*$/, ''));
  if (!rows.length) return `<span class="fg-l">${PERF.loaded ? 'No 30 day results yet' : 'Loading results'}</span>`;
  return item('Last 30 days', `<span class="${signCls(net)}">${signed(net)}</span>`, `${rows.length} strategies added up, ${real ? `${real} from real trades, the rest ` : ''}tested on saved prices`)
    + (traded.length > 1 ? item('Best', `${name(traded[0])} <span class="${signCls(traded[0].d.net)}">${signed(traded[0].d.net)}</span>`, traded[0].s.name) + item('Worst', `${name(traded.at(-1))} <span class="${signCls(traded.at(-1).d.net)}">${signed(traded.at(-1).d.net)}</span>`, traded.at(-1).s.name) : '');
}

const stratStat = (k, v, cls = '', sub = '') => figure({ label: k, value: v, tone: cls, caption: sub });
function testBlock(sid, t, live, width) {
  const { pts, n, net, wins, pf } = thirtyDays({ ...(live || {}), test30: t });
  const { real, practice } = accountResults(live), mine = real || practice, stat = stratStat;
  return `<div class="st-figs" title="Tested on saved prices${t.script ? ' with ' + esc(t.script) : ''}${t.riskPerTrade ? `, risking ${money(t.riskPerTrade, 0)} a trade` : ''}">
      ${stat('Last 30 days', signed(net), signCls(net), `${t.riskPerTrade ? `tested at ${money(t.riskPerTrade, 0)} a trade` : 'tested on saved prices'}${t.script ? ' with ' + esc(t.script) : ''}`)}
      ${stat('Trades', n, '', [n ? `${Math.round(100 * wins / n)}% won` : '', t.openTrades ? `${t.openTrades} still open` : ''].filter(Boolean).join(', '))}
      ${ddStat(stat, pts)}
      ${stat('Profit factor', pf, '', 'won divided by lost')}
      ${mine ? stat(real ? 'Your accounts' : 'Practice accounts', signed(mine.net), real ? signCls(mine.net) : '', `${mine.n} trade${mine.n === 1 ? '' : 's'}${real && practice ? `, practice ${signed(practice.net, 0)}` : ''}`) : stat('Your accounts', '-', '', 'no closed trades yet')}
    </div>
    ${n && net < 0 ? '<p class="fg-c">Losing over the last 30 days. You may want to switch it off for now.</p>' : ''}
    ${live?.closedEarly ? `<p class="fg-c">${live.closedEarly} account trade${live.closedEarly === 1 ? ' was' : 's were'} closed before the strategy’s own exit.</p>` : ''}
    <div class="tc-mount" data-tchart="${esc(sid)}"></div>`;
}

// Worst drop from a previous best inside the window, and how long it took to get back.
function ddStat(stat, pts) {
  const d = V.drawdownStats(pts);
  const sub = d.now < 0 ? `now ${money(d.now)} below its best` : d.longestDays >= 1 ? `longest ${Math.round(d.longestDays)} days to recover` : 'back at its best';
  return stat('Worst drop', d.max < 0 ? money(d.max) : '$0', '', sub);
}

function liveBlock(sid, p, width) {
  if (!p || !p.trades) return `<div class="perf-empty"><b>No closed trades yet</b><span class="muted small">Its profit and loss chart appears here after its first closed trade on a practice account.</span></div>`;
  const now = Date.now(), d30 = now - 30 * 864e5, first = Date.parse(p.first);
  const recent = p.points.filter(t => Date.parse(t.at) >= d30);
  const net30 = recent.reduce((a, t) => a + t.net, 0);
  const pf = p.grossLoss >= 1 ? (p.grossWin / p.grossLoss).toFixed(2) : p.grossWin > 0 ? 'No losses' : '—';   // a few cents of loss is not a profit factor
  const winRate = Math.round(100 * p.wins / p.trades);
  const stat = stratStat;
  const since = new Date(first).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  return `<p class="fg-c">Real trades on ${p.accounts} account${p.accounts === 1 ? '' : 's'} since ${esc(since)}.${esc(earlyNote(p))}</p>
    <div class="st-figs">
      ${stat('Last 30 days', money(net30), signCls(net30), `${recent.length} trade${recent.length === 1 ? '' : 's'}`)}
      ${stat('Since start', money(p.net), signCls(p.net), `${p.trades} trades`)}
      ${ddStat(stat, recent)}
      ${stat('Trades', p.trades, '', `${winRate}% won`)}
      ${stat('Profit factor', pf, '', p.grossLoss < 1 && p.wins < p.trades ? 'losses under $1' : 'won divided by lost')}
    </div>
    <div class="tc-mount" data-tchart="${esc(sid)}"></div>`;
}
// When the 30-day results were last worked out: the oldest test still on screen.
function perfAsOf() {
  const at = Object.values(PERF.data || {}).map(p => Date.parse(p?.test30?.at)).filter(Number.isFinite);
  if (!PERF.loaded || !at.length) return '';
  const mins = Math.round((Date.now() - Math.min(...at)) / 6e4);
  return mins < 1 ? 'Up to date' : `Tested ${mins < 60 ? mins + ' min' : Math.round(mins / 60) + 'h'} ago`;
}
const TCHART_FETCH = path => api(path);
// charts mount themselves wherever a page puts a [data-tchart] slot
new MutationObserver(() => {
  if (document.querySelector('[data-tchart]:not([data-mounted])')) TChart.mountAll(document, TCHART_FETCH);
  for (const el of document.querySelectorAll('[data-tchart-run]:not([data-mounted])')) {
    const d = TCHART_RUNS[el.dataset.tchartRun];
    if (d) TChart.render(el, 'run:' + el.dataset.tchartRun, d);
  }
})
  .observe(document.body, { childList: true, subtree: true });
function fillPerf(root = document) {
  const asof = $('#perf-asof'); if (asof && !asof.dataset.busy) asof.textContent = perfAsOf();
  for (const row of $$('[data-perf-row]', root)) row.closest('.st-row')?.classList.toggle('updating', !!PERF.data?.[row.dataset.perfRow]?.test30?.stale);
  const sum = $('#strat-sum'); if (sum) sum.innerHTML = stratSummaryHtml(OV.strategies);
  for (const box of $$('[data-perf]', root)) {
    // keep a chart that is already drawn: rebuilding it would lose the zoom and flicker
    const keep = box.querySelector('[data-tchart][data-mounted]');
    const typed = box.querySelector('[data-test-script]')?.value;
    box.innerHTML = perfBlock(box.dataset.perf, PERF.data?.[box.dataset.perf], PERF.loaded, box.clientWidth);
    const slot = box.querySelector('[data-tchart]');
    if (keep && slot) slot.replaceWith(keep);
    const script = typed && box.querySelector('[data-test-script]');
    if (script) { script.value = typed; script.closest('details').open = true; }
  }
  TChart.mountAll(root, TCHART_FETCH);
  for (const cells of $$('[data-perf-row]', root)) cells.innerHTML = perfRowHtml(cells.dataset.perfRow, PERF.data?.[cells.dataset.perfRow], PERF.loaded);
}
// redraw the charts at their new width when the window is resized
let perfResize = null;
window.addEventListener('resize', () => { clearTimeout(perfResize); perfResize = setTimeout(() => { if (PERF.loaded && $('[data-perf]')) fillPerf(document); }, 150); });

const isRunningStrategy = s => s.state === 'live' || s.state === 'paused';
const MARKET_NAMES = { 'NDX-USD-PERP': 'Nasdaq', 'SPX-USD-PERP': 'S&P 500', 'GC-PERP': 'Gold', 'BTC-PERP': 'Bitcoin' };
const marketName = sym => MARKET_NAMES[sym] || String(sym || '').replace(/-USD-PERP$|-PERP$/, '');
function stratGroups(ss, card) {
  const layout = esc(poolLayoutKey(OV.accounts));
  const on = ss.filter(isRunningStrategy), off = ss.filter(s => !isRunningStrategy(s));
  const table = (title, rows, cls, cols) => panel({ cls, attrs: `data-pool-layout="${layout}" aria-label="${title}"`, body: `<div class="st-list">
    <div class="rw st-cols st-head"><h2 class="pn-title">${title} <span class="fg-l">${rows.length}</span></h2>${cols ? '<span></span><span class="st-spark">30 days</span><span class="rw-n">Result</span><span class="rw-n st-wide">Trades</span><span class="rw-n st-wide">Won</span><span class="rw-n st-wide">Your accounts</span>' : ''}</div>
    ${rows.length ? rows.map(card).join('') : '<p class="fg-l">No strategy is running. Open one below and switch it on.</p>'}</div>` });
  return table('Running', on, '', true) + (off.length ? table('Not running', off, 'st-off', true) : '');
}

async function renderStrategies(m, signal) {
  if (viewState.sid !== undefined) return strategyEditor(m, signal);
  const ss = OV.strategies;
  const drafts = viewState.poolDrafts ||= {};
  const lang = { pine: 'Pine Script', ninjascript: 'NinjaScript', tradingview: 'Vela / TradingView alerts' };
  const steps = `<p>Paste a Pine Script and Autopilot runs it here on live Vest prices, the same way TradingView would. Nothing trades until step 4.</p><ol class="how-steps">
      <li><b>Paste your Pine Script.</b> Autopilot reads it the way TradingView does and says if anything cannot run here.</li>
      <li><b>Test it on history.</b> It runs over every price saved for that market: prices recorded while Autopilot runs, Vest’s history (filled in automatically in the background, about 75 days back) and any TradingView export you import. Try other bar sizes and inputs freely; nothing is changed until you save.</li>
      <li><b>Choose accounts, risk and stop.</b> Tick a practice account to start. Each trade can lose at most the amount shown for each account, and every position gets a stop: the script’s own, or one Autopilot places.</li>
      <li><b>Switch it on.</b> It first replays recent history so its indicators start where TradingView’s are, then acts on every new closed bar from live Vest prices.</li>
      <li><b>Watch it.</b> Live shows each bar it checked, what it did and why, and what each account did. Practice fills appear under Signals, and on your phone if alerts are on.</li>
    </ol>`;
  const pop = `<details class="strat-pop" data-strat-pop="new" ${viewState.stratPop ? 'open' : ''}><summary class="btn small primary" id="strat-pop-new">New strategy</summary><div class="strat-pop-body">
      <button type="button" id="new-pine"><b>Pine Script</b><span class="fg-c">Paste a TradingView script, runs here</span></button>
      <button type="button" id="new-ninja"><b>NinjaScript</b><span class="fg-c">Paste a NinjaTrader strategy, runs here</span></button>
      <button type="button" id="new-tv"><b>Vela or TradingView alerts</b><span class="fg-c">It runs there and sends its trades here</span></button></div></details>`;
  const focused = m.contains(document.activeElement) && document.activeElement.id;
  // The inside of a row is built when it is opened: most rows never are.
  const bodyHtml = s => { const errs = (s.analysis?.diagnostics || []).filter(d => d.severity === 'error').length;
    return `<div class="strat-perf" data-perf="${esc(s.id)}">${perfFailed ? '<div class="perf-empty muted small">Results unavailable</div>' : perfBlock(s.id, PERF.data?.[s.id], PERF.loaded)}</div>
      ${OV.manager?.enabled ? `<div class="rw st-line"><div class="rw-name"><b>Practice accounts only</b><span>${s.practiceOnly ? 'It never trades a real account' : 'Off: the account manager picks accounts and size'}</span></div>
        <input class="switch" type="checkbox" data-practice-only="${s.id}" aria-label="Practice accounts only" ${s.practiceOnly ? 'checked' : ''} ${OV.readOnly ? 'disabled' : ''}></div>
        <div class="rw st-line"><div class="rw-name"><b>Trade size</b><span>${s.sizePct ? `${esc(s.sizePct)}% on perps, full on futures` : 'The account manager’s normal size'}</span></div>
        <select data-size-pct="${s.id}" aria-label="Trade size" ${OV.readOnly ? 'disabled' : ''}>${[...new Set(['25', '50', '75', '100', s.sizePct || '100'])].sort((a, b) => a - b).map(v => `<option value="${esc(v)}" ${v === (s.sizePct || '100') ? 'selected' : ''}>${v === '100' ? 'Full' : `${esc(v)}%`}</option>`).join('')}</select></div>
        <details data-pool-lazy="${esc(s.id)}" ${viewState.openPools?.[s.id] ? 'open' : ''}><summary>Tradovate futures accounts, not run by the account manager</summary></details>` : strategyPoolForm(s, drafts[s.id])}
      <div class="strat-card-foot"><span class="fg-c">${s.language === 'tradingview' ? 'Runs in Vela or TradingView, trades through alerts' : errs ? `<span class="neg-v">${errs} problem${errs > 1 ? 's' : ''} in the script</span>` : `<span data-last-test="${esc(s.id)}">Loading last test…</span>`}</span>
        <span class="card-actions"><button type="button" class="btn small" data-open-strategy="${esc(s.id)}">Open strategy</button>
        ${s.language !== 'tradingview' && !errs ? `<button type="button" class="btn small" data-fulltest="${esc(s.id)}">Open tester</button>` : ''}
        <button type="button" class="btn small" data-dup="${esc(s.id)}">Duplicate</button>
        ${s.state === 'live' ? '' : `<button type="button" class="btn small danger" data-del="${esc(s.id)}">Delete</button>`}</span></div>`; };
  let perfFailed = false, lastTests = null;
  const on = ss.filter(isRunningStrategy).length;
  m.innerHTML = pageHead({ title: 'Strategies', state: ss.length ? `${on} running` : '', tone: on ? 'ok' : 'off', actions: pop }) + `<div class="pg-grid">${ss.length ? `
    <section class="pn st-sum" aria-label="Last 30 days"><div id="strat-sum">${stratSummaryHtml(ss)}</div>
      <div><span class="fg-l" id="perf-asof">${perfAsOf()}</span><button class="pn-link" id="perf-refresh" type="button" title="Test every strategy again on the latest 30 days">Update results</button></div></section>
    ${stratGroups(ss, s => { const st = strategyState(s); return `<details class="srow strat-card" data-sid="${esc(s.id)}" ${(viewState.openStrats ||= {})[s.id] ? 'open' : ''}>
      <summary class="rw click st-cols st-row"><span class="rw-name" title="${esc(s.name)}"><b>${esc(phoneName(s.name))}</b><span>${esc(marketName(s.symbol))} ${esc(s.timeframe)}m</span></span>
        <span class="st-state" title="${esc(st.text)}">${stateChip(s, s.warming)}</span>
        <span class="st-perf" data-perf-row="${esc(s.id)}">${perfRowHtml(s.id, PERF.data?.[s.id], PERF.loaded)}</span></summary>
      <div class="srow-body"></div></details>`; })}
    <details><summary>Guide</summary>${steps}</details>`
    : panel({ title: 'How it works', body: steps })}</div>`;
  const pops = $$('[data-strat-pop]', m);
  pops.forEach(d => d.addEventListener('toggle', () => {
    if (d.open) { viewState.stratPop = d.dataset.stratPop; pops.forEach(o => { if (o !== d) o.open = false; }); }
    else if (viewState.stratPop === d.dataset.stratPop) delete viewState.stratPop;
  }));
  const closePops = back => pops.forEach(d => { if (d.open) { if (back) $('summary', d).focus(); d.open = false; } });
  document.addEventListener('click', e => { if (!e.target.closest('[data-strat-pop]')) closePops(!e.target.closest('a, button, input, select, textarea, summary')); }, { signal });
  m.addEventListener('keydown', e => { if (e.key === 'Escape' && viewState.stratPop) closePops(true); }, { signal });
  if (focused) document.getElementById(focused)?.focus({ preventScroll: true });
  const wireBody = root => {
  $$('[data-risk-account]', root).forEach(sel => {
    const box = sel.closest('.pool-risk');
    const show = () => { $('[data-risk-label]', box).innerHTML = riskLabel(box.dataset.usable, 6 - Number(sel.value)); };
    sel.addEventListener('click', e => e.stopPropagation());
    sel.addEventListener('input', e => { e.stopPropagation(); show(); });
    sel.addEventListener('change', run(async e => {
      e.stopPropagation();
      const a = OV.accounts.find(row => row.id === sel.dataset.riskAccount);
      if (!a || sel.value === sel.dataset.riskInitial) return;
      const n = String(6 - Number(sel.value));
      await api('/api/accounts', { body: { id: a.id, environment: a.environment, policy: { risk_trades: n } } });
      sel.dataset.riskInitial = sel.value;
      toast(`${shortLabel(a)}: each trade can now lose ${(RISK_SHARES.find(([v]) => v === n) || [, `1/${n} of the allowance`])[1].toLowerCase()}.`);
      await poll({ force: true });
    }));
  });
  $$('[data-pool-form]', root).forEach(form => {
    const s = ss.find(row => row.id === form.dataset.poolForm);
    const savedStrategy = () => OV.strategies.find(row => row.id === s.id) || s;
    const submit = $('[type=submit]', form);
    const sample = $('[data-pool-sample]', form);
    let sampleOrder = null;
    let saving = false;
    const updatePreview = () => {
      const saved = savedStrategy();
      const { assignmentChanges, ...draft } = drafts[s.id] || {};
      const current = { ...saved, ...draft, assignments: { ...saved.assignments, ...assignmentChanges } };
      const shared = current.allocation === 'shared';
      $('[data-rotation-share]', form).hidden = current.allocation !== 'rotation';
      $('[data-shared-share]', form).hidden = !shared;
      const active = OV.accounts.filter(poolMember);
      const assigned = active.filter(a => current.assignments[a.id]);
      const available = assigned.filter(a => poolAccountStatus(a, shared).ready);
      const linkedCount = OV.accounts.filter(a => current.assignments[a.id]).length;
      $('[data-pool-count]', form).textContent = `${linkedCount} linked, ${available.length} available`;
      for (const row of $$('[data-pool-account]', form)) {
        const a = OV.accounts.find(a => a.id === row.dataset.poolAccount);
        row.hidden = !a;
        if (!a) continue;
        const box = $('input', row);
        box.checked = Boolean(current.assignments[a.id]);
        const status = poolAccountStatus(a, shared);
        const badge = $('[data-pool-status]', row);
        badge.className = `tag status ${status.tone}`;
        badge.textContent = status.label;
        badge.title = status.detail || '';
        const other = OV.strategies.filter(peer => peer.id !== s.id && peer.assignments?.[a.id]);
        $('[data-pool-links]', row).textContent = other.length ? `Also used by ${other.length} other strateg${other.length === 1 ? 'y' : 'ies'}` : '';
        $('[data-pool-links]', row).title = other.map(peer => peer.name).join('\n');
      }
      $('[data-pool-preview]', form).hidden = !shared;
      if (shared) $('[data-pool-split]', form).innerHTML = allocationPreview(current, active, OV.strategies);
      sample.disabled = !available.length || !assigned.length || (shared && !sharedPoolShare(current, assigned, OV.strategies).limit);
      const picked = available.slice().sort((a, b) => (sampleOrder?.get(a.id) ?? Infinity) - (sampleOrder?.get(b.id) ?? Infinity))
        .slice(0, shared ? sharedPoolShare(current, assigned, OV.strategies).limit : 0);
      $('[data-pool-draw]', form).textContent = sampleOrder && picked.length ? picked.map(shortLabel).join(', ') : '';
      submit.disabled = saving || !drafts[s.id];
      $('[data-pool-reset]', form).hidden = !drafts[s.id];
      $('[data-pool-unsaved]', form).textContent = saving ? 'Saving…' : drafts[s.id] ? 'Unsaved changes' : '';
      return available;
    };
    form.addEventListener('input', () => {
      if (saving) return;
      const saved = savedStrategy();
      const assignmentChanges = Object.fromEntries($$('[data-pool-account]:not([hidden])', form).flatMap(row => {
        const aid = row.dataset.poolAccount;
        const checked = $('input', row).checked;
        return checked === Boolean(saved.assignments?.[aid]) ? [] : [[aid, checked]];
      }));
      const changes = { allocation: form.elements.allocation.value,
        allocationPercent: form.elements.allocationPercent.value || null,
        sharedAllocationPercent: form.elements.sharedAllocationPercent.value || null };
      if (Object.keys(assignmentChanges).length || Object.entries(changes).some(([k, v]) => String(v ?? '') !== String(saved[k] ?? ''))) {
        drafts[s.id] = { ...changes, assignmentChanges };
      } else delete drafts[s.id];
      sampleOrder = null;
      updatePreview();
    });
    $('[data-pool-reset]', form).onclick = () => {
      if (saving) return;
      delete drafts[s.id];
      const saved = savedStrategy();
      for (const key of ['allocation', 'allocationPercent', 'sharedAllocationPercent']) form.elements[key].value = saved[key] ?? '';
      sampleOrder = null;
      updatePreview();
    };
    sample.onclick = () => {
      const accounts = updatePreview().map(a => a.id);
      for (let i = accounts.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [accounts[i], accounts[j]] = [accounts[j], accounts[i]];
      }
      sampleOrder = new Map(accounts.map((id, rank) => [id, rank]));
      updatePreview();
    };
    form.addEventListener('allocation-refresh', updatePreview);
    form.onsubmit = run(async e => {
      e.preventDefault();
      if (saving || !drafts[s.id]) return;
      const submitted = drafts[s.id];
      const controls = $$('input:not(:disabled), select:not(:disabled)', form);
      controls.forEach(el => el.disabled = true);
      saving = true;
      updatePreview();
      try {
        const saved = await api('/api/strategies', { body: { id: s.id, ...submitted } });
        const current = savedStrategy();
        for (const key of ['allocation', 'allocationPercent', 'sharedAllocationPercent', 'assignments']) current[key] = saved[key];
        delete drafts[s.id];
        toast('Account pool saved.');
      } finally {
        saving = false;
        controls.forEach(el => el.disabled = false);
        $$('[data-pool-form]').forEach(f => f.dispatchEvent(new Event('allocation-refresh')));
      }
    });
    updatePreview();
  });
  $$('[data-fulltest]', root).forEach(b => b.onclick = () => { viewState = { sid: b.dataset.fulltest, section: 'test', testPeriod: 'all' }; render(); });
  $$('[data-practice-only]', root).forEach(c => c.onchange = run(async () => {
    await api('/api/strategies', { body: { id: c.dataset.practiceOnly, practiceOnly: c.checked } });
    toast(c.checked ? 'Practice accounts only.' : 'Trades real accounts through the account manager.'); await poll(); if (!signal.aborted) render();
  }));
  $$('[data-size-pct]', root).forEach(c => c.onchange = run(async () => {
    await api('/api/strategies', { body: { id: c.dataset.sizePct, sizePct: c.value } });
    toast(c.value === '100' ? 'Full size.' : `${c.value}% of normal size.`); await poll(); if (!signal.aborted) render();
  }));
  $$('[data-dup]', root).forEach(b => b.onclick = run(async () => { const c = await api(`/api/strategies/${b.dataset.dup}/duplicate`, { body: {} }); toast(`Made “${c.name}”. It is switched off.`); await poll(); if (!signal.aborted) render(); }));
  $$('[data-del]', root).forEach(b => b.onclick = run(async () => { const s = ss.find(x => x.id === b.dataset.del); if (!(await ask(`Delete “${s?.name}”? Its tests are kept; the strategy and its versions are removed from this list.`))) return; await api(`/api/strategies/${b.dataset.del}`, { method: 'DELETE' }); await poll(); if (!signal.aborted) render(); }));
  $$('[data-open-strategy]', root).forEach(b => b.onclick = e => { e.preventDefault(); openStrategy(b.dataset.openStrategy); });
  };
  const fillPool = d => {
    if (!d.open || $('[data-pool-form]', d)) return;
    const s = OV.strategies.find(x => x.id === d.dataset.poolLazy);
    if (!s) return;
    const box = document.createElement('div');
    box.innerHTML = strategyPoolForm(s, drafts[s.id]);
    d.append(box); wireBody(box);
  };
  const fillBody = d => {
    const box = $('.srow-body', d), s = OV.strategies.find(x => x.id === d.dataset.sid);
    if (box.childElementCount || !s) return;
    box.innerHTML = bodyHtml(s);
    wireBody(box);
    $$('[data-pool-lazy]', box).forEach(p => { fillPool(p); p.addEventListener('toggle', () => { (viewState.openPools ||= {})[s.id] = p.open; fillPool(p); }); });
    const label = $('[data-last-test]', box);
    if (label) (lastTests ||= api('/api/runs', { signal })).then(runs => {
      const r = runs.find(x => x.strategy === s.id);
      label.innerHTML = r ? `Last test ${when(r.created)}: ${r.overall.trades} trade${r.overall.trades === 1 ? '' : 's'}, <span class="txt">${money(r.overall.net)}</span> over ${esc(runSpan(r))}` : 'Not tested yet';
    }).catch(() => { lastTests = null; if (!signal.aborted) label.textContent = 'Last test unavailable'; });
  };
  $$('details.srow', m).forEach(d => {
    if (d.open) fillBody(d);
    d.addEventListener('toggle', () => { (viewState.openStrats ||= {})[d.dataset.sid] = d.open; if (d.open) { fillBody(d); if (!perfFailed) fillPerf(d); } });
  });
  $('#new-pine').onclick = () => { viewState = { sid: null, language: 'pine' }; render(); };
  $('#new-ninja').onclick = () => { viewState = { sid: null, language: 'ninjascript' }; render(); };
  $('#new-tv').onclick = () => { viewState = { sid: null, language: 'tradingview' }; render(); };
  if ($('details.srow[open]', m)) fillPerf(m);
  const refreshBtn = $('#perf-refresh');
  if (refreshBtn) refreshBtn.onclick = run(async () => {
    const asof = $('#perf-asof');
    refreshBtn.disabled = true; asof.dataset.busy = '1';
    try {
      const { queued } = await api('/api/performance/refresh', { body: {} });
      // the tests run one at a time in the background; check every few seconds and redraw as each lands
      for (let i = 0; i < 120 && !signal.aborted; i++) {
        PERF.data = await api('/api/performance', { signal }); PERF.loaded = true;
        const left = Object.values(PERF.data).filter(p => p?.test30?.stale).length;
        fillPerf(m);
        if (!left) break;
        asof.textContent = `Testing ${queued - left + 1} of ${queued}…`;
        await new Promise(r => setTimeout(r, 3000));
      }
      if (!signal.aborted) toast('30-day results updated.');
    } finally { refreshBtn.disabled = false; delete asof.dataset.busy; fillPerf(m); }
  });
  if (!m.dataset.testScriptWired) m.dataset.testScriptWired = '1', m.addEventListener('click', run(async e => {
    const b = e.target.closest('[data-test-script-save]');
    if (!b) return;
    const sid = b.dataset.testScriptSave;
    const source = m.querySelector(`[data-test-script="${sid}"]`)?.value || '';
    await api(`/api/strategies/${sid}/test-script`, { body: { source } });
    toast('Testing the last 30 days. The result shows here in a minute or two.');
  }));
  api('/api/performance', { signal }).then(d => { if (signal.aborted) return; PERF.data = d; PERF.loaded = true; perfFailed = false; fillPerf(m); })
    .catch(() => { if (signal.aborted) return; perfFailed = true; $$('[data-perf]', m).forEach(box => { box.innerHTML = '<div class="perf-empty muted small">Results unavailable</div>'; }); });
}

const poolMember = a => a.enabled !== false && (a.status || 'active') === 'active' && !isFinished(a);
function poolLayoutKey(accounts) {
  return JSON.stringify(accounts.map(a => [a.id, shortLabel(a), a.vestStep, isFinished(a)]));
}

function poolAccountStatus(a, shared) {
  const status = a.accountStatus || {};
  const { reason, nextAction } = status;
  const detail = [reason, nextAction].filter(Boolean).join(' ');
  if (!poolMember(a)) return { label: status.label || 'Unavailable', tone: status.tone || 'off', detail };
  if (status.tone === 'bad') return { label: status.label, tone: status.tone, detail };
  if (a.poolBusy && (shared || OV.onePositionPerAccount)) return { label: 'Position open', tone: 'warn', detail: 'This account already has a position or a pending entry, so it sits out new entries until that clears.' };
  if (isReal(a) && !a.live) {
    if (status.label === 'Connected') return { label: isMfp(a) ? 'Not armed' : 'Manual only', tone: 'info', detail: isMfp(a) ? 'Arm it on the Accounts page to let this strategy trade it.' : detail };
    return { label: status.label || 'Disarmed', tone: status.tone || 'warn', detail };
  }
  if (status.tone === 'warn' || a.liveBlocked) return { label: status.label || 'Blocked', tone: 'warn', detail: detail || a.liveBlocked };
  const room = noRoom(a);
  if (room) return { label: room.label, tone: room.tone, detail: room.detail };
  if (num(a.waterfall?.free) !== null && num(a.waterfall.free) <= 0) return { label: 'No room today', tone: 'warn', detail: 'No room for a new entry under the account limits.' };
  if (OV.entriesPaused) return { label: 'Entries paused', tone: 'warn', detail: 'New entries are paused for all accounts.' };
  if (a.environment === 'paper') return { label: 'Practice ready', tone: 'info', detail, ready: true };
  if (status.label === 'Live' && !OV.readOnly) return { label: 'Live ready', tone: 'ok', detail, ready: true };
  return { label: status.label || 'Waiting', tone: status.tone || 'off', detail };
}

// Plain-language stage for an account: "Funded", "Evaluation, step 1 of 2", "Practice".
function accountStage(a) {
  if (a.environment === 'paper') return 'Practice';
  if (isTdv(a)) return `Tradovate${a.connection?.route === 'crosstrade' ? ' via CrossTrade' : ''}${a.connection?.env === 'live' ? ' (live)' : ''}${a.connection?.connectionLabel && a.connection?.route !== 'crosstrade' ? ', ' + a.connection.connectionLabel : ''}`;
  if (isMfp(a)) return `MyFundedPerps ${a.kind === 'funded' ? 'funded' : 'evaluation'}${a.mfpEnv === 'live' ? '' : ' (sandbox)'}`;
  if (a.kind === 'funded') return 'Funded';
  const step = num(a.vestStep), total = num(a.vestStepsTotal);
  if (step && total && step <= total) return `Evaluation, step ${step} of ${total}`;
  return a.kind === 'evaluation' ? 'Evaluation' : 'Vest';
}

const RISK_SHARES = [['1', 'All of the allowance'], ['2', 'Half the allowance'], ['3', 'A third'], ['4', 'A quarter'], ['5', 'A fifth']];

// What one trade on this account can lose, with the account's own "each trade can lose"
// setting next to it. Changing it saves the account setting (same as the Accounts page).
function poolRiskHtml(a) {
  if (!isReal(a) || isFinished(a)) return '';
  // One account setting, so it is changed in one place (the account's Settings), not once per strategy.
  const r = tradeRisk(a);
  if (r?.by === 'manager') return `<span class="pool-risk" title="${esc(r.why)}. Set on the Manager page.">Up to <b class="num">${money(r.risk)}</b> a trade</span>`;
  const n = Math.min(5, Math.max(1, Number(num(a.policy?.risk_trades) || 3) || 3));
  const amount = r && r.usable != null ? Number(r.usable) / n : null;
  return amount == null ? '' : `<span class="pool-risk" title="Change it in this account's Settings on the Accounts page">Up to <b class="num">${money(amount)}</b> a trade</span>`;
}

// "Half the allowance, up to $140 a trade" for a risk_trades value n (1 = all of it).
function riskLabel(usable, n) {
  const share = { 1: 'all', 2: 'half', 3: 'a third', 4: 'a quarter', 5: 'a fifth' }[n] || `1/${n}`;
  const amount = usable == null || usable === '' ? null : Number(usable) / n;
  return `Each trade can lose <b>${esc(share)}</b> of the day's allowance${amount == null ? '' : `<br><span class="risk-dollars">up to <b>${money(amount)}</b> per trade</span>`}`;
}

function poolGroups(accounts) {
  return [['Vest funded', accounts.filter(a => a.environment === 'vest' && a.kind === 'funded')],
          ['Vest evaluations', accounts.filter(a => a.environment === 'vest' && a.kind !== 'funded')],
          ['MyFundedPerps funded', accounts.filter(a => isMfp(a) && a.kind === 'funded')],
          ['MyFundedPerps evaluations', accounts.filter(a => isMfp(a) && a.kind !== 'funded')],
          ['Tradovate funded', accounts.filter(a => isTdv(a) && a.kind === 'funded')],
          ['Tradovate evaluations', accounts.filter(a => isTdv(a) && a.kind !== 'funded')],
          ['Practice', accounts.filter(a => a.environment === 'paper')]].filter(([, rows]) => rows.length);
}

function strategyPoolForm(s, draft) {
  const values = { ...s, ...draft };
  const accounts = OV.accounts.filter(a => !isFinished(a) || s.assignments?.[a.id]);
  const allMode = s.allocation === 'manual' ? 'manual' : 'all';
  const modes = [[allMode, 'All linked accounts'], ['shared', 'Shared pool (random)'], ['best', 'One account with the most room'],
    ['rotation', 'Rotate among linked accounts']];
  return `<form class="strategy-pool-form" data-pool-form="${esc(s.id)}">
    <div class="strategy-pool-head"><b>Linked accounts</b><span class="muted small" data-pool-count></span></div>
    <div class="pool-accounts">${poolGroups(accounts).map(([title, rows]) => `<div class="pool-group-head">${brokerBadge(brokerOf(rows[0]), false)}${title}</div>${rows.map(a => `<label class="pool-account ${a.kind === 'funded' ? 'funded' : ''} ${noRoom(a) ? 'resting' : ''}" data-pool-account="${esc(a.id)}">
      <input type="checkbox" aria-label="Use ${acctName(a)} for ${esc(s.name)}" ${isFinished(a) ? 'disabled' : ''}>
      <span class="pool-account-name"><b>${acctName(a)}</b><small class="muted">${esc(accountStage(a))}</small><small class="muted" data-pool-links></small></span>
      <span class="tag status" data-pool-status></span>
      ${poolRiskHtml(a)}</label>`).join('')}`).join('') || '<p class="muted small">No accounts to link. Connect Vest, MyFundedPerps or Tradovate on the Accounts page.</p>'}</div>
    <div class="allocation-controls">
      <label>Accounts per entry<select name="allocation">${modes.map(([key, label]) => `<option value="${key}" ${values.allocation === key ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
      <label data-rotation-share hidden>Percentage per entry<input type="number" name="allocationPercent" min="1" max="100" step="1" value="${esc(values.allocationPercent ?? '')}" placeholder="One account when blank"></label>
      <label data-shared-share hidden>Share of the full pool (%)<input type="number" name="sharedAllocationPercent" min="1" max="100" step="1" value="${esc(values.sharedAllocationPercent ?? '')}" placeholder="Auto split"></label>
    </div>
    <div data-pool-preview class="allocation-preview" hidden>
      <div data-pool-split></div>
      <div class="pool-sample"><button type="button" class="btn small" data-pool-sample>Try a random draw</button><span class="small muted">Preview only. Each real entry checks again.</span></div>
      <div class="small pool-draw" data-pool-draw aria-live="polite"></div>
    </div>
    <div class="pool-save"><span class="muted small" data-pool-unsaved role="status"></span><button class="btn small" type="button" data-pool-reset hidden>Reset</button><button class="btn small primary" type="submit" disabled>Save pool</button></div>
  </form>`;
}

function sharedPoolShare(strategy, members, strategies) {
  const override = s => s.allocation === 'shared' ? Math.max(0, Math.min(100, Number(s.sharedAllocationPercent) || 0)) : 0;
  const peers = strategies.filter(s => s.id !== strategy.id && s.state === 'live' && members.some(a => s.assignments?.[a.id]));
  const explicit = override(strategy);
  const remaining = Math.max(0, 100 - peers.reduce((total, peer) => total + override(peer), 0));
  const count = 1 + peers.filter(peer => !override(peer)).length;
  const pct = explicit || remaining / count;
  const limit = pct > 0 && members.length ? Math.max(1, Math.floor(members.length * (explicit || remaining) / (100 * (explicit ? 1 : count)))) : 0;
  return { pct, limit, explicit, peers };
}

function allocationPreview(current, accounts, strategies) {
  const poolFor = s => accounts.filter(a => s.assignments?.[a.id]);
  const pool = poolFor(current);
  if (!pool.length) return '<p class="muted small">Check an active account above to see the split.</p>';
  const live = [...strategies.filter(s => s.id !== current.id), { ...current, state: 'live' }];
  const { peers } = sharedPoolShare(current, pool, live);
  const card = s => {
    if (s.allocation !== 'shared') return `<div class="pool-strategy"><b>${esc(s.name)}</b><span>Uses a separate selection rule</span></div>`;
    const members = poolFor(s);
    const { pct, limit, explicit } = sharedPoolShare(s, members, live);
    return `<div class="pool-strategy"><b>${esc(s.name)}</b><strong>Up to ${limit} of ${members.length}</strong><span>${fmt(pct, Number.isInteger(pct) ? 0 : 1)}% ${explicit ? 'custom' : 'auto'}, random pick</span><meter min="0" max="100" value="${pct}" aria-label="${esc(s.name)} pool share"></meter></div>`;
  };
  return `<div class="pool-strategies">${card(current)}${peers.map(card).join('')}</div>
    <p class="muted small">Blank shares split the remaining percentage among live strategies that share accounts. Autopilot calculates the limit from the full pool, then skips accounts in use and checks risk. A positive share can pick at least one when an account is available.</p>`;
}

async function strategyEditor(m, signal) {
  m.innerHTML = '<p class="muted" role="status">Opening strategy…</p>';
  const [s, inst] = await Promise.all([viewState.sid ? api(`/api/strategies/${viewState.sid}`, { signal }) : {
    language: viewState.language, name: '', source: '', symbol: 'NDX-USD-PERP', timeframe: 5, allocation: 'all', assignments: {},
    risk: {}, management: {}, params: {}, state: 'off', analysis: null }, api('/api/instruments', { signal }).catch(() => [])]);
  if (signal.aborted) return;
  // Passed/failed accounts cannot trade, so they are not offered (one already ticked stays
  // listed so it can be unticked).
  const accts = OV.accounts.filter(a => !isFinished(a) || s.assignments?.[a.id]);
  const finishedHidden = OV.accounts.length - accts.length;
  const tv = s.language === 'tradingview';
  const mg = s.management || {};
  const rk = s.risk || {};
  const markets = inst.length ? inst.map(i => i.symbol) : ['NDX-USD-PERP', 'SPX-USD-PERP', 'GC-PERP'];
  if (s.symbol && !markets.includes(s.symbol)) markets.unshift(s.symbol);
  // Plain sections instead of numbered steps. Live is where a running strategy opens.
  const sections = s.id ? (tv ? [['live', 'Live'], ['connect', 'Connect alerts'], ['settings', 'Settings']]
    : [['live', 'Live'], ['test', 'Test on history'], ['script', 'Script & versions'], ['settings', 'Accounts & risk']])
    : (tv ? [['script', 'Name & market'], ['connect', 'Connect alerts'], ['settings', 'Accounts & risk']] : [['script', 'Paste the script']]);
  const first = viewState.section && sections.some(x => x[0] === viewState.section) ? viewState.section
    : !s.id ? 'script' : s.state === 'live' ? 'live' : tv ? 'connect' : 'test';
  const langName = { pine: 'Pine Script', ninjascript: 'NinjaScript', tradingview: 'Vela / TradingView alerts' }[s.language];
  m.innerHTML = `<div class="strategy-editor">
  <header class="pg-head"><div class="pg-title"><h1>${esc(s.name || 'New strategy')}</h1>${s.id ? `<span id="strat-chip">${stateChip(s, OV.strategies.find(x => x.id === s.id)?.warming)}</span>` : ''}
      <span class="fg-c">${s.language === 'pine' ? '' : `${esc(langName)}, `}${esc(marketName(s.symbol))} ${esc(s.timeframe)}m${s.id ? `, version ${s.revision}` : ''}</span></div>
    <div class="pg-actions"><button type="button" class="btn small" id="back">All strategies</button>${!s.id ? '' : s.state === 'live' ? '<button type="button" class="btn small" id="off">Switch off</button>'
      : `<button type="button" class="btn small primary" id="on" ${readiness(s, accts, tv).some(c => !c.ok) ? 'disabled' : ''}>Switch on</button>`}</div></header>
  <div class="strat-layout"><nav class="strat-nav" aria-label="Strategy sections">${sections.map(([k, t]) =>
    `<button type="button" data-section="${k}" aria-current="${k === first ? 'page' : 'false'}">${t}</button>`).join('')}</nav>
  ${s.id && s.state !== 'live' ? readinessHtml(readiness(s, accts, tv)) : ''}
  <div class="strat-body">
  ${s.id ? `<section data-pane="live" hidden><div id="live-body" class="pg-grid"><p class="muted">Loading…</p></div></section>` : ''}
  <form id="sform">
    <section data-pane="0">
      <div class="pg-grid">
      ${tv && !s.id ? panel({ title: 'Connect Vela in three steps', body: `<ol class="how-steps"><li><b>Test delivery now.</b> Open Connect alerts and use the capture-only URL. No strategy save is needed.</li><li><b>Save the routing setup.</b> Choose a name, Vest market, accounts and risk settings here. Saving creates the ID for your webhook messages.</li><li><b>Capture your calculated exits, then try practice trading.</b> Vela can send your script’s stop and target through plot placeholders. Verify the actual received numbers before switching on.</li></ol><details><summary>How closes and opposite entries are handled</summary><p>A close received while flat does nothing. Stale closes and mismatched supplied trade references are ignored/rejected. A missing reference cannot prove trade identity. Live opposite entries are checked for conflicts; automatic live reversal is not provided.</p></details><div><button type="button" class="btn small" data-section="connect">Connect alerts</button></div>` }) : ''}
      ${panel({ title: 'Name and market', cls: s.id && !tv ? 'w6' : '', link: s.id && !tv ? '<button class="pn-link">Save changes</button>' : '', body: `<div class="st-rows">${stratField('Name', 'From the script if left blank', `<input type="text" name="name" value="${esc(s.name)}" placeholder="from the script" aria-label="Name">`)
        + stratField('Vest market', 'The prices it reads and trades', `<select name="symbol" aria-label="Vest market">${markets.map(x => `<option ${s.symbol === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>`)
        + stratField('Bar size', 'As on the TradingView chart', `<select name="timeframe" aria-label="Bar size">${[1, 2, 3, 5, 10, 15, 20, 30, 45, 60, 120, 240].map(x => `<option value="${x}" ${Number(s.timeframe) === x ? 'selected' : ''}>${x} min</option>`).join('')}</select>`)
        + (tv ? '' : stratField('Load from my files', 'Replaces the script', '<select id="repo" aria-label="Load from my files"><option value="">Choose a script…</option></select>'))}</div>` })}
      ${tv ? '' : s.id ? `${panel({ title: 'What the script does', cls: 'w6', body: `<div id="analysis">${analysisHtml(s.analysis, s)}</div>` })}
        <details class="pn script-edit" id="script-edit" ${viewState.editScript ? 'open' : ''}><summary>Edit the script <span class="fg-l">${(s.source || '').split('\n').length} lines</span></summary>
          <textarea class="code" name="source" spellcheck="false" aria-label="Script">${esc(s.source)}</textarea>
          <div class="row"><button class="btn small" id="save-script">Save as version ${s.revision + 1}</button><span class="fg-c" id="check-state">Checked as you type. Version ${s.revision} is kept.</span></div>
        </details>
        ${panel({ title: 'Versions', body: '<div class="st-rows" id="versions"><p class="fg-l">Loading…</p></div>' })}`
      : panel({ title: 'Script', body: `<textarea class="code" name="source" spellcheck="false" aria-label="Script" placeholder="${s.language === 'pine' ? '//@version=6\nstrategy(&quot;My strategy&quot;)…' : 'public class MyStrategy : Strategy { … }'}">${esc(s.source)}</textarea>
        <p class="fg-c">Paste the whole script. It is checked as you paste.</p>
        <div id="analysis">${s.analysis ? analysisHtml(s.analysis, s) : ''}</div>
        <div class="row"><button class="btn small primary" id="save-new" ${s.analysis?.ok ? '' : 'disabled'}>Save and test it</button>
          <span class="fg-c">Nothing trades until you switch it on.</span></div>` })}
      ${tv ? '<div class="row"><button class="btn small">Save</button></div>' : ''}</div>
    </section>
    <section data-pane="1" hidden>
      <div class="pg-grid">${panel({ title: `Accounts that trade it ${stratTip(`On means the account takes this strategy’s entries. To change how entries are split between them, use Account pool on the Strategies page.${finishedHidden ? ` ${finishedHidden} finished account${finishedHidden === 1 ? ' is' : 's are'} not shown; they cannot trade.` : ''}`)}`, cls: 'w6',
        link: '<span class="fg-l">Next trade risks</span>', body: `${accts.length ? `<div class="st-rows">${accts.map(a => stratField(`${brokerBadge(brokerOf(a))}${acctName(a)}`,
          a.environment === 'paper' ? 'Practice, pretend money' : a.live ? 'Armed, orders are placed for you' : isReal(a) && a.environment !== 'vest' ? 'Not armed, nothing is sent' : 'Plans for you to place',
          `<div class="rw-n risk-cell" data-risk-acct="${esc(a.id)}">${tradeRiskHtml(a, rk)}</div><input class="switch" type="checkbox" data-assign="${esc(a.id)}" ${s.assignments?.[a.id] ? 'checked' : ''} aria-label="${esc(acctName(a))} trades it">`)).join('')}</div>`
      : `<div class="empty account-required"><b>No account can trade this yet.</b><span>Add a practice account, or connect Vest for a real one.</span><button type="button" class="btn small" data-open-accounts>Go to accounts</button></div>`}
      <h2 class="pn-title">New accounts join by themselves ${stratTip('Set once. Every Vest or MyFundedPerps account you add later is switched on above by itself. Switch one off and it stays off.')}</h2>
      <div class="st-rows">${[['evaluation', 'Evaluations'], ['funded', 'Funded'], ['instant', 'Vest instant']]
          .map(([k, t]) => stratField(t, '', `<input class="switch" type="checkbox" data-autojoin="${k}" ${(s.autoAssign || []).includes(k) ? 'checked' : ''} aria-label="${t} join automatically">`)).join('')}</div>` })}
      ${panel({ title: `Next trade risks ${stratTip('These are planned risk caps. Autopilot sizes the entry using the stop and estimated trading costs, then checks the account’s remaining room.')}`, cls: 'w6', body: `<div class="st-rows">
        ${stratChoice('riskmode', 'account', !rk.trade_risk, 'Each account’s own share', 'Recommended. A bigger account takes bigger trades')}
        ${stratChoice('riskmode', 'fixed', !!rk.trade_risk, 'No more than a set amount', 'Never more than the account’s own share', `<input type="number" step="1" min="1" class="inline-num" name="risk.trade_risk" value="${esc(rk.trade_risk ?? '')}" placeholder="50" aria-label="Dollars a trade"><span class="fg-l">dollars</span>`)}</div>
        <h2 class="pn-title">Stop loss when an entry has none</h2><p class="fg-c" id="stop-facts">${stopFactsHtml(s, tv)}</p>
        <div class="st-rows">${stratChoice('stopmode', 'auto', !mg.fallbackStopPoints, 'Autopilot places one', 'Recommended. At the amount above, 5% away at most', stratTip('It trades the script’s own size and puts the stop where a loss equals the amount set above, never more than 5% from the entry.'))}
        ${stratChoice('stopmode', 'points', !!mg.fallbackStopPoints, 'A fixed distance', 'The size is worked out from it', `<input type="number" step="0.25" min="0" class="inline-num" name="mg.fallbackStopPoints" value="${esc(mg.fallbackStopPoints ?? '')}" placeholder="20" aria-label="Points from the entry"><span class="fg-l">points</span>`)}</div>` })}
      <details class="pn more-rules" ${viewState.moreRules ? 'open' : ''}><summary>More rules <span class="fg-l">optional: breakeven, trailing, time exits, limits</span></summary>
        <p class="fg-c">Stops only ever move in your favour and are checked on every Vest trade, not once per bar. Leave a box empty to switch that rule off.</p>
        <div class="form">
          <label class="f"><span class="f-head">Move stop to breakeven after (R) ${V.help('breakeven')}</span><input type="number" step="0.1" name="mg.breakevenR" value="${esc(mg.breakevenR ?? '')}" placeholder="off"></label>
          <label class="f">Breakeven covers fees<select name="mg.breakevenFees"><option value="true" ${mg.breakevenFees !== false ? 'selected' : ''}>Yes</option><option value="false" ${mg.breakevenFees === false ? 'selected' : ''}>No, exact entry</option></select></label>
          ${!tv ? `<label class="f">Follow the script's Vest stop updates<select name="mg.followScriptStop"><option value="false" ${!mg.followScriptStop ? 'selected' : ''}>Off</option><option value="true" ${mg.followScriptStop ? 'selected' : ''}>Tighten only</option></select></label>` : ''}
          <label class="f"><span class="f-head">Trailing stop ${V.help('trail')}</span><select name="mg.trail">${[['none', 'Off'], ['points', 'Fixed points behind best price'], ['atr', 'ATR multiple behind best price']].map(([v, t]) => `<option value="${v}" ${(mg.trail || 'none') === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
          <label class="f">Trail distance (points or ATR ×)<input type="number" step="0.1" name="mg.trailValue" value="${esc(mg.trailValue ?? '')}"></label>
          <label class="f">Start trailing after (R)<input type="number" step="0.1" name="mg.trailActivationR" value="${esc(mg.trailActivationR ?? '1')}"></label>
          <label class="f">Target if the signal has none (R)<input type="number" step="0.1" name="mg.fallbackTargetR" value="${esc(mg.fallbackTargetR ?? '')}" placeholder="no target"></label>
          <label class="f">Close after (minutes)<input type="number" step="1" name="mg.maxHoldMinutes" value="${esc(mg.maxHoldMinutes ?? '')}" placeholder="no limit"></label>
          <label class="f">Close everything daily at (New York)<input type="text" name="mg.flatAt" value="${esc(mg.flatAt ?? '')}" placeholder="e.g. 16:55"></label>
          <label class="f">Size when the script sends no stop<input type="number" step="any" min="0" name="mg.noStopQty" value="${esc(mg.noStopQty ?? '')}" placeholder="the script’s own size"></label>
          <label class="f">Minimum reward:risk<input type="number" step="0.1" name="risk.min_rr" value="${esc(rk.min_rr ?? '')}" placeholder="none"></label>
          <label class="f">Max entries per day (each account)<input type="number" step="1" name="risk.maxEntriesPerSession" value="${esc(rk.maxEntriesPerSession ?? '')}" placeholder="no limit"></label>
        </div>
      </details>
      <div class="row"><button class="btn small">Save</button>
        ${s.id ? '<span class="spacer"></span><button type="button" class="btn small danger" id="sdel">Delete strategy</button>' : ''}</div></div>
    </section>
    <section data-pane="2" hidden></section>
    <section data-pane="3" hidden id="pane3"></section>
  </form></div></div></div>`;

  // Which panes make up each section: Settings is accounts, risk, stops and exits in one form.
  const PANES = { live: ['live'], script: ['0'], settings: ['1', '2'], test: ['3'], connect: ['3'] };
  const loadedSections = new Set();
  const showSection = k => {
    if (signal.aborted) return;
    viewState.section = k;
    $$('[data-pane]').forEach(p => { p.hidden = !(PANES[k] || []).includes(p.dataset.pane); });
    $$('[data-section]').forEach(b => b.setAttribute('aria-current', b.dataset.section === k ? 'page' : 'false'));
    clearInterval(liveTimer);
    if (k === 'live' && s.id) { loadLive(s, signal); liveTimer = setInterval(() => document.visibilityState === 'visible' && $('#live-body') && !document.activeElement?.matches('#live-filter, #live-days') ? loadLive(s, signal) : null, 15000); }
    if (!loadedSections.has(k)) {
      loadedSections.add(k);
      if (k === 'script') loadScriptExtras();
      if (k === 'settings' && s.id && !tv) {
        const box = $('#stop-facts', m);
        api('/api/runs', { signal }).then(runs => {
          if (!signal.aborted) box.innerHTML = stopFactsHtml(s, tv, runs.find(r => r.strategy === s.id));
        }).catch(() => {});
      }
      if (k === 'test' || k === 'connect') {
        const pane = $('#pane3', m);
        pane.innerHTML = `<p class="muted" role="status">${tv ? 'Loading alert setup…' : 'Loading tester and saved prices…'}</p>`;
        loadAuxPane(pane).catch(e => {
          if (!signal.aborted) showPageError(pane, e.message, () => { loadedSections.delete(k); showSection(k); });
        });
      }
    }
  };
  $$('[data-section]').forEach(b => b.onclick = async () => {
    if (dirty && viewState.section === 'settings' && b.dataset.section !== 'settings'
        && !(await ask('You have unsaved settings. Leave them unsaved?'))) return;
    showSection(b.dataset.section);
  });
  $$('[data-open-accounts]').forEach(b => b.onclick = () => nav('accounts'));
  $$('[data-fix]').forEach(b => b.onclick = run(async () => {
    const fix = b.dataset.fix;
    if (fix === 'accounts') return nav('accounts');
    if (fix.startsWith('tick:')) {
      await api('/api/strategies', { body: { id: s.id, assignments: { ...(s.assignments || {}), [fix.slice(5)]: true } } });
      toast('Ticked. It will trade on that practice account when switched on.'); return render();
    }
    showSection(fix);
  }));
  let dirty = false;
  const form = $('#sform');
  form.addEventListener('input', () => { dirty = true; });
  $('#back').onclick = async () => { if (dirty && !(await ask('You have unsaved changes. Leave without saving?'))) return; clearInterval(liveTimer); viewState = {}; render(); };
  const collect = () => {
    const fd = new FormData(form);
    const body = { id: s.id, language: s.language, name: fd.get('name'), goalId: null, symbol: fd.get('symbol'), timeframe: Number(fd.get('timeframe')),
      source: tv ? '' : fd.get('source'), assignments: {}, risk: {}, management: {}, params: {} };
    $$('[data-assign]').forEach(c => body.assignments[c.dataset.assign] = c.checked);
    if ($('[data-autojoin]')) body.autoAssign = $$('[data-autojoin]').filter(c => c.checked).map(c => c.dataset.autojoin);
    for (const [k, v] of fd.entries()) {
      if (k.startsWith('risk.')) body.risk[k.slice(5)] = v === '' ? null : v;
      if (k.startsWith('mg.')) body.management[k.slice(3)] = v === '' ? null : v === 'true' ? true : v === 'false' ? false : v;
      if (k.startsWith('param.')) body.params[k.slice(6)] = v;
    }
    $$('[data-param]').forEach(i => { const name = i.dataset.param; const typ = i.dataset.type;
      if (i.type === 'checkbox') body.params[name] = i.checked; else if (i.value !== '') body.params[name] = typ === 'int' ? parseInt(i.value) : typ === 'float' ? parseFloat(i.value) : i.value; });
    if (!tv) {
      body.tester = { ...(s.tester || {}) };
      for (const [k, v] of fd.entries()) if (k.startsWith('tp.')) body.tester[k.slice(3)] = v === '' ? null : v;
      const period = fd.has('tp.from') ? form.querySelector('#bperiod')?.value : null;
      if (period && period !== 'custom') body.tester.dateZone = 'UTC';
    }
    // The two plain choices decide whether their number is used at all.
    if (form.querySelector('[name=riskmode]:checked')?.value === 'account') body.risk.trade_risk = null;
    if (form.querySelector('[name=stopmode]:checked')?.value === 'auto') body.management.fallbackStopPoints = null;
    return body;
  };
  // Show each account's dollar figure as the risk choice changes.
  const riskCells = () => {
    const fixed = form.querySelector('[name=riskmode]:checked')?.value === 'fixed' ? form.elements['risk.trade_risk']?.value : null;
    $$('[data-risk-acct]').forEach(td => { const a = accts.find(x => x.id === td.dataset.riskAcct); if (a) td.innerHTML = tradeRiskHtml(a, { ...rk, trade_risk: fixed || null }); });
  };
  form.querySelectorAll('[name=riskmode], [name="risk.trade_risk"]').forEach(el => el.addEventListener('input', riskCells));
  form.elements['risk.trade_risk']?.addEventListener('focus', () => { const r = form.querySelector('[name=riskmode][value=fixed]'); if (r) { r.checked = true; riskCells(); } });
  form.elements['mg.fallbackStopPoints']?.addEventListener('focus', () => { const r = form.querySelector('[name=stopmode][value=points]'); if (r) r.checked = true; });
  $('.more-rules')?.addEventListener('toggle', e => { viewState.moreRules = e.target.open; });
  form.onsubmit = run(async e => {
    e.preventDefault();
    $$('.field-error').forEach(x => x.remove());
    let saved;
    try { saved = await api('/api/strategies', { body: collect() }); }
    catch (err) { markFieldError(err); throw err; }
    dirty = false;
    viewState.sid = saved.id; toast(`Saved. This is version ${saved.revision}.`); render();
  });
  let loadScriptExtras = () => {};
  if (!tv) {
    // Checked as you type or paste: no separate Validate step.
    let checkTimer = null, checkSeq = 0;
    const check = async () => {
      const mine = ++checkSeq;
      const src = form.source.value;
      if (!src.trim()) { $('#analysis').innerHTML = ''; if ($('#save-new')) $('#save-new').disabled = true; return; }
      if ($('#check-state')) $('#check-state').textContent = 'Checking…';
      const a = await api('/api/analyze', { body: { language: s.language, source: src } }).catch(e => ({ ok: false, diagnostics: [{ severity: 'error', message: e.message }] }));
      if (mine !== checkSeq) return;
      s.params = { ...(s.params || {}), ...collect().params };
      s.analysis = a;
      $('#analysis').innerHTML = analysisHtml(a, s); wireDiag();
      if ($('#save-new')) $('#save-new').disabled = !a.ok;
      if ($('#check-state')) $('#check-state').innerHTML = a.ok ? '<span class="pos-v">Runs on Vest prices.</span> Saving keeps the previous version, so you can go back.' : '<span class="neg-v">Fix the problems above before saving.</span>';
      if ($('#tinputs')) { $('#tinputs').innerHTML = inputsHtml(a, s.params); wireInputs(a); }
    };
    form.source.addEventListener('input', () => { clearTimeout(checkTimer); checkTimer = setTimeout(() => check().catch(() => {}), 600); });
    const sel = $('#repo');
    loadScriptExtras = () => {
      if (sel) api('/api/repo-scripts', { signal }).then(files => {
        if (!signal.aborted) files.filter(f => f.language === s.language).forEach(f => sel.append(new Option(`${f.path} (${Math.round(f.bytes / 1024)} KB)`, f.path)));
      }).catch(() => {});
      if (s.id && $('#versions')) loadVersions(s, form, check);
    };
    if (sel) {
      sel.onchange = run(async () => { if (!sel.value) return; const f = await api(`/api/repo-scripts/file?path=${encodeURIComponent(sel.value)}`); form.source.value = f.source; check(); });
    }
    $('#save-new')?.addEventListener('click', run(async e => {
      e.preventDefault();
      const saved = await api('/api/strategies', { body: collect() });
      dirty = false;
      viewState = { sid: saved.id, section: 'test', autorun: true };
      toast(`Saved “${saved.name}”. Testing it now…`); render();
    }));
    $('#save-script')?.addEventListener('click', run(async e => {
      e.preventDefault();
      if (s.state === 'live' && !(await ask('This strategy is on. Saving a new script pauses it so you can test the change first. Save?'))) return;
      const saved = await api('/api/strategies', { body: collect() });
      dirty = false; viewState.editScript = false;
      toast(saved.revision === s.revision ? 'No change to the script.' : `Saved version ${saved.revision}. Version ${s.revision} is kept below.`); render();
    }));
    $('#script-edit')?.addEventListener('toggle', e => { viewState.editScript = e.target.open; });
    wireDiag();
  }
  async function loadAuxPane(pane) {
  if (tv) {
    const [t, velaData] = await Promise.all([
      s.id ? api(`/api/tv-template?strategy=${encodeURIComponent(s.id)}`, { signal }) : null,
      api(`/api/vela?strategy=${encodeURIComponent(s.id || '')}`, { signal }),
    ]);
    if (signal.aborted) return;
    const velaPanel = panel({ title: 'Connect Vela', link: '<button type="button" class="pn-link" id="open-vela">Open Vela setup</button>', body: `
      ${s.id ? `<div class="fg"><span class="fg-l">Trading webhook URL</span>${copyBox(velaData.tradeUrl, { label: 'Copy trading URL' })}</div>
        <details><summary>Long and Short messages</summary>${velaEntryMessages(velaData)}<p class="fg-c">These messages use ORB v10’s stop plot 0 and target plot 1. Use Vela settings if your script uses different plots.</p></details>` : '<p>Save this strategy to generate its Long and Short messages. You can test the connection before saving.</p>'}
      <details ${s.id ? '' : 'open'}><summary>Test Vela delivery without trading</summary>
        ${copyBox(velaData.testUrl, { label: 'Copy test URL' })}
        <p class="fg-c">Use this URL for Vela’s <b>Send test</b>. To check the actual stop and target, paste this message into a Custom Alert using the test destination.</p>
        ${copyBox(velaData.exitTestMessage, { multiline: true, label: 'Copy capture JSON' })}
      </details>
      <p class="fg-c"><a href="/vela-orb-v10.pine" download="vela_orb_v10.pine">Download ORB v10 for Vela</a>, <a href="/vela-setup.md#orb-v10-in-vela" target="_blank">ORB v10 setup</a></p>` });
    $('#pane3').innerHTML = `<div class="pg-grid">${velaPanel}${s.id ? panel({ title: 'Connect TradingView', body: `
      <div class="fg"><span class="fg-l">Send to</span><pre class="tpl">${esc(t.endpoint)}</pre></div>
      <div class="fg"><span class="fg-l">Alert message, no script changes needed</span><pre class="tpl" id="tpl">${esc(t.zeroCode)}</pre></div>
      <div><button type="button" class="btn small" id="copy">Copy message</button></div>
      <p class="fg-c">Without a stop in the alert, Autopilot uses your fixed stop points if set; otherwise it trades the set size and places the stop within the trade’s risk budget.</p>
      <details><summary>How to set the alert up</summary><p>${esc(t.note)}</p></details>
      <details><summary>Send the strategy's own stop and target, optional</summary><pre class="tpl">${esc(t.helper)}</pre></details>` })
      + panel({ title: 'Preview a signal', body: `<div class="row"><select id="tside" aria-label="Side"><option>long</option><option>short</option><option>flat</option></select>
      <input type="number" id="tprice" placeholder="price" aria-label="Price" step="0.25"><input type="number" id="tstop" placeholder="stop price" aria-label="Stop price" step="0.25">
      <button type="button" class="btn" id="tsend">Preview signal</button></div><div id="tres" class="fg-c"></div>` })
      : '<div class="empty">Save a strategy to generate its trading message. Connection tests are available in Settings now.</div>'}</div>`;
    $('#open-vela').onclick = () => nav('settings', { settingsTab: 'vela', velaStrategy: s.id });
    if (s.id) {
      $('#copy').onclick = () => { navigator.clipboard.writeText(t.zeroCode); toast('Copied. Paste it into the TradingView alert message.'); };
      $('#tsend').onclick = run(async () => {
        const side = $('#tside').value;
        const body = { secret: t.secret, strategy: s.id, position: side, prevPosition: side === 'flat' ? 'long' : 'flat', orderId: 'test',
          price: num($('#tprice').value), stop: num($('#tstop').value), time: new Date().toISOString(), signalId: 'test-' + Date.now() };
        const r = await api('/api/tv-test', { body });
        $('#tres').innerHTML = `Result: <b>${esc(r.status)}</b> in ${fmt(r.latencyMs, 2)} ms, ${(r.plans || []).map(p => `${esc(OV.accounts.find(a => a.id === p.account)?.label || p.account)}: ${esc(p.result || reason(p.reason))}${p.qty && num(p.qty) > 0 ? ' ' + fmt(p.qty, 4) + ' units' : ''}`).join(', ')}`;
      });
    }
  } else if (!s.id) {
    $('#pane3').innerHTML = '<div class="empty">Save the strategy first, then test it here.</div>';
  } else {
    const datasets = await api('/api/datasets?recorded=0', { signal });
    if (!signal.aborted) await strategyTester(s, datasets, collect, undefined, pane);
  }
  }
  if (s.id) {
    $('#on')?.addEventListener('click', run(async () => {
      if (dirty && !(await ask('Switch on with the settings as last saved? Unsaved changes are not used.'))) return;
      await api(`/api/strategies/${s.id}/state`, { body: { state: 'live' } });
      toast(tv ? 'Switched on. It acts on the next Vela / TradingView alert.' : 'Switched on. It replays recent prices first, then trades on each new bar. Watch it here.'); viewState.section = 'live'; render();
    }));
    $('#off')?.addEventListener('click', run(async () => { await api(`/api/strategies/${s.id}/state`, { body: { state: 'off' } }); toast('Switched off. Open positions stay protected.'); render(); }));
    $('#sdel')?.addEventListener('click', run(async () => { if (!(await ask('Delete this strategy?'))) return; await api(`/api/strategies/${s.id}`, { method: 'DELETE' }); viewState = {}; render(); }));
  }
  showSection(first);
}

// ---- strategy page helpers ------------------------------------------------------------------
// The most one trade can lose on an account: its share of the loss allowance (allowance less
// the cash reserve and protection buffer, split into "trades per allowance"), capped by any
// fixed amount and by the room it has right now. Mirrors the server's sizing (kernel.py).
function tradeRisk(a, rk = {}) {
  // The account manager sizes the trade: show its figure, so every page says the same amount.
  if (a.nextRisk) return { risk: num(a.nextRisk.risk), by: 'manager', why: a.nextRisk.why, share: null, n: 1, reserve: 0, buffer: 0, usable: num(a.nextRisk.risk) };
  const pol = a.policy || {};
  const paper = a.environment === 'paper';
  const daily = a.dll_mode === 'rate';
  const reset = num(paper ? a.book?.resetBalance : a.snapshot?.resetBalance) ?? num(a.original);
  const allowance = daily ? (reset ?? 0) * (num(a.dll_rate) ?? 0.04) : (num(a.original) ?? 0) - (num(a.mll_floor) ?? 0);
  const n = num(pol.risk_trades) || 3;
  const reserve = num(pol.cash_reserve) ?? 0;
  const buffer = num(a.waterfall?.buffer) ?? num(pol.floor_buffer) ?? 0;
  const cushion = reserve + buffer;
  const usable = Math.max(0, allowance - cushion);
  const share = (!pol.sizing_mode || pol.sizing_mode === 'drawdown_trades') ? usable / n : null;
  const free = num(a.waterfall?.free);
  const caps = [[share, 'share'], [num(pol.trade_risk), 'account cap'], [num(rk.trade_risk), 'your amount'], [free, 'room now']].filter(([v]) => v != null && v >= 0);
  if (!caps.length) return null;
  const [risk, by] = caps.reduce((m, c) => (c[0] < m[0] ? c : m));
  return { risk, by, share, n, allowance, daily, free, reserve, buffer, usable };
}

// A longer explanation behind a small question mark, for hover, tap and keyboard.
// A setting row and a choice row, both on the kit's row.
const stratField = (label, desc, ctl) => `<div class="rw st-line"><div class="rw-name"><b>${label}</b>${desc ? `<span>${desc}</span>` : ''}</div><div class="st-ctl">${ctl}</div></div>`;
const stratChoice = (name, value, on, label, desc, ctl = '') => `<label class="rw click st-choice"><input type="radio" name="${name}" value="${value}" ${on ? 'checked' : ''}><span class="rw-name"><b>${label}</b><span>${desc}</span></span><span class="st-ctl">${ctl}</span></label>`;
const stratTip = text => `<button type="button" class="help" aria-label="${esc(text)}" data-tip="${esc(text)}">?</button>`;
function tradeRiskHtml(a, rk) {
  const r = tradeRisk(a, rk);
  if (!r) return '<span class="fg-l">known once Vest is read</span>';
  const sizing = r.share == null ? '' : `${money(r.allowance)} ${r.daily ? 'daily' : 'total'} allowance${r.reserve + r.buffer > 0 ? ` − ${money(r.reserve)} cash reserve − ${money(r.buffer)} protection buffer = ${money(r.usable)} usable` : ''}${r.n === 1 ? '' : `. Split into ${r.n} shares of ${money(r.share)}.`}`;
  const why = r.by === 'share' ? ''
    : r.by === 'manager' ? r.why : r.by === 'room now' ? (r.risk > 0 ? 'Limited by the account’s current room' : 'No room for a new entry right now')
    : r.by === 'your amount' ? 'the set amount below' : 'the cap set on this account';
  return `<b>${money(r.risk)}</b>${sizing ? ` ${stratTip(sizing)}` : ''}${why ? `<span class="fg-c" title="${esc(why)}">${esc(why)}</span>` : ''}`;
}

// What is actually known about the script's stops: from the last test when there is one,
// because a stop rule in the code may be switched off by its inputs.
function stopFactsHtml(s, tv, run) {
  if (tv) return 'Autopilot uses the stop distance from your Vela or TradingView alert to size the trade and place the stop on the Vest price scale.';
  const n = run?.overall?.trades, none = run?.defaultStops?.count;
  if (n && none != null) {
    if (none === 0) return `In the last test every entry (${n}) came with the script’s own stop; Autopilot places exactly that stop and sizes the trade from it.`;
    if (none >= n) return `<b>In the last test none of the ${n} entries came with a stop from the script</b>, so every stop was placed by Autopilot. That decides most results, so choose it with care: a tight stop cuts trades the script would have held.`;
    return `In the last test ${none} of ${n} entries came without a stop from the script; Autopilot placed those.`;
  }
  return scriptSendsStop(s.analysis) ? 'Your script has a stop rule, but its inputs decide whether entries carry one. Run a test to see.' : 'Your script does not set a stop on its entries.';
}

function scriptSendsStop(a) {
  const calls = (a?.outline?.entries || []).concat(a?.outline?.exits || []).map(e => e.call || '').join(' ');
  return /strategy\.exit[^)]*\b(stop|loss)\b|\bstop\s*=/.test(calls);
}
let liveTimer = null;

function stateChip(s, warming) {
  const st = strategyState(s, warming);
  return `<span class="tag status ${st.tone}">${esc(st.label)}</span>`;
}

// One wording for a strategy's state everywhere: a short label and a sentence saying what it is doing.
function strategyState(s0, warming = s0.warming) {
  // The strategy page loads the saved strategy; whether it is running lives in the overview.
  const s = { ...(OV?.strategies || []).find(x => x.id === s0.id), ...s0 };
  if (s0.running === undefined) { s.running = (OV?.strategies || []).find(x => x.id === s0.id)?.running; s.bars = (OV?.strategies || []).find(x => x.id === s0.id)?.bars; }
  if (warming === undefined) warming = (OV?.strategies || []).find(x => x.id === s0.id)?.warming;
  const accts = (OV?.accounts || []).filter(a => tradesOn(s, a) && !isFinished(a) && a.enabled !== false);
  const usable = accts.filter(a => linked(a) && (a.live || a.environment !== 'tradovate'));
  const names = usable.map(a => shortLabel(a)).join(', ');
  if (s.state === 'paused') return { tone: 'off', label: 'Paused', text: 'Paused. Not taking new trades.' };
  if (s.state !== 'live') return { tone: 'off', label: 'Off', text: usable.length ? `Switched off. Would trade on ${names}.` : 'Switched off. No account ticked yet.' };
  if (!usable.length) return { tone: 'bad', label: 'No account', text: 'Switched on, but none of its ticked accounts can take a trade.' };
  if (s.language === 'tradingview') return { tone: 'ok', label: 'On', text: `Waiting for Vela / TradingView alerts, trades on ${names}.` };
  if (warming) return { tone: 'warn', label: 'Warming up', text: 'Replaying recent bars so its indicators are ready.' };
  if (s.warmError && !s.running) return { tone: 'bad', label: 'Not started', text: `Could not load its prices (${s.warmError}). Trying again by itself.` };
  if (!s.running) return { tone: 'warn', label: 'Starting', text: 'Waiting for live Vest prices.' };
  return { tone: 'ok', label: 'Running', text: `Watching live prices, ${s.bars || 0} bars checked, trades on ${names}.` };
}

// ---- Live section: what the running strategy saw and did, bar by bar --------------------------
const timeOf = t => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

const liveReads = new WeakMap();
function vestBracketRows(entry) {
  const plans = new Map(PLANS.map(plan => [plan.id, plan]));
  const accounts = new Map((OV?.accounts || []).map(account => [account.id, account]));
  const rows = (entry.plans || []).map(item => {
    const plan = plans.get(item.plan);
    const account = accounts.get(item.account);
    const decision = plan?.decision;
    const submitted = decision?.submittedBracket;
    const position = account?.connection?.state === 'live' && decision?.positionId
      ? account.snapshot?.positions?.find(p => p.positionId === decision.positionId) : null;
    if (!submitted && !position) return '';
    const levels = position || submitted;
    const detail = position ? 'Working in Vest' : plan.status === 'rejected' ? 'Rejected by Vest'
      : plan.status === 'unknown' ? 'Awaiting Vest confirmation' : 'Submitted to Vest';
    return `<tr><td>${esc(account?.label || item.account)} <span class="muted small">${detail}</span></td>
      <td class="n" data-l="${position ? 'Entry' : 'Quote'}">${fmt(position?.entry ?? submitted?.reference, 4)}${position ? '' : ' <span class="muted small">Quote</span>'}</td>
      <td class="n" data-l="Stop loss">${fmt(levels.stop, 4)}</td><td class="n" data-l="Take profit">${fmt(levels.target, 4)}</td></tr>`;
  }).filter(Boolean);
  return rows.length ? `<div class="st-scroll"><table class="list compact st-table"><thead><tr><th>Vest account</th><th class="n">Entry / quote</th><th class="n">Stop loss</th><th class="n">Take profit</th></tr></thead>
    <tbody>${rows.join('')}</tbody></table></div>` : '';
}

async function loadLive(s, signal) {
  if (signal?.aborted) return;
  const box = $('#live-body');
  if (!box) return;
  if (s.language === 'tradingview') {
    // No script runs here: what matters is each alert and what every account did with it.
    const sigs = (SIGS || []).filter(x => x.strategy === s.id).slice(0, 200);
    const entry = sigs.find(sg => sg.action === 'enter');
    const level = p => p?.value == null ? 'Missing' : `${fmt(p.value, 4)}${p.kind === 'price' ? '' : ' ' + p.kind}`;
    const lv = entry ? [['Entry', fmt(entry.price, 4)], ['Stop loss', esc(level(entry.stop))], ['Take profit', esc(level(entry.target))], ['Received', when(entry.received)]] : null;
    box.innerHTML = `${panel({ title: 'Right now', cls: 'w4', body: `${s.state === 'live' && OV?.entriesPaused ? '<div class="banner warn"><b>Entries paused.</b> The strategy is on and new entries are paused globally.</div>' : `<p>${s.state === 'live' ? 'On, waiting for alerts.' : 'Off. Switch on to accept alerts.'}</p>`}${tradesOnHtml(s)}` })}
      ${panel({ title: `Latest entry alert ${lv ? stratTip('Autopilot applies the alert’s stop and target distances to a fresh Vest quote. Tick rounding and fills can change the final distances.') : ''}`, cls: 'w8', body: lv ? `<div class="st-figs">${lv.map(([label, value]) => figure({ label, value })).join('')}</div>${vestBracketRows(entry)}`
        : '<p class="fg-c">Waiting for an entry alert with stop and target values. A dashboard connection test verifies delivery only.</p>' })}
      ${panel({ title: 'Alerts received', cls: 'st-log', body: sigs.length ? logDays(sigs, sg => sg.received, sg => stratSignalRow(sg.received, sg, sg.plans || [], signalOutcome(sg).taken, fmt(sg.price, 2), marketName(s.symbol)), list => `${list.length} alert${list.length === 1 ? '' : 's'}`)
        : '<div class="empty">No alerts yet. Use Test webhook in Settings to check the connection.</div>' })}`;
    return;
  }
  let v, accepted = false;
  const liveDays = viewState.liveDays || 1;
  if (liveReads.get(box)?.days === liveDays) return;
  const read = { days: liveDays };
  liveReads.set(box, read);
  const current = () => !signal?.aborted && box.isConnected && liveReads.get(box) === read;
  try { v = await api(`/api/strategies/${s.id}/live?limit=10000&since=${Date.now() - liveDays * 86400000}`, { signal }); accepted = current(); }
  catch (e) { if (current()) showPageError(box, e.message, () => loadLive(s, signal)); return; }
  finally { if (current()) liveReads.delete(box); }
  if (!accepted || (viewState.liveDays || 1) !== liveDays) return;
  const filter = viewState.liveFilter || 'all';
  // the chart keeps itself current: put the same one back instead of drawing it again
  const show = f => {
    const chart = box.querySelector('[data-tchart][data-mounted]'), was = box.querySelector('.st-scroll'), from = was && [was.scrollTop, was.scrollLeft];
    box.innerHTML = liveHtml(s, v, f);
    if (chart) box.querySelector('[data-tchart]')?.replaceWith(chart);
    const table = box.querySelector('.st-scroll');
    if (from && table) [table.scrollTop, table.scrollLeft] = from;
    wire();
  };
  const wire = () => {
    $('#live-filter')?.addEventListener('change', e => { viewState.liveFilter = e.target.value; show(e.target.value); });
    box.querySelector('[data-live-more]')?.addEventListener('click', () => { viewState.liveRows = (viewState.liveRows || 12) + 100; show(viewState.liveFilter || 'all'); });
    $('#live-days')?.addEventListener('change', e => { viewState.liveDays = Number(e.target.value); loadLive(s, signal); });
    box.querySelectorAll('[data-fix]').forEach(b => b.onclick = () => $(`[data-section="${b.dataset.fix}"]`)?.click());
    box.querySelectorAll('[data-rewarm]').forEach(b => b.onclick = run(async () => {
      b.disabled = true; b.textContent = 'Replaying…';
      await api(`/api/strategies/${s.id}/rewarm`, { body: {} });
      for (let i = 0; i < 20; i++) { await new Promise(r => setTimeout(r, 1500)); if (!box.isConnected) return; const x = await api(`/api/strategies/${s.id}/live?limit=1`); if (x.state !== 'warming') break; }
      TChart.invalidate(s.id); toast('Replayed on the latest prices.'); loadLive(s, signal);
    }));
  };
  show(filter);
}

// One signal in words: a title, one quiet line for what the accounts did (a blocked live order in amber, first),
// and every account with its own answer behind "Accounts".
function stratSignalText(at, sg, plans, market) {
  const side = String(sg.side || ''), n = k => `${k} account${k === 1 ? '' : 's'}`, cap = t => t.charAt(0).toUpperCase() + t.slice(1);
  const kind = a => a.reason === 'LIVE_BLOCKED' ? 'blocked' : a.reason === 'ACCEPT' || !a.reason && a.result && a.result !== 'ignored' ? 'done' : String(a.reason || '').startsWith('NOT_SELECTED') || !a.reason ? 'unused' : 'refused';
  const said = a => String(a.result || 'taken').replace(/^paper /, 'practice ');
  const by = (k, words) => { const m = new Map(); for (const a of plans.filter(x => kind(x) === k)) m.set(words(a), (m.get(words(a)) || 0) + 1); return [...m]; };
  const unused = plans.filter(a => kind(a) === 'unused').length;
  const parts = [...by('blocked', () => 'Live order blocked').map(([t, k]) => `<span class="st-warn">${t}, ${n(k)}</span>`),
    ...by('done', said).map(([t, k]) => esc(k > 1 ? `${cap(t)}, ${n(k)}` : cap(t))), ...by('refused', a => reason(a.reason)).map(([t, k]) => `${esc(t)}, ${n(k)}`), ...(unused ? [`${n(unused)} not used`] : [])];
  const line = a => kind(a) === 'done' ? cap(said(a)) + (num(a.qty) ? `, ${fmt(a.qty, 4)} units` : '') + (a.stop ? `, stop ${a.stop}${a.stopSource === 'from size' ? ' (placed by Autopilot)' : ''}` : '')
    : reason(a.reason) + (a.result && a.result !== 'ignored' ? `: ${a.result}` : '');
  const label = a => { const acct = (OV?.accounts || []).find(x => x.id === a.account || x.label === a.account); return acct ? shortLabel(acct) : /^acct_/.test(a.account) ? 'Removed account' : a.account; };
  const key = `sig|${at}|${sg.action}|${side}`;
  return { title: esc(sg.action === 'enter' ? `${cap(side)} ${market} signal` : sg.action === 'close' ? `Close ${market}` : sg.action === 'protect' ? `Move ${market} stop` : `${sg.action} ${market}`),
    blocked: plans.some(a => kind(a) === 'blocked'), sub: parts.join(', '),
    more: plans.length ? `<details data-fold-key="${esc(key)}" ${viewState.folds?.[key] ? 'open' : ''}><summary>Accounts</summary>${facts(plans.map(a => [esc(label(a)), esc(line(a)), kind(a) === 'blocked' ? 'st-warn' : '']))}</details>` : '' };
}
function stratSignalRow(at, sg, plans, taken, price, market) {
  const t = stratSignalText(at, sg, plans, market);
  return logRow({ at: new Date(at).toISOString(), tone: t.blocked ? 'warn' : taken ? 'ok' : '', title: t.title, sub: t.sub, more: t.more,
    end: price && price !== '—' ? price : '', endSub: sg.status && sg.status !== 'routed' ? esc(statusWords(sg)) : '' });
}
// Which folded parts are open survives a refresh, and a wrong value inside a folded part opens it.
document.addEventListener('toggle', e => { const k = e.target.dataset?.foldKey; if (k) (viewState.folds ||= {})[k] = e.target.open; }, true);
document.addEventListener('invalid', e => { for (let d = e.target.closest('.strategy-editor details'); d; d = d.parentElement.closest('details')) d.open = true; }, true);

// Which accounts this strategy acts on, and whether each one can actually take a trade.
function tradesOnHtml(s) {
  const managed = !!OV?.manager?.enabled;
  const ticked = (OV?.accounts || []).filter(a => !managed ? s.assignments?.[a.id]
    : tradesOn(s, a) && !isFinished(a) && a.enabled !== false && (a.environment === 'paper' || a.live && linked(a)));
  const one = a => {
    if (isFinished(a)) return ['bad', 'finished, cannot trade'];
    if (a.enabled === false) return ['bad', 'switched off'];
    if (a.environment === 'paper') return ['ok', 'practice account, simulated fills'];
    if (!linked(a)) return ['bad', 'not linked, nothing can trade'];
    if (!a.live) return ['warn', isTdv(a) || isMfp(a) ? 'not armed' : 'Vest, manual plans'];
    if (a.accountStatus && a.accountStatus.tone !== 'ok') return ['warn', a.accountStatus.label];
    if (a.liveBlocked) return ['warn', a.liveBlocked];
    const open = (a.snapshot?.positions || []).find(p => OV?.onePositionPerAccount || p.symbol === s.symbol);
    if (open) return ['warn', `Entry blocked while ${open.symbol || 'a position'} is open`];
    return ['ok', managed ? 'ready' : 'sized live'];
  };
  const none = !ticked.some(a => one(a)[0] !== 'bad');
  return `<div class="st-rows">${ticked.map(a => { const [tone, text] = one(a); return `<div class="rw st-line"><div class="rw-name"><b>${acctName(a)}</b></div><span class="tag status ${tone}" title="${esc(text)}">${esc(text)}</span></div>`; }).join('') || `<p><span class="tag status bad">${managed ? 'No account available' : 'No account ticked'}</span></p>`}
    ${none && !managed ? '<p><button type="button" class="btn small" data-fix="settings">Choose an account</button></p>' : ''}</div>`;
}

function liveStatusHtml(s, v) {
  const tf = v.timeframe;
  if (v.state === 'off') return `<p>Not running. ${v.bars.length ? 'Below is what it did last time.' : 'Switch it on to watch it here.'}</p>`;
  if (v.warmError && v.state !== 'live') return `<div class="banner bad"><b>Not started yet.</b> Its prices could not be loaded (${esc(v.warmError)}). Autopilot keeps trying by itself. It takes no trades until then.</div>`;
  if (v.state === 'starting' && v.feed?.state !== 'live') return `<div class="banner warn"><b>Waiting for the Vest price feed.</b> It warms up and starts as soon as prices arrive. If this stays, check the internet connection and the price feed in Settings.</div>`;
  if (v.state === 'warming' || v.state === 'starting') return `<div class="banner info"><b>Warming up.</b> Replaying recent Vest prices so its indicators start where TradingView’s would. No trades are taken during warm-up.</div>`;
  const ago = v.lastBar ? Math.round((v.now - (v.lastBar + tf * 60000)) / 60000) : null, clock = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return `${v.late ? '<div class="banner bad"><b>Late: no new bar.</b> Check the price feed and that the PC is awake.</div>' : ''}
    ${facts([['Last bar', v.lastBar ? `${clock(v.lastBar)}, closed ${ago} min ago` : 'Waiting for its first bar'], v.nextBarDue && ['Next bar', clock(v.nextBarDue)]])}`;
}

// One line on the replay that got its indicators ready; the chart above shows the trades.
function warmupHtml(w) {
  if (!w) return '';
  const htf = Object.keys(w.higherTimeframes || {});
  if (w.error) return `<div class="banner bad"><b>The script stopped while warming up</b> on line ${esc(w.error.line ?? '?')}: ${esc(w.error.message)}</div>`;
  return `<p class="fg-c">Warmed up on ${Number(w.bars).toLocaleString()} bars${w.from ? ` from ${timeOf(w.from)}` : ''}${htf.length ? `, with its ${htf.map(m => m >= 60 ? m / 60 + 'h' : m + 'm').join(', ')} lines ready` : ''}.
    <button type="button" class="pn-link" data-rewarm>Replay again</button></p>`;
}

function liveHtml(s, v, filter) {
  const rows = v.bars || [];
  // Only lines that actually had values; ones switched off by an input would be empty columns.
  const names = [...new Set(rows.flatMap(r => Object.entries(r.values || {}).filter(([, x]) => x != null).map(([n]) => n)))].slice(0, 4);
  const did = r => {
    if (r.error) return `<span class="neg-v">Script error: ${esc(r.error.message)}</span>`;
    if (!(r.signals || []).length) return '';
    return r.signals.map(sg => { const t = stratSignalText(r.t, sg, sg.accounts || [], marketName(s.symbol)); return `<b>${t.title}</b>
      ${sg.status && sg.status !== 'routed' ? `<span class="fg-c">${esc(statusWords(sg))}</span>` : ''}${t.sub ? `<div class="fg-c">${t.sub}</div>` : ''}${t.more}`; }).join('');
  };
  const shown = rows.filter(r => filter === 'all' || (filter === 'signals' ? (r.signals || []).length
    : (r.signals || []).some(sg => sg.status !== 'routed' || (sg.accounts || []).some(a => a.reason !== 'ACCEPT')))).reverse();
  const most = viewState.liveRows || 12, list = shown.slice(0, most), withSignal = rows.filter(r => (r.signals || []).length).length;
  const table = () => `<div class="st-scroll"><table class="list compact st-table st-bars"><thead><tr><th>Bar</th><th class="n">Close</th>${names.map(n => `<th class="n">${esc(n)}</th>`).join('')}<th class="n">Script position</th><th>What happened</th></tr></thead><tbody>
        ${list.map(r => `<tr class="${(r.signals || []).length ? 'has-signal' : ''}"><td>${timeOf(r.t)}</td><td class="n" data-l="Close">${fmt(r.c, 2)}</td>
          ${names.map(n => `<td class="n" data-l="${esc(n)}">${r.values?.[n] == null ? '<span class="muted">-</span>' : fmt(r.values[n], 2)}</td>`).join('')}
          <td class="n" data-l="Script position">${r.position == null ? '-' : r.position > 0 ? `Long ${fmt(r.position, 4)}` : r.position < 0 ? `Short ${fmt(-r.position, 4)}` : '<span class="muted">Flat</span>'}</td><td>${did(r)}</td></tr>`).join('')}
      </tbody></table></div>`;
  // Asked for the signals only: a list of what happened reads better than a table of bars.
  const events = () => `<div>${logDays(list, r => r.t, r => (r.signals || []).map(sg => stratSignalRow(r.t, sg, sg.accounts || [],
    (sg.accounts || []).some(a => a.reason === 'ACCEPT'), fmt(r.c, 2), marketName(s.symbol))).join('') + (r.error ? logRow({ at: new Date(r.t).toISOString(), tone: 'bad', title: 'Script error', sub: esc(r.error.message) }) : ''),
    day => { const n = day.reduce((a, r) => a + (r.signals || []).length, 0); return `${n} signal${n === 1 ? '' : 's'}`; })}</div>`;
  const picks = `<div class="row"><select id="live-days" aria-label="From">${[[1, 'Last 24 hours'], [3, 'Last 3 days'], [7, 'Last 7 days'], [30, 'Last 30 days']].map(([d, t]) => `<option value="${d}" ${(viewState.liveDays || 1) === d ? 'selected' : ''}>${t}</option>`).join('')}</select>
      <select id="live-filter" aria-label="Show">
        <option value="all" ${filter === 'all' ? 'selected' : ''}>All bars</option>
        <option value="signals" ${filter === 'signals' ? 'selected' : ''}>Bars with a signal</option>
        <option value="skipped" ${filter === 'skipped' ? 'selected' : ''}>Signals not taken</option></select></div>`;
  return `${panel({ title: 'Right now', body: `<div class="st-now"><div>${liveStatusHtml(s, v)}</div>
      <div><h2 class="pn-title">${OV?.manager?.enabled ? 'The account manager picks from' : 'Trades on'}</h2>${tradesOnHtml(s)}</div></div>`, foot: warmupHtml(v.warmup) })}
    ${panel({ title: 'Trades', body: `<div class="tc-mount" data-tchart="${esc(s.id)}"></div>` })}
    ${panel({ title: `Every bar <span class="fg-l">${rows.length.toLocaleString()} checked, ${withSignal || 'none'} with a signal</span>`, link: picks, cls: filter === 'all' ? '' : 'st-log', body: shown.length ? `${filter === 'all' ? table() : events()}
        ${shown.length > most ? `<div><button type="button" class="pn-link" data-live-more>Show ${Math.min(100, shown.length - most)} more of ${(shown.length - most).toLocaleString()}</button></div>` : ''}` : `<div class="empty">${rows.length ? 'No bars match this filter.' : v.state === 'live' ? 'The first live bar appears here when it closes.' : 'Nothing recorded yet.'}</div>`,
      foot: `<p class="fg-c">Every closed ${v.timeframe}-minute bar is kept for 30 days${v.days?.length ? `, ${v.days.length} recorded so far` : ''}.</p>` })}`;
}

// What must be true before a strategy can be switched on, each with where to fix it.
function readiness(s, accts, tv) {
  const ticked = accts.filter(a => tradesOn(s, a) && !isFinished(a) && a.enabled !== false);
  const unlinked = ticked.filter(a => a.environment === 'vest' && !a.vestAccountId);
  const checks = [{ ok: !!s.id, text: 'Saved', fix: 'script', fixText: 'Save it' }];
  if (!tv) checks.push({ ok: !!s.analysis?.ok, text: 'The script can run on Vest prices', fix: 'script', fixText: 'See the Script section' });
  const practice = accts.find(a => a.environment === 'paper' && !isFinished(a) && a.enabled !== false);
  checks.push({ ok: ticked.length > 0, text: ticked.length ? `Trades on ${ticked.map(a => shortLabel(a)).join(', ')}` : 'Trades on at least one account',
    fix: !ticked.length && practice ? `tick:${practice.id}` : 'settings', fixText: !ticked.length && practice ? `Trade it on ${shortLabel(practice)} (practice)` : 'Choose accounts' });
  if (unlinked.length) checks.push({ ok: false, text: `${unlinked.map(a => shortLabel(a)).join(', ')} is not linked to Vest`, fix: 'accounts', fixText: 'Open Accounts' });
  return checks;
}

function readinessHtml(checks) {
  const bad = checks.filter(c => !c.ok);
  if (!bad.length) return '';      // the Switch on button says it: everything is ready
  return panel({ title: 'Before you switch on', body: `<div class="st-rows">${bad.map(c => `<div class="rw st-line"><span class="tag status warn">${esc(c.text)}</span><button type="button" class="btn small" data-fix="${c.fix}">${esc(c.fixText)}</button></div>`).join('')}</div>` });
}

// The server names a refused setting ("management.flatAt"); show the message under its field.
function markFieldError(err) {
  if (!err.field) return;
  const name = err.field.replace(/^management\./, 'mg.');
  const el = $(`[name="${CSS.escape(name)}"]`) || (err.field === 'assignments' ? $('[data-assign]') : null);
  if (!el) return;
  const sec = el.closest('[data-pane]')?.dataset.pane;
  if (sec) $(`[data-section="${sec === '0' ? 'script' : 'settings'}"]`)?.click();
  const msg = document.createElement('span');
  msg.className = 'field-error';
  msg.textContent = err.message.replace(/^[\w.]+: /, '');
  (el.closest('label') || el).append(msg);
  el.focus();
}

function analysisHtml(a, s) {
  if (!a) return '<div class="empty">Select Validate strategy to see what Autopilot can run.</div>';
  const d = a.diagnostics || [];
  const errs = d.filter(x => x.severity === 'error');
  const decl = a.declaration || {};
  const params = s.params || {};
  const outline = a.outline || { entries: [], exits: [] };
  const inputCount = (a.inputs || []).length;
  return `<p>${errs.length ? '<span class="tag status bad">Problem</span>' : '<span class="tag status ok">Ready</span>'} ${errs.length ? `Can’t run here yet: ${errs.length} thing${errs.length > 1 ? 's' : ''} to fix below (or connect it through TradingView instead)` : 'Runs on live Vest prices'}</p>
  ${scriptSummaryHtml(a, s)}
  ${outline.entries.length ? `<details class="advanced"><summary>How Autopilot reads each rule (${outline.entries.length + outline.exits.length})</summary><ul class="plainlist">${outline.entries.concat(outline.exits).map(e => `<li>${esc(e.plain || e.call)}
      <details class="code-ref"><summary>line ${e.ln ?? '?'}</summary><code>${esc(e.call)}</code>${e.when?.length ? ` when <code>${esc(e.when.join(' and '))}</code>` : ''}</details></li>`).join('')}</ul></details>` : ''}
  ${inputCount ? `<p class="fg-c">Change its input${inputCount > 1 ? 's' : ''} in Test on history, next to the results.</p>` : ''}
  ${findingsHtml(d)}`;
}

// The same finding on several lines is one item listing the lines, worst first.
function findingsHtml(d) {
  if (!d.length) return '';
  const groups = [];
  for (const x of d) {
    const key = `${x.severity}|${x.message}|${x.remedy || ''}`;
    const g = groups.find(y => y.key === key);
    if (g) { if (x.line) g.lines.push(x.line); } else groups.push({ key, x, lines: x.line ? [x.line] : [] });
  }
  const rank = { error: 0, warning: 1, info: 2 };
  groups.sort((a, b) => (rank[a.x.severity] ?? 3) - (rank[b.x.severity] ?? 3));
  const words = { error: 'Must fix', warning: 'Check', info: 'Note' };
  const errs = groups.filter(g => g.x.severity === 'error').length;
  const body = groups.map(({ x, lines }) => `<div class="diag ${x.severity}" data-line="${lines[0] ?? ''}"><span class="sev">${esc(words[x.severity] || x.severity)}</span>
    <span class="mono">${lines.length ? `line${lines.length > 1 ? 's' : ''} ${lines.slice(0, 6).join(', ')}${lines.length > 6 ? '…' : ''}` : ''}</span><span>${esc(x.message)}</span>${x.remedy ? `<span class="rem">${esc(x.remedy)}</span>` : ''}</div>`).join('');
  return errs ? `<h3>To fix</h3>${body}` : `<details class="findings"><summary>Notes on how it runs here (${groups.length})</summary>${body}</details>`;
}

// Every saved version of the script, newest first; any can be put back in the editor.
async function loadVersions(s, form, check) {
  const box = $('#versions');
  const list = await api(`/api/strategies/${s.id}/versions`).catch(() => []);
  if (!box?.isConnected) return;
  if (list.length < 2) { box.innerHTML = '<p class="muted small">Only this version so far. Each time you save a change, the version before it is kept here.</p>'; return; }
  box.innerHTML = `${list.map(v => `<div class="rw st-line"><div class="rw-name"><b>Version ${v.revision}</b><span>${v.saved ? when(v.saved) : ''}${v.saved ? ', ' : ''}${v.lines} lines</span></div>
    ${v.current ? '<span class="tag status ok">In use</span>' : `<button type="button" class="pn-link" data-restore="${v.revision}">Put back in the editor</button>`}</div>`).join('')}
    <p class="fg-c">Putting a version back only fills the editor. Save it to use it; the current version is kept too.</p>`;
  box.querySelectorAll('[data-restore]').forEach(b => b.onclick = run(async () => {
    const v = await api(`/api/strategies/${s.id}/versions/${b.dataset.restore}`);
    form.source.value = v.source;
    $('#script-edit').open = true; viewState.editScript = true;
    form.source.dispatchEvent(new Event('input', { bubbles: true }));
    $('#script-edit').scrollIntoView({ behavior: 'smooth', block: 'start' });
    toast(`Version ${v.revision} is in the editor. Save it to use it.`);
  }));
}

// A short, plain description of the script, built from Autopilot's own reading of it.
function scriptSummaryHtml(a, s) {
  const decl = a.declaration || {}, kw = decl.kw || {};
  const calls = (a.outline?.entries || []).concat(a.outline?.exits || []).map(e => e.call || '').join(' ');
  const sides = [/strategy\.long/.test(calls) && 'long', /strategy\.short/.test(calls) && 'short'].filter(Boolean);
  const sendsStop = /strategy\.exit[^)]*\bstop\b|\bstop\s*=/.test(calls);
  const params = { ...Object.fromEntries((a.inputs || []).map(i => [i.name, i.default])), ...(s.params || {}) };
  const tfs = (a.inputs || []).filter(i => i.type === 'timeframe').map(i => String(params[i.name]))
    .filter(v => /^\d+$/.test(v) && Number(v) > Number(s.timeframe)).map(v => Number(v) >= 60 ? `${Number(v) / 60}h` : `${v}m`);
  const size = kw.default_qty_type?.n === 'strategy.fixed' && kw.default_qty_value ? `${kw.default_qty_value} unit${kw.default_qty_value === 1 ? '' : 's'} (fixed)`
    : kw.default_qty_type?.n === 'strategy.percent_of_equity' ? `${kw.default_qty_value}% of equity` : 'not set';
  const groups = [...new Set((a.inputs || []).map(i => (i.group && typeof i.group === 'object' ? i.group.n : i.group)).filter(Boolean))];
  return facts([decl.title && ['Script', esc(decl.title)],
    ['Trades', sides.length ? sides.join(' and ') : 'see the rules below'],
    ['Reads', `${esc(s.timeframe)}m bars${tfs.length ? ` plus ${tfs.join(', ')}` : ''}`, '', tfs.length ? 'The longer bars are warmed from Vest’s history' : ''],
    ['Stop loss', sendsStop ? 'sent by the script' : 'placed by Autopilot', '', sendsStop ? 'Depends on its exit rule' : 'None from the script: Autopilot places one from the trade’s risk budget'],
    ['Size in the script', esc(size)],
    ['Inputs', (a.inputs || []).length || 'none', '', groups.join(', ')]]);
}

function wireDiag() {
  $$('.diag[data-line]').forEach(el => el.onclick = () => {
    const ln = Number(el.dataset.line); const ta = $('textarea[name=source]'); if (!ln || !ta) return;
    const lines = ta.value.split('\n'); const start = lines.slice(0, ln - 1).join('\n').length + (ln > 1 ? 1 : 0);
    ta.focus(); ta.setSelectionRange(start, start + (lines[ln - 1] || '').length);
    ta.scrollTop = Math.max(0, (ln - 5) * 20);
  });
}

// ------------------------------------------------------------------------------------------
// Strategy tester: Inputs + Properties on the left, results on the right (like TradingView)
const TESTER_DEFAULTS = { mode: 'simple', capital: '10000', qtyType: 'risk', qty: '100' };
const TEST_DATE_ZONES = Object.entries({ UTC: 'UTC', 'Australia/Brisbane': 'Brisbane', 'Australia/Sydney': 'Sydney',
  'America/New_York': 'New York', 'America/Chicago': 'Chicago', 'Europe/London': 'London' });
const testZoneOptions = selected => TEST_DATE_ZONES.map(([zone, label]) =>
  `<option value="${zone}" ${zone === selected ? 'selected' : ''}>${label}</option>`).join('');

function inputsHtml(a, params = {}) {
  if (!a) return '<div class="empty small">Validate the script on the first tab to see its inputs.</div>';
  const list = a.inputs || [];
  if (!list.length) return '<p class="muted small">This script has no inputs to change.</p>';
  const groups = [];
  for (const i of list) {
    // Scripts checked before group names were resolved store {n: variableName}.
    const g = (i.group && typeof i.group === 'object' ? i.group.n : i.group) || '';
    let grp = groups.find(x => x.name === g);
    if (!grp) groups.push(grp = { name: g, items: [] });
    grp.items.push(i);
  }
  const ctl = i => {
    // A price-series default (input.source(close, …)) arrives as {n: 'close'}; earlier forms
    // saved it as the text "[object Object]", which is treated as the script's default.
    const def = i.default && typeof i.default === 'object' ? i.default.n : i.default;
    const saved = params[i.name];
    const v = saved == null || saved === '[object Object]' ? def : saved;
    if (i.type === 'bool') return `<label class="toggle"><input type="checkbox" data-param="${esc(i.name)}" data-type="bool" ${v ? 'checked' : ''}> ${esc(i.title)}</label>`;
    const options = i.type === 'source' ? ['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4', 'hlcc4'] : i.options;
    const field = options ? `<select data-param="${esc(i.name)}" data-type="${esc(i.type)}">${options.map(o => `<option ${o === v ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`
      : `<input type="${['int', 'float'].includes(i.type) ? 'number' : 'text'}" step="${i.type === 'int' ? '1' : 'any'}" data-param="${esc(i.name)}" data-type="${esc(i.type)}" value="${esc(v ?? '')}">`;
    return `<label class="f">${esc(i.title)}${field}${v !== def ? `<span class="h">script default: ${esc(def)}</span>` : ''}</label>`;
  };
  // The risk group stays open (or the first group when there is none); the rest fold, and say their values.
  const main = groups.find(g => /risk/i.test(g.name)) || groups[0];
  const form = g => `<div class="form tester-form">${g.items.map(ctl).join('')}</div>`;
  return [main, ...groups.filter(g => g !== main)].map(g => g === main ? `${g.name ? `<div class="fg-l">${esc(g.name)}</div>` : ''}${form(g)}` : stratFold(g.name || 'Other', form(g))).join('')
    + '<div class="st-reset"><button type="button" class="btn small" id="tin-reset">Reset to script defaults</button></div>';
}

const stratFold = (name, body) => { const key = `in|${name}`; return `<details class="st-fold" data-fold-key="${esc(key)}" ${viewState.folds?.[key] ? 'open' : ''}><summary>${esc(name)} <span class="fg-l" data-fold-now></span></summary>${body}</details>`; };
// What each folded group is set to right now, read from its own fields.
function stratFoldNow() {
  for (const d of $$('.st-fold')) {
    const val = q => $(`[name="tp.${q}"]`, d), text = [];
    if (val('mode')) text.push(...(val('mode').value === 'accounts' ? ['My practice accounts'] : [`$${val('capital').value}`, val('qtyType').value === 'fixed' ? `${val('qty').value} units` : `$${val('qty').value} risk`]));
    else for (const el of $$('[data-param]', d)) { const name = el.closest('label').firstChild.textContent.trim() || el.closest('label').textContent.trim(); text.push(el.type === 'checkbox' ? `${name} ${el.checked ? 'on' : 'off'}` : `${name} ${el.value || 'blank'}`); }
    const now = $('[data-fold-now]', d); now.textContent = text.slice(0, 3).join(', '); now.title = text.join(', ');
  }
}
function wireInputs(a) {
  stratFoldNow();
  $$('.st-fold').forEach(d => { d.oninput = d.onchange = stratFoldNow; });
  $('#tin-reset')?.addEventListener('click', () => {
    (a?.inputs || []).forEach(i => {
      const el = $(`[data-param="${CSS.escape(i.name)}"]`);
      if (!el) return;
      const def = i.default && typeof i.default === 'object' ? i.default.n : i.default;
      if (el.type === 'checkbox') el.checked = !!def; else el.value = def ?? '';
    });
    stratFoldNow();
    toast('Inputs reset to the script defaults. Run the test to see the effect, then save to keep them.');
  });
}

function propertiesHtml(tp) {
  const simple = tp.mode !== 'accounts';
  return `<div class="form tester-form">
    <label class="f"><span class="f-head">Test with ${V.help('testerMode')}</span><select name="tp.mode" id="tp-mode">
      <option value="simple" ${simple ? 'selected' : ''}>A simple test account (like TradingView)</option>
      <option value="accounts" ${simple ? '' : 'selected'}>My practice accounts and their rules</option></select></label>
    <label class="f" data-simple>Initial capital ($)<input type="number" min="1" step="1" name="tp.capital" value="${esc(tp.capital ?? TESTER_DEFAULTS.capital)}"></label>
    <label class="f" data-simple>Order size<select name="tp.qtyType">
      <option value="risk" ${tp.qtyType !== 'fixed' ? 'selected' : ''}>Size to a dollar risk budget</option>
      <option value="fixed" ${tp.qtyType === 'fixed' ? 'selected' : ''}>A fixed number of units</option></select></label>
    <label class="f" data-simple>Amount ($ risk or units)<input type="number" min="0" step="any" name="tp.qty" value="${esc(tp.qty ?? TESTER_DEFAULTS.qty)}"></label>
    <label class="f">Commission (% per side)<input type="number" min="0" max="5" step="any" name="tp.commissionPct" value="${esc(tp.commissionPct ?? '')}" placeholder="Vest's fee"></label>
    <label class="f">Slippage estimate<select name="tp.slippageModel">
      <option value="policy" ${tp.slippageModel !== 'market' ? 'selected' : ''}>Risk policy estimate (stress)</option>
      <option value="market" ${tp.slippageModel === 'market' ? 'selected' : ''}>Market baseline estimate</option></select></label>
    <label class="f">Entry slippage (ticks)<input type="number" min="0" step="1" name="tp.entrySlipTicks" value="${esc(tp.entrySlipTicks ?? '')}" placeholder="account setting (1)"></label>
    <label class="f">Stop slippage (ticks)<input type="number" min="0" step="1" name="tp.stopSlipTicks" value="${esc(tp.stopSlipTicks ?? '')}" placeholder="account setting (2)"></label>
  </div>
  <details><summary>Basis-point slippage overrides</summary>
    <div class="form tester-form">
      <label class="f">Entry (bps)<input type="number" min="0" max="1000" step="any" name="tp.entrySlipBps" value="${esc(tp.entrySlipBps ?? '')}" placeholder="Half the stop estimate"></label>
      <label class="f">Protective stop (bps)<input type="number" min="0" max="1000" step="any" name="tp.stopSlipBps" value="${esc(tp.stopSlipBps ?? '')}" placeholder="Selected estimate"></label>
      <label class="f">Take-profit and other exits (bps)<input type="number" min="0" max="1000" step="any" name="tp.otherExitSlipBps" value="${esc(tp.otherExitSlipBps ?? '')}" placeholder="Same as the stop estimate"></label>
    </div><p class="muted small">Leave the tick override fields blank to use basis points. Account tick minimums still apply.</p></details>
  <p class="muted small" data-accounts ${simple ? 'hidden' : ''}>Uses each ticked practice account's balance, floor and sizing, exactly as live trading would.</p>
  <details><summary>How fills are worked out</summary><p class="muted small">The risk policy can add a safety margin to observed stop fills. The market baseline is a built-in estimate. With the overrides blank, the same allowance applies to all market exits, with half that allowance on entries.</p>
  <p class="muted small">Orders fill at the next bar's open, or at the signal bar's close when the script sets process_orders_on_close, as on TradingView. When one bar touches both, the stop is assumed hit first. Pyramiding is not supported: one position at a time.</p></details>`;
}

const testerLoads = new WeakMap();
async function strategyTester(s, datasets, collect, draft, host = $('#pane3')) {
  if (!host?.isConnected) return;
  const state = viewState, signal = renderRequest.signal, load = {};
  testerLoads.set(host, load);
  const current = () => host.isConnected && !signal.aborted && testerLoads.get(host) === load;
  const tp = { ...TESTER_DEFAULTS, ...(draft?.tester || s.tester || {}) };
  const testMarket = state.testMarket || s.symbol;
  const testTf = Number(state.testTf || s.timeframe);
  const imported = datasets.filter(d => d.source === 'csv' && d.symbol === testMarket && testTf % Number(d.timeframe) === 0);
  const selectedData = imported.find(d => d.id === state.testDataset);
  const [inst, allRuns, cov] = await Promise.all([
    api('/api/instruments', { signal }).catch(() => []),
    api('/api/runs', { signal }).catch(() => []),
    selectedData ? { ...selectedData, days: (Date.parse(selectedData.last) - Date.parse(selectedData.first)) / 86400000 }
      : api(`/api/history?symbol=${encodeURIComponent(testMarket)}&timeframe=${testTf}`, { signal }).catch(() => ({ bars: 0 })),
  ]);
  if (!current()) return;
  const markets = new Map(inst.map(i => [i.symbol, i.display || i.symbol]));
  for (const sym of [s.symbol, testMarket]) if (!markets.has(sym)) markets.set(sym, sym);
  const fee = inst.find(i => i.symbol === testMarket)?.takerFee;
  const runs = allRuns.filter(r => r.strategy === s.id).slice(0, 8);
  const estSec = Math.round(cov.bars * 0.009);   // about 9 ms a bar for a script with loops, measured
  const datasetId = selectedData?.id || `all-${testMarket}`;
  const period = viewState.testPeriod || (tp.from || tp.to ? 'custom' : 'all');
  const day = iso => iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
  host.innerHTML = `<div class="pg-grid">
    <div class="pn">
      <p class="fg-c">${cov.bars > 1 ? `<b>${fmt(cov.days, 0)} days of ${esc(testMarket)} prices</b> saved, ${day(cov.first)} to ${day(cov.last)}.` : `<b>Getting ${esc(testMarket)} prices…</b>`}
        <span class="muted">${cov.missingSlots ? `${cov.missingSlots.toLocaleString()} empty ${testTf}-minute slots in that span. ` : ''}${cov.filling?.kind === 'gaps' ? 'Filling flagged gaps in the background.' : cov.filling ? `Filling in older days in the background (back to ${cov.filling.oldest ? day(new Date(cov.filling.oldest).toISOString()) : '…'}).` : cov.gaps ? `${cov.gaps} gap${cov.gaps === 1 ? '' : 's'} flagged for backfill.` : ''}</span></p>
      ${cov.minuteSourceConflicts || cov.derivedCandleConflicts ? `<details><summary>Small price differences between saved sources</summary><p>${fmt(cov.minuteSourceConflicts || 0, 0)} saved minutes differ between Vest's trades and its candles${testTf === 1 ? '' : `, and ${fmt(cov.derivedCandleConflicts || 0, 0)} of Vest's ${testTf}-minute candles differ from ones built from minutes`}. Tests use the recorded minutes at 1 minute, and Vest's own candles at longer sizes.</p></details>` : ''}
      <div class="st-run">
        <label class="f" title="Live marks the market it trades">Test market<select id="bmarket">${[...markets].sort((a, b) => a[1].localeCompare(b[1])).map(([sym, display]) => `<option value="${esc(sym)}" ${sym === testMarket ? 'selected' : ''}>${esc(display)}${sym === s.symbol ? ', live' : ''}</option>`).join('')}</select></label>
        ${imported.length ? `<label class="f">Price source<select id="bdataset"><option value="">Vest saved history</option>${imported.map(d => `<option value="${esc(d.id)}" ${d.id === selectedData?.id ? 'selected' : ''}>${esc(d.label)}</option>`).join('')}</select></label>` : ''}
        <label class="f">Period<select id="bperiod">${[['all', `All ${fmt(cov.days || 0, 0)} days`], ['30', 'Last 30 days'], ['7', 'Last 7 days'], ['custom', 'Pick dates']].filter(([v]) => v === 'all' || v === 'custom' || Number(v) < (cov.days || 0)).map(([v, t]) => `<option value="${v}" ${period === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
        <label class="f" title="Live marks the bar size it trades">Bar size<select id="btf">${[...new Set([1, 3, 5, 15, 30, 60, 240, Number(s.timeframe)])].sort((a, b) => a - b).map(t => `<option value="${t}" ${t === testTf ? 'selected' : ''}>${t >= 60 ? t / 60 + (t === 60 ? ' hour' : ' hours') : t + ' min'}${t === Number(s.timeframe) ? ', live' : ''}</option>`).join('')}</select></label>
        <label class="f" data-custom hidden>From<input type="date" name="tp.from" value="${esc(tp.from ?? '')}"></label>
        <label class="f" data-custom hidden>To (inclusive)<input type="date" name="tp.to" value="${esc(tp.to ?? '')}"></label>
        <label class="f" data-custom hidden>Date time zone<select name="tp.dateZone">${testZoneOptions(tp.dateZone || 'UTC')}</select></label>
        <button type="button" class="btn" id="brun" ${cov.bars > 1 ? '' : 'disabled'}>Run test</button>
        ${(s.analysis?.inputs || []).some(optimisableInput) ? '<button type="button" class="btn" id="boptimiser">Optimiser</button>' : ''}</div>
      ${testMarket !== s.symbol || testTf !== Number(s.timeframe) ? `<p class="muted small">This test uses ${esc(testMarket)} on ${testTf}-minute bars. Live routing uses ${esc(s.symbol)} on ${esc(s.timeframe)}-minute bars.</p>` : ''}
      <div id="test-progress" hidden><div class="bar"><i style="width:0%"></i></div><p class="muted small" id="test-status"></p></div>
    </div>
    <div class="w8 pg-grid st-results" id="bres">${runs.length ? `<div class="pn"><div class="pn-head"><h2 class="pn-title">Earlier tests</h2></div><table class="list st-runs"><tbody>
        ${runs.map(r => `<tr class="click" data-prev="${esc(r.id)}" tabindex="0"><td><b>${esc(marketName(r.symbol))}, ${r.overall.trades} trade${r.overall.trades === 1 ? '' : 's'}</b><div class="fg-c">${esc(runSpan(r))}</div></td><td class="n"><b>${signed(r.overall.net)}</b><div class="fg-c">${when(r.created)}</div></td></tr>`).join('')}</tbody></table>
        </div>` : '<div class="empty">Press <b>Run test</b>. Results appear here.</div>'}</div>
    ${panel({ title: 'Inputs', cls: 'w4 st-inputs', body: `<div id="tinputs">${inputsHtml(s.analysis, draft?.params || s.params || {})}</div>
        ${stratFold('Test account', `${propertiesHtml(tp)}
          ${fee ? `<p class="fg-c">Vest's fee for ${esc(testMarket)}: ${fmt(Number(fee) * 100, 4)}% per side.</p>` : ''}`)}`, foot: '<button class="btn small">Save inputs and test account</button>' })}
    ${optimiserHtml(s.analysis)}
    <details class="pn" id="tv-check"><summary>Check against TradingView <span class="fg-l">compare it trade by trade</span></summary>
      <p class="muted">Lines this script’s trades up against TradingView’s, trade by trade, to show exactly where they differ.</p>
      <ol class="how-steps">
        <li>In TradingView, open <b>Strategy Tester, List of trades</b> and export it (the download arrow). Choose that file below.</li>
        <li>Also export the chart’s prices from the same symbol and bar size. Use the same script version, inputs, and enough earlier bars to warm up. Compare against standard candles with Bar Magnifier off for the closed-bar emulator.</li>
      </ol>
      <div class="tv-files">
        <label class="f">List of trades (CSV)<input type="file" id="tv-trades" accept=".csv,text/csv"></label>
        <label class="f">Chart data (CSV, optional)<input type="file" id="tv-chart" accept=".csv,text/csv"></label>
        <label class="f">Trade export time zone<select id="tv-zone"><option value="">Estimate from trades</option>${testZoneOptions(tp.dateZone && tp.dateZone !== 'UTC' ? tp.dateZone : '')}</select></label>
        <label class="f">Chart tick size (optional)<input type="number" step="any" min="0" id="tv-tick" placeholder="Vest tick size"></label>
        <button type="button" class="btn" id="tv-run">Compare</button></div>
      <div id="tv-progress" hidden><div class="bar"><i style="width:0%"></i></div><p class="muted small" id="tv-status"></p></div>
      <div id="tv-result"></div>
    </details></div>`;
  wireInputs(s.analysis);
  $('#tv-run').onclick = run(async () => {
    const tf = $('#tv-trades').files[0], cf = $('#tv-chart').files[0];
    if (!tf) throw new Error('Choose the List of trades file first.');
    const btn = $('#tv-run'); btn.disabled = true; btn.textContent = 'Comparing…';
    try {
      const body = { trades: await tf.text(), chart: cf ? await cf.text() : null, params: collect().params,
        timeframe: testTf, symbol: testMarket, chartZone: $('#tv-zone').value, chartTick: $('#tv-tick').value };
      const { job } = await api(`/api/strategies/${s.id}/compare`, { body });
      $('#tv-progress').hidden = false;
      let j;
      for (;;) {
        j = await api(`/api/datasets/jobs/${job}`);
        if (!$('#tv-progress')) return;
        $('#tv-progress .bar i').style.width = j.percent + '%';
        $('#tv-status').textContent = j.state === 'running' ? `Running the script: ${Number(j.done).toLocaleString()} of ${Number(j.bars).toLocaleString()} bars` : '';
        if (j.state !== 'running') break;
        await new Promise(r => setTimeout(r, 800));
      }
      $('#tv-progress').hidden = true;
      if (j.state === 'failed') throw new Error(j.error);
      $('#tv-result').innerHTML = tvCompareHtml(j.result);
    } finally { if (btn.isConnected) { btn.disabled = false; btn.textContent = 'Compare'; } }
  });
  const syncMode = () => {
    const simple = $('#tp-mode').value !== 'accounts';
    $$('[data-simple]').forEach(el => el.hidden = !simple);
    $$('[data-accounts]').forEach(el => el.hidden = simple);
  };
  $('#tp-mode').onchange = syncMode; syncMode();
  wireOptimiser(s, collect, datasetId, testTf);
  const show = r => { $('#bres').innerHTML = testerResultHtml(r); wireTesterResult(r); };
  $$('[data-prev]').forEach(row => row.onkeydown = e => { if (e.key === 'Enter') row.click(); });
  $$('[data-prev]').forEach(row => row.onclick = run(async () => show(await api(`/api/runs/${row.dataset.prev}`))));
  $('#boptimiser')?.addEventListener('click', () => {
    const panel = $('#opt-panel'); panel.open = true; panel.scrollIntoView({ block: 'start' });
  });
  const switchTest = (e, key, current) => {
    if ($('#test-progress:not([hidden]), #opt-progress:not([hidden]), #tv-progress:not([hidden])')) {
      e.target.value = current;
      return toast('Wait for the current test to finish before changing markets or bar size.');
    }
    const next = collect();
    const panel = $('#opt-panel');
    if (panel) next.optimiser = {
      open: panel.open, inputs: $$('[data-opt-pick]:checked').map(i => i.dataset.optPick),
      values: Object.fromEntries($$('[data-opt-values]').map(i => [i.dataset.optValues, i.value])),
      metric: $('#opt-metric').value, holdout: $('#opt-holdout').value, min: $('#opt-min').value,
    };
    $('#bmarket').disabled = true;
    $('#btf').disabled = true;
    if ($('#bdataset')) $('#bdataset').disabled = true;
    viewState[key] = e.target.value;
    strategyTester(s, datasets, collect, next);
  };
  $('#bmarket').onchange = e => switchTest(e, 'testMarket', testMarket);
  $('#btf').onchange = e => switchTest(e, 'testTf', testTf);
  if ($('#bdataset')) $('#bdataset').onchange = e => switchTest(e, 'testDataset', selectedData?.id || '');
  if (draft?.optimiser && $('#opt-panel')) {
    const opt = draft.optimiser;
    $('#opt-panel').open = opt.open;
    $$('[data-opt-pick]').forEach(i => { i.checked = opt.inputs.includes(i.dataset.optPick); });
    $$('[data-opt-values]').forEach(i => { i.value = opt.values[i.dataset.optValues] || ''; i.disabled = !opt.inputs.includes(i.dataset.optValues); });
    $('#opt-metric').value = opt.metric; $('#opt-holdout').value = opt.holdout; $('#opt-min').value = opt.min;
  }
  $('#brun').onclick = run(async () => {
    const btn = $('#brun');
    btn.disabled = true; btn.textContent = 'Testing…';
    $('#bres').innerHTML = `<div class="empty">Running the script over every bar, as it would have run live${estSec > 20 ? `. This many bars takes about ${estSec < 90 ? estSec + ' seconds' : Math.round(estSec / 60) + ' minutes'}; live trading carries on meanwhile` : ''}…</div>`;
    try {
      const body = collect();
      const { job } = await api(`/api/strategies/${s.id}/backtest`, { body: { dataset: datasetId, params: body.params, properties: { ...body.tester, timeframe: testTf }, background: true } });
      const box = $('#test-progress'); if (box) box.hidden = false;
      let j;
      for (;;) {
        j = await api(`/api/datasets/jobs/${job}`);
        if (!$('#test-progress')) return;  // left the page: the result is saved under Earlier tests
        $('#test-progress .bar i').style.width = j.percent + '%';
        $('#test-status').textContent = j.phase === 'waiting' ? 'Waiting for another test to finish…'
          : j.state === 'running' ? `Testing: ${Number(j.done).toLocaleString()} of ${Number(j.bars).toLocaleString()} bars, ${j.seconds} s` : '';
        if (j.state !== 'running') break;
        await new Promise(r => setTimeout(r, 800));
      }
      $('#test-progress').hidden = true;
      if (j.state === 'failed') throw new Error(j.error);
      const r = await api(`/api/runs/${j.run}`);
      s.tester = r.properties || body.tester;
      show(r);
      if (j.cached) toast('Same test as before. Showing the saved result instantly.');
    } catch (e) { if ($('#bres')) $('#bres').innerHTML = `<div class="banner bad">${esc(e.message)}</div>`; throw e; }
    finally { if (btn.isConnected) { btn.disabled = false; btn.textContent = 'Run test'; } }
  });
  const periodSync = () => {
    const v = $('#bperiod').value; viewState.testPeriod = v;
    $$('[data-custom]').forEach(el => el.hidden = v !== 'custom');
    if (v !== 'custom') {
      const from = v === 'all' ? '' : new Date(Date.now() - Number(v) * 86400000).toISOString().slice(0, 10);
      $('[name="tp.from"]').value = from; $('[name="tp.to"]').value = '';
    }
  };
  $('#bperiod').onchange = periodSync; periodSync();
  // A fill still running: look again in a little while so the day count grows on screen.
  const marketPicker = $('#bmarket');
  if (cov.filling) setTimeout(() => {
    if (marketPicker.isConnected && !marketPicker.disabled && !$('#test-progress:not([hidden]), #opt-panel[open], #tv-progress:not([hidden])')) {
      strategyTester(s, datasets, collect, collect());
    }
  }, 30000);
  // After Save and test: run as soon as there are prices (they arrive within a second or two).
  if (state.autorun && state.section === 'test') {
    if (cov.bars > 1) { state.autorun = false; $('#brun', host).click(); }
    else setTimeout(() => { if (current() && state.section === 'test') strategyTester(s, datasets, collect, undefined, host); }, 2000);
  }
}

const optimisableInput = i => ['int', 'float', 'bool'].includes(i.type) || (i.type === 'string' && i.options?.length);

function optimiserHtml(analysis) {
  const inputs = (analysis?.inputs || []).filter(optimisableInput);
  if (!inputs.length) return '';
  return `<details class="pn" id="opt-panel"><summary>Optimiser and robustness <span class="fg-l">try many input values at once</span></summary>
    <p class="muted small">Choose the Pine inputs to vary and enter comma-separated values such as 10, 12, 14. The optimiser uses the period, bar size, and account costs above. It ranks up to 32 combinations on the earlier bars and tests the winner on the later bars.</p>
    <div class="tv-files">${inputs.map(i => `<div class="f"><label class="toggle"><input type="checkbox" data-opt-pick="${esc(i.name)}"> ${esc(i.title)}</label>
      <input type="text" data-opt-values="${esc(i.name)}" aria-label="Values for ${esc(i.title)}" placeholder="${esc(i.options?.join(', ') || (i.type === 'bool' ? 'true, false' : `Default ${i.default ?? ''}`))}" disabled></div>`).join('')}</div>
    <div class="tv-files">
      <label class="f">Rank training by<select id="opt-metric"><option value="net">Net profit</option><option value="expectancy">Average trade</option><option value="returnToDrawdown">Net profit relative to drawdown</option></select></label>
      <label class="f">Holdout (%)<input id="opt-holdout" type="number" min="20" max="50" value="30"></label>
      <label class="f">Minimum training trades<input id="opt-min" type="number" min="1" max="1000" value="10"></label>
      <button type="button" class="btn" id="opt-run">Run optimiser</button></div>
    <div id="opt-progress" hidden><div class="bar"><i style="width:0%"></i></div><p class="muted small" id="opt-status"></p></div>
    <div id="opt-result"></div></details>`;
}

function wireOptimiser(s, collect, dataset, timeframe) {
  const btn = $('#opt-run');
  if (!btn) return;
  const out = $('#opt-result'), box = $('#opt-progress');
  $$('[data-opt-pick]').forEach(pick => {
    const field = $(`[data-opt-values="${CSS.escape(pick.dataset.optPick)}"]`);
    pick.onchange = () => { field.disabled = !pick.checked; if (pick.checked) field.focus(); };
  });
  btn.onclick = run(async () => {
    const inputs = Object.fromEntries($$('[data-opt-values]:not(:disabled)').map(el => [el.dataset.optValues, el.value.split(',').map(v => v.trim()).filter(Boolean)]));
    if (!Object.keys(inputs).length) throw new Error('Choose at least one input to vary.');
    const body = collect();
    const search = { inputs, metric: $('#opt-metric').value, holdout: $('#opt-holdout').value, minTrades: $('#opt-min').value };
    btn.disabled = true; box.hidden = false; out.innerHTML = '';
    try {
      const { job } = await api(`/api/strategies/${s.id}/optimise`, { body: { dataset, params: body.params, properties: { ...body.tester, timeframe }, search } });
      for (;;) {
        const j = await api(`/api/datasets/jobs/${job}`);
        if (!box.isConnected) return;
        box.querySelector('i').style.width = j.percent + '%';
        box.querySelector('p').textContent = j.total ? `${j.phase === 'holdout' ? 'Validating' : 'Testing settings'}, ${j.done} of ${j.total} runs, ${j.seconds} s` : 'Preparing price history…';
        if (j.state === 'failed') throw new Error(j.error);
        if (j.state === 'done') {
          out.innerHTML = optimiserResultHtml(j.result, s.analysis);
          V.wireCharts(out);
          wireOptimiserEquity(out, j.result);
          out.querySelector('[data-opt-load]')?.addEventListener('click', () => {
            for (const [key, value] of Object.entries(j.result.winner.inputs)) {
              const el = $(`[data-param="${CSS.escape(key)}"]`);
              if (!el) continue;
              if (el.type === 'checkbox') el.checked = value; else el.value = value;
              el.dispatchEvent(new Event('input', { bubbles: true }));
            }
            toast('Winner loaded into tester inputs. Save only if you want to keep these settings.');
          });
          break;
        }
        await new Promise(r => setTimeout(r, 900));
      }
    } catch (e) {
      if (out.isConnected) out.innerHTML = `<div class="banner bad">${esc(e.message)}</div>`;
    } finally { btn.disabled = false; box.hidden = true; }
  });
}

function wireOptimiserEquity(out, result) {
  const plot = out.querySelector('[data-opt-equity]');
  if (!plot) return;
  const picks = [...out.querySelectorAll('[data-opt-curve]')];
  const draw = () => {
    const selected = picks.filter(el => el.checked);
    picks.forEach(el => { el.disabled = !el.checked && selected.length === 3; });
    const series = selected.map(el => ({ name: el.dataset.optLabel, points: result.rows[Number(el.dataset.optCurve)].equity }));
    plot.innerHTML = series.length ? V.equityChart('optimiser-training-equity', series, [{ label: '', value: 0 }],
      { label: 'Training equity by optimiser setting' }) : '<div class="empty">Select a setting below to see its equity curve.</div>';
    V.wireCharts(plot);
  };
  picks.forEach(el => {
    el.addEventListener('input', e => e.stopPropagation());
    el.addEventListener('change', draw);
  });
  draw();
}

function optimiserResultHtml(r, analysis) {
  const titles = Object.fromEntries((analysis?.inputs || []).map(i => [i.name, i.title]));
  const label = inputs => Object.entries(inputs).map(([k, v]) => `${titles[k] || k} = ${v}`).join(', ');
  const period = p => `${esc(when(p.from))} to ${esc(when(p.to))}, ${p.bars.toLocaleString()} bars${p.missingSlots ? `, ${p.missingSlots.toLocaleString()} empty slots` : ''}`;
  const cells = s => `<td class="n">${s.trades}</td><td class="n">${s.winRate == null ? '—' : fmt(s.winRate * 100, 1) + '%'}</td><td class="n">${signed(s.net)}</td><td class="n">${money(s.expectancy)}</td><td class="n">${money(s.maxDrawdown)}</td>`;
  const columns = '<th class="n">Trades</th><th class="n">Win rate</th><th class="n">Net P/L</th><th class="n">Avg trade</th><th class="n">Max drawdown</th>';
  const mc = r.validation.winner?.monteCarlo;
  const canPlot = row => !row.error && row.equity?.length > 1;
  const available = r.rows.map((row, i) => canPlot(row) ? i : -1).filter(i => i >= 0);
  const baseline = available.find(i => r.rows[i].baseline);
  const selected = new Set([baseline, ...available.filter(i => i !== baseline)].filter(i => i != null).slice(0, 3));
  const holdoutSeries = Object.entries(r.validation).filter(([key, v]) => canPlot(v) && (key !== 'baseline' || !r.winner?.baseline))
    .map(([key, v]) => ({ name: key === 'baseline' ? 'Current inputs' : 'Training winner', points: v.equity }));
  return `<p class="muted small">Training ${period(r.training)}<br>Holdout ${period(r.holdout)}. Each period starts flat. Equity charts include open P&amp;L. The tables count completed trades.</p>
    ${r.historyFingerprint ? `<p class="muted small" title="${esc(r.historyFingerprint)}">Candle data ID ${esc(r.historyFingerprint.slice(0, 12))}</p>` : ''}
    ${r.winner ? `<p><b>Training winner</b>, ${esc(label(r.winner.inputs))} <button type="button" class="btn small" data-opt-load>Load into inputs</button></p>` : `<div class="banner warn">No setting qualified. Each needs ${r.minTrades} completed training trades and a successful script run.</div>`}
    ${available.length ? '<h4>Training equity by setting</h4><p class="muted small">Select up to three settings below to compare their change in equity from the starting balance.</p><div data-opt-equity></div>' : ''}
    <div class="st-scroll"><table class="list compact"><thead><tr>${available.length ? '<th>Chart</th>' : ''}<th>Training settings</th>${columns}</tr></thead>
    <tbody>${r.rows.map((row, i) => {
      const name = `${row.baseline ? 'Current inputs, ' : ''}${label(row.inputs)}`;
      const pick = canPlot(row) ? `<input type="checkbox" data-opt-curve="${i}" data-opt-label="${esc(name)}" aria-label="Plot ${esc(name)}" ${selected.has(i) ? 'checked' : ''}>` : '';
      return `<tr>${available.length ? `<td>${pick}</td>` : ''}<td>${r.winner && i === 0 ? '<b>Winner</b>, ' : ''}${esc(name)}${row.error ? `<div class="neg-v small">${esc(row.error.message)}</div>` : row.score == null ? '<div class="muted small">Too few trades</div>' : ''}</td>${cells(row.training)}</tr>`;
    }).join('')}</tbody></table></div>
    ${r.winner ? `<h4>Holdout results</h4><div class="st-scroll"><table class="list compact"><thead><tr><th>Settings</th>${columns}</tr></thead><tbody>${Object.entries(r.validation).map(([key, v]) => `<tr><td>${key === 'winner' ? 'Training winner' : 'Current inputs'}${v.error ? `<div class="neg-v small">${esc(v.error.message)}</div>` : ''}</td>${cells(v.stats)}</tr>`).join('')}</tbody></table></div>
      ${holdoutSeries.length ? `<h4>Holdout equity</h4>${V.equityChart('optimiser-holdout-equity', holdoutSeries, [{ label: '', value: 0 }], { label: 'Holdout equity for the training winner and current inputs' })}` : ''}
      <details><summary>Monte Carlo on the winner’s holdout trades</summary>${mc?.samples ? `${mc.chart ? `<p class="muted small">Cumulative net P&amp;L by realised exit, starting at $0. Hover over the chart to see the values at that step.</p>${V.monteCarloChart(mc.chart)}` : ''}
      <p>Final net P&amp;L at the 5th, 50th and 95th percentiles, <b>${mc.netPercentiles.map(x => money(x)).join(' / ')}</b>${mc.chart ? `<br>Final P&amp;L standard deviation, <b>${money(mc.chart.steps.at(-1).sd)}</b>` : ''}<br>95th percentile realised drawdown, <b>${money(mc.drawdown95)}</b><br>Paths ending in a loss, <b>${fmt(mc.lossShare * 100, 1)}%</b></p><p class="muted small">${mc.samples.toLocaleString()} resamples of ${mc.observations} observed outcomes in blocks of ${mc.block}. The result describes this sample.${mc.observations < 20 ? ' The holdout sample is small.' : ''}</p>` : '<p class="muted small">Monte Carlo needs at least five distinct holdout exits and a complete, error-free trade sample.</p>'}</details>` : ''}
    ${testerAssumptionsHtml(r.executionAssumptions)}`;
}


// Trade by trade: what matched TradingView, what only one side took. Times are shown in the
// chart's own time zone (found from the file), so they read the same as TradingView's list.
function tvCompareHtml(r) {
  const off = r.offsetHours * 3600000;
  const tz = r.chartZone || `estimated UTC${r.offsetHours >= 0 ? '+' : '−'}${Math.abs(r.offsetHours)}`;
  const formatter = r.chartZone ? new Intl.DateTimeFormat(undefined, { timeZone: r.chartZone, dateStyle: 'short', timeStyle: 'short' }) : null;
  const at = ms => ms == null ? '—' : formatter ? formatter.format(ms) : new Date(ms + off).toISOString().slice(0, 16).replace('T', ' ');
  const side = d => d > 0 ? 'Long' : 'Short';
  const bars = n => n == null ? '—' : n === 0 ? '<span class="pos-v">same bar</span>' : `<span class="neg-v">${n > 0 ? '+' : ''}${Number(n.toFixed(2))} bar${Math.abs(n) === 1 ? '' : 's'}</span>`;
  const px = v => v == null ? '—' : `${v > 0 ? '+' : ''}${fmt(v, 2)}`;
  const pct = r.tvTrades ? Math.round(100 * r.exact / r.tvTrades) : 0;
  const head = !r.tvTrades ? '<div class="banner warn">No completed TradingView trades fall inside the available chart data.</div>'
    : `<div class="banner ${r.matchingFills === r.tvTrades && !r.oursOnly.length ? 'ok' : pct >= 80 ? 'warn' : 'bad'}"><b>${r.exact} of ${r.tvTrades} trades match on direction and bars</b>, ${r.matchingFills} also match on both prices within half a tick. ${r.tvOnly.length} only on TradingView, ${r.oursOnly.length} only here.</div>`;
  const c = r.priceCheck;
  const why = c ? `<p class="muted small">Chart vs Vest candles, ${c.sameTime.toLocaleString()} shared timestamps, ${c.differentOHLC.toLocaleString()} with different OHLC, ${c.onlyChart.toLocaleString()} only in the chart and ${c.onlyVest.toLocaleString()} only on Vest within the overlap.${c.firstDifference == null ? '' : ` First price difference ${esc(at(c.firstDifference))}.`}</p>`
    : r.source.startsWith('Vest') ? '<p class="muted small">This comparison uses Vest candles. Add the chart export to check whether the price data accounts for the difference.</p>' : '';
  const fills = r.fillCheck;
  return `${head}
    <p class="muted small">Ran on ${esc(r.source)}, ${Number(r.bars).toLocaleString()} ${r.timeframe}-minute bars, trade export ${esc(tz)}, chart tick ${esc(r.tick)}. ${r.ordersOnClose ? 'Market entries use the signal bar’s close.' : 'Market entries use the next bar’s open.'}${r.excluded ? ` ${r.excluded} exported trades were open or outside the available bars.` : ''}</p>${why}
    ${fills && (fills.outsideCandle || fills.missingCandles) ? `<p class="muted small">TradingView fills versus the replay candles, ${fills.outsideCandle} prices outside the candle’s high–low range, ${fills.missingCandles} timestamps without a candle.</p>` : ''}
    ${testerFillSettingsHtml(r.unsimulatedFillSettings)}
    ${r.error ? `<div class="banner bad">The script stopped on line ${esc(r.error.line ?? '?')}: ${esc(r.error.message)}</div>` : ''}
    <div class="st-scroll"><table class="list compact"><thead><tr><th>Trade</th><th>TradingView entry</th><th>Here</th><th class="n">Entry price diff</th><th>Exit</th><th class="n">Exit price diff</th></tr></thead><tbody>
      ${[...r.pairs.map(p => ({ k: p.tv.entryTime, html: `<tr><td>${side(p.tv.dir)}</td><td>${at(p.tv.entryTime)}</td><td>${bars(p.entryBars)}</td><td class="n">${px(p.entryDiff)}</td><td>${bars(p.exitBars)}</td><td class="n">${px(p.exitDiff)}</td></tr>` })),
        ...r.tvOnly.map(t => ({ k: t.entryTime, html: `<tr class="miss"><td>${side(t.dir)}</td><td>${at(t.entryTime)}</td><td colspan="4"><span class="neg-v">Only on TradingView</span> <span class="muted small">exit ${at(t.exitTime)}</span></td></tr>` })),
        ...r.oursOnly.map(o => ({ k: o.entryTime, html: `<tr class="miss"><td>${side(o.dir)}</td><td class="muted">—</td><td colspan="4"><span class="neg-v">Only here</span> <span class="muted small">entry ${at(o.entryTime)}, exit ${at(o.exitTime)}</span></td></tr>` }))]
        .sort((a, b) => a.k - b.k).map(x => x.html).join('')}</tbody></table></div>`;
}

function testerFillSettingsHtml(settings) {
  if (!settings?.length) return '';
  const labels = { calc_on_order_fills: 'recalculation immediately after a fill', use_bar_magnifier: 'Bar Magnifier' };
  return `<p class="muted small">This script requests ${esc(settings.map(k => labels[k]).join(' and '))} in TradingView. The local script evaluates at candle close, so its exits and later entries can differ.</p>`;
}

// What a test covered, in words: '12.4 days of 5-minute bars, 22 Oct to 4 Nov'.
function runSpan(r) {
  if (!r.from || !r.to) return r.datasetLabel || '';
  const d = (new Date(r.to) - new Date(r.from)) / 86400000;
  const day = x => new Date(x).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const tf = Number(r.timeframe);
  return `${fmt(d, 1)} days of ${tf >= 60 ? tf / 60 + '-hour' : tf + '-minute'} bars, ${day(r.from)} to ${day(r.to)}`;
}
const datasetName = l => String(l || '').replace(/, saved history, [\d.]+ days/, ' history');

const pct = v => (num(v) === null ? '—' : `${num(v) > 0 ? '+' : ''}${fmt(v, 2)}%`);
const holdWords = m => m === null || m === undefined ? '—' : m < 120 ? `${fmt(m, 0)} min` : m < 2880 ? `${fmt(m / 60, 1)} h` : `${fmt(m / 1440, 1)} days`;

// A run with no trades at all usually means the script never finished warming up its
// indicators, not that it is broken. Say so, with the numbers, instead of an empty result.
function noTradesHtml(r) {
  const days = r.from && r.to ? (new Date(r.to) - new Date(r.from)) / 86400000 : null;
  const s = (OV?.strategies || []).find(x => x.id === r.strategy);
  const params = { ...Object.fromEntries((s?.analysis?.inputs || []).map(i => [i.name, i.default])), ...(r.params || {}) };
  const higher = (s?.analysis?.inputs || []).filter(i => i.type === 'timeframe')
    .map(i => ({ title: i.title, mins: /^\d+$/.test(String(params[i.name])) ? Number(params[i.name]) : String(params[i.name]).toUpperCase() === 'D' ? 1440 : null }))
    .filter(i => i.mins && i.mins > Number(r.timeframe));
  const longest = (s?.analysis?.inputs || []).filter(i => i.type === 'int' && /length|period|len\b/i.test(i.title)).reduce((m, i) => Math.max(m, Number(params[i.name]) || 0), 0);
  return `<div class="banner warn"><b>No trades in this test.</b> The script ran without errors over ${r.bars?.toLocaleString?.() ?? r.bars} bars, about ${fmt(r.bars * r.timeframe / 60, 0)} hours of trading${days ? ` spread over ${fmt(days, 1)} days` : ''}, but never entered.
    ${higher.length ? `Its higher-timeframe data (${higher.map(h => `${esc(h.title)}: ${h.mins >= 60 ? fmt(h.mins / 60, 0) + 'h' : h.mins + 'm'}`).join(', ')}) is warmed up from Vest’s own history, as on TradingView, so the likely reason is that its entry conditions did not line up in this short period. ` : ''}${longest ? `Indicators on the chart’s own bars (lengths up to ${longest}) still use the first ${longest} bars to warm up. ` : ''}
    A TradingView chart covers months; for a like-for-like comparison, press <b>Go further back</b> above to add more days (it fills in the background). The <b>Signals not taken</b> tab shows any signal that was blocked.</div>`;
}

// Compare the local script simulation with the account's sizing and fill model.
function scriptVsAutopilotHtml(r) {
  const sc = r.script?.summary, st = r.script?.trades || [];
  if (!sc || !sc.trades) return '';
  const o = r.overall || {};
  const byEntry = new Map((r.trades || []).map(t => [new Date(t.entryAt).getTime(), t]));
  const cut = st.filter(x => x.points > 0 && /^stop/.test(byEntry.get(x.entryTime)?.reason || ''));
  const cutPts = cut.reduce((m, x) => m + x.points, 0);
  const none = r.defaultStops?.count || 0;
  const endCloses = (r.trades || []).filter(t => t.reason === 'end of data').length;
  const scriptWins = st.filter(x => x.points > 0).length;
  return `<div class="pn"><h2 class="pn-title">Script against account</h2>
    <div class="st-figs">
      <div class="fg"><span class="fg-l">Local script simulation</span><span class="fg-v">${sc.netPoints > 0 ? '+' : ''}${fmt(sc.netPoints, 1)} points</span>
        <span class="fg-c">${sc.trades} completed trades, ${scriptWins} winners, 1 unit, ideal fills, no costs</span></div>
      <div class="fg"><span class="fg-l">Account simulation</span><span class="fg-v">${money(o.net)}</span>
        <span class="fg-c">${o.trades} trades, ${o.wins ?? 0} winners, fees ${money(o.fees)}${endCloses ? `, ${endCloses} closed at end of data` : ''}</span></div></div>
    ${none ? `<p>${none === o.trades ? `<b>Every stop here was placed by Autopilot</b>, because none of the script’s entries carried one.` : `${none} of ${o.trades} stops were placed by Autopilot.`}
      ${cut.length ? ` <b class="neg-v">${cut.length} of the script’s ${scriptWins} winners (${fmt(cutPts, 0)} points) were stopped out early</b> by that stop before the script closed them.` : ''}
      The stop is set under <button type="button" class="btn small" data-goto-tab="settings">Accounts &amp; risk</button></p>` : ''}
  </div>`;
}

function testerAssumptionsHtml(a) {
  if (!a) return '';
  return `<details class="pn"><summary>Execution assumptions</summary>
    <p class="muted small">Signals fill at ${esc(a.entryTiming)}, ${esc(a.feePct)}% fee per side. An exit triggered at the open fills before later price moves. If both levels are hit later in the bar, the model assumes the stop fills first.</p>
    ${testerFillSettingsHtml(a.unsimulatedFillSettings)}
    ${a.accounts.map(p => `<p class="muted small"><b>${esc(p.label)}</b>, entry ${fmt(p.entryBps ?? Number(p.stopBps) / 2, 2)} bps with a ${esc(p.entryTicks)}-tick minimum. Protective stop ${fmt(p.stopBps, 2)} bps (${esc(p.slippageSource)}), other market exits ${fmt(p.otherExitBps ?? p.stopBps, 2)} bps, both with a ${esc(p.stopTicks)}-tick minimum. Sizing reserves ${esc(p.fundingHoursReserved)} hours of funding at ${esc(p.fundingPctPerHour)}% per hour. The simulation charges either side that stress rate for each hour boundary held.</p>`).join('')}
    <p class="muted small">The strategy’s stop and target set the exit triggers when provided. The planned risk budget sizes the order. Gaps and longer funding charges can increase the realised loss. The candles cannot show historical bid and ask, alert latency, partial fills or the actual funding payments.</p></details>`;
}

const TCHART_RUNS = {};
// Futures accounts: how the account manager sizes whole contracts, spelled out per account.
function futuresPositionLevels(account, position, review) {
  const contract = String(position.contract || '').match(/^(MNQ|MES|MGC|NQ|ES|GC)[FGHJKMNQUVXZ]\d{1,4}$/i);
  if (!contract || account.connection?.state !== 'live' || position.futuresMarkSource === 'unknown') return null;
  const products = { MNQ: [2, .25], MES: [5, .25], MGC: [10, .1], NQ: [20, .25], ES: [50, .25], GC: [100, .1] };
  const [pointValue, tick] = products[contract[1].toUpperCase()];
  const qty = num(position.contracts);
  const mark = num(position.futuresMark), entry = num(position.entry);
  const equity = num(account.snapshot?.equity);
  if (!qty || !mark || equity == null) return null;
  const verified = review?.verified;
  const cloud = verified?.day === review?.day && verified?.state === 'active' && num(verified.baseline) === num(review?.baseline) && num(verified.baseline) != null && num(verified.target) != null;
  const rules = account.tradovateRules || {}, status = account.connection?.rules || {};
  const adjusted = status.target?.adjustedGoal;
  const planGoal = account.kind === 'evaluation' && num(account.original) != null && num(rules.profitTarget) > 0
    ? num(account.original) + Math.max(num(adjusted) || 0, num(rules.profitTarget) + (num(rules.profitBuffer) || 0)) : null;
  const goal = cloud ? num(verified.baseline) + num(verified.target) : planGoal;
  const floor = num(status.maxLoss?.floor), allowance = num(status.maxLoss?.drawdown);
  const start = num(account.snapshot?.brokerStartOfDay), dailyStop = num(status.dailyLoss?.limit);
  const maxLossStop = floor;
  const dailyEquityStop = start != null && dailyStop != null ? start - dailyStop : null;
  const dailyLimit = num(status.dailyLoss?.limit);
  const dailyFail = start != null && dailyLimit != null ? start - dailyLimit : null;
  const stops = [maxLossStop, dailyEquityStop].filter(v => v != null);
  const accountStop = stops.length ? Math.max(...stops) : null;
  const trigger = level => {
    if (level == null) return null;
    const ideal = mark + (level - equity) / (qty * pointValue);
    const price = (qty > 0 ? Math.ceil(ideal / tick - 1e-9) : Math.floor(ideal / tick + 1e-9)) * tick;
    return price > 0 ? price : null;
  };
  const working = value => value == null || num(value) == null ? null : {
    equity: equity + (num(value) - mark) * qty * pointValue,
    pnl: entry == null ? null : (num(value) - entry) * qty * pointValue,
  };
  return { goal, goalPrice: goal != null && equity < goal ? trigger(goal) : null, accountStop,
    accountStopPrice: accountStop != null && equity > accountStop ? trigger(accountStop) : null,
    failure: { floor, floorPrice: trigger(floor), daily: dailyFail, dailyPrice: trigger(dailyFail) },
    stop: working(position.futuresStop), target: working(position.futuresTarget),
    markPnl: entry == null ? null : (mark - entry) * qty * pointValue,
    label: cloud ? 'Cloud profit stop' : 'Evaluation goal', equity };
}

function manualPositionProtection(account, p, levels, fresh) {
  if (!levels || account.environment !== 'tradovate') return '';
  const threshold = (name, value, equity) => ruleRow(name, value == null ? '—' : '≈ ' + fmt(value, 2), equity == null ? '' : `${money(equity)} equity`);
  const failure = levels.failure || {};
  const editable = fresh && !VIEW_MODE && !OV.readOnly && account.route === 'crosstrade'
    && !p.strategy && p.futuresStop == null && p.futuresTarget == null;
  return `<details class="section-options mgr-protection" data-protection-details="${esc(p.positionId || '')}">
    <summary>${editable ? 'Account thresholds and place protection' : 'Account thresholds'}</summary>
    <dl class="fx">
      ${levels.stop ? ruleRow('Account value at the stop', '≈ ' + money(levels.stop.equity)) : ''}${levels.target ? ruleRow('Account value at the target', '≈ ' + money(levels.target.equity)) : ''}
      ${threshold('Max-loss breach', failure.floorPrice, failure.floor)}
      ${threshold(account.tradovateRules?.dailyLossHard ? 'Daily-loss breach' : 'Daily limit, stops the day', failure.dailyPrice, failure.daily)}
      ${threshold(levels.label, levels.goalPrice, levels.goal)}
    </dl>
    ${editable ? `<form class="mgr-protection-form" data-protect-position="${esc(account.id)}"
      data-contract="${esc(p.contract)}" data-contracts="${esc(p.contracts)}">
      <label class="f">Stop-market price<input name="stop" type="number" min="0" step="any" required></label>
      <label class="f">Take-profit limit (optional)<input name="target" type="number" min="0" step="any"></label>
      <div><button class="btn small" type="submit">Review exit orders</button></div>
      <p class="muted small">This applies only to ${esc(p.contract)} in this account. Review the working orders in Tradovate after submitting.</p>
    </form>` : ''}
  </details>`;
}

function managerLivePositions(accounts, reviewRows) {
  const lookup = new Map((reviewRows || []).map(r => [r.id, r]));
  const rows = [], alerts = [];
  let openPnl = 0, pnlAccounts = 0;
  for (const account of accounts) {
    const positions = (account.snapshot?.positions || []).filter(p => num(p.qty));
    const fresh = account.connection?.state === 'live';
    if (fresh) for (const alert of account.snapshot?.manualProtectionAlerts || []) {
      alerts.push(`<div role="status">${acctNote('warn', `${esc(alert.message)} <small>${esc(futuresName(alert.contract))}, ${acctName(account)}</small>`)}</div>`);
    }
    const brokerPnl = fresh ? num(account.snapshot?.openPnL) : null;
    // the firm's own figure, or the sum of the trades when every one has a price
    const parts = positions.map(p => num(brokerTrade(account, p).pnl)), accountPnl = brokerPnl ?? (parts.includes(null) ? null : parts.reduce((n, v) => n + v, 0));
    if (positions.length && accountPnl != null) {
      openPnl += accountPnl;
      pnlAccounts++;
    }
    for (const p of positions) {
      const levels = account.environment === 'tradovate' ? futuresPositionLevels(account, p, lookup.get(account.id)) : null;
      rows.push(`<article>${openTradeHtml(account, p, `${brokerBadge(brokerOf(account))}${acctName(account)}`, lookup.get(account.id))}${manualPositionProtection(account, p, levels, fresh)}</article>`);
    }
  }
  if (!rows.length && !alerts.length) return '';         // the panel beside the chart already says there are none
  return panel({ title: 'Open positions', icon: 'bolt', cls: 'mgr-now', link: pnlAccounts ? `<span class="fg-l">Total <b class="${signCls(openPnl)}">${signed(openPnl)}</b></span>` : '',
    body: alerts.join('') + (rows.length ? `<div class="ov-open">${rows.join('')}</div>` : '') + (rows.some(r => r.includes('≈')) ? '<p class="fg-c" title="Other positions are held at their current marks. Fees and slippage are not included.">Levels marked ≈ are estimates before fees and slippage.</p>' : '') });
}

function managerSessionPnl(accounts, day) {
  const futures = accounts.filter(a => a.environment === 'tradovate').sort((a, b) => a.id.localeCompare(b.id));
  const measured = futures.filter(a => a.connection?.state === 'live' && a.snapshot?.at
    && [a.snapshot?.realizedPnL, a.snapshot?.openPnL].every(v => v != null && Number.isFinite(num(v))));
  const key = day && measured.length ? day + ':' + measured.map(a => a.id).join(',') : null;
  let trail = renderManager.sessionTrail;
  if (key && (!trail || trail.key !== key)) trail = renderManager.sessionTrail = { key, points: [] };
  const realized = measured.reduce((total, a) => total + num(a.snapshot.realizedPnL), 0);
  const open = measured.reduce((total, a) => total + num(a.snapshot.openPnL), 0);
  const total = realized + open;
  if (key) {
    const stamp = Math.max(...measured.map(a => Date.parse(a.snapshot.at)));
    const last = trail.points.at(-1);
    if (Number.isFinite(stamp) && (!last || stamp - last[0] >= 9500)) {
      trail.points = [...trail.points.slice(-719), [stamp, total]];
    }
  }
  const points = key && trail ? [...trail.points] : [];
  const latest = Math.max(...measured.map(a => Date.parse(a.snapshot.at)));      // the line ends on the figure shown above it
  if (points.length && latest > points.at(-1)[0]) points.push([latest, total]);
  // Seconds while the line is short, or every label along the axis is the same minute.
  const short = points.length > 1 && points.at(-1)[0] - points[0][0] < 480000;
  const labelTime = time => new Date(time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', ...(short ? { second: '2-digit' } : {}) });
  const opens = Date.parse(OV.tradovate?.session?.times?.opensAt || ''), at = d => `${new Date(d).toLocaleDateString(undefined, { weekday: 'long' })} ${new Date(d).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}`;
  const waiting = opens > Date.now() ? `Futures are closed. The line starts ${at(opens)} your time.` : '';
  const sums = {};
  for (const a of futures) for (const [d, v] of Object.entries(a.dayHistory || {})) if (Number.isFinite(num(v)) && num(v) !== null) sums[d] = (sums[d] || 0) + num(v);
  const ended = Object.keys(sums).sort().at(-1);      // drawn only while closed: the saved result stands, the broker may already count from zero
  if (day && !(day in sums) && measured.length && !(ended && Math.abs(sums[ended] - total) < .01)) sums[day] = total;
  const past = [[0, 0]], days = Object.keys(sums).sort(); past.names = ['Start'];
  for (const d of days) { past.push([past.length, past.at(-1)[1] + sums[d]]); past.names.push(new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })); }
  const chart = points.length > 1 && !(waiting && points.every(p => p[1] === points[0][1]))
    ? V.equityChart('manager-session-pnl', [{ name: 'Futures session P&L', points }], [{ label: 'Flat', value: 0 }],
      { height: 178, label: 'Observed futures session profit and loss', xLabel: labelTime })
    : waiting && past.length > 1 ? `${V.equityChart('manager-sessions', [{ name: 'Past sessions', points: past }], [], { height: 158, startMark: true, label: 'Futures results by session', xTicks: past.map((_, n) => n), xLabel: n => past.names[Math.round(n)] || '' })}<p class="fg-c">Every session so far on ${futures.length === 1 ? 'this account' : 'these accounts'}. The live line starts ${at(opens)} your time.</p>`
    : `<div class="mgr-chart-empty"><p>${waiting ? waiting : measured.length ? Date.now() - latest > 300000 ? `Last broker read ${ago(new Date(latest).toISOString())}. The line draws with the next ones.` : 'The line starts drawing here in a few seconds.' : 'Waiting for a broker P&amp;L read.'}</p></div>`;
  return futures.length ? panel({ cls: 'w8 mgr-pnl', attrs: 'aria-label="Live futures session P&amp;L"', title: 'Futures session P&amp;L', icon: 'health',
    body: figure({ label: 'Made or lost this session', value: measured.length ? signed(total) : '—', tone: measured.length ? signCls(total) : '', hero: true,
      caption: `${measured.length ? `Realized ${signed(realized)}, open ${signed(open)}. ` : ''}${measured.length} of ${futures.length} account${futures.length === 1 ? '' : 's'} reporting` }) + chart }) : '';
}

// The panel beside the timeline: can the accounts trade right now, and is the link up.
function managerStatePanel(real, links, reviewRows, alone) {
  const states = real.map(a => ({ a, e: managerEntryStatus(a) })), n = key => states.filter(s => s.e.key === key).length;
  const up = links.every(c => c.state === 'connected'), held = real.reduce((t, a) => t + (a.snapshot?.positions || []).filter(p => num(p.qty)).length, 0);
  const auto = (reviewRows || []).filter(r => r.automatic).length, set = (reviewRows || []).filter(r => r.verified).length;
  return panel({ cls: alone ? '' : 'w4', title: 'Trading accounts', icon: 'manager',
    body: figure({ label: 'Ready to trade', value: `${n('ready')} <small>of ${real.length}</small>` })
      + facts([n('blocked') && ['Waiting', n('blocked')], n('disarmed') && ['Switched off', n('disarmed')], ['Open trades', held || 'None'],
        links.length && ['CrossTrade', acctStatusTag(up ? 'ok' : 'warn', up ? 'Connected' : 'Reconnecting')],
        auto && ['Goal and trail set', `${set} of ${auto}`, set < auto ? 'warn-v' : '', 'CrossTrade runs the profit goal and trail']]),
    foot: `<details data-protection-details="sizing"><summary>How sizes are set</summary>${facts([['Vest', 'By dollar risk'], ['Futures', 'Whole contracts'], ['Futures goal and trail', 'Run by CrossTrade']])}</details>` });
}

// One row per account. st is managerEntryStatus (or practice), more is what opens under the row.
function managerRow({ a, kind, st, today, goal = '—', goalTone = '', trail = '—', left, total, notes = '', more = '', open }) {
  const tone = { ready: 'ok', blocked: 'warn' }[st.key] || 'off';
  return `<div class="mgr-item"><button type="button" class="rw click mgr-row" data-mgr-select="${esc(a.id)}" aria-expanded="${open}">
      <span class="rw-name" title="${esc(a.label || '')}"><b>${brokerBadge(brokerOf(a))}${acctName(a)}</b><span>${kind}</span></span>
      <span class="m-st">${acctStatusTag(tone, st.label, st.detail)}${trail !== '—' || goalTone ? `<small class="${goalTone}">Goal ${goal}${trail !== '—' ? `, trail ${trail}` : ''}</small>` : ''}</span>
      <span class="m-tk">${accountTrack(homeAccountLine(a), false) || `<small>${goal === '—' ? '' : goal}</small>`}</span>
      <span class="rw-n m-to ${signCls(today)}">${today == null ? '<span class="unread" title="No confirmed start-of-day balance yet">Not read yet</span>' : today ? signed(today) : money(0)}</span>
      <span class="rw-n m-le ${left == null || !(total > 0) ? '' : V.health(left / total).tone}"><b>${left == null ? '—' : money(left)}</b></span><span class="m-x" aria-hidden="true"></span></button>
    ${notes}${open ? `<div class="mgr-open">${more}</div>` : ''}</div>`;
}

function evaluationProgress(account, day, expanded) {
  const start = num(account.original), equity = num(account.snapshot?.equity);
  const goal = num(account.connection?.rules?.target?.adjustedGoal ?? account.tradovateRules?.profitTarget);
  if (account.kind !== 'evaluation' || !start || equity == null || !(goal > 0)) return '';
  const current = equity - start, left = Math.max(0, goal - current);
  const pct = Math.max(0, Math.min(100, 100 * current / goal));
  const prior = Object.entries(account.dayHistory || {}).filter(([date, value]) => date < day && Number.isFinite(num(value)))
    .sort(([a], [b]) => b.localeCompare(a));
  const baseline = num(account.snapshot?.brokerStartOfDay);
  const stamp = Date.parse(account.snapshot?.at || '');
  let close = baseline;
  const history = [];
  if (day && close != null && Number.isFinite(stamp)) {
    for (const [session, pnl] of prior) {
      const at = Date.parse(session + 'T23:00:00Z');
      if (Number.isFinite(at) && at < stamp) history.push([at, close]);
      close -= num(pnl);
    }
    history.reverse();
    history.push([stamp, equity]);
  }
  const timeline = expanded && history.length > 1 ? V.equityChart(
    'manager-eval-' + account.id, [{ name: 'Account equity', points: history }],
    [{ label: 'Pass equity', value: start + goal }], { height: 150, label: 'Tracked evaluation equity',
      xLabel: time => new Date(time).toLocaleDateString([], { month: 'short', day: 'numeric' }) }
  ) : '';
  const N = 36, on = pct > 0 ? Math.max(1, Math.round(pct / 100 * N)) : 0;
  return `<div class="mgr-pass">
    <h4>Evaluation progress</h4>
    <div class="mgr-pass-heading"><b>${left ? money(left) + ' to target' : 'Target reached'}</b><span>${money(current)} of ${money(goal)} earned</span></div>
    <div class="mgr-pass-track" role="progressbar" aria-label="Progress to evaluation profit target"
      aria-valuenow="${Math.round(pct)}" aria-valuemin="0" aria-valuemax="100">${V.strip(Array.from({ length: N }, (_, i) => ({ tone: i < on - 1 ? 'on' : i === on - 1 ? 'ok' : '' })), `${Math.round(pct)}% of the target`)}</div>
    ${expanded ? `<div class="mgr-eval-history">${timeline || '<p class="muted small">Waiting for a completed tracked session to plot the timeline.</p>'}
      <p class="muted small" ${timeline ? 'title="Prior closes reconstructed from the broker opening balance and recorded session P&amp;L."' : ''}>${prior.length} completed session${prior.length === 1 ? '' : 's'} tracked${timeline ? ', closes rebuilt from the broker opening balance' : ''}</p></div>` : ''}
  </div>`;
}

function managerEntryStatus(a) {
  const status = a.accountStatus;
  if (a.brokerMissing) return { key: 'blocked', label: 'Broker account missing', detail: a.liveBlocked };
  if (a.enabled === false) return { key: 'disarmed', label: 'Switched off', detail: status?.reason };
  if (a.targetReached || status?.label === 'Target reached') {
    return { key: 'blocked', label: 'Target reached', detail: status?.reason || a.liveBlocked };
  }
  if (status?.label === 'Below floor') return { key: 'blocked', label: status.label, detail: status.reason };
  const block = a.liveBlocked || a.connection?.rules?.dayLock?.reason;
  if (block) return { key: 'blocked', label: /^Done for today/i.test(block) ? 'Done for today' : 'Entries blocked', detail: block };
  if (!a.live) return { key: 'disarmed', label: 'Disarmed', detail: 'Automatic entries are off for this account.' };
  if (OV.entriesPaused) return { key: 'blocked', label: 'Globally paused', detail: 'New entries are paused across Autopilot.' };
  if (a.connection?.state !== 'live' || (status && status.tone !== 'ok')) {
    return { key: 'blocked', label: status?.label || 'Waiting for sync', detail: status?.reason };
  }
  return { key: 'ready', label: 'Ready', detail: '' };
}

// One trade by hand: what half or all of today's room is in points, and how far price must go to reach the profit close.
function handSizesHtml(hand, limit) {
  if (!hand) return '';
  if (num(hand.room) <= 0) return '<div class="hand-sizes"><h4>One trade from here</h4><p class="small muted">No loss room left for a trade today.</p></div>';
  const pts = v => v == null ? '—' : fmt(v, 1);
  return `<div class="hand-sizes"><h4>One trade from here</h4>
    <div class="ac-figs">${figure({ label: 'Lose half', value: money(hand.half) })}${figure({ label: 'Lose all', value: money(hand.room), title: `What is left ${hand.limitedBy}` })}${figure({ label: 'Profit close', value: hand.goal ? `+${money(hand.goal)}` : 'None today', title: hand.goal ? 'CrossTrade closes everything after this much more profit' : 'No profit close is set for today' })}</div>
    <p class="small muted">All is what is left ${esc(hand.limitedBy)}. Moves below are in points.${limit?.maxMicros ? ` Most at once: ${contractWords(limit.maxMicros, limit.microsOnly)}.` : ''}</p>
    <table class="list compact"><thead><tr><th rowspan="2">Micros</th><th colspan="3">Nasdaq (MNQ)</th><th colspan="3">Gold (MGC)</th></tr>
      <tr>${('<th class="n">Half</th><th class="n">All</th><th class="n">Goal</th>').repeat(2)}</tr></thead>
    <tbody>${hand.rows.map(r => `<tr><td>${r.contracts}</td>${['MNQ', 'MGC'].map(k =>
      `<td class="n">${pts(r[k].half)}</td><td class="n">${pts(r[k].all)}</td><td class="n">${pts(r[k].goal)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

// The Activity tab: what futures made, what is at risk now, then the two lists of trades.
function activityHtml(x, history, hasFutures) {
  const list = history?.trades || [], net = list.reduce((s, t) => s + num(t.pnl), 0), charged = list.filter(t => num(t.fees)), fees = charged.reduce((s, t) => s + num(t.fees), 0), missing = list.length - charged.length;
  return `<div class="pg-grid">${hasFutures ? logStrip({ title: `Futures, last ${history ? history.days : 14} days`, cls: x.exposure.length ? 'w8' : '', label: `Futures result per day, last ${history ? history.days : 14} days`, days: list.length ? logPerDay(list, t => t.closed, t => num(t.pnl), history.days) : null, figures: [
      { label: 'Before fees', value: !history ? 'Reading' : list.length ? signed(net) : 'No trades', tone: signCls(net) }, ...logWon(list),
      { label: 'Fees', value: charged.length ? money(fees) : 'Not saved', caption: missing ? `${missing} trades not saved` : '', title: missing ? `CrossTrade saved no fee for ${missing} of ${list.length} trades` : '' }] }) : ''}
    ${hasFutures && !x.exposure.length ? '' : panel({ title: 'Vest and practice risk now', icon: 'bolt', cls: hasFutures ? 'w4' : '', body: x.exposure.length ? facts(x.exposure.map(e => [`${esc(marketName(e.symbol) || e.symbol)}, ${[e.long ? `${e.long} long` : '', e.short ? `${e.short} short` : ''].filter(Boolean).join(', ')} on ${e.accounts} account${e.accounts === 1 ? '' : 's'}`, money(e.risk)])) : logEmpty('No open trades') })}
    ${hasFutures ? futuresTradesHtml(history) : ''}${activityRoutesHtml(x.recent, hasFutures ? 'w6' : '')}</div>`;
}
// The newest whole days that hold at least n rows, so a day's total always matches the rows under it.
function activityDays(items, at, n) {
  let i = Math.min(n, items.length);
  while (i > 0 && i < items.length && logDayKey(at(items[i])) === logDayKey(at(items[i - 1]))) i++;
  return items.slice(0, i);
}
const activityMore = (id, shown, all) => shown < all || viewState[id] ? logFoot(`id="${id}"`, viewState[id] ? 'Show fewer' : `Show all ${all}`, shown, all) : '';

function futuresTradesHtml(history) {
  const box = body => panel({ title: 'Futures trades', icon: 'backtests', cls: 'w6', body });
  if (!history) return box(logEmpty('Reading fills from CrossTrade…'));
  const label = t => plainNames(OV.accounts.find(a => a.id === t.id)?.label || t.account);
  const held = t => { const mins = Math.round((Date.parse(t.closed) - Date.parse(t.opened)) / 60000); return !Number.isFinite(mins) ? '' : mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h ${mins % 60} min`; };
  const all = history.trades.slice().reverse(), rows = viewState['fut-more'] ? all : activityDays(all, t => t.closed, 10);
  return box(`${(history.errors || []).map(e => `<p class="warn-v">${esc(e)}</p>`).join('')}
    ${rows.length ? logDays(rows, t => t.closed, t => logRow({ at: t.closed, tone: num(t.pnl) > 0 ? 'ok' : num(t.pnl) < 0 ? 'bad' : '',
      title: `${t.direction > 0 ? 'Long' : 'Short'} ${esc(t.contracts)} ${esc(futuresName(t.root))}`, sub: `${esc(label(t))}${t.byHand ? '' : ', strategy'}`,
      end: `<span class="${signCls(t.pnl)}">${signed(t.pnl)}</span>`,
      more: logFold(`fut:${t.id}:${t.root}:${t.opened}:${t.closed}`, `${t.direction > 0 ? 'long' : 'short'} ${esc(futuresName(t.root))}`, () => `<dl class="log-facts">${[['Opened', when(t.opened)], ['Closed', when(t.closed)], ['Held', held(t)], ['Entry price', signalsPrice(t.entry)], ['Fees', num(t.fees) ? money(t.fees) : 'Not saved'],
        ['Contract', t.instrument], ['Placed by', t.byHand ? 'You' : 'Strategy']].filter(([, v]) => v).map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>`) }),
      day => { const net = day.reduce((s, t) => s + num(t.pnl), 0); return signed(net); })
      : logEmpty('No fills saved by CrossTrade in this period.')}
    ${activityMore('fut-more', rows.length, all.length)}`);
}

// Where each strategy signal went: which accounts took it and what they made, or why none did.
function activityRoutesHtml(recent, cls) {
  const shortName = n => { const m = /^\$([\d,]+) account ([0-9a-f]{4})/i.exec(n || ''); return m ? `$${Math.round(Number(m[1].replace(/,/g, '')) / 1000)}K ${m[2]}` : plainNames(n); };
  const phase = t => ({ funded: 'Funded', practice: 'Practice' })[t.phase] || 'Evaluation';
  const usd = v => `${v >= 0 ? '+' : '−'}${money(Math.abs(v))}`;
  const shown = viewState['rt-more'] ? recent : activityDays(recent, r => r.at, 10);
  const miss = recent.filter(r => !r.took.length && r.replay && r.replay.r != null), sum = miss.reduce((s, r) => s + r.replay.usd, 0), rs = miss.reduce((s, r) => s + r.replay.r, 0);
  const row = r => {
    const total = list => list.reduce((s, t) => s + num(t.pnl), 0), real = r.took.filter(t => t.phase !== 'practice'), main = real.length ? real : r.took;      // practice money is never added to real money
    const closed = main.filter(t => t.closed && t.pnl != null), pnl = total(closed), open = main.some(t => !t.closed), paper = real.length ? r.took.filter(t => t.phase === 'practice' && t.closed && t.pnl != null) : [];
    const rp = r.replay && r.replay.r != null ? r.replay : null, would = rp ? rp.usd : r.wouldBe && r.wouldBe.net != null ? num(r.wouldBe.net) : null;
    const own = r.took.find(t => t.strategyResult)?.strategyResult, title = `${(r.direction || 0) > 0 ? 'Long' : 'Short'} ${esc(marketName(r.symbol) || r.symbol || '')}`;
    return logRow({ at: r.at, tone: open ? 'open' : closed.length ? (pnl > 0 ? 'ok' : pnl < 0 ? 'bad' : '') : '', title, sub: `${r.took.length && !real.length ? 'Practice, ' : paper.length ? `Practice ${usd(total(paper))}, ` : real.length > 1 ? `${real.length} accounts, ` : ''}${esc(r.strategy || '')}`,
      end: open ? 'Open' : closed.length ? `<span class="${signCls(pnl)}">${usd(pnl)}</span>` : `<span class="log-quiet">${r.took.length ? 'Closed' : would != null ? `Would be ${usd(would)}` : 'Not taken'}</span>`,
      more: logFold(`rt:${r.at}:${r.strategy}:${r.symbol}`, title, () => `<div class="log-accounts">${r.took.map(t => `<p>${esc(plainNames(t.name))}${t.removed ? ' (removed)' : ''}<span>${phase(t)}${t.exitReason ? `, ${esc(exitWords(t.exitReason, t.pnl))}` : ''}</span>
          <b class="${t.closed && t.pnl != null && t.phase !== 'practice' ? (num(t.pnl) >= 0 ? 'pos-v' : 'neg-v') : ''}">${t.closed ? t.pnl != null ? usd(num(t.pnl)) : t.removed ? 'Ended' : 'Closed' : 'Open'}</b></p>`).join('') || `<p>Not taken<span>${esc(r.why ? signalsReason(r.why) : 'No account free')}</span></p>`}</div>
        ${own ? `<p class="log-cap">${esc(strategyResultText(own))}</p>` : ''}
        ${rp ? `<p class="log-cap">Would be ${usd(rp.usd)}, ${rp.r >= 0 ? '+' : ''}${rp.r.toFixed(2)}R. Replayed from the live signal, exit by ${esc(rp.why || '')}${rp.exitAt ? ` at ${when(rp.exitAt)}` : ''}. Dollars at ${money(rp.riskUsd, 0)} risk, what a 5K evaluation risks.</p>`
          : r.replay?.open ? '<p class="log-cap">Replayed from the live signal, it would still be running.</p>' : would != null ? `<p class="log-cap">Would be ${usd(would)}, from the strategy's 30-day test.</p>` : ''}`) });
  };
  return panel({ title: 'Where strategy trades went', icon: 'signals', cls, body: `${miss.length ? `<p class="log-lead">${miss.length} skipped would have made <b>${usd(sum)}</b> (${rs >= 0 ? '+' : ''}${rs.toFixed(1)}R)</p>` : ''}
    ${shown.length ? logDays(shown, r => r.at, row) : logEmpty('No trades in the last 30 days.')}
    ${activityMore('rt-more', shown.length, recent.length)}` });
}

// Futures accounts, on the same card as the perp accounts. CrossTrade's goal and trail are the only extra lines.
function futuresSizingHtml(x, reviewRows, selected) {
  const sizing = new Map((x.futures || []).map(r => [r.account, r]));
  const review = new Map((reviewRows || []).map(r => [r.id, r]));
  const accounts = (OV.accounts || []).filter(a => a.environment === 'tradovate' && !isFinished(a) && !inactiveFuturesAccount(a));
  const value = v => v == null ? '—' : money(v);
  const row = a => {
    const f = sizing.get(a.id) || {}, r = review.get(a.id), st = managerEntryStatus(a), cloud = r?.cloudMonitor, open = selected === a.id;
    const monitorNote = cloud?.state === 'paused' ? 'Resume the monitor in CrossTrade when you want it active.'
      : cloud?.state === 'stopped' ? 'CrossTrade stopped this monitor for the session.'
      : r?.accountOpen && !r?.verified && !r?.canApprove ? 'Monitor changes wait until the account is flat.' : '';
    const eq = num(a.snapshot?.equity), start = num(a.original), trail = r?.verified?.trailing, k = accountNumbers(a);
    const flat = !(a.snapshot?.positions || []).some(p => num(p.contracts ?? p.qty)), planKnown = a.firmPlan && a.firmPlanSource !== 'guessed';
    const more = open ? `<div>
        <dl class="fx">${flat ? ruleRow('Open trades', 'None') : ''}</dl>
        ${protectionLinesHtml(a, (a.connection?.protection || []).some(p => p.key === 'floor' && p.state === 'warn') ? [] : ['floor'])}
        ${!planKnown && !VIEW_MODE && !OV.readOnly ? planPicker(a, { plan: a.firmPlan, planSource: a.firmPlanSource }) : ''}
        ${!VIEW_MODE && !OV.readOnly && r?.canApprove && !r.verified ? `<div class="row"><button type="button" class="btn small" data-profit-review="${esc(a.id)}">Sync monitor</button></div>` : ''}
        <details data-protection-details="work-${esc(a.id)}"><summary>Plan and workings</summary>
        <dl class="fx">${ruleRow('Account value', value(eq), a.snapshot?.at ? `Tradovate, ${ago(a.snapshot.at)}` : '')}${eq != null && start != null ? ruleRow(eq < start ? 'Below start' : 'Above start', money(Math.abs(eq - start))) : ''}
          ${a.nextRisk ? ruleRow('Next trade risks', money(a.nextRisk.risk)) : ''}${ruleRow('Broker session opening', value(r?.baseline))}${ruleRow('CrossTrade goal', value(r?.target))}</dl>
        ${a.nextRisk?.why ? `<p class="fg-c">Size ${esc(a.nextRisk.why)}</p>` : ''}${protectionLinesHtml(a, ['profit', 'daily', 'orders'])}
        ${!VIEW_MODE && !OV.readOnly ? `${planKnown ? planPicker(a, { plan: a.firmPlan, planSource: a.firmPlanSource }) : ''}
          <div class="row"><button type="button" class="btn small" data-mgr-edit="${esc(a.id)}">Edit account limits</button></div>
          ${limitSourcesHtml(a)}` : ''}</details></div>
      <div>${evaluationProgress(a, r?.day, true)}
        ${handSizesHtml(f.hand, f)}
        ${f.ladder?.length ? `<details data-protection-details="ladder-${esc(a.id)}"><summary>Strategy contract sizing</summary>
          <table class="list compact"><thead><tr><th>Micros</th><th class="n">MNQ stop (pts)</th><th class="n">MGC stop ($)</th></tr></thead>
          <tbody>${f.ladder.map(l => `<tr><td>${l.contracts}</td><td class="n">${fmt(l.MNQ, 1)}</td><td class="n">${fmt(l.MGC, 1)}</td></tr>`).join('')}</tbody></table>
        </details>` : ''}</div>` : '';
    const say = monitorNote || r?.syncError || r?.result;
    return managerRow({ a, st, open, more, kind: acctKind(a), today: acctToday(a), left: num(a.connection?.rules?.maxLoss?.left) ?? k.mllLeft, total: k.mllTotal,
      goal: r?.target == null ? '—' : r.verified ? money(r.target, 0) : 'Not set', goalTone: r?.target != null && !r.verified ? 'warn-v' : '',
      trail: trail?.enabled ? `<span title="Starts at +${money(trail.trigger)} and closes after giving back ${money(trail.amount)}">${money(trail.amount, 0)} from ${money(trail.trigger, 0)}</span>` : '—',
      notes: acctNotes(a, { tone: st.key === 'ready' ? 'ok' : st.key === 'blocked' ? 'warn' : 'off', detail: st.key === 'disarmed' ? '' : st.detail }) + (say ? acctNote(r.syncError && !monitorNote ? 'warn' : 'off', esc(say)) : '') });
  };
  return [...accounts.filter(a => a.kind === 'funded'), ...accounts.filter(a => a.kind !== 'funded')].map(row);
}

function testerResultHtml(r) {
  if (r && r.id && (r.candles || []).length > 1) {
    TCHART_RUNS[r.id] = {
      symbol: r.symbol, barMinutes: r.candleMinutes || r.timeframe, candles: r.candles,
      trades: (r.trades || []).map(t => ({ ...t, real: false, stop: t.stop0 ?? t.stop, source: 'Tested' })),
    };
  }
  const o = r.overall || {};
  const accs = Object.values(r.accounts || {});
  const simple = r.properties ? r.properties.mode !== 'accounts' : false;   // older runs used local accounts
  const tile = stratStat;
  const sc = r.script?.summary || {};
  const dateZone = r.properties?.dateZone || 'UTC';
  const formatDay = new Intl.DateTimeFormat('en-AU', { timeZone: dateZone, dateStyle: 'medium' });
  const coverageDay = stamp => stamp ? formatDay.format(new Date(stamp)) : '—';
  const curve = accs.map(a => ({ name: a.label, points: (r.curves?.[a.account] || []).map(([t, v]) => [t, Number(v) - Number(a.start)]) }));
  return `<div class="pg-grid">${r.error ? `<div class="banner bad"><b>The script stopped with an error</b> on line ${esc(r.error.line ?? '?')}: ${esc(r.error.message)}</div>` : ''}
  <section class="pn"><div class="pn-head"><h2 class="pn-title">${esc(r.strategyName)}</h2></div><p class="fg-c">${esc(marketName(r.symbol))}, ${r.timeframe} min bars, ${esc(coverageDay(r.from))} to ${esc(coverageDay(r.to))} (${esc(dateZone)})</p>
    <div class="st-figs">${figure({ label: 'Net profit', value: signed(o.net), caption: pct(o.returnPct) })}${tile('Total trades', o.trades)}${tile('Win rate', o.winRate ? fmt(o.winRate * 100, 1) + '%' : '-', '', `${o.wins ?? 0} won, ${o.losses ?? 0} lost`)}
      ${tile('Profit factor', o.profitFactor ?? '-', '', 'won divided by lost')}${tile('Max drawdown', money(o.maxDrawdown), '', 'deepest fall')}${tile('Average trade', money(o.expectancy))}${tile('Buy &amp; hold', pct(o.buyHoldPct))}</div>
    ${r.warmupBars && !r.properties?.dateZone ? '<div class="muted small">Rerun this older test to limit the script summary to entries in the selected dates.</div>' : ''}
    ${[r.properties?.entryDay, r.properties?.entrySession].some(x => x && x !== 'all') ? '<div class="muted small">This saved run used entry restrictions. Rerun it to include every session.</div>' : ''}
    <details><summary>About this test</summary>${facts([
      ['Strategy market', esc(r.symbol)], ['Bars', `${r.bars?.toLocaleString?.() ?? r.bars}${r.warmupBars ? ` (+${r.warmupBars} warm-up bars before the range)` : ''}`],
      ['Test account', simple ? `${money(r.properties?.capital, 0)}, ${r.properties?.qtyType === 'fixed' ? `${esc(r.properties?.qty)} units per trade` : `${money(r.properties?.qty, 0)} planned risk per trade`}` : 'Your practice accounts and their rules'],
      ['Commission', r.properties?.commissionPct != null ? esc(r.properties.commissionPct) + '%' : "Vest's fee"], ['Ran in', `${r.seconds ?? '?'} s`],
      ...(r.historyFingerprint ? [['Prices', esc(r.datasetLabel || '')], ['Candle data ID', `<span title="${esc(r.historyFingerprint)}">${esc(r.historyFingerprint.slice(0, 12))}</span>`]] : [])])}</details></section>
  ${!r.error && !o.trades && !sc.trades ? noTradesHtml(r) : ''}
  ${scriptVsAutopilotHtml(r)}
  ${r.rejections?.byReason?.NO_HEADROOM ? `<div class="banner warn"><b>${r.rejections.byReason.NO_HEADROOM} entr${r.rejections.byReason.NO_HEADROOM === 1 ? 'y was' : 'ies were'} skipped: no room.</b> The account’s risk budget could not carry even the set size with a stop. Lower the size or raise the risk per trade.</div>` : ''}
  <div class="strat-nav" role="tablist">${['Overview', 'Performance summary', 'Day & session', 'List of trades', 'Signals not taken'].map((t, i) => `<button type="button" role="tab" data-rtab="${i}" aria-selected="${i === 0}">${t}</button>`).join('')}</div>
  <section data-rpane="0" class="pg-grid">
    ${(r.candles || []).length > 1 ? `<div class="pn"><div class="pn-head"><h2 class="pn-title">Candles and trades ${stratTip('Each box is one trade: green up to its target, red down to its stop, the line its entry, the dot its exit with the result. Click the chart and scroll to zoom, drag to move.')}</h2></div><div class="tc-mount" data-tchart-run="${esc(r.id)}"></div></div>`
      : (r.prices || []).length > 1 ? `<div class="pn"><h2 class="pn-title">Price with entries and exits</h2>${V.priceChart('px-' + r.id, r.prices, r.trades || [])}<p class="muted small">Run the test again to see candles.</p></div>` : ''}
    <div class="pn"><h2 class="pn-title">Profit or loss over time</h2>${V.equityChart('run-' + r.id, curve, [{ label: 'break-even', value: 0 }])}
      ${accs.length > 1 ? `<div class="grid2">${accs.map(a => `<div><b>${acctName(a)}</b>${a.status === 'failed' ? ' <span class="tag bad">FAILED</span>' : ''}<div class="muted">${money(a.start, 0)} to <b class="txt">${money(a.end)}</b>, deepest drop ${money(a.maxDrawdown)}, ${a.trades} trades</div></div>`).join('')}</div>` : ''}
      ${accs.some(a => a.status === 'failed') && accs.length === 1 ? '<div class="banner bad">The account failed: its value fell below its floor.</div>' : ''}</div>
  </section>
  <section data-rpane="1" hidden>${perfTableHtml(o)}</section>
  <section data-rpane="2" hidden>${entryBreakdownHtml(r.entryBreakdown)}</section>
  <section data-rpane="3" hidden><div class="pn"><div class="row between"><span class="fg-c">${(r.trades || []).length} trades${(r.trades || []).length >= 1000 ? ' (latest 1,000 kept)' : ''}. Times shown in ${esc(dateZone)}. The signal candle is labelled by its open time.</span>
    <button type="button" class="btn small" id="tr-csv">Export CSV</button></div><div class="st-scroll" id="tr-table"></div></div></section>
  <section data-rpane="4" hidden>${signalsNotTakenHtml(r)}</section>
  ${testerAssumptionsHtml(r.executionAssumptions)}</div>`;
}

function entryBreakdownHtml(b) {
  if (!b) return '<div class="empty">Rerun this backtest to see a breakdown for all trades.</div>';
  const table = (title, rows) => `<div class="pn"><h2 class="pn-title">${title}</h2><table class="list compact st-fit">
    <thead><tr><th>Entry period</th><th class="n">Trades</th><th class="n">Win rate</th><th class="n">Net P/L</th><th class="n">Avg trade</th></tr></thead>
    <tbody>${rows.map(([label, s]) => `<tr><td>${label}</td><td class="n">${s.trades}</td><td class="n">${s.winRate == null ? '—' : fmt(s.winRate * 100, 1) + '%'}</td><td class="n">${signed(s.net)}</td><td class="n">${money(s.expectancy)}</td></tr>`).join('')}</tbody></table></div>`;
  const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  return `<div class="pg-grid">${table(`By session ${stratTip('Each trade’s full net result is counted in the period it entered, even if it closed later. Regular U.S. hours are 9:30 a.m. to 4 p.m. on weekdays in New York. This reference window is used for every market.')}`, [['Regular U.S. hours', b.sessions.regular], ['Outside regular hours on weekdays', b.sessions.overnight], ['Weekend', b.sessions.weekend]])}
    ${table('By day of week', days.map((day, i) => [day, b.days[i]]))}</div>`;
}

function perfTableHtml(o) {
  const L = o.long || {}, S = o.short || {};
  const m = v => money(v), p = v => v ? fmt(v * 100, 1) + '%' : '—';
  const rows = [
    ['Net profit', m(o.net), m(L.net), m(S.net), true], ['Gross profit', m(o.grossProfit), '', ''], ['Gross loss', m(o.grossLoss), '', ''],
    ['Profit factor', o.profitFactor ?? '—', L.profitFactor ?? '—', S.profitFactor ?? '—'], ['Total trades', o.trades, L.trades ?? 0, S.trades ?? 0],
    ['Win rate', p(o.winRate), p(L.winRate), p(S.winRate)], ['Average trade', m(o.expectancy), m(L.expectancy), m(S.expectancy), true],
    ['Average win', m(o.avgWin), '', ''], ['Average loss', m(o.avgLoss), '', ''], ['Average win ÷ average loss', o.winLossRatio ?? '—', '', ''],
    ['Largest win', m(o.largestWin), '', ''], ['Largest loss', m(o.largestLoss), '', ''], ['Most losses in a row', o.maxConsecutiveLosses ?? '—', '', ''],
    ['Average time in a trade', holdWords(o.avgHoldMinutes), '', ''], ['Average R', o.avgR ?? '—', L.avgR ?? '—', S.avgR ?? '—'],
    ['Max drawdown', m(o.maxDrawdown), '', ''], ['Return on capital', pct(o.returnPct), '', ''], ['Buy &amp; hold', pct(o.buyHoldPct), '', ''],
    ['Fees paid', m(o.fees), m(L.fees), m(S.fees)], ['Funding', m(o.funding), m(L.funding), m(S.funding)],
  ];
  return `<div class="pn"><table class="list compact perf st-fit"><thead><tr><th></th><th class="n">All</th><th class="n">Long</th><th class="n">Short</th></tr></thead><tbody>
    ${rows.map(([k, a, l, s]) => `<tr><td>${k}</td><td class="n"><b>${a}</b></td><td class="n">${l}</td><td class="n">${s}</td></tr>`).join('')}</tbody></table></div>`;
}

function signalsNotTakenHtml(r) {
  const rej = Object.entries(r.rejections?.byReason || {}).sort((a, b) => b[1] - a[1]);
  if (!rej.length) return '<div class="empty">Every signal the script sent was taken.</div>';
  return `<div class="pn"><p class="fg-c">Signals the script sent that no account acted on, and why.</p><table class="list compact st-fit"><tbody>${rej.map(([k, v]) => `<tr><td>${esc(reason(k))}</td><td class="n">${v}</td></tr>`).join('')}</tbody></table></div>`;
}

function tradeRows(r) {
  let cum = 0;
  return [...(r.trades || [])].sort((a, b) => (a.exitAt || a.entryAt).localeCompare(b.exitAt || b.entryAt)).map((t, i) => {
    cum += Number(t.net);
    return { n: i + 1, side: t.direction > 0 ? 'Long' : 'Short', account: r.accounts?.[t.account]?.label || t.account, entryAt: t.entryAt, entry: Number(t.entry),
      signalBarAt: t.signalBarAt || null, signalClose: num(t.signalClose),
      exitAt: t.exitAt, exit: Number(t.exit), reason: t.reason, qty: Number(t.qty), stop: num(t.stop0), target: num(t.target),
      plannedRisk: num(t.plannedRisk), stopSource: t.stopSource || '', net: Number(t.net), cum, r: num(t.r) };
  });
}

function wireTesterResult(r) {
  $$('[data-goto-tab]').forEach(b => b.onclick = () => $('[data-section="settings"]')?.click());
  $$('[data-rtab]').forEach(b => b.onclick = () => {
    $$('[data-rtab]').forEach(x => x.setAttribute('aria-selected', x === b));
    $$('[data-rpane]').forEach(p => p.hidden = p.dataset.rpane !== b.dataset.rtab);
  });
  const rows = tradeRows(r);
  const multi = Object.keys(r.accounts || {}).length > 1;
  const signalCols = rows.some(t => t.signalBarAt) ? [['signalBarAt', 'Signal candle'], ['signalClose', 'Signal close']] : [];
  const cols = [['n', '#'], ['side', 'Type'], ...(multi ? [['account', 'Account']] : []), ...signalCols, ['entryAt', 'Entry time'], ['entry', 'Entry price'], ['exitAt', 'Exit time'], ['exit', 'Exit price'],
    ['reason', 'Exit reason'], ['qty', 'Units'], ['stop', 'Initial stop'], ['target', 'Target'],
    ...(r.executionAssumptions ? [['stopSource', 'Stop source'], ['plannedRisk', 'Planned risk']] : []), ['net', 'Profit'], ['cum', 'Cumulative'], ['r', 'R']];
  const numeric = ['n', 'signalClose', 'entry', 'exit', 'qty', 'stop', 'target', 'plannedRisk', 'net', 'cum', 'r'];
  const tradeClock = new Intl.DateTimeFormat('en-AU', { timeZone: r.properties?.dateZone || 'UTC', month: 'short',
    day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  let sort = { key: 'n', dir: -1 }, most = 100;
  const draw = () => {
    const sorted = [...rows].sort((a, b) => { const x = a[sort.key], y = b[sort.key]; return (x === y ? 0 : x === null ? 1 : y === null ? -1 : x < y ? -1 : 1) * sort.dir; });
    const cell = (k, t) => k.endsWith('At') ? (t[k] ? esc(tradeClock.format(new Date(t[k]))) : '—') : k === 'net' || k === 'cum' ? signed(t[k])
      : k === 'plannedRisk' ? money(t[k]) : k === 'qty' ? fmt(t[k], 4) : numeric.includes(k) && k !== 'n' ? fmt(t[k], 2) : esc(t[k]);
    $('#tr-table').innerHTML = rows.length ? `<table class="list compact st-table st-trades"><thead><tr>${cols.map(([k, l]) => `<th class="sortable ${numeric.includes(k) ? 'n' : ''}" data-sort="${k}" aria-sort="${sort.key === k ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}">${l}${sort.key === k ? (sort.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('')}</tr></thead>
      <tbody>${sorted.slice(0, most).map(t => `<tr>${cols.map(([k, l]) => `<td class="${numeric.includes(k) ? 'n' : ''}" data-l="${esc(l)}">${cell(k, t)}</td>`).join('')}</tr>`).join('')}</tbody></table>
      ${sorted.length > most ? `<div><button type="button" class="pn-link" data-tr-more>Show ${Math.min(200, sorted.length - most)} more of ${sorted.length - most}</button></div>` : ''}` : '<div class="empty">No trades in this test.</div>';
    $('#tr-table [data-tr-more]')?.addEventListener('click', () => { most += 200; draw(); });
    $$('#tr-table [data-sort]').forEach(h => h.onclick = () => { sort = { key: h.dataset.sort, dir: sort.key === h.dataset.sort ? -sort.dir : (h.dataset.sort === 'n' ? -1 : 1) }; draw(); });
  };
  draw();
  $('#tr-csv').onclick = () => {
    const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [cols.map(c => q(c[1])).join(',')].concat(rows.map(t => cols.map(([k]) => q(t[k])).join(',')));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/csv' }));
    a.download = `${(r.strategyName || 'strategy').replace(/[^\w-]+/g, '_')}-trades.csv`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  V.wireCharts();
}

async function renderBacktests(m, signal) {
  if (viewState.run) {
    const r = await api(`/api/runs/${viewState.run}`, { signal });
    if (signal.aborted) return;
    m.innerHTML = `<div class="row between"><h1>Saved test</h1><div class="row"><button class="btn" id="open-strat">Open strategy tester</button><button class="btn" id="back">All saved tests</button></div></div>${testerResultHtml(r)}`;
    wireTesterResult(r);
    $('#back').onclick = () => { delete viewState.run; render(); };
    $('#open-strat').onclick = () => openStrategy(r.strategy, 3);
    return;
  }
  const runs = await api('/api/runs', { signal });
  if (signal.aborted) return;
  const draw = () => {
    const shown = runs.slice(0, viewState.runsLimit || 40);
    m.innerHTML = `${pageHead({ title: 'Saved tests', state: 'New ones run in a strategy\'s Strategy tester tab', tone: 'off' })}
    <div class="pg-grid">${panel({ body: `${runs.length ? logDays(shown, r => r.created, r => { const net = num(r.overall.net);
      return logRow({ at: r.created, tone: net > 0 ? 'ok' : net < 0 ? 'bad' : '', attrs: `data-run="${esc(r.id)}" tabindex="0"`, title: `${esc(r.strategyName)}, version ${esc(r.revision)}`,
        sub: [`${r.overall.trades} trades`, r.overall.winRate ? `${fmt(r.overall.winRate * 100, 1)}% won` : '', r.overall.profitFactor == null ? '' : `profit factor ${esc(r.overall.profitFactor)}`, esc(runSpan(r))].filter(Boolean).join(', '),
        end: signed(net) }); }) : logEmpty('No saved tests yet.')}
      ${shown.length < runs.length ? logFoot('data-runs-more', `Show ${Math.min(40, runs.length - shown.length)} more`, shown.length, runs.length) : ''}` })}</div>`;
    $$('[data-run]', m).forEach(r => { r.onclick = () => { viewState.run = r.dataset.run; render(); }; r.onkeydown = e => { if (e.key === 'Enter') r.onclick(); }; });
    const more = $('[data-runs-more]', m); if (more) more.onclick = () => { viewState.runsLimit = shown.length + 40; draw(); };
  };
  draw();
}

// ------------------------------------------------------------------------------------------
// Signals and strategy outcomes
async function renderSignals(m, signal) {
  const trades = await api('/api/trades?view=ledger', { signal });
  if (signal.aborted) return;

  const acct = id => OV.accounts.find(a => a.id === id);
  const accountName = (id, label) => acct(id) ? `${brokerBadge(brokerOf(acct(id)))}${acctName(acct(id))}`
    : esc(signalsWho({ accountLabel: label }));
  const plans = PLANS.filter(p => p.status === 'open' && !p.accountTerminal);
  const rows = signalTimeline(SIGS, trades, accountName);
  const strategyNames = new Map(OV.strategies.map(s => [s.id, s.name]));
  for (const row of rows) if (row.strategyId && !strategyNames.has(row.strategyId)) strategyNames.set(row.strategyId, row.strategy);

  const draw = () => {
    const selected = viewState.signalStrategy || '', filter = viewState.signalFilter || 'all', limit = viewState.signalLimit || 16;
    const mine = rows.filter(row => !selected || row.strategyId === selected);
    const groups = { all: mine, trades: mine.filter(r => r.group === 'trades'), missed: mine.filter(r => r.group === 'missed'), problems: mine.filter(r => r.problem) };
    const visible = groups[filter], shown = visible.slice(0, limit);
    const days = new Map();      // what real accounts made each day, over every trade and not only the rows drawn
    for (const r of mine) if (r.realNet != null) { const k = logDayKey(r.at); days.set(k, (days.get(k) || 0) + r.realNet); }
    const bare = rows.filter(r => r.bare).length;
    const html = `${pageHead({ title: 'Signals', state: bare ? `${bare} open trade${bare === 1 ? '' : 's'} with no stop saved` : '', tone: 'bad', actions: `${logFilter('Show', 'data-signal-filter', filter, [['all', 'All', mine.length], ['trades', 'Trades', groups.trades.length], ['missed', 'Not taken', groups.missed.length], ['problems', 'Problems', groups.problems.length]])}
      <select data-signal-strategy aria-label="Strategy"><option value="">All strategies</option>
        ${[...strategyNames].sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) =>
          `<option value="${esc(id)}"${id === selected ? ' selected' : ''}>${esc(name)}</option>`).join('')}</select>` })}
    <div class="pg-grid" data-signal-feed>${plans.length ? panel({ title: `${plans.length} order${plans.length === 1 ? '' : 's'} to place in Vest now`, icon: 'warn', cls: 'log-todo', body: `<div class="todo-list">${plans.map(p => {
        const d = p.decision, close = d.action === 'flatten';
        return `<div class="todo-row ${close ? 'urgent' : ''}"><div class="grow"><b>${close ? 'Close' : d.direction > 0 ? 'Buy' : 'Sell'} ${fmt(d.qty, 4)} ${esc(marketName(d.symbol))}</b>
          <span class="muted small">on ${accountName(p.account, p.accountLabel)}, ${ago(p.created)}</span>
          <div class="muted small">${close ? esc(d.note || '') : `Stop ${esc(d.stop)}${d.target ? `, target ${esc(d.target)}` : ''}, can lose up to ${money(d.risk)}`}</div>
          ${!close && d.snapshotAgeSeconds > 600 ? '<div class="small neg-v">The account value it was sized from is old. Check it first.</div>' : ''}</div>
          ${VIEW_MODE || OV.readOnly ? '' : `<button class="btn primary small" data-plan="${esc(p.id)}|placed">${close ? 'Closed it' : 'I placed it'}</button>
          <button class="btn small ghost" data-plan="${esc(p.id)}|skipped">${close ? 'Dismiss' : 'Skip'}</button>`}</div>`;
      }).join('')}</div>` }) : ''}
    ${signalsSummary(trades.filter(t => !selected || t.strategyId === selected), mine)}
    ${panel({ body: `${shown.length ? logDays(shown, r => r.at, signalsRow, list => { const net = days.get(logDayKey(list[0].at)); return net == null ? '' : `Real ${signed(net)}`; })
        : logEmpty(rows.length ? 'Nothing here for this choice.' : 'No strategy signals or movements recorded here yet.')}
      ${visible.length > limit ? logFoot('data-signal-more', `Show ${Math.min(40, visible.length - limit)} more`, limit, visible.length) : ''}` })}</div>`;
    // Nothing new: leave the page alone, so nothing flickers and keyboard focus stays where it is.
    if (renderSignals.html === html && $('[data-signal-feed]', m)) return;
    renderSignals.html = html;
    m.innerHTML = html;
    logRestore(m);
    $('[data-signal-strategy]', m).onchange = e => { viewState.signalStrategy = e.target.value; viewState.signalLimit = 16; draw(); };
    $$('[data-signal-filter]', m).forEach(b => b.onclick = () => { viewState.signalFilter = b.dataset.signalFilter; viewState.signalLimit = 16; draw(); $(`[data-signal-filter="${b.dataset.signalFilter}"]`, m)?.focus({ preventScroll: true }); });
    const more = $('[data-signal-more]', m); if (more) more.onclick = () => { viewState.signalLimit = limit + 40; draw(); };
    $$('[data-plan]', m).forEach(b => b.onclick = run(async () => {
      const [id, status] = b.dataset.plan.split('|');
      await api(`/api/plans/${id}`, { body: { status } });
      toast(status === 'placed' ? 'Marked as placed.' : 'Skipped.');
      render();
    }));
  };
  draw();
}

// The strip above the feed: what the trades made, won against lost, and how many signals were taken. Last 14 days.
function signalsSummary(trades, rows) {
  const from = new Date(); from.setHours(0, 0, 0, 0); from.setDate(from.getDate() - 13);
  const recent = at => Date.parse(at) >= from.getTime();
  const closed = trades.filter(t => t.closed && t.pnl != null && recent(t.exitAt)).sort((a, b) => Date.parse(a.exitAt) - Date.parse(b.exitAt));
  const real = closed.filter(t => t.broker !== 'paper'), practice = closed.filter(t => t.broker === 'paper'), main = real.length ? real : practice;
  const total = list => list.reduce((s, t) => s + num(t.pnl), 0);
  const entries = rows.filter(r => r.signal?.action === 'enter' && recent(r.signal.received)), took = entries.filter(r => r.group === 'trades').length, trouble = rows.filter(r => r.problem && recent(r.at)).length;
  const net = total(main), before = [...new Set(main.map(t => t.pnlKind))].some(k => k !== 'Net P&L');
  return logStrip({ title: 'Last 14 days', label: 'Result per day, last 14 days', days: main.length ? logPerDay(main, t => t.exitAt, t => num(t.pnl), 14) : null, figures: [
    { label: real.length || !main.length ? 'Real accounts' : 'Practice accounts', value: main.length ? signed(net) : 'No trades', tone: main.length ? signCls(net) : '', title: before ? 'Some results are before fees' : 'After fees', caption: real.length && practice.length ? `Practice <span class="${signCls(total(practice))}">${signed(total(practice))}</span>` : '' },
    ...logWon(main), { label: 'Signals taken', value: `${took} <small>of ${entries.length}</small>`, caption: trouble ? `<span class="warn-v">${trouble} problem${trouble === 1 ? '' : 's'}</span>` : '' }] });
}

const signalsPrice = v => { const x = num(v); return x === null || !Number.isFinite(x) ? '' : x.toLocaleString(undefined, { maximumFractionDigits: Math.abs(x) >= 100 ? 2 : Math.abs(x) >= 1 ? 4 : 6 }); };
const signalsWho = p => /^acct_|^$/.test(p.accountLabel || '') ? 'A removed account' : shortLabel({ label: p.accountLabel });
const signalsReason = r => r === 'no owned open position' ? 'Did not hold this trade' : reason(r);
// "script stop 3608.4 → 3603.1" as a person writes it: "Stop 3,608.4 → 3,603.1"
const signalsMove = text => String(text || '').replace(/^script stop /i, 'Stop ').replace(/^using Vest stop at /i, 'Vest stop now ')
  .replace(/\d{4,}(?:\.\d+)?/g, n => signalsPrice(n)).replace(/^./, c => c.toUpperCase());
// Something went wrong, as against a rule that kept an account out on purpose.
const signalsBadReason = p => ['ACCOUNT_FAILED', 'HARD_FLOOR_BREACHED', 'UNPROTECTED_POSITION', 'UNKNOWN_EXPOSURE', 'NO_ACCOUNT_VALUE', 'ACCOUNT_VALUE_STALE', 'RESET_UNCONFIRMED', 'DLL_RULE_UNKNOWN', 'FLOOR_INVALID',
  'UNSUPPORTED_POSITION_SYMBOL', 'PRICE_STALE', 'NO_STOP', 'INVALID_STOP'].includes(p.reason)
  || (p.reason === 'LIVE_BLOCKED' && !/^Done for today/i.test(p.result || '')) || /reject|fail|error|refus|unknown|timed? ?out|could not|not tightened/i.test(p.result || '');

// One line of the feed: what was done, by which strategy, and the figure. Everything per account is in the opened row.
function signalsRow(r) {
  return logRow({ at: r.at, tone: r.tone, title: esc(r.title), sub: r.problem ? `<span class="${r.bare ? 'neg-v' : 'warn-v'}">${esc(r.problem)}</span>` : `${r.practice ? 'Practice, ' : r.alsoPractice != null ? `Practice ${signed(r.alsoPractice)}, ` : ''}${esc(phoneName(r.strategy))}`, end: r.end, more: logFold(`sig:${r.key}`, esc(r.title), r.body) });
}

// The feed, newest first. An entry signal, its fills, its stop moves and its exit are one row when the records tie them
// together: a fill names its signal, and a stop or exit signal belongs to a trade only when every account that acted on it
// held exactly one matching trade at that moment. Anything else stays a row of its own.
function signalTimeline(signals, trades, accountName) {
  const SIDE = d => d > 0 ? 'Long' : 'Short', rows = [], stories = new Map(), entries = new Map(signals.filter(s => s.action === 'enter').map(s => [s.id, s]));
  const account = t => `${brokerBadge(t.broker)}${esc(shortLabel({ label: t.account }))}${t.broker === 'paper' ? ' (practice)' : ''}`;
  const market = t => t.broker === 'tradovate' ? futuresName(t.symbol) : marketName(t.symbol);
  const story = (key, sg) => { if (!stories.has(key)) stories.set(key, { key, signal: sg, trades: [], later: [] }); return stories.get(key); };
  for (const sg of entries.values()) story(sg.id, sg);
  for (const t of trades) story(t.signal || t.id, entries.get(t.signal)).trades.push(t);
  const acted = sg => (sg.plans || []).filter(p => !/^ignored$/i.test(p.result || ''));
  const heldBy = new Map(), slot = (account, strategy, symbol) => `${account}|${strategy}|${symbol}`;
  for (const s of stories.values()) for (const t of s.trades) { const k = slot(t.accountId, t.strategyId, t.symbol); if (!heldBy.has(k)) heldBy.set(k, []); heldBy.get(k).push({ t, s }); }
  const storyOf = sg => {
    const at = Date.parse(sg.received), found = acted(sg).map(p => { const held = (heldBy.get(slot(p.account, sg.strategy, sg.symbol)) || []).filter(({ t }) => (!sg.direction || t.direction === sg.direction)
      && Date.parse(t.entryAt) <= at && (!t.closed || at <= Date.parse(t.exitAt) + 1000)); return held.length === 1 ? held[0].s : null; });
    return found.length && found.every(s => s && s === found[0]) ? found[0] : null;
  };

  // Stop and exit signals that no trade can claim. A run of them from one strategy is one row, and every one is listed inside it.
  const nothing = sg => /^No matching owned open position/i.test(sg.why || '');
  const trouble = sg => sg.status === 'PRICE_STALE' ? 'No fresh Vest price, so this was ignored' : sg.status === 'expired' ? 'The alert arrived too late, so this was ignored'
    : (sg.plans || []).filter(signalsBadReason).map(p => `${signalsWho(p)}: ${p.result ? signalsMove(p.result) : signalsReason(p.reason)}`)[0] || '';
  const latest = new Map();
  for (const sg of [...signals].sort((x, y) => (Date.parse(y.received) || 0) - (Date.parse(x.received) || 0))) {
    if (sg.action === 'enter') { latest.delete(sg.strategy); continue; }
    const mine = storyOf(sg);
    if (mine) { mine.later.push(sg); continue; }
    const kind = nothing(sg) ? 'nothing' : trouble(sg) || sg.status !== 'routed' ? sg.id : sg.action, last = latest.get(sg.strategy);
    if (last && last.kind === kind && logDayKey(last.list[0].received) === logDayKey(sg.received)) last.list.push(sg);
    else { const run = { kind, list: [sg] }; latest.set(sg.strategy, run); rows.push(run); }
  }

  const origin = sg => ({ engine: '', tradingview: 'From TradingView. ', vela: 'From Vela. ' })[sg.source] ?? `From ${sg.source}. `;
  const level = (label, l) => l?.value == null ? '' : `${label} ${signalsPrice(l.value)}${({ points: ' points away', ticks: ' ticks away' })[l.kind] || ''}`;
  const outcome = p => `${accountName(p.account, p.accountLabel)}<span>${esc(p.result && !/^ignored$/i.test(p.result) ? signalsMove(p.result) : signalsReason(p.reason))}</span>`;
  const list = (title, plans) => plans.length ? `<div class="log-accounts"><h4>${title}</h4>${plans.map(p => `<p>${outcome(p)}</p>`).join('')}</div>` : '';
  const says = sg => esc([origin(sg) + (sg.action === 'enter' ? `Signal to go ${SIDE(sg.side === 'long' || sg.direction > 0 ? 1 : -1).toLowerCase()}` : sg.action === 'protect' ? 'Signal to move the stop' : 'Signal to exit'),
    sg.action === 'enter' ? level('proposed stop', sg.stop) : sg.action === 'protect' ? level('requested stop', sg.stop) : '', sg.action === 'enter' ? level('proposed target', sg.target) : ''].filter(Boolean).join(', '))
    + (sg.status === 'routed' ? '' : `<span>${esc(statusWords(sg) || '')}</span>`) + (sg.why ? `<span>${esc(sg.why)}</span>` : '');

  const out = rows.map(({ kind, list: sgs }) => {
    const sg = sgs[0], n = sgs.length, stop = sg.action === 'protect', done = acted(sg).length;
    return { key: sg.id, at: sg.received, strategy: sg.strategyName || 'Removed strategy', strategyId: sg.strategy, signal: sg, group: 'other', problem: trouble(sg), tone: trouble(sg) ? 'warn' : '',
      title: `${kind === 'nothing' ? (new Set(sgs.map(s => s.action)).size > 1 ? 'Exit and stop moves' : stop ? 'Stop move' : 'Exit') : stop ? 'Moved the stop' : 'Exit signal'}, ${marketName(sg.symbol)}${n > 1 ? `, ${n} times` : ''}`,
      end: `<span class="log-quiet">${sg.status !== 'routed' && kind !== 'nothing' ? 'Not acted on' : done ? (stop && n === 1 && sg.stop?.value != null && sg.stop.kind === 'price' ? signalsPrice(sg.stop.value) : 'Done') : 'Nothing to do'}</span>`,
      body: () => logStep('Strategy', esc(sg.strategyName || 'Removed strategy')) + sgs.map(s => logStep(logClock(s.received), says(s)) + list('Accounts', (s.plans || []).filter(p => !(s.action === 'protect' && /^ignored$/i.test(p.result || ''))))).join('') };
  });

  for (const s of stories.values()) {
    const { signal: sg, trades: ts } = s, first = ts[0], real = ts.filter(t => t.broker !== 'paper'), main = real.length ? real : ts, paper = ts.filter(t => t.broker === 'paper' && t.closed && t.pnl != null);
    const strategy = first?.strategy || sg?.strategyName || 'Removed strategy', direction = first?.direction || (sg?.side === 'long' || sg?.direction > 0 ? 1 : -1);
    const title = `${SIDE(direction)} ${first ? market(main[0]) : marketName(sg.symbol)}`, plans = sg?.plans || [];
    const others = plans.filter(p => p.result !== 'ignored' && !ts.some(t => t.accountId === p.account)), bare = ts.filter(t => !t.closed && t.stop == null)[0];
    const problem = bare ? `${shortLabel({ label: bare.account })}: open with no stop saved, check it now` : sg ? trouble(sg) : '';
    const base = { key: s.key, strategy, strategyId: first?.strategyId || sg?.strategy, title, signal: sg, problem };
    const body = () => signalsStoryHtml(s, { account, says, list, others });
    if (!first) {      // a signal with no trade on record
      const taken = signalOutcome(sg).taken;
      out.push({ ...base, at: sg.received, group: taken ? 'trades' : 'missed', tone: problem ? 'warn' : '', end: `<span class="log-quiet">${taken ? 'Taken' : 'Not taken'}</span>`, body });
      continue;
    }
    const open = main.filter(t => !t.closed), known = main.filter(t => t.closed && t.pnl != null), net = known.reduce((a, t) => a + num(t.pnl), 0);
    const moved = [...ts.flatMap(t => [t.entryAt, t.closed ? t.exitAt : null, ...(t.closed ? [] : t.events.map(v => v.at))])].filter(Boolean).map(Date.parse);
    out.push({ ...base, at: moved.length ? new Date(Math.max(...moved)).toISOString() : null, group: 'trades', bare: !!bare, practice: !real.length, alsoPractice: real.length && paper.length ? paper.reduce((a, t) => a + num(t.pnl), 0) : null, realNet: real.length && known.length ? net : null,
      tone: bare ? 'bad' : problem ? 'warn' : open.length ? 'open' : !known.length ? '' : net > 0 ? 'ok' : net < 0 ? 'bad' : '',
      end: open.length ? 'Open' : known.length ? `<span class="${signCls(net)}">${signed(net)}</span>` : 'Closed', body });
  }
  return out.sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0));
}

// What an opened trade shows: every step in order, then the accounts that did not take it.
function signalsStoryHtml({ signal: sg, trades, later }, { account, says, list, others }) {
  const steps = [], add = (at, html) => steps.push({ at, html }), many = trades.length > 1, who = t => many ? `<span>${account(t)}</span>` : '';
  if (sg) add(sg.received, says(sg));
  for (const s of later) add(s.received, says(s) + (s.plans || []).filter(p => !/^ignored$/i.test(p.result || '')).map(p => `<span>${esc(signalsWho(p))}: ${esc(p.result ? signalsMove(p.result) : signalsReason(p.reason))}</span>`).join(''));
  for (const t of trades) {
    add(t.entryAt, `<b>${t.entry != null ? `Filled at ${signalsPrice(t.entry)}` : 'Entry recorded'}</b>${t.entryRecorded ? '<span>Time the fill was seen</span>' : ''}
      <dl class="log-facts"><div><dt>Account</dt><dd>${account(t)}</dd></div>${[['Size', t.qty], ['First stop', t.initialStop], [!t.closed && t.stop !== t.initialStop ? 'Stop now' : '', t.stop], ['Target', t.target]]
        .filter(([k, v]) => k && v != null).map(([k, v]) => `<div><dt>${k}</dt><dd>${signalsPrice(v)}</dd></div>`).join('')}</dl>`);
    for (const move of t.events) {
      const what = move.what;
      if (!/^(?:script stop |stop .*→|stop moved |stop requested at |using Vest stop)/i.test(what)) continue;
      const pending = /^stop requested/i.test(what) || (t.broker === 'vest' && /^stop\s*→/.test(what));
      add(move.at, `${esc(signalsMove(what))}${pending ? '<span>Asked for, not confirmed at this point</span>' : ''}${who(t)}`);
    }
    if (t.closed) add(t.exitAt, `<b>${t.exit == null ? 'Position closed' : `Closed at ${signalsPrice(t.exit)}`}${t.pnl == null ? '' : `, <span class="${signCls(t.pnl)}">${signed(t.pnl)}</span>`}</b>
      <span>${esc(exitWords(t.reason, t.pnl))}${t.pnl == null || t.pnlKind === 'Net P&L' ? '' : `, ${esc(t.pnlKind)}`}</span>${who(t)}${t.exitRecorded ? '<span>Time the close was seen</span>' : ''}${t.strategyResult ? `<span>${esc(strategyResultText(t.strategyResult))}</span>` : ''}`);
  }
  steps.sort((a, b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0));
  let day = '';
  return logStep('Strategy', esc(trades[0]?.strategy || sg?.strategyName || 'Removed strategy')) + steps.map(s => { const k = logDayKey(s.at), label = k && k !== day ? `${new Date(s.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} ` : ''; day = k || day; return logStep(`${label}${logClock(s.at)}`, s.html); }).join('')
    + list(`${others.length} account${others.length === 1 ? '' : 's'} not used`, others);
}

// ------------------------------------------------------------------------------------------
// Price data
async function renderData(m, signal) {
  const [ds, setup] = await Promise.all([api('/api/datasets', { signal }), api('/api/setup', { signal }).catch(() => ({ instruments: [] }))]);
  if (signal.aborted) return;
  const markets = (setup.instruments || []).map(i => i.symbol);
  if (!markets.length) markets.push('NDX-USD-PERP', 'SPX-USD-PERP', 'GC-PERP');
  const pick = OV?.strategies?.[0]?.symbol || markets[0];
  const opts = markets.map(x => `<option ${x === pick ? 'selected' : ''}>${esc(x)}</option>`).join('');
  const dataDay = at => at ? new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '';
  m.innerHTML = `${pageHead({ title: 'Price data', state: 'Markets you trade are recorded automatically' })}
  <div class="pg-grid">
    <form class="pn w6" id="csvf"><h2 class="pn-title">${V.icon('data')}Import a CSV file</h2><div class="form">
      <label class="f">File<input type="file" name="file" accept=".csv,.txt" required></label>
      <label class="f">Market<select name="symbol">${opts}</select></label>
      <label class="f">Name<input type="text" name="label" placeholder="file name if blank"></label></div>
      <p class="log-cap">NinjaTrader bar times are corrected automatically.</p>
      <div class="pn-foot"><button class="btn">Import</button></div></form>
    <form class="pn w6" id="vestf"><h2 class="pn-title">${V.icon('bolt')}Download from Vest</h2><div class="form">
      <label class="f">Market<select name="symbol">${opts}</select></label>
      <label class="f">How far back<select name="span"><option value="recent">About 500 bars (instant)</option><option value="1">1 day of 1-minute bars</option><option value="3" selected>3 days of 1-minute bars</option><option value="7">7 days of 1-minute bars</option><option value="13">13 days of 1-minute bars</option></select></label>
      <label class="f" data-tfrow>Bar size<select name="timeframe">${[1, 3, 5, 15, 30, 60, 240].map(t => `<option value="${t}" ${t === 5 ? 'selected' : ''}>${t >= 60 ? t / 60 + ' hour' : t + ' minutes'}</option>`).join('')}</select></label></div>
      <p class="log-cap" title="Day ranges are rebuilt from Vest's trades, a few requests a second">No login needed. Runs in the background and merges with what you have.</p>
      <div class="row pn-foot"><button class="btn">Download</button><span class="muted small" id="vest-progress"></span></div></form>
  ${ds.length ? panel({ title: 'Saved prices', icon: 'data', body: `<div class="log-data">${ds.map(d => `<div class="rw"><div class="rw-name" title="${esc(`${d.symbol}, ${when(d.first)} to ${when(d.last)}`)}"><b>${esc(marketName(d.symbol))}, ${esc(d.timeframe)} min</b><span>${esc(datasetName(d.label))}${d.bars == null ? '' : `, ${Number(d.bars).toLocaleString()} bars`}${d.gaps ? `, ${esc(d.gaps)} gaps` : ''}${d.skipped ? `, ${esc(d.skipped)} bad rows skipped` : ''}</span></div>
      <span class="rw-n log-range">${dataDay(d.first)} to ${dataDay(d.last)}</span><span class="rw-n">${d.source === 'recorded' || VIEW_MODE ? '' : `<button class="btn small danger" data-del="${esc(d.id)}">Delete</button>`}</span></div>`).join('')}</div>` }) : panel({ title: 'Saved prices', icon: 'data', body: logEmpty('No price data yet.') })}</div>`;
  $('#csvf').onsubmit = run(async e => {
    e.preventDefault(); const f = e.target; const file = f.file.files[0];
    const csv = await file.text();
    const d = await api('/api/datasets', { body: { csv, symbol: f.symbol.value, label: f.label.value || file.name } });
    toast(`Imported ${d.bars} bars (${d.timeframe}m)`); render();
  });
  const tfRow = () => { $('[data-tfrow]').hidden = $('#vestf').span.value !== 'recent'; };
  $('#vestf').span.onchange = tfRow; tfRow();
  $('#vestf').onsubmit = run(async e => {
    e.preventDefault(); const f = e.target; const b = f.querySelector('button'); const out = $('#vest-progress');
    b.disabled = true; b.textContent = 'Downloading…';
    try {
      if (f.span.value === 'recent') {
        const d = await api('/api/datasets/vest', { body: { symbol: f.symbol.value, timeframe: Number(f.timeframe.value), mode: 'recent' } });
        toast(`Saved ${d.bars} bars`); render(); return;
      }
      const { job } = await api('/api/datasets/vest', { body: { symbol: f.symbol.value, mode: 'history', minutes: Number(f.span.value) * 1440 } });
      for (;;) {
        await new Promise(r => setTimeout(r, 1500));
        const j = await api(`/api/datasets/jobs/${job}`);
        if (out?.isConnected) out.textContent = `${j.percent}%, ${j.seconds} s`;
        if (j.state === 'failed') throw new Error(j.error);
        if (j.state === 'done') { toast(`Saved ${j.dataset?.bars ?? ''} one-minute bars`); render(); return; }
      }
    } finally { if (b.isConnected) { b.disabled = false; b.textContent = 'Download'; } }
  });
  $$('[data-del]').forEach(b => b.onclick = run(async () => { if (!(await ask('Delete this data?'))) return; await api(`/api/datasets/${b.dataset.del}`, { method: 'DELETE' }); render(); }));
}

// ------------------------------------------------------------------------------------------
// Connection setup. Forms stay intact while status refreshes.
async function refreshConnection() {
  const target = $('#connection-status');
  if (!target) return;
  try {
    const live = await api('/api/live');
    if (!target.isConnected) return;
    const installed = document.documentElement.dataset.vestAutopilotCompanion === 'installed';
    const line = $('.pg-state', target.closest('main'));
    if (line) { line.className = `pg-state ${live.login ? '' : 'warn'}`; line.textContent = `${live.login ? 'Connected' : 'Waiting for Vest'}, ${live.accounts.length} account${live.accounts.length === 1 ? '' : 's'}`; line.title = 'Autopilot keeps this connection alive by itself. You can close this and walk away.'; }
    // Calm, hands-off copy: the companion keeps the session alive on its own, so we
    // never nag the user to reopen or refresh Vest. We only note the one first-time
    // step (installing the companion) if it isn't present.
    target.innerHTML = `${installed ? '' : '<span title="One-time setup: open Set up this browser below, then you are done.">Companion not installed</span>'}<button class="pn-link" type="button" id="connection-refresh">Refresh</button>`;
    $('#connection-refresh').onclick = run(refreshConnection);
    const accounts = $('#connection-accounts');
    if (accounts) accounts.innerHTML = (OV?.accounts || []).filter(a => a.environment === 'vest' && !a.finished).map(a => {
      const c = a.connection || {};
      const st = accountStatus(a, accountNumbers(a));
      const toneClass = { bad: 'bad', warn: 'warn', ok: 'ok', info: '', off: '' }[st.tone] || '';
      const look = toneClass === 'bad' || toneClass === 'warn', plural = (k, w) => `${k || 0} ${w}${k === 1 ? '' : 's'}`;
      return `<div class="rw conn-acct" title="${esc(st.detail)}"><div class="rw-name"><b>${acctName(a)}</b><span>${plural(c.positions, 'position')}, ${plural(c.orders, 'pending order')}</span>${look ? `<span class="warn-v">${esc(st.detail)}</span>` : ''}</div>
        <span class="tag status ${toneClass}">${esc(st.label)}</span><div class="rw-name rw-n" title="Account value, and what is available"><b>${money(num(a.snapshot?.equity))}</b><span>${money(c.balance)} available</span></div></div>`;
    }).join('') || sRow('No accounts yet', 'Keep Vest open and signed in; this page updates by itself.');
    const select = $('#remote-account');
    if (select && document.activeElement !== select) {
      const selected = select.value;
      select.innerHTML = '<option value="">Choose an account read from Vest</option>' + live.accounts.map(a => `<option value="${esc(a.id)}">${esc(a.label || a.id)}, ${money(a.balance)}</option>`).join('');
      select.value = selected;
    }
  } catch (e) { if (target.isConnected) target.textContent = e.message; }
}

// Shared row layout (Settings, Connect Vest, strategy script). Every section is built from the same three parts: a group (title + one card),
// rows inside it (label and explanation on the left, the control on the right) and numbered
// set-up steps, which are rows with a number in front. Changes save as soon as they are made.
const sRow = (label, desc, ctl = '', cls = '') => `<div class="rw set-row${cls ? ` ${cls}` : ''}"><div class="rw-name set-text"><b>${label}</b>${desc ? `<span>${desc}</span>` : ''}</div>${ctl ? `<div class="set-ctl">${ctl}</div>` : ''}</div>`;
const sStep = (n, label, desc, body = '') => `<div class="set-step"><span class="step-n">${n}</span><div class="set-body"><b>${label}</b>${desc ? `<p>${desc}</p>` : ''}${body}</div></div>`;
const sGroup = (title, rows, { note = '', action = '', attrs = '', icon = '', cls = '', more = null } = {}) => panel({ title, icon, link: action, attrs, cls: `set-group ${cls}`,
  body: `${note ? `<p class="set-note">${note}</p>` : ''}<div class="set-list">${rows}</div>`, foot: more ? `<details class="set-more"><summary>${more[0]}</summary>${more[1]}</details>` : '' });
// Instructions: one closed panel, open only while there is still something to connect.
const sHow = (title, body, open = false) => `<details class="pn set-how" ${open ? 'open' : ''}><summary>${title}</summary>${body}</details>`;
const sState = (tone, text) => `<span class="tag status ${tone}">${text}</span>`;
const sSwitch = (name, on, label = name) => `<input class="switch" type="checkbox" name="${name}" ${on ? 'checked' : ''} aria-label="${esc(label)}">`;
const sNum = (name, value, unit = '', label = name) => `<span class="set-num"><input type="number" name="${name}" value="${esc(value)}" aria-label="${esc(label)}">${unit ? `<span>${unit}</span>` : ''}</span>`;

async function renderConnection(m, signal) {
  const [setup, live] = await Promise.all([api('/api/setup', { signal }), api('/api/live', { signal })]);
  if (signal.aborted) return;
  const permission = live.permission || {};
  const locals = (OV?.accounts || []).filter(a => a.environment === 'vest');
  const liveMarkets = setup.instruments.filter(i => i.qualified).length;
  m.innerHTML = `${crumbHtml()}${pageHead({ title: 'Connect Vest', state: live.login ? 'Connected' : 'Waiting for Vest', tone: live.login ? '' : 'warn',
      actions: '<a class="btn small primary" href="https://next.vestmarkets.com" target="_blank" rel="noopener noreferrer">Open Vest</a>' })}
    <div class="pg-grid">
    ${sGroup('Accounts', '<div id="connection-accounts"></div>', { icon: 'accounts', cls: 'w6', action: '<span id="connection-status" class="conn-status"></span>', more: ['How accounts get here', '<p>New authorised accounts appear here by themselves. Set their loss rules on the Accounts page before assigning strategies.</p>'] })}
    ${sGroup('Daily use', sRow('Vest', 'Keep one Vest tab open and signed in')
      + sRow('Autopilot launcher', 'Keep it running. It starts with Windows and restarts itself')
      + sRow('Before resuming entries', 'Review the account cards and any warnings')
      + sRow('Markets open for live orders', 'Arm an account on the Accounts page to trade', `<b class="num">${liveMarkets} of ${setup.instruments.length}</b>`), { icon: 'check', cls: 'w6' })}
    ${sHow('Set up this browser', `<p>Once connected, leave Vest open in this browser. Autopilot reuses the session, finds new accounts and keeps balances, positions and orders in sync.</p>
      <div class="set-list">${sRow('1. Install the companion', `In <code>chrome://extensions</code> turn on Developer mode, choose <b>Load unpacked</b> and pick <code>${esc(setup.companionPath)}</code>.`, '<button class="btn small" type="button" id="companion-folder">Open folder</button>')
      + sRow('2. Connect this browser', '<span id="pair-result" aria-live="polite">Lets the companion use your Vest sign-in. Only needed once.</span>', '<button class="btn small" type="button" id="pair-companion">Connect this browser</button>')
      + sRow('Local token', 'Not your Vest password or login. Paste it into the companion once; it keeps the Vest token in memory only. Not needed if <b>Connect this browser</b> works.',
        '<button class="btn small" id="show-token" type="button">Show</button><button class="btn small" id="copy-token" type="button">Copy</button>')}</div>
      <div class="token-row"><code id="local-token" data-token="${esc(TOKEN || '')}">••••••••••••••••</code></div>`, !live.login)}
    </div>`;
  $('#companion-folder').onclick = run(() => api('/api/setup/open-companion', { body: {} }));
  $('#show-token').onclick = () => {
    const el = $('#local-token');
    el.textContent = el.textContent === '••••••••••••••••' ? (el.dataset.token || 'Token unavailable') : '••••••••••••••••';
    $('#show-token').textContent = el.textContent === '••••••••••••••••' ? 'Show' : 'Hide';
  };
  $('#copy-token').onclick = run(async () => {
    const token = $('#local-token').dataset.token;
    if (!token) throw new Error('Local token is unavailable. Reopen the dashboard from the launcher.');
    await navigator.clipboard.writeText(token);
    toast('Local token copied');
  });
  $('#pair-companion').onclick = () => {
    if (document.documentElement.dataset.vestAutopilotCompanion !== 'installed') {
      $('#pair-result').textContent = 'Install the companion, then refresh this dashboard.';
      return;
    }
    $('#pair-result').textContent = 'Connecting…';
    window.dispatchEvent(new Event('vest-autopilot-pair'));
  };
  await refreshConnection();
}
window.addEventListener('vest-autopilot-paired', e => {
  if ($('#pair-result')) $('#pair-result').textContent = e.detail === 'connected' ? 'Companion connected. It will open Vest and use your existing sign-in.' : String(e.detail);
});

// Settings
// Account manager: one page for how every account is run. Same cards, bars, tiles and tables as Accounts.
async function renderManager(m, signal) {
  const dirTxt = d => (d || 0) > 0 ? 'Long' : 'Short';
  let reviewRows = null;
  let reviewBusy = false;
  let reviewLastRead = 0;
  let futuresTrades = null, tradesRead = 0;
  const readTrades = async () => {
    if (managerTab !== 'activity' || Date.now() - tradesRead < 300000) return false;
    tradesRead = Date.now();
    try { futuresTrades = await api('/api/manager/trades', { signal }); }
    catch (e) { futuresTrades = futuresTrades || { days: 14, trades: [], errors: [e.message] }; }
    return true;
  };
  let managerTab = viewState.managerTab || 'accounts';
  let selectedAccount = viewState.managerAccount || null;
  const draw = x => {
    const evs = x.accounts.filter(a => a.phase === 'evaluation'), fus = x.accounts.filter(a => a.phase === 'funded');
    const prs = x.accounts.filter(a => a.phase === 'practice');
    const tile = (label, value, note, cls = '') => `<div class="kpi"><span class="kpi-label">${label}</span><b class="kpi-value ${cls}">${value}</b><span class="kpi-note">${note}</span></div>`;
    const row = r => {
      const a = OV.accounts.find(o => o.id === r.id) || { id: r.id, name: r.name, label: r.name, environment: r.environment, kind: r.phase };
      const practice = r.phase === 'practice', st = practice ? { key: '', label: 'Practice' } : managerEntryStatus(a), open = selectedAccount === r.id;
      const eq = num(r.equity ?? r.original), lo = num(r.floor) ?? 0, start = num(r.original) ?? 0;
      const more = open ? `<div><dl class="fx">${ruleRow('Account value', money(eq))}${ruleRow('Started with', money(start, 0))}${ruleRow('Fails below', money(lo, 0))}
          ${r.phase === 'evaluation' ? ruleRow('To pass', r.target ? money(Math.max(0, num(r.target) - eq), 0) : 'Target not read yet') : ''}${r.phase === 'funded' ? ruleRow('Withdrawable', money(Math.max(0, eq - start), 0)) : ''}</dl></div>
        <div><dl class="fx">${ruleRow('Next trade risks', a.nextRisk ? money(a.nextRisk.risk) : r.riskPerTrade != null ? money(r.riskPerTrade) : '—')}
          ${r.positions.length ? r.positions.map(p => ruleRow(`${dirTxt(p.direction)} ${esc(marketName(p.symbol) || p.symbol)}`, p.risk ? `${money(p.risk)} at risk` : 'Open', p.outside ? `opened outside Autopilot, ${esc(p.qty)} at ${esc(fmt(num(p.entry), 2))}` : esc(p.strategy || ''))).join('') : ruleRow('Open trades', 'None')}</dl>
          ${a.nextRisk?.why ? `<p class="fg-c">Size ${esc(a.nextRisk.why)}</p>` : ''}</div>` : '';
      return managerRow({ a, st, open, more, left: eq - lo, total: start - lo, today: acctToday(a), goal: r.phase === 'evaluation' && r.target ? `Pass at ${money(r.target, 0)}` : '—',
        kind: practice ? 'Practice, pretend money' : acctKind({ ...a, kind: r.phase }, r.nextUp && st.key === 'ready' ? 'next in rotation' : ''),
        notes: r.positions.filter(p => p.outside && p.noStop).map(p => acctNote('bad', `No stop on ${esc(marketName(p.symbol) || p.symbol)}`)).join('')
          + (practice ? '' : acctNotes(a, { tone: st.key === 'ready' ? 'ok' : st.key === 'blocked' ? 'warn' : 'off', detail: st.key === 'disarmed' ? '' : st.detail })) });
    };
    const openProtection = new Set($$('details[data-protection-details][open]', m).map(el => el.dataset.protectionDetails));
    const visible = (OV.accounts || []).filter(a => !isFinished(a) && !inactiveFuturesAccount(a));
    const real = visible.filter(a => a.environment !== 'paper');
    const links = (OV.tradovate?.connections || []).filter(c => c.route === 'crosstrade');
    const pnl = managerTab === 'accounts' ? managerSessionPnl(real, reviewRows?.[0]?.day || OV.tradovate?.session?.tradeDate) : '';
    const list = managerTab === 'accounts' ? [...futuresSizingHtml(x, reviewRows, selectedAccount), ...[...fus, ...evs, ...prs].map(row)] : [];
    m.innerHTML = `${pageHead({ title: 'Account manager', state: x.enabled ? 'Automatic routing and sizing on' : 'Off, strategies use their own account picks', tone: x.enabled ? '' : 'off',
        actions: `<button class="btn small" id="mg-settings">Settings</button><button class="btn small ${x.enabled ? '' : 'primary'}" id="mg-toggle">${x.enabled ? 'Switch off' : 'Switch on'}</button>` })}
      <div class="seg" role="tablist" aria-label="Account manager sections">
        ${[['accounts', 'Accounts'], ['activity', 'Activity'], ['pnl', 'Plan P&L']].map(([id, title]) =>
          `<button type="button" role="tab" aria-selected="${managerTab === id}" data-mgr-tab="${id}">${title}</button>`).join('')}
      </div>
      ${managerTab === 'accounts' ? `<div class="pg-grid">${pnl}${managerStatePanel(real, links, reviewRows, !pnl)}
        ${managerLivePositions(real, reviewRows)}
        ${list.length ? panel({ title: 'Accounts', icon: 'accounts', cls: 'mgr-list', body: `<div><div class="mgr-row mgr-cols" aria-hidden="true"><span>Account</span><span>Status</span><span>Where it stands</span><span class="rw-n">Today</span><span class="rw-n">Left to lose</span><span></span></div>${list.join('')}</div>` })
          : emptyNote('No accounts yet. Open Accounts and connect Vest, CrossTrade or MyFundedPerps.')}</div>` : ''}
      ${managerTab === 'pnl' ? pnlSection(x.pnl, x.config || {}) : ''}
      ${managerTab === 'activity' ? activityHtml(x, futuresTrades, links.length > 0) : ''}`;
    logRestore(m);
    $$('[data-protection-details]', m).forEach(el => { el.open = openProtection.has(el.dataset.protectionDetails); });
    $$('[data-protect-position]', m).forEach(form => form.onsubmit = run(async event => {
      event.preventDefault();
      const account = OV.accounts.find(a => a.id === form.dataset.protectPosition);
      if (!account || VIEW_MODE || OV.readOnly) return;
      const values = Object.fromEntries(new FormData(form));
      const qty = Number(form.dataset.contracts);
      const message = `Place a stop-market at ${values.stop}${values.target ? ' and linked take-profit limit at ' + values.target : ''}
        for ${Math.abs(qty)} ${form.dataset.contract} on ${account.label || account.id}?`;
      if (!(await ask(message))) return;
      const reply = await api(`/api/tradovate/accounts/${account.id}/protect-position`, {
        body: { contract: form.dataset.contract, contracts: qty, stop: values.stop, target: values.target, confirmed: true }
      });
      toast(reply.message);
      await poll({ force: true });
      await fill();
    }));
    $$('[data-mgr-tab]', m).forEach(button => button.onclick = () => {
      managerTab = viewState.managerTab = button.dataset.mgrTab;
      draw(x);
      readTrades().then(changed => { if (changed && !signal.aborted) draw(x); });
    });
    $$('[data-mgr-select]', m).forEach(button => button.onclick = () => {
      selectedAccount = viewState.managerAccount = selectedAccount === button.dataset.mgrSelect ? null : button.dataset.mgrSelect;
      draw(x);
    });
    $$('[data-profit-review]').forEach(btn => btn.onclick = run(async () => {
      const row = reviewRows.find(r => r.id === btn.dataset.profitReview);
      if (reviewBusy || !row?.canApprove) return;
      reviewBusy = true;
      draw(x);
      try {
        row.verified = await api('/api/manager/profit-review', {
          body: { id: row.id, day: row.day, baseline: row.baseline, target: row.target }
        });
        row.result = 'CrossTrade verified';
      } catch (e) { row.result = e.message; }
      finally { reviewBusy = false; if (!signal.aborted) draw(x); }
    }));
    for (const id of ['rt-more', 'fut-more']) { const more = $(`#${id}`, m); if (more) more.onclick = () => { viewState[id] = !viewState[id]; draw(x); }; }
    $('#mg-settings').onclick = () => nav('settings');
    if (!VIEW_MODE && !OV.readOnly) {
      wireFirmRules(m, fill);
      $$('[data-mgr-edit]', m).forEach(button => button.onclick = () => {
        const account = OV.accounts.find(a => a.id === button.dataset.mgrEdit);
        if (account) tradovateForm(account, fill);
      });
    }
    const pf = $('#mg-pay');
    if (pf) pf.onsubmit = run(async ev => {
      ev.preventDefault();
      await api('/api/manager/ledger', { body: { kind: pf.kind.value, amount: pf.amount.value, note: pf.note.value } });
      toast('Recorded.'); fill();
    });
    m.onclick = run(async ev => {      // the button appears when its row is opened
      const b = ev.target.closest('[data-led-del]');
      if (!b || !(await ask('Remove this entry from the P&L?'))) return;
      await api(`/api/manager/ledger/${b.dataset.ledDel}`, { method: 'DELETE' }); fill();
    });
    $('#mg-toggle').onclick = run(async () => {
      await api('/api/settings', { body: { manager: { enabled: !x.enabled } } });
      toast(x.enabled ? 'Account manager off.' : 'Account manager on.');
      await poll();
      fill();
    });
    acctViewOnly(m);
  };
  if (!renderManager.paths) {
    try { renderManager.paths = await (await fetch('manager-paths.json', { signal })).json(); } catch { renderManager.paths = null; }
  }
  const P = renderManager.paths;
  const sign = v => (v >= 0 ? '+' : '−') + money(Math.abs(v), 0);
  const pnlSection = (p, cfg) => {
    if (!p) return '';
    const day = Math.max(0, Math.min(P ? P.days : 0, Math.round(p.day)));
    const net = Number(p.net), ifNow = Number(p.ifWithdrawnNow);
    const verdict = !p.started ? 'Starts with your first evaluation' : !P ? 'Payouts received less evaluation fees' : `Day ${day}, ${net + 1 >= P.p50[day] ? 'at or above typical' : net >= P.p10[day] ? 'below typical, inside the normal range' : 'in the bad 1 in 10'}`;
    const chart = V.equityChart('mg-pnl', [{ name: 'Your profit (payouts − fees)', points: p.curve.length > 1 ? p.curve : [[0, 0], [Math.max(p.day, .1), 0]] }], [{ label: 'break-even', value: 0 }], {
      startMark: true, fill: false, axisTitle: 'Days since the plan started', label: 'Plan profit so far', height: !VIEW_MODE && innerWidth > 1100 ? 384 : 236, xLabel: d => `day ${Math.round(d)}` });
    const what = e => ({ fee: 'Evaluation fee', payout: 'Payout', deposit: 'Money added' })[e.kind] || esc(e.kind);
    return `<div class="pg-grid">
      ${panel({ title: 'Plan P&amp;L', icon: 'strategies', cls: 'w8', attrs: 'aria-label="Plan profit and loss"', body: `${figure({ label: 'Profit so far', value: sign(net), tone: signCls(net), hero: true, caption: verdict, title: P ? `The simulator’s typical result by now is ${signed(P.p50[day])}, a bad 1 in 10 is ${signed(P.p10[day])} and a good 1 in 10 is ${signed(P.p90[day])}` : 'Payouts received less evaluation fees' })}<div>${chart}</div>` })}
      ${panel({ title: 'Money in and out', icon: 'accounts', cls: 'w4', body: `${facts([['Spent on evaluations', money(p.fees)], ['Most out of pocket so far', money(p.outOfPocket)], ['Payouts received', money(p.payouts), '', 'You record these'],
          ['Withdrawable now, 80% split', money(p.withdrawable)], ['If you withdrew now', signed(ifNow), signCls(ifNow)]])}
        ${p.started ? '' : `<p class="log-cap">Fees come first, so the simulator dips before payouts lift it${P ? `. Typical break-even is around day ${P.p50.findIndex((v, i) => i > 0 && v > 0)}` : ''}.</p>`}${VIEW_MODE ? '' : `<h3 class="log-h">Record money</h3><form id="mg-pay" class="log-form log-pair">
        <select name="kind" aria-label="Type"><option value="payout">Payout received</option><option value="fee">Evaluation fee (manual)</option><option value="deposit">Money added</option></select>
        <input name="amount" type="number" min="0.01" step="0.01" placeholder="Amount $" aria-label="Amount in dollars" required ${OV.readOnly ? 'disabled' : ''}>
        <input name="note" type="text" maxlength="80" placeholder="Note (optional)" aria-label="Note">
        <button class="btn" type="submit" ${OV.readOnly ? 'disabled' : ''}>Record</button></form>
        <p class="log-cap">Record each Vest payout here, Autopilot cannot see them. Futures payouts are added by themselves.</p>
        <p class="log-cap">New evaluation fees are added by themselves, ${money(cfg.evalPrice || 81, 0)} per 5K and ${money(cfg.futuresEvalPrice || 110, 0)} per 10K Miami. Change them in Settings.</p>`}` })}
      ${p.entries.length ? panel({ title: `Entries (${p.entries.length})`, icon: 'backtests', body: logDays(p.entries, e => e.at, e => logRow({ at: e.at, title: what(e), sub: `${e.note ? esc(plainNames(e.note)) : ''}${e.auto ? `${e.note ? ', ' : ''}automatic` : ''}`,
        end: `<span class="${e.kind === 'payout' ? 'pos-v' : e.kind === 'fee' ? 'neg-v' : ''}">${e.kind === 'fee' ? '−' : e.kind === 'payout' ? '+' : ''}${money(e.amount)}</span>`,
        more: VIEW_MODE || OV.readOnly ? '' : logFold(`led:${e.id}`, what(e), () => `<button class="btn small" type="button" data-led-del="${esc(e.id)}">Remove this entry</button>`) })) }) : ''}
</div>`;
  };
  const fill = async () => {
    if (viewState.editing) return;
    try {
      const x = await api('/api/manager', { signal });
      if (!VIEW_MODE && !OV.readOnly && !reviewBusy && Date.now() - reviewLastRead > 30000) {
        reviewLastRead = Date.now();
        try { reviewRows = await api('/api/manager/profit-review', { signal }); }
        catch { /* Keep the previous review when the status read is temporarily unavailable. */ }
      }
      if (!signal.aborted && !viewState.editing) { draw(x); restoreTyped(m); }
      if (await readTrades() && !signal.aborted && !viewState.editing) { draw(x); restoreTyped(m); }
    } catch (e) { if (!signal.aborted) showPageError(m, e.message, fill); }
  };
  await fill();
  liveTimer = setInterval(() => { if (view === 'manager' && !document.hidden && !userBusy()) fill(); }, VIEW_MODE ? 60000 : 10000);
}

// The event log in plain words: kind -> [title, what the record adds, tone]. Text is escaped where it is drawn.
const EVENT_USD = v => v == null || v === '' ? '' : money(v);
const EVENT_TRADE = p => [p.direction ? `${num(p.direction) > 0 ? 'Long' : 'Short'} ${signalsPrice(Math.abs(num(p.qty)))} ${marketName(p.symbol || p.market || p.marketId)}` : marketName(p.symbol || ''), p.fill != null ? `at ${signalsPrice(p.fill)}` : '', p.stop != null ? `stop ${signalsPrice(p.stop)}` : ''].filter(Boolean).join(', ');
const EVENT_EXIT = p => [`${exitWords(p.trail ? 'profit trail' : p.reason, p.net ?? p.pnl)}${p.exit != null ? ` at ${signalsPrice(p.exit)}` : ''}`, p.net != null ? signed(p.net) : ''].filter(Boolean).join(', ');
const EVENT_WORDS = {
  Startup: ['Autopilot started', p => p.entriesPaused ? 'New entries are paused' : ''], Shutdown: ['Autopilot stopped'], Warm: ['Price history loaded', p => p.bars ? `${Number(p.bars).toLocaleString()} candles` : ''],
  Feed: ['Price feed', p => p.state === 'reconnecting' ? 'Lost the connection, trying again' : [p.state, p.detail].filter(Boolean).join(', '), p => /fail|error|stale|disconnect|down/i.test(`${p.state} ${p.detail || ''}`) ? 'warn' : ''], VestLogin: ['Vest login renewed'],
  Signal: ['Strategy signal', p => [p.action === 'enter' ? `Go ${p.side}` : p.action === 'protect' ? 'Move the stop' : 'Exit', p.status === 'routed' ? '' : statusWords(p)].filter(Boolean).join(', '), p => ['PRICE_STALE', 'expired'].includes(p.status) ? 'warn' : ''],
  Entries: ['New entries switched', p => p.paused ? 'Paused' : 'Allowed again'], Incident: ['Needs a look', p => p.title, p => p.severity === 'info' ? '' : p.severity === 'warning' ? 'warn' : 'bad'],
  PaperFill: ['Practice trade opened', EVENT_TRADE], PaperExit: ['Practice trade closed', EVENT_EXIT], PaperReset: ['Practice account reset'],
  AlertRejected: ['Alert refused', p => p.why === 'bad secret' ? 'Wrong secret in the message' : p.why === 'expired' ? 'It arrived too late' : p.why, 'warn'], VelaWebhookRejected: ['Vela alert refused', p => p.why || p.error || p.reason, 'warn'], VelaTestReceived: ['Vela test received'],
  LiveOrder: ['Order sent to Vest', p => p.error || (p.outcome == null ? '' : `Outcome: ${p.outcome}`), p => p.error || /fail|reject|unknown|error/i.test(p.outcome || '') ? 'bad' : ''],
  LiveCloseSent: ['Close sent to Vest', p => p.why], LiveClosed: ['Position closed in Vest', p => marketName(p.symbol)], LiveClosedVerified: ['Close confirmed by Vest'], ExecutionTelemetry: ['Trade quality recorded'],
  LiveAccountConfigured: ['Account trading switched', p => p.live ? 'On' : 'Off'], LivePermissionRecorded: ['Permission to trade recorded'], LivePermissionGrantedByArming: ['Permission given by switching the account on'],
  StopUpdateVerified: ['Stop move confirmed', p => `At ${signalsPrice(p.trigger)}`], StopSlippage: ['Stop filled away from its price', p => `${marketName(p.symbol)}, stop ${signalsPrice(p.stop)}, filled ${signalsPrice(p.exit)}`],
  VestStopEditAccepted: ['Your stop change was accepted', p => `${signalsPrice(p.previousStop)} to ${signalsPrice(p.stop)}`], ManualStopTightened: ['You tightened a stop', p => `To ${signalsPrice(p.trigger)}`], ManualTradovateProtection: ['You added protection to a futures trade'],
  ProfitTrailSetting: ['Profit trail setting changed', p => p.threshold ? `Starts at ${EVENT_USD(p.threshold)}` : 'Off'], ProfitTrailActivated: ['Profit trail started', p => `Open profit ${EVENT_USD(p.unrealizedPnl)}`], ProfitTrailStopRequested: ['Profit trail asked for a stop', p => `At ${signalsPrice(p.trigger)}`],
  PortfolioDrawdownCheckpoint: ['Portfolio check saved'], PortfolioDrawdownExit: ['Portfolio record closed a trade', p => [marketName(p.symbol), p.reason].filter(Boolean).join(', ')], PortfolioDrawdownFault: ['Portfolio check failed', p => p.error, 'bad'],
  TllSafeguardExit: ['Safety rule closed a trade', p => [marketName(p.symbol), p.reason].filter(Boolean).join(', '), 'warn'], TllOrderCancelSent: ['Safety rule cancelled an order', p => [marketName(p.symbol), p.reason].filter(Boolean).join(', '), 'warn'], TllExitConfirmed: ['Safety close confirmed', p => marketName(p.symbol)],
  EconomicDepletion: ['Account has no room left to trade', () => '', 'warn'],
  VestAccountDiscovered: ['New Vest account found', p => plainNames(p.label)], VestAccountAutoArmed: ['New account switched on by itself'], VestEvaluationPassConfirmed: ['Evaluation passed', () => '', 'ok'], VestEvaluationStepRecognized: ['Next evaluation step found', p => p.step ? `Step ${p.step}` : ''],
  VestEvaluationStepAdvanced: ['Next evaluation step started', p => p.step ? `Step ${p.step}` : ''], VestFundedHandoffAuthorized: ['Funded account start approved'], VestFundedHandoffClicked: ['Funded account start pressed'],
  AccountSaved: ['Account saved'], AccountForgotten: ['Account removed', p => plainNames(p.label)], AccountArchived: ['Account finished', p => [p.phase, p.reason].filter(Boolean).join(', '), p => p.phase === 'failed' ? 'bad' : ''], AccountVisibilityChanged: ['Account visibility changed', p => p.hidden ? 'Hidden' : 'Shown'],
  Snapshot: ['Account value read', p => EVENT_USD(p.equity)], PlanMarked: ['Order marked by you', p => p.status], PlanRetired: ['Old order dropped', p => p.reason], GoalSaved: ['Goal saved', p => p.status],
  StrategyState: ['Strategy switched', p => p.state === 'live' ? 'On' : p.state], StrategySaved: ['Strategy saved', p => `Version ${p.revision}${p.runnable === false ? ', cannot run yet' : ''}`], StrategyAutoAssigned: ['Strategy given to an account'],
  Backtest: ['Strategy test finished', p => `${p.trades} trades, ${signed(p.net)}`], DatasetImported: ['Prices saved', p => `${marketName(p.symbol)}, ${Number(p.bars || 0).toLocaleString()} candles`], HistoryWorkerError: ['Price history download failed', p => [marketName(p.symbol), p.error].filter(Boolean).join(', '), 'warn'], SettingsSaved: ['Settings saved'],
  TradovateConnected: ['Tradovate connected'], TradovateDisconnected: ['Tradovate login removed'], TradovateAccountFound: ['New futures account found'], TradovateAccountClosed: ['Futures account closed at the broker', () => '', 'warn'],
  TradovateAccountVisibility: ['Futures account at the broker', p => p.listed ? 'Listed again' : 'No longer listed', p => p.listed ? '' : 'warn'], TradovateDayLocked: ['Futures account done for the day', p => p.reason, 'warn'], TradovateRulesSaved: ['Futures rules saved'],
  TradovateFill: ['Futures trade opened', EVENT_TRADE], TradovateExit: ['Futures trade closed', EVENT_EXIT], TradovateFlatten: ['Futures positions closed', p => p.why || p.reason, 'warn'], TradovateTargetReached: ['Futures target reached', () => '', 'ok'],
  TradovateLeftoverCancelled: ['Leftover futures order cancelled'], TradovateUnknownResolved: ['Unclear futures order settled'], TradovateWithdrawal: ['Withdrawal seen', p => p.balance ? `Balance now ${EVENT_USD(p.balance)}` : ''], TradovatePayoutConfirmed: ['Payout confirmed', () => '', 'ok'], TradovateFundedHandoff: ['Funded futures account took over'],
  FuturesHandoff: ['Funded futures account took over'], FuturesEvaluationReset: ['Futures evaluation reset by the firm', p => p.to ? `Starts again at ${EVENT_USD(p.to)}` : ''], FuturesAccountRestored: ['Futures account back in use'], FuturesAccountEnded: ['Futures account finished', p => [p.phase, p.reason].filter(Boolean).join(', '), p => p.phase === 'failed' ? 'bad' : ''],
  CrossTradeTurnedBackOn: ['CrossTrade turned back on'],
  MfpConnected: ['MyFundedPerps connected'], MfpDisconnected: ['MyFundedPerps removed'], MfpConnectionOptions: ['MyFundedPerps options saved'], MfpAccountFound: ['New MyFundedPerps account found'], MfpAccountClosed: ['MyFundedPerps account closed', () => '', 'warn'], MfpAccountStatus: ['MyFundedPerps account changed', p => p.status, p => /fail|breach|closed/i.test(p.status || '') ? 'bad' : ''],
  MfpOwnExit: ['Your MyFundedPerps trade closed', p => `${p.net == null ? '' : EVENT_USD(p.net) + ' '}at ${p.exit || '?'}, by ${p.trail ? 'the profit trail' : MFP_ENDS[p.reason] || p.reason}`, p => +p.net > 0 ? 'ok' : ''],
  CrossTradeTrailOn: ['CrossTrade trail on', p => `From ${EVENT_USD(p.profit)} on the day, gives back ${EVENT_USD(p.giveBack)}`, 'ok'],
  MfpTrailOn: ['Profit trail on', p => `From ${EVENT_USD(p.profit)}, gives back ${EVENT_USD(p.giveBack)}`, 'ok'], MfpDayStop: ['Daily limit stop placed', p => `${p.price}`], MfpGoalTarget: ['Take-profit placed at the pass', p => `${p.price}`], TradovateGoalTarget: ['Take-profit placed at the goal', p => `${p.contract} at ${p.price}`],
  MfpRulesSaved: ['MyFundedPerps rules saved'], MfpFill: ['MyFundedPerps trade opened', EVENT_TRADE], MfpExit: ['MyFundedPerps trade closed', EVENT_EXIT], MfpTradeRestored: ['MyFundedPerps trade still open, strategy control restored'], MfpFlatten: ['MyFundedPerps positions closed', p => p.why, 'warn'], MfpEmergencyFlatten: ['Loss guard closed positions', p => `Value ${EVENT_USD(p.equity)}, guard ${EVENT_USD(p.level)}`, 'bad'], MfpUnknownResolved: ['Unclear MyFundedPerps order settled'],
};
function eventWords(j) {
  const p = j.payload || {}, [title, detail, tone] = EVENT_WORDS[j.kind] || [String(j.kind || 'Event').replace(/([a-z])([A-Z])/g, (all, a, b) => `${a} ${b.toLowerCase()}`)];
  let text = ''; try { text = String(detail?.(p) ?? ''); } catch { /* an older record without this part keeps its title */ }
  const t = typeof tone === 'function' ? tone(p) : tone || (!EVENT_WORDS[j.kind] && /error|fail|reject|fault/i.test(j.kind) ? 'warn' : '');
  const a = j.account && OV.accounts.find(o => o.id === j.account), s = j.strategy && OV.strategies.find(o => o.id === j.strategy);
  return { title, text: text.replace(/^./, c => c.toUpperCase()), tone: t, problem: t === 'warn' || t === 'bad', who: [a ? shortLabel(a) : '', s ? s.name : ''].filter(Boolean) };
}
// Fills the log box: what was checked, a filter, then the records by day. Repeats of the same routine event are one row.
function eventLogDraw(box, verify, records) {
  const all = [];
  for (const j of records) {
    const w = eventWords(j), last = all.at(-1);
    if (last && !w.problem && !last.problem && last.kind === j.kind && logDayKey(last.at) === logDayKey(j.at)) last.list.push(j);
    else all.push({ ...w, kind: j.kind, at: j.at, list: [j] });
  }
  const problems = all.filter(e => e.problem);
  let only = false, limit = 25;
  const row = e => { const n = e.list.length, first = e.list.at(-1);
    return logRow({ at: e.at, tone: e.tone, title: esc(e.title), sub: e.problem ? `<span class="warn-v">${esc([e.text, ...e.who].filter(Boolean).join(', '))}</span>` : esc(n > 1 ? `Since ${logClock(first.at).slice(0, 5)}` : [e.text, ...e.who].filter(Boolean).join(', ')), end: n > 1 ? `<span class="log-quiet">${n} times</span>` : '',
      more: logFold(`event:${e.list[0].seq}`, esc(e.title), () => e.list.map(j => { const w = eventWords(j); return logStep(logClock(j.at), `${esc([w.text, ...w.who].filter(Boolean).join(', ') || w.title)}<code class="log-raw">${esc(j.kind)} ${esc(JSON.stringify(j.payload))}</code>`); }).join('')) }); };
  const draw = () => {
    const list = only ? problems : all;
    box.innerHTML = panel({ title: verify.ok ? `Log intact, ${Number(verify.records).toLocaleString()} saved records` : `<span class="neg-v">Log damaged at record ${esc(verify.brokenAt)}</span>`, icon: verify.ok ? 'check' : 'warn',
      link: logFilter('Show', 'data-log-only', only ? '1' : '', [['', 'All', all.length], ['1', 'Problems', problems.length]]),
      body: `${list.length ? logDays(list.slice(0, limit), e => e.at, row) : logEmpty('No problems in the latest records.')}${list.length > limit ? logFoot('data-log-more', 'Show 25 more', limit, list.length) : ''}` });
    logRestore(box);
    $$('[data-log-only]', box).forEach(b => b.onclick = () => { only = !!b.dataset.logOnly; limit = 25; draw(); $(`[data-log-only="${b.dataset.logOnly}"]`, box).focus({ preventScroll: true }); });
    const more = $('[data-log-more]', box); if (more) more.onclick = () => { limit += 25; draw(); };
  };
  draw();
}

async function renderSettings(m, signal) {
  const [st, tunnel, vela, alerts] = await Promise.all([
    api('/api/settings', { signal }),
    api('/api/tunnel', { signal }).catch(() => ({ enabled: true, error: 'Could not read the tunnel. Reopen Settings to retry.' })),
    api('/api/vela', { signal }).catch(() => null),
    api('/api/notify', { signal }).catch(() => null),
  ]);
  if (signal.aborted) return;
  const p = st.portfolio || {};
  const fixedAddress = true;  // the only webhook address is the Tailscale Funnel one
  const urlChanged = tunnel.running && tunnel.previousUrl && tunnel.previousUrl !== tunnel.url && !tunnel.acknowledged;
  const webhookRecovery = (platform, url, instructions) => `<div class="banner warn webhook-recovery">
    <b>Your webhook URL changed</b><p>${instructions} Update any other alerts that used the old address before clearing this notice.</p>
    ${copyBox(url, { label: `Copy ${platform} URL` })}
    <button class="btn small" type="button" data-tun-ack>I updated the affected alerts</button></div>`;
  const tvStrats = (OV?.strategies || []).filter(x => x.language === 'tradingview');
  const offline = esc(tunnel.error || 'The webhook address is offline. Check Tailscale on this PC.');
  viewState.settingsFacts = { online: !!(tunnel.running && tunnel.url), alerts, manager: st.manager?.enabled, rules: p };
  const both = (label, desc, perp, fut, a1, a2, unit = '') => `<div class="rw set-row set-two"><div class="rw-name set-text"><b>${label}</b><span>${desc}</span></div><div class="set-ctl">${sNum(perp, a1, unit, `${label}, perps`)}${sNum(fut, a2, unit, `${label}, futures`)}</div></div>`;
  const mg = st.manager || {};
  const online = tunnel.running && tunnel.url;
  m.innerHTML = `<div data-settings-card="connect">
    ${sGroup('What Autopilot needs', settingsLinks().map(([name, what, tone, text, go], i) => sRow(name, what, sState(tone, text) + (i ? `<button class="pn-link" type="button" ${go} aria-label="Open ${name}">Open</button>`
      : `<span class="set-pair"><button class="pn-link" type="button" id="feedon">Connect</button><button class="pn-link" type="button" id="feedoff">Disconnect</button></span>`))).join(''), { icon: 'link', cls: 'set-links' })}
    ${sGroup('Tools', sRow('Health checks', 'Feed, saving, accounts, incidents', '<button class="pn-link" type="button" data-hub="health">Open</button>')
      + sRow('Price data', 'Import CSV files or download history', '<button class="pn-link" type="button" data-hub="data">Open</button>')
      + sRow('Saved tests', 'Every strategy test you have run', '<button class="pn-link" type="button" data-hub="backtests">Open</button>'), { icon: 'data' })}
  </div>
  <form id="mgrf" data-settings-card="manager" novalidate>
    ${sGroup('Manager', sRow('Run every account', 'Every running strategy trades through it', sSwitch('enabled', mg.enabled, 'Let the account manager run every account'))
      + sRow('Evaluation price', 'What you pay for a 5K evaluation', sNum('evalPrice', mg.evalPrice ?? 81, '$', 'Evaluation price (5K)')), { icon: 'power', cls: 'w6' })}
    <div id="mgr-summary" class="w6"></div>
    ${sGroup('Risk and sharing', `<div class="set-two-head" aria-hidden="true"><span>Perps</span><span>Futures</span></div>`
      + both('Evaluation risk per trade', 'Share of its drawdown one trade can lose. Miami has its own below', 'evalRiskPct', 'futuresEvalRiskPct', mg.evalRiskPct ?? 50, mg.futuresEvalRiskPct ?? 70, '%')
      + both('Funded risk per trade', 'Share of its drawdown one trade can lose. Miami has its own below', 'fundedRiskPct', 'futuresFundedRiskPct', mg.fundedRiskPct ?? 30, mg.futuresFundedRiskPct ?? 45, '%')
      + both('Evaluations per trade', 'Share of evaluations each trade goes to', 'evalSharePct', 'futuresEvalSharePct', mg.evalSharePct ?? 25, mg.futuresEvalSharePct ?? 50, '%')
      + both('Funded accounts per trade', 'Share of funded accounts each trade goes to', 'fundedSharePct', 'futuresFundedSharePct', mg.fundedSharePct ?? 33, mg.futuresFundedSharePct ?? 50, '%')
      + sRow('Evaluations to keep running', 'Perps only. Autopilot never buys, it tells you when', sNum('evaluations', mg.evaluations ?? 2, '', 'Evaluations to keep running, perps')), { icon: 'manager' })}
    ${sGroup('Miami and futures budget', sRow('Miami risk per trade', 'Share of max loss, never more than its daily limit', sNum('miamiRiskPct', mg.miamiRiskPct ?? 100, '%', 'Miami risk per trade'))
      + sRow('Accounts to keep running', 'Evaluations and funded together', sNum('futuresAccounts', mg.futuresAccounts ?? 2, '', 'Futures accounts to keep running'))
      + sRow('Budget', 'What you set aside to buy accounts', sNum('futuresBudget', mg.futuresBudget ?? 1000, '$', 'Budget for accounts'))
      + sRow('One more account at', 'Budget plus payouts, less fees', sNum('futuresGrowAt', mg.futuresGrowAt ?? 1500, '$', 'Cash that allows one more account'))
      + sRow('Price of a 10K Miami', 'Bigger sizes are worked out from it', sNum('futuresEvalPrice', mg.futuresEvalPrice ?? 110, '$', 'Price of a 10K Miami evaluation'))
      + sRow('Your share of payouts', 'The split you bought', sNum('futuresPayoutPct', mg.futuresPayoutPct ?? 90, '%', 'Your share of Miami payouts')), { icon: 'accounts' })}
    ${sHow('How these numbers work', `<ul class="plainlist">
        <li><b>Taking turns.</b> Evaluations take turns on each trade; funded accounts share each trade. Each account risks a share of its own drawdown, so any size or plan scales by itself.</li>
        <li><b>Futures.</b> Futures accounts (Tradovate, e.g. Tradeify Miami) are routed in their own groups, sized in whole micros. Risk is a share of max loss, and a trade is skipped when one micro does not fit.</li>
        <li><b>Evaluation risk.</b> Never more than the evaluation still needs to pass.</li>
        <li><b>Miami.</b> Evaluations and funded accounts risk up to the daily limit, because one micro’s stop is often $200 to $350. A stop wider than the limit still trades one micro, and the daily limit closes it first. Bought without a daily limit, a trade is sized as if it had one.</li>
        <li><b>Miami trail.</b> Starts at 120% of max loss (+$600 on 10K) and gives back a third of that.</li>
        <li><b>Per trade.</b> At least one account always takes it. 50% of 4 evaluations = 2 take every trade. Taking turns spreads the risk, and half the futures evaluations keeps them from failing together.</li>
        <li><b>Budget.</b> New Miami and Gauntlet evaluations and the payouts you take are recorded by themselves. The next account is only advised while the money for it is there.</li>
        <li><b>Evaluation price.</b> Fees for other sizes scale with size. Used for the Plan P&amp;L on the Account manager page.</li>
        <li><b>Where the perp defaults come from.</b> Account manager research (20 Dec 2026): 2 evaluations, 50% evaluation risk, 30% funded risk, a third of funded accounts per trade. Withdraw everything above the starting balance and use it for the next evaluation.</li>
        <li><b>Where the futures defaults come from.</b> Miami desk research (21 Dec 2026): each signal to half the futures evaluations and half the funded accounts beat copying each one to all. Miami size, trail and budget: 31 Dec 2026, two 10K accounts and a third at $1,500.</li></ul>`)}
  </form>
  <form id="setf" data-settings-card="rules" novalidate>
    ${sGroup('Positions', sRow('One position per account', 'One trade at a time on each account', sSwitch('onePositionPerAccount', p.onePositionPerAccount, 'One position per account'))
      + sRow('No opposite trades', 'Never long and short the same market', sSwitch('noOpposite', p.noOpposite, 'No opposite trades'))
      + sRow('One strategy per market', 'On each account', sSwitch('oneOwner', p.oneOwner, 'One strategy per market'))
      + sRow('Allow adding to a position', 'A strategy may add to its own open trade', sSwitch('stacking', p.stacking, 'Allow adding to a position'))
      + sRow('Most open positions', 'Across all accounts', sNum('maxPositions', p.maxPositions ?? 20, '', 'Max open positions')), { icon: 'shield', cls: 'w6' })}
    ${sGroup('Limits', sRow('Most total risk', 'Practice accounts only', sNum('portfolioRisk', p.portfolioRisk ?? 5000, '$', 'Max total risk, practice accounts'))
      + sRow('Oldest TradingView alert', 'Older ones are dropped', sNum('tvMaxAgeSeconds', st.tvMaxAgeSeconds, 's', 'Ignore TradingView alerts older than'))
      + sRow('Oldest strategy signal', 'Older ones are dropped', sNum('signalTtlSeconds', st.signalTtlSeconds, 's', 'Ignore strategy signals older than'))
      + sRow('Oldest Vest price', 'No new trades on an older price', sNum('quoteMaxAgeSeconds', st.quoteMaxAgeSeconds, 's', 'Treat Vest price as stale after'))
      + sRow('Warm-up history', 'Bars loaded before a strategy starts', sNum('warmupMinutes', st.warmupMinutes, 'min', 'Warm-up history')), { icon: 'clock', cls: 'w6' })}
    ${sHow('What counts as a position', '<p>These rules apply to real and practice accounts. A position counts from the moment it is approved: sent, waiting for its fill, or a plan you have not placed yet.</p><p>No opposite trades covers every real account, at any broker. Trades you place yourself count.</p><p>Real accounts are not held to the total risk limit. They use their own floor room and protection rules instead.</p>')}
  </form>
  ${vela ? `<div data-settings-card="vela">
    ${!vela.public || !tunnel.running ? `<div class="banner bad">${offline}</div>` : ''}
    ${urlChanged ? webhookRecovery('Vela', vela.tradeUrl, 'In Vela, add this as a new trading destination and select it under Send to on each affected alert. Copy the existing custom message to the new destination before saving.') : ''}
    ${sGroup('Connection', sRow('Alert address', `Fixed address through Tailscale Funnel${tunnel.keyExpiry ? `, key valid until ${esc(new Date(tunnel.keyExpiry).toLocaleDateString())}` : ''}`, sState(online ? 'ok' : 'bad', online ? 'Online' : 'Offline'))
      + sRow('Test the connection', '<span id="vela-check-result" role="status">Sends sample prices, nothing trades</span>', `<button class="btn small" type="button" id="vela-check" ${vela.public && tunnel.running ? '' : 'disabled'}>Check connection</button>`)
      + sRow('Trading address', 'Private. Paste it into Vela', `<button type="button" class="btn small" data-copy="${esc(vela.tradeUrl)}">Copy address</button>`), { icon: 'link', cls: 'w6' })}
    ${sGroup('Resources', sRow('Vela', 'Vela Essential supports webhooks', '<a class="pn-link" href="https://vela.luxalgo.com/" target="_blank" rel="noopener noreferrer">Open Vela</a>')
      + sRow('ORB v10 for Vela', 'Stop is plot 0, target is plot 1', '<a class="pn-link" href="/vela-orb-v10.pine" download="vela_orb_v10.pine">Download</a><a class="pn-link" href="/vela-setup.md#orb-v10-in-vela" target="_blank">Setup</a>')
      + sRow('Guides', 'Webhooks, step by step', '<a class="pn-link" href="https://docs.luxalgo.com/platform/ai-strategy-alerts/webhooks" target="_blank" rel="noopener">Vela docs</a><a class="pn-link" href="/vela-setup.md" target="_blank">Autopilot guide</a>'), { icon: 'list', cls: 'w6' })}
    ${sHow('Set up a Vela alert', sStep(1, 'Check the public connection', 'Press Check connection above. It sends sample prices through your public test address and checks Autopilot receives them. No saved strategy needed.',
        `<details><summary>Send a test from Vela</summary>
          <p>In Vela, add this address under <b>Account Alerts → Webhooks</b> as <b>Autopilot connection test</b>, then select <b>Send test</b>. It records the message without trading.</p>
          ${copyBox(vela.testUrl)}
          <p class="kind">To check stop and target placeholders from your script, send a real alert to this test destination with the capture message.</p>
        </details>
        <div id="vela-receipt">${vela.events.length ? vela.events.map(e => `<p class="small ${e.kind === 'VelaTestReceived' ? 'pos-v' : 'neg-v'}">${esc(e.payload.message)}, ${when(e.at)}${e.payload.captures?.length ? `<br><span class="mono">Captured values: ${esc(JSON.stringify(e.payload.captures))}</span>` : ''}</p>`).join('') : '<p class="small muted">Waiting for a Vela test.</p>'}</div>
        <details><summary>Test a real Vela alert without trading</summary><p>Select the trading address below as the destination and paste this message into the alert. It records receipt without placing an order.</p>${copyBox(vela.testMessage, { multiline: true })}</details>`)
      + sStep(2, 'Add the trading destination', '',
        `<p>In Vela, create a destination named <b>Autopilot trading</b>, turn on <b>For bots and trade relays</b>, and paste this address. Keep it private.</p>${copyBox(vela.tradeUrl, { label: 'Copy address' })}
        <p class="kind">Vela’s own Send test uses a different body and may be rejected here; HTTP 400 or 403 never means a trade was placed.</p>`)
      + sStep(3, 'Copy the alert messages', 'One set per strategy, ID and secret filled in.',
        `${tvStrats.length ? `<label class="filter-label">Strategy<select id="vela-strat">${tvStrats.map(x => `<option value="${esc(x.id)}" ${x.id === viewState.velaStrategy ? 'selected' : ''}>${esc(x.name)}, ${esc(x.symbol)}</option>`).join('')}</select></label><div id="vela-messages" aria-live="polite"></div>` : '<p class="small muted">In Strategies, choose <b>Connect Vela / TradingView alerts</b> and save a strategy to get its messages.</p>'}
        <details><summary>Stop and target plot numbers</summary>
          <p>Expose the strategy’s entry stop and target as plots, then send a capture alert and check the receipt.</p>
          ${copyBox(vela.plotHelper, { multiline: true })}
          <p class="kind">Replace stopPrice and targetPrice with your script’s variables, at global scope. Count every plot call from zero. Recreate the Vela alert after changing the script.</p>
          <div class="form"><label class="f">Stop plot number<input id="vela-stop-plot" type="number" min="0" max="99" value="0"></label><label class="f">Target plot number<input id="vela-target-plot" type="number" min="0" max="99" value="1"></label></div>
          <div id="vela-exit-messages"></div>
        </details>`)
      + sStep(4, 'Create the alert in Vela', '',
        `<p>Under <b>Send to</b>, pick <b>Autopilot trading</b> and paste the matching message. Use one alert per action. Start on a practice account with <b>Once per bar close</b>.</p><details><summary>Full instructions</summary>
          <p>Open <b>Alerts → New alert</b> for a Price Alert, or click the bell on an indicator or strategy for a Custom Alert. Buy and sell open positions; close exits the position owned by this strategy.</p>
          <p>Use Vela’s <b>Insert placeholder</b> and <b>Preview / Message checks</b> to confirm event.id and close resolve. Check the chart market matches the Vest market. Switch the strategy on when ready, then check Vela’s History and Autopilot’s Signals.</p>
          <p class="kind">Autopilot still checks entry pauses, account rules and risk after delivery. Vela script alerts use saved snapshots; recreate the alert after changing its script or inputs.</p>
          <p class="kind">The webhook address survives restarts and updates. You get a phone alert two weeks before its key runs out.</p>
        </details>`), !!viewState.velaStrategy || !vela.public || !tunnel.running)}
  </div>` : '<div data-settings-card="vela"><div class="banner bad">Vela settings could not load. <button type="button" class="btn small" data-settings-retry>Retry</button></div></div>'}
  <div data-settings-card="tradingview">
    ${urlChanged ? webhookRecovery('TradingView', tunnel.url + '/tv', 'In TradingView, replace the Webhook URL on each affected alert.') : ''}
    ${sGroup('Connection', sRow('Alert address', 'One fixed address for every alert', sState(online ? 'ok' : 'bad', online ? 'Online' : 'Offline') + (online ? `<button type="button" class="btn small" data-copy="${esc(tunnel.url + '/tv')}">Copy address</button>` : ''))
      + sRow('Test the connection', '<span id="tun-result" role="status">Sends 5 test alerts, nothing trades</span>', `<button class="btn small" type="button" id="tun-test" ${online ? '' : 'disabled'}>Test webhook</button>`), { icon: 'link', cls: 'w6' })}
    ${sGroup('Security', sRow('Alert secret', 'Alerts without it are rejected', `<button type="button" class="btn small" data-copy="${esc(st.tvSecret)}">Copy</button>`)
      + sRow('Make a new secret', 'Only if it leaked: every alert stops until you paste the new message', '<button class="btn small danger" type="button" id="regen">Make a new secret</button>'), { icon: 'lock', cls: 'w6' })}
    ${sHow('Set up a TradingView alert', sStep(1, 'Webhook URL', '',
        `<p>In TradingView open the alert, then <b>Notifications</b>, tick <b>Webhook URL</b> and paste. This address is fixed.</p>${tunnel.running && tunnel.url ? copyBox(tunnel.url + '/tv') : `<div class="banner bad">${offline}</div>`}`)
      + sStep(2, 'Alert message', '',
        '<p>Each strategy has its own message. Paste into the alert’s <b>Message</b> box and set the condition to <b>Order fills only</b>.</p>' + (tvStrats.length ? `<label class="filter-label">Strategy<select id="tv-strat">${tvStrats.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select></label><div id="tv-msg"><p class="muted small">Loading…</p></div>`
          : '<div class="row"><span class="small muted">Make a TradingView strategy first; its message appears here.</span><button type="button" class="btn small" data-go="strategies">Open strategies</button></div>'))
      + sStep(3, 'Check it works', 'Press Test webhook above. It sends 5 test alerts to your public address the way TradingView does. They fail the secret check, so nothing trades.')
      + `<details class="set-more"><summary>Show the secret</summary>${copyBox(st.tvSecret)}</details>`, !online)}
  </div>
  ${alerts ? `<form id="alertf" data-settings-card="alerts" novalidate>
    ${sGroup('Alerts', sRow('Send alerts', 'Accounts, sign-outs and outages', sSwitch('enabled', alerts.enabled, 'Send alerts'))
      + sRow('Each entry and exit', 'Also a push for every trade', sSwitch('trades', alerts.trades !== false, 'Each entry and exit'))
      + sRow('Test', `<span id="alert-result">${alerts.lastError ? `<span class="neg-v">${esc(alerts.lastError)}</span>` : alerts.lastSent ? `<span title="${esc(alerts.lastSent.title)}">Last sent ${when(new Date(alerts.lastSent.at * 1000).toISOString())}</span>` : 'Sends one alert to your phone now'}</span>`, '<button class="btn small" type="button" id="alert-test">Send test alert</button>'), { icon: 'phone', cls: 'w6' })}
    ${sGroup('You are told when', sRow('An account changes', 'It starts, passes or fails') + sRow('Something disconnects', 'Vest signs out or the webhook goes offline') + sRow('This PC goes quiet', 'After about 35 minutes'), { icon: 'list', cls: 'w6' })}
    ${sHow('Set up your phone', sStep(1, 'Install the free ntfy app', 'iPhone App Store or Google Play. No account needed.')
      + sStep(2, 'Subscribe to your private topic', 'In the app tap <b>+</b> and paste this. Anyone with the name can read your alerts.', copyBox(alerts.topic)), !alerts.lastSent)}
  </form>` : '<div data-settings-card="alerts"><div class="banner bad">Phone alert settings could not load. <button type="button" class="btn small" data-settings-retry>Retry</button></div></div>'}
  <div data-settings-card="running">
    ${sGroup('Only you can do these', (alerts?.signsInByItself ? '' : sRow('PC restarts', 'Sign in to Windows. Autopilot then starts, and alerts need no changes', '', 'warn'))
      + sRow('Vest logs you out', 'Sign in at next.vestmarkets.com', '', 'warn'), { icon: 'warn' })}
    ${sGroup('Handled for you', [
      ['New futures account', 'Found when you open the dashboard, every hour while futures are open, and after one passes or ends.'],
      ['Autopilot stops', 'Restarted by the launcher within seconds.'],
      ['Launcher stops', 'Reopened by a watcher. Windows checks every 5 minutes.'],
      ['Market closes', 'The server keeps running; closed markets make no new candles.'],
      ['Restart or update', 'The webhook address stays the same.'],
      ...(fixedAddress ? [['Funnel switched off', 'Turned back on within about two minutes.']] : []),
      ['Vest login expires', 'Renewed every ~15 minutes from your Vest tab.'],
      ['Vest tab closed', 'The companion opens one in the background and keeps it awake.'],
      ['Chrome closed', 'Reopened by the launcher, checked once an hour.'],
      ['Internet drops', 'Tailscale and the Vest price feed reconnect on their own.'],
      ['PC tries to sleep', 'Blocked while Autopilot runs. Closing a laptop lid still stops everything.'],
      ...(alerts?.signsInByItself ? [['PC restarts', 'Windows signs in by itself and Autopilot starts with it.']] : []),
      ...(alerts?.quietAlert ? [['PC off or offline', 'Your phone is told after about 35 minutes.']] : []),
    ].map(([a, b]) => sRow(a, b)).join(''), { icon: 'check', cls: 'set-cols' })}
    ${sHow('More about staying on', `<ul class="plainlist"><li>You can minimise Chrome and walk away.</li><li><b>Stop service and exit</b> pauses the recovery watcher until you reopen Autopilot.</li><li>Tailscale Funnel runs as its own Windows service and starts with Windows.</li>
      <li>You get a phone alert if the webhook stays offline, and if Vest signs you out while an account is armed.</li>${alerts?.quietAlert ? '<li>Your phone gets another message when a quiet PC is back.</li>' : ''}</ul>`)}
  </div>
  <div data-settings-card="log">
    ${sGroup('Records', sRow('Event log', 'Checks every record is intact, shows the latest 150', '<button type="button" class="btn small" id="settings-log-load">Load and verify</button>'), { icon: 'list' })}
    <div id="log-output" aria-live="polite"></div>
  </div>`;
  const saveRules = run(async () => {
    const f = $('#setf');
    const portfolio = { onePositionPerAccount: f.onePositionPerAccount.checked, noOpposite: f.noOpposite.checked, oneOwner: f.oneOwner.checked, stacking: f.stacking.checked,
      maxPositions: Number(f.maxPositions.value), portfolioRisk: f.portfolioRisk.value };
    await api('/api/settings', { body: { portfolio, tvMaxAgeSeconds: f.tvMaxAgeSeconds.value, signalTtlSeconds: f.signalTtlSeconds.value, quoteMaxAgeSeconds: f.quoteMaxAgeSeconds.value, warmupMinutes: f.warmupMinutes.value } });
    if (viewState.settingsFacts) { viewState.settingsFacts.rules = portfolio; settingsShowState(m, 'rules'); }
    toast('Saved.');
  });
  const showManager = async () => {
    const box = $('#mgr-summary', m);
    if (!box) return;
    try {
      const x = await api('/api/manager', { signal });
      const many = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
      box.innerHTML = sGroup('Right now', sRow('Perps', `${esc(x.advice)}${x.enabled ? '' : ' (manager off)'}`)
        + sRow('Futures', `${esc(x.futuresPlan.advice)}. ${money(Math.max(0, x.futuresPlan.cash), 0)} left to spend`)
        + sRow('Each trade goes to', `${many(x.evaluationsPerSignal ?? 1, 'evaluation')}, ${many(x.fundedPerSignal, 'funded account')}`, '<button class="pn-link" type="button" data-go="manager">See accounts</button>'), { icon: 'clock' });
      $('[data-go]', box).onclick = () => nav('manager');
    } catch (e) { box.textContent = e.message; }
  };
  const saveManager = run(async () => {
    const f = $('#mgrf');
    await api('/api/settings', { body: { manager: { enabled: f.enabled.checked, evalRiskPct: f.evalRiskPct.value, fundedRiskPct: f.fundedRiskPct.value,
      fundedSharePct: f.fundedSharePct.value, evalSharePct: f.evalSharePct.value, evalPrice: f.evalPrice.value, evaluations: Number(f.evaluations.value),
      futuresEvalRiskPct: f.futuresEvalRiskPct.value, futuresFundedRiskPct: f.futuresFundedRiskPct.value, futuresEvalSharePct: f.futuresEvalSharePct.value,
      futuresFundedSharePct: f.futuresFundedSharePct.value, miamiRiskPct: f.miamiRiskPct.value, futuresAccounts: Number(f.futuresAccounts.value), futuresBudget: f.futuresBudget.value,
      futuresGrowAt: f.futuresGrowAt.value, futuresEvalPrice: f.futuresEvalPrice.value, futuresPayoutPct: f.futuresPayoutPct.value, futuresTypicalStop: st.manager?.futuresTypicalStop ?? true } } });
    if (viewState.settingsFacts) { viewState.settingsFacts.manager = f.enabled.checked; settingsShowState(m, 'manager'); }
    toast('Saved.');
    showManager();
  });
  $('#mgrf').onsubmit = e => { e.preventDefault(); saveManager(); };
  $('#mgrf').addEventListener('change', saveManager);
  showManager();
  $('#setf').onsubmit = e => { e.preventDefault(); saveRules(); };
  $('#setf').addEventListener('change', saveRules);
  $('#settings-log-load').onclick = run(async e => {
    const button = e.currentTarget, box = $('#log-output', m);
    button.disabled = true;
    box.textContent = 'Checking the log…';
    try {
      const [verify, journal] = await Promise.all([api('/api/journal/verify', { signal }), api('/api/journal', { signal })]);
      if (signal.aborted) return;
      eventLogDraw(box, verify, journal.slice(0, 150));
      button.textContent = 'Refresh log';
    } catch (error) {
      if (!signal.aborted) box.textContent = error.message;
    } finally { button.disabled = false; }
  });
  $$('[data-hub]', m).forEach(b => b.onclick = () => nav(b.dataset.hub, { fromSettings: true }));
  $$('[data-settings-retry]', m).forEach(b => b.onclick = render);
  const saveAlerts = run(async () => {
    const f = $('#alertf');
    await api('/api/notify', { body: { enabled: f.enabled.checked, trades: f.trades.checked } });
    alerts.enabled = f.enabled.checked;
    settingsShowState(m, 'alerts');
    toast(f.enabled.checked ? 'Phone alerts on. Send a test alert to check your phone.' : 'Phone alerts off.');
  });
  $('#alertf')?.addEventListener('submit', e => { e.preventDefault(); saveAlerts(); });
  $('#alertf')?.addEventListener('change', saveAlerts);
  $$('#main [data-go]').forEach(b => b.onclick = () => nav(b.dataset.go));
  const loadMessage = run(async () => {
    const box = $('#tv-msg');
    if (!box) return;
    const t = await api(`/api/tv-template?strategy=${encodeURIComponent($('#tv-strat').value)}`, { signal }).catch(e => { if (!signal.aborted) throw e; });
    if (!t || signal.aborted) return;
    box.innerHTML = copyBox(t.zeroCode, { multiline: true })
      + '<p class="kind">With no stop in the alert, Autopilot trades the set size and places the stop within the trade’s risk budget (Stops &amp; exits).</p>';
  });
  $('#tv-strat')?.addEventListener('change', loadMessage);
  if ($('#tv-strat')) loadMessage();
  let velaMessageSeq = 0;
  const loadVelaMessage = run(async () => {
    const mine = ++velaMessageSeq;
    const sid = $('#vela-strat')?.value || '';
    const messages = $('#vela-messages'), capture = $('#vela-exit-messages');
    if (!capture) return;
    if (messages) messages.textContent = 'Loading messages…';
    capture.textContent = '';
    viewState.velaStrategy = sid;
    try {
      const data = await api(`/api/vela?strategy=${encodeURIComponent(sid)}&stopPlot=${encodeURIComponent($('#vela-stop-plot').value)}&targetPlot=${encodeURIComponent($('#vela-target-plot').value)}`, { signal });
      if (mine !== velaMessageSeq || !capture.isConnected) return;
      if (messages) messages.innerHTML = velaEntryMessages(data);
      capture.innerHTML = '<h3>Capture calculated exits without trading</h3><p>Paste this message into a Custom Alert using the capture-only test URL. Verify the received values before using trading messages.</p>'
        + copyBox(data.exitTestMessage, { multiline: true, label: 'Copy capture JSON' });
    } catch (error) {
      if (mine !== velaMessageSeq || !capture.isConnected) return;
      (messages || capture).textContent = error.message;
    }
  });
  $('#vela-strat')?.addEventListener('change', loadVelaMessage);
  $('#vela-stop-plot')?.addEventListener('change', loadVelaMessage);
  $('#vela-target-plot')?.addEventListener('change', loadVelaMessage);
  if (vela) loadVelaMessage();
  $('#vela-check')?.addEventListener('click', run(async e => {
    const button = e.currentTarget;
    const out = $('#vela-check-result');
    button.disabled = true;
    out.className = '';
    out.textContent = 'Checking…';
    try {
      const r = await api('/api/vela/check', { body: {} });
      out.className = r.ok ? 'pos-v' : 'neg-v';
      out.textContent = r.ok ? 'Public connection works. Autopilot received all three sample prices.' : r.error;
    } catch (error) {
      out.className = 'neg-v';
      out.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  }));
  $('#alert-test')?.addEventListener('click', run(async () => {
    const out = $('#alert-result');
    out.textContent = 'Sending…';
    const r = await api('/api/notify/test', { body: {} });
    out.innerHTML = r.ok ? '<span class="pos-v">Sent. It should appear in the ntfy app within a few seconds.</span>' : `<span class="neg-v">${esc(r.error)}</span>`;
  }));
  $$('[data-tun-ack]', m).forEach(button => button.addEventListener('click', run(async () => {
    await api('/api/tunnel/ack', { body: { expectedUrl: tunnel.url } });
    render();
    await poll();
  })));
  $('#tun-test')?.addEventListener('click', run(async () => {
    const out = $('#tun-result');
    out.className = ''; out.textContent = 'Testing… (about 2 seconds)';
    const r = await api('/api/tunnel/test', { body: {} });
    out.className = r.ok ? 'pos-v' : 'neg-v';
    out.textContent = r.ok ? `Working. Alerts reach Autopilot in ${r.medianMs} ms typically, ${r.maxMs} ms at worst.`
      : (r.error || `Unexpected response ${(r.codes || []).join(', ')}`);
  }));
  $('#regen').onclick = run(async () => { if (!(await ask('Make a new secret?'))) return; await api('/api/settings', { body: { regenerateSecret: true } }); render(); });
  $('#feedon').onclick = run(async () => { await api('/api/feed', { body: { on: true } }); toast('Connecting to the Vest price feed.'); });
  $('#feedoff').onclick = run(async () => { await api('/api/feed', { body: { on: false } }); toast('Price feed disconnected. Strategies stop reacting until it is back.'); });
}

// ------------------------------------------------------------------------------------------
if (!TOKEN) {
  $('#main').innerHTML = `<div class="banner bad"><b>No session token.</b> Open the dashboard with the link printed when the service started (it ends in #t=…).</div>`;
} else {
  if (TDV_SIGN_IN_RESULTS.has(tradovateSignInResult)) {
    nav('accounts', { accountFilter: 'tradovate', tradovateSignIn: tradovateSignInResult });
  } else {
    nav(view);
  }
  poll({ force: true });
}
