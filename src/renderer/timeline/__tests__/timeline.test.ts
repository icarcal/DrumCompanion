import { HitLog, MAX_HITS, PIECE_COLORS, TIMELINE_PIECES, TRIP_MS, markFade, parseTimelineMode } from '../timeline';
import { LAYOUT_PIECES } from '../../scene/kit-look';

describe('parseTimelineMode', () => {
  it('keeps a saved mode and falls back to the ring', () => {
    expect(parseTimelineMode('strip')).toBe('strip');
    expect(parseTimelineMode('off')).toBe('off');
    expect(parseTimelineMode(undefined)).toBe('ring');
    expect(parseTimelineMode('spiral')).toBe('ring');
  });
});

describe('pieces', () => {
  it('gives every piece a track and its own colour', () => {
    expect([...TIMELINE_PIECES].sort()).toEqual([...LAYOUT_PIECES].sort());
    expect(new Set(Object.values(PIECE_COLORS)).size).toBe(LAYOUT_PIECES.length);
  });
});

describe('HitLog', () => {
  it('returns hits with their age from 0 to 1 and forgets them after one trip', () => {
    const log = new HitLog();
    log.add('snare', 100, 1000);
    log.add('kick', 80, 1000 + TRIP_MS / 2);
    const now = 1000 + TRIP_MS / 2;
    expect(log.at(now)).toEqual([
      { piece: 'snare', velocity: 100, age: 0.5 },
      { piece: 'kick', velocity: 80, age: 0 },
    ]);
    expect(log.at(1000 + TRIP_MS).map((h) => h.piece)).toEqual(['kick']);
    expect(log.at(1000 + TRIP_MS * 2)).toEqual([]);
  });

  it('never reports a negative age for a hit stamped just ahead of the frame', () => {
    const log = new HitLog();
    log.add('ride', 90, 1005);
    expect(log.at(1000)[0].age).toBe(0);
  });

  it('keeps only the newest hits', () => {
    const log = new HitLog();
    for (let i = 0; i < MAX_HITS + 5; i++) log.add('hihat', 1 + (i % 127), 1000 + i);
    expect(log.at(1000 + MAX_HITS + 5)).toHaveLength(MAX_HITS);
  });
});

describe('markFade', () => {
  it('fades along the trip and ends at nothing', () => {
    expect(markFade(0)).toBe(1);
    expect(markFade(0.5)).toBeLessThan(markFade(0.2));
    expect(markFade(1)).toBeCloseTo(0);
  });
});
