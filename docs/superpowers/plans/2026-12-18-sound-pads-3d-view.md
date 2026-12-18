# Built-in Drum Sounds, Tap-to-Learn Pads and 3D Stage View: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** DrumCompanion plays realistic sampled drum kits from the user's DTX432K, learns the pads with a "hit each pad" setup, and shows a live 3D stage view of the kit.

**Architecture:** MIDI (Web MIDI, renderer) → `resolveHit` (learned pad map + hi-hat openness) → audio first (`WebAudioEngine` playing decoded SFZ kits), then visuals (`StageScene`, three.js). Kits live on disk and are served to the renderer by a restricted `kit://` protocol in the main process. Pure logic (SFZ parsing, layer selection, hit resolution, setup state machine, path guard) is unit tested; WebGL and real audio are checked by running the app.

**Tech Stack:** Electron 40 + Electron Forge (webpack), TypeScript, vanilla DOM, Jest (ts-jest, jsdom), Web Audio API, three.js (npm).

**Spec:** `docs/superpowers/specs/2026-12-18-sound-pads-3d-view-design.md`. The approved look is in `docs/superpowers/specs/assets/kit-3d-stage-mockup.html`.

## Global Constraints

- Branch: `feat/sound-pads-3d-view`. Conventional Commits. Test-driven: write the test first (AGENTS.md).
- Tests live in `src/**/__tests__/*.test.ts` (jest roots = `src`). Run all tests with `npx jest`.
- No CDN or network at runtime: three.js comes from npm and is bundled by webpack.
- Samples are never committed to git: `kits/` is git-ignored (already in `.gitignore`).
- Audio is triggered **before** any visual work in the MIDI callback; nothing is fetched or decoded on a hit.
- **Low glow:** bloom threshold ~0.99, strength ~0.08 (or no bloom). Head flash ≤ 0.18 emissive intensity, cymbal flash ≤ 0.15.
- The layout is mirrored: hi-hat and snare on the screen's left; ride and floor tom on the right.
- Hi-hat open threshold: default 64 (0–127). The CC 4 direction is not assumed; it's learned in the setup (Task 7).
- `AudioContext({ latencyHint: 'interactive' })`.
- Keep each kit's license file in its folder, and show credits in Settings.

## Review Focus

1. **No kits downloaded yet** (`kits/` missing or empty): the app starts, visuals and the setup flow work, and Settings shows "No kits found: run `npm run fetch-kits`". Nothing crashes. (Task 9 test)
2. **A kit with a missing or undecodable sample file:** loading rejects with a message naming the file, and the previously loaded kit keeps playing. (Task 6 test)
3. **Velocity extremes and gaps** (1, 127, or a velocity no layer covers): the nearest layer is chosen and nothing goes silent. (Task 4 test)
4. **Fast rolls on one pad** (dozens of hits per second): voices per sound are capped at 8, the oldest fades out, and memory doesn't grow. (Task 6 test)
5. **Audio context suspended until a user gesture:** the first MIDI hit or key press resumes it, and that hit still sounds. (Task 6 test)

---

## File Structure

```
src/main/
  main.ts                     (modify) register kit:// protocol, list-kits IPC
  kit-protocol.ts             (create) resolveKitPath(), listKitsIn(), protocol handler
  preload.ts                  (modify) expose listKits()
  __tests__/kit-protocol.test.ts
src/renderer/
  midi/midi-manager.ts        (modify) control-change events
  midi/midi-types.ts          (modify) MIDIControlEvent
  pads/pad-types.ts           (create) PadZone, PadHit, PadMap
  pads/resolve-hit.ts         (create) resolveHit(), HihatState
  pads/pad-map-store.ts       (create) serialize/deserialize PadMap
  pads/pad-setup.ts           (create) tap-to-learn state machine
  pads/__tests__/*.test.ts
  audio/sfz-parser.ts         (create)
  audio/kit-model.ts          (create) buildKit(), pickSample()
  audio/audio-engine.ts       (create) AudioEngine interface + WebAudioEngine
  audio/__tests__/*.test.ts
  scene/stage-scene.ts        (create) StageScene (three.js), port of the mockup
  scene/kit-builders.ts       (create) drum(), cymbal(), hihat(), stands
  scene/materials.ts          (create) procedural textures + materials
  scene/hit-motion.ts         (create) pure per-piece animation math
  scene/__tests__/hit-motion.test.ts
  ui/pad-setup-overlay.ts     (create)
  ui/sound-settings.ts        (create) kit picker, volumes, threshold, credits
  ui/__tests__/*.test.ts
  renderer.ts                 (modify) wiring
  index.html, styles/*.css    (modify)
  drums/drum-kit-renderer.ts, drums/drum-pieces.ts (delete in Task 9)
kits/<kit-id>/                (git-ignored) SFZ + samples + LICENSE + drumcompanion.json
scripts/fetch-kits.mjs        (create)
scripts/kits.json             (create) kit ids, download URLs, archive layout
```

---

### Task 1: MIDI control-change events

**Files:**
- Modify: `src/renderer/midi/midi-types.ts`, `src/renderer/midi/midi-manager.ts`
- Test: `src/renderer/midi/__tests__/midi-manager.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface MIDIControlEvent { controller: number; value: number; channel: number; timestamp: number; }
  export type ControlCallback = (event: MIDIControlEvent) => void;
  // MIDIManager
  onControlChange(callback: ControlCallback): void;
  ```

- [ ] **Step 1: Write the failing tests** in the existing test file, using its existing fake-input pattern:
  - `emits control change for 0xB0 messages`: send `[0xB0, 4, 90]`, then expect the callback to have been called with `{ controller: 4, value: 90, channel: 0 }` (`expect.objectContaining`).
  - `reports channel for control change`: `[0xB9, 4, 10]` → `channel: 9`.
  - `does not emit notes for control change`: the note callback is not called for `[0xB0, 4, 90]`.
- [ ] **Step 2: Run** `npx jest src/renderer/midi`. Expected: the 3 new tests FAIL (`onControlChange is not a function`).
- [ ] **Step 3: Implement** a `CONTROL_CHANGE = 0xb0` branch in `handleMessage`, plus `controlCallbacks` and `onControlChange`. Clear them in `destroy()`.
- [ ] **Step 4: Run** `npx jest src/renderer/midi`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat(midi): emit control change events`.

---

### Task 2: Pad zones and hit resolution

**Files:**
- Create: `src/renderer/pads/pad-types.ts`, `src/renderer/pads/resolve-hit.ts`, `src/renderer/pads/pad-map-store.ts`
- Test: `src/renderer/pads/__tests__/resolve-hit.test.ts`, `src/renderer/pads/__tests__/pad-map-store.test.ts`

**Interfaces:**
- Consumes: `DrumPieceId` from `drums/drum-types.ts`.
- Produces:
  ```ts
  export type PadZone = 'head' | 'rim' | 'bell' | 'edge';
  export interface PadHit { piece: DrumPieceId; zone: PadZone; }
  export interface PadMap { notes: Map<number, PadHit>; hihatController: number | null; hihatInverted: boolean; }
  export interface HihatState { value: number; }           // last CC value, starts at the "closed" end
  export function resolveHit(map: PadMap, note: number, hihat: HihatState, threshold: number): PadHit | undefined;
  export function hihatOpenness(map: PadMap, hihat: HihatState): number;  // 0 closed … 1 open
  export function serializePadMap(map: PadMap): unknown;
  export function deserializePadMap(data: unknown): PadMap | null;   // null on invalid data
  export function padMapFromDrumMap(map: DrumMap): PadMap;           // migration from the old preset map
  ```
- Rule: a note learned as `hihat-closed` or `hihat-open` resolves by openness. `hihatOpenness >= threshold/127` → `hihat-open`, else `hihat-closed`. `hihatInverted` flips the CC direction (learned in Task 7). With no controller (`hihatController === null`), learned pieces are used as-is.

- [ ] **Step 1: Write the failing tests:**
  - `returns undefined for unknown note`.
  - `returns learned piece and zone` (note 40 → `{ piece: 'snare', zone: 'rim' }`).
  - `hi-hat note resolves to open when openness above threshold` (controller 4, value 20, `hihatInverted: true` → openness ≈ 0.84 → `hihat-open`).
  - `hi-hat note resolves to closed when pedal down`.
  - `hi-hat pieces unchanged when no controller`.
  - `serialize/deserialize round-trips`, `deserialize returns null for garbage` (`42`, `{}`, `{ notes: 'x' }`).
  - `padMapFromDrumMap maps every note with zone head`.
- [ ] **Step 2: Run** `npx jest src/renderer/pads`. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** the three files to those signatures.
- [ ] **Step 4: Run** `npx jest src/renderer/pads`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(pads): pad zones and hit resolution with hi-hat openness`.

---

### Task 3: SFZ parser

**Files:**
- Create: `src/renderer/audio/sfz-parser.ts`
- Test: `src/renderer/audio/__tests__/sfz-parser.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface SfzRegion { sample: string; lokey: number; hikey: number; lovel: number; hivel: number;
    seqLength: number; seqPosition: number; group: number | null; offBy: number | null; volume: number; }
  export function parseSfz(text: string): SfzRegion[];
  ```
- Supported: headers `<control>`, `<global>`, `<group>`, `<region>` (each opcode is inherited global → group → region). Opcodes: `sample`, `key` (sets lokey and hikey), `lokey`, `hikey`, `lovel` (default 1), `hivel` (default 127), `seq_length` (default 1), `seq_position` (default 1), `group`, `off_by`, `volume` (dB, default 0), and `default_path` (in `<control>`, prefixed to `sample`). Keys can be numbers or note names (`c1` = 24, `c#1`, `db1`; middle C `c4` = 60). Comments `//` to end of line. **Sample paths can contain spaces:** a `sample=` value runs until the next ` <opcode>=` or the end of the line. Backslashes become `/`. Other opcodes are ignored.

- [ ] **Step 1: Write the failing tests:**
  - `parses a minimal region`.
  - `inherits group opcodes into regions`.
  - `region overrides group`.
  - `key sets lokey and hikey`.
  - `note names` (`c4` → 60, `f#2` → 42, `eb1` → 27).
  - `default_path prefixes samples`.
  - `sample paths with spaces` (`sample=Kick Hard 01.wav lovel=100` → sample `Kick Hard 01.wav`, lovel 100).
  - `backslashes normalized`.
  - `ignores comments and unknown opcodes`.
  - `seq and choke opcodes`.
  - `returns [] for empty text`.
- [ ] **Step 2: Run** `npx jest src/renderer/audio/__tests__/sfz-parser.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `parseSfz` (a tokenizer over header and opcode boundaries, then an inheritance stack).
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(audio): minimal SFZ parser`.

---

### Task 4: Kit model and sample selection

**Files:**
- Create: `src/renderer/audio/kit-model.ts`
- Test: `src/renderer/audio/__tests__/kit-model.test.ts`

**Interfaces:**
- Consumes: `SfzRegion` (Task 3), `PadHit`/`PadZone` (Task 2).
- Produces:
  ```ts
  export type SoundKey = `${DrumPieceId}:${PadZone}`;      // e.g. 'snare:rim'
  export interface KitMapping { id: string; name: string; sfz: string; credits: string; sounds: Partial<Record<SoundKey, number[]>>; } // drumcompanion.json: SoundKey -> SFZ keys
  export interface Layer { lovel: number; hivel: number; samples: string[]; volumeDb: number; }   // samples = round robins, in seq order
  export interface KitSound { layers: Layer[]; chokeGroup: number | null; chokedBy: number | null; }
  export interface KitDefinition { id: string; name: string; credits: string; sounds: Map<SoundKey, KitSound>; samplePaths: string[]; }
  export function buildKit(mapping: KitMapping, regions: SfzRegion[]): KitDefinition;
  export function soundKeyFor(kit: KitDefinition, hit: PadHit): SoundKey | undefined;   // falls back to `${piece}:head`
  export interface RoundRobin { next(key: SoundKey, layerIndex: number, count: number): number; }
  export function createRoundRobin(): RoundRobin;
  export function pickSample(kit: KitDefinition, key: SoundKey, velocity: number, rr: RoundRobin): { path: string; volumeDb: number } | undefined;
  ```
- `pickSample` uses the layer containing the velocity. If none contains it, it uses the layer with the nearest `lovel`/`hivel` boundary. `samplePaths` holds the unique paths that are referenced.

- [ ] **Step 1: Write the failing tests:**
  - `builds layers sorted by velocity`.
  - `groups round robins by seq_position`.
  - `soundKeyFor falls back to head` (`snare:rim` missing → `snare:head`).
  - `pickSample picks the layer for the velocity`.
  - `pickSample cycles round robins` (3 calls → 3 different paths, the 4th repeats the 1st).
  - **Review Focus 3:** `velocity 1 and 127 pick the edge layers`, and `velocity in a gap picks nearest layer` (layers 1–40 and 60–127, velocity 50 → a sample, not `undefined`).
  - `choke group carried from SFZ` (group 1 / off_by 2).
  - `samplePaths unique`.
- [ ] **Step 2: Run** `npx jest src/renderer/audio/__tests__/kit-model.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `kit-model.ts`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(audio): kit model with velocity layers and round robins`.

---

### Task 5: Kits on disk: download script, `kit://` protocol, list-kits IPC

**Files:**
- Create: `scripts/kits.json`, `scripts/fetch-kits.mjs`, `src/main/kit-protocol.ts`
- Modify: `src/main/main.ts`, `src/main/preload.ts`, `package.json` (script `fetch-kits`), and a `src/renderer/types.d.ts` or the existing global `electronAPI` declaration
- Test: `src/main/__tests__/kit-protocol.test.ts` (add `/** @jest-environment node */` at the top)
- Data (git-ignored): `kits/avl-black-pearl/drumcompanion.json`, `kits/salamander/drumcompanion.json`, written by the script from `scripts/kit-mappings/<id>.json` (create those; they are committed)

**Interfaces:**
- Produces:
  ```ts
  // kit-protocol.ts
  export function resolveKitPath(kitsRoot: string, url: string): string | null;  // 'kit://salamander/OH/kick 1.flac' -> absolute path, or null if outside kitsRoot
  export interface KitInfo { id: string; name: string; credits: string; }
  export function listKitsIn(kitsRoot: string): KitInfo[];                       // folders with a valid drumcompanion.json; [] if kitsRoot is missing
  export function kitsRootFor(isPackaged: boolean, appPath: string, userDataPath: string): string; // dev: <appPath>/kits ; packaged: <userData>/kits
  // preload -> window.electronAPI
  listKits(): Promise<KitInfo[]>;
  ```
- Main: `protocol.registerSchemesAsPrivileged([{ scheme: 'kit', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }])` before `ready`. Then `protocol.handle('kit', …)` returns `net.fetch(pathToFileURL(resolved))`, or 404 when `resolveKitPath` returns null. In dev, check the kits root resolves to the repo's `kits/`. Adjust `appPath` handling if Forge's webpack dev puts `app.getAppPath()` elsewhere.
- `scripts/kits.json`: `[{ id, name, url, archive: 'zip'|'tar.gz', subdir, license }]` for **AVL Drumkits Black Pearl (SFZ)** and **Salamander Drumkit (SFZ)**. Find the current official download URLs (bandshed.net/avldrumkits and github.com/endolith/Salamander-Drumkit or its release assets) while doing this task, and record them in this file. The script downloads to a temp file, unpacks into `kits/<id>/`, copies `scripts/kit-mappings/<id>.json` to `kits/<id>/drumcompanion.json`, and skips kits already present. Use `tar` (bundled with Windows 11) to unpack both formats.
- `scripts/kit-mappings/<id>.json` follows `KitMapping` (Task 4). Fill `sounds` by reading each kit's SFZ after downloading: kick, snare head/rim, hi-hat closed/open/pedal, 3 toms, crash head/edge, ride head/bell/edge. Copy the credits line from the kit's license or readme.

- [ ] **Step 1: Write the failing tests:**
  - `resolveKitPath decodes spaces`.
  - `resolveKitPath rejects ../ escape` (`kit://salamander/../../secret.txt` → null).
  - `rejects absolute and drive-letter paths` (`kit://C:/Windows/x` → null).
  - `rejects wrong scheme`.
  - `listKitsIn returns [] when root missing` (**Review Focus 1**).
  - `listKitsIn skips folders without valid drumcompanion.json` (use `fs.mkdtempSync` fixtures).
  - `kitsRootFor dev vs packaged`.
- [ ] **Step 2: Run** `npx jest src/main`. Expected: FAIL.
- [ ] **Step 3: Implement** `kit-protocol.ts`, register the protocol and the `list-kits` handler in `main.ts`, and expose `listKits` in preload.
- [ ] **Step 4: Run** `npx jest src/main`. Expected: PASS.
- [ ] **Step 5: Write the download script and mappings.** Run `npm run fetch-kits`. Expected: `kits/avl-black-pearl/` and `kits/salamander/` each contain a `.sfz`, samples, a license and `drumcompanion.json`. A second run prints "already present" for both.
- [ ] **Step 6: Verify** `git status` shows nothing under `kits/`.
- [ ] **Step 7: Commit** `feat(kits): kit download script, kit:// protocol and kit listing`.

---

### Task 6: Web Audio engine

**Files:**
- Create: `src/renderer/audio/audio-engine.ts`
- Test: `src/renderer/audio/__tests__/audio-engine.test.ts` (with a hand-written fake `AudioContext`: `createBufferSource`, `createGain`, `decodeAudioData`, `currentTime`, `state`, `resume`; plus a fake `fetch`)

**Interfaces:**
- Consumes: `parseSfz` (Task 3), `buildKit`/`soundKeyFor`/`pickSample`/`createRoundRobin`/`KitMapping` (Task 4), `PadHit` (Task 2).
- Produces:
  ```ts
  export interface LoadProgress { loaded: number; total: number; }
  export interface AudioEngine {
    loadKit(kitId: string, onProgress?: (p: LoadProgress) => void): Promise<void>;  // fetches kit://<id>/drumcompanion.json, the SFZ, all samples
    play(hit: PadHit, velocity: number): void;
    setMasterVolume(v: number): void;            // 0..1
    setPieceVolume(piece: DrumPieceId, v: number): void;  // 0..1
    currentKitId(): string | null;
    currentCredits(): string | null;
  }
  export class WebAudioEngine implements AudioEngine { constructor(ctx?: AudioContext, fetchFn?: typeof fetch); }
  export function velocityToGain(velocity: number): number;   // (v/127)^1.6, clamped 0..1
  export const MAX_VOICES_PER_SOUND = 8;
  export const VOICE_FADE_S = 0.03;
  ```
- Behavior:
  - `play` calls `ctx.resume()` when the state is `suspended`, then starts the source immediately (`start(0)`; never awaits).
  - The gain is `velocityToGain × dB(layer volume) × piece volume × master`.
  - Playing a sound whose `chokeGroup` equals another active voice's `chokedBy` fades that voice over `VOICE_FADE_S` (e.g. closed or pedal hi-hat cuts an open hi-hat).
  - A 9th voice on the same sound fades the oldest.
  - `loadKit` decodes everything into a new buffer map, then swaps it in. On any failure it rejects with an `Error` whose message contains the failing sample path, and the old kit stays active.

- [ ] **Step 1: Write the failing tests:**
  - `velocityToGain is 0 at 0, 1 at 127, monotonic`.
  - `loadKit reports progress to total`.
  - `play starts a source with the picked buffer`.
  - `play applies master and piece volume`.
  - `open hi-hat is choked by closed hi-hat`.
  - **Review Focus 4:** `caps voices per sound at 8 and fades the oldest` (20 rapid plays → at most 8 unfaded active voices, and ended voices are removed from tracking).
  - **Review Focus 5:** `resumes a suspended context and still starts the hit` (state `suspended` → `resume` called, and `start` called in the same `play`).
  - **Review Focus 2:** `failed sample keeps previous kit` (load kit A, then kit B whose fetch rejects for `snare/3.wav` → rejection message contains `snare/3.wav`, and `play` still uses A's buffers).
  - `play before any kit is a no-op`.
- [ ] **Step 2: Run** `npx jest src/renderer/audio/__tests__/audio-engine.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `audio-engine.ts`. Construct the default `AudioContext({ latencyHint: 'interactive' })` lazily.
- [ ] **Step 4: Run** `npx jest src/renderer/audio`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(audio): Web Audio sample engine`.

---

### Task 7: Tap-to-learn setup (state machine + overlay)

**Files:**
- Create: `src/renderer/pads/pad-setup.ts`, `src/renderer/ui/pad-setup-overlay.ts`, `src/renderer/styles/pad-setup.css`
- Test: `src/renderer/pads/__tests__/pad-setup.test.ts`, `src/renderer/ui/__tests__/pad-setup-overlay.test.ts`

**Interfaces:**
- Consumes: `PadHit`, `PadMap` (Task 2), `MIDIControlEvent` (Task 1).
- Produces:
  ```ts
  export interface SetupStep { hit: PadHit; label: string; optional: boolean; }
  export const SETUP_STEPS: readonly SetupStep[];   // order below
  export type SetupEvent =
    | { type: 'note'; note: number } | { type: 'control'; controller: number; value: number }
    | { type: 'redo' } | { type: 'skip' } | { type: 'back' } | { type: 'confirmDuplicate' };
  export interface SetupState { index: number; assigned: Map<number, PadHit>; pending: { note: number; conflictWith: PadHit | null } | null;
    hihatController: number | null; hihatInverted: boolean; done: boolean; }
  export function initialSetup(): SetupState;
  export function reduceSetup(state: SetupState, event: SetupEvent): SetupState;  // pure
  export function setupResult(state: SetupState): PadMap;
  export class PadSetupOverlay {
    constructor(root: HTMLElement, onHighlight: (piece: DrumPieceId | null) => void);
    open(): void; close(): void; isOpen(): boolean;
    handleNote(note: number): void; handleControl(controller: number, value: number): void;
    onComplete(cb: (map: PadMap) => void): void;
    setDisconnected(disconnected: boolean): void;
  }
  ```
- Steps in order, with labels as the user sees them:
  1. Kick ("Hit your kick")
  2. Snare ("Hit the middle of your snare")
  3. Snare rim, optional ("Hit your snare rim")
  4. Hi-hat closed ("Press the hi-hat pedal down and hit the hi-hat")
  5. Hi-hat open, optional ("Lift your foot and hit the hi-hat")
  6. Hi-hat pedal, optional ("Press the hi-hat pedal")
  7. Tom 1 / `tom-high` ("Hit tom 1, the left rack tom")
  8. Tom 2 / `tom-mid` ("Hit tom 2, the right rack tom")
  9. Floor tom / `tom-low` ("Hit your floor tom")
  10. Crash ("Hit your crash")
  11. Crash edge, optional ("Hit the edge of your crash")
  12. Ride ("Hit your ride")
  13. Ride bell, optional ("Hit the bell of your ride")
  14. Ride edge, optional ("Hit the edge of your ride")
- Rules:
  - **A note assigns the current step and advances immediately.** `skip` advances optional steps only. `redo` goes back one step and removes that step's assignment.
  - A note already assigned to a different piece sets `pending.conflictWith` and doesn't advance until `confirmDuplicate` or `redo`.
  - During the two hi-hat steps, the first controller that changes is stored as `hihatController`. If its value is higher with the foot up (open step) than with the foot down (closed step), `hihatInverted = false`; otherwise `true`.
  - `back` moves one step back without removing anything.
- Overlay:
  - It shows the step label, "Step n of 14", the last note number ("Got note 38"), and Back, Redo and Skip buttons (Skip only shows on optional steps). It calls `onHighlight` with the step's piece; `hihat-*` pieces highlight the hi-hat.
  - If the device disconnects while it's open, it shows "Kit disconnected: plug it back in to continue" and keeps its state.

- [ ] **Step 1: Write the failing state-machine tests:**
  - `note assigns current step and advances`.
  - `skip only works on optional steps`.
  - `redo removes previous assignment and goes back`.
  - `duplicate note waits for confirmation`.
  - `confirmDuplicate assigns and advances`.
  - `learns hi-hat controller and direction` (closed step: CC4=120; open step: CC4=10 → `hihatInverted: true`).
  - `done after last step`.
  - `setupResult builds PadMap`.
- [ ] **Step 2: Write the failing overlay tests:**
  - `shows label and step count`.
  - `Skip hidden on required steps`.
  - `calls onHighlight with hihat-closed for hi-hat steps`.
  - `fires onComplete with the map`.
  - `shows disconnected message` (`setDisconnected(true)`).
- [ ] **Step 3: Run** `npx jest src/renderer/pads src/renderer/ui`. Expected: the new tests FAIL.
- [ ] **Step 4: Implement** `pad-setup.ts`, then the overlay and its CSS (a dark translucent card at the bottom center over the 3D view, no glow).
- [ ] **Step 5: Run** the same command. Expected: PASS.
- [ ] **Step 6: Commit** `feat(pads): tap-to-learn pad setup`.

---

### Task 8: 3D stage view (three.js)

**Files:**
- Modify: `package.json` (add `three`, dev `@types/three`; pin the same minor version for both)
- Create: `src/renderer/scene/materials.ts`, `src/renderer/scene/kit-builders.ts`, `src/renderer/scene/hit-motion.ts`, `src/renderer/scene/stage-scene.ts`
- Test: `src/renderer/scene/__tests__/hit-motion.test.ts`

**Interfaces:**
- Consumes: `DrumPieceId`.
- Produces:
  ```ts
  export type VisualPiece = 'kick' | 'snare' | 'hihat' | 'tom-high' | 'tom-mid' | 'tom-low' | 'crash' | 'ride';
  export function visualFor(piece: DrumPieceId): VisualPiece;     // hihat-* -> 'hihat'
  // hit-motion.ts (pure)
  export interface MotionState { t: number; v: number; amp: number; }
  export function hitMotion(kind: 'drum' | 'cymbal' | 'hihat', s: MotionState, velocity: number): MotionState;
  export function stepMotion(kind: 'drum' | 'cymbal' | 'hihat', s: MotionState, dt: number): { state: MotionState; offsetY: number; rotX: number; rotZ: number; spinY: number; flash: number; lift: number };
  // stage-scene.ts
  export class StageScene {
    constructor(container: HTMLElement);
    render(): void;                                   // creates canvas, starts the loop
    hit(piece: DrumPieceId, velocity: number): void;
    setHihatOpenness(openness: number): void;         // 0..1, gap between the hi-hat cymbals 0.004..0.04
    highlight(piece: DrumPieceId | null): void;       // subtle warm spotlight on one piece, others dimmed 30%
    destroy(): void;                                  // stops the loop, disposes geometry/materials/renderer
  }
  ```
- Port the mockup (`docs/superpowers/specs/assets/kit-3d-stage-mockup.html`) as-is in layout, materials, lights, camera and hit feel. Split it across the four files. Import addons from `three/examples/jsm/...`.
- **Environment:** use `RoomEnvironment` only (no HDRI download), with `tuneEnv` reflection strengths as in the mockup.
- **Bloom:** strength 0.08, radius 0.3, threshold 0.99.
- Resize with a `ResizeObserver` on the container, not `window`.
- `hit-motion.ts` takes the numbers from the mockup's `animatePieces`, with flash limits drum 0.18, cymbal 0.15, hi-hat 0.15. Cymbal `amp` increment 0.16·v, cap 0.3, decay e^(−1.3·dt). Hi-hat increment 0.03·v, cap 0.05, decay e^(−6·dt).

- [ ] **Step 1: Write the failing tests:**
  - `visualFor maps hi-hat states to hihat`.
  - `cymbal amp grows with velocity and is capped at 0.3`.
  - `cymbal amp decays toward 0`.
  - `drum flash never exceeds 0.18`.
  - `cymbal and hihat flash never exceed 0.15`.
  - `flash is 0 after 0.2s`.
- [ ] **Step 2: Run** `npx jest src/renderer/scene`. Expected: FAIL.
- [ ] **Step 3: Install** with `npm install three @types/three`, then implement `hit-motion.ts`.
- [ ] **Step 4: Run** `npx jest src/renderer/scene`. Expected: PASS.
- [ ] **Step 5: Implement** `materials.ts`, `kit-builders.ts` and `stage-scene.ts` (the port of the mockup).
- [ ] **Step 6: Verify the type check and the build.** Run `npx tsc --noEmit`. Expected: no errors.
- [ ] **Step 7: Commit** `feat(scene): 3D stage view with three.js`.

---

### Task 9: Sound settings and wiring everything together

**Files:**
- Create: `src/renderer/ui/sound-settings.ts`
- Modify: `src/renderer/renderer.ts`, `src/renderer/ui/settings-panel.ts`, `src/renderer/index.html`, `src/renderer/styles/main.css`, `src/renderer/styles/settings.css`
- Delete: `src/renderer/drums/drum-kit-renderer.ts`, `src/renderer/drums/drum-pieces.ts`, `src/renderer/drums/__tests__/drum-kit-renderer.test.ts`, `src/renderer/styles/drum-kit.css`
- Test: `src/renderer/ui/__tests__/sound-settings.test.ts`, plus `src/renderer/ui/__tests__/ui-components.test.ts` (update for the new settings sections)

**Interfaces:**
- Consumes: everything above.
- Produces:
  ```ts
  export interface SoundSettingsValues { kitId: string | null; master: number; pieces: Partial<Record<DrumPieceId, number>>; hihatThreshold: number; }
  export const DEFAULT_SOUND_SETTINGS: SoundSettingsValues;  // { kitId: null, master: 0.8, pieces: {}, hihatThreshold: 64 }
  export class SoundSettings {
    constructor(container: HTMLElement, kits: KitInfo[], values: SoundSettingsValues);
    render(): void;
    setLoading(p: LoadProgress | null): void; setError(message: string | null): void; setCredits(text: string | null): void;
    onChange(cb: (values: SoundSettingsValues) => void): void;
    onRunSetup(cb: () => void): void;
  }
  ```
- Settings keys: `soundSettings` (`SoundSettingsValues`) and `padMap` (`serializePadMap`). Migration: with no `padMap` stored but an old `drumMap`, use `padMapFromDrumMap`.
- Wiring in `renderer.ts`, in this order inside `midiManager.onNote` for `noteon`:
  1. `resolveHit`.
  2. `audio.play(hit, velocity)`.
  3. `scene.hit(hit.piece, velocity)`.
  4. Update the last-hit text.
  5. If the setup overlay is open, `overlay.handleNote(note)` **instead of** playing.
- The keyboard fallback calls `audio.play({ piece, zone: 'head' }, 96)` and `scene.hit`.
- `onControlChange` updates the `HihatState` and calls `scene.setHihatOpenness(hihatOpenness(...))`. It also forwards to the overlay when the overlay is open.
- On startup:
  - If there's no `padMap` and no old `drumMap`, open the setup overlay.
  - If `listKits()` is empty, show "No kits found: run `npm run fetch-kits`" in sound settings, and skip audio.
  - Otherwise load the saved `kitId`, or the first kit, with a progress display.
- `index.html`: replace the subtitle "Real-time kit response with velocity-sensitive glow." with "Realistic kit sound and a live 3D view of your playing." Remove the keyboard line's old SVG wording only if it no longer applies.

- [ ] **Step 1: Write the failing tests** (sound-settings):
  - `lists kits in picker`.
  - **Review Focus 1:** `shows fetch-kits message when no kits`.
  - `changing master emits values`.
  - `per-piece volume emits values`.
  - `threshold slider emits 0..127`.
  - `setLoading shows percent`.
  - `setError shows message`.
  - `Run pad setup again calls onRunSetup`.
  - `credits rendered`.
- [ ] **Step 2: Run** `npx jest src/renderer/ui`. Expected: FAIL.
- [ ] **Step 3: Implement** `sound-settings.ts` and add it as a section in `SettingsPanel`.
- [ ] **Step 4: Rewire** `renderer.ts` as above. Then delete the SVG renderer files and their test, and remove the `drum-kit.css` import.
- [ ] **Step 5: Run** `npx jest` and `npx tsc --noEmit`. Expected: all suites PASS and there are no type errors.
- [ ] **Step 6: Commit** `feat: wire sound engine, pad setup and 3D stage view`.

---

### Task 10: Play it on the real kit

**Files:** none new. This task is a verification pass; fix anything found as a `fix:` commit.

- [ ] **Step 1:** With kits fetched and the DTX432K plugged in and powered, run `npm start`. Expected: the window opens on the 3D stage, the status shows "Connected", and the pad setup opens on first run.
- [ ] **Step 2: Run the pad setup** on every pad. Expected: each step highlights the right piece, and the hi-hat pedal is detected (or the hi-hat pedal step is skipped if the module sends no CC 4; record which).
- [ ] **Step 3: Play.** Expected:
  - Each pad plays the right sound, and soft and hard hits sound different.
  - The hi-hat opens and closes with the pedal.
  - Cymbals swing, drums bounce, and the glow stays faint.
  - No audible clicks on fast rolls.
- [ ] **Step 4: Switch kits** in Settings. Expected: a progress bar, then the new sound. Playing during the load keeps the old kit.
- [ ] **Step 5: Ask the user** whether the delay feels acceptable, and whether they hear the module's own sounds too (if so, tell them to turn the module's kit volume down). Record the answers in the PR description.
- [ ] **Step 6:** Push the branch and open a PR with the summary, the results from Steps 2–5, and the attribution lines.
