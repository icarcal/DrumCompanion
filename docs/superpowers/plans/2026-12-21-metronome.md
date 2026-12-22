# Metronome Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A metronome in a bar at the top centre whose click is sample-exact in Standard, Low and Ultra low audio modes, with a choice of click sound.

**Architecture:** Each audio engine plays the click itself. Web Audio schedules clicks ahead on the `AudioContext` clock; the C engine counts frames in its audio callback and starts each click on the exact frame. A renderer `MetronomeController` owns settings and running state, drives whichever engine is active, and restarts the click after kit or engine changes. Built-in click sounds are committed WAV files served by a new `click://` protocol and loaded into the native engine by path.

**Tech Stack:** Electron 40, TypeScript, Jest (jsdom), webpack, C11 + miniaudio (Zig on Windows, clang on Mac).

**Spec:** `docs/superpowers/specs/2026-12-21-metronome-design.md`

## Global Constraints

- Tempo 30 to 300 BPM, whole numbers, default 100.
- Meters: `2/4`, `3/4`, `4/4`, `5/4`, `6/8`, `7/8`; default `4/4`. 6/8 and 7/8 click every 8th note at the set BPM; accent on beat 1 only.
- Sounds: Click, Woodblock, Cowbell, Beep, Kit hi-hat. Default Woodblock. Kit hi-hat falls back to Click when the kit has no closed hi-hat.
- Click volume is its own setting (0 to 1, default 0.8) and is not affected by master volume.
- Settings saved under the store key `metronome`; the metronome always starts stopped.
- Keyboard: `M` toggles start/stop; ignored when the key event target is an INPUT, SELECT, TEXTAREA or BUTTON, and ignored on key repeat (same rule as the drum keys).
- Tap tempo: 4 taps needed; a gap over 2000 ms starts a new count.
- Every new UI string goes through `t()` and gets Brazilian Portuguese (`src/renderer/i18n/pt-br.ts`) and Spanish (`src/renderer/i18n/es.ts`) entries; the `Message` type enforces this.
- Clicks never appear in the timeline (ring or strip).
- The app's smallest window is 900 × 600; the bar must fit between the wordmark and the connection/latency corner at that size.
- TDD, conventional commits, no Co-Authored-By/session/"Generated with" lines (user's rule). One PR for the branch `feat/metronome`.

## Review Focus

1. **A late timer in Standard mode** (window in background, busy main thread): a click whose time has passed must be skipped, never played late. Test in Task 5.
2. **Kit change while the metronome runs in Low/Ultra low:** `unload-all` frees the click samples; the click must go silent without touching freed memory, then resume on beat 1 with the reloaded ids. Tests in Task 2 (C) and Task 6 (controller).
3. **Typing a tempo:** typing "1" on the way to "120" must not set 30 BPM. The field commits on Enter or blur only, and out-of-range values clamp to 30..300. Test in Task 7.
4. **300 BPM with long sounds:** a click still sounding when the next beat comes must not cut it off or steal a drum voice. Test in Task 2.
5. **Corrupt or old stored settings:** any bad field falls back to its default; the rest are kept. Test in Task 4.

---

### Task 1: Built-in click sounds and the `click://` route

**Files:**
- Create: `scripts/make-clicks.mjs`, `assets/clicks/*.wav` (8 files), `src/main/click-sounds.ts`, `src/main/__tests__/click-sounds.test.ts`
- Modify: `src/main/main.ts` (register and handle the `click` scheme), `src/main/native-audio-ipc.ts` (accept `click://` in `load`), `forge.config.ts` (ship `assets/clicks` as `resources/clicks`)

**Interfaces:**
- Produces: files `assets/clicks/{click,woodblock,cowbell,beep}.wav` and `…-accent.wav`; URLs `click://<name>.wav`.
- Produces: `clicksRootFor(isPackaged: boolean, devRoot: string, resourcesPath: string): string` (packaged → `<resources>/clicks`, dev → `<devRoot>/assets/clicks`); `resolveClickPath(root: string, url: string): string | null`.

- [ ] **Step 1: Write the failing tests** in `click-sounds.test.ts`:
  - `resolveClickPath(root, 'click://woodblock.wav')` → `path.join(root, 'woodblock.wav')`.
  - Returns `null` for `click://../x.wav`, `click://a/b.wav`, `click://Wood.wav`, `click://x.mp3`, `kit://a/b.wav`, `click://%2e%2e.wav`. Only names matching `/^[a-z-]+\.wav$/` pass.
  - `clicksRootFor(true, '/dev', '/res')` → `/res/clicks`; `clicksRootFor(false, '/dev', '/res')` → `/dev/assets/clicks`.
  - The native `load` IPC handler (test through `registerNativeAudioIpc` with a fake `ipcMain` and fake sidecar, as the existing IPC tests do) passes the resolved click path to `sidecar.load` for `click://beep.wav`, and still rejects a path outside both roots.
- [ ] **Step 2: Run** `npx jest src/main/__tests__/click-sounds.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `click-sounds.ts`. In `main.ts`, add `click` to `registerSchemesAsPrivileged` with the same privileges as `kit`, and `protocol.handle('click', …)` serving `resolveClickPath` hits with `net.fetch(pathToFileURL(file))`, 404 otherwise. Change `registerNativeAudioIpc` to take a `getClicksRoot: () => string` parameter and try `resolveClickPath` when `resolveKitPath` returns null.
- [ ] **Step 4: Write `scripts/make-clicks.mjs`.** It writes 48 kHz mono 16-bit PCM WAVs, each ≤ 0.2 s with a fast attack and exponential decay. The accent version of each is higher (×1.5 frequency) and peaks at 0 dBFS; the normal version peaks at −4 dBFS. Suggested voices: click = 2 ms noise burst through a 3 kHz band; woodblock = 900 Hz + 2.1 kHz sines, 40 ms decay; cowbell = 540 Hz + 800 Hz squares, 120 ms decay; beep = 1 kHz sine, 60 ms. Run it once and commit the 8 WAVs. In `forge.config.ts`, add `path.join(__dirname, 'assets', 'clicks')` to `extraResource` in both places it is set.
- [ ] **Step 5: Run** `npx jest src/main` and `npx tsc --noEmit`. Expected: PASS. Then run `npm run package`. Expected: `out/DrumCompanion-win32-x64/resources/clicks/woodblock.wav` exists.
- [ ] **Step 6: Commit** `feat: add built-in click sounds and serve them to both audio engines`

### Task 2: Metronome in the C engine

**Files:**
- Modify: `native/engine.c`

**Interfaces:**
- Produces commands, which send no reply and report errors as `{"event":"error","cmd":"metro",…}` like `play`:
  - `metro <bpm 30..300 float> <beatsPerBar 1..16> <accentSampleId> <beatSampleId> <accentGain 0..16> <beatGain 0..16>`
  - `metro-stop`
- Produces `stats` fields: `"metroOn":bool`, `"metroBeats":<beats fired since start, uint64>`, `"metroBarBeat":<0-based index in bar of last fired beat>`, `"metroFramesSinceBeat":<frames since last fired beat>`.

Design (an algorithm the tests do not determine):
- New `Cmd` types `CMD_METRO`, `CMD_METRO_STOP`, carried through the ring. The extra fields go on `Cmd`: `bpm`, `beats`, a second sample id, a second gain.
- `Mixer` gains `uint64_t frame` (absolute frames rendered, incremented at the end of `mixer_render`), a `Metro` struct, and `Voice clicks[4]` with a `uint32_t delay` field (frames to wait inside the current block before starting).
- Beat k plays at `anchorFrame + llround((k - anchorIndex) * framesPerBeat)`, where `framesPerBeat = ENGINE_RATE * 60.0 / bpm` is a `double`. It is never accumulated.
- `CMD_METRO` when stopped: anchor = current `frame`, index 0, so the first beat (accent) is at this block's frame 0. When running: the beat already due keeps its frame. Make it the new anchor (`anchorFrame` = its frame, `anchorIndex` = its index, the new `framesPerBeat` after it). If `beats` changed, that beat becomes bar beat 0. New sample ids and gains apply from that beat.
- In `mixer_render`, start each beat that falls inside `[frame, frame + frames)` on a free click voice (or the oldest if all 4 are busy), with `delay = beatFrame - frame`. Click voices are summed into the output after the master gain multiply and before `soft_clip`. Read the sample through `g_slots` with acquire, like `mixer_play`; a NULL slot plays nothing but the beat still counts.
- `mixer_kill_all` also clears click voices. `device_close` sets the metronome off.
- The audio thread publishes `metroOn`, `metroBeats`, `metroBarBeat` and last-beat absolute frame in atomics for `stats`.

- [ ] **Step 1: Write the failing self-test checks** in `selftest()`, using `st_publish`, `st_reset` and `mixer_process` with `BLOCK`-sized calls:
  - **Exact frames over 10 minutes:** at 97 BPM (a fractional number of frames per beat), 4/4, a 1-frame impulse sample. Render 10 minutes in 128-frame blocks. Every non-zero output frame k is exactly `llround(n * 48000*60/97.0)` for consecutive n, and the count is the expected number of beats.
  - **Accent:** beat 0 of each bar uses the accent sample, others the beat sample (distinct impulse heights).
  - **Retempo on the next beat:** at 120 BPM, send `metro` 180 BPM midway between beats 2 and 3. Beat 3 stays at `3*24000`; beat 4 is at `3*24000 + 16000`.
  - **Master does not touch the click:** `master 0` → click impulses still at full height; drum `play` output is 0.
  - **300 BPM overlap:** with a 0.25 s click sample, 300 BPM: consecutive clicks overlap and both sound in full. A drum voice playing throughout stays active (no stealing).
  - **`metro-stop`:** no click after the stop block.
  - **`unload-all` while running** (reuse the fake audio thread and poison quarantine): no violations, and beats keep counting with silence.
  - **Bad commands:** `metro 20 4 0 0 1 1`, `metro 120 0 …` and `metro 120 4 0 0 17 1` produce an error event and change nothing.
  - **`device_close`** turns the metronome off.
- [ ] **Step 2: Run** `npm run build:engine`. Expected: build OK and the self-test FAILs on the new checks.
- [ ] **Step 3: Implement** per the design above, plus `cmd_metro` and `cmd_metro_stop` in `dispatch` (rejecting with `event_error` when `!g_devOpen`, like `play`), and the `stats` fields.
- [ ] **Step 4: Run** `npm run build:engine`. Expected: `selftest passed`, with all earlier checks still passing. Also run the self-test in WSL Ubuntu with `cc -std=gnu11 -ffp-contract=off -O2 native/engine.c -lm -lpthread -ldl && ./a.out --selftest`, as in the Mac work, so it is checked with a second compiler before Mac CI.
- [ ] **Step 5: Commit** `feat: count beats in the native engine and play an exact metronome click`

### Task 3: Metronome commands through the sidecar and IPC

**Files:**
- Modify: `src/main/native-audio.ts`, `src/shared/ipc.ts`, `src/main/native-audio-ipc.ts`, `src/main/preload.ts`, `src/renderer/audio/native-audio-engine.ts` (`NativeBridge` and `createIpcBridge` only)
- Test: `src/main/__tests__/native-audio.test.ts`

**Interfaces:**
- Produces: `NativeAudioSidecar.metro(bpm: number, beats: number, accentId: number, beatId: number, accentGain: number, beatGain: number): boolean`, and `NativeAudioSidecar.metroStop(): boolean`.
- Produces: `IPC.native.metro = 'native-audio:metro'`, `IPC.native.metroStop = 'native-audio:metro-stop'`; `NativeIpcApi.metro(...)` and `NativeIpcApi.metroStop(): void`; `NativeBridge.metro(...)` and `NativeBridge.metroStop(): void`.

- [ ] **Step 1: Failing tests** with the existing fake child:
  - `metro(120, 4, 16376, 16377, 0.8, 0.8)` writes exactly `metro 120 4 16376 16377 0.8 0.8\n`.
  - `metroStop()` writes `metro-stop\n`.
  - `metro` returns `false` and writes nothing for bpm `NaN`, bpm 29, beats 0, a non-integer id, or a gain outside 0..16 (use `formatGain`).
  - Neither writes while stopping or after exit, like `play`.
- [ ] **Step 2: Run** `npx jest src/main/__tests__/native-audio.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** using the existing `send()`. Wire `ipcMain.on` for both, preload `ipcRenderer.send`, and the bridge methods.
- [ ] **Step 4: Run** `npx jest src/main` and `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: send metronome commands to the native engine`

### Task 4: Metronome settings, beat clock and tap tempo

**Files:**
- Create: `src/renderer/metronome/metronome-settings.ts`, `src/renderer/metronome/beat-clock.ts`, `src/renderer/metronome/tap-tempo.ts`
- Test: `src/renderer/metronome/__tests__/metronome-core.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export const METERS = ['2/4', '3/4', '4/4', '5/4', '6/8', '7/8'] as const;
  export type Meter = (typeof METERS)[number];
  export const CLICK_SOUNDS = ['click', 'woodblock', 'cowbell', 'beep', 'kit-hihat'] as const;
  export type ClickSound = (typeof CLICK_SOUNDS)[number];
  export interface MetronomeSettings { bpm: number; meter: Meter; sound: ClickSound; volume: number }
  export const DEFAULT_METRONOME: MetronomeSettings; // { bpm: 100, meter: '4/4', sound: 'woodblock', volume: 0.8 }
  export const BPM_MIN = 30, BPM_MAX = 300;
  export function beatsPerBar(meter: Meter): number;            // numerator
  export function clampBpm(v: number): number;                  // round, then clamp 30..300
  export function parseMetronomeSettings(v: unknown): MetronomeSettings;
  export class BeatClock {
    constructor(startTime: number, bpm: number);
    beatTime(index: number): number;              // seconds
    retempo(bpm: number, now: number): void;      // anchors at the first beat at or after now
    beatsIn(from: number, to: number): number[];  // indices with from <= time < to
  }
  export class TapTempo { tap(nowMs: number): number | null }   // BPM after 4+ taps, else null
  ```
- [ ] **Step 1: Failing tests:**
  - `parseMetronomeSettings` keeps valid fields and replaces each bad one with its default: `{bpm:'x', meter:'9/4', sound:'gong', volume:3}` → `DEFAULT_METRONOME` with volume clamped to 1. `undefined` → defaults. A bpm of 120.4 → 120.
  - `beatsPerBar('6/8') === 6`, `('7/8') === 7`.
  - `new BeatClock(10, 120).beatTime(1000) === 10 + 500` exactly (no accumulation).
  - `retempo(180, 11.2)` on a 120 BPM clock started at 10: beat 3 stays at 11.5 and beat 4 is at 11.5 + 1/3.
  - `beatsIn(10.4, 11.6)` on a 120 BPM clock from 10 → `[1, 2, 3]`.
  - `TapTempo`: taps at 0, 500, 1000 → `null`; a 4th at 1500 → 120. Then a tap 2500 ms later → `null` (new count). Taps giving 20 BPM clamp to 30.
- [ ] **Step 2: Run** `npx jest src/renderer/metronome`. Expected: FAIL.
- [ ] **Step 3: Implement.** TapTempo averages the intervals of the last 4 taps (up to 3 intervals), then applies `clampBpm(60000 / avg)`.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat: add metronome settings, beat clock and tap tempo`

### Task 5: Both audio engines play the click

**Files:**
- Modify: `src/renderer/audio/audio-engine.ts`, `src/renderer/audio/native-audio-engine.ts`
- Create: `src/renderer/metronome/click-samples.ts`
- Test: `src/renderer/audio/__tests__/audio-engine.test.ts`, `src/renderer/audio/__tests__/native-audio-engine.test.ts`; update every test fake that implements `AudioEngine`

**Interfaces:**
- Consumes: Task 4 types and `BeatClock`; Task 3 `NativeBridge.metro`/`metroStop`; Task 1 URLs.
- Produces on `AudioEngine`:
  ```ts
  startMetronome(plan: ClickPlan): void;   // start, or change from the next beat if running
  stopMetronome(): void;
  metronomePosition(): Promise<BeatPosition | null>;  // null when not running
  hasKitHihat(): boolean;
  ```
  where, in `click-samples.ts`:
  ```ts
  export interface ClickPlan { bpm: number; beatsPerBar: number; sound: ClickSound; volume: number }
  export interface BeatPosition { barBeat: number; msSinceBeat: number }
  export const ACCENT_GAIN = 1, BEAT_GAIN = 0.6;   // applied on top of volume for kit-hihat only
  export function clickUrls(sound: Exclude<ClickSound, 'kit-hihat'>): { accent: string; beat: string };
  export const NATIVE_CLICK_IDS: Record<Exclude<ClickSound, 'kit-hihat'>, { accent: number; beat: number }>; // 16376..16383
  export const NATIVE_KIT_SAMPLE_LIMIT = 16376;
  export function kitHihatPath(kit: KitDefinition): string | null; // 'hihat-closed' head, layer containing velocity 100, first sample
  ```
- [ ] **Step 1: Failing tests, Web Audio** (fake `AudioContext` with a controllable `currentTime` and recorded `start(when)` calls, plus Jest fake timers):
  - `startMetronome({bpm:120, beatsPerBar:4, sound:'woodblock', volume:0.8})`, then advance the timers 1 s: sources started at exactly `t0, t0+0.5, t0+1.0` (± 0). The first uses the accent buffer and the others the beat buffer. Click gain nodes connect to the destination, not to master.
  - **Review Focus 1:** freeze timers for 2 s while `currentTime` moves on, then resume. The missed beats are not started, and the next one starts at its exact grid time.
  - Tempo change while running takes effect from the next beat (uses `BeatClock.retempo`).
  - `stopMetronome` stops scheduling and stops the already scheduled sources.
  - `kit-hihat` uses the kit's closed hi-hat buffer with gains `0.8*ACCENT_GAIN` and `0.8*BEAT_GAIN`. On a kit without one it uses Click.
  - `release()` stops the metronome.
- [ ] **Step 2: Failing tests, native** (existing fake bridge):
  - `loadKit` refuses more than `NATIVE_KIT_SAMPLE_LIMIT` samples. After loading the kit it loads the 8 click files to their `NATIVE_CLICK_IDS` via `click://` URLs.
  - `startMetronome` with woodblock sends `metro(120, 4, accentId, beatId, 0.8, 0.8)`. With kit-hihat it sends the kit hi-hat's sample id for both, with gains `0.8*ACCENT_GAIN`, `0.8*BEAT_GAIN`.
  - `metronomePosition()` maps `stats` `metroBarBeat`/`metroFramesSinceBeat` to `{ barBeat, msSinceBeat: frames / sampleRate * 1000 }`, and returns `null` when `metroOn` is false.
- [ ] **Step 3: Run** `npx jest src/renderer/audio`. Expected: FAIL.
- [ ] **Step 4: Implement.** Web: a 25 ms `setInterval` look-ahead scheduling beats in `[currentTime, currentTime + 0.1)` with `BeatClock`, skipping beats whose time is before `currentTime`. Click buffers are decoded once from `click://` and kept across `release()`. Native: as in the interfaces.
- [ ] **Step 5: Run** `npx jest` and `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 6: Commit** `feat: play the metronome click in both audio engines`

### Task 6: Metronome controller

**Files:**
- Create: `src/renderer/metronome/metronome-controller.ts`
- Modify: `src/renderer/audio/engine-controller.ts`
- Test: `src/renderer/metronome/__tests__/metronome-controller.test.ts`, `src/renderer/audio/__tests__/engine-controller.test.ts`

**Interfaces:**
- Consumes: Task 4 settings, Task 5 `AudioEngine` methods.
- Produces on `EngineController`: `onAudioReady(cb: () => void): void` (fires after a successful `switchEngine` and after each successful kit load), `onAudioBusy(cb: () => void): void` (fires when a switch or kit load starts), `onAudioFailed(cb: () => void): void` (fires in `onNativeFailure`).
- Produces:
  ```ts
  export interface MetronomeView { setRunning(on: boolean): void; showBeat(barBeat: number | null): void; setSettings(s: MetronomeSettings): void; setKitHihatMissing(missing: boolean): void }
  export class MetronomeController {
    constructor(deps: { engine: () => AudioEngine; view: MetronomeView; save: (s: MetronomeSettings) => void; initial: MetronomeSettings });
    readonly settings: MetronomeSettings;
    get running(): boolean;
    toggle(): void;
    update(patch: Partial<MetronomeSettings>): void;  // clamps, saves, re-sends if running
    audioBusy(): void; audioReady(): void; audioFailed(): void;
  }
  ```
- [ ] **Step 1: Failing tests** (fake engine and view, fake timers):
  - `toggle()` while ready calls `startMetronome` with a plan from the settings (`beatsPerBar` from the meter) and `view.setRunning(true)`. A second `toggle()` calls `stopMetronome` and `setRunning(false)`.
  - `update({bpm: 400})` saves bpm 300 and, while running, calls `startMetronome` again.
  - **Review Focus 2:** `audioBusy()` while running calls `stopMetronome` but stays running, and `audioReady()` calls `startMetronome` again from beat 1.
  - Toggle on while busy: running, no engine call until `audioReady()`.
  - `audioFailed()` stops it and calls `setRunning(false)`; a later `audioReady()` does not restart it.
  - `audioReady()` calls `view.setKitHihatMissing(!engine.hasKitHihat())`.
  - While running, `metronomePosition` is polled every 250 ms and `showBeat` gets `barBeat`. When stopped, `showBeat(null)`.
  - `EngineController` fires `onAudioBusy`/`onAudioReady` around `switchEngine` and `changeKit`, and `onAudioFailed` from `onNativeFailure`.
- [ ] **Step 2: Run** `npx jest src/renderer/metronome src/renderer/audio/__tests__/engine-controller.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Between polls the view lights the beat predicted from `msSinceBeat` and bpm (a `requestAnimationFrame` loop in the view or the controller; the builder's call).
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat: keep the metronome running across kit and audio mode changes`

### Task 7: The bar, keyboard shortcut and wiring

**Files:**
- Create: `src/renderer/ui/metronome-bar.ts`, `src/renderer/ui/__tests__/metronome-bar.test.ts`
- Modify: `src/renderer/index.html` (add `<div id="metronome" class="metronome-bar"></div>` inside `.kit-frame`), `src/renderer/styles/main.css`, `src/renderer/renderer.ts` (create the controller, load and save `metronome`, wire engine hooks, `M` key), `src/renderer/i18n/pt-br.ts`, `src/renderer/i18n/es.ts`

**Interfaces:**
- Consumes: Task 6 `MetronomeController`/`MetronomeView`, Task 4 `TapTempo`, `METERS`, `CLICK_SOUNDS`.
- Produces: `class MetronomeBar implements MetronomeView { constructor(host: HTMLElement, handlers: { toggle(): void; update(p: Partial<MetronomeSettings>): void; tap(): void }) }`.

- [ ] **Step 1: Failing tests** (jsdom):
  - It renders, in order: the start/stop button (`aria-pressed` follows `setRunning`; label "Start metronome"/"Stop metronome"), the tempo input, −, +, Tap, one light per beat of the meter, then a sound select (5 options, labels Click, Woodblock, Cowbell, Beep, Kit hi-hat), a meter select (6 options), a volume slider and a ⚙ button.
  - − and + call `update({bpm: bpm∓1})`.
  - **Review Focus 3:** typing "1" fires no update. Enter or blur with "120" fires `update({bpm:120})`; with "999" it fires `update({bpm:300})`, and the field shows 300 after `setSettings`.
  - `showBeat(0)` marks light 0 on; beat 0's light always has the `first` class; `showBeat(null)` clears all.
  - `setKitHihatMissing(true)` sets the Kit hi-hat option's title to the translated "This kit has no closed hi-hat, so Kit hi-hat plays Click."
  - The ⚙ button toggles a `more-open` class on the bar.
  - Renderer key handling, tested through an exported `metronomeKey(event): boolean` helper: `m`/`M` → true; with an INPUT target or `repeat` → false.
- [ ] **Step 2: Run** `npx jest src/renderer/ui/__tests__/metronome-bar.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the bar, the translations, CSS and wiring. CSS: absolute, `top: 16px`, centred, styled like the existing toolbar and panels (`--panel-glass`, `--stroke`, `--accent` for the lit beat and the play button). Below 1180 px window width, sound, meter and volume are hidden unless the bar has `more-open`; the ⚙ button shows only at that width. In `renderer.ts`, load `metronome` with the other stored settings and save with `debounced` like `soundSettings`. Add the `M` check before `KEYBOARD_MAP` in the keydown handler.
- [ ] **Step 4: Run** `npx jest` and `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Check by eye.** Run `npm start`. Take screenshots at 1440 × 900 and 900 × 600 (smallest): the bar must not overlap the wordmark or the connection/latency corner, and at 900 wide ⚙ must show the hidden controls.
- [ ] **Step 6: Commit** `feat: add the metronome bar with tap tempo and the M shortcut`

### Task 8: Packaged-app check, docs and PR

**Files:**
- Modify: `scripts/smoke-test.mjs`, `README.md`

- [ ] **Step 1: Extend the smoke test.** In `AUDIO_PROBE`, after `open`: `load(16383, 'click://woodblock.wav')`, then `metro(120, 4, 16383, 16383, 0.5, 0.5)`, wait 1 s, then read `stats`. Add the check `'the native metronome clicks': stats.metroOn && stats.metroBeats >= 2`. Then `metroStop`.
- [ ] **Step 2: Run** `npm run package`, then `node scripts/smoke-test.mjs out/DrumCompanion-win32-x64/DrumCompanion.exe`. Expected: every check `ok`, exit 0.
- [ ] **Step 3: README:** add the metronome to the features list and the usage section (bar, `M`, Tap, sounds); add `scripts/make-clicks.mjs` to the scripts list.
- [ ] **Step 4: Full check.** Run in one call, in parallel: `npx tsc --noEmit`, `npx jest`, and `npm run build:engine`. Expected: all pass.
- [ ] **Step 5: Manual check by ear** on the user's PC, in Standard, Low and Ultra low. Check the click is steady at 60, 120 and 240 BPM, and that a kit change while playing resumes on beat 1. The user confirms.
- [ ] **Step 6: Commit, push, PR.** `docs: describe the metronome` and the smoke test commit `ci: check the native metronome in the packaged app`. Open the PR to `main`. Then run the **Release** workflow by hand on the branch (`gh workflow run release.yml --ref feat/metronome`) so the Mac builds and smoke tests run. Expected: all jobs green.
