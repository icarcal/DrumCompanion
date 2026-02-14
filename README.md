# DrumCompanion

DrumCompanion is a real-time MIDI drum kit visualizer built with Electron and Web MIDI. It renders a front-facing drum kit and highlights each piece with velocity-sensitive glow as you play.

## Features

- Low-latency MIDI input via the Web MIDI API
- Front-facing SVG drum kit with animated hit response
- Yamaha DTX and General MIDI presets
- MIDI Learn for custom note mappings
- Persistent settings (last device + custom mapping)
- Keyboard fallback for quick testing

## Getting Started

1. Install dependencies:

   ```sh
   npm install
   ```

2. Start the app:

   ```sh
   npm start
   ```

## Usage

- Open Settings (gear icon) and select a MIDI device.
- Hit pads to see the kit respond in real time.
- Use Learn in the mapping table to remap notes.
- Keyboard fallback:
  - A: Kick
  - S: Snare
  - D: Hi-hat
  - J: High tom
  - K: Mid tom
  - L: Low tom
  - Space: Crash
  - R: Ride

## Scripts

- `npm start` - Run the Electron app in development mode
- `npm test` - Run the Jest test suite
- `npm run lint` - Lint the TypeScript source
- `npm run package` - Package the app
- `npm run make` - Build distributables

## Notes

- DrumCompanion requires a browser environment that supports Web MIDI (Electron provides this when MIDI permissions are granted).
- If MIDI access is blocked, restart the app and ensure permissions are allowed.
