/** @jest-environment node */
import * as fs from 'fs';
import * as path from 'path';
import { DRUM_PIECE_IDS } from '../../renderer/drums/drum-types';

const dir = path.resolve(__dirname, '../../../scripts/kit-mappings');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
const ZONES = ['head', 'rim', 'bell', 'edge'];
const REQUIRED = ['kick:head', 'snare:head', 'hihat-closed:head', 'tom-high:head', 'tom-mid:head', 'tom-low:head', 'crash:head', 'ride:head'];

describe('kit mappings', () => {
  it('finds mapping files', () => {
    expect(files.length).toBeGreaterThanOrEqual(2);
  });

  describe.each(files)('%s', (file) => {
    const m = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));

    it('has string metadata and id matching the filename', () => {
      for (const k of ['id', 'name', 'sfz', 'credits']) expect(typeof m[k]).toBe('string');
      expect(m.id).toBe(path.basename(file, '.json'));
    });

    it('has valid sound keys and MIDI key arrays', () => {
      for (const [key, keys] of Object.entries<number[]>(m.sounds)) {
        const [piece, zone, ...rest] = key.split(':');
        expect(rest).toEqual([]);
        expect(DRUM_PIECE_IDS as readonly string[]).toContain(piece);
        expect(ZONES).toContain(zone);
        expect(Array.isArray(keys) && keys.length > 0).toBe(true);
        for (const n of keys) {
          expect(Number.isInteger(n) && n >= 0 && n <= 127).toBe(true);
        }
      }
    });

    it('maps the core sounds', () => {
      for (const k of REQUIRED) expect(m.sounds).toHaveProperty([k]);
    });
  });
});
