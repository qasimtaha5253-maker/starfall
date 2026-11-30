import {
  BackSide,
  CustomBlending,
  AddEquation,
  OneFactor,
  SrcAlphaFactor,
  Group,
  Mesh,
  ShaderMaterial,
  Vector3,
  type Texture,
  type Matrix3,
} from 'three';
import { loadTexture } from '../../data/assets';
import { WGS84_A, WGS84_B } from '../../engine/frames';
import { createEllipsoidGeometry } from '../shared/ellipsoid';
import { LOGDEPTH_FRAG, LOGDEPTH_FRAG_PARS, LOGDEPTH_VERT, LOGDEPTH_VERT_PARS } from '../shared/glsl';
import { ATMOSPHERE_GLSL, ATMOSPHERE_RADIUS_KM } from '../earth/atmosphereGlsl';

const A_KM = WGS84_A / 1000;
const B_KM = WGS84_B / 1000;
const Z_SCALE = A_KM / B_KM;
const CLOUD_HEIGHT_KM = 8;

const _v = new Vector3();

function sharedUniforms() {
  return {
    uPlanetRadius: { value: A_KM },
    uAtmosRadius: { value: A_KM + ATMOSPHERE_RADIUS_KM },
    uSunDirPlanet: { value: new Vector3(1, 0, 0) },
    uSunIntensity: { value: 13 },
    uSunDirBody: { value: new Vector3(1, 0, 0) },
    uCamPlanet: { value: new Vector3() },
    uCamBody: { value: new Vector3() },
    uOpacity: { value: 1 },
  };
}

/**
 * Textured Earth for the Solar-System layer (kilometres, body-fixed axes):
 * Blue Marble day / Black Marble night with city lights, specular oceans,
 * clouds with shadows, and a ray-marched scattering atmosphere that also
 * provides the sky from the ground.
 */
export class EarthGlobe {
  readonly group = new Group();
  readonly surface: Mesh;
  readonly clouds: Mesh;
  readonly atmosphere: Mesh;
  private readonly uniforms = sharedUniforms();
  private readonly surfaceMat: ShaderMaterial;
  private readonly cloudMat: ShaderMaterial;
  private readonly atmosMat: ShaderMaterial;
  ready = false;
  /** 0..1 cloud visibility (fades out as 3D tiles take over). */
  cloudOpacity = 1;

  constructor(segments = 192, atmosphereSteps = 12) {
    const u = this.uniforms;
    this.surfaceMat = new ShaderMaterial({
      uniforms: {
        ...u,
        uDay: { value: null as Texture | null },
        uNight: { value: null as Texture | null },
        uClouds: { value: null as Texture | null },
        uWater: { value: null as Texture | null },
        uHasTex: { value: 0 },
      },
      vertexShader: /* glsl */ `
        ${LOGDEPTH_VERT_PARS}
        uniform vec3 uCamBody;
        varying vec3 vNormalBody;
        varying vec3 vPosBody;
        varying vec2 vUv;
        void main() {
          vNormalBody = normal;
          vPosBody = position;
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          ${LOGDEPTH_VERT}
        }
      `,
      fragmentShader: /* glsl */ `
        ${LOGDEPTH_FRAG_PARS}
        ${ATMOSPHERE_GLSL}
        uniform sampler2D uDay;
        uniform sampler2D uNight;
        uniform sampler2D uClouds;
        uniform sampler2D uWater;
        uniform float uHasTex;
        uniform float uOpacity;
        uniform vec3 uSunDirBody;
        uniform vec3 uCamBody;
        varying vec3 vNormalBody;
        varying vec3 vPosBody;
        varying vec2 vUv;
        void main() {
          ${LOGDEPTH_FRAG}
          vec3 n = normalize(vNormalBody);
          vec3 l = normalize(uSunDirBody);
          float ndl = dot(n, l);
          vec3 day = uHasTex > 0.5 ? texture2D(uDay, vUv).rgb : vec3(0.05, 0.12, 0.3);
          vec3 night = uHasTex > 0.5 ? texture2D(uNight, vUv).rgb : vec3(0.0);
          float water = uHasTex > 0.5 ? texture2D(uWater, vUv).r : 0.0;
          float cloud = uHasTex > 0.5 ? smoothstep(0.08, 0.9, texture2D(uClouds, vUv).r) : 0.0;

          vec3 planetPos = vPosBody * vec3(1.0, 1.0, ${Z_SCALE.toFixed(8)});
          vec3 sunCol = sunTransmittance(planetPos + normalize(planetPos) * 0.05);
          float diffuse = max(ndl, 0.0);
          vec3 lit = day * diffuse * sunCol * 2.0 * (1.0 - 0.45 * cloud);

          // Ocean sun glint (Blinn-Phong)
          vec3 v = normalize(uCamBody - vPosBody);
          vec3 h = normalize(l + v);
          float spec = pow(max(dot(n, h), 0.0), 80.0) * water * (1.0 - cloud) * smoothstep(0.0, 0.1, ndl);
          lit += sunCol * spec * 2.5;

          // City lights on the night side
          float nightMix = 1.0 - smoothstep(-0.12, 0.08, ndl);
          vec3 lights = pow(night, vec3(1.4)) * vec3(1.0, 0.78, 0.5) * 2.2 * nightMix * (1.0 - 0.85 * cloud);

          gl_FragColor = vec4(lit + lights, uOpacity);
        }
      `,
    });

    this.cloudMat = new ShaderMaterial({
      uniforms: { ...u, uClouds: { value: null as Texture | null }, uCloudOpacity: { value: 1 } },
      vertexShader: /* glsl */ `
        ${LOGDEPTH_VERT_PARS}
        varying vec3 vNormalBody;
        varying vec3 vPosBody;
        varying vec2 vUv;
        void main() {
          vNormalBody = normal;
          vPosBody = position;
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          ${LOGDEPTH_VERT}
        }
      `,
      fragmentShader: /* glsl */ `
        ${LOGDEPTH_FRAG_PARS}
        ${ATMOSPHERE_GLSL}
        uniform sampler2D uClouds;
        uniform float uCloudOpacity;
        uniform vec3 uSunDirBody;
        varying vec3 vNormalBody;
        varying vec3 vPosBody;
        varying vec2 vUv;
        void main() {
          ${LOGDEPTH_FRAG}
          float c = texture2D(uClouds, vUv).r;
          c = smoothstep(0.08, 0.9, c);
          vec3 n = normalize(vNormalBody);
          float ndl = dot(n, normalize(uSunDirBody));
          vec3 planetPos = vPosBody * vec3(1.0, 1.0, ${Z_SCALE.toFixed(8)});
          vec3 sunCol = sunTransmittance(planetPos);
          vec3 col = vec3(1.0) * sunCol * (max(ndl, 0.0) * 1.5 + 0.004);
          gl_FragColor = vec4(col * c, c * uCloudOpacity);
        }
      `,
      transparent: true,
      depthWrite: false,
      premultipliedAlpha: true,
    });

    this.atmosMat = new ShaderMaterial({
      uniforms: { ...u },
      defines: { STEPS: atmosphereSteps, LIGHT_STEPS: Math.max(3, Math.round(atmosphereSteps / 3)) },
      vertexShader: /* glsl */ `
        ${LOGDEPTH_VERT_PARS}
        varying vec3 vPlanetPos;
        void main() {
          vPlanetPos = position * vec3(1.0, 1.0, ${Z_SCALE.toFixed(8)});
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          ${LOGDEPTH_VERT}
        }
      `,
      fragmentShader: /* glsl */ `
        ${LOGDEPTH_FRAG_PARS}
        ${ATMOSPHERE_GLSL}
        uniform vec3 uCamPlanet;
        uniform float uOpacity;
        varying vec3 vPlanetPos;
        void main() {
          ${LOGDEPTH_FRAG}
          vec3 o = uCamPlanet;
          vec3 d = normalize(vPlanetPos - o);
          vec2 ta = raySphere(o, d, uAtmosRadius);
          if (ta.x > ta.y || ta.y < 0.0) discard;
          float t0 = max(ta.x, 0.0);
          float t1 = ta.y;
          vec2 tp = raySphere(o, d, uPlanetRadius);
          if (tp.x < tp.y && tp.x > 0.0) t1 = min(t1, tp.x);
          vec4 s = scatter(o, d, t0, t1, STEPS, LIGHT_STEPS);
          // Blend: dst * transmittance + inscatter
          gl_FragColor = vec4(s.rgb * uOpacity, mix(1.0, s.a, uOpacity));
        }
      `,
      side: BackSide,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      blending: CustomBlending,
      blendEquation: AddEquation,
      blendSrc: OneFactor,
      blendDst: SrcAlphaFactor,
    });

    this.surface = new Mesh(createEllipsoidGeometry(A_KM, B_KM, segments, segments / 2), this.surfaceMat);
    this.clouds = new Mesh(
      createEllipsoidGeometry(A_KM + CLOUD_HEIGHT_KM, B_KM + CLOUD_HEIGHT_KM, segments / 2, segments / 4),
      this.cloudMat,
    );
    const ar = ATMOSPHERE_RADIUS_KM;
    this.atmosphere = new Mesh(
      createEllipsoidGeometry(A_KM + ar, B_KM + ar / Z_SCALE, 96, 48),
      this.atmosMat,
    );
    this.surface.renderOrder = 0;
    this.clouds.renderOrder = 1;
    this.atmosphere.renderOrder = 2;
    for (const m of [this.surface, this.clouds, this.atmosphere]) {
      m.frustumCulled = false;
      this.group.add(m);
    }
    void this.loadTextures();
  }

  private async loadTextures(): Promise<void> {
    try {
      const [day, night, clouds, water] = await Promise.all([
        loadTexture('earth/day.jpg'),
        loadTexture('earth/night.jpg'),
        loadTexture('earth/clouds.jpg', { color: false }),
        loadTexture('earth/water.jpg', { color: false }),
      ]);
      const su = this.surfaceMat.uniforms;
      su.uDay.value = day;
      su.uNight.value = night;
      su.uClouds.value = clouds;
      su.uWater.value = water;
      su.uHasTex.value = 1;
      this.cloudMat.uniforms.uClouds.value = clouds;
      this.ready = true;
    } catch (e) {
      console.warn('Earth textures unavailable, using flat shading', e);
    }
  }

  /**
   * @param camRelEclKm camera − Earth centre, ecliptic axes, km
   * @param sunDirEcl unit vector Earth → Sun, ecliptic axes
   * @param eclToBody ecliptic → Earth-fixed rotation
   * @param opacity mesh LOD weight
   */
  update(camRelEclKm: Vector3, sunDirEcl: Vector3, eclToBody: Matrix3, opacity: number): void {
    const u = this.uniforms;
    u.uCamBody.value.copy(camRelEclKm).applyMatrix3(eclToBody);
    u.uCamPlanet.value.copy(u.uCamBody.value).setZ(u.uCamBody.value.z * Z_SCALE);
    u.uSunDirBody.value.copy(sunDirEcl).applyMatrix3(eclToBody).normalize();
    u.uSunDirPlanet.value
      .copy(u.uSunDirBody.value)
      .setZ(u.uSunDirBody.value.z * Z_SCALE)
      .normalize();
    u.uOpacity.value = opacity;
    this.surfaceMat.transparent = opacity < 0.999;
    this.cloudMat.uniforms.uCloudOpacity.value = this.cloudOpacity * opacity;
    this.clouds.visible = this.cloudOpacity * opacity > 0.002;
    // Hide the cloud deck when the camera is below it (it would look like a ceiling).
    const alt = _v.copy(u.uCamBody.value).length() - A_KM;
    if (alt < CLOUD_HEIGHT_KM * 2) this.clouds.visible = false;
  }

  dispose(): void {
    for (const m of [this.surface, this.clouds, this.atmosphere]) {
      m.geometry.dispose();
      (m.material as ShaderMaterial).dispose();
    }
  }
}
