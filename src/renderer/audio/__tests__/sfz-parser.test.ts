import { parseSfz } from '../sfz-parser';

describe('parseSfz', () => {
  it('parses a minimal region', () => {
    const [r] = parseSfz('<region> sample=kick.wav lokey=36 hikey=36');
    expect(r).toEqual({
      sample: 'kick.wav', lokey: 36, hikey: 36, lovel: 1, hivel: 127,
      seqLength: 1, seqPosition: 1, group: null, offBy: null, volume: 0,
    });
  });

  it('inherits group opcodes into regions', () => {
    const rs = parseSfz('<group> lokey=38 hikey=38 lovel=10 hivel=60 volume=-3\n<region> sample=a.wav\n<region> sample=b.wav');
    expect(rs).toHaveLength(2);
    for (const r of rs) {
      expect([r.lokey, r.hikey, r.lovel, r.hivel, r.volume]).toEqual([38, 38, 10, 60, -3]);
    }
  });

  it('inherits global opcodes and resets group on a new group', () => {
    const rs = parseSfz('<global> volume=-6\n<group> key=40\n<region> sample=a.wav\n<group> key=41\n<region> sample=b.wav');
    expect(rs.map(r => [r.lokey, r.volume])).toEqual([[40, -6], [41, -6]]);
  });

  it('region overrides group', () => {
    const [r] = parseSfz('<group> lovel=10 hivel=60 key=38\n<region> sample=a.wav lovel=20 key=39');
    expect([r.lovel, r.hivel, r.lokey, r.hikey]).toEqual([20, 60, 39, 39]);
  });

  it('key sets lokey and hikey', () => {
    const [r] = parseSfz('<region> sample=a.wav key=42');
    expect([r.lokey, r.hikey]).toEqual([42, 42]);
  });

  it('note names', () => {
    const rs = parseSfz('<region> sample=a.wav key=c4\n<region> sample=b.wav key=F#2\n<region> sample=c.wav key=eb1\n<region> sample=d.wav lokey=c-1 hikey=db1');
    expect(rs[0].lokey).toBe(60);
    expect(rs[1].lokey).toBe(42);
    expect(rs[2].lokey).toBe(27);
    expect([rs[3].lokey, rs[3].hikey]).toEqual([0, 25]);
  });

  it('default_path prefixes samples', () => {
    const [r] = parseSfz('<control> default_path=Samples/Kit/\n<region> sample=kick.wav');
    expect(r.sample).toBe('Samples/Kit/kick.wav');
  });

  it('sample paths with spaces', () => {
    const [r] = parseSfz('<region> sample=Kick Hard 01.wav lovel=100');
    expect(r.sample).toBe('Kick Hard 01.wav');
    expect(r.lovel).toBe(100);
  });

  it('backslashes normalized', () => {
    const [r] = parseSfz('<control> default_path=Samples\\Kit\\\n<region> sample=Sub\\kick.wav');
    expect(r.sample).toBe('Samples/Kit/Sub/kick.wav');
  });

  it('ignores comments and unknown opcodes', () => {
    const rs = parseSfz('// header\n<region> sample=a.wav // trailing\n  pan=50 ampeg_release=0.3 key=36\n# define\n');
    expect(rs).toHaveLength(1);
    expect(rs[0].sample).toBe('a.wav');
    expect(rs[0].lokey).toBe(36);
  });

  it('seq and choke opcodes', () => {
    const [r] = parseSfz('<region> sample=a.wav seq_length=3 seq_position=2 group=5 off_by=7');
    expect([r.seqLength, r.seqPosition, r.group, r.offBy]).toEqual([3, 2, 5, 7]);
  });

  it('returns [] for empty text', () => {
    expect(parseSfz('')).toEqual([]);
    expect(parseSfz('  \n// only comment\n')).toEqual([]);
  });

  describe('CC conditions', () => {
    it('drops a region whose CC range excludes 0', () => {
      const r = parseSfz('<region> sample=a.wav key=42 locc64=2 hicc64=18');
      expect(r).toHaveLength(0);
    });
    it('keeps a region whose CC range includes 0', () => {
      const r = parseSfz('<region> sample=a.wav key=42 locc64=0 hicc64=10');
      expect(r).toHaveLength(1);
    });
    it('inherits a group-level locc and drops its regions', () => {
      const r = parseSfz('<group> key=42 locc64=2 hicc64=18\n<region> sample=a.wav\n<region> sample=b.wav\n<group> key=42\n<region> sample=c.wav');
      expect(r.map((x) => x.sample)).toEqual(['c.wav']);
    });
  });
});
