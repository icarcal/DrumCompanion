// Redraws the README screenshots in docs/images from a packaged app: a fresh profile, a pretend MIDI kit named
// "DTX drums" playing a short groove, the metronome running, and the sound muted.
// usage: node scripts/readme-shots.mjs <packaged app executable> [output folder, default docs/images]
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [exe, outDir = 'docs/images'] = process.argv.slice(2);
if (!exe) {
  console.error('usage: node scripts/readme-shots.mjs <packaged app executable> [output folder]');
  process.exit(1);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PORT = 9335;

// General MIDI drum notes, so the app skips its pad setup.
const PAD_NOTES = { 36: 'kick', 38: 'snare', 42: 'hihat-closed', 44: 'hihat-pedal', 46: 'hihat-open', 48: 'tom-high',
  45: 'tom-mid', 43: 'tom-low', 49: 'crash', 51: 'ride' };
const settings = (timeline) => ({
  padMap: { notes: Object.entries(PAD_NOTES).map(([n, piece]) => [Number(n), { piece, zone: 'head' }]), hihatController: null,
    hihatInverted: false },
  soundSettings: { kitId: 'avl-black-pearl', master: 0.8, pieces: {}, hihatThreshold: 64, outputDeviceId: null, audioEngine: 'standard' },
  timeline,
  metronome: { bpm: 120, meter: '4/4', sound: 'woodblock', volume: 0.8 },
});

const FAKE_MIDI = `(() => {
  const listeners = new Set();
  const input = {
    id: 'input-0', name: 'DTX drums', manufacturer: 'Yamaha', state: 'connected', connection: 'open', type: 'input',
    onmidimessage: null,
    addEventListener(t, cb) { if (t === 'midimessage') listeners.add(cb); },
    removeEventListener(t, cb) { listeners.delete(cb); },
    open: async () => input, close: async () => input,
  };
  const access = { inputs: new Map([[input.id, input]]), outputs: new Map(), sysexEnabled: true, onstatechange: null,
    addEventListener() {}, removeEventListener() {} };
  Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => access, configurable: true });
  const send = (bytes) => { const e = { data: new Uint8Array(bytes), timeStamp: performance.now() }; listeners.forEach((cb) => cb(e)); };
  window.__hit = (note, vel) => { send([0x99, note, vel]); setTimeout(() => send([0x89, note, 0]), 40); };
})()`;

// About 7.5 s at 120 BPM: hi-hat groove, crash, ride groove, then a tom fill ending on the kick.
const GROOVE = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const E = 250, steps = [];
  const at = (i, note, vel) => steps.push([i * E, note, vel]);
  for (let i = 0; i < 12; i++) {
    at(i, 42, 70 + (i % 2 ? 0 : 20));
    if (i % 4 === 0 || i % 8 === 5) at(i, 36, 100);
    if (i % 4 === 2) at(i, 38, 110);
  }
  at(0, 49, 120);
  at(12, 49, 118); at(12, 36, 105);
  for (let i = 12; i < 22; i++) {
    at(i, 51, 80);
    if (i % 4 === 0 && i > 12) at(i, 36, 100);
    if (i % 4 === 2) at(i, 38, 105);
  }
  at(27, 38, 34);
  at(24, 48, 92); at(24.5, 48, 96);
  at(25, 45, 100); at(25.5, 45, 104);
  at(26, 43, 112); at(26.5, 43, 118);
  at(27.5, 36, 116);
  steps.sort((a, b) => a[0] - b[0]);
  const t0 = performance.now();
  for (const [ms, note, vel] of steps) {
    const wait = t0 + ms - performance.now();
    if (wait > 0) await sleep(wait);
    window.__hit(note, vel);
  }
  await sleep(120);
  return steps.length;
})()`;

async function shot(name, timeline, act) {
  const profile = mkdtempSync(join(tmpdir(), 'drumcompanion-shots-'));
  writeFileSync(join(profile, 'config.json'), JSON.stringify(settings(timeline)));
  const app = spawn(exe, [`--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--mute-audio'], {
    env: { ...process.env, APPDATA: profile },
    stdio: 'ignore',
  });
  try {
    let page;
    for (let i = 0; i < 120 && !page; i++) {
      const list = await fetch(`http://127.0.0.1:${PORT}/json`, { signal: AbortSignal.timeout(1500) }).then((r) => r.json()).catch(() => []);
      page = list.find((t) => t.type === 'page' && t.url.includes('main_window'));
      if (!page) await sleep(250);
    }
    if (!page) throw new Error('no window');
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r) => (ws.onopen = r));
    let id = 0;
    const pending = new Map();
    ws.onmessage = ({ data }) => { const m = JSON.parse(data); pending.get(m.id)?.(m); };
    const call = (method, params = {}) => new Promise((resolve, reject) => {
      const n = ++id;
      const timer = setTimeout(() => reject(new Error(`${method} timed out`)), 30_000);
      pending.set(n, (m) => { clearTimeout(timer); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result); });
      ws.send(JSON.stringify({ id: n, method, params }));
    });
    const evaluate = async (expression) =>
      (await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value;

    await call('Page.enable');
    await call('Page.addScriptToEvaluateOnNewDocument', { source: FAKE_MIDI });
    await call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await call('Page.reload');
    await sleep(1000);
    for (let i = 0; i < 120; i++) {
      const ready = await evaluate(`!!window.__hit && !!document.querySelector('.engine-btn[data-mode="standard"][aria-disabled="false"]') && !document.querySelector('#splash:not(.hidden)')`).catch(() => false);
      if (ready) break;
      await sleep(250);
    }
    await sleep(1500);
    const status = await evaluate(`document.getElementById('device-status')?.textContent`);
    if (status !== 'Connected') throw new Error(`the pretend kit did not connect (${status})`);
    await act(evaluate);
    const { data } = await call('Page.captureScreenshot', { format: 'jpeg', quality: 88 });
    writeFileSync(join(outDir, `${name}.jpg`), Buffer.from(data, 'base64'));
    console.log(`wrote ${join(outDir, `${name}.jpg`)}`);
    ws.close();
  } finally {
    app.kill();
    await sleep(1500);
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
}

const play = async (evaluate) => {
  await evaluate(`document.querySelector('[data-part="toggle"]').click()`);
  await evaluate(GROOVE);
};
await shot('ring', 'ring', play);
await shot('strip', 'strip', play);
await shot('customize', 'ring', async (evaluate) => {
  const result = await evaluate(`(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const byText = (sel, text) => [...document.querySelectorAll(sel)].find((e) => e.textContent.trim() === text);
    byText('button', 'Customize')?.click();
    await sleep(500);
    byText('button', 'Presets')?.click();
    await sleep(300);
    const card = [...document.querySelectorAll('button')].find((e) => e.textContent.includes('Blue Sparkle'));
    card?.click();
    await sleep(4000);
    return card ? 'ok' : 'the Blue Sparkle look was not found';
  })()`);
  if (result !== 'ok') throw new Error(result);
});

// A single paradiddle lesson, one and a half bars played on time. The graded bars start when the lane's now line
// appears; its position then says exactly where the bar began.
await shot('lesson', 'strip', async (evaluate) => {
  const result = await evaluate(`(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    document.querySelector('.lessons-toggle').click();
    await sleep(400);
    document.querySelector('[data-rudiment="single-paradiddle"] .lessons-name')?.click();
    await sleep(400);
    if (document.getElementById('lesson-lane').hidden) return 'the lesson did not open';
    const line = document.querySelector('.lesson-now');
    const barStart = await new Promise((resolve) => {
      const obs = new MutationObserver(() => {
        if (!line.hidden && line.style.left) { obs.disconnect(); resolve(performance.now() - (parseFloat(line.style.left) / 100) * 4000); }
      });
      obs.observe(line, { attributes: true });
      document.querySelector('[data-action="toggle"]').click();
    });
    for (let k = 0; k < 26; k++) {
      const at = barStart + k * 250;
      while (performance.now() < at - 3) await sleep(Math.max(0, at - performance.now() - 3));
      while (performance.now() < at) {}
      window.__hit(38, k % 4 === 0 ? 110 : 70);
    }
    await sleep(150);
    return 'ok';
  })()`);
  if (result !== 'ok') throw new Error(result);
});
