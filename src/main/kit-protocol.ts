import * as fs from 'fs';
import * as path from 'path';
import { pathToFileURL } from 'url';
import type { KitInfo } from '../shared/ipc';

const SCHEME = 'kit://';
const MANIFEST = 'drumcompanion.json';

function resolveIn(kitsRoot: string, url: string): string | null {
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

export function resolveKitPath(kitsRoots: string[], url: string): string | null {
  const candidates = kitsRoots.map((root) => ({ root, file: resolveIn(root, url) }));
  const owner = candidates.find(({ root, file }) => {
    if (!file) return false;
    const kitFolder = path.relative(path.resolve(root), file).split(path.sep)[0];
    return fs.existsSync(path.join(root, kitFolder, MANIFEST));
  });
  return (owner ?? candidates[0])?.file ?? null;
}

export function listKits(kitsRoots: string[]): KitInfo[] {
  const byId = new Map<string, KitInfo>();
  for (const kit of kitsRoots.flatMap(listKitsIn)) if (!byId.has(kit.id)) byId.set(kit.id, kit);
  return [...byId.values()];
}

function listKitsIn(kitsRoot: string): KitInfo[] {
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
      const raw = fs.readFileSync(path.join(kitsRoot, entry.name, MANIFEST), 'utf8');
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

export function kitsRootsFor(isPackaged: boolean, appPath: string, userDataPath: string, resourcesPath: string): string[] {
  const parents = isPackaged ? [userDataPath, resourcesPath] : [appPath];
  return parents.map((dir) => path.join(dir, 'kits'));
}

export function devRootFor(appPath: string): string {
  return path.basename(path.dirname(appPath)) === '.webpack'
    ? path.resolve(appPath, '..', '..')
    : appPath;
}

const notFound = (): Response =>
  new Response('Not found', { status: 404, headers: { 'Access-Control-Allow-Origin': '*' } });

export async function handleKitRequest(
  kitsRoots: string[],
  url: string,
  fetchFile: (fileUrl: string) => Promise<Response>
): Promise<Response> {
  return serveFile(resolveKitPath(kitsRoots, url), fetchFile);
}

export async function serveFile(
  resolved: string | null,
  fetchFile: (fileUrl: string) => Promise<Response>
): Promise<Response> {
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
