# Rudiment lessons (training mode)

**Why:** the user wants play-along classes on the main drum rudiments that take a drummer from beginner to expert. The app shows a rudiment, you play it on your kit against the metronome, and the app tells you how well you played it.

## Goals

- Lessons for the main rudiments, each in tempo steps from slow (beginner) to fast (expert).
- Grade every try: hits on time, early or late, accents louder than the other notes, grace notes in the right place, and, if asked, the right hands.
- Practise on one pad like a real drummer, with an optional hand check on two pads.
- Remember which steps have been passed.

## Non-goals (for now)

- The app does not play the pattern for you (no demo, no "listen first"). The user chose: show only.
- No locks. Every rudiment and every step can be picked at any time. The user chose this.
- No grooves or songs, no kick or hi-hat parts. Rudiments only, on hands.
- Not all 40 rudiments in the first version (see the list below); the rest can be added as data later.
- No sheet music notation. The pattern is shown as sticking letters (R, L) with accents.

## Anti-goals

- Grading against anything other than the click you hear. If the grade and your ears disagree, the lesson is worthless.
- A grade that changes with the audio mode. Standard, Low and Ultra must grade the same playing the same way.
- A beginner left with no way forward. Nothing is locked, and the app suggests the next step.

## Approaches

1. **Grade against the existing metronome.** **Picked.** A lesson starts the metronome at the step's tempo. Every hit's time is compared with the beat position the metronome already reports (what drives the beat lights), as heard, after the audio output delay. Works the same in all three modes and reuses what is there.
2. A separate lesson clock. Ruled out: it would drift apart from the click you hear, so you would be graded against something you can't hear.
3. Grading in the native audio engine. Ruled out: Low and Ultra only, much more C code, and hit times already reach the app exactly (MIDI timestamps).

## The rudiments (first version)

About 12, covering all four families of the standard 40:

| Family | Rudiments |
|---|---|
| Rolls | Single stroke roll, Double stroke roll, Five stroke roll |
| Diddles | Single paradiddle, Double paradiddle, Triple paradiddle |
| Flams | Flam, Flam tap, Flam accent, Flamadiddle |
| Drags | Drag, Single ratamacue |

Each rudiment is data: a pattern that fills a whole number of beats, where each note has its place in the beat, its hand (R or L), whether it is accented, and how many grace notes it has (1 for a flam, 2 for a drag), plus its tempo steps. The usual counting is used (16th notes for rolls and diddles, 8th-note triplets for flam accent; the builder takes the standard sticking from the Percussive Arts Society's 40 rudiments). Adding a rudiment means adding an entry, not code.

**Tempo steps (my call):** six steps per rudiment, beginner to expert. The tempos fit each rudiment (for example single paradiddle 60, 75, 90, 105, 120, 140 BPM); the builder sets them per rudiment. "On time" gets stricter as the steps go up: within 50, 45, 40, 30, 25, 20 ms of the target, before or after.

## What the user sees

Picked from mockups (option A): the kit stays on screen, and during a lesson the timeline area at the bottom (strip or ring, whichever is chosen) becomes a **note lane**:

```
♩ 80   ● ○ ○ ○            Lesson: Single paradiddle · step 2 of 6
              [kit, with the pad to hit next glowing]
 [R>][L ][R ][R ][L>][R ][L ][L ]   ← a "now" line sweeps through
 On time 92%   Accents ✓   Early 1 · Late 2   Hands: not checked
```

- Accented notes are marked (orange, with ">"). Grace notes show as small letters before their note.
- As you play, each note turns green (on time) or red (early or late, shown which), and a missed note is marked as missed.
- The pad to hit next glows on the kit (the snare, or the left-hand pad when the hand check is on).

**The Lessons list** opens from a **Lessons** button in the top bar (my call: next to the metronome bar). It is grouped by family. Each rudiment shows its pattern and its six steps as dots, filled for passed steps. Clicking a rudiment opens its suggested step (the first not passed); clicking a dot opens that step. A **Check my hands** switch with a pad picker for the left hand sits at the bottom of the list.

```
Lessons
 Rolls     Single stroke ●●●●○○   Double stroke ●○○○○○   Five stroke ○○○○○○
 Diddles   Single paradiddle ●●○○○○   Double ○○○○○○   Triple ○○○○○○
 Flams     Flam ○○○○○○   Flam tap ○○○○○○   Flam accent ○○○○○○   Flamadiddle ○○○○○○
 Drags     Drag ○○○○○○   Single ratamacue ○○○○○○
                                   [ ] Check my hands (left hand: Mid tom ▾)
```

All new text is translated into Portuguese (Brazil) and Spanish like the rest of the app. Rudiment names use the usual drummer's name in each language.

## A try, step by step

1. Picking a step closes the list. The lane shows the pattern; the metronome is set to the step's tempo (my call: 4/4; the user's click sound and volume stay as they are).
2. Start with the lane's Start button or **M**. One bar of count-in clicks, then the graded part: **8 bars** (my call). The pattern repeats to fill them.
3. At the end the metronome stops and the score shows: percent on time, early and late counts, missed notes, accents, grace notes and, if checked, hands.
4. **90% or better on time, with the accents right, passes the step** (and the hands right, when checked). The dot fills and is saved. Below that, try again. Either way the app offers: Again, Next step, Back to lessons.
5. Stopping in the middle (M or Stop) throws the try away without grading.
6. Leaving the lesson (Back to lessons, or Close) brings back the timeline and the metronome tempo and meter the user had before.

## Grading rules

- **Which hits count.** One-pad mode: hits on the snare (any zone) count; other pads are ignored, so a foot keeping time on the kick doesn't hurt. Hand check: hits on the snare are the right hand, hits on the chosen pad are the left hand; other pads are ignored. *(My call: snare for the right hand, user picks the left-hand pad.)*
- **Matching.** Each counted hit is matched to the nearest target note not yet matched, within the step's window, whatever pad it came from (the hand is graded separately). A target with no hit in its window is **missed**. A hit that matches nothing is an **extra**. Score: on time = matched notes ÷ (target notes + extras), so random extra hits can't pass. *(My call.)*
- **Grace notes are sorted out before matching (my call).** For a note with grace notes, among the hits from its grace range through its window, the last one is the main note and the softer hits just before it are its grace notes. So a flam's grace note is never graded as an early main note. A soft hit just before a note that has no grace note is an extra, so unwanted flams count against you.
- **Rudiments with no accents** (single and double stroke roll): the accent check doesn't apply. The step passes on timing alone and the score shows "Accents: —". *(My call.)*
- **Early or late** is reported for every matched note, in ms, so the summary can say "you rush" or "you drag" (my call: say it when the average is off by more than a third of the window).
- **Accents (my call):** right when the average velocity of accented notes is at least 25% higher than the average of the unaccented ones. Reported as ✓ or "make the accents louder".
- **Grace notes (my call):** a flam's grace note is a hit 10 to 60 ms before its main note and softer than it; a drag's two grace notes both fall in the 80 ms before the main note, softer. Grace notes don't count toward "on time"; they are reported on their own and must be right in at least 80% of cases to pass. On one pad they are told apart by time and softness only; with the hand check, also by hand.
- **Hands (when checked):** each matched note must come from the pad of its hand; 90% to pass, and this is required to pass the step. A left-hand note played on the snare still counts for timing; it is only a hands error.
- **Timing reference.** Target times come from the metronome's beat position as heard (after the output delay). The Web engine already reports the position as heard; the native engine's position does not subtract its output delay yet, and must for grading. Hit times are the MIDI timestamps already used for the latency readout.

## Saving

Passed steps are saved per rudiment with the existing settings store (a new key, e.g. `lessons`), together with the hand-check switch and its pad. The best score per step is saved too, so the list can show it on hover (my call).

## Left to the builder

- The exact tempo steps per rudiment, inside the beginner-to-expert range.
- The lane's exact look and animation, matching the app's style.
- How the lane fits the ring layout (the ring view switches to the lane for the lesson, then back).

## Keyboard drums

Keyboard drums (A, S, D…) count as hits like a real kit for timing and hands. They always hit at the same velocity, so when any graded hit in a try came from the keyboard, the accent and grace-note softness checks are skipped: the score shows "Accents: not checked (keyboard)" and the step can pass on timing (and hands, when checked). The user chose this. Grace notes on the keyboard are judged by time only.
