# MIDI Drum Kit Visualizer - Implementation Plan

## Context

Build a real-time MIDI drum visualizer as an Electron desktop app. The app listens to a Yamaha electronic drum kit (DTX series) via USB/MIDI and displays a **front-facing** (audience perspective) drum kit layout where each piece highlights when struck, with velocity-sensitive visual feedback.

## Architecture

- **Electron** (Main + Renderer process)
- **Web MIDI API** in the renderer for lowest-latency MIDI input
- **SVG** rendering with CSS animations for drum kit visualization
- **TypeScript** throughout
- **electron-store** for persisting settings/mappings

```
Main Process                    Renderer Process
├── App lifecycle               ├── Web MIDI API (direct)
├── MIDI permission handlers    ├── MIDIManager class
├── IPC: settings read/write    ├── SVG DrumKitRenderer
└── electron-store              ├── Drum map management
    ↕ contextBridge (preload)   └── UI components (vanilla TS)
```

## Project Structure

```
drum-kit-setup/
├── src/
│   ├── main/
│   │   ├── main.ts              # Electron main process, MIDI permissions
│   │   └── preload.ts           # contextBridge for settings IPC
│   └── renderer/
│       ├── index.html
│       ├── renderer.ts          # App entry, wires MIDI → visuals
│       ├── styles/
│       │   ├── main.css
│       │   ├── drum-kit.css     # SVG animations (CSS class toggle + keyframes)
│       │   └── settings.css
│       ├── midi/
│       │   ├── midi-manager.ts  # Device enumeration, MIDI message parsing
│       │   └── midi-types.ts    # Interfaces for MIDI events/devices
│       ├── drums/
│       │   ├── drum-map.ts      # GM + Yamaha DTX presets, custom mapping
│       │   ├── drum-kit-renderer.ts  # SVG rendering + hit animation
│       │   ├── drum-pieces.ts   # Piece definitions (positions, colors, shapes)
│       │   └── drum-types.ts    # Types for drum pieces and maps
│       └── ui/
│           ├── device-selector.ts    # MIDI device dropdown
│           ├── mapping-editor.ts     # Note mapping table + MIDI Learn
│           └── settings-panel.ts     # Collapsible settings container
├── package.json
├── tsconfig.json
├── forge.config.ts
└── .gitignore
```

## Implementation Steps

### Phase 1: Scaffold Electron Project
1. Initialize with `npx create-electron-app@latest . --template=webpack-typescript` (use temp dir if needed)
2. Install `electron-store`
3. Restructure into `src/main/` and `src/renderer/` layout
4. Update Webpack config in `forge.config.ts` for new entry points
5. Set up `.gitignore` (node_modules, out, .webpack)

### Phase 2: Main Process
1. `main.ts` - Create BrowserWindow, configure MIDI permission handlers (`setPermissionRequestHandler` for `midi`/`midiSysex`), set up `electron-store` IPC handlers
2. `preload.ts` - Expose `saveSettings`/`loadSettings` via `contextBridge`

### Phase 3: MIDI Input System
1. `midi-types.ts` - Define `MIDIDeviceInfo`, `MIDINoteEvent` interfaces
2. `midi-manager.ts` - Web MIDI API wrapper: `initialize()`, `getDevices()`, `selectDevice()`, `onNote()` callback system. Parse raw MIDI bytes (status, note, velocity, channel). Handle Note On with velocity 0 as Note Off.

### Phase 4: Drum Mapping
1. `drum-types.ts` - Define `DrumPieceId` union type, `DrumPieceDefinition`, `DrumMap` interfaces
2. `drum-map.ts` - Ship with General MIDI and Yamaha DTX presets. Multiple notes can map to same piece (multi-zone pads). Custom maps saved via electron-store. Yamaha DTX default mapping: kick=36, snare=38, closed HH=42, open HH=46, pedal HH=44, tom-high=48, tom-mid=45, tom-low=43, crash=49, ride=51.

### Phase 5: SVG Drum Kit Visualization
1. `drum-pieces.ts` - Define ~12-16 pieces with normalized positions (0-1), colors, shapes for a **front-facing** drum kit layout (audience perspective: hi-hat on right, ride on left, kick at bottom center, cymbals at top, toms descending left-to-right)
2. `drum-kit-renderer.ts` - Create SVG with `viewBox="0 0 1000 800"`. Render pieces as ellipses with labels. `hit(pieceId, velocity)` method toggles CSS `.hit` class with `--hit-intensity` custom property
3. `drum-kit.css` - CSS keyframes: scale pulse + glow (`filter: brightness + drop-shadow`), velocity modulates intensity via CSS custom property. 200ms animation duration.

### Phase 6: UI Components
1. `device-selector.ts` - Dropdown listing MIDI inputs, remembers last used device
2. `mapping-editor.ts` - Table view of note→piece mappings, MIDI Learn button (click piece, hit pad, captures note), preset selector dropdown
3. `settings-panel.ts` - Gear icon toggle, contains device selector + mapping editor

### Phase 7: Wire Everything Together
1. `renderer.ts` - Initialize MIDIManager → DrumKitRenderer → UI. On `noteon`, look up piece in current DrumMap, call `renderer.hit(pieceId, velocity)`
2. Add "no device connected" overlay message
3. Add keyboard fallback for testing (A=kick, S=snare, D=hihat, etc.)

## Key Design Decisions

| Decision | Choice | Why |
|----------|--------|-----|
| SVG over Canvas | SVG | <20 elements, per-element CSS animation, resolution-independent, GPU-accelerated |
| MIDI in renderer | Web MIDI API | No IPC latency, sub-10ms visual response |
| No MIDI library | Raw Web MIDI API | API is simple, avoids dependency bloat |
| No framework | Vanilla TS | Single view, no routing, minimal UI complexity |

## Dependencies

- **Production**: `electron-squirrel-startup`, `electron-store`
- **Dev**: Electron Forge + Webpack + TypeScript template (auto-installed)

## Verification

1. Run `npm start` to launch the Electron app
2. Connect an electronic drum kit via USB
3. Select the MIDI device from the dropdown
4. Hit drum pads and verify each piece highlights with correct timing
5. Test velocity sensitivity (soft vs hard hits → dim vs bright glow)
6. Test MIDI Learn: click a piece, hit a pad, confirm mapping updates
7. Test keyboard fallback when no MIDI device is connected
8. Test device hot-plug (connect/disconnect while app is running)
