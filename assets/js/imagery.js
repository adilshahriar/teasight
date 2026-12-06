/* =========================================================================
   TeaSight — synthetic multispectral scene builder
   Builds a 10 m/px "Sentinel-2 style" mosaic of the Sylhet tea cluster and a
   25 cm/px drone orthomosaic for the scanned block. Every index value shown in
   the UI is computed from the rendered RGB pixels, so the overlays, legends and
   per-field statistics are internally consistent.

   Swap the two `generate*` functions for real GeoTIFF/tile reads when you are
   ready to go live — the rest of the app only needs { canvas, mask, bounds, gsd }.
   ========================================================================= */
(function () {
  'use strict';

  const T = window.TS;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (t) => t * t * (3 - 2 * t);

  /* ------------------------------------------------------------------ noise */
  function hash(x, y, seed) {
    let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 69069);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967295;
  }

  function valueNoise(x, y, seed) {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const u = smooth(xf), v = smooth(yf);
    const a = hash(xi, yi, seed);
    const b = hash(xi + 1, yi, seed);
    const c = hash(xi, yi + 1, seed);
    const d = hash(xi + 1, yi + 1, seed);
    return lerp(lerp(a, b, u), lerp(c, d, u), v);
  }

  function fbm(x, y, seed, oct) {
    let sum = 0, amp = 0.5, norm = 0, fx = x, fy = y;
    for (let i = 0; i < oct; i++) {
      sum += valueNoise(fx, fy, seed + i * 17) * amp;
      norm += amp;
      fx *= 2.02; fy *= 2.02; amp *= 0.5;
    }
    return sum / norm;
  }

  function grid(gw, gh, fn) {
    const d = new Float32Array(gw * gh);
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) d[y * gw + x] = fn(x / gw, y / gh);
    }
    return { d, gw, gh };
  }

  function gridAt(g, u, v) {
    const x = clamp(u, 0, 0.9999) * g.gw - 0.5;
    const y = clamp(v, 0, 0.9999) * g.gh - 0.5;
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const x1 = clamp(x0 + 1, 0, g.gw - 1), y1 = clamp(y0 + 1, 0, g.gh - 1);
    const fx = x - x0, fy = y - y0;
    const a = g.d[y0 * g.gw + x0], b = g.d[y0 * g.gw + x1];
    const c = g.d[y1 * g.gw + x0], e = g.d[y1 * g.gw + x1];
    return lerp(lerp(a, b, fx), lerp(c, e, fx), fy);
  }

  /* --------------------------------------------------------------- palette */
  const TEA = (v) => [
    Math.round(132 - 54 * v),
    Math.round(106 + 48 * v),
    Math.round(64 + 8 * (1 - v)),
  ];

  function teaColor(field, month, jitter) {
    const v = clamp(field.base * (T.SEASON[month] || 1) * jitter, 0.1, 1.05);
    return TEA(v);
  }

  function ramp(v) {
    v = clamp(v, 0, 1);
    const stops = T.COLORMAP;
    for (let i = 1; i < stops.length; i++) {
      if (v <= stops[i][0]) {
        const a = stops[i - 1], b = stops[i];
        const t = (v - a[0]) / (b[0] - a[0] || 1);
        return [
          Math.round(lerp(a[1][0], b[1][0], t)),
          Math.round(lerp(a[1][1], b[1][1], t)),
          Math.round(lerp(a[1][2], b[1][2], t)),
        ];
      }
    }
    return stops[stops.length - 1][1].slice();
  }

  /* ---------------------------------------------------------- projections */
  function projector(scene) {
    const s = 1 / scene.gsd;
    return {
      s,
      px: (x) => (x - scene.left) * s,
      py: (y) => (scene.top - y) * s,
      len: (m) => Math.max(0.55, m * s),
    };
  }

  function polyPath(ctx, poly, p) {
    ctx.beginPath();
    for (let i = 0; i < poly.length; i++) {
      const x = p.px(poly[i][0]), y = p.py(poly[i][1]);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }

  function polyBBox(poly, p) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    poly.forEach((pt) => {
      const x = p.px(pt[0]), y = p.py(pt[1]);
      x0 = Math.min(x0, x); y0 = Math.min(y0, y);
      x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    });
    return { x0, y0, x1, y1 };
  }

  function pointInPoly(px, py, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
      if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  /* ============================================================ LANDSCAPE */
  // Shared geometry so the 10 m scene and the drone scene agree.
  const GEO = {
    stream: [[-3600, 2000], [-2900, 1700], [-2380, 1480], [-1900, 1180], [-1620, 800], [-1420, 480], [-1330, 140], [-1380, -260], [-1240, -680], [-1300, -1180], [-1120, -1800], [-1200, -2700]],
    tributary: [[862, 720], [840, 520], [812, 330], [836, 120], [806, -80], [828, -330], [860, -560]],
    drain: [[-18, 320], [16, 150], [-4, 30], [-26, -60]],
    road: [[200, 720], [-260, 640], [-640, 560], [-720, 380], [-690, 40], [-720, -340], [-660, -720], [-780, -1200], [-700, -1800]],
    highway: [[-3600, 1080], [-2900, 1010], [-2280, 960], [-1680, 980], [-1120, 900], [-560, 840], [-80, 770], [460, 760], [1020, 830], [1580, 790], [2140, 860], [2760, 820], [3400, 900]],
    highway2: [[-3600, -1500], [-2800, -1420], [-2100, -1470], [-1500, -1380], [-880, -1420], [-240, -1360], [380, -1420], [1020, -1360], [1700, -1430], [2400, -1360], [3400, -1440]],
    track: [[30, -14], [130, -46], [300, -84], [472, 16], [506, 240], [340, 362], [78, 296], [30, -14]],
    pathA: [[96, 262], [210, 210], [330, 246], [440, 210]],
    pathB: [[180, -16], [240, 110], [268, 240]],
    pond: { x: -18, y: -22, rx: 27, ry: 16, rot: -0.28 },
    pond2: { x: 1500, y: -900, rx: 210, ry: 130, rot: 0.2 },
    pond3: { x: -1900, y: 760, rx: 150, ry: 90, rot: 0.4 },
    hut: { x: 514, y: 326, w: 14, h: 9, rot: -0.25 },
    factory: { x: -690, y: -700, w: 62, h: 22, rot: 0.12 },
    office: { x: -640, y: -660, w: 16, h: 11, rot: 0.12 },
    nursery: [[-760, 470], [-520, 430], [-470, 560], [-720, 610]],
  };

  const VILLAGES = [
    { x: 1300, y: -620, n: 26, seed: 11 },
    { x: -1750, y: 380, n: 18, seed: 23 },
    { x: 980, y: 1180, n: 22, seed: 31 },
    { x: -1150, y: -1150, n: 14, seed: 47 },
    { x: 1980, y: 320, n: 16, seed: 59 },
    { x: -2300, y: 1200, n: 20, seed: 71 },
    { x: 460, y: -1780, n: 13, seed: 83 },
  ];

  const TEA_PARCELS = [
    [-980, 120, 300, 210, -0.12], [-820, -380, 260, 180, 0.26], [720, 540, 330, 220, 0.18],
    [980, -120, 280, 190, -0.3], [-300, 760, 300, 180, 0.06], [1080, 720, 260, 170, 0.34],
    [-1250, -520, 240, 160, -0.2], [-120, -760, 300, 200, 0.12], [1720, -520, 260, 180, -0.14],
    [560, -880, 280, 190, 0.22], [-1560, 780, 250, 160, 0.1], [1360, -1080, 240, 160, 0.3],
    [-2200, 300, 320, 220, 0.08], [1900, 900, 300, 200, -0.18], [-600, 1500, 340, 230, 0.14],
    [1500, 1600, 280, 190, 0.24], [-2000, -1000, 280, 200, -0.26], [800, -1500, 300, 200, 0.16],
    [-2800, -300, 300, 210, 0.2], [2400, -300, 280, 190, -0.1],
  ];

  function strokeLine(ctx, pts, p, widthM, color, dash) {
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const x = p.px(pts[i][0]), y = p.py(pts[i][1]);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = p.len(widthM);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (dash) ctx.setLineDash(dash.map(p.len)); else ctx.setLineDash([]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  function drawWater(ctx, w, p, deep, shallow, bank) {
    ctx.save();
    ctx.translate(p.px(w.x), p.py(w.y));
    ctx.rotate(w.rot || 0);
    const rx = w.rx * p.s, ry = w.ry * p.s;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx * 1.18, ry * 1.18, 0, 0, Math.PI * 2);
    ctx.fillStyle = bank;
    ctx.globalAlpha = 0.55;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    const g = ctx.createLinearGradient(-rx, -ry, rx, ry);
    g.addColorStop(0, deep);
    g.addColorStop(1, shallow);
    ctx.fillStyle = g;
    ctx.fill();
    // glint
    ctx.beginPath();
    ctx.ellipse(-rx * 0.25, -ry * 0.35, rx * 0.42, ry * 0.24, -0.2, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(180, 226, 220, 0.16)';
    ctx.fill();
    ctx.restore();
  }

  function drawShed(ctx, b, p, roof, roofLight) {
    ctx.save();
    ctx.translate(p.px(b.x), p.py(b.y));
    ctx.rotate(b.rot || 0);
    const w = b.w * p.s, h = b.h * p.s;
    ctx.fillStyle = 'rgba(0,0,0,0.32)';
    ctx.fillRect(-w / 2 + p.len(2.2), -h / 2 + p.len(2.6), w, h);
    ctx.fillStyle = roof;
    ctx.fillRect(-w / 2, -h / 2, w, h);
    const g = ctx.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2);
    g.addColorStop(0, roofLight);
    g.addColorStop(1, 'rgba(0,0,0,0.22)');
    ctx.fillStyle = g;
    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.strokeStyle = 'rgba(0,0,0,0.18)';
    ctx.lineWidth = Math.max(1, p.len(0.4));
    ctx.beginPath();
    ctx.moveTo(0, -h / 2); ctx.lineTo(0, h / 2);
    ctx.stroke();
    ctx.restore();
  }

  function drawVillage(ctx, v, p) {
    const r = T.rng(v.seed);
    for (let i = 0; i < v.n; i++) {
      const a = r() * Math.PI * 2;
      const d = Math.sqrt(r()) * 90;
      const x = v.x + Math.cos(a) * d * 1.3;
      const y = v.y + Math.sin(a) * d;
      const w = 6 + r() * 7, h = 4 + r() * 5;
      const rot = r() * 0.8 - 0.4;
      ctx.save();
      ctx.translate(p.px(x), p.py(y));
      ctx.rotate(rot);
      ctx.fillStyle = 'rgba(20, 30, 22, 0.35)';
      ctx.fillRect(-w * p.s / 2 + p.len(1.6), -h * p.s / 2 + p.len(2), w * p.s, h * p.s);
      const tone = 92 + r() * 46;
      ctx.fillStyle = `rgb(${tone | 0}, ${(tone * 0.93) | 0}, ${(tone * 0.8) | 0})`;
      ctx.fillRect(-w * p.s / 2, -h * p.s / 2, w * p.s, h * p.s);
      ctx.restore();
    }
  }

  function drawTree(ctx, x, y, radiusM, p, rnd) {
    const cx = p.px(x), cy = p.py(y);
    const r = radiusM * p.s;
    // shadow
    ctx.beginPath();
    ctx.ellipse(cx + r * 0.5, cy + r * 0.62, r * 1.02, r * 0.72, 0.5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(8, 20, 12, 0.42)';
    ctx.fill();
    // canopy
    const g = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.15, cx, cy, r);
    g.addColorStop(0, `rgb(${68 + rnd * 24 | 0}, ${108 + rnd * 30 | 0}, ${58 + rnd * 18 | 0})`);
    g.addColorStop(0.62, `rgb(${38 + rnd * 18 | 0}, ${76 + rnd * 22 | 0}, ${40 + rnd * 12 | 0})`);
    g.addColorStop(1, `rgb(${22 + rnd * 10 | 0}, ${50 + rnd * 14 | 0}, ${28 + rnd * 8 | 0})`);
    ctx.beginPath();
    // irregular canopy silhouette
    for (let k = 0; k < 9; k++) {
      const a = (k / 9) * Math.PI * 2;
      const rr = r * (0.82 + valueNoise(Math.cos(a) * 2.4 + x * 0.3, Math.sin(a) * 2.4 + y * 0.3, 91) * 0.36);
      const px = cx + Math.cos(a) * rr, py = cy + Math.sin(a) * rr * 0.88;
      if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = g;
    ctx.fill();
    // highlight clumps
    for (let k = 0; k < 3; k++) {
      const a = rnd * Math.PI * 2, d = rnd * r * 0.5;
      ctx.beginPath();
      ctx.arc(cx + Math.cos(a) * d - r * 0.12, cy + Math.sin(a) * d - r * 0.16, r * (0.22 + rnd * 0.2), 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${116 + rnd * 30 | 0}, ${158 + rnd * 26 | 0}, ${92 + rnd * 18 | 0}, 0.30)`;
      ctx.fill();
    }
  }

  /* ===================================================== SATELLITE SCENE */
  function generateSatellite(month) {
    const S = T.SATELLITE;
    const W = S.width, H = S.height;
    const scene = { left: S.left, top: S.top, gsd: S.gsd, width: W, height: H };
    const p = projector(scene);

    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d', { willReadFrequently: true });

    /* ---- base landscape, per pixel at 10 m ---- */
    const terrain = grid(72, 54, (u, v) => {
      const n = fbm(u * 5.2, v * 5.2, 7, 4);
      const ridge = Math.sin(u * 5.6 + v * 2.4) * 0.06;
      return clamp(n * 0.85 + ridge + 0.12, 0, 1);
    });
    const moisture = grid(56, 42, (u, v) => fbm(u * 7.5 + 3, v * 7.5 + 9, 23, 4));
    const forest = grid(96, 72, (u, v) => fbm(u * 9 + 11, v * 9 + 4, 41, 4));
    const soil = grid(64, 48, (u, v) => fbm(u * 12 + 4, v * 12 + 2, 61, 3));

    const img = ctx.createImageData(W, H);
    const d = img.data;
    for (let y = 0; y < H; y++) {
      const v = y / H;
      for (let x = 0; x < W; x++) {
        const u = x / W;
        const t = gridAt(terrain, u, v);
        const m = gridAt(moisture, u, v);
        const f = gridAt(forest, u, v);
        const sN = gridAt(soil, u, v);
        const i4 = (y * W + x) * 4;

        let r, g, b;

        if (t < 0.235 + m * 0.03) {
          // lowland / wetland water
          const deep = clamp((0.235 - t) * 8, 0, 1);
          r = lerp(48, 24, deep); g = lerp(78, 46, deep); b = lerp(76, 52, deep);
        } else if (f > 0.60 && t > 0.34) {
          // forest / shade
          const k = clamp((f - 0.6) * 3.4, 0, 1);
          r = lerp(60, 30, k) + sN * 14;
          g = lerp(88, 52, k) + sN * 18;
          b = lerp(54, 32, k) + sN * 10;
        } else if (sN > 0.72 && t > 0.42) {
          // exposed soil / new clearings
          r = 138 + sN * 26; g = 112 + sN * 22; b = 78 + sN * 16;
          r = lerp(r, 152, m * 0.4); g = lerp(g, 128, m * 0.4);
        } else {
          // mixed grass, paddy, scrub
          const dry = clamp((0.5 - m) * 2.1, 0, 1);
          r = lerp(76, 116, dry) + sN * 18;
          g = lerp(104, 112, dry) + sN * 20;
          b = lerp(62, 74, dry) + sN * 12;
          // tea-belt tint
          if (t > 0.3 && t < 0.44 && m > 0.42) {
            r = lerp(r, 82, 0.35); g = lerp(g, 118, 0.45); b = lerp(b, 66, 0.3);
          }
        }

        // hillshade from terrain gradient
        const eE = gridAt(terrain, u + 1 / 72, v);
        const eN = gridAt(terrain, u, v - 1 / 54);
        const shade = clamp(0.95 + (t - eE) * 5.2 + (t - eN) * 3.6, 0.8, 1.14);
        const grain = (hash(x, y, 5) - 0.5) * 9;

        d[i4] = clamp(r * shade + grain, 0, 255);
        d[i4 + 1] = clamp(g * shade + grain, 0, 255);
        d[i4 + 2] = clamp(b * shade + grain, 0, 255);
        d[i4 + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    /* ---- satellite-scale tea parcels for context ---- */
    TEA_PARCELS.forEach((t, i) => {
      const [cx, cy, w, h, rot] = t;
      ctx.save();
      ctx.translate(p.px(cx), p.py(cy));
      ctx.rotate(rot);
      const pw = w * p.s, ph = h * p.s;
      const c = teaColor({ base: 0.55 + (i % 4) * 0.11 }, month, 1);
      ctx.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`;
      ctx.globalAlpha = 0.82;
      ctx.fillRect(-pw / 2, -ph / 2, pw, ph);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = 'rgba(24, 44, 26, 0.55)';
      ctx.lineWidth = 1;
      ctx.strokeRect(-pw / 2, -ph / 2, pw, ph);
      // planted rows at 10 m resolution read as a faint texture
      ctx.strokeStyle = 'rgba(20, 40, 20, 0.10)';
      for (let yy = -ph / 2; yy < ph / 2; yy += 3) {
        ctx.beginPath(); ctx.moveTo(-pw / 2, yy); ctx.lineTo(pw / 2, yy); ctx.stroke();
      }
      ctx.restore();
    });

    /* ---- the six managed blocks ---- */
    T.FIELDS.forEach((field) => {
      const rnd = T.rng(1200 + field.id.charCodeAt(0) * 7);
      polyPath(ctx, field.poly, p);
      const bb = polyBBox(field.poly, p);
      ctx.save();
      ctx.clip();

      const c = teaColor(field, month, 0.96 + rnd() * 0.08);
      ctx.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`;
      ctx.fillRect(bb.x0, bb.y0, bb.x1 - bb.x0 + 1, bb.y1 - bb.y0 + 1);

      // tonal variation + stress pockets (kept gentle at 10 m so field
      // aggregates still follow the block's true canopy signal)
      const blobs = 2 + ((field.base < 0.7) ? 3 : 1);
      for (let k = 0; k < blobs; k++) {
        const bx = lerp(bb.x0, bb.x1, 0.15 + rnd() * 0.7);
        const by = lerp(bb.y0, bb.y1, 0.15 + rnd() * 0.7);
        const rad = (4 + rnd() * 13);
        const grd = ctx.createRadialGradient(bx, by, 1, bx, by, rad);
        const stressed = field.base < 0.78 || rnd() > 0.72;
        grd.addColorStop(0, stressed ? 'rgba(190, 164, 96, 0.20)' : 'rgba(120, 168, 88, 0.13)');
        grd.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grd;
        ctx.beginPath(); ctx.arc(bx, by, rad, 0, Math.PI * 2); ctx.fill();
      }

      // faint planted-row texture (best effort at this resolution)
      ctx.globalAlpha = 0.35;
      ctx.strokeStyle = 'rgba(18, 36, 20, 0.07)';
      ctx.lineWidth = 1;
      for (let yy = bb.y0; yy < bb.y1; yy += 3.2) {
        ctx.beginPath(); ctx.moveTo(bb.x0, yy); ctx.lineTo(bb.x1, yy + 1.6); ctx.stroke();
      }
      ctx.globalAlpha = 1;

      // shade trees
      const trees = Math.round(field.areaHa * 1.2);
      for (let k = 0; k < trees; k++) {
        const tx = lerp(bb.x0, bb.x1, rnd());
        const ty = lerp(bb.y0, bb.y1, rnd());
        ctx.beginPath();
        ctx.arc(tx, ty, 0.7 + rnd() * 0.9, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(28, 52, 30, 0.35)';
        ctx.fill();
      }
      ctx.restore();

      // hedge boundary
      polyPath(ctx, field.poly, p);
      ctx.strokeStyle = 'rgba(26, 46, 28, 0.62)';
      ctx.lineWidth = Math.max(1, p.len(5));
      ctx.stroke();
    });

    /* ---- shared landscape features ---- */
    strokeLine(ctx, GEO.highway, p, 15, 'rgba(164, 150, 126, 0.85)');
    strokeLine(ctx, GEO.highway, p, 9, 'rgba(184, 172, 148, 0.55)');
    strokeLine(ctx, GEO.highway2, p, 11, 'rgba(150, 138, 114, 0.7)');
    strokeLine(ctx, GEO.road, p, 8, 'rgba(158, 146, 120, 0.9)');
    strokeLine(ctx, GEO.track, p, 3.4, 'rgba(166, 150, 118, 0.9)');
    strokeLine(ctx, GEO.pathA, p, 2.2, 'rgba(172, 156, 124, 0.55)');
    strokeLine(ctx, GEO.pathB, p, 2.0, 'rgba(172, 156, 124, 0.5)');

    strokeLine(ctx, GEO.stream, p, 54, 'rgba(46, 74, 68, 0.7)');
    strokeLine(ctx, GEO.stream, p, 38, 'rgb(30, 62, 64)');
    strokeLine(ctx, GEO.stream, p, 18, 'rgba(48, 92, 96, 0.55)');
    strokeLine(ctx, GEO.tributary, p, 6, 'rgb(32, 64, 64)');
    strokeLine(ctx, GEO.drain, p, 2.6, 'rgba(46, 82, 76, 0.6)');

    drawWater(ctx, GEO.pond, p, '#173b3c', '#235253', 'rgba(96, 112, 78, 0.5)');
    drawWater(ctx, GEO.pond2, p, '#16383c', '#24545a', 'rgba(112, 116, 84, 0.45)');
    drawWater(ctx, GEO.pond3, p, '#173a3c', '#245254', 'rgba(112, 116, 84, 0.45)');

    drawShed(ctx, GEO.factory, p, 'rgb(146, 134, 114)', 'rgb(178, 166, 144)');
    drawShed(ctx, GEO.office, p, 'rgb(150, 140, 122)', 'rgb(182, 172, 152)');
    drawShed(ctx, GEO.hut, p, 'rgb(122, 106, 82)', 'rgb(158, 140, 110)');

    VILLAGES.forEach((v) => drawVillage(ctx, v, p));

    // nursery rows
    ctx.save();
    polyPath(ctx, GEO.nursery, p);
    ctx.clip();
    ctx.fillStyle = 'rgba(104, 92, 64, 0.55)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(22, 44, 22, 0.5)';
    for (let yy = 0; yy < H; yy += 2) {
      ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(W, yy + 3); ctx.stroke();
    }
    ctx.restore();

    /* ---- final grade: slight desaturation + vignette + grain ---- */
    const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.2, W / 2, H / 2, Math.max(W, H) * 0.72);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(4, 12, 9, 0.42)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);

    return { canvas: cv, mask: buildMask(scene), left: S.left, top: S.top, gsd: S.gsd, width: W, height: H, label: 'sat' };
  }

  /* ========================================================= DRONE SCENE */
  function generateDrone(month) {
    const D = T.DRONE;
    const W = D.width, H = D.height;
    const scene = { left: D.left, top: D.top, gsd: D.gsd, width: W, height: H };
    const p = projector(scene);
    const rnd = T.rng(4242 + month * 13);

    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d', { willReadFrequently: true });

    /* ---------- ground base (coarse pass, then upscale) ---------- */
    const gw = 208, gh = 156;
    const terrain = grid(gw, gh, (u, v) => {
      const n = fbm(u * 4.4 + 5, v * 4.4 + 1, 17, 4);
      return clamp(0.3 + n * 0.7, 0, 1);
    });
    const moisture = grid(104, 78, (u, v) => fbm(u * 6 + 2, v * 6 + 7, 29, 4));

    const base = document.createElement('canvas');
    base.width = gw; base.height = gh;
    const bctx = base.getContext('2d');
    const bimg = bctx.createImageData(gw, gh);
    const bd = bimg.data;
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const u = x / gw, v = y / gh;
        const t = gridAt(terrain, u, v);
        const m = gridAt(moisture, u, v);
        const i4 = (y * gw + x) * 4;
        const dry = clamp((0.55 - m) * 2.2, 0, 1);
        let r = lerp(84, 124, dry), g = lerp(112, 118, dry), b = lerp(62, 74, dry);
        const k = (hash(x, y, 3) - 0.5) * 22;
        const shade = 0.9 + (t - 0.4) * 0.5;
        bd[i4] = clamp((r + k) * shade, 0, 255);
        bd[i4 + 1] = clamp((g + k) * shade, 0, 255);
        bd[i4 + 2] = clamp((b + k * 0.7) * shade, 0, 255);
        bd[i4 + 3] = 255;
      }
    }
    bctx.putImageData(bimg, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(base, 0, 0, W, H);

    /* ---------- large tonal patches on the ground ---------- */
    for (let i = 0; i < 46; i++) {
      const x = rnd() * W, y = rnd() * H, r = 40 + rnd() * 210;
      const g2 = ctx.createRadialGradient(x, y, 1, x, y, r);
      const warm = rnd() > 0.6;
      g2.addColorStop(0, warm ? 'rgba(158, 138, 92, 0.13)' : 'rgba(92, 132, 66, 0.16)');
      g2.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g2;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }

    /* ---------- tea blocks ---------- */
    T.FIELDS.forEach((field) => {
      const bb = polyBBox(field.poly, p);
      if (bb.x1 < -40 || bb.x0 > W + 40 || bb.y1 < -40 || bb.y0 > H + 40) return;
      paintDroneTea(ctx, field, month, p, rnd, W, H);
    });

    /* ---------- water, tracks, buildings ---------- */
    drawWater(ctx, GEO.pond, p, '#123739', '#1d5152', 'rgba(104, 120, 82, 0.55)');
    strokeLine(ctx, GEO.drain, p, 1.6, 'rgba(34, 72, 70, 0.85)');
    strokeLine(ctx, GEO.drain, p, 0.7, 'rgba(96, 148, 140, 0.5)');

    strokeLine(ctx, GEO.track, p, 3.2, 'rgb(172, 154, 118)');
    strokeLine(ctx, GEO.track, p, 2.5, 'rgb(186, 168, 134)');
    strokeLine(ctx, GEO.track, p, 0.9, 'rgba(148, 132, 104, 0.65)', [2.2, 2.6]);
    strokeLine(ctx, GEO.pathA, p, 1.5, 'rgb(168, 152, 120)');
    strokeLine(ctx, GEO.pathB, p, 1.3, 'rgb(168, 152, 120)');

    drawShed(ctx, GEO.hut, p, 'rgb(126, 110, 86)', 'rgb(164, 146, 116)');

    /* ---------- shade trees around and inside the block ---------- */
    const treeRnd = T.rng(731);
    const fieldA = T.fieldById('A');
    for (let i = 0; i < 70; i++) {
      const x = D.left + treeRnd() * (D.width * D.gsd);
      const y = D.top - treeRnd() * (D.height * D.gsd);
      const inField = pointInPoly(x, y, fieldA.poly);
      // sparse shade trees inside the tea block, denser along the margins
      if (inField && treeRnd() > 0.4) continue;
      if (!inField && treeRnd() > 0.5) continue;
      const radius = 2.2 + treeRnd() * 2.6;
      drawTree(ctx, x, y, radius, p, treeRnd());
    }

    /* ---------- hedge boundaries and field tracks ---------- */
    T.FIELDS.forEach((field) => {
      const bb = polyBBox(field.poly, p);
      if (bb.x1 < 0 || bb.x0 > W || bb.y1 < 0 || bb.y0 > H) return;
      polyPath(ctx, field.poly, p);
      ctx.strokeStyle = 'rgba(24, 46, 26, 0.9)';
      ctx.lineWidth = p.len(2.1);
      ctx.stroke();
      polyPath(ctx, field.poly, p);
      ctx.strokeStyle = 'rgba(64, 96, 52, 0.6)';
      ctx.lineWidth = p.len(0.8);
      ctx.stroke();
    });

    /* ---------- bare soil specks, weeds, small shadows ---------- */
    for (let i = 0; i < 140; i++) {
      const x = rnd() * W, y = rnd() * H;
      const r = 1.4 + rnd() * 7;
      ctx.fillStyle = rnd() > 0.55 ? 'rgba(150, 128, 88, 0.18)' : 'rgba(46, 74, 40, 0.16)';
      ctx.beginPath();
      ctx.ellipse(x, y, r, r * (0.4 + rnd() * 0.6), rnd() * 3, 0, Math.PI * 2);
      ctx.fill();
    }

    /* ---------- texture + grade ---------- */
    const noiseTile = document.createElement('canvas');
    noiseTile.width = noiseTile.height = 128;
    const nctx = noiseTile.getContext('2d');
    const nimg = nctx.createImageData(128, 128);
    for (let i = 0; i < nimg.data.length; i += 4) {
      const v = 100 + Math.random() * 90;
      nimg.data[i] = v; nimg.data[i + 1] = v; nimg.data[i + 2] = v; nimg.data[i + 3] = 255;
    }
    nctx.putImageData(nimg, 0, 0);
    const pat = ctx.createPattern(noiseTile, 'repeat');
    ctx.save();
    ctx.globalAlpha = 0.13;
    ctx.globalCompositeOperation = 'soft-light';
    ctx.fillStyle = pat;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();

    const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.25, W / 2, H / 2, Math.max(W, H) * 0.75);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(4, 14, 10, 0.34)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);

    return { canvas: cv, mask: buildMask(scene), left: D.left, top: D.top, gsd: D.gsd, width: W, height: H, label: 'drone' };
  }

  /* Paint a tea block with contour-following rows at drone resolution. */
  function paintDroneTea(ctx, field, month, p, rnd, W, H) {
    const bb = polyBBox(field.poly, p);
    const x0 = Math.max(-10, bb.x0), x1 = Math.min(W + 10, bb.x1);
    const y0 = Math.max(-10, bb.y0), y1 = Math.min(H + 10, bb.y1);

    ctx.save();
    polyPath(ctx, field.poly, p);
    ctx.clip();

    // base canopy colour
    const jitter = 0.95 + rnd() * 0.1;
    const c = teaColor(field, month, jitter);
    ctx.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`;
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);

    // broad tonal variation
    for (let i = 0; i < 16; i++) {
      const bx = lerp(bb.x0, bb.x1, rnd());
      const by = lerp(bb.y0, bb.y1, rnd());
      const r = 40 + rnd() * 200;
      const g = ctx.createRadialGradient(bx, by, 1, bx, by, r);
      const stressed = field.base < 0.8 && rnd() > 0.55;
      g.addColorStop(0, stressed ? 'rgba(198, 178, 104, 0.16)' : 'rgba(104, 150, 82, 0.14)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(bx, by, r, 0, Math.PI * 2); ctx.fill();
    }

    // stress / bare patches
    const stressN = field.base < 0.7 ? 18 : 7;
    for (let i = 0; i < stressN; i++) {
      const bx = lerp(bb.x0, bb.x1, rnd());
      const by = lerp(bb.y0, bb.y1, rnd());
      const r = 12 + rnd() * 46;
      const g = ctx.createRadialGradient(bx, by, 1, bx, by, r);
      g.addColorStop(0, field.base < 0.7 ? 'rgba(170, 152, 92, 0.24)' : 'rgba(150, 138, 92, 0.12)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(bx, by, r, 0, Math.PI * 2); ctx.fill();
    }

    // planted rows — wavy contours that read as individual tea rows
    const rowSpacing = 1.32;               // metres
    const baseSway = rnd() * 6;
    const rowDark = 'rgba(20, 44, 18, 0.34)';
    const rowLight = `rgba(${c[0] + 26}, ${c[1] + 34}, ${c[2] + 16}, 0.42)`;
    const rowShine = 'rgba(206, 236, 150, 0.16)';

    for (let wy = bb.y0; wy <= bb.y1; wy += rowSpacing * p.s) {
      ctx.beginPath();
      let first = true;
      for (let wx = x0 - 4; wx <= x1 + 4; wx += 5 * p.s) {
        const phase = wy * 0.011 + baseSway;
        const oy = Math.sin(wx * 0.0042 + phase) * 2.6 * p.s
                 + Math.sin(wx * 0.013 + wy * 0.02) * 1.1 * p.s;
        if (first) { ctx.moveTo(wx, wy + oy); first = false; }
        else ctx.lineTo(wx, wy + oy);
      }
      // furrow shadow
      ctx.strokeStyle = rowDark;
      ctx.lineWidth = Math.max(1, 0.82 * p.s);
      ctx.stroke();
      // sunlit canopy
      ctx.save();
      ctx.translate(0, -0.22 * p.s);
      ctx.strokeStyle = rowLight;
      ctx.lineWidth = Math.max(1, 0.6 * p.s);
      ctx.stroke();
      ctx.restore();
    }

    // bush-by-bush sparkle along the rows
    for (let wy = bb.y0; wy <= bb.y1; wy += rowSpacing * p.s) {
      ctx.beginPath();
      let first = true;
      for (let wx = x0 - 4; wx <= x1 + 4; wx += 1.15 * p.s) {
        const phase = wy * 0.011 + baseSway;
        const bob = Math.sin(wx * 0.09 + wy) * 0.2 * p.s;
        const oy = Math.sin(wx * 0.0042 + phase) * 2.6 * p.s
                 + Math.sin(wx * 0.013 + wy * 0.02) * 1.1 * p.s + bob;
        if (first) { ctx.moveTo(wx, wy + oy); first = false; }
        else ctx.lineTo(wx, wy + oy);
      }
      ctx.setLineDash([1.0 * p.s, 1.9 * p.s]);
      ctx.strokeStyle = rowShine;
      ctx.lineWidth = Math.max(1, 0.36 * p.s);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // bare gaps / skipped rows
    for (let i = 0; i < 5; i++) {
      const bx = lerp(bb.x0, bb.x1, rnd());
      const by = lerp(bb.y0, bb.y1, rnd());
      ctx.beginPath();
      ctx.ellipse(bx, by, (4 + rnd() * 9) * p.s, (2 + rnd() * 5) * p.s, rnd() * 3, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(146, 124, 84, 0.30)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(96, 78, 52, 0.18)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // shade trees within the block (checked against polygon)
    ctx.restore();

    const treeRnd = T.rng(9100 + field.id.charCodeAt(0) * 13);
    const count = field.id === 'A' ? 26 : 12;
    for (let i = 0; i < count; i++) {
      const wx = lerp(bb.x0, bb.x1, treeRnd()) / p.s + T.DRONE.left;
      const wyWorld = T.DRONE.top - lerp(bb.y0, bb.y1, treeRnd()) / p.s;
      if (!pointInPoly(wx, wyWorld, field.poly)) continue;
      const x = p.px(wx), y = p.py(wyWorld);
      if (x < -40 || x > W + 40 || y < -40 || y > H + 40) continue;
      drawTree(ctx, wx, wyWorld, 2.4 + treeRnd() * 3.2, p, treeRnd());
    }
  }

  /* --------------------------------------------------------------- masks */
  function buildMask(scene) {
    const c = document.createElement('canvas');
    c.width = scene.width; c.height = scene.height;
    const x = c.getContext('2d', { willReadFrequently: true });
    const p = projector(scene);
    T.FIELDS.forEach((f, i) => {
      polyPath(x, f.poly, p);
      x.fillStyle = `rgb(${i + 1}, 0, 0)`;
      x.fill();
    });
    const data = x.getImageData(0, 0, scene.width, scene.height).data;
    const mask = new Uint8Array(scene.width * scene.height);
    for (let i = 0; i < mask.length; i++) mask[i] = data[i * 4];
    return mask;
  }

  /* ---------------------------------------------------------- index maths */
  function computeIndex(raster, indexId) {
    const def = T.INDEX[indexId];
    const W = raster.width, H = raster.height;
    const ctx = raster.canvas.getContext('2d', { willReadFrequently: true });
    const src = ctx.getImageData(0, 0, W, H).data;

    const out = document.createElement('canvas');
    out.width = W; out.height = H;
    const octx = out.getContext('2d');
    const oimg = octx.createImageData(W, H);
    const od = oimg.data;

    const values = new Uint8Array(W * H);
    const min = def.min, max = def.max;
    const span = max - min;
    const lut = [];
    for (let i = 0; i < 256; i++) lut.push(ramp(i / 255));

    let sum = 0, count = 0, stress = 0, cover = 0;

    for (let i = 0, j = 0; i < values.length; i++, j += 4) {
      const r = src[j], g = src[j + 1], b = src[j + 2];
      let raw;
      switch (indexId) {
        case 'exg': raw = 2 * (g / 255) - r / 255 - b / 255; break;
        case 'gli': raw = (2 * g - r - b) / (2 * g + r + b + 1e-6); break;
        case 'vari': raw = (g - r) / (g + r - b + 1e-6); break;
        case 'ngrdi': raw = (g - r) / (g + r + 1e-6); break;
        default: raw = 0;
      }
      let norm = (raw - min) / span;
      norm = norm < 0 ? 0 : norm > 1 ? 1 : norm;
      const v = (norm * 255) | 0;
      values[i] = v;

      const col = lut[v];
      // preserve a little relief in the index view
      const shade = 0.78 + ((r * 0.3 + g * 0.59 + b * 0.11) / 255) * 0.34;
      od[j] = Math.min(255, (col[0] * shade) | 0);
      od[j + 1] = Math.min(255, (col[1] * shade) | 0);
      od[j + 2] = Math.min(255, (col[2] * shade) | 0);
      od[j + 3] = 255;

      if (indexId !== 'rgb') {
        sum += norm; count++;
        if (norm < 0.45) stress++;
        if (norm > 0.58) cover++;
      }
    }
    octx.putImageData(oimg, 0, 0);

    return {
      canvas: out,
      values: values,
      summary: { mean: count ? sum / count : 0, stressedPct: count ? stress / count : 0, coverPct: count ? cover / count : 0 },
    };
  }

  /* Per field statistics from the rendered mask + index buffer. */
  function aggregate(raster, indexData) {
    const values = indexData.values;
    const mask = raster.mask;
    const gsd = raster.gsd;
    const W = raster.width;
    const totals = {};
    const sums = new Array(T.FIELDS.length + 1).fill(0);
    const counts = new Array(T.FIELDS.length + 1).fill(0);
    const stressed = new Array(T.FIELDS.length + 1).fill(0);
    let allSum = 0, allCount = 0, allStress = 0;

    for (let i = 0; i < mask.length; i++) {
      const m = mask[i];
      if (!m) continue;
      const v = values[i];
      sums[m] += v; counts[m]++;
      if (v < 115) stressed[m]++;
      allSum += v; allCount++;
      if (v < 115) allStress++;
    }

    T.FIELDS.forEach((f, idx) => {
      const m = idx + 1;
      const cnt = counts[m];
      const expected = Math.max(1, (f.areaHa * 10000) / (gsd * gsd));
      const coverage = cnt / expected;
      totals[f.id] = {
        value: cnt ? sums[m] / cnt / 255 : 0,
        coverage: Math.min(1, coverage),
        stressedPct: cnt ? stressed[m] / cnt : 0,
        ha: cnt * gsd * gsd / 10000,
        enough: coverage > 0.5 && cnt > 24,
      };
    });

    return {
      fields: totals,
      overall: {
        value: allCount ? allSum / allCount / 255 : 0,
        canopyPct: allCount ? 1 - allStress / allCount : 0,
        stressedHa: allStress * gsd * gsd / 10000,
        areaHa: allCount * gsd * gsd / 10000,
      },
    };
  }

  /* Per-field statistics for every RGB index, from rendered pixels. */
  function fieldStats(raster) {
    const W = raster.width, H = raster.height;
    const ctx = raster.canvas.getContext('2d', { willReadFrequently: true });
    const src = ctx.getImageData(0, 0, W, H).data;
    const mask = raster.mask;
    const n = T.FIELDS.length;
    const names = ['exg', 'gli', 'vari', 'ngrdi'];
    const sums = {}, stressed = new Uint32Array(n + 1), counts = new Uint32Array(n + 1);
    names.forEach((k) => { sums[k] = new Float64Array(n + 1); });

    const ix = T.INDEX;
    const spanExg = ix.exg.max - ix.exg.min;
    const spanGli = ix.gli.max - ix.gli.min;
    const spanVari = ix.vari.max - ix.vari.min;
    const spanNgrdi = ix.ngrdi.max - ix.ngrdi.min;

    let allExg = 0, allCount = 0, allStress = 0;

    for (let i = 0, j = 0; i < mask.length; i++, j += 4) {
      const m = mask[i];
      if (!m) continue;
      const r = src[j], g = src[j + 1], b = src[j + 2];
      const exg = 2 * (g / 255) - r / 255 - b / 255;
      const gli = (2 * g - r - b) / (2 * g + r + b + 1e-6);
      const vari = (g - r) / (g + r - b + 1e-6);
      const ngrdi = (g - r) / (g + r + 1e-6);

      const ne = clamp((exg - ix.exg.min) / spanExg, 0, 1);
      const ng = clamp((gli - ix.gli.min) / spanGli, 0, 1);
      const nv = clamp((vari - ix.vari.min) / spanVari, 0, 1);
      const nn = clamp((ngrdi - ix.ngrdi.min) / spanNgrdi, 0, 1);

      sums.exg[m] += ne; sums.gli[m] += ng; sums.vari[m] += nv; sums.ngrdi[m] += nn;
      counts[m]++;
      if (ne < 0.45) stressed[m]++;

      allExg += ne; allCount++;
      if (ne < 0.45) allStress++;
    }

    const fields = {};
    T.FIELDS.forEach((f, idx) => {
      const m = idx + 1;
      const cnt = counts[m];
      const expected = Math.max(1, (f.areaHa * 10000) / (raster.gsd * raster.gsd));
      const coverage = Math.min(1, cnt / expected);
      fields[f.id] = {
        exg: cnt ? sums.exg[m] / cnt : 0,
        gli: cnt ? sums.gli[m] / cnt : 0,
        vari: cnt ? sums.vari[m] / cnt : 0,
        ngrdi: cnt ? sums.ngrdi[m] / cnt : 0,
        value: cnt ? sums.exg[m] / cnt : 0,
        coverage: coverage,
        stressedPct: cnt ? stressed[m] / cnt : 0,
        ha: cnt * raster.gsd * raster.gsd / 10000,
        enough: coverage > 0.5 && cnt > 24,
      };
    });

    return {
      fields: fields,
      overall: {
        exg: allCount ? allExg / allCount : 0,
        canopyPct: allCount ? 1 - allStress / allCount : 0,
        stressedHa: allStress * raster.gsd * raster.gsd / 10000,
        areaHa: allCount * raster.gsd * raster.gsd / 10000,
      },
    };
  }

  window.Imagery = {
    generateSatellite: generateSatellite,
    generateDrone: generateDrone,
    computeIndex: computeIndex,
    aggregate: aggregate,
    fieldStats: fieldStats,
    ramp: ramp,
    teaColor: teaColor,
  };
})();
