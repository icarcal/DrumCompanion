import { isObj, num } from '../../shared/parse';

export const SHELL_FINISHES = ['sparkle', 'gloss', 'satin', 'wood', 'pearl'] as const;
export type ShellFinish = (typeof SHELL_FINISHES)[number];
export const HOOP_STYLES = ['chrome', 'shell'] as const;
export type HoopStyle = (typeof HOOP_STYLES)[number];
export const HEAD_TYPES = ['coated', 'clear', 'black', 'custom'] as const;
export type HeadType = (typeof HEAD_TYPES)[number];
export const HARDWARE_FINISHES = ['chrome', 'black', 'gold', 'nickel'] as const;
export type HardwareFinish = (typeof HARDWARE_FINISHES)[number];
export const CYMBAL_TONES = ['traditional', 'brilliant', 'dark', 'custom'] as const;
export type CymbalTone = (typeof CYMBAL_TONES)[number];
export const RUG_PATTERNS = ['rings', 'plain', 'none'] as const;
export type RugPattern = (typeof RUG_PATTERNS)[number];
export const FLOOR_TYPES = ['wood', 'dark', 'concrete'] as const;
export type FloorType = (typeof FLOOR_TYPES)[number];
export const SNARE_SHELLS = ['chrome', 'match'] as const;
export type SnareShell = (typeof SNARE_SHELLS)[number];

export const SHELL_DRUMS = ['kick', 'snare', 'tom-high', 'tom-mid', 'tom-low'] as const;
export type ShellDrum = (typeof SHELL_DRUMS)[number];
export const LAYOUT_PIECES = ['kick', 'snare', 'hihat', 'tom-high', 'tom-mid', 'tom-low', 'crash', 'ride'] as const;
export type LayoutPiece = (typeof LAYOUT_PIECES)[number];

export interface ShellLook {
  finish: ShellFinish;
  color: string;
  color2: string;
  hoop: HoopStyle;
}

export interface PieceLayout {
  visible: boolean;
  x: number;
  y: number;
  z: number;
  scale: number;
  rotY: number;
}

export interface KitLook {
  version: 1;
  shells: ShellLook;
  shellOverrides: Partial<Record<ShellDrum, Partial<ShellLook>>>;
  snareShell: SnareShell;
  heads: { type: HeadType; color: string };
  hardware: HardwareFinish;
  cymbals: { tone: CymbalTone; tint: string };
  kickLogo: {
    show: boolean;
    title: string;
    subtitle: string;
    textColor: string;
    ringColor: string;
    accentColor: string;
    headColor: string;
    port: boolean;
  };
  stage: {
    rugColor: string;
    rugPattern: RugPattern;
    floor: FloorType;
    background: string;
    lightLeft: string;
    lightRight: string;
    brightness: number;
  };
  layout: Record<LayoutPiece, PieceLayout>;
}


export const LAYOUT_LIMITS = {
  x: { min: -1, max: 1 },
  y: { min: -0.4, max: 0.4 },
  z: { min: -1, max: 1 },
  scale: { min: 0.8, max: 1.25 },
  rotY: { min: -Math.PI, max: Math.PI },
  brightness: { min: 0.5, max: 1.2 },
} as const;

export const LOGO_TITLE_MAX = 24;
export const LOGO_SUBTITLE_MAX = 32;

type Obj = Record<string, unknown>;

const restLayout = (): PieceLayout => ({ visible: true, x: 0, y: 0, z: 0, scale: 1, rotY: 0 });

function defaultLook(): KitLook {
  const layout = {} as Record<LayoutPiece, PieceLayout>;
  for (const p of LAYOUT_PIECES) layout[p] = restLayout();
  return {
    version: 1,
    shells: { finish: 'sparkle', color: '#6a0f18', color2: '#3d070d', hoop: 'chrome' },
    shellOverrides: { kick: { hoop: 'shell' } },
    snareShell: 'chrome',
    heads: { type: 'coated', color: '#ece7da' },
    hardware: 'chrome',
    cymbals: { tone: 'traditional', tint: '#c99a45' },
    kickLogo: {
      show: true,
      title: 'Drum',
      subtitle: 'Companion',
      textColor: '#ece6d6',
      ringColor: '#7a1420',
      accentColor: '#c9a44c',
      headColor: '#0a0a0b',
      port: true,
    },
    stage: {
      rugColor: '#2b1216',
      rugPattern: 'rings',
      floor: 'wood',
      background: '#040406',
      lightLeft: '#4f5dff',
      lightRight: '#ff2f5e',
      brightness: 1,
    },
    layout,
  };
}

export const DEFAULT_LOOK: KitLook = deepFreeze(defaultLook());

export function resolveShell(look: KitLook, drum: ShellDrum): ShellLook {
  return { ...look.shells, ...look.shellOverrides[drum] };
}

const obj = (v: unknown): Obj => (isObj(v) ? v : {});

function color(v: unknown, fallback: string): string {
  if (typeof v !== 'string') return fallback;
  const s = v.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  if (/^#[0-9a-f]{3}$/.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  return fallback;
}

function oneOf<T extends string>(v: unknown, options: readonly T[], fallback: T): T {
  return options.includes(v as T) ? (v as T) : fallback;
}

const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);

function text(v: unknown, max: number, fallback: string): string {
  if (typeof v !== 'string') return fallback;
  return v.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, max);
}

function parseShell(v: unknown, d: ShellLook): ShellLook {
  const o = obj(v);
  return {
    finish: oneOf(o.finish, SHELL_FINISHES, d.finish),
    color: color(o.color, d.color),
    color2: color(o.color2, d.color2),
    hoop: oneOf(o.hoop, HOOP_STYLES, d.hoop),
  };
}

function parseOverride(v: unknown): Partial<ShellLook> | null {
  if (!isObj(v)) return null;
  const out: Partial<ShellLook> = {};
  if (SHELL_FINISHES.includes(v.finish as ShellFinish)) out.finish = v.finish as ShellFinish;
  if (color(v.color, '') !== '') out.color = color(v.color, '');
  if (color(v.color2, '') !== '') out.color2 = color(v.color2, '');
  if (HOOP_STYLES.includes(v.hoop as HoopStyle)) out.hoop = v.hoop as HoopStyle;
  return Object.keys(out).length > 0 ? out : null;
}

function parseLayout(v: unknown, d: PieceLayout): PieceLayout {
  const o = obj(v);
  const L = LAYOUT_LIMITS;
  return {
    visible: bool(o.visible, d.visible),
    x: num(o.x, L.x, d.x),
    y: num(o.y, L.y, d.y),
    z: num(o.z, L.z, d.z),
    scale: num(o.scale, L.scale, d.scale),
    rotY: num(o.rotY, L.rotY, d.rotY),
  };
}

export function parseKitLook(input: unknown): KitLook {
  const d = DEFAULT_LOOK;
  const o = obj(input);

  let shellOverrides: KitLook['shellOverrides'] = { ...d.shellOverrides, kick: { ...d.shellOverrides.kick } };
  if ('shellOverrides' in o) {
    shellOverrides = {};
    const src = obj(o.shellOverrides);
    for (const drum of SHELL_DRUMS) {
      const ov = parseOverride(src[drum]);
      if (ov) shellOverrides[drum] = ov;
    }
  }

  const heads = obj(o.heads);
  const cymbals = obj(o.cymbals);
  const logo = obj(o.kickLogo);
  const stage = obj(o.stage);
  const layoutSrc = obj(o.layout);
  const layout = {} as Record<LayoutPiece, PieceLayout>;
  for (const p of LAYOUT_PIECES) layout[p] = parseLayout(layoutSrc[p], d.layout[p]);

  return {
    version: 1,
    shells: parseShell(o.shells, d.shells),
    shellOverrides,
    snareShell: oneOf(o.snareShell, SNARE_SHELLS, d.snareShell),
    heads: { type: oneOf(heads.type, HEAD_TYPES, d.heads.type), color: color(heads.color, d.heads.color) },
    hardware: oneOf(o.hardware, HARDWARE_FINISHES, d.hardware),
    cymbals: { tone: oneOf(cymbals.tone, CYMBAL_TONES, d.cymbals.tone), tint: color(cymbals.tint, d.cymbals.tint) },
    kickLogo: {
      show: bool(logo.show, d.kickLogo.show),
      title: text(logo.title, LOGO_TITLE_MAX, d.kickLogo.title),
      subtitle: text(logo.subtitle, LOGO_SUBTITLE_MAX, d.kickLogo.subtitle),
      textColor: color(logo.textColor, d.kickLogo.textColor),
      ringColor: color(logo.ringColor, d.kickLogo.ringColor),
      accentColor: color(logo.accentColor, d.kickLogo.accentColor),
      headColor: color(logo.headColor, d.kickLogo.headColor),
      port: bool(logo.port, d.kickLogo.port),
    },
    stage: {
      rugColor: color(stage.rugColor, d.stage.rugColor),
      rugPattern: oneOf(stage.rugPattern, RUG_PATTERNS, d.stage.rugPattern),
      floor: oneOf(stage.floor, FLOOR_TYPES, d.stage.floor),
      background: color(stage.background, d.stage.background),
      lightLeft: color(stage.lightLeft, d.stage.lightLeft),
      lightRight: color(stage.lightRight, d.stage.lightRight),
      brightness: num(stage.brightness, LAYOUT_LIMITS.brightness, d.stage.brightness),
    },
    layout,
  };
}

function deepFreeze<T>(v: T): T {
  if (isObj(v)) {
    for (const child of Object.values(v)) deepFreeze(child);
    Object.freeze(v);
  }
  return v;
}
