# Kit customization and mapping profiles — design

Date: 2026-12-18. Branch: `feat/kit-customization`.

## Intent

The user wants to "test the limits" of what they can do with the 3D kit view: change everything about how the kit looks and where things sit. They also want to save pad mappings under names and switch between them. They opted out of design questions ("do it all"), so everything below except the user's own words is a controller call.

User's words: "customize the kit we are seeing (colors and all)", "do it all", "save custom midi mappings and restore them", "once you click outside close the settings" (done in 6b1913e).

## Feature A — MIDI mapping profiles

- A profile is a name + a serialized `PadMap` (`serializePadMap`/`deserializePadMap` in `src/renderer/pads/pad-map-store.ts`): notes with zones, hi-hat controller and inversion.
- Settings gets a **Mapping profiles** section (between Sound and Advanced):
  - a dropdown of saved profiles;
  - **Save as new** (inline name field, no `window.prompt` — Electron does not support it);
  - **Update** (overwrite the selected profile with the current map);
  - **Load**;
  - **Rename** and **Delete** (inline confirm; no `window.confirm`);
  - **Export** (downloads `<name>.drumcompanion-mapping.json`);
  - **Import** (file input; the file is validated through `deserializePadMap`, invalid files show an error and change nothing).
- Loading a profile makes it the active `padMap`: it is saved under the existing `padMap` key, re-initializes hi-hat state, and refreshes the Advanced table.
- The list persists under the settings key `mappingProfiles` as `{ version: 1, profiles: [{ id, name, padMap, savedAt }] }`. Names are unique (case-insensitive); empty names are rejected.
- The active profile's id is remembered under `activeMappingProfile`. Editing the map afterwards (pad setup, Learn) marks the selection as "modified" until the user updates or saves as new.
- Pure logic (add, rename, delete, update, validation, import parsing) lives in a module with unit tests. The UI is a thin class with jsdom tests.

## Feature B — kit customization ("Customize kit")

### What can be changed

The whole look is one JSON-serializable `KitLook` object. Defaults reproduce today's look exactly.

- **Drums (shells):** finish — sparkle, gloss (solid), satin, wood grain, pearl; color (plus a second color for wood/pearl); hoop style — chrome or shell-colored. One kit-wide setting, with an optional per-drum override (kick, snare, each tom).
- **Snare shell:** chrome (today) or matching the kit.
- **Heads:** coated (cream), clear, black, or a custom color.
- **Hardware:** chrome, black, gold, or brushed nickel (stands, lugs, hoops when chrome).
- **Cymbals:** traditional gold, brilliant (bright), dark/raw, or a custom tint.
- **Kick front head:** color, logo text (up to two lines: a title and a subtitle), logo text color, ring color; or no logo; and the port hole on or off.
- **Stage:** rug color and pattern (rings, plain, none), floor (wood, dark, concrete), background color, and the two side-light colors (today blue left and red right), plus a light brightness slider within the low-glow limits.
- **Layout:** for every visual piece (kick, snare, hi-hat, tom-high, tom-mid, tom-low, crash, ride, throne): show/hide, move (x and z, and height y), size (scale 0.8–1.25), and spin (rotation around y). The camera and the low-glow limits stay fixed.

### How the user changes it

- A **Customize kit** button (next to the settings gear) opens a side drawer over the right column. The 3D stage stays visible and updates live as values change.
- The drawer has tabs: **Drums**, **Heads & cymbals**, **Hardware**, **Kick logo**, **Stage**, **Layout**, **Presets**.
- In the 3D view, while the drawer is open, clicking a piece selects it (raycast) and jumps to its controls in the Layout tab (and its per-drum override in Drums).
- **Presets:** built-in looks (Classic Red Sparkle = today's default, Black Chrome, Natural Wood, White Pearl, Blue Sparkle, Jazz Vintage) plus user-saved looks: save as new, update, rename, delete, export and import as JSON (same patterns as mapping profiles).
- **Reset** returns to the default look. **Undo** steps back through the last 30 changes in the session.
- The drawer closes on an outside click or Escape, like Settings.

### Persistence

- `kitLook` holds the current look; `kitLookPresets` holds user presets (`{ version: 1, presets: [...] }`).
- Saving is debounced (300 ms) and flushed on `beforeunload`.
- Loading validates and clamps every field; unknown or invalid fields fall back to the default for that field, so an old or hand-edited file never breaks the view.

### Rendering rules

- `StageScene` gains `applyLook(look: KitLook)`. It must not rebuild the whole scene for color changes: materials are updated in place and canvas textures regenerated only when the part they depend on changes. Layout changes move or scale the existing piece groups. A full rebuild is allowed only when a change needs new geometry (for example the port hole), and must keep the hit animations, hi-hat openness and highlight state.
- `hit()` stays cheap and nothing in the MIDI → audio path changes.
- Low glow stays: no bloom, flash limits unchanged (head 0.18, cymbals 0.15), light brightness slider capped so heads do not blow out.
- `destroy()` still disposes everything, including textures regenerated by `applyLook`.

### Code layout (controller call)

- `src/renderer/scene/kit-look.ts` — `KitLook` type, defaults, built-in presets, `parseKitLook` (validate + clamp), pure.
- `src/renderer/scene/look-textures.ts` — canvas texture painters parameterized by the look (wrap finishes, heads, cymbals, logo, rug, floor). Moves the painters out of `materials.ts`.
- `src/renderer/scene/stage-scene.ts` — `applyLook`, piece picking (`pickPiece(clientX, clientY)`).
- `src/renderer/ui/kit-customizer.ts` (+ small per-tab modules if it grows past ~400 lines) and `src/renderer/styles/kit-customizer.css`.
- `src/renderer/looks/look-presets-store.ts` — user presets list logic, pure, tested.

## Non-goals

- Adding extra drums or cymbals (a 4th tom, a second crash, a splash, a china). They need new sounds, mapping keys and pad setup steps; that is its own feature.
- Moving the camera or changing the 3D style (the approved realistic, mirrored, low-glow look stays).
- Uploading your own images as wraps or logos (possible later; not in this round).

## Anti-goals

- A customization that makes hits late or drops frames while playing.
- Losing a user's look or mappings because a stored value is malformed.

## Testing

- Pure modules get unit tests (TDD): `parseKitLook` clamping and fallbacks, presets store, mapping profiles store, import validation.
- UI classes get jsdom tests for wiring (controls change the look object; buttons call the store).
- The scene gets a real-browser screenshot check per built-in preset and with a moved/hidden piece, as in the 3D view task.
