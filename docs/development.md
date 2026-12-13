# Development

## Prerequisites

- **Node.js 20.x or 22.x** and **npm** (`node -v` should report ≥ 20).
- A **WebGL2-capable browser** (a recent Chrome, Edge, Firefox, or Safari with hardware
  acceleration enabled). On unsupported browsers the app shows a graceful message instead of a blank page.
- No global TypeScript install is needed — TypeScript is a project-local dev dependency run via `npm`.

## Run

```bash
make setup   # once: npm install and the Playwright Chromium browser
make dev     # Vite dev server at http://localhost:5173
```

Edits apply live, and the dev server reloads on source changes.

Both servers bind `0.0.0.0` (set in `vite.config.ts`), so other devices can reach the dev server
(`:5173`) and the preview server (`:4173`) at `http://<this-machine-IP>:5173`. Find the IP with
`hostname -I` and open the port if it is firewalled (for example `sudo ufw allow 5173/tcp`).

## Commands

`make` is optional. `package.json` defines the scripts.

| `make` | npm | What it does |
| --- | --- | --- |
| `make setup` | `npm install && npx playwright install chromium` | Install dependencies and the golden-test browser |
| `make dev` | `npm run dev` | Start the dev server |
| `make build` | `npm run build` | Type-check and build to `dist/` |
| `make preview` | `npm run preview` | Serve the production build locally |
| `make test` | `npm test` | Unit and golden-image tests |
| `make test-unit` | `npm run test:unit` | Vitest unit tests |
| `make test-golden` | `npm run test:golden` | Playwright golden-image tests (Chromium with SwiftShader) |
| `make watch` | `npm run test:watch` | Vitest in watch mode |
| `make clean` | | Remove `dist/` |
| `make deploy` | | Build, then restart the service (see below) |
| `make help` | | List all targets |

## Deploying

The production setup for `https://fractal.burncycl.net` is a dependency-free static server behind
nginx. Its files live in `toprod/` on the server and are not part of this repository. After the
one-time install, `make deploy` builds and restarts the service (sudo is used for the restart only).

Build and install as your normal user. A `sudo npm ci` or `sudo npm run build` leaves root-owned
files in `node_modules/` and `dist/` that the next build cannot replace
(`sudo chown -R "$USER": node_modules dist` repairs it). The server reads `dist/` into memory at
startup, so the live site changes only after the restart. After a release, submit
`https://fractal.burncycl.net/sitemap.xml` to the search engines' webmaster tools.
