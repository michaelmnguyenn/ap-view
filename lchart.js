'use strict';
// Line chart on canvas, drawn at the screen's real pixel size so it stays sharp at any width or zoom.
// Same look as the strategy chart: value axis on the right, the last value in a tag, green above zero and
// red below for profit lines, a dashed crosshair that snaps to the nearest point, and a card that follows
// the mouse. V.equityChart builds the spec; anything with data-lchart is drawn when it appears.
const LChart = (() => {
  const C = { grid: 'rgba(255,255,255,.05)', axis: 'rgba(255,255,255,.10)', text: '#8c8c8c', strong: '#ececef',
    up: '#2ed39a', down: '#f0605a', cross: 'rgba(236,237,239,.4)', tag: '#2a2a2a', zero: 'rgba(255,255,255,.22)', bg: '#0f0f0f' };
  const FONT = '12px Geist, Inter, "Segoe UI", system-ui, sans-serif', MONO = '11px Geist, Inter, "Segoe UI", system-ui, sans-serif';
  const SPECS = {};
  const R = 76, L = 14, T = 14;

  const cssVar = (el, v) => {
    const m = /^var\((--[\w-]+)\)$/.exec(String(v || '').trim());
    return m ? (getComputedStyle(el).getPropertyValue(m[1]).trim() || '#888') : v;
  };
  const money = (v, dp = 0) => (v < 0 ? '−' : v > 0 ? '+' : '') + '$' + Math.abs(v).toLocaleString(undefined, { minimumFractionDigits: dp, maximumFractionDigits: dp });
  const compact = v => { const a = Math.abs(v), s = v < 0 ? '−' : '';
    return a >= 1e6 ? `${s}$${+(a / 1e6).toFixed(1)}M` : a >= 1e3 ? `${s}$${+(a / 1e3).toFixed(a >= 1e4 ? 0 : 1)}K` : `${s}$${Math.round(a)}`; };
  function nice(lo, hi, n) {
    const span = hi - lo || 1, raw = span / n, mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw);
    const out = []; for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(10));
    return out;
  }
  const rr = (ctx, x, y, w, h, r) => { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); };

  function define(id, spec) { SPECS[id] = spec; }

  function mount(el) {
    const spec = SPECS[el.dataset.lchart];
    if (!spec) return;
    el.dataset.mounted = '1';
    el.innerHTML = '<canvas></canvas><div class="lc-tip" hidden></div>';
    const cv = el.firstChild, tip = el.lastChild, ctx = cv.getContext('2d');
    const { series, floors = [], options: o = {} } = spec;
    const isMoney = o.money !== false;
    const fmtV = v => isMoney ? money(v, Math.abs(v) < 100 && v % 1 ? 2 : 0) : Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });
    const xs = series.flatMap(s => s.points.map(p => p[0]));
    const ys = [...series.map(s => s.points), ...(o.paths || []), ...(o.bands || []).flatMap(b => [b.lower, b.upper])]
      .flatMap(ps => ps.map(p => Number(p[1]))).concat(floors.map(f => Number(f.value))).filter(Number.isFinite);
    const x0 = Math.min(...xs), x1 = Math.max(...xs);
    let y0 = Math.min(...ys), y1 = Math.max(...ys);
    const pad = (y1 - y0) * 0.08 || 10; y0 -= pad; y1 += pad;
    const days = (x1 - x0) / 864e5;
    const xlab = o.xLabel || (t => new Date(t).toLocaleString(undefined, days > 2 ? { month: 'short', day: 'numeric' } : { hour: '2-digit', minute: '2-digit' }));
    const titleOf = t => o.tooltipTitle?.(t) ?? (o.xLabel ? o.xLabel(t) : new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }));
    const first = series[0], last = Number(first.points.at(-1)[1]);
    const crosses = isMoney && y0 < 0 && y1 > 0;
    const colour = i => i === 0 && crosses && series.length === 1 ? (last >= 0 ? C.up : C.down) : cssVar(el, ['var(--series-1)', 'var(--series-2)', 'var(--series-3)'][i]);
    let hover = null, geo = null;
    // options.dots: columns of small squares grown from zero (or options.base), the last column lit. One line only.
    const asDots = !!o.dots && series.length === 1 && !(o.bands || []).length && !(o.paths || []).length;
    function drawDots(sx, sy, pw, ph) {
      const S = 5, P = 7, cols = Math.floor((pw + 2) / P), rows = Math.floor((ph + 2) / P), pts = first.points;
      const base = Math.max(T, Math.min(T + ph, sy(o.base ?? (crosses || !isMoney ? 0 : y0 > 0 ? y0 : 0)))), baseRow = Math.max(0, Math.min(rows, Math.round((base - T) / P)));
      let k = 0;
      for (let c = 0; c < cols; c++) {
        const t0 = x0 + (x1 - x0) * c / cols, t1 = x0 + (x1 - x0) * (c + 1) / cols, isLast = c === cols - 1;
        while (k < pts.length - 2 && pts[k + 1][0] < t0) k++;
        // the value furthest from the base inside this column, so a short spike is never lost
        const a = pts[k], b = pts[Math.min(k + 1, pts.length - 1)], f = b[0] > a[0] ? Math.max(0, Math.min(1, (t0 - a[0]) / (b[0] - a[0]))) : 1;
        let y = sy(Number(a[1]) + (Number(b[1]) - Number(a[1])) * f);
        for (let q = k; q < pts.length && pts[q][0] <= t1; q++) if (pts[q][0] >= t0) { const yq = sy(Number(pts[q][1])); if (Math.abs(yq - base) > Math.abs(y - base)) y = yq; }
        if (isLast) y = sy(last);
        const up = y <= base, n = Math.abs(y - base) < 1 ? 0 : Math.max(1, Math.round(Math.abs(y - base) / P)), hot = hover && hover.t >= t0 && hover.t <= t1;
        for (let r = 0; r < rows; r++) {
          const d = up ? baseRow - r : r - baseRow + 1, on = d >= 1 && d <= n;
          ctx.fillStyle = !on ? 'rgba(255,255,255,.04)' : isLast ? (up ? C.up : C.down) : hot ? C.strong : d === n ? 'rgba(255,255,255,.62)' : 'rgba(255,255,255,.26)';
          rr(ctx, L + c * P, T + r * P, S, S, 1); ctx.fill();
        }
      }
    }

    function draw() {
      const W = el.clientWidth, H = el.clientHeight, dpr = (window.devicePixelRatio || 1) * pageZoom();
      if (!W || !H) return;
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); cv.style.width = W + 'px'; cv.style.height = H + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
      const B = o.axisTitle ? 46 : 28, pw = W - L - R, ph = H - T - B;
      const sx = x => L + (x - x0) / (x1 - x0 || 1) * pw, sy = y => T + (1 - (y - y0) / (y1 - y0 || 1)) * ph;
      geo = { W, H, B, pw, ph, sx, sy };
      // grid + value axis
      const yt = nice(y0, y1, Math.max(3, Math.round(ph / 60)));
      const endY = sy(last);
      ctx.font = MONO; ctx.textBaseline = 'middle';
      for (const v of yt) {
        const y = Math.round(sy(v)) + .5;
        if (!asDots) { ctx.strokeStyle = C.grid; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(L, y); ctx.lineTo(L + pw, y); ctx.stroke(); }
        if (Math.abs(y - endY) > 13) { ctx.fillStyle = C.text; ctx.fillText(isMoney ? compact(v) : v.toLocaleString(), L + pw + 10, y); }
      }
      if (!asDots) ctx.strokeStyle = C.axis; else ctx.strokeStyle = 'transparent';
      ctx.beginPath(); ctx.moveTo(L + pw + .5, T); ctx.lineTo(L + pw + .5, T + ph); ctx.moveTo(L, T + ph + .5); ctx.lineTo(L + pw, T + ph + .5); ctx.stroke();
      // time axis
      const steps = Math.max(2, Math.min(7, Math.floor(pw / 130)));
      const xt = o.xTicks || Array.from({ length: steps + 1 }, (_, i) => x0 + (x1 - x0) * i / steps);
      ctx.fillStyle = C.text; ctx.textAlign = 'center'; ctx.font = MONO;
      let lastRight = -1e9;
      for (const t of xt) {
        const label = String(xlab(t)), w = ctx.measureText(label).width, x = Math.max(L + w / 2, Math.min(L + pw - w / 2, sx(t)));
        if (x - w / 2 < lastRight + 10) continue;
        ctx.fillText(label, x, T + ph + 15); lastRight = x + w / 2;
      }
      if (o.axisTitle) { ctx.font = FONT; ctx.fillText(o.axisTitle, L + pw / 2, H - 10); }
      ctx.textAlign = 'left';
      ctx.save(); ctx.beginPath(); ctx.rect(L, T, pw, ph); ctx.clip();
      const path = ps => { ctx.beginPath(); ps.forEach((p, k) => { const x = sx(p[0]), y = sy(Number(p[1])); k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); };
      // bands and sample paths
      for (const b of o.bands || []) {
        ctx.beginPath(); b.upper.forEach((p, k) => k ? ctx.lineTo(sx(p[0]), sy(p[1])) : ctx.moveTo(sx(p[0]), sy(p[1])));
        b.lower.slice().reverse().forEach(p => ctx.lineTo(sx(p[0]), sy(p[1]))); ctx.closePath();
        ctx.globalAlpha = Math.min(.22, (b.opacity || .14) + .04); ctx.fillStyle = cssVar(el, b.color); ctx.fill(); ctx.globalAlpha = 1;
      }
      ctx.strokeStyle = 'rgba(139,144,153,.28)'; ctx.lineWidth = 1;
      for (const ps of o.paths || []) { path(ps); ctx.stroke(); }
      if (asDots) drawDots(sx, sy, pw, ph);
      // fill under the main line
      const zy = Math.max(T, Math.min(T + ph, sy(0)));
      if (!asDots && o.fill !== false) {
      path(first.points); ctx.lineTo(sx(first.points.at(-1)[0]), crosses ? zy : T + ph); ctx.lineTo(sx(first.points[0][0]), crosses ? zy : T + ph); ctx.closePath();
      if (crosses) {
        ctx.save(); ctx.clip();
        let g = ctx.createLinearGradient(0, T, 0, zy); g.addColorStop(0, 'rgba(46,211,154,.30)'); g.addColorStop(1, 'rgba(46,211,154,.04)');
        ctx.fillStyle = g; ctx.fillRect(L, T, pw, zy - T);
        g = ctx.createLinearGradient(0, zy, 0, T + ph); g.addColorStop(0, 'rgba(240,96,90,.04)'); g.addColorStop(1, 'rgba(240,96,90,.30)');
        ctx.fillStyle = g; ctx.fillRect(L, zy, pw, T + ph - zy); ctx.restore();
      } else {
        const g = ctx.createLinearGradient(0, T, 0, T + ph), c0 = colour(0);
        g.addColorStop(0, c0); g.addColorStop(1, 'transparent'); ctx.globalAlpha = .18; ctx.fillStyle = g; ctx.fill(); ctx.globalAlpha = 1;
      }
      }
      // zero and reference lines
      if (y0 < 0 && y1 > 0) { ctx.setLineDash([2, 3]); ctx.strokeStyle = C.zero; ctx.beginPath(); ctx.moveTo(L, Math.round(zy) + .5); ctx.lineTo(L + pw, Math.round(zy) + .5); ctx.stroke(); }
      ctx.setLineDash([3, 3]); ctx.strokeStyle = 'rgba(255,255,255,.3)';
      for (const f of floors) {
        const y = Math.round(sy(f.value)) + .5; ctx.beginPath(); ctx.moveTo(L, y); ctx.lineTo(L + pw, y); ctx.stroke();
        if (f.label && !(f.value === 0 && crosses)) { ctx.fillStyle = C.text; ctx.font = FONT; ctx.textAlign = 'right'; ctx.fillText(f.label, L + pw - 6, y - 9); ctx.textAlign = 'left'; }
      }
      ctx.setLineDash([]);
      // the lines, main one last so it sits on top
      if (!asDots) series.slice().reverse().forEach((s, ri) => {
        const i = series.length - 1 - ri;
        ctx.strokeStyle = colour(i); ctx.lineWidth = i ? 1.6 : 2.2; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        ctx.setLineDash(i ? [6, 4] : []); path(s.points); ctx.stroke(); ctx.setLineDash([]);
      });
      if (o.startMark) {      // where the line begins, in words
        const mx = sx(first.points[0][0]), my = sy(Number(first.points[0][1])), low = my > T + 34;
        ctx.beginPath(); ctx.arc(mx + 5, my, 4.5, 0, 7); ctx.fillStyle = C.strong; ctx.fill();
        ctx.font = FONT; ctx.textAlign = 'left'; ctx.fillStyle = C.strong; ctx.fillText('Start ' + fmtV(Number(first.points[0][1])), mx + 14, low ? my - 14 : my + 16);
      }
      ctx.restore();
      // last value tag
      const tagTxt = fmtV(last); ctx.font = '600 ' + MONO;
      const tw = Math.max(52, ctx.measureText(tagTxt).width + 14), ty = Math.max(T + 9, Math.min(T + ph - 9, endY));
      ctx.fillStyle = colour(0); rr(ctx, L + pw + 3, ty - 10, tw, 20, 4); ctx.fill();
      ctx.fillStyle = crosses ? '#081114' : '#fff'; ctx.fillText(tagTxt, L + pw + 10, ty + .5);
      // hover
      if (hover) {
        const hx = sx(hover.t);
        ctx.setLineDash([4, 4]); ctx.strokeStyle = C.cross; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(Math.round(hx) + .5, T); ctx.lineTo(Math.round(hx) + .5, T + ph); ctx.stroke();
        if (hover.my > T && hover.my < T + ph) { ctx.beginPath(); ctx.moveTo(L, Math.round(hover.my) + .5); ctx.lineTo(L + pw, Math.round(hover.my) + .5); ctx.stroke(); }
        ctx.setLineDash([]);
        hover.vals.forEach(([i, v]) => { ctx.beginPath(); ctx.arc(hx, sy(v), 4.5, 0, 7); ctx.fillStyle = colour(i); ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = C.bg; ctx.stroke(); });
        // tags on both axes
        ctx.font = MONO; const lab = String(xlab(hover.t)), lw = ctx.measureText(lab).width + 14, lx = Math.max(L, Math.min(L + pw - lw, hx - lw / 2));
        ctx.fillStyle = C.tag; rr(ctx, lx, T + ph + 4, lw, 19, 3); ctx.fill(); ctx.fillStyle = C.strong; ctx.fillText(lab, lx + 7, T + ph + 14);
        if (hover.my > T && hover.my < T + ph) {
          const v = y0 + (1 - (hover.my - T) / ph) * (y1 - y0), s = isMoney ? compact(v) : v.toFixed(2), w = ctx.measureText(s).width + 14;
          ctx.fillStyle = C.tag; rr(ctx, L + pw + 3, hover.my - 10, Math.max(w, 52), 20, 3); ctx.fill(); ctx.fillStyle = C.strong; ctx.fillText(s, L + pw + 10, hover.my + .5);
        }
      }
    }

    const at = ev => canvasPoint(cv, ev);
    cv.addEventListener('pointermove', ev => {
      if (!geo) return;
      const { x, y } = at(ev);
      if (x < L || x > L + geo.pw) { cv.dispatchEvent(new Event('pointerleave')); return; }
      const t = x0 + (x - L) / geo.pw * (x1 - x0);
      // snap to the nearest point of any line, then read every line that has data at that point
      let best = null;
      for (const s of series) for (const p of s.points) if (!best || Math.abs(p[0] - t) < Math.abs(best[0] - t)) best = p;
      const tol = (x1 - x0) / geo.pw * 6;      // 6 px either side of a line's ends
      const vals = series.map((s, i) => {
        if (best[0] < s.points[0][0] - tol || best[0] > s.points.at(-1)[0] + tol) return null;
        let b = s.points[0]; for (const p of s.points) if (Math.abs(p[0] - best[0]) < Math.abs(b[0] - best[0])) b = p;
        return [i, Number(b[1])];
      }).filter(Boolean);
      hover = { t: best[0], my: y, vals };
      draw();
      let html = `<div class="ctip-head">${esc(titleOf(best[0]))}</div>`;
      for (const [i, v] of vals) html += `<div class="ctip-row"><span><i style="background:${colour(i)}"></i>${esc(series[i].name)}</span><b class="${isMoney ? (v >= 0 ? 'up' : 'dn') : ''}">${esc(fmtV(v))}</b></div>`;
      for (const [k, v] of o.tooltipDetails?.(best[0]) || []) html += `<div class="ctip-row"><span>${esc(k)}</span><b>${esc(v)}</b></div>`;
      tip.innerHTML = html; tip.hidden = false;
      const hx = geo.sx(best[0]), tw = tip.offsetWidth, th = tip.offsetHeight;
      tip.style.left = (hx + 16 + tw > L + geo.pw ? hx - tw - 16 : hx + 16) + 'px';
      tip.style.top = Math.max(T, Math.min(geo.H - geo.B - th, y - th / 2)) + 'px';
    });
    cv.addEventListener('pointerleave', () => { hover = null; tip.hidden = true; draw(); });
    new ResizeObserver(draw).observe(el);
    document.fonts?.ready.then(draw);
    draw();
  }
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function mountAll(root = document) { for (const el of root.querySelectorAll('[data-lchart]:not([data-mounted])')) mount(el); }
  new MutationObserver(() => { if (document.querySelector('[data-lchart]:not([data-mounted])')) mountAll(); })
    .observe(document.documentElement, { childList: true, subtree: true });
  return { define, mountAll };
})();
