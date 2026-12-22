import type { Camera } from 'three';
import {
  BackSide,
  HalfFloatType,
  LinearFilter,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  RepeatWrapping,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  WebGLRenderTarget,
  type Texture,
  AdditiveBlending,
  ClampToEdgeWrapping,
  type WebGLRenderer,
} from 'three';
import { SUN_GALACTIC_LY } from '../../engine/frames';
import { LOGDEPTH_FRAG, LOGDEPTH_FRAG_PARS, LOGDEPTH_VERT, LOGDEPTH_VERT_PARS } from '../shared/glsl';
import { MILKY_WAY_GLSL } from './milkyWayModel';

const ARM_MAP_SIZE = 512;
const ARM_MAP_EXTENT = 60_000; // ly, half-width of the top-down arm map

/**
 * All-sky Milky Way backdrop seen from the Solar neighbourhood, baked on the
 * GPU by ray-marching the same density model used for the exterior view
 * (stellar emission + dust extinction with reddening). The bake runs in strips
 * over several frames so it never stalls the main thread.
 */
export class MilkyWaySky {
  readonly mesh: Mesh;
  private readonly armTarget: WebGLRenderTarget;
  private readonly skyTarget: WebGLRenderTarget;
  private readonly bakeScene = new Scene();
  private readonly bakeCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad: Mesh;
  private readonly armMat: ShaderMaterial;
  private readonly skyMat: ShaderMaterial;
  private readonly displayMat: ShaderMaterial;
  private stage: 'arms' | 'sky' | 'done' = 'arms';
  private strip = 0;
  private readonly strips: number;

  constructor(width = 1024) {
    const height = width / 2;
    // ~16 rows per frame keeps each bake step to a few ms even on mobile GPUs.
    this.strips = Math.max(8, Math.ceil(height / 16));
    this.armTarget = new WebGLRenderTarget(ARM_MAP_SIZE, ARM_MAP_SIZE, {
      type: HalfFloatType,
      depthBuffer: false,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
    });
    this.skyTarget = new WebGLRenderTarget(width, height, {
      type: HalfFloatType,
      depthBuffer: false,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      wrapS: RepeatWrapping,
      wrapT: ClampToEdgeWrapping,
    });

    const quadVert = /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
    `;
    this.armMat = new ShaderMaterial({
      vertexShader: quadVert,
      fragmentShader: /* glsl */ `
        ${MILKY_WAY_GLSL}
        varying vec2 vUv;
        void main() {
          vec2 p = (vUv * 2.0 - 1.0) * ${ARM_MAP_EXTENT.toFixed(1)};
          gl_FragColor = vec4(mwArm(p), 0.0, 0.0, 1.0);
        }
      `,
      depthTest: false,
      depthWrite: false,
    });
    this.skyMat = new ShaderMaterial({
      uniforms: { uArmMap: { value: this.armTarget.texture }, uSun: { value: SUN_GALACTIC_LY.clone() } },
      vertexShader: quadVert,
      fragmentShader: /* glsl */ `
        ${MILKY_WAY_GLSL}
        uniform sampler2D uArmMap;
        uniform vec3 uSun;
        varying vec2 vUv;
        float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
        float vnoise(vec3 p) {
          vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
                     mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
        }
        float armAt(vec2 p) {
          vec2 uv = p / ${(2 * ARM_MAP_EXTENT).toFixed(1)} + 0.5;
          return texture2D(uArmMap, uv).r;
        }
        void main() {
          float l = (vUv.x - 0.5) * 2.0 * PI;
          float b = (vUv.y - 0.5) * PI;
          vec3 d = vec3(cos(b) * cos(l), cos(b) * sin(l), sin(b));
          vec3 L = vec3(0.0);
          vec3 tau = vec3(0.0);
          const int N = 150;
          float tPrev = 2.0;
          for (int i = 1; i <= N; i++) {
            float t = 2.0 * pow(10.0, 4.85 * float(i) / float(N));
            float dt = t - tPrev;
            vec3 p = uSun + d * (0.5 * (t + tPrev));
            tPrev = t;
            float R = length(p.xy);
            float arm = armAt(p.xy);
            float disc = exp(-R / 8500.0) * exp(-abs(p.z) / 900.0);
            float edge = 1.0 / (1.0 + exp((R - 52000.0) / 2500.0));
            float bar = mwBar(p);
            vec3 cDisc = mix(vec3(1.0, 0.9, 0.78), vec3(0.72, 0.82, 1.0), clamp(arm * 1.4, 0.0, 1.0));
            vec3 emis = cDisc * disc * edge * (0.35 + 1.4 * arm) + vec3(1.0, 0.76, 0.5) * 2.2 * bar;
            float clumps = 0.55 + 0.9 * vnoise(p / 380.0) * vnoise(p / 1500.0 + 7.0);
            float dust = R < 3000.0 ? 0.0 : exp(-R / 12000.0) * exp(-abs(p.z) / 330.0) * (0.25 + 1.6 * armAt(p.xy * 1.02));
            dust *= clumps;
            L += emis * exp(-tau) * dt;
            tau += vec3(0.55, 0.75, 1.0) * dust * dt * 0.0011;
          }
          gl_FragColor = vec4(L * 0.00011, 1.0);
        }
      `,
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new Mesh(new PlaneGeometry(2, 2), this.armMat);
    this.quad.frustumCulled = false;
    this.bakeScene.add(this.quad);

    this.displayMat = new ShaderMaterial({
      uniforms: {
        uSky: { value: this.skyTarget.texture },
        /** 1 = ESA Gaia map (longitude increases to the left), 0 = procedural bake. */
        uGaia: { value: 0 },
        uOpacity: { value: 0 },
        uBrightness: { value: 1 },
      },
      vertexShader: /* glsl */ `
        ${LOGDEPTH_VERT_PARS}
        varying vec3 vDir;
        void main() {
          vDir = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          ${LOGDEPTH_VERT}
        }
      `,
      fragmentShader: /* glsl */ `
        ${LOGDEPTH_FRAG_PARS}
        uniform sampler2D uSky;
        uniform float uGaia;
        uniform float uOpacity;
        uniform float uBrightness;
        varying vec3 vDir;
        void main() {
          ${LOGDEPTH_FRAG}
          vec3 d = normalize(vDir);
          float l = atan(d.y, d.x);
          float b = asin(clamp(d.z, -1.0, 1.0));
          vec2 uv = vec2(uGaia > 0.5 ? 0.5 - l / 6.2831853 : l / 6.2831853 + 0.5, b / 3.14159265 + 0.5);
          vec3 c = texture2D(uSky, uv).rgb;
          gl_FragColor = vec4(c * uOpacity * uBrightness, 1.0);
        }
      `,
      side: BackSide,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      blending: AdditiveBlending,
    });
    this.mesh = new Mesh(new SphereGeometry(1, 160, 80), this.displayMat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
    this.mesh.visible = false;
  }

  get ready(): boolean {
    return this.stage === 'done';
  }

  /**
   * Uses the real ESA Gaia DR2 all-sky map (galactic equirectangular) instead
   * of the procedural bake, which then never runs.
   */
  useGaiaMap(texture: Texture): void {
    texture.wrapS = RepeatWrapping;
    this.displayMat.uniforms.uSky.value = texture;
    this.displayMat.uniforms.uGaia.value = 1;
    this.stage = 'done';
  }

  /** Advances the progressive bake by one step (call once per frame). */
  bakeStep(renderer: WebGLRenderer): void {
    if (this.stage === 'done') return;
    const prevTarget = renderer.getRenderTarget();
    const prevScissorTest = renderer.getScissorTest();
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    if (this.stage === 'arms') {
      this.quad.material = this.armMat;
      renderer.setRenderTarget(this.armTarget);
      renderer.render(this.bakeScene, this.bakeCamera as Camera);
      this.stage = 'sky';
    } else {
      this.quad.material = this.skyMat;
      renderer.setRenderTarget(this.skyTarget);
      const w = this.skyTarget.width;
      const h = this.skyTarget.height;
      const stripH = Math.ceil(h / this.strips);
      this.skyTarget.scissor.set(0, this.strip * stripH, w, stripH);
      this.skyTarget.scissorTest = true;
      renderer.render(this.bakeScene, this.bakeCamera as Camera);
      this.skyTarget.scissorTest = false;
      if (++this.strip >= this.strips) this.stage = 'done';
    }
    renderer.setRenderTarget(prevTarget);
    renderer.setScissorTest(prevScissorTest);
    renderer.autoClear = prevAutoClear;
  }

  /** Keeps the sky sphere centred on the camera at a radius inside the far plane. */
  update(opacity: number, radius: number, brightness: number): void {
    this.mesh.visible = this.ready && opacity > 0.002;
    this.mesh.scale.setScalar(radius);
    this.mesh.position.set(0, 0, 0);
    this.displayMat.uniforms.uOpacity.value = opacity;
    this.displayMat.uniforms.uBrightness.value = brightness;
  }

  dispose(): void {
    this.armTarget.dispose();
    this.skyTarget.dispose();
    this.armMat.dispose();
    this.skyMat.dispose();
    this.displayMat.dispose();
    this.mesh.geometry.dispose();
    this.quad.geometry.dispose();
  }
}
