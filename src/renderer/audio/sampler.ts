/**
 * Sampler logic shared by both audio engines (Web Audio and the native sidecar):
 * kit loading over kit://, sample choice, gain and the voice/choke constants.
 */
import { clamp } from '../../shared/parse';
import { PadHit } from '../pads/pad-types';
import { parseSfz } from './sfz-parser';
import { KitDefinition, KitMapping, RoundRobin, SoundKey, buildKit, pickSample, soundKeyFor } from './kit-model';

/** Live voices per sound before the oldest one is faded out. */
export const MAX_VOICES_PER_SOUND = 8;
/** Fade for stolen and choked voices. */
export const VOICE_FADE_S = 0.03;

export function velocityToGain(velocity: number): number {
  return clamp(Math.pow(velocity / 127, 1.6), 0, 1);
}

const seg = (path: string) => path.split('/').map(encodeURIComponent).join('/');

export interface FetchedKit {
  kit: KitDefinition;
  /** kit:// URL for a sample path from the SFZ (relative to the SFZ file). */
  sampleUrl(path: string): string;
}

/** Reads drumcompanion.json and the SFZ over kit:// and builds the kit. */
export async function fetchKitDefinition(fetchFn: typeof fetch, kitId: string): Promise<FetchedKit> {
  const base = `kit://${kitId}`;
  const mappingRes = await fetchFn(`${base}/drumcompanion.json`);
  if (!mappingRes.ok) throw new Error(`Failed to load kit mapping: ${kitId}`);
  const mapping = (await mappingRes.json()) as KitMapping;
  const sfzRes = await fetchFn(`${base}/${seg(mapping.sfz)}`);
  if (!sfzRes.ok) throw new Error(`Failed to load SFZ: ${mapping.sfz}`);
  const kit = buildKit(mapping, parseSfz(await sfzRes.text()));
  const slash = mapping.sfz.lastIndexOf('/');
  const dir = slash >= 0 ? `${seg(mapping.sfz.slice(0, slash))}/` : '';
  return { kit, sampleUrl: (path) => `${base}/${dir}${seg(path.replace(/\\/g, '/'))}` };
}

export interface PlannedHit {
  key: SoundKey;
  path: string;
  /** Linear gain: velocity curve × SFZ region volume × piece volume. */
  gain: number;
  /** Playing this sound chokes voices whose chokedBy equals this group. */
  chokeGroup: number | null;
  /** The group that chokes this sound's voices. */
  chokedBy: number | null;
}

/** Resolves a hit to the sample to play and its gain; advances the round robin. */
export function planHit(
  kit: KitDefinition,
  hit: PadHit,
  velocity: number,
  rr: RoundRobin,
  pieceVolume: number,
): PlannedHit | undefined {
  const key = soundKeyFor(kit, hit);
  if (!key) return undefined;
  const picked = pickSample(kit, key, velocity, rr);
  if (!picked) return undefined;
  const sound = kit.sounds.get(key)!;
  return {
    key,
    path: picked.path,
    gain: velocityToGain(velocity) * Math.pow(10, picked.volumeDb / 20) * pieceVolume,
    chokeGroup: sound.chokeGroup,
    chokedBy: sound.chokedBy,
  };
}
