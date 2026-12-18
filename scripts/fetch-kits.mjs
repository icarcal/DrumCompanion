// Downloads the sampled drum kits listed in scripts/kits.json into ./kits/<id>/.
// Usage: npm run fetch-kits
// - Skips downloading kits whose folder already exists.
// - Always refreshes kits/<id>/drumcompanion.json and adds LICENSE.txt if the kit has no license file.
// - `subdir` (optional): folder inside the archive to use as the kit root.
//   If empty and the archive has a single top-level folder, that folder is used.
import { spawnSync } from 'node:child_process';
import { createWriteStream, existsSync, readdirSync, statSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const kitsDir = join(root, 'kits');
const kits = JSON.parse(await readFile(join(root, 'scripts', 'kits.json'), 'utf8'));

// Prefer the Windows-bundled bsdtar (handles zip/bz2); fall back to PATH `tar`.
const tarBin =
  process.platform === 'win32' && process.env.SystemRoot
    ? join(process.env.SystemRoot, 'System32', 'tar.exe')
    : 'tar';

async function download(url, file) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} for ${url}`);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(file));
}

function unpack(archive, dest) {
  const r = spawnSync(tarBin, ['-xf', archive, '-C', dest], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`tar failed (exit ${r.status}) for ${archive}`);
}

function kitRootIn(dir, subdir) {
  if (subdir) return join(dir, subdir);
  const entries = readdirSync(dir);
  if (entries.length === 1 && statSync(join(dir, entries[0])).isDirectory()) {
    return join(dir, entries[0]);
  }
  return dir;
}

// Copies the mapping and writes LICENSE.txt when the kit ships no license file.
async function refreshMetadata(kit, target) {
  const mapping = join(root, 'scripts', 'kit-mappings', `${kit.id}.json`);
  if (existsSync(mapping)) {
    await cp(mapping, join(target, 'drumcompanion.json'));
    console.log(`[${kit.id}] wrote drumcompanion.json`);
  } else {
    console.warn(`[${kit.id}] WARNING: ${mapping} not found; kit has no drumcompanion.json and will not be listed`);
  }
  const hasLicense = readdirSync(target).some((f) => f.toLowerCase().startsWith('license'));
  if (!hasLicense) {
    await writeFile(join(target, 'LICENSE.txt'), `${kit.name}\nLicense: ${kit.license}\nSource: ${kit.url}\n`);
    console.log(`[${kit.id}] wrote LICENSE.txt`);
  }
}

await mkdir(kitsDir, { recursive: true });

for (const kit of kits) {
  const target = join(kitsDir, kit.id);
  if (existsSync(target)) {
    console.log(`[${kit.id}] already present, skipping download`);
    await refreshMetadata(kit, target);
    continue;
  }
  const work = await mkdtemp(join(tmpdir(), `kit-${kit.id}-`));
  try {
    const archive = join(work, `kit.${kit.archive}`);
    const extracted = join(work, 'out');
    await mkdir(extracted);
    console.log(`[${kit.id}] downloading ${kit.url}`);
    await download(kit.url, archive);
    console.log(`[${kit.id}] unpacking`);
    unpack(archive, extracted);
    const src = kitRootIn(extracted, kit.subdir);
    if (!existsSync(src)) throw new Error(`subdir "${kit.subdir}" not found in archive`);
    try {
      await rename(src, target);
    } catch {
      await cp(src, target, { recursive: true }); // cross-device
    }
    await refreshMetadata(kit, target);
    console.log(`[${kit.id}] done (license: ${kit.license})`);
  } catch (err) {
    await rm(target, { recursive: true, force: true });
    console.error(`[${kit.id}] FAILED: ${err.message}`);
    process.exitCode = 1;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
