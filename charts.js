// Small hand-made SVG charts with a tap/drag tooltip. No libraries needed.

const NS = 'http://www.w3.org/2000/svg';

function el(name, attrs = {}, parent) {
  const n = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
}

function niceTicks(min, max, count = 4) {
  if (min === max) { min -= 1; max += 1; }
  const span = max - min;
  const step0 = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const norm = step0 / mag;
  const step = (norm >= 5 ? 5 : norm >= 2 ? 2 : norm >= 1 ? 1 : 0.5) * mag;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(+v.toFixed(6));
  return { lo, hi, ticks };
}

/**
 * Line chart.
 * opts = {
 *   series: [{ name, color (CSS var), points: [{ x: Number (ms), y: Number, label? }] }],
 *   yMin?, yMax?, height?, yFmt?(v), xFmt?(x), tipFmt?(point, series),
 *   area?: bool, endLabels?: bool
 * }
 */
export function lineChart(container, opts) {
  container.innerHTML = '';
  container.classList.add('chart');
  const W = Math.max(280, Math.round(container.clientWidth || 320));
  const H = opts.height || 190;
  const pad = { l: 34, r: opts.endLabels ? 66 : 12, t: 14, b: 26 };
  const all = opts.series.flatMap((s) => s.points);
  if (!all.length) return;

  const xs = all.map((p) => p.x);
  let xMin = Math.min(...xs), xMax = Math.max(...xs);
  if (xMin === xMax) { xMin -= 86400000 * 3; xMax += 86400000 * 3; }
  const ys = all.map((p) => p.y);
  const yt = niceTicks(opts.yMin ?? Math.min(...ys), opts.yMax ?? Math.max(...ys), 4);
  const yLo = opts.yMin ?? yt.lo, yHi = opts.yMax ?? yt.hi;
  const ticks = opts.yMin != null ? niceTicks(yLo, yHi, 4).ticks.filter((t) => t >= yLo && t <= yHi) : yt.ticks;

  const sx = (x) => pad.l + ((x - xMin) / (xMax - xMin)) * (W - pad.l - pad.r);
  const sy = (y) => pad.t + (1 - (y - yLo) / (yHi - yLo || 1)) * (H - pad.t - pad.b);
  const yFmt = opts.yFmt || ((v) => String(v));
  const xFmt = opts.xFmt || ((x) => new Date(x).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }));

  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': opts.label || 'Chart' });
  const g = el('g', { class: 'axis' }, svg);
  ticks.forEach((t) => {
    el('line', { class: 'gridline', x1: pad.l, x2: W - pad.r, y1: sy(t), y2: sy(t) }, g);
    const tx = el('text', { x: pad.l - 8, y: sy(t) + 4, 'text-anchor': 'end' }, g);
    tx.textContent = yFmt(t);
  });
  el('line', { class: 'baseline', x1: pad.l, x2: W - pad.r, y1: H - pad.b, y2: H - pad.b }, g);
  // x labels: first, middle, last
  const xl = [xMin, (xMin + xMax) / 2, xMax];
  xl.forEach((x, i) => {
    const t = el('text', { x: sx(x), y: H - 7, 'text-anchor': i === 0 ? 'start' : i === 2 ? 'end' : 'middle' }, g);
    t.textContent = xFmt(x);
  });

  const endLabelYs = [];
  opts.series.forEach((s) => {
    const pts = [...s.points].sort((a, b) => a.x - b.x);
    if (!pts.length) return;
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join('');
    if (opts.area && pts.length > 1) {
      const a = `${d}L${sx(pts.at(-1).x).toFixed(1)},${H - pad.b}L${sx(pts[0].x).toFixed(1)},${H - pad.b}Z`;
      el('path', { d: a, class: 'area', fill: s.color }, svg);
    }
    const path = el('path', { d, class: 'line draw', stroke: s.color }, svg);
    requestAnimationFrame(() => {
      try { path.style.setProperty('--len', Math.ceil(path.getTotalLength())); } catch { path.classList.remove('draw'); }
    });
    if (pts.length <= 40) {
      pts.forEach((p) => el('circle', { cx: sx(p.x), cy: sy(p.y), r: pts.length > 20 ? 3 : 4, class: 'pt', fill: s.color }, svg));
    }
    if (opts.endLabels) {
      let y = sy(pts.at(-1).y) + 4;
      endLabelYs.forEach((o) => { if (Math.abs(o - y) < 14) y = o + (y >= o ? 14 : -14); });
      endLabelYs.push(y);
      const t = el('text', { x: sx(pts.at(-1).x) + 8, y, class: 'end-label' }, svg);
      t.textContent = s.name;
    }
  });

  // Hover / touch layer
  const xh = el('line', { class: 'xhair', y1: pad.t, y2: H - pad.b, x1: -10, x2: -10, opacity: 0 }, svg);
  const hi = el('g', { opacity: 0 }, svg);
  const tip = document.createElement('div');
  tip.className = 'chart-tip';
  container.append(svg, tip);

  const uniqX = [...new Set(all.map((p) => p.x))].sort((a, b) => a - b);
  function show(clientX) {
    const r = svg.getBoundingClientRect();
    const scale = W / r.width;
    const px = (clientX - r.left) * scale;
    let best = uniqX[0];
    for (const x of uniqX) if (Math.abs(sx(x) - px) < Math.abs(sx(best) - px)) best = x;
    const X = sx(best);
    xh.setAttribute('x1', X); xh.setAttribute('x2', X); xh.setAttribute('opacity', 1);
    hi.innerHTML = '';
    const rows = [];
    opts.series.forEach((s) => {
      const p = s.points.find((q) => q.x === best);
      if (!p) return;
      el('circle', { cx: X, cy: sy(p.y), r: 6, fill: s.color, class: 'pt' }, hi);
      rows.push(`<i style="background:${s.color}"></i>${opts.series.length > 1 ? s.name + ': ' : ''}${opts.tipFmt ? opts.tipFmt(p, s) : yFmt(p.y)}`);
    });
    hi.setAttribute('opacity', 1);
    tip.innerHTML = `<div style="opacity:.7;font-weight:500">${xFmt(best)}</div>${rows.join('<br>')}`;
    const left = X / scale;
    tip.style.left = `${Math.min(Math.max(left, 60), r.width - 60)}px`;
    tip.style.top = `-${tip.offsetHeight + 6}px`;
    tip.classList.add('show');
  }
  function hide() { xh.setAttribute('opacity', 0); hi.setAttribute('opacity', 0); tip.classList.remove('show'); }
  svg.addEventListener('pointerdown', (e) => show(e.clientX));
  svg.addEventListener('pointermove', (e) => show(e.clientX));
  svg.addEventListener('pointerleave', hide);
  svg.addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse') setTimeout(hide, 1800); });
}

// Simple data table (accessible alternative to a chart).
export function tableHTML(headers, rows) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return `<details class="table-view"><summary>Show as table</summary><table><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></details>`;
}
