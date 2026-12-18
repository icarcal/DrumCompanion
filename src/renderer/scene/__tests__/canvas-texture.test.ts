import type * as THREE from 'three';
import { TextureCache, hexToHsl, seeded } from '../canvas-texture';

// three ships as ESM, which this Jest setup does not transform; the cache only needs dispose().
jest.mock('three', () => ({}));
const fakeTexture = (): THREE.Texture & { dispose: jest.Mock } => ({ dispose: jest.fn() }) as unknown as THREE.Texture & { dispose: jest.Mock };

describe('TextureCache', () => {
  it('makes a texture once per key', () => {
    const cache = new TextureCache();
    const make = jest.fn(fakeTexture);
    const a = cache.get('k', make);
    expect(cache.get('k', make)).toBe(a);
    expect(make).toHaveBeenCalledTimes(1);
    expect(cache.has('k')).toBe(true);
  });

  it('sweep disposes and forgets textures not in use', () => {
    const cache = new TextureCache();
    const keep = fakeTexture();
    const drop = fakeTexture();
    cache.get('keep', () => keep);
    cache.get('drop', () => drop);
    cache.sweep(new Set<THREE.Texture>([keep]));
    expect(drop.dispose).toHaveBeenCalledTimes(1);
    expect(keep.dispose).not.toHaveBeenCalled();
    expect(cache.has('drop')).toBe(false);
    expect(cache.size).toBe(1);
  });

  it('disposeAll empties the cache', () => {
    const cache = new TextureCache();
    const t = fakeTexture();
    cache.get('a', () => t);
    cache.disposeAll();
    expect(t.dispose).toHaveBeenCalled();
    expect(cache.size).toBe(0);
  });
});

describe('helpers', () => {
  it('seeded random is repeatable and in range', () => {
    const a = seeded(7), b = seeded(7);
    for (let i = 0; i < 50; i++) {
      const v = a(2, 5);
      expect(v).toBe(b(2, 5));
      expect(v).toBeGreaterThanOrEqual(2);
      expect(v).toBeLessThan(5);
    }
  });

  it('hexToHsl matches the approved wrap color', () => {
    const { h, s, l } = hexToHsl('#6a0f18');
    expect(h).toBeCloseTo(354.1, 0); // flakes use h-9..h+6 = the approved 345..360
    expect(s).toBeCloseTo(75.2, 0);
    expect(l).toBeCloseTo(23.7, 0);
  });
});
