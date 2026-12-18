import * as THREE from 'three';
import type { KitMaterials } from './materials';
import { restingMotion, type MotionState } from './hit-motion';
import type { VisualPiece } from './visual-piece';
import type { LayoutPiece } from './kit-look';

/**
 * Geometry builders for the stage, ported from the approved mockup.
 * Drummer's view: the camera (+z) sits where the drummer does, so hi-hat and snare are on the screen's
 * left, ride and floor tom on the right, batter heads and pedals face the camera and the kick's logo
 * head faces away (-z), toward the audience.
 * tom-high is the left rack tom, tom-mid the right one.
 *
 * Every piece and its stand live in a layout group (see `layouts`) so the look's layout can move,
 * scale, spin or hide them together. A layout group sits at the piece's anchor (where it stands on
 * the floor, or a rack tom's center) and holds an inner group offset by -anchor, so the meshes keep
 * their approved world coordinates while scale and spin happen around the anchor.
 */

export interface DrumRig {
  kind: 'drum';
  group: THREE.Group;
  head: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  base: THREE.Vector3;
  motion: MotionState;
}
export interface CymbalRig {
  kind: 'cymbal';
  group: THREE.Group;
  baseRot: THREE.Euler;
  mats: THREE.MeshStandardMaterial[];
  motion: MotionState;
}
export interface HihatRig {
  kind: 'hihat';
  group: THREE.Group;
  top: THREE.Mesh;
  bottom: THREE.Mesh;
  baseRot: THREE.Euler;
  mats: THREE.MeshStandardMaterial[];
  motion: MotionState;
}
export type PieceRig = DrumRig | CymbalRig | HihatRig;
export type PieceRigs = Partial<Record<VisualPiece, PieceRig>>;

export interface LayoutRig {
  /** Transformed by the look's layout: position = anchor + offset, scale, rotation.y. */
  group: THREE.Group;
  anchor: THREE.Vector3;
}
export type LayoutRigs = Partial<Record<LayoutPiece, LayoutRig>>;

/** Hi-hat bottom cymbal height inside its pivot; the top sits `gap` above it. */
export const HIHAT_BOTTOM_Y = -0.006;

const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);

export class KitBuilder {
  readonly pieces: PieceRigs = {};
  readonly layouts: LayoutRigs = {};
  /** Where new meshes go: the scene, or the inner group of the layout group being built. */
  private root: THREE.Object3D;

  constructor(private readonly scene: THREE.Object3D, private readonly m: KitMaterials) {
    this.root = scene;
  }

  /** Builds everything `build` adds into a new layout group for `id`, anchored at `anchor`. */
  private inLayout(id: LayoutPiece, anchor: THREE.Vector3, build: () => void): void {
    const outer = new THREE.Group();
    outer.position.copy(anchor);
    outer.userData.layout = id;
    const inner = new THREE.Group();
    inner.position.copy(anchor).negate();
    outer.add(inner);
    this.scene.add(outer);
    const prev = this.root;
    this.root = inner;
    try {
      build();
    } finally {
      this.root = prev;
    }
    this.layouts[id] = { group: outer, anchor: anchor.clone() };
  }

  private mesh(geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D = this.root): THREE.Mesh {
    const o = new THREE.Mesh(geo, mat);
    parent.add(o);
    return o;
  }

  rod(a: THREE.Vector3, b: THREE.Vector3, r = 0.016, mat: THREE.Material = this.m.chrome, parent: THREE.Object3D = this.root): THREE.Mesh {
    const o = this.mesh(new THREE.CylinderGeometry(r, r, a.distanceTo(b), 14), mat, parent);
    o.position.copy(a).add(b).multiplyScalar(0.5);
    o.quaternion.setFromUnitVectors(UP, b.clone().sub(a).normalize());
    o.castShadow = true;
    return o;
  }

  tripod(x: number, z: number, h: number, spread = 0.42, rot = 0): THREE.Vector3 {
    const { darkMetal, rubber } = this.m;
    this.rod(V(x, 0.08, z), V(x, h, z), 0.022);
    this.mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.06, 16), darkMetal).position.set(x, h * 0.28, z);
    for (let i = 0; i < 3; i++) {
      const a = rot + (i * Math.PI * 2) / 3 + Math.PI / 2;
      const foot = V(x + Math.cos(a) * spread, 0.02, z + Math.sin(a) * spread);
      this.rod(V(x, h * 0.28, z), foot, 0.013);
      this.rod(V(x, 0.12, z), V(x + Math.cos(a) * spread * 0.55, 0.06, z + Math.sin(a) * spread * 0.55), 0.008);
      this.mesh(new THREE.SphereGeometry(0.022, 10, 8), rubber).position.copy(foot);
    }
    return V(x, h, z);
  }

  /** A drum. The group's local +Y is the batter-head direction. */
  drum(
    id: VisualPiece,
    o: {
      r: number; depth: number; pos: THREE.Vector3; tilt?: number; yaw?: number; roll?: number; snare?: boolean;
      batter?: THREE.MeshStandardMaterial; reso?: THREE.MeshStandardMaterial; lugsPer?: number; claws?: boolean;
      /** Spin the resonant head's texture half a turn, so a logo reads upright from behind the drum. */
      resoUpright?: boolean;
    },
  ): THREE.Group {
    const { r, depth, tilt = 0, yaw = 0, roll = 0, snare = false, lugsPer = 22, claws = false } = o;
    const { chrome, black } = this.m;
    const batter = o.batter ?? this.m.head;
    const reso = o.reso ?? this.m.reso;
    const g = new THREE.Group();
    // every drum (the snare too) gets its own shell material: the look may give each its own finish
    this.mesh(new THREE.CylinderGeometry(r, r, depth * 0.96, 96, 1, true), this.m.shell.clone(), g);
    this.mesh(new THREE.CylinderGeometry(r * 0.985, r * 0.985, depth * 0.96, 64, 1, true), this.m.shellInside, g);
    const headMat = batter.clone();
    headMat.emissive = new THREE.Color(0xffd9a0);
    headMat.emissiveIntensity = 0;
    const top = new THREE.Mesh(new THREE.CircleGeometry(r * 0.99, 96), headMat);
    top.rotation.x = -Math.PI / 2;
    top.position.y = depth / 2;
    g.add(top);
    const bottom = this.mesh(new THREE.CircleGeometry(r * 0.99, 96), reso, g);
    bottom.rotation.x = Math.PI / 2;
    if (o.resoUpright) bottom.rotation.z = Math.PI;
    bottom.position.y = -depth / 2;
    for (const y of [depth / 2 + 0.008, -depth / 2 - 0.008]) {
      const hoop = this.mesh(new THREE.TorusGeometry(r + 0.006, claws ? 0.022 : 0.012, 12, 96), this.m.hoop, g);
      hoop.rotation.x = Math.PI / 2;
      hoop.position.y = y;
      if (!claws) {
        this.mesh(new THREE.CylinderGeometry(r + 0.02, r + 0.02, 0.018, 96, 1, true), chrome, g).position.y = y - Math.sign(y) * 0.01;
      }
    }
    const lugs = Math.max(6, Math.round((r * lugsPer) / 2) * 2);
    for (let i = 0; i < lugs; i++) {
      const a = ((i + 0.5) / lugs) * Math.PI * 2;
      const cx = Math.cos(a);
      const cz = Math.sin(a);
      this.mesh(new THREE.CapsuleGeometry(0.014, Math.min(depth * 0.55, 0.12), 6, 10), chrome, g).position.set(cx * (r + 0.016), 0, cz * (r + 0.016));
      for (const s of [1, -1]) {
        const yA = s * Math.min(depth * 0.3, 0.07);
        const yB = s * (depth / 2 + 0.02);
        const rr = r + 0.024;
        this.rod(V(cx * rr, yA, cz * rr), V(cx * rr, yB, cz * rr), 0.0045, chrome, g);
        this.mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.012, 6), chrome, g).position.set(cx * rr, yB, cz * rr);
        if (claws) {
          const claw = this.mesh(new THREE.BoxGeometry(0.03, 0.03, 0.02), chrome, g);
          claw.position.set(cx * (r + 0.02), yB - s * 0.012, cz * (r + 0.02));
          claw.lookAt(V(0, claw.position.y, 0));
        }
      }
    }
    if (snare) {
      this.mesh(new THREE.BoxGeometry(0.05, 0.07, 0.04), chrome, g).position.set(0, 0, r + 0.03);
      this.mesh(new THREE.BoxGeometry(0.012, 0.05, 0.012), black, g).position.set(0.02, 0.02, r + 0.055);
    }
    g.position.copy(o.pos);
    g.rotation.set(tilt, yaw, roll, 'YXZ');
    this.root.add(g);
    this.pieces[id] = { kind: 'drum', group: g, head: top as DrumRig['head'], base: g.position.clone(), motion: restingMotion() };
    tagPiece(g, id, true);
    return g;
  }

  cymbalMesh(r: number, { bell = 0.2, bellH = 0.05, bow = 0.045, thick = 0.006 } = {}): THREE.Mesh<THREE.LatheGeometry, THREE.MeshStandardMaterial> {
    const pts: THREE.Vector2[] = [];
    const N = 60;
    const prof = (t: number): number => (t < bell ? bellH * Math.pow(Math.cos(((t / bell) * Math.PI) / 2), 0.7) + bow * (1 - bell) : bow * (1 - t));
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      pts.push(new THREE.Vector2(Math.max(t * r, 0.008), prof(t) + thick * (1 - t * 0.85)));
    }
    for (let i = N; i >= 0; i--) {
      const t = i / N;
      pts.push(new THREE.Vector2(Math.max(t * r, 0.008), prof(t)));
    }
    const geo = new THREE.LatheGeometry(pts, 128);
    const p = geo.attributes.position;
    const uv = geo.attributes.uv;
    for (let i = 0; i < p.count; i++) uv.setXY(i, 0.5 + p.getX(i) / (2 * r), 0.5 + p.getZ(i) / (2 * r));
    geo.computeVertexNormals();
    const mat = this.m.bronze.clone();
    mat.emissive = new THREE.Color(0xffc060);
    mat.emissiveIntensity = 0;
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  }

  private hardwareTop(parent: THREE.Object3D, y0: number): void {
    const { felt, darkMetal, chrome } = this.m;
    this.mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.02, 16), felt, parent).position.y = y0 + 0.075;
    this.mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.02, 16), felt, parent).position.y = y0 - 0.012;
    this.mesh(new THREE.BoxGeometry(0.07, 0.025, 0.01), darkMetal, parent).position.y = y0 + 0.1;
    this.mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.15, 8), chrome, parent).position.y = y0 + 0.04;
  }

  /** A cymbal on a boom stand. pos = cymbal center; base = where the stand stands. */
  cymbal(id: VisualPiece, o: { r: number; pos: THREE.Vector3; base: THREE.Vector3; tilt?: number; roll?: number; opts?: Parameters<KitBuilder['cymbalMesh']>[1] }): void {
    const { r, pos, base, tilt = 0.25, roll = 0 } = o;
    const pivot = new THREE.Group();
    pivot.position.copy(pos);
    pivot.rotation.set(tilt, 0, roll);
    const m = this.cymbalMesh(r, o.opts);
    pivot.add(m);
    this.hardwareTop(pivot, 0.05);
    this.root.add(pivot);
    const top = this.tripod(base.x, base.z, pos.y - 0.45);
    const tilter = V(pos.x, pos.y - 0.08, pos.z);
    this.rod(top, top.clone().add(V(0, 0.05, 0)), 0.03, this.m.darkMetal);
    this.rod(top, tilter, 0.014);
    const counter = this.mesh(new THREE.SphereGeometry(0.035, 14, 10), this.m.chrome);
    counter.position.copy(top.clone().sub(tilter.clone().sub(top).multiplyScalar(0.25)));
    this.rod(top, counter.position, 0.012);
    this.rod(tilter, pos, 0.008);
    this.pieces[id] = { kind: 'cymbal', group: pivot, baseRot: pivot.rotation.clone(), mats: [m.material], motion: restingMotion() };
    tagPiece(pivot, id);
  }

  /** Hi-hat (far left): two cymbals on a pedal stand. */
  hihat(gap: number): void {
    const x = -1.6, z = 0.42, y = 1.32;
    const pivot = new THREE.Group();
    pivot.position.set(x, y, z);
    pivot.rotation.set(0.12, 0, 0);
    const opts = { bell: 0.22, bellH: 0.04, bow: 0.03 };
    const topC = this.cymbalMesh(0.33, opts);
    const botC = this.cymbalMesh(0.33, opts);
    botC.rotation.x = Math.PI;
    botC.position.y = HIHAT_BOTTOM_Y;
    topC.position.y = HIHAT_BOTTOM_Y + gap;
    pivot.add(topC, botC);
    this.mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.05, 14), this.m.darkMetal, pivot).position.y = 0.09;
    this.root.add(pivot);
    this.tripod(x, z, y - 0.07, 0.38, 0.4);
    this.rod(V(x, y - 0.07, z), V(x, y + 0.3, z), 0.006);
    this.hihatPedal(x, z);
    this.pieces.hihat = { kind: 'hihat', group: pivot, top: topC, bottom: botC, baseRot: pivot.rotation.clone(), mats: [topC.material, botC.material], motion: restingMotion() };
    tagPiece(pivot, 'hihat');
  }

  /** A footboard on the floor, heel at `heelZ` (drummer side), toe raised toward -z. Returns the toe point. */
  private footboard(x: number, heelZ: number, len: number, w: number, toeY: number): THREE.Vector3 {
    const { darkMetal, chrome, rubber } = this.m;
    const heel = V(x, 0.03, heelZ);
    const toe = V(x, toeY, heelZ - len);
    const board = this.mesh(new THREE.BoxGeometry(w, 0.014, heel.distanceTo(toe)), darkMetal);
    board.position.copy(heel).add(toe).multiplyScalar(0.5);
    board.rotation.x = Math.atan2(toeY - 0.03, len);
    board.castShadow = true;
    // grip ridges, toe stop and heel hinge
    for (let i = 1; i <= 4; i++) {
      const p = heel.clone().lerp(toe, i / 5);
      const ridge = this.mesh(new THREE.BoxGeometry(w * 0.8, 0.006, 0.012), chrome);
      ridge.position.set(p.x, p.y + 0.01, p.z);
      ridge.rotation.x = board.rotation.x;
    }
    const hinge = this.mesh(new THREE.CylinderGeometry(0.018, 0.018, w + 0.02, 12), chrome);
    hinge.rotation.z = Math.PI / 2;
    hinge.position.set(x, 0.022, heelZ + 0.01);
    const heelPlate = this.mesh(new THREE.BoxGeometry(w + 0.01, 0.012, 0.09), darkMetal);
    heelPlate.position.set(x, 0.008, heelZ + 0.05);
    const pad = this.mesh(new THREE.BoxGeometry(w + 0.02, 0.008, 0.03), rubber);
    pad.position.set(x, 0.006, heelZ + 0.1);
    return toe;
  }

  /** Kick pedal on the drummer's side of a kick whose batter head is at z = `headZ`. */
  private kickPedal(headZ: number): void {
    const { darkMetal, chrome, felt } = this.m;
    const frameZ = headZ + 0.1;
    const axleY = 0.3;
    // base plate under the frame, clamp on the batter hoop
    const plate = this.mesh(new THREE.BoxGeometry(0.3, 0.012, 0.13), darkMetal);
    plate.position.set(0, 0.008, frameZ - 0.02);
    const clamp = this.mesh(new THREE.BoxGeometry(0.08, 0.04, 0.05), darkMetal);
    clamp.position.set(0, 0.03, headZ + 0.02);
    // two posts and the axle across them, with bearing housings
    for (const s of [-1, 1]) {
      this.rod(V(s * 0.12, 0.01, frameZ), V(s * 0.12, axleY + 0.03, frameZ), 0.014, darkMetal);
      this.mesh(new THREE.SphereGeometry(0.024, 12, 10), chrome).position.set(s * 0.12, axleY, frameZ);
    }
    this.rod(V(-0.12, axleY, frameZ), V(0.12, axleY, frameZ), 0.008);
    // spring on the left post, cam/sprocket in the middle
    this.rod(V(-0.12, 0.04, frameZ + 0.025), V(-0.12, axleY - 0.03, frameZ + 0.025), 0.009, chrome);
    const cam = this.mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.03, 20), darkMetal);
    cam.rotation.z = Math.PI / 2;
    cam.position.set(0, axleY, frameZ);
    // footboard and the chain from its toe up to the cam
    const toe = this.footboard(0, frameZ + 0.4, 0.38, 0.1, 0.1);
    this.rod(toe, V(0, axleY - 0.02, frameZ + 0.035), 0.007, chrome);
    // beater: shaft from the axle up to a felt head resting on the batter head
    const beaterR = 0.038;
    const beaterLen = 0.05;
    const beater = V(0, 0.55, headZ + 0.012 + beaterLen / 2);
    this.rod(V(0, axleY, frameZ), beater, 0.006);
    const head = this.mesh(new THREE.CylinderGeometry(beaterR, beaterR, beaterLen, 20), felt);
    head.rotation.x = Math.PI / 2;
    head.position.copy(beater);
    head.castShadow = true;
  }

  /** Hi-hat pedal: footboard pointing at the drummer, pull rod up the stand. */
  private hihatPedal(x: number, z: number): void {
    const toe = this.footboard(x, z + 0.42, 0.36, 0.1, 0.1);
    this.mesh(new THREE.BoxGeometry(0.16, 0.012, 0.08), this.m.darkMetal).position.set(x, 0.008, z + 0.02);
    this.rod(toe, V(x, 0.14, z), 0.008);
  }

  floorAndRug(): void {
    const floor = this.mesh(new THREE.CircleGeometry(14, 96), this.m.floor);
    floor.name = 'floor';
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    const rug = this.mesh(new THREE.CircleGeometry(2.7, 96), this.m.rug);
    rug.name = 'rug';
    rug.rotation.x = -Math.PI / 2;
    rug.position.y = 0.006;
    rug.receiveShadow = true;
    floor.userData.env = rug.userData.env = true;
  }

  /** The whole kit, mirrored: hi-hat + snare on the LEFT of the screen. */
  kit(hihatGap: number): void {
    const { m } = this;
    this.inLayout('kick', V(0, 0, 0), () => {
      // batter (coated) head toward the drummer/camera; the logo front head faces the audience (-z)
      this.drum('kick', { r: 0.56, depth: 0.46, pos: V(0, 0.6, 0), tilt: Math.PI / 2, batter: m.head, reso: m.kickFront, resoUpright: true, claws: true, lugsPer: 18 });
      // spurs near the front (audience) hoop, angled out and forward
      for (const s of [-1, 1]) this.rod(V(s * 0.45, 0.42, -0.12), V(s * 0.74, 0.02, -0.34), 0.014);
      this.kickPedal(0.23);
      // tom mount post on the kick; each tom carries its own arm
      this.rod(V(0, 1.06, -0.05), V(0, 1.16, -0.05), 0.022, m.darkMetal);
    });
    const mountTop = V(0, 1.16, -0.05);
    // rack toms (tom-high on the left, tom-mid on the right)
    this.inLayout('tom-high', V(-0.34, 1.42, 0.08), () => {
      this.drum('tom-high', { r: 0.25, depth: 0.22, pos: V(-0.34, 1.42, 0.08), tilt: 0.45, yaw: 0.22 });
      this.rod(mountTop, V(-0.26, 1.28, 0.0), 0.016);
    });
    this.inLayout('tom-mid', V(0.36, 1.44, 0.08), () => {
      this.drum('tom-mid', { r: 0.28, depth: 0.24, pos: V(0.36, 1.44, 0.08), tilt: 0.45, yaw: -0.22 });
      this.rod(mountTop, V(0.27, 1.29, 0.0), 0.016);
    });
    // floor tom on the right, with 3 legs
    this.inLayout('tom-low', V(1.15, 0, 0.12), () => {
      this.drum('tom-low', { r: 0.38, depth: 0.42, pos: V(1.15, 0.8, 0.12), tilt: 0.08 });
      for (let i = 0; i < 3; i++) {
        const a = (i * Math.PI * 2) / 3 + 0.6;
        this.rod(V(1.15 + Math.cos(a) * 0.41, 0.78, 0.12 + Math.sin(a) * 0.41), V(1.15 + Math.cos(a) * 0.5, 0.02, 0.12 + Math.sin(a) * 0.5), 0.014);
      }
    });
    // snare on the left, on a basket stand
    this.inLayout('snare', V(-0.95, 0, 0.55), () => {
      this.drum('snare', { r: 0.3, depth: 0.14, pos: V(-0.95, 1.02, 0.55), tilt: 0.32, roll: -0.05, snare: true, lugsPer: 34 });
      const snTop = this.tripod(-0.95, 0.55, 0.9, 0.36);
      for (let i = 0; i < 3; i++) {
        const a = (i * Math.PI * 2) / 3;
        this.rod(snTop, V(-0.95 + Math.cos(a) * 0.22, 0.96, 0.55 + Math.sin(a) * 0.22), 0.01);
      }
    });
    this.inLayout('hihat', V(-1.6, 0, 0.42), () => this.hihat(hihatGap));
    this.inLayout('crash', V(-1.25, 0, -0.35), () =>
      this.cymbal('crash', { r: 0.45, pos: V(-0.95, 2.18, -0.25), base: V(-1.25, 0, -0.35), tilt: 0.55, roll: 0.25 }),
    );
    this.inLayout('ride', V(1.6, 0, -0.35), () =>
      this.cymbal('ride', { r: 0.55, pos: V(1.3, 1.88, -0.15), base: V(1.6, 0, -0.35), tilt: 0.45, roll: -0.28, opts: { bell: 0.22, bellH: 0.07, bow: 0.05, thick: 0.008 } }),
    );
  }
}

/** Mark every mesh of a piece so highlight() can find it. Drums also cast and receive shadows on every part. */
function tagPiece(group: THREE.Object3D, id: VisualPiece, shadows = false): void {
  group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.userData.piece = id;
    if (shadows) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }
  });
}
