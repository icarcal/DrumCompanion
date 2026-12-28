import { DrumPieceId } from '../drums/drum-types';
import { PadHit, PadZone } from '../pads/pad-types';
import { SfzRegion } from './sfz-parser';

// Outside the numbers SFZ files use, so no other sound joins the hi-hat's choke by accident.
export const HIHAT_CHOKE_GROUP = 1000;

export type SoundKey = `${DrumPieceId}:${PadZone}`;

export interface KitMapping {
  id: string;
  name: string;
  sfz: string;
  credits: string;
  sounds: Partial<Record<SoundKey, number[]>>;
}

export interface Layer {
  lovel: number;
  hivel: number;
  samples: string[];
  volumeDb: number;
}

export interface KitSound {
  layers: Layer[];
  chokeGroup: number | null;
  chokedBy: number | null;
}

export interface KitDefinition {
  id: string;
  name: string;
  credits: string;
  sounds: Map<SoundKey, KitSound>;
  samplePaths: string[];
}

function firstNonNull(values: (number | null)[]): number | null {
  return values.find((v) => v !== null) ?? null;
}

// Kits disagree on hi-hat chokes: some have none, others make each hit cut the one before.
// So the app sets them: closing the hi-hat stops the open sound, and nothing else is cut.
function chokeRules(key: SoundKey, regions: SfzRegion[]): Pick<KitSound, 'chokeGroup' | 'chokedBy'> {
  switch (key.split(':')[0]) {
    case 'hihat-closed':
    case 'hihat-pedal':
      return { chokeGroup: HIHAT_CHOKE_GROUP, chokedBy: null };
    case 'hihat-open':
      return { chokeGroup: null, chokedBy: HIHAT_CHOKE_GROUP };
    default:
      return {
        chokeGroup: firstNonNull(regions.map((r) => r.group)),
        chokedBy: firstNonNull(regions.map((r) => r.offBy)),
      };
  }
}

function buildSound(key: SoundKey, regions: SfzRegion[]): KitSound {
  const byRange = new Map<string, SfzRegion[]>();
  for (const r of regions) {
    const k = `${r.lovel}-${r.hivel}`;
    byRange.set(k, [...(byRange.get(k) ?? []), r]);
  }
  const layers: Layer[] = [...byRange.values()].map((rs) => {
    const sorted = [...rs].sort((a, b) => a.seqPosition - b.seqPosition);
    return {
      lovel: sorted[0].lovel,
      hivel: sorted[0].hivel,
      samples: sorted.map((r) => r.sample),
      volumeDb: sorted[0].volume,
    };
  });
  layers.sort((a, b) => a.lovel - b.lovel || a.hivel - b.hivel);
  return {
    layers,
    ...chokeRules(key, regions),
  };
}

export function buildKit(mapping: KitMapping, regions: SfzRegion[]): KitDefinition {
  const sounds = new Map<SoundKey, KitSound>();
  const paths = new Set<string>();
  for (const [key, midiKeys] of Object.entries(mapping.sounds) as [SoundKey, number[]][]) {
    const matched = regions.filter((r) => midiKeys.some((k) => k >= r.lokey && k <= r.hikey));
    if (matched.length === 0) continue;
    const sound = buildSound(key, matched);
    sounds.set(key, sound);
    sound.layers.forEach((l) => l.samples.forEach((s) => paths.add(s)));
  }
  return {
    id: mapping.id,
    name: mapping.name,
    credits: mapping.credits,
    sounds,
    samplePaths: [...paths],
  };
}

export function soundKeyFor(kit: KitDefinition, hit: PadHit): SoundKey | undefined {
  const exact: SoundKey = `${hit.piece}:${hit.zone}`;
  if (kit.sounds.has(exact)) return exact;
  const head: SoundKey = `${hit.piece}:head`;
  return kit.sounds.has(head) ? head : undefined;
}

export interface RoundRobin {
  next(key: SoundKey, layerIndex: number, count: number): number;
}

export function createRoundRobin(): RoundRobin {
  const counters = new Map<string, number>();
  return {
    next(key, layerIndex, count) {
      const id = `${key}#${layerIndex}`;
      const n = counters.get(id) ?? 0;
      counters.set(id, n + 1);
      return n % count;
    },
  };
}

function layerIndexFor(layers: Layer[], velocity: number): number {
  const exact = layers.findIndex((l) => velocity >= l.lovel && velocity <= l.hivel);
  if (exact >= 0) return exact;
  let best = 0;
  let bestDist = Infinity;
  layers.forEach((l, i) => {
    const dist = velocity < l.lovel ? l.lovel - velocity : velocity - l.hivel;
    if (dist < bestDist) {
      best = i;
      bestDist = dist;
    }
  });
  return best;
}

export function pickSample(
  kit: KitDefinition,
  key: SoundKey,
  velocity: number,
  rr: RoundRobin,
): { path: string; volumeDb: number } | undefined {
  const sound = kit.sounds.get(key);
  if (!sound || sound.layers.length === 0) return undefined;
  const v = Math.min(127, Math.max(1, Math.round(velocity)));
  const index = layerIndexFor(sound.layers, v);
  const layer = sound.layers[index];
  const path = layer.samples[rr.next(key, index, layer.samples.length)];
  return { path, volumeDb: layer.volumeDb };
}
