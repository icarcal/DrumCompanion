import * as THREE from 'three';

/** Canvas texture plumbing shared by the look painters: texture creation, a seeded random source, color math, a keyed cache. */

export type Draw = (g: CanvasRenderingContext2D, size: number) => void;
export type Rng = (a: number, b: number) => number;

export interface TexOptions {
  srgb?: boolean;
  repeat?: [number, number];
}

export function canvasTex(size: number, draw: Draw, { srgb = true, repeat }: TexOptions = {}): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  draw(cv.getContext('2d') as CanvasRenderingContext2D, size);
  const t = new THREE.CanvasTexture(cv);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat[0], repeat[1]);
  }
  t.anisotropy = 8;
  return t;
}

/** mulberry32: small, fast, seeded. Returns a function giving a float in [a, b). */
export function seeded(seed: number): Rng {
  let s = seed >>> 0;
  return (a, b) => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return a + (((t ^ (t >>> 14)) >>> 0) / 4294967296) * (b - a);
  };
}

// ---------------------------------------------------------------- color helpers

export interface Rgb { r: number; g: number; b: number }
export const hexToRgb = (hex: string): Rgb => {
  const n = parseInt(hex.slice(1), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
};
/** h in degrees, s and l in 0..100. */
export function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const { r, g, b } = hexToRgb(hex);
  const R = r / 255, G = g / 255, B = b / 255;
  const max = Math.max(R, G, B), min = Math.min(R, G, B);
  const l = (max + min) / 2;
  let h = 0, s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === R ? (G - B) / d + (G < B ? 6 : 0) : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
    h *= 60;
  }
  return { h, s: s * 100, l: l * 100 };
}
export const rgba = ({ r, g, b }: Rgb, a: number): string => `rgba(${r | 0},${g | 0},${b | 0},${a})`;
export const mix = (x: Rgb, y: Rgb, t: number): Rgb => ({ r: x.r + (y.r - x.r) * t, g: x.g + (y.g - x.g) * t, b: x.b + (y.b - x.b) * t });
export const luminance = (hex: string): number => {
  const { r, g, b } = hexToRgb(hex);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
};

/**
 * Textures by key. get() makes a texture only when its key is new; sweep() disposes every cached
 * texture not in the given in-use set, so dragging a color picker never piles up GPU textures.
 */
export class TextureCache {
  private readonly map = new Map<string, THREE.Texture>();

  has(key: string): boolean {
    return this.map.has(key);
  }

  get(key: string, make: () => THREE.Texture): THREE.Texture {
    let t = this.map.get(key);
    if (!t) this.map.set(key, (t = make()));
    return t;
  }

  sweep(inUse: Set<THREE.Texture>): void {
    for (const [key, t] of this.map) {
      if (inUse.has(t)) continue;
      t.dispose();
      this.map.delete(key);
    }
  }

  disposeAll(): void {
    this.map.forEach((t) => t.dispose());
    this.map.clear();
  }

  get size(): number {
    return this.map.size;
  }
}
