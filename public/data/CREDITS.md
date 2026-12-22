# Starfall data & asset credits

Data files are downloaded by `npm run data` (`scripts/build-data.mjs`) during the
Vercel build. They are cached and never committed. When a source is unreachable,
the build keeps going: a fallback source or a placeholder is used, and a warning
is printed in the build log and in the browser console.

## Imagery and textures

| Asset | Source | License / terms |
| --- | --- | --- |
| Earth day texture (`textures/earth/day.jpg`) | NASA Visible Earth — Blue Marble Next Generation (via the `vasturiano/three-globe` GitHub mirror) | Public domain (NASA) |
| Earth night lights (`textures/earth/night.jpg`) | NASA Earth Observatory — Black Marble / Earth at Night (via `vasturiano/three-globe`) | Public domain (NASA) |
| Earth clouds (`textures/earth/clouds.jpg`) | NASA Visible Earth — Blue Marble clouds (via `turban/webgl-earth`) | Public domain (NASA) |
| Ocean specular mask (`textures/earth/water.jpg`) | Derived from NASA Blue Marble (via `turban/webgl-earth`) | Public domain (NASA) |
| Moon colour map (`textures/moon/moon.jpg`) | NASA's Scientific Visualization Studio — CGI Moon Kit (Ernie Wright), LRO LROC WAC colour mosaic with polar fill (`lroc_color_poles_4k.tif`). Data: NASA / GSFC / Arizona State University. | Public domain (NASA); credit "NASA's Scientific Visualization Studio" |
| Sun, Mercury, Venus (atmosphere), Mars, Jupiter, Saturn, Saturn's rings, Uranus, Neptune (`textures/planets/*`) | Solar System Scope — <https://www.solarsystemscope.com/textures/> (based on NASA mission data) | CC BY 4.0 — © Solar System Scope (INOVE) |
| Milky Way all-sky backdrop (`textures/sky/milkyway.jpg`) | ESA Gaia DR2 all-sky map, "Gaia's sky in colour", equirectangular galactic projection. **ESA/Gaia/DPAC.** Acknowledgement: A. Moitinho / A. F. Silva / M. Barros / C. Barata, University of Lisbon, Portugal; H. Savietto, Fork Research, Portugal. | CC BY-SA 3.0 IGO |
| Photorealistic 3D Tiles | Google Maps Platform — Map Tiles API | Google Maps Platform Terms; attribution shown in-app |
| Street View panoramas | Google Maps Platform — Map Tiles API (Street View tiles and metadata) | Google Maps Platform Terms; "Google Maps", the panorama's copyright and a "Report a problem" link are shown in-app |
| Cosmic microwave background (`textures/sky/cmb.jpg`) | ESA Planck 2013 CMB temperature map (<https://www.esa.int/ESA_Multimedia/Images/2013/03/Planck_CMB>), reprojected at build time from Mollweide to an equirectangular galactic map. **Credit: ESA and the Planck Collaboration.** When unavailable, the app draws a procedural stand-in. | CC BY-SA 3.0 IGO |
| Fallback imagery (no Google key) | EOX IT Services GmbH — Sentinel-2 cloudless 2016 (contains modified Copernicus Sentinel data 2016) | CC BY 4.0 |

Textures are resized and re-encoded (JPEG/PNG) at build time. The Gaia map is
flattened onto black and resized to 4096 × 2048. Derivatives of the Gaia map are
shared under the same CC BY-SA 3.0 IGO licence.

## Catalogues

| Data | Source | License / terms |
| --- | --- | --- |
| Stars (`data/stars.bin`, `data/stars.json`): positions, magnitudes, colours, and space velocities from proper motions and radial velocities | HYG Database v4.1 by David Nash (astronexus/HYG-Database on GitHub), compiled from the Hipparcos, Yale Bright Star and Gliese catalogues. Stars brighter than V = 7 with no usable parallax are placed at a distance estimated from their spectral type | CC BY-SA 4.0 |
| Star motions (`data/stars-gaia.bin`): Gaia DR3 proper motions and radial velocities for the Hipparcos stars, queried at build time from the ESA Gaia Archive (`gaiadr3.gaia_source` joined with `gaiadr3.hipparcos2_best_neighbour`). Kept in their own file and combined with HYG in the browser. "This work has made use of data from the European Space Agency (ESA) mission Gaia (<https://www.cosmos.esa.int/gaia>), processed by the Gaia Data Processing and Analysis Consortium (DPAC, <https://www.cosmos.esa.int/web/gaia/dpac/consortium>). Funding for the DPAC has been provided by national institutions, in particular the institutions participating in the Gaia Multilateral Agreement." Gaia Collaboration, Prusti et al. (2016), A&A 595, A1 (the Gaia mission); Gaia Collaboration, Vallenari et al. (2023), A&A 674, A1 (Gaia DR3). **ESA/Gaia/DPAC.** | CC BY-NC 3.0 IGO (non-commercial use) |
| Constellations (`data/constellations.json`): the 88 IAU stick figures, names and boundaries | Stellarium "modern" sky culture (Stellarium/stellarium on GitHub, `skycultures/modern`), by the Stellarium team; boundaries: IAU (E. Delporte, 1930), digitised by Patrick Barbier (pbarbier.com), epoch B1875, precessed to J2000 at build time. Only text and data are used (not the illustrations, which are Free Art License) | CC BY-SA 4.0 |
| Exoplanets (`data/exoplanets.json`): planets, their orbits and properties, and their host stars, from the Planetary Systems Composite Parameters table (`pscomppars`), queried at build time through the archive's TAP service and refreshed weekly. "This research has made use of the NASA Exoplanet Archive, which is operated by the California Institute of Technology, under contract with the National Aeronautics and Space Administration under the Exoplanet Exploration Program." (NASA Exoplanet Archive, doi:10.26133/NEA13) | NASA Exoplanet Archive (NExScI / Caltech-IPAC) | Free to use with the acknowledgement; no other restrictions (NASA data policy) |
| Galaxies (`data/galaxies.json`) — primary | CDS VizieR: McConnachie (2012, AJ 144, 4), catalogue J/AJ/144/4; Karachentsev, Makarov & Kaisina (2013, AJ 145, 101), Updated Nearby Galaxy Catalog, J/AJ/145/101. "This research has made use of the VizieR catalogue access tool, CDS, Strasbourg, France." | Catalogue data; attribution given |
| Galaxies — fallback when VizieR is unreachable | Local Volume Database (A. B. Pace 2025, apace7/local_volume_database on GitHub), `comb_all.csv` release asset; it compiles McConnachie 2012, Karachentsev et al. and later literature | CC0 1.0 |
| Galaxy morphology, sizes, orientations, common names | OpenNGC by Mattia Verga (mattiaverga/OpenNGC on GitHub) | CC BY-SA 4.0 |
| Last-resort galaxy placeholder | Values transcribed from the catalogues above (`scripts/placeholders/galaxies.mjs`); only used if every source fails | Facts; attribution given |
| Notable objects (`data/objects.json`) | Curated list (`scripts/data-notable-objects.mjs`); positions and sizes refined from OpenNGC where available | Facts / CC BY-SA 4.0 (OpenNGC) |
| Asteroids, trans-Neptunian objects and Trojans (`data/asteroids.bin`) | JPL Small-Body Database query API (<https://ssd-api.jpl.nasa.gov/sbdb_query.api>): the 40 000 brightest numbered and unnumbered asteroids by absolute magnitude H (osculating elements). Courtesy NASA/JPL-Caltech. | Public (U.S. Government work, NASA/JPL) |
| Moon orbits (`data/moons.json`) | JPL Solar System Dynamics — Planetary Satellite Mean Elements (<https://ssd.jpl.nasa.gov/sats/elem/>). Courtesy NASA/JPL-Caltech. | Public (U.S. Government work, NASA/JPL) |
| Spacecraft trajectories (`data/spacecraft.json`): JWST, Gaia, Voyager 1 and Voyager 2 | JPL Horizons system (<https://ssd.jpl.nasa.gov/horizons/>, Giorgini et al. 1996), state vectors queried at build time through the Horizons API and thinned with cubic Hermite interpolation; near each Voyager flyby the path is tied to the planet using Horizons' planet-centred vectors. The trajectories themselves are the mission teams' reconstructions and predictions as served by Horizons (JWST: NASA GSFC / STScI; Gaia: ESA; Voyagers: NASA/JPL). Courtesy NASA/JPL-Caltech. | Public (U.S. Government work, NASA/JPL) |
| ISS and Hubble orbits (`data/spacecraft.json`, refreshed live through `/api/tle`) | Two-line element sets from CelesTrak (Dr T. S. Kelso, <https://celestrak.org>), derived from US Space Force public catalogue data (Space-Track.org); propagated in the browser with SGP4 | Free to use with credit to CelesTrak |
| Coastlines, country and province borders (`data/earth-lines.bin`); country, province and city labels (`data/earth-labels.json`) | Natural Earth (naturalearthdata.com, via the nvkelso/natural-earth-vector GitHub mirror): 1:50m coastline and countries, 1:10m boundary lines, admin-1 label points and populated places. Made with Natural Earth. | Public domain |
| Milky Way spiral arms (exterior model) | Logarithmic-spiral fits from Reid et al. (2014, ApJ 783, 130), Table 2 | Published parameters; attribution given |
| Planet, Moon and Sun positions, eclipse predictions | astronomy-engine (Don Cross) | MIT |
| Nearby universe (`data/cosmos-2mrs.bin`) | 2MASS Redshift Survey (Huchra et al. 2012, ApJS 199, 26), ~44,000 galaxies, via NASA HEASARC (TWOMASSRSC) or CDS VizieR (J/ApJS/199/26). Positions: comoving distance from redshift (flat ΛCDM, H₀ = 70, Ωm = 0.3). "This publication makes use of data products from the Two Micron All Sky Survey, a joint project of the University of Massachusetts and IPAC/Caltech, funded by NASA and the NSF." | Public catalogue data; attribution given |
| Deeper universe (`data/cosmos-sdss.bin`) | A spread-out subset of Sloan Digital Sky Survey spectroscopic galaxies (DR18, else DR17) from the SkyServer SQL service. "Funding for the Sloan Digital Sky Survey has been provided by the Alfred P. Sloan Foundation, the U.S. Department of Energy Office of Science, and the Participating Institutions." (sdss.org) | SDSS data release policy: free use with acknowledgement |
| Cosmic web beyond the surveys | **Procedural and illustrative** (`src/layers/cosmos/cosmicWeb.ts`): a Voronoi-like web with ~250 Mly cells near us and a homogeneous distribution out to the dark ages (44 Gly). It reproduces the statistics, not real galaxies. | — (generated) |
| Large-scale structures (Local Group, Virgo Supercluster, Great Attractor, Laniakea, Sloan Great Wall) | Positions and sizes from McConnachie (2012), Mei et al. (2007), Lynden-Bell et al. (1988), Tully et al. (2014, Nature 513, 71) and Gott et al. (2005, ApJ 624, 463) | Published values; attribution given |

## Search and info services (live, not stored)

| Service | Used for | Terms / acknowledgement |
| --- | --- | --- |
| Google Places API (New) — Autocomplete, Place Details, Text Search | Earth place, street and address search (via `/api/places`) | Google Maps Platform Terms; "Google Maps" attribution shown with results |
| OpenStreetMap Nominatim | Fallback place search when Google is not configured | © OpenStreetMap contributors, ODbL; Nominatim usage policy (≤ 1 request/s) |
| CDS Sesame name resolver (SIMBAD, NED, VizieR) | Finding any named star, nebula, cluster or galaxy | "This research has made use of the SIMBAD database and the Sesame name resolver, operated at CDS, Strasbourg, France." "This research has made use of the NASA/IPAC Extragalactic Database (NED), which is funded by NASA and operated by the California Institute of Technology." |
| CelesTrak GP element sets | Current ISS and Hubble orbits (via `/api/tle`, cached two hours) | Credit: CelesTrak (Dr T. S. Kelso) |
| JPL Small-Body Database API | Asteroid and comet search, orbits and physical data (via `/api/sbdb`) | Courtesy NASA/JPL-Caltech (public) |
| OpenFreeMap vector tiles (OpenMapTiles schema) | Street and neighbourhood names near the ground | Data © OpenStreetMap contributors (ODbL); tiles by OpenFreeMap, © OpenMapTiles. Attribution shown in-app while these labels are visible |
| Wikipedia REST API | Info panel summaries and thumbnails | Text CC BY-SA 4.0 (linked to the article); images under their own licences |

## Software

| Component | License |
| --- | --- |
| Draco decoder (`draco/`) — Google Draco via three.js | Apache 2.0 |
| three.js, 3d-tiles-renderer, postprocessing, astronomy-engine, React, Zustand, Fuse.js | MIT |
| satellite.js (SGP4/SDP4 propagation, shashwatak/satellite-js) | MIT |
