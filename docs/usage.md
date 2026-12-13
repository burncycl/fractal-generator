## usage

How to drive the app, and what a saved design holds.

### Moving around the image

| | Pan | Zoom | Rotate |
| --- | --- | --- | --- |
| Mouse | drag | wheel (about the pointer) | drag round the dial |
| Touch | drag | pinch | twist two fingers, or drag round the dial |
| Keyboard | arrow keys | `W` / `S` or `+` / `-` | `D` or `]` clockwise, `A` or `[` counter-clockwise |

The **view dial** is a small control in the lower-left corner, above the family caption, at every screen size. Drag round the dial and the image turns with it. The blue marker shows which way the image's "up" points, and the number is the angle in degrees. Dragging further out from the dial gives finer control. Double-click the dial to set the image upright. The **+** and **−** buttons under it zoom about the centre of the canvas, one step per press and continuously while held.

A key press is one step: 10% zoom, 5° of rotation, or a tenth of the canvas height. Holding a key repeats it. The keys are ignored while you type in a field, use a dropdown or slider, or have the About or Gallery dialog open. `Ctrl`/`Cmd` + `+`/`-` stays the browser's page zoom. With the dial focused, the arrow keys turn it and `Home` sets it upright.

### Keyboard shortcuts

`W` `A` `S` `D` sit under the left hand; the arrow keys, `[` `]` and `+` `-` sit under the right. Either hand can zoom and rotate.

| Key | Action |
| --- | --- |
| `W`, `+` or `=` | Zoom in |
| `S`, `-` or `_` | Zoom out |
| `A` or `[` | Rotate counter-clockwise |
| `D` or `]` | Rotate clockwise |
| arrow keys | Pan |
| arrow keys, with the dial focused | Rotate: right and up clockwise, left and down counter-clockwise |
| `Home`, with the dial focused | Set the image upright |
| `Enter` or `Space`, with a button focused | Press it (on the dial's **+** and **−**, one zoom step) |
| `Escape` | Close the About or Gallery dialog, or the family menu |

`W` `A` `S` `D` go by the key's position, so they stay in the same place on other keyboard layouts.

A two-finger gesture pans, zooms and rotates at once. Rotation starts only after the fingers have twisted about 7°, so an ordinary pinch does not disturb a rotation you have set.

**Reset to Original** in the Controls panel returns to the image as it was generated or opened. **Apply Animation** (Advanced tab) turns on movement for the current image.

### Designs and presets

Presets are versioned JSON objects (`FractalPreset`, schema version 3). They capture all reproducible image state (fractal parameters, view, color, effects, animation settings, export dimensions, the random seed, and the full genome for flames) but never UI/session state (`RuntimeState`).

The buttons in the bottom-right corner:

| Button | What it does |
| --- | --- |
| **Generate Fractal** / **Generate Flame** | Create a new image from the families enabled in the menu beside the button. Your image size and format choices are kept. |
| **Save Design** | Download the current image's full recipe as a `.json` file. |
| **Open Design** | Load a `.json` design file. The exact same fractal or flame comes back. |
| **Download Image** | Render at the chosen size as PNG or JPEG and download it. |

There is no separate "save to browser" button: the app remembers the design you had open and
restores it the next time you load the page (stored in `localStorage` when the tab is hidden or closed).

- **Generate Fractal:** generates a new seeded escape-time preset deterministically from `mulberry32(seed)`. Several candidate views anchored on the set's boundary are probed on the CPU and scored (visible boundary, spread of escape counts, no per-pixel color noise). The best wins, and its iteration budget and palette density are derived from what the probe saw. The same seed always produces the same image.
- **Generate Flame:** generates a fractal-flame preset from a seeded `mulberry32` stream. The seed picks a family (from the ones enabled) and a palette, builds several candidate genomes, scores each on a small probe render (coverage, fine detail, how "drawn" rather than dusty it looks), keeps the best, then frames and exposes it. The same seed always yields the same flame. Collapsed, unbounded or featureless candidates are rejected before anything is displayed.
- **Built-in presets:** three built-ins are shipped, including "Molten Aurora" (uses the `aurora-fire` palette).

Design files saved by earlier versions still open. One that asked for WebP export now exports PNG.

### Precision limit

Fragment-shader math is 32-bit float. Usable zoom is about 1e5 to 1e6 and the zoom control is clamped accordingly. Deeper zoom (double-single emulation, perturbation theory) is a documented future upgrade, not implemented.
