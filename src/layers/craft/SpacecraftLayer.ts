import {
  AmbientLight,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  DynamicDrawUsage,
  Float32BufferAttribute,
  Line,
  Matrix3,
  Matrix4,
  Points,
  ShaderMaterial,
  Vector3,
  Vector4,
} from 'three';
import type { AstroTime } from 'astronomy-engine';
import type { FrameContext } from '../../engine/FrameContext';
import { Layer } from '../../engine/Layer';
import type { Universe } from '../../engine/Universe';
import { logFadeIn, logFadeOut, projectedRadiusPx, smoothstep } from '../../engine/lod';
import {
  SPACECRAFT,
  SpacecraftEphemeris,
  orbitSummary,
  segmentAt,
  segmentPolyline,
  segmentState,
  temePosition,
  temeToEclipticMatrix,
  type CraftIcon,
  type SpacecraftId,
  type SpacecraftInfo,
} from '../../data/spacecraft';
import { LOGDEPTH_FRAG, LOGDEPTH_FRAG_PARS, LOGDEPTH_VERT, LOGDEPTH_VERT_PARS } from '../shared/glsl';
import { createCraftModel, type CraftModel } from './models';

const ICONS: CraftIcon[] = ['station', 'telescope', 'webb', 'probe', 'gaia'];
const ICON_PX = 64;

export const CRAFT_COLORS: Record<SpacecraftId, string> = {
  iss: '#a8d8ff',
  hubble: '#ffd7a0',
  jwst: '#f4c86e',
  'voyager-1': '#a8f0cf',
  'voyager-2': '#8fe0f0',
  gaia: '#d4b8ff',
};

/** Where a craft is and how it is drawn this frame. */
export interface CraftState {
  info: SpacecraftInfo;
  /** Has a position at the current time. */
  available: boolean;
  /** Heliocentric ecliptic position (m). */
  helio: Vector3;
  /** Velocity relative to Earth (orbiters, L2 craft) or the Sun (m/s). */
  velocity: Vector3;
  /** Camera-relative position (m). */
  rel: Vector3;
  distance: number;
  /** Projected radius of the model (px). */
  radiusPx: number;
  /** Hidden behind a planet, the Moon or the Sun. */
  occluded: boolean;
  /** 0..1 visibility of the icon and label at this scale. */
  visibility: number;
  /** In Earth's shadow (orbiters). */
  shadowed: boolean;
}

/** Draws a small white glyph for each icon kind into one atlas row. */
function iconAtlas(): CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = ICON_PX * ICONS.length;
  c.height = ICON_PX;
  const g = c.getContext('2d');
  if (!g) return null;
  g.strokeStyle = '#fff';
  g.fillStyle = '#fff';
  g.lineWidth = 4;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.shadowColor = 'rgba(0,0,0,0.85)';
  g.shadowBlur = 5;
  const S = ICON_PX;
  ICONS.forEach((kind, i) => {
    g.save();
    g.translate(i * S + S / 2, S / 2);
    g.beginPath();
    switch (kind) {
      case 'station':
        g.moveTo(-24, 0);
        g.lineTo(24, 0);
        g.stroke();
        for (const x of [-19, -9, 9, 19]) {
          g.fillRect(x - 3.5, -18, 7, 13);
          g.fillRect(x - 3.5, 5, 7, 13);
        }
        g.fillRect(-3, -4, 6, 16);
        break;
      case 'telescope':
        g.rotate(-0.6);
        g.fillRect(-6, -18, 12, 34);
        g.fillRect(-21, -2, 11, 16);
        g.fillRect(10, -2, 11, 16);
        break;
      case 'webb':
        g.moveTo(-24, 10);
        g.lineTo(0, 2);
        g.lineTo(24, 10);
        g.lineTo(0, 18);
        g.closePath();
        g.stroke();
        g.beginPath();
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * Math.PI * 2 + Math.PI / 6;
          const x = Math.cos(a) * 11;
          const y = -10 + Math.sin(a) * 11;
          if (k === 0) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
        g.closePath();
        g.fill();
        break;
      case 'probe':
        g.arc(0, -8, 16, Math.PI * 0.1, Math.PI * 0.9);
        g.closePath();
        g.fill();
        g.beginPath();
        g.moveTo(0, 2);
        g.lineTo(0, 12);
        g.moveTo(-22, 12);
        g.lineTo(22, 12);
        g.stroke();
        g.fillRect(-5, 8, 10, 8);
        break;
      case 'gaia':
        g.ellipse(0, 8, 24, 7, 0, 0, Math.PI * 2);
        g.fill();
        g.fillRect(-8, -14, 16, 20);
        break;
    }
    g.restore();
  });
  const tex = new CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function iconMaterial(atlas: CanvasTexture | null): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { uAtlas: { value: atlas }, uPixelRatio: { value: 1 } },
    vertexShader: /* glsl */ `
      ${LOGDEPTH_VERT_PARS}
      attribute vec3 aColor;
      attribute float aAlpha;
      attribute float aSize;
      attribute float aIcon;
      uniform float uPixelRatio;
      varying vec3 vColor;
      varying float vAlpha;
      varying float vIcon;
      void main() {
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aAlpha > 0.0 ? aSize * uPixelRatio : 0.0;
        vColor = aColor;
        vAlpha = aAlpha;
        vIcon = aIcon;
        ${LOGDEPTH_VERT}
      }
    `,
    fragmentShader: /* glsl */ `
      ${LOGDEPTH_FRAG_PARS}
      uniform sampler2D uAtlas;
      varying vec3 vColor;
      varying float vAlpha;
      varying float vIcon;
      void main() {
        ${LOGDEPTH_FRAG}
        vec2 uv = vec2((vIcon + gl_PointCoord.x) / ${ICONS.length}.0, 1.0 - gl_PointCoord.y);
        vec4 t = texture2D(uAtlas, uv);
        float a = t.a * vAlpha;
        if (a < 0.01) discard;
        gl_FragColor = vec4(t.rgb * vColor, a);
      }
    `,
    depthTest: false,
    depthWrite: false,
    transparent: true,
  });
}

const MAX_OCC = 4;

function trackMaterial(color: Color): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uColor: { value: color },
      uOpacity: { value: 0 },
      uNow: { value: 0 },
      uPast: { value: 0 },
      uFuture: { value: 0 },
      uOcc: { value: Array.from({ length: MAX_OCC }, () => new Vector4()) },
      uHole: { value: new Vector4() },
    },
    vertexShader: /* glsl */ `
      ${LOGDEPTH_VERT_PARS}
      attribute float aT;
      varying float vT;
      varying vec3 vPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vPos = wp.xyz;
        vT = aT;
        gl_Position = projectionMatrix * viewMatrix * wp;
        ${LOGDEPTH_VERT}
      }
    `,
    fragmentShader: /* glsl */ `
      ${LOGDEPTH_FRAG_PARS}
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uNow;
      uniform float uPast;
      uniform float uFuture;
      uniform vec4 uOcc[${MAX_OCC}];
      uniform vec4 uHole;
      varying float vT;
      varying vec3 vPos;
      void main() {
        ${LOGDEPTH_FRAG}
        // Travelled path brighter than the path ahead; optional fade with age.
        float dt = vT - uNow;
        float a = dt <= 0.0
          ? (uPast > 0.0 ? 1.0 - smoothstep(0.0, uPast, -dt) : 1.0)
          : 0.38 * (uFuture > 0.0 ? 1.0 - smoothstep(0.0, uFuture, dt) : 1.0);
        // Around now the exact local path takes over (see updateLocal).
        if (uHole.w > 0.0 && vT > uHole.x && vT < uHole.y) discard;
        // Hidden behind Earth, the Moon, the Sun or a planet (this layer draws last).
        float dist = length(vPos);
        vec3 dir = vPos / max(dist, 1e-6);
        for (int i = 0; i < ${MAX_OCC}; i++) {
          vec4 o = uOcc[i];
          if (o.w <= 0.0) continue;
          float b = dot(dir, o.xyz);
          float h2 = dot(o.xyz, o.xyz) - b * b;
          if (b > 0.0 && h2 < o.w * o.w && b - sqrt(o.w * o.w - h2) < dist) a = 0.0;
        }
        a *= uOpacity;
        if (a < 0.003) discard;
        gl_FragColor = vec4(uColor, a);
      }
    `,
    // Tested against the models (the path runs into the craft, not over it).
    depthTest: true,
    depthWrite: false,
    transparent: true,
  });
}

/** A drawn path: vertices relative to a local origin (re-based near the craft for precision). */
interface Track {
  line: Line;
  material: ShaderMaterial;
  /** Vertices relative to the path's centre (Earth or Sun), metres, float64. */
  pts: Float64Array;
  /** TDB days since J2000. */
  times: Float64Array;
  centre: 'sun' | 'earth';
  /** Local origin relative to the centre (m). */
  origin: Vector3;
  /** Time reference for the aT attribute. */
  tRef: number;
  /** Time range the path was built for. */
  built: [number, number];
  /** Largest distance of a vertex from the centre (m), for the far plane. */
  maxR: number;
}

/** Short exact path through the craft, drawn when the camera is close. */
interface LocalPath {
  line: Line;
  material: ShaderMaterial;
  positions: Float32Array;
  times: Float32Array;
}

const LOCAL_N = 64;

interface CraftEntry {
  info: SpacecraftInfo;
  state: CraftState;
  model: CraftModel | null;
  color: Color;
  tracks: Track[];
  /** Range the paths were built for (windowed paths are rebuilt as time moves); null = not built. */
  built: [number, number] | null;
  local: LocalPath | null;
  /** Orbiters: when the orbit ring was last built (TT days). */
  ringT: number;
  ringVersion: number;
}

const _v = new Vector3();
const _w = new Vector3();
const _sun = new Vector3();
const _rel = new Vector3();
const _m4 = new Matrix4();
const _x = new Vector3();
const _y = new Vector3();
const _z = new Vector3();
const _km = new Vector3();
const _km0 = new Vector3();
const _teme = new Matrix3();

/** Paths drawn around "now" for craft whose whole path would be clutter. */
const WINDOW: Partial<Record<SpacecraftId, [number, number]>> = {
  jwst: [150, 40],
  gaia: [150, 40],
};

/**
 * Spacecraft: 3D models when close, icons and labels from afar, and their
 * orbits / trajectories. Camera-relative J2000-ecliptic metres. Drawn after
 * every other layer (including Earth's 3D tiles, which clear the depth
 * buffer), so planets hide craft and paths by explicit ray tests.
 */
export class SpacecraftLayer extends Layer {
  readonly name = 'spacecraft';
  readonly unitMeters = 1;
  readonly ephemeris = new SpacecraftEphemeris();
  readonly crafts: CraftEntry[] = [];
  /** Toggles (Layers menu). */
  showCraft = true;
  showPaths = true;
  /** Selected / flown-to craft: always shown, brighter path. */
  focusId: SpacecraftId | null = null;

  private readonly sun = new DirectionalLight(0xffffff, Math.PI * 1.1);
  private readonly earthshine = new DirectionalLight(0x9db8ff, 0);
  /** Soft fill from the viewer, so shaded sides (JWST's mirror, craft in eclipse) still read. */
  private readonly fill = new DirectionalLight(0xffffff, Math.PI * 0.12);
  private readonly icons: Points;
  private readonly iconGeom = new BufferGeometry();
  private readonly iconPos: Float32Array;
  private readonly iconColor: Float32Array;
  private readonly iconAlpha: Float32Array;
  private readonly iconSize: Float32Array;
  private readonly iconMat: ShaderMaterial;
  private readonly occ = Array.from({ length: MAX_OCC }, () => new Vector4());
  private dataVersion = -1;

  constructor() {
    super();
    this.scene.add(
      this.sun,
      this.sun.target,
      this.earthshine,
      this.earthshine.target,
      this.fill,
      this.fill.target,
      new AmbientLight(0xffffff, 0.06),
    );
    const n = SPACECRAFT.length;
    this.iconPos = new Float32Array(n * 3);
    this.iconColor = new Float32Array(n * 3);
    this.iconAlpha = new Float32Array(n);
    this.iconSize = new Float32Array(n);
    const iconIdx = new Float32Array(n);
    const dyn = (a: Float32Array, k: number) => new BufferAttribute(a, k).setUsage(DynamicDrawUsage);
    this.iconGeom.setAttribute('position', dyn(this.iconPos, 3));
    this.iconGeom.setAttribute('aColor', dyn(this.iconColor, 3));
    this.iconGeom.setAttribute('aAlpha', dyn(this.iconAlpha, 1));
    this.iconGeom.setAttribute('aSize', dyn(this.iconSize, 1));
    this.iconGeom.setAttribute('aIcon', new BufferAttribute(iconIdx, 1));
    this.iconMat = iconMaterial(iconAtlas());
    this.icons = new Points(this.iconGeom, this.iconMat);
    this.icons.frustumCulled = false;
    this.icons.renderOrder = 20;

    SPACECRAFT.forEach((info, i) => {
      iconIdx[i] = ICONS.indexOf(info.icon);
      const color = new Color(CRAFT_COLORS[info.id]);
      this.crafts.push({
        info,
        color,
        model: null,
        tracks: [],
        built: null,
        local: null,
        ringT: Number.NaN,
        ringVersion: -1,
        state: {
          info,
          available: false,
          helio: new Vector3(),
          velocity: new Vector3(),
          rel: new Vector3(),
          distance: Infinity,
          radiusPx: 0,
          occluded: false,
          visibility: 0,
          shadowed: false,
        },
      });
    });
    this.scene.add(this.icons);
  }

  state(id: string): CraftState | undefined {
    return this.crafts.find((c) => c.info.id === id)?.state;
  }

  /** Heliocentric position (m) now, or null; for targets and navigation. */
  position(id: SpacecraftId, time: AstroTime, universe: Universe, out: Vector3): Vector3 | null {
    return this.ephemeris.position(id, time, universe.get('earth'), out) ? out : null;
  }

  // ------------------------------------------------------------------ paths

  private addTrack(
    c: CraftEntry,
    centre: 'sun' | 'earth',
    pts: number[],
    times: number[],
    built: [number, number],
  ) {
    if (pts.length < 6) return;
    let maxR = 0;
    for (let i = 0; i < pts.length; i += 3) maxR = Math.max(maxR, Math.hypot(pts[i], pts[i + 1], pts[i + 2]));
    const geom = new BufferGeometry();
    const n = pts.length / 3;
    geom.setAttribute(
      'position',
      new Float32BufferAttribute(new Float32Array(n * 3), 3).setUsage(DynamicDrawUsage),
    );
    const tRef = times[0];
    geom.setAttribute(
      'aT',
      new Float32BufferAttribute(
        Float32Array.from(times, (t) => t - tRef),
        1,
      ),
    );
    const material = trackMaterial(c.color);
    const line = new Line(geom, material);
    line.frustumCulled = false;
    line.renderOrder = 5;
    this.scene.add(line);
    const track: Track = {
      line,
      material,
      pts: Float64Array.from(pts, (x) => x * 1000),
      times: Float64Array.from(times),
      centre,
      origin: new Vector3(Number.NaN, 0, 0),
      tRef,
      built,
      maxR: maxR * 1000,
    };
    c.tracks.push(track);
  }

  private clearTracks(c: CraftEntry): void {
    for (const t of c.tracks) {
      this.scene.remove(t.line);
      t.line.geometry.dispose();
      t.material.dispose();
    }
    c.tracks.length = 0;
    c.built = null;
  }

  /** Re-expresses a path's vertices relative to `origin` (centre-relative, m). */
  private rebase(t: Track, origin: Vector3): void {
    t.origin.copy(origin);
    const attr = t.line.geometry.getAttribute('position') as BufferAttribute;
    const a = attr.array as Float32Array;
    for (let i = 0; i < a.length; i += 3) {
      a[i] = t.pts[i] - origin.x;
      a[i + 1] = t.pts[i + 1] - origin.y;
      a[i + 2] = t.pts[i + 2] - origin.z;
    }
    attr.needsUpdate = true;
  }

  /** Builds (or rebuilds, for windowed paths) the Horizons trajectory lines. */
  private ensureTrajectory(c: CraftEntry, tt: number): void {
    const tr = this.ephemeris.track(c.info.id);
    if (!tr) return;
    const win = WINDOW[c.info.id];
    if (c.built && (!win || (tt > c.built[0] + 5 && tt < c.built[1] - 5))) return;
    this.clearTracks(c);
    const from = win ? tt - win[0] - 10 : -Infinity;
    const to = win ? tt + win[1] + 10 : Infinity;
    for (const seg of tr.segs) {
      const { pts, times } = segmentPolyline(seg, from, to);
      this.addTrack(c, seg.c, pts, times, [from, to]);
    }
    c.built = [from, to];
  }

  /** Orbiters: one revolution centred on now, from SGP4. */
  private ensureRing(c: CraftEntry, time: AstroTime, universe: Universe): void {
    const o = this.ephemeris.orbiter(c.info.id);
    if (!o) return;
    const periodDays = orbitSummary(o).periodMin / 1440;
    const fresh =
      c.tracks.length > 0 &&
      c.ringVersion === this.ephemeris.version &&
      Math.abs(time.tt - c.ringT) < periodDays / 8;
    if (fresh) return;
    this.clearTracks(c);
    c.ringT = time.tt;
    c.ringVersion = this.ephemeris.version;
    temeToEclipticMatrix(universe.get('earth').rotation, time.date, _teme);
    const N = 160;
    const pts: number[] = [];
    const times: number[] = [];
    const t0 = time.date.getTime();
    for (let k = 0; k <= N; k++) {
      const f = k / N - 0.5;
      const d = new Date(t0 + f * periodDays * 86_400_000);
      if (!temePosition(o, d, _km)) continue;
      _km.applyMatrix3(_teme);
      pts.push(_km.x, _km.y, _km.z);
      times.push(time.tt + f * periodDays);
    }
    this.addTrack(c, 'earth', pts, times, [time.tt - periodDays / 2, time.tt + periodDays / 2]);
    c.built = [time.tt - periodDays / 2, time.tt + periodDays / 2];
  }

  /**
   * Long paths are float32 polylines whose chords can pass kilometres from
   * the craft (an orbit ring's chords sag ~1 km; Voyager's cruise chords are
   * millions of km long). Around "now", a short path sampled exactly,
   * relative to the craft and densest at the craft, replaces the main path's
   * chords on either side: the main path skips that time span (vertex to
   * vertex, so the two meet exactly). Returns the span (TT days) or null.
   */
  private updateLocal(
    c: CraftEntry,
    time: AstroTime,
    universe: Universe,
    opacity: number,
  ): [number, number] | null {
    const s = c.state;
    const now = time.tt;
    const track = c.tracks.find((t) => t.times[0] <= now && now <= t.times[t.times.length - 1]);
    if (!track || s.distance > 1e11 || opacity <= 0.002) {
      if (c.local) c.local.line.visible = false;
      return null;
    }
    // One whole chord either side of the one the craft is on.
    const T = track.times;
    let lo = 0;
    let hi = T.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (T[mid] <= now) lo = mid;
      else hi = mid;
    }
    const a = T[Math.max(0, lo - 1)];
    const b = T[Math.min(T.length - 1, hi + 1)];
    if (!c.local) {
      const geom = new BufferGeometry();
      const positions = new Float32Array((LOCAL_N + 1) * 3);
      const times = new Float32Array(LOCAL_N + 1);
      geom.setAttribute('position', new BufferAttribute(positions, 3).setUsage(DynamicDrawUsage));
      geom.setAttribute('aT', new BufferAttribute(times, 1).setUsage(DynamicDrawUsage));
      const material = trackMaterial(c.color);
      const line = new Line(geom, material);
      line.frustumCulled = false;
      line.renderOrder = 5;
      this.scene.add(line);
      c.local = { line, material, positions, times };
    }
    const L = c.local;
    const o = this.ephemeris.orbiter(c.info.id);
    const tr = this.ephemeris.track(c.info.id);
    const seg0 = tr ? segmentAt(tr, now) : null;
    if (o) {
      temeToEclipticMatrix(universe.get('earth').rotation, time.date, _teme);
      if (!temePosition(o, time.date, _km0)) return null;
    } else if (!seg0 || !segmentState(seg0, now, _km0)) return null;
    // Quadratic spacing: fine at the craft, coarser toward the ends.
    const M = LOCAL_N / 2;
    let ok = 0;
    for (let k = -M; k <= M; k++) {
      const f = (k / M) * Math.abs(k / M);
      const dt = f < 0 ? -f * (a - now) : f * (b - now);
      if (o) {
        if (!temePosition(o, new Date(time.date.getTime() + dt * 86_400_000), _km)) continue;
        _km.sub(_km0).applyMatrix3(_teme).multiplyScalar(1000);
      } else {
        const t = Math.min(seg0!.t[seg0!.t.length - 1], Math.max(seg0!.t[0], now + dt));
        if (!segmentState(seg0!, t, _km)) continue;
        _km.sub(_km0).multiplyScalar(1000);
      }
      L.positions.set([_km.x, _km.y, _km.z], ok * 3);
      L.times[ok++] = dt;
    }
    L.line.geometry.setDrawRange(0, ok);
    L.line.visible = ok > 1;
    (L.line.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
    (L.line.geometry.getAttribute('aT') as BufferAttribute).needsUpdate = true;
    L.line.position.copy(s.rel);
    const u = L.material.uniforms;
    const m = track.material.uniforms;
    u.uOpacity.value = opacity;
    u.uNow.value = 0;
    u.uPast.value = m.uPast.value;
    u.uFuture.value = m.uFuture.value;
    (u.uHole.value as Vector4).set(0, 0, 0, 0);
    const occ = u.uOcc.value as Vector4[];
    for (let k = 0; k < MAX_OCC; k++) occ[k].copy(this.occ[k]);
    return ok > 1 ? [a, b] : null;
  }

  // ------------------------------------------------------------------ frame

  update(ctx: FrameContext): void {
    const { camera, universe, time } = ctx;
    const earth = universe.get('earth');
    const cam = camera.helio;
    if (this.dataVersion !== this.ephemeris.version) {
      this.dataVersion = this.ephemeris.version;
      for (const c of this.crafts) if (c.info.source === 'horizons') this.clearTracks(c);
    }
    const dEarth = _v.copy(cam).sub(earth.position).length();
    const altitude = dEarth - earth.radius;
    const dSun = cam.length();
    const sky = 1 - ctx.skyBrightness;

    // Occluders for paths: Earth, Moon, Sun and the nearest other planet.
    const occ: { pos: Vector3; r: number }[] = [
      { pos: earth.position, r: earth.radius },
      { pos: universe.get('moon').position, r: universe.get('moon').radius },
      { pos: universe.get('sun').position, r: universe.get('sun').radius },
    ];
    let nearest: { pos: Vector3; r: number } | null = null;
    let nd = Infinity;
    for (const b of universe.bodies) {
      if (b.id === 'earth' || b.id === 'moon' || b.id === 'sun') continue;
      const d = _w.copy(b.position).sub(cam).length() - b.radius;
      if (d < nd) {
        nd = d;
        nearest = { pos: b.position, r: b.radius };
      }
    }
    if (nearest) occ.push(nearest);
    occ.forEach((o, i) => this.occ[i].set(o.pos.x - cam.x, o.pos.y - cam.y, o.pos.z - cam.z, o.r));

    let closest: CraftEntry | null = null;
    let far = 1e3;
    let near = Infinity;
    for (let i = 0; i < this.crafts.length; i++) {
      const c = this.crafts[i];
      const s = c.state;
      const id = c.info.id;
      const focused = id === this.focusId;
      s.available = this.ephemeris.position(id, time, earth, s.helio, s.velocity);
      if (!s.available) {
        s.visibility = 0;
        s.radiusPx = 0;
        this.iconAlpha[i] = 0;
        if (c.model) c.model.group.visible = false;
        for (const t of c.tracks) t.line.visible = false;
        if (c.local) c.local.line.visible = false;
        if (c.info.source === 'horizons') this.ensureTrajectory(c, time.tt);
        continue;
      }
      s.rel.copy(s.helio).sub(cam);
      s.distance = s.rel.length();
      s.radiusPx = projectedRadiusPx(c.info.radius, s.distance, ctx.pixelsPerRadian);
      s.occluded = this.occluded(s.rel, s.distance, occ, cam);
      // Earth's shadow (a cylinder is close enough at these distances).
      _w.copy(s.helio).sub(earth.position);
      const along = _w.dot(_sun.copy(earth.position).normalize());
      s.shadowed = along > 0 && _w.lengthSq() - along * along < earth.radius * earth.radius;

      // How visible the icon/label is at this scale.
      let vis: number;
      if (c.info.source === 'tle') vis = logFadeOut(dEarth, 2.5e7, 8e7) * smoothstep(60e3, 250e3, altitude);
      else if (id === 'voyager-1' || id === 'voyager-2')
        vis = logFadeIn(dEarth, 5e9, 5e10) * logFadeOut(dSun, 3e14, 3e15);
      else vis = logFadeIn(dEarth, 8e6, 4e7) * logFadeOut(dEarth, 5e10, 2e11);
      if (!this.showCraft) vis = 0;
      if (focused) vis = 1;
      s.visibility = s.occluded ? 0 : vis * (focused ? 1 : sky);

      // Model, once it is more than a pixel or so across.
      const showModel = !s.occluded && s.radiusPx > 0.7;
      if (showModel && !c.model) {
        c.model = createCraftModel(id);
        this.scene.add(c.model.group);
      }
      if (c.model) {
        c.model.group.visible = showModel;
        if (showModel) this.placeModel(c, earth.position, time);
      }
      if (showModel || s.visibility > 0) {
        far = Math.max(far, s.distance * 2);
        near = Math.min(near, s.distance - c.info.radius * 1.5);
      }
      if (showModel && (!closest || s.distance < closest.state.distance)) closest = c;

      // Icon: fades as the model resolves.
      const ia = s.visibility * (1 - smoothstep(2.5, 7, s.radiusPx));
      this.iconAlpha[i] = ia;
      this.iconPos.set([s.rel.x, s.rel.y, s.rel.z], i * 3);
      this.iconColor.set([c.color.r * 1.3, c.color.g * 1.3, c.color.b * 1.3], i * 3);
      this.iconSize[i] = focused ? 26 : 21;

      // Paths.
      if (c.info.source === 'tle') this.ensureRing(c, time, universe);
      else this.ensureTrajectory(c, time.tt);
      let pathVis: number;
      if (c.info.source === 'tle')
        pathVis = logFadeOut(dEarth, 2.5e7, 8e7) * smoothstep(100e3, 400e3, altitude);
      else if (id === 'voyager-1' || id === 'voyager-2')
        pathVis = logFadeIn(dEarth, 1e9, 2e10) * logFadeOut(dSun, 1e15, 1e16);
      else pathVis = logFadeIn(dEarth, 2e7, 1e8) * logFadeOut(dEarth, 5e10, 2e11);
      if (!this.showPaths) pathVis = 0;
      if (focused && this.showPaths) pathVis = Math.max(pathVis, 0.6);
      const opacity = pathVis * sky * (focused ? 0.75 : 0.42);
      // Tracks first (the local path copies their fade settings), then the local path.
      this.placeTracks(c, cam, earth.position, time.tt, opacity, s);
      const hole = this.updateLocal(c, time, universe, opacity);
      for (const t of c.tracks) {
        const h = t.material.uniforms.uHole.value as Vector4;
        const mine = hole && t.times[0] <= hole[0] && hole[1] <= t.times[t.times.length - 1];
        if (mine) h.set(hole[0] - t.tRef, hole[1] - t.tRef, 0, 1);
        else h.set(0, 0, 0, 0);
      }
      for (const t of c.tracks) {
        if (!t.line.visible) continue;
        const centreDist = t.centre === 'earth' ? dEarth : dSun;
        far = Math.max(far, (centreDist + t.maxR) * 1.5);
      }
    }
    this.iconMat.uniforms.uPixelRatio.value = ctx.pixelRatio;
    for (const k of ['position', 'aColor', 'aAlpha', 'aSize'])
      (this.iconGeom.getAttribute(k) as BufferAttribute).needsUpdate = true;

    // Light the nearest resolved craft: the Sun (dimmed in Earth's shadow) and earthshine.
    if (closest) {
      const s = closest.state;
      _sun.copy(s.helio).negate().normalize();
      this.sun.position.copy(_sun);
      this.sun.intensity = Math.PI * 1.1 * (s.shadowed ? 0.02 : 1);
      _w.copy(earth.position).sub(s.helio);
      const de = _w.length();
      _w.divideScalar(de);
      // Earth's lit fraction as seen from the craft, scaled by its apparent size.
      const litFrac = 0.5 * (1 - _w.dot(_sun));
      const solid = 1 - Math.sqrt(Math.max(0, 1 - (earth.radius / de) ** 2));
      this.earthshine.position.copy(_w);
      this.earthshine.intensity = Math.PI * 0.3 * 0.6 * litFrac * solid * 2;
      // The camera is at the origin of this layer's scene.
      this.fill.position.copy(s.rel).negate().normalize();
    }

    this.active = this.crafts.some(
      (c) => c.state.visibility > 0 || c.model?.group.visible || c.tracks.some((t) => t.line.visible),
    );
    const n = Number.isFinite(near) ? Math.max(0.05, near * 0.5) : 1;
    this.syncCamera(ctx, camera.quatEcl, n, Math.max(far, n * 10));
  }

  private occluded(rel: Vector3, dist: number, occ: { pos: Vector3; r: number }[], cam: Vector3): boolean {
    for (const o of occ) {
      _w.copy(o.pos).sub(cam);
      const b = _w.dot(rel) / dist;
      if (b <= 0 || b > dist) continue;
      const h2 = _w.lengthSq() - b * b;
      if (h2 < o.r * o.r) return true;
    }
    return false;
  }

  private placeModel(c: CraftEntry, earthPos: Vector3, time: AstroTime): void {
    const s = c.state;
    const g = c.model!.group;
    g.position.copy(s.rel);
    // Orientation (model axes → ecliptic).
    const id = c.info.id;
    if (c.info.source === 'tle') {
      _z.copy(s.helio).sub(earthPos).normalize(); // up
      _y.copy(s.velocity).addScaledVector(_z, -s.velocity.dot(_z)).normalize(); // along track
      _x.crossVectors(_y, _z);
    } else if (id === 'voyager-1' || id === 'voyager-2') {
      _z.copy(earthPos).sub(s.helio).normalize(); // dish toward Earth
      _x.set(0, 0, 1).cross(_z);
      if (_x.lengthSq() < 1e-8) _x.set(1, 0, 0);
      _x.normalize();
      _y.crossVectors(_z, _x);
    } else {
      _z.copy(s.helio).normalize(); // −z toward the Sun
      _x.set(0, 0, 1).cross(_z);
      if (_x.lengthSq() < 1e-8) _x.set(1, 0, 0);
      _x.normalize();
      _y.crossVectors(_z, _x);
    }
    g.quaternion.setFromRotationMatrix(_m4.makeBasis(_x, _y, _z));
    // Sun direction in model axes for sun-tracking parts.
    _sun.copy(s.helio).negate().normalize();
    const local = _rel.set(_sun.dot(_x), _sun.dot(_y), _sun.dot(_z));
    c.model!.animate(local, (time.tt + 0.5) * 86_400);
  }

  private placeTracks(
    c: CraftEntry,
    cam: Vector3,
    earthPos: Vector3,
    tt: number,
    opacity: number,
    s: CraftState,
  ) {
    for (const t of c.tracks) {
      const visible = opacity > 0.002 && t.pts.length >= 6;
      t.line.visible = visible;
      if (!visible) continue;
      // Craft position relative to the path's centre (m).
      const centreHelio = t.centre === 'earth' ? earthPos : _sun.set(0, 0, 0);
      _w.copy(s.helio).sub(centreHelio);
      // Re-base the vertices near the craft when float32 would show (see class doc).
      const camToCraft = Math.max(s.distance, 1);
      if (!Number.isFinite(t.origin.x) || _v.copy(_w).sub(t.origin).length() > 1000 * camToCraft) {
        this.rebase(t, _w);
      }
      t.line.position.copy(centreHelio).add(t.origin).sub(cam);
      const u = t.material.uniforms;
      u.uOpacity.value = opacity;
      u.uNow.value = tt - t.tRef;
      const win = WINDOW[c.info.id];
      u.uPast.value = c.info.source === 'tle' ? 0.5 * (t.built[1] - t.built[0]) : win ? win[0] : 0;
      u.uFuture.value = c.info.source === 'tle' ? 0.5 * (t.built[1] - t.built[0]) : win ? win[1] : 0;
      const occ = u.uOcc.value as Vector4[];
      for (let k = 0; k < MAX_OCC; k++) occ[k].copy(this.occ[k]);
    }
  }

  override dispose(): void {
    super.dispose();
    this.iconMat.uniforms.uAtlas.value?.dispose();
  }
}
