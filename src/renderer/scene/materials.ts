import * as THREE from 'three';

/**
 * Procedural canvas textures and the shared materials of the stage,
 * ported from the approved mockup (docs/superpowers/specs/assets/kit-3d-stage-mockup.html).
 */

type Draw = (g: CanvasRenderingContext2D, size: number) => void;

function canvasTex(size: number, draw: Draw, { srgb = true, repeat }: { srgb?: boolean; repeat?: [number, number] } = {}): THREE.CanvasTexture {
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

const rnd = (a: number, b: number): number => a + Math.random() * (b - a);

const drawWood: Draw = (g, s) => {
  for (let i = 0; i < 16; i++) {
    const y = (i * s) / 16;
    g.fillStyle = `hsl(24,32%,${rnd(9, 15)}%)`;
    g.fillRect(0, y, s, s / 16);
    for (let k = 0; k < 140; k++) {
      g.strokeStyle = `rgba(0,0,0,${rnd(0.04, 0.16)})`;
      g.lineWidth = rnd(0.5, 2);
      g.beginPath();
      const yy = y + rnd(0, s / 16);
      g.moveTo(0, yy);
      g.bezierCurveTo(s * 0.3, yy + rnd(-3, 3), s * 0.6, yy + rnd(-3, 3), s, yy + rnd(-2, 2));
      g.stroke();
    }
    g.fillStyle = 'rgba(0,0,0,.6)';
    g.fillRect(0, y, s, 2);
    g.fillRect(rnd(0, s), y, 2, s / 16);
  }
};

const drawRug: Draw = (g, s) => {
  g.fillStyle = '#2b1216';
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 30000; i++) {
    g.fillStyle = `rgba(${rnd(20, 90)},${rnd(5, 25)},${rnd(10, 30)},.5)`;
    g.fillRect(rnd(0, s), rnd(0, s), 1.5, 1.5);
  }
  g.strokeStyle = 'rgba(200,150,90,.25)';
  g.lineWidth = 6;
  for (const r of [0.47, 0.44]) {
    g.beginPath();
    g.arc(s / 2, s / 2, s * r, 0, Math.PI * 2);
    g.stroke();
  }
};

const drawWrap: Draw = (g, s) => {
  const grd = g.createLinearGradient(0, 0, s, 0);
  grd.addColorStop(0, '#3d070d');
  grd.addColorStop(0.5, '#6a0f18');
  grd.addColorStop(1, '#3d070d');
  g.fillStyle = grd;
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 9000; i++) {
    g.fillStyle = `hsla(${rnd(345, 360)},90%,${rnd(25, 80)}%,${rnd(0.3, 1)})`;
    g.fillRect(rnd(0, s), rnd(0, s), rnd(1, 2.5), rnd(1, 2.5));
  }
};

const drawHead: Draw = (g, s) => {
  g.fillStyle = '#ece7da';
  g.fillRect(0, 0, s, s);
  const bit = (max: number): number => (Math.random() < 0.5 ? 0 : max);
  for (let i = 0; i < 40000; i++) {
    g.fillStyle = `rgba(${bit(255)},${bit(250)},${bit(240)},${rnd(0.02, 0.07)})`;
    g.fillRect(rnd(0, s), rnd(0, s), 1.2, 1.2);
  }
  // stick wear in the center
  const wear = g.createRadialGradient(s * 0.5, s * 0.52, 0, s * 0.5, s * 0.52, s * 0.18);
  wear.addColorStop(0, 'rgba(90,80,60,.22)');
  wear.addColorStop(1, 'rgba(90,80,60,0)');
  g.fillStyle = wear;
  g.fillRect(0, 0, s, s);
  g.strokeStyle = 'rgba(60,55,45,.35)';
  g.lineWidth = 3;
  g.beginPath();
  g.arc(s / 2, s / 2, s * 0.485, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = 'rgba(40,40,40,.5)';
  g.font = 'italic 600 26px Georgia';
  g.textAlign = 'center';
  g.fillText('Coated', s / 2, s * 0.84);
};

const drawHeadBump: Draw = (g, s) => {
  g.fillStyle = '#808080';
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 20000; i++) {
    const v = rnd(90, 170) | 0;
    g.fillStyle = `rgb(${v},${v},${v})`;
    g.fillRect(rnd(0, s), rnd(0, s), 1, 1);
  }
};

// cymbal: lathe grooves + hammer marks
const drawCymbal: Draw = (g, s) => {
  const c = s / 2;
  const grd = g.createRadialGradient(c, c, 0, c, c, c);
  grd.addColorStop(0, '#f4d78c');
  grd.addColorStop(0.17, '#c99a45');
  grd.addColorStop(0.19, '#8a6224');
  grd.addColorStop(0.22, '#d7aa56');
  grd.addColorStop(0.7, '#c08e3c');
  grd.addColorStop(1, '#9b6c27');
  g.fillStyle = grd;
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 260; i++) {
    const a = rnd(0, Math.PI * 2);
    const r = rnd(0.22, 0.95) * c;
    g.fillStyle = `rgba(70,40,10,${rnd(0.08, 0.22)})`;
    g.beginPath();
    g.ellipse(c + Math.cos(a) * r, c + Math.sin(a) * r, rnd(4, 9), rnd(3, 6), a, 0, Math.PI * 2);
    g.fill();
  }
  g.fillStyle = 'rgba(30,20,10,.55)';
  g.font = '700 30px Georgia';
  g.textAlign = 'center';
  g.fillText('B20 BRONZE', c, c + c * 0.55);
};

const drawCymbalBump: Draw = (g, s) => {
  const c = s / 2;
  g.fillStyle = '#808080';
  g.fillRect(0, 0, s, s);
  for (let r = c * 0.2; r < c; r += 2.2) {
    const v = rnd(60, 200) | 0;
    g.strokeStyle = `rgb(${v},${v},${v})`;
    g.lineWidth = 1.4;
    g.beginPath();
    g.arc(c, c, r, 0, Math.PI * 2);
    g.stroke();
  }
  for (let i = 0; i < 380; i++) {
    const a = rnd(0, Math.PI * 2);
    const r = rnd(0.22, 0.95) * c;
    const x = c + Math.cos(a) * r;
    const y = c + Math.sin(a) * r;
    const hg = g.createRadialGradient(x, y, 0, x, y, 9);
    hg.addColorStop(0, '#202020');
    hg.addColorStop(1, 'rgba(128,128,128,0)');
    g.fillStyle = hg;
    g.beginPath();
    g.arc(x, y, 9, 0, Math.PI * 2);
    g.fill();
  }
};

const drawLogo: Draw = (g, s) => {
  const c = s / 2;
  g.fillStyle = '#0a0a0b';
  g.fillRect(0, 0, s, s);
  const sheen = g.createLinearGradient(0, 0, s, s);
  sheen.addColorStop(0, 'rgba(255,255,255,.06)');
  sheen.addColorStop(0.5, 'rgba(255,255,255,0)');
  g.fillStyle = sheen;
  g.fillRect(0, 0, s, s);
  g.strokeStyle = '#7a1420';
  g.lineWidth = 18;
  g.beginPath();
  g.arc(c, c, s * 0.44, 0, Math.PI * 2);
  g.stroke();
  g.strokeStyle = '#c9a44c';
  g.lineWidth = 4;
  g.beginPath();
  g.arc(c, c, s * 0.415, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = '#ece6d6';
  g.textAlign = 'center';
  g.font = 'italic 700 132px Georgia';
  g.fillText('Drum', c, c - 20);
  g.font = 'italic 400 92px Georgia';
  g.fillText('Companion', c, c + 80);
  // port hole
  g.fillStyle = '#000';
  g.beginPath();
  g.arc(c + s * 0.24, c + s * 0.26, s * 0.08, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#bbb';
  g.lineWidth = 6;
  g.stroke();
};

export interface KitMaterials {
  floor: THREE.MeshStandardMaterial;
  rug: THREE.MeshStandardMaterial;
  shell: THREE.MeshPhysicalMaterial;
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

export function createMaterials(): KitMaterials {
  return {
    floor: new THREE.MeshStandardMaterial({ map: canvasTex(1024, drawWood, { repeat: [5, 5] }), roughness: 0.38, metalness: 0 }),
    rug: new THREE.MeshStandardMaterial({ map: canvasTex(512, drawRug), roughness: 1 }),
    shell: new THREE.MeshPhysicalMaterial({
      map: canvasTex(512, drawWrap, { repeat: [4, 1] }),
      metalness: 0.55,
      roughness: 0.32,
      clearcoat: 1,
      clearcoatRoughness: 0.03,
    }),
    chrome: new THREE.MeshStandardMaterial({ color: 0xf2f4f7, metalness: 1, roughness: 0.08 }),
    darkMetal: new THREE.MeshStandardMaterial({ color: 0x1c1d20, metalness: 0.7, roughness: 0.45 }),
    black: new THREE.MeshStandardMaterial({ color: 0x0b0b0c, roughness: 0.7 }),
    felt: new THREE.MeshStandardMaterial({ color: 0x7a1218, roughness: 1 }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.9 }),
    head: new THREE.MeshStandardMaterial({
      map: canvasTex(512, drawHead),
      bumpMap: canvasTex(256, drawHeadBump, { srgb: false }),
      bumpScale: 0.6,
      roughness: 0.82,
    }),
    reso: new THREE.MeshStandardMaterial({ color: 0x0d0d0e, roughness: 0.35, metalness: 0.1 }),
    bronze: new THREE.MeshStandardMaterial({
      map: canvasTex(1024, drawCymbal),
      bumpMap: canvasTex(1024, drawCymbalBump, { srgb: false }),
      bumpScale: 0.9,
      metalness: 1,
      roughness: 0.22,
      side: THREE.DoubleSide,
    }),
    kickFront: new THREE.MeshStandardMaterial({ map: canvasTex(1024, drawLogo), roughness: 0.35 }),
    shellInside: new THREE.MeshStandardMaterial({ color: 0xb08a5a, roughness: 0.8, side: THREE.BackSide }),
    throne: new THREE.MeshStandardMaterial({ color: 0x101012, roughness: 0.55 }),
  };
}

/** Reflection strength per material, so the studio light does not wash things out (mockup's `tuneEnv`). */
export function tuneEnv(root: THREE.Object3D): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const m = mesh.material as THREE.MeshStandardMaterial;
    if (!m || !m.isMeshStandardMaterial) return;
    m.envMapIntensity = m.metalness >= 0.99 ? (m.map ? 0.75 : 0.9) : m.metalness > 0.3 ? 0.45 : 0.12;
  });
}
