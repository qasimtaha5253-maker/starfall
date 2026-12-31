# Starfall — build plan

A seamless Earth-to-Universe explorer: one Three.js renderer, one continuous camera,
street level (≈1 m) out to the Local Group (≈10 Mly) with no loading screens.

This file is the living plan. Each phase ends with a commit; the checklist below is
kept in sync with what is actually in the repo.

---

## 1. Architecture

### 1.1 The precision problem

The scene spans ~10⁰ m to ~10²³ m. float32 (GPU) has ~7 significant digits, float64
(CPU) ~16. No single coordinate space works, so the engine uses:

1. **Hierarchical reference frames** (CPU, float64), each with a natural unit:

   | Frame id        | Origin          | Axes                                | Unit | Used by layer                |
   | --------------- | --------------- | ----------------------------------- | ---- | ---------------------------- |
   | `ecef`          | Earth centre    | Earth-fixed (rotates with Earth)    | m    | Earth (3D tiles + globe)     |
   | `ecliptic`      | Sun centre      | ecliptic & equinox J2000            | km   | Solar System                 |
   | `galactic`      | Galactic Centre | IAU galactic (x→GC from Sun, z→NGP) | ly   | Stars, Milky Way, nebulae    |
   | `extragalactic` | Galactic Centre | IAU galactic                        | Mly  | Local Group, nearby galaxies |

   The Sun sits at `SUN_GALACTIC = (-26 670 ly, 0, +68 ly)` in the galactic frame.

2. **Canonical camera state** is stored relative to an _anchor_ body (Earth-fixed
   when near Earth, body-centred inertial near another body, heliocentric
   otherwise), in metres, float64. The anchor is re-chosen automatically
   (sphere-of-influence rule); a re-anchor preserves the absolute position and
   orientation exactly, so it is invisible. Anchoring is what keeps a street view
   still while Earth spins and orbits at 30 km/s.

3. **Layered multi-pass rendering** (`src/engine/LayeredRenderer.ts`): every layer
   owns a `THREE.Scene` and a `THREE.PerspectiveCamera` that shares the master
   orientation and FOV but has its own near/far in its own units. Layers render
   far → near (extragalactic → galactic → solar → earth) into the same HDR buffer,
   clearing depth between passes. A layer that contributes nothing at the current
   scale is skipped.

4. **Floating origin / camera-relative rendering** inside each layer: the layer
   camera always sits at the origin; every object's transform is
   `(objectPos − cameraPos)` computed in float64 and only then handed to three.js.
   three.js builds `modelViewMatrix` on the CPU in float64, so tile meshes with ECEF
   (~6.4e6 m) transforms stay jitter-free at street level.
   The renderer uses a **logarithmic depth buffer**; custom shaders include the
   `logdepthbuf` chunks.

5. **Scale-based LOD & fading** (`src/engine/lod.ts`): each body computes its
   projected radius in pixels; representation cross-fades
   _full 3D (tiles / textured sphere) → lit sphere → point impostor_ across a pixel
   band so nothing pops. Layer visibility uses the same smooth ramps.

6. **Earth LOD chain**: Google Photorealistic 3D Tiles below ~1 000 km altitude,
   cross-faded with a textured globe (Blue Marble day, Black Marble night, clouds,
   specular ocean mask, atmospheric scattering) above. No Google key → globe plus a
   free satellite-imagery tile pyramid at all altitudes and a dev notice.

### 1.2 Engine ↔ UI split

- `src/engine/` + `src/layers/` + `src/nav/` are plain TypeScript classes driven by
  their own `requestAnimationFrame` loop. They never import React.
- `src/ui/` is React, used only for the HUD overlay.
- `src/state/store.ts` (Zustand) is the bridge: the engine publishes telemetry at
  ~10 Hz (altitude, speed, frame, lat/lon, heading, selection); the UI calls engine
  commands (`flyTo`, `setMode`, `select`, …) through a typed `EngineApi`.

### 1.3 Time

`SimClock` holds a Julian date (TT/UTC via astronomy-engine `AstroTime`) and a rate.
Default is real time. Planet positions, Earth rotation (GAST), axial tilt and Sun
direction all derive from it.

### 1.4 Navigation (`src/nav/`)

- **Orbit** (default): zoom-to-cursor along the pointer ray; step size proportional to
  distance to the nearest surface (exponential approach, so one gesture spans 20+
  orders of magnitude). Drag grabs and rotates the body under the pointer; right-drag /
  two-finger twist tilts and turns. Inertia on everything.
- **Fly-to**: van Wijk & Nuij optimal zoom-and-pan path in log-distance space, duration
  ∝ log(distance ratio); any input cancels.
- **Free-flight**: 6-DoF ship. Speed auto-scales with distance to nearest body.
  Soft collision keeps a minimum altitude over every body.
- **Opening intro** (`IntroFall`): a timed fall from deep space into the start view.

### 1.5 Data (`scripts/` → `public/data/`)

| Dataset                       | Source                                                         | Output                      |
| ----------------------------- | -------------------------------------------------------------- | --------------------------- |
| Stars (≈110k with parallax)   | HYG v4.1 (CC BY-SA 4.0, GitHub)                                | `stars.bin` + `stars.json`  |
| Planets/moons positions       | astronomy-engine (runtime) + JPL satellite mean elements       | `moons.json`                |
| Planets/moons physical data   | NASA fact sheets (curated)                                     | `src/data/bodies.ts`        |
| Local Group + nearby galaxies | VizieR McConnachie 2012 + UNGC → fallback LVDB (CC0) + OpenNGC | `galaxies.json`             |
| Notable deep-sky objects      | curated list, refined with OpenNGC                             | `objects.json`              |
| Asteroids / TNOs / Trojans    | JPL SBDB query API, 40 000 brightest by H                      | `asteroids.bin`             |
| Earth textures                | NASA Blue/Black Marble (public domain, GitHub mirrors)         | `textures/earth/*`          |
| Moon texture                  | NASA SVS CGI Moon Kit (public domain)                          | `textures/moon/moon.jpg`    |
| Sun + planet textures         | Solar System Scope (CC BY 4.0)                                 | `textures/planets/*`        |
| Milky Way backdrop            | ESA Gaia DR2 all-sky map (ESA/Gaia/DPAC, CC BY-SA 3.0 IGO)     | `textures/sky/milkyway.jpg` |

All of these are generated by `npm run data` (run by the Vercel build before
`vite build`) and are not committed.
`public/data/CREDITS.md` and the in-app Credits panel list every source and license.

---

## 2. Folder structure

```
api/                 Vercel serverless functions (places.ts)
public/
  data/              generated catalogs + CREDITS.md
  textures/          planet/earth/galaxy textures
  icons/             PWA icons
scripts/             Node data pipeline (npm run data)
src/
  engine/            frames, math, units, time, camera, LOD, layered renderer
    math/            float64 Vec3d / Mat3d / Quatd
  layers/            earth/ solar/ stars/ galaxy/ extragalactic/
  nav/               orbit, fly-to paths, free-flight, input
  data/              catalog types, loaders, web worker, body tables
  state/             zustand store, deep links, bookmarks, settings
  ui/                React HUD overlay (+ intro.ts, the opening intro)
```

---

## 3. Phase checklist

- [x] **0. Scaffold** — Vite + TS strict + React overlay + Three.js engine skeleton,
      ESLint/Prettier, Vitest, PLAN.md, `.env.example`, GitHub Actions CI.
- [x] **1. Engine core** — frames + float64 math with tests, layered multi-pass
      renderer, floating origin, orbit camera with distance-scaled zoom.
- [x] **2. Earth** — globe (atmosphere, day/night, city lights, clouds), Google 3D
      Tiles near the surface with cross-fade + attribution, zoom-to-cursor.
- [x] **3. Solar System** — Sun + bloom, planets, moons, rings, orbit lines, real
      positions.
- [x] **4. Stars** — HYG pipeline, worker binary loader, point sprites, labels.
- [x] **5. Galaxy & beyond** — Milky Way backdrop + exterior model, Local Group,
      transitions. Acceptance test: CN Tower → Local Group → back.
- [x] **6. Navigation** — fly-to, free-flight (desktop + mobile), collision, cancel.
- [x] **7. Features** — search, info panels + Wikipedia, bookmarks, deep links;
      plus Earth labels/borders by altitude, layer menu and Street View.
- [x] **8. Loading intro** (scope changed: the sci-fi HUD redesign, ambient audio,
      tours and cinematic mode were dropped) — starfield + STARFALL logo that
      falls into Earth orbit and doubles as the loading screen; "Tour" removed
      from the mode switcher; the ALT/SPD/REF/FRM/fps readout only with `?diag`.
- [x] **9. Gaia Sky-inspired features** (Gaia Sky is MPL 2.0: ideas reimplemented
      in our own code; any ported file keeps MPL 2.0 + credit in CREDITS.md;
      every new dataset's licence checked and credited):
  - [x] 1. Stars that move: proper motions + radial velocities (HYG, Gaia DR3
        where available), ±1 Myr time controls with presets, epoch + "Now".
  - [x] 2. Constellations: stick figures, IAU boundaries and names, following
        the moved stars.
  - [x] 3. Exoplanets (NASA Exoplanet Archive at build): searchable, orbiting
        their host stars, info panels.
  - [x] 4. Spacecraft: ISS + Hubble (satellite.js, refreshed), JWST, Voyager 1/2,
        Gaia (JPL Horizons), with orbits / trajectories, labels, panels, search.
  - [x] 5. Coordinate grids: equatorial / ecliptic / galactic.
  - [x] 6. Eclipses and shadows + "Upcoming eclipses" list.
  - [x] 7. Relativistic aberration, Doppler shift and beaming in free flight.
  - [x] 8. Photographic star glow, diffraction spikes, subtle lens flare.
  - [x] 9. Star colour modes with a legend.
- [x] **10. Polish & ship** — installable PWA, quality tiers, in-app credits panel,
      reduced-motion support, README, final QA.

---

## 4. Blockers, fallbacks & decisions log

- **Data is downloaded at build time, not committed.** `vercel.json` runs
  `npm run data && npm run build`. Downloads are cached in
  `node_modules/.cache/starfall-data` (kept by Vercel's build cache) or
  `scripts/.cache` locally. A failing source never fails the build: the step
  falls back (next source or placeholder) and prints a warning in the build log;
  the app logs a console warning when it uses a placeholder. Local dev without
  `npm run data` shows procedural placeholders. CI runs an informational probe of
  every source (`scripts/probe-sources.mjs`).
- **TypeScript 6.0** is used rather than 7.x because `typescript-eslint` currently
  supports `<6.1`.
- **Phase 1 notes.** three.js `Vector3`/`Matrix3`/`Quaternion` are used as the
  float64 CPU math types (they store JS doubles; `modelViewMatrix` is composed on
  the CPU in float64 and only then uploaded as float32). Earth rotation chain is
  verified against astronomy-engine's `ObserverVector` to < 5 m; geodetic maths
  against PROJ to < 1 mm.
- **Zoom model.** Zoom-in moves along the pointer ray toward the surface hit (or
  toward a body "snapped" near the pointer), so the point under the cursor stays
  fixed. Zoom-out rises radially from the body the zoom started on and relaxes
  the view toward it, so one long zoom frames street → Earth → Solar System →
  Galaxy → Local Group (Powers-of-Ten style) and zooming back in returns.
- **Phase 2 notes.**
  - The Earth globe lives in the Solar-System layer (km) and is always drawn;
    3D tiles live in the Earth layer (m) and are drawn on top with a dithered
    (screen-door) cross-fade between 3 000 km and 1 200 km altitude, so there is
    no transparency sorting and no pop. Clouds fade out as tiles take over.
  - Atmosphere: single-scattering Rayleigh/Mie ray march on a back-faced shell
    (works from space and from the ground). Tile materials are patched with a
    matching analytic aerial perspective, night darkening and sunset tint.
  - Fallback without `VITE_GOOGLE_MAPS_API_KEY`: `GeneratedSurfacePlugin` +
    `XYZTilesOverlay` drape EOX Sentinel-2 cloudless 2016 (CC BY 4.0) on the
    WGS84 ellipsoid; override with `VITE_IMAGERY_URL` / `VITE_IMAGERY_LEVELS`.
    A dev notice is shown. Neither Google nor EOX is reachable from the build
    container, so the tile path was verified with a locally generated Web
    Mercator pyramid (gitignored `public/dev-tiles`).
  - **Google logo:** Google's policy requires the official logo asset. Drop it at
    `public/attribution/google-logo.svg`; until then a text wordmark is shown.
- **Phase 3 notes.** Solar System Scope textures are downloaded at build time
  (see the real-data entry below); every planet keeps a procedural fallback
  surface (banded giants with turbulence and the Great Red Spot, Mars albedo + polar
  caps, cratered moons, Io's volcanoes, Europa's lineae, Pluto's heart).
  Saturn's rings use the real radial structure (C/B/A rings, Cassini Division,
  Encke/Keeler gaps, F ring) with planet shadow on the rings and ring shadow on
  the planet. Planet orbits are sampled from astronomy-engine (true eccentricity
  and inclination). The asteroid belt (12k) and Jupiter trojans are procedural
  Keplerian orbits solved on the GPU with real statistics and Kirkwood gaps.
  Photometry is verified against known magnitudes (Jupiter, Venus, full Moon).
- **Phase 4 notes.** `scripts/build-stars.mjs` converts HYG v4.1 (CC BY-SA 4.0)
  into a 20-byte-per-star binary (galactic ly relative to the Sun, absolute
  magnitude, B−V colour, flags) sorted brightest-first: 109 401 stars with known
  parallax, 2.2 MB. A Web Worker fetches and decodes it. Apparent magnitude is
  computed per star on the GPU from the camera position. Quality tiers draw a
  prefix of the sorted catalogue. The Sun is star #0 and hands over from the
  Solar-System layer beyond ~0.015 ly. Labels are an engine-driven DOM overlay
  (pooled elements, overlap rejection, transform-only writes).
- **Phase 5 notes.**
  - No licensed all-sky Milky Way panorama (ESA Gaia / ESO) is reachable from the
    build container. Instead, the interior backdrop is baked at runtime on the GPU
    by ray-marching the same galaxy model used for the exterior (stellar emission,
    dust extinction with reddening, bar/bulge, Reid et al. 2014 arms rescaled to
    R₀ = 8.18 kpc), in 16-row strips per frame. Superseded: the ESA Gaia DR2 map is now
    downloaded at build time and the bake is only the local-dev placeholder.
  - Exterior: particles sampled along the real arm curves (Web Worker), additive
    star light + multiplicative dust lanes, flux-conserving sub-pixel points.
    Cross-fades: backdrop 1.5→9 kly, exterior 2.5→16 kly, HYG stars 8→40 kly,
    Milky Way impostor 4→8 Mly.
  - 87 galaxies with real RA/Dec/distance/size/PA/axis ratio → oriented impostors
    (spiral, barred, elliptical, irregular, spheroidal shaders) → point sprites.
  - **Acceptance test (killer moment) passed in the headless browser:** one
    continuous scroll from 80 m beside the CN Tower to 43.8 Mly and back lands at
    43.6408°, −79.3871° (the zoom-out origin is remembered in Earth-fixed
    coordinates, so Earth's rotation during the trip is compensated). Frames at
    every scale rendered with no popping between layers (contact sheet reviewed).
  - Labels never capture pointer input (they were swallowing wheel events at the
    screen centre); taps are hit-tested against label boxes instead.
- **Phase 6 notes.** Fly-to uses the van Wijk & Nuij optimal path with a
  closed-form, cancellation-free "remaining distance" so a street → Andromeda →
  street flight stays metre-precise at both ends; the start is attached to the
  body being left (co-rotating if Earth-fixed) and the end to the target, so
  moving planets and the spinning Earth are tracked during the flight. Duration
  ∝ path length S (log-scale), clamped 2.2–14 s; reduced motion ≤ 2 s. Any input
  cancels. Targets are string ids (`body:`, `star:`, `galaxy:`, `object:`,
  `place:lat,lon,alt,heading,pitch;Name`) resolved by `TargetRegistry` — shared
  by search, info panels, and deep links. Free-flight speed = throttle ×
  altitude (0.02–20 altitudes/s, Shift ×10) with soft collision; mobile gets a
  joystick, thrusters and a throttle slider; desktop uses pointer lock.
- **Street-level fixes (post-Phase 6, from production feedback).**
  - Labels are hidden when below the horizon or behind any resolved body
    (ellipsoid ray test; Earth inflated to the local terrain height) and space
    labels fade out as the daytime sky brightens (Sun and Moon stay).
  - Haze: tone mapping switched from AgX to Khronos PBR Neutral (keeps photo
    colours), bloom threshold rises with sky brightness, and the extra aerial
    perspective on tiles scales with altitude (≈12 % at street level, full from
    ~400 km) and with view distance (nothing within ~2 km).
  - Performance: inside the atmosphere the sky is ray-marched into a 256×128
    horizon-weighted LUT once per frame instead of per pixel; sun attenuation
    on the globe is per-vertex; stars/galaxy/extragalactic layers skip in a
    bright sky or when only ground is in view; DPR caps 1 / 1.25 / 1.5, MSAA 2,
    tile error target in CSS px × DPR; a dynamic-resolution governor holds
    ~60 fps; terrain probes only after movement.
- **Real-data pipeline (post-Phase 6).**
  - Textures: Solar System Scope Sun/planets/Saturn ring (8k sources resized to
    4k), NASA SVS CGI Moon Kit LROC colour mosaic, ESA Gaia DR2 equirectangular
    sky map (galactic; longitude increases to the left, so the backdrop flips u).
    With the Gaia map present the procedural Milky Way bake never runs.
  - Galaxies: VizieR (McConnachie 2012, J/AJ/144/4; UNGC, J/AJ/145/101) is tried
    first. **CDS VizieR refuses requests from cloud networks** ("page
    unavailable" from this container and from GitHub Actions), so the pipeline
    falls back to the Local Volume Database (Pace 2025, CC0 — itself a
    compilation of McConnachie 2012, Karachentsev et al. and later papers) for
    positions, distances, magnitudes and half-light radii, enriched with OpenNGC
    (CC BY-SA 4.0) Hubble types, diameters, axis ratios, position angles and
    common names. 768 galaxies. The old transcribed list is kept only as the
    last-resort placeholder.
  - Asteroids: JPL SBDB query API, 40 000 brightest (H < 16, e < 1) with
    osculating elements propagated on the GPU from their own epoch; tiers draw
    12k / 25k / 40k. Includes main belt, Hildas, Jupiter Trojans and TNOs.
  - Moons: JPL Planetary Satellite Mean Elements (Laplace / equatorial /
    ecliptic frames, apsidal and nodal precession) for the 16 non-Galilean moons;
    the Moon and the Galilean moons keep astronomy-engine.
- **Phase 7a — search, info panels, bookmarks, deep links.**
  - One search bar: bundled catalogues first (Fuse.js, instant), then Google
    Places (New) Autocomplete → Place Details through `/api/places` (server key,
    session tokens, per-IP rate limit, short private cache only — Places content
    may not be cached by intermediaries), JPL SBDB through `/api/sbdb` (it sends
    no CORS headers; exact lookups ~1 s, name-prefix regex ~4 s), CDS Sesame
    from the browser (CDS refuses cloud IPs; same endpoints and mirrors as CDS's
    Aladin Lite), and lat/lon or RA/Dec coordinates. Results are grouped
    Earth / Solar System / Stars / Deep Sky, best group first.
  - Place framing by type (country → straight down from orbit, city → ~30 km,
    street → ~600 m, address → ~220 m) and, during the approach, the target's
    ground height is refined from the 3D tiles so close views don't end
    underground.
  - Sesame results reuse a catalogue object when position (and distance)
    match; otherwise galaxies with a redshift distance (comoving, H₀ = 70,
    Ωm = 0.3) join the extragalactic layer, and anything else gets a marker.
    Unknown distance: the camera flies out along the line of sight to an assumed
    distance and the info panel says so.
  - SBDB elements are requested with `full-prec` (the default output is rounded
    to ~4 significant digits — the asteroid catalogue now uses it too) and
    propagated with a two-body solver (elliptic, parabolic, hyperbolic).
  - Deep links: the hash follows the view (replaceState, 1 Hz) and links fly to
    their view on load; run-time objects carry their id (`/t/sbdb:1`).
    Bookmarks are saved links in localStorage with rename/delete.
  - The Vite dev server serves `api/*` through the same handlers.
- **Phase 7b — Earth labels, borders, layer menu.**
  - Natural Earth (public domain) is downloaded at build time: 1:50m coastline,
    1:10m country and province boundary lines (Douglas–Peucker simplified,
    chained, densified to ≤ 1° so chords hug the surface, int16 deltas: 0.9 MB),
    plus country label points, admin-1 label points and 7,342 populated places.
  - Borders are drawn by an `earth-overlay` layer after everything else (ECEF
    metres, no depth test) with a per-vertex horizon test against the ellipsoid;
    countries/coasts fade out below ~20 km, provinces between ~25 km and
    ~5,000 km.
  - Labels pick by web-map zoom from altitude (z = log₂(1.35e8 m / alt)) using
    Natural Earth's own min-zoom ranks. Near the ground, labels get their height
    from ray casts against the 3D tiles and are hidden when terrain or buildings
    block them (amortised: ≤ 6 height probes and ≤ 8 visibility rays per frame).
  - Street and neighbourhood names come from OpenFreeMap z14 vector tiles
    (3×3 around the camera, decoded in a worker with @mapbox/vector-tile + pbf);
    anchors every ~320 m along named streets, rotated to follow the street on
    screen. OSM attribution is shown while they are visible.
  - Layer menu: Borders / Cities & places / Street names (persisted). Tapping an
    Earth label flies there.
- **Phase 7c — Street View.**
  - Uses the Map Tiles API Street View endpoints with the same browser key as the
    3D tiles (no Maps JavaScript API): a `streetview` session, metadata by
    location (60 m, then 400 m) or pano id, and 512-px tiles.
  - The panorama is rendered in three.js as one sphere patch per tile (900 m
    radius, ENU frame, centre column = pano heading, tilt corrected about the
    lateral axis): zoom 2 first, then the sharpest zoom the GPU/tier allows
    (3 on low, else 4) drawn on top as tiles arrive — no giant texture uploads.
  - Pegman button (near the ground, key present) or `P`: the camera flies to eye
    level (ground from the tiles + 2.6 m) at the nearest panorama, then
    cross-fades in. Drag to look, wheel/pinch to zoom, on-screen arrows,
    ↑/↓ (or W/S) to step to linked panoramas with a cross-fade and a short glide,
    ←/→ to turn, Esc or the exit button to fade out and fly back up.
  - Attribution while a panorama is up: "Google Maps", the panorama's copyright
    and a "Report a problem with this image" link (bottom right), plus the
    capture date and address.
  - Behind an opaque panorama all other layers are skipped.
  - Verified with mocked Map Tiles responses (synthetic N/E/S/W panorama) in
    headless Chromium; real imagery needs the production key.
- **Phone fixes (post-Phase 7 feedback).**
  - "UI disappears when zooming in" could not be reproduced in Chromium mobile
    emulation (iPhone 13 / Pixel 7, touch, DPR 3, low-GPU-memory flags, real
    Google tiles): the overlay stayed in the DOM, on top and on screen. On real
    phones the likely triggers are GPU memory (all 4k textures — several hundred
    MB — plus 3D tiles), compositing of `backdrop-filter` layers over a
    full-screen WebGL canvas, and iOS page zoom (input focus under 16 px, pinch
    gestures). Defences: phones get 2048-px texture variants (`@2k`, built at
    data time), planet textures load on first sight, a 110–160 MB tile cache,
    no MSAA, DPR ≤ 1.5; WebGL context loss is handled (quality drops, toast);
    no backdrop-filter on touch screens; 16 px inputs; page-zoom gestures
    blocked and, if the page zooms anyway, the overlay is transformed onto the
    visible viewport; explicit z-order; every panel sits in an error boundary
    that re-mounts it. `?diag` shows resolution, GPU/tile memory, context
    losses, viewport zoom and the last UI error.
  - Regression test: `npm run test:e2e` (CI) pinch-zooms an emulated iPhone and
    Pixel from orbit to street level and hit-tests the overlay after each step,
    then forces a WebGL context loss/restore.
  - Zoom: the pivot is fixed at the start of each wheel/pinch gesture (stored
    body-fixed, so it turns with Earth) — no re-raycasting while tiles stream
    in; misses fall back to the globe, then a return-to-origin or snapped body,
    then free flight. Zoom is eased, clamped to 0.25 ln-units per frame, with
    pinch release inertia. Pinch updates are coalesced per frame and rotation /
    two-finger pan only engage past dead zones (9°, 18 px). Terrain that
    appears under the camera lifts it smoothly instead of popping.
  - Long-press on the ground (< 40 km) enters Street View there; one-time hint.
- **Night lighting.** Default ("Realistic lighting" off): the night globe gets a
  moonlight-like ambient (coastlines, terrain and clouds visible) and brighter
  city lights; 3D tiles — whose photos have daylight baked in — keep ≈ 75 %
  brightness with a cool tint near the ground, fading to ≈ 28 % from ~150 km.
  Auto-exposure meters the HDR frame (32×16 log-luminance, async read-back,
  centre-weighted, near-black excluded) and eases an exposure factor ahead of
  tone mapping; it never darkens below 1 and may lift only up to the night share
  of the view (sun elevation below the camera, or the unlit fraction of the
  visible disc from orbit), max 2×, none in deep space. "Realistic lighting"
  (layer menu → Display) restores true darkness and fixed exposure.
- **Deep-sky close-ups.** Searched stars and galaxies no longer vanish when
  zoomed into. Causes: deep-space zoom steps scaled with the distance to the
  Sun (hundreds of light-years per step near Betelgeuse), galaxy impostors
  faded out up close with nothing to replace them, and the float32 star
  catalogue is too coarse to render a disc.
  - Stars: radius from absolute magnitude + bolometric correction (Torres 2010)
    and temperature (spectral type, else the catalogue colour); a `closeup`
    layer draws the photosphere in float64 camera-relative space at its real
    radius — blackbody colour, limb darkening, granulation, corona glow and
    bloom — once the disc is resolved, and the catalogue point steps aside.
    Sesame-only stars with a parallax get the same treatment.
  - Galaxies: when visited (nearer to them than to the Milky Way's centre), a
    procedural particle model (spiral / barred / lenticular / elliptical /
    irregular, 16–60 k particles by quality tier) takes over from the impostor
    as the galaxy fills the view.
  - Navigation: the selected deep-sky object (or the galaxy being visited)
    becomes the zoom target when it is closer than any Solar-System surface:
    zoom-in heads for it and stops three radii above a star's surface or when
    a galaxy fills the view; zoom-out backs straight away from it; drag orbits
    around it; free glides elsewhere move at most half the distance to it.
  - Labels behind a close-up star's disc are hidden. On phones the info sheet
    starts compact (name, distances, actions; "More" for the rest) so the
    centred object stays visible.
  - Regression tests: `src/nav/deepZoom.test.ts` (star and galaxy stops,
    zoom-out, off-centre zoom, step size); verified in headless Chromium with
    Betelgeuse, Sirius, Andromeda, NGC 1300 and TRAPPIST-1 (Sesame-only).
- **Phone fixes, round 2.**
  - Touch gestures (Google Earth style): one finger pans the ground (a drag
    on the sky near the ground grabs the horizon, so it still pans level);
    pinch zooms; two-finger twist turns the heading; two-finger vertical drag
    tilts; any other two-finger drag pans. The recogniser locks each gesture
    to one action once it passes its threshold (7 % spread, 10° twist, 26 px
    common travel), so a pinch never tilts or rotates.
  - Zoom-out backs away from the ground point under the fingers / cursor,
    which stays exactly where it is (no more radial rise + turn below 2 Earth
    radii; Powers-of-Ten framing only beyond that).
  - The horizon is kept level (no roll) near any body; zoom steps solve for
    the orientation that is level and keeps the pivot under the pointer.
  - Tilt is clamped: never past straight down, at most ≈ 11° above the
    horizon, and a maximum tilt that shrinks with altitude (88° at street
    level → 35° from 3,000 km); a move back into range is always allowed.
  - Free flight: the speed limit follows the altitude at once and a frame
    may close at most 35 % of the gap to the surface — diving at Earth at
    full throttle used to tunnel through the planet and then accelerate away
    to ~10³¹ m. Velocity resets on jumps; the universe edge is enforced;
    looking around near a body never rolls.
  - Street View: touch look-around 1.5× faster.
  - Search: the dropdown closes on any tap outside it (map gestures
    included), when a flight starts and when a result is picked; touching
    the list hides the keyboard so it scrolls on its own (contained,
    `touch-action: pan-y`), and its touches never reach the map. The
    viewport guard no longer fights iOS's keyboard scrolling.
  - Panels (layers, bookmarks, info, credits, search results) are opaque and
    sit above the search bar, toolbar, HUD and labels; on phones layers,
    bookmarks and credits open as bottom sheets below the search bar, one at
    a time.
  - Orbit view on phones: phones that report few CPU cores got the low tier
    (1× resolution on 3× screens) and the governor could halve it again to
    chase 60 fps. Phones now render at ≥ 1.5× (≥ 1× under load), aim for a
    steady 30 fps and get a 128-segment globe. Border lines are softer,
    fade as the globe shrinks and compensate for upscaling.
  - Tests: `pinchGesture.test.ts` (gesture locking), `orbitTouch.test.ts`
    (zoom-out pivot, level horizon, tilt limits, twist, free-flight dive).
- **The observable universe.** Zoom-out now goes to 300 Gly: the whole
  observable universe as a ball (46.5 Gly comoving radius) centred on the Sun.
  - Data, built at deploy time by `scripts/build-cosmos.mjs` (all optional):
    2MRS (~44k galaxies; HEASARC TDAT, else VizieR), a spread-out SDSS
    spectroscopic subset (SkyServer SQL, DR18 then DR17) and the ESA Planck
    2013 CMB map (CC BY-SA 3.0 IGO), reprojected Mollweide → equirectangular
    in the build. Redshift → comoving distance (flat ΛCDM, H₀ 70, Ωm 0.3);
    Sun-centred galactic axes in Gly; 16 bytes per galaxy. Parsers are driven
    by each file's own header (none of these hosts is reachable from the dev
    container; verified on production via `data/manifest.json`).
  - Procedural cosmic web (illustrative, worker-generated, deterministic):
    within 1.6 Gly a Voronoi-like web (250 Mly cells, filaments 10–25 Mly
    thick, clusters, field galaxies) that fades out where 2MRS covers the sky
    and fills the Zone of Avoidance; beyond, a homogeneous population thinning
    out at the dark ages (44 Gly). 160k–420k points by tier.
  - `CosmosLayer` (drawn first): additive points with a zoom-relative
    exposure and depth fog for the web, each set fading in and out at its
    own scales (2MRS from 30 Mly, web 0.25–18 Gly, far universe from 1.5 Gly);
    the CMB shell at 45.7 Gly — a faint glowing ball from outside (brighter
    limb), a barely-there veil from inside; procedural CMB if the map is
    missing. Named galaxies fade out between 250 Mly and 1.5 Gly.
  - Labels by scale: Local Group, Virgo Supercluster, Great Attractor,
    Laniakea, Sloan Great Wall, "Observable universe edge" (on the rim), and
    "Observable Universe"; "You are here" stays at the centre. Targets
    (`universe:*`) are searchable, deep-linkable and fly-to-able; tapping the
    shell or the label opens the Observable Universe panel (size, age, why a
    sphere centred on us, which parts are real and which illustrative).
  - HUD distances switch to Gly beyond 1 billion light-years, marked
    "comoving".
  - Verified on production: 43,431 2MRS galaxies (HEASARC), 71,236 SDSS DR18
    galaxies (median 4.2 Gly, BOSS), Planck map reprojected. Follow-up: survey
    galaxies use a gentler (linear) falloff while inside the survey, the CMB
    reprojection samples just inside the ellipse (no white poles), 2MRS
    K-band luminosities are matched more leniently (the manifest records the
    catalogue's fields), and cosmic-scale flights use a pure-zoom path (the
    van Wijk form lost precision at Earth → 5 Gly ratios).
- **Touch gestures, round 3.** One finger only pans; two fingers only zoom,
  rotate or tilt (the two-finger pan from round 2 is gone).
  - A touch drag waits ~100 ms / 10 px for a possible second finger; a
    second finger within 350 ms of the first undoes whatever the first moved.
    A new one-finger drag cancels any zoom still easing out of a pinch.
  - Any two-finger drag with both fingers moving the same way (diagonals
    included) tilts by its vertical travel; while the fingers travel
    together, zoom needs a ~35 % spread change and rotation ~30° of twist, so
    a tilt's natural spread never becomes a zoom.
  - Tilt is eased toward the fingers every frame (no stepping), level, and
    clamped between straight down and the horizon.
  - Panning keeps the altitude exactly and caps ground speed near the
    horizon (grabs kilometres away no longer rush). Double-tap timing is
    tighter (tap ≤ 300 ms, second within 280 ms).
  - `?diag` shows the recognised gesture (pan / zoom / rotate / tilt /
    undecided / double-tap / long-press).
  - Tests: `inputManager.test.ts` drives the input manager with simulated
    touch sequences (staggered second fingers early and late, diagonal tilt
    with spread, tap-then-drag, pinch then one finger);
    `pinchGesture.test.ts`; `orbitTouch.test.ts` (constant-altitude pan,
    capped horizon grab, no zoom after a pinch, undo, smooth clamped tilt).
- **Globe camera (orbit controls, round 4).** Near a body (within 40 radii,
  body on screen) the orbit camera is a Google-Earth-style rig,
  `{ target on the surface, distance, heading, tilt }` (`src/nav/GlobeCamera.ts`),
  and the pose is rebuilt from it every frame — the camera's right axis is
  horizontal at the target, so there is no roll by construction and the
  per-frame levelling, re-aiming and slerps are gone.
  - Zoom (wheel / pinch): distance only. The target slides toward the point
    under the pointer (stored on the exact raised-ellipsoid surface the ray
    test uses) and a few correction steps put it back under the pointer to
    within a hundredth of a pixel. Heading and tilt never change.
  - One-finger / left drag: moves the target over the surface. On the ground
    the grabbed point follows the finger (speed capped near the horizon); on
    space beside the globe the target moves by the same amount per pixel as
    at the screen centre, so the globe turns the same way wherever the drag
    starts.
  - Twist / right-drag horizontal: heading only. Two-finger vertical drag /
    right-drag vertical / arrow keys: tilt only, clamped between straight down
    and the altitude's limit and kept above the ground (by distance, never by
    turning).
  - Far out the free camera takes over with a seamless hand-off: zoom glides
    along the pointer ray (zoom-out backs straight away along it, so what is
    under the pointer stays put; zoom magnetism snaps to a tiny body near the
    pointer, preferring the one last flown around, so zooming back in from
    300 Gly lands on Earth); drags orbit a selected deep-sky object or look
    around. No turn toward the body on zoom-out any more.
  - The globe state is re-derived from the camera whenever anything else
    moved it (flights, Street View, deep links), dropping any roll.
  - Tests (`orbitTouch.test.ts`): wheel zoom in and out at street, city and
    orbit level keeps heading and tilt to 1e-6 and the point under the cursor
    under it; 300 m → 14 m street zoom within 0.05 px; a drag starting on
    Earth and one on space beside it turn the globe the same way; no roll
    through mixed gestures; pan keeps altitude; undo; smooth clamped tilt.
- `npm audit` reports 4 moderate advisories in `workbox-build` → `glob`/`minimatch`
  (dev-only, used by `vite-plugin-pwa` at build time; not shipped to the browser).
- **Phase 8 re-scoped (user decision):** only the loading intro remains; the
  sci-fi HUD redesign, ambient audio, the tour system and cinematic mode are
  dropped (SPEC.md updated). The old Phase 9 polish becomes Phase 10, after a
  new Phase 9 of Gaia Sky-inspired features.
- **Opening intro (Phase 8).** `index.html` holds the intro's markup and
  critical CSS, so the starfield and STARFALL logotype paint before the app's
  code has loaded; an inline script hides it before first paint for deep links
  and for later visits in the same session (`sessionStorage`), and
  `src/ui/intro.ts` applies the same rule. While the Earth textures and the
  star / galaxy catalogues load (at most 12 s), a 2D-canvas starfield drifts
  outward. Then the logotype drops away into the centre of the screen and the
  3D camera falls (`src/nav/IntroFall.ts`): straight down at Toronto from
  2.4 million km to 20 000 km in 3.2 s (log-altitude, ease-out, heading
  unwinding 70° → 0), measured in real time so slow phones keep its length.
  Its last pose is `setInitialView()` itself, so the orbit camera takes over
  with no jump. The HUD and labels fade in as it lands. Any tap, click, key or
  wheel skips straight to the start view (captured, so the gesture never also
  moves the camera). `prefers-reduced-motion`: no fall, the overlay just fades
  once loaded. Tests: `introFall.test.ts` (ends exactly at the start view,
  monotonic and decelerating, skip, play rule) and the mobile e2e (the intro
  appears on a first visit and gets out of the way).
- **Cleanup:** "Tour" left the mode switcher (Orbit / Free-flight); the
  altitude / speed / reference / frame / fps readout is a diagnostics aid and
  only appears with `?diag`.
- **Moving stars and deep time (Phase 9.1).**
  - Data: `stars.bin` v2 adds each star's space velocity relative to the Sun
    (galactic, ly/yr; HYG's own vx/vy/vz from Hipparcos / Gliese proper
    motions and, for ~21k stars, radial velocities) and a "radial velocity
    known" flag. `stars-gaia.bin` holds Gaia DR3 proper motions and radial
    velocities for the Hipparcos stars (88.5k stars, 77.5k radial
    velocities), queried from the ESA Gaia Archive at build time
    (`hipparcos2_best_neighbour` ⋈ `gaia_source`, in 13 HIP-number chunks
    because a single query hits the archive's ~60 s limit and comes back
    truncated; cut-short chunks are detected and never cached). Gaia proper
    motions are used for G ≥ 5 (brighter stars saturate), Gaia radial
    velocities wherever present.
  - Licences: Gaia data are CC BY-NC 3.0 IGO, HYG is CC BY-SA 4.0, so the Gaia
    values live in their own file with their own credit and are combined in
    the browser (`src/data/starMotion.ts`, in the star worker). If the
    archive is down the build warns and the app uses HYG motions only.
  - Rendering: the star shader draws `position + velocity × (years since
J2000)`; labels, search targets, fly-to, info-panel distances and the
    close-up star all use the same moved positions. Motion is linear, as in
    star atlases and Gaia Sky (Galactic rotation bends paths by ~1° per Myr).
    Near a star you flew to, the camera rides along with it, also across time
    jumps.
  - Clock (`src/engine/time.ts`): float64 Unix ms (`Date` only reaches
    ±273k years), clamped to ±1 Myr from now (it stops at the limit).
    Planets and Earth's orientation follow it up to 1 day/s; faster, they hold
    still so the sky does not strobe, and catch up when the clock slows. They
    are computed only for 1000 BCE – 5000 CE (astronomy-engine's useful
    range) and shown at the limit beyond.
  - UI: a Time button opens a panel (bottom sheet on phones) with the epoch,
    Past / Future, play / pause, Now, rate presets (real time, 1 day/s,
    1 yr/s, 100 yr/s, 10k yr/s, 100k yr/s) and a signed-log scrubber over
    ±1 Myr; a pill above the mode switcher shows the epoch and a Now button
    whenever the clock is not at the present. Star info panels show proper
    motion, radial velocity and speed.
  - Tests: velocities from proper motion + RV match HYG's own; Gaia values
    replace components independently; Barnard's Star passes at 3.7–3.8 ly
    around AD 11,700 and α Centauri at ~3 ly ~28,000 years from now; the
    fastest star on the sky moves 10–11″/yr; the clock reaches ±1 Myr and
    holds the Solar System; Gaia chunk truncation is detected.
- **Constellations (Phase 9.2).**
  - Data: Stellarium's "modern" sky culture (`skycultures/modern/index.json`
    on GitHub; text and data CC BY-SA 4.0): the 88 IAU figures as polylines of
    Hipparcos numbers, Latin + English names, and the IAU boundaries (Delporte
    1930, digitised by P. Barbier) as 781 B1875 edges. The build maps the HIP
    numbers to `stars.bin` indices and writes `constellations.json`.
  - Boundaries are precessed B1875 → J2000 with the same rotation
    astronomy-engine uses in `Constellation()`; edges along a B1875 parallel
    are densified (1° steps), edges along an hour circle stay as their two
    ends (great circles, exact as chords). A test checks, edge by edge, that
    astronomy-engine puts the two named constellations on either side.
  - Figures are line segments between the catalogue stars, moved on the GPU by
    the same `position + velocity × years` as the stars: they distort over
    millennia and show their real depth when you fly away (dimmer there).
    Boundaries are drawn around the camera and, with the names, fade out over
    30–400 ly from the Sun, where they stop meaning anything.
  - Names sit at the mean direction of each figure's stars as seen from the
    camera (they follow the stars too); they are not tappable, so they never
    steal a tap from a star or planet.
  - Layers menu: Earth / Sky / Display sections; "Constellation figures",
    "Constellation names", "Constellation boundaries" (off by default,
    remembered).
  - Found on the way: HYG drops stars with an unusable Hipparcos parallax
    (`dist = 100000`), which left ~200 naked-eye stars out of the sky
    (β Phe, α Cam, κ Cas, μ Sgr…) and holes in 7 figures. Stars brighter than
    V = 7 among them are now kept at a distance estimated from the MK
    luminosity class (flag bit 3); their info panel says so.
- **Exoplanets (Phase 9.3).**
  - Data: the NASA Exoplanet Archive's Planetary Systems Composite Parameters
    (`pscomppars`), one TAP query at build time (~6.4k planets around ~4.8k
    stars), cached per ISO week so each weekly build picks up new planets; if
    the archive is down, the newest cached copy is used. Hosts are matched to
    the star catalogue by Hipparcos number, else by position (< 20″) and
    distance (within 35 %): ~900 are catalogue stars (Proxima Cen, ε Eri,
    51 Peg…) and move with them; the rest (e.g. TRAPPIST-1, too faint for the
    catalogue) are placed from the archive's RA/Dec/distance.
  - Orbits: real period, semi-major axis (else from Kepler's third law),
    eccentricity, inclination to the sky, argument of periastron and transit
    time. The node's position angle is never measured and is set to north, so
    every measured quantity is kept: transiting planets cross their star's
    face as seen from Earth at their real transit times (unit-tested). With no
    transit time the phase along the orbit is illustrative (said in the panel).
  - Rendering (`ExoplanetLayer`, AU, camera-relative float64): the system of
    the selected / flown-to planet or host, else the nearest within reach,
    fades in on approach: orbit ellipses, planets lit by their star's colour
    (illustrative surfaces: bands on giants, mottling on smaller worlds),
    always-visible dots when sub-pixel, hidden behind their star's disc. The
    host star is drawn by the close-up layer even when it is not in the star
    catalogue. Systems are approached from above their orbital plane, so an
    edge-on system is not a single line. Planets hide labels behind them.
  - Search: systems ("TRAPPIST-1", "Proxima Centauri", "Epsilon Eridani") and
    planets ("TRAPPIST-1 e", "Proxima b", "51 Pegasi b") from the local index;
    deep links (`/t/exo:…`) wait for the exoplanet file.
  - Info panels: radius, mass (with M sin i / mass–radius provenance),
    period, orbit size, eccentricity, inclination, equilibrium temperature,
    starlight received, discovery method / year / facility, host star.
- **Spacecraft (Phase 9.4).**
  - ISS and Hubble: CelesTrak two-line element sets, baked into
    `data/spacecraft.json` at build time and refreshed in the browser through
    `/api/tle` (CDN-cached two hours, as CelesTrak asks) when the baked set is
    more than six hours old; the newer epoch wins. satellite.js (SGP4) gives
    TEME positions, turned into the ecliptic frame through GMST and the
    Earth's rotation. A set is trusted for ±45 days from its epoch; outside
    that the craft is hidden and its panel says why. The orbit ring is one
    period of SGP4 samples around the craft, rebuilt every eighth of a period.
  - JWST, Gaia, Voyager 1 and 2: JPL Horizons state vectors (ecliptic J2000,
    km and km/s) fetched at build time, cached per month, thinned with cubic
    Hermite interpolation to a tolerance (5 km near Earth, a few parts per
    billion of the Sun distance far out) and stored as segments, geocentric
    (JWST, Gaia until April 2025) or heliocentric. Hourly samples around
    launch, daily or coarser afterwards. Gaia was switched off on 27 March
    2025; its Horizons prediction (heliocentric drift away from L2) is shown
    until 2030 and the panel says so.
  - Voyager flybys: astronomy-engine's planet positions differ from JPL's by
    up to ~100,000 km at Neptune, which would put Voyager 2 on the wrong side
    of the planet. Within ±8 days of each flyby the path is rebuilt as
    (our planet + Horizons' planet-centred vector), blended back into the
    heliocentric path with a smoothstep over days 3–8. The published closest
    approaches (Jupiter 349k / 722k km, Saturn 185k / 161k km, Uranus 107k km,
    Neptune 29k km centre distance) are reproduced.
  - Rendering (`SpacecraftLayer`, drawn last): icons from a canvas atlas when
    the craft is smaller than a few pixels, then simple 3D models built from
    primitives (ISS with sun-tracking arrays, Hubble, JWST's hexagonal mirror
    and sunshield facing the Sun, Voyager, Gaia spinning every six hours),
    lit by the Sun and earthshine. Paths are coloured per craft, solid behind
    the craft and faint ahead, hidden behind the Earth, Moon, Sun and nearest
    planet with a per-fragment ray test. Float32 paths are rebased near the
    craft; around "now" the main path skips a few of its own chords
    (vertex to vertex, by time) and an exact local path, densest at the
    craft, is drawn instead, so the line meets the model at any zoom. Each craft fades in only at scales where it
    means something (ISS near Earth, JWST/Gaia around the Earth–Moon system,
    Voyagers across the outer Solar System); the selected craft is always
    shown. Craft in the Earth's shadow are drawn dark.
  - Navigation: search ("ISS", "Hubble", "Webb", "Voyager 1", "Gaia"),
    deep links (`/t/craft:…`, always relative to the craft, even near
    Earth), info panels with live orbit numbers or distance and speed
    (relative to the centre of the path segment: Earth or the Sun). The
    camera follows the craft (tracked through the flight, so the first
    frame after arrival is exact) and zooms / orbits around it. The
    camera's anchor frame is now refreshed right after the universe
    update, before navigation: with last frame's Earth position, pivots
    near Earth were off by Earth's motion per frame (~3 km). Arrivals are
    from ~55° off the Sun line (JWST and Gaia from their cold side), and
    on portrait screens from far enough back that the craft fits across.
    A soft fill light from the viewer keeps shaded sides readable. Layers
    menu: Spacecraft and Spacecraft orbits toggles.
- **Coordinate grids (Phase 9.5).**
  - Equatorial (RA / Dec), ecliptic (λ / β) and galactic (l / b), all
    J2000, as directions on the sky drawn around the camera (so they are
    the sky's grids from wherever you are, like the constellation
    boundaries). Meridians every 15° (1 h of RA), parallels every 15° up
    to ±75°, and each grid's equator brighter. Colours: blue, amber,
    violet. Drawn early in the layer order, so planets and Earth cover
    them; they fade with daylight.
  - Labels through the label overlay, running along their lines: RA hours
    / λ / l every 30° on the equator, signed latitudes on two meridians,
    and the equator's name ("Celestial equator", "Ecliptic", "Galactic
    plane", plus "Galactic centre") four times around. They are passive
    (never take a tap) and give way to star and object labels.
  - Layers menu (Sky): Equatorial grid, Ecliptic grid, Galactic grid; off
    by default. No dataset involved (pure geometry from the IAU frame
    rotations in astronomy-engine).
- **Globe precision and centring (fix after Phase 9.5).**
  - Reported: turning the globe was imprecise or went too far, and on desktop
    Earth could sit off-centre with no way to centre it. Measured causes: the
    roll-free globe rig took over an off-centre view by swinging it up to 90°
    and then kept it tilted, which a drag cannot undo; tilt from street level
    was kept all the way out to space; exact grabbing raced at the globe's edge
    and pulled sideways drags to a pole; drags on space beside a small globe
    spun it up to twice round; capped steps were caught up later as a lurch;
    the throw came from single noisy events; a mouse held still for 0.55 s
    lost its drag to the touch long-press.
  - Now: with the whole globe in view a drag turns it by a fixed angle per
    pixel (latitude / longitude, north stays put), blending into the exact grab
    between 0.5 and 1.5 radii of altitude. The throw is averaged over the last
    100 ms and needs a real flick. The tilt limit reaches 0 at 1.6 radii.
    Zooming or dragging an off-centre globe glides it to the middle; the rig
    takes over only once it is there. So zooming out does level a tilted view
    from ~100 km up (it used to keep tilt at every height). Long-press is touch
    only; the mouse has the button and P.
  - Tests: `globePrecision.test.ts`.
- **Eclipses and shadows (Phase 9.6).**
  - `src/engine/shadows.ts`: for a point, the share of the Sun's disc hidden by
    another body, from the two angular radii and their separation. Umbra,
    penumbra and antumbra all follow from it. The same maths is in TypeScript
    (tests, sky brightness, dots) and GLSL (surfaces), in body-fixed km so
    float32 is enough. `findShadows` picks the bodies of the same planetary
    system whose penumbra reaches the target, at most four.
  - Used for the Moon's shadow on Earth (globe, clouds, atmosphere, 3D tiles),
    Earth's on the Moon, moons' shadows on their planets and on Saturn's rings,
    planets' on their moons, and moons on each other. Shaders skip all of it
    when nothing casts a shadow, which is nearly always.
  - The Moon is placed where the sunlight now passing Earth meets it (up to
    1.3 s of light time, about 38 km). That puts the shadow's axis within 5 km
    of astronomy-engine's predictions; without it it was 35–40 km off.
  - Earth's shadow uses 6,459 km (its lower air is opaque to grazing light).
  - Choices for looks, not physics: the red of a total lunar eclipse is drawn
    far brighter than real, and a little dusk light is left in the Moon's umbra
    (less from orbit, almost none with Realistic lighting).
  - In totality seen from near the ground the sky darkens, stars come out, the
    twilight ring appears by itself from the scattering, the Sun's glare goes
    and its corona shows.
  - List: Time → Upcoming eclipses. All / Solar / Lunar, eight at a time from
    the simulated date, earlier and later. Computed in the browser
    (`src/engine/eclipses.ts`). Choosing one sets the clock to greatest
    eclipse, paused, and flies above the shadow or to the Moon. A bar then
    plays it from first to last contact at 10 min/s and stops there.
  - Speeds 1 min/s, 10 min/s and 1 h/s added to the time panel.
- **Relativistic effects in free flight (Phase 9.7).**
  - `src/engine/relativity.ts`: aberration, Doppler factor and the gain of a
    Doppler-shifted blackbody, from the standard formulas (unit-tested).
  - Aberration moves every vertex. It sits in the shared log-depth vertex chunk
    (so every custom shader has it) and in the 3D-tile patch, and works from the
    clip-space position. The velocity is one shared uniform, handed to materials
    the first time they are drawn at speed. Labels use the same formula.
  - Colour shift and beaming depend only on the place on screen: one pass before
    bloom, off when slow. A pixel is treated as blackbody light at its own colour
    temperature T and becomes blackbody light at D·T. Brightness is compressed
    (power 0.38, capped) or the view ahead would be plain white. Stars get their
    real magnitude change in the vertex shader, so faint ones appear ahead.
  - Free flight goes far beyond c. The speed is read as distance per second of
    ship time, which has no upper limit (γβ = speed / c). It is followed exactly
    to 0.6 c, then grows ever more slowly (β at most about 0.95), because at the
    true values the whole sky would shrink to a dot.
  - Layers menu → Relativistic effects, on by default, free flight only. A
    readout under the search bar shows the speed and the β and γ drawn.
  - Not moved: spacecraft models (flight near them is far too slow to matter).
- **Star glow, spikes and lens flare (Phase 9.8).**
  - `src/layers/shared/glare.ts`: from magnitude 2 on, points get a glow and four
    diffraction spikes whose length grows by 11 px per magnitude. They are drawn
    in the same point sprite as the star, so only the few bright ones cost more.
    Used by the stars, the planets while they are points, and the Sun.
  - Quality tiers cap the radius (45 / 85 / 120 CSS px; the Sun 1.4 times that),
    and the GPU's point-size limit caps it again.
  - Lens flare: five faint ghosts in the existing effect pass, medium and high
    tiers only. The source is the Sun, else the brightest star from about
    magnitude -1. It reads the picture at the source to tell whether something
    covers it, so planets, terrain and buildings all hide it.
  - The brightest star at the camera is found by scanning 4,000 stars per frame.
  - Layers menu → Star glow turns all of it off; on by default.
- **Star colour modes (Phase 9.9).**
  - `src/layers/stars/starColors.ts` holds each mode's scale once; the shader and
    the legend both use it. Modes: real, distance from the Sun (10–3,000 ly),
    speed relative to the Sun (5–150 km/s), surface temperature (3,000–15,000 K)
    and absolute magnitude (12 to −6).
  - Absolute, not apparent, magnitude: how bright a star looks from here is
    already shown by its size on screen.
  - Temperatures come from the catalogue colour (B−V turned into a blackbody
    colour at build time), inverted when the mode is first used.
  - Stars without a velocity are grey in speed mode. Where the radial velocity is
    unknown, only the sideways speed counts.
  - Picker in Layers → Sky, remembered on the device. The legend shows only while
    stars are drawn. Planets, clusters and galaxies keep their colours.
- **Free-flight steering (fix after testing Phase 9).**
  - The mouse turns the ship about its own axes, however it is tilted. Before,
    the view turned about the nearest body's vertical up to four radii out, so a
    tilted or downward view hardly followed the mouse, or went the wrong way.
  - Below 0.05 body radii (fading out by 0.3) the horizon levels itself while
    turning, never by more than twice the turn, and the view stops short of
    straight up and down.
  - Near light speed turns are scaled by the Doppler factor ahead: aberration
    squeezes the sky there, so an unscaled turn moved the picture only 18 %.
  - On a computer the hint says "Click the view to steer with the mouse" until
    the mouse is captured; only then does moving it steer.
  - Some browsers report the cursor's old position as one huge movement when the
    mouse is captured, which swung the view toward it. `src/nav/lockedMouse.ts`
    drops a large first movement, and later ones no hand could make. A small ring
    marks the centre of the view, where the ship is heading.
- **Mac trackpads in orbit mode (reported after Phase 9).**
  - A pinch zooms, a two-finger swipe moves the view, click-and-drag works as
    before. A mouse wheel still zooms: `src/nav/wheelDevice.ts` tells the two
    apart from the events. A Magic Mouse looks like a trackpad, so it pans;
    Cmd + scroll zooms on every device.
  - Safari sends pinches as gesture events, which were blocked (to stop the page
    zooming) and never used.
  - Keys pressed while Cmd is held are not remembered: Macs never report them
    going up, so Cmd and + left the view zooming in for ever.
  - In free flight and Street View a swipe still sets the throttle / zooms.
- **Installable app (Phase 10).**
  - `vite-plugin-pwa` (generateSW); settings in `src/pwa/config.ts`. The page is
    asked from the network first, so a reload always shows the newest version;
    the saved copy opens without a network. Scripts and icons are saved on the
    first visit, textures and catalogues as they are used (the first visit's are
    added by `src/pwa/register.ts`, as it loads before the service worker runs).
  - Nothing from Google's map services is stored, per their terms: no rule
    matches another origin except the web fonts (unit-tested), and `/api` is
    left out.
  - Offline: the globe, planets, stars, galaxies and local search work. Street-
    level detail, place search and Street View need a network.
  - Icons are drawn in `public/icons/icon.svg`; `node scripts/make-icons.mjs`
    renders the PNG sizes.
  - Two Python wheel files committed by mistake in Phase 1 (10 MB) are removed.
- **Settings, quality and reduced motion (Phase 10).**
  - ⚙ Settings takes the place of the ⓘ Credits button (a phone's toolbar has no
    room for a sixth). It holds quality, motion, installing, the controls and the
    credits.
  - Quality is Auto unless chosen. Auto starts from a guess, lets the dynamic
    resolution react first, then steps the tier (`src/engine/autoQuality.ts`):
    down after 6 s too slow at the lowest resolution, up after 25 s with headroom,
    never back to a tier that was too heavy. It remembers the tier. Phones go up
    to Medium on Auto; High chosen by hand also draws at 2×. `?quality=` still wins.
  - A tier change applies at once, except the globe's mesh and textures already
    loaded.
  - Reduced motion follows the system until set. Flights become a short fade:
    even a quick zoom across space is the kind of motion people ask to avoid.
  - `?` opens the controls, for touch or mouse.
  - Fixed: every automatic resolution change showed one black frame (resizing the
    canvas clears it, and it happened after drawing). It now happens before.
  - Fixed: the search bar overlapped the toolbar on windows 641–1000 and
    1181–1450 px wide.
- **Final QA (Phase 10).** Measured at a steady 60 fps in the real app:
  - One unbroken zoom from 2 m above Toronto to beyond Andromeda and back changes
    the height by at most 5 % per frame (`src/nav/zoomJourney.test.ts`). Two faults
    fixed to get there:
    - Leaving Earth's surroundings (670,000 km) moved the view 7 times further in
      one frame, as the pace switched from the distance to Earth to the distance to
      the Sun. It now follows the closest body, so Earth to the Sun's distance takes
      a few more turns of the wheel, the same as coming back.
    - Coming back from the galaxies stopped thousands of AU short: from there
      rounding makes rays "hit" planets they miss. Beyond 100,000 radii the aim is
      the planet itself, and the one you left comes first.
  - Links typed by hand find `andromeda`, spacecraft and exoplanets. A link that
    leads nowhere says so.
  - GPU objects stay level over repeated trips (12 textures, 55 geometries), so
    layers out of sight are not disposed of.
  - Not measured here: frame rates on real phones and laptops, and anything that
    needs the Google keys (3D buildings, Street View).
