<div align="center">

<img src="assets/icon-512.png" width="112" alt="DrumCompanion icon">

# DrumCompanion

**Realistic sounds and a live 3D view for your electronic drum kit.**

[![Tests](https://github.com/icarcal/DrumCompanion/actions/workflows/tests.yml/badge.svg?branch=main)](https://github.com/icarcal/DrumCompanion/actions/workflows/tests.yml)
[![Build](https://github.com/icarcal/DrumCompanion/actions/workflows/build.yml/badge.svg?branch=main)](https://github.com/icarcal/DrumCompanion/actions/workflows/build.yml)

[**Download for Windows and Mac**](https://github.com/icarcal/DrumCompanion/releases/latest) · [Install](#install-windows) ([Mac](#install-mac)) · [Usage](#usage) · [Run from source](#getting-started-from-source)

</div>

![The kit from the drummer's seat, with the metronome at the top and a ring of the last 8 seconds of hits on the floor around it](docs/images/ring.jpg)

DrumCompanion turns an electronic drum kit into a practice rig: hit a pad and you hear a sampled drum through your computer and see it on screen. Built with Electron, Web MIDI, Web Audio and three.js, and tested with a Yamaha DTX432K.

| Follow your hits on a strip | Practise the rudiments | Make the kit your own |
| --- | --- | --- |
| ![The strip timeline under the kit, one line per drum](docs/images/strip.jpg) | ![A single paradiddle lesson: the notes of the bar turn green as they are played on time](docs/images/lesson.jpg) | ![The Customize panel with the Blue Sparkle look](docs/images/customize.jpg) |

## Features

- Realistic kit sound from free multisampled drum libraries (velocity layers, round robins, hi-hat choke)
- Live 3D view from the drummer's seat: every piece lights up in its own colour and shows how hard you hit it
- Timeline of your last 8 seconds: a ring on the floor around the kit, a strip below it, or off (**Settings → Timeline**)
- Your own kit: colours, finishes, heads, hardware, lights and layout, with looks you can save and share
- Three audio modes, down to about 12 ms from pad to sound (**Settings → Sound**)
- Metronome with tap tempo, 2/4 to 7/8, and a choice of click, woodblock, cowbell, beep or your kit's own hi-hat
- Rudiment lessons from beginner to expert: 12 rudiments (rolls, paradiddles, flams and drags) in six tempo steps each, graded on timing, accents, grace notes and, if you like, hands
- Tap-each-pad setup that learns your kit's notes, rim/edge zones and hi-hat pedal
- Hi-hat pedal opens and closes the hi-hat (sound and 3D view)
- Kit picker with master and per-piece volume
- Automatically connects to the first MIDI device it finds
- Advanced MIDI mapping table with MIDI Learn, plus Yamaha DTX and General MIDI presets
- Keyboard fallback for quick testing
- English, Brazilian Portuguese and Spanish (follows your system, or pick one in Settings)

## Install (Windows)

Download from the [Releases page](https://github.com/icarcal/DrumCompanion/releases):

- **DrumCompanion-x.y.z.Setup.exe** installs the app and starts it.
- **DrumCompanion-win32-x64-x.y.z.zip** needs no install: unzip it and run `DrumCompanion.exe`.

Three AVL drum kits are included. The app is not code-signed, so Windows SmartScreen may warn on first start: choose **More info → Run anyway**.

## Install (Mac)

Needs macOS 12 or later. Get the zip for your Mac from the [latest release](https://github.com/icarcal/DrumCompanion/releases/latest):

- **DrumCompanion-darwin-arm64-x.y.z.zip** for Apple Silicon (M1 and later).
- **DrumCompanion-darwin-x64-x.y.z.zip** for Intel.

Unzip it and move **DrumCompanion** to Applications. The app is not signed with an Apple Developer account, so macOS blocks it on first start: open it once, then go to **System Settings → Privacy & Security** and choose **Open Anyway**.

## Getting Started (from source)

1. Install dependencies:

   ```sh
   npm install
   ```

2. Download the drum samples (about 720 MB, see [Drum samples](#drum-samples)):

   ```sh
   npm run fetch-kits
   ```

3. Start the app:

   ```sh
   npm start
   ```

## Drum samples

The sound comes from free sampled drum kits. They are not stored in this repository (they are large and keep their own licenses), so you download them once.

### Install the free kits

Run:

```sh
npm run fetch-kits
```

This downloads every kit listed in `scripts/kits.json` into the `kits/` folder of the project, unpacks it, and adds the `drumcompanion.json` file that tells the app which sample plays for which pad. Kits that are already there are skipped, so it is safe to run again (for example after pulling new kits).

| Kit | Style | Size | License |
| --- | --- | --- | --- |
| [AVL Black Pearl](https://www.bandshed.net/avldrumkits/) | Pop/rock | 21 MB | CC BY-SA 3.0 |
| [AVL Red Zeppelin](https://www.bandshed.net/avldrumkits/) | Rock, big kick and bright snare | 28 MB | CC BY-SA 3.0 |
| [AVL Blonde Bop](https://www.bandshed.net/avldrumkits/) | Jazz | 31 MB | CC BY-SA 3.0 |
| [MuldjordKit](https://freepats.zenvoid.org/Percussion/acoustic-drum-kit.html) | Natural acoustic | 162 MB | CC BY 4.0 |
| [Salamander Drumkit](https://archive.org/details/SalamanderDrumkit) | Natural acoustic, deep sampled | 481 MB | CC BY-SA 3.0 |

Then pick a kit at the bottom left of the window. Its credits show in **Settings → Sound**, and its license file stays in its folder.

### Where the app looks for kits

- Running from source (`npm start`): `kits/` in the project folder.
- Installed app: the three AVL kits come with the app. For more kits, use `%APPDATA%\DrumCompanion\kits\` on Windows or `~/Library/Application Support/DrumCompanion/kits/` on a Mac (a kit there replaces an included one with the same id). Copy the kit folders from the project's `kits/` folder there (or run `npm run fetch-kits` and copy the result).

Each kit is one folder whose name matches the `id` in its `drumcompanion.json`.

### Add your own SFZ kit

Any drum kit in [SFZ format](https://sfzformat.com/) can be added:

1. Put the kit in `kits/<your-kit-id>/` (the `.sfz` file and its samples).
2. Add `kits/<your-kit-id>/drumcompanion.json` that maps each pad to the SFZ key numbers to play:

   ```json
   {
     "id": "your-kit-id",
     "name": "My Kit",
     "sfz": "MyKit.sfz",
     "credits": "My Kit by Someone, CC BY 4.0, https://example.com",
     "sounds": {
       "kick:head": [36],
       "snare:head": [38],
       "snare:rim": [37],
       "hihat-closed:head": [42],
       "hihat-open:head": [46],
       "hihat-pedal:head": [44],
       "tom-high:head": [48],
       "tom-mid:head": [45],
       "tom-low:head": [41],
       "crash:head": [49],
       "ride:head": [51],
       "ride:bell": [53]
     }
   }
   ```

   Use the files in `scripts/kit-mappings/` as examples. A pad with no entry falls back to that drum's `head` sound.
3. Restart the app and pick the kit at the bottom left of the window.

To share a kit with everyone, add its download to `scripts/kits.json` and its mapping to `scripts/kit-mappings/<id>.json` instead; `npm run fetch-kits` does the rest.

## Usage

- Plug in your kit: the app connects to it automatically (or pick it in Settings → MIDI Device).
- On first run, follow the pad setup: hit each pad when asked, and press then release the hi-hat pedal. Run it again any time from Settings → Sound → **Run pad setup again**.
- Turn your drum module's own volume down and listen through the computer's headphones or speakers, so you only hear the sampled kit.
- Pick a kit and set the volume at the bottom left. Volume per piece is in Settings → Sound.
- Use Learn in the Advanced mapping table to fine-tune single notes.
- Metronome: the bar at the top. Press ▶ or **M** to start and stop it. Set the tempo with − and +, by typing it, or by pressing **Tap** in time four times or more. Pick the click sound, the beats per bar and the click volume next to the lights (behind ⚙ in a narrow window). The first beat of each bar stands out (higher, or louder for the kit hi-hat). The click keeps going when you change kit or audio mode, and in Low latency and Ultra low it plays inside the native engine, on the exact sample.
- Lessons: press **Lessons** next to the metronome and pick a rudiment (it opens at the first step you haven't passed) or one of its six steps. The note lane takes the timeline's place, the metronome is set to the step's tempo in 4/4, and the pad to hit next glows. Press **Start** or **M**: one bar of count-in, then 8 bars graded against the click as you hear it. 90% of notes on time, with the accents louder than the other notes, passes the step. Play on the snare; tick **Check my hands** to play the left hand on another pad and have the sticking checked too. On the computer keyboard (S is the snare) the accents can't be checked, so they are skipped. Your passed steps and best scores are saved.
- Keyboard fallback:
  - A: Kick
  - S: Snare
  - D: Hi-hat
  - J: High tom
  - K: Mid tom
  - L: Low tom
  - Space: Crash
  - R: Ride
  - M: Start or stop the metronome (in a lesson: start or stop a try)

## Languages

The app starts in your system language if it has it, otherwise in English. Change it in **Settings → Language**; the window reloads to apply it.

To add a language:

1. Copy `src/renderer/i18n/es.ts` to a new file and translate the texts on the right.
2. Add its code and name to `LANGUAGES` in `src/shared/language.ts`, and the file to `CATALOGS` in `src/renderer/i18n/i18n.ts`.

The English text is the lookup key, so new text in the code needs an entry in every language file. The type check fails if one is missing.

## Scripts

- `npm start` - Run the Electron app in development mode
- `npm test` - Run the Jest test suite
- `npm run fetch-kits` - Download the free drum sample kits into `kits/` (add kit ids to get only those: `npm run fetch-kits -- avl-black-pearl`)
- `npm run build:engine` - Build the native low-latency audio engine (Windows needs `tools/zig`, a Mac needs the Xcode command line tools) and run its self-test
- `npm run package` - Package the app
- `npm run make` - Build the Windows installer and portable zip, or the Mac zip, into `out/make/` (run it on the system you build for; needs `npm run fetch-kits` first)
- `node scripts/smoke-test.mjs <app executable>` - Start a packaged app and check its window, kits, native engine and metronome
- `python scripts/make-icon.py` - Redraw the app icon in `assets/` (needs Pillow)
- `node scripts/make-clicks.mjs` - Redraw the metronome click sounds in `assets/clicks/`
- `node scripts/readme-shots.mjs <app executable>` - Redraw the README screenshots in `docs/images/` from a packaged app (a pretend MIDI kit plays a short groove; the sound is muted)

## Releasing

Every push to `main` runs the tests and a build check. Pushing a version tag builds the Windows installer and zip and the Mac zips on GitHub and publishes them as a release (`.github/workflows/release.yml`):

1. Optional: write the release notes in `docs/releases/vX.Y.Z.md`. Without that file, GitHub lists the changes.
2. Update the screenshots: `npm run package`, then `node scripts/readme-shots.mjs out/DrumCompanion-win32-x64/DrumCompanion.exe`. Look at them before committing.
3. Commit everything, then run `npm version X.Y.Z` (or `patch`, `minor`). It updates `package.json`, commits and tags.
4. `git push --follow-tags`

The release is only published if the type check, the tests and the build pass. The three bundled drum kits come from the v0.1.0 release, because their website does not allow downloads from GitHub's machines: keep that release. To try the build without publishing, run the **Release** workflow by hand from the Actions tab.

## Audio engine (Settings → Sound)

The **Audio engine** switch picks how hits reach your ears:

- **Standard:** the built-in browser audio (Web Audio). Works everywhere, about 55 ms from pad to sound.
- **Low latency:** the native engine in WASAPI shared mode, or Core Audio on a Mac. Other apps (YouTube, Spotify) keep playing. About 25 ms on Windows; not measured on a Mac yet.
- **Ultra low** (Windows only): the native engine in WASAPI exclusive mode, about 12 ms. It takes the chosen output device for itself, so other sound on that device is muted while it is on. It never takes over a device you didn't choose: if the chosen device is busy, unplugged or doesn't answer, it steps down to Low latency.

If a native mode fails, the app falls back (Ultra low → Low latency → Standard) and shows the reason under the switch. A crash or a missing engine goes straight to Standard; pick the mode again to retry. The output device you chose carries over between engines by its name. The native modes need the engine built (below).

### Playing along with music

Turn on **Play along with music** (bottom left, under the volume) when Spotify or YouTube plays next to the drums. Without it, hard hits can fill the whole output, so the drums and the music together overload it. With it, the app tames the spike of each hit, lifts the rest, and never uses more than half of the output's level. It adds no delay in the Low latency and Ultra low modes. Soft and hard hits sound a little closer.

## Native audio engine

The Low latency and Ultra low audio modes use a small native program, `native/bin/drum-engine.exe`, built from `native/engine.c` with [miniaudio](https://miniaud.io) (vendored in `native/vendor`). It runs on Windows (WASAPI) and macOS (Core Audio).

On a Mac, install the Xcode command line tools (`xcode-select --install`) and run `npm run build:engine`. It writes `native/bin/drum-engine`, one program for Apple Silicon and Intel.

On Windows it is compiled with a local copy of the Zig toolchain, which works as a self-contained C compiler and is not committed:

1. Download Zig 0.17.1 for Windows x86_64 from https://ziglang.org/download/.
2. Extract it so that `tools/zig/zig.exe` exists (the folder holds `zig.exe` and `lib/`).
3. Run `npm run build:engine`. It writes `native/bin/drum-engine.exe` and runs `drum-engine --selftest`, an offline check of the mixer.

## Notes

- DrumCompanion requires a browser environment that supports Web MIDI (Electron provides this when MIDI permissions are granted).
- If MIDI access is blocked, restart the app and ensure permissions are allowed.
