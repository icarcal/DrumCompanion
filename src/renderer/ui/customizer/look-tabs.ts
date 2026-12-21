import {
  CYMBAL_TONES,
  DEFAULT_LOOK,
  FLOOR_TYPES,
  HARDWARE_FINISHES,
  HEAD_TYPES,
  HOOP_STYLES,
  LAYOUT_LIMITS,
  LOGO_SUBTITLE_MAX,
  LOGO_TITLE_MAX,
  RUG_PATTERNS,
  SHELL_DRUMS,
  SHELL_FINISHES,
  SNARE_SHELLS,
  resolveShell,
  type CymbalTone,
  type FloorType,
  type HardwareFinish,
  type HeadType,
  type HoopStyle,
  type KitLook,
  type LayoutPiece,
  type RugPattern,
  type ShellDrum,
  type ShellFinish,
  type ShellLook,
  type SnareShell,
} from '../../scene/kit-look';
import { colorField, section, segmented, slider, textField, toggle, type Ctx } from './controls';
import { button, el } from '../dom';

export const PIECE_NAMES: Record<LayoutPiece, string> = {
  kick: 'Kick',
  snare: 'Snare',
  hihat: 'Hi-hat',
  'tom-high': 'High tom',
  'tom-mid': 'Mid tom',
  'tom-low': 'Floor tom',
  crash: 'Crash',
  ride: 'Ride',
};

const FINISH_NAMES: Record<ShellFinish, string> = { sparkle: 'Sparkle', gloss: 'Gloss', satin: 'Satin', wood: 'Wood', pearl: 'Pearl' };
const HOOP_NAMES: Record<HoopStyle, string> = { chrome: 'Chrome', shell: 'Shell color' };
const SNARE_NAMES: Record<SnareShell, string> = { chrome: 'Chrome', match: 'Match kit' };
const HEAD_NAMES: Record<HeadType, string> = { coated: 'Coated', clear: 'Clear', black: 'Black', custom: 'Custom' };
const CYMBAL_NAMES: Record<CymbalTone, string> = { traditional: 'Traditional', brilliant: 'Brilliant', dark: 'Dark', custom: 'Custom' };
const HARDWARE_NAMES: Record<HardwareFinish, string> = { chrome: 'Chrome', black: 'Black', gold: 'Gold', nickel: 'Brushed nickel' };
const RUG_NAMES: Record<RugPattern, string> = { rings: 'Rings', plain: 'Plain', none: 'None' };
const FLOOR_NAMES: Record<FloorType, string> = { wood: 'Wood', dark: 'Dark', concrete: 'Concrete' };

// ------------------------------------------------------------------ per-drum overrides

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? {}) === JSON.stringify(b ?? {});

/** True when the drum's override differs from the default one (the default kick already has painted hoops). */
export function hasCustomShell(look: KitLook, drum: ShellDrum): boolean {
  return !sameJson(look.shellOverrides[drum], DEFAULT_LOOK.shellOverrides[drum]);
}

/** On: the drum gets its own full shell, starting from what it shows now. Off: back to the default override. */
export function setCustomShell(look: KitLook, drum: ShellDrum, on: boolean): void {
  if (on) {
    look.shellOverrides[drum] = resolveShell(look, drum);
    return;
  }
  const def = DEFAULT_LOOK.shellOverrides[drum];
  if (def) look.shellOverrides[drum] = { ...def };
  else delete look.shellOverrides[drum];
}

function setShellField<K extends keyof ShellLook>(look: KitLook, drum: ShellDrum, key: K, value: ShellLook[K]): void {
  const ov = (look.shellOverrides[drum] ??= {});
  ov[key] = value;
}

function shellControls(ctx: Ctx, prefix: string, get: (l: KitLook) => ShellLook, set: <K extends keyof ShellLook>(l: KitLook, k: K, v: ShellLook[K]) => void): HTMLElement[] {
  return [
    segmented(ctx, 'Finish', `${prefix}.finish`, SHELL_FINISHES, FINISH_NAMES, (l) => get(l).finish, (l, v) => set(l, 'finish', v)),
    colorField(ctx, 'Color', `${prefix}.color`, (l) => get(l).color, (l, v) => set(l, 'color', v)),
    colorField(ctx, 'Second color', `${prefix}.color2`, (l) => get(l).color2, (l, v) => set(l, 'color2', v)),
    segmented(ctx, 'Hoops', `${prefix}.hoop`, HOOP_STYLES, HOOP_NAMES, (l) => get(l).hoop, (l, v) => set(l, 'hoop', v)),
  ];
}

function drumCard(ctx: Ctx, drum: ShellDrum, selected: boolean): HTMLElement {
  const card = el('div', 'kc-drum-card');
  card.dataset.drum = drum;
  card.classList.toggle('selected', selected);
  const head = el('div', 'kc-drum-head');
  const name = el('span', 'kc-drum-name', PIECE_NAMES[drum]);
  const dot = el('span', 'kc-drum-dot');
  name.prepend(dot);
  const mode = el('div', 'kc-seg kc-seg-small');
  const kit = button('kc-seg-btn', 'Use kit finish', () => ctx.edit((l) => setCustomShell(l, drum, false), true));
  kit.dataset.value = 'kit';
  const custom = button('kc-seg-btn', 'Custom', () => ctx.edit((l) => setCustomShell(l, drum, true), true));
  custom.dataset.value = 'custom';
  mode.append(kit, custom);
  head.append(name, mode);
  card.appendChild(head);

  const body = el('div', 'kc-drum-body');
  if (drum === 'snare') body.appendChild(el('p', 'kc-hint', 'Shown when the snare shell is set to "Match kit".'));
  body.append(...shellControls(ctx, `override.${drum}`, (l) => resolveShell(l, drum), (l, k, v) => setShellField(l, drum, k, v)));
  card.appendChild(body);

  ctx.sync((l) => {
    const on = hasCustomShell(l, drum);
    kit.classList.toggle('on', !on);
    custom.classList.toggle('on', on);
    body.hidden = !on;
    dot.style.background = resolveShell(l, drum).color;
  });
  return card;
}

// ------------------------------------------------------------------ tabs

export function drumsTab(ctx: Ctx, selected: LayoutPiece | null): HTMLElement {
  const root = el('div', 'kc-tab-body');
  const kit = section('Kit finish', 'Applies to every drum that uses the kit finish.');
  kit.append(...shellControls(ctx, 'shells', (l) => l.shells, (l, k, v) => (l.shells[k] = v)));
  const snare = section('Snare shell');
  snare.appendChild(segmented(ctx, 'Shell', 'snareShell', SNARE_SHELLS, SNARE_NAMES, (l) => l.snareShell, (l, v) => (l.snareShell = v)));
  const per = section('Per drum', 'Give one drum its own finish. Tip: click a drum in the 3D view.');
  for (const drum of SHELL_DRUMS) per.appendChild(drumCard(ctx, drum, drum === selected));
  root.append(kit, snare, per);
  return root;
}

export function headsTab(ctx: Ctx): HTMLElement {
  const root = el('div', 'kc-tab-body');
  const heads = section('Drum heads');
  heads.append(
    segmented(ctx, 'Type', 'heads.type', HEAD_TYPES, HEAD_NAMES, (l) => l.heads.type, (l, v) => (l.heads.type = v)),
    colorField(ctx, 'Custom color', 'heads.color', (l) => l.heads.color, (l, v) => {
      l.heads.color = v;
      l.heads.type = 'custom';
    }),
  );
  const cym = section('Cymbals');
  cym.append(
    segmented(ctx, 'Tone', 'cymbals.tone', CYMBAL_TONES, CYMBAL_NAMES, (l) => l.cymbals.tone, (l, v) => (l.cymbals.tone = v)),
    colorField(ctx, 'Custom tint', 'cymbals.tint', (l) => l.cymbals.tint, (l, v) => {
      l.cymbals.tint = v;
      l.cymbals.tone = 'custom';
    }),
  );
  root.append(heads, cym);
  return root;
}

export function hardwareTab(ctx: Ctx): HTMLElement {
  const root = el('div', 'kc-tab-body');
  const s = section('Hardware finish', 'Stands, lugs, claws, and hoops set to chrome.');
  const grid = el('div', 'kc-hw-grid');
  grid.dataset.field = 'hardware';
  const cards = HARDWARE_FINISHES.map((h) => {
    const b = button('kc-hw-card', '', () => ctx.edit((l) => (l.hardware = h), true));
    b.dataset.value = h;
    b.append(el('span', `kc-hw-swatch kc-hw-${h}`), el('span', 'kc-hw-name', HARDWARE_NAMES[h]));
    grid.appendChild(b);
    return b;
  });
  ctx.sync((l) => cards.forEach((c) => c.classList.toggle('on', c.dataset.value === l.hardware)));
  s.appendChild(grid);
  root.appendChild(s);
  return root;
}

export function logoTab(ctx: Ctx): HTMLElement {
  const root = el('div', 'kc-tab-body');
  const logo = section('Kick front head');
  logo.append(
    toggle(ctx, 'Show logo', 'kickLogo.show', (l) => l.kickLogo.show, (l, v) => (l.kickLogo.show = v)),
    textField(ctx, 'Title', 'kickLogo.title', LOGO_TITLE_MAX, (l) => l.kickLogo.title, (l, v) => (l.kickLogo.title = v)),
    textField(ctx, 'Subtitle', 'kickLogo.subtitle', LOGO_SUBTITLE_MAX, (l) => l.kickLogo.subtitle, (l, v) => (l.kickLogo.subtitle = v)),
  );
  const colors = section('Colors');
  colors.append(
    colorField(ctx, 'Text', 'kickLogo.textColor', (l) => l.kickLogo.textColor, (l, v) => (l.kickLogo.textColor = v)),
    colorField(ctx, 'Ring', 'kickLogo.ringColor', (l) => l.kickLogo.ringColor, (l, v) => (l.kickLogo.ringColor = v)),
    colorField(ctx, 'Accent ring', 'kickLogo.accentColor', (l) => l.kickLogo.accentColor, (l, v) => (l.kickLogo.accentColor = v)),
    colorField(ctx, 'Head', 'kickLogo.headColor', (l) => l.kickLogo.headColor, (l, v) => (l.kickLogo.headColor = v)),
  );
  const port = section('Port hole');
  port.appendChild(toggle(ctx, 'Port hole', 'kickLogo.port', (l) => l.kickLogo.port, (l, v) => (l.kickLogo.port = v)));
  root.append(logo, colors, port);
  return root;
}

export function stageTab(ctx: Ctx): HTMLElement {
  const root = el('div', 'kc-tab-body');
  const rug = section('Rug & floor', 'Darker rug colors look most natural.');
  rug.append(
    segmented(ctx, 'Rug', 'stage.rugPattern', RUG_PATTERNS, RUG_NAMES, (l) => l.stage.rugPattern, (l, v) => (l.stage.rugPattern = v)),
    colorField(ctx, 'Rug color', 'stage.rugColor', (l) => l.stage.rugColor, (l, v) => (l.stage.rugColor = v)),
    segmented(ctx, 'Floor', 'stage.floor', FLOOR_TYPES, FLOOR_NAMES, (l) => l.stage.floor, (l, v) => (l.stage.floor = v)),
    colorField(ctx, 'Background', 'stage.background', (l) => l.stage.background, (l, v) => (l.stage.background = v)),
  );
  const lights = section('Lights');
  const b = LAYOUT_LIMITS.brightness;
  lights.append(
    colorField(ctx, 'Left light', 'stage.lightLeft', (l) => l.stage.lightLeft, (l, v) => (l.stage.lightLeft = v)),
    colorField(ctx, 'Right light', 'stage.lightRight', (l) => l.stage.lightRight, (l, v) => (l.stage.lightRight = v)),
    slider(ctx, 'Brightness', 'stage.brightness', { min: b.min, max: b.max, step: 0.01, format: (v) => `${Math.round(v * 100)}%` }, (l) => l.stage.brightness, (l, v) => (l.stage.brightness = v)),
  );
  root.append(rug, lights);
  return root;
}
