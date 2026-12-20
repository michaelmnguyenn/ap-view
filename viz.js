'use strict';
// Visual building blocks: plain-language help, account meters, trade bars, equity chart, icons.
// Status colours (good / warning / critical) only ever mean status and always come with words.

const V = (() => {
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const n = v => (v === null || v === undefined || v === '' ? null : Number(v));
  const usd = (v, dp = 0) => { const x = n(v); return x === null || isNaN(x) ? '—' : (x < 0 ? '−' : '') + '$' + Math.abs(x).toLocaleString(undefined, { minimumFractionDigits: dp, maximumFractionDigits: dp }); };
  const px = (v, dp = 2) => { const x = n(v); return x === null || isNaN(x) ? '—' : x.toLocaleString(undefined, { minimumFractionDigits: dp, maximumFractionDigits: dp }); };

  // ---- plain-language glossary -------------------------------------------------------------
  const GLOSSARY = {
    daily: 'Vest’s daily loss limit. Each evening at 8pm New York, Vest notes your balance. If your account value drops 3% or 4% below it (depending on the account) the account fails.',
    maxloss: 'The fixed floor set when the account was bought. If the account value ever goes below it, the account fails for good. It never moves.',
    free: 'What Autopilot is allowed to risk on the next trade, after your safety settings and the worst case on trades already open.',
    value: 'Account value includes the profit or loss on open trades, like Vest’s own “Account Value”.',
    paper: 'A local account inside Autopilot. It follows the configured Vest rules but uses no real money.',
    advisory: 'Your real Vest account. Live execution requires a linked account, its live switch, and every readiness check to pass. With live entries off, entry plans are advisory.',
    r: 'Open-trade R is the price gain or loss divided by the original stop distance. A trailing stop leaves 1R fixed.',
    atrisk: 'If every open trade hit its stop right now (plus fees and slippage), this much of the room would be used.',
    cashreserve: 'An extra dollar cushion kept above the account floor. It reduces new position size and gives the floor guard more room to react.',
    stopbuffer: 'The number of ticks Autopilot assumes the stop may fill beyond its displayed price. It is included in sizing and floor protection; it is not a promise that a gap cannot exceed it.',
    floorguard: 'Autopilot reads the account floor and leaves Vest\'s stop where Vest set it. It does not add a stop, move one, or close a trade to create one.',
    reaction: 'How long Autopilot takes from a bar closing or an alert arriving until every account is sized and filled or planned.',
    entries: 'While entries are paused, nothing new opens. Open trades keep their stops, targets and trailing.',
    breakeven: 'Once the trade is this many R in profit, the stop moves to the entry price (plus fees), so the trade can no longer lose.',
    trail: 'The stop follows the best price by a fixed distance, locking in more profit as price moves your way. It never moves back.',
    allocation: 'Share the pool to pick free accounts at random. Auto split divides the pool among live strategies that use the same accounts.',
    backtest: 'Calculates historical strategy results through local accounts, using the same sizing, fees and stops as the live plan.',
    testerMode: 'A simple test account works like TradingView’s Strategy Tester: your capital and order size, no prop-firm floors. “My local accounts” runs the test through each ticked local account with its real floors, reserve, buffer and sizing.',
  };
  const help = key => GLOSSARY[key]
    ? `<button type="button" class="help" aria-label="What is this?" data-tip="${esc(GLOSSARY[key])}">?</button>` : '';

  // ---- icons (24px, stroke) ----------------------------------------------------------------
  const P = {
    home: 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z',
    accounts: 'M4 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a3 3 0 0 1-3-3V6a2 2 0 0 1 2-2h11v3M20 12h-4a1.5 1.5 0 0 0 0 3h4',
    manager: 'M3 9h6v6H3zM15 3h6v6h-6zM15 15h6v6h-6zM9 12h3M15 6h-3v12h3',
    health: 'M3 12h4l2-5 4 10 2-5h6',
    strategies: 'M4 19V5M4 19h16M8 15l3-4 3 2 5-6',
    signals: 'M12 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2zM8.5 15.5a5 5 0 0 1 0-7M15.5 8.5a5 5 0 0 1 0 7M5.6 18.4a9 9 0 0 1 0-12.8M18.4 5.6a9 9 0 0 1 0 12.8',
    backtests: 'M12 7v5l3 2M21 12a9 9 0 1 1-3-6.7M21 4v4h-4',
    data: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
    settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
    check: 'M5 12l5 5L20 7', warn: 'M12 3l10 18H2zM12 10v4M12 17h.01', stop: 'M6 6h12v12H6z',
    pause: 'M8 5v14M16 5v14', play: 'M7 5l12 7-12 7z', bolt: 'M13 2L4 14h7l-1 8 9-12h-7z',
    link: 'M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.7-5.7L12 7M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.7 5.7L12 17', shield: 'M12 3l8 3v6c0 4.5-3.2 7.8-8 9-4.800-1.200-8-4.500-8-9V6z',
    phone: 'M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM11 18h2', power: 'M12 3v9M6.400 6.600a8 8 0 1 0 11.200 0', lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4',
    list: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01', clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2', text: 'M4 7V4h16v3M12 4v16M9 20h6',
    candles: 'M8 3v3M8 14v5M5 6h6v8H5zM17 5v4M17 17v4M14 9h6v8h-6z', calendar: 'M4 5h16v16H4zM4 10h16M8 3v4M16 3v4', target: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  };
  const icon = (name, size = 18) => `<svg class="ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${P[name] || ''}"/></svg>`;

  // ---- meter: how much room is left before a limit ------------------------------------------
  function level(share) { return share === null ? 'none' : share < 0.2 ? 'bad' : share < 0.5 ? 'warn' : 'ok'; }
  // How healthy an account is, by the share of its limit still left. One scale and three colours on every page.
  function health(share) { return share >= .5 ? { tone: 'h3', word: 'Healthy' } : share >= .2 ? { tone: 'h2', word: share >= .35 ? 'Watch it' : 'Low' } : { tone: 'h1', word: 'Nearly gone' }; }
  const WORD = { ok: 'Plenty of room', warn: 'Getting close', bad: 'Very close', none: '' };

  // A row of squares drawn as one path per shade.
  const square = i => `M${i * 12} 2h12v5h-12z`;      // cells touch, so a strip reads as one bar
  const room = (paths, cells, label = '') => `<svg preserveAspectRatio="none" class="room" viewBox="0 0 ${cells * 12 - 3} 9" ${label ? `role="img" aria-label="${label}"` : 'aria-hidden="true"'}>${Object.entries(paths).map(([k, d]) => `<path class="${k}" d="${d}"/>`).join('')}</svg>`;

  // Money left before a limit, as squares that empty toward the floor. note is a short plain line under them.
  function meter({ title, helpKey, left, total, atRisk = 0, emptyText, note = '', cells = 36, track = '' }) {
    const read = left !== null && total !== null && total > 0, share = read ? Math.max(0, Math.min(1, left / total)) : 0, gone = read && left <= 0, h = read ? health(share) : { tone: '', word: '' };
    const on = !read || gone ? 0 : Math.max(1, Math.round(share * cells)), risk = on && atRisk > 0 ? Math.min(on, Math.max(1, Math.round(atRisk / total * cells))) : 0;
    const tone = i => gone && !i ? 'bad' : i >= on ? '' : i >= on - risk ? 'risk' : 'lit';
    const paths = {};      // one path per shade: a strip is three elements, not thirty-six
    for (let i = 0; i < cells; i++) paths[tone(i)] = (paths[tone(i)] || '') + square(i);
    const word = gone ? 'Limit reached' : h.word, plain = track && note.startsWith('Fails below') ? '' : esc(note), said = plain && risk ? plain + '.' : plain;
    return `<div class="meter ${h.tone}" role="group" aria-label="${esc(title)}${read ? `: ${usd(left)} left of ${usd(total)}` : ''}">
      <div class="meter-head"><div class="fg"><span class="fg-l">${title === 'Max loss' ? 'Left to lose' : esc(title)} ${help(helpKey)}</span><span class="fg-v">${read ? `${usd(Math.abs(left), 2)} <small>${left < 0 ? 'past the limit' : left > total ? 'with profit' : `of ${usd(total)}`}</small>` : '—'}</span></div>
        <span class="lvl">${word}</span></div>
      ${track || room(paths, cells, read ? `${Math.round(share * 100)}% of the room left` : 'Not read yet')}
      <div class="fg-c">${read ? said : esc(emptyText || 'Not applicable')}${risk ? ` <span class="meter-risk">Open trades could use ${usd(atRisk)} ${help('atrisk')}</span>` : ''}</div></div>`;
  }

  // An open trade, the same on every page: what it is, what it has made, and one line from its stop (left) to its target
  // (right) with where it was opened and where the price is now. Long or short, right is always the good way.
  // p.fails and p.goal are the account's own lines, used as the ends when the trade has no stop or target order.
  function tradeLine(p, { name = '', sub = '', act = '', mark } = {}) {
    const q = n(p.qty), entry = n(p.entry), stop = n(p.stop), target = n(p.target), stop0 = n(p.stop0), side = q < 0 ? -1 : 1;
    const now = n(p.priceStatus === 'unavailable' ? null : (mark ?? p.mark)), at = v => v.toLocaleString(undefined, { maximumFractionDigits: v < 100 ? 4 : 2 });
    const pnl = n(p.pnl) ?? (entry !== null && now !== null ? (now - entry) * q : null), good = v => (v - (entry ?? now)) * side;
    const past = stop !== null && now !== null && good(now) <= good(stop), r = stop0 !== null && entry !== null && now !== null && entry !== stop0 ? good(now) / Math.abs(entry - stop0) : null;
    const fails = stop === null ? n(p.fails) : null, goal = target === null ? n(p.goal) : null, tone = !pnl ? '' : pnl > 0 ? 'h3' : 'h1';
    const pts = [[stop, `Stop ${stop === null ? '' : at(stop)}`, 'stop'], [fails, `No stop, fails near ${fails === null ? '' : at(fails)}`, 'stop'], [entry, `In at ${entry === null ? '' : at(entry)}`, 'start'],
      [target, `${esc(p.targetName || 'Target')} ${target === null ? '' : at(target)}`, 'goal'], [goal, `Goal near ${goal === null ? '' : at(goal)}`, 'goal']].filter(x => x[0] !== null).sort((a, b) => good(a[0]) - good(b[0]));
    const all = [...pts.map(x => good(x[0])), ...(now === null ? [] : [good(now)])], span = Math.max(...all) - Math.min(...all);
    const noStop = stop === null && fails === null, noTarget = target === null && goal === null;
    const lo = Math.min(...all) - (noStop ? span || 1 : 0), hi = Math.max(...all) + (noTarget ? span || 1 : 0), pct = v => 100 * (good(v) - lo) / (hi - lo || 1);
    const left = noStop ? 'No stop' : pts.shift()?.[1] ?? '', right = noTarget ? 'No target' : pts.pop()?.[1] ?? '', ch = (end, mid) => `${((end.length + mid.length / 2) * .82 + .8).toFixed(1)}ch`;
    const ticks = [[stop, ''], [entry, 'start'], [target, '']].filter(x => x[0] !== null).map(([v, c]) => `<i class="ab-tick ${c}" style="left:${pct(v).toFixed(1)}%"></i>`).join('');
    const a = entry === null ? 0 : pct(entry), b = now === null ? a : pct(now), bad = stop === null && !p.yours;
    return `<div class="trade ${tone}"><div class="tr-top"><div class="rw-name"><b>${name}</b><span>${sub}</span></div>
        <div class="tr-pnl"><b>${pnl === null ? '—' : `${pnl >= 0 ? '+' : '−'}${usd(Math.abs(pnl), 2)}`}</b><span>${past ? '<span class="neg-v">Past the stop, check your broker</span>' : pnl === null ? 'No live price' : r === null ? '' : `${r >= 0 ? '+' : '−'}${Math.abs(r).toFixed(2)}R`}${act}</span></div></div>
      ${all.length ? `<div class="ab-track" role="img" aria-label="${left}, ${pts.map(x => x[1]).join(', ')}, ${right}, now ${now === null ? 'unknown' : at(now)}">
        ${now === null ? '' : `<span class="ab-top now" style="left:clamp(4ch, ${b.toFixed(1)}%, calc(100% - 6ch))"><b>${at(now)}</b></span>`}
        <div class="ab-rail"><i class="ab-fill" style="left:${Math.min(a, b).toFixed(1)}%;width:${Math.abs(b - a).toFixed(1)}%"></i>${ticks}${now === null ? '' : `<i class="ab-now" style="left:${b.toFixed(1)}%"></i>`}</div>
        <span class="ab-low ${bad ? 'neg-v' : ''}">${left}</span>${pts.slice(0, 1).map(x => `<span class="ab-low mid" style="left:clamp(${ch(left, x[1])}, ${pct(x[0]).toFixed(1)}%, calc(100% - ${ch(right, x[1])}))">${x[1]}</span>`).join('')}<span class="ab-low end">${right}</span></div>` : ''}</div>`;
  }

  // ---- equity chart with axes and hover -------------------------------------------------------
  const SERIES = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)'];
  function niceTicks(lo, hi, count = 4) {
    const span = hi - lo || 1, raw = span / count, mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw);
    const out = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(v);
    return out;
  }
  const compact = v => (v < 0 ? '−' : '') + (Math.abs(v) >= 1000 ? '$' + (Math.abs(v) / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 }) + 'K' : '$' + Math.round(Math.abs(v)));

  function equityChart(id, series, floors = [], options = {}) {
    // series: [{name, points:[[t, value]...]}]; floors: [{label, value}]. Drawn by LChart on a canvas
    // at the screen's real pixel size (sharp at any width), with a crosshair card that follows the mouse.
    series = series.filter(s => s.points && s.points.length > 1).slice(0, 3);
    if (!series.length) return '<div class="empty">Not enough data for a chart.</div>';
    const { bands = [], paths: samples = [] } = options;
    LChart.define(id, { series, floors, options });
    const keys = [...series.map((s, i) => [s.name, SERIES[i], null, i > 0]), ...bands.map(b => [b.label, b.color, b.opacity]),
      ...(samples.length ? [['Sample paths', 'var(--muted)']] : [])];
    const legend = keys.length > 1 ? `<div class="legend">${keys.map(([name, color, opacity, dashed]) => `<span><i style="background:${color}${opacity ? `;height:9px;opacity:${Math.min(.5, opacity * 2.5)}` : ''}${dashed ? ';background:repeating-linear-gradient(90deg,' + color + ' 0 5px,transparent 5px 8px)' : ''}"></i>${esc(name)}</span>`).join('')}</div>` : '';
    const h = (options.height || 280) + (options.axisTitle ? 16 : 0);
    return `<div class="chartwrap">${legend}<div class="lc" data-lchart="${esc(id)}" role="img" aria-label="${esc(options.label || 'Account value over time')}" style="height:${h}px"></div></div>`;
  }
  // ---- cells: small squares, the house style for "how has it been going" ------------------------
  // One square per item. cells: [{ tone: '' | 'on' | 'ok' | 'bad' | 'warn', title }]
  const strip = (cells, label = '') => `<span class="strip" role="img" aria-label="${esc(label)}">${cells.map(c => `<i class="${c.tone || ''}"${c.title ? ` title="${esc(c.title)}"` : ''}></i>`).join('')}</span>`;

  // ---- strategy equity over a fixed window, with drawdowns ------------------------------------
  // Top: profit since the start of the window (line + light fill), the best-so-far line, and every
  // stretch below that best shaded red, with the worst drawdown marked. Bottom strip: the drawdown
  // itself (how far below its best it is at each moment), so losing streaks read at a glance.
  function pnlChart(id, trades, { from, to = Date.now(), width } = {}) {
    const W = Math.round(Math.min(1400, Math.max(300, (width || 494) - 34)));
    const pts = trades.map(t => ({ ...t, t: Date.parse(t.at) })).filter(t => t.t >= from && t.t <= to).sort((a, b) => a.t - b.t);
    let cum = 0, peak = 0;
    const eq = [{ t: from, v: 0, p: 0 }];
    for (const tr of pts) { cum += tr.net; peak = Math.max(peak, cum); eq.push({ t: tr.t, v: cum, p: peak, tr }); }
    eq.push({ t: to, v: cum, p: peak });
    // The drawdown strip only earns its space when there was a drawdown.
    const hasDD = eq.some(e => e.v < e.p);
    const L = 54, R = 74, T = 12, H1 = 150, GAP = hasDD ? 22 : 0, H2 = hasDD ? 58 : 0, B = 24, H = T + H1 + GAP + H2 + B;
    let y0 = Math.min(0, ...eq.map(e => e.v)), y1 = Math.max(0, ...eq.map(e => e.p));
    if (y1 - y0 < 1) { y0 -= 50; y1 += 50; }
    const pad = (y1 - y0) * 0.1; y0 -= pad; y1 += pad;
    const dmin = Math.min(-1, ...eq.map(e => e.v - e.p));
    const sx = x => L + (x - from) / (to - from || 1) * (W - L - R);
    const sy = y => T + (1 - (y - y0) / (y1 - y0)) * H1;
    const dTop = T + H1 + GAP, sd = d => dTop + (d / dmin) * H2;
    const f = v => v.toFixed(1);
    const line = eq.map((e, k) => `${k ? 'L' : 'M'}${f(sx(e.t))},${f(sy(e.v))}`).join('');
    const peakLine = eq.map((e, k) => `${k ? 'L' : 'M'}${f(sx(e.t))},${f(sy(e.p))}`).join('');
    const z = f(sy(0));
    const area = `${line}L${f(sx(to))},${z}L${f(sx(from))},${z}Z`;
    const ddBand = `${peakLine}${eq.slice().reverse().map(e => `L${f(sx(e.t))},${f(sy(e.v))}`).join('')}Z`;
    const ddArea = `M${f(sx(from))},${f(dTop)}${eq.map(e => `L${f(sx(e.t))},${f(sd(e.v - e.p))}`).join('')}L${f(sx(to))},${f(dTop)}Z`;
    // worst drawdown: the deepest point and the best point before it
    let worst = null;
    eq.forEach(e => { if (e.v - e.p < 0 && (!worst || e.v - e.p < worst.v - worst.p)) worst = e; });
    const peakAt = worst ? eq.filter(e => e.t <= worst.t && e.v === worst.p).pop() : null;
    const short = to - from < 3 * 864e5;
    const dt = t => short ? new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric' })
      : new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    const xt = [from, from + (to - from) / 2, to];
    const yt = niceTicks(y0, y1, 3).filter(v => v !== 0);
    const cid = `pc-${String(id).replace(/[^\w-]/g, '')}`;
    const hits = eq.filter(e => e.tr).map(e => {
      const tr = e.tr;
      const tip = `${new Date(e.t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}\n`
        + `${tr.direction > 0 ? 'Long' : 'Short'}: ${usd(tr.net, 2)}${tr.r != null ? ` (${tr.r > 0 ? '+' : ''}${Number(tr.r).toFixed(2)}R)` : ''}${tr.reason ? `, ${tr.reason}` : ''}\n`
        + `Total ${usd(e.v, 2)}${e.v < e.p ? `, ${usd(e.p - e.v, 2)} below its best` : ', at its best'}`;
      return `<circle cx="${f(sx(e.t))}" cy="${f(sy(e.v))}" r="7" class="phit"><title>${esc(tip)}</title></circle>`;
    }).join('');
    const mark = worst && peakAt ? `<line x1="${f(sx(worst.t))}" x2="${f(sx(worst.t))}" y1="${f(sy(worst.p))}" y2="${f(sy(worst.v))}" class="dd-mark"/>
      <circle cx="${f(sx(worst.t))}" cy="${f(sy(worst.v))}" r="3.5" class="dd-dot"/>
      <text x="${f(Math.min(sx(worst.t) + 6, W - R - 4))}" y="${f(Math.min(sy(worst.v) + 14, T + H1 - 4))}" class="dd-label" text-anchor="${sx(worst.t) > W - R - 140 ? 'end' : 'start'}">Worst drop ${usd(worst.v - worst.p)}</text>` : '';
    const svg = `<svg viewBox="0 0 ${W} ${H}" class="pnlchart" role="img" aria-label="Profit over the last 30 days with drawdowns">
      <defs><linearGradient id="${cid}-g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--teal)" stop-opacity=".22"/><stop offset="1" stop-color="var(--teal)" stop-opacity="0"/></linearGradient>
        <clipPath id="${cid}-up"><rect x="0" y="0" width="${W}" height="${z}"/></clipPath></defs>
      ${yt.map(v => `<line x1="${L}" x2="${W - R}" y1="${f(sy(v))}" y2="${f(sy(v))}" class="grid"/><text x="${L - 8}" y="${f(sy(v) + 4)}" text-anchor="end" class="axis-t">${compact(v)}</text>`).join('')}
      <line x1="${L}" x2="${W - R}" y1="${z}" y2="${z}" class="zeroline"/><text x="${L - 8}" y="${f(Number(z) + 4)}" text-anchor="end" class="axis-t">$0</text>
      <path d="${area}" fill="url(#${cid}-g)" clip-path="url(#${cid}-up)"/>
      <path d="${ddBand}" class="dd-band"/>
      <path d="${peakLine}" class="peak-line"/>
      <path d="${line}" class="eq-line ${cum < 0 ? 'down' : ''}"/>
      ${mark}${hits}
      <text x="${W - R + 8}" y="${f(sy(cum) + 4)}" class="pnl-end ${cum >= 0 ? 'up' : 'down'}">${usd(cum)}</text>
      ${hasDD ? `<line x1="${L}" x2="${W - R}" y1="${f(dTop)}" y2="${f(dTop)}" class="zeroline"/>
      <path d="${ddArea}" class="dd-area"/>
      <text x="${L - 8}" y="${f(dTop + H2)}" text-anchor="end" class="axis-t">${compact(dmin)}</text>
      <text x="${W - R + 8}" y="${f(dTop + 12)}" class="axis-t">Drawdown</text>` : ''}
      ${xt.map((t, i) => `<text x="${f(sx(t))}" y="${H - 6}" text-anchor="${['start', 'middle', 'end'][i]}" class="axis-t">${dt(t)}</text>`).join('')}
    </svg>`;
    const legend = `<div class="pnl-legend"><span><i class="k-eq"></i>Profit</span><span><i class="k-peak"></i>Best so far</span>${hasDD ? '<span><i class="k-dd"></i>Drawdown: below its best</span>' : ''}</div>`;
    return legend + svg;
  }
  // Worst drop from a previous best, the current drop and how long the longest dry spell lasted.
  function drawdownStats(trades) {
    let cum = 0, peak = 0, max = 0, peakT = null, longest = 0;
    for (const tr of trades.slice().sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
      const t = Date.parse(tr.at);
      cum += tr.net;
      if (cum >= peak) { if (peakT !== null) longest = Math.max(longest, t - peakT); peak = cum; peakT = t; }
      max = Math.min(max, cum - peak);
    }
    if (peakT !== null && cum < peak) longest = Math.max(longest, Date.now() - peakT);
    return { max, now: cum - peak, longestDays: longest / 864e5 };
  }
  function monteCarloChart(chart) {
    const { steps, paths } = chart;
    const points = fn => steps.map((step, i) => [step.exits, fn(step, i)]);
    const byExit = new Map(steps.map(step => [step.exits, step]));
    const last = steps.at(-1).exits;
    const xTicks = [...new Set(Array.from({ length: 5 }, (_, i) => Math.round(last * i / 4)))];
    return equityChart('optimiser-monte-carlo', [
      { name: 'Median', points: points(s => s.median) },
      { name: 'Observed holdout', points: points(s => s.observed) },
      { name: 'Mean', points: points(s => s.mean) },
    ], [{ label: '', value: 0 }], {
      label: 'Monte Carlo cumulative net profit and loss by realised exit',
      axisTitle: 'Realised exits',
      xTicks, xLabel: exits => exits.toLocaleString(),
      tooltipTitle: exits => `${exits.toLocaleString()} realised exit${exits === 1 ? '' : 's'}`,
      tooltipDetails: exits => {
        const step = byExit.get(exits);
        return [['5th to 95th', `${usd(step.p05, 2)} to ${usd(step.p95, 2)}`], ['Std. deviation', usd(step.sd, 2)]];
      },
      bands: [
        { label: '5th–95th percentile', color: SERIES[0], opacity: .18, lower: points(s => s.p05), upper: points(s => s.p95) },
        { label: 'Mean ±1 standard deviation', color: SERIES[2], opacity: .22,
          lower: points(s => s.mean - s.sd), upper: points(s => s.mean + s.sd) },
      ],
      paths: paths.map(path => points((_, i) => path[i])),
    });
  }
  const CHARTS = {};
  function wireCharts(root = document) {
    root.querySelectorAll('svg.eqchart').forEach(svg => {
      const c = CHARTS[svg.dataset.chart];
      if (!c) return;
      const tip = svg.parentElement.querySelector('.ctip');
      const hit = svg.querySelector('.hit'), xh = svg.querySelector('.xhair');
      const move = ev => {
        const box = svg.getBoundingClientRect();
        const x = (ev.clientX - box.left) / box.width * c.W;
        const t = c.x0 + (x - c.L) / (c.W - c.L - c.R) * (c.x1 - c.x0);
        let html = '';
        let lx = null;
        let step = null;
        c.series.forEach((s, i) => {
          let best = s.points[0];
          for (const p of s.points) if (Math.abs(p[0] - t) < Math.abs(best[0] - t)) best = p;
          lx = c.sx(best[0]);
          step = best[0];
          const dot = svg.querySelector(`.hdot[data-i="${i}"]`);
          dot.setAttribute('cx', lx);
          dot.setAttribute('cy', c.sy(Number(best[1])));
          dot.setAttribute('visibility', 'visible');
          html += `<div class="ctip-row"><span><i style="background:${c.colour ? c.colour(i) : SERIES[i]}"></i>${esc(s.name)}</span><b>${c.options.money === false ? Number(best[1]).toLocaleString() : (Number(best[1]) >= 0 ? '+' : '−') + usd(Math.abs(best[1]), 2).replace(/^[-−]/, '')}</b></div>`;
        });
        const title = c.options.tooltipTitle?.(step) ?? (c.options.xLabel ? c.options.xLabel(step) : new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }));
        html = `<div class="ctip-head">${esc(title)}</div>${html}`;
        const tg = svg.querySelector('.xtag');
        if (tg && c.xlab) {
          const label = c.options.tooltipTitle ? title : c.xlab(step), w = Math.max(60, String(label).length * 6.6 + 14);
          const cx = Math.max(c.L + w / 2, Math.min(c.W - c.R - w / 2, lx));
          tg.querySelector('rect').setAttribute('x', cx - w / 2); tg.querySelector('rect').setAttribute('width', w);
          tg.querySelector('text').setAttribute('x', cx); tg.querySelector('text').textContent = label; tg.setAttribute('visibility', 'visible');
        }
        for (const [label, value] of c.options.tooltipDetails?.(step) || []) html += `<div class="ctip-row"><span>${esc(label)}</span><b>${esc(value)}</b></div>`;
        xh.setAttribute('x1', lx); xh.setAttribute('x2', lx); xh.setAttribute('visibility', 'visible');
        tip.innerHTML = html; tip.hidden = false;
        const left = ev.clientX - box.left;
        tip.style.left = (left + 16 + tip.offsetWidth > box.width - 70 ? left - tip.offsetWidth - 16 : left + 16) + 'px';
      };
      hit.addEventListener('pointermove', move);
      hit.addEventListener('pointerleave', () => { tip.hidden = true; xh.setAttribute('visibility', 'hidden'); svg.querySelector('.xtag')?.setAttribute('visibility', 'hidden'); svg.querySelectorAll('.hdot').forEach(d => d.setAttribute('visibility', 'hidden')); });
    });
  }

  // ---- step list ------------------------------------------------------------------------------
  function steps(list) {
    const done = list.filter(s => s.done).length;
    return `<div class="steps"><div class="steps-bar"><i style="width:${done / list.length * 100}%"></i></div>
      <ol>${list.map((s, i) => `<li class="${s.done ? 'done' : ''}"><span class="num">${s.done ? icon('check', 14) : i + 1}</span>
        <div><b>${esc(s.title)}</b><div class="muted">${esc(s.text)}</div></div>
        ${!s.done && s.action ? `<button class="btn small ${list.findIndex(x => !x.done) === i ? 'primary' : ''}" data-step="${i}">${esc(s.action)}</button>` : ''}</li>`).join('')}</ol></div>`;
  }

  // ---- price chart with trade markers ---------------------------------------------------------
  function priceChart(id, prices, trades) {
    // prices: [[t, close]...]; trades: [{entryAt, entry, exitAt, exit, direction, net}]
    const pts = prices.map(([t, v]) => [Number(t), Number(v)]).filter(p => isFinite(p[1]));
    if (pts.length < 2) return '<div class="empty">Not enough data for a chart.</div>';
    const W = 720, H = 260, L = 64, R = 16, T = 14, B = 30;
    const x0 = pts[0][0], x1 = pts[pts.length - 1][0];
    const shown = trades.filter(t => { const a = Date.parse(t.entryAt); return a >= x0 && a <= x1; }).slice(-300);
    const ys = pts.map(p => p[1]).concat(shown.flatMap(t => [Number(t.entry), Number(t.exit)]).filter(isFinite));
    let y0 = Math.min(...ys), y1 = Math.max(...ys);
    const yp = (y1 - y0) * 0.06 || 1; y0 -= yp; y1 += yp;
    const sx = x => L + (x - x0) / (x1 - x0 || 1) * (W - L - R), sy = y => T + (1 - (y - y0) / (y1 - y0 || 1)) * (H - T - B);
    const yt = niceTicks(y0, y1);
    const days = (x1 - x0) / 864e5;
    const xt = Array.from({ length: 5 }, (_, i) => x0 + (x1 - x0) * i / 4);
    const xlab = t => new Date(t).toLocaleString(undefined, days > 2 ? { month: 'short', day: 'numeric' } : { hour: '2-digit', minute: '2-digit' });
    const line = pts.map((p, k) => `${k ? 'L' : 'M'}${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join('');
    const marks = shown.map(t => {
      const ex = sx(Date.parse(t.entryAt)), ey = sy(Number(t.entry));
      const xx = sx(Date.parse(t.exitAt)), xy = sy(Number(t.exit));
      const long = t.direction > 0, win = Number(t.net) >= 0;
      const tri = long ? `M${ex - 5},${ey + 7}L${ex + 5},${ey + 7}L${ex},${ey - 2}Z` : `M${ex - 5},${ey - 7}L${ex + 5},${ey - 7}L${ex},${ey + 2}Z`;
      const tip = `${long ? 'Long' : 'Short'} ${px(t.entry)} → ${px(t.exit)} (${t.reason || ''}): ${usd(t.net, 2)}`;
      return `<g class="trade-mark"><title>${esc(tip)}</title><line x1="${ex.toFixed(1)}" y1="${ey.toFixed(1)}" x2="${xx.toFixed(1)}" y2="${xy.toFixed(1)}" class="${win ? 'tm-win' : 'tm-loss'}"/>
        <path d="${tri}" class="${long ? 'tm-long' : 'tm-short'}"/><circle cx="${xx.toFixed(1)}" cy="${xy.toFixed(1)}" r="3.5" class="${win ? 'tm-win' : 'tm-loss'}"/></g>`;
    }).join('');
    return `<div class="chartwrap"><div class="legend"><span><i class="tm-long-key"></i>Long entry</span><span><i class="tm-short-key"></i>Short entry</span><span><i class="tm-win-key"></i>Winning exit</span><span><i class="tm-loss-key"></i>Losing exit</span></div>
      <svg viewBox="0 0 ${W} ${H}" class="pxchart" data-chart="${esc(id)}" role="img" aria-label="Price over the test period with ${shown.length} trades marked">
      ${yt.map(v => `<line x1="${L}" x2="${W - R}" y1="${sy(v)}" y2="${sy(v)}" class="grid"/><text x="${L - 8}" y="${sy(v) + 4}" text-anchor="end" class="axis-t">${px(v, v >= 1000 ? 0 : 2)}</text>`).join('')}
      ${xt.map(t => `<text x="${sx(t)}" y="${H - 8}" text-anchor="middle" class="axis-t">${xlab(t)}</text>`).join('')}
      <path d="${line}" fill="none" stroke="var(--text-2)" stroke-width="1.5" stroke-linejoin="round"/>${marks}</svg>
      ${trades.length > shown.length ? `<div class="muted small">Showing ${shown.length} of ${trades.length} trades.</div>` : ''}</div>`;
  }

  return { strip, esc, usd, px, help, icon, meter, tradeLine, equityChart, pnlChart, drawdownStats, monteCarloChart, priceChart, wireCharts, steps, level, health, GLOSSARY };
})();
