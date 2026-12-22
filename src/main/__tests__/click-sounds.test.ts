/** @jest-environment node */
import * as path from 'path';
import { clicksRootFor, handleClickRequest, resolveClickPath } from '../click-sounds';

const root = path.resolve('/clicks-root');

describe('resolveClickPath', () => {
  it('maps a click sound name to its file in the clicks folder', () => {
    expect(resolveClickPath(root, 'click://woodblock.wav')).toBe(path.join(root, 'woodblock.wav'));
    expect(resolveClickPath(root, 'click://beep-accent.wav')).toBe(path.join(root, 'beep-accent.wav'));
  });

  it('accepts the trailing slash Chromium adds when the page fetches a click sound', () => {
    expect(resolveClickPath(root, 'click://woodblock.wav/')).toBe(path.join(root, 'woodblock.wav'));
    expect(resolveClickPath(root, 'click://woodblock.wav//')).toBeNull();
  });

  it('refuses anything but a plain lowercase .wav name', () => {
    for (const url of [
      'click://../x.wav',
      'click://%2e%2e.wav',
      'click://a/b.wav',
      'click://Wood.wav',
      'click://x.mp3',
      'click://.wav',
      'click://woodblock.wav/x',
      'kit://a/b.wav',
      'C:/clicks-root/woodblock.wav',
    ]) {
      expect(resolveClickPath(root, url)).toBeNull();
    }
  });
});

describe('clicksRootFor', () => {
  it('uses the resources folder when packaged and assets/clicks in development', () => {
    expect(clicksRootFor(true, '/dev', '/res')).toBe(path.join('/res', 'clicks'));
    expect(clicksRootFor(false, '/dev', '/res')).toBe(path.join('/dev', 'assets', 'clicks'));
  });
});

describe('handleClickRequest', () => {
  it('serves a click sound with a CORS header', async () => {
    const fetchFile = jest.fn(async (_url: string) => new Response('wav', { status: 200 }));
    const res = await handleClickRequest(root, 'click://beep.wav', fetchFile);
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(await res.text()).toBe('wav');
    expect(fetchFile.mock.calls[0][0]).toMatch(/^file:\/\/.*beep\.wav$/);
  });

  it('answers 404 without reading anything for a refused URL', async () => {
    const fetchFile = jest.fn(async () => new Response('x'));
    const res = await handleClickRequest(root, 'click://../secret.wav', fetchFile);
    expect(res.status).toBe(404);
    expect(fetchFile).not.toHaveBeenCalled();
  });
});
