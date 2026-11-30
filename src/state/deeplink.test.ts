import { describe, expect, it } from 'vitest';
import { decodeView, encodeView, slugify, type EarthView, type SpaceView } from './deeplink';
import { METERS_PER_AU, METERS_PER_MLY } from '../engine/units';

describe('deep links', () => {
  it('decodes the spec examples', () => {
    expect(decodeView('#/earth/43.6426,-79.3871,450m/h120,p-25')).toEqual({
      frame: 'earth',
      lat: 43.6426,
      lon: -79.3871,
      alt: 450,
      heading: 120,
      pitch: -25,
      target: undefined,
    });
    const s = decodeView('#/space/andromeda/2.1Mly') as SpaceView;
    expect(s.frame).toBe('space');
    expect(s.slug).toBe('andromeda');
    expect(s.distance / METERS_PER_MLY).toBeCloseTo(2.1, 6);
  });

  it('round-trips Earth views', () => {
    const v: EarthView = {
      frame: 'earth',
      lat: -33.85678,
      lon: 151.21529,
      alt: 12_300,
      heading: 270,
      pitch: -60,
    };
    const back = decodeView(encodeView(v)) as EarthView;
    expect(back.lat).toBeCloseTo(v.lat, 5);
    expect(back.lon).toBeCloseTo(v.lon, 5);
    expect(back.alt / v.alt).toBeCloseTo(1, 4);
    expect(back.heading).toBe(270);
    expect(back.pitch).toBe(-60);
  });

  it('round-trips space views with direction and target', () => {
    const v: SpaceView = {
      frame: 'space',
      slug: 'saturn',
      distance: 0.0021 * METERS_PER_AU,
      view: { lon: 123.4, lat: -12.5 },
      target: 'body:titan',
    };
    const enc = encodeView(v);
    expect(enc).toContain('#/space/saturn/');
    const back = decodeView(enc) as SpaceView;
    expect(back.slug).toBe('saturn');
    expect(back.distance / v.distance).toBeCloseTo(1, 4);
    expect(back.view).toEqual({ lon: 123.4, lat: -12.5 });
    expect(back.target).toBe('body:titan');
  });

  it('normalises headings and clamps pitch', () => {
    const enc = encodeView({ frame: 'earth', lat: 0, lon: 0, alt: 100, heading: -30, pitch: -45 });
    expect(enc).toContain('h330');
    expect((decodeView('#/earth/0,0,100m/h10,p-200') as EarthView).pitch).toBe(-90);
  });

  it('rejects malformed links', () => {
    expect(decodeView('')).toBeNull();
    expect(decodeView('#/earth/abc,def')).toBeNull();
    expect(decodeView('#/earth/95,10,1km')).toBeNull();
    expect(decodeView('#/space/mars/banana')).toBeNull();
    expect(decodeView('#/nowhere')).toBeNull();
  });

  it('slugifies names', () => {
    expect(slugify('Andromeda Galaxy')).toBe('andromeda-galaxy');
    expect(slugify("Barnard's Galaxy")).toBe('barnards-galaxy');
    expect(slugify('Boötes I')).toBe('bootes-i');
    expect(slugify('Sagittarius A*')).toBe('sagittarius-a');
    expect(slugify('Wolf–Lundmark–Melotte')).toBe('wolf-lundmark-melotte');
  });
});
