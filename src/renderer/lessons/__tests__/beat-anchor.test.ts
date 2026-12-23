import { BeatAnchor } from '../beat-anchor';

describe('BeatAnchor', () => {
  it('beat 0 comes from the first poll', () => {
    const a = new BeatAnchor(1000, 500);
    a.add(1700, 1710, { barBeat: 1, msSinceBeat: 155 });
    expect(a.beatTime(0)).toBe(1050);
    expect(a.beatTime(4.5)).toBe(3300);
  });

  it('a shorter round trip replaces the estimate; a longer one does not', () => {
    const a = new BeatAnchor(1000, 500);
    a.add(1700, 1710, { barBeat: 1, msSinceBeat: 155 });
    a.add(2000, 2002, { barBeat: 1, msSinceBeat: 445 });
    expect(a.beatTime(0)).toBe(1056);
    a.add(3000, 3020, { barBeat: 0, msSinceBeat: 0 });
    expect(a.beatTime(0)).toBe(1056);
  });

  it('a poll before the first beat is heard still gives beat 0', () => {
    const a = new BeatAnchor(1000, 500);
    a.add(1010, 1012, { barBeat: 0, msSinceBeat: -30 });
    expect(a.beatTime(0)).toBe(1041);
  });

  it('is null before any poll', () => {
    expect(new BeatAnchor(1000, 500).beatTime(3)).toBeNull();
  });

  it('uses the beat in the bar, so a long output delay at a fast tempo does not shift the count', () => {
    // 160 BPM (375 ms beats), the first click heard 230 ms after the start: 200 ms of output delay.
    const a = new BeatAnchor(1000, 375);
    a.add(1300, 1300, { barBeat: 0, msSinceBeat: 70 });
    expect(a.beatTime(0)).toBe(1230);
    const b = new BeatAnchor(1000, 375);
    b.add(2100, 2100, { barBeat: 2, msSinceBeat: 120 });
    expect(b.beatTime(0)).toBe(1230);
  });
});
