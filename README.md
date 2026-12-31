# Starfall

Fly from a street on Earth to the edge of the observable universe, in one
continuous zoom, in the browser.

**Live:** <https://starfall-universe.vercel.app>

- **Earth** down to street level: Google Photorealistic 3D Tiles, Street View,
  day and night, clouds, borders and place names.
- **The Solar System** at its real positions for any date: planets, moons, rings,
  40,000 asteroids, eclipses, and spacecraft (ISS, Hubble, JWST, Voyagers, Gaia).
- **Stars and exoplanets:** about 110,000 stars that move over ±1 million years,
  constellations, and every confirmed exoplanet system.
- **Galaxies and beyond:** the Milky Way, its neighbours, survey galaxies, the
  cosmic web and the cosmic microwave background.
- **Getting around:** search anything, fly there, or steer a ship yourself, with
  relativistic effects near light speed. Every view has a link you can share.
- **Installable**, and works offline for everything except street-level detail,
  place search and Street View.

Press `?` in the app for the controls.

## Run it locally

You need Node.js 20 or newer.

```bash
npm install
```

```bash
npm run data
```

```bash
npm run dev
```

`npm run data` downloads the textures and catalogues (about 150 MB, kept in
`scripts/.cache`). Without it the app runs with placeholders. If a source is down,
the build carries on with a fallback and prints a warning.

The app runs without any keys, using free satellite imagery instead of 3D
buildings. To add keys, copy `.env.example` to `.env.local` and fill it in.
**Never commit `.env.local`**; it is ignored by git.

| Command                                               | What it does                                              |
| ----------------------------------------------------- | --------------------------------------------------------- |
| `npm run dev`                                         | Development server                                        |
| `npm run build` / `npm run preview`                   | Production build, and a server to try it                  |
| `npm test`                                            | Unit tests                                                |
| `npm run test:e2e`                                    | Phone test in a browser (needs `npm run preview` running) |
| `npm run typecheck`, `npm run lint`, `npm run format` | Code checks                                               |
| `node scripts/make-icons.mjs`                         | Renders the app icons from `public/icons/icon.svg`        |

## Google keys

Two separate keys, both from the [Google Cloud console](https://console.cloud.google.com/)
of a project with billing switched on.

| Variable                   | Used for                 | API to enable    | Where it runs                      |
| -------------------------- | ------------------------ | ---------------- | ---------------------------------- |
| `VITE_GOOGLE_MAPS_API_KEY` | 3D Tiles and Street View | Map Tiles API    | In the browser: anyone can see it  |
| `GOOGLE_PLACES_API_KEY`    | Place and address search | Places API (New) | On the server only (`/api/places`) |

1. **APIs & Services → Library:** enable the two APIs.
2. **APIs & Services → Credentials → Create credentials → API key**, twice.
3. **Restrict the Maps key.** This matters, because it is visible in the browser:
   - Application restriction: _Websites_, with `https://<your-app>.vercel.app/*`,
     `http://localhost:5173/*` and `http://localhost:4173/*`.
   - API restriction: _Map Tiles API_ only.
4. **Restrict the Places key** to _Places API (New)_. Vercel has no fixed
   addresses, so it can't be limited by IP. Never give it a `VITE_` prefix: that
   would publish it.
5. **Limit what it can cost:**
   - **Billing → Budgets & alerts:** create a budget with e-mail alerts. An alert
     does not stop the spending.
   - **APIs & Services → (the API) → Quotas:** set a daily cap on requests. This
     does stop it.

## Deploy to Vercel

1. Import the repository in Vercel. `vercel.json` sets everything up: the build
   runs `npm run data && npm run build`, and downloads are cached between builds.
2. Under **Settings → Environment Variables**, add the two keys for Production and
   Preview. Mark `GOOGLE_PLACES_API_KEY` as sensitive.
3. Deploy. Add the final address to the Maps key's website list.

The files in `api/` become functions: `places` (Google Places, limited per
visitor), `sbdb` (asteroid search at JPL) and `tle` (current ISS and Hubble orbits).

## Options in the address

| Add                                       | To                                                        |
| ----------------------------------------- | --------------------------------------------------------- |
| `?quality=low`, `medium` or `high`        | Fix the quality for this visit                            |
| `?diag`                                   | Show frame rate, memory and position                      |
| `#/earth/43.6426,-79.3871,450m/h120,p-25` | Open a place: latitude, longitude, height, heading, pitch |
| `#/space/andromeda/2.1Mly`                | Open an object from a distance                            |

## How it works

One three.js renderer draws a stack of layers, from the cosmic web to the street,
each in its own units and always centred on the camera. Positions are computed in
double precision, so nothing shakes at any scale. [PLAN.md](PLAN.md) explains the
architecture and logs every decision; [SPEC.md](SPEC.md) is the original brief.

```text
src/engine    frames, camera, layers, time, light, quality
src/layers    what is drawn: earth, solar, stars, galaxy, cosmos, …
src/nav       orbit, free flight, fly-to, input
src/search    one search over places and space
src/ui        React interface
src/pwa       installing and offline use
scripts       downloads and prepares the data
api           Vercel functions
```

## Credits

The data comes from NASA, ESA, JPL, CDS, Google, OpenStreetMap and many others.
[public/data/CREDITS.md](public/data/CREDITS.md) lists every source and its licence;
the app shows the same list under **Settings → Credits and licences**.

One of them limits how Starfall may be used: the Gaia DR3 star motions are
**CC BY-NC 3.0 IGO, non-commercial only**. Leave out `data/stars-gaia.bin` for
commercial use; the star motions then come from the HYG catalogue.
