# Framing: screen, talking head and Recordly

Where the screen and the webcam sit, how they move, and how a Recordly capture keeps its look. Back to the [engine README](../README.md).

## Screen and talking head

OBS records the screen and the webcam on one canvas (`docs/editing-engine-v2-plan.md` §3.10). The edit
engine treats them as two layers with named **states** and switches between them with **layout keys**
anchored to words or times. Everything a state describes animates: position, size, shape, framing,
border, shadow and opacity. Full schema and examples: the header of `lib/layout.mjs`.

```json
"background": { "color": "#0D1B2A" },
"screen": { "states": { "inset": { "rect": [72, 120, 1280, 800], "radius": 24, "shadow": true } } },
"camera": {
  "source": "obs", "crop": [1280, 720, 2560, 440],
  "states": {
    "bubble": { "rect": [1600, 760, 260, 260], "shape": "circle", "border": { "width": 6, "color": "#FFBA08" } },
    "big":    { "rect": [1240, 240, 600, 600], "shape": "circle", "zoom": 1.2, "focus": [0.5, 0.42] },
    "side":   { "rect": [1400, 120, 440, 800], "shape": "rounded", "radius": 28, "shadow": true },
    "full":   { "rect": [0, 0, 1920, 1080] },
    "cutout": { "rect": [1180, 160, 700, 920], "removeBg": true }
  },
  "initial": "bubble"
},
"layout": [
  { "at": { "source": "obs", "word": 120 }, "camera": "big", "ease": 0.5 },
  { "at": { "sec": 95 }, "screen": "inset", "camera": "side", "ease": 0.6 },
  { "at": { "sec": 140 }, "screen": "hidden", "camera": "full", "ease": 0 },
  { "at": { "sec": 180 }, "screen": "full", "camera": "cutout", "ease": 0.6 }
]
```

| You want | How |
|---|---|
| Bubble in a corner, any size | a camera state with `rect` and `shape: "circle"` |
| Bubble grows, moves, goes full frame | a layout key to a bigger state; `ease` animates it |
| Change shape (circle ↔ rounded ↔ rectangle) | states with different `shape` / `radius`; it morphs during `ease` |
| Tighter framing on the face | `zoom` (>= 1) and `focus` (`[x, y]` fractions of the camera picture) |
| Talking head only (screen off) | `"screen": "hidden"` with a full-frame camera state |
| Screen as a card beside the camera (explainers) | a screen state with a smaller `rect`, `radius`, `shadow`; the background shows around it |
| Remove the camera background | `"removeBg": true` on a camera state (see below). Borders and shadows are off for cutouts |
| Hide or bring back the camera | `"camera": "hidden"` (fades) / any visible state |
| Branded backdrop | `background`: `color`, `image` or `video` (looped) |
| Webcam recorded as its own file (Recordly) | `"camera": { "path": ..., "offset": 0 }` on each source, and a camera layer with no `source`; each piece uses its own source's camera file |
| Selfie view, light and colour | `"mirror": true`, `"filter": "eq=gamma=1.15"` on the camera layer |
| A wait sped up with no voice | a range with `"speed": 12, "mute": true` (Ep 0004's fast-forwards) |

Keys switch at the anchor and ease with smoothstep. Keep keys at least `ease` apart.

**Background removal** runs only on the stretches that need it, cached per span:

- `"matte": { "backend": "mediapipe" }` (default): MediaPipe selfie segmentation (Apache-2.0, model
  committed in `matte/models/`), local and CPU-only. One-time setup:
  `python3 -m pip install -r engine/matte/requirements.txt` (set `MATTE_PYTHON` to use a venv's python).
  Measured here: ~1.8x realtime on 4 CPU cores at 512 px.
- `"matte": { "backend": "chromakey", "color": "0x00FF00", "similarity": 0.15, "blend": 0.05 }` for a green screen (ffmpeg only).
- `"matte": { "backend": "command", "command": "my-tool {input} {start} {duration} {crop} {out}" }` for any other
  model (for example Robust Video Matting or BiRefNet); it must write a greyscale video of the cropped camera.

**Cost:** steady layouts render from precomputed masks at normal speed. Each animated layer adds about
0.3 s per frame at 1080p during its transition (measured on 4 CPU cores), so a 0.5 s transition costs a
few seconds, and batches are cached, so it is paid once.

## Recordly recordings

Recordly keeps the screen, the webcam and the pointer apart, and its editor adds the rest at export. The
engine does the same from the raw files, so an episode cut here keeps the Recordly look:

| Recordly does | Here |
|---|---|
| Draws a big, smoothed cursor and a click spotlight | `edit cursor <screen.mp4> --telemetry <screen.mp4.cursor.json> --out <file>` bakes it in (sprites in `cursor/`) |
| Zooms in at clicks and follows the cursor | `loadRecordlyZooms()` (`lib/recordly.mjs`) turns the project's zoom regions into `zooms`, with its depth scale, timing and dead-zone follow, read from its editor code |
| Screen as a card on a wallpaper | `"aspect": "keep"` on the source, a screen state with `radius` and `shadow`, a `background` video |
| Webcam as its own file | `camera` on the source (see the table above) |

Zooms run through `zoompan`: a per-frame `scale` followed by `crop` always cut the top-left corner, because
`crop` reads its input size once. Every layout transition renders in an ffmpeg process of its own: inside a
shared graph, the pieces after a transition showed a frozen screen until the batch ended (Ep 0004 draft 1).
