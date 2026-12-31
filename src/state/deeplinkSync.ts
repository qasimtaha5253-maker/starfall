/**
 * Keeps the URL hash in sync with the view (so every view is shareable) and
 * flies to the view encoded in a hash when the page opens or the hash changes
 * (links, bookmarks).
 */
import { Vector3 } from 'three';
import type { Engine } from '../engine/Engine';
import type { SbdbResponse } from '../../api/sbdb';
import { placeSpec, splitId, type Target } from '../nav/targets';
import { resolveName } from '../search/sesame';
import { decodeView, encodeView, type ViewState } from './deeplink';
import { useStore } from './store';

const WRITE_INTERVAL_MS = 1000;

/** Resolves a target id, fetching run-time ones (asteroids, SIMBAD objects) when needed. */
export async function resolveTargetId(engine: Engine, id: string): Promise<string | null> {
  if (engine.targets.resolve(id)) return id;
  const [kind, rest] = splitId(id);
  if (kind === 'exo') {
    await engine.exoplanetsReady;
    return engine.targets.resolve(id) ? id : null;
  }
  if (kind === 'craft') {
    await engine.spacecraftReady;
    return engine.targets.resolve(id) ? id : null;
  }
  try {
    if (kind === 'sbdb') {
      const res = await fetch(`/api/sbdb?sstr=${encodeURIComponent(rest)}`);
      if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return null;
      const j = (await res.json()) as SbdbResponse;
      return j.type === 'object' ? engine.addSmallBody(j.body) : null;
    }
    if (kind === 'sky') {
      const r = await resolveName(rest);
      return r ? engine.addSkyObject(r, rest) : null;
    }
    if (kind === 'radec') {
      const [ra, dec] = rest.split(',').map(Number);
      return Number.isFinite(ra) && Number.isFinite(dec) ? engine.addSkyDirection(ra, dec) : null;
    }
  } catch (e) {
    console.warn('[starfall] could not resolve', id, e);
  }
  return null;
}

/** Flies to a decoded view. Returns false if its object could not be found. */
export async function applyView(engine: Engine, v: ViewState): Promise<boolean> {
  if (v.frame === 'earth') {
    const spec = placeSpec({ lat: v.lat, lon: v.lon, alt: v.alt, heading: v.heading, pitch: v.pitch });
    engine.flyTo(`view:${spec}`, {
      onArrive: () => {
        if (v.target) void resolveTargetId(engine, v.target).then((id) => id && engine.select(id));
      },
    });
    return true;
  }
  await engine.catalogsReady;
  const bySlug = async () =>
    engine.targets.findBySlug(v.slug) ??
    // Spacecraft and exoplanets have files of their own, which may still be on their way.
    (await Promise.all([engine.spacecraftReady, engine.exoplanetsReady]).then(() =>
      engine.targets.findBySlug(v.slug),
    ));
  const id = v.target ? await resolveTargetId(engine, v.target) : await bySlug();
  const base = id ? engine.targets.resolve(id) : null;
  if (!id || !base) return false;
  // Same object, but the camera sits at the linked distance and direction.
  const dir = v.view
    ? new Vector3(
        Math.cos((v.view.lat * Math.PI) / 180) * Math.cos((v.view.lon * Math.PI) / 180),
        Math.cos((v.view.lat * Math.PI) / 180) * Math.sin((v.view.lon * Math.PI) / 180),
        Math.sin((v.view.lat * Math.PI) / 180),
      )
    : null;
  const t: Target = {
    ...base,
    viewDistance: v.distance,
    arrivalDirection: dir ? dir.clone().negate() : base.arrivalDirection,
  };
  engine.select(id);
  engine.flyTo(t);
  return true;
}

/** Starts the two-way sync. Call once after the engine is created. */
export function initDeepLinks(engine: Engine): void {
  let applying = false;
  let last = '';

  const apply = async (hash: string) => {
    const v = decodeView(hash);
    const lost = () => useStore.getState().showToast('That link’s place could not be found');
    if (!v) return lost();
    applying = true;
    try {
      if (!(await applyView(engine, v))) lost();
    } finally {
      last = hash;
      applying = false;
    }
  };

  if (location.hash.length > 2) void apply(location.hash);
  window.addEventListener('hashchange', () => {
    if (location.hash !== last) void apply(location.hash);
  });

  setInterval(() => {
    if (applying || engine.flight.active || document.hidden) return;
    const hash = encodeView(engine.currentView());
    if (hash !== last && hash !== location.hash) {
      last = hash;
      history.replaceState(null, '', hash);
    }
  }, WRITE_INTERVAL_MS);
}

/** Navigates to a hash (bookmarks): goes through `hashchange` so it is applied once. */
export function navigateToHash(hash: string): void {
  if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = hash;
}
