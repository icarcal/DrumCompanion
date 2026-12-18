/**
 * The kit's look as one JSON-serializable object, its default (the approved look),
 * and `parseKitLook`, which validates and clamps stored or imported looks field by field.
 * Pure: no three.js, so it can be unit tested and shared with the UI.
 */

export type ShellFinish = 'sparkle' | 'gloss' | 'satin' | 'wood' | 'pearl';
export type HoopStyle = 'chrome' | 'shell';
export type HeadType = 'coated' | 'clear' | 'black' | 'custom';
export type HardwareFinish = 'chrome' | 'black' | 'gold' | 'nickel';
export type CymbalTone = 'traditional' | 'brilliant' | 'dark' | 'custom';
export type RugPattern = 'rings' | 'plain' | 'none';
export type FloorType = 'wood' | 'dark' | 'concrete';
export type SnareShell = 'chrome' | 'match';

/** Drums that have a shell (and so a shell override). */
export type ShellDrum = 'kick' | 'snare' | 'tom-high' | 'tom-mid' | 'tom-low';
/** Every piece that can be moved, scaled, spun or hidden. Same ids as VisualPiece. Stored looks may still have a `throne` key: parseKitLook drops it. */
export type LayoutPiece = 'kick' | 'snare' | 'hihat' | 'tom-high' | 'tom-mid' | 'tom-low' | 'crash' | 'ride';

export interface ShellLook {
  finish: ShellFinish;
  /** Main color. */
  color: string;
  /** Second color: wood grain lines, pearl swirls; sparkle/gloss/satin use it for the darker edge shading. */
  color2: string;
  /** chrome = hoops follow the hardware finish; shell = hoops painted like the shell (wood hoops). */
  hoop: HoopStyle;
}

export interface PieceLayout {
  visible: boolean;
  /** Offsets in metres from the piece's default spot (x right, y up, z toward the camera). */
  x: number;
  y: number;
  z: number;
  scale: number;
  /** Spin around the piece's vertical axis, radians. */
  rotY: number;
}

export interface KitLook {
  version: 1;
  /** Kit-wide shell look. */
  shells: ShellLook;
  /** Per-drum partial overrides merged over `shells` (see resolveShell). The snare's applies when snareShell is 'match'. */
  shellOverrides: Partial<Record<ShellDrum, Partial<ShellLook>>>;
  snareShell: SnareShell;
  heads: { type: HeadType; /** Used by 'custom'. */ color: string };
  /** Stands, lugs, claws and hoops whose style is 'chrome'. */
  hardware: HardwareFinish;
  cymbals: { tone: CymbalTone; /** Used by 'custom'. */ tint: string };
  kickLogo: {
    /** false = plain front head (headColor only). */
    show: boolean;
    title: string;
    subtitle: string;
    textColor: string;
    /** The wide ring around the logo. */
    ringColor: string;
    /** The thin inner ring. */
    accentColor: string;
    /** The front head itself. */
    headColor: string;
    port: boolean;
  };
  stage: {
    rugColor: string;
    rugPattern: RugPattern;
    floor: FloorType;
    background: string;
    /** Side (rim) light colors, screen left and right. */
    lightLeft: string;
    lightRight: string;
    /** Multiplier on the stage lights, capped so heads do not blow out. */
    brightness: number;
  };
  layout: Record<LayoutPiece, PieceLayout>;
}

export const SHELL_FINISHES: readonly ShellFinish[] = ['sparkle', 'gloss', 'satin', 'wood', 'pearl'];
export const HOOP_STYLES: readonly HoopStyle[] = ['chrome', 'shell'];
export const HEAD_TYPES: readonly HeadType[] = ['coated', 'clear', 'black', 'custom'];
export const HARDWARE_FINISHES: readonly HardwareFinish[] = ['chrome', 'black', 'gold', 'nickel'];
export const CYMBAL_TONES: readonly CymbalTone[] = ['traditional', 'brilliant', 'dark', 'custom'];
export const RUG_PATTERNS: readonly RugPattern[] = ['rings', 'plain', 'none'];
export const FLOOR_TYPES: readonly FloorType[] = ['wood', 'dark', 'concrete'];
export const SNARE_SHELLS: readonly SnareShell[] = ['chrome', 'match'];
export const SHELL_DRUMS: readonly ShellDrum[] = ['kick', 'snare', 'tom-high', 'tom-mid', 'tom-low'];
export const LAYOUT_PIECES: readonly LayoutPiece[] = ['kick', 'snare', 'hihat', 'tom-high', 'tom-mid', 'tom-low', 'crash', 'ride'];

/**
 * Clamps. x/z: ±1 m keeps every piece on the rug and in frame; y: ±0.4 m keeps stands on the floor
 * plausibly (and cymbals under the top of the view); scale 0.8–1.25 per the spec; rotY a full turn;
 * brightness 0.5–1.2 (above ~1.2 the coated heads start to clip under the key light).
 */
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
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

const restLayout = (): PieceLayout => ({ visible: true, x: 0, y: 0, z: 0, scale: 1, rotY: 0 });

function defaultLook(): KitLook {
  const layout = {} as Record<LayoutPiece, PieceLayout>;
  for (const p of LAYOUT_PIECES) layout[p] = restLayout();
  return {
    version: 1,
    shells: { finish: 'sparkle', color: '#6a0f18', color2: '#3d070d', hoop: 'chrome' },
    // The approved look has painted wood hoops on the kick and chrome hoops elsewhere.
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

/** The approved look. Frozen deeply; use parseKitLook(undefined) for a mutable copy. */
export const DEFAULT_LOOK: KitLook = deepFreeze(defaultLook());

/** The shell look for one drum: kit-wide shell merged with that drum's override. */
export function resolveShell(look: KitLook, drum: ShellDrum): ShellLook {
  return { ...look.shells, ...look.shellOverrides[drum] };
}

// ---------------------------------------------------------------- parsing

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

function num(v: unknown, lim: { min: number; max: number }, fallback: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.min(lim.max, Math.max(lim.min, v));
}

const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);

function text(v: unknown, max: number, fallback: string): string {
  if (typeof v !== 'string') return fallback;
  // eslint-disable-next-line no-control-regex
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

/** Keeps only the valid fields of an override; an override with none left is dropped. */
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

/**
 * Validates and clamps a stored or imported look. Every field that is missing, of the wrong type,
 * out of range or an unknown option falls back to (or is clamped toward) the default for that field;
 * unknown fields are dropped. Never throws.
 */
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
