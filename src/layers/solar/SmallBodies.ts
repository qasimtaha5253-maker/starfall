import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  Line,
  LineLoop,
  ShaderMaterial,
  Vector3,
} from 'three';
import { orbitPoints, positionAt, type OrbitalElements } from '../../search/kepler';
import { METERS_PER_AU, METERS_PER_KM } from '../../engine/units';
import { LOGDEPTH_FRAG, LOGDEPTH_FRAG_PARS, LOGDEPTH_VERT, LOGDEPTH_VERT_PARS } from '../shared/glsl';
import { PointSprites } from '../shared/PointSprites';

const MAX_BODIES = 32;
const KM_PER_AU = METERS_PER_AU / METERS_PER_KM;
const _p: [number, number, number] = [0, 0, 0];

interface SmallBodyItem {
  id: string;
  elements: OrbitalElements;
  comet: boolean;
  line: Line;
  material: ShaderMaterial;
  color: Color;
  /** Heliocentric position (km), refreshed each frame. */
  km: Vector3;
}

function lineMaterial(color: Color): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { uColor: { value: color }, uOpacity: { value: 0.55 } },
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
 * Asteroids and comets found through search (JPL SBDB elements): an orbit
 * line and a marker at the current two-body position. Lives in the
 * Solar-System layer (km, heliocentric ecliptic J2000 around the Sun).
 */
export class SmallBodies {
  readonly group = new Group();
  private readonly items: SmallBodyItem[] = [];
  private readonly sprites = new PointSprites(MAX_BODIES);
  /** Id highlighted in the UI (brighter orbit). */
  selectedId: string | null = null;

  constructor() {
    this.group.add(this.sprites.points);
  }

  has(id: string): boolean {
    return this.items.some((i) => i.id === id);
  }

  add(id: string, elements: OrbitalElements, comet: boolean): void {
    if (this.has(id)) return;
    if (this.items.length >= MAX_BODIES) this.remove(this.items[0].id);
    const pts = orbitPoints(elements, 900, 120);
    const pos = new Float32Array(pts.length);
    for (let k = 0; k < pts.length; k++) pos[k] = pts[k] * KM_PER_AU;
    const geom = new BufferGeometry();
    geom.setAttribute('position', new Float32BufferAttribute(pos, 3));
    const color = new Color(comet ? '#7fe0ff' : '#ffc98a');
    const material = lineMaterial(color);
    const line = elements.e < 1 ? new LineLoop(geom, material) : new Line(geom, material);
    line.frustumCulled = false;
    this.group.add(line);
    this.items.push({ id, elements, comet, line, material, color, km: new Vector3() });
  }

  remove(id: string): void {
    const i = this.items.findIndex((x) => x.id === id);
    if (i < 0) return;
    const it = this.items[i];
    this.group.remove(it.line);
    it.line.geometry.dispose();
    it.material.dispose();
    this.items.splice(i, 1);
  }

  /** Heliocentric ecliptic J2000 position (m) at a Julian date. */
  static positionMeters(elements: OrbitalElements, jd: number, out = new Vector3()): Vector3 {
    positionAt(elements, jd, _p);
    return out.set(_p[0], _p[1], _p[2]).multiplyScalar(METERS_PER_AU);
  }

  /**
   * @param sunRelKm the Sun relative to the camera (km)
   * @param jd current Julian date (TDB)
   * @param opacity overall visibility (hidden near the ground)
   */
  update(sunRelKm: Vector3, jd: number, opacity: number, pixelRatio: number): void {
    this.group.position.copy(sunRelKm);
    this.group.visible = opacity > 0.002 && this.items.length > 0;
    for (let k = 0; k < MAX_BODIES; k++) {
      const it = this.items[k];
      if (!it) {
        this.sprites.set(k, 0, 0, 0, 0, 0, 0, 0, 0);
        continue;
      }
      positionAt(it.elements, jd, _p);
      it.km.set(_p[0], _p[1], _p[2]).multiplyScalar(KM_PER_AU);
      const sel = it.id === this.selectedId;
      it.material.uniforms.uOpacity.value = (sel ? 0.8 : 0.4) * opacity;
      const c = it.color;
      this.sprites.set(k, it.km.x, it.km.y, it.km.z, c.r * 1.6, c.g * 1.6, c.b * 1.6, sel ? 9 : 7, opacity);
    }
    this.sprites.commit(pixelRatio);
  }

  dispose(): void {
    for (const it of [...this.items]) this.remove(it.id);
    this.sprites.dispose();
  }
}
