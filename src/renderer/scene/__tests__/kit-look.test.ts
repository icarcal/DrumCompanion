import { BUILT_IN_PRESETS } from '../kit-look-presets';
import {
  DEFAULT_LOOK,
  LAYOUT_LIMITS,
  LAYOUT_PIECES,
  parseKitLook,
  resolveShell,
  type KitLook,
} from '../kit-look';

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

describe('DEFAULT_LOOK', () => {
  it('equals parseKitLook(undefined)', () => {
    expect(parseKitLook(undefined)).toEqual(DEFAULT_LOOK);
  });

  it('reproduces the approved look', () => {
    expect(DEFAULT_LOOK.shells).toEqual({ finish: 'sparkle', color: '#6a0f18', color2: '#3d070d', hoop: 'chrome' });
    expect(DEFAULT_LOOK.shellOverrides).toEqual({ kick: { hoop: 'shell' } });
    expect(DEFAULT_LOOK.snareShell).toBe('chrome');
    expect(DEFAULT_LOOK.heads.type).toBe('coated');
    expect(DEFAULT_LOOK.hardware).toBe('chrome');
    expect(DEFAULT_LOOK.cymbals.tone).toBe('traditional');
    expect(DEFAULT_LOOK.kickLogo).toMatchObject({ show: true, title: 'Drum', subtitle: 'Companion', port: true });
    expect(DEFAULT_LOOK.stage).toMatchObject({ rugPattern: 'rings', floor: 'wood', background: '#040406', lightLeft: '#4f5dff', lightRight: '#ff2f5e', brightness: 1 });
    for (const p of LAYOUT_PIECES) expect(DEFAULT_LOOK.layout[p]).toEqual({ visible: true, x: 0, y: 0, z: 0, scale: 1, rotY: 0 });
  });

  it('is not mutated by parsing results', () => {
    const a = parseKitLook(undefined);
    a.shells.color = '#ffffff';
    a.layout.kick.x = 0.5;
    expect(DEFAULT_LOOK.shells.color).toBe('#6a0f18');
    expect(DEFAULT_LOOK.layout.kick.x).toBe(0);
  });
});

describe('parseKitLook', () => {
  it('falls back to the default for non-object input', () => {
    for (const bad of [null, 42, 'x', true, [], () => 1] as unknown[]) expect(parseKitLook(bad)).toEqual(DEFAULT_LOOK);
  });

  it('keeps valid fields and fills missing ones per field', () => {
    const look = parseKitLook({ shells: { color: '#123456' }, hardware: 'gold' });
    expect(look.shells).toEqual({ ...DEFAULT_LOOK.shells, color: '#123456' });
    expect(look.hardware).toBe('gold');
    expect(look.heads).toEqual(DEFAULT_LOOK.heads);
  });

  it('normalizes colors and rejects invalid ones', () => {
    expect(parseKitLook({ shells: { color: '#ABCDEF' } }).shells.color).toBe('#abcdef');
    expect(parseKitLook({ shells: { color: '#abc' } }).shells.color).toBe('#aabbcc');
    for (const bad of ['red', '#12345', '#ggg000', 123, '', 'rgb(1,2,3)', null] as unknown[]) {
      expect(parseKitLook({ shells: { color: bad } }).shells.color).toBe(DEFAULT_LOOK.shells.color);
      expect(parseKitLook({ stage: { background: bad } }).stage.background).toBe(DEFAULT_LOOK.stage.background);
    }
  });

  it('rejects unknown enum values', () => {
    const look = parseKitLook({
      shells: { finish: 'glitter', hoop: 'gold' },
      snareShell: 'brass',
      heads: { type: 'mesh' },
      hardware: 'rainbow',
      cymbals: { tone: 'china' },
      stage: { rugPattern: 'stripes', floor: 'carpet' },
    });
    expect(look.shells.finish).toBe('sparkle');
    expect(look.shells.hoop).toBe('chrome');
    expect(look.snareShell).toBe('chrome');
    expect(look.heads.type).toBe('coated');
    expect(look.hardware).toBe('chrome');
    expect(look.cymbals.tone).toBe('traditional');
    expect(look.stage.rugPattern).toBe('rings');
    expect(look.stage.floor).toBe('wood');
  });

  it('clamps numbers and rejects non-finite ones', () => {
    const look = parseKitLook({
      stage: { brightness: 9 },
      layout: { crash: { x: 5, y: -3, z: -5, scale: 3, rotY: 99, visible: false }, ride: { scale: 0.1, x: Number.NaN, y: 'high' } },
    });
    expect(look.stage.brightness).toBe(LAYOUT_LIMITS.brightness.max);
    expect(look.layout.crash).toEqual({
      visible: false,
      x: LAYOUT_LIMITS.x.max,
      y: LAYOUT_LIMITS.y.min,
      z: LAYOUT_LIMITS.z.min,
      scale: LAYOUT_LIMITS.scale.max,
      rotY: LAYOUT_LIMITS.rotY.max,
    });
    expect(look.layout.ride).toEqual({ ...DEFAULT_LOOK.layout.ride, scale: LAYOUT_LIMITS.scale.min });
    expect(parseKitLook({ stage: { brightness: -1 } }).stage.brightness).toBe(LAYOUT_LIMITS.brightness.min);
    expect(parseKitLook({ stage: { brightness: Infinity } }).stage.brightness).toBe(1);
  });

  it('uses the documented layout limits', () => {
    expect(LAYOUT_LIMITS.x).toEqual({ min: -1, max: 1 });
    expect(LAYOUT_LIMITS.z).toEqual({ min: -1, max: 1 });
    expect(LAYOUT_LIMITS.y).toEqual({ min: -0.4, max: 0.4 });
    expect(LAYOUT_LIMITS.scale).toEqual({ min: 0.8, max: 1.25 });
  });

  it('rejects non-boolean flags', () => {
    const look = parseKitLook({ kickLogo: { show: 'no', port: 0 }, layout: { kick: { visible: 'false' } } });
    expect(look.kickLogo.show).toBe(true);
    expect(look.kickLogo.port).toBe(true);
    expect(look.layout.kick.visible).toBe(true);
  });

  it('limits logo text length and strips control characters', () => {
    const look = parseKitLook({ kickLogo: { title: 'A'.repeat(100), subtitle: 'x\u0000y\nz' } });
    expect(look.kickLogo.title).toHaveLength(24);
    expect(look.kickLogo.subtitle).toBe('xyz');
    expect(parseKitLook({ kickLogo: { title: 5 } }).kickLogo.title).toBe('Drum');
    expect(parseKitLook({ kickLogo: { title: '' } }).kickLogo.title).toBe('');
  });

  it('drops extra fields everywhere', () => {
    const look = parseKitLook({ evil: 1, shells: { color: '#111111', extra: true }, layout: { kick: { foo: 1 }, cowbell: { x: 1 } } }) as unknown as Record<string, unknown>;
    expect(look.evil).toBeUndefined();
    expect((look.shells as Record<string, unknown>).extra).toBeUndefined();
    expect((look.layout as Record<string, unknown>).cowbell).toBeUndefined();
    expect(((look.layout as Record<string, Record<string, unknown>>).kick).foo).toBeUndefined();
  });

  it('accepts stored looks that still have a throne layout and drops it', () => {
    const look = parseKitLook({ layout: { throne: { visible: false, x: 0.3 }, kick: { x: 0.2 } } });
    expect((look.layout as Record<string, unknown>).throne).toBeUndefined();
    expect(Object.keys(look.layout)).toEqual([...LAYOUT_PIECES]);
    expect(look.layout.kick.x).toBe(0.2);
    expect(LAYOUT_PIECES as readonly string[]).not.toContain('throne');
  });

  it('parses per-drum shell overrides, keeping only valid fields of known drums', () => {
    const look = parseKitLook({
      shellOverrides: {
        snare: { finish: 'wood', color: '#00ff00', hoop: 'nope' },
        'tom-low': { color: 'bad' },
        cowbell: { color: '#ffffff' },
        kick: 'x',
      },
    });
    expect(look.shellOverrides).toEqual({ snare: { finish: 'wood', color: '#00ff00' } });
  });

  it('keeps the default kick override when shellOverrides is missing but not when it is given', () => {
    expect(parseKitLook({}).shellOverrides).toEqual({ kick: { hoop: 'shell' } });
    expect(parseKitLook({ shellOverrides: {} }).shellOverrides).toEqual({});
  });

  it('is idempotent', () => {
    const once = parseKitLook({ shells: { finish: 'pearl' }, layout: { crash: { x: 3 } } });
    expect(parseKitLook(clone(once))).toEqual(once);
  });
});

describe('resolveShell', () => {
  it('merges the kit-wide shell with a per-drum override', () => {
    const look: KitLook = parseKitLook({ shells: { finish: 'gloss', color: '#101010' }, shellOverrides: { 'tom-low': { color: '#ff0000' } } });
    expect(resolveShell(look, 'tom-low')).toEqual({ ...look.shells, color: '#ff0000' });
    expect(resolveShell(look, 'tom-high')).toEqual(look.shells);
  });
});

describe('BUILT_IN_PRESETS', () => {
  it('has the six named presets, Classic first and equal to the default', () => {
    expect(BUILT_IN_PRESETS.map((p) => p.name)).toEqual(['Classic Red Sparkle', 'Black Chrome', 'Natural Wood', 'White Pearl', 'Blue Sparkle', 'Jazz Vintage']);
    expect(BUILT_IN_PRESETS[0].look).toEqual(DEFAULT_LOOK);
    expect(new Set(BUILT_IN_PRESETS.map((p) => p.id)).size).toBe(6);
  });

  it.each(BUILT_IN_PRESETS.map((p) => [p.name, p] as const))('%s parses unchanged', (_name, preset) => {
    expect(parseKitLook(clone(preset.look))).toEqual(preset.look);
  });

  it('every preset other than Classic differs in shell look', () => {
    const shells = BUILT_IN_PRESETS.map((p) => JSON.stringify(p.look.shells));
    expect(new Set(shells).size).toBe(6);
  });
});
