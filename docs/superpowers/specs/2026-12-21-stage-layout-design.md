# Stage layout and timeline

**Why:** the user wants a more modern main view, with its own idea rather than a copy of other drum apps. Picked from mockups: the kit seen from the drummer's seat, with a ring of recent hits on the floor.

## Approaches

1. Drummer's seat, controls in the corners.
2. Kit from above with a groove ring around it.
3. Bright studio with a scrolling timeline.

Picked: 1 and 2 together, with the timeline of 3 as an alternative to the ring.

## What it does

- The 3D kit fills the window. Name at the top left, connection and latency at the top right, drum kit and volume at the bottom left, tips, Settings and Customize at the bottom right.
- Each piece has a fixed colour. A hit lights the piece in that colour and shows its velocity, which fades.
- **Settings → Timeline** switches between:
  - **Ring** (default): one track per piece on the floor around the kit, in place of the rug. Hits start at the line in front of the drummer, go around in 8 seconds and fade.
  - **Strip:** the same hits on a scrolling strip under the kit, with the last hit written out. The rug is back and the camera is closer.
  - **Off:** no timeline, rug and closer camera.
- The choice is saved. Colours from Customize still apply.
- Fonts (Barlow) ship with the app, so it does not need the internet.

## Limits

- The app does not know the tempo, so the timeline shows spacing, not early or late. A metronome is a separate feature.
- The scene still draws only while something moves; with no recent hits the timeline does not draw.
