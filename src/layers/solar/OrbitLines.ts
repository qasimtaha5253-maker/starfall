import {
  Matrix4,
  type Matrix3,
  AdditiveBlending,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  LineLoop,
  ShaderMaterial,
  Vector3,
} from 'three';
import type { AstroTime } from 'astronomy-engine';
import { Body, GeoMoon, HelioVector } from 'astronomy-engine';
import type { BodyId } from '../../data/bodies';
import type { BodyState, Universe } from '../../engine/Universe';
import { EQJ_TO_ECL } from '../../engine/frames';
import { METERS_PER_AU } from '../../engine/units';
import { LOGDEPTH_FRAG, LOGDEPTH_FRAG_PARS, LOGDEPTH_VERT, LOGDEPTH_VERT_PARS } from '../shared/glsl';

/** Sidereal periods (days) for sampling planet orbits. */
const PLANET_PERIODS: Partial<Record<BodyId, [Body, number]>> = {
  mercury: [Body.Mercury, 87.969],
  venus: [Body.Venus, 224.701],
  earth: [Body.Earth, 365.256],
  mars: [Body.Mars, 686.98],
  jupiter: [Body.Jupiter, 4332.59],
  saturn: [Body.Saturn, 10759.22],
  uranus: [Body.Uranus, 30688.5],
  neptune: [Body.Neptune, 60182],
  pluto: [Body.Pluto, 90560],
};

const SAMPLES = 512;

export interface OrbitLine {
  body: BodyState;
  /** Parent whose position the line is drawn around. */
  parent: BodyState;
  line: LineLoop;
  material: ShaderMaterial;
}

function orbitMaterial(color: Color): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { uColor: { value: color }, uOpacity: { value: 0.35 } },
    vertexShader: /* glsl */ `
      ${LOGDEPTH_VERT_PARS}
      void main() {
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        ${LOGDEPTH_VERT}
      }
    `,
    fragmentShader: /* glsl */ `
      ${LOGDEPTH_FRAG_PARS}
      uniform vec3 uColor;
      uniform float uOpacity;
      void main() {
        ${LOGDEPTH_FRAG}
        gl_FragColor = vec4(uColor * uOpacity, 1.0);
      }
    `,
    blending: AdditiveBlending,
    depthWrite: false,
    transparent: true,
  });
}

/**
 * Faint orbit paths. Planet orbits are sampled from astronomy-engine over one
 * period around the current date (so they include real eccentricity and
 * inclination); moon orbits are sampled around their parent.
 */
export class OrbitLines {
  readonly group = new Group();
  readonly lines: OrbitLine[] = [];

  constructor(universe: Universe, epoch: AstroTime) {
    const _v = new Vector3();
    const sun = universe.get('sun');
    for (const body of universe.bodies) {
      let pts: number[] | null = null;
      let parent: BodyState = sun;
      const planet = PLANET_PERIODS[body.id];
      if (planet) {
        const [aeBody, period] = planet;
        pts = [];
        for (let i = 0; i < SAMPLES; i++) {
          const t = epoch.AddDays((i / SAMPLES - 0.5) * period);
          const h = HelioVector(aeBody, t);
          _v.set(h.x, h.y, h.z)
            .multiplyScalar(METERS_PER_AU / 1000)
            .applyMatrix3(EQJ_TO_ECL);
          pts.push(_v.x, _v.y, _v.z);
        }
      } else if (body.id === 'moon') {
        parent = universe.get('earth');
        pts = [];
        for (let i = 0; i < SAMPLES; i++) {
          const m = GeoMoon(epoch.AddDays((i / SAMPLES - 0.5) * 27.3217));
          _v.set(m.x, m.y, m.z)
            .multiplyScalar(METERS_PER_AU / 1000)
            .applyMatrix3(EQJ_TO_ECL);
          pts.push(_v.x, _v.y, _v.z);
        }
      } else if (body.def.orbit && body.def.parent) {
        // Circular orbit in the parent's equatorial plane (radius in km); the
        // group is re-oriented every frame with the parent's equator frame.
        parent = universe.get(body.def.parent);
        pts = [];
        const a = body.def.orbit.a;
        const inc = ((body.def.orbit.inclination ?? 0) * Math.PI) / 180;
        for (let i = 0; i < SAMPLES; i++) {
          const th = (i / SAMPLES) * Math.PI * 2;
          const y = a * Math.sin(th);
          pts.push(a * Math.cos(th), y * Math.cos(inc), y * Math.sin(inc));
        }
      }
      if (!pts) continue;
      const g = new BufferGeometry();
      g.setAttribute('position', new Float32BufferAttribute(pts, 3));
      const material = orbitMaterial(new Color(body.def.color).convertSRGBToLinear().multiplyScalar(0.9));
      const line = new LineLoop(g, material);
      line.frustumCulled = false;
      line.userData.equatorial = !planet && body.id !== 'moon';
      this.group.add(line);
      this.lines.push({ body, parent, line, material });
    }
  }

  /**
   * @param parentRelKm camera-relative position (km) of each parent body
   * @param bodyRadiusPx projected radius of each body in pixels (to fade lines near resolved bodies)
   * @param parentDistance distance camera–parent (m)
   */
  update(
    parentRelKm: (id: BodyId) => Vector3,
    bodyRadiusPx: (id: BodyId) => number,
    parentDistance: (id: BodyId) => number,
    visible: boolean,
  ): void {
    this.group.visible = visible;
    if (!visible) return;
    for (const o of this.lines) {
      o.line.position.copy(parentRelKm(o.parent.id));
      if (o.line.userData.equatorial)
        o.line.quaternion.setFromRotationMatrix(matrix4From3(o.parent.equatorFrame));
      // Fade out when the body itself is large on screen (line would cut through it)
      const px = bodyRadiusPx(o.body.id);
      const nearFade = 1 - smooth(6, 40, px);
      // Moon orbits only when reasonably close to the parent system
      let systemFade = 1;
      if (o.parent.id !== 'sun') {
        const orbitR = o.body.def.orbit?.a ?? 384_400;
        const d = parentDistance(o.parent.id) / 1000;
        systemFade = 1 - smooth(orbitR * 40, orbitR * 120, d);
      }
      o.material.uniforms.uOpacity.value = (o.parent.id === 'sun' ? 0.14 : 0.09) * nearFade * systemFade;
      o.line.visible = o.material.uniforms.uOpacity.value > 0.003;
    }
  }

  dispose(): void {
    for (const o of this.lines) {
      o.line.geometry.dispose();
      o.material.dispose();
    }
  }
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

const _m4 = new Matrix4();
function matrix4From3(m: Matrix3): Matrix4 {
  return _m4.setFromMatrix3(m);
}
