import * as THREE from 'three';
import { cymbalBumpTexture, headBumpTexture } from './look-textures';

/**
 * The shared materials of the stage, ported from the approved mockup
 * (docs/superpowers/specs/assets/kit-3d-stage-mockup.html).
 * Materials whose look can change carry `userData.role`; clones keep it (Material.copy copies userData),
 * so the look applier finds every per-piece copy. Their maps and colors are set by applyLook
 * (look-apply.ts) before the first frame; only the constant bump maps are made here.
 */

/** Roles the look applier updates. Everything else keeps its approved fixed look. */
export type LookRole = 'shell' | 'hoop' | 'hardware' | 'head' | 'kickFront' | 'bronze' | 'floor' | 'rug';

export interface KitMaterials {
  floor: THREE.MeshStandardMaterial;
  rug: THREE.MeshStandardMaterial;
  shell: THREE.MeshPhysicalMaterial;
  /** Drum hoops: chrome-like or painted like the shell, per the look. */
  hoop: THREE.MeshPhysicalMaterial;
  chrome: THREE.MeshStandardMaterial;
  darkMetal: THREE.MeshStandardMaterial;
  black: THREE.MeshStandardMaterial;
  felt: THREE.MeshStandardMaterial;
  rubber: THREE.MeshStandardMaterial;
  head: THREE.MeshStandardMaterial;
  reso: THREE.MeshStandardMaterial;
  bronze: THREE.MeshStandardMaterial;
  kickFront: THREE.MeshStandardMaterial;
  shellInside: THREE.MeshStandardMaterial;
  throne: THREE.MeshStandardMaterial;
}

const role = <M extends THREE.Material>(m: M, r: LookRole): M => {
  m.userData.role = r;
  return m;
};

export function createMaterials(): KitMaterials {
  return {
    floor: role(new THREE.MeshStandardMaterial({ roughness: 0.38, metalness: 0 }), 'floor'),
    rug: role(new THREE.MeshStandardMaterial({ roughness: 1 }), 'rug'),
    shell: role(new THREE.MeshPhysicalMaterial({ metalness: 0.55, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.03 }), 'shell'),
    hoop: role(new THREE.MeshPhysicalMaterial({ color: 0xf2f4f7, metalness: 1, roughness: 0.08 }), 'hoop'),
    chrome: role(new THREE.MeshStandardMaterial({ color: 0xf2f4f7, metalness: 1, roughness: 0.08 }), 'hardware'),
    darkMetal: new THREE.MeshStandardMaterial({ color: 0x1c1d20, metalness: 0.7, roughness: 0.45 }),
    black: new THREE.MeshStandardMaterial({ color: 0x0b0b0c, roughness: 0.7 }),
    felt: new THREE.MeshStandardMaterial({ color: 0x7a1218, roughness: 1 }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.9 }),
    head: role(new THREE.MeshStandardMaterial({ bumpMap: headBumpTexture(), bumpScale: 0.6, roughness: 0.82 }), 'head'),
    reso: new THREE.MeshStandardMaterial({ color: 0x0d0d0e, roughness: 0.35, metalness: 0.1 }),
    bronze: role(
      new THREE.MeshStandardMaterial({ bumpMap: cymbalBumpTexture(), bumpScale: 0.9, metalness: 1, roughness: 0.22, side: THREE.DoubleSide }),
      'bronze',
    ),
    kickFront: role(new THREE.MeshStandardMaterial({ roughness: 0.35 }), 'kickFront'),
    shellInside: new THREE.MeshStandardMaterial({ color: 0xb08a5a, roughness: 0.8, side: THREE.BackSide }),
    throne: new THREE.MeshStandardMaterial({ color: 0x101012, roughness: 0.55 }),
  };
}

/** Reflection strength for a material, so the studio light does not wash things out (mockup's `tuneEnv`). */
export function envIntensityFor(m: THREE.MeshStandardMaterial): number {
  return m.metalness >= 0.99 ? (m.map ? 0.75 : 0.9) : m.metalness > 0.3 ? 0.45 : 0.12;
}

/** Applies envIntensityFor to every standard material under root. */
export function tuneEnv(root: THREE.Object3D): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const m = mesh.material as THREE.MeshStandardMaterial;
    if (!m || !m.isMeshStandardMaterial) return;
    m.envMapIntensity = envIntensityFor(m);
  });
}
