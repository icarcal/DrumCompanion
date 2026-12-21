import { clamp } from '../../shared/parse';
import { PadHit } from '../pads/pad-types';
import { parseSfz } from './sfz-parser';
import { KitDefinition, KitMapping, RoundRobin, SoundKey, buildKit, pickSample, soundKeyFor } from './kit-model';
import { t } from '../i18n/i18n';

export const MAX_VOICES_PER_SOUND = 8;
export const VOICE_FADE_S = 0.03;

export function velocityToGain(velocity: number): number {
  return clamp(Math.pow(velocity / 127, 1.6), 0, 1);
}

const seg = (path: string) => path.split('/').map(encodeURIComponent).join('/');

export interface FetchedKit {
  kit: KitDefinition;
  sampleUrl(path: string): string;
}

export async function fetchKitDefinition(fetchFn: typeof fetch, kitId: string): Promise<FetchedKit> {
  const base = `kit://${kitId}`;
  const mappingRes = await fetchFn(`${base}/drumcompanion.json`);
  if (!mappingRes.ok) throw new Error(t('Failed to load kit mapping: {kit}', { kit: kitId }));
  const mapping = (await mappingRes.json()) as KitMapping;
  const sfzRes = await fetchFn(`${base}/${seg(mapping.sfz)}`);
  if (!sfzRes.ok) throw new Error(t('Failed to load SFZ: {file}', { file: mapping.sfz }));
  const kit = buildKit(mapping, parseSfz(await sfzRes.text()));
  const slash = mapping.sfz.lastIndexOf('/');
  const dir = slash >= 0 ? `${seg(mapping.sfz.slice(0, slash))}/` : '';
  return { kit, sampleUrl: (path) => `${base}/${dir}${seg(path.replace(/\\/g, '/'))}` };
}

export interface PlannedHit {
  key: SoundKey;
  path: string;
  gain: number;
  chokeGroup: number | null;
  chokedBy: number | null;
}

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
