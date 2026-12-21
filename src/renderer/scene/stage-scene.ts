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
import { GrooveRing } from './groove-ring';
import { PieceAccent } from './piece-accent';
import { type HitLog, PIECE_COLORS, type TimelineMode } from '../timeline/timeline';

const HIHAT_GAP_CLOSED = 0.004;
const HIHAT_GAP_OPEN = 0.04;
const HIHAT_GAP_DEFAULT = 0.026;
const DIM = 0.7;
const PAINT_INTERVAL_MS = 50;
const RING_SIDE_LIGHT = 0.2;

interface View {
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
}
const RING_VIEW: View = { position: [0, 3.95, 4.35], target: [0, 0.36, 0.22], fov: 50 };
const SEAT_VIEW: View = { position: [0, 2.95, 3.4], target: [0, 0.7, -0.35], fov: 54 };

type DimmableMaterial = THREE.MeshStandardMaterial & { userData: { baseColor?: THREE.Color } };

export class StageScene {
  private renderer: THREE.WebGLRenderer | null = null;
  private composer: EffectComposer | null = null;
  private controls: OrbitControls | null = null;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  private pieces: PieceRigs = {};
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
  private needsDraw = true;
  private lastPaint = -Infinity;
  private readonly raycaster = new THREE.Raycaster();
  private readonly ring: GrooveRing;
  private readonly accents = new Map<VisualPiece, PieceAccent>();
  private timeline: TimelineMode = 'ring';

  constructor(private readonly container: HTMLElement, log: HitLog) {
    this.ring = new GrooveRing(log);
  }

  render(): void {
    if (this.renderer) return;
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
    scene.environmentIntensity = 0.35;

    const controls = new OrbitControls(camera, canvas);
    this.controls = controls;
    controls.enableDamping = true;
    controls.minAzimuthAngle = -0.7;
    controls.maxAzimuthAngle = 0.7;
    controls.minPolarAngle = 0.7;
    controls.maxPolarAngle = 1.4;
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
    for (const [id, rig] of Object.entries(this.pieces)) {
      this.accents.set(id as VisualPiece, new PieceAccent(rig, PIECE_COLORS[id as VisualPiece]));
    }
    scene.add(this.ring.group);
    this.setTimeline(this.timeline);
    this.applier = new LookApplier(scene, this.lights as LookLights, this.layouts);
    this.applier.apply(this.look, true);
    this.makeRoomForRing();
    this.lookDirty = false;
    this.highlight(this.highlighted);

    const composer = new EffectComposer(renderer);
    this.composer = composer;
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(new OutputPass());

    new ResizeObserver(() => this.resize()).observe(this.container);
    this.resize();
    this.lastTime = performance.now();
    renderer.setAnimationLoop(() => this.frame());
  }

  setTimeline(mode: TimelineMode): void {
    this.timeline = mode;
    const ring = mode === 'ring';
    this.ring.group.visible = ring;
    for (const accent of this.accents.values()) accent.showOutline(mode !== 'off');
    const view = ring ? RING_VIEW : SEAT_VIEW;
    this.camera.position.set(...view.position);
    this.camera.fov = view.fov;
    this.camera.updateProjectionMatrix();
    this.controls?.target.set(...view.target);
    this.controls?.update();
    this.lookDirty = true;
    this.needsDraw = true;
  }

  screenPoint(piece: VisualPiece): { x: number; y: number } | null {
    const rig = this.pieces[piece];
    if (!rig || !this.layouts[piece]?.group.visible) return null;
    const point = rig.group.localToWorld(new THREE.Vector3(0, rig.topY, 0)).project(this.camera);
    return { x: ((point.x + 1) / 2) * this.container.clientWidth, y: ((1 - point.y) / 2) * this.container.clientHeight };
  }

  hit(piece: DrumPieceId, velocity: number): void {
    const rig = this.pieces[visualFor(piece)];
    if (rig) rig.motion = hitMotion(rig.kind, rig.motion, velocity);
  }

  setHihatOpenness(openness: number): void {
    const o = Math.max(0, Math.min(1, openness));
    this.hihatTarget = HIHAT_GAP_CLOSED + (HIHAT_GAP_OPEN - HIHAT_GAP_CLOSED) * o;
  }

  applyLook(look: KitLook): void {
    this.look = parseKitLook(look);
    this.lookDirty = true;
  }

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
    const spot = new THREE.SpotLight(0xffd9a0, 12, 12, 0.18, 0.7, 1.5);
    spot.position.set(0, 5, 4.5);
    spot.visible = false;
    this.spot = spot;
    for (const l of [key, fill, rimL, rimR, spot]) scene.add(l, l.target);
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

  private makeRoomForRing(): void {
    if (this.timeline !== 'ring') return;
    const rug = this.scene.getObjectByName('rug');
    if (rug) rug.visible = false;
    if (!this.lights) return;
    this.lights.rimL.intensity *= RING_SIDE_LIGHT;
    this.lights.rimR.intensity *= RING_SIDE_LIGHT;
  }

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
      this.makeRoomForRing();
      this.highlight(this.highlighted);
    }
    if (moving) this.animatePieces(dt);
    const cameraMoved = this.controls?.update() ?? false;
    const ringMoving = this.timeline === 'ring' && this.ring.update(now);
    if (!moving && !cameraMoved && !ringMoving && !this.needsDraw) return;
    this.needsDraw = false;
    this.composer?.render();
  }

  private animatePieces(dt: number): void {
    for (const [id, rig] of Object.entries(this.pieces)) {
      const f = stepMotion(rig.kind, rig.motion, dt);
      rig.motion = f.state;
      this.accents.get(id as VisualPiece)?.update(f.state);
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
