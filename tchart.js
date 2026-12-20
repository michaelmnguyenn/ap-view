'use strict';

// The page is scaled with CSS zoom (Settings > text size, and automatically on wide screens). A canvas must
// be drawn at that scale to stay sharp, and the mouse must be divided by it to land under the cursor.
// Chromium before 128 reports element boxes unzoomed but mouse positions zoomed; later ones zoom both.
const pageZoom = () => parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
function canvasPoint(cv, ev) {
  const r = cv.getBoundingClientRect(), z = pageZoom(), w = cv.clientWidth || 1;
  if (z === 1) return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  const scaledBox = Math.abs(r.width - w * z) < Math.abs(r.width - w);
  return scaledBox ? { x: (ev.clientX - r.left) / z, y: (ev.clientY - r.top) / z } : { x: ev.clientX / z - r.left, y: ev.clientY / z - r.top };
}
// Strategy chart: candles up to the price now, each trade as one box (green to its target, red to its stop,
// the line its entry, the dot its exit), a profit pane, and a list of the trades with how each one ended.
// The 30-day test and the accounts often take the same trade: it is drawn once, and their results are kept
// as two separate lines, never added together. Canvas, no libraries.
const TChart = (() => {
  // Candles are grey so the trades are the only colour: green made money, red lost it.
  const C = {
    grid: 'rgba(255,255,255,.035)', axis: 'rgba(255,255,255,.07)', text: '#8c8c8c', strong: '#ededf0',
    up: '#2ed39a', down: '#f0605a', upFill: 'rgba(46,211,154,.12)', downFill: 'rgba(240,96,90,.12)',
    upLine: 'rgba(46,211,154,.7)', downLine: 'rgba(240,96,90,.7)', entry: 'rgba(237,237,240,.55)',
    candleUp: '#a0a0a7', candleDown: '#55555c', cross: 'rgba(237,237,240,.38)', tag: '#27272b', bg: '#101012', ink: '#060607', test: '#8c8c8c', mine: '#fafafa',
  };
  const FONT = '11px Geist, Inter, "Segoe UI", system-ui, sans-serif', BOLD = '500 ' + FONT;
  const AXIS_W = 72, TIME_H = 26, PNL_H = 112, GAP = 10, PAD_R = 6, REFRESH = 30000, ROWS = 8;
  const DAY = 864e5, FETCH_DAYS = { 1: 2, 7: 8, 30: 30 };      // a short range is fetched in finer bars
  const store = {};          // key -> { raw, data, byDays, view, sources, range, ... }
  const mounted = new Set();
  let getJson = null;

  // ---- formatting ---------------------------------------------------------------------------
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const px = (v, dp = 2) => v == null || !isFinite(v) ? '-' : Number(v).toLocaleString(undefined, { minimumFractionDigits: dp, maximumFractionDigits: dp });
  const usd = (v, dp = 0) => (v < 0 ? '−' : v > 0 ? '+' : '') + '$' + Math.abs(v).toLocaleString(undefined, { minimumFractionDigits: dp, maximumFractionDigits: dp });
  const cls = v => v > 0 ? 'up' : v < 0 ? 'down' : '';
  const dt = (t, withTime = true) => new Date(t).toLocaleString(undefined, withTime ? { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' } : { month: 'short', day: 'numeric' });
  const dur = ms => ms < 36e5 ? `${Math.max(1, Math.round(ms / 6e4))} min` : ms < DAY ? `${(ms / 36e5).toFixed(1)} h` : `${(ms / DAY).toFixed(1)} days`;
  const sum = a => a.reduce((n, v) => n + v, 0);
  const WHY = { stop: 'Stop', 'stop loss': 'Stop', target: 'Target', 'take profit': 'Target', 'signal close': 'Strategy exit', reversed: 'Reversed', 'max hold': 'Time limit',
    'daily flat': 'Daily close', 'manual close': 'You closed it', 'user requested': 'You closed it', 'kill switch': 'Flatten all', liquidation: 'Liquidated' };
  const why = r => { const k = String(r || '').toLowerCase().replaceAll('_', ' '); return WHY[k] || (k ? k[0].toUpperCase() + k.slice(1) : 'Closed'); };
  function nice(lo, hi, n = 5) {
    const raw = (hi - lo || 1) / n, mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw);
    const out = []; for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(10));
    return { ticks: out, step };
  }

  // ---- data ---------------------------------------------------------------------------------
  const num = v => v == null || v === '' ? null : Number(v);

  // Tested and real trades that are the same entry become one, so nothing is drawn or counted twice.
  function group(trades, open, tolerance) {
    const all = [...trades, ...open.map(t => ({ ...t, real: true, open: true }))]
      .filter(t => t.entryAt && t.entry != null && (t.open || (t.exitAt && (t.exit != null || t.net != null))))
      .map(t => ({ ...t, ta: Date.parse(t.entryAt), tb: t.open ? null : Date.parse(t.exitAt), real: t.real ?? (t.source !== '30-day test'),
        entry: num(t.entry), exit: num(t.exit), stop: num(t.stop ?? t.stop0), target: num(t.target), net: num(t.net), r: num(t.r) }));
    const out = all.filter(t => !t.real).map(t => ({ test: t, real: [], ta: t.ta, direction: t.direction }));
    for (const t of all.filter(x => x.real).sort((a, b) => a.ta - b.ta)) {
      const g = out.filter(q => q.direction === t.direction && Math.abs(q.ta - t.ta) <= tolerance)
        .sort((a, b) => Math.abs(a.ta - t.ta) - Math.abs(b.ta - t.ta))[0];
      if (g) g.real.push(t); else out.push({ test: null, real: [t], ta: t.ta, direction: t.direction });
    }
    return out.sort((a, b) => a.ta - b.ta);
  }

  function prepare(d) {
    let k = d.candles || [];
    const hasPrices = k.length > 1, now = d.now || Date.now(), step = hasPrices ? (d.barMinutes || d.timeframe || 5) * 6e4 : 36e5;
    if (!hasPrices) {      // no saved prices: an empty hourly grid so trades and profit still draw
      k = []; for (let t = Math.floor((now - (d.days || 30) * DAY) / 36e5) * 36e5; t <= now; t += 36e5) k.push([t, null, null, null, null]);
    }
    const T = k.map(b => b[0]), last = T.length - 1;
    const idx = t => {      // fractional bar index of a time
      if (t <= T[0]) return (t - T[0]) / step;
      if (t >= T[last]) return last + (t - T[last]) / step;
      let lo = 0, hi = last;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T[m] <= t) lo = m; else hi = m; }
      return lo + (t - T[lo]) / Math.max(1, T[hi] - T[lo]);
    };
    const tAt = i => i <= 0 ? T[0] + i * step : i >= last ? T[last] + (i - last) * step : T[Math.floor(i)] + (i % 1) * (T[Math.floor(i) + 1] - T[Math.floor(i)]);
    const groups = group(d.trades || [], d.open || [], Math.max(2 * (d.timeframe || 5), 10) * 6e4);
    // your real accounts if any took a trade here, otherwise practice
    const money = groups.some(g => g.real.some(t => !t.practice));
    for (const g of groups) {
      g.mine = g.real.filter(t => money ? !t.practice : t.practice);
      g.practice = money ? g.real.filter(t => t.practice) : [];
    }
    return { k, T, step, idx, tAt, groups, money, hasPrices, symbol: d.symbol, now, mineName: money ? 'Your accounts' : 'Practice' };
  }

  // What to draw for a group, given which results are switched on.
  function shape(g, src) {
    const lead = (src.test && g.test) || (src.mine && (g.mine[0] || g.practice[0])) || null;
    if (!lead) return null;
    const closed = src.mine ? g.mine.filter(t => !t.open) : [];      // an exit the broker never priced still has its result
    return { g, lead, open: !!lead.open, ta: lead.ta, tb: lead.tb, entry: lead.entry, exit: lead.exit, stop: lead.stop, target: lead.target, direction: g.direction,
      net: src.test && g.test ? g.test.net : closed.length ? sum(closed.map(t => t.net || 0)) : lead.net,
      // accounts that got out at a different time than the strategy did
      other: src.test && g.test ? closed.filter(t => Math.abs(t.tb - g.test.tb) > 20 * 6e4) : [] };
  }

  // ---- mount ----------------------------------------------------------------------------------
  const stateFor = key => store[key] ||= { view: null, sources: { test: true, mine: true }, range: 30, ranges: [1, 7, 30], byDays: {}, rows: ROWS };

  function mountAll(root, fetcher) {
    getJson = fetcher;
    for (const el of root.querySelectorAll('[data-tchart]:not([data-mounted])')) {
      el.dataset.mounted = '1';
      mount(el, el.dataset.tchart).catch(e => { el.innerHTML = `<div class="tc-empty">Chart could not load: ${esc(e.message)}</div>`; });
    }
  }

  async function load(sid, st) {
    const days = FETCH_DAYS[st.range] || 30, hit = st.byDays[days];
    if (!hit || Date.now() - hit.at > REFRESH - 2000) {
      const raw = await getJson(`/api/strategies/${encodeURIComponent(sid)}/chart?days=${days}`);
      st.byDays[days] = { data: prepare(raw), at: Date.now() };
    }
    return days;
  }
  const use = (st, days) => { st.data = st.byDays[days].data; };

  async function mount(el, sid) {
    const st = stateFor(sid);
    el.innerHTML = '<div class="tc-empty">Loading chart…</div>';
    use(st, await load(sid, st));
    // the page redrew itself moments ago: carry on from the same place. Bars may have moved, so go by time.
    const D = st.data, s = st.seen;
    st.view = s && Date.now() - s.at < 45000 && s.range === st.range ? { i0: D.idx(s.t0), i1: D.idx(s.t1) } : null;
    if (el.isConnected) build(el, sid, st);
  }

  // Keep every chart on screen current, without moving what is being looked at.
  setInterval(async () => {
    if (document.visibilityState === 'hidden' || !getJson) return;
    for (const c of [...mounted]) {
      if (!c.el.isConnected) { mounted.delete(c); c.stop(); continue; }
      if (c.st.fixed || !c.el.offsetParent || c.busy()) continue;
      const range = c.st.range;
      try { const days = await load(c.sid, c.st); if (range === c.st.range) c.update(days); } catch { /* the next pass tries again */ }
    }
  }, REFRESH);

  function build(el, sid, st) {
    const S = st.sources;
    el.innerHTML = `<div class="tc">
      <div class="tc-bar">
        <div class="tc-ranges" role="group" aria-label="Range">${st.ranges.map(r => `<button type="button" class="tc-btn" data-r="${r}" aria-pressed="${st.range === r}">${r === 0 ? 'All' : r + 'D'}</button>`).join('')}</div>
        <div class="tc-src"></div>
        <div class="tc-tools"><button type="button" class="tc-btn" data-z="out" aria-label="Zoom out" title="Zoom out">−</button><button type="button" class="tc-btn" data-z="in" aria-label="Zoom in" title="Zoom in">+</button><button type="button" class="tc-btn" data-z="now" title="Back to the latest price">Latest</button></div>
      </div>
      <div class="tc-stage"><canvas tabindex="0" role="img" aria-label="Price chart with each trade's entry and exit"></canvas><div class="tc-legend"></div><div class="tc-pnl-legend"></div><div class="tc-tip" hidden></div>
      <div class="tc-noprices" hidden>No saved prices for this market in this range: trades and profit only.</div></div>
      <div class="tc-trades"></div></div>`;
    const $ = q => el.querySelector(q);
    const stage = $('.tc-stage'), cv = $('canvas'), ctx = cv.getContext('2d'), legend = $('.tc-legend'), pnlLegend = $('.tc-pnl-legend'), tip = $('.tc-tip');
    let D = st.data, N = D.k.length, shapes = [], lines = [], mouse = null, drag = null, geo = null, picked = null, raf = 0;
    const redraw = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(draw); };
    const rr = (x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); };
    const tag = (x, y, text, bg, fg) => {
      ctx.font = BOLD; ctx.fillStyle = bg; rr(x + 2, y - 9, AXIS_W - 4, 18, 3); ctx.fill();
      ctx.fillStyle = fg; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(text, x + 8, y + .5); ctx.font = FONT;
    };

    const pressed = () => el.querySelectorAll('[data-r]').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.r) === st.range)));
    const setRange = r => {
      const from = D.idx(r === 0 ? D.T[0] : D.now - r * DAY);
      st.view = { i0: Math.max(-2, from), i1: N - 1 + Math.max(3, (N - from) * 0.05) };
    };

    function refreshData() {
      D = st.data; N = D.k.length;
      $('.tc-noprices').hidden = D.hasPrices;
      const nTest = D.groups.filter(g => g.test && !g.test.open).length, tOpen = D.groups.filter(g => g.test?.open).length, nOpen = sum(D.groups.map(g => g.mine.filter(t => t.open).length)), nMine = sum(D.groups.map(g => g.mine.length)) - nOpen;
      const chk = (k, name, n, extra = '') => `<label class="tc-chk"><input type="checkbox" data-src="${k}" ${S[k] ? 'checked' : ''}><i class="k-${k}"></i>${name} <span class="muted">${n}${extra}</span></label>`;
      $('.tc-src').innerHTML = `${nTest || tOpen ? chk('test', st.fixed ? 'Tested trades' : '30-day test', nTest, tOpen ? `, ${tOpen} open` : '') : ''}${nMine || nOpen ? chk('mine', D.mineName, nMine, nOpen ? `, ${nOpen} open` : '') : ''}`;
      el.querySelectorAll('[data-src]').forEach(cb => cb.onchange = () => { S[cb.dataset.src] = cb.checked; reshape(); redraw(); });
      reshape();
    }

    function reshape() {
      shapes = D.groups.map(g => shape(g, S)).filter(Boolean);
      const line = (key, name, colour, ts) => {
        let cum = 0;
        return { key, name, colour, pts: ts.filter(t => !t.open).sort((a, b) => a.tb - b.tb).map(t => ({ i: D.idx(t.tb), v: cum += t.net || 0, t })) };
      };
      lines = [S.test && line('test', st.fixed ? 'Tested trades' : '30-day test', C.test, D.groups.map(g => g.test).filter(Boolean)),
        S.mine && line('mine', D.mineName, C.mine, D.groups.flatMap(g => g.mine))].filter(l => l && l.pts.length);
      if (!st.fixed) listTrades();
    }

    // The same trades as a list: newest first, each with where and why it ended.
    function listTrades() {
      const so = t => t?.open && t.net != null ? `Open, ${usd(t.net, 2)} so far` : 'Not finished';
      const box = $('.tc-trades'), all = shapes.slice().reverse(), rows = all.slice(0, st.rows);
      if (!rows.length) { box.innerHTML = '<p class="muted small tc-none">No trades to show.</p>'; return; }
      const hasTest = D.groups.some(g => g.test), hasMine = D.groups.some(g => g.mine.length);
      const money = (v, r, none, real) => v == null ? `<span class="muted">${none}</span>` : `<b class="${real ? cls(v) : ''}">${usd(v, 2)}</b>${r != null ? `<span class="tc-r">${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r).toFixed(2)}R</span>` : ''}`;
      const early = { you: 'You closed it early', outside: 'Closed at the broker', 'account rule': 'Closed by an account rule', 'flatten all': 'Flatten all' };
      const mineCell = x => {
        const m = x.g.mine, closed = m.filter(t => !t.open), cut = m.find(t => t.closedBy);
        const note = cut ? early[cut.closedBy] || 'Closed early' : m.length > 1 ? `${m.length} accounts` : '';
        return `${money(closed.length ? sum(closed.map(t => t.net || 0)) : null, closed.length === 1 ? closed[0].r : null, m.length ? 'Open' : 'Not taken', D.money)}${note ? `<span class="tc-sub">${note}</span>` : ''}`;
      };
      box.innerHTML = `<div class="tc-trades-head"><span>Recent trades</span><span class="muted small">Pick one to see it on the chart</span></div>
        <div class="tc-table"><table><thead><tr><th>Trade</th><th>Entry</th><th>Exit</th>${hasTest ? '<th class="n"><i class="k-test"></i>30-day test</th>' : ''}${hasMine ? `<th class="n"><i class="k-mine"></i>${D.mineName}</th>` : ''}</tr></thead><tbody>
        ${rows.map((x, i) => `<tr data-i="${i}" tabindex="0"><td><span class="side ${x.direction > 0 ? 'long' : 'short'}">${x.direction > 0 ? 'Long' : 'Short'}</span></td>
          <td data-l="Entry">${px(x.entry)}<span class="tc-sub">${dt(x.ta)}</span></td>
          <td data-l="Exit">${x.open ? 'Still open' : `${x.exit == null ? '<span class="muted">Price not recorded</span>' : px(x.exit)}<span class="tc-sub">${esc(why(x.lead.reason))}, ${dt(x.tb)}</span>`}</td>
          ${hasTest ? `<td class="n" data-l="30-day test">${money(x.g.test?.open ? null : x.g.test?.net, x.g.test?.r, x.g.test?.open ? so(x.g.test) : x.open ? 'Not finished' : 'Not in the test')}</td>` : ''}${hasMine ? `<td class="n" data-l="${D.mineName}">${mineCell(x)}</td>` : ''}</tr>`).join('')}
        </tbody></table></div>${all.length > rows.length ? `<button type="button" class="btn small ghost tc-more">Show ${Math.min(20, all.length - rows.length)} more</button>` : ''}`;
      box.querySelectorAll('tr[data-i]').forEach(tr => {
        const go = () => focusTrade(rows[Number(tr.dataset.i)]);
        tr.onclick = go; tr.onkeydown = e => { if (e.key === 'Enter') go(); };
      });
      const more = box.querySelector('.tc-more');
      if (more) more.onclick = () => { st.rows += 20; listTrades(); };
    }

    async function focusTrade(x) {
      picked = x.g;
      const age = (Date.now() - x.ta) / DAY, range = age < 1 ? 1 : age < 7 ? 7 : 30;
      if (!st.fixed && range < st.range) {      // recent enough for finer bars: show it in those
        st.range = range; pressed();
        try {
          const days = await load(sid, st);
          if (st.range === range) { use(st, days); refreshData(); x = shapes.find(q => q.ta === x.ta && q.direction === x.direction) || x; picked = x.g; }
        } catch { /* the bars already here will do */ }
      }
      const a = D.idx(x.ta), b = x.open ? N - 1 : D.idx(x.tb), pad = Math.max(12, (b - a) * 1.2);
      st.view = { i0: a - pad, i1: b + pad }; clampView(); redraw();
      stage.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }

    function draw() {
      const W = stage.clientWidth, H = stage.clientHeight, dpr = (window.devicePixelRatio || 1) * pageZoom();
      if (!W || !H) return;
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); cv.style.width = W + 'px'; cv.style.height = H + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
      const plotW = W - AXIS_W - PAD_R, priceH = H - TIME_H - PNL_H - GAP, pnlTop = priceH + GAP, pnlBot = pnlTop + PNL_H;
      const { i0, i1 } = st.view, bw = plotW / (i1 - i0), X = i => (i - i0) * bw;
      const a = Math.max(0, Math.floor(i0)), b = Math.min(N - 1, Math.ceil(i1));
      const inView = shapes.filter(t => (t.open ? N : D.idx(t.tb)) >= i0 && D.idx(t.ta) <= i1);
      // price range: visible candles, then visible trade levels if they are not far outside
      let lo = Infinity, hi = -Infinity;
      for (let i = a; i <= b; i++) { const c = D.k[i]; if (c[2] != null) { lo = Math.min(lo, c[3]); hi = Math.max(hi, c[2]); } }
      const span0 = isFinite(hi) ? hi - lo : 0;
      for (const t of inView) for (const v of [t.entry, t.exit, t.stop, t.target]) {
        if (v == null) continue;
        if (!isFinite(hi)) { lo = hi = v; continue; }
        if (!span0) { lo = Math.min(lo, v); hi = Math.max(hi, v); continue; }
        if (v < lo && lo - v < span0 * 0.35) lo = v;
        if (v > hi && v - hi < span0 * 0.35) hi = v;
      }
      if (!isFinite(lo)) { lo = 0; hi = 1; }
      if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
      const yp = (hi - lo) * 0.09; lo -= yp; hi += yp;
      const Y = v => 8 + (1 - (v - lo) / (hi - lo)) * (priceH - 16);

      // grid and price axis
      ctx.font = FONT; ctx.textBaseline = 'middle'; ctx.lineWidth = 1;
      const pt = nice(lo, hi, Math.max(3, Math.round(priceH / 60))), lastC = D.hasPrices ? D.k[N - 1] : null, lastY = lastC ? Y(lastC[4]) : -99;
      for (const v of pt.ticks) {
        const y = Math.round(Y(v)) + .5; if (y < 4 || y > priceH - 4) continue;
        ctx.strokeStyle = C.grid; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(plotW, y); ctx.stroke();
        if (Math.abs(y - lastY) >= 14) { ctx.fillStyle = C.text; ctx.textAlign = 'left'; ctx.fillText(px(v, Number.isInteger(pt.step) ? 0 : 2), plotW + 8, y); }
      }
      // time axis: a spacing that leaves about 100px between labels
      const ts = [5, 15, 30, 60, 120, 240, 360, 720, 1440, 2880, 7200, 10080].map(m => m * 6e4).find(s => s / (D.step / bw) >= 100) || 7 * DAY;
      const off = new Date(D.now).getTimezoneOffset() * 6e4;
      ctx.textAlign = 'center';
      let right = -1e9;
      for (let t = Math.ceil((D.tAt(i0) - off) / ts) * ts + off; t <= D.tAt(i1); t += ts) {
        const x = Math.round(X(D.idx(t))) + .5; if (x < 24 || x > plotW - 24) continue;
        const d = new Date(t), day = ts >= DAY || (d.getHours() === 0 && d.getMinutes() === 0);
        const text = day ? dt(t, false) : d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
        ctx.font = day ? BOLD : FONT; const w = ctx.measureText(text).width;
        if (x - w / 2 < right + 14) continue;      // a market closure squeezes times together
        right = x + w / 2;
        ctx.strokeStyle = C.grid; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, pnlBot); ctx.stroke();
        ctx.fillStyle = day ? C.strong : C.text; ctx.fillText(text, x, pnlBot + TIME_H / 2 + 1);
      }
      ctx.font = FONT; ctx.strokeStyle = C.axis; ctx.beginPath();
      ctx.moveTo(plotW + .5, 0); ctx.lineTo(plotW + .5, pnlBot); ctx.moveTo(0, pnlBot + .5); ctx.lineTo(W, pnlBot + .5);
      ctx.moveTo(0, priceH + GAP / 2 + .5); ctx.lineTo(W, priceH + GAP / 2 + .5); ctx.stroke();

      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, plotW, priceH); ctx.clip();
      // trade boxes, behind the candles
      const boxes = inView.map(t => {
        const xa = X(D.idx(t.ta)), xb = Math.max(xa + 3, X(t.open ? N - .5 : D.idx(t.tb))), ye = Y(t.entry);
        const zone = (v, fill) => { ctx.fillStyle = fill; ctx.fillRect(xa, Math.min(ye, Y(v)), xb - xa, Math.abs(Y(v) - ye)); };
        const better = v => (v - t.entry) * t.direction >= 0;
        if (t.target != null) zone(t.target, C.upFill);
        if (t.stop != null) zone(t.stop, better(t.stop) ? C.upFill : C.downFill);
        if (t.target == null && t.stop == null && !t.open && t.exit != null) zone(t.exit, better(t.exit) ? C.upFill : C.downFill);
        ctx.strokeStyle = C.entry; ctx.beginPath(); ctx.moveTo(xa, Math.round(ye) + .5); ctx.lineTo(xb, Math.round(ye) + .5); ctx.stroke();
        if (!t.open && t.exit != null) { ctx.strokeStyle = better(t.exit) ? C.upLine : C.downLine; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(xa, ye); ctx.lineTo(xb, Y(t.exit)); ctx.stroke(); ctx.setLineDash([]); }
        const ys = [t.entry, t.exit, t.stop, t.target].filter(v => v != null).map(Y);
        return { t, xa, xb, ye, win: t.open ? null : t.exit == null ? t.net >= 0 : better(t.exit), ya: Math.min(...ys) - 6, yb: Math.max(...ys) + 6 };
      });
      // candles: when they would be thinner than 4px, neighbours are joined
      if (D.hasPrices) {
        const g = Math.max(1, Math.ceil(4 / bw)), body = Math.max(1, Math.min(14, Math.floor(g * bw * 0.7)));
        for (let s = Math.floor(a / g) * g; s <= b; s += g) {
          const e = Math.min(N - 1, s + g - 1); let h = -Infinity, l = Infinity;
          for (let i = s; i <= e; i++) { h = Math.max(h, D.k[i][2]); l = Math.min(l, D.k[i][3]); }
          const o = D.k[s][1], c = D.k[e][4], xw = Math.round(X((s + e) / 2)) + .5, yo = Y(o), yc = Y(c);
          ctx.fillStyle = ctx.strokeStyle = c >= o ? C.candleUp : C.candleDown;
          ctx.globalAlpha = .7; ctx.beginPath(); ctx.moveTo(xw, Y(h)); ctx.lineTo(xw, Y(l)); ctx.stroke(); ctx.globalAlpha = 1;
          ctx.fillRect(Math.round(xw - body / 2), Math.min(yo, yc), body, Math.max(1, Math.abs(yc - yo)));
        }
      }
      // entry arrows, exit dots and results
      let labelled = -1e9;
      for (const { t, xa, xb, ye, win } of boxes) {
        const long = t.direction > 0, s = long ? 1 : -1, on = picked === t.g;
        ctx.fillStyle = C.strong; ctx.strokeStyle = C.bg; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(xa, ye + 3 * s); ctx.lineTo(xa - 5.5, ye + 12 * s); ctx.lineTo(xa + 5.5, ye + 12 * s); ctx.closePath(); ctx.stroke(); ctx.fill();
        const dot = (x, y, ring) => { ctx.beginPath(); ctx.arc(x, y, on ? 5.5 : 4, 0, 7); ctx.fillStyle = C.bg; ctx.fill(); ctx.strokeStyle = ring; ctx.lineWidth = 2; ctx.stroke(); ctx.lineWidth = 1; };
        for (const o of t.other) if (o.exit != null) dot(X(D.idx(o.tb)), Y(o.exit), C.mine);      // where your account got out instead
        ctx.lineWidth = 1;
        if (t.open) continue;
        const yx = Y(t.exit ?? t.entry); if (t.exit != null) dot(xb, yx, win ? C.up : C.down);
        if (t.net == null) continue;
        ctx.font = BOLD; const label = usd(t.net), w = ctx.measureText(label).width + 10;
        if (!on && xb - w / 2 <= labelled + 4) continue;      // a result wherever it does not cover the one before
        labelled = xb + w / 2;
        const lx = Math.max(2, Math.min(plotW - w - 2, xb - w / 2));
        const ly = Math.max(2, Math.min(priceH - 18, (long ? win : !win) ? yx - 24 : yx + 9));
        ctx.fillStyle = C.bg; ctx.strokeStyle = t.net >= 0 ? C.upLine : C.downLine; rr(lx, ly, w, 16, 3); ctx.globalAlpha = .9; ctx.fill(); ctx.globalAlpha = on ? 1 : .5; ctx.stroke(); ctx.globalAlpha = 1;
        ctx.fillStyle = t.net >= 0 ? C.up : C.down; ctx.textAlign = 'center'; ctx.fillText(label, lx + w / 2, ly + 8.5);
      }
      ctx.restore(); ctx.font = FONT;
      if (lastC && lastY > 0 && lastY < priceH) {
        const col = C.text;
        ctx.strokeStyle = col; ctx.globalAlpha = .6; ctx.setLineDash([1, 3]); ctx.beginPath(); ctx.moveTo(0, Math.round(lastY) + .5); ctx.lineTo(plotW, Math.round(lastY) + .5); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
        tag(plotW + 1, lastY, px(lastC[4]), C.tag, C.strong);
      }

      // profit pane: one stepped line per result, never added together
      const at = (l, i) => { let v = 0; for (const p of l.pts) { if (p.i > i) break; v = p.v; } return v; };
      const vals = [0, ...lines.flatMap(l => [at(l, i0), at(l, i1), ...l.pts.filter(p => p.i >= i0 && p.i <= i1).map(p => p.v)])];
      let plo = Math.min(...vals), phi = Math.max(...vals);
      if (phi - plo < 1) { plo -= 50; phi += 50; }
      const pp = (phi - plo) * 0.14; plo -= pp; phi += pp * 2;
      const PY = v => pnlTop + 6 + (1 - (v - plo) / (phi - plo)) * (PNL_H - 12), zero = Math.round(PY(0)) + .5, nowX = Math.min(plotW, X(N - 1));
      const ends = lines.map(l => ({ l, y: PY(at(l, i1)) })).sort((p, q) => p.y - q.y);
      if (ends.length === 2 && ends[1].y - ends[0].y < 19) { const mid = Math.max(pnlTop + 19, Math.min(pnlBot - 19, (ends[0].y + ends[1].y) / 2)); ends[0].y = mid - 9.5; ends[1].y = mid + 9.5; }
      for (const e of ends) e.y = Math.max(pnlTop + 9, Math.min(pnlBot - 9, e.y));
      ctx.textAlign = 'left'; ctx.fillStyle = C.text;
      for (const v of nice(plo, phi, 3).ticks) { const y = Math.round(PY(v)) + .5; if (y < pnlTop + 6 || y > pnlBot - 6 || ends.some(e => Math.abs(e.y - y) < 16)) continue; ctx.fillText(usd(v), plotW + 8, y); }
      ctx.save(); ctx.beginPath(); ctx.rect(0, pnlTop, plotW, PNL_H); ctx.clip();
      ctx.strokeStyle = 'rgba(255,255,255,.18)'; ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(0, zero); ctx.lineTo(plotW, zero); ctx.stroke(); ctx.setLineDash([]);
      for (const l of lines) {
        const path = new Path2D(); let y = PY(at(l, i0)); path.moveTo(0, y);
        for (const p of l.pts) if (p.i > i0 && p.i <= i1) { const x = X(p.i); path.lineTo(x, y); y = PY(p.v); path.lineTo(x, y); }
        path.lineTo(nowX, y);
        if (lines.length === 1) { const f = new Path2D(path); f.lineTo(nowX, zero); f.lineTo(0, zero); f.closePath(); ctx.globalAlpha = .13; ctx.fillStyle = l.colour; ctx.fill(f); ctx.globalAlpha = 1; }
        ctx.strokeStyle = l.colour; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.stroke(path); ctx.lineWidth = 1;
      }
      ctx.restore();
      for (const e of ends) tag(plotW + 1, e.y, usd(at(e.l, i1)), e.l.colour, C.ink);
      pnlLegend.style.top = (pnlTop + 4) + 'px';
      pnlLegend.innerHTML = `<b>Profit</b>${lines.map(l => {
        const ps = l.pts.filter(p => p.i >= i0 && p.i <= i1), n = sum(ps.map(p => p.t.net || 0)), won = ps.filter(p => p.t.net > 0).length;
        return `<span><i class="k-${l.key}"></i>${esc(l.name)} <b class="${l.key === 'mine' && D.money ? cls(n) : ''}">${usd(n)}</b> <span class="muted tc-wide">${ps.length} trade${ps.length === 1 ? '' : 's'}${ps.length ? `, ${Math.round(100 * won / ps.length)}% won` : ''}</span></span>`;
      }).join('') || '<span class="muted">No closed trades yet</span>'}`;

      // crosshair
      let hover = null;
      if (mouse && mouse.x < plotW && mouse.y < pnlBot) {
        const i = Math.round(i0 + mouse.x / bw), x = Math.round(X(i)) + .5, inPrice = mouse.y < priceH;
        ctx.strokeStyle = C.cross; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, pnlBot);
        ctx.moveTo(0, Math.round(mouse.y) + .5); ctx.lineTo(plotW, Math.round(mouse.y) + .5); ctx.stroke(); ctx.setLineDash([]);
        tag(plotW + 1, mouse.y, inPrice ? px(lo + (1 - (mouse.y - 8) / (priceH - 16)) * (hi - lo)) : usd(plo + (1 - (mouse.y - pnlTop - 6) / (PNL_H - 12)) * (phi - plo)), C.tag, C.strong);
        const label = dt(D.tAt(i)), w = ctx.measureText(label).width + 14, lx = Math.max(0, Math.min(plotW - w, x - w / 2));
        ctx.fillStyle = C.tag; rr(lx, pnlBot + 3, w, 19, 3); ctx.fill(); ctx.fillStyle = C.strong; ctx.textAlign = 'center'; ctx.fillText(label, lx + w / 2, pnlBot + 13);
        hover = Math.max(0, Math.min(N - 1, i));
        const box = boxes.filter(q => mouse.x >= q.xa - 5 && mouse.x <= q.xb + 5 && mouse.y >= q.ya && mouse.y <= q.yb).sort((p, q) => (p.xb - p.xa) - (q.xb - q.xa))[0];
        const near = !inPrice && boxes.filter(q => !q.t.open).map(q => ({ q, d: Math.abs(q.xb - mouse.x) })).filter(q => q.d < 8).sort((p, q) => p.d - q.d)[0];
        showTip(box?.t || (near ? near.q.t : null));
      } else showTip(null);
      const c = D.k[hover ?? N - 1];
      if (c && c[1] != null) {
        const ch = (c[4] - c[1]) / c[1] * 100, m = D.step / 6e4;
        legend.innerHTML = `<b>${esc(D.symbol || '')}</b><span class="muted">${m >= 60 ? +(m / 60).toFixed(1) + 'h' : m + 'm'}</span>${['Open', 'High', 'Low', 'Close'].map((n, i) => `<span class="${i < 3 ? 'tc-wide' : ''}">${n} <span class="txt">${px(c[i + 1])}</span></span>`).join('')}<span class="txt">${ch >= 0 ? '+' : '−'}${Math.abs(ch).toFixed(2)}%</span>`;
      } else legend.innerHTML = `<b>${esc(D.symbol || '')}</b>`;
      geo = { plotW, bw };
      st.seen = { t0: D.tAt(i0), t1: D.tAt(i1), range: st.range, pick: picked && { ta: picked.ta, direction: picked.direction }, at: Date.now() };
    }

    function showTip(x) {
      if (!x || !mouse) { tip.hidden = true; return; }
      const row = (k, v) => `<div class="tc-tip-row"><span>${k}</span><span>${v}</span></div>`, g = x.g;
      const res = t => t.open ? (t.net != null && !t.real ? `Open, ${usd(t.net, 2)} so far` : 'Open') : `<b class="${cls(t.net)}">${usd(t.net || 0, 2)}</b>${t.r != null ? ` ${t.r > 0 ? '+' : t.r < 0 ? '−' : ''}${Math.abs(t.r).toFixed(2)}R` : ''}`;
      tip.innerHTML = `<div class="tc-tip-head"><b>${x.direction > 0 ? 'Long' : 'Short'}</b><span class="muted">${x.open ? 'Still open' : `held ${dur(x.tb - x.ta)}`}</span></div>
        ${row('Entry', `${px(x.entry)}, ${dt(x.ta)}`)}${x.open ? '' : row('Exit', `${x.exit == null ? 'price not recorded' : px(x.exit)}, ${dt(x.tb)}`) + row('Ended by', esc(why(x.lead.reason)))}
        ${x.stop != null ? row('Stop', px(x.stop)) : ''}${x.target != null ? row('Target', px(x.target)) : ''}
        ${S.test && g.test ? row('<i class="k-test"></i>' + (st.fixed ? 'Result' : '30-day test'), res(g.test)) : ''}
        ${S.mine ? [...g.mine, ...g.practice].slice(0, 6).map(t => row(`<i class="k-mine"></i>${esc(t.source)}${t.practice && D.money ? ' (practice)' : ''}`, res(t) + (t.closedBy ? `, ${esc(why(t.reason).toLowerCase())}` : ''))).join('') : ''}`;
      tip.hidden = false;
      const tw = tip.offsetWidth, th = tip.offsetHeight;
      tip.style.left = Math.max(4, mouse.x + 16 + tw > stage.clientWidth - AXIS_W ? mouse.x - tw - 16 : mouse.x + 16) + 'px';
      tip.style.top = Math.max(4, Math.min(stage.clientHeight - th - 4, mouse.y - th / 2)) + 'px';
    }

    // ---- interaction ------------------------------------------------------------------------
    const clampView = () => {
      const span = Math.max(15, Math.min(N + 40, st.view.i1 - st.view.i0)), i0 = Math.max(-span * 0.5, Math.min(N - span * 0.2, st.view.i0));
      st.view = { i0, i1: i0 + span };
    };
    const zoom = (f, at) => { st.view = { i0: at - (at - st.view.i0) * f, i1: at + (st.view.i1 - at) * f }; clampView(); redraw(); };
    cv.addEventListener('pointermove', ev => {
      mouse = canvasPoint(cv, ev);
      if (drag && geo) { const by = (mouse.x - drag.x) / geo.bw; st.view = { i0: drag.i0 - by, i1: drag.i1 - by }; clampView(); }
      redraw();
    });
    cv.addEventListener('pointerleave', () => { mouse = null; drag = null; redraw(); });
    cv.addEventListener('pointerdown', ev => { if (ev.button !== 0) return; cv.setPointerCapture(ev.pointerId); cv.focus({ preventScroll: true }); drag = { x: canvasPoint(cv, ev).x, ...st.view }; cv.classList.add('grab'); });
    const drop = () => { drag = null; cv.classList.remove('grab'); };
    cv.addEventListener('pointerup', drop); cv.addEventListener('pointercancel', drop);
    // The wheel scrolls the page until the chart is clicked, so scrolling past it never gets stuck.
    cv.addEventListener('wheel', ev => {
      if (!geo || !(ev.ctrlKey || document.activeElement === cv)) return;
      ev.preventDefault();
      zoom(Math.exp((ev.deltaY || ev.deltaX) * 0.0015), st.view.i0 + Math.min(canvasPoint(cv, ev).x, geo.plotW) / geo.bw);
    }, { passive: false });
    cv.addEventListener('dblclick', () => { picked = null; setRange(st.range); redraw(); });
    cv.addEventListener('keydown', ev => {
      const span = st.view.i1 - st.view.i0, by = { ArrowLeft: -.15, ArrowRight: .15 }[ev.key];
      if (by) { st.view = { i0: st.view.i0 + by * span, i1: st.view.i1 + by * span }; clampView(); redraw(); }
      else if (ev.key === '+' || ev.key === '=') zoom(.75, (st.view.i0 + st.view.i1) / 2);
      else if (ev.key === '-') zoom(1.33, (st.view.i0 + st.view.i1) / 2);
      else if (ev.key === 'Escape') cv.blur();
      else return;
      ev.preventDefault();
    });
    el.querySelectorAll('[data-z]').forEach(b => b.onclick = () => {
      const { i0, i1 } = st.view;
      if (b.dataset.z === 'now') { const s = i1 - i0; st.view = { i0: N - 1 - s * .95, i1: N - 1 + s * .05 }; redraw(); }
      else zoom(b.dataset.z === 'in' ? .6 : 1.67, Math.min(N - 1, (i0 + i1) / 2));
    });
    el.querySelectorAll('[data-r]').forEach(b => b.onclick = async () => {
      const range = st.range = Number(b.dataset.r); picked = null;
      pressed(); setRange(range); redraw();
      if (st.fixed) return;
      try { const days = await load(sid, st); if (range !== st.range) return; use(st, days); refreshData(); setRange(range); redraw(); }
      catch (e) { legend.innerHTML = `<span class="down">Finer prices could not load: ${esc(e.message)}</span>`; }
    });

    const seen = new ResizeObserver(redraw); seen.observe(stage);
    if (!st.view) setRange(st.range);
    refreshData();
    if (st.seen?.pick) picked = D.groups.find(g => g.ta === st.seen.pick.ta && g.direction === st.seen.pick.direction) || null;
    draw();
    document.fonts?.ready.then(redraw);
    mounted.add({ el, sid, st, busy: () => !!drag, stop: () => seen.disconnect(),
      update: days => {      // newer prices and trades, same place on screen; at the right edge it follows the price
        const { i0, i1 } = st.view, follow = i1 >= N - 1, was = D, right = i1 - (N - 1), pick = picked;
        use(st, days);
        const shift = follow ? st.data.T.at(-1) - was.T.at(-1) : 0, t0 = was.tAt(i0) + shift, t1 = was.tAt(i1);
        refreshData();
        if (pick) picked = D.groups.find(g => g.ta === pick.ta && g.direction === pick.direction) || null;
        st.view = { i0: D.idx(t0), i1: follow ? N - 1 + right * was.step / D.step : D.idx(t1) }; redraw();
      } });
  }

  // Draw data the page already has (a backtest result): { candles, barMinutes, trades, symbol }.
  function render(el, key, data) {
    const T = (data.candles || []).map(c => c[0]), end = data.now || T.at(-1) || Date.now(), span = T.length ? (end - T[0]) / DAY : 30;
    const st = stateFor(key);
    st.fixed = true; st.ranges = span > 30 ? [7, 30, 0] : span > 7 ? [1, 7, 0] : [0];
    if (!st.ranges.includes(st.range) || !st.view) st.range = 0;
    st.data = prepare({ ...data, now: end, days: Math.max(1, Math.ceil(span)), open: data.open || [], trades: (data.trades || []).map(t => ({ ...t, real: false })) });
    el.dataset.mounted = '1';
    build(el, key, st);
  }

  return { mountAll, render, invalidate: sid => { for (const d of Object.values(store[sid]?.byDays || {})) d.at = 0; } };
})();
