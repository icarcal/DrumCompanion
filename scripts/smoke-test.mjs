import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [exe, screenshot, ...extraFlags] = process.argv.slice(2);
if (!exe) {
  console.error('usage: node scripts/smoke-test.mjs <packaged app executable> [screenshot.png] [extra app flags]');
  process.exit(1);
}

const LIMIT_MS = 55_000;
const deadline = Date.now() + LIMIT_MS;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = mkdtempSync(join(tmpdir(), 'drumcompanion-smoke-'));
const flags = [
  '--remote-debugging-port=0',
  `--user-data-dir=${profile}`,
  '--disable-backgrounding-occluded-windows',
  '--disable-features=CalculateNativeWinOcclusion',
  ...extraFlags,
];
const app = spawn(exe, flags, {
  env: { ...process.env, APPDATA: profile },
  stdio: ['ignore', 'ignore', 'pipe'],
});
let log = '';
let startError = null;
app.stderr.setEncoding('utf8').on('data', (s) => (log += s));
app.on('error', (e) => (startError = e));

async function until(what, probe) {
  while (Date.now() < deadline) {
    if (startError) throw startError;
    if (app.exitCode !== null || app.signalCode) throw new Error(`the app exited (${app.exitCode ?? app.signalCode})`);
    const value = await probe();
    if (value) return value;
    await sleep(250);
  }
  throw new Error(`timed out waiting for ${what}`);
}

// While the app starts, its page can be too busy to answer for a while (software 3D on a machine with no GPU).
// That is "not ready yet", not a failure: the overall time limit still catches an app that never answers.
const notYet = (e) => {
  if (/did not answer/.test(e.message)) return null;
  throw e;
};

function connect(url) {
  const ws = new WebSocket(url);
  const pending = new Map();
  let id = 0;
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    pending.get(msg.id)?.(msg);
    pending.delete(msg.id);
  };
  const call = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${method} did not answer`)), 15_000);
      pending.set(++id, (msg) => {
        clearTimeout(timer);
        if (msg.error || msg.result.exceptionDetails) reject(new Error(JSON.stringify(msg.error ?? msg.result.exceptionDetails)));
        else resolve(msg.result);
      });
      ws.send(JSON.stringify({ id, method, params }));
    });
  return new Promise((resolve, reject) => {
    ws.onopen = () => resolve({ call, close: () => ws.close() });
    ws.onerror = () => reject(new Error('could not connect to the app window'));
  });
}

const AUDIO_PROBE = `(async () => {
  const opened = await window.nativeAudio.open('shared', null);
  await new Promise((r) => setTimeout(r, 1000));
  const stats = await window.nativeAudio.stats();
  // The metronome at 120 BPM, silent: beats fall at 0, 0.5 and 1.0 s, so after 1.2 s at least 2 have played.
  const click = await window.nativeAudio.load(16383, 'click://woodblock.wav');
  window.nativeAudio.metro(120, 4, 16383, 16383, 0, 0);
  await new Promise((r) => setTimeout(r, 1200));
  const metro = await window.nativeAudio.stats();
  window.nativeAudio.metroStop();
  await window.nativeAudio.shutdown();
  return { opened, stats, click, metro };
})()`;

const PROBE = `(async () => ({
  platform: window.electronAPI.platform,
  kits: (await window.electronAPI.listKits()).map((k) => k.id),
  engine: await window.nativeAudio.status(),
  devices: await window.nativeAudio.devices(),
  modes: [...document.querySelectorAll('.engine-btn')].map((b) => b.dataset.mode),
  canvas: !!document.querySelector('canvas'),
}))()`;

let failed = false;
try {
  const port = await until('the debugging port', () => /DevTools listening on ws:\/\/[^:]+:(\d+)/.exec(log)?.[1]);
  const page = await until('the window', async () => {
    const targets = await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(3_000) }).then((r) => r.json()).catch(() => []);
    return targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  });
  const window = await connect(page.webSocketDebuggerUrl);
  const evaluate = async (expression) =>
    (await window.call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value;
  // Not busy = startup is done. Until then the app may still shut down the engine this test is using.
  await until('the sound settings', () =>
    evaluate(`!!document.querySelector('.engine-btn[data-mode="standard"][aria-disabled="false"]')`).catch(notYet),
  );
  const got = await until('the app details', () => evaluate(PROBE).catch(notYet));
  console.log(JSON.stringify(got, null, 2));
  const audio = got.devices.value?.length ? await evaluate(AUDIO_PROBE) : null;
  console.log(audio ? JSON.stringify(audio, null, 2) : 'no output device: skipping the audio check');
  await sleep(3_000);
  if (screenshot) {
    const { data } = await window.call('Page.captureScreenshot', { format: 'png' });
    writeFileSync(screenshot, Buffer.from(data, 'base64'));
  }
  window.close();
  const modes = process.platform === 'darwin' ? 'standard,low' : 'standard,low,ultra';
  const checks = {
    'the 3D view is there': got.canvas,
    'the bundled kits are listed': got.kits.length >= 3,
    'the native engine is included': got.engine === 'ready',
    'the native engine starts and lists devices': got.devices.ok,
    ...(audio && { 'the native engine plays to the default output': audio.opened.ok && audio.stats.value?.callbacks > 0 }),
    ...(audio && {
      'the native metronome counts beats': audio.click.ok && audio.metro.value?.metroOn === true && audio.metro.value?.metroBeats >= 2,
    }),
    [`the audio modes are ${modes}`]: got.modes.join() === modes,
    'the app is still running': app.exitCode === null && !app.signalCode,
  };
  for (const [name, ok] of Object.entries(checks)) {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`);
    if (!ok) failed = true;
  }
} catch (e) {
  failed = true;
  console.error(`FAIL ${e.message}\n${log.slice(-3000)}`);
} finally {
  const gone = new Promise((r) => app.once('exit', r));
  if (app.pid && app.exitCode === null && !app.signalCode) {
    app.kill();
    await Promise.race([gone, sleep(3_000)]);
    if (app.exitCode === null && !app.signalCode) app.kill('SIGKILL');
  }
  await sleep(500);
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {}
}
process.exit(failed ? 1 : 0);
