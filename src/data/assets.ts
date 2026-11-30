import { LinearFilter, LinearMipmapLinearFilter, SRGBColorSpace, TextureLoader, type Texture } from 'three';

/** Contents of public/data/manifest.json (written by `npm run data`). */
export interface AssetManifest {
  textures: string[];
  data: string[];
}

let manifestPromise: Promise<AssetManifest> | null = null;

export function loadManifest(): Promise<AssetManifest> {
  if (!manifestPromise) {
    manifestPromise = fetch(`${import.meta.env.BASE_URL}data/manifest.json`)
      .then((r) => (r.ok ? r.json() : { textures: [], data: [] }))
      .catch(() => ({ textures: [], data: [] }));
  }
  return manifestPromise;
}

export async function hasTexture(path: string): Promise<boolean> {
  const m = await loadManifest();
  return m.textures.includes(path);
}

const loader = new TextureLoader();
let maxAnisotropy = 4;

export function setMaxAnisotropy(n: number): void {
  maxAnisotropy = n;
}

/**
 * Loads a texture from public/textures. Colour textures are tagged sRGB so the
 * GPU linearises them on sampling; data textures (masks) stay linear.
 */
export function loadTexture(path: string, { color = true } = {}): Promise<Texture> {
  return new Promise((resolve, reject) => {
    loader.load(
      `${import.meta.env.BASE_URL}textures/${path}`,
      (t) => {
        if (color) t.colorSpace = SRGBColorSpace;
        t.anisotropy = maxAnisotropy;
        t.minFilter = LinearMipmapLinearFilter;
        t.magFilter = LinearFilter;
        t.generateMipmaps = true;
        resolve(t);
      },
      undefined,
      reject,
    );
  });
}

/** Loads a texture only if the manifest says it exists. */
export async function loadOptionalTexture(path: string, opts?: { color?: boolean }): Promise<Texture | null> {
  if (!(await hasTexture(path))) return null;
  try {
    return await loadTexture(path, opts);
  } catch {
    return null;
  }
}
