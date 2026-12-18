export interface SfzRegion {
  sample: string;
  lokey: number;
  hikey: number;
  lovel: number;
  hivel: number;
  seqLength: number;
  seqPosition: number;
  group: number | null;
  offBy: number | null;
  volume: number;
}

type Opcodes = Record<string, string>;

const NOTE_OFFSETS: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

/** Parses "36" or a note name (c4 = 60, c#1, db1). Returns NaN if invalid. */
function parseKey(value: string): number {
  const v = value.trim();
  if (/^-?\d+$/.test(v)) return parseInt(v, 10);
  const m = /^([a-g])([#b]?)(-?\d+)$/i.exec(v);
  if (!m) return NaN;
  const accidental = m[2] === '#' ? 1 : m[2].toLowerCase() === 'b' ? -1 : 0;
  return (parseInt(m[3], 10) + 1) * 12 + NOTE_OFFSETS[m[1].toLowerCase()] + accidental;
}

function num(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const n = parseFloat(value);
  return Number.isNaN(n) ? fallback : n;
}

function toRegion(ops: Opcodes, defaultPath: string): SfzRegion | null {
  if (!ops.sample) return null;
  // Controllers are never sent, so every CC sits at 0: drop regions whose range excludes 0.
  for (const [name, value] of Object.entries(ops)) {
    if (/^locc\d+$/.test(name) && num(value, 0) > 0) return null;
  }
  const key = ops.key !== undefined ? parseKey(ops.key) : NaN;
  const lo = ops.lokey !== undefined ? parseKey(ops.lokey) : key;
  const hi = ops.hikey !== undefined ? parseKey(ops.hikey) : key;
  const loKey = Number.isNaN(lo) ? 0 : lo;
  const hiKey = Number.isNaN(hi) ? 127 : hi;
  return {
    sample: (defaultPath + ops.sample).replace(/\\/g, '/'),
    lokey: loKey,
    hikey: hiKey,
    lovel: num(ops.lovel, 1),
    hivel: num(ops.hivel, 127),
    seqLength: num(ops.seq_length, 1),
    seqPosition: num(ops.seq_position, 1),
    group: ops.group !== undefined ? num(ops.group, NaN) : null,
    offBy: ops.off_by !== undefined ? num(ops.off_by, NaN) : null,
    volume: num(ops.volume, 0),
  };
}

// A header, or opcode=value where the value runs to the next " opcode=", header, or end of line.
const TOKEN = /<(\w+)>|([A-Za-z_]\w*)=(.*?)(?=\s+[A-Za-z_]\w*=|\s*<\w+>|\s*$)/g;

export function parseSfz(text: string): SfzRegion[] {
  const regions: SfzRegion[] = [];
  let defaultPath = '';
  let global: Opcodes = {};
  let group: Opcodes = {};
  let region: Opcodes | null = null;

  const flush = (): void => {
    if (region) {
      const r = toRegion({ ...global, ...group, ...region }, defaultPath);
      if (r) regions.push(r);
    }
    region = null;
  };

  // `key` must expand to lokey/hikey at its own level so a lower level's lokey/hikey still override it.
  const set = (target: Opcodes, name: string, value: string): void => {
    if (name === 'key') {
      target.lokey = value;
      target.hikey = value;
    } else {
      target[name] = value;
    }
  };

  let current: Opcodes | null = null; // opcode target for the active header
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/\/\/.*$/, '').trim();
    if (!line || line.startsWith('#')) continue;
    for (const m of line.matchAll(TOKEN)) {
      if (m[1] !== undefined) {
        flush();
        switch (m[1]) {
          case 'global': global = {}; group = {}; current = global; break;
          case 'master':
          case 'group': group = {}; current = group; break;
          case 'region': region = {}; current = region; break;
          case 'control': current = null; defaultPath = ''; break;
          default: current = null;
        }
      } else if (m[2] === 'default_path') {
        defaultPath = m[3].trim();
      } else if (current) {
        set(current, m[2], m[3].trim());
      }
    }
  }
  flush();
  return regions;
}
