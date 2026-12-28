import { HIHAT_CHOKE_GROUP, buildKit, createRoundRobin } from '../kit-model';
import { parseSfz } from '../sfz-parser';
import { fetchKitDefinition, planHit, velocityToGain } from '../sampler';

const SFZ = `
<region> sample=snare/1.wav lokey=38 hikey=38 lovel=1 hivel=127 volume=-6
<region> sample=hat/open.wav lokey=46 hikey=46 group=2 off_by=1
<region> sample=hat/closed.wav lokey=42 hikey=42 group=1
`;
const MAPPING = {
  id: 'k',
  name: 'K',
  sfz: 'my kit/k.sfz',
  credits: 'c',
  sounds: { 'snare:head': [38], 'hihat-open:head': [46], 'hihat-closed:head': [42] },
};

describe('planHit', () => {
  const kit = buildKit(MAPPING, parseSfz(SFZ));

  it('picks the sample and combines velocity, SFZ volume and piece volume into one gain', () => {
    const plan = planHit(kit, { piece: 'snare', zone: 'head' }, 100, createRoundRobin(), 0.5)!;
    expect(plan.key).toBe('snare:head');
    expect(plan.path).toBe('snare/1.wav');
    expect(plan.gain).toBeCloseTo(velocityToGain(100) * Math.pow(10, -6 / 20) * 0.5, 9);
    expect(plan.chokeGroup).toBeNull();
    expect(plan.chokedBy).toBeNull();
  });

  it('carries the hi-hat choke rules', () => {
    const open = planHit(kit, { piece: 'hihat-open', zone: 'head' }, 100, createRoundRobin(), 1)!;
    const closed = planHit(kit, { piece: 'hihat-closed', zone: 'head' }, 100, createRoundRobin(), 1)!;
    expect(open.chokedBy).toBe(HIHAT_CHOKE_GROUP);
    expect(closed.chokeGroup).toBe(HIHAT_CHOKE_GROUP);
  });

  it('returns undefined for a piece the kit does not have', () => {
    expect(planHit(kit, { piece: 'kick', zone: 'head' }, 100, createRoundRobin(), 1)).toBeUndefined();
  });
});

describe('fetchKitDefinition', () => {
  it('reads the mapping and SFZ over kit:// and builds encoded sample URLs', async () => {
    const urls: string[] = [];
    const fetchFn = (async (url: string) => {
      urls.push(url);
      const b = url.endsWith('.json') ? JSON.stringify(MAPPING) : SFZ;
      return { ok: true, json: async () => JSON.parse(b), text: async () => b };
    }) as unknown as typeof fetch;
    const { kit, sampleUrl } = await fetchKitDefinition(fetchFn, 'k');
    expect(urls).toEqual(['kit://k/drumcompanion.json', 'kit://k/my%20kit/k.sfz']);
    expect(kit.samplePaths).toEqual(['snare/1.wav', 'hat/open.wav', 'hat/closed.wav']);
    expect(sampleUrl('a b\\c#1.wav')).toBe('kit://k/my%20kit/a%20b/c%231.wav');
  });

  it('fails clearly when the mapping is missing', async () => {
    const fetchFn = (async () => ({ ok: false })) as unknown as typeof fetch;
    await expect(fetchKitDefinition(fetchFn, 'k')).rejects.toThrow('Failed to load kit mapping: k');
  });
});
