/** @jest-environment node */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { resolveKitPath, listKitsIn, kitsRootFor, handleKitRequest, devRootFor } from '../kit-protocol';

const root = path.resolve(os.tmpdir(), 'kits-root');

describe('resolveKitPath', () => {
  it('decodes spaces', () => {
    expect(resolveKitPath(root, 'kit://salamander/OH/kick%201.flac')).toBe(
      path.join(root, 'salamander', 'OH', 'kick 1.flac')
    );
  });
  it('rejects ../ escape', () => {
    expect(resolveKitPath(root, 'kit://salamander/../../secret.txt')).toBeNull();
    expect(resolveKitPath(root, 'kit://salamander/%2e%2e/%2e%2e/secret.txt')).toBeNull();
  });
  it('rejects absolute and drive-letter paths', () => {
    expect(resolveKitPath(root, 'kit://C:/Windows/x')).toBeNull();
    expect(resolveKitPath(root, 'kit:///C:/Windows/x')).toBeNull();
    expect(resolveKitPath(root, 'kit://salamander/C:/Windows/x')).toBeNull();
    expect(resolveKitPath(root, 'kit://salamander//etc/passwd')).toBeNull();
  });
  it('rejects wrong scheme', () => {
    expect(resolveKitPath(root, 'http://salamander/a.flac')).toBeNull();
    expect(resolveKitPath(root, 'file:///etc/passwd')).toBeNull();
  });
});

describe('listKitsIn', () => {
  it('returns [] when root missing', () => {
    expect(listKitsIn(path.join(root, 'does-not-exist'))).toEqual([]);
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
    expect(listKitsIn(dir)).toEqual([{ id: 'good', name: 'Good', credits: 'Me' }]);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('kitsRootFor', () => {
  it('dev vs packaged', () => {
    expect(kitsRootFor(false, '/app', '/user')).toBe(path.join('/app', 'kits'));
    expect(kitsRootFor(true, '/app', '/user')).toBe(path.join('/user', 'kits'));
  });
});

describe('handleKitRequest', () => {
  const ok = () => Promise.resolve(new Response('data', { status: 200 }));
  it('404 for rejected path', async () => {
    const res = await handleKitRequest(root, 'kit://x/../../s', ok);
    expect(res.status).toBe(404);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
  });
  it('404 when fetchFile rejects', async () => {
    const res = await handleKitRequest(root, 'kit://x/a.flac', () => Promise.reject(new Error('ENOENT')));
    expect(res.status).toBe(404);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
  });
  it('passes status/body and adds CORS header', async () => {
    const res = await handleKitRequest(root, 'kit://x/a.flac', () =>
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
