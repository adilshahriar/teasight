# TeaSight — Sylhet garden intelligence

A self-contained, browser-based dashboard for a Sylhet tea estate. It pairs a 10 m
satellite mosaic of the garden cluster with a 25 cm drone orthomosaic of one block,
then computes RGB vegetation indices (ExG, GLI, VARI, NGRDI) per pixel and rolls
them up per field to support day-to-day agronomy decisions.

The visual language follows the supplied `Capture.PNG` reference: near-black green
surfaces, pale mint type, a bright lime accent, soft rounded cards, compact
label/value stat blocks and a full-width lime action button.

> **Demo data:** the imagery in this build is generated procedurally in the browser.
> Field names, alerts, readings and imagery are illustrative, not real Sentinel-2 or
> drone captures. See [Plugging in real data](#plugging-in-real-data).

## Run it

No build step, no server, no dependencies to install.

1. Open `index.html` in a modern browser (Chrome, Edge, Firefox, Safari).
2. Or from a terminal:

```powershell
start index.html
```

Google Fonts (Sora + Inter) load from the network when available; the CSS falls
back to system fonts offline. Everything else is local.

## What you can do

| Area | Interaction |
| --- | --- |
| **Satellite / Drone** | Switch between the 10 m garden mosaic and a 25 cm survey of Field A. The drone mosaic is generated on first use. |
| **Indices** | Toggle True colour, ExG, GLI, VARI and NGRDI. The overlay is computed from the rendered RGB pixels; the legend cursor tracks the selected field's mean. |
| **Opacity** | Blend the index overlay over the imagery from 0–100%. |
| **Map** | Drag to pan, wheel/pinch/double-click to zoom, use the +/−/fit controls. Field polygons are hoverable and clickable. Alert pins jump to their block. |
| **Timeline** | Scrub Jan–Dec 2026. Imagery, index values, trend, timeline label and last-pass date all update. |
| **Fields** | Search by name/section/clone, sort by vigour or name, or click a row to focus it on the map. |
| **Field panel** | Canopy vigour score, health state, area/clone/elevation, season trend chart (click a month), all four index means, recommendation and field alerts. |
| **Reports** | Open a field report for a printable summary, or export the current field's report and monthly trend as CSV. |
| **Alerts** | The bell opens the three estate-level alerts; selecting one focuses the relevant block. |

Keyboard: `/` focuses the field search, `Esc` closes the report modal or alerts popover.

## File layout

```
index.html                 dashboard markup
assets/css/styles.css      design system, layout, responsive rules
assets/js/data.js          estate metadata, field polygons, alerts, months
assets/js/imagery.js       synthetic satellite + drone scenes, index maths, masks
assets/js/charts.js        SVG trend chart + sparkline helpers
assets/js/map.js           canvas map engine (pan/zoom, layers, hit-testing, pins)
assets/js/app.js           state, panel rendering, layer/index/timeline wiring, CSV
```

Scripts are classic `<script>` tags (not ES modules) so the page works directly
from `file://`.

## How the demo imagery works

### Coordinate system

`data.js` defines a local metric grid:

- origin `24.8790° N, 91.8830° E` (Malnicherra, Sylhet)
- `+x` metres east, `+y` metres north
- satellite scene: 7.2 km × 5.4 km at 10 m/px, west edge `x = -3600`, north edge `y = 2700`
- drone scene: 520 m × 390 m at 0.25 m/px, west edge `x = 15`, north edge `y = 340`

Each field is a polygon in this grid. The same polygons are used to paint the
satellite scene, build the raster field mask, paint the drone scene and hit-test
map clicks, so every layer agrees.

### Scenes

`Imagery.generateSatellite(month)` paints a Sylhet-style landscape: tea parcels,
forest, paddy/scrub, streams, ponds, roads, the factory, villages, nurseries and
the six managed blocks. The six blocks use hedges, shade trees, tonal variation and
season-dependent canopy colour. A field mask is rasterised alongside the RGB image.

`Imagery.generateDrone(month)` paints the same landscape at 25 cm, adding
contour-following tea rows, bush-level highlights, paths, a hut, the pond, drainage
and shade trees inside Field A.

Both return:

```js
{
  canvas,        // HTMLCanvasElement with the rendered RGB scene
  mask,          // Uint8Array, one value per pixel: 0 = outside fields, 1..6 = field index
  left, top,     // scene origin in local metres
  gsd,           // metres per pixel
  width, height, // raster dimensions in pixels
  label          // 'sat' | 'drone'
}
```

### Indices

`Imagery.computeIndex(raster, id)` reads the RGB pixels and produces:

```js
{
  canvas,   // colourised overlay (transparent-free RGB)
  values,   // Uint8Array, normalised 0..255 per pixel
  summary   // mean, stressedPct, coverPct
}
```

The four indices are calculated from the same pixel channels:

- **ExG** = `2G − R − B` with channels scaled to 0–1
- **GLI** = `(2G − R − B) / (2G + R + B)`
- **VARI** = `(G − R) / (G + R − B)`
- **NGRDI** = `(G − R) / (G + R)`

Each is min–max normalised to 0–1 using the ranges in `TS.INDEX`. The overlay uses
a red → amber → lime → pale-mint ramp (`TS.COLORMAP`), with a little luminance
relief retained from the source pixels. The displayed score is the **ExG** mean;
the index bars show all four field means.

`Imagery.fieldStats(raster)` walks the mask once and returns per-field means,
coverage, stressed share and hectares. When the drone layer is active, its Field A
statistics replace the satellite value for that block.

### Seasonal variation

`TS.SEASON` holds a monthly growth factor (peak in July, low in March). It scales
the canopy colour when scenes are regenerated. The trend chart uses
`TS.trendFor(field)` with a stable per-field seed, then scales the curve so the
selected month matches the currently measured score.

## Plugging in real data

The UI only depends on the four raster contract fields plus the field metadata, so
the procedural generators can be swapped without touching `map.js` or `app.js`.

1. **Satellite base.** Replace `generateSatellite` with a reader for Sentinel-2 L2A
   bands B02/B03/B04. Either:
   - decode a GeoTIFF in the browser (`geotiff.js`, `@geomatico/geotiff` etc.) and
     draw a 10 m RGB composite into a canvas, or
   - fetch pre-rendered XYZ tiles for the same extent and composite them.

   Keep `left`, `top`, `gsd`, `width`, `height` consistent with the local metre grid.
2. **True colour and indices.** For a real pipeline, compute ExG/GLI/VARI/NGRDI
   from the actual band arrays and pass the colourised result to
   `GardenMap.setOverlay(canvas, values, raster, opacity)`. `values` must be a
   `Uint8Array` of normalised 0–255 scores in the same pixel order as the raster.
3. **Field mask.** Rasterise real field boundaries (GeoJSON → local metres) into a
   `Uint8Array` where 1..N identifies each field, in the same order as `TS.FIELDS`.
   `Imagery.fieldStats` will then aggregate the real index values automatically.
4. **Drone orthomosaic.** Replace `generateDrone` with a WebODM/ODM or Pix4D RGB
   orthomosaic for Field A. Reduce its resolution to a canvas that is practical for
   the browser (e.g. 4000–6000 px on the long edge), keep its bounds in local
   metres, and set `gsd` to the real ground sample distance. Render the overlay with
   the same mask/aggregation path.
5. **Live API / server.** `file://` works for the demo, but real tiles and imagery
   generally need HTTP(S) for CORS. Serve the folder with any static server or wire
   the fetch calls to your own backend. Keep credentials out of client code.
6. **Fields, alerts, readings.** Replace the `TS.FIELDS` objects in `data.js` with
   your own. Required keys are `id`, `code`, `name`, `section`, `clone`, `areaHa`,
   `center`, `poly`, `base`, `recommendation` and `alerts`; the other readings
   (`soilPh`, `moisture`, `shadePct`, `prune`, `plucking`, `yieldEst`, `elevation`,
   `plants`, `lastScan`, `scanGsd`) populate the report.

### Known demo limitations

- No backend, authentication or persistence; reloading resets state.
- Imagery is synthetic and seeded per month; it is not a calibrated agronomic
  product. Use the structure and UI as a starting point, not the numbers as advice.
- Index ranges and thresholds (`0.62` healthy, `0.45` watch) are tuned for this
  demo palette. Recalibrate against field scouting data before operational use.
- The drone sample is one block only; selecting another field while in drone mode
  switches back to satellite automatically.

## Design notes

- Palette: `#93FB58` lime accent, `#DCEDDF` mint text, near-black green surfaces,
  amber `#F0BC5E` for watch states, red `#FF7364` for stress.
- Type: Sora for display, Inter for UI and data.
- Layout: 292 px farm panel / flexible map / 334 px field panel at desktop width;
  the map keeps a minimum height and the side panels scroll. Breakpoints at 1440,
  1260, 1120 and 860 px progressively tighten or stack the columns.
- The map is a plain `<canvas>` engine with DPR-aware sizing, pointer-event pan,
  wheel/pinch zoom and `ResizeObserver`, so it has no mapping-library dependency.

## Attribution

Demo built for the TeaSight concept. Satellite concept: Sentinel-2 (ESA/Copernicus,
10 m). Drone concept: RGB orthomosaic at 25 cm. All imagery in this repository is
procedurally generated for demonstration.
