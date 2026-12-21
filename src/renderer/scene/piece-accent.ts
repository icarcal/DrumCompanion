import * as THREE from 'three';
import type { PieceRig } from './kit-builders';
import type { MotionState } from './hit-motion';

const RIPPLE_SECONDS = 0.55;
const TINT_SECONDS = 0.9;

export class PieceAccent {
  private readonly outline: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private readonly ripple: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private readonly tint: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> | null;

  constructor(rig: PieceRig, private readonly color: string) {
    const { radius, topY } = rig;
    const drum = rig.kind === 'drum';
    const rim = drum ? radius + 0.03 : radius + 0.004;
    this.outline = this.add(rig, new THREE.RingGeometry(rim, rim + 0.01, 96), topY, 0.6);
    this.ripple = this.add(rig, new THREE.RingGeometry(rim, rim + 0.012, 96), topY, 0);
    this.tint = drum ? this.add(rig, new THREE.CircleGeometry(radius * 0.97, 64), topY - 0.018, 0) : null;
  }

  update({ t, v }: MotionState): void {
    const p = Math.min(1, t / RIPPLE_SECONDS);
    this.fade(this.ripple, (1 - p) * 0.7 * v);
    this.ripple.scale.setScalar(1.02 + 0.28 * p);
    if (this.tint) this.fade(this.tint, Math.max(0, 1 - t / TINT_SECONDS) * 0.85 * v);
  }

  showOutline(visible: boolean): void {
    this.outline.visible = visible;
  }

  private fade(mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>, opacity: number): void {
    mesh.material.opacity = opacity;
    mesh.visible = opacity > 0;
  }

  private add(rig: PieceRig, geometry: THREE.BufferGeometry, y: number, opacity: number): THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> {
    const material = new THREE.MeshBasicMaterial({
      color: this.color,
      opacity,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geometry.rotateX(-Math.PI / 2), material);
    mesh.position.y = y;
    mesh.visible = opacity > 0;
    rig.group.add(mesh);
    return mesh;
  }
}
