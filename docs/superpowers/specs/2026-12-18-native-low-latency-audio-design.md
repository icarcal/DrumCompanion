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
- **Ultra low:** the native engine in WASAPI exclusive mode, with a 128-frame period. About 12 ms pad to ear. The chosen output device is taken over: other sound on it stops while the mode is on. The UI says so plainly next to the option.
  - If exclusive mode fails (the device is busy or the format is unsupported), fall back to Low latency and show why.
- The output device picker applies to all three modes. In the native modes the device list comes from the native engine.
- The latency chip keeps working. In the native modes, the output part is the engine's reported buffer (period × periods ÷ rate) plus a 3 ms allowance for the device and driver.

## Architecture

- **`native/engine.c`:** a sidecar executable, `drum-engine.exe`, written in C with miniaudio (`native/vendor/miniaudio.h`, public domain / MIT-0, vendored and committed). It is built with Zig (`tools/zig`, git-ignored) by `npm run build:engine`, which writes `native/bin/drum-engine.exe`. That file is git-ignored and built on demand.
  - **Protocol:** line-based text over stdin/stdout. One command per line, and replies are single-line JSON.
    - `devices` → `{"devices":[{"index":0,"name":"...","isDefault":true},...]}`
    - `open <shared|exclusive> <deviceIndex|-1>` → `{"opened":{"mode":"...","device":"...","periodFrames":N,"periods":N,"sampleRate":N,"bufferMs":X}}` or `{"error":"..."}`
    - `load <sampleId> <absolute path>` decodes WAV or FLAC once into memory as float32 stereo, resampled to the device rate → `{"loaded":<sampleId>,"frames":N}` or `{"error":...}`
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
