import * as fs from 'fs';
import * as path from 'path';
import { pathToFileURL } from 'url';
import type { KitInfo } from '../shared/ipc';

const SCHEME = 'kit://';

export function resolveKitPath(kitsRoot: string, url: string): string | null {
  if (!url.startsWith(SCHEME)) return null;
  let rest = url.slice(SCHEME.length).split(/[?#]/)[0];
  try {
    rest = decodeURIComponent(rest);
  } catch {
    return null;
  }
  if (!rest || rest.startsWith('/') || /[:\\\0]/.test(rest)) return null;
  if (rest.split('/').some((seg) => seg === '')) return null;
  const root = path.resolve(kitsRoot);
  const resolved = path.resolve(root, rest);
  if (!resolved.startsWith(root + path.sep)) return null;
  return resolved;
}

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
    }
  }
  return kits;
}

export function kitsRootFor(isPackaged: boolean, appPath: string, userDataPath: string): string {
  return path.join(isPackaged ? userDataPath : appPath, 'kits');
}

export function devRootFor(appPath: string): string {
  return path.basename(path.dirname(appPath)) === '.webpack'
    ? path.resolve(appPath, '..', '..')
    : appPath;
}

const notFound = (): Response =>
  new Response('Not found', { status: 404, headers: { 'Access-Control-Allow-Origin': '*' } });

export async function handleKitRequest(
  kitsRoot: string,
  url: string,
  fetchFile: (fileUrl: string) => Promise<Response>
): Promise<Response> {
  const resolved = resolveKitPath(kitsRoot, url);
  if (!resolved) return notFound();
  try {
    const res = await fetchFile(pathToFileURL(resolved).toString());
    const headers = new Headers(res.headers);
    headers.set('Access-Control-Allow-Origin', '*');
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  } catch {
    return notFound();
  }
}
