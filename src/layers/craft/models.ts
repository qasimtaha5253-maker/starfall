import {
  BoxGeometry,
  CircleGeometry,
  CylinderGeometry,
  DoubleSide,
  FrontSide,
  Group,
  LatheGeometry,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  Shape,
  ShapeGeometry,
  Vector2,
  Vector3,
  type BufferGeometry,
  type Material,
} from 'three';
import type { SpacecraftId } from '../../data/spacecraft';

/**
 * Simple procedural models of the spacecraft, in metres, built from a few
 * primitives so they stay light on phones. They are recognisable rather than
 * exact: proportions and the main parts (arrays, mirrors, sunshields, dishes)
 * follow the real craft.
 *
 * Model axes, which the layer orients each frame:
 *  - ISS, Hubble: +z away from Earth, +y along the direction of travel.
 *  - JWST, Gaia: −z toward the Sun (sunshield / solar side).
 *  - Voyagers: +z toward Earth (the high-gain antenna).
 */
export interface CraftModel {
  group: Group;
  /** Turns sun-tracking parts given the Sun direction in model axes, and the time (s). */
  animate(sunLocal: Vector3, seconds: number): void;
}

type MatSpec = { color: string; metalness?: number; roughness?: number; side?: 'double' };

const material = (m: MatSpec): MeshStandardMaterial =>
  new MeshStandardMaterial({
    color: m.color,
    metalness: m.metalness ?? 0.15,
    roughness: m.roughness ?? 0.6,
    side: m.side === 'double' ? DoubleSide : FrontSide,
  });

function mesh(geometry: BufferGeometry, mat: Material, x = 0, y = 0, z = 0): Mesh {
  const m = new Mesh(geometry, mat);
  m.position.set(x, y, z);
  m.frustumCulled = false;
  return m;
}

const _up = new Vector3(0, 1, 0);

/** A cylinder from a to b (for booms and struts). */
function strut(a: Vector3, b: Vector3, radius: number, mat: Material, segments = 6): Mesh {
  const d = b.clone().sub(a);
  const m = mesh(new CylinderGeometry(radius, radius, d.length(), segments), mat);
  m.position.copy(a).addScaledVector(d, 0.5);
  m.quaternion.copy(new Quaternion().setFromUnitVectors(_up, d.normalize()));
  return m;
}

/** A cylinder whose axis is along z. */
function zCylinder(r: number, length: number, mat: Material, segments = 16, rTop = r): Mesh {
  const m = mesh(new CylinderGeometry(rTop, r, length, segments), mat);
  m.rotation.x = Math.PI / 2;
  return m;
}

// ---------------------------------------------------------------------------

function iss(): CraftModel {
  const g = new Group();
  const truss = material({ color: '#b9b4a8', metalness: 0.5, roughness: 0.45 });
  const hull = material({ color: '#cfccc4', roughness: 0.6 });
  const array = material({ color: '#8a6331', metalness: 0.35, roughness: 0.4, side: 'double' });
  const radiator = material({ color: '#d8d8d4', roughness: 0.75, side: 'double' });
  const rArray = material({ color: '#22325c', metalness: 0.3, roughness: 0.4, side: 'double' });

  g.add(mesh(new BoxGeometry(108, 2.4, 2.4), truss, 0, 0, 2.6));
  // Pressurised modules along the direction of travel: US / partner segment ahead, Russian behind.
  const fore = mesh(new CylinderGeometry(2.1, 2.1, 34, 14), hull, 0, 5, 0);
  const aft = mesh(new CylinderGeometry(2.0, 2.0, 32, 14), hull, 0, -28, 0);
  const lab = mesh(new CylinderGeometry(2.2, 2.2, 22, 14), hull, 0, 20, 0);
  lab.rotation.z = Math.PI / 2; // Columbus + Kibo across the front node
  g.add(fore, aft, lab);
  // Russian segment arrays.
  g.add(mesh(new BoxGeometry(29, 3, 0.06), rArray, 0, -36, 0));
  // Radiators below the truss.
  for (const sx of [-1, 1]) g.add(mesh(new BoxGeometry(3.2, 0.12, 13), radiator, sx * 19, 0, -5));

  // Eight solar array wings on four rotating joints, two on each side.
  const joints: Group[] = [];
  for (const sx of [-1, 1]) {
    for (const x of [37, 50]) {
      const j = new Group();
      j.position.set(sx * x, 0, 2.6);
      for (const sy of [-1, 1]) j.add(mesh(new BoxGeometry(11.6, 34, 0.06), array, 0, sy * 19.5, 0));
      g.add(j);
      joints.push(j);
    }
  }
  return {
    group: g,
    animate(sun) {
      // Turn the arrays about the truss (x) so they face the Sun.
      const a = Math.atan2(-sun.y, sun.z);
      for (const j of joints) j.rotation.x = a;
    },
  };
}

function hubble(): CraftModel {
  const g = new Group();
  const foil = material({ color: '#cfcfcf', metalness: 0.7, roughness: 0.32 });
  const aft = material({ color: '#9a9a96', metalness: 0.5, roughness: 0.45 });
  const array = material({ color: '#24345f', metalness: 0.35, roughness: 0.4, side: 'double' });
  const dark = material({ color: '#111111', roughness: 0.9 });
  // Telescope axis along y (the direction of travel), aperture forward.
  g.add(mesh(new CylinderGeometry(1.5, 1.5, 7.2, 20), foil, 0, 3.0, 0));
  g.add(mesh(new CylinderGeometry(2.1, 2.1, 6.0, 20), aft, 0, -3.6, 0));
  const aperture = mesh(new CircleGeometry(1.45, 20), dark, 0, 6.62, 0);
  aperture.rotation.x = -Math.PI / 2;
  g.add(aperture);
  // Two solar array wings on masts at the sides.
  const joint = new Group();
  joint.position.y = -1;
  for (const sx of [-1, 1]) {
    joint.add(strut(new Vector3(sx * 2.1, 0, 0), new Vector3(sx * 4.3, 0, 0), 0.08, aft));
    joint.add(mesh(new BoxGeometry(2.6, 7.1, 0.05), array, sx * 4.4, 0, 0));
  }
  g.add(joint);
  // High-gain antennas on booms.
  for (const sz of [-1, 1]) {
    g.add(strut(new Vector3(0, -2, sz * 2.1), new Vector3(0, -2, sz * 3.6), 0.06, aft));
    const dish = mesh(new CylinderGeometry(0.65, 0.2, 0.25, 12), foil, 0, -2, sz * 3.8);
    dish.rotation.x = Math.PI / 2;
    g.add(dish);
  }
  return {
    group: g,
    animate(sun) {
      // The arrays turn about their masts (x) to face the Sun.
      joint.rotation.x = Math.atan2(-sun.y, sun.z);
    },
  };
}

function webb(): CraftModel {
  const g = new Group();
  const shield = material({ color: '#a69cc0', metalness: 0.35, roughness: 0.5, side: 'double' });
  const gold = material({ color: '#e7b04e', metalness: 0.55, roughness: 0.25 });
  const black = material({ color: '#1a1a1a', roughness: 0.8 });
  const bus = material({ color: '#c8a35c', metalness: 0.5, roughness: 0.45 });
  const array = material({ color: '#22325c', metalness: 0.3, roughness: 0.4, side: 'double' });

  // Five-layer sunshield (three drawn), an elongated hexagon 21 m × 14 m.
  const s = new Shape(
    [
      [10.6, 0],
      [5.6, 7.1],
      [-5.6, 7.1],
      [-10.6, 0],
      [-5.6, -7.1],
      [5.6, -7.1],
    ].map(([x, y]) => new Vector2(x, y)),
  );
  const sg = new ShapeGeometry(s);
  for (let k = 0; k < 3; k++) {
    const layer = mesh(sg, shield, 0, 0, k * 0.35);
    const f = 1 - k * 0.04;
    layer.scale.set(f, f, 1);
    g.add(layer);
  }
  // Primary mirror: 18 gold hexagons (1.32 m across flats) facing +y above the shield.
  const R = 0.76;
  const seg = new CylinderGeometry(R, R, 0.1, 6);
  const mirror = new Group();
  for (let q = -2; q <= 2; q++) {
    for (let r = -2; r <= 2; r++) {
      const ring = Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
      if (ring < 1 || ring > 2) continue;
      mirror.add(mesh(seg, gold, Math.sqrt(3) * R * (q + r / 2), 0, 1.5 * R * r));
    }
  }
  mirror.position.set(0, -1.2, 4.6);
  mirror.rotation.x = -0.12;
  g.add(mirror);
  // Secondary mirror on three struts, backplane behind the primary.
  const sec = new Vector3(0, 6.0, 4.9);
  g.add(mesh(new CylinderGeometry(0.37, 0.37, 0.08, 12), gold, sec.x, sec.y, sec.z));
  for (const [x, z] of [
    [-2.4, 3.4],
    [2.4, 3.4],
    [0, 7.4],
  ])
    g.add(strut(new Vector3(x, -1.0, z), sec, 0.05, black));
  g.add(mesh(new BoxGeometry(3.2, 1.6, 4.4), black, 0, -2.2, 4.4));
  g.add(strut(new Vector3(0, -1.6, -1.2), new Vector3(0, -1.8, 2.2), 0.35, black, 8));
  // Spacecraft bus and solar array on the Sun side.
  g.add(mesh(new BoxGeometry(3, 3, 1.6), bus, 0, -1.2, -1.4));
  g.add(mesh(new BoxGeometry(2.4, 5.8, 0.05), array, 0, -5.6, -1.9));
  return { group: g, animate() {} };
}

function voyager(): CraftModel {
  const g = new Group();
  const white = material({ color: '#d4d3cc', roughness: 0.6, side: 'double' });
  const body = material({ color: '#4a4a48', metalness: 0.45, roughness: 0.45 });
  const foil = material({ color: '#c99a4a', metalness: 0.6, roughness: 0.35 });
  const dark = material({ color: '#2a2a2a', metalness: 0.3, roughness: 0.6 });
  const boom = material({ color: '#b5b5b0', metalness: 0.3, roughness: 0.6 });

  // 3.7 m high-gain dish opening toward +z (Earth).
  const prof: Vector2[] = [];
  for (let i = 0; i <= 10; i++) {
    const r = (1.83 * i) / 10;
    prof.push(new Vector2(r, (r * r) / 4.2));
  }
  const dish = mesh(new LatheGeometry(prof, 28), white, 0, 0, 0.2);
  dish.rotation.x = Math.PI / 2;
  g.add(dish);
  g.add(strut(new Vector3(0, 0, 0.25), new Vector3(0, 0, 1.3), 0.05, boom));
  // Ten-sided bus under the dish.
  const bus = zCylinder(0.9, 0.47, body, 10);
  bus.position.z = -0.3;
  g.add(bus);
  const top = zCylinder(0.75, 0.1, foil, 10);
  top.position.z = -0.03;
  g.add(top);
  // RTG boom with three generators, science boom with the scan platform, magnetometer boom.
  g.add(strut(new Vector3(0.85, 0, -0.35), new Vector3(3.9, 0, -1.3), 0.04, boom));
  for (let k = 0; k < 3; k++) {
    const rtg = strut(
      new Vector3(2.2 + 0.58 * k, 0, -0.82 - 0.18 * k),
      new Vector3(2.7 + 0.58 * k, 0, -0.98 - 0.18 * k),
      0.2,
      dark,
      8,
    );
    g.add(rtg);
  }
  g.add(strut(new Vector3(-0.85, 0, -0.35), new Vector3(-3.0, 0, -0.9), 0.05, boom));
  g.add(mesh(new BoxGeometry(0.8, 0.6, 0.6), body, -3.2, 0, -0.95));
  g.add(strut(new Vector3(0, 0.85, -0.35), new Vector3(0, 13, -0.6), 0.025, boom, 4));
  return { group: g, animate() {} };
}

function gaia(): CraftModel {
  const g = new Group();
  const cells = material({ color: '#1f2d55', metalness: 0.4, roughness: 0.38, side: 'double' });
  // Matte materials: there is no environment for metal to reflect.
  const shieldTop = material({ color: '#5a5f6c', metalness: 0.1, roughness: 0.7, side: 'double' });
  const skirt = material({ color: '#b8924e', metalness: 0.25, roughness: 0.5 });
  const tent = material({ color: '#242424', roughness: 0.85 });
  const spin = new Group();
  // 10 m sunshield, solar cells toward the Sun (−z).
  const shield = mesh(new CircleGeometry(5.1, 12), cells, 0, 0, 0);
  shield.rotation.x = Math.PI;
  const back = mesh(new CircleGeometry(5.05, 12), shieldTop, 0, 0, 0.03);
  spin.add(shield, back);
  // Payload module under its thermal tent.
  const t = zCylinder(1.75, 2.6, tent, 12, 1.55);
  t.position.z = 1.35;
  spin.add(t);
  const svc = zCylinder(1.9, 0.6, skirt, 12);
  svc.position.z = 0.35;
  spin.add(svc);
  g.add(spin);
  return {
    group: g,
    animate(_sun, seconds) {
      // Gaia scanned the sky spinning once every six hours.
      spin.rotation.z = ((seconds % 21_600) / 21_600) * Math.PI * 2;
    },
  };
}

export function createCraftModel(id: SpacecraftId): CraftModel {
  switch (id) {
    case 'iss':
      return iss();
    case 'hubble':
      return hubble();
    case 'jwst':
      return webb();
    case 'gaia':
      return gaia();
    default:
      return voyager();
  }
}
