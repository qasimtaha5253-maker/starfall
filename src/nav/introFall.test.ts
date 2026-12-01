import { describe, expect, it } from 'vitest';
import {
  INTRO_DURATION,
  INTRO_FROM_ALTITUDE,
  INTRO_TURN_DEG,
  IntroFall,
  START_VIEW,
  introPose,
  type IntroCamera,
} from './IntroFall';
import { shouldPlayIntro } from '../ui/intro';

function recorder() {
  const views: { lat: number; lon: number; alt: number; heading: number; pitch: number }[] = [];
  let initial = 0;
  const cam: IntroCamera = {
    setEarthView: (lat, lon, alt, heading, pitch) => views.push({ lat, lon, alt, heading, pitch }),
    setInitialView: () => initial++,
  };
  return { cam, views, initial: () => initial };
}

describe('opening fall into Earth orbit', () => {
  it('starts far out and ends exactly at the start view', () => {
    expect(introPose(0).altitude).toBeCloseTo(INTRO_FROM_ALTITUDE, -3);
    expect(introPose(0).heading).toBeCloseTo(INTRO_TURN_DEG, 9);
    expect(introPose(1).altitude).toBeCloseTo(START_VIEW.altitude, -1);
    expect(introPose(1).heading).toBe(0);
  });

  it('falls monotonically and slows down as it settles (no overshoot, no jump at the end)', () => {
    let prev = Infinity;
    let prevStep = Infinity;
    const n = 200;
    for (let i = 0; i <= n; i++) {
      const a = Math.log(introPose(i / n).altitude);
      expect(a).toBeLessThanOrEqual(prev + 1e-12);
      if (i > 1) expect(prev - a).toBeLessThanOrEqual(prevStep + 1e-12);
      if (i > 0) prevStep = prev - a;
      prev = a;
    }
    // The last frame step is tiny: the hand-off to the orbit camera is seamless.
    const last = introPose(1 - 1 / 60 / INTRO_DURATION).altitude;
    expect(last / START_VIEW.altitude - 1).toBeLessThan(1e-4);
  });

  it('holds at the start point until played, then plays out and hands over to the start view', () => {
    const r = recorder();
    const fall = new IntroFall(r.cam);
    let done = 0;
    fall.onDone = () => done++;
    for (let i = 0; i < 30; i++) expect(fall.update(1 / 60)).toBe(true);
    expect(r.views.every((v) => Math.abs(v.alt - INTRO_FROM_ALTITUDE) < 1)).toBe(true);
    fall.play();
    let frames = 0;
    while (fall.update(1 / 60)) frames++;
    expect(frames).toBeGreaterThan(INTRO_DURATION * 60 - 3);
    expect(frames).toBeLessThan(INTRO_DURATION * 60 + 3);
    expect(r.initial()).toBe(1);
    expect(done).toBe(1);
    expect(fall.active).toBe(false);
    expect(
      r.views.every((v) => v.pitch === -90 && v.lat === START_VIEW.lat && v.lon === START_VIEW.lon),
    ).toBe(true);
  });

  it('skipping finishes at the start view once', () => {
    const r = recorder();
    const fall = new IntroFall(r.cam);
    fall.play();
    fall.update(0.5);
    fall.finish();
    fall.finish();
    expect(fall.update(1 / 60)).toBe(false);
    expect(r.initial()).toBe(1);
  });

  it('plays only on the first visit of a session, and never for deep links', () => {
    expect(shouldPlayIntro('', false)).toBe(true);
    expect(shouldPlayIntro('#', false)).toBe(true);
    expect(shouldPlayIntro('', true)).toBe(false);
    expect(shouldPlayIntro('#/earth/43.6426,-79.3871,450m/h120,p-25', false)).toBe(false);
    expect(shouldPlayIntro('#/space/andromeda/2.1Mly', false)).toBe(false);
  });
});
