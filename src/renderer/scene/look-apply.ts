import * as THREE from 'three';
import { envIntensityFor, type LookRole } from './materials';
import type { LayoutRigs } from './kit-builders';
import { LAYOUT_PIECES, resolveShell, SHELL_DRUMS, type HardwareFinish, type KitLook, type ShellFinish } from './kit-look';
import {
  cymbalKey, cymbalTexture, floorKey, floorTexture, headKey, headTexture, logoKey, logoTexture,
  rugKey, rugTexture, shellKey, shellTexture,
} from './look-textures';
import { TextureCache } from './canvas-texture';

/**
 * Applies a KitLook to an already-built stage, in place: material parameters and colors are updated
 * on the existing (per-piece) materials, canvas textures are regenerated only when their key changes,
 * and layout moves the existing layout groups. Nothing is rebuilt.
 */

type Mat = THREE.MeshStandardMaterial & Partial<Pick<THREE.MeshPhysicalMaterial, 'clearcoat' | 'clearcoatRoughness' | 'isMeshPhysicalMaterial'>>;
interface Entry { mat: Mat; owner: string }

export interface LookLights {
  hemi: THREE.HemisphereLight;
  key: THREE.SpotLight;
  fill: THREE.SpotLight;
  rimL: THREE.SpotLight;
  rimR: THREE.SpotLight;
  /** The haze cones under the rim lights (ShaderMaterial with color and opacity uniforms). */
  beamL: THREE.ShaderMaterial;
  beamR: THREE.ShaderMaterial;
}

/** Light intensities and beam opacities at brightness 1 (the approved, retuned-for-0.187 values). */
const BASE = { hemi: 0.15, key: 70, fill: 25, rimL: 70, rimR: 50, beamL: 0.06, beamR: 0.05 };

interface Surface { color: string; metalness: number; roughness: number; clearcoat: number; clearcoatRoughness: number }

const HARDWARE: Record<HardwareFinish, Surface> = {
  chrome: { color: '#f2f4f7', metalness: 1, roughness: 0.08, clearcoat: 0, clearcoatRoughness: 0 },
  black: { color: '#26272b', metalness: 1, roughness: 0.22, clearcoat: 0, clearcoatRoughness: 0 },
  gold: { color: '#e2bc6a', metalness: 1, roughness: 0.16, clearcoat: 0, clearcoatRoughness: 0 },
  nickel: { color: '#c9c7c0', metalness: 1, roughness: 0.3, clearcoat: 0, clearcoatRoughness: 0 },
};
const CHROME = HARDWARE.chrome;

/** Shell surfaces; the color lives in the texture, so the material color stays white. */
const FINISH: Record<ShellFinish, Omit<Surface, 'color'>> = {
  sparkle: { metalness: 0.55, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.03 },
  gloss: { metalness: 0.05, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.02 },
  satin: { metalness: 0, roughness: 0.55, clearcoat: 0.25, clearcoatRoughness: 0.5 },
  wood: { metalness: 0, roughness: 0.45, clearcoat: 1, clearcoatRoughness: 0.06 },
  pearl: { metalness: 0.15, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.03 },
};

const HEAD = {
  coated: { roughness: 0.82, bumpScale: 0.6, opacity: 1 },
  custom: { roughness: 0.82, bumpScale: 0.6, opacity: 1 },
  black: { roughness: 0.5, bumpScale: 0.3, opacity: 1 },
  clear: { roughness: 0.08, bumpScale: 0, opacity: 0.32 },
} as const;

const CYMBAL = {
  traditional: { metalness: 1, roughness: 0.22, bumpScale: 0.9 },
  brilliant: { metalness: 1, roughness: 0.12, bumpScale: 0.7 },
  // raw, unlathed-looking bronze: less mirror-like so colored stage lights do not paint it
  dark: { metalness: 0.8, roughness: 0.5, bumpScale: 1.2 },
  custom: { metalness: 1, roughness: 0.22, bumpScale: 0.9 },
} as const;

const FLOOR_ROUGHNESS = { wood: 0.38, dark: 0.3, concrete: 0.85 } as const;

export interface ApplyResult {
  /** False when a texture was due but painting was not allowed this call; apply again later. */
  complete: boolean;
  /** True when at least one texture was painted. */
  painted: boolean;
}

export class LookApplier {
  private readonly byRole = new Map<LookRole, Entry[]>();
  private readonly cache = new TextureCache();
  private readonly rug: THREE.Mesh | undefined;
  private allowPaint = true;
  private complete = true;
  private painted = false;

  constructor(private readonly scene: THREE.Scene, private readonly lights: LookLights, private readonly layouts: LayoutRigs) {
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mat = mesh.material as Mat;
      const role = mat.userData?.role as LookRole | undefined;
      if (!role) return;
      const list = this.byRole.get(role) ?? [];
      if (!list.some((e) => e.mat === mat)) list.push({ mat, owner: mesh.userData.piece ?? 'stage' });
      this.byRole.set(role, list);
    });
    this.rug = scene.getObjectByName('rug') as THREE.Mesh | undefined;
  }

  /** Applies the whole look. With allowPaint false, slots whose texture is not cached keep their current one. */
  apply(look: KitLook, allowPaint: boolean): ApplyResult {
    this.allowPaint = allowPaint;
    this.complete = true;
    this.painted = false;

    const hw = HARDWARE[look.hardware];
    for (const { mat } of this.entries('hardware')) this.surface(mat, hw, null);

    for (const drum of SHELL_DRUMS) {
      const sh = resolveShell(look, drum);
      const metalSnare = drum === 'snare' && look.snareShell === 'chrome';
      const tex = metalSnare ? null : this.tex(shellKey(sh), () => shellTexture(sh));
      const shellSurface = { color: '#ffffff', ...FINISH[sh.finish] };
      for (const { mat, owner } of this.entries('shell')) {
        if (owner !== drum) continue;
        if (metalSnare) this.surface(mat, CHROME, null);
        else if (tex !== undefined) this.surface(mat, shellSurface, tex); // else: keep the old look until painted
      }
      for (const { mat, owner } of this.entries('hoop')) {
        if (owner !== drum) continue;
        if (sh.hoop === 'chrome' || metalSnare) this.surface(mat, hw, null);
        else if (tex !== undefined) this.surface(mat, shellSurface, tex);
      }
    }

    const head = HEAD[look.heads.type];
    const headTex = this.tex(headKey(look.heads.type, look.heads.color), () => headTexture(look.heads.type, look.heads.color));
    for (const { mat } of this.entries('head')) {
      this.setMap(mat, headTex === undefined ? mat.map : headTex);
      setColor(mat, '#ffffff');
      mat.roughness = head.roughness;
      mat.bumpScale = head.bumpScale;
      const transparent = head.opacity < 1;
      if (mat.transparent !== transparent) mat.needsUpdate = true;
      mat.transparent = transparent;
      mat.opacity = head.opacity;
    }

    const logoTex = this.tex(logoKey(look.kickLogo), () => logoTexture(look.kickLogo));
    for (const { mat } of this.entries('kickFront')) {
      this.setMap(mat, logoTex === undefined ? mat.map : logoTex);
      setColor(mat, '#ffffff');
    }

    const cym = CYMBAL[look.cymbals.tone];
    const cymTex = this.tex(cymbalKey(look.cymbals.tone, look.cymbals.tint), () => cymbalTexture(look.cymbals.tone, look.cymbals.tint));
    for (const { mat } of this.entries('bronze')) {
      this.setMap(mat, cymTex === undefined ? mat.map : cymTex);
      setColor(mat, '#ffffff');
      mat.metalness = cym.metalness;
      mat.roughness = cym.roughness;
      mat.bumpScale = cym.bumpScale;
    }

    this.applyStage(look);
    this.applyLayout(look);

    for (const list of this.byRole.values()) for (const { mat } of list) mat.envMapIntensity = envIntensityFor(mat);
    this.sweep();
    return { complete: this.complete, painted: this.painted };
  }

  dispose(): void {
    this.cache.disposeAll();
  }

  /** Number of cached canvas textures (for leak checks). */
  get textureCount(): number {
    return this.cache.size;
  }

  private applyStage(look: KitLook): void {
    const st = look.stage;
    const floorTex = this.tex(floorKey(st.floor), () => floorTexture(st.floor));
    for (const { mat } of this.entries('floor')) {
      this.setMap(mat, floorTex === undefined ? mat.map : floorTex);
      mat.roughness = FLOOR_ROUGHNESS[st.floor];
    }
    if (this.rug) this.rug.visible = st.rugPattern !== 'none';
    if (st.rugPattern !== 'none') {
      const rugTex = this.tex(rugKey(st.rugColor, st.rugPattern), () => rugTexture(st.rugColor, st.rugPattern));
      for (const { mat } of this.entries('rug')) this.setMap(mat, rugTex === undefined ? mat.map : rugTex);
    }
    const { scene, lights: L } = this;
    if (scene.background instanceof THREE.Color) scene.background.set(st.background);
    if (scene.fog) scene.fog.color.set(st.background);
    L.rimL.color.set(st.lightLeft);
    L.rimR.color.set(st.lightRight);
    (L.beamL.uniforms.color.value as THREE.Color).set(st.lightLeft);
    (L.beamR.uniforms.color.value as THREE.Color).set(st.lightRight);
    const b = st.brightness;
    L.hemi.intensity = BASE.hemi * b;
    L.key.intensity = BASE.key * b;
    L.fill.intensity = BASE.fill * b;
    L.rimL.intensity = BASE.rimL * b;
    L.rimR.intensity = BASE.rimR * b;
    L.beamL.uniforms.opacity.value = BASE.beamL * b;
    L.beamR.uniforms.opacity.value = BASE.beamR * b;
  }

  private applyLayout(look: KitLook): void {
    for (const id of LAYOUT_PIECES) {
      const rig = this.layouts[id];
      if (!rig) continue;
      const l = look.layout[id];
      rig.group.visible = l.visible;
      rig.group.position.set(rig.anchor.x + l.x, rig.anchor.y + l.y, rig.anchor.z + l.z);
      rig.group.scale.setScalar(l.scale);
      rig.group.rotation.set(0, l.rotY, 0);
    }
  }

  private entries(role: LookRole): Entry[] {
    return this.byRole.get(role) ?? [];
  }

  /** The cached texture for key, painting it if allowed. undefined = not cached and not allowed now. */
  private tex(key: string, make: () => THREE.Texture): THREE.Texture | undefined {
    if (this.cache.has(key)) return this.cache.get(key, make);
    if (!this.allowPaint) {
      this.complete = false;
      return undefined;
    }
    this.painted = true;
    return this.cache.get(key, make);
  }

  private setMap(mat: Mat, tex: THREE.Texture | null): void {
    // Toggling a map on or off changes the shader program.
    if (!!mat.map !== !!tex) mat.needsUpdate = true;
    mat.map = tex;
  }

  private surface(mat: Mat, s: Surface, map: THREE.Texture | null): void {
    this.setMap(mat, map);
    setColor(mat, s.color);
    mat.metalness = s.metalness;
    mat.roughness = s.roughness;
    if (mat.isMeshPhysicalMaterial) {
      mat.clearcoat = s.clearcoat;
      mat.clearcoatRoughness = s.clearcoatRoughness;
    }
  }

  /** Disposes cached textures no material uses any more. */
  private sweep(): void {
    const inUse = new Set<THREE.Texture>();
    for (const list of this.byRole.values()) for (const { mat } of list) if (mat.map) inUse.add(mat.map);
    this.cache.sweep(inUse);
  }
}

/**
 * Sets a material's color. Materials registered for highlight() keep their undimmed color in
 * userData.baseColor; update that (StageScene re-applies the highlight right after), so a later
 * highlight() never restores a stale color.
 */
function setColor(mat: THREE.MeshStandardMaterial, hex: string): void {
  const base = mat.userData.baseColor as THREE.Color | undefined;
  if (base) base.set(hex);
  else mat.color.set(hex);
}
