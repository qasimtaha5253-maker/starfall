import { BufferGeometry, Float32BufferAttribute, Uint32BufferAttribute } from 'three';

/**
 * Oblate ellipsoid in body-fixed axes (z = rotation axis, x = prime meridian),
 * with equirectangular UVs (u = 0 at longitude −180°, v = 0 at the south pole)
 * and geodetic normals. Units are whatever `a`/`b` are given in.
 */
export function createEllipsoidGeometry(
  a: number,
  b: number,
  lonSegments = 128,
  latSegments = 64,
): BufferGeometry {
  const e2 = 1 - (b * b) / (a * a);
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  for (let j = 0; j <= latSegments; j++) {
    const v = j / latSegments;
    const lat = (v - 0.5) * Math.PI;
    const sl = Math.sin(lat);
    const cl = Math.cos(lat);
    const n = a / Math.sqrt(1 - e2 * sl * sl);
    for (let i = 0; i <= lonSegments; i++) {
      const u = i / lonSegments;
      const lon = (u - 0.5) * 2 * Math.PI;
      const so = Math.sin(lon);
      const co = Math.cos(lon);
      positions.push(n * cl * co, n * cl * so, n * (1 - e2) * sl);
      normals.push(cl * co, cl * so, sl);
      uvs.push(u, v);
    }
  }
  const indices: number[] = [];
  const row = lonSegments + 1;
  for (let j = 0; j < latSegments; j++) {
    for (let i = 0; i < lonSegments; i++) {
      const p0 = j * row + i;
      const p1 = p0 + 1;
      const p2 = p0 + row;
      const p3 = p2 + 1;
      // counter-clockwise when viewed from outside
      if (j !== 0) indices.push(p0, p1, p3);
      if (j !== latSegments - 1) indices.push(p0, p3, p2);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  g.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  g.setIndex(new Uint32BufferAttribute(indices, 1));
  g.computeBoundingSphere();
  return g;
}
