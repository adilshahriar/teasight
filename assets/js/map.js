/* =========================================================================
   TeaSight — canvas map engine
   Pan / zoom / layer stack / field hit-testing / index cursor readout.
   ========================================================================= */
(function () {
  'use strict';

  const T = window.TS;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);

  function pointInPoly(px, py, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
      if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  function polyCentroid(poly) {
    let x = 0, y = 0;
    poly.forEach((p) => { x += p[0]; y += p[1]; });
    return [x / poly.length, y / poly.length];
  }

  class GardenMap {
    constructor(canvas, wrap, opts) {
      this.canvas = canvas;
      this.wrap = wrap;
      this.ctx = canvas.getContext('2d');
      this.opts = opts || {};
      this.view = { x: -30, y: 80, scale: 0.26 };
      this.sat = null;
      this.drone = null;
      this.layer = 'sat';
      this.overlay = null;         // { canvas, values, raster }
      this.opacity = 0.86;
      this.selectedId = 'A';
      this.hoverId = null;
      this.fieldValues = {};
      this.showDroneScan = false;
      this.pins = [];
      this.pinEls = new Map();
      this.dpr = Math.min(2, window.devicePixelRatio || 1);
      this.w = 0; this.h = 0;
      this._raf = 0;
      this._anim = null;
      this._dragging = false;
      this._moved = false;
      this._last = null;
      this._pointers = new Map();
      this._pinchDist = 0;

      this._bind();
      this.resize();
    }

    /* ------------------------------------------------------------- setup */
    setSatellite(raster) { this.sat = raster; this.requestDraw(); }
    setDrone(raster) { this.drone = raster; this.requestDraw(); }
    hasDrone() { return !!this.drone; }

    setLayer(layer) {
      this.layer = layer;
      this.showDroneScan = layer === 'drone' && !!this.drone;
      this.requestDraw();
    }

    setOverlay(canvas, values, raster, opacity) {
      this.overlay = canvas ? { canvas, values, raster } : null;
      if (typeof opacity === 'number') this.opacity = opacity;
      this.requestDraw();
    }

    setFieldValues(map) { this.fieldValues = map || {}; this.requestDraw(); }

    setSelected(id) {
      this.selectedId = id;
      this.requestDraw();
    }

    setPins(pins) {
      this.pins = pins || [];
      // rebuild DOM pins
      this.pinEls.forEach((el) => el.remove());
      this.pinEls.clear();
      this.pins.forEach((pin) => {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'map-pin ' + (pin.level || 'medium');
        el.innerHTML = '<i></i><span>' + pin.label + '</span>';
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.opts.onPin) this.opts.onPin(pin);
        });
        this.wrap.appendChild(el);
        this.pinEls.set(pin.id, el);
      });
      this.requestDraw();
    }

    /* ------------------------------------------------------------ helpers */
    scaleBounds() {
      return { min: 0.075, max: 7 };
    }

    sx(x) { return (x - this.view.x) * this.view.scale + this.w / 2; }
    sy(y) { return (this.view.y - y) * this.view.scale + this.h / 2; }
    wx(px) { return this.view.x + (px - this.w / 2) / this.view.scale; }
    wy(py) { return this.view.y - (py - this.h / 2) / this.view.scale; }

    fieldAt(px, py) {
      const x = this.wx(px), y = this.wy(py);
      for (let i = T.FIELDS.length - 1; i >= 0; i--) {
        if (pointInPoly(x, y, T.FIELDS[i].poly)) return T.FIELDS[i];
      }
      return null;
    }

    latLon(x, y) {
      const lat = T.ORIGIN.lat + y / 111320;
      const lon = T.ORIGIN.lon + x / (111320 * Math.cos(T.ORIGIN.lat * Math.PI / 180));
      return { lat, lon };
    }

    sampleIndex(value, x, y) {
      if (!value) return null;
      const r = value.raster;
      if (!r) return null;
      const col = Math.floor((x - r.left) / r.gsd);
      const row = Math.floor((r.top - y) / r.gsd);
      if (col < 0 || row < 0 || col >= r.width || row >= r.height) return null;
      return value.values[row * r.width + col] / 255;
    }

    requestDraw() {
      if (this._raf) return;
      this._raf = requestAnimationFrame(() => {
        this._raf = 0;
        this.draw();
      });
    }

    resize() {
      const rect = this.wrap.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      this.dpr = Math.min(2, window.devicePixelRatio || 1);
      this.w = rect.width;
      this.h = rect.height;
      this.canvas.width = Math.round(rect.width * this.dpr);
      this.canvas.height = Math.round(rect.height * this.dpr);
      this.canvas.style.width = rect.width + 'px';
      this.canvas.style.height = rect.height + 'px';
      this.requestDraw();
    }

    /* --------------------------------------------------------- navigation */
    setView(v, animate, duration) {
      const target = {
        x: v.x,
        y: v.y,
        scale: clamp(v.scale, this.scaleBounds().min, this.scaleBounds().max),
      };
      if (!animate) { this.view = target; this.requestDraw(); return; }
      this.flyTo(target, duration || 620);
    }

    flyTo(target, duration) {
      if (this._anim) cancelAnimationFrame(this._anim.raf);
      const from = { x: this.view.x, y: this.view.y, scale: this.view.scale };
      const to = {
        x: target.x,
        y: target.y,
        scale: clamp(target.scale, this.scaleBounds().min, this.scaleBounds().max),
      };
      const t0 = performance.now();
      const raf = { id: 0 };
      const tick = (now) => {
        const t = clamp((now - t0) / duration, 0, 1);
        const e = easeOut(t);
        this.view.x = from.x + (to.x - from.x) * e;
        this.view.y = from.y + (to.y - from.y) * e;
        this.view.scale = Math.pow(2, Math.log2(from.scale) + (Math.log2(to.scale) - Math.log2(from.scale)) * e);
        this.draw();
        if (t < 1) raf.id = requestAnimationFrame(tick);
        else this._anim = null;
      };
      raf.id = requestAnimationFrame(tick);
      this._anim = raf;
    }

    zoomAt(factor, px, py) {
      const b = this.scaleBounds();
      const cx = px == null ? this.w / 2 : px;
      const cy = py == null ? this.h / 2 : py;
      const worldX = this.wx(cx), worldY = this.wy(cy);
      const next = clamp(this.view.scale * factor, b.min, b.max);
      this.view.scale = next;
      this.view.x = worldX - (cx - this.w / 2) / next;
      this.view.y = worldY + (cy - this.h / 2) / next;
      this.requestDraw();
      if (this.opts.onView) this.opts.onView(this.view);
    }

    fit(opts) {
      opts = opts || {};
      const pad = opts.pad == null ? 90 : opts.pad;
      const polys = opts.fields || T.FIELDS;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      polys.forEach((f) => f.poly.forEach((pt) => {
        x0 = Math.min(x0, pt[0]); y0 = Math.min(y0, pt[1]);
        x1 = Math.max(x1, pt[0]); y1 = Math.max(y1, pt[1]);
      }));
      const cw = Math.max(60, x1 - x0), chh = Math.max(60, y1 - y0);
      const scale = Math.min((this.w - pad * 2) / cw, (this.h - pad * 2) / chh);
      const center = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
      this.setView({ x: center.x, y: center.y, scale: clamp(scale, 0.075, 2.2) }, opts.animate !== false, 700);
    }

    focusField(id) {
      const f = T.fieldById(id);
      if (!f) return;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      f.poly.forEach((pt) => {
        x0 = Math.min(x0, pt[0]); y0 = Math.min(y0, pt[1]);
        x1 = Math.max(x1, pt[0]); y1 = Math.max(y1, pt[1]);
      });
      const cw = Math.max(40, x1 - x0), chh = Math.max(40, y1 - y0);
      const scale = Math.min((this.w - 210) / cw, (this.h - 160) / chh);
      const maxScale = this.layer === 'drone' ? 6.4 : 1.5;
      this.setView({
        x: (x0 + x1) / 2,
        y: (y0 + y1) / 2,
        scale: clamp(scale, 0.5, maxScale),
      }, true, 650);
    }

    /* ------------------------------------------------------------ drawing */
    draw() {
      const ctx = this.ctx;
      const { w, h, dpr } = this;
      if (!w || !h) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#04110c';
      ctx.fillRect(0, 0, w, h);

      this.drawBase(ctx);
      this.drawGraticule(ctx);
      this.drawFootprint(ctx);
      this.drawFields(ctx);
      this.drawPins();
      this.updateScaleBar();
    }

    drawRaster(ctx, raster, alpha) {
      if (!raster) return;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.imageSmoothingEnabled = this.view.scale < 5;
      ctx.imageSmoothingQuality = 'high';
      const x = this.sx(raster.left);
      const y = this.sy(raster.top);
      const w = raster.width * raster.gsd * this.view.scale;
      const hgt = raster.height * raster.gsd * this.view.scale;
      ctx.drawImage(raster.canvas, x, y, w, hgt);
      ctx.restore();
    }

    drawBase(ctx) {
      this.drawRaster(ctx, this.sat, 1);
      if (this.layer === 'drone' && this.drone) {
        this.drawRaster(ctx, this.drone, 1);
      }
      if (this.overlay) {
        ctx.save();
        ctx.globalAlpha = this.opacity;
        ctx.imageSmoothingEnabled = this.view.scale < 5;
        ctx.imageSmoothingQuality = 'high';
        const r = this.overlay.raster;
        if (r && (!this.drone || this.layer !== 'drone' || r.label === 'drone')) {
          const x = this.sx(r.left);
          const y = this.sy(r.top);
          const w = r.width * r.gsd * this.view.scale;
          const hgt = r.height * r.gsd * this.view.scale;
          ctx.drawImage(this.overlay.canvas, x, y, w, hgt);
        }
        ctx.restore();
      }
    }

    drawGraticule(ctx) {
      const canvas = { w: this.w, h: this.h };
      const steps = [50, 100, 200, 500, 1000, 2000, 5000];
      let step = steps[steps.length - 1];
      for (const s of steps) {
        if (s * this.view.scale >= 90) { step = s; break; }
      }
      const x0 = this.wx(0), x1 = this.wx(this.w);
      const y0 = this.wy(this.h), y1 = this.wy(0);
      ctx.save();
      ctx.strokeStyle = 'rgba(214, 245, 232, 0.055)';
      ctx.lineWidth = 1;
      ctx.fillStyle = 'rgba(214, 245, 232, 0.30)';
      ctx.font = '500 8px Inter, sans-serif';
      const startX = Math.ceil(x0 / step) * step;
      for (let x = startX; x < x1; x += step) {
        const px = Math.round(this.sx(x)) + 0.5;
        ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, canvas.h); ctx.stroke();
        if (px > 34 && px < canvas.w - 34) {
          ctx.fillText(Math.abs(x) >= 1000 ? (x / 1000).toFixed(1).replace('.0', '') + ' km' : x + ' m', px + 4, canvas.h - 8);
        }
      }
      const startY = Math.ceil(y0 / step) * step;
      for (let y = startY; y < y1; y += step) {
        const py = Math.round(this.sy(y)) + 0.5;
        ctx.beginPath(); ctx.moveTo(0, py); ctx.lineTo(canvas.w, py); ctx.stroke();
        if (py > 16 && py < canvas.h - 22) {
          ctx.fillText(Math.abs(y) >= 1000 ? (y / 1000).toFixed(1).replace('.0', '') + ' km' : y + ' m', 6, py - 4);
        }
      }
      ctx.restore();
    }

    drawFootprint(ctx) {
      if (this.layer !== 'drone' || !this.drone) return;
      const r = this.drone;
      const x0 = this.sx(r.left), y0 = this.sy(r.top);
      const w = r.width * r.gsd * this.view.scale;
      const h = r.height * r.gsd * this.view.scale;
      ctx.save();
      ctx.setLineDash([7, 6]);
      ctx.lineDashOffset = -((performance.now() / 90) % 26);
      ctx.strokeStyle = 'rgba(147, 251, 88, 0.62)';
      ctx.lineWidth = 1.3;
      ctx.strokeRect(x0, y0, w, h);
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(147, 251, 88, 0.9)';
      ctx.font = '600 8px Inter, sans-serif';
      ctx.fillText('DRONE SCAN FOOTPRINT · 25 CM', x0 + 8, y0 + 14);
      ctx.restore();
    }

    drawFields(ctx) {
      const b = this.scaleBounds();
      const showLabels = true;
      ctx.save();
      T.FIELDS.forEach((f) => {
        const isSel = f.id === this.selectedId;
        const isHover = f.id === this.hoverId;
        ctx.beginPath();
        f.poly.forEach((pt, i) => {
          const x = this.sx(pt[0]), y = this.sy(pt[1]);
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        });
        ctx.closePath();

        if (isSel || isHover) {
          ctx.fillStyle = isSel ? 'rgba(147, 251, 88, 0.10)' : 'rgba(147, 251, 88, 0.055)';
          ctx.fill();
        }
        if (isSel) {
          ctx.strokeStyle = '#a6ff6e';
          ctx.lineWidth = 2;
          ctx.shadowColor = 'rgba(147, 251, 88, 0.65)';
          ctx.shadowBlur = 14;
          ctx.stroke();
          ctx.shadowBlur = 0;
        } else {
          ctx.strokeStyle = isHover ? 'rgba(198, 255, 190, 0.75)' : 'rgba(214, 245, 232, 0.38)';
          ctx.lineWidth = 1;
          ctx.stroke();
        }

        if (!showLabels) return;
        const c = polyCentroid(f.poly);
        const cx = this.sx(c[0]), cy = this.sy(c[1]);
        if (cx < -60 || cx > this.w + 60 || cy < -40 || cy > this.h + 40) return;

        const stat = this.fieldValues[f.id];
        const value = stat && stat.enough !== false ? stat.value : null;
        const label = isSel ? f.name : 'Field ' + f.code;
        const valueText = value != null ? value.toFixed(2) : '—';

        ctx.font = '600 10px Inter, sans-serif';
        const nameW = ctx.measureText(label).width;
        ctx.font = '600 10.5px Inter, sans-serif';
        const valW = ctx.measureText(valueText).width;
        const pillW = Math.max(46, nameW + valW + 26);
        const pillH = isSel ? 26 : 22;
        const px = cx - pillW / 2, py = cy - pillH / 2;

        ctx.save();
        ctx.fillStyle = isSel ? 'rgba(8, 26, 19, 0.96)' : 'rgba(5, 18, 13, 0.86)';
        ctx.strokeStyle = isSel ? 'rgba(147, 251, 88, 0.85)' : 'rgba(214, 245, 232, 0.22)';
        ctx.lineWidth = 1;
        roundRect(ctx, px, py, pillW, pillH, isSel ? 9 : 7);
        ctx.fill();
        ctx.stroke();

        // status dot
        let dot = '#93fb58';
        if (value != null && value < 0.45) dot = '#ff7364';
        else if (value != null && value < 0.6) dot = '#f0bc5e';
        ctx.fillStyle = dot;
        ctx.beginPath();
        ctx.arc(px + 10, py + pillH / 2, 2.6, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = isSel ? '#f2fff0' : 'rgba(226, 244, 234, 0.9)';
        ctx.font = (isSel ? '600 10.5px' : '500 10px') + ' Inter, sans-serif';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, px + 17, py + pillH / 2 + 0.5);

        ctx.fillStyle = value == null ? '#5c736b' : value < 0.45 ? '#ff8d80' : value < 0.6 ? '#f0bc5e' : '#a6ff6e';
        ctx.font = '600 10.5px Inter, sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText(valueText, px + pillW - 9, py + pillH / 2 + 0.5);
        ctx.textAlign = 'left';
        ctx.restore();
      });
      ctx.restore();
    }

    drawPins() {
      this.pins.forEach((pin) => {
        const el = this.pinEls.get(pin.id);
        if (!el) return;
        const field = T.fieldById(pin.fieldId);
        const c = field ? polyCentroid(field.poly) : [0, 0];
        const x = this.sx(c[0] + (pin.dx || 0));
        const y = this.sy(c[1] + (pin.dy || 0));
        const visible = x > -40 && x < this.w + 40 && y > -40 && y < this.h + 40;
        el.style.display = visible ? 'flex' : 'none';
        el.style.transform = 'translate(' + (x - 6) + 'px,' + (y - 6) + 'px)';
      });
    }

    updateScaleBar() {
      const bar = document.getElementById('scaleBar');
      const label = document.getElementById('scaleLabel');
      const coords = document.getElementById('coords');
      if (coords && this._cursorLat == null) {
        coords.textContent = '24.87900° N   91.88300° E';
      }
      if (!bar || !label) return;
      const options = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
      let chosen = 1000;
      for (const o of options) {
        if (o * this.view.scale >= 46 && o * this.view.scale <= 120) { chosen = o; break; }
      }
      bar.style.width = Math.max(22, chosen * this.view.scale) + 'px';
      label.textContent = chosen >= 1000 ? (chosen / 1000) + ' km' : chosen + ' m';
    }

    /* ------------------------------------------------------------- events */
    _bind() {
      const c = this.canvas;
      const local = (e) => {
        const r = c.getBoundingClientRect();
        return { x: e.clientX - r.left, y: e.clientY - r.top };
      };

      const down = (e) => {
        if (e.button != null && e.button !== 0) return;
        this._pointers.set(e.pointerId, local(e));
        if (this._pointers.size === 1) {
          this._dragging = true;
          this._moved = false;
          this._last = local(e);
          this._start = local(e);
          c.setPointerCapture(e.pointerId);
          this.wrap.classList.add('dragging');
          if (this._anim) { cancelAnimationFrame(this._anim.raf); this._anim = null; }
        } else if (this._pointers.size === 2) {
          const pts = Array.from(this._pointers.values());
          this._pinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        }
      };

      const move = (e) => {
        const p = local(e);
        if (!this._pointers.has(e.pointerId)) {
          // hover
          const field = this.fieldAt(p.x, p.y);
          const id = field ? field.id : null;
          if (id !== this.hoverId) {
            this.hoverId = id;
            this.wrap.style.cursor = field ? 'pointer' : 'grab';
            this.requestDraw();
          }
          if (this.opts.onHover) {
            const w = this.wx(p.x), wy = this.wy(p.y);
            const ll = this.latLon(w, wy);
            const v = this.sampleIndex(this.overlay, w, wy);
            this._cursorLat = ll.lat;
            this.opts.onHover(field, e.clientX, e.clientY, { lat: ll.lat, lon: ll.lon, value: v });
          }
          return;
        }
        this._pointers.set(e.pointerId, p);

        if (this._pointers.size === 2) {
          const pts = Array.from(this._pointers.values());
          const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          if (this._pinchDist > 0) {
            const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
            this.zoomAt(dist / this._pinchDist, mid.x, mid.y);
          }
          this._pinchDist = dist;
          return;
        }

        const dx = p.x - this._last.x;
        const dy = p.y - this._last.y;
        if (Math.abs(p.x - this._start.x) + Math.abs(p.y - this._start.y) > 4) this._moved = true;
        this.view.x -= dx / this.view.scale;
        this.view.y += dy / this.view.scale;
        this._last = p;
        this.requestDraw();
      };

      const up = (e) => {
        const wasDragging = this._dragging;
        const p = local(e);
        this._pointers.delete(e.pointerId);
        if (this._pointers.size === 0) {
          this._dragging = false;
          this.wrap.classList.remove('dragging');
          if (wasDragging && !this._moved) {
            const field = this.fieldAt(p.x, p.y);
            if (field && this.opts.onSelect) this.opts.onSelect(field.id);
          }
        }
        this._pinchDist = 0;
      };

      c.addEventListener('pointerdown', down);
      c.addEventListener('pointermove', move);
      c.addEventListener('pointerup', up);
      c.addEventListener('pointercancel', up);
      c.addEventListener('pointerleave', () => {
        this.hoverId = null;
        this.requestDraw();
        if (this.opts.onHover) this.opts.onHover(null, 0, 0, null);
      });
      c.addEventListener('dblclick', (e) => {
        const p = local(e);
        this.zoomAt(1.9, p.x, p.y);
      });
      c.addEventListener('wheel', (e) => {
        e.preventDefault();
        const p = local(e);
        const factor = Math.exp(-e.deltaY * 0.0016);
        this.zoomAt(factor, p.x, p.y);
      }, { passive: false });

      if (window.ResizeObserver) {
        this._ro = new ResizeObserver(() => this.resize());
        this._ro.observe(this.wrap);
      } else {
        window.addEventListener('resize', () => this.resize());
      }
    }
  }

  function roundRect(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  window.GardenMap = GardenMap;
})();
