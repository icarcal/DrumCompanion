import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { type HitLog, MAX_HITS, PIECE_COLORS, TIMELINE_PIECES, markFade } from '../timeline/timeline';
import type { VisualPiece } from './visual-piece';

const INNER = 1.72;
const TRACK_GAP = 0.088;
const WIDTH = TRACK_GAP * (TIMELINE_PIECES.length - 1);

const flat = (color: THREE.ColorRepresentation, opacity: number): THREE.MeshBasicMaterial =>
  new THREE.MeshBasicMaterial({ color, opacity, transparent: true, depthWrite: false, fog: false });

const vivid = (color: string): THREE.Color => {
  const c = new THREE.Color(color);
  return c.multiply(c.clone()).multiplyScalar(1.7);
};

export class GrooveRing {
  readonly group = new THREE.Group();
  private readonly marks: THREE.InstancedMesh;
  private readonly colors = new Map<VisualPiece, THREE.Color>(TIMELINE_PIECES.map((p) => [p, vivid(PIECE_COLORS[p])]));
  private readonly mark = new THREE.Object3D();
  private readonly color = new THREE.Color();

  constructor(private readonly log: HitLog) {
    const tracks = mergeGeometries(
      TIMELINE_PIECES.map((_, i) => new THREE.RingGeometry(INNER + i * TRACK_GAP - 0.003, INNER + i * TRACK_GAP + 0.003, 160)),
    ).rotateX(-Math.PI / 2);
    const line = new THREE.PlaneGeometry(0.016, WIDTH + 0.14).rotateX(-Math.PI / 2).translate(0, 0.006, INNER + WIDTH / 2);
    const material = flat(0xffffff, 1);
    material.blending = THREE.AdditiveBlending;
    this.marks = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), material, MAX_HITS);
    this.marks.frustumCulled = false;
    this.marks.count = 0;
    this.marks.position.y = 0.004;
    this.group.position.y = 0.012;
    this.group.add(new THREE.Mesh(tracks, flat(0xffffff, 0.12)), this.marks, new THREE.Mesh(line, flat(0xffffff, 0.9)));
  }

  update(now: number): boolean {
    const hits = this.log.at(now);
    const had = this.marks.count > 0;
    this.marks.count = hits.length;
    hits.forEach(({ piece, velocity, age }, i) => {
      const v = velocity / 127;
      const radius = INNER + TIMELINE_PIECES.indexOf(piece) * TRACK_GAP;
      const angle = age * Math.PI * 2;
      this.mark.position.set(Math.sin(angle) * radius, 0, Math.cos(angle) * radius);
      this.mark.rotation.y = angle;
      this.mark.scale.set(0.07 + 0.11 * v, 1, 0.026 + 0.05 * v);
      this.mark.updateMatrix();
      this.marks.setMatrixAt(i, this.mark.matrix);
      this.marks.setColorAt(i, this.color.copy(this.colors.get(piece)!).multiplyScalar(markFade(age)));
    });
    this.marks.instanceMatrix.needsUpdate = true;
    if (this.marks.instanceColor) this.marks.instanceColor.needsUpdate = true;
    return had || hits.length > 0;
  }
}
