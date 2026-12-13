# Fractal Background Generator

![A gold and silver fractal flame made with the Fractal Background Generator](public/og-image.jpg)

Created by [BuRnCycL](https://github.com/burncycl/fractal-generator)

A fractal wallpaper generator that runs in your browser, built with TypeScript, Vite and raw WebGL2.
It renders Mandelbrot and Julia fractals and fractal flames, and exports PNG or JPEG up to 4K.
Try it at [fractal.burncycl.net](https://fractal.burncycl.net).

## Quick start

Needs Node.js 20 or 22 and a WebGL2 browser. [mise](https://mise.jdx.dev) reads [mise.toml](mise.toml) and installs Node for you.

```bash
mise install   # optional, if you use mise
make setup     # dependencies and the test browser
make dev       # http://localhost:5173
```

## Keyboard shortcuts

| Keys | Action |
| --- | --- |
| `W` / `S`, or `+` / `-` | Zoom in / out |
| `A` / `D`, or `[` / `]` | Rotate counter-clockwise / clockwise |
| arrow keys | Pan |

[All shortcuts and mouse and touch input](docs/usage.md#moving-around-the-image)

## Make targets

| Target | What it does |
| --- | --- |
| `make setup` | Install dependencies and the golden-test browser |
| `make dev` | Start the dev server |
| `make build` | Type-check and build to `dist/` |
| `make preview` | Build, then serve the production bundle |
| `make test` | Unit and golden-image tests |
| `make test-unit` | Unit tests only |
| `make test-golden` | Golden-image tests only |
| `make watch` | Unit tests in watch mode |
| `make clean` | Remove `dist/` |
| `make deploy` | Build, then restart the live service |
| `make help` | List the targets |

## Documentation

- [Index of all docs](docs/README.md)
- [Features](docs/features.md)
- [Usage, designs and presets](docs/usage.md)
- [Gallery and metrics](docs/gallery-and-metrics.md)
- [Development, testing and deploying](docs/development.md)
- [Architecture](docs/architecture.md)
- [Flame renderer and roadmap](docs/rendering.md)
