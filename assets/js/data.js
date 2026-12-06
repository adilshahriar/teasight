/* =========================================================================
   TeaSight — demo estate dataset
   Local metric coordinate system: origin = 24.8790 N, 91.8830 E (Sylhet).
   +x meters east, +y meters north. Satellite scene: 4.8 km x 3.6 km.
   ========================================================================= */
(function () {
  'use strict';

  const ORIGIN = { lat: 24.8790, lon: 91.8830 };

  const SATELLITE = {
    gsd: 10,                 // meters per pixel
    width: 720,              // 7.2 km
    height: 540,             // 5.4 km
    left: -3600,
    top: 2700,
  };

  const DRONE = {
    gsd: 0.25,               // meters per pixel
    left: 15, top: 340,      // north-west corner
    width: 2080,
    height: 1560,            // 520 m x 390 m footprint
  };

  // monthly growth response, Jan .. Dec 2026
  const SEASON = [0.80, 0.76, 0.71, 0.74, 0.85, 0.94, 1.00, 0.97, 0.93, 0.87, 0.81, 0.77];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MONTH_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  const INDEX = {
    rgb:   { id: 'rgb',   label: 'True colour', long: 'True colour', unit: '', min: 0, max: 1 },
    exg:   { id: 'exg',   label: 'ExG',   long: 'Excess green',  formula: '2G − R − B  (channels scaled 0–1)', min: 0.06, max: 0.60, unit: '', weight: 1 },
    gli:   { id: 'gli',   label: 'GLI',   long: 'Green leaf index', formula: '(2G − R − B) / (2G + R + B)', min: 0.08, max: 0.42, unit: '', weight: 1 },
    vari:  { id: 'vari',  label: 'VARI',  long: 'Visible atmospherically resistant', formula: '(G − R) / (G + R − B)', min: 0.02, max: 0.50, unit: '', weight: 1 },
    ngrdi: { id: 'ngrdi', label: 'NGRDI', long: 'Normalised green-red difference', formula: '(G − R) / (G + R)', min: 0.04, max: 0.34, unit: '', weight: 1 },
  };

  const COLORMAP = [
    [0.00, [171, 52, 42]],
    [0.22, [205, 110, 52]],
    [0.42, [227, 167, 66]],
    [0.62, [176, 214, 88]],
    [0.82, [122, 222, 96]],
    [1.00, [198, 255, 190]],
  ];

  const FIELDS = [
    {
      id: 'A', code: 'A', section: 'Section 04', name: 'Malnicherra North',
      clone: 'BT2', areaHa: 12.5, elevation: 42, plants: 38400,
      shadePct: 28, soilPh: 4.8, moisture: 34, prune: 'Aug 2026',
      plucking: 'Round 14', yieldEst: 1850, base: 0.92, drone: true,
      lastScan: '30 Nov 2026', scanGsd: '25 cm',
      center: [285, 150],
      poly: [[60, 10], [300, -40], [470, 60], [490, 250], [300, 330], [90, 270]],
      note: 'North-facing terrace with even bush density. Canopy is ahead of the estate average after the November showers. Keep the shade-tree pruning light on the upper row to protect against midday stress.',
      actions: ['Selective plucking on the north terrace', 'Lift shade pruning to 40% on row 3', 'Re-scan after plucking round 15'],
      recommendation: 'Schedule selective plucking on the north terrace; canopy is ahead of the estate average.',
      alerts: [
        { title: 'Shade tree pruning due', detail: 'Upper terrace · 0.3 ha', level: 'low', when: '2d' },
        { title: 'Moisture holding well', detail: '34% VWC · above threshold', level: 'ok', when: 'now' },
      ],
    },
    {
      id: 'B', code: 'B', section: 'Section 02', name: 'Lakkatura Bowl',
      clone: 'TV1', areaHa: 8.4, elevation: 31, plants: 25200,
      shadePct: 34, soilPh: 4.5, moisture: 29, prune: 'Jul 2026',
      plucking: 'Round 12', yieldEst: 1610, base: 0.79, drone: false,
      lastScan: '22 Nov 2026', scanGsd: '40 cm',
      center: [-300, 200],
      poly: [[-500, 90], [-330, 40], [-170, 110], [-160, 270], [-310, 350], [-490, 290]],
      note: 'Bowl-shaped block holds morning humidity. Canopy fairly uniform, with slightly slower recovery on the western edge where drainage is poor.',
      actions: ['Clear the western drainage channel', 'Monitor for grey blight after rain'],
      recommendation: 'Clear the western drainage channel before the next rain band; standing water is slowing recovery.',
      alerts: [
        { title: 'Plucking round overdue', detail: 'Round 12 · 2 days late', level: 'low', when: '2d' },
      ],
    },
    {
      id: 'C', code: 'C', section: 'Section 07', name: 'Dholoi Valley',
      clone: 'TV23', areaHa: 6.2, elevation: 26, plants: 18600,
      shadePct: 41, soilPh: 4.3, moisture: 22, prune: 'Sep 2026',
      plucking: 'Paused', yieldEst: 1180, base: 0.55, drone: false,
      lastScan: '22 Nov 2026', scanGsd: '40 cm',
      center: [-340, -190],
      poly: [[-540, -270], [-360, -330], [-200, -265], [-190, -120], [-350, -45], [-520, -130]],
      note: 'Blister blight lesions expanded across the shaded lower half after four consecutive wet days. Canopy density is down 18% against the October baseline. Hold plucking in the affected rows.',
      actions: ['Spot-spray 2.1 ha with copper-based fungicide', 'Pause plucking in rows 4–9', 'Re-scan in 5 days'],
      recommendation: 'Spot-spray 2.1 ha for blister blight and pause plucking in rows 4–9 until the next dry window.',
      alerts: [
        { title: 'Blister blight spreading', detail: '2.1 ha · rows 4–9', level: 'high', when: '4h' },
        { title: 'Canopy density −18%', detail: 'vs October baseline', level: 'medium', when: '1d' },
      ],
    },
    {
      id: 'D', code: 'D', section: 'Section 05', name: 'Noorjahan Slope',
      clone: 'P126', areaHa: 9.1, elevation: 48, plants: 27300,
      shadePct: 22, soilPh: 4.9, moisture: 21, prune: 'Aug 2026',
      plucking: 'Round 13', yieldEst: 1720, base: 0.87, drone: false,
      lastScan: '18 Nov 2026', scanGsd: '40 cm',
      center: [250, -215],
      poly: [[40, -340], [240, -385], [420, -305], [432, -130], [250, -52], [60, -115]],
      note: 'Warm south-facing slope. Vigour is strong but soil moisture has fallen to 21% VWC. The eastern corner dries out first and shows early red-spider-mite pressure.',
      actions: ['Irrigate eastern corner · 0.8 ha', 'Check mite traps on 6 sentinel bushes'],
      recommendation: 'Irrigate the eastern corner (0.8 ha) this week; moisture is below the 25% trigger for P126.',
      alerts: [
        { title: 'Soil moisture below threshold', detail: '21% VWC · trigger 25%', level: 'medium', when: '6h' },
        { title: 'Mite pressure building', detail: 'East corner · sentinel traps', level: 'low', when: '1d' },
      ],
    },
    {
      id: 'E', code: 'E', section: 'Research', name: 'Tea Research Block',
      clone: 'TV9', areaHa: 4.8, elevation: 36, plants: 14400,
      shadePct: 30, soilPh: 5.0, moisture: 36, prune: 'Jun 2026',
      plucking: 'Round 15', yieldEst: 2040, base: 1.0, drone: false,
      lastScan: '30 Nov 2026', scanGsd: '25 cm',
      center: [-35, 435],
      poly: [[-180, 360], [-30, 330], [110, 375], [100, 505], [-50, 545], [-170, 480]],
      note: 'Irrigated clonal trial under 30% shade. Canopy vigour is the strongest on the estate and the block is used as the reference for index calibration.',
      actions: ['Continue weekly index calibration flights', 'Hold nitrogen until January'],
      recommendation: 'Hold nitrogen until January — canopy is saturated and the trial is tracking above the yield curve.',
      alerts: [
        { title: 'Reference block nominal', detail: 'Calibration within 2%', level: 'ok', when: 'now' },
      ],
    },
    {
      id: 'F', code: 'F', section: 'Section 09', name: 'Baghbari Terrace',
      clone: 'BT2', areaHa: 7.6, elevation: 33, plants: 22600,
      shadePct: 26, soilPh: 4.4, moisture: 26, prune: 'Sep 2026',
      plucking: 'Round 11', yieldEst: 1390, base: 0.69, drone: false,
      lastScan: '16 Nov 2026', scanGsd: '40 cm',
      center: [660, 120],
      poly: [[500, 20], [660, -30], [800, 40], [810, 190], [660, 270], [510, 200]],
      note: 'Mite hotspots on the dry eastern terrace. Two irrigation lines were replaced last month and pressure is easing on the northern half.',
      actions: ['Spot-treat 1.4 ha for red spider mite', 'Re-check after 7 days'],
      recommendation: 'Spot-treat 1.4 ha for red spider mite; the eastern terrace is still 6°C warmer at midday.',
      alerts: [
        { title: 'Red spider mite hotspots', detail: '1.4 ha · east terrace', level: 'high', when: '8h' },
        { title: 'Irrigation lines replaced', detail: 'North half · recovering', level: 'ok', when: '5d' },
      ],
    },
  ];

  const FLIGHTS = [
    {
      id: 'f1', name: 'A Scan', fieldId: 'A', field: 'Malnicherra North', date: '30 Nov 2026',
      meta: '42 m AGL · 25 cm/px · 12.4 ha', sensor: 'MicaSense RedEdge-P', pilot: 'S. Karim',
      coverage: 96, duration: '18 min',
    },
    {
      id: 'f2', name: 'B Scan', fieldId: 'C', field: 'Dholoi Valley', date: '22 Nov 2026',
      meta: '60 m AGL · 40 cm/px · 6.1 ha', sensor: 'DJI Mavic 3M', pilot: 'N. Ahmed',
      coverage: 88, duration: '12 min',
    },
    {
      id: 'f3', name: 'A Scan', fieldId: 'E', field: 'Tea Research Block', date: '18 Nov 2026',
      meta: '55 m AGL · 30 cm/px · 4.7 ha', sensor: 'MicaSense RedEdge-P', pilot: 'S. Karim',
      coverage: 99, duration: '14 min',
    },
  ];

  const ESTATE_ALERTS = [
    { fieldId: 'C', title: 'Blister blight spreading', detail: 'Dholoi Valley · 2.1 ha', level: 'high', when: '4h' },
    { fieldId: 'F', title: 'Red spider mite hotspots', detail: 'Baghbari Terrace · 1.4 ha', level: 'high', when: '8h' },
    { fieldId: 'D', title: 'Soil moisture below threshold', detail: 'Noorjahan Slope · 21% VWC', level: 'medium', when: '6h' },
  ];

  const HERO_STATS = {
    canopyCover: 78,
    stressedHa: 3.2,
    lastPass: '24 Nov',
    temperature: 28,
    humidity: 64,
    rainfall7d: 41,
  };

  // Deterministic pseudo random helper used by imagery + charts
  function rng(seed) {
    let s = seed >>> 0;
    return function () {
      s = (s + 0x6D2B79F5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function fieldById(id) {
    return FIELDS.find(function (f) { return f.id === id; }) || FIELDS[0];
  }

  function vigourAt(field, month) {
    const season = SEASON[month] || 1;
    return Math.max(0.05, Math.min(1, field.base * season));
  }

  function trendFor(field) {
    const r = rng(97 + field.id.charCodeAt(0) * 31);
    return SEASON.map(function (s, i) {
      const noise = (r() - 0.5) * 0.05;
      return Math.max(0.05, Math.min(1, field.base * s + noise));
    });
  }

  window.TS = {
    ORIGIN: ORIGIN,
    SATELLITE: SATELLITE,
    DRONE: DRONE,
    SEASON: SEASON,
    MONTHS: MONTHS,
    MONTH_FULL: MONTH_FULL,
    INDEX: INDEX,
    COLORMAP: COLORMAP,
    FIELDS: FIELDS,
    FLIGHTS: FLIGHTS,
    ESTATE_ALERTS: ESTATE_ALERTS,
    HERO_STATS: HERO_STATS,
    rng: rng,
    fieldById: fieldById,
    vigourAt: vigourAt,
    trendFor: trendFor,
  };
})();
