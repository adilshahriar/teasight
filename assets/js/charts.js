/* TeaSight — tiny SVG chart helpers */
(function () {
  'use strict';
  const T = window.TS;

  function smoothPath(pts) {
    if (!pts.length) return '';
    let d = 'M' + pts[0][0].toFixed(1) + ',' + pts[0][1].toFixed(1);
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || pts[i];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[i + 2] || p2;
      const t = 0.18;
      const c1x = p1[0] + (p2[0] - p0[0]) * t;
      const c1y = p1[1] + (p2[1] - p0[1]) * t;
      const c2x = p2[0] - (p3[0] - p1[0]) * t;
      const c2y = p2[1] - (p3[1] - p1[1]) * t;
      d += ' C' + c1x.toFixed(1) + ',' + c1y.toFixed(1) + ' ' + c2x.toFixed(1) + ',' + c2y.toFixed(1) + ' ' + p2[0].toFixed(1) + ',' + p2[1].toFixed(1);
    }
    return d;
  }

  function renderTrend(container, values, activeMonth, onPick) {
    const W = 300, H = 84;
    const padX = 6, padTop = 10, padBot = 16;
    const min = 0.25, max = 1;
    const pts = values.map((v, i) => {
      const x = padX + (i / (values.length - 1)) * (W - padX * 2);
      const t = (v - min) / (max - min);
      const y = padTop + (1 - t) * (H - padTop - padBot);
      return [x, y, v, i];
    });

    const line = smoothPath(pts);
    const area = line + ' L' + pts[pts.length - 1][0].toFixed(1) + ',' + (H - padBot) +
      ' L' + pts[0][0].toFixed(1) + ',' + (H - padBot) + ' Z';

    let ticks = '';
    T.MONTHS.forEach((m, i) => {
      if (i % 2 !== 0) return;
      const x = padX + (i / (values.length - 1)) * (W - padX * 2);
      ticks += '<text x="' + x.toFixed(1) + '" y="' + (H - 2) + '" fill="' + (i === activeMonth ? '#bffd9c' : '#5c736b') +
        '" font-size="7.5" font-family="Inter, sans-serif" text-anchor="middle">' + m + '</text>';
    });

    let dots = '';
    pts.forEach((p) => {
      const active = p[3] === activeMonth;
      dots += '<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="' + (active ? 3.2 : 1.7) +
        '" fill="' + (active ? '#93fb58' : 'rgba(8,26,19,.9)') + '" stroke="' + (active ? '#eaffdd' : 'rgba(147,251,88,.7)') +
        '" stroke-width="' + (active ? 1.4 : 1) + '"/>';
      if (active) {
        dots += '<line x1="' + p[0].toFixed(1) + '" y1="' + (padTop - 6) + '" x2="' + p[0].toFixed(1) +
          '" y2="' + (H - padBot) + '" stroke="rgba(147,251,88,.35)" stroke-width="1" stroke-dasharray="2 3"/>';
        dots += '<text x="' + p[0].toFixed(1) + '" y="' + (padTop - 8) + '" fill="#bffd9c" font-size="7.5" font-weight="600" text-anchor="middle" font-family="Inter, sans-serif">' +
          p[2].toFixed(2) + '</text>';
      }
    });

    // click targets
    let hit = '';
    pts.forEach((p, i) => {
      const x = padX + (i / (values.length - 1)) * (W - padX * 2);
      const slot = (W - padX * 2) / (values.length - 1);
      hit += '<rect data-month="' + i + '" x="' + (x - slot / 2).toFixed(1) + '" y="0" width="' + slot.toFixed(1) +
        '" height="' + H + '" fill="transparent" style="cursor:pointer"/>';
    });

    container.innerHTML =
      '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="Canopy vigour trend">' +
        '<defs><linearGradient id="trendFill" x1="0" y1="0" x2="0" y2="1">' +
          '<stop offset="0%" stop-color="rgba(147,251,88,.30)"/>' +
          '<stop offset="100%" stop-color="rgba(147,251,88,0)"/>' +
        '</linearGradient></defs>' +
        '<path d="' + area + '" fill="url(#trendFill)"/>' +
        '<path d="' + line + '" fill="none" stroke="#93fb58" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>' +
        ticks + dots + hit +
      '</svg>';

    if (onPick) {
      container.querySelectorAll('rect[data-month]').forEach((el) => {
        el.addEventListener('click', () => onPick(parseInt(el.getAttribute('data-month'), 10)));
      });
    }
  }

  function renderSparkline(values, color) {
    const W = 100, H = 26;
    const min = Math.min.apply(null, values), max = Math.max.apply(null, values);
    const span = max - min || 1;
    const pts = values.map((v, i) => [i / (values.length - 1) * W, H - 3 - ((v - min) / span) * (H - 6)]);
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" style="width:100%;height:100%">' +
      '<path d="' + smoothPath(pts) + '" fill="none" stroke="' + (color || '#93fb58') + '" stroke-width="1.4" stroke-linecap="round"/></svg>';
  }

  window.Charts = { renderTrend: renderTrend, renderSparkline: renderSparkline };
})();
