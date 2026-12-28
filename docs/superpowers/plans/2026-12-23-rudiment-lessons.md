# Rudiment Lessons Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A training mode with 12 rudiment lessons in six tempo steps each, graded against the metronome you hear, in a note lane that replaces the timeline while a lesson is open.

**Architecture:** Pure modules under `src/renderer/lessons/` hold the rudiment data, expand a try into timed targets, grade hits, anchor beat times to `performance.now()`, and store progress. A `LessonSession` controller drives the metronome (through a new lock and start/stop on `MetronomeController`) and two views: the Lessons list and the note lane. `renderer.ts` routes hits and the M key to the session while a lesson is open.

**Tech Stack:** Electron 40, TypeScript, webpack, Jest (jsdom). No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-23-rudiment-lessons-design.md`

## Global Constraints

- Project rules (AGENTS.md): TDD, conventional commits, small commits, one PR per task. No Co-Authored-By, session or "Generated with" lines in commits or PRs.
- Nothing is locked: every rudiment and every step can be opened at any time.
- The app never plays the pattern; it only shows it.
- Six steps per rudiment; "on time" windows by step: 50, 45, 40, 30, 25, 20 ms.
- A try: one 4/4 count-in bar, then 8 graded bars. Passing: on time ≥ 90%, accents right (or not applicable/not checked), grace notes right in ≥ 80%, hands right in ≥ 90% when checked.
- Accents right: mean velocity of matched accented notes ≥ 1.25 × mean of matched unaccented notes.
- Flam grace: 10–60 ms before its main note, softer. Drag grace: both within 80 ms before the main note, softer. The grace hand is the opposite of the main note's hand.
- One-pad mode: only snare hits count (any zone). Hand check: snare = right hand, chosen pad = left hand; other pads ignored.
- Keyboard hits (fixed velocity 96) in a try skip the accent and softness checks: "Accents: not checked (keyboard)".
- Grading uses the click as heard (after the output delay), the same way in Standard, Low and Ultra.
- Every new English string goes into `src/renderer/i18n/pt-br.ts` and `es.ts`.
- Standing rule: redraw the README screenshots with `scripts/readme-shots.mjs` when the UI changes.

## Review Focus

1. The audio restarts mid-try (kit change, output device change, engine switch): the try is thrown away, the lane returns to ready, and no score is saved. Test in Task 6.
2. The user tries to change the tempo or meter while a lesson is open (typing in the BPM box, −/+, Tap, meter select): ignored, and the bar shows the lesson's tempo. Test in Task 5.
3. A flam at the fastest step (flam tap at 130 BPM, 115 ms between notes): the grace note is assigned to its own flam, not graded as a late hit on the previous note. Test in Task 2.
4. No hits at all, or only hits on other pads: the score is 0% with every note missed, there is no division by zero, and accents show "—". Test in Task 2.
5. Closing the lesson, or opening another, while a try runs: the metronome stops, the user's own tempo and meter come back, and the timeline returns. Test in Task 6.

---

### Task 1: Rudiment data and try targets

**Files:**
- Create: `src/renderer/lessons/rudiments.ts`, `src/renderer/lessons/targets.ts`
- Test: `src/renderer/lessons/__tests__/rudiments.test.ts`, `src/renderer/lessons/__tests__/targets.test.ts`

**Interfaces:**
- Produces:
  - `type Hand = 'R' | 'L'`; `type Family = 'rolls' | 'diddles' | 'flams' | 'drags'`.
  - `interface LessonNote { at: number; hand: Hand; accent?: true; grace?: 1 | 2 }`, where `at` is in beats from the pattern start.
  - `interface Rudiment { id: string; family: Family; name: Message; beats: 1 | 2 | 4; notes: LessonNote[]; tempos: number[] }`.
  - `RUDIMENTS: readonly Rudiment[]`; `rudimentById(id: string): Rudiment | undefined`.
  - `STEP_WINDOWS_MS = [50, 45, 40, 30, 25, 20]`; `COUNT_IN_BEATS = 4`; `TRY_BARS = 8`; `BEATS_PER_BAR = 4`.
  - `interface Target { index: number; beat: number; time: number; hand: Hand; accent: boolean; grace: 0 | 1 | 2 }`. `beat` counts from the count-in downbeat, so the first graded note has beat ≥ 4.
  - `buildTargets(r: Rudiment, beatTime: (beat: number) => number): Target[]`: the pattern repeats to fill `TRY_BARS` bars, starting at beat `COUNT_IN_BEATS`. `time` is `beatTime(beat)`, and `beatTime` takes fractional beats.

The 12 entries, with ids, in this order. Sticking follows the PAS 40. `>` marks an accent and lower-case letters are grace notes:

| id | family | beats | notes (`at`: hand) | tempos |
|---|---|---|---|---|
| single-stroke | rolls | 1 | 0 R, .25 L, .5 R, .75 L | 60 80 100 120 140 160 |
| double-stroke | rolls | 1 | 0 R, .25 R, .5 L, .75 L | 60 75 90 105 120 140 |
| five-stroke | rolls | 4 | 0 R, .25 R, .5 L, .75 L, 1 R>, 2 L, 2.25 L, 2.5 R, 2.75 R, 3 L> | 60 70 85 100 115 130 |
| single-paradiddle | diddles | 2 | R> L R R L> R L L in 16ths | 60 75 90 105 120 140 |
| double-paradiddle | diddles | 4 | R> L R L R R L> R L R L L in 8th triplets (`at` k/3) | 60 80 100 120 140 160 |
| triple-paradiddle | diddles | 4 | R> L R L R L R R L> R L R L R L L in 16ths | 60 75 90 105 120 135 |
| flam | flams | 1 | 0 R (grace 1), .5 L (grace 1) | 60 75 90 110 130 150 |
| flam-tap | flams | 1 | 0 R g1, .25 R, .5 L g1, .75 L | 60 70 85 100 115 130 |
| flam-accent | flams | 2 | R> g1, L, R, L> g1, R, L in 8th triplets | 60 75 90 105 120 140 |
| flamadiddle | flams | 2 | R g1, L, R, R, L g1, R, L, L in 16ths | 60 70 80 95 110 125 |
| drag | drags | 1 | 0 R (grace 2), .5 L (grace 2) | 60 75 90 105 120 135 |
| single-ratamacue | drags | 4 | 0 R g2, 1/3 L, 2/3 R, 1 L>, 2 L g2, 7/3 R, 8/3 L, 3 R> | 60 70 85 100 115 130 |

English names: Single stroke roll, Double stroke roll, Five stroke roll, Single paradiddle, Double paradiddle, Triple paradiddle, Flam, Flam tap, Flam accent, Flamadiddle, Drag, Single ratamacue. Their translations, as pt-BR / es:
- Toques simples / Redoble de golpes simples
- Toques duplos / Redoble de golpes dobles
- Rulo de cinco toques / Redoble de cinco golpes
- Paradiddle simples / Paradiddle simple
- Paradiddle duplo / Paradiddle doble
- Paradiddle triplo / Paradiddle triple
- Flam / Flam
- Flam tap / Flam tap
- Flam accent / Flam acentuado
- Flamadiddle / Flamadiddle
- Drag / Drag
- Ratamacue simples / Ratamacue simple

Family labels, as English / pt-BR / es:
- Rolls / Rulos / Redobles
- Diddles / Diddles / Diddles
- Flams / Flams / Flams
- Drags / Drags / Drags

- [ ] **Step 1: Write the failing tests**

`rudiments.test.ts`:
- `has the 12 rudiments in order`: the ids equal the table's order.
- `every rudiment has six rising tempos within 30–300`.
- `every note sits inside its pattern`: `0 ≤ at < beats`, with `at` strictly increasing.
- `the single paradiddle sticks R L R R L R L L with accents on 1 and 5`.
- `flam notes have one grace note, drag notes two`.
- `rudimentById('flam-tap')` returns the entry, and an unknown id returns `undefined`.

`targets.test.ts`, using `beatTime = (b) => 1000 + b * 500`:
- `single stroke fills 8 bars with 128 notes, the first at beat 4`: `targets.length === 128`, `targets[0].beat === 4`, `targets[0].time === 3000`.
- `the five stroke roll repeats every 4 beats`: `targets[10].beat === 8`.
- `triplet notes get fractional times`: `buildTargets(doubleParadiddle)[1].time === 1000 + (4 + 1/3) * 500`.
- `indexes run 0..n-1 and grace and accent carry over`.

- [ ] **Step 2: Run and see them fail**

Run: `npx jest src/renderer/lessons`
Expected: FAIL, "Cannot find module '../rudiments'".

- [ ] **Step 3: Implement `rudiments.ts` and `targets.ts`, and add the 16 names to both catalogs**

Names are `Message` keys, so add them to `pt-br.ts` and `es.ts` in the same commit.

- [ ] **Step 4: Run the tests and `npx tsc --noEmit`**

Expected: PASS; tsc clean.

- [ ] **Step 5: Commit** `feat(lessons): add the rudiments and try targets`

---

### Task 2: The grader

**Files:**
- Create: `src/renderer/lessons/grader.ts`
- Test: `src/renderer/lessons/__tests__/grader.test.ts`

**Interfaces:**
- Consumes: `Target`, `Hand` (Task 1).
- Produces:
  - `interface LessonHit { time: number; velocity: number; hand: Hand | null; keyboard: boolean }`. `hand` is null in one-pad mode.
  - `interface GradeOptions { windowMs: number; checkHands: boolean; now?: number }`.
  - `type NoteStatus = 'pending' | 'on-time' | 'early' | 'late' | 'missed'`.
  - `interface NoteGrade { status: NoteStatus; offsetMs: number | null; handOk: boolean | null; graceOk: boolean | null }`.
  - `interface TryGrade`:
    - `notes: NoteGrade[]`, in target order.
    - `onTime: number` (0–1).
    - `early: number; late: number; missed: number; extras: number`.
    - `accents: 'ok' | 'weak' | 'n/a' | 'keyboard'`.
    - `grace: number | null`: the share right, or null with no grace notes.
    - `hands: number | null`: null when not checked.
    - `tendency: 'rushing' | 'dragging' | null`.
    - `passed: boolean`.
  - `gradeTry(targets: Target[], hits: LessonHit[], o: GradeOptions): TryGrade`.

**Algorithm** (the tests below pin it):
- **Radius.** `radius = 2 × windowMs`. Each target claims a zone `[t − before, t + radius]`. `before` is `radius`, or `radius + graceMax` for a grace target, where graceMax is 60 for a flam and 80 for a drag.
- **Zone boundaries.** Between consecutive targets a and b, the zone boundary is their midpoint. When b has grace notes, the boundary moves earlier to `b.time − graceMax(b)`, but never before `a.time`. Zones never overlap.
- **Assigning hits.** Each hit goes to the zone it falls in. A hit in no zone is an extra.
- **The main hit.** For a non-grace target, the main hit is the assigned hit nearest t. For a grace target, it is the latest assigned hit. Then:
  - Grace hits are the assigned hits in `[main − graceMax, main − graceMin]`, where graceMin is 10 for a flam and 0 for a drag. The latest `grace` count of them are used.
  - Every other assigned hit is an extra.
- **Status.** `|offset| ≤ windowMs` is on-time. Up to `radius` it is early (offset < 0) or late. A target with no main hit is missed. With `now` set, a target whose zone end is later than `now` and that has no main hit yet is pending; such targets count in no total.
- **Grace right.** The grace count is complete, each grace hit is softer than the main hit (skipped when keyboard), and, with checkHands, each grace hit is on the opposite hand.
- **Scores.**
  - `onTime = onTimeCount / (graded targets + extras)`. Graded targets are all targets that aren't pending. With nothing graded, onTime is 0.
  - `accents`:
    - `'n/a'` if the targets have no accented notes or no unaccented notes;
    - `'keyboard'` if any main hit came from the keyboard;
    - `'ok'` if the mean velocity of the matched accented notes is at least 1.25 times that of the matched unaccented notes;
    - `'weak'` otherwise, including when either group has no matched notes.
  - `tendency`: the mean offset of matched notes; below `−windowMs/3` is rushing, above `windowMs/3` is dragging.
  - `passed = onTime ≥ 0.9 && accents !== 'weak' && (grace === null || grace ≥ 0.8) && (hands === null || hands ≥ 0.9)`.

- [ ] **Step 1: Write the failing tests**

Build targets with Task 1's `buildTargets` and a fixed `beatTime`. The helper `perfect(targets, dv?)` makes one hit per target, at its time, with velocity 100 for accents and 70 otherwise.
- `perfect playing passes`: onTime 1, accents `'ok'`, passed true.
- `hits 30 ms late are late at window 20 and on time at window 50`.
- `a hit 2.5 windows off is an extra and the note is missed`.
- `flat accents are weak and fail`: all hits at velocity 80 on the single paradiddle.
- `single stroke roll has no accents to check`: accents `'n/a'`.
- `keyboard hits skip the accent check`: all hits `keyboard: true`, velocity 96, accents `'keyboard'`, passed true.
- `extra hits lower the score`: perfect plus 20 random-time extras on 128 notes gives onTime `128/148`.
- `rushing is reported`: every hit 12 ms early at window 30 gives tendency `'rushing'`.
- `a flam grace note is not graded as an early main note`: flam at window 50; grace at t−30 (velocity 40), main at t (velocity 90). The note is on-time with offset 0, graceOk true, extras 0.
- `a flam tap grace at 130 BPM belongs to its own flam` (Review Focus 3).
- `an unwanted flam is an extra`: single stroke roll with an extra soft hit 20 ms before a note gives extras 1.
- `hands: a left note on the right pad is a hands error, still on time`.
- `no hits at all`: onTime 0, every note missed, accents `'weak'` (the single paradiddle) or `'n/a'` (single stroke), passed false, no NaN anywhere (Review Focus 4).
- `with now set, notes not yet due are pending and count in no total`.

- [ ] **Step 2: Run and see them fail.** Run: `npx jest src/renderer/lessons/__tests__/grader.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `gradeTry`.**
- [ ] **Step 4: Run.** Expected: PASS; tsc clean.
- [ ] **Step 5: Commit** `feat(lessons): grade a try`

---

### Task 3: Beat times as heard

**Files:**
- Create: `src/renderer/lessons/beat-anchor.ts`
- Modify: `src/renderer/audio/native-audio-engine.ts` (`metronomePosition`, around line 350)
- Test: `src/renderer/lessons/__tests__/beat-anchor.test.ts`, `src/renderer/audio/__tests__/native-audio-engine.test.ts`

**Interfaces:**
- Consumes: `BeatPosition { barBeat; msSinceBeat }` from `metronome/click-samples.ts`.
- Produces:
  - `class BeatAnchor`:
    - `constructor(startedAt: number, beatMs: number)`, where `startedAt` is `performance.now()` when the metronome started.
    - `add(sentAt: number, receivedAt: number, p: BeatPosition): void`.
    - `beatTime(beat: number): number | null`, in ms in the `performance.now()` domain; null until the first `add`.
  - Each `add` estimates the time of the current beat as `(sentAt + receivedAt)/2 − msSinceBeat` and its count from start as `k = round((estimate − startedAt) / beatMs)`. It keeps beat 0's time, `estimate − k·beatMs`, from the poll with the shortest round trip so far.
  - The native `metronomePosition()` now returns the position as heard: it subtracts `outputLatencyMs()` from `msSinceBeat`. While that is negative, it adds `60000/bpm` and steps `barBeat` back by one (mod beatsPerBar), using the running `metroPlan`.

- [ ] **Step 1: Write the failing tests**
  - `beat 0 comes from the first poll`: startedAt 1000, beatMs 500, a poll sent 1700 and received 1710 with msSinceBeat 155. Then `beatTime(0) === 1050` and `beatTime(4.5) === 3300`.
  - `a shorter round trip replaces the estimate; a longer one does not`.
  - `a poll before the first beat is heard (negative msSinceBeat) still gives beat 0`.
  - `null before any poll`.
  - Native: `the position subtracts the output delay`. Stats say barBeat 1, 20 ms since the beat, with an output delay of 30 ms and a 120 BPM 4/4 plan. The result is `{ barBeat: 0, msSinceBeat: 490 }`. Use the existing fake bridge in that test file.
- [ ] **Step 2: Run and see them fail.** Run: `npx jest src/renderer/lessons/__tests__/beat-anchor.test.ts src/renderer/audio/__tests__/native-audio-engine.test.ts`.
- [ ] **Step 3: Implement both.**
- [ ] **Step 4: Run.** Expected: PASS, including the existing metronome-controller tests.
- [ ] **Step 5: Commit** `feat(lessons): beat times as heard`

---

### Task 4: Progress store

**Files:**
- Create: `src/renderer/lessons/lesson-progress.ts`
- Test: `src/renderer/lessons/__tests__/lesson-progress.test.ts`

**Interfaces:**
- Produces:
  - `LEFT_PADS = ['tom-high', 'tom-mid', 'tom-low', 'ride', 'crash'] as const`; `type LeftPad`.
  - `interface LessonProgress { steps: Record<string, { passed: boolean; best: number | null }[]>; handCheck: boolean; leftPad: LeftPad }`. Each rudiment has 6 entries, and `best` is the best onTime (0–1).
  - `DEFAULT_PROGRESS`: no steps, handCheck false, leftPad `'tom-mid'`.
  - `parseLessonProgress(v: unknown): LessonProgress`. It drops unknown rudiment ids and bad entries, and pads to six steps.
  - `recordTry(p: LessonProgress, id: string, step: number, g: TryGrade): LessonProgress`. It returns a new object: `passed` stays true once true, and `best` is the max.
  - `stepsOf(p, id)`: always six entries.
  - `suggestedStep(p, id): number`, the first step not passed, or 5 when all are passed.

- [ ] **Step 1: Failing tests**:
  - `parses garbage to the default`.
  - `keeps passed steps and best scores`.
  - `drops unknown rudiments`.
  - `a failed try never unpasses a step`.
  - `best keeps the max`.
  - `suggests the first unpassed step`.
  - `suggests the last step when all are passed`.
  - `rejects a left pad not in LEFT_PADS`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(lessons): store progress`

---

### Task 5: The metronome takes orders from a lesson

**Files:**
- Modify: `src/renderer/metronome/metronome-controller.ts`, `src/renderer/ui/metronome-bar.ts`
- Test: `src/renderer/metronome/__tests__/metronome-controller.test.ts`, `src/renderer/ui/__tests__/metronome-bar.test.ts`

**Interfaces:**
- Produces:
  - `MetronomeView.setLocked(locked: boolean): void`. The bar disables `bpm`, `slower`, `faster`, `tap` and `meter`, and leaves `sound` and `volume` alone. `keepingTime` passes it through.
  - `MetronomeController` gains these methods:
    - `lock(o: { bpm: number; meter: Meter } | null): void`. While locked, `plan()` and the view use the lock's bpm and meter. `update()` drops `bpm` and `meter` from patches, but sound and volume still apply and are saved. Nothing about the lock is saved. Unlocking shows and uses the user's own settings again.
    - `start(): void` and `stop(): void`, the explicit forms of `toggle`.
    - `onStart(cb: (at: number) => void): () => void`, called with `now()` every time `begin()` actually starts the engine's metronome.
    - `onHalt(cb: () => void): () => void`, called when a running metronome is halted by `audioBusy`, `audioFailed` or `stop`.

- [ ] **Step 1: Failing tests**:
  - `lock plays the lesson tempo and shows it`: the engine gets `startMetronome({ bpm: 90, beatsPerBar: 4, … })` and the view gets settings with bpm 90.
  - `while locked, tempo and meter changes are ignored but the sound changes and is saved` (Review Focus 2).
  - `unlock brings back the user's own tempo and meter`.
  - `the lock is never saved`.
  - `onStart fires with the time the engine started, not when start was asked for, if the audio was busy`.
  - `onHalt fires on audioBusy while running`.
  - Bar test: `locked disables tempo, tap and meter only`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx jest src/renderer/metronome src/renderer/ui` and tsc. Expected: PASS.
- [ ] **Step 5: Commit** `feat(metronome): lessons can lock the tempo and follow starts`

---

### Task 6: The lesson session

**Files:**
- Create: `src/renderer/lessons/lesson-session.ts`
- Test: `src/renderer/lessons/__tests__/lesson-session.test.ts`

**Interfaces:**
- Consumes: Tasks 1–5.
- Produces:
  - `interface LessonMetronome`, the part of `MetronomeController` the session uses: `lock`, `start`, `stop`, `onStart`, `onHalt`.
  - `interface LessonView`:
    - `show(state: LessonViewState): void`
    - `hide(): void`
    - `highlight(hand: Hand | null): void`
  - `type LessonViewState`:
    - `rudiment`, `step`, `bpm`;
    - `phase: 'ready' | 'count-in' | 'playing' | 'done'`;
    - `targets: Target[]`; `grade: TryGrade | null`;
    - `now: number`; `barStart: number | null`; `barMs: number`;
    - `handCheck: boolean`.
  - `interface SessionDeps`:
    - `metronome: LessonMetronome`; `view: LessonView`;
    - `position: () => Promise<BeatPosition | null>`;
    - `progress: () => LessonProgress`; `saveProgress: (p: LessonProgress) => void`;
    - `now?: () => number`; `onOpen?: (open: boolean) => void`.
  - `class LessonSession`:
    - `open(rudimentId: string, step: number): void`
    - `toggle(): void`: start or stop a try
    - `hit(piece: DrumPieceId, velocity: number, time: number, keyboard: boolean): void`
    - `audioBusy(): void`
    - `close(): void`
    - `readonly isOpen: boolean`

**Behavior:**
- **`open`** stops any running try, locks the metronome to `{ bpm: tempos[step], meter: '4/4' }`, calls `onOpen(true)`, and shows the `'ready'` phase.
- **`toggle` from ready or done** calls `metronome.start()`. On `onStart(at)`, it creates a `BeatAnchor(at, 60000/bpm)` and polls `position()` every 100 ms, recording sent and received times. Targets are built with `anchor.beatTime`; a beat time that is still null holds the phase at count-in.
- **The view during a try:** a 30 ms render loop calls `view.show` with the live `gradeTry(..., { now })`. It is `'count-in'` before beat 4 and `'playing'` after.
- **The try ends** when `now` passes the last target's time plus 2 × the window. The session then stops the metronome, grades without `now`, saves `recordTry`, and shows `'done'`.
- **`toggle` during a try**, or `onHalt`, or `audioBusy`, throws the try away. The metronome stops and the phase is `'ready'`, with nothing saved.
- **`hit`** counts only during a try, and only as the pad rules say. In one-pad mode, a snare hit has hand null. With the hand check, snare means `'R'`, the left pad means `'L'`, and other pads are ignored.
- **`highlight`** is the hand of the next pending note while playing, and null otherwise.
- **`close`** stops any try, unlocks the metronome, calls `view.hide()`, and calls `onOpen(false)`.

- [ ] **Step 1: Failing tests**, with a fake metronome and a fake clock (`now` you advance, and jest fake timers):
  - `open locks the step tempo in 4/4`.
  - `a clean try passes and saves`: feed perfect snare hits at the target times from a fixed position stub. Expect `saveProgress` called with step passed, and phase `'done'`.
  - `a try starts only when the metronome really starts`.
  - `kick and hi-hat hits are ignored in one-pad mode`.
  - `with the hand check, the left pad is the left hand and other pads are ignored`.
  - `the audio restarting mid-try throws the try away and saves nothing` (Review Focus 1).
  - `toggle mid-try stops without grading`.
  - `close mid-try stops, unlocks and hides` (Review Focus 5).
  - `open another lesson mid-try stops the first and locks the new tempo` (Review Focus 5).
  - `highlight follows the next note's hand`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(lessons): run a lesson try`

---

### Task 7: The note lane and the Lessons list

**Files:**
- Create: `src/renderer/ui/lesson-lane.ts`, `src/renderer/ui/lessons-list.ts`, `src/renderer/styles/lessons.css`
- Test: `src/renderer/ui/__tests__/lesson-lane.test.ts`, `src/renderer/ui/__tests__/lessons-list.test.ts`

**Interfaces:**
- Consumes: `LessonView`, `LessonViewState` (Task 6); `LessonProgress`, `stepsOf`, `suggestedStep`, `LEFT_PADS` (Task 4); `RUDIMENTS` (Task 1).
- Produces:
  - `class LessonLane implements Omit<LessonView, 'highlight'>`:
    - `constructor(host: HTMLElement, h: { toggle(): void; again(): void; next(): void; back(): void; close(): void })`.
  - `class LessonsList`:
    - `constructor(root: HTMLElement, toggleHost: HTMLElement, h: { pick(id: string, step: number): void; setHandCheck(on: boolean): void; setLeftPad(p: LeftPad): void })`.
    - `render(p: LessonProgress): void`; `open(): void`; `close(): void`; `readonly isOpen: boolean`.

**What they show (from the spec):**
- **The lane** shows the bar containing `now`, as note cells laid out by `beat` (`data-status` = the note's status, `data-accent`, small grace letters before the main letter), plus a "now" line at `(now − barStart)/barMs`.
  - The header reads `Lesson: {name} · step {n} of 6 · {bpm} BPM`.
  - The buttons are Start or Stop, Again, Next step (hidden on step 6), Back to lessons and Close.
  - The score line shows, in this order: `On time {n}%`; then `Accents ✓`, `Make the accents louder`, `Accents: —` or `Accents: not checked (keyboard)`; then `Early {n} · Late {n} · Missed {n}`; then `You rush` or `You drag` when set; and `Hands {n}%` or `Hands: not checked`.
  - With phase `'done'`, it adds `Passed!` or `Try again: you need 90% on time`.
- **The Lessons button** is created by `LessonsList` in `toggleHost`, with the text `Lessons`.
- **The list** groups the rudiments by family under the family labels. Each rudiment shows its name, the sticking (accents marked, grace notes small), and six dots, filled when passed with the best score in their `title`. Clicking the name picks `suggestedStep`, and clicking a dot picks that step.
  - At the bottom: a `Check my hands` checkbox and a `Left hand` select over `LEFT_PADS`, using the existing piece names.
- **Styles:** follow `metronome-bar` and the customizer panel, with accent orange `#ffcf6e`, on-time green and early/late red, as in the chosen mockup A. The lane replaces the strip's place (height 216px, like `.strip`).

- [ ] **Step 1: Failing tests**:
  - Lane:
    - `shows the step header`.
    - `marks statuses and accents`.
    - `puts the now line at the bar position`.
    - `shows each accent message`.
    - `hides Next step on the last step`.
    - `the buttons call their handlers`.
  - List:
    - `groups by family in order`.
    - `fills passed dots`.
    - `the name picks the suggested step`.
    - `a dot picks its step`.
    - `the hand check and left pad call their handlers`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement**, and add every new string to `pt-br.ts` and `es.ts`.
- [ ] **Step 4: Run** `npx jest src/renderer/ui src/renderer/i18n` and tsc. Expected: PASS.
- [ ] **Step 5: Commit** `feat(lessons): note lane and lessons list`

---

### Task 8: Wire it into the app, docs and screenshots

**Files:**
- Modify: `src/renderer/renderer.ts`, `src/renderer/index.html` (add `<section id="lesson-lane" class="lesson-lane" hidden></section>` after `#strip`), `README.md`, `scripts/readme-shots.mjs`, `docs/images/*.jpg`

**Behavior:**
- **Loading.** `load('lessons')` joins the `Promise.all`. Progress is saved with a `debounced` saver on key `lessons`, and flushed on `beforeunload`.
- **Hits.** `playHit` gains a `keyboard = false` argument; the keyboard fallback passes true. After playing, it calls `session.hit(hit.piece, velocity, time, keyboard)`. MIDI hits use `event.timestamp`.
- **The M key.** It calls `session.toggle()` while `session.isOpen`, and `metronome.toggle()` otherwise.
- **Opening and closing.**
  - `onOpen(true)` hides the timeline: `scene.setTimeline('off')`, `strip.setVisible(false)` and `app.dataset.lesson = 'on'`.
  - `onOpen(false)` restores the saved timeline mode and clears `scene.highlight`.
  - `view.highlight(hand)` maps to `scene.highlight(visualFor(...))`: snare for R, or for any hand without the hand check; the left pad for L.
- **Audio.** `engines.onAudioBusy` also calls `session.audioBusy()`.
- **Panels.** The Lessons list closes the settings and customizer panels when it opens, and they close it.
- **Opening pad setup closes the lesson.**
- **Docs.** In the README, add the lessons to Features and Usage.
- **Screenshots.** In `readme-shots.mjs`, add `lesson.jpg`: open the single paradiddle at step 1 and play the groove's first two bars on time. Show it in the README. Then redraw all the images.

- [ ] **Step 1: Run the full suite and tsc.** Expected: PASS before you change anything.
- [ ] **Step 2: Wire the app as described.**
- [ ] **Step 3: Check it in the running app** (`npm start`):
  - Open Lessons, pick the single paradiddle, and press M. You should hear the count-in, and the lane should sweep.
  - Play on the keyboard S key: the notes color, and the score shows "Accents: not checked (keyboard)".
  - Change the kit mid-try: the try is thrown away.
  - Close: your own tempo and the timeline come back.
  - Check all three audio modes.
- [ ] **Step 4: Run the full suite and tsc.** Expected: PASS.
- [ ] **Step 5: Package and run `scripts/readme-shots.mjs`**, then look at every image. The README gets `docs/images/lesson.jpg`.
- [ ] **Step 6: Commit** `feat(lessons): open lessons from the top bar`, then `docs: show the lessons in the README`.
