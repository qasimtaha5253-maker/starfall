// Mobile overlay regression test (bug: "UI disappears when zooming into Earth").
//
//   node tests/e2e/mobile-ui.mjs [baseUrl]
//
// For an emulated iPhone and Pixel (touch, DPR 3) it pinch-zooms from orbit to
// street level and checks after every step that the overlay is still on top
// and on screen (hit-tested, not just present in the DOM), the page has not
// zoomed, no errors were thrown, and that the overlay survives a WebGL
// context loss + restore. Exits non-zero on any failure.
import { chromium, devices } from 'playwright';

const base = process.argv[2] ?? 'http://localhost:4173/';
const DEVICES = ['iPhone 13', 'Pixel 7'];
const UI = ['.search', '.toolbar', '.mode-switcher'];
const failures = [];

const launchArgs = [
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist',
];
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined;

async function checkOverlay(page, label) {
  const r = await page.evaluate((sels) => {
    const out = { missing: [], covered: [], offscreen: [] };
    for (const sel of sels) {
      const el = document.querySelector(sel);
      if (!el) {
        out.missing.push(sel);
        continue;
      }
      const b = el.getBoundingClientRect();
      const x = b.left + Math.min(b.width / 2, 20);
      const y = b.top + b.height / 2;
      if (
        b.width < 4 ||
        b.height < 4 ||
        b.right < 0 ||
        b.bottom < 0 ||
        b.left > innerWidth ||
        b.top > innerHeight
      )
        out.offscreen.push(sel);
      const hit = document.elementFromPoint(x, y);
      if (!hit || !(el === hit || el.contains(hit)))
        out.covered.push(`${sel}→${hit?.tagName ?? 'none'}#${hit?.id ?? ''}`);
    }
    const vv = window.visualViewport;
    out.scale = vv ? vv.scale : 1;
    return out;
  }, UI);
  const problems = [
    ...r.missing.map((s) => `${s} missing`),
    ...r.covered.map((s) => `${s} covered`),
    ...r.offscreen.map((s) => `${s} off screen`),
    ...(Math.abs(r.scale - 1) > 0.01 ? [`page zoomed ×${r.scale}`] : []),
  ];
  if (problems.length) failures.push(`${label}: ${problems.join(', ')}`);
  return problems.length === 0;
}

for (const name of DEVICES) {
  const browser = await chromium.launch({ args: launchArgs, executablePath });
  const ctx = await browser.newContext({ ...devices[name] });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const client = await ctx.newCDPSession(page);
  const { width: W, height: H } = devices[name].viewport;
  const pinch = async (from, to) => {
    const pts = (r) => [
      { x: W / 2 - r, y: H / 2, id: 0 },
      { x: W / 2 + r, y: H / 2, id: 1 },
    ];
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts(from) });
    for (let i = 1; i <= 12; i++) {
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: pts(from + ((to - from) * i) / 12),
      });
      await page.waitForTimeout(16);
    }
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };

  await page.goto(`${base}?quality=low&diag`, { waitUntil: 'load', timeout: 120_000 });
  // The opening intro plays on a first visit; it must fall into orbit and get out of the way.
  if (!(await page.$('#intro'))) failures.push(`${name}: no opening intro on a first visit`);
  await page.waitForSelector('#intro', { state: 'detached', timeout: 30_000 });
  await page.waitForSelector('.search', { timeout: 60_000 });
  await page.waitForTimeout(1500);
  await checkOverlay(page, `${name} start`);

  const fontSize = await page.evaluate(() =>
    parseFloat(getComputedStyle(document.querySelector('.search input')).fontSize),
  );
  if (fontSize < 16)
    failures.push(`${name}: search input font ${fontSize}px (< 16 px makes iOS zoom the page)`);

  for (let i = 1; i <= 7; i++) {
    await pinch(40, 160);
    await page.waitForTimeout(1200);
    await checkOverlay(page, `${name} after pinch ${i}`);
  }
  const alt = await page.evaluate(() => document.querySelector('.hud-debug')?.innerText.split('\n')[0] ?? '');
  console.log(`${name}: zoomed to ${alt}`);

  // GPU memory exhaustion: the browser drops the WebGL context; the overlay must stay.
  await page.evaluate(() => {
    const c = document.getElementById('starfall-canvas');
    const gl = c.getContext('webgl2') ?? c.getContext('webgl');
    const ext = gl?.getExtension('WEBGL_lose_context');
    ext?.loseContext();
    setTimeout(() => ext?.restoreContext(), 800);
  });
  await page.waitForTimeout(400);
  await checkOverlay(page, `${name} context lost`);
  await page.waitForTimeout(2500);
  await checkOverlay(page, `${name} context restored`);

  if (errors.length) failures.push(`${name}: page errors: ${errors.slice(0, 3).join(' | ')}`);
  await browser.close();
}

if (failures.length) {
  console.error('Mobile overlay regression FAILED:\n  ' + failures.join('\n  '));
  process.exit(1);
}
console.log('Mobile overlay regression passed.');
