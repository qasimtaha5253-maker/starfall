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
/** Largest texture width to load (phones use the 2048-px "@2k" variants to save GPU memory). */
let textureBudget = 4096;

export function setTextureBudget(width: number): void {
  textureBudget = width;
}

/** "earth/day.jpg" → "earth/day@2k.jpg" when the budget is small and the variant exists. */
async function resolveVariant(path: string): Promise<string> {
  if (textureBudget > 2048) return path;
  const small = path.replace(/(\.[a-z]+)$/, '@2k$1');
  const m = await loadManifest();
  return m.textures.includes(small) ? small : path;
}

export function setMaxAnisotropy(n: number): void {
  maxAnisotropy = n;
}

/**
 * Loads a texture from public/textures. Colour textures are tagged sRGB so the
 * GPU linearises them on sampling; data textures (masks) stay linear.
 */
export async function loadTexture(path: string, { color = true } = {}): Promise<Texture> {
  const file = await resolveVariant(path);
  return new Promise((resolve, reject) => {
    loader.load(
      `${import.meta.env.BASE_URL}textures/${file}`,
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
