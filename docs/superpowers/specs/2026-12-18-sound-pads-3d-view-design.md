# DrumCompanion: built-in drum sounds, tap-to-learn pads, 3D stage view

Date: 2026-12-18
Status: Draft for approval

## Intent and the why

The user practices at home, with headphones, on a **Yamaha DTX432K** (DTX402 module).
The module's built-in sounds are poor, and the DTX402 cannot load new samples.
Firmware hacking was considered and rejected: there's no user sample memory, no known
community hack, and a real risk of bricking the module.

DrumCompanion (Electron + TypeScript, vanilla DOM, Jest) already receives MIDI from the
kit and animates a flat 2D SVG kit. This work turns it into the thing the user actually
practices with:

1. **It plays realistic drum sounds** from free sampled kits.
2. **It learns the user's pads** with a "hit each pad" setup instead of guessed presets.
3. **It looks like a real drum kit**: a live 3D stage view that reacts to hits.

Success: the user sits down, the app recognizes the kit, every pad plays the right
realistic sound with velocity, and the screen shows a convincing kit reacting to the playing.

## Goals

- Sampled-kit playback in the renderer (Web Audio), velocity layers, round-robins.
- A kit picker with at least two kits: AVL Drumkits (Black Pearl) and Salamander.
- Per-drum volume.
- A tap-to-learn setup flow that maps MIDI notes to kit pieces, persisted.
- Hi-hat openness from the module's hi-hat controller (MIDI CC 4), if the module sends it.
- A 3D stage view replacing the SVG kit, matching the approved mockup.
- The keyboard fallback keeps working (it triggers sound and visuals).

## Non-goals

- The ASIO / native low-delay audio engine (considered; deferred, see Approaches).
- Addictive Drums 2 integration (the user explicitly declined).
- Recording, play-along songs, metronome, lessons.
- Loading new sounds onto the DTX module itself.
- Shipping or redistributing the app publicly.

## Anti-goals

- **Glow-heavy visuals.** The user asked for less glow twice. Hit feedback stays subtle:
  movement first (cymbal swing, drum bounce), with only a faint flash.
- Any delay added by our own code on top of the Windows audio path. Samples must be
  decoded and ready before playing; nothing is loaded on hit.
- Committing gigabytes of samples to git.

## Constraints

- **Hardware:** DTX432K = DTX402 module. It enumerates over USB as "DTX Drums" (VID 0499,
  PID 172E), with MIDI (USBMidi2) and USB audio (usbaudio2) interfaces. So the PC's sound
  can be routed to the module's headphone jack.
- **Pieces on the DTX432K:** kick, snare, hi-hat (with foot controller), 3 toms, crash, ride.
  The current `DrumPieceId` set already covers these (including three hi-hat states).
- **Electron/Chromium audio uses the normal Windows path (WASAPI shared), not ASIO.**
  We expect roughly 20–40 ms of output delay. The user chose this knowingly and will judge
  it by playing.
- The existing `MIDIManager` only forwards note on/off. Control change (CC) messages
  are dropped and must be added for hi-hat openness.
- Settings persist via `window.electronAPI.saveSettings/loadSettings` (electron-store in main).
- Sample kit licenses: AVL Drumkits (free; credit if modified), Salamander (share-alike only
  if the samples are modified). Keep each kit's license file next to it, and show credits in the app.

## Approaches considered

**Sound**

| Option | What | Trade-off |
|---|---|---|
| A. Native ASIO engine (Rust/C++ sidecar) | Separate process plays samples via the Yamaha ASIO driver | ~5–10 ms delay; second codebase and toolchain |
| **B. Web Audio inside Electron (chosen)** | Samples decoded and played in the renderer | ~20–40 ms delay; simplest; one codebase |
| C. Native Node addon (PortAudio/ASIO) | ASIO inside Electron | Same result as A, but brittle builds against Electron |
| D. Drive Addictive Drums 2 | App forwards MIDI to AD2 | User declined AD2 |

**User picked B.** If the delay proves unacceptable in practice, A is the follow-up. The
sound engine should sit behind a small interface so a future native engine can replace it.

**Look**

| Option | Trade-off |
|---|---|
| Photo-real top-down (drummer's seat) | Most readable while playing; less spectacular |
| **Front stage view, live 3D (chosen)** | Most impressive; user loved it |
| Dark minimal outlines | Clean and modern, but not "a real drum" |

**User picked the front stage 3D view, mirrored** so the hi-hat and snare are on the
left of the screen, and the ride and floor tom on the right. Approved reference:
`docs/superpowers/specs/assets/kit-3d-stage-mockup.html` (the final, low-glow version).

## What the user decided

- Sound plays inside the app (option B), with free sampled kits.
- Pad identification is a **tap each pad** setup.
- The look is the **3D front stage view, mirrored**, realistic, with **low glow**.

## Design

### 1. Sound engine (`src/renderer/audio/`)

- `SampleKit`: a loaded kit, meaning for each `DrumPieceId` a list of velocity layers, each layer
  holding one or more decoded `AudioBuffer`s (round-robins).
- `KitLoader`: reads a kit definition, fetches sample files, and decodes them with
  `AudioContext.decodeAudioData`. It reports progress, and everything is decoded before the kit is usable.
- **Kit format:** each kit's own **SFZ** file, using a minimal parser that supports
  `<group>`, `<region>`, `sample`, `key`/`lokey`/`hikey`, `lovel`/`hivel`,
  `seq_length`/`seq_position`, `group`/`off_by`, `volume`, and `default_path` in `<control>`.
  Unknown opcodes are ignored. A small per-kit JSON maps the kit's SFZ keys to our `DrumPieceId`s.
  *(My call: both chosen kits ship SFZ, so we use their own velocity and round-robin data
  instead of hand-building it.)*
- `DrumSynth`: `play(pieceId, velocity)` picks the layer by velocity and the next round-robin,
  sets gain from velocity (on a curve) and the per-drum volume, and starts a buffer source
  immediately. Open hi-hat voices are cut (choked) by closed or pedal hi-hat. Polyphony is capped per
  piece, and the oldest voice is faded out.
- `AudioContext({ latencyHint: 'interactive' })`, resumed on the first user gesture.
- The engine sits behind an `AudioEngine` interface (`loadKit`, `play`, `setVolume`), so a
  native engine can replace it later.

### 2. Kits on disk

- Kits live in a git-ignored `kits/` folder at the repo root (dev) or under the app's
  `userData/kits` (packaged). Each kit has its own folder containing the SFZ, samples, license and our mapping JSON.
- `npm run fetch-kits` downloads and unpacks AVL Black Pearl and Salamander into
  `kits/`. The download is a deliberate user action, run once.
- The main process serves kit files to the renderer through a custom read-only protocol
  (e.g. `kit://<kit>/<path>`) restricted to the kits folder, so the renderer never touches the filesystem.
- The main process also provides `listKits()` over IPC (via preload).

### 3. MIDI additions

- `MIDIManager` also emits **control change** events (`0xB0`). The hi-hat controller
  value (CC 4) is tracked as `hihatOpenness` (0–127).
- A hi-hat hit resolves to `hihat-closed` or `hihat-open` from the current CC 4 value
  (threshold configurable, default 64), unless the learned map already gives separate notes.
- A pedal-close (CC 4 moving to closed with a note, or a learned pedal note) plays `hihat-pedal`.

### 4. Tap-to-learn setup

- A full-screen setup flow over the 3D view, opened automatically when no learned map exists,
  and from Settings at any time.
- It steps through: kick, snare (head), snare (rim, optional), hi-hat (closed), hi-hat (open, optional),
  hi-hat pedal (optional), tom 1, tom 2, floor tom, crash (bow, then edge, optional), ride (bow,
  then edge and bell, optional).
- Each step highlights the piece in 3D and says "Hit your …". The first note-on received is
  assigned, and the user sees the note number and can **Redo**, **Skip** (optional steps) or **Back**.
- A note that's already assigned to another piece triggers a warning with "use anyway" or "redo".
- The result is saved as the user's map (replacing preset guessing). The existing mapping
  editor stays available as the advanced view.
- Extra zones map to their base piece for both sound and visuals (e.g. snare rim →
  snare). Zones get their own sounds only where the kit has them (rim, ride bell, crash edge);
  otherwise they fall back to the base sample.

### 5. 3D stage view (`src/renderer/scene/`)

- **three.js** (npm dependency, bundled by webpack; no CDN), replacing `DrumKitRenderer`'s
  SVG output, with the same public shape: `render()` and `hit(pieceId, velocity)`.
- Built in code, as in the mockup: procedural shells, coated heads, chrome lugs and rods,
  lathed and hammered cymbals with felts and boom stands, hi-hat stand and pedals, throne,
  wood floor, rug. Front camera, slightly above, with limited orbit. *(My call: keep it
  procedural, with no downloaded 3D model, so there's nothing to license and it matches the DTX432K exactly.)*
- **Lighting:** warm key spotlight with soft shadows, soft blue and red rim lights, very
  faint beams, ACES tone mapping. The environment map comes from a bundled HDRI file or
  three's `RoomEnvironment`. Use per-material reflection strength as tuned in the mockup.
  **Bloom stays very low** (threshold ~0.99, strength ~0.08) or is removed.
- **Hit reactions** scale with velocity: cymbals swing and wobble and spin slightly, then
  settle. The hi-hat top lifts and taps, drums bounce briefly, and heads get a faint flash.
  The hi-hat shows openness from CC 4 (the gap between cymbals).
- Performance target: steady 60 fps on the user's NVIDIA PC. A visual hit must never
  hold up audio: audio is triggered first, in the MIDI callback.
- The setup flow can highlight a single piece (a subtle outline or spotlight).

### 6. UI changes

- The top bar keeps the device status. A kit picker shows a loading progress bar.
- Settings gains: kit picker, master volume, per-drum volume, hi-hat open threshold,
  "Run pad setup again", and credits/licenses.
- The old SVG renderer and `drum-pieces.ts` layout are removed once the 3D view lands.

### 7. Testing

- Unit tests (Jest, jsdom), test-driven:
  - the SFZ parser,
  - velocity-layer and round-robin selection,
  - hi-hat choke and openness resolution,
  - the CC parsing in `MIDIManager`,
  - the tap-to-learn state machine (steps, redo, skip, duplicate warning, persistence),
  - the kit protocol's path restriction (no escaping the kits folder).
- Web Audio and WebGL aren't available in jsdom: the audio and scene modules sit
  behind thin interfaces, with fakes in tests. The real rendering and sound are checked by
  running the app (`npm start`) and playing the kit.

## Left to the builder

- Exact three.js file layout and how the mockup code is split into modules.
- Velocity-to-gain curve details.
- Polyphony limits and fade times.
- Which HDRI to bundle (CC0, e.g. Poly Haven), or RoomEnvironment only.
- Progress UI styling.

## Open risks

- **Delay:** 20–40 ms may feel late. Plan B is the native ASIO engine (approach A).
- **Double sound:** the DTX402 also plays its own sounds into the same headphones if the PC
  audio is routed to the module's USB audio. The user may need to turn the module's kit
  volume down. Verify with the real kit.
- **Memory:** fully decoded multi-layer kits can use hundreds of MB. Load one kit at a
  time, and free the previous one.
- **Module MIDI specifics** (whether CC 4 is sent, and the exact notes per zone) are confirmed with
  the real kit during the learn flow, not assumed.
