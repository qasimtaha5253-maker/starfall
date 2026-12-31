import { AdditiveBlending, BufferAttribute, BufferGeometry, Points, ShaderMaterial } from 'three';
import { LOGDEPTH_FRAG, LOGDEPTH_FRAG_PARS, LOGDEPTH_VERT, LOGDEPTH_VERT_PARS } from '../shared/glsl';

const AU_KM = 149_597_870.7;
const DEG = Math.PI / 180;
/** Jupiter's mean longitude at J2000 (deg). */
const JUPITER_L0 = 34.396;

/** Mean-motion resonances with Jupiter that carve the Kirkwood gaps (AU). */
const KIRKWOOD = [2.502, 2.825, 2.958, 3.279];

/**
 * Small bodies as Keplerian orbits solved on the GPU. With
 * public/data/asteroids.bin (JPL SBDB, ~40k intrinsically brightest objects:
 * main belt, Trojans, Hildas, Centaurs, Kuiper belt) these are real orbits.
 * Without it (local dev before `npm run data`) a procedural placeholder with
 * main-belt statistics is shown instead.
 */
export class AsteroidBelt {
  readonly points: Points;
  readonly material: ShaderMaterial;

  constructor(count = 12_000, seed = 7) {
    let s = seed;
    const rnd = () => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };
    const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
    const trojans = Math.round(count * 0.12);
    const orbit = new Float32Array(count * 4); // a(km), e, i, node
    const orbit2 = new Float32Array(count * 4); // argPeri, M0, n(rad/day), brightness
    for (let k = 0; k < count; k++) {
      let a: number;
      let e: number;
      let inc: number;
      let M0: number;
      const node = rnd() * 2 * Math.PI;
      const peri = rnd() * 2 * Math.PI;
      if (k < count - trojans) {
        // Main belt with Kirkwood gaps (rejection sampling)
        do {
          a = 2.1 + 1.2 * rnd();
        } while (KIRKWOOD.some((g) => Math.abs(a - g) < 0.018 * (0.4 + rnd())));
        e = Math.min(0.32, Math.abs(gauss()) * 0.09);
        inc = Math.abs(gauss()) * 8 * DEG;
        M0 = rnd() * 2 * Math.PI;
      } else {
        // Trojans librating around L4 / L5
        a = 5.2026 + gauss() * 0.05;
        e = Math.abs(gauss()) * 0.06;
        inc = Math.abs(gauss()) * 12 * DEG;
        const lead = rnd() < 0.6 ? 60 : -60;
        const lambda = (JUPITER_L0 + lead + gauss() * 12) * DEG;
        M0 = lambda - node - peri;
      }
      const n = (2 * Math.PI) / (365.25 * Math.pow(a, 1.5));
      orbit.set([a * AU_KM, e, inc, node], k * 4);
      orbit2.set([peri, M0, n, 0.4 + 0.6 * rnd()], k * 4);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(count * 3), 3));
    g.setAttribute('aOrbit', new BufferAttribute(orbit, 4));
    g.setAttribute('aOrbit2', new BufferAttribute(orbit2, 4));
    this.material = new ShaderMaterial({
      uniforms: {
        uDays: { value: 0 },
        /** Epoch of the mean anomalies, days since J2000 (0 for the procedural placeholder). */
        uEpoch: { value: 0 },
        uOpacity: { value: 1 },
        uPixelRatio: { value: 1 },
      },
      vertexShader: /* glsl */ `
        ${LOGDEPTH_VERT_PARS}
        attribute vec4 aOrbit;
        attribute vec4 aOrbit2;
        uniform float uDays;
        uniform float uEpoch;
        varying vec3 vTint;
        uniform float uPixelRatio;
        uniform float uOpacity;
        varying float vAlpha;
        void main() {
          float a = aOrbit.x, e = aOrbit.y, inc = aOrbit.z, node = aOrbit.w;
          float peri = aOrbit2.x;
          float M = mod(aOrbit2.y + aOrbit2.z * (uDays - uEpoch), 6.2831853);
          float E = M;
          for (int i = 0; i < 5; i++) E = E - (E - e * sin(E) - M) / (1.0 - e * cos(E));
          vec2 p = vec2(a * (cos(E) - e), a * sqrt(1.0 - e * e) * sin(E));
          float cw = cos(peri), sw = sin(peri);
          float co = cos(node), so = sin(node), ci = cos(inc), si = sin(inc);
          float x1 = p.x * cw - p.y * sw;
          float y1 = p.x * sw + p.y * cw;
          vec3 pos = vec3(co * x1 - so * ci * y1, so * x1 + co * ci * y1, si * y1);
          vec4 mv = modelViewMatrix * vec4(pos, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = 1.3 * uPixelRatio;
          vAlpha = uOpacity * aOrbit2.w;
          float aAu = a / ${AU_KM.toFixed(1)};
          // Kuiper belt objects bluish-grey, Trojans/Hildas neutral, main belt warm
          vTint = aAu > 25.0 ? vec3(0.55, 0.62, 0.75) : aAu > 3.6 ? vec3(0.62, 0.58, 0.52) : vec3(0.62, 0.56, 0.48);
          ${LOGDEPTH_VERT}
        }
      `,
      fragmentShader: /* glsl */ `
        ${LOGDEPTH_FRAG_PARS}
        varying float vAlpha;
        varying vec3 vTint;
        void main() {
          ${LOGDEPTH_FRAG}
          vec2 d = gl_PointCoord * 2.0 - 1.0;
          float f = max(0.0, 1.0 - dot(d, d));
          gl_FragColor = vec4(vTint * f * vAlpha, 1.0);
        }
      `,
      blending: AdditiveBlending,
      depthWrite: false,
      transparent: true,
    });
    this.points = new Points(g, this.material);
    this.points.frustumCulled = false;
  }

  /** True once real JPL SBDB orbits replaced the procedural placeholder. */
  real = false;

  /**
   * Replaces the placeholder with real osculating elements from
   * public/data/asteroids.bin (8 floats per object: a [AU], e, i, Ω, ω, M at
   * epoch [rad], n [rad/day], H), sorted brightest first.
   */
  setRealOrbits(elements: Float32Array, epochDaysSinceJ2000: number): void {
    const n = Math.floor(elements.length / 8);
    const orbit = new Float32Array(n * 4);
    const orbit2 = new Float32Array(n * 4);
    for (let k = 0; k < n; k++) {
      const o = k * 8;
      const H = elements[o + 7];
      orbit.set([elements[o] * AU_KM, elements[o + 1], elements[o + 2], elements[o + 3]], k * 4);
      // brightness: H ≈ 3 (Ceres) → 1, H ≈ 16 → 0.25
      orbit2.set(
        [
          elements[o + 4],
          elements[o + 5],
          elements[o + 6],
          0.25 + 0.75 * Math.min(1, Math.max(0, (16 - H) / 10)),
        ],
        k * 4,
      );
    }
    const g = this.points.geometry;
    g.setAttribute('position', new BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('aOrbit', new BufferAttribute(orbit, 4));
    g.setAttribute('aOrbit2', new BufferAttribute(orbit2, 4));
    g.setDrawRange(0, n);
    this.material.uniforms.uEpoch.value = epochDaysSinceJ2000;
    this.real = true;
  }

  /** Draws at most `n` asteroids: the brightest ones, once the real orbits are in. */
  setLimit(n: number): void {
    const count = this.points.geometry.getAttribute('position').count;
    this.points.geometry.setDrawRange(0, Math.min(n, count));
  }

  /** @param daysSinceJ2000 simulation time; @param opacity visibility 0..1 */
  update(daysSinceJ2000: number, opacity: number, pixelRatio: number): void {
    const u = this.material.uniforms;
    u.uDays.value = daysSinceJ2000;
    u.uOpacity.value = opacity;
    u.uPixelRatio.value = pixelRatio;
    this.points.visible = opacity > 0.003;
  }

  dispose(): void {
    this.points.geometry.dispose();
    this.material.dispose();
  }
}
