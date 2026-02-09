# DrumCompanion - Tasks

## 1. Scaffold Electron project with TypeScript and Webpack
- Initialize Electron Forge with webpack-typescript template
- Install production dependencies (electron-squirrel-startup, electron-store)
- Restructure into src/main/ and src/renderer/ layout
- Update Webpack config in forge.config.ts for new entry points
- Set up .gitignore
- Verify app launches with `npm start`

## 2. Set up Electron main process with MIDI permissions
- Implement main.ts with BrowserWindow creation
- Configure MIDI permission handlers (setPermissionRequestHandler for midi/midiSysex)
- Set up electron-store IPC handlers (save/load settings)
- Implement preload.ts with contextBridge exposing saveSettings/loadSettings

## 3. Implement MIDI input system
- Define MIDIDeviceInfo and MIDINoteEvent TypeScript interfaces (midi-types.ts)
- Implement MIDIManager class (midi-manager.ts):
  - initialize() - request MIDI access
  - getDevices() - enumerate available MIDI inputs
  - selectDevice(deviceId) - connect to a specific device
  - onNote(callback) - register note event listeners
  - Parse raw MIDI bytes (status, note, velocity, channel)
  - Handle Note On with velocity 0 as Note Off

## 4. Create drum mapping system with Yamaha DTX preset
- Define DrumPieceId, DrumPieceDefinition, DrumMap interfaces (drum-types.ts)
- Implement drum-map.ts with:
  - General MIDI drum map preset
  - Yamaha DTX preset (kick=36, snare=38, closed HH=42, open HH=46, pedal HH=44, tom-high=48, tom-mid=45, tom-low=43, crash=49, ride=51)
  - Support multiple MIDI notes mapping to same piece (multi-zone pads)
  - Custom map persistence via electron-store

## 5. Build SVG drum kit visualization with hit animations
- Define drum piece visual properties in drum-pieces.ts (front-facing layout)
- Implement DrumKitRenderer class (drum-kit-renderer.ts):
  - SVG with viewBox 0 0 1000 800
  - Render pieces as ellipses with labels
  - hit(pieceId, velocity) with CSS class toggle and --hit-intensity
- Implement drum-kit.css animations (scale pulse + glow, 200ms)

## 6. Build UI components (device selector, mapping editor, settings panel)
- device-selector.ts: Dropdown listing MIDI inputs, remembers last used device
- mapping-editor.ts: Table of note→piece mappings, MIDI Learn button, preset selector
- settings-panel.ts: Gear icon toggle, contains device selector + mapping editor

## 7. Wire everything together and add keyboard fallback
- Implement renderer.ts entry point wiring MIDIManager → DrumKitRenderer → UI
- Add "no device connected" overlay message
- Add keyboard fallback (A=kick, S=snare, D=hihat, J=tom-high, K=tom-mid, L=tom-low, space=crash, R=ride)
