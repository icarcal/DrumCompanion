/** @jest-environment node */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { resolveKitPath, listKits, kitsRootsFor, handleKitRequest, devRootFor } from '../kit-protocol';

const root = path.resolve(os.tmpdir(), 'kits-root');

describe('resolveKitPath', () => {
  it('decodes spaces', () => {
    expect(resolveKitPath([root], 'kit://salamander/OH/kick%201.flac')).toBe(
      path.join(root, 'salamander', 'OH', 'kick 1.flac')
    );
  });
  it('rejects ../ escape', () => {
    expect(resolveKitPath([root], 'kit://salamander/../../secret.txt')).toBeNull();
    expect(resolveKitPath([root], 'kit://salamander/%2e%2e/%2e%2e/secret.txt')).toBeNull();
  });
  it('rejects absolute and drive-letter paths', () => {
    expect(resolveKitPath([root], 'kit://C:/Windows/x')).toBeNull();
    expect(resolveKitPath([root], 'kit:///C:/Windows/x')).toBeNull();
    expect(resolveKitPath([root], 'kit://salamander/C:/Windows/x')).toBeNull();
    expect(resolveKitPath([root], 'kit://salamander//etc/passwd')).toBeNull();
  });
  it('rejects wrong scheme', () => {
    expect(resolveKitPath([root], 'http://salamander/a.flac')).toBeNull();
    expect(resolveKitPath([root], 'file:///etc/passwd')).toBeNull();
  });
});

describe('listKits', () => {
  it('returns [] when root missing', () => {
    expect(listKits([path.join(root, 'does-not-exist')])).toEqual([]);
  });
  it('skips folders without valid drumcompanion.json', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kits-'));
    const mk = (name: string, content?: string) => {
      fs.mkdirSync(path.join(dir, name));
      if (content !== undefined) fs.writeFileSync(path.join(dir, name, 'drumcompanion.json'), content);
    };
    mk('good', JSON.stringify({ id: 'good', name: 'Good', sfz: 'a.sfz', credits: 'Me', sounds: {} }));
    mk('empty');
    mk('broken', '{not json');
    mk('missing-fields', JSON.stringify({ id: 'x', name: 'X' }));
    fs.writeFileSync(path.join(dir, 'file.txt'), 'x');
    expect(listKits([dir])).toEqual([{ id: 'good', name: 'Good', credits: 'Me' }]);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('kitsRootsFor', () => {
  it('dev vs packaged', () => {
    expect(kitsRootsFor(false, '/app', '/user', '/res')).toEqual([path.join('/app', 'kits')]);
    expect(kitsRootsFor(true, '/app', '/user', '/res')).toEqual([path.join('/user', 'kits'), path.join('/res', 'kits')]);
  });
});

describe('handleKitRequest', () => {
  const ok = () => Promise.resolve(new Response('data', { status: 200 }));
  it('404 for rejected path', async () => {
    const res = await handleKitRequest([root], 'kit://x/../../s', ok);
    expect(res.status).toBe(404);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
  });
  it('404 when fetchFile rejects', async () => {
    const res = await handleKitRequest([root], 'kit://x/a.flac', () => Promise.reject(new Error('ENOENT')));
    expect(res.status).toBe(404);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
  });
  it('passes status/body and adds CORS header', async () => {
    const res = await handleKitRequest([root], 'kit://x/a.flac', () =>
      Promise.resolve(new Response('data', { status: 206 })));
    expect(res.status).toBe(206);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(await res.text()).toBe('data');
  });
});

describe('devRootFor', () => {
  it('strips .webpack/main', () => {
    expect(devRootFor(path.join('/repo', '.webpack', 'main'))).toBe(path.resolve('/repo'));
    expect(devRootFor('/repo')).toBe('/repo');
  });
});

describe('two kit folders', () => {
  const addKit = (dir: string, id: string, name: string): void => {
    fs.mkdirSync(path.join(dir, id), { recursive: true });
    fs.writeFileSync(path.join(dir, id, 'drumcompanion.json'), JSON.stringify({ id, name, sfz: 'a.sfz', credits: 'c' }));
  };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-roots-'));
  const user = path.join(tmp, 'user');
  const bundled = path.join(tmp, 'bundled');
  addKit(user, 'both', 'Mine');
  addKit(bundled, 'both', 'Bundled');
  addKit(bundled, 'extra', 'Extra');
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

  it('lists the kits of both folders, the first folder winning', () => {
    expect(listKits([user, bundled]).map((k) => k.name)).toEqual(['Mine', 'Extra']);
  });

  it('resolves each kit in the folder that has it', () => {
    expect(resolveKitPath([user, bundled], 'kit://both/a.wav')).toBe(path.join(user, 'both', 'a.wav'));
    expect(resolveKitPath([user, bundled], 'kit://extra/a.wav')).toBe(path.join(bundled, 'extra', 'a.wav'));
    expect(resolveKitPath([user, bundled], 'kit://extra/../../a.wav')).toBeNull();
  });
});
