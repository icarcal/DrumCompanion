# Native low-latency audio engine: design

Date: 2026-12-18. Branch: `feat/native-audio`.

## Why

The user practices with headphones and plays along to music from the PC (YouTube, Spotify). The browser audio engine (Web Audio in Electron) always goes through Windows' shared mixer, and Chromium adds its own buffering. The measured pad-to-ear latency is about 55 ms, which feels late. The user asked for a switch: keep today's engine, and add a low-latency one.

## Measured on the user's PC (native WASAPI probe, miniaudio 0.11.26, 48 kHz)

| Device | Chromium (today) | Native shared | Native exclusive |
|---|---|---|---|
| HECATE G1500 BAR (default) | 10 + 42 ms | 480 × 2 = 20.0 ms | 128 × 2 = 5.3 ms |
| USB Advanced Audio Device | 10 + 42 ms | 20.0 ms | 5.3 ms |
| NVIDIA HDMI (2 monitors) | 10 + 42 ms | 20.0 ms | 5.3 ms |
| Digital Audio (S/PDIF) | 10 + 12 ms (hint 0) | 5.3 ms | 5.3 ms |

The DTX module has no USB audio output; it is MIDI only.

## The switch (Settings → Sound → Audio engine)

- **Standard:** today's Web Audio engine. Unchanged, and the fallback.
- **Low latency:** the native engine in WASAPI shared mode, with the smallest period the driver allows. Other apps keep playing. About 25 ms pad to ear.
- **Ultra low:** the native engine in WASAPI exclusive mode, with a 128-frame period. About 12 ms pad to ear (measured buffer 5.33 ms + 3 ms device allowance + 3 ms module allowance + app time). The chosen output device is taken over: other sound on it stops while the mode is on. The UI says so plainly next to the option.
  - If exclusive mode fails (the device is busy or the format is unsupported), fall back to Low latency and show why.
- The output device picker applies to all three modes. In the native modes the device list comes from the native engine.
- The latency chip keeps working. In the native modes, the output part is the engine's reported buffer (period × periods ÷ rate) plus a 3 ms allowance for the device and driver.

## Architecture

- **`native/engine.c`:** a sidecar executable, `drum-engine.exe`, written in C with miniaudio (`native/vendor/miniaudio.h`, public domain / MIT-0, vendored and committed). It is built with Zig (`tools/zig`, git-ignored) by `npm run build:engine`, which writes `native/bin/drum-engine.exe`. That file is git-ignored and built on demand.
  - **Protocol:** line-based text over stdin/stdout. One command per line, and replies are single-line JSON.
    - `devices` → `{"devices":[{"index":0,"name":"...","isDefault":true},...]}`
    - `open <shared|exclusive> <deviceIndex|-1>` → `{"opened":{"mode":"...","device":"...","periodFrames":N,"periods":N,"sampleRate":N,"bufferMs":X}}` or `{"error":"..."}`
    - `load <sampleId> <absolute path>` decodes WAV, FLAC or MP3 once into memory as float32 at a fixed 48 kHz (`ENGINE_RATE`); mono stays mono. miniaudio converts 48 kHz to the device format if they differ → `{"loaded":<sampleId>,"frames":N}` or `{"error":...}`
    - `unload-all`
    - `play <sampleId> <gain> <group> <voiceKey>` — the hot path, which must be cheap and lock-free toward the audio thread (a ring buffer of commands consumed in the callback).
    - `choke <group> <fadeMs>` fades out the voices in a group (hi-hat choke).
    - `master <gain>`
    - `close` and `quit`
  - **Mixer:** a fixed voice pool (64 voices). Each voice key (one per sound) is capped at 8 voices, matching `MAX_VOICES_PER_SOUND`. When a voice is stolen it fades out over 30 ms (`VOICE_FADE_S`). There is no allocation in the audio callback.
  - The engine never reads MIDI. Windows MIDI input usually allows only one opener, and the renderer already owns the DTX.
- **Main process:** spawns the sidecar on demand and bridges IPC.
  - `ipcMain.on('native-audio:play')` and similar handlers are fire-and-forget for the hot path, which writes one line to stdin.
  - The `invoke` handlers (`devices`, `open`, `load`) wait for the matching reply.
  - When the sidecar exits unexpectedly, the main process reports it, and the renderer falls back to Standard with a message.
  - Kit sample paths are resolved in main from `kit://` URLs, using the same root and traversal guard as `kit-protocol.ts`. The renderer never sends raw filesystem paths.
- **Renderer:** `NativeAudioEngine implements AudioEngine`.
  - It reuses `parseSfz`, `buildKit`, `pickSample`, the round robin, `velocityToGain`, and the volume and choke rules from the Web Audio engine. Shared logic is moved to a common module; it is not duplicated.
  - Native sample ids are assigned per kit load.
  - `play` resolves the sample and gain in TypeScript and sends one `play` command synchronously before visuals, keeping the existing hit order.
  - A small engine-switch layer lets `renderer.ts` swap engines without reloading the page.
- **Packaging:** Forge `extraResource` includes `native/bin/drum-engine.exe`. Main finds it via `process.resourcesPath` when packaged, and at `native/bin` in dev.

## Non-goals

- ASIO. The user's Yamaha ASIO driver has no device to drive, and ASIO SDK licensing complicates shipping.
- An in-app backing-track player. Possible later, if the user wants Ultra low together with music.
- macOS and Linux native builds. The switch is hidden or disabled when the engine binary is missing.

## Testing

- C engine: a `--selftest` flag runs the mixer offline (no device). It plays, voice-caps and chokes into a buffer and checks the expected sample values. It runs in `npm run build:engine`.
- TypeScript: unit tests for the protocol parser, NativeAudioEngine (with a fake bridge), the engine switch logic and settings parsing.
- Real check: open each mode on the default device, play a decoded sample through `play`, and confirm the `opened` reply reports the buffer sizes in the table above.

## As built (updated after implementation and review)

This section records where the build differs from, or adds to, the design above.

### Protocol
- Replies: `unload-all` → `{"unloaded":N}`, `close` → `{"closed":true}`, `quit` → `{"bye":true}`. Also added: `ping` → `{"pong":true}` and `stats` → `{"stats":{open,running,callbacks,frames,queued,voices,hotErrors,periodFrames,periods,sampleRate,bufferMs,loadedMB}}`.
- `play`, `choke` and `master` never reply. Their failures arrive as events: `{"event":"error","cmd":"play|choke|master|line","error":"..."}`.
- Device events: `{"event":"stopped"}`, `{"event":"started"}` and `{"event":"rerouted"}`. When the Windows default changes, an engine open on the default device sends stopped → rerouted → started. The app treats `stopped` as a lost device only if no `started` follows within 1.5 s (`STOP_GRACE_MS`). Every `started` re-sends the master volume and refreshes the latency from `stats`.
- One IPC message per hit: the hi-hat choke group rides on the `play` message. Main writes `choke` and `play` in one stdin write.

### Engine
- Decoding is to a fixed 48 kHz, and mono stays mono (see `load` above).
- Limits: 2 GB of decoded audio in total, and at most 5 minutes per sample.
- Voices: a 64-voice pool. Above 56 live voices the oldest one fades (headroom), and each voice key is capped at 8.
- `unload-all` uses a kill generation. The callback kills every voice when the generation changes, and the unloader waits for any running callback to finish before freeing.
- Every queued command carries the generation it was queued under, so a `play` from before an unload or a foreign device restart is dropped instead of starting a reused sample id.
- The mix bus soft-clips: it passes the signal unchanged up to |x| 0.8 (`CLIP_KNEE`), then applies a tanh shoulder bounded to ±1. Standard (Web Audio) passes the sum through until the OS clips at 1.0, so the very loudest hits sound slightly softer in the native modes (a 0 dBFS peak plays at about 0.95). Accepted as is.

### Fallback rules
- Ultra low falls to Low latency when exclusive mode is refused, when the device is lost, or when the engine doesn't answer in time.
- Low latency falls to Standard.
- A missing engine, an unsupported platform (not Windows) or a crash goes straight to Standard. The sidecar restarts only when the user picks a native mode again.
- Exclusive mode never falls back to the default device. If the chosen device isn't connected or refuses, the app steps down to Low latency (shared) on that device, or on the default device in shared mode only. "System default" is an explicit choice: Ultra low then takes the Windows default device, and the note names it.
- The busy lock covers only the engine change, not the kit load. The kit and output pickers are locked only while a native engine is being switched in or out. A kit change during that window waits for the new engine, and Web Audio refuses to load or play after `release()` until it is acquired again.

### Device names
- Chromium labels a device with the Windows name plus the USB vid:pid, for example `Speakers (HECATE G1500 BAR) (35bb:b001)`. Alias entries also carry a `Default - ` or `Communications - ` prefix.
- The native engine reports the bare Windows name. Every cross-engine match goes through `src/shared/device-label.ts`, which strips the prefix and a trailing `(xxxx:xxxx)`, then compares case-insensitively (an exact match is tried first). In the native modes the saved device id is the bare name.

### Known gaps
- A native kit change is silent for the whole load: the old kit is unloaded first so sample ids are never doubled.
- Device loss on an explicitly chosen device has not been tested on hardware (unplug test pending).
