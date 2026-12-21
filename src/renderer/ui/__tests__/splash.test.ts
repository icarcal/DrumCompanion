import * as fs from 'fs';
import * as path from 'path';
import { hideSplash, loadFonts, nextFrames } from '../splash';

const renderer = path.join(__dirname, '..', '..');

describe('splash', () => {
  beforeEach(() => {
    document.head.innerHTML = '';
    document.body.innerHTML = '';
  });

  it('is in the page with its own style, before the app', () => {
    const html = fs.readFileSync(path.join(renderer, 'index.html'), 'utf8');
    expect(html).toMatch(/<style>[^<]*#splash/);
    expect(html.indexOf('id="splash"')).toBeGreaterThan(-1);
    expect(html.indexOf('id="splash"')).toBeLessThan(html.indexOf('id="app"'));
  });

  it('is removed by hideSplash, which can run twice', () => {
    document.body.innerHTML = '<div id="splash"></div><div id="app"></div>';
    hideSplash();
    hideSplash();
    expect(document.getElementById('splash')).toBeNull();
    expect(document.getElementById('app')).not.toBeNull();
  });

  it('waits for the given number of frames', async () => {
    const frame = jest.spyOn(window, 'requestAnimationFrame');
    await nextFrames(2);
    expect(frame).toHaveBeenCalledTimes(2);
    frame.mockRestore();
  });

  it('loads web fonts from a link, so no stylesheet waits for the network', () => {
    loadFonts();
    expect(document.head.querySelector<HTMLLinkElement>('link[rel="stylesheet"]')?.href).toContain('fonts.googleapis.com');
    const styles = path.join(renderer, 'styles');
    for (const file of fs.readdirSync(styles)) {
      expect(fs.readFileSync(path.join(styles, file), 'utf8')).not.toMatch(/@import url\(['"]?http/);
    }
  });
});
