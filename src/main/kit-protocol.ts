import * as fs from 'fs';
import * as path from 'path';

const SCHEME = 'kit://';

export interface KitInfo {
  id: string;
  name: string;
  credits: string;
}

/** Maps a kit:// URL to an absolute file path inside kitsRoot, or null if it is not allowed. */
export function resolveKitPath(kitsRoot: string, url: string): string | null {
  if (!url.startsWith(SCHEME)) return null;
  let rest = url.slice(SCHEME.length).split(/[?#]/)[0];
  try {
    rest = decodeURIComponent(rest);
  } catch {
    return null;
  }
  // Must be a relative path: no leading slash, no drive letter / colon, no backslash, no NUL.
  if (!rest || rest.startsWith('/') || /[:\\\0]/.test(rest)) return null;
  if (rest.split('/').some((seg) => seg === '')) return null;
  const root = path.resolve(kitsRoot);
  const resolved = path.resolve(root, rest);
  if (!resolved.startsWith(root + path.sep)) return null;
  return resolved;
}

/** Lists kit folders in kitsRoot that contain a valid drumcompanion.json. */
export function listKitsIn(kitsRoot: string): KitInfo[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(kitsRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  const kits: KitInfo[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    try {
      const raw = fs.readFileSync(path.join(kitsRoot, entry.name, 'drumcompanion.json'), 'utf8');
      const m = JSON.parse(raw);
      if (
        m &&
        typeof m.id === 'string' &&
        typeof m.name === 'string' &&
        typeof m.sfz === 'string' &&
        typeof m.credits === 'string'
      ) {
        kits.push({ id: m.id, name: m.name, credits: m.credits });
      }
    } catch {
      // not a valid kit folder
    }
  }
  return kits;
}

/** Dev: <appPath>/kits (appPath is the repo root, see main.ts). Packaged: <userData>/kits. */
export function kitsRootFor(isPackaged: boolean, appPath: string, userDataPath: string): string {
  return path.join(isPackaged ? userDataPath : appPath, 'kits');
}
