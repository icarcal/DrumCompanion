import { DEFAULT_LOOK, parseKitLook, type KitLook } from './kit-look';

/** A built-in look. Ids are stable (stored when a user picks one); names are for display. */
export interface LookPreset {
  id: string;
  name: string;
  look: KitLook;
}

/** Presets are written as partial looks; parseKitLook fills in the rest from the default. */
const preset = (id: string, name: string, partial: unknown): LookPreset => ({ id, name, look: parseKitLook(partial) });

export const BUILT_IN_PRESETS: readonly LookPreset[] = [
  { id: 'classic-red-sparkle', name: 'Classic Red Sparkle', look: parseKitLook(DEFAULT_LOOK) },

  preset('black-chrome', 'Black Chrome', {
    shells: { finish: 'gloss', color: '#121215', color2: '#050506', hoop: 'chrome' },
    shellOverrides: { kick: { hoop: 'shell' } },
    snareShell: 'chrome',
    heads: { type: 'clear', color: '#ece7da' },
    hardware: 'chrome',
    cymbals: { tone: 'dark', tint: '#6b5a3e' },
    kickLogo: {
      show: true, title: 'BLACK', subtitle: 'CHROME', textColor: '#e6e8ec',
      ringColor: '#2a2b30', accentColor: '#c9ced8', headColor: '#0b0b0d', port: true,
    },
    stage: {
      rugColor: '#0e0e10', rugPattern: 'plain', floor: 'dark', background: '#030304',
      lightLeft: '#8fa2ff', lightRight: '#e8ecff', brightness: 1,
    },
  }),

  preset('natural-wood', 'Natural Wood', {
    shells: { finish: 'wood', color: '#9a6634', color2: '#4a2810', hoop: 'chrome' },
    shellOverrides: { kick: { hoop: 'shell' } },
    snareShell: 'match',
    heads: { type: 'coated', color: '#ece7da' },
    hardware: 'gold',
    cymbals: { tone: 'traditional', tint: '#c99a45' },
    kickLogo: {
      show: true, title: 'Drum', subtitle: 'Companion', textColor: '#4a2a12',
      ringColor: '#9a6634', accentColor: '#b8892e', headColor: '#e6dcc4', port: true,
    },
    stage: {
      rugColor: '#3a2618', rugPattern: 'rings', floor: 'wood', background: '#060403',
      lightLeft: '#ffb070', lightRight: '#ffd9a0', brightness: 0.95,
    },
  }),

  preset('white-pearl', 'White Pearl', {
    shells: { finish: 'pearl', color: '#eeebe4', color2: '#bdbccb', hoop: 'chrome' },
    shellOverrides: { kick: { hoop: 'shell' } },
    snareShell: 'chrome',
    heads: { type: 'coated', color: '#ece7da' },
    hardware: 'chrome',
    cymbals: { tone: 'brilliant', tint: '#e0bb6a' },
    kickLogo: {
      show: true, title: 'Drum', subtitle: 'Companion', textColor: '#1c1d24',
      ringColor: '#1c1d24', accentColor: '#9aa0b2', headColor: '#f2efe8', port: true,
    },
    stage: {
      rugColor: '#262a33', rugPattern: 'rings', floor: 'concrete', background: '#07080b',
      lightLeft: '#7fb6ff', lightRight: '#c58cff', brightness: 0.9,
    },
  }),

  preset('blue-sparkle', 'Blue Sparkle', {
    shells: { finish: 'sparkle', color: '#1846b0', color2: '#081a4a', hoop: 'chrome' },
    shellOverrides: { kick: { hoop: 'shell' } },
    snareShell: 'chrome',
    heads: { type: 'coated', color: '#ece7da' },
    hardware: 'chrome',
    cymbals: { tone: 'brilliant', tint: '#e0bb6a' },
    kickLogo: {
      show: true, title: 'Drum', subtitle: 'Companion', textColor: '#e8eefc',
      ringColor: '#1846b0', accentColor: '#c0c8d8', headColor: '#0a0c14', port: true,
    },
    stage: {
      rugColor: '#121a30', rugPattern: 'rings', floor: 'dark', background: '#030407',
      lightLeft: '#3f6bff', lightRight: '#36d1ff', brightness: 1,
    },
  }),

  preset('jazz-vintage', 'Jazz Vintage', {
    shells: { finish: 'satin', color: '#c4a77a', color2: '#7d6440', hoop: 'shell' },
    shellOverrides: {},
    snareShell: 'match',
    heads: { type: 'custom', color: '#e3d6b8' },
    hardware: 'nickel',
    cymbals: { tone: 'dark', tint: '#6b5a3e' },
    kickLogo: {
      show: true, title: 'Jazz', subtitle: 'Vintage Club', textColor: '#3a2414',
      ringColor: '#7a5532', accentColor: '#a8873f', headColor: '#e3d6b8', port: false,
    },
    stage: {
      rugColor: '#2e1a12', rugPattern: 'rings', floor: 'wood', background: '#050302',
      lightLeft: '#ffc48a', lightRight: '#d9895a', brightness: 0.9,
    },
    layout: {
      kick: { scale: 0.85 },
      'tom-high': { y: -0.12, x: 0.03 },
      'tom-mid': { y: -0.12, x: -0.03 },
    },
  }),
];
