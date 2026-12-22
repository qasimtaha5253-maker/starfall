import { Quaternion, Vector3 } from 'three';
import { VIEW_BOOST, aberrate } from '../../engine/relativity';

export type LabelKind =
  | 'sun'
  | 'planet'
  | 'moon'
  | 'dwarf'
  | 'star'
  | 'constellation'
  | 'grid'
  | 'exoplanet'
  | 'spacecraft'
  | 'galaxy'
  | 'nebula'
  | 'cluster'
  | 'place'
  | 'smallbody'
  | 'marker'
  | 'structure'
  | 'country'
  | 'state'
  | 'city'
  | 'locality'
  | 'street';

/** Something that may get an on-screen label this frame. */
export interface LabelCandidate {
  /** Stable id (also the selection key), e.g. "body:mars", "star:32349". */
  id: string;
  text: string;
  kind: LabelKind;
  /** Direction/position relative to the camera in ecliptic axes (any unit). */
  rel: Vector3;
  /** Lower = more important (e.g. apparent magnitude). */
  priority: number;
  /** 0..1 visibility. */
  alpha: number;
  /** Optional pixel offset of the label from the anchor (e.g. a resolved planet's radius). */
  offsetPx?: number;
  /** Not tappable (e.g. constellation names): never captures a tap meant for what lies under it. */
  passive?: boolean;
  /** Distance from the camera in metres (Infinity for stars, galaxies…), for occlusion. */
  distance?: number;
  /**
   * A second point (camera-relative, ecliptic) along a street: the label is
   * centred on its anchor and rotated to follow the street on screen.
   */
  along?: Vector3;
  /** Sits on Earth's surface (does its own horizon test; skip Earth as an occluder). */
  surface?: boolean;
  /** Text colour overriding the kind's (e.g. each spacecraft's own). */
  color?: string;
}

interface LabelEl {
  el: HTMLDivElement;
  text: HTMLSpanElement;
  id: string;
  lastText: string;
  lastTransform: string;
  lastOpacity: string;
  lastKind: string;
  lastColor: string;
}

const MAX_LABELS = 64;
const _q = new Quaternion();
const _v = new Vector3();
const _a = new Vector3();
const _n = new Vector3();

/** Where a view-space point appears at the current free-flight speed (aberration); keeps its distance. */
function seen(v: Vector3): void {
  const r = v.length();
  if (r > 0) aberrate(_n.copy(v).divideScalar(r), VIEW_BOOST.value, v).multiplyScalar(r);
}

/**
 * Engine-driven DOM label layer (kept out of React so per-frame updates are
 * cheap). Projects candidates, sorts by priority, rejects overlaps and writes
 * CSS transforms only when they change.
 */
export class LabelOverlay {
  readonly root: HTMLDivElement;
  private readonly pool: LabelEl[] = [];
  visible = true;
  /** Screen boxes of the labels placed last frame (CSS px), for tap hit-testing. */
  private readonly hitBoxes: {
    id: string;
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    ax: number;
    ay: number;
  }[] = [];
  selectedId: string | null = null;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'labels';
    parent.appendChild(this.root);
    for (let i = 0; i < MAX_LABELS; i++) {
      const el = document.createElement('div');
      el.className = 'label';
      const tick = document.createElement('i');
      const text = document.createElement('span');
      el.append(tick, text);
      el.style.opacity = '0';
      const entry: LabelEl = {
        el,
        text,
        id: '',
        lastText: '',
        lastTransform: '',
        lastOpacity: '0',
        lastKind: '',
        lastColor: '',
      };
      this.root.appendChild(el);
      this.pool.push(entry);
    }
  }

  /**
   * Label (or its anchor point) under a screen position, if any. Labels never
   * capture pointer events themselves so they can't block zoom/drag.
   */
  hitTest(x: number, y: number, slopPx = 14): string | null {
    let best: { id: string; d: number } | null = null;
    for (const b of this.hitBoxes) {
      const inBox = x >= b.x0 - 4 && x <= b.x1 + 4 && y >= b.y0 - 4 && y <= b.y1 + 4;
      const d = Math.hypot(x - b.ax, y - b.ay);
      if (inBox || d < slopPx) {
        const score = inBox ? 0 : d;
        if (!best || score < best.d) best = { id: b.id, d: score };
      }
    }
    return best?.id ?? null;
  }

  /**
   * @param quatEcl camera orientation (camera → ecliptic)
   * @param width,height viewport in CSS px
   * @param fovY vertical FOV in degrees
   */
  update(
    candidates: LabelCandidate[],
    quatEcl: Quaternion,
    width: number,
    height: number,
    fovY: number,
  ): void {
    const inv = _q.copy(quatEcl).invert();
    const t = Math.tan(((fovY / 2) * Math.PI) / 180);
    const aspect = width / height;
    candidates.sort((a, b) => a.priority - b.priority);
    const placed: { x0: number; y0: number; x1: number; y1: number }[] = [];
    this.hitBoxes.length = 0;
    let used = 0;
    const moving = VIEW_BOOST.value.lengthSq() > 0;
    if (this.visible) {
      for (const c of candidates) {
        if (used >= MAX_LABELS) break;
        if (c.alpha < 0.05) continue;
        const v = _v.copy(c.rel).applyQuaternion(inv);
        if (moving) seen(v);
        if (v.z >= 0) continue;
        const x = ((v.x / (-v.z * t * aspect) + 1) / 2) * width;
        const y = ((1 - v.y / (-v.z * t)) / 2) * height;
        if (x < -50 || x > width + 50 || y < -20 || y > height + 20) continue;
        let angle = 0;
        if (c.along) {
          const va = _a.copy(c.along).applyQuaternion(inv);
          if (moving) seen(va);
          if (va.z < 0) {
            const xa = ((va.x / (-va.z * t * aspect) + 1) / 2) * width;
            const ya = ((1 - va.y / (-va.z * t)) / 2) * height;
            angle = Math.atan2(ya - y, xa - x);
            // Keep text upright.
            if (angle > Math.PI / 2) angle -= Math.PI;
            else if (angle < -Math.PI / 2) angle += Math.PI;
          }
        }
        const centred = c.along !== undefined;
        const off = centred ? 0 : (c.offsetPx ?? 0) * 0.7 + 7;
        const w =
          c.text.length * (c.kind === 'country' || c.kind === 'constellation' ? 8.5 : 7) + (centred ? 4 : 14);
        let box: { x0: number; y0: number; x1: number; y1: number };
        if (centred) {
          const hw = (Math.abs(Math.cos(angle)) * w + Math.abs(Math.sin(angle)) * 14) / 2;
          const hh = (Math.abs(Math.sin(angle)) * w + Math.abs(Math.cos(angle)) * 14) / 2;
          box = { x0: x - hw, y0: y - hh, x1: x + hw, y1: y + hh };
        } else box = { x0: x + off - 2, y0: y - 9, x1: x + off + w, y1: y + 9 };
        const selected = c.id === this.selectedId;
        if (!selected && placed.some((p) => box.x0 < p.x1 && box.x1 > p.x0 && box.y0 < p.y1 && box.y1 > p.y0))
          continue;
        placed.push(box);
        if (!c.passive) this.hitBoxes.push({ id: c.id, ...box, ax: x, ay: y });
        const entry = this.pool[used++];
        entry.id = c.id;
        const kind = `label label-${c.kind}${selected ? ' label-selected' : ''}`;
        if (entry.lastKind !== kind) {
          entry.el.className = kind;
          entry.lastKind = kind;
        }
        if (entry.lastText !== c.text) {
          entry.text.textContent = c.text;
          entry.lastText = c.text;
        }
        const color = c.color ?? '';
        if (entry.lastColor !== color) {
          entry.el.style.color = color;
          entry.lastColor = color;
        }
        const tr = centred
          ? `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) rotate(${((angle * 180) / Math.PI).toFixed(1)}deg) translate(-50%, 0)`
          : `translate3d(${(x + off).toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
        if (entry.lastTransform !== tr) {
          entry.el.style.transform = tr;
          entry.lastTransform = tr;
        }
        const op = Math.min(1, c.alpha).toFixed(2);
        if (entry.lastOpacity !== op) {
          entry.el.style.opacity = op;
          entry.lastOpacity = op;
        }
      }
    }
    for (let i = used; i < MAX_LABELS; i++) {
      const entry = this.pool[i];
      entry.id = '';
      if (entry.lastOpacity !== '0') {
        entry.el.style.opacity = '0';
        entry.lastOpacity = '0';
      }
    }
  }
}
