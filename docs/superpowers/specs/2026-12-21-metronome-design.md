# Metronome

**Why:** the user wants a steady click to play along with. Play-along lessons for a training mode come later, as a separate design, and will build on this metronome's tempo and beat.

## Goals

- A click that stays exact for as long as it runs, in all three audio modes (Standard, Low, Ultra low), on Windows and Mac.
- The click sound can be chosen.
- Quick to reach while playing: everything sits in a bar at the top centre of the window.

## Non-goals (for now)

- Subdivisions (8th or 16th notes), spoken count-in, gradual speed-up. These fit better with lessons.
- Showing clicks in the timeline (ring or strip). The timeline stays for the drummer's own hits.
- Scoring whether hits are early or late. That belongs to lessons.

## Anti-goals

- A click that drifts or wobbles, even slightly. That would make it worse than a phone metronome, and it is the one thing the user asked for.
- A click that comes out later than the drums in the low latency modes, or not at all in Ultra low.

## Approaches

1. **Each audio engine plays the click itself.** Standard mode schedules clicks ahead on the Web Audio clock; the native C engine gets a built-in metronome that counts samples in its audio callback. **Picked:** exact in every mode, with the same output delay as the drums.
2. The app schedules clicks and the native engine gets a general "play at time X" command. Reusable for lessons later, but the app and the engine would have to share a clock, and that is more work now for features not designed yet.
3. The click always plays through Web Audio. No C changes, but in the low latency modes the click comes out later than the drums, and in Ultra low it cannot play at all (the device is reserved).

## What the user sees

A bar at the top centre (picked from mockups, option B), between the DrumCompanion name and the connection/latency corner:

```
[▶]  120 BPM  [−][+] [Tap]   ● ○ ○ ○   [Woodblock ▾] [4/4 ▾] ───●──
```

- **Start/stop** button. **M** on the keyboard does the same (the keyboard drums use A, S, D, J, K, L, Space and R, and M is free). M is ignored while typing in a field, like the drum keys.
- **Tempo:** 30 to 300 BPM, default 100. Change with − and + (1 BPM a click), by typing the number, or with **Tap**: after 4 taps the tempo becomes the average of the last taps; a pause of over 2 seconds starts a new tap count.
- **Beat lights:** one per beat of the bar. The light for the current beat is lit; beat 1 is marked so it is easy to find.
- **Sound:** Click, Woodblock, Cowbell, Beep, Kit hi-hat (the closed hi-hat of the current kit). If the kit has no closed hi-hat, Kit hi-hat plays Click and says so in its tooltip.
- **Beats per bar:** 2/4, 3/4, 4/4, 5/4, 6/8, 7/8. Default 4/4. 6/8 and 7/8 click every 8th note at the set BPM, with the accent on beat 1 only.
- **Click volume:** its own slider. Master volume does not affect it, so the drums can be turned down and the click kept loud.
- **Accent:** beat 1 of every bar is louder and higher. For the built-in sounds that is a separate, higher sample; for Kit hi-hat it is the same sample played louder.
- Tempo, sound, beats per bar and volume are saved between sessions. The metronome always starts stopped.
- All new text is translated into Brazilian Portuguese and Spanish, like the rest of the app.
- The bar must not cover the kit more than the mockup did, and must stay usable at the smallest window size the app allows (900 × 600). If the window is too narrow, the sound, beats per bar and volume controls may move behind a small ⚙ menu; start/stop, tempo, Tap and the lights always stay visible.

## How it behaves

- **Tempo change while playing:** takes effect from the next beat. The beat that is due is not moved, so there is no stumble.
- **Beats per bar change while playing:** takes effect from the next beat; the bar count starts again at beat 1.
- **Sound or volume change while playing:** from the next click.
- **Kit change or audio mode change while playing:** the click stops while the kit or engine reloads, then starts again on beat 1 by itself. In the native engine, changing kit unloads every sample (`unload-all`), so the click samples must be loaded again after each kit load.
- **Starting before the kit has loaded:** the button shows it is on, and the click begins once the engine is ready.
- **Audio device lost or engine crash:** the metronome stops with the drums, and the start button shows stopped. It does not restart on its own after a failure.

## How it is built

### Click sounds

- The four built-in sounds are short WAV files (48 kHz, mono, each under 0.2 s), two per sound: normal and accent. They are made by a small script in `scripts/` from simple synthesis and committed, so they need no licence. The script is kept so they can be remade.
- They ship inside the app (like the fonts) and are reachable by both engines: Web Audio fetches them by URL; the native engine loads them by file path with its existing `load` command.
- **Kit hi-hat** uses the kit's own closed hi-hat sample that is already loaded (a fixed velocity layer, so it sounds the same every beat).

### Standard mode (Web Audio)

- A look-ahead scheduler: a timer every ~25 ms schedules every click that falls within the next ~100 ms with `AudioBufferSourceNode.start(when)` on the `AudioContext` clock. Beat times are computed from the start time and the beat count, not by adding intervals, so rounding never adds up.
- Clicks go through their own gain node to the destination, not through the master gain.
- A timer that runs late (background tab, busy main thread) must not shift clicks: a click whose time has already passed is skipped, not played late.

### Low and Ultra low modes (native C engine)

- New commands, sent like `master` (no reply needed, but errors are reported like other commands):
  - `metro <bpm> <beatsPerBar> <accentSampleId> <beatSampleId> <accentGain> <beatGain>`: start, or change while running from the next beat.
  - `metro-stop`
- The audio callback counts frames. When a beat falls inside the current block, the click voice starts at the exact frame within the block, not at the block start. The beat interval is kept as a fractional number of frames (for example 48000 × 60 / 7 BPM is not a whole number) so the beat never drifts.
- Click voices are mixed after the master gain and before the soft clip, so master volume does not change them. They do not count against the drums' voice limits and are not choked by drum hits.
- `stats` reports whether the metronome is running and its beat position, for the beat lights and for tests.
- The engine's self-test gains checks: beats land on the exact frame over a long run (for example 10 minutes simulated at an awkward BPM), a tempo change takes effect at the next beat, the click is unaffected by master volume, `metro-stop` stops cleanly, and `unload-all` while the metronome runs does not touch freed memory.

### Beat lights

- The lights follow the audio clock, not a separate timer: in Standard mode from the scheduled click times on the `AudioContext` clock; in native mode from the beat position the engine reports, polled about every second, with the lights run from that between polls.
- Over 10 minutes the lights must not visibly drift from the clicks. They may light up to about 30 ms off, as long as that does not grow.

### In the app

- A metronome controller in the renderer owns the settings and running state and tells whichever engine is active to start, change or stop the click. The `AudioEngine` interface gains metronome methods, implemented by both engines.
- The engine controller tells it when the engine or kit changes, so it can stop and start again as described above.
- Settings are saved under a new `metronome` key with the existing settings store, with the same safe reading of stored values as the other settings (bad or missing values fall back to defaults).

## Testing

- TDD as in AGENTS.md: Jest tests first for the scheduler maths, tap tempo, settings parsing, the controller's start/stop/restart on kit and engine change, and the bar's controls.
- Engine self-test checks above, run on Windows and in CI on Mac.
- The packaged-app smoke test gains a check that the metronome starts in the native engine (`stats` shows it running and the beat count rising).
- A manual check by ear on the user's PC in Standard, Low and Ultra low.

## Calls made in the design (not discussed with the user)

- 6/8 and 7/8 click every 8th note at the set BPM.
- Tap tempo needs 4 taps and resets after a 2-second pause.
- Kit hi-hat falls back to Click on a kit with no closed hi-hat.
- At narrow window sizes the less used controls may move behind a ⚙ menu.
- Beat lights may be up to about 30 ms off, as long as they don't drift.

## Left to the builder

- Exact styling of the bar, within the look of the existing toolbar and panels.
- The exact synthesis of the four built-in sounds, as long as each is short, clear and easy to tell apart from the drums.
- The accent and normal gains.
- How the ⚙ overflow menu looks if it is needed at narrow widths.
