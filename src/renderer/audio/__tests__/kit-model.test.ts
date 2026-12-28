import { HIHAT_CHOKE_GROUP, buildKit, soundKeyFor, createRoundRobin, pickSample, KitMapping } from '../kit-model';
import { SfzRegion } from '../sfz-parser';

function region(o: Partial<SfzRegion>): SfzRegion {
  return {
    sample: 's.wav', lokey: 38, hikey: 38, lovel: 1, hivel: 127,
    seqLength: 1, seqPosition: 1, group: null, offBy: null, volume: 0, ...o,
  };
}

const mapping = (sounds: KitMapping['sounds']): KitMapping => ({
  id: 'k', name: 'K', sfz: 'k.sfz', credits: 'c', sounds,
});

describe('kit-model', () => {
  it('builds layers sorted by velocity', () => {
    const kit = buildKit(mapping({ 'snare:head': [38] }), [
      region({ sample: 'hi.wav', lovel: 61, hivel: 127, volume: -2 }),
      region({ sample: 'lo.wav', lovel: 1, hivel: 60 }),
    ]);
    const layers = kit.sounds.get('snare:head')!.layers;
    expect(layers.map((l) => l.samples[0])).toEqual(['lo.wav', 'hi.wav']);
    expect(layers[1].volumeDb).toBe(-2);
  });

  it('groups round robins by seq_position', () => {
    const kit = buildKit(mapping({ 'snare:head': [38] }), [
      region({ sample: 'b.wav', seqLength: 2, seqPosition: 2 }),
      region({ sample: 'a.wav', seqLength: 2, seqPosition: 1 }),
    ]);
    const layers = kit.sounds.get('snare:head')!.layers;
    expect(layers).toHaveLength(1);
    expect(layers[0].samples).toEqual(['a.wav', 'b.wav']);
  });

  it('omits sounds without regions', () => {
    const kit = buildKit(mapping({ 'snare:head': [38], 'kick:head': [36] }), [region({})]);
    expect(kit.sounds.has('kick:head')).toBe(false);
  });

  it('soundKeyFor falls back to head', () => {
    const kit = buildKit(mapping({ 'snare:head': [38] }), [region({})]);
    expect(soundKeyFor(kit, { piece: 'snare', zone: 'rim' })).toBe('snare:head');
    expect(soundKeyFor(kit, { piece: 'snare', zone: 'head' })).toBe('snare:head');
    expect(soundKeyFor(kit, { piece: 'kick', zone: 'head' })).toBeUndefined();
  });

  it('pickSample picks the layer for the velocity', () => {
    const kit = buildKit(mapping({ 'snare:head': [38] }), [
      region({ sample: 'lo.wav', lovel: 1, hivel: 60 }),
      region({ sample: 'hi.wav', lovel: 61, hivel: 127 }),
    ]);
    const rr = createRoundRobin();
    expect(pickSample(kit, 'snare:head', 30, rr)!.path).toBe('lo.wav');
    expect(pickSample(kit, 'snare:head', 100, rr)!.path).toBe('hi.wav');
  });

  it('pickSample cycles round robins', () => {
    const kit = buildKit(mapping({ 'snare:head': [38] }),
      [1, 2, 3].map((p) => region({ sample: `r${p}.wav`, seqLength: 3, seqPosition: p })));
    const rr = createRoundRobin();
    const paths = [0, 1, 2, 3].map(() => pickSample(kit, 'snare:head', 80, rr)!.path);
    expect(new Set(paths.slice(0, 3)).size).toBe(3);
    expect(paths[3]).toBe(paths[0]);
  });

  it('velocity 1 and 127 pick the edge layers', () => {
    const kit = buildKit(mapping({ 'snare:head': [38] }), [
      region({ sample: 'lo.wav', lovel: 1, hivel: 60 }),
      region({ sample: 'hi.wav', lovel: 61, hivel: 127 }),
    ]);
    const rr = createRoundRobin();
    expect(pickSample(kit, 'snare:head', 1, rr)!.path).toBe('lo.wav');
    expect(pickSample(kit, 'snare:head', 127, rr)!.path).toBe('hi.wav');
    expect(pickSample(kit, 'snare:head', 0, rr)!.path).toBe('lo.wav');
    expect(pickSample(kit, 'snare:head', 200, rr)!.path).toBe('hi.wav');
  });

  it('velocity in a gap picks nearest layer', () => {
    const kit = buildKit(mapping({ 'snare:head': [38] }), [
      region({ sample: 'lo.wav', lovel: 1, hivel: 40 }),
      region({ sample: 'hi.wav', lovel: 60, hivel: 127 }),
    ]);
    const rr = createRoundRobin();
    expect(pickSample(kit, 'snare:head', 50, rr)).toBeDefined();
    expect(pickSample(kit, 'snare:head', 45, rr)!.path).toBe('lo.wav');
    expect(pickSample(kit, 'snare:head', 55, rr)!.path).toBe('hi.wav');
  });

  it('pickSample returns undefined for unknown sound', () => {
    const kit = buildKit(mapping({}), []);
    expect(pickSample(kit, 'snare:head', 50, createRoundRobin())).toBeUndefined();
  });

  it('choke group carried from SFZ', () => {
    const kit = buildKit(mapping({ 'crash:head': [49] }), [
      region({ lokey: 49, hikey: 49, group: 1, offBy: 2 }),
    ]);
    const s = kit.sounds.get('crash:head')!;
    expect(s.chokeGroup).toBe(1);
    expect(s.chokedBy).toBe(2);
  });

  it.each([
    ['has no choke rules', null, null],
    ['makes every hi-hat sound cut the others', 1, 1],
  ])('closed and pedal hi-hat stop only the open one when the SFZ %s', (_name, group, offBy) => {
    const kit = buildKit(
      mapping({ 'hihat-closed:head': [42], 'hihat-pedal:head': [44], 'hihat-open:head': [46], 'hihat-open:edge': [46] }),
      [42, 44, 46].map((k) => region({ lokey: k, hikey: k, group, offBy })),
    );
    const rules = (key: 'hihat-closed:head' | 'hihat-pedal:head' | 'hihat-open:head' | 'hihat-open:edge') => {
      const s = kit.sounds.get(key)!;
      return [s.chokeGroup, s.chokedBy];
    };
    expect(rules('hihat-closed:head')).toEqual([HIHAT_CHOKE_GROUP, null]);
    expect(rules('hihat-pedal:head')).toEqual([HIHAT_CHOKE_GROUP, null]);
    expect(rules('hihat-open:head')).toEqual([null, HIHAT_CHOKE_GROUP]);
    expect(rules('hihat-open:edge')).toEqual([null, HIHAT_CHOKE_GROUP]);
  });

  it('samplePaths unique', () => {
    const kit = buildKit(mapping({ 'snare:head': [38], 'snare:rim': [39] }), [
      region({ sample: 'x.wav', lokey: 38, hikey: 39 }),
    ]);
    expect(kit.samplePaths).toEqual(['x.wav']);
  });
});
