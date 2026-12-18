import type * as THREE from 'three';
import { canvasTex, hexToHsl, hexToRgb, luminance, mix, rgba, seeded, type Draw } from './canvas-texture';
import type { CymbalTone, FloorType, HeadType, KitLook, RugPattern, ShellLook } from './kit-look';

/**
 * Procedural canvas textures for the stage, parameterized by the look.
 * Ported from the approved mockup (docs/superpowers/specs/assets/kit-3d-stage-mockup.html);
 * with the default look every painter draws what the mockup drew.
 * Painters use a seeded random source so a texture keeps its pattern while only its color changes.
 */

// ---------------------------------------------------------------- shells

/** Horizontal light/dark banding the approved sparkle wrap uses (edge → color → edge). */
function band(g: CanvasRenderingContext2D, s: number, edge: string, center: string): void {
  const grd = g.createLinearGradient(0, 0, s, 0);
  grd.addColorStop(0, edge);
  grd.addColorStop(0.5, center);
  grd.addColorStop(1, edge);
  g.fillStyle = grd;
  g.fillRect(0, 0, s, s);
}

const shellPainters: Record<ShellLook['finish'], (sh: ShellLook) => Draw> = {
  // Approved: gradient #3d070d → #6a0f18 → #3d070d and flakes hsla(345..360, 90%, 25..80%).
  sparkle: (sh) => (g, s) => {
    const rnd = seeded(11);
    band(g, s, sh.color2, sh.color);
    const { h, s: sat } = hexToHsl(sh.color);
    const flakeSat = Math.min(90, sat * 1.2);
    // 9000 flakes in 150 random styles of 60 (style parsing, not drawing, is the cost while dragging a color)
    for (let k = 0; k < 150; k++) {
      g.fillStyle = `hsla(${rnd(h - 9, h + 6)},${flakeSat}%,${rnd(25, 80)}%,${rnd(0.3, 1)})`;
      for (let i = 0; i < 60; i++) g.fillRect(rnd(0, s), rnd(0, s), rnd(1, 2.5), rnd(1, 2.5));
    }
  },
  gloss: (sh) => (g, s) => {
    band(g, s, rgba(mix(hexToRgb(sh.color), hexToRgb(sh.color2), 0.45), 1), sh.color);
  },
  satin: (sh) => (g, s) => {
    const rnd = seeded(12);
    band(g, s, rgba(mix(hexToRgb(sh.color), hexToRgb(sh.color2), 0.35), 1), sh.color);
    // fine brushed grain so satin reads as a matte lacquer, not a flat plastic
    const dark = hexToRgb(sh.color2);
    for (let i = 0; i < 1400; i++) {
      g.fillStyle = rgba(dark, rnd(0.03, 0.08));
      g.fillRect(rnd(0, s), rnd(0, s), rnd(20, 90), 1);
    }
  },
  wood: (sh) => (g, s) => {
    const rnd = seeded(13);
    const base = hexToRgb(sh.color);
    const grain = hexToRgb(sh.color2);
    g.fillStyle = sh.color;
    g.fillRect(0, 0, s, s);
    // grain runs around the shell (texture u), with slow waves and a few darker figure lines
    for (let i = 0; i < 260; i++) {
      const y = rnd(0, s);
      const amp = rnd(2, 10);
      g.strokeStyle = rgba(rnd(0, 1) < 0.25 ? mix(base, { r: 255, g: 230, b: 190 }, 0.25) : grain, rnd(0.08, 0.4));
      g.lineWidth = rnd(0.6, 3.2);
      g.beginPath();
      g.moveTo(0, y);
      g.bezierCurveTo(s * 0.33, y + rnd(-amp, amp), s * 0.66, y + rnd(-amp, amp), s, y);
      g.stroke();
    }
    const sheen = g.createLinearGradient(0, 0, s, 0);
    sheen.addColorStop(0, rgba(grain, 0.25));
    sheen.addColorStop(0.5, rgba(grain, 0));
    sheen.addColorStop(1, rgba(grain, 0.25));
    g.fillStyle = sheen;
    g.fillRect(0, 0, s, s);
  },
  pearl: (sh) => (g, s) => {
    const rnd = seeded(14);
    const base = hexToRgb(sh.color);
    const swirl = hexToRgb(sh.color2);
    g.fillStyle = sh.color;
    g.fillRect(0, 0, s, s);
    g.filter = 'blur(3px)';
    for (let i = 0; i < 120; i++) {
      const x = rnd(-s * 0.2, s);
      const y = rnd(-s * 0.2, s);
      const w = rnd(s * 0.15, s * 0.5);
      g.strokeStyle = rnd(0, 1) < 0.5 ? rgba(swirl, rnd(0.15, 0.45)) : rgba(mix(base, { r: 255, g: 255, b: 255 }, 0.7), rnd(0.2, 0.6));
      g.lineWidth = rnd(4, 18);
      g.beginPath();
      g.moveTo(x, y);
      g.bezierCurveTo(x + w * 0.3, y + rnd(-w, w) * 0.4, x + w * 0.7, y + rnd(-w, w) * 0.4, x + w, y + rnd(-w, w) * 0.2);
      g.stroke();
    }
    g.filter = 'none';
  },
};

export const shellKey = (sh: ShellLook): string => `shell|${sh.finish}|${sh.color}|${sh.color2}`;
export const shellTexture = (sh: ShellLook): THREE.CanvasTexture => canvasTex(512, shellPainters[sh.finish](sh), { repeat: [4, 1] });

// ---------------------------------------------------------------- heads

export const headKey = (type: HeadType, color: string): string => `head|${type}|${type === 'custom' ? color : ''}`;

export function headTexture(type: HeadType, color: string): THREE.CanvasTexture {
  const draw: Draw = (g, s) => {
    const rnd = seeded(21);
    const base = type === 'coated' ? '#ece7da' : type === 'clear' ? '#d4d9e0' : type === 'black' ? '#141416' : color;
    const lightText = type !== 'clear' && luminance(base) < 0.4;
    g.fillStyle = base;
    g.fillRect(0, 0, s, s);
    if (type === 'coated' || type === 'custom' || type === 'black') {
      const bit = (max: number): number => (rnd(0, 1) < 0.5 ? 0 : max);
      for (let k = 0; k < 200; k++) {
        g.fillStyle = `rgba(${bit(255)},${bit(250)},${bit(240)},${rnd(0.02, 0.07) * (type === 'black' ? 0.5 : 1)})`;
        for (let i = 0; i < 200; i++) g.fillRect(rnd(0, s), rnd(0, s), 1.2, 1.2);
      }
      // stick wear in the center
      const wear = g.createRadialGradient(s * 0.5, s * 0.52, 0, s * 0.5, s * 0.52, s * 0.18);
      const tone = type === 'black' ? '200,200,200' : '90,80,60';
      wear.addColorStop(0, `rgba(${tone},${type === 'black' ? 0.08 : 0.22})`);
      wear.addColorStop(1, `rgba(${tone},0)`);
      g.fillStyle = wear;
      g.fillRect(0, 0, s, s);
    } else {
      // clear film: a darker collar near the hoop and faint stick marks
      const collar = g.createRadialGradient(s / 2, s / 2, s * 0.4, s / 2, s / 2, s * 0.5);
      collar.addColorStop(0, 'rgba(120,125,135,0)');
      collar.addColorStop(1, 'rgba(120,125,135,.55)');
      g.fillStyle = collar;
      g.fillRect(0, 0, s, s);
      for (let i = 0; i < 60; i++) {
        g.fillStyle = `rgba(90,95,105,${rnd(0.05, 0.15)})`;
        g.beginPath();
        g.arc(s * 0.5 + rnd(-40, 40), s * 0.52 + rnd(-40, 40), rnd(2, 6), 0, Math.PI * 2);
        g.fill();
      }
    }
    g.strokeStyle = lightText ? 'rgba(200,200,200,.25)' : 'rgba(60,55,45,.35)';
    g.lineWidth = 3;
    g.beginPath();
    g.arc(s / 2, s / 2, s * 0.485, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = lightText ? 'rgba(220,220,220,.35)' : 'rgba(40,40,40,.5)';
    g.font = 'italic 600 26px Georgia';
    g.textAlign = 'center';
    g.fillText(type === 'clear' ? 'Clear' : type === 'black' ? 'Black Dot' : 'Coated', s / 2, s * 0.84);
  };
  return canvasTex(512, draw);
}

export const headBumpTexture = (): THREE.CanvasTexture =>
  canvasTex(
    256,
    (g, s) => {
      const rnd = seeded(22);
      g.fillStyle = '#808080';
      g.fillRect(0, 0, s, s);
      for (let i = 0; i < 20000; i++) {
        const v = rnd(90, 170) | 0;
        g.fillStyle = `rgb(${v},${v},${v})`;
        g.fillRect(rnd(0, s), rnd(0, s), 1, 1);
      }
    },
    { srgb: false },
  );

// ---------------------------------------------------------------- cymbals

/** Radial gradient stops (center → edge) and hammer-mark color per tone; traditional is the approved one. */
const CYMBAL_STOPS: Record<Exclude<CymbalTone, 'custom'>, { stops: string[]; hammer: string; text: string }> = {
  traditional: { stops: ['#f4d78c', '#c99a45', '#8a6224', '#d7aa56', '#c08e3c', '#9b6c27'], hammer: '70,40,10', text: 'B20 BRONZE' },
  brilliant: { stops: ['#fff3c8', '#f0c874', '#9c7430', '#f6d486', '#e6bb62', '#c99845'], hammer: '120,80,20', text: 'BRILLIANT' },
  dark: { stops: ['#6e5638', '#3c2e1e', '#17110a', '#3a2d1e', '#2b2117', '#1d1610'], hammer: '8,6,3', text: 'DARK' },
};
const STOP_AT = [0, 0.17, 0.19, 0.22, 0.7, 1];

function customStops(tint: string): string[] {
  // Same lightness profile as traditional, in the tint's hue and saturation.
  const { h, s } = hexToHsl(tint);
  const base = hexToHsl('#c99a45');
  return CYMBAL_STOPS.traditional.stops.map((hex) => {
    const st = hexToHsl(hex);
    return `hsl(${h},${Math.min(100, (st.s / base.s) * s)}%,${st.l}%)`;
  });
}

export const cymbalKey = (tone: CymbalTone, tint: string): string => `cymbal|${tone}|${tone === 'custom' ? tint : ''}`;

export function cymbalTexture(tone: CymbalTone, tint: string): THREE.CanvasTexture {
  const spec = tone === 'custom' ? { stops: customStops(tint), hammer: '40,30,20', text: 'CUSTOM' } : CYMBAL_STOPS[tone];
  return canvasTex(1024, (g, s) => {
    const rnd = seeded(31);
    const c = s / 2;
    const grd = g.createRadialGradient(c, c, 0, c, c, c);
    spec.stops.forEach((col, i) => grd.addColorStop(STOP_AT[i], col));
    g.fillStyle = grd;
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < (tone === 'dark' ? 420 : 260); i++) {
      const a = rnd(0, Math.PI * 2);
      const r = rnd(0.22, 0.95) * c;
      g.fillStyle = `rgba(${spec.hammer},${rnd(0.08, 0.22)})`;
      g.beginPath();
      g.ellipse(c + Math.cos(a) * r, c + Math.sin(a) * r, rnd(4, 9), rnd(3, 6), a, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = tone === 'dark' ? 'rgba(200,170,120,.35)' : 'rgba(30,20,10,.55)';
    g.font = '700 30px Georgia';
    g.textAlign = 'center';
    g.fillText(spec.text, c, c + c * 0.55);
  });
}

export const cymbalBumpTexture = (): THREE.CanvasTexture =>
  canvasTex(
    1024,
    (g, s) => {
      const rnd = seeded(32);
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
    },
    { srgb: false },
  );

// ---------------------------------------------------------------- kick front head

type Logo = KitLook['kickLogo'];
export const logoKey = (l: Logo): string =>
  `logo|${l.show}|${l.title}|${l.subtitle}|${l.textColor}|${l.ringColor}|${l.accentColor}|${l.headColor}|${l.port}`;

/** Sets the largest font (up to `px`) at which `text` fits in `maxW`. */
function fitFont(g: CanvasRenderingContext2D, style: string, px: number, text: string, maxW: number): void {
  g.font = `${style} ${px}px Georgia`;
  const w = g.measureText(text).width;
  if (w > maxW) g.font = `${style} ${Math.max(18, Math.floor((px * maxW) / w))}px Georgia`;
}

export function logoTexture(l: Logo): THREE.CanvasTexture {
  return canvasTex(1024, (g, s) => {
    const c = s / 2;
    g.fillStyle = l.headColor;
    g.fillRect(0, 0, s, s);
    const sheen = g.createLinearGradient(0, 0, s, s);
    sheen.addColorStop(0, 'rgba(255,255,255,.06)');
    sheen.addColorStop(0.5, 'rgba(255,255,255,0)');
    g.fillStyle = sheen;
    g.fillRect(0, 0, s, s);
    if (l.show) {
      g.strokeStyle = l.ringColor;
      g.lineWidth = 18;
      g.beginPath();
      g.arc(c, c, s * 0.44, 0, Math.PI * 2);
      g.stroke();
      g.strokeStyle = l.accentColor;
      g.lineWidth = 4;
      g.beginPath();
      g.arc(c, c, s * 0.415, 0, Math.PI * 2);
      g.stroke();
      g.fillStyle = l.textColor;
      g.textAlign = 'center';
      const title = l.title.trim();
      const sub = l.subtitle.trim();
      if (title) {
        fitFont(g, 'italic 700', 132, title, s * 0.7);
        g.fillText(title, c, sub ? c - 20 : c + 45);
      }
      if (sub) {
        fitFont(g, 'italic 400', 92, sub, s * 0.72);
        g.fillText(sub, c, title ? c + 80 : c + 30);
      }
    }
    if (l.port) {
      g.fillStyle = '#000';
      g.beginPath();
      g.arc(c + s * 0.24, c + s * 0.26, s * 0.08, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = '#bbb';
      g.lineWidth = 6;
      g.stroke();
    }
  });
}

// ---------------------------------------------------------------- stage

export const rugKey = (color: string, pattern: RugPattern): string => `rug|${color}|${pattern}`;

/** Approved rug: #2b1216 with speckles and two gold rings. */
export function rugTexture(color: string, pattern: RugPattern): THREE.CanvasTexture {
  return canvasTex(512, (g, s) => {
    const rnd = seeded(41);
    const base = hexToRgb(color);
    g.fillStyle = color;
    g.fillRect(0, 0, s, s);
    for (let k = 0; k < 200; k++) {
      const f = rnd(0.45, 2.0);
      g.fillStyle = `rgba(${Math.min(255, base.r * f) | 0},${Math.min(255, base.g * f * rnd(0.6, 1)) | 0},${Math.min(255, base.b * f) | 0},.5)`;
      for (let i = 0; i < 150; i++) g.fillRect(rnd(0, s), rnd(0, s), 1.5, 1.5);
    }
    if (pattern === 'rings') {
      g.strokeStyle = 'rgba(200,150,90,.25)';
      g.lineWidth = 6;
      for (const r of [0.47, 0.44]) {
        g.beginPath();
        g.arc(s / 2, s / 2, s * r, 0, Math.PI * 2);
        g.stroke();
      }
    }
  });
}

export const floorKey = (floor: FloorType): string => `floor|${floor}`;

export function floorTexture(floor: FloorType): THREE.CanvasTexture {
  const draw: Draw = (g, s) => {
    const rnd = seeded(51);
    if (floor === 'concrete') {
      g.fillStyle = '#2a2a2b';
      g.fillRect(0, 0, s, s);
      for (let i = 0; i < 60000; i++) {
        const v = rnd(22, 70) | 0;
        g.fillStyle = `rgba(${v},${v},${v + 2},.35)`;
        g.fillRect(rnd(0, s), rnd(0, s), 2, 2);
      }
      for (let i = 0; i < 40; i++) {
        const x = rnd(0, s), y = rnd(0, s), r = rnd(30, 140);
        const st = g.createRadialGradient(x, y, 0, x, y, r);
        st.addColorStop(0, `rgba(10,10,12,${rnd(0.08, 0.2)})`);
        st.addColorStop(1, 'rgba(10,10,12,0)');
        g.fillStyle = st;
        g.fillRect(x - r, y - r, r * 2, r * 2);
      }
      g.fillStyle = 'rgba(0,0,0,.45)';
      for (const p of [0, 0.5]) {
        g.fillRect(p * s, 0, 2, s);
        g.fillRect(0, p * s, s, 2);
      }
      return;
    }
    // planks: the approved wood is hsl(24,32%,9..15%); dark is a painted black stage deck
    const [hue, sat, l0, l1] = floor === 'wood' ? [24, 32, 9, 15] : [220, 6, 4, 7];
    for (let i = 0; i < 16; i++) {
      const y = (i * s) / 16;
      g.fillStyle = `hsl(${hue},${sat}%,${rnd(l0, l1)}%)`;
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
  return canvasTex(1024, draw, { repeat: [5, 5] });
}
