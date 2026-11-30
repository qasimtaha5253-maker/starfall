# Build "Starfall" — a seamless Earth-to-Universe explorer (web app / PWA)

You are building **Starfall** from an empty repo. It's a browser app that makes you feel like you're in space: start in orbit above a photorealistic Earth, tap anywhere and dive down to street-level 3D cities, or pull back out through the Solar System, the Milky Way, and the nearby galaxies. You can fly freely, tap to fly somewhere, use pinch/scroll zoom, or take guided tours.

Work in phases (listed below). Commit after each phase with a clear message. Before writing code, create `PLAN.md` with the architecture, folder structure, and phase checklist, and keep it updated as you go. If something blocks you (for example a missing API key), build a fallback, note it in `PLAN.md`, and keep going.

---

## 1. Product requirements

### Core experience

- **One continuous universe** with no loading screens between scales. Zooming goes seamlessly from street level (≈1 m) to Earth orbit, the Solar System (AU), nearby stars (light-years), the Milky Way (≈100,000 ly), and the Local Group and nearby galaxies (millions of ly).
- **Feels like space:** a cinematic, realistic look (atmosphere glow, day/night terminator using the real Sun direction for the current date/time, city lights on the night side, bloom on the Sun and bright stars, a starfield with real colours) and a **sci-fi HUD overlay** on top.

### Navigation (all four modes)

1. **Scroll / pinch zoom:** zoom toward the cursor or finger. Zoom speed scales with distance to the nearest surface or object, so one gesture can take you from a street to intergalactic space smoothly.
2. **Tap-to-fly:** tap any point on Earth, a planet, a moon, a star, a galaxy, or a search result to start a cinematic fly-to. Use a smooth zoom-and-pan path (van Wijk & Nuij "optimal" path, or interpolation in log-distance space): rise out, travel, then descend. Duration scales with log of the distance travelled. Any user input cancels the flight cleanly.
3. **Free-flight (spaceship mode):**
   - Desktop: WASD to move, Q/E to roll, Space/Ctrl for up/down, mouse-look with pointer lock, Shift to boost, and the scroll wheel adjusts throttle.
   - Mobile: an on-screen virtual joystick for movement, drag to look, and a throttle slider.
   - Speed auto-scales with distance to the nearest body (like SpaceEngine). Show it in the HUD as m/s, km/s, multiples of _c_, ly/s, and so on.
   - Prevent flying through the surfaces of Earth, planets, or the Sun (soft collision / minimum altitude).
4. **Guided tours:** JSON-defined keyframe journeys with camera targets, durations, and caption text, with play/pause/skip controls. Ship at least these tours:
   - "Powers of Ten": from a street in Toronto out to the edge of the Local Group
   - "Grand Tour of the Solar System"
   - "Wonders of the World" (Pyramids, Grand Canyon, Everest, Burj Khalifa, Machu Picchu, etc. in 3D tiles)
   - "Journey to Andromeda"

### Features (v1)

- **Search anywhere:** one search bar that returns both Earth places and space objects.
  - Earth: Google Places API (New) Text Search / Autocomplete through a Vercel serverless function (`/api/places`). Fallback: Nominatim, respecting its usage policy (debounced, with a proper User-Agent/Referer).
  - Space: a local fuzzy index (Fuse.js) over the bundled catalogs (planets, moons, named stars, Messier/NGC highlights, galaxies).
  - Selecting a result starts tap-to-fly.
- **Info panels:** tapping an object opens a glass-style panel with its name, type, distance from the camera and from Earth, size, and key facts. Pull a short summary and thumbnail from the Wikipedia REST API (`/api/rest_v1/page/summary/{title}`) and cache it in memory and IndexedDB.
- **Bookmarks / favorites:**
  - Saved in localStorage/IndexedDB; no login.
  - Every view has a shareable deep-link URL that encodes the reference frame, position, orientation, and the target object. Example: `#/earth/43.6426,-79.3871,450m/h120,p-25` or `#/space/andromeda/2.1Mly`.
  - Opening a link flies to that view.
  - Bookmarks list in a side drawer with rename and delete.
- **Scale HUD:**
  - Live altitude/distance, with units chosen automatically (m → km → AU → ly → kly → Mly).
  - Current speed.
  - Current reference body and frame.
  - Lat/lon when near Earth.
  - Compass/heading, centre reticle, and a logarithmic scale bar showing where you are in the "powers of ten".
- **Ambient sound:**
  - A procedural Web Audio ambience (no copyrighted audio). The drone changes as you change scale: wind near the ground, a low hum in orbit, a deep pad in interstellar space.
  - Subtle UI blips.
  - A mute toggle.
  - Starts only after the first user interaction (autoplay rules).
- **Cinematic mode:** one key or button hides all UI.
- **Time:** use the real current date/time by default for planet positions and Earth rotation/lighting. A small time control with pause, 1×, 1 hr/s, 1 day/s, and 1 yr/s is a stretch goal; add it at the end if time permits.

---

## 2. Tech stack

- **Vite + TypeScript (strict)**
- **Three.js** for all rendering in one renderer. Do **not** combine CesiumJS and Three.js; keeping one engine makes the Earth↔space transition seamless.
- **3DTilesRendererJS** (`3d-tiles-renderer`, NASA-AMMOS) with its Google Cloud auth plugin to stream **Google Photorealistic 3D Tiles**. Follow Google's attribution requirements: show the Google logo and the data attributions on screen whenever tiles are visible.
- **astronomy-engine** for accurate planet, moon, and Sun positions; Earth rotation (GMST/sidereal time); and axial tilt.
- **React** only for the HUD/UI overlay (search, panels, drawers, tour controls), with **Zustand** for shared state between the engine and the UI. The 3D engine is plain TypeScript classes and is not tied to React's render cycle.
- **Fuse.js** (space search), **vite-plugin-pwa** (PWA), **Vitest** (unit tests).
- Post-processing: `postprocessing` (pmndrs) for bloom and tone mapping, with a quality setting.
- Deploy on **Vercel**. Serverless functions go in `/api`.

---

## 3. Rendering architecture (the hard part — get this right first)

The scene spans roughly 10⁰ to 10²⁴ metres. float32 on the GPU (and even float64 on the CPU) can't represent that in one coordinate space. Implement:

1. **Hierarchical reference frames**, each with its own natural unit, stored in float64 on the CPU:
   - **Earth frame:** ECEF, metres. Google 3D tiles are already ECEF.
   - **Solar frame:** heliocentric ecliptic J2000, km or AU.
   - **Stellar/galactic frame:** galactic coordinates, light-years, with the Sun placed at its real position (~26,000 ly from the galactic centre, slightly above the plane).
   - **Extragalactic frame:** Mly, centred on the Milky Way.

   The camera has a position in each frame. Write well-tested conversion functions between frames: lat/lon/alt → ECEF, ECEF → heliocentric (Earth rotation via GMST, axial tilt, Earth's orbital position), RA/Dec/distance → equatorial cartesian → galactic.

2. **Layered multi-pass rendering:** render each frame's scene far-to-near (extragalactic → galactic → solar → Earth), each with its own camera at the correct scaled position. Use the same orientation and FOV for every layer, and clear depth between passes. This avoids precision problems and z-fighting.
3. **Floating origin / camera-relative rendering** inside each layer: subtract the camera position in float64 before sending positions to the GPU. Use a **logarithmic depth buffer** where needed.
4. **Scale-based LOD and fading:**
   - Objects transition smoothly from full 3D (tiles / textured sphere) to a lit sphere to an impostor sprite or point as their angular size shrinks.
   - Use a pixel-size threshold, with fading, so nothing pops.
   - Layers that contribute nothing at the current scale are skipped entirely (performance).
5. **Earth LOD chain:** Google 3D Tiles when close (below about 1,000 km altitude) → a textured globe (NASA Blue Marble day + Black Marble night + clouds + specular ocean mask + atmospheric scattering shader) when far. Cross-fade between them. If there's no Google API key, fall back to the textured globe plus satellite imagery at all altitudes, and show a dev notice.

---

## 4. Data (real catalogs)

Preprocess catalogs with Node scripts in `/scripts`. Output compact binary or JSON files in `/public/data`, and load them lazily by scale tier.

- **Planets and moons:** positions from astronomy-engine. Real radii, axial tilts, rotation. Textures from public-domain or CC-BY sources (NASA, Solar System Scope CC BY 4.0), with attribution in an About/Credits panel. Include Saturn's rings, the major moons, Pluto, and the asteroid belt as instanced points.
- **Stars:** the **HYG database** (CC BY-SA), converted to a `Float32Array` binary (position in ly, absolute magnitude, colour index → RGB). Use roughly the 100k–120k brightest stars. Render them as point sprites with the correct apparent brightness from the camera's position, so constellations look right from Earth and distort as you fly away. Keep proper names for the ~300 brightest stars for search and labels.
- **Milky Way:**
  - From inside, use a real all-sky Milky Way panorama (ESA Gaia or ESO, appropriately licensed) as a backdrop that fades as you leave the Solar neighbourhood.
  - From outside, use a procedural but accurately-sized spiral model: a barred spiral ~100k ly across with real arm structure (Perseus, Scutum-Centaurus, etc.), rendered as particle/volumetric layers, with a "You are here" marker for the Sun.
- **Nearby galaxies:** the Local Group (McConnachie 2012 catalog) plus Karachentsev's Updated Nearby Galaxy Catalog for galaxies within ~10–30 Mly. Use real RA/Dec/distance converted to galactic coordinates, with type/size-based sprites. Andromeda, Triangulum, the Magellanic Clouds, and other famous galaxies get high-quality textured impostors.
- **Notable objects:** a small curated list (Orion Nebula, Pleiades, Crab Nebula, Sgr A*, etc.) with labels and info.
- Every dataset's source and license goes in `/public/data/CREDITS.md` and in the in-app Credits panel.

---

## 5. UI / HUD design ("realistic scene + sci-fi HUD")

- **HUD style:**
  - Thin cyan/teal line work and a monospace font for numbers (e.g. JetBrains Mono / Space Grotesk), with glassmorphism panels (backdrop blur, subtle borders).
  - Small corner brackets, gentle animated transitions, and an optional faint scanline effect.
  - Text must stay readable on bright Earth imagery (shadows/backdrops).
- **Layout:**
  - Search bar at top centre.
  - Scale/distance readout and log scale bar on the left.
  - Speed/throttle and mode switcher (Orbit / Free-flight / Tour) at the bottom.
  - Info panel slides in from the right.
  - Bookmarks drawer on the left.
- **Mobile first:** works one-handed on a phone. Large touch targets, safe-area insets, no hover-only interactions.
- **Interaction feel:** easing and inertia on all camera motion; nothing jerky.
- **Loading screen:** a short starfield intro with the "STARFALL" logotype that falls into Earth orbit.
- **Accessibility:** respect `prefers-reduced-motion` (shorter, simpler flights) and add keyboard shortcuts with a help overlay (`?`).

---

## 6. Performance targets

- 60 fps on a modern laptop and 30+ fps on a mid-range phone.
- Auto quality tiers (Low/Med/High): adjusts tile error target, bloom, star count, and pixel ratio. The user can override it in settings.
- Dispose of GPU resources for layers that are off-screen for a while. Lazy-load catalog data per tier.
- Don't block the main thread when parsing big binaries (use a Web Worker).

---

## 7. Config, keys & deployment

- `.env.example` with:
  - `VITE_GOOGLE_MAPS_API_KEY`: used client-side for 3D tiles. Document that it **must** be restricted by HTTP referrer to the Vercel domain and localhost, and limited to the Map Tiles API.
  - `GOOGLE_PLACES_API_KEY`: server-side only, used by `/api/places`.
- `/api/places` (Vercel function): proxies Places search, adds caching headers, and rate-limits per IP in a simple way.
- PWA:
  - Installable, with an icon set and manifest.
  - The service worker caches the app shell, textures, and catalog data.
  - It does **not** cache Google tiles, per Google's terms.
- README:
  - What the app is.
  - Local setup (`npm i`, `npm run data` to build catalogs, `npm run dev`).
  - How to create and restrict the Google keys.
  - Recommendation to set a budget alert / quota cap in Google Cloud.
  - Vercel deploy steps.
  - Credits.

---

## 8. Phases (commit after each; keep `PLAN.md` checklist updated)

0. **Scaffold:**
   - Vite + TS + React overlay + Three.js engine skeleton, ESLint/Prettier, Vitest.
   - `PLAN.md`, `.env.example`.
   - GitHub Actions CI (typecheck, lint, test, build).
1. **Engine core:**
   - Reference frames and float64 math with unit tests (lat/lon↔ECEF, RA/Dec→galactic, unit formatting).
   - Layered multi-pass renderer, floating origin, basic orbit camera with distance-scaled zoom.
2. **Earth:**
   - Textured globe with atmosphere, day/night, city lights, and clouds.
   - Google Photorealistic 3D Tiles near the surface, with cross-fade and attribution.
   - Zoom-to-cursor down to street level.
3. **Solar System:** Sun (with bloom), planets, moons, rings, orbits drawn as faint lines, real positions for the current date.
4. **Stars:** HYG pipeline, binary loader in a worker, point-sprite rendering with correct brightness/colour, labels for bright stars.
5. **Galaxy & beyond:** Milky Way backdrop and exterior model, Local Group and nearby galaxies, smooth transitions across all tiers.
6. **Navigation:** tap-to-fly with smooth zoom-pan paths, free-flight for desktop and mobile, collision limits, input cancelling.
7. **Features:** search (Places proxy plus local Fuse index), info panels with Wikipedia, bookmarks, and deep-link URLs.
8. **HUD, audio, tours:** full sci-fi HUD, procedural ambient audio, the tour system plus the 4 tours, cinematic mode, loading intro.
9. **Polish & ship:** quality tiers, PWA, reduced-motion support, credits panel, README, Vercel deploy config.
   - Run through a manual QA checklist: phone + desktop; zoom from a street to Andromeda and back in one continuous motion without jitter or popping; deep links work; no console errors.

---

## 9. Quality bar

- The **killer moment**: a pinch/scroll from a street-level view of the CN Tower all the way out to the Local Group and back, smooth, with no jitter, no z-fighting, and no visible popping. Treat this as the acceptance test for the architecture. Prove it works by the end of Phase 5, before polishing anything else.
- Clean, typed, modular code: `src/engine/` (frames, layers, camera, LOD), `src/layers/` (earth, solar, stars, galaxy, extragalactic), `src/nav/`, `src/data/`, `src/ui/`, `src/audio/`, `src/tours/`.
- Write unit tests for all coordinate math and URL state encoding/decoding.
- When unsure about an API's current usage, check its latest docs rather than guessing.
