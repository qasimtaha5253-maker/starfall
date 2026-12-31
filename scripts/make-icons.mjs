// Renders the app icons from public/icons/icon.svg (run by hand after changing it):
//   node scripts/make-icons.mjs
// The drawing is full-bleed with everything that matters inside the central
// 80 %, so the same picture serves as the maskable icon.
import sharp from 'sharp';
import { readFile } from 'node:fs/promises';

const dir = new URL('../public/icons/', import.meta.url);
const svg = await readFile(new URL('icon.svg', dir));
const render = (size) => sharp(svg, { density: 288 }).resize(size, size);
/** Rounded corners, for places that show the icon as it is. */
const rounded = (size) => {
  const r = Math.round(size * 0.22);
  return Buffer.from(
    `<svg width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${r}"/></svg>`,
  );
};
const out = (name) => new URL(name, dir).pathname;

for (const size of [192, 512]) {
  await render(size)
    .composite([{ input: rounded(size), blend: 'dest-in' }])
    .png({ palette: true })
    .toFile(out(`icon-${size}.png`));
  await render(size)
    .flatten({ background: '#02040a' })
    .png({ palette: true })
    .toFile(out(`maskable-${size}.png`));
}
// iOS rounds the corners itself and shows transparency as black.
await render(180)
  .flatten({ background: '#02040a' })
  .png({ palette: true })
  .toFile(out('apple-touch-icon.png'));
await render(48)
  .composite([{ input: rounded(48), blend: 'dest-in' }])
  .png()
  .toFile(out('favicon-48.png'));
