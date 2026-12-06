/* =========================================================================
   TeaSight — application controller
   ========================================================================= */
(function () {
  'use strict';

  const T = window.TS;
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  const state = {
    layer: 'sat',
    index: 'exg',
    opacity: 86,
    month: 10,          // Nov 2026 — matches the latest Sentinel-2 pass
    fieldId: 'A',
    sort: 'vigour',
    search: '',
  };

  const cache = {
    sat: { month: null, raster: null, exg: null, stats: null },
    drone: { month: null, raster: null, exg: null, stats: null },
  };

  let gmap = null;
  let overlayState = { key: null, canvas: null, values: null, raster: null };
  let monthTimer = null;
  let busy = false;

  const CLOUD = [12, 9, 7, 11, 6, 14, 18, 15, 10, 8, 4, 5];
  const PASS_DAY = [24, 21, 26, 22, 25, 20, 24, 22, 26, 21, 24, 24];

  const el = {};
  function bindEls() {
    el.fieldList = $('#fieldList');
    el.fieldCount = $('#fieldCount');
    el.flightList = $('#flightList');
    el.selName = $('#selName');
    el.selEyebrow = $('#selEyebrow');
    el.selHealth = $('#selHealth');
    el.scoreValue = $('#scoreValue');
    el.scoreNote = $('#scoreNote');
    el.scoreRing = $('#scoreRing');
    el.ringText = $('#ringText');
    el.metaArea = $('#metaArea');
    el.metaClone = $('#metaClone');
    el.metaElev = $('#metaElev');
    el.trendChart = $('#trendChart');
    el.trendDelta = $('#trendDelta');
    el.indexRows = $('#indexRows');
    el.recText = $('#recText');
    el.fieldAlerts = $('#fieldAlerts');
    el.alertCount = $('#alertCount');
    el.legend = $('#legend');
    el.legendTitle = $('#legendTitle');
    el.legendIndex = $('#legendIndex');
    el.legendCursor = $('#legendCursor');
    el.mapTagTitle = $('#mapTagTitle');
    el.mapTagDate = $('#mapTagDate');
    el.droneBadge = $('#droneBadge');
    el.mapEyebrow = $('#mapEyebrow');
    el.mapSub = $('#mapSub');
    el.statCover = $('#statCover');
    el.statStress = $('#statStress');
    el.statPass = $('#statPass');
    el.coords = $('#coords');
    el.mapTip = $('#mapTip');
    el.tipName = $('#tipName');
    el.tipVal = $('#tipVal');
    el.tipArea = $('#tipArea');
    el.monthRange = $('#monthRange');
    el.monthLabel = $('#monthLabel');
    el.timelineTicks = $('#timelineTicks');
    el.loader = $('#mapLoader');
    el.loaderTitle = $('#loaderTitle');
    el.loaderSub = $('#loaderSub');
    el.opacityRange = $('#opacityRange');
    el.opacityOut = $('#opacityOut');
    el.alertsPop = $('#alertsPop');
    el.alertsPopList = $('#alertsPopList');
    el.alertsBtn = $('#alertsBtn');
    el.searchInput = $('#searchInput');
    el.sortFields = $('#sortFields');
    el.modal = $('#reportModal');
    el.toasts = $('#toasts');
  }

  /* ------------------------------------------------------------- helpers */
  function pause(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function toast(message) {
    const node = document.createElement('div');
    node.className = 'toast';
    node.innerHTML = '<i></i>' + message;
    el.toasts.appendChild(node);
    setTimeout(() => {
      node.classList.add('leaving');
      setTimeout(() => node.remove(), 220);
    }, 2800);
  }

  function showLoader(title, sub) {
    el.loaderTitle.textContent = title;
    el.loaderSub.textContent = sub;
    el.loader.classList.remove('hidden');
  }

  function hideLoader() {
    el.loader.classList.add('hidden');
  }

  function healthOf(v) {
    if (v == null) return { label: 'No scan', cls: 'warn' };
    if (v >= 0.62) return { label: 'Healthy', cls: '' };
    if (v >= 0.45) return { label: 'Watch', cls: 'warn' };
    return { label: 'Stressed', cls: 'bad' };
  }

  function healthClass(v) {
    return healthOf(v).cls;
  }

  function monthName(i) { return T.MONTH_FULL[i]; }

  function indexPermalink() { return 'sat:' + state.index + ':' + state.month; }

  /* ------------------------------------------------------------ data glue */
  function ensureSat(month) {
    const c = cache.sat;
    if (!c.raster || c.month !== month) {
      c.raster = window.Imagery.generateSatellite(month);
      c.month = month;
      c.exg = null;
      c.stats = null;
    }
    if (!c.stats) {
      c.exg = window.Imagery.computeIndex(c.raster, 'exg');
      c.stats = window.Imagery.fieldStats(c.raster);
    }
    return c;
  }

  function ensureDroneData(month) {
    const c = cache.drone;
    c.raster = window.Imagery.generateDrone(month);
    c.month = month;
    c.exg = window.Imagery.computeIndex(c.raster, 'exg');
    c.stats = window.Imagery.fieldStats(c.raster);
    return c;
  }

  async function loadDrone() {
    if (busy) return;
    busy = true;
    showLoader('Building 25 cm orthomosaic', 'Field A · 12.5 ha · 3.2 megapixel survey');
    await pause(60);
    try {
      ensureDroneData(state.month);
      gmap.setDrone(cache.drone.raster);
    } catch (err) {
      console.error(err);
      toast('Drone mosaic could not be built');
    } finally {
      busy = false;
      hideLoader();
    }
  }

  function mergedFields() {
    const base = cache.sat.stats ? Object.assign({}, cache.sat.stats.fields) : {};
    const d = cache.drone;
    const df = d.stats && d.stats.fields;
    if (state.layer === 'drone' && df && d.month === state.month) {
      Object.keys(df).forEach((k) => {
        if (df[k].enough) base[k] = df[k];
      });
    }
    return base;
  }

  function statsFor(id) {
    const f = T.fieldById(id);
    const stats = mergedFields()[id];
    if (stats && stats.enough) return stats;
    const v = T.vigourAt(f, state.month);
    return {
      exg: v, gli: clamp(v * 0.94, 0, 1), vari: clamp(v * 1.04, 0, 1), ngrdi: clamp(v * 0.9, 0, 1),
      value: v, enough: true, coverage: 1, stressedPct: 0, ha: f.areaHa,
    };
  }

  function overallStats() {
    const sat = cache.sat.stats;
    if (sat) return sat.overall;
    const v = T.FIELDS.reduce((a, f) => a + T.vigourAt(f, state.month), 0) / T.FIELDS.length;
    return { canopyPct: v, stressedHa: 3.2, areaHa: 48.6, exg: v };
  }

  function rankOf(id, stats) {
    const ids = T.FIELDS.map((f) => f.id);
    const vals = ids.map((k) => ({ k, v: (stats[k] && stats[k].value) || 0 }));
    vals.sort((a, b) => b.v - a.v);
    const idx = vals.findIndex((x) => x.k === id);
    return { rank: idx + 1, total: vals.length, pct: Math.round(((idx + 1) / vals.length) * 100) };
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  /* ------------------------------------------------------------- rendering */
  function renderTimeline() {
    el.monthLabel.textContent = monthName(state.month) + ' 2026';
    el.monthRange.value = String(state.month);
    el.timelineTicks.innerHTML = T.MONTHS.map((m, i) =>
      '<span class="' + (i === state.month ? 'on' : '') + '">' + m + '</span>'
    ).join('');
  }

  function renderFields() {
    const stats = mergedFields();
    const q = state.search.trim().toLowerCase();
    let fields = T.FIELDS.filter((f) => {
      if (!q) return true;
      return (f.name + ' ' + f.clone + ' ' + f.section).toLowerCase().includes(q);
    });
    if (state.sort === 'name') {
      fields = fields.slice().sort((a, b) => a.name.localeCompare(b.name));
    } else {
      fields = fields.slice().sort((a, b) => {
        const av = stats[a.id] ? stats[a.id].value : T.vigourAt(a, state.month);
        const bv = stats[b.id] ? stats[b.id].value : T.vigourAt(b, state.month);
        return bv - av;
      });
    }

    el.fieldCount.textContent = fields.length + (fields.length === 1 ? ' block' : ' blocks');

    if (!fields.length) {
      el.fieldList.innerHTML = '<p class="empty-note">No fields match “' + escapeHtml(state.search) + '”.</p>';
      return;
    }

    el.fieldList.innerHTML = fields.map((f) => {
      const s = stats[f.id];
      const v = s ? s.value : T.vigourAt(f, state.month);
      const cls = healthClass(v);
      return '' +
        '<button type="button" class="field-item' + (f.id === state.fieldId ? ' active' : '') +
          '" data-id="' + f.id + '" role="listitem">' +
          '<span class="field-idx">' + f.code + '</span>' +
          '<span class="field-name"><strong>' + f.name + '</strong><span>' + f.clone + ' · ' + f.areaHa.toFixed(1) + ' ha</span></span>' +
          '<span class="field-val ' + cls + '"><b>' + v.toFixed(2) + '</b><span class="health-bar"><i style="width:' + Math.round(v * 100) + '%"></i></span></span>' +
        '</button>';
    }).join('');

    $$('.field-item', el.fieldList).forEach((btn) => {
      btn.addEventListener('click', () => selectField(btn.getAttribute('data-id'), { focus: true }));
    });
  }

  function renderFlights() {
    el.flightList.innerHTML = T.FLIGHTS.map((f) =>
      '<button type="button" class="flight-card" data-field="' + f.fieldId + '">' +
        '<span class="flight-ico">' +
          '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="4" cy="4" r="1.8" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="12" cy="4" r="1.8" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="4" cy="12" r="1.8" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="12" cy="12" r="1.8" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M5.3 5.3 10.7 10.7M10.7 5.3 5.3 10.7" stroke="currentColor" stroke-width="1.1"/></svg>' +
        '</span>' +
        '<span><strong>' + f.name + ' · ' + f.field + '</strong><span>' + f.meta + '</span></span>' +
        '<em>' + f.date.split(' ')[0] + ' ' + f.date.split(' ')[1] + '</em>' +
      '</button>'
    ).join('');

    $$('.flight-card', el.flightList).forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-field');
        selectField(id, { focus: true });
        toast('Loaded survey from ' + (T.FLIGHTS.find((x) => x.fieldId === id) || {}).date);
      });
    });
  }

  function renderRight() {
    const f = T.fieldById(state.fieldId);
    const s = statsFor(f.id);
    const v = s.value;
    const h = healthOf(v);
    const stats = mergedFields();
    const rank = rankOf(f.id, stats);
    const trend = T.trendFor(f).map((x) => clamp(x, 0.05, 1));
    const factor = v / (trend[state.month] || v || 1);
    const scaled = trend.map((x) => clamp(x * factor, 0.05, 1));

    el.selName.textContent = f.name;
    el.selEyebrow.textContent = 'Selected block · ' + f.section;
    el.selHealth.className = 'health-chip ' + h.cls;
    el.selHealth.innerHTML = '<i></i>' + h.label;
    el.scoreValue.textContent = v.toFixed(2);

    const delta = ((v - scaled[0]) / (scaled[0] || 1)) * 100;
    el.trendDelta.textContent = (delta >= 0 ? '+' : '') + delta.toFixed(1) + '%';
    el.trendDelta.style.color = delta >= 0 ? '' : 'var(--red)';

    let note;
    if (v >= 0.78) note = 'Very healthy canopy · rank ' + rank.rank + ' of ' + rank.total;
    else if (v >= 0.62) note = 'Healthy canopy · rank ' + rank.rank + ' of ' + rank.total;
    else if (v >= 0.45) note = 'Moderate vigour · stress patches detected';
    else note = 'Stressed canopy · intervention recommended';
    el.scoreNote.textContent = note;

    const C = 2 * Math.PI * 31;
    el.scoreRing.setAttribute('stroke-dasharray', C.toFixed(1));
    el.scoreRing.setAttribute('stroke-dashoffset', (C * (1 - v)).toFixed(1));
    el.scoreRing.style.stroke = v >= 0.62 ? 'var(--lime)' : v >= 0.45 ? 'var(--amber)' : 'var(--red)';
    el.ringText.textContent = Math.round(v * 100) + '%';
    el.ringText.style.color = v >= 0.62 ? 'var(--lime-soft)' : v >= 0.45 ? 'var(--amber)' : 'var(--red)';

    el.metaArea.textContent = f.areaHa.toFixed(1) + ' ha';
    el.metaClone.textContent = f.clone;
    el.metaElev.textContent = f.elevation + ' m';

    window.Charts.renderTrend(el.trendChart, scaled, state.month, (m) => {
      setMonth(m);
      toast('Timeline moved to ' + monthName(m) + ' 2026');
    });

    const defs = ['exg', 'gli', 'vari', 'ngrdi'];
    el.indexRows.innerHTML = defs.map((k) => {
      const val = s[k] == null ? 0 : s[k];
      return '<div class="index-row"><span>' + T.INDEX[k].label + '</span>' +
        '<span class="bar"><i style="width:' + Math.round(clamp(val, 0, 1) * 100) + '%"></i></span>' +
        '<b>' + val.toFixed(2) + '</b></div>';
    }).join('');

    el.recText.textContent = f.recommendation;

    const alerts = f.alerts || [];
    el.alertCount.textContent = alerts.length;
    el.fieldAlerts.innerHTML = alerts.map((a) =>
      '<div class="field-alert ' + (a.level === 'high' ? 'high' : '') + '">' +
        '<i></i><div><strong>' + a.title + '</strong><span>' + a.detail + '</span></div>' +
        '<em>' + a.when + '</em></div>'
    ).join('');
  }

  function renderLegend() {
    const def = T.INDEX[state.index];
    const s = statsFor(state.fieldId);
    const off = state.index === 'rgb';
    el.legend.classList.toggle('off', off);
    el.legendTitle.textContent = off ? 'True colour composite'
      : state.index === 'exg' ? 'Canopy vigour'
      : def.long;
    el.legendIndex.textContent = off ? 'RGB' : def.label;
    el.legendCursor.style.left = clamp(s[state.index] != null ? s[state.index] : s.value, 0, 1) * 100 + '%';
    el.legendCursor.style.opacity = off ? '0' : '1';
  }

  function renderFoot() {
    const o = overallStats();
    el.statCover.textContent = Math.round(clamp(o.canopyPct, 0, 1) * 100) + '%';
    el.statStress.textContent = o.stressedHa.toFixed(1) + ' ha';
    el.statPass.textContent = T.MONTHS[state.month] + ' ' + PASS_DAY[state.month];
  }

  function renderMapTag() {
    if (state.layer === 'drone') {
      const f = T.fieldById('A');
      el.mapTagTitle.textContent = 'Drone survey · 25 cm/px';
      el.mapTagDate.textContent = 'Field A · ' + monthName(state.month) + ' 2026 · MicaSense';
      el.mapEyebrow.textContent = 'Drone detail · Field A';
      el.mapSub.textContent = '25 cm orthomosaic · 12.5 ha · ExG canopy overlay';
      el.droneBadge.hidden = false;
    } else {
      el.mapTagTitle.textContent = 'Sentinel-2 · 10 m/px';
      el.mapTagDate.textContent = monthName(state.month) + ' ' + PASS_DAY[state.month] + ', 2026 · ' + CLOUD[state.month] + '% cloud';
      el.mapEyebrow.textContent = 'Live field overview';
      el.mapSub.textContent = 'Malnicherra cluster · 48.6 ha under management · 24.879° N 91.883° E';
      el.droneBadge.hidden = true;
    }
  }

  function renderMapValues() {
    if (!gmap) return;
    const stats = mergedFields();
    const values = {};
    T.FIELDS.forEach((f) => {
      const s = stats[f.id];
      values[f.id] = { value: s ? s.value : T.vigourAt(f, state.month), enough: s ? s.enough : true };
    });
    gmap.setFieldValues(values);
  }

  function renderAll() {
    renderTimeline();
    renderFields();
    renderRight();
    renderLegend();
    renderFoot();
    renderMapTag();
    renderMapValues();
  }

  /* ------------------------------------------------------------- actions */
  function selectField(id, opts) {
    opts = opts || {};
    const f = T.fieldById(id);
    state.fieldId = f.id;
    if (gmap) gmap.setSelected(f.id);

    if (state.layer === 'drone' && f.id !== 'A' && !opts.silent) {
      setLayer('sat', { silent: true });
      toast(f.name + ' is outside the drone scan — showing 10 m satellite');
    }

    renderFields();
    renderRight();
    renderLegend();
    if (opts.focus && gmap) gmap.focusField(f.id);
  }

  function setLayer(layer, opts) {
    opts = opts || {};
    if (layer === state.layer) return;
    state.layer = layer;
    $$('#layerSeg button').forEach((b) => {
      const on = b.getAttribute('data-layer') === layer;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });

    if (layer === 'drone') {
      state.fieldId = 'A';
      gmap.setSelected('A');
      const start = async () => {
        if (!cache.drone.raster || cache.drone.month !== state.month) await loadDrone();
        if (!cache.drone.raster) { setLayer('sat', { silent: true }); return; }
        gmap.setLayer('drone');
        gmap.focusField('A');
        applyOverlay();
        renderAll();
      };
      start();
    } else {
      gmap.setLayer('sat');
      gmap.fit({ pad: 130, animate: true, maxScale: 0.3 });
      applyOverlay();
      renderAll();
    }
    if (!opts.silent) {
      toast(layer === 'drone' ? 'Drone layer · 25 cm/px · Field A' : 'Satellite layer · 10 m/px');
    }
  }

  function setIndex(index) {
    state.index = index;
    $$('#indexChips button').forEach((b) => {
      const on = b.getAttribute('data-index') === index;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });

    const heavy = state.layer === 'drone' && index !== 'rgb' && index !== 'exg';
    if (heavy) {
      showLoader('Rendering ' + T.INDEX[index].label, '25 cm raster · per-pixel RGB index');
      setTimeout(() => {
        applyOverlay();
        hideLoader();
        renderLegend();
      }, 40);
    } else {
      applyOverlay();
      renderLegend();
    }
  }

  function applyOverlay() {
    if (!gmap) return;
    const c = cache[state.layer];
    if (state.index === 'rgb' || !c.raster) {
      gmap.setOverlay(null);
      return;
    }
    const key = state.layer + ':' + state.index + ':' + state.month;
    if (overlayState.key !== key || overlayState.raster !== c.raster) {
      const data = state.index === 'exg' ? c.exg : window.Imagery.computeIndex(c.raster, state.index);
      overlayState = { key: key, canvas: data.canvas, values: data.values, raster: c.raster };
    }
    gmap.setOverlay(overlayState.canvas, overlayState.values, overlayState.raster, state.opacity / 100);
  }

  function setMonth(month) {
    state.month = clamp(month, 0, 11);
    renderTimeline();
    renderMapTag();
    clearTimeout(monthTimer);
    monthTimer = setTimeout(() => {
      ensureSat(state.month);
      applyOverlay();
      renderAll();
      if (state.layer === 'drone' && cache.drone.month !== state.month) {
        loadDrone().then(() => {
          if (state.layer === 'drone') {
            applyOverlay();
            renderAll();
          }
        });
      }
    }, 170);
  }

  /* ---------------------------------------------------------------- alerts */
  function buildAlerts() {
    el.alertsPopList.innerHTML = T.ESTATE_ALERTS.map((a) =>
      '<button type="button" class="alert-row ' + (a.level === 'high' ? 'high' : '') + '" data-field="' + a.fieldId + '">' +
        '<i></i><div><strong>' + a.title + '</strong><span>' + a.detail + '</span></div><em>' + a.when + '</em></button>'
    ).join('');
    $$('.alert-row', el.alertsPopList).forEach((row) => {
      row.addEventListener('click', () => {
        selectField(row.getAttribute('data-field'), { focus: true });
        closeAlerts();
      });
    });
    const pinned = T.ESTATE_ALERTS.map((a, i) => ({
      id: 'pin' + i,
      fieldId: a.fieldId,
      label: a.title,
      level: a.level,
      dx: [-80, 110, -90][i] || 0,
      dy: [95, -80, 85][i] || 0,
    }));
    gmap.setPins(pinned);
  }

  function openAlerts() {
    el.alertsPop.hidden = false;
    el.alertsBtn.setAttribute('aria-expanded', 'true');
  }
  function closeAlerts() {
    el.alertsPop.hidden = true;
    el.alertsBtn.setAttribute('aria-expanded', 'false');
  }
  function toggleAlerts() {
    if (el.alertsPop.hidden) openAlerts(); else closeAlerts();
  }

  /* ---------------------------------------------------------------- report */
  function openReport() {
    const f = T.fieldById(state.fieldId);
    const s = statsFor(f.id);
    const h = healthOf(s.value);
    const rank = rankOf(f.id, mergedFields());

    $('#reportEyebrow').textContent = 'Field report · ' + f.section;
    $('#reportTitle').textContent = f.name;
    $('#reportScore').textContent = s.value.toFixed(2);
    $('#reportHealth').textContent = h.label + ' · rank ' + rank.rank + ' of ' + rank.total;
    $('#reportHealth').style.color = s.value >= 0.62 ? 'var(--lime-soft)' : s.value >= 0.45 ? 'var(--amber)' : 'var(--red)';

    $('#reportStats').innerHTML = [
      ['Area', f.areaHa.toFixed(1) + ' ha'],
      ['Clone', f.clone],
      ['Plants', f.plants.toLocaleString('en-US')],
      ['Elevation', f.elevation + ' m'],
      ['Shade', f.shadePct + '%'],
      ['Last scan', f.lastScan.replace(' 2026', '')],
    ].map((row) => '<div><span>' + row[0] + '</span><b>' + row[1] + '</b></div>').join('');

    $('#reportIndex').innerHTML = ['exg', 'gli', 'vari', 'ngrdi'].map((k) => {
      const val = s[k] == null ? 0 : s[k];
      return '<div class="index-row"><span>' + T.INDEX[k].label + '</span>' +
        '<span class="bar"><i style="width:' + Math.round(clamp(val, 0, 1) * 100) + '%"></i></span>' +
        '<b>' + val.toFixed(2) + '</b></div>';
    }).join('');

    $('#reportReadings').innerHTML = [
      ['Soil pH', f.soilPh.toFixed(1)],
      ['Moisture', f.moisture + '% VWC'],
      ['Prune cycle', f.prune],
      ['Plucking', f.plucking],
      ['Yield est.', f.yieldEst + ' kg/ha'],
      ['Scan GSD', f.scanGsd],
      ['Scan coverage', Math.round((s.coverage || 0.9) * 100) + '%'],
      ['Stressed', Math.round((s.stressedPct || 0) * 100) + '%'],
    ].map((row) => '<div><dt>' + row[0] + '</dt><dd>' + row[1] + '</dd></div>').join('');

    $('#reportNote').textContent = f.note;

    el.modal.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeReport() {
    el.modal.hidden = true;
    document.body.style.overflow = '';
  }

  function exportCsv() {
    const f = T.fieldById(state.fieldId);
    const s = statsFor(f.id);
    const trend = T.trendFor(f);
    const rows = [
      ['TeaSight field report'],
      ['Field', f.name],
      ['Section', f.section],
      ['Clone', f.clone],
      ['Area (ha)', f.areaHa],
      ['Elevation (m)', f.elevation],
      ['Plants', f.plants],
      ['Soil pH', f.soilPh],
      ['Moisture (%VWC)', f.moisture],
      ['Shade (%)', f.shadePct],
      ['Last drone scan', f.lastScan],
      ['Layer', state.layer === 'drone' ? 'Drone 25 cm' : 'Sentinel-2 10 m'],
      ['ExG vigour (0-1)', s.exg.toFixed(3)],
      ['GLI (0-1)', s.gli.toFixed(3)],
      ['VARI (0-1)', s.vari.toFixed(3)],
      ['NGRDI (0-1)', s.ngrdi.toFixed(3)],
      [],
      ['Month', 'Canopy vigour'],
      ...T.MONTHS.map((m, i) => [m, trend[i].toFixed(3)]),
    ];
    const csv = rows.map((r) => r.map((c) => '"' + String(c) + '"').join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'teasight-' + f.id.toLowerCase() + '-' + monthName(state.month).toLowerCase() + '-2026.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    toast('Field report exported as CSV');
  }

  /* ------------------------------------------------------------------ bind */
  function bindEvents() {
    $$('#layerSeg button').forEach((b) => {
      b.addEventListener('click', () => setLayer(b.getAttribute('data-layer')));
    });
    $$('#indexChips button').forEach((b) => {
      b.addEventListener('click', () => setIndex(b.getAttribute('data-index')));
    });

    el.opacityRange.addEventListener('input', () => {
      state.opacity = Number(el.opacityRange.value);
      el.opacityOut.textContent = state.opacity + '%';
      if (overlayState.canvas) {
        gmap.setOverlay(overlayState.canvas, overlayState.values, overlayState.raster, state.opacity / 100);
      }
    });

    el.monthRange.addEventListener('input', () => {
      const m = Number(el.monthRange.value);
      state.month = m;
      el.monthLabel.textContent = monthName(m) + ' 2026';
      $$('.timeline-ticks span').forEach((span, i) => span.classList.toggle('on', i === m));
      renderMapTag();
    });
    el.monthRange.addEventListener('change', () => setMonth(Number(el.monthRange.value)));

    $('#zoomIn').addEventListener('click', () => gmap.zoomAt(1.35));
    $('#zoomOut').addEventListener('click', () => gmap.zoomAt(1 / 1.35));
    $('#zoomFit').addEventListener('click', () => {
      if (state.layer === 'drone') gmap.focusField('A');
      else gmap.fit({ pad: 130, animate: true, maxScale: 0.3 });
    });

    el.searchInput.addEventListener('input', () => {
      state.search = el.searchInput.value;
      renderFields();
    });

    el.sortFields.addEventListener('click', () => {
      state.sort = state.sort === 'vigour' ? 'name' : 'vigour';
      el.sortFields.innerHTML = (state.sort === 'vigour' ? 'Vigour' : 'Name') +
        ' <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 4 5 6.5 7.5 4" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>';
      renderFields();
    });

    el.alertsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleAlerts();
    });
    $('#alertsPopFoot').addEventListener('click', () => {
      closeAlerts();
      selectField('C', { focus: true });
      toast('Jumped to the highest-priority alert');
    });
    document.addEventListener('click', (e) => {
      if (el.alertsPop.hidden) return;
      if (!el.alertsPop.contains(e.target) && e.target !== el.alertsBtn) closeAlerts();
    });

    $('#openReport').addEventListener('click', openReport);
    $('#exportCsv').addEventListener('click', exportCsv);
    $$('#reportModal [data-close]').forEach((n) => n.addEventListener('click', closeReport));

    $('#indexInfoBtn').addEventListener('click', () => {
      const def = T.INDEX[state.index];
      if (state.index === 'rgb') return toast('True colour RGB composite · no vegetation index applied');
      toast(def.label + ' · ' + def.formula);
    });
    $('#alertInfoBtn').addEventListener('click', () => toast('Agronomy alerts are logged from drone + field scouting'));

    $('#weatherBtn').addEventListener('click', () => toast('Sylhet · 28°C, partly cloudy · 41 mm rain in the last 7 days'));
    $('#estateSwitch').addEventListener('click', () => toast('Estate switching is coming with the multi-garden plan'));
    $('#farmSwitch').addEventListener('click', () => toast('Showing all six managed sections'));
    $('#allFlights').addEventListener('click', () => toast('3 surveys on record · next drone slot Friday 08:00'));

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (!el.modal.hidden) closeReport();
        closeAlerts();
      }
      if (e.key === '/' && document.activeElement !== el.searchInput) {
        e.preventDefault();
        el.searchInput.focus();
      }
    });

    document.addEventListener('click', (e) => {
      if (e.target.closest && e.target.closest('[data-close]') && !el.modal.hidden) closeReport();
    });
  }

  /* ------------------------------------------------------------------ init */
  async function init() {
    bindEls();
    bindEvents();
    renderTimeline();
    renderFlights();

    gmap = new window.GardenMap($('#mapCanvas'), $('#mapWrap'), {
      onSelect: (id) => selectField(id, { focus: false }),
      onPin: (pin) => {
        selectField(pin.fieldId, { focus: true });
        toast(pin.label);
      },
      onHover: (field, clientX, clientY, info) => {
        if (info) {
          const def = T.INDEX[state.index];
          const val = info.value != null && state.index !== 'rgb'
            ? '   ' + def.label + ' ' + info.value.toFixed(2)
            : '';
          el.coords.textContent = info.lat.toFixed(5) + '° N   ' + info.lon.toFixed(5) + '° E' + val;
        } else {
          el.coords.textContent = '24.87900° N   91.88300° E';
        }
        if (!field) { el.mapTip.hidden = true; return; }
        const s = statsFor(field.id);
        el.tipName.textContent = field.name;
        el.tipVal.textContent = s.value.toFixed(2);
        el.tipArea.textContent = field.areaHa.toFixed(1) + ' ha';
        const rect = $('#mapWrap').getBoundingClientRect();
        el.mapTip.hidden = false;
        el.mapTip.style.left = Math.min(clientX - rect.left, rect.width - 170) + 'px';
        el.mapTip.style.top = Math.min(Math.max(clientY - rect.top, 64), rect.height - 40) + 'px';
      },
    });

    buildAlerts();

    showLoader('Building 10 m mosaic', 'Sylhet cluster · Sentinel-2 L2A · 720 × 540 px');
    await pause(80);

    try {
      ensureSat(state.month);
      gmap.setSatellite(cache.sat.raster);
      gmap.fit({ pad: 130, animate: false, maxScale: 0.3 });
      gmap.setSelected(state.fieldId);
      hideLoader();
      applyOverlay();
      renderAll();
      selectField(state.fieldId, { silent: true });
      setTimeout(() => {
        if (!sessionStorage.getItem('teasight-welcomed')) {
          sessionStorage.setItem('teasight-welcomed', '1');
          toast('Tip: switch to the Drone layer for a 25 cm scan of Field A');
        }
      }, 1600);
    } catch (err) {
      console.error(err);
      el.loaderTitle.textContent = 'Scene could not be built';
      el.loaderSub.textContent = 'Reload the page to try again';
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
