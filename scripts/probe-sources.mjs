// Informational: checks that every external data source used by `npm run data`
// is reachable from the current network and prints a short report (as GitHub
// Actions notices when run in CI). Never fails.
const SOURCES = {
  'HYG (GitHub)': 'https://raw.githubusercontent.com/astronexus/HYG-Database/main/README.md',
  'Solar System Scope': 'https://www.solarsystemscope.com/textures/download/2k_neptune.jpg',
  'NASA SVS Moon Kit': 'https://svs.gsfc.nasa.gov/vis/a000000/a004700/a004720/lroc_color_poles_1k.jpg',
  'ESA Gaia sky map':
    'https://sci.esa.int/documents/33580/35361/1567215018720-ESA_Gaia_DR2_AllSky_Brightness_Colour_Cartesian_1000x500.png',
  'JPL SBDB': 'https://ssd-api.jpl.nasa.gov/sbdb_query.api?fields=full_name&limit=1',
  'JPL satellite elements': 'https://ssd.jpl.nasa.gov/sats/elem/',
  'LVDB (GitHub)':
    'https://raw.githubusercontent.com/apace7/local_volume_database/main/code/release_version.txt',
  'VizieR McConnachie 2012':
    'https://vizier.cds.unistra.fr/viz-bin/asu-tsv?-source=J/AJ/144/4&-out.max=3&-out.all',
  'VizieR UNGC': 'https://vizier.cds.unistra.fr/viz-bin/asu-tsv?-source=J/AJ/145/101&-out.max=3&-out.all',
};

const ci = !!process.env.GITHUB_ACTIONS;
const note = (msg) => console.log(ci ? `::notice title=data-source::${msg.replace(/\n/g, ' ⏎ ')}` : msg);

for (const [name, url] of Object.entries(SOURCES)) {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Starfall-data-pipeline/1.0' },
      signal: AbortSignal.timeout(30_000),
    });
    const text = res.headers.get('content-type')?.includes('text') ? await res.text() : '';
    const unavailable = /Page unavailable/i.test(text);
    note(`${name}: HTTP ${res.status}${unavailable ? ' (CDS "page unavailable")' : ''}`);
    if (name.startsWith('VizieR') && res.ok && !unavailable) {
      // Report table names and column headers so the parser can be checked.
      const lines = text.split('\n');
      const out = [];
      for (let i = 0; i < lines.length && out.length < 30; i++) {
        const l = lines[i];
        if (/^#(Table|RESOURCE|Title|Name)/.test(l)) out.push(l.trim());
        else if (!l.startsWith('#') && l.includes('\t') && /[A-Za-z]/.test(l) && !/^-+\t/.test(l)) {
          out.push('COLS ' + l.trim().slice(0, 400));
          // skip units/dashes/data rows of this table
          while (i + 1 < lines.length && lines[i + 1].trim() !== '' && !lines[i + 1].startsWith('#')) i++;
        }
      }
      for (const l of out) note(`${name} ${l}`);
    }
  } catch (e) {
    note(`${name}: FAILED (${e.message})`);
  }
}
