import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type { DrumPieceId } from '../drums/drum-types';
import { createMaterials, tuneEnv } from './materials';
import { KitBuilder, HIHAT_BOTTOM_Y, type LayoutRigs, type PieceRigs } from './kit-builders';
import { LIGHT_BASE, LookApplier, type LookLights } from './look-apply';
import { DEFAULT_LOOK, parseKitLook, type KitLook, type LayoutPiece } from './kit-look';
import { hitMotion, isResting, stepMotion } from './hit-motion';
import { mergeStaticMeshes } from './merge-meshes';
import { visualFor, type VisualPiece } from './visual-piece';

/** Hi-hat cymbal gap, closed to open, in metres. */
const HIHAT_GAP_CLOSED = 0.004;
const HIHAT_GAP_OPEN = 0.04;
/** The approved mockup's resting gap (top at 0.02, bottom at -0.006); used until setHihatOpenness is called. */
const HIHAT_GAP_DEFAULT = 0.026;
const DIM = 0.7;
/** Texture repaints while a look is changing (e.g. a color picker drag) are coalesced to at most one per this many ms. */
const PAINT_INTERVAL_MS = 50;

type DimmableMaterial = THREE.MeshStandardMaterial & { userData: { baseColor?: THREE.Color } };

/**
 * The 3D stage: a realistic, low-glow drum kit seen from the drummer's side.
 * Ported from docs/superpowers/specs/assets/kit-3d-stage-mockup.html.
 */
export class StageScene {
  private renderer: THREE.WebGLRenderer | null = null;
  private composer: EffectComposer | null = null;
  private controls: OrbitControls | null = null;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
  private pieces: PieceRigs = {};
  /** Materials per owner ('stage' for stands and hardware), for dimming. */
  private readonly owners = new Map<string, DimmableMaterial[]>();
  private spot: THREE.SpotLight | null = null;
  private hihatGap = HIHAT_GAP_DEFAULT;
  private hihatTarget = HIHAT_GAP_DEFAULT;
  private lastTime = 0;
  private highlighted: VisualPiece | null = null;
  private layouts: LayoutRigs = {};
  private lights: LookLights | null = null;
  private applier: LookApplier | null = null;
  private look: KitLook = parseKitLook(DEFAULT_LOOK);
  private lookDirty = false;
  /** Something visible changed since the last drawn frame. */
  private needsDraw = true;
  private lastPaint = -Infinity;
  private readonly raycaster = new THREE.Raycaster();

  constructor(private readonly container: HTMLElement) {}

  /** Creates the canvas and starts the loop. Calling it again does nothing. */
  render(): void {
    if (this.renderer) return;
    // No antialias: the composer draws the kit into its own target, so it would only cost memory.
    const renderer = new THREE.WebGLRenderer({ antialias: false });
    this.renderer = renderer;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.8;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    const canvas = renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.addEventListener('webglcontextrestored', () => (this.needsDraw = true));
    this.container.appendChild(canvas);

    const { scene, camera } = this;
    scene.background = new THREE.Color(0x040406);
    scene.fog = new THREE.FogExp2(0x040406, 0.055);
    const room = new RoomEnvironment();
    scene.environment = new THREE.PMREMGenerator(renderer).fromScene(room, 0.04).texture;
    room.dispose();
    // Retuned for three 0.187 + RoomEnvironment only (mockup: 0.6 with an HDRI on r160).
    scene.environmentIntensity = 0.35;

    camera.position.set(0, 2.0, 6.6);
    const controls = new OrbitControls(camera, canvas);
    this.controls = controls;
    controls.target.set(0, 1.05, 0);
    controls.enableDamping = true;
    controls.minAzimuthAngle = -0.7;
    controls.maxAzimuthAngle = 0.7;
    controls.minPolarAngle = 1.0;
    controls.maxPolarAngle = 1.52;
    controls.enableZoom = false;
    controls.enablePan = false;

    this.addLights();
    const builder = new KitBuilder(scene, createMaterials());
    builder.floorAndRug();
    builder.kit(this.hihatGap);
    this.pieces = builder.pieces;
    this.layouts = builder.layouts;
    tuneEnv(scene);
    this.splitMaterialsByOwner();
    mergeStaticMeshes(scene);
    this.applier = new LookApplier(scene, this.lights as LookLights, this.layouts);
    this.applier.apply(this.look, true);
    this.lookDirty = false;
    this.highlight(this.highlighted);

    const composer = new EffectComposer(renderer);
    this.composer = composer;
    composer.addPass(new RenderPass(scene, camera));
    // No bloom: on three 0.187 even strength 0.03 haloed the heads and chrome and put a red blob on the ride.
    composer.addPass(new OutputPass());

    new ResizeObserver(() => this.resize()).observe(this.container);
    this.resize();
    this.lastTime = performance.now();
    renderer.setAnimationLoop(() => this.frame());
  }

  hit(piece: DrumPieceId, velocity: number): void {
    const rig = this.pieces[visualFor(piece)];
    if (rig) rig.motion = hitMotion(rig.kind, rig.motion, velocity);
  }

  /** 0 = closed, 1 = fully open. Smoothed toward the target each frame. */
  setHihatOpenness(openness: number): void {
    const o = Math.max(0, Math.min(1, openness));
    this.hihatTarget = HIHAT_GAP_CLOSED + (HIHAT_GAP_OPEN - HIHAT_GAP_CLOSED) * o;
  }

  /**
   * Shows a look. Cheap to call often (e.g. ~30 times a second while dragging a color picker):
   * the look is applied once on the next frame, in place (no rebuild), and canvas textures are
   * repainted only when their inputs change, at most once per PAINT_INTERVAL_MS.
   * The input is validated with parseKitLook. Before render() it is kept and applied on render().
   */
  applyLook(look: KitLook): void {
    this.look = parseKitLook(look);
    this.lookDirty = true;
  }

  /** The layout piece (kick, crash, ride, ...) under a viewport point, or null. Hidden pieces are skipped. */
  pickPiece(clientX: number, clientY: number): LayoutPiece | null {
    const renderer = this.renderer;
    if (!renderer) return null;
    const rect = renderer.domElement.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const groups = Object.values(this.layouts).map((l) => l.group).filter((g) => g.visible);
    for (const hit of this.raycaster.intersectObjects(groups, true)) {
      let o: THREE.Object3D | null = hit.object;
      let visible = true;
      while (o && o.userData.layout === undefined) {
        visible &&= o.visible;
        o = o.parent;
      }
      if (o && visible) return o.userData.layout as LayoutPiece;
    }
    return null;
  }

  /** Keeps one piece at full strength and dims the rest to 70%; null restores everything. */
  highlight(piece: VisualPiece | null): void {
    this.highlighted = piece;
    this.needsDraw = true;
    for (const [owner, mats] of this.owners) {
      const k = piece === null || owner === piece ? 1 : DIM;
      for (const m of mats) m.color.copy(m.userData.baseColor as THREE.Color).multiplyScalar(k);
    }
    const spot = this.spot;
    const rig = piece ? this.pieces[piece] : undefined;
    if (!spot) return;
    spot.visible = !!rig;
    if (rig) {
      rig.group.updateWorldMatrix(true, false);
      rig.group.getWorldPosition(spot.target.position);
    }
  }

  private addLights(): void {
    const { scene } = this;
    const hemi = new THREE.HemisphereLight(0x8a90b0, 0x120a06, LIGHT_BASE.hemi);
    scene.add(hemi);
    // Intensities retuned for three 0.187 (mockup: key 200, fill 60, rims 110/80) so heads don't clip.
    const key = new THREE.SpotLight(0xffe6c8, LIGHT_BASE.key, 22, 0.42, 0.55, 1.5);
    key.position.set(1.8, 7.5, 4.2);
    key.target.position.set(0, 0.9, 0);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0003;
    key.shadow.radius = 4;
    const fill = new THREE.SpotLight(0xcfd8ff, LIGHT_BASE.fill, 20, 0.6, 0.8, 1.5);
    fill.position.set(-4, 3, 5);
    const rimL = new THREE.SpotLight(0x4f5dff, LIGHT_BASE.rimL, 20, 0.5, 0.5, 1.4);
    rimL.position.set(-4.5, 5, -3.5);
    const rimR = new THREE.SpotLight(0xff2f5e, LIGHT_BASE.rimR, 20, 0.5, 0.5, 1.4);
    rimR.position.set(4.5, 5, -3.5);
    for (const l of [fill, rimL, rimR]) l.target.position.set(0, 1, 0);
    // Optional highlight light: subtle and warm, off until highlight() picks a piece.
    const spot = new THREE.SpotLight(0xffd9a0, 12, 12, 0.18, 0.7, 1.5);
    spot.position.set(0, 5, 4.5);
    spot.visible = false;
    this.spot = spot;
    for (const l of [key, fill, rimL, rimR, spot]) scene.add(l, l.target);
    // visible light beams (stage haze)
    const beamL = this.beam(new THREE.Vector3(-4.5, 6.5, -3.5), new THREE.Vector3(-0.4, 0, 0.2), 0x4f5dff, 1.6, LIGHT_BASE.beamL);
    const beamR = this.beam(new THREE.Vector3(4.5, 6.5, -3.5), new THREE.Vector3(0.4, 0, 0.2), 0xff2f5e, 1.6, LIGHT_BASE.beamR);
    this.beam(new THREE.Vector3(1.8, 8, 4.2), new THREE.Vector3(0, 0, 0.3), 0xffe6c8, 2.0, 0.02);
    this.lights = { hemi, key, fill, rimL, rimR, beamL, beamR };
  }

  private beam(from: THREE.Vector3, to: THREE.Vector3, color: number, radius: number, opacity: number): THREE.ShaderMaterial {
    const len = from.distanceTo(to);
    const geo = new THREE.ConeGeometry(radius, len, 48, 1, true);
    geo.translate(0, -len / 2, 0);
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: { color: { value: new THREE.Color(color) }, opacity: { value: opacity }, len: { value: len } },
      vertexShader: `varying float vY; varying vec3 vN; varying vec3 vV;
        void main(){ vY = position.y; vN = normalize(normalMatrix*normal); vec4 mv = modelViewMatrix*vec4(position,1.); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`,
      fragmentShader: `uniform vec3 color; uniform float opacity; uniform float len; varying float vY; varying vec3 vN; varying vec3 vV;
        void main(){ float along = 1. + vY/len; float edge = pow(abs(dot(vN, vV)), 1.6); gl_FragColor = vec4(color, opacity * edge * along * along); }`,
    });
    const m = new THREE.Mesh(geo, mat);
    m.position.copy(from);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), to.clone().sub(from).normalize());
    m.userData.env = true;
    this.scene.add(m);
    return mat;
  }

  /**
   * Gives each owner (a piece, or 'stage' for stands) its own copy of any material shared across meshes,
   * so highlight() can dim one owner without touching the others. Floor, rug and beams are left alone.
   */
  private splitMaterialsByOwner(): void {
    const meshes: THREE.Mesh[] = [];
    const uses = new Map<THREE.Material, number>();
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || mesh.userData.env || !(mesh.material as THREE.MeshStandardMaterial).isMeshStandardMaterial) return;
      meshes.push(mesh);
      uses.set(mesh.material as THREE.Material, (uses.get(mesh.material as THREE.Material) ?? 0) + 1);
    });
    const clones = new Map<string, Map<THREE.Material, DimmableMaterial>>();
    for (const mesh of meshes) {
      const owner: string = mesh.userData.piece ?? 'stage';
      const original = mesh.material as DimmableMaterial;
      let mat = original;
      if ((uses.get(original) ?? 0) > 1) {
        let byOwner = clones.get(owner);
        if (!byOwner) clones.set(owner, (byOwner = new Map()));
        mat = byOwner.get(original) ?? (original.clone() as DimmableMaterial);
        byOwner.set(original, mat);
        mesh.material = mat;
      }
      if (!mat.userData.baseColor) {
        mat.userData.baseColor = mat.color.clone();
        const list = this.owners.get(owner) ?? [];
        list.push(mat);
        this.owners.set(owner, list);
      }
    }
  }

  private resize(): void {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!this.renderer || !this.composer || w === 0 || h === 0) return;
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.needsDraw = true;
  }

  /** Runs every animation frame, but draws only when something changed: the kit is still most of the time. */
  private frame(): void {
    const now = performance.now();
    const dt = Math.min((now - this.lastTime) / 1000, 0.05);
    this.lastTime = now;
    const gapLeft = this.hihatTarget - this.hihatGap;
    const gapMoving = Math.abs(gapLeft) > 1e-5;
    if (gapMoving) this.hihatGap += gapLeft * (1 - Math.exp(-dt * 12));
    const moving = gapMoving || Object.values(this.pieces).some((rig) => !isResting(rig.motion));
    if (this.lookDirty && this.applier) {
      const r = this.applier.apply(this.look, now - this.lastPaint >= PAINT_INTERVAL_MS);
      if (r.painted) this.lastPaint = now;
      this.lookDirty = !r.complete;
      // colors were written to userData.baseColor; re-derive dimmed colors and the spot target
      this.highlight(this.highlighted);
    }
    if (moving) this.animatePieces(dt);
    const cameraMoved = this.controls?.update() ?? false;
    if (!moving && !cameraMoved && !this.needsDraw) return;
    this.needsDraw = false;
    this.composer?.render();
  }

  private animatePieces(dt: number): void {
    for (const rig of Object.values(this.pieces)) {
      const f = stepMotion(rig.kind, rig.motion, dt);
      rig.motion = f.state;
      if (rig.kind === 'drum') {
        rig.group.position.set(rig.base.x, rig.base.y + f.offsetY, rig.base.z);
        rig.head.material.emissiveIntensity = f.flash;
      } else if (rig.kind === 'hihat') {
        rig.group.rotation.x = rig.baseRot.x + f.rotX;
        rig.top.position.y = HIHAT_BOTTOM_Y + this.hihatGap + f.lift;
        for (const m of rig.mats) m.emissiveIntensity = f.flash;
      } else {
        rig.group.rotation.x = rig.baseRot.x + f.rotX;
        rig.group.rotation.z = rig.baseRot.z + f.rotZ;
        rig.group.rotation.y += f.spinY;
        rig.mats[0].emissiveIntensity = f.flash;
      }
    }
  }
}
